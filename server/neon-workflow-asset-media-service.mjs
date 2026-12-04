const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const TYPES=new Set(["media.probe","media.thumbnail","media.audio_extract","media.proxy","media.transcode"]);
const plain=value=>value!==null&&typeof value==="object"&&!Array.isArray(value);
const fail=(code,message)=>Object.assign(new Error(message),{code});
function requiredId(value,label){if(!UUID.test(String(value||"")))throw fail("WORKFLOW_ASSET_MEDIA_ID_INVALID",label+" must be a UUID.");return String(value);}
function normalizeInput(jobType,input){
 if(input===undefined||input===null)input={};
 if(!plain(input)||JSON.stringify(input).length>8192)throw fail("WORKFLOW_ASSET_MEDIA_INPUT_INVALID","Media job input must be a bounded JSON object.");
 const allowed={
  "media.probe":[],
  "media.thumbnail":["width","height"],
  "media.audio_extract":["format","bitrate"],
  "media.proxy":["width","height"],
  "media.transcode":["format","quality"]
 }[jobType];
 for(const key of Object.keys(input))if(!allowed.includes(key))throw fail("WORKFLOW_ASSET_MEDIA_INPUT_INVALID","This media operation does not accept the supplied option.");
 for(const key of ["width","height"])if(input[key]!==undefined&&(!Number.isInteger(input[key])||input[key]<64||input[key]>3840))throw fail("WORKFLOW_ASSET_MEDIA_INPUT_INVALID","Media dimensions must be between 64 and 3840 pixels.");
 if(input.format!==undefined&&!["mp3","wav","mp4","webm"].includes(input.format))throw fail("WORKFLOW_ASSET_MEDIA_INPUT_INVALID","Media output format is not supported.");
 if(input.bitrate!==undefined&&!["96k","128k","160k","192k","256k","320k"].includes(input.bitrate))throw fail("WORKFLOW_ASSET_MEDIA_INPUT_INVALID","Audio bitrate is not supported.");
 if(input.quality!==undefined&&(!Number.isInteger(input.quality)||input.quality<18||input.quality>30))throw fail("WORKFLOW_ASSET_MEDIA_INPUT_INVALID","Transcode quality must be between 18 and 30.");
 return Object.freeze({...input});
}

/** Project-authorized enqueue, listing and cancellation for bounded local media operations. */
export function createNeonWorkflowAssetMediaService({repository,authorizeProjectWrite,authorizeProjectRead}={}){
 for(const [name,fn] of [["enqueueJob",repository?.enqueueJob],["listJobs",repository?.listJobs],["cancelJob",repository?.cancelJob],["getAsset",repository?.getAsset]])
  if(typeof fn!=="function")throw new Error("Neon workflow media service requires repository."+name+".");
 if(typeof authorizeProjectWrite!=="function"||typeof authorizeProjectRead!=="function")
  throw new Error("Neon workflow media service requires project read and write authorization.");
 async function authorize(fn,actorId,projectId){
  requiredId(actorId,"Actor ID");requiredId(projectId,"Project ID");
  const result=await fn({actorId,projectId});
  if(result===false||result?.allowed===false)throw fail("WORKFLOW_ASSET_PROJECT_FORBIDDEN","Project not found or media permission denied.");
  return true;
 }
 return Object.freeze({
  async enqueue({actorId,projectId,sourceAssetId,jobType,input={},idempotencyKey}={}){
   if(!TYPES.has(jobType))throw fail("WORKFLOW_ASSET_MEDIA_OPERATION_UNSUPPORTED","This media operation is not enabled.");
   const normalized=normalizeInput(jobType,input);
   requiredId(sourceAssetId,"Source asset ID");
   await authorize(authorizeProjectWrite,actorId,projectId);
   const source=await repository.getAsset({ownerId:actorId,projectId,assetId:sourceAssetId});
   if(!source||source.state!=="ready"||source.ownerId!==actorId||source.projectId!==projectId)
    throw fail("WORKFLOW_ASSET_MEDIA_SOURCE_NOT_FOUND","Source asset not found in this project.");
   const result=await repository.enqueueJob({ownerId:actorId,projectId,sourceAssetId,jobType,input:normalized,idempotencyKey});
   return Object.freeze({...result,sourceAssetId,projectId});
  },
  async list({actorId,projectId,limit=50}={}){
   await authorize(authorizeProjectRead,actorId,projectId);
   const jobs=await repository.listJobs({ownerId:actorId,projectId,limit});
   return Object.freeze({jobs,projectId});
  },
  async cancel({actorId,projectId,jobId}={}){
   requiredId(jobId,"Media job ID");
   await authorize(authorizeProjectWrite,actorId,projectId);
   const cancelled=await repository.cancelJob({jobId,ownerId:actorId,projectId});
   return Object.freeze({jobId,cancelled,projectId});
  }
 });
}
