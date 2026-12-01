import { createElevenLabsAudioAdapter } from "./elevenlabs-audio-adapter.mjs";

const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const fail=(message,code)=>Object.assign(new Error(message),{code});
const boundedId=(value,label)=>{if(typeof value!=="string"||!UUID.test(value))throw fail(label+" must be a canonical UUID.","ELEVENLABS_SCOPE_REQUIRED");return value;};

/**
 * Standard Neon staging composition for the governed Dubbing v2 adapter.
 * Financial approvals remain injected from the platform's owner-controlled
 * governance service; this factory wires those controls to the durable audio
 * repository and private asset/storage boundary without inventing a fallback.
 */
export function createNeonStagingElevenLabsAudioAdapter({
 env=process.env,provider,batch178Repositories,workerId,fetchImpl=globalThis.fetch,
 governance,rateCards=governance?.rateCards,timeoutMs=60000,maxSourceBytes=50*1024*1024
}={}){
 if(env.NEON_STAGING_RUNTIME_ENABLED!=="true"||env.ELEVENLABS_DUBBING_WEBHOOK_WORKER_ENABLED!=="true")
  throw fail("ElevenLabs composition requires the explicitly enabled Neon staging dubbing worker.","ELEVENLABS_DUBBING_WORKER_DISABLED");
 if(env.ELEVENLABS_AUDIO_ENABLED!=="true"||env.ELEVENLABS_AUDIO_ALLOW_REMOTE!=="true")
  throw fail("ElevenLabs audio and remote execution must both be explicitly enabled after pricing and data review.","ELEVENLABS_REMOTE_DISABLED");
 if(typeof workerId!=="string"||!workerId.trim()||workerId.length>128)
  throw fail("ElevenLabs composition requires a bounded dedicated worker identity.","ELEVENLABS_WORKER_ID_INVALID");
 if(typeof fetchImpl!=="function"||!String(env.ELEVENLABS_API_KEY||"").trim()||!provider?.assets||typeof provider.assets.get!=="function"||
  typeof provider.assets.createSignedUrl!=="function"||typeof provider.ingestPrivateAudio!=="function")
  throw fail("Neon staging provider composition must expose authorized private assets and FFprobe-backed audio ingestion.","ELEVENLABS_PRIVATE_INGESTION_REQUIRED");
 if(!Number.isInteger(timeoutMs)||timeoutMs<1000||timeoutMs>120000||
  !Number.isSafeInteger(maxSourceBytes)||maxSourceBytes<1024||maxSourceBytes>512*1024*1024)
  throw fail("ElevenLabs source download bounds are invalid.","ELEVENLABS_SOURCE_MEDIA_INVALID");
 const audio=batch178Repositories?.audio;
 const repositoryMethods=["recordDubbingSubmission","persistDubbingTask","markDubbingSubmissionFailure","getDubbingTask","getDubbingProject",
  "claimDubbingCompletion","renewDubbingCompletion","checkpointDubbingOutput","markDubbingState"];
 if(!audio||repositoryMethods.some(name=>typeof audio[name]!=="function"))
  throw fail("Batch 178 Neon audio repository is incomplete; dubbing worker cannot start.","ELEVENLABS_DUBBING_REPOSITORY_REQUIRED");
 const governanceMethods=["authorizeAndReserve","settleActualCost","releaseReservation","resolveVoice","hasDubbingEnterpriseEntitlement"];
 if(!governance||governanceMethods.some(name=>typeof governance[name]!=="function"))
  throw fail("ElevenLabs requires the explicit owner-scoped approval, customer-credit, provider-budget, consent and settlement governance contract.","ELEVENLABS_GOVERNANCE_REQUIRED");
 let storageHost;
 try{
  const endpoint=new URL(String(env.NEON_STORAGE_ENDPOINT||""));
  if(endpoint.protocol!=="https:"||endpoint.username||endpoint.password||endpoint.port||endpoint.search||endpoint.hash||endpoint.pathname!=="/")
   throw new Error();
  storageHost=endpoint.hostname;
 }catch{throw fail("Neon private storage endpoint is missing or invalid for signed source delivery.","ELEVENLABS_STORAGE_CONFIGURATION_REQUIRED");}

 async function signedAsset({assetId,ownerId,projectId,action}={}){
  boundedId(ownerId,"Owner ID");boundedId(projectId,"Project ID");boundedId(assetId,"Asset ID");
  if(!["dubbing_source","audio_read","transcription_source","forced_alignment_source"].includes(action))throw fail("Private asset action is not allowed for the ElevenLabs composition.","ELEVENLABS_SOURCE_ASSET_REQUIRED");
  const asset=await provider.assets.get({ownerId,assetId});
  if(!asset||asset.ownerId!==ownerId||asset.projectId!==projectId)
   return Object.freeze({authorized:false,ownerId,projectId});
  const durationSeconds=Number(asset.metadata?.durationSeconds);
  const signed=await provider.assets.createSignedUrl({ownerId,assetId,expiresIn:300});
  const url=new URL(signed?.url||"");
  if(signed?.asset?.id!==asset.id||signed.asset.ownerId!==ownerId||signed.asset.projectId!==projectId||
   url.protocol!=="https:"||url.hostname!==storageHost||url.username||url.password||url.port||url.hash)
   throw fail("Private asset signer returned a URL outside the configured Neon storage origin or asset scope.","ELEVENLABS_SOURCE_ASSET_REQUIRED");
  return Object.freeze({
   authorized:true,ownerId,projectId,assetId:asset.id,name:asset.name,mediaType:asset.mediaType,
   durationSeconds:Number.isFinite(durationSeconds)?durationSeconds:null,downloadUrl:url.toString()
  });
 }
 async function readPrivateAudio({assetId,ownerId,projectId,action}={}){
  const asset=await signedAsset({assetId,ownerId,projectId,action});
  if(asset.authorized!==true)throw fail("Private audio source is not authorized for this project.","ELEVENLABS_SOURCE_ASSET_REQUIRED");
  let response;
  try{response=await fetchImpl(asset.downloadUrl,{redirect:"error",signal:AbortSignal.timeout(Math.min(timeoutMs,30000))});}
  catch{throw fail("Private source media could not be downloaded from the configured Neon storage origin.","ELEVENLABS_SOURCE_DOWNLOAD_FAILED");}
  if(!response.ok)throw fail("Private source media download failed.","ELEVENLABS_SOURCE_DOWNLOAD_FAILED");
  const declared=Number(response.headers?.get?.("content-length")||0);
  if(declared>maxSourceBytes||!response.body?.getReader)throw fail("Private source media exceeds the bounded input size or cannot be streamed safely.","ELEVENLABS_SOURCE_MEDIA_INVALID");
  const reader=response.body.getReader(),chunks=[];let total=0;
  try{
   while(true){
    const {done,value}=await reader.read();if(done)break;
    total+=value.byteLength;
    if(total>maxSourceBytes){await reader.cancel().catch(()=>{});throw fail("Private source media exceeds the bounded ElevenLabs input size.","ELEVENLABS_SOURCE_MEDIA_INVALID");}
    chunks.push(Buffer.from(value));
   }
  }finally{reader.releaseLock();}
  if(total<4)throw fail("Private source media is empty or exceeds the bounded ElevenLabs input size.","ELEVENLABS_SOURCE_MEDIA_INVALID");
  const bytes=Buffer.concat(chunks,total);
  const returnedMime=String(response.headers?.get?.("content-type")||asset.mediaType).split(";")[0].trim().toLowerCase();
  if(returnedMime!==asset.mediaType)throw fail("Private source media content type does not match its authorized asset metadata.","ELEVENLABS_SOURCE_MEDIA_INVALID");
  return Object.freeze({bytes,mimeType:asset.mediaType,filename:asset.name});
 }

 return createElevenLabsAudioAdapter({
  apiKey:env.ELEVENLABS_API_KEY,
  enabled:true,allowRemote:true,fetchImpl,timeoutMs,
  authorizeAndReserve:governance.authorizeAndReserve,
  settleActualCost:governance.settleActualCost,
  releaseReservation:governance.releaseReservation,
  resolveVoice:governance.resolveVoice,
  hasDubbingEnterpriseEntitlement:governance.hasDubbingEnterpriseEntitlement,
  ingestPrivateAudio:args=>provider.ingestPrivateAudio(args),
  resolveAuthorizedAsset:signedAsset,
  readPrivateAudio,
  persistDubbingTask:args=>audio.persistDubbingTask(args),
  recordDubbingSubmission:args=>audio.recordDubbingSubmission(args),
  markDubbingSubmissionFailure:args=>audio.markDubbingSubmissionFailure(args),
  resolveDubbingProject:args=>audio.getDubbingProject({providerProjectId:args.providerProjectId,ownerId:args.ownerId,projectScopeId:args.projectScopeId}),
  getDubbingTask:args=>audio.getDubbingTask(args),
  claimDubbingCompletion:args=>audio.claimDubbingCompletion(args),
  renewDubbingCompletion:args=>audio.renewDubbingCompletion(args),
  checkpointDubbingOutput:args=>audio.checkpointDubbingOutput(args),
  markDubbingState:args=>audio.markDubbingState(args),
  allowedSourceHosts:[storageHost],rateCards
 });
}
