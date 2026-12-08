const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const object=value=>value!==null&&typeof value==="object"&&!Array.isArray(value);
const blocked=(message,code)=>Object.assign(new Error(message),{code,blocked:true});

function tenantScope(job,run){
  const ownerId=job?.owner_id,projectId=job?.project_id;
  if(!UUID.test(String(ownerId||""))||!UUID.test(String(projectId||""))||
    run?.ownerId!==ownerId||run?.projectId!==projectId){
    throw blocked("Quality checks require matching immutable job/run tenant scope.","WORKFLOW_TENANT_SCOPE_MISMATCH");
  }
  return {ownerId,projectId};
}
function compactReport(report){
  if(!object(report)||report.schemaVersion!==2||!["passed","review","needs-attention"].includes(report.status)||
    !object(report.counts)||!Number.isSafeInteger(report.counts.errors)||!Number.isSafeInteger(report.counts.warnings)||
    !Array.isArray(report.findings)||!object(report.streams)){
    throw blocked("FFprobe did not return a complete, versioned media quality report.","WORKFLOW_QUALITY_REPORT_INVALID");
  }
  return Object.freeze({
    schemaVersion:report.schemaVersion,method:String(report.method||"ffprobe-and-ffmpeg-signal-analysis").slice(0,100),
    status:report.status,durationSeconds:Number.isFinite(report.durationSeconds)?report.durationSeconds:null,
    streams:{total:Number(report.streams.total)||0,video:Number(report.streams.video)||0,audio:Number(report.streams.audio)||0},
    video:Array.isArray(report.video)?report.video.slice(0,8):[],
    audio:Array.isArray(report.audio)?report.audio.slice(0,8):[],
    counts:{errors:report.counts.errors,warnings:report.counts.warnings},
    findings:report.findings.slice(0,100).map(item=>({code:String(item.code||"UNKNOWN").slice(0,100),severity:item.severity==="error"?"error":"warning",...(Number.isInteger(item.stream)?{stream:item.stream}:{}),message:String(item.message||"Quality finding").slice(0,500)})),
    limitations:Array.isArray(report.limitations)?report.limitations.slice(0,20).map(x=>String(x).slice(0,500)):[]
  });
}

/**
 * Executes read-only FFprobe/FFmpeg QC through the existing cloud media worker.
 * Completion is withheld until the measured inspection cost is durably settled.
 * A "passed" result means only that configured automated checks passed; it is
 * not a perceptual, legal, color-accuracy or delivery certification.
 */
export function createNeonWorkflowQualityAdapter({executeMediaJob,settleMediaJob,assets}={}){
  if(typeof executeMediaJob!=="function")throw new TypeError("Workflow quality adapter requires the lease-aware cloud media executor.");
  if(typeof settleMediaJob!=="function")throw new TypeError("Workflow quality adapter requires durable compute-cost settlement.");
  if(!assets||typeof assets.get!=="function")throw new TypeError("Workflow quality adapter requires the tenant-scoped PostgreSQL asset repository.");
  return Object.freeze({
    provider:"ffmpeg",
    supported:true,
    supportedKinds:Object.freeze(["quality-check"]),
    async execute({node,values={},job,run,signal,assertLease=async()=>true,onProgress=()=>{}}={}){
      if(!object(node)||typeof node.id!=="string"||!node.id.trim())throw blocked("Quality node identity is invalid.","WORKFLOW_NODE_INVALID");
      const {ownerId,projectId}=tenantScope(job,run);
      const config=object(node.config)?node.config:{};
      const assetId=config.sourceAssetId??config.assetId??values.sourceAssetId??values.assetId??values.asset??values.media??values.video??values.audio??values.input;
      if(typeof assetId!=="string"||!UUID.test(assetId))throw blocked("Quality checks require a saved private source asset ID.","WORKFLOW_QUALITY_SOURCE_ASSET_REQUIRED");
      const asset=await assets.get({assetId,ownerId,projectId});
      if(!asset||asset.ownerId!==ownerId||asset.projectId!==projectId||asset.state!=="ready")
        throw blocked("Quality source asset is not ready in the claimed owner/project scope.","WORKFLOW_QUALITY_SOURCE_ASSET_NOT_FOUND");
      if(!String(asset.mediaType||"").startsWith("video/")&&!String(asset.mediaType||"").startsWith("audio/"))
        throw blocked("FFprobe quality inspection supports only ready private audio or video assets.","WORKFLOW_QUALITY_SOURCE_MEDIA_UNSUPPORTED");
      if(signal?.aborted)throw blocked("Quality inspection was cancelled before execution.","WORKFLOW_CANCELLED");
      await assertLease();
      const mediaJob={
        id:String(job.id)+":"+String(run.id)+":"+node.id+":quality",
        owner_id:ownerId,project_id:projectId,job_type:"media.probe",
        input:JSON.stringify({sourceAssetId:assetId}),
        lease_owner:job.lease_owner,lease_token:job.lease_token
      };
      const result=await executeMediaJob({job:mediaJob,signal,assertLease,onProgress});
      const report=compactReport(result?.metadata?.qualityReport);
      await assertLease();
      if(signal?.aborted)throw blocked("Quality inspection was cancelled before cost settlement.","WORKFLOW_CANCELLED");
      const settlement=await settleMediaJob({job:mediaJob,sourceAssetId:assetId,ownerId,projectId,run,node,result,signal,assertLease});
      if(!object(settlement)||settlement.settled!==true||!Number.isFinite(settlement.actualAmount)||settlement.actualAmount<0||
        settlement.currency!=="USD"||typeof settlement.evidenceId!=="string"||!settlement.evidenceId.trim()||
        typeof settlement.evidenceReference!=="string"||!settlement.evidenceReference.trim()){
        throw blocked("Quality inspection did not receive durable measured-compute settlement.","WORKFLOW_QUALITY_SETTLEMENT_UNVERIFIED");
      }
      await assertLease();
      const minWidth=Number(config.minimumWidth??0),minHeight=Number(config.minimumHeight??0);
      const dimensionFinding=[];
      if(!Number.isFinite(minWidth)||minWidth<0||minWidth>16384||!Number.isFinite(minHeight)||minHeight<0||minHeight>16384)
        throw blocked("Quality minimum dimensions are outside the supported range.","WORKFLOW_QUALITY_POLICY_INVALID");
      const primaryVideo=report.video[0]||null;
      if(minWidth>0&&(!primaryVideo||Number(primaryVideo.width||0)<minWidth))dimensionFinding.push({code:"MINIMUM_WIDTH_NOT_MET",severity:"error",message:"Output does not meet the configured minimum width."});
      if(minHeight>0&&(!primaryVideo||Number(primaryVideo.height||0)<minHeight))dimensionFinding.push({code:"MINIMUM_HEIGHT_NOT_MET",severity:"error",message:"Output does not meet the configured minimum height."});
      const findings=[...report.findings,...dimensionFinding].slice(0,100);
      const errors=findings.filter(item=>item.severity==="error").length;
      const warnings=findings.filter(item=>item.severity==="warning").length;
      const status=errors?"needs-attention":warnings?"review":"passed";
      const passed=status==="passed";
      return Object.freeze({
        provider:"ffmpeg",model:"ffprobe-and-ffmpeg-signal-analysis",operation:"media.probe",
        sourceAssetId:assetId,report:{...report,status,counts:{errors,warnings},findings},
        status,passed,settled:true,actualAmount:settlement.actualAmount,currency:"USD",
        evidenceId:settlement.evidenceId,evidenceReference:settlement.evidenceReference,
        evidenceType:"media_quality_compute_receipt"
      });
    }
  });
}
