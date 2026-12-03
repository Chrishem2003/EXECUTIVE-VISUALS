const HASH=/^[a-f0-9]{64}$/i;
const finite=(value,min,max)=>typeof value==="number"&&Number.isFinite(value)&&value>=min&&value<=max;
const plain=value=>value!==null&&typeof value==="object"&&!Array.isArray(value);
const TRANSFER_HDR=new Set(["smpte2084","arib-std-b67"]);
const TRANSFER_SDR=new Set(["bt709","smpte170m","iec61966-2-1","bt2020-10","bt2020-12"]);
const FRAME_RATES=[[23.98,"23_98"],[24,24],[25,25],[29.97,"29_97"],[30,30],[48,48],[50,50],[59.94,"59_94"],[60,60],[120,120]];
const normalizeRate=value=>{
 if(typeof value!=="string"||value.length>40)return null;
 const named=FRAME_RATES.find(([,key])=>key===value);
 if(named)return named[1];
 const match=value.match(/^([0-9]+)\/([0-9]+)$/);
 const rate=match?Number(match[1])/Number(match[2]):Number(value);
 if(!Number.isFinite(rate)||rate<=0||rate>240)return null;
 return FRAME_RATES.find(([candidate])=>Math.abs(candidate-rate)<0.03)?.[1]??null;
};
const rateNumber=value=>FRAME_RATES.find(([,key])=>key===value)?.[0]??null;
const dynamicRange=stream=>{
 const transfer=String(stream?.color_transfer||"").toLowerCase();
 if(TRANSFER_HDR.has(transfer))return "hdr";
 if(TRANSFER_SDR.has(transfer))return "sdr";
 return null;
};
const targetLongEdge=resolution=>resolution==="4k"?4096:resolution==="2k"?2048:resolution==="1k"?1024:resolution==="720p"?1280:null;
const even=value=>Math.max(2,Math.round(value/2)*2);

/**
 * Produce an explicit, immutable acceptance contract for one planned finishing
 * stage. This is a contract only; it does not contact a provider or mutate an asset.
 */
export function createVideoFinishingOutputAcceptanceContract({step,sourceEvidence}={}){
 if(!plain(step)||!["upscale","frame_rate","hdr"].includes(step.kind)||!plain(step.config)||!plain(sourceEvidence))
  throw new TypeError("A supported finishing step and verified source evidence are required.");
 const contract={
  version:1,stage:step.kind,stepId:String(step.id||step.kind),provider:String(step.provider||""),
  model:String(step.config.model||""),durationToleranceFrames:1,
  requiredEvidence:Object.freeze(["project-scoped input and output assets","input and output SHA-256 digests","private output asset registration","FFprobe video-stream metadata","explicit source-to-output lineage receipt"]),
  input:Object.freeze({durationSeconds:sourceEvidence.durationSeconds,width:sourceEvidence.width,height:sourceEvidence.height,frameRate:sourceEvidence.frameRate,dynamicRange:sourceEvidence.dynamicRange}),
  output:Object.freeze(step.kind==="upscale"
   ?{resolution:step.config.resolution,targetLongEdge:targetLongEdge(step.config.resolution),preserveFrameRate:true,preserveDynamicRange:true}
   :step.kind==="frame_rate"
    ?{targetFrameRate:step.config.targetFrameRate,preserveDimensions:true,preserveDynamicRange:true}
    :{requiredDynamicRange:"hdr",requiredTransferCharacteristics:Object.freeze(["smpte2084","arib-std-b67"]),preserveDimensions:true,preserveFrameRate:true}),
  failClosed:true,planningOnly:true
 };
 return Object.freeze(contract);
}

/**
 * Validate a private finishing derivative against the exact preceding asset and
 * its immutable lineage receipt. The caller must persist the accepted evidence
 * atomically with the worker's lease-fenced stage transition.
 */
export function validateVideoFinishingDerivative({contract,inputAsset,outputAsset,lineage}={}){
 const failures=[];
 const add=(code,message)=>failures.push(Object.freeze({code,message}));
 if(!plain(contract)||contract.version!==1||!["upscale","frame_rate","hdr"].includes(contract.stage))throw new TypeError("A supported finishing acceptance contract is required.");
 if(!plain(inputAsset)||!plain(outputAsset)||!plain(lineage))throw new TypeError("Input, output and lineage evidence are required.");
 for(const [label,asset] of [["input",inputAsset],["output",outputAsset]]){
  if(!HASH.test(String(asset.sha256||"")))add(label+"_sha256_missing",label+" asset must have a valid SHA-256 digest.");
  if(!String(asset.mediaType||"").startsWith("video/"))add(label+"_not_video",label+" asset must be a video.");
  if(!asset.id||!asset.ownerId||!asset.projectId)add(label+"_identity_missing",label+" asset must include asset, owner and project identities.");
 }
 if(inputAsset.id===outputAsset.id)add("asset_identity_reused","A finishing derivative must be a distinct asset; the source must never be overwritten.");
 if(inputAsset.ownerId!==outputAsset.ownerId||inputAsset.projectId!==outputAsset.projectId)add("tenant_scope_mismatch","Input and output must belong to the same owner and project.");
 if(lineage.sourceAssetId!==inputAsset.id||lineage.sourceSha256!==inputAsset.sha256||lineage.outputAssetId!==outputAsset.id||lineage.outputSha256!==outputAsset.sha256)
  add("lineage_receipt_mismatch","The lineage receipt must bind the exact input and output asset IDs and SHA-256 digests.");
 const probe=outputAsset.metadata?.probe;
 if(!plain(probe)||!plain(probe.format)||!Array.isArray(probe.streams))add("output_probe_missing","The private output must have a completed FFprobe record.");
 const stream=Array.isArray(probe?.streams)?probe.streams.find(item=>item?.codec_type==="video"):null;
 if(!plain(stream))add("output_video_stream_missing","The output probe must contain a video stream.");
 const duration=Number(probe?.format?.duration);
 const width=Number(stream?.width),height=Number(stream?.height);
 const fps=normalizeRate(stream?.avg_frame_rate)||normalizeRate(stream?.r_frame_rate);
 const range=dynamicRange(stream);
 const inputProbe=inputAsset.metadata?.probe;
 const inputStream=Array.isArray(inputProbe?.streams)?inputProbe.streams.find(item=>item?.codec_type==="video"):null;
 const inputDuration=Number(inputProbe?.format?.duration);
 const inputWidth=Number(inputStream?.width),inputHeight=Number(inputStream?.height);
 const inputFps=normalizeRate(inputStream?.avg_frame_rate)||normalizeRate(inputStream?.r_frame_rate);
 const inputRange=dynamicRange(inputStream);
 if(!finite(duration,0.01,3600))add("output_duration_invalid","The output duration must be present and positive.");
 if(!Number.isSafeInteger(width)||width<16||width>8192||!Number.isSafeInteger(height)||height<16||height>8192)add("output_dimensions_invalid","The output probe must report valid video dimensions.");
 if(fps===null)add("output_frame_rate_unknown","The output frame rate must match a supported delivery rate.");
 if(range===null)add("output_dynamic_range_unknown","The output transfer characteristic must identify SDR or HDR.");
 if(!plain(inputProbe)||!plain(inputStream)||!finite(inputDuration,0.01,3600)||!Number.isSafeInteger(inputWidth)||!Number.isSafeInteger(inputHeight)||inputFps===null||inputRange===null)
  add("input_probe_invalid","The preceding input asset must have complete, recognized FFprobe evidence.");
 if(finite(duration,0.01,3600)&&finite(inputDuration,0.01,3600)&&inputFps!==null&&Math.abs(duration-inputDuration)>1/rateNumber(inputFps)+0.02)
  add("duration_changed","Finishing output duration must remain within one input frame plus 20 ms.");
 if(Number.isSafeInteger(width)&&Number.isSafeInteger(height)&&Number.isSafeInteger(inputWidth)&&Number.isSafeInteger(inputHeight)){
  if(contract.stage==="upscale"){
   const edge=targetLongEdge(contract.output.resolution);
   const ratio=Math.max(width,height)/Math.max(1,Math.min(width,height));
   const inputRatio=Math.max(inputWidth,inputHeight)/Math.max(1,Math.min(inputWidth,inputHeight));
   if(!edge||Math.abs(Math.max(width,height)-edge)>2||Math.abs(ratio-inputRatio)>0.002)add("upscale_dimensions_mismatch","Upscale output must match the selected long-edge resolution and preserve source aspect ratio.");
  }else if(width!==inputWidth||height!==inputHeight)add("dimensions_changed","Frame-rate and HDR finishing stages must preserve the preceding verified dimensions.");
 }
 if(fps!==null&&inputFps!==null){
  if(contract.stage==="frame_rate"){
   const expected=normalizeRate(String(contract.output.targetFrameRate));
   if(expected===null||fps!==expected)add("target_frame_rate_mismatch","Frame-rate output must match the exact target frame rate in the approved plan.");
  }else if(fps!==inputFps)add("frame_rate_changed","This finishing stage must preserve the preceding verified frame rate.");
 }
 if(range!==null&&inputRange!==null){
  if(contract.stage==="hdr"&&range!=="hdr")add("hdr_output_missing","HDR finishing must produce a recognized HDR transfer characteristic.");
  if(contract.stage!=="hdr"&&range!==inputRange)add("dynamic_range_changed","Upscaling and frame-rate enhancement must preserve the preceding dynamic range.");
 }
 return Object.freeze({
  accepted:failures.length===0,stage:contract.stage,contractVersion:contract.version,
  failures:Object.freeze(failures),
  measured:Object.freeze({inputAssetId:inputAsset.id,outputAssetId:outputAsset.id,inputSha256:inputAsset.sha256,outputSha256:outputAsset.sha256,durationSeconds:Number.isFinite(duration)?duration:null,width:Number.isSafeInteger(width)?width:null,height:Number.isSafeInteger(height)?height:null,frameRate:fps,dynamicRange:range}),
  nextStageAllowed:failures.length===0,
  executionBoundary:"This validator is evidence-only. The worker must atomically persist its receipt under the current lease fence before dispatching a downstream stage."
 });
}
