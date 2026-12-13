import {createHash,createHmac,timingSafeEqual} from "node:crypto";
import {createNeonWorkflowDubbingRepository} from "./neon-workflow-dubbing-repository.mjs";

const EVENT_TYPES=new Set(["dubbing_project_ready","dubbing_project_failed","dubbing_language_completed","dubbing_language_failed"]);
const ID=/^[A-Za-z0-9_-]{1,120}$/;
const fail=(message,code,status=400)=>Object.assign(new Error(message),{code,status});
const sha=value=>createHash("sha256").update(value).digest("hex");

export function verifyNeonWorkflowElevenLabsWebhook({rawBody,signature,secret,now=Date.now(),toleranceSeconds=1800}={}){
 if(typeof rawBody!=="string"||Buffer.byteLength(rawBody,"utf8")>256*1024)throw fail("Webhook body is missing or exceeds 256 KiB.","ELEVENLABS_WEBHOOK_BODY_INVALID");
 if(typeof now!=="number"||!Number.isSafeInteger(now)||now<=0)throw fail("Webhook verifier clock is unavailable or invalid.","ELEVENLABS_WEBHOOK_CLOCK_INVALID",503);
 if(!Number.isInteger(toleranceSeconds)||toleranceSeconds<1||toleranceSeconds>3600)throw fail("Webhook signature tolerance must be an integer from 1 to 3600 seconds.","ELEVENLABS_WEBHOOK_TOLERANCE_INVALID",503);
 if(typeof secret!=="string"||secret.length<16)throw fail("ElevenLabs webhook signing secret is not configured.","ELEVENLABS_WEBHOOK_SECRET_MISSING",503);
 if(typeof signature!=="string"||signature.length>512)throw fail("ElevenLabs webhook signature is missing or invalid.","ELEVENLABS_WEBHOOK_SIGNATURE_INVALID",401);
 const fields=new Map();
 for(const part of signature.split(",")){const index=part.indexOf("=");if(index<1)continue;const key=part.slice(0,index).trim(),value=part.slice(index+1).trim();if(fields.has(key))throw fail("Webhook signature contains duplicate fields.","ELEVENLABS_WEBHOOK_SIGNATURE_INVALID",401);fields.set(key,value);}
 const timestamp=fields.get("t"),provided=fields.get("v0");
 if(!timestamp||!/^\d{10}$/.test(timestamp)||!provided||!/^[a-f0-9]{64}$/i.test(provided))throw fail("Webhook signature format is invalid.","ELEVENLABS_WEBHOOK_SIGNATURE_INVALID",401);
 const seconds=Number(timestamp),current=Math.floor(now/1000);
 if(!Number.isSafeInteger(seconds)||Math.abs(current-seconds)>toleranceSeconds)throw fail("Webhook signature timestamp is outside the accepted tolerance.","ELEVENLABS_WEBHOOK_SIGNATURE_STALE",401);
 const expected=createHmac("sha256",secret).update(timestamp+"."+rawBody,"utf8").digest(),actual=Buffer.from(provided,"hex");
 if(actual.length!==expected.length||!timingSafeEqual(actual,expected))throw fail("ElevenLabs webhook signature verification failed.","ELEVENLABS_WEBHOOK_SIGNATURE_INVALID",401);
 let event;try{event=JSON.parse(rawBody);}catch{throw fail("Webhook body is not valid JSON.","ELEVENLABS_WEBHOOK_PAYLOAD_INVALID");}
 if(!event||typeof event!=="object"||Array.isArray(event)||!EVENT_TYPES.has(event.type)||!event.data||typeof event.data!=="object"||Array.isArray(event.data))throw fail("Webhook event type or payload is unsupported.","ELEVENLABS_WEBHOOK_EVENT_INVALID");
 const projectId=event.data.project_id??event.data.projectId,languageId=event.data.language_id??event.data.languageId??null;
 if(typeof projectId!=="string"||!ID.test(projectId)||(event.type.startsWith("dubbing_language_")&&(typeof languageId!=="string"||!ID.test(languageId)))||(languageId!==null&&(typeof languageId!=="string"||!ID.test(languageId))))throw fail("Webhook event is missing valid provider project or language identifiers.","ELEVENLABS_WEBHOOK_EVENT_INVALID");
 const eventTimestamp=Number(event.event_timestamp);
 if(!Number.isSafeInteger(eventTimestamp)||eventTimestamp<=0)throw fail("Webhook event timestamp is invalid.","ELEVENLABS_WEBHOOK_EVENT_INVALID");
 const eventData={type:event.type,status:typeof event.data.status==="string"?event.data.status.slice(0,40):null,errorCode:typeof event.data.error?.code==="string"?event.data.error.code.slice(0,80):null};
 return Object.freeze({provider:"elevenlabs",eventHash:sha(rawBody),eventType:event.type,providerProjectId:projectId,providerLanguageId:languageId,eventTimestamp,eventData});
}

export function createNeonWorkflowElevenLabsWebhookReceiver({secret,repository,now=Date.now}={}){
 if(typeof repository?.ingest!=="function")throw new TypeError("ElevenLabs webhook receiver requires a durable inbox repository.");
 return Object.freeze({
  async handle({rawBody,signature}={}){
   let event;
   try{event=verifyNeonWorkflowElevenLabsWebhook({rawBody,signature,secret,now:now()});}
   catch(error){return Object.freeze({status:error.status||400,body:{error:{code:error.code||"ELEVENLABS_WEBHOOK_INVALID",message:error.message}}});}
   try{
    const receipt=await repository.ingest(event);
    if(!receipt||receipt.accepted!==true)throw fail("Webhook event could not be durably recorded.","ELEVENLABS_WEBHOOK_INBOX_UNAVAILABLE",503);
    return Object.freeze({status:200,body:{received:true,replayed:receipt.replayed===true,eventId:receipt.eventId||null}});
   }catch(error){
    return Object.freeze({status:error.status||503,body:{error:{code:error.code||"ELEVENLABS_WEBHOOK_INBOX_UNAVAILABLE",message:"Verified webhook could not be durably recorded. Provider retry is required."}}});
   }
  }
 });
}

export async function handleNeonWorkflowElevenLabsWebhookHttp({method,path,headers={},readRawBody,receiver}={}){
 if(path!=="/api/webhooks/elevenlabs/dubbing")return null;
 if(method!=="POST")return Object.freeze({status:405,body:{error:{code:"METHOD_NOT_ALLOWED",message:"Use POST for the ElevenLabs dubbing webhook."}}});
 if(typeof receiver?.handle!=="function")return Object.freeze({status:503,body:{error:{code:"ELEVENLABS_DUBBING_WEBHOOK_NOT_CONFIGURED",message:"The signed Neon dubbing webhook inbox is not configured."}}});
 if(typeof readRawBody!=="function")return Object.freeze({status:503,body:{error:{code:"ELEVENLABS_WEBHOOK_BODY_READER_UNAVAILABLE",message:"Raw webhook body handling is unavailable."}}});
 let rawBody;
 try{rawBody=(await readRawBody(256*1024)).toString("utf8");}
 catch(error){return Object.freeze({status:error?.status||413,body:{error:{code:error?.code||"BODY_TOO_LARGE",message:"Webhook request body is invalid or exceeds 256 KiB."}}});}
 const signature=String(headers["elevenlabs-signature"]||headers["ElevenLabs-Signature"]||"");
 return receiver.handle({rawBody,signature});
}
export function createNeonWorkflowElevenLabsWebhookWorker({
 workerId,repository,audioAdapter,maxAttempts=6,leaseSeconds=90,
 heartbeatIntervalMs=Math.max(1000,Math.floor(leaseSeconds*1000/3))
}={}){
 if(typeof workerId!=="string"||!workerId.trim()||workerId.length>128)throw new TypeError("Dubbing webhook worker requires a bounded worker identity.");
 for(const name of ["claimWebhook","renewWebhook","finishWebhook"])if(typeof repository?.[name]!=="function")throw new TypeError("Dubbing webhook worker requires repository."+name+".");
 if(audioAdapter?.provider!=="elevenlabs"||typeof audioAdapter.completeDubbing!=="function"||typeof audioAdapter.renewDubbingCompletion!=="function")throw new TypeError("Dubbing webhook worker requires the governed lease-fenced audio adapter.");
 if(!Number.isInteger(maxAttempts)||maxAttempts<1||maxAttempts>10||!Number.isInteger(leaseSeconds)||leaseSeconds<15||leaseSeconds>900||!Number.isInteger(heartbeatIntervalMs)||heartbeatIntervalMs<1000||heartbeatIntervalMs>=leaseSeconds*1000)throw new TypeError("Dubbing webhook retry or lease configuration is invalid.");
 async function runCycle(){
  const event=await repository.claimWebhook(workerId,leaseSeconds);
  if(!event)return Object.freeze({claimed:false,finished:false,status:"idle"});
  let state="processed",errorCode=null,retrySeconds=0,result=null,leaseLost=false,heartbeatWork=Promise.resolve(),taskLease=null;
  const controller=new AbortController();
  const heartbeat=setInterval(()=>{
   heartbeatWork=heartbeatWork.then(async()=>{
    if(leaseLost)return;
    if(await repository.renewWebhook({eventId:event.id,workerId,claimToken:event.claimToken,leaseSeconds})!==true){leaseLost=true;controller.abort();return;}
    if(taskLease&&await audioAdapter.renewDubbingCompletion(taskLease)!==true){leaseLost=true;controller.abort();}
   }).catch(()=>{leaseLost=true;controller.abort();});
  },heartbeatIntervalMs);
  heartbeat.unref?.();
  try{
   try{
    result=await audioAdapter.completeDubbing({projectId:event.providerProjectId,languageId:event.providerLanguageId,ownerId:event.ownerId,projectScopeId:event.projectScopeId,workerId,leaseSeconds,signal:controller.signal,onLease:lease=>{taskLease=lease;}});
    if(result?.status==="completed"){
     if(result.settled===true)state="processed";
     else{state="reconciliation_required";errorCode="ELEVENLABS_DUBBING_COMPLETION_UNSETTLED";}
    }
    else if(result?.status==="failed"||result?.status==="stale"||result?.financialState==="reconciliation_required"){state="reconciliation_required";errorCode="ELEVENLABS_DUBBING_FINANCIAL_RECONCILIATION_REQUIRED";}
    else{state=event.attemptCount>=maxAttempts?"reconciliation_required":"queued";errorCode="ELEVENLABS_DUBBING_NOT_TERMINAL";retrySeconds=Math.min(900,30*2**Math.max(0,event.attemptCount-1));}
   }catch(error){
    if(leaseLost||controller.signal.aborted)return Object.freeze({claimed:true,finished:false,status:"lease_lost",eventId:event.id});
    errorCode=String(error?.code||"ELEVENLABS_DUBBING_WEBHOOK_PROCESSING_FAILED").slice(0,100);
    state=event.attemptCount>=maxAttempts?"reconciliation_required":"queued";
    retrySeconds=Math.min(900,30*2**Math.max(0,event.attemptCount-1));
   }
   await heartbeatWork;
   if(leaseLost)return Object.freeze({claimed:true,finished:false,status:"lease_lost",eventId:event.id});
   try{
    await repository.finishWebhook({eventId:event.id,workerId,claimToken:event.claimToken,state,errorCode,retrySeconds});
   }catch(error){
    if(error?.code==="WORKFLOW_DUBBING_WEBHOOK_LEASE_LOST")return Object.freeze({claimed:true,finished:false,status:"lease_lost",eventId:event.id});
    throw error;
   }
   return Object.freeze({claimed:true,finished:state==="processed"||state==="reconciliation_required",status:state,eventId:event.id,errorCode,result});
  }finally{clearInterval(heartbeat);await heartbeatWork;}
 }
 async function drainPending({maxEvents=10}={}){
  if(!Number.isInteger(maxEvents)||maxEvents<1||maxEvents>100)throw new TypeError("Dubbing webhook drain limit must be an integer from 1 to 100.");
  const results=[];
  for(let index=0;index<maxEvents;index++){
   const result=await runCycle();
   if(!result.claimed)break;
   results.push(result);
   if(result.status==="lease_lost")break;
  }
  return Object.freeze({claimed:results.length,results:Object.freeze(results),limitReached:results.length===maxEvents&&results.at(-1)?.status!=="lease_lost"});
 }
 return Object.freeze({runCycle,drainPending});
}

export function createNeonWorkflowElevenLabsWebhookRuntime({pool,workerId,audioAdapter,leaseSeconds=90,heartbeatIntervalMs,processOptions={}}={}){
 const repository=createNeonWorkflowDubbingRepository({pool});
 const worker=createNeonWorkflowElevenLabsWebhookWorker({workerId,repository,audioAdapter,leaseSeconds,...(heartbeatIntervalMs===undefined?{}:{heartbeatIntervalMs})});
 let closed=false;
 return Object.freeze({
  repository,worker,
  createReceiver:({secret,now}={})=>createNeonWorkflowElevenLabsWebhookReceiver({secret,repository,...(now?{now}:{})}),
  async checkReadiness(){
   if(closed)throw new Error("Dubbing webhook runtime is closed.");
   const database=await repository.checkReadiness();
   return Object.freeze({backend:"neon-postgres",workerId,ready:database.ready===true,checks:database.checks});
  },
  async close(){closed=true;return Object.freeze({closed:true});},
  processOptions:Object.freeze({...processOptions})
 });
}
