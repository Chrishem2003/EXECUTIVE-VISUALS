import { createHash, createHmac, timingSafeEqual } from "node:crypto";

const MAX_BODY_BYTES=256*1024;
const MAX_CLOCK_SKEW_SECONDS=30*60;
const EVENT_TYPES=new Set([
 "dubbing_project_ready","dubbing_project_failed",
 "dubbing_language_completed","dubbing_language_failed"
]);
const fail=(message,code,status=400)=>Object.assign(new Error(message),{code,status});
const object=value=>value!==null&&typeof value==="object"&&!Array.isArray(value);
const providerId=value=>{
 if(typeof value!=="string"||!/^([a-zA-Z0-9_-]){1,120}$/.test(value))throw fail("Dubbing webhook provider identifier is invalid.","ELEVENLABS_WEBHOOK_EVENT_INVALID");
 return value;
};

/**
 * Verify ElevenLabs workspace webhook deliveries against the exact raw body.
 * Signature format: t=<unix-seconds>,v0=<hex HMAC-SHA256>.
 */
export function verifyElevenLabsWebhook({rawBody,signature,secret,nowSeconds=Math.floor(Date.now()/1000)}={}){
 if(typeof secret!=="string"||secret.length<16)throw fail("ElevenLabs webhook signing secret is not configured.","ELEVENLABS_WEBHOOK_SECRET_MISSING",503);
 const raw=Buffer.isBuffer(rawBody)?rawBody:Buffer.from(String(rawBody??""));
 if(raw.length<1||raw.length>MAX_BODY_BYTES)throw fail("ElevenLabs webhook body is empty or exceeds 256 KiB.","ELEVENLABS_WEBHOOK_BODY_INVALID",413);
 if(typeof signature!=="string"||signature.length>512)throw fail("ElevenLabs webhook signature is missing or invalid.","ELEVENLABS_WEBHOOK_SIGNATURE_INVALID",401);
 const parts=new Map();
 for(const item of signature.split(",")){
  const index=item.indexOf("=");
  if(index<1)throw fail("ElevenLabs webhook signature is malformed.","ELEVENLABS_WEBHOOK_SIGNATURE_INVALID",401);
  const key=item.slice(0,index).trim(),value=item.slice(index+1).trim();
  if(parts.has(key))throw fail("ElevenLabs webhook signature contains duplicate fields.","ELEVENLABS_WEBHOOK_SIGNATURE_INVALID",401);
  parts.set(key,value);
 }
 const timestamp=parts.get("t"),digest=parts.get("v0");
 if(!/^\d{10}$/.test(timestamp||"")||!/^[a-f0-9]{64}$/i.test(digest||""))throw fail("ElevenLabs webhook signature fields are invalid.","ELEVENLABS_WEBHOOK_SIGNATURE_INVALID",401);
 const seconds=Number(timestamp);
 if(!Number.isSafeInteger(nowSeconds)||Math.abs(nowSeconds-seconds)>MAX_CLOCK_SKEW_SECONDS)throw fail("ElevenLabs webhook signature is outside the accepted time window.","ELEVENLABS_WEBHOOK_SIGNATURE_STALE",401);
 const expected=createHmac("sha256",secret).update(timestamp+".").update(raw).digest();
 const received=Buffer.from(digest,"hex");
 if(expected.length!==received.length||!timingSafeEqual(expected,received))throw fail("ElevenLabs webhook signature verification failed.","ELEVENLABS_WEBHOOK_SIGNATURE_INVALID",401);
 let event;
 try{event=JSON.parse(raw.toString("utf8"));}catch{throw fail("ElevenLabs webhook body is not valid JSON.","ELEVENLABS_WEBHOOK_JSON_INVALID");}
 if(!object(event)||!EVENT_TYPES.has(event.type)||!object(event.data))throw fail("ElevenLabs webhook event type or data is not supported.","ELEVENLABS_WEBHOOK_EVENT_INVALID");
 const projectId=providerId(event.data.project_id);
 const languageEvent=event.type.startsWith("dubbing_language_");
 const languageId=languageEvent?providerId(event.data.language_id):null;
 const eventTimestamp=Number(event.event_timestamp);
 if(!Number.isFinite(eventTimestamp)||eventTimestamp<=0)throw fail("ElevenLabs webhook event timestamp is invalid.","ELEVENLABS_WEBHOOK_EVENT_INVALID");
 return Object.freeze({type:event.type,projectId,languageId,eventTimestamp,rawBodySha256:createHash("sha256").update(raw).digest("hex")});
}

/**
 * Fast-path ingress: verify and durably enqueue a minimal event envelope.
 * The provider's signed output URLs are intentionally discarded; the worker
 * fetches authoritative status and outputs from the authenticated API.
 */
export function createElevenLabsDubbingWebhookHandler({secret,repository,nowSeconds}={}){
 if(typeof repository?.enqueueDubbingWebhookEvent!=="function")throw new TypeError("Dubbing webhook ingress requires a durable idempotent event repository.");
 return Object.freeze({
  async handle({rawBody,signature}={}){
   const event=verifyElevenLabsWebhook({rawBody,signature,secret,nowSeconds:typeof nowSeconds==="function"?nowSeconds():undefined});
   let result;
   try{
    result=await repository.enqueueDubbingWebhookEvent({
     eventKey:event.rawBodySha256,eventType:event.type,providerProjectId:event.projectId,
     providerLanguageId:event.languageId,eventTimestamp:event.eventTimestamp
    });
   }catch{throw fail("Dubbing webhook could not be durably persisted; ask the provider to retry.","ELEVENLABS_WEBHOOK_PERSISTENCE_FAILED",503);}
   if(!result||typeof result.inserted!=="boolean")throw fail("Dubbing webhook event was not durably acknowledged.","ELEVENLABS_WEBHOOK_PERSISTENCE_FAILED",503);
   return Object.freeze({status:result.inserted?"queued":"duplicate",eventKey:event.rawBodySha256});
  }
 });
}

function requireWorkerRepository(repository){
 for(const name of ["claimDubbingWebhookEvent","assertDubbingWebhookEventLease","renewDubbingWebhookEventLease","finishDubbingWebhookEvent","retryDubbingWebhookEvent","findDubbingTaskByProviderIds","markDubbingProjectState","markDubbingTaskState","claimDubbingReconciliationBatch","finishDubbingReconciliationTask"]){
  if(typeof repository?.[name]!=="function")throw new TypeError("Dubbing worker repository requires "+name+".");
 }
}

/**
 * Event-first completion worker with a polling reconciliation fallback.
 * The repository owns durable dedupe, lease fencing, retry backoff and task
 * scope resolution. This worker never trusts IDs or outputs from the payload
 * without resolving the corresponding tenant-owned task first.
 */
export function createElevenLabsDubbingWorker({workerId,repository,audioAdapter,maxReconcileBatch=20}={}){
 if(typeof workerId!=="string"||!workerId.trim()||workerId.length>128)throw new TypeError("Dubbing worker requires a bounded worker identity.");
 requireWorkerRepository(repository);
 if(audioAdapter?.provider!=="elevenlabs"||typeof audioAdapter.completeDubbing!=="function"||typeof audioAdapter.getDubbingStatus!=="function")throw new TypeError("Dubbing worker requires the governed ElevenLabs audio adapter.");
 if(!Number.isInteger(maxReconcileBatch)||maxReconcileBatch<1||maxReconcileBatch>100)throw new TypeError("Dubbing reconciliation batch must be between 1 and 100.");

 async function runEventCycle(){
  const event=await repository.claimDubbingWebhookEvent({workerId,leaseSeconds:900});
  if(!event)return Object.freeze({claimed:false,status:"idle"});
  const eventId=event.id,leaseToken=event.lease_token;
  if(typeof leaseToken!=="string"||!leaseToken.trim())throw fail("Claimed dubbing event has no lease fencing token.","ELEVENLABS_WEBHOOK_LEASE_INVALID",503);
  let leaseLost=false,heartbeatBusy=false;
  const heartbeat=setInterval(async()=>{
   if(heartbeatBusy||leaseLost)return;
   heartbeatBusy=true;
   try{leaseLost=await repository.renewDubbingWebhookEventLease({eventId,workerId,leaseToken,leaseSeconds:900})!==true;}
   catch{leaseLost=true;}
   finally{heartbeatBusy=false;}
  },15000);
  heartbeat.unref?.();
  const assertLease=async()=>{
   if(leaseLost||await repository.assertDubbingWebhookEventLease({eventId,workerId,leaseToken})!==true)
    throw fail("Dubbing event lease was lost; another worker may recover this event.","ELEVENLABS_WEBHOOK_LEASE_LOST",409);
  };
  try{
   await assertLease();
   if(!eventId||!event.event_key||!EVENT_TYPES.has(event.event_type))throw fail("Claimed dubbing webhook event is malformed.","ELEVENLABS_WEBHOOK_EVENT_INVALID");
   if(event.event_type==="dubbing_project_ready"||event.event_type==="dubbing_project_failed"){
    const changed=await repository.markDubbingProjectState({
     providerProjectId:providerId(event.provider_project_id),state:event.event_type==="dubbing_project_ready"?"ready":"failed",
     eventKey:event.event_key
    });
    if(!Number.isSafeInteger(changed)||changed<1)throw fail("Dubbing project webhook did not match a persisted tenant-owned submission.","ELEVENLABS_DUBBING_PROJECT_NOT_FOUND",404);
   }else{
    const providerProjectId=providerId(event.provider_project_id),languageId=providerId(event.provider_language_id);
    const task=await repository.findDubbingTaskByProviderIds({providerProjectId,languageId});
    if(!task||task.provider!=="elevenlabs"||!task.ownerId||!task.projectScopeId)throw fail("Dubbing webhook has no matching tenant-owned language task.","ELEVENLABS_WEBHOOK_TASK_NOT_FOUND",409);
    if(event.event_type==="dubbing_language_completed"){
     const result=await audioAdapter.completeDubbing({projectId:providerProjectId,languageId,ownerId:task.ownerId,projectScopeId:task.projectScopeId});
     if(result?.status!=="completed"||result.settled!==true)throw fail("Provider completion event arrived before an authoritative completed output was available.","ELEVENLABS_WEBHOOK_COMPLETION_PENDING",409);
    }else{
     await repository.markDubbingTaskState({
      ownerId:task.ownerId,projectScopeId:task.projectScopeId,providerProjectId,languageId,
      state:"reconciliation_required",errorCode:"ELEVENLABS_DUBBING_PROVIDER_FAILED",
      note:"Provider reported a failed language target. Reconcile provider charges before releasing customer/provider reservations."
     });
    }
   }
   await assertLease();
   await repository.finishDubbingWebhookEvent({eventId,workerId,leaseToken,status:"processed"});
   return Object.freeze({claimed:true,status:"processed",eventId});
  }catch(error){
   const retryable=error?.status===409||error?.status===503||error?.code==="ELEVENLABS_OUTPUT_DOWNLOAD_FAILED"||error?.code==="ELEVENLABS_PRIVATE_INGESTION_FAILED"||error?.code==="VIDEO_BUDGET_COST_UNRESOLVED"||error?.code==="ELEVENLABS_COMPLETION_ALREADY_CLAIMED";
   if(!leaseLost){
    try{
     if(await repository.assertDubbingWebhookEventLease({eventId,workerId,leaseToken})===true)
      await repository.retryDubbingWebhookEvent({eventId,workerId,leaseToken,errorCode:String(error?.code||"DUBBING_EVENT_PROCESSING_FAILED").slice(0,100),retryable});
     else leaseLost=true;
    }catch{leaseLost=true;}
   }
   return Object.freeze({claimed:true,status:leaseLost?"lease_lost":retryable?"retry":"failed",eventId,errorCode:String(error?.code||"DUBBING_EVENT_PROCESSING_FAILED")});
  }finally{clearInterval(heartbeat);}
 }
 async function runReconciliationCycle(){
  const tasks=await repository.claimDubbingReconciliationBatch({workerId,limit:maxReconcileBatch});
  if(!Array.isArray(tasks)||tasks.length>maxReconcileBatch)throw fail("Dubbing reconciliation repository returned an invalid batch.","ELEVENLABS_RECONCILIATION_BATCH_INVALID",503);
  const results=[];
  for(const task of tasks){
   try{
    if(task.provider!=="elevenlabs"||!task.ownerId||!task.projectScopeId||!task.providerProjectId||!task.languageId)throw fail("Dubbing reconciliation task has invalid tenant scope.","ELEVENLABS_TASK_FORBIDDEN");
    const status=await audioAdapter.getDubbingStatus(task.providerProjectId,task.languageId,{ownerId:task.ownerId,projectScopeId:task.projectScopeId});
    if(status.projectStatus==="ready")await repository.markDubbingProjectState({providerProjectId:task.providerProjectId,state:"ready"});
    else if(status.projectStatus==="failed")await repository.markDubbingProjectState({providerProjectId:task.providerProjectId,state:"failed"});
    if(status.status==="completed"&&status.outputsAvailable){
     const completed=await audioAdapter.completeDubbing({projectId:task.providerProjectId,languageId:task.languageId,ownerId:task.ownerId,projectScopeId:task.projectScopeId});
     if(completed?.status!=="completed"||completed.settled!==true)throw fail("Dubbing reconciliation could not verify private publication and settlement.","VIDEO_BUDGET_COST_UNRESOLVED",409);
    }else if(status.status==="failed"){
     await repository.markDubbingTaskState({ownerId:task.ownerId,projectScopeId:task.projectScopeId,providerProjectId:task.providerProjectId,languageId:task.languageId,state:"reconciliation_required",errorCode:"ELEVENLABS_DUBBING_PROVIDER_FAILED"});
    }
    await repository.finishDubbingReconciliationTask({taskId:task.id,workerId,status:status.status});
    results.push({taskId:task.id,status:status.status});
   }catch(error){
    await repository.finishDubbingReconciliationTask({taskId:task.id,workerId,status:"retry",errorCode:String(error?.code||"DUBBING_RECONCILIATION_FAILED").slice(0,100)});
    results.push({taskId:task.id,status:"retry",errorCode:String(error?.code||"DUBBING_RECONCILIATION_FAILED")});
   }
  }
  return Object.freeze({claimed:tasks.length,results});
 }
 return Object.freeze({runEventCycle,runReconciliationCycle});
}


/**
 * Node HTTP adapter for a raw-body route. Mount this before any JSON body
 * parser; signature verification must receive the exact bytes from ElevenLabs.
 */
export async function handleElevenLabsDubbingWebhookRequest(req,res,{handler}={}){
 if(typeof handler?.handle!=="function")throw new TypeError("Dubbing webhook HTTP route requires a configured handler.");
 const chunks=[];let size=0;
 try{
  for await(const chunk of req){
   size+=chunk.length;
   if(size>MAX_BODY_BYTES)throw fail("ElevenLabs webhook body exceeds 256 KiB.","ELEVENLABS_WEBHOOK_BODY_INVALID",413);
   chunks.push(chunk);
  }
  const result=await handler.handle({rawBody:Buffer.concat(chunks),signature:req.headers?.["elevenlabs-signature"]||req.headers?.["ElevenLabs-Signature"]});
  const body=JSON.stringify({received:true,status:result.status});
  res.writeHead(200,{"content-type":"application/json; charset=utf-8","cache-control":"no-store"});
  res.end(body);
  return result;
 }catch(error){
  const status=Number(error?.status)||400;
  const safeStatus=[400,401,413,503].includes(status)?status:400;
  res.writeHead(safeStatus,{"content-type":"application/json; charset=utf-8","cache-control":"no-store"});
  res.end(JSON.stringify({received:false,error:String(error?.code||"ELEVENLABS_WEBHOOK_REJECTED")}));
  return Object.freeze({status:"rejected",errorCode:String(error?.code||"ELEVENLABS_WEBHOOK_REJECTED")});
 }
}
