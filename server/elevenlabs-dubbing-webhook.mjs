import { createHash, createHmac, timingSafeEqual } from "node:crypto";

const EVENT_TYPES=new Set([
 "dubbing_project_ready","dubbing_project_failed",
 "dubbing_language_completed","dubbing_language_failed"
]);
const ID=/^[A-Za-z0-9_-]{1,120}$/;
const fail=(message,code,status=400)=>Object.assign(new Error(message),{code,status});
const sha=value=>createHash("sha256").update(value).digest("hex");

export function verifyElevenLabsWebhook({rawBody,signature,secret,now=Date.now(),toleranceSeconds=1800}={}){
 if(typeof rawBody!=="string"||Buffer.byteLength(rawBody,"utf8")>256*1024)throw fail("Webhook body is missing or exceeds 256 KiB.","ELEVENLABS_WEBHOOK_BODY_INVALID");
 if(typeof secret!=="string"||secret.length<16)throw fail("ElevenLabs webhook signing secret is not configured.","ELEVENLABS_WEBHOOK_SECRET_MISSING",503);
 if(typeof signature!=="string"||signature.length>512)throw fail("ElevenLabs webhook signature is missing or invalid.","ELEVENLABS_WEBHOOK_SIGNATURE_INVALID",401);
 const fields=new Map();
 for(const part of signature.split(",")){
  const index=part.indexOf("=");
  if(index<1)continue;
  const key=part.slice(0,index).trim(),value=part.slice(index+1).trim();
  if(fields.has(key))throw fail("ElevenLabs webhook signature contains duplicate fields.","ELEVENLABS_WEBHOOK_SIGNATURE_INVALID",401);
  fields.set(key,value);
 }
 const timestamp=fields.get("t"),provided=fields.get("v0");
 if(!timestamp||!/^\d{10}$/.test(timestamp)||!provided||!/^[a-f0-9]{64}$/i.test(provided))
  throw fail("ElevenLabs webhook signature does not use the expected t/v0 HMAC format.","ELEVENLABS_WEBHOOK_SIGNATURE_INVALID",401);
 const seconds=Number(timestamp),current=Math.floor(now/1000);
 if(!Number.isSafeInteger(seconds)||Math.abs(current-seconds)>toleranceSeconds)
  throw fail("ElevenLabs webhook signature timestamp is outside the 30-minute tolerance.","ELEVENLABS_WEBHOOK_SIGNATURE_STALE",401);
 const expected=createHmac("sha256",secret).update(timestamp+"."+rawBody,"utf8").digest();
 const actual=Buffer.from(provided,"hex");
 if(actual.length!==expected.length||!timingSafeEqual(actual,expected))
  throw fail("ElevenLabs webhook signature verification failed.","ELEVENLABS_WEBHOOK_SIGNATURE_INVALID",401);
 let event;
 try{event=JSON.parse(rawBody);}catch{throw fail("ElevenLabs webhook body is not valid JSON.","ELEVENLABS_WEBHOOK_PAYLOAD_INVALID");}
 if(!event||typeof event!=="object"||Array.isArray(event)||!EVENT_TYPES.has(event.type)||
    !event.data||typeof event.data!=="object"||Array.isArray(event.data))
  throw fail("ElevenLabs webhook event type or data is not supported.","ELEVENLABS_WEBHOOK_EVENT_INVALID");
 const projectId=event.data.project_id??event.data.projectId;
 const languageId=event.data.language_id??event.data.languageId??null;
 if(typeof projectId!=="string"||!ID.test(projectId)||
    (event.type.startsWith("dubbing_language_")&&(typeof languageId!=="string"||!ID.test(languageId)))||
    (languageId!==null&&(typeof languageId!=="string"||!ID.test(languageId))))
  throw fail("ElevenLabs webhook event is missing valid provider project or language identifiers.","ELEVENLABS_WEBHOOK_EVENT_INVALID");
 const eventTimestamp=Number(event.event_timestamp);
 if(!Number.isSafeInteger(eventTimestamp)||eventTimestamp<=0)
  throw fail("ElevenLabs webhook event timestamp is invalid.","ELEVENLABS_WEBHOOK_EVENT_INVALID");
 // Never persist provider-signed download URLs or arbitrary event data. The
 // worker fetches current status and a fresh URL from the authenticated API.
 const safeData={
  type:event.type,
  status:typeof event.data.status==="string"?event.data.status.slice(0,40):null,
  errorCode:typeof event.data.error?.code==="string"?event.data.error.code.slice(0,80):null
 };
 return Object.freeze({
  provider:"elevenlabs",eventHash:sha(rawBody),eventType:event.type,
  providerProjectId:projectId,providerLanguageId:languageId,
  eventTimestamp,eventData:safeData
 });
}

export function createElevenLabsDubbingWebhookReceiver({secret,repository,now=Date.now}={}){
 if(typeof repository?.ingest!=="function")throw new TypeError("ElevenLabs dubbing webhook receiver requires a durable inbox repository.");
 return Object.freeze({
  async handle({rawBody,signature}={}){
   let event;
   try{event=verifyElevenLabsWebhook({rawBody,signature,secret,now:now()});}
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
