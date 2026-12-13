import {createHash} from "node:crypto";
import {createNeonWorkflowNodeExecutor} from "./neon-workflow-node-executor.mjs";
import {createNeonWorkflowVideoNodeAdapter} from "./neon-workflow-video-node-adapter.mjs";
import {createNeonWorkflowImageNodeAdapter} from "./neon-workflow-image-node-adapter.mjs";
import {createNeonWorkflowImageProviderAdapters} from "./neon-workflow-image-provider-adapters.mjs";
import {createNeonWorkflowElevenLabsAdapter} from "./neon-workflow-elevenlabs-audio-adapter.mjs";
import {createNeonWorkflowElevenLabsRuntimeOptionsFactory} from "./neon-workflow-elevenlabs-runtime-options.mjs";

const MAX_REFERENCE_BYTES=10*1024*1024;
const object=value=>value!==null&&typeof value==="object"&&!Array.isArray(value);
const fail=(message,code)=>Object.assign(new Error(message),{code});

export function createNeonWorkflowPrivateImageReferenceResolver({assets,storage,fetchImpl=globalThis.fetch,timeoutMs=10000}={}){
 if(typeof assets?.get!=="function"||typeof storage?.createSignedUrl!=="function"||
  typeof storage?.endpoint!=="string"||typeof fetchImpl!=="function"||
  !Number.isInteger(timeoutMs)||timeoutMs<1000||timeoutMs>30000)
  throw new TypeError("Private workflow image references require the Neon asset registry, private storage and bounded fetch.");
 const expectedOrigin=new URL(storage.endpoint).origin;
 return async function resolveReferenceImageDataUrl({assetId,ownerId,projectId}={}){
  if(typeof assetId!=="string"||typeof ownerId!=="string"||typeof projectId!=="string")
   throw fail("Private image reference requires owner, project and asset identities.","WORKFLOW_IMAGE_REFERENCE_SCOPE_REQUIRED");
  const asset=await assets.get({assetId,ownerId,projectId});
  if(!object(asset)||asset.id!==assetId||asset.ownerId!==ownerId||asset.projectId!==projectId||
   !["image/png","image/jpeg","image/webp"].includes(asset.mediaType)||
   !Number.isSafeInteger(asset.byteSize)||asset.byteSize<1||asset.byteSize>MAX_REFERENCE_BYTES||
   !/^[a-f0-9]{64}$/i.test(String(asset.sha256||""))||typeof asset.objectPath!=="string"||asset.state!=="ready")
   throw fail("Private image reference is missing, out of tenant scope, unsupported or oversized.","WORKFLOW_IMAGE_REFERENCE_INVALID");
  const signedUrl=await storage.createSignedUrl(asset.objectPath,60);
  let url;
  try{url=new URL(signedUrl);}catch{throw fail("Private image signed URL is invalid.","WORKFLOW_IMAGE_REFERENCE_INVALID");}
  if(url.protocol!=="https:"||url.origin!==expectedOrigin||url.username||url.password||url.hash)
   throw fail("Private image signed URL is outside the configured Neon storage origin.","WORKFLOW_IMAGE_REFERENCE_INVALID");
  const controller=new AbortController();
  const timeout=setTimeout(()=>controller.abort(),timeoutMs);
  try{
   let response;
   try{response=await fetchImpl(url.toString(),{method:"GET",redirect:"error",signal:controller.signal});}
   catch(error){throw fail(error?.name==="AbortError"?"Private image reference download timed out.":"Private image reference download failed.","WORKFLOW_IMAGE_REFERENCE_READ_FAILED");}
   if(!response.ok)throw fail("Private image reference storage read was rejected.","WORKFLOW_IMAGE_REFERENCE_READ_FAILED");
   const length=Number(response.headers?.get?.("content-length")||0);
   if(length>MAX_REFERENCE_BYTES||length>0&&length!==asset.byteSize)
    throw fail("Private image reference length differs from its registered asset metadata.","WORKFLOW_IMAGE_REFERENCE_INTEGRITY_FAILED");
   const reader=response.body?.getReader?.();
   if(!reader)throw fail("Private image reference response is not stream-readable.","WORKFLOW_IMAGE_REFERENCE_READ_FAILED");
   const chunks=[];let size=0;
   while(true){
    const part=await reader.read();
    if(part.done)break;
    size+=part.value?.byteLength||0;
    if(size>MAX_REFERENCE_BYTES||size>asset.byteSize){try{await reader.cancel();}catch{}throw fail("Private image reference exceeded its registered size.","WORKFLOW_IMAGE_REFERENCE_INTEGRITY_FAILED");}
    chunks.push(Buffer.from(part.value));
   }
   const bytes=Buffer.concat(chunks,size);
   if(bytes.length!==asset.byteSize||createHash("sha256").update(bytes).digest("hex")!==String(asset.sha256).toLowerCase())
    throw fail("Private image reference failed its registered size or SHA-256 check.","WORKFLOW_IMAGE_REFERENCE_INTEGRITY_FAILED");
   return "data:"+asset.mediaType+";base64,"+bytes.toString("base64");
  }finally{clearTimeout(timeout);}
 };
}

export async function createNeonStagingWorkflowNodeExecutor({
 env=process.env,fetchImpl=globalThis.fetch,workerAdapters=[],workflowAssets,storage,authorizeJob,
 workspaceContext=null,workerId="neon-workflow-worker",providerDependencies={},workflowExecutions=null,
 workflowDubbingRepository=null,workflowProviderOperationRepository=null
}={}){
 if(!Array.isArray(workerAdapters))throw new TypeError("Neon workflow worker adapters must be an array.");
 if(typeof authorizeJob!=="function")throw new TypeError("Neon workflow composition requires project authorization.");
 const governedVideoAdapters=workerAdapters.filter(adapter=>object(adapter)&&typeof adapter.preflight==="function");
 const videoAdapter=governedVideoAdapters.length
  ?createNeonWorkflowVideoNodeAdapter({adapters:governedVideoAdapters,authorizeJob,workerId})
  :null;
 let imageAdapter=null;
 if(workflowAssets&&storage){
  const resolveReferenceImageDataUrl=createNeonWorkflowPrivateImageReferenceResolver({assets:workflowAssets,storage,fetchImpl});
  const imageProviders=createNeonWorkflowImageProviderAdapters({
   env,resolveReferenceImageDataUrl,
   resolveGeminiActualCost:providerDependencies.resolveGeminiImageActualCost||null,
   resolveFalActualCost:providerDependencies.resolveFalImageActualCost||null
  });
  if(imageProviders.length){
   imageAdapter=createNeonWorkflowImageNodeAdapter({adapters:imageProviders,assets:workflowAssets,storage,authorizeJob});
  }
 }
 let audioAdapter=null;
 const buildElevenLabsOptions=createNeonWorkflowElevenLabsRuntimeOptionsFactory({env,fetchImpl});
 if(buildElevenLabsOptions){
  if(!workflowExecutions||!workflowDubbingRepository||!workflowProviderOperationRepository||!workflowAssets||!storage||
   typeof workflowExecutions.checkReadiness!=="function"||typeof workflowDubbingRepository.checkReadiness!=="function"||
   typeof workflowProviderOperationRepository.checkReadiness!=="function"||typeof workflowAssets.checkReadiness!=="function"||
   typeof storage.checkReadiness!=="function"){
   throw new Error("ElevenLabs workflow execution is enabled but its durable Neon execution, dubbing, provider-operation, asset and private-storage repositories are not composed.");
  }
  const readiness=await Promise.all([workflowExecutions.checkReadiness(),workflowDubbingRepository.checkReadiness(),
   workflowProviderOperationRepository.checkReadiness(),workflowAssets.checkReadiness(),storage.checkReadiness()]);
  if(readiness.some(result=>result?.ready!==true)){
   throw new Error("ElevenLabs workflow execution cannot start until its Neon operation journal, dubbing lifecycle, workflow assets and private storage are ready.");
  }
  const audioOptions=await buildElevenLabsOptions({storage,workflowAssets,workflowExecutions,workflowDubbingRepository,
   workflowProviderOperationRepository,authorizeJob});
  audioAdapter=createNeonWorkflowElevenLabsAdapter(audioOptions);
 }
 const execute=createNeonWorkflowNodeExecutor({
  assets:workflowAssets,storage,workspaceContext,videoAdapter,imageAdapter,
  audioAdapter,translationAdapter:null
 });
 Object.defineProperty(execute,"audioAdapter",{value:audioAdapter});
 Object.defineProperty(execute,"composition",{value:Object.freeze({
  video:videoAdapter!==null,image:imageAdapter!==null,audio:audioAdapter!==null,translation:false,
  workspace:typeof workspaceContext==="function",privateImageReferences:imageAdapter!==null
 })});
 return execute;
}
