import {createHash} from "node:crypto";
import {createWriteStream} from "node:fs";
import {mkdtemp,rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {pipeline} from "node:stream/promises";
import {Transform} from "node:stream";
import {createCloudTimelineExecutor} from "./cloud-timeline-executor.mjs";
import {renderCloudTimeline} from "./cloud-ffmpeg-timeline-renderer.mjs";

const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const HASH=/^[a-f0-9]{64}$/i;
const object=value=>value!==null&&typeof value==="object"&&!Array.isArray(value);
const blocked=(message,code)=>Object.assign(new Error(message),{code,blocked:true});
function deterministicAssetId(value){
 const hex=createHash("sha1").update(String(value)).digest("hex").slice(0,32).split("");
 hex[12]="5";hex[16]=(parseInt(hex[16],16)&3|8).toString(16);
 const raw=hex.join("");
 return raw.slice(0,8)+"-"+raw.slice(8,12)+"-"+raw.slice(12,16)+"-"+raw.slice(16,20)+"-"+raw.slice(20);
}
function referencedTimeline(workspace,timelineId,projectId){
 const timeline=workspace?.document?.timelineDocuments?.[timelineId];
 if(!object(timeline)||timeline.id!==timelineId||timeline.projectId!==projectId||
    !Number.isSafeInteger(timeline.revision)||timeline.revision<1||
    !Array.isArray(timeline.tracks)||timeline.tracks.length>100||
    !Array.isArray(timeline.markers)||timeline.markers.length>20000){
  throw blocked("The saved project timeline is missing or does not match the authorized project.","WORKFLOW_TIMELINE_NOT_FOUND");
 }
 return timeline;
}
function safeSignedUrl(value){
 let url;
 try{url=new URL(value);}catch{throw blocked("Private timeline source returned an invalid signed URL.","WORKFLOW_TIMELINE_SOURCE_URL_INVALID");}
 if(url.protocol!=="https:"||url.username||url.password||url.hash)throw blocked("Private timeline source returned an unsafe signed URL.","WORKFLOW_TIMELINE_SOURCE_URL_INVALID");
 return url.href;
}

/**
 * Executes a saved, revision-pinned project timeline inside the durable Neon
 * workflow lease. Source bytes are re-hashed after private download; rendered
 * output is published to the Neon asset registry with a deterministic
 * publication identity, then compute settlement is required before completion.
 */
export function createNeonWorkflowTimelineAdapter({
 assets,storage,timelineWorkspaceContext,beginTimelineRender,markTimelineRenderSubmitting,markTimelineRenderReconciliationRequired,settleTimelineRender,renderTimeline=renderCloudTimeline,
 probeOutput,c2paPreserver,fetchImpl=globalThis.fetch,tempRoot=tmpdir(),maxAssetBytes=250*1024*1024,
 maxOutputBytes=250*1024*1024,timeoutMs=30000
}={}){
 if(!assets||typeof assets.get!=="function"||typeof assets.register!=="function")throw new TypeError("Neon timeline adapter requires the tenant-scoped PostgreSQL asset repository.");
 if(!storage||typeof storage.createSignedUrl!=="function"||typeof storage.uploadFile!=="function"||typeof storage.verifyObject!=="function")throw new TypeError("Neon timeline adapter requires private signed-read, verified upload and object-integrity storage.");
 if(typeof timelineWorkspaceContext!=="function")throw new TypeError("Neon timeline adapter requires the read-only Core PostgreSQL project timeline workspace resolver.");
 if(typeof beginTimelineRender!=="function"||typeof markTimelineRenderSubmitting!=="function"||typeof markTimelineRenderReconciliationRequired!=="function"||typeof settleTimelineRender!=="function")throw new TypeError("Neon timeline adapter requires a durable pre-render compute journal and measured-cost settlement.");
 if(typeof renderTimeline!=="function"||typeof fetchImpl!=="function")throw new TypeError("Neon timeline adapter requires a renderer and fetch implementation.");
 if(!Number.isSafeInteger(maxAssetBytes)||maxAssetBytes<1||maxAssetBytes>250*1024*1024||
    !Number.isSafeInteger(maxOutputBytes)||maxOutputBytes<1||maxOutputBytes>250*1024*1024||
    !Number.isInteger(timeoutMs)||timeoutMs<1000||timeoutMs>120000)throw new TypeError("Neon timeline adapter limits are invalid.");

 async function materialize({ownerId,projectId,assetId,signal=null}){
  const asset=await assets.get({assetId,ownerId,projectId});
  if(!asset||asset.ownerId!==ownerId||asset.projectId!==projectId||asset.state!=="ready"||
     !HASH.test(String(asset.sha256||""))||!Number.isSafeInteger(Number(asset.byteSize))||
     Number(asset.byteSize)<1||Number(asset.byteSize)>maxAssetBytes||
     typeof asset.mediaType!=="string"||typeof asset.objectPath!=="string"||
     !asset.objectPath.startsWith(ownerId+"/"+projectId+"/"+assetId+"/")){
   throw blocked("Timeline source asset is not a verified ready private asset in this project.","WORKFLOW_TIMELINE_SOURCE_ASSET_INVALID");
  }
  const signed=safeSignedUrl(await storage.createSignedUrl(asset.objectPath,300));
  const directory=await mkdtemp(join(tempRoot,"ev-neon-timeline-source-"));
  const path=join(directory,"source-"+assetId);
  const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),timeoutMs);
  const digest=createHash("sha256");let size=0;
  try{
   const downloadSignal=signal?AbortSignal.any([controller.signal,signal]):controller.signal;
   const response=await fetchImpl(signed,{method:"GET",redirect:"error",signal:downloadSignal});
   if(!response.ok||!response.body)throw blocked("Private timeline source download failed.","WORKFLOW_TIMELINE_SOURCE_DOWNLOAD_FAILED");
   const responseType=String(response.headers?.get?.("content-type")||"").split(";")[0].trim().toLowerCase();
   if(responseType&&responseType!==asset.mediaType.toLowerCase())throw blocked("Private timeline source media type does not match its registered asset.","WORKFLOW_TIMELINE_SOURCE_MEDIA_TYPE_MISMATCH");
   const declared=Number(response.headers?.get?.("content-length")||0);
   if(declared>maxAssetBytes)throw blocked("Timeline source exceeds the configured download limit.","WORKFLOW_TIMELINE_SOURCE_TOO_LARGE");
   const meter=new Transform({transform(chunk,encoding,callback){
    size+=chunk.length;
    if(size>maxAssetBytes){callback(blocked("Timeline source exceeds the configured download limit.","WORKFLOW_TIMELINE_SOURCE_TOO_LARGE"));return;}
    digest.update(chunk);callback(null,chunk);
   }});
   await pipeline(response.body,meter,createWriteStream(path,{flags:"wx"}),{signal:downloadSignal});
   const sha256=digest.digest("hex");
   if(size!==Number(asset.byteSize)||sha256!==asset.sha256.toLowerCase()){
    throw blocked("Timeline source bytes failed the registered size or SHA-256 check.","WORKFLOW_TIMELINE_SOURCE_INTEGRITY_MISMATCH");
   }
   let cleaned=false;
   return {path,size,sha256,asset:{id:asset.id,ownerId,projectId,originalName:asset.originalName,
    mediaType:asset.mediaType,sha256:asset.sha256,size:Number(asset.byteSize),metadata:asset.metadata||{}},
    async cleanup(){if(cleaned)return;cleaned=true;await rm(directory,{recursive:true,force:true});}};
  }catch(error){
   await rm(directory,{recursive:true,force:true}).catch(()=>{});
   if(error?.name==="AbortError")throw blocked("Private timeline source download timed out.","WORKFLOW_TIMELINE_SOURCE_TIMEOUT");
   throw error;
  }finally{clearTimeout(timer);}
 }

 async function publish({ownerId,projectId,filename,mediaType,path,metadata={},publicationKey,signal,assertLease=async()=>true}={}){
  if(!UUID.test(String(ownerId||""))||!UUID.test(String(projectId||""))||
     typeof publicationKey!=="string"||!publicationKey.trim()||typeof filename!=="string"||
     typeof mediaType!=="string"||!object(metadata))throw blocked("Timeline output publication scope is invalid.","WORKFLOW_TIMELINE_PUBLICATION_INVALID");
  if(signal?.aborted)throw blocked("Timeline render was cancelled before output publication.","WORKFLOW_CANCELLED");
  await assertLease();
  const assetId=deterministicAssetId("neon-timeline:"+publicationKey);
  const existing=await assets.get({assetId,ownerId,projectId});
  const expectedSha=String(metadata.sha256||"").toLowerCase();
  if(existing){
   if(existing.sha256!==expectedSha||!Number.isSafeInteger(Number(existing.byteSize))||Number(existing.byteSize)<1||
      existing.mediaType!==mediaType||existing.metadata?.publicationKey!==publicationKey){
    throw blocked("A prior timeline publication with this idempotency key has different immutable output evidence.","WORKFLOW_TIMELINE_PUBLICATION_CONFLICT");
   }
   await storage.verifyObject(existing.objectPath,{expectedSize:Number(existing.byteSize),expectedSha256:existing.sha256,
    contentType:existing.mediaType,expectedMetadata:{ownerId,projectId,assetId,expectedSize:Number(existing.byteSize)}});
   return {id:existing.id,assetId:existing.id,ownerId,projectId,mediaType:existing.mediaType,
    byteSize:Number(existing.byteSize),size:Number(existing.byteSize),sha256:existing.sha256,
    originalName:existing.originalName,metadata:existing.metadata||{},state:existing.state};
  }
  const objectPath=ownerId+"/"+projectId+"/"+assetId+"/timeline-render.mp4";
  try{
   const stored=await storage.uploadFile(objectPath,path,mediaType,{signal});
   if(stored.sha256!==expectedSha||!Number.isSafeInteger(stored.size)||stored.size<1)throw blocked("Timeline output changed during private upload.","WORKFLOW_TIMELINE_OUTPUT_INTEGRITY_MISMATCH");
   await assertLease();
   if(signal?.aborted)throw blocked("Timeline render was cancelled before asset registration.","WORKFLOW_CANCELLED");
   await assets.register({assetId,ownerId,projectId,objectPath,mediaType,byteSize:stored.size,sha256:stored.sha256,
    originalName:filename,metadata:{...metadata,byteSize:stored.size,publicationKey,workflowJobId:metadata.workflowJobId,workflowRunId:metadata.workflowRunId}});
   const ready=await assets.get({assetId,ownerId,projectId});
   if(!ready||ready.state!=="ready"||ready.sha256!==expectedSha||Number(ready.byteSize)!==stored.size){
    throw blocked("Timeline output registration did not return a verified private asset.","WORKFLOW_TIMELINE_OUTPUT_REGISTRATION_FAILED");
   }
   return {id:ready.id,assetId:ready.id,ownerId,projectId,mediaType:ready.mediaType,
    byteSize:Number(ready.byteSize),size:Number(ready.byteSize),sha256:ready.sha256,
    originalName:ready.originalName,metadata:ready.metadata||{},state:ready.state};
  }catch(error){
   // Keep an uploaded object when registration/read-back is ambiguous. Removing it
   // could leave a committed PostgreSQL asset pointing at missing bytes; the
   // existing storage reconciliation path owns orphan cleanup.
   throw error;
  }
 }

 const createTimelineExecutor=(ownerId,projectId,signal,workspaceSnapshot=null)=>createCloudTimelineExecutor({
  timelines:Object.freeze({async get({ownerId:actorId,timelineId}={}){
   if(actorId!==ownerId||!UUID.test(String(ownerId||""))||!UUID.test(String(projectId||""))||
      typeof timelineId!=="string"||!timelineId.trim()||timelineId.length>256)return null;
   const workspace=workspaceSnapshot||await timelineWorkspaceContext({ownerId,projectId});
   if(!workspace||workspace.projectId!==projectId)return null;
   const timeline=referencedTimeline(workspace,timelineId,projectId);
   return{id:timeline.id,projectId,revision:timeline.revision,timeline};
  }}),
  mediaIO:Object.freeze({materialize:({ownerId:actorId,assetId})=>materialize({ownerId:actorId,projectId,assetId,signal}),publish}),
  renderTimeline,...(typeof probeOutput==="function"?{probeOutput}:{}),...(typeof c2paPreserver==="function"?{c2paPreserver}:{}),
  tempRoot,maxAssets:500,maxOutputBytes});
 return Object.freeze({
  provider:"ffmpeg",supported:true,supportedKinds:Object.freeze(["timeline"]),
  async execute({node,values={},job,run,signal,assertLease=async()=>true,onProgress=()=>{}}={}){
   if(!object(node)||node.kind!=="timeline"||typeof node.id!=="string"||!node.id.trim())throw blocked("Timeline workflow node identity is invalid.","WORKFLOW_NODE_INVALID");
   const ownerId=job?.owner_id,projectId=job?.project_id;
   if(!UUID.test(String(ownerId||""))||!UUID.test(String(projectId||""))||
      run?.ownerId!==ownerId||run?.projectId!==projectId||!UUID.test(String(job?.id||""))||!UUID.test(String(run?.id||""))){
    throw blocked("Timeline render requires matching immutable job/run owner and project scope.","WORKFLOW_TENANT_SCOPE_MISMATCH");
   }
   const config=object(node.config)?node.config:{};
   const timelineId=config.timelineId??values.timelineId;
   const timelineRevision=Number(config.timelineRevision??values.timelineRevision);
   if(typeof timelineId!=="string"||!timelineId.trim()||timelineId.length>256||
      !Number.isSafeInteger(timelineRevision)||timelineRevision<1)throw blocked("Timeline node requires a saved timeline ID and positive revision.","WORKFLOW_TIMELINE_REVISION_REQUIRED");
   if(signal?.aborted)throw blocked("Timeline render was cancelled before execution.","WORKFLOW_CANCELLED");
   await assertLease();
   const operationContext=await beginTimelineRender({job,run,node,assertLease});
   if(!object(operationContext)||!["new","completed"].includes(operationContext.state))
    throw blocked("Timeline compute operation could not be admitted by the durable provider-operation journal.","WORKFLOW_TIMELINE_COMPUTE_JOURNAL_INVALID");
   if(operationContext.state==="completed"){
    const saved=operationContext.result;
    if(!object(saved)||saved.provider!=="ffmpeg"||saved.model!=="cloud-timeline-renderer"||saved.operation!=="timeline_render"||
       saved.timelineId!==timelineId||Number(saved.timelineRevision)!==timelineRevision||
       !UUID.test(String(saved.assetId||""))||!HASH.test(String(saved.sha256||""))||
       !Number.isSafeInteger(Number(saved.byteSize))||Number(saved.byteSize)<1||
       !Number.isFinite(Number(saved.processingMs))||!Number.isFinite(Number(saved.actualAmount))||
       saved.currency!=="USD"||saved.evidenceType!=="provider_task_receipt"||
       typeof saved.providerTaskId!=="string"||!saved.providerTaskId.trim()||
       typeof saved.evidenceId!=="string"||!saved.evidenceId.trim()||
       typeof saved.evidenceReference!=="string"||!saved.evidenceReference.trim())
     throw blocked("Previously completed timeline compute receipt is invalid or does not match the pinned timeline revision.","WORKFLOW_TIMELINE_COMPUTE_RECEIPT_INVALID");
    const existing=await assets.get({assetId:saved.assetId,ownerId,projectId});
    const metadata=existing?.metadata||{};
    if(!existing||existing.ownerId!==ownerId||existing.projectId!==projectId||existing.state!=="ready"||
       existing.sha256!==saved.sha256||Number(existing.byteSize)!==Number(saved.byteSize)||
       existing.mediaType!==saved.mediaType||metadata.publicationKey!==job.id+":"+node.id+":output:v1"||
       metadata.timelineId!==timelineId||Number(metadata.timelineRevision)!==timelineRevision)
     throw blocked("Previously settled timeline output is no longer the same verified private project asset.","WORKFLOW_TIMELINE_COMPUTE_OUTPUT_MISMATCH");
    await storage.verifyObject(existing.objectPath,{expectedSize:Number(existing.byteSize),expectedSha256:existing.sha256,
     contentType:existing.mediaType,expectedMetadata:{ownerId,projectId,assetId:existing.id,expectedSize:Number(existing.byteSize)}});
    const outputAsset={id:existing.id,assetId:existing.id,ownerId,projectId,mediaType:existing.mediaType,
     byteSize:Number(existing.byteSize),size:Number(existing.byteSize),sha256:existing.sha256,
     originalName:existing.originalName,metadata,state:existing.state};
    await assertLease();
    if(signal?.aborted)throw blocked("Timeline render was cancelled after its previously settled output was recovered.","WORKFLOW_CANCELLED");
    return Object.freeze({provider:"ffmpeg",model:"cloud-timeline-renderer",operation:"timeline.render",
     timelineId,timelineRevision,assetId:existing.id,assetIds:Object.freeze([existing.id]),mediaType:existing.mediaType,
     sha256:existing.sha256,byteSize:Number(existing.byteSize),render:saved.render||metadata.render||{},
     probeValidation:saved.probeValidation||metadata.probeValidation,c2paPreservation:saved.c2paPreservation||metadata.c2paPreservation,
     settled:true,actualAmount:Number(saved.actualAmount),currency:"USD",evidenceId:saved.evidenceId,
     evidenceReference:saved.evidenceReference,evidenceType:"provider_task_receipt",providerTaskId:saved.providerTaskId,
     processingMs:Number(saved.processingMs),startedAt:saved.startedAt||null,completedAt:saved.completedAt||null});
   }
   const workspace=await timelineWorkspaceContext({ownerId,projectId});
   if(!workspace||workspace.projectId!==projectId)throw blocked("Authorized project timeline workspace is unavailable.","WORKFLOW_TIMELINE_NOT_FOUND");
   const pinnedTimeline=referencedTimeline(workspace,timelineId,projectId);
   if(pinnedTimeline.revision!==timelineRevision)throw blocked("The saved timeline revision changed after this workflow node was configured.","CLOUD_TIMELINE_REVISION_CHANGED");
   const marked=await markTimelineRenderSubmitting({operationContext,assertLease});
   if(!object(marked)||marked.started!==true)throw blocked("FFmpeg compute journal did not enter its in-flight state.","WORKFLOW_TIMELINE_COMPUTE_JOURNAL_NOT_STARTED");
   const startedAt=new Date().toISOString(),started=Date.now();
   const executeTimeline=createTimelineExecutor(ownerId,projectId,signal,workspace);
   let result,settlement,completedAt,processingMs;
   try{
    result=await executeTimeline({job:{id:job.id+":"+node.id,owner_id:ownerId,project_id:projectId,job_type:"timeline.render",
     lease_owner:job.lease_owner,lease_token:job.lease_token,input:{timelineId,timelineRevision}},
     signal,onProgress,assertLease});
    await assertLease();
    // Once the private output exists, reconcile its measured compute even if a
    // cancellation arrived during publication; never leave completed work unbilled.
    completedAt=new Date().toISOString();
    processingMs=Math.max(1,Date.now()-started);
    settlement=await settleTimelineRender({job,run,node,outputAsset:result.outputAsset,result,processingMs,startedAt,completedAt,signal,assertLease,operationContext});
    if(!object(settlement)||settlement.settled!==true||!Number.isFinite(settlement.actualAmount)||settlement.actualAmount<0||
       settlement.currency!=="USD"||typeof settlement.evidenceId!=="string"||!settlement.evidenceId.trim()||
       typeof settlement.evidenceReference!=="string"||!settlement.evidenceReference.trim()||
       typeof settlement.providerTaskId!=="string"||!settlement.providerTaskId.trim()){
     throw blocked("Timeline output was privately published but its measured compute cost was not durably settled.","WORKFLOW_TIMELINE_SETTLEMENT_UNVERIFIED");
    }
   }catch(error){
    await markTimelineRenderReconciliationRequired({operationContext,errorCode:error?.code||"FFMPEG_TIMELINE_RENDER_AMBIGUOUS"}).catch(()=>{});
    throw error;
   }
   await assertLease();
   if(signal?.aborted)throw blocked("Timeline render was cancelled after its measured compute was settled.","WORKFLOW_CANCELLED");
   return Object.freeze({provider:"ffmpeg",model:"cloud-timeline-renderer",operation:"timeline.render",
    timelineId:result.timelineId,timelineRevision:result.timelineRevision,
    assetId:result.outputAsset.id??result.outputAsset.assetId,assetIds:Object.freeze([result.outputAsset.id??result.outputAsset.assetId]),
    mediaType:result.outputAsset.mediaType,sha256:result.sha256,byteSize:result.byteSize,
    render:result.render,probeValidation:result.probeValidation,c2paPreservation:result.c2paPreservation,
    settled:true,actualAmount:settlement.actualAmount,currency:"USD",evidenceId:settlement.evidenceId,
    evidenceReference:settlement.evidenceReference,evidenceType:"provider_task_receipt",providerTaskId:settlement.providerTaskId,
    processingMs,startedAt,completedAt});
  }
 });
}
