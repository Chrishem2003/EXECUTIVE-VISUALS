import { createHash } from "node:crypto";

const ORIGIN="https://api.elevenlabs.io";
const fail=(message,code)=>Object.assign(new Error(message),{code});
const bounded=(value,max,label)=>{if(typeof value!=="string"||!value.trim()||value.length>max)throw fail(label+" is invalid.","ELEVENLABS_INPUT_INVALID");return value.trim();};
const safeId=value=>bounded(value,120,"Provider task ID").replace(/[^a-zA-Z0-9_-]/g,"")||(()=>{throw fail("Provider task ID is invalid.","ELEVENLABS_TASK_INVALID");})();
const sha=value=>createHash("sha256").update(JSON.stringify(value)).digest("hex");

/**
 * Governed ElevenLabs audio operations. No provider request can be made until
 * authorizeAndReserve has approved the immutable request hash and reserved
 * both customer credits and provider budget. Audio bytes are handed directly
 * to the supplied private ingestor; public provider URLs are never returned.
 */
export function createElevenLabsAudioAdapter({
 apiKey=process.env.ELEVENLABS_API_KEY,
 enabled=process.env.ELEVENLABS_AUDIO_ENABLED==="true",
 allowRemote=process.env.ELEVENLABS_AUDIO_ALLOW_REMOTE==="true",
 fetchImpl=globalThis.fetch,
 authorizeAndReserve,
 settleActualCost,
 releaseReservation,
 resolveVoice,
 ingestPrivateAudio,
 rateCard,
 timeoutMs=60000
}={}){
 if(typeof fetchImpl!=="function"||typeof authorizeAndReserve!=="function"||
    typeof settleActualCost!=="function"||typeof releaseReservation!=="function"||
    typeof ingestPrivateAudio!=="function"||typeof resolveVoice!=="function")
  throw fail("ElevenLabs requires governance, cost settlement, voice authorization and private audio ingestion dependencies.","ELEVENLABS_GOVERNANCE_REQUIRED");
 const assertEnabled=()=>{if(!enabled)throw fail("ElevenLabs audio is disabled.","ELEVENLABS_DISABLED");if(!allowRemote)throw fail("ElevenLabs remote execution requires explicit opt-in.","ELEVENLABS_REMOTE_DISABLED");if(!apiKey)throw fail("ElevenLabs server API key is not configured.","ELEVENLABS_CONFIGURATION_REQUIRED");};
 const request=async(path,{method="GET",body,headers={},signal,responseType="json"}={})=>{
  const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),timeoutMs);
  const abort=()=>controller.abort();signal?.addEventListener("abort",abort,{once:true});
  try{
   let response;try{response=await fetchImpl(ORIGIN+path,{method,headers:{"xi-api-key":apiKey,...headers},...(body?{body}:{}),signal:controller.signal,redirect:"error"});}
   catch(e){if(e?.name==="AbortError")throw fail("ElevenLabs request timed out; reconcile before retrying.","ELEVENLABS_SUBMISSION_UNKNOWN");throw fail("ElevenLabs is temporarily unreachable.","ELEVENLABS_UNAVAILABLE");}
   if(response.status===429){const seconds=Number(response.headers?.get?.("retry-after"))||30;throw Object.assign(fail("ElevenLabs rate limit reached.","ELEVENLABS_RATE_LIMITED"),{retryAfterSeconds:Math.max(5,Math.min(900,seconds))});}
   if(response.status>=500)throw fail("ElevenLabs returned a temporary server error.","ELEVENLABS_TEMPORARY_ERROR");
   if(!response.ok)throw fail("ElevenLabs rejected the request ("+response.status+").","ELEVENLABS_REQUEST_REJECTED");
   return responseType==="bytes"?new Uint8Array(await response.arrayBuffer()):await response.json();
  }finally{clearTimeout(timer);signal?.removeEventListener("abort",abort);}
 };
 async function execute({operation,input,estimate,run,usageFromResponse}){
  assertEnabled();
  if(!rateCard||typeof rateCard.version!=="string"||!rateCard.version.trim()||typeof rateCard.sourceUrl!=="string"||!rateCard.sourceUrl.startsWith("https://"))
   throw fail("A verified, versioned ElevenLabs rate card is required.","ELEVENLABS_PRICE_UNVERIFIED");
  const requestHash=sha({provider:"elevenlabs",operation,input,rateCardVersion:rateCard.version});
  let reservation;
  try{
   reservation=await authorizeAndReserve({provider:"elevenlabs",operation,requestHash,input,estimate,rateCard});
   if(!reservation||reservation.approved!==true||!reservation.reservationId||!reservation.quoteId)
    throw fail("An approved quote and customer/provider reservations are required before ElevenLabs execution.","ELEVENLABS_APPROVAL_REQUIRED");
   const result=await run(reservation);
   const usage=usageFromResponse(result);
   const asset=await ingestPrivateAudio({provider:"elevenlabs",operation,bytes:result.bytes,mimeType:result.mimeType,metadata:{model:result.model,voiceId:result.voiceId||null,usage,requestHash,reservationId:reservation.reservationId}});
   if(!asset||typeof asset.assetId!=="string"||!asset.assetId)throw fail("Private audio ingestion did not return an internal asset ID.","ELEVENLABS_PRIVATE_INGESTION_FAILED");
   const settled=await settleActualCost({reservationId:reservation.reservationId,provider:"elevenlabs",operation,usage,providerReceipt:result.receipt||null,rateCard});
   if(!settled||settled.settled!==true)throw fail("ElevenLabs actual cost settlement is unresolved; output is quarantined for reconciliation.","VIDEO_BUDGET_COST_UNRESOLVED");
   return Object.freeze({provider:"elevenlabs",operation,assetId:asset.assetId,model:result.model,usage,settlement: Object.freeze({settled:true,reference:settled.reference||null})});
  }catch(error){
   if(reservation?.reservationId){
    try{await releaseReservation({reservationId:reservation.reservationId,reasonCode:error?.code||"ELEVENLABS_OPERATION_FAILED"});}catch{}
   }
   throw error;
  }
 }
 return Object.freeze({
  provider:"elevenlabs",
  async generateSpeech({text,voiceId,modelId="eleven_multilingual_v2",outputFormat="mp3_44100_128",settings={},estimate,signal}={}){
   const content=bounded(text,50000,"Speech text");
   if(!/^[a-zA-Z0-9_-]{1,100}$/.test(String(voiceId||"")))throw fail("A valid voice ID is required.","ELEVENLABS_VOICE_INVALID");
   const voice=await resolveVoice({voiceId,action:"text_to_speech"});
   if(!voice||voice.authorized!==true||voice.consentVerified!==true||voice.voiceId!==voiceId)
    throw fail("The selected voice is not authorized for this project or lacks verified consent.","ELEVENLABS_VOICE_CONSENT_REQUIRED");
   if(!["eleven_multilingual_v2","eleven_flash_v2_5","eleven_turbo_v2_5","eleven_v3"].includes(modelId))
    throw fail("The selected ElevenLabs speech model is not in the server allowlist.","ELEVENLABS_MODEL_NOT_ALLOWED");
   return execute({operation:"speech.generate",input:{text:content,voiceId,modelId,outputFormat,settings},estimate,run:async()=>{
    const bytes=await request("/v1/text-to-speech/"+encodeURIComponent(voiceId)+"?output_format="+encodeURIComponent(outputFormat),{method:"POST",headers:{"content-type":"application/json","accept":"audio/mpeg"},body:JSON.stringify({text:content,model_id:modelId,voice_settings:settings}),signal,responseType:"bytes"});
    return {bytes,mimeType:outputFormat.startsWith("pcm")?"audio/pcm":"audio/mpeg",model:modelId,voiceId,receipt:null};
   },usageFromResponse:()=>({inputCharacters:content.length,billingUnit:"characters",modelId})});
  },
  async generateSoundEffect({prompt,durationSeconds,modelId="eleven_text_to_sound_v3",promptInfluence=0.3,estimate,signal}={}){
   const text=bounded(prompt,2000,"Sound-effect prompt");
   if(!Number.isFinite(durationSeconds)||durationSeconds<0.1||durationSeconds>30)throw fail("Sound-effect duration must be between 0.1 and 30 seconds.","ELEVENLABS_INPUT_INVALID");
   if(modelId!=="eleven_text_to_sound_v3")throw fail("Only the current SFX v3 model is enabled.","ELEVENLABS_MODEL_NOT_ALLOWED");
   if(!Number.isFinite(promptInfluence)||promptInfluence<0||promptInfluence>1)throw fail("Prompt influence must be between 0 and 1.","ELEVENLABS_INPUT_INVALID");
   return execute({operation:"sound_effect.generate",input:{prompt:text,durationSeconds,modelId,promptInfluence},estimate,run:async()=>{
    const bytes=await request("/v1/sound-generation",{method:"POST",headers:{"content-type":"application/json","accept":"audio/mpeg"},body:JSON.stringify({text_prompt:text,duration_seconds:durationSeconds,model_id:modelId,prompt_influence:promptInfluence}),signal,responseType:"bytes"});
    return {bytes,mimeType:"audio/mpeg",model:modelId,receipt:null};
   },usageFromResponse:()=>({durationSeconds,billingUnit:"seconds",modelId})});
  },
  async createDubbing({sourceAssetId,targetLanguage,sourceLanguage,estimate,signal}={}){
   const assetId=bounded(sourceAssetId,160,"Source asset ID");
   const target=bounded(targetLanguage,20,"Target language");
   const source=sourceLanguage?bounded(sourceLanguage,20,"Source language"):undefined;
   const sourceAsset=await resolveVoice({assetId,action:"dubbing_source"}); // shared authorization resolver also verifies project ownership
   if(!sourceAsset||sourceAsset.authorized!==true||!sourceAsset.downloadUrl)throw fail("Dubbing source must be an authorized private project asset.","ELEVENLABS_SOURCE_ASSET_REQUIRED");
   const sourceUrl=new URL(sourceAsset.downloadUrl);
   if(sourceUrl.protocol!=="https:"||sourceUrl.username||sourceUrl.password)throw fail("Dubbing source URL is unsafe.","ELEVENLABS_SOURCE_ASSET_REQUIRED");
   return execute({operation:"dubbing.create",input:{sourceAssetId:assetId,targetLanguage:target,sourceLanguage:source||null},estimate,run:async()=>{
    const form=new FormData();form.append("source_url",sourceUrl.toString());form.append("target_lang",target);if(source)form.append("source_lang",source);
    const payload=await request("/v1/dubbing",{method:"POST",body:form,signal});
    const dubbingId=safeId(payload.dubbing_id);
    return {bytes:new Uint8Array(),mimeType:"application/json",model:"dubbing_v2",receipt:{dubbingId,status:"dubbing"}};
   },usageFromResponse:()=>({sourceAssetId:assetId,targetLanguage:target,sourceLanguage:source||null,billingUnit:"source_audio_seconds_pending_provider_receipt"})});
  },
  async getDubbingStatus(dubbingId,{signal}={}){
   assertEnabled();const id=safeId(dubbingId);const result=await request("/v1/dubbing/"+encodeURIComponent(id),{signal});
   return Object.freeze({dubbingId:id,status:String(result.status||"unknown"),targetLanguages:result.target_languages||[],error:result.error||null});
  }
 });
}
