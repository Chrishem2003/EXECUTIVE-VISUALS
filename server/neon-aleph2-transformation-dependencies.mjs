import { createHash } from "node:crypto";
import { execFile } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRunwayAleph2TransformationAdapter } from "./runway-aleph2-transformation-adapter.mjs";
import { buildMediaQualityReport } from "./media-quality.mjs";
import { parseBlackFrameEvents, parseSilenceEvents, parseFreezeEvents, parseAudioMetrics, parseTemporalLumaSamples, runOptionalSignalCheck } from "./media-signal-analysis.mjs";

const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const HASH=/^[a-f0-9]{64}$/i;
const MIME_EXTENSION=Object.freeze({"video/mp4":"mp4","video/quicktime":"mov","video/webm":"webm"});
const fail=(message,code)=>Object.assign(new Error(message),{code});
function canonicalPrivateObjectPath(value,{ownerId,projectId,assetId}={}){
 if(typeof value!=="string"||value.length>1024||value.includes(String.fromCharCode(92)))return false;
 const segments=value.split("/");
 return segments.length>=4&&segments[0]===ownerId&&segments[1]===projectId&&segments[2]===assetId&&
  segments.slice(3).every(part=>part!=="."&&part!==".."&&/^[A-Za-z0-9._-]{1,180}$/.test(part));
}

function runFile(execFileImpl,binary,args,timeoutMs){
 return new Promise((resolve,reject)=>{
  execFileImpl(binary,args,{timeout:timeoutMs,maxBuffer:1024*1024,windowsHide:true},(error,stdout,stderr)=>{
   if(error){const failure=fail("Media verification command failed: "+binary,"VIDEO_TRANSFORM_VISUAL_QA_FAILED");failure.exitCode=Number.isInteger(error.code)?error.code:null;reject(failure);return;}
   resolve({stdout:String(stdout||""),stderr:String(stderr||"")});
  });
 });
}

async function readPrivateAsset({assets,fetchImpl,storageOrigin,ownerId,projectId,assetId,expected,maxBytes,timeoutMs}){
 if(!UUID.test(String(ownerId||""))||!UUID.test(String(projectId||""))||!UUID.test(String(assetId||"")))
  throw fail("Private media lookup requires exact owner, project and asset UUIDs.","VIDEO_TRANSFORM_SOURCE_INVALID");
 const asset=await assets.get({ownerId,assetId});
 if(!asset||asset.id!==assetId||asset.ownerId!==ownerId||asset.projectId!==projectId||
    !MIME_EXTENSION[asset.mediaType]||!Number.isSafeInteger(asset.size)||asset.size<1||asset.size>maxBytes||
    !HASH.test(String(asset.sha256||"")))
  throw fail("Private media metadata is missing or outside the exact owner/project scope.","VIDEO_TRANSFORM_SOURCE_INVALID");
 if(expected&&(asset.size!==expected.byteSize||asset.sha256.toLowerCase()!==expected.sha256.toLowerCase()||asset.mediaType!==expected.mediaType))
  throw fail("Private output metadata does not match the provider ingestion receipt.","VIDEO_TRANSFORM_PUBLICATION_INVALID");
 const signed=await assets.createSignedUrl({ownerId,assetId,expiresIn:300});
 if(!signed||typeof signed.url!=="string"||signed.asset?.id!==assetId||signed.asset?.ownerId!==ownerId||
    signed.asset?.projectId!==projectId||signed.asset?.sha256!==asset.sha256||signed.asset?.size!==asset.size||
    signed.asset?.mediaType!==asset.mediaType)
  throw fail("Private media signing returned mismatched asset metadata.","VIDEO_TRANSFORM_SOURCE_INVALID");
 let url;try{url=new URL(signed.url);}catch{throw fail("Private media signing returned an invalid URL.","VIDEO_TRANSFORM_SOURCE_INVALID");}
 if(url.protocol!=="https:"||url.username||url.password||url.hash||url.origin!==storageOrigin)
  throw fail("Private media signing returned a URL outside the configured private storage origin.","VIDEO_TRANSFORM_SOURCE_INVALID");
 let response;
 try{response=await fetchImpl(url,{method:"GET",redirect:"error",signal:AbortSignal.timeout(timeoutMs)});}
 catch{throw fail("Private media download failed.","VIDEO_TRANSFORM_SOURCE_INVALID");}
 if(!response.ok)throw fail("Private media download failed.","VIDEO_TRANSFORM_SOURCE_INVALID");
 const type=String(response.headers.get("content-type")||"").split(";")[0].trim().toLowerCase();
 const declared=Number(response.headers.get("content-length")||0);
 if(type!==asset.mediaType||declared&&declared!==asset.size||declared>maxBytes)
  throw fail("Private media response headers do not match the stored asset.","VIDEO_TRANSFORM_SOURCE_INVALID");
 const reader=response.body?.getReader?.();
 if(!reader)throw fail("Private media response is not stream-readable.","VIDEO_TRANSFORM_SOURCE_INVALID");
 const chunks=[];let total=0;
 try{
  while(true){const{done,value}=await reader.read();if(done)break;const chunk=Buffer.from(value);total+=chunk.length;
   if(total>Math.min(maxBytes,asset.size)){await reader.cancel().catch(()=>{});throw fail("Private media exceeded its verified byte limit.","VIDEO_TRANSFORM_SOURCE_INVALID");}
   chunks.push(chunk);
  }
 }catch(error){if(error?.code==="VIDEO_TRANSFORM_SOURCE_INVALID")throw error;throw fail("Private media download failed while streaming.","VIDEO_TRANSFORM_SOURCE_INVALID");}
 finally{reader.releaseLock();}
 const bytes=Buffer.concat(chunks,total);
 const digest=createHash("sha256").update(bytes).digest("hex");
 if(bytes.length!==asset.size||digest!==asset.sha256.toLowerCase())
  throw fail("Private media size or SHA-256 does not match its canonical metadata.","VIDEO_TRANSFORM_SOURCE_INVALID");
 return{asset,bytes};
}

/**
 * Compose the default-off Aleph 2.0 transformation worker from the canonical
 * Neon runtime repositories and the provider registry's already-authorized
 * private storage boundary. No secondary pool, wallet, asset repository or
 * provider client is created here.
 */
export async function createNeonAleph2TransformationDependencies({
 env=process.env,pool,storage,queue,plans,tasks,workflowAssets,financials,customerCredits,
 quoteCustomerCredits,provider,workerId,fetchImpl=globalThis.fetch,execFileImpl=execFile,
 ffprobePath=env.FFPROBE_PATH||"ffprobe",ffmpegPath=env.FFMPEG_PATH||"ffmpeg",
 maxBytes=250*1024*1024,timeoutMs=30000
}={}){
 if(env.NEON_VIDEO_TRANSFORMATION_WORKER_ENABLED!=="true")
  throw new Error("Aleph 2.0 transformation composition is default-off.");
 if(!pool||typeof pool.query!=="function"||!queue||!plans||!tasks||!workflowAssets||!financials||
    !storage||typeof storage.upload!=="function"||typeof storage.verifyObject!=="function"||
    typeof storage.endpoint!=="string"||typeof fetchImpl!=="function"||typeof execFileImpl!=="function")
  throw new Error("Aleph 2.0 composition requires the canonical runtime repositories, endpoint-bound private storage and customer-credit policy.");
 let storageOrigin;
 try{
  const parsedStorage=new URL(storage.endpoint);
  if(parsedStorage.protocol!=="https:"||parsedStorage.username||parsedStorage.password||
     parsedStorage.pathname!=="/"||parsedStorage.search||parsedStorage.hash)throw new Error("invalid storage origin");
  storageOrigin=parsedStorage.origin;
 }catch{
  throw fail("Aleph 2.0 private storage must expose its canonical HTTPS origin.","VIDEO_TRANSFORM_STORAGE_NOT_READY");
 }
 if(provider?.storage!==storage||provider?.storage?.endpoint!==storage.endpoint)
  throw fail("Aleph 2.0 source signing, provider ingestion and canonical publication must reuse the exact validated private storage client instance.","VIDEO_TRANSFORM_STORAGE_NOT_READY");
 const runway=provider?.transformation;
 if(!runway?.runwayAdapter||typeof runway.sourceResolver?.prepare!=="function"||
    typeof runway.validateOutputUrl!=="function"||typeof provider?.authorizeJob!=="function"||typeof provider?.authorizeSubmit!=="function")
  throw new Error("The provider registry does not contain the explicitly allowlisted Runway Aleph 2.0 boundary.");
 const runwayAdapter=runway.runwayAdapter;
 if(typeof runwayAdapter.assertActualCostReady!=="function"||await runwayAdapter.assertActualCostReady()!==true)
  throw fail("Runway API-project tagged usage billing is not ready; no transformation jobs may be claimed.","RUNWAY_API_USAGE_DISABLED");
 if(typeof runwayAdapter.resolveActualCost!=="function"||typeof runwayAdapter.submit!=="function"||
    typeof runwayAdapter.getStatus!=="function"||typeof runwayAdapter.ingestOutputs!=="function")
  throw new Error("Runway Aleph 2.0 adapter is incomplete.");
 const adapter=createRunwayAleph2TransformationAdapter({
  runwayAdapter,
  validateOutputUrl:runway.validateOutputUrl,
  capabilities:{operations:["object_replace","background_replace"],preserves:["camera_motion","timing","composition","source_audio"],
   maxDurationSeconds:30,maxKeyframes:5,maxReferenceImages:0}
 });
 const adapterRegistry=Object.freeze({[adapter.id]:adapter});
 const mediaIO=Object.freeze({
  async prepareInput({ownerId,projectId,sourceAssetId,keyframes=[]}={}){
   if(!UUID.test(String(ownerId||""))||!UUID.test(String(projectId||""))||!UUID.test(String(sourceAssetId||""))||
      !Array.isArray(keyframes)||keyframes.length>5)
    throw fail("Aleph 2.0 source preparation identity is invalid.","VIDEO_TRANSFORM_SOURCE_INVALID");
   const prepared=await runway.sourceResolver.prepare({
    model:"aleph2",operation:"video-to-video",projectId,sourceVideoAssetId:sourceAssetId,keyframes
   },{job:{owner_id:ownerId,project_id:projectId}});
   if(!prepared?.sourceAsset||prepared.sourceAsset.id!==sourceAssetId||
      prepared.sourceAsset.ownerId!==ownerId||prepared.sourceAsset.projectId!==projectId||
      !HASH.test(String(prepared.sourceAsset.sha256||""))||
      !Number.isSafeInteger(prepared.sourceAsset.byteSize)||prepared.sourceAsset.byteSize<1||
      !prepared.sourceMetadata||!Number.isFinite(prepared.sourceMetadata.durationSeconds)||
      !Number.isFinite(prepared.sourceMetadata.frameRate)||
      prepared.sourceAsset.privateObjectVerified!==true||
      !canonicalPrivateObjectPath(prepared.sourceAsset.objectPath,{ownerId,projectId,assetId:sourceAssetId})||
      prepared.sourceAsset.byteSize!==prepared.sourceVideo?.buffer?.byteLength)
    throw fail("Aleph 2.0 source resolver did not return checksum-bound, probed owner/project media.","VIDEO_TRANSFORM_SOURCE_INVALID");
   return prepared;
  },
  async publish({ownerId,projectId,sourceAssetId,idempotencyKey,output,metadata={}}={}){
   const taskId=metadata.taskId,jobId=metadata.jobId,planId=metadata.transformationPlanId;
   const providerTaskId=metadata.providerTaskId,requestHash=metadata.requestHash;
   const qaEvidence=metadata.qaEvidence,qaEvidenceId=metadata.qaEvidenceId,costEvidenceId=metadata.costEvidenceId;
   if(!UUID.test(String(ownerId||""))||!UUID.test(String(projectId||""))||!UUID.test(String(sourceAssetId||""))||
      !UUID.test(String(jobId||""))||!UUID.test(String(planId||""))||!UUID.test(String(taskId||""))||
      !UUID.test(String(providerTaskId||""))||idempotencyKey!==taskId||!HASH.test(String(requestHash||""))||
      typeof qaEvidenceId!=="string"||qaEvidence?.evidenceId!==qaEvidenceId||
      qaEvidence?.evidence?.ownerId!==ownerId||qaEvidence?.evidence?.projectId!==projectId||
      qaEvidence?.evidence?.jobId!==jobId||qaEvidence?.evidence?.planId!==planId||
      qaEvidence?.evidence?.taskId!==taskId||qaEvidence?.evidence?.providerTaskId!==providerTaskId||
      qaEvidence?.evidence?.requestHash!==requestHash||qaEvidence?.evidence?.sourceAssetId!==sourceAssetId||
      typeof costEvidenceId!=="string"||
      !/^runway-api-tag-usage:evjob:[0-9a-f-]{36}:aleph2:\d+:[a-f0-9]{64}$/.test(costEvidenceId))
    throw fail("Aleph 2.0 publication provenance is incomplete or not bound to its durable job, plan, task and evidence.","VIDEO_TRANSFORM_PUBLICATION_INVALID");
   const objects=output?.privateObjects;
   if(!Array.isArray(objects)||objects.length!==1)
    throw fail("Aleph 2.0 publication requires exactly one privately ingested output.","VIDEO_TRANSFORM_PUBLICATION_INVALID");
   const object=objects[0];
   if(object.private!==true||object.ownerId!==ownerId||object.projectId!==projectId||
      qaEvidence?.passed!==true||!qaEvidence?.evidence?.qualityReport||
      qaEvidence.evidence.outputAssetId!==object.assetId||qaEvidence.evidence.sha256!==object.sha256||
      qaEvidence.evidence.byteSize!==object.byteSize||qaEvidence.evidence.mediaType!==object.mediaType||
      !UUID.test(String(object.assetId||""))||!HASH.test(String(object.sha256||""))||
      !Number.isSafeInteger(object.byteSize)||object.byteSize<1||!MIME_EXTENSION[object.mediaType]||
      !canonicalPrivateObjectPath(object.objectPath,{ownerId,projectId,assetId:object.assetId}))
    throw fail("Aleph 2.0 private output receipt is invalid or cross-tenant.","VIDEO_TRANSFORM_PUBLICATION_INVALID");
   const{asset,bytes}=await readPrivateAsset({assets:provider.assets,fetchImpl,storageOrigin,ownerId,projectId,assetId:object.assetId,
    expected:{byteSize:object.byteSize,sha256:object.sha256,mediaType:object.mediaType},maxBytes,timeoutMs});
   const workflowObjectPath=ownerId+"/"+projectId+"/"+object.assetId+"/original."+MIME_EXTENSION[asset.mediaType];
   const existing=await workflowAssets.get({assetId:object.assetId,ownerId,projectId});
   const sameProvenance=record=>record?.metadata?.jobId===jobId&&record?.metadata?.sourceAssetId===sourceAssetId&&
    record?.metadata?.idempotencyKey===idempotencyKey&&record?.metadata?.transformationPlanId===planId&&
    record?.metadata?.taskId===taskId&&record?.metadata?.providerTaskId===providerTaskId&&
    record?.metadata?.requestHash===requestHash&&record?.metadata?.qaEvidenceId===qaEvidenceId&&
    record?.metadata?.costEvidenceId===costEvidenceId;
   if(existing&&(existing.state!=="ready"||existing.objectPath!==workflowObjectPath||
      existing.sha256!==asset.sha256||Number(existing.byteSize)!==asset.size||existing.mediaType!==asset.mediaType||
      !sameProvenance(existing)))
    throw fail("Existing workflow asset identity or execution provenance conflicts with the verified provider output; overwrite is blocked.","VIDEO_TRANSFORM_PUBLICATION_INVALID");
   if(!existing){
    const uploadReceipt=await storage.upload(workflowObjectPath,bytes,asset.mediaType);
    const uploadVerified=Boolean(uploadReceipt&&typeof storage.bucket==="string"&&storage.bucket.length>0&&
     uploadReceipt.bucket===storage.bucket&&uploadReceipt.path===workflowObjectPath&&
     uploadReceipt.size===asset.size&&uploadReceipt.sha256===asset.sha256&&uploadReceipt.contentType===asset.mediaType);
    if(!uploadVerified)
     throw fail("Canonical private storage returned no matching bucket, path, size and media-type upload receipt.","VIDEO_TRANSFORM_PUBLICATION_INVALID");
   }
   let verificationReceipt=null;
   try{
    verificationReceipt=await storage.verifyObject(workflowObjectPath,{
     expectedSize:asset.size,expectedSha256:asset.sha256,contentType:asset.mediaType
    });
   }catch{}
   // The canonical Neon storage adapter returns a structured receipt, not a
   // boolean. Bind every returned field to the exact output and configured
   // bucket before the workflow asset can be registered as ready.
   const objectVerified=Boolean(verificationReceipt&&
    typeof storage.bucket==="string"&&storage.bucket.length>0&&
    verificationReceipt.bucket===storage.bucket&&
    verificationReceipt.path===workflowObjectPath&&
    verificationReceipt.size===asset.size&&
    verificationReceipt.sha256===asset.sha256&&
    verificationReceipt.contentType===asset.mediaType);
   if(!objectVerified)
    throw fail("Canonical private storage returned no matching bucket, path, size, SHA-256 and media-type verification receipt.","VIDEO_TRANSFORM_PUBLICATION_INVALID");
   const registration=await workflowAssets.register({
    assetId:object.assetId,ownerId,projectId,objectPath:workflowObjectPath,mediaType:asset.mediaType,
    byteSize:asset.size,sha256:asset.sha256,originalName:asset.name,
    metadata:{source:"video-transformation",provider:"runway",model:"aleph2",sourceAssetId,
     idempotencyKey,jobId,transformationPlanId:planId,taskId,
     providerTaskId,requestHash,qaEvidenceId,qaEvidence,costEvidenceId}
   });
   const saved=await workflowAssets.get({assetId:object.assetId,ownerId,projectId});
   if(!registration||registration.assetId!==object.assetId||!saved||saved.state!=="ready"||
      saved.objectPath!==workflowObjectPath||saved.sha256!==asset.sha256||Number(saved.byteSize)!==asset.size||
      saved.mediaType!==asset.mediaType||!sameProvenance(saved))
    throw fail("Canonical workflow asset registration could not be verified.","VIDEO_TRANSFORM_PUBLICATION_INVALID");
   return Object.freeze({id:object.assetId,ownerId,projectId,private:true,objectPath:workflowObjectPath,
    mediaType:asset.mediaType,byteSize:asset.size,sha256:asset.sha256,replayed:registration.replayed===true});
  }
 });
 const visualQa=Object.freeze({
  async inspect({source,request,output,ownerId,projectId,jobId,planId,taskId,providerTaskId,requestHash}={}){
   if(!UUID.test(String(jobId||""))||!UUID.test(String(planId||""))||!UUID.test(String(taskId||""))||
      !UUID.test(String(providerTaskId||""))||!HASH.test(String(requestHash||"")))
    throw fail("Aleph 2.0 QA requires exact job, plan, task, provider task and request provenance.","VIDEO_TRANSFORM_VISUAL_QA_FAILED");
   const objects=output?.privateObjects;
   if(!Array.isArray(objects)||objects.length!==1)throw fail("Aleph 2.0 QA requires one private output object.","VIDEO_TRANSFORM_VISUAL_QA_FAILED");
   const object=objects[0];
   if(object?.private!==true||object.ownerId!==ownerId||object.projectId!==projectId)
    throw fail("Aleph 2.0 QA rejected an output outside the exact private owner/project scope.","VIDEO_TRANSFORM_VISUAL_QA_FAILED");
   const{asset,bytes}=await readPrivateAsset({assets:provider.assets,fetchImpl,storageOrigin,ownerId,projectId,assetId:object.assetId,
    expected:{byteSize:object.byteSize,sha256:object.sha256,mediaType:object.mediaType},maxBytes,timeoutMs});
   const directory=await mkdtemp(join(tmpdir(),"ev-aleph2-qa-"));
   const file=join(directory,"output."+MIME_EXTENSION[asset.mediaType]);
   try{
    await writeFile(file,bytes,{flag:"wx"});
    const probeRun=await runFile(execFileImpl,ffprobePath,["-v","error","-count_frames","-show_entries",
     "format=duration:stream=codec_type,width,height,nb_read_frames,nb_frames,avg_frame_rate,r_frame_rate",
     "-of","json",file],Math.min(timeoutMs,30000));
    let probe;try{probe=JSON.parse(probeRun.stdout);}catch{throw fail("Aleph 2.0 output FFprobe response is invalid.","VIDEO_TRANSFORM_VISUAL_QA_FAILED");}
    const streams=Array.isArray(probe.streams)?probe.streams:[];
    const video=streams.find(item=>item.codec_type==="video");
    const audioStreams=streams.filter(item=>item.codec_type==="audio");
    const duration=Number(probe?.format?.duration),width=Number(video?.width),height=Number(video?.height);
    const frameCount=Number(video?.nb_read_frames||video?.nb_frames);
    if(request?.preservation?.includes("source_audio")&&!audioStreams.length)
     throw fail("Aleph 2.0 output omitted the audio stream required by the approved preservation contract.","VIDEO_TRANSFORM_VISUAL_QA_FAILED");
    const rate=String(video?.avg_frame_rate||video?.r_frame_rate||"").split("/");
    const fps=rate.length===2&&Number(rate[1])>0?Number(rate[0])/Number(rate[1]):Number(rate[0]);
    if(!video||!Number.isFinite(duration)||duration<2||duration>30||
       !Number.isInteger(width)||width<16||width>8192||!Number.isInteger(height)||height<16||height>8192||
       !Number.isSafeInteger(frameCount)||frameCount<1||!Number.isFinite(fps)||fps<=0||fps>120)
     throw fail("Aleph 2.0 output failed required video stream, duration, dimensions, frame count or frame-rate checks.","VIDEO_TRANSFORM_VISUAL_QA_FAILED");
    await runFile(execFileImpl,ffmpegPath,["-v","error","-xerror","-i",file,"-map","0","-f","null","-"],Math.min(timeoutMs*4,120000));
    const signalCheck=await runOptionalSignalCheck(async()=>{
     const args=["-hide_banner","-v","info","-i",file,
      "-vf","blackdetect=d=1:pix_th=0.10,freezedetect=n=-50dB:d=2"];
     if(audioStreams.length)args.push("-af","silencedetect=n=-50dB:d=2,astats=metadata=1:reset=0,ebur128=peak=true");
     args.push("-f","null","-");
     return (await runFile(execFileImpl,ffmpegPath,args,Math.min(timeoutMs*4,120000))).stderr;
    });
    const unavailable=[],performed=[];
    let blackFrames=[],freezes=[],silence=[],audioMetrics={};
    if(signalCheck.status==="completed"){
     const stderr=signalCheck.result;
     blackFrames=parseBlackFrameEvents(stderr);
     freezes=parseFreezeEvents(stderr);
     performed.push("black-frame-detection","freeze-detection");
     if(audioStreams.length){
      silence=parseSilenceEvents(stderr,duration);
      audioMetrics=parseAudioMetrics(stderr);
      performed.push("silence-detection");
      if(Object.values(audioMetrics).some(value=>Number.isFinite(value)))performed.push("audio-metrics");
      else unavailable.push({check:"audio-metrics",reason:"ffmpeg-audio-metric-output-not-present"});
     }
    }else{
     unavailable.push({check:"black-frame-detection",reason:signalCheck.reason});
     unavailable.push({check:"freeze-detection",reason:signalCheck.reason});
     if(audioStreams.length){
      unavailable.push({check:"silence-detection",reason:signalCheck.reason});
      unavailable.push({check:"audio-metrics",reason:signalCheck.reason});
     }
    }
    if(!audioStreams.length)unavailable.push({check:"audio-signal-analysis",reason:"output-has-no-audio-stream"});
    const temporalCheck=await runOptionalSignalCheck(async()=>{
     const args=["-hide_banner","-v","info","-i",file,"-vf","fps=8,signalstats,metadata=print","-an","-f","null","-"];
     return (await runFile(execFileImpl,ffmpegPath,args,Math.min(timeoutMs*4,120000))).stderr;
    });
    let temporalLumaSamples=[];
    if(temporalCheck.status==="completed"){
     temporalLumaSamples=parseTemporalLumaSamples(temporalCheck.result);
     if(temporalLumaSamples.length)performed.push("temporal-signalstats-8fps");
     else{
      unavailable.push({check:"temporal-luma-analysis",reason:"ffmpeg-signalstats-produced-no-parseable-frame-samples"});
      unavailable.push({check:"temporal-color-analysis",reason:"ffmpeg-signalstats-produced-no-parseable-frame-samples"});
     }
    }else{
     unavailable.push({check:"temporal-luma-analysis",reason:temporalCheck.reason});
     unavailable.push({check:"temporal-color-analysis",reason:temporalCheck.reason});
    }
    const signalAnalysis={method:"ffmpeg-black-freeze-silence-audio-and-temporal-signalstats-v2",performed,unavailable,
     blackFrames,silence,freezes,audioMetrics,temporalLumaSamples};
    const qualityReport=buildMediaQualityReport({...probe,signalAnalysis},
     {requireVideo:true,requireAudio:request?.preservation?.includes("source_audio")===true});
    if(qualityReport.status==="needs-attention"||qualityReport.counts?.errors>0)
     throw fail("Aleph 2.0 output failed the existing media-quality hard-fail report.","VIDEO_TRANSFORM_VISUAL_QA_FAILED");
    const evidence={version:"aleph2-technical-media-qa-v2",ownerId,projectId,jobId,planId,taskId,providerTaskId,requestHash,sourceAssetId:source?.id||null,
     outputAssetId:asset.id,sha256:asset.sha256,byteSize:asset.size,mediaType:asset.mediaType,
     durationSeconds:duration,width,height,frameCount,fps,audioStreamCount:audioStreams.length,fullDecode:true,
     qualityReport,reviewRequired:qualityReport.status==="review"};
    const evidenceId="aleph2-qa:"+createHash("sha256").update(JSON.stringify(evidence)).digest("hex");
    return Object.freeze({passed:true,status:qualityReport.status,evidenceId,evidence,
     warnings:Object.freeze(qualityReport.findings.filter(item=>item.severity==="warning"))});
   }finally{await rm(directory,{recursive:true,force:true}).catch(()=>{});}
  }
 });
 const resolveActualCost=async({adapterId,providerTaskId,result,task,providerSubmittedAt,job}={})=>{
  if(adapterId!==adapter.id||typeof providerTaskId!=="string"||!UUID.test(providerTaskId)||
     result?.taskId!==providerTaskId||String(result?.status||"").toLowerCase()!=="succeeded"||
     task?.provider!=="runway"||task?.model!=="aleph2"||task?.providerTaskId!==providerTaskId||
     typeof providerSubmittedAt!=="string"||!Number.isFinite(Date.parse(providerSubmittedAt))||
     task?.providerSubmittedAt!==providerSubmittedAt||!UUID.test(String(job?.id||"")))
   throw fail("Aleph 2.0 cost reconciliation requires the exact succeeded Runway task, durable job tag and persisted submission timestamp.","VIDEO_TRANSFORM_COST_UNVERIFIED");
  const cost=await adapter.resolveActualCost({
   providerTaskId,result,job,task:{...task,providerTaskId},providerSubmittedAt
  });
  const evidence=typeof cost?.evidenceId==="string"?cost.evidenceId:"";
  const expectedTag="evjob:"+job.id.toLowerCase();
  const match=evidence.match(new RegExp("^runway-api-tag-usage:"+expectedTag+":aleph2:(\\d+):([a-f0-9]{64})$"));
  const amountMicros=cost?.actualCostMicros;
  if(cost?.currency!=="USD"||!Number.isSafeInteger(amountMicros)||amountMicros<0||
     !match||Number(match[1])!==amountMicros)
   throw fail("Runway returned no exact, internally consistent Aleph 2.0 API-project usage evidence.","VIDEO_TRANSFORM_COST_UNVERIFIED");
  return Object.freeze({actualCostMicros:amountMicros,currency:"USD",evidenceId:evidence});
 };
 const settleCustomerCredits=async({ownerId,jobId,taskId,actualCostMicros,currency,idempotencyKey,providerTaskId,costEvidenceId}={})=>{
  if(!UUID.test(String(ownerId||""))||!UUID.test(String(jobId||""))||!UUID.test(String(providerTaskId||""))||
     !UUID.test(String(taskId||""))||!Number.isSafeInteger(actualCostMicros)||actualCostMicros<0||
     currency!=="USD"||typeof costEvidenceId!=="string"||
     !new RegExp("^runway-api-tag-usage:evjob:"+jobId.toLowerCase()+":aleph2:\\d+:[a-f0-9]{64}$").test(costEvidenceId)||
     typeof idempotencyKey!=="string"||!idempotencyKey.trim())
   throw fail("Aleph 2.0 customer-credit settlement requires exact task, idempotency and API-project tagged usage evidence.","TRANSFORMATION_CUSTOMER_SETTLEMENT_INVALID");
  const actualCredits=actualCostMicros===0?0:quoteCustomerCredits({currency,amountMicros:actualCostMicros});
  const settled=await financials.settleJob({jobId,ownerId,provider:"runway",actualCredits,evidence:{
   provider:"runway",evidenceType:"provider_usage_reconciliation",evidenceId:providerTaskId,
   evidenceReference:costEvidenceId,providerTaskId:providerTaskId||null,taskId:taskId||null,
   model:"aleph2",actualCostMicros,currency,idempotencyKey:String(idempotencyKey||"")
  }});
  if(!settled||typeof settled.replayed!=="boolean")
   throw fail("Neon customer-credit settlement returned no durable idempotent receipt.","TRANSFORMATION_CUSTOMER_SETTLEMENT_UNRESOLVED");
  return Object.freeze({settled:true,ledgerEntryId:"customer-credit-settlement:"+jobId,replayed:settled.replayed,balance:settled.balance});
 };
 const authorizeJob=async context=>await provider.authorizeJob(context)===true;
 const authorizeSubmit=async context=>{
  if(env.NEON_VIDEO_TRANSFORMATION_WORKER_ENABLED!=="true"||env.RUNWAY_ALEPH2_ENABLED!=="true"||
     env.RUNWAY_ALEPH2_ALLOW_REMOTE!=="true"||env.RUNWAY_API_USAGE_ENABLED!=="true")return false;
  return await provider.authorizeSubmit(context)===true;
 };
 return Object.freeze({
  adapters:Object.freeze([adapter]),mediaIO,visualQa,resolveActualCost,settleCustomerCredits,
  authorizeJob,authorizeSubmit,preflight:context=>adapter.preflight(context),workerId:String(workerId||"").trim()
 });
}
