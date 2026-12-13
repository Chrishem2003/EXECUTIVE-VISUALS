import { createHash } from "node:crypto";

const ORIGIN="https://api.elevenlabs.io";
const fail=(message,code)=>Object.assign(new Error(message),{code});
const bounded=(value,max,label)=>{if(typeof value!=="string"||!value.trim()||value.length>max)throw fail(label+" is invalid.","ELEVENLABS_INPUT_INVALID");return value.trim();};
const safeId=value=>{const id=bounded(value,120,"Provider task ID");if(!/^[a-zA-Z0-9_-]{1,120}$/.test(id))throw fail("Provider task ID is invalid.","ELEVENLABS_TASK_INVALID");return id;};
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const requireScope=(ownerId,projectId)=>{if(!UUID.test(String(ownerId||""))||!UUID.test(String(projectId||"")))throw fail("Audio operations require canonical owner and project scope.","ELEVENLABS_SCOPE_REQUIRED");return {ownerId,projectId};};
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
 persistDubbingTask,
 recordDubbingSubmission,
 resolveDubbingProject,
 hasDubbingEnterpriseEntitlement,
 resolveAuthorizedAsset,
 readPrivateAudio,
 getDubbingTask,
 claimDubbingCompletion,
 renewDubbingCompletion,
 checkpointDubbingOutput,
 markDubbingState,
 markDubbingSubmissionFailure,
 allowedSourceHosts=String(process.env.ELEVENLABS_SOURCE_ASSET_HOSTS||"storage.googleapis.com").split(",").map(value=>value.trim()).filter(Boolean),
 rateCard,rateCards=(()=>{try{const records=JSON.parse(String(process.env.PROVIDER_OPERATION_RATE_CARDS_JSON||"[]"));if(!Array.isArray(records))return {};return records.filter(card=>card?.provider==="elevenlabs").reduce((out,card)=>{out[card.operation]??={};out[card.operation][card.model]=card;return out;},{});}catch{return {};}})(),
 timeoutMs=60000,
 dubbingWebhookIds=String(process.env.ELEVENLABS_DUBBING_WEBHOOK_IDS||"").split(",").map(value=>value.trim()).filter(Boolean)
}={}){
 if(typeof fetchImpl!=="function"||typeof authorizeAndReserve!=="function"||
    typeof settleActualCost!=="function"||typeof releaseReservation!=="function")
  throw fail("ElevenLabs requires governance, cost settlement and reservation-release dependencies.","ELEVENLABS_GOVERNANCE_REQUIRED");
 if(!Array.isArray(dubbingWebhookIds)||dubbingWebhookIds.length>3||dubbingWebhookIds.some(id=>typeof id!=="string"||! /^[A-Za-z0-9_-]{1,120}$/.test(id)))throw fail("ElevenLabs dubbing webhook IDs must contain at most three configured workspace IDs.","ELEVENLABS_WEBHOOK_CONFIGURATION_INVALID");
 const assertEnabled=()=>{if(!enabled)throw fail("ElevenLabs audio is disabled.","ELEVENLABS_DISABLED");if(!allowRemote)throw fail("ElevenLabs remote execution requires explicit opt-in.","ELEVENLABS_REMOTE_DISABLED");if(!apiKey)throw fail("ElevenLabs server API key is not configured.","ELEVENLABS_CONFIGURATION_REQUIRED");};
 const request=async(path,{method="GET",body,headers={},signal,responseType="json"}={})=>{
  const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),timeoutMs);
  const abort=()=>controller.abort();if(signal?.aborted)controller.abort();else signal?.addEventListener("abort",abort,{once:true});
  try{
   let response;try{response=await fetchImpl(ORIGIN+path,{method,headers:{"xi-api-key":apiKey,...headers},...(body?{body}:{}),signal:controller.signal,redirect:"error"});}
   catch(e){if(e?.name==="AbortError")throw fail("ElevenLabs request timed out; reconcile before retrying.","ELEVENLABS_SUBMISSION_UNKNOWN");throw fail("ElevenLabs is temporarily unreachable.","ELEVENLABS_UNAVAILABLE");}
   if(response.status===429){const seconds=Number(response.headers?.get?.("retry-after"))||30;throw Object.assign(fail("ElevenLabs rate limit reached.","ELEVENLABS_RATE_LIMITED"),{retryAfterSeconds:Math.max(5,Math.min(900,seconds))});}
   if(response.status>=500)throw fail("ElevenLabs returned a temporary server error.","ELEVENLABS_TEMPORARY_ERROR");
   if(!response.ok)throw fail("ElevenLabs rejected the request ("+response.status+").","ELEVENLABS_REQUEST_REJECTED");
   if(responseType==="bytes")return new Uint8Array(await response.arrayBuffer());
   if(responseType==="bytesWithHeaders")return {bytes:new Uint8Array(await response.arrayBuffer()),headers:response.headers};
   return await response.json();
  }finally{clearTimeout(timer);signal?.removeEventListener("abort",abort);}
 };
 const rateCardFor=(operation,model)=>rateCards?.[operation]?.[model]||rateCards?.[operation]||rateCard;
 async function executeTranscript({operation,input,estimate,run,usageFromResponse,ownerId,projectId,idempotencyKey}){
  assertEnabled();
  const scope=requireScope(ownerId,projectId);
  const selectedRateCard=rateCardFor(operation,input?.modelId);
  if(!selectedRateCard||typeof selectedRateCard.version!=="string"||!selectedRateCard.version.trim()||typeof selectedRateCard.sourceUrl!=="string"||!selectedRateCard.sourceUrl.startsWith("https://"))
   throw fail("A verified, versioned exact-operation ElevenLabs rate card is required.","ELEVENLABS_PRICE_UNVERIFIED");
  const stableKey=typeof idempotencyKey==="string"&&idempotencyKey.trim()?bounded(idempotencyKey,200,"Idempotency key"):null;
  const requestHash=sha({provider:"elevenlabs",operation,input,ownerId:scope.ownerId,projectId:scope.projectId,idempotencyKey:stableKey,rateCardVersion:selectedRateCard.version});
  let reservation,providerCompleted=false;
  try{
   reservation=await authorizeAndReserve({provider:"elevenlabs",operation,requestHash,idempotencyKey:stableKey,input,estimate,rateCard:selectedRateCard,...scope});
   if(!reservation||reservation.approved!==true||!reservation.reservationId||!reservation.quoteId)
    throw fail("An approved quote and customer/provider reservations are required before ElevenLabs execution.","ELEVENLABS_APPROVAL_REQUIRED");
   const result=await run(reservation);
   providerCompleted=true;
   const usage=usageFromResponse(result);
   if(!usage||!Number.isFinite(usage.audioSeconds)||usage.audioSeconds<=0)
    throw fail("Provider usage could not be verified; settlement is held for reconciliation.","ELEVENLABS_USAGE_UNAVAILABLE");
   const settled=await settleActualCost({reservationId:reservation.reservationId,provider:"elevenlabs",operation,usage,providerReceipt:result.receipt||null,rateCard:selectedRateCard,...scope});
   if(!settled||settled.settled!==true)throw fail("Actual transcription/alignment cost settlement is unresolved.","VIDEO_BUDGET_COST_UNRESOLVED");
   return Object.freeze({...result,provider:"elevenlabs",operation,usage,settlement:Object.freeze({settled:true,reference:settled.reference||null})});
  }catch(error){
   if(reservation?.reservationId&&!providerCompleted&&error?.code!=="ELEVENLABS_SUBMISSION_UNKNOWN"){
    try{await releaseReservation({reservationId:reservation.reservationId,reasonCode:error?.code||"ELEVENLABS_ANALYSIS_FAILED",...scope});}catch{}
   }
   throw error;
  }
 }
 async function loadPrivateSource({assetId,ownerId,projectId,action}){
  if(typeof resolveAuthorizedAsset!=="function"||typeof readPrivateAudio!=="function")
   throw fail("Audio analysis requires an authorized private asset resolver and byte reader.","ELEVENLABS_SOURCE_CONFIGURATION_REQUIRED");
  const source=await resolveAuthorizedAsset({assetId,ownerId,projectId,action});
  if(!source||source.authorized!==true||source.ownerId!==ownerId||source.projectId!==projectId)
   throw fail("Source audio is not authorized for this owner and project.","ELEVENLABS_SOURCE_ASSET_REQUIRED");
  const durationSeconds=Number(source.durationSeconds);
  if(!Number.isFinite(durationSeconds)||durationSeconds<0.1||durationSeconds>10800)
   throw fail("Source media requires verified duration metadata.","ELEVENLABS_SOURCE_DURATION_REQUIRED");
  const media=await readPrivateAudio({assetId,ownerId,projectId,action});
  const bytes=media?.bytes instanceof Uint8Array?media.bytes:Buffer.isBuffer(media?.bytes)?media.bytes:null;
  const mimeType=String(media?.mimeType||source.mediaType||"").toLowerCase();
  const accepted=new Set(["audio/mpeg","audio/mp3","audio/wav","audio/x-wav","audio/flac","audio/ogg","audio/mp4","audio/aac","audio/webm","video/mp4","video/webm","video/quicktime"]);
  if(!bytes||bytes.byteLength<4||bytes.byteLength>50*1024*1024||!accepted.has(mimeType))
   throw fail("Private source audio is missing, oversized or has an unsupported media type.","ELEVENLABS_SOURCE_MEDIA_INVALID");
  return {source,bytes,mimeType,filename:bounded(String(media.filename||assetId).replace(/[^a-zA-Z0-9._-]/g,"_").slice(0,100)||"source-audio",100,"Source filename"),durationSeconds};
 }
 async function execute({operation,input,estimate,run,usageFromResponse,ownerId,projectId,idempotencyKey}){
  assertEnabled();
  if(typeof ingestPrivateAudio!=="function")throw fail("Audio generation requires a private output ingestor.","ELEVENLABS_PRIVATE_INGESTION_REQUIRED");
  const scope=requireScope(ownerId,projectId);
  const selectedRateCard=rateCardFor(operation,input?.modelId);
  if(!selectedRateCard||typeof selectedRateCard.version!=="string"||!selectedRateCard.version.trim()||typeof selectedRateCard.sourceUrl!=="string"||!selectedRateCard.sourceUrl.startsWith("https://"))
   throw fail("A verified, versioned exact-operation ElevenLabs rate card is required.","ELEVENLABS_PRICE_UNVERIFIED");
  const stableKey=typeof idempotencyKey==="string"&&idempotencyKey.trim()?bounded(idempotencyKey,200,"Idempotency key"):null;
  const requestHash=sha({provider:"elevenlabs",operation,input,ownerId:scope.ownerId,projectId:scope.projectId,idempotencyKey:stableKey,rateCardVersion:selectedRateCard.version});
  let reservation,providerCompleted=false;
  try{
   reservation=await authorizeAndReserve({provider:"elevenlabs",operation,requestHash,idempotencyKey:stableKey,input,estimate,rateCard:selectedRateCard,...scope});
   if(!reservation||reservation.approved!==true||!reservation.reservationId||!reservation.quoteId)
    throw fail("An approved quote and customer/provider reservations are required before ElevenLabs execution.","ELEVENLABS_APPROVAL_REQUIRED");
   const result=await run(reservation);
   providerCompleted=true;
   const usage=usageFromResponse(result);
   const asset=await ingestPrivateAudio({provider:"elevenlabs",operation,bytes:result.bytes,mimeType:result.mimeType,metadata:{...scope,model:result.model,voiceId:result.voiceId||null,usage,requestHash,reservationId:reservation.reservationId}});
   if(!asset||typeof asset.assetId!=="string"||!asset.assetId)throw fail("Private audio ingestion did not return an internal asset ID.","ELEVENLABS_PRIVATE_INGESTION_FAILED");
   const settled=await settleActualCost({reservationId:reservation.reservationId,provider:"elevenlabs",operation,usage,providerReceipt:result.receipt||null,rateCard:selectedRateCard,...scope});
   if(!settled||settled.settled!==true)throw fail("ElevenLabs actual cost settlement is unresolved; output is quarantined for reconciliation.","VIDEO_BUDGET_COST_UNRESOLVED");
   return Object.freeze({provider:"elevenlabs",operation,assetId:asset.assetId,model:result.model,usage,settlement:Object.freeze({settled:true,reference:settled.reference||null})});
  }catch(error){
   if(reservation?.reservationId&&!providerCompleted&&error?.code!=="ELEVENLABS_SUBMISSION_UNKNOWN"){
    try{await releaseReservation({reservationId:reservation.reservationId,reasonCode:error?.code||"ELEVENLABS_OPERATION_FAILED",...scope});}catch{}
   }
   throw error;
  }
 }
 return Object.freeze({
  provider:"elevenlabs",
  async generateSpeech({ownerId,projectId,text,voiceId,modelId="eleven_multilingual_v2",outputFormat="mp3_44100_128",settings={},estimate,signal,idempotencyKey}={}){
   assertEnabled();
   const scope=requireScope(ownerId,projectId);
   const content=bounded(text,50000,"Speech text");
   if(!/^[a-zA-Z0-9_-]{1,100}$/.test(String(voiceId||"")))throw fail("A valid voice ID is required.","ELEVENLABS_VOICE_INVALID");
   if(typeof resolveVoice!=="function")throw fail("Speech generation requires a project-scoped voice authorization resolver.","ELEVENLABS_VOICE_CONFIGURATION_REQUIRED");
   const voice=await resolveVoice({voiceId,action:"text_to_speech",...scope});
   if(!voice||voice.authorized!==true||voice.consentVerified!==true||voice.voiceId!==voiceId)
    throw fail("The selected voice is not authorized for this project or lacks verified consent.","ELEVENLABS_VOICE_CONSENT_REQUIRED");
   if(!["eleven_multilingual_v2","eleven_flash_v2_5","eleven_turbo_v2_5","eleven_v3"].includes(modelId))
    throw fail("The selected ElevenLabs speech model is not in the server allowlist.","ELEVENLABS_MODEL_NOT_ALLOWED");
   return execute({ownerId,projectId,idempotencyKey,operation:"speech.generate",input:{text:content,voiceId,modelId,outputFormat,settings},estimate,run:async()=>{
    const bytes=await request("/v1/text-to-speech/"+encodeURIComponent(voiceId)+"?output_format="+encodeURIComponent(outputFormat),{method:"POST",headers:{"content-type":"application/json","accept":"audio/mpeg"},body:JSON.stringify({text:content,model_id:modelId,voice_settings:settings}),signal,responseType:"bytes"});
    return {bytes,mimeType:outputFormat.startsWith("pcm")?"audio/pcm":"audio/mpeg",model:modelId,voiceId,receipt:null};
   },usageFromResponse:()=>({inputCharacters:content.length,billingUnit:"characters",modelId})});
  },
  async generateSoundEffect({ownerId,projectId,prompt,durationSeconds,modelId="eleven_text_to_sound_v3",promptInfluence=0.3,estimate,signal,idempotencyKey}={}){
   assertEnabled();requireScope(ownerId,projectId);
   const text=bounded(prompt,2000,"Sound-effect prompt");
   if(durationSeconds!==undefined&&durationSeconds!==null&&(!Number.isFinite(durationSeconds)||durationSeconds<0.5||durationSeconds>30))throw fail("Sound-effect duration must be between 0.5 and 30 seconds when specified.","ELEVENLABS_INPUT_INVALID");
   if(modelId!=="eleven_text_to_sound_v3")throw fail("Only the current SFX v3 model is enabled.","ELEVENLABS_MODEL_NOT_ALLOWED");
   if(!Number.isFinite(promptInfluence)||promptInfluence<0||promptInfluence>1)throw fail("Prompt influence must be between 0 and 1.","ELEVENLABS_INPUT_INVALID");
   return execute({ownerId,projectId,idempotencyKey,operation:"sound_effect.generate",input:{prompt:text,durationSeconds,modelId,promptInfluence},estimate,run:async()=>{
    const response=await request("/v1/sound-generation",{method:"POST",headers:{"content-type":"application/json","accept":"audio/mpeg"},body:JSON.stringify({text,...(durationSeconds===undefined||durationSeconds===null?{}:{duration_seconds:durationSeconds}),model_id:modelId,prompt_influence:promptInfluence}),signal,responseType:"bytesWithHeaders"});
    return {bytes:response.bytes,responseHeaders:response.headers,mimeType:"audio/mpeg",model:modelId,receipt:null};
   },usageFromResponse:result=>{
    const characterCost=Number(result.responseHeaders?.get?.("character-cost"));
    if(!Number.isSafeInteger(characterCost)||characterCost<1)throw fail("ElevenLabs did not return a valid character-cost usage receipt; settlement is held for reconciliation.","ELEVENLABS_USAGE_UNAVAILABLE");
    return {characterCost,billingUnit:"characters",durationSeconds:durationSeconds??null,modelId};
   }});
  },
  async transcribeAudio({sourceAssetId,ownerId,projectId,modelId="scribe_v3",languageCode,diarize=true,numSpeakers,tagAudioEvents=true,estimate,signal,idempotencyKey}={}){
   assertEnabled();const scope=requireScope(ownerId,projectId);
   const assetId=bounded(sourceAssetId,160,"Source asset ID");
   if(!["scribe_v2","scribe_v3"].includes(modelId))throw fail("Only verified Scribe transcription models are enabled.","ELEVENLABS_MODEL_NOT_ALLOWED");
   if(languageCode&&!/^[a-z]{2,3}$/.test(languageCode))throw fail("Language code must be an ISO-639 language code.","ELEVENLABS_INPUT_INVALID");
   if(typeof diarize!=="boolean"||typeof tagAudioEvents!=="boolean"||numSpeakers!==undefined&&(!Number.isInteger(numSpeakers)||numSpeakers<1||numSpeakers>32))throw fail("Transcription diarization settings are invalid.","ELEVENLABS_INPUT_INVALID");
   const source=await loadPrivateSource({assetId,...scope,action:"transcription_source"});
   const input={sourceAssetId:assetId,modelId,languageCode:languageCode||null,diarize,numSpeakers:numSpeakers??null,tagAudioEvents,sourceAudioSeconds:source.durationSeconds};
   return executeTranscript({ownerId,projectId,idempotencyKey,operation:"speech_to_text.transcribe",input,estimate,run:async()=>{
    const form=new FormData();form.append("file",new Blob([source.bytes],{type:source.mimeType}),source.filename);form.append("model_id",modelId);
    form.append("timestamps_granularity","word");form.append("diarize",String(diarize));form.append("tag_audio_events",String(tagAudioEvents));
    if(languageCode)form.append("language_code",languageCode);if(numSpeakers)form.append("num_speakers",String(numSpeakers));
    const payload=await request("/v1/speech-to-text",{method:"POST",body:form,signal});
    const transcript=String(payload.text||"").trim();
    const words=Array.isArray(payload.words)?payload.words.slice(0,20000).map(word=>({text:String(word.text||"").slice(0,200),start:Number(word.start),end:Number(word.end),speakerId:word.speaker_id||null,type:word.type||"word"})).filter(word=>word.text&&Number.isFinite(word.start)&&Number.isFinite(word.end)&&word.start>=0&&word.end>word.start):[];
    if(!transcript||transcript.length>1000000||words.length<1||words.length>20000||words.some(word=>word.end>source.durationSeconds+2))throw fail("Scribe returned an empty, oversized or invalidly timed transcript.","ELEVENLABS_TRANSCRIPT_INVALID");
    return {transcript,languageCode:payload.language_code||languageCode||null,languageProbability:Number.isFinite(Number(payload.language_probability))?Number(payload.language_probability):null,words,model:modelId,receipt:{audioSeconds:source.durationSeconds}};
   },usageFromResponse:result=>({audioSeconds:source.durationSeconds,billingUnit:"seconds",modelId})});
  },
  async alignAudio({sourceAssetId,text,ownerId,projectId,estimate,signal,idempotencyKey}={}){
   assertEnabled();const scope=requireScope(ownerId,projectId);
   const assetId=bounded(sourceAssetId,160,"Source asset ID"),transcript=bounded(text,200000,"Alignment transcript");
   const source=await loadPrivateSource({assetId,...scope,action:"forced_alignment_source"});
   if(!source.mimeType.startsWith("audio/"))throw fail("Forced alignment requires an audio asset, not a video container.","ELEVENLABS_SOURCE_MEDIA_INVALID");
   const input={sourceAssetId:assetId,text:transcript,modelId:"forced-alignment",sourceAudioSeconds:source.durationSeconds};
   return executeTranscript({ownerId,projectId,idempotencyKey,operation:"forced_alignment.create",input,estimate,run:async()=>{
    const form=new FormData();form.append("file",new Blob([source.bytes],{type:source.mimeType}),source.filename);form.append("text",transcript);
    const payload=await request("/v1/forced-alignment",{method:"POST",body:form,signal});
    const words=Array.isArray(payload.words)?payload.words.slice(0,20000).map(word=>({text:String(word.text||"").slice(0,200),start:Number(word.start),end:Number(word.end),loss:Number.isFinite(Number(word.loss))?Number(word.loss):null})).filter(word=>word.text&&Number.isFinite(word.start)&&Number.isFinite(word.end)&&word.start>=0&&word.end>word.start):[];
    if(!words.length||words.some(word=>word.end>source.durationSeconds+2))throw fail("Forced alignment returned no valid word timings within the source duration.","ELEVENLABS_ALIGNMENT_INVALID");
    return {words,loss:Number.isFinite(Number(payload.loss))?Number(payload.loss):null,model:"forced-alignment",receipt:{audioSeconds:source.durationSeconds}};
   },usageFromResponse:result=>({audioSeconds:source.durationSeconds,billingUnit:"seconds",modelId:"forced-alignment"})});
  },
  async createDubbing({sourceAssetId,targetLanguage,sourceLanguage,ownerId,projectId,estimate,signal,idempotencyKey}={}){
   assertEnabled();
   const scope=requireScope(ownerId,projectId);
   const assetId=bounded(sourceAssetId,160,"Source asset ID"),target=bounded(targetLanguage,20,"Target language");
   const source=sourceLanguage?bounded(sourceLanguage,20,"Source language"):undefined;
   if(typeof persistDubbingTask!=="function"||typeof recordDubbingSubmission!=="function"||typeof markDubbingSubmissionFailure!=="function"||typeof resolveAuthorizedAsset!=="function")throw fail("Dubbing requires an authorized source resolver and durable task persistence.","ELEVENLABS_DUBBING_CONFIGURATION_REQUIRED");
   const sourceAsset=await resolveAuthorizedAsset({assetId,ownerId,projectId,action:"dubbing_source"});
   if(!sourceAsset||sourceAsset.authorized!==true||sourceAsset.ownerId!==ownerId||sourceAsset.projectId!==projectId||!sourceAsset.downloadUrl)throw fail("Dubbing source must be explicitly authorized for this owner and project.","ELEVENLABS_SOURCE_ASSET_REQUIRED");
   const sourceUrl=new URL(sourceAsset.downloadUrl);
   if(sourceUrl.protocol!=="https:"||sourceUrl.username||sourceUrl.password||sourceUrl.port||sourceUrl.hash||
      !Array.isArray(allowedSourceHosts)||!allowedSourceHosts.some(host=>sourceUrl.hostname===host||sourceUrl.hostname.endsWith("."+host)))
    throw fail("Dubbing source URL is not on the private asset download allowlist.","ELEVENLABS_SOURCE_ASSET_REQUIRED");
   const sourceAudioSeconds=Number(sourceAsset.durationSeconds);
   if(!Number.isFinite(sourceAudioSeconds)||sourceAudioSeconds<0.5||sourceAudioSeconds>10800)
    throw fail("Dubbing requires verified source-media duration from private asset metadata.","ELEVENLABS_SOURCE_DURATION_REQUIRED");
   const selectedRateCard=rateCardFor("dubbing.create","dubbing_v2");
   if(!selectedRateCard||typeof selectedRateCard.version!=="string"||!selectedRateCard.version.trim()||typeof selectedRateCard.sourceUrl!=="string"||!selectedRateCard.sourceUrl.startsWith("https://"))throw fail("A verified, versioned ElevenLabs dubbing rate card is required.","ELEVENLABS_PRICE_UNVERIFIED");
   const input={sourceAssetId:assetId,targetLanguage:target,sourceLanguage:source||null,ownerId,projectId,sourceAudioSeconds};
   const stableKey=typeof idempotencyKey==="string"&&idempotencyKey.trim()?bounded(idempotencyKey,200,"Idempotency key"):null;
   const requestHash=sha({provider:"elevenlabs",operation:"dubbing.create",input,idempotencyKey:stableKey,rateCardVersion:selectedRateCard.version});
   const reservation=await authorizeAndReserve({provider:"elevenlabs",operation:"dubbing.create",requestHash,idempotencyKey:stableKey,input,estimate,rateCard:selectedRateCard,...scope});
   if(!reservation||reservation.approved!==true||!reservation.reservationId||!reservation.quoteId)throw fail("An approved quote and both reservations are required before dubbing.","ELEVENLABS_APPROVAL_REQUIRED");
   let providerCreated=false,journalCreated=false;
   try{
    const journal=await recordDubbingSubmission({provider:"elevenlabs",operation:"dubbing.create",ownerId,projectScopeId:projectId,sourceAssetId:assetId,targetLanguage:target,sourceLanguage:source||null,sourceAudioSeconds,quoteId:reservation.quoteId,reservationId:reservation.reservationId,requestHash,rateCardVersion:selectedRateCard.version});
    if(!journal?.created)throw fail("Dubbing request was not durably journaled; no provider request was sent.","ELEVENLABS_SUBMISSION_JOURNAL_FAILED");
    journalCreated=true;
    const form=new FormData();form.append("source_url",sourceUrl.toString());form.append("target_language",target);form.append("model_id","dubbing_v2");form.append("reference","executive-visuals:"+requestHash);if(source)form.append("source_language",source);if(dubbingWebhookIds.length)form.append("webhook_ids",JSON.stringify(dubbingWebhookIds));
    const payload=await request("/v1/dubbing/project",{method:"POST",body:form,signal});
    providerCreated=true;
    const providerProjectId=safeId(payload.project_id),languageId=safeId(payload.language_ids?.[0]);
    if(!providerProjectId||!languageId)throw fail("ElevenLabs returned an incomplete dubbing project handle.","ELEVENLABS_TASK_INVALID");
    await persistDubbingTask({provider:"elevenlabs",ownerId,projectId:providerProjectId,projectScopeId:projectId,sourceAssetId:assetId,languageId,targetLanguage:target,sourceLanguage:source||null,sourceAudioSeconds,quoteId:reservation.quoteId,reservationId:reservation.reservationId,requestHash,rateCardVersion:selectedRateCard.version});
    return Object.freeze({provider:"elevenlabs",status:"queued",projectId:providerProjectId,projectScopeId:projectId,languageId,targetLanguage:target});
   }catch(error){
    const state=providerCreated||error?.code==="ELEVENLABS_SUBMISSION_UNKNOWN"?"reconciliation_required":"failed";
    if(journalCreated)try{await markDubbingSubmissionFailure({ownerId,requestHash,state,errorCode:error?.code||"ELEVENLABS_DUBBING_CREATE_FAILED"});}catch{}
    if(state==="failed"&&error?.code!=="ELEVENLABS_SUBMISSION_REPLAY")try{await releaseReservation({reservationId:reservation.reservationId,reasonCode:error?.code||"ELEVENLABS_DUBBING_CREATE_FAILED",...scope});}catch{}
    throw error;
   }
  },
  async addDubbingLanguage({providerProjectId,sourceAssetId,targetLanguage,ownerId,projectId,estimate,signal,idempotencyKey}={}){
   assertEnabled();const scope=requireScope(ownerId,projectId);
   const providerProject=safeId(providerProjectId),assetId=bounded(sourceAssetId,160,"Source asset ID");
   const target=bounded(targetLanguage,20,"Target language");
   if(!/^[a-z]{2,3}(?:-[A-Z]{2})?$/.test(target))throw fail("Target language must be a supported BCP-47 language or dialect tag.","ELEVENLABS_LANGUAGE_INVALID");
   if(typeof resolveDubbingProject!=="function"||typeof persistDubbingTask!=="function"||typeof recordDubbingSubmission!=="function"||typeof markDubbingSubmissionFailure!=="function")
    throw fail("Additional dubbing languages require owner-scoped project lookup and durable task journaling.","ELEVENLABS_DUBBING_CONFIGURATION_REQUIRED");
   const projectRecord=await resolveDubbingProject({providerProjectId:providerProject,ownerId,projectScopeId:projectId});
   if(!projectRecord||projectRecord.authorized!==true||projectRecord.ownerId!==ownerId||projectRecord.projectScopeId!==projectId||projectRecord.providerProjectId!==providerProject||projectRecord.sourceAssetId!==assetId||projectRecord.state!=="ready")
    throw fail("Dubbing project is not ready or is not authorized for this owner and source asset.","ELEVENLABS_DUBBING_PROJECT_FORBIDDEN");
   const sourceAudioSeconds=Number(projectRecord.sourceAudioSeconds);
   if(!Number.isFinite(sourceAudioSeconds)||sourceAudioSeconds<0.5||sourceAudioSeconds>10800)throw fail("Dubbing project has no verified source duration.","ELEVENLABS_SOURCE_DURATION_REQUIRED");
   const operation="dubbing.language.create",selectedRateCard=rateCardFor(operation,"dubbing_v2");
   if(!selectedRateCard||typeof selectedRateCard.version!=="string"||!selectedRateCard.version.trim()||typeof selectedRateCard.sourceUrl!=="string"||!selectedRateCard.sourceUrl.startsWith("https://"))
    throw fail("A verified, versioned additional-language rate card is required.","ELEVENLABS_PRICE_UNVERIFIED");
   const input={providerProjectId:providerProject,sourceAssetId:assetId,targetLanguage:target,sourceAudioSeconds,modelId:"dubbing_v2"};
   const stableKey=typeof idempotencyKey==="string"&&idempotencyKey.trim()?bounded(idempotencyKey,200,"Idempotency key"):null;
   const requestHash=sha({provider:"elevenlabs",operation,input,ownerId,projectId,idempotencyKey:stableKey,rateCardVersion:selectedRateCard.version});
   const reservation=await authorizeAndReserve({provider:"elevenlabs",operation,requestHash,idempotencyKey:stableKey,input,estimate,rateCard:selectedRateCard,...scope});
   if(!reservation||reservation.approved!==true||!reservation.reservationId||!reservation.quoteId)throw fail("An approved quote and customer/provider reservations are required for every additional language.","ELEVENLABS_APPROVAL_REQUIRED");
   let providerCreated=false,journalCreated=false;
   try{
    const journal=await recordDubbingSubmission({provider:"elevenlabs",operation,ownerId,projectScopeId:projectId,providerProjectId:providerProject,sourceAssetId:assetId,targetLanguage:target,sourceAudioSeconds,quoteId:reservation.quoteId,reservationId:reservation.reservationId,requestHash,rateCardVersion:selectedRateCard.version});
    if(!journal?.created)throw fail("Additional-language submission was not durably journaled; no provider request was sent.","ELEVENLABS_SUBMISSION_JOURNAL_FAILED");
    journalCreated=true;
    const payload=await request("/v1/dubbing/project/"+encodeURIComponent(providerProject)+"/language",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({target_language:target}),signal});
    providerCreated=true;
    const languageId=safeId(payload.language_id);
    await persistDubbingTask({provider:"elevenlabs",operation,ownerId,projectId:providerProject,projectScopeId:projectId,sourceAssetId:assetId,languageId,targetLanguage:target,sourceAudioSeconds,quoteId:reservation.quoteId,reservationId:reservation.reservationId,requestHash,rateCardVersion:selectedRateCard.version,state:"submitted"});
    return Object.freeze({provider:"elevenlabs",status:String(payload.status||"queued"),projectId:providerProject,projectScopeId:projectId,languageId,targetLanguage:target,operation});
   }catch(error){
    const state=providerCreated||error?.code==="ELEVENLABS_SUBMISSION_UNKNOWN"?"reconciliation_required":"failed";
    if(journalCreated)try{await markDubbingSubmissionFailure({ownerId,requestHash,state,errorCode:error?.code||"ELEVENLABS_LANGUAGE_CREATE_FAILED"});}catch{}
    if(state==="failed"&&error?.code!=="ELEVENLABS_SUBMISSION_REPLAY")try{await releaseReservation({reservationId:reservation.reservationId,reasonCode:error?.code||"ELEVENLABS_LANGUAGE_CREATE_FAILED",...scope});}catch{}
    throw error;
   }
  },
  async retryDubbingLanguage({providerProjectId,sourceAssetId,targetLanguage,ownerId,projectId,signal,idempotencyKey}={}){
   assertEnabled();const scope=requireScope(ownerId,projectId);
   const providerProject=safeId(providerProjectId),assetId=bounded(sourceAssetId,160,"Source asset ID");
   const target=bounded(targetLanguage,20,"Target language");
   if(!/^[a-z]{2,3}(?:-[A-Z]{2})?$/.test(target)||typeof resolveDubbingProject!=="function"||
     typeof recordDubbingSubmission!=="function"||typeof persistDubbingTask!=="function"||typeof markDubbingSubmissionFailure!=="function")
    throw fail("First-language retry requires a valid language and durable project/task repositories.","ELEVENLABS_RETRY_CONFIGURATION_REQUIRED");
   const projectRecord=await resolveDubbingProject({providerProjectId:providerProject,ownerId,projectScopeId:projectId});
   if(!projectRecord||projectRecord.authorized!==true||projectRecord.ownerId!==ownerId||
     projectRecord.projectScopeId!==projectId||projectRecord.providerProjectId!==providerProject||
     projectRecord.sourceAssetId!==assetId||projectRecord.operation!=="dubbing.create"||
     projectRecord.state!=="failed"||projectRecord.targetLanguage!==target||
     projectRecord.prepaidRetryActive===true||projectRecord.prepaidRetryCompleted===true||
     !projectRecord.reservationId||!projectRecord.quoteId)
    throw fail("Only an idle, failed prepaid first language can be retried on its original authorized project.","ELEVENLABS_PREPAID_RETRY_NOT_AVAILABLE");
   const liveProject=await request("/v1/dubbing/project/"+encodeURIComponent(providerProject),{signal});
   if(liveProject.status!=="ready")throw fail("The original Dubbing project must remain ready before a prepaid language retry.","ELEVENLABS_PREPAID_RETRY_NOT_AVAILABLE");
   const selectedRateCard=rateCardFor("dubbing.create","dubbing_v2");
   if(!selectedRateCard||selectedRateCard.version!==projectRecord.rateCardVersion||
     typeof selectedRateCard.sourceUrl!=="string"||!selectedRateCard.sourceUrl.startsWith("https://"))
    throw fail("The original approved Dubbing v2 rate-card version is unavailable for prepaid retry.","ELEVENLABS_PRICE_UNVERIFIED");
   const stableKey=typeof idempotencyKey==="string"&&idempotencyKey.trim()?bounded(idempotencyKey,200,"Idempotency key"):null;
   if(!stableKey)throw fail("Prepaid language retry requires a stable idempotency key.","ELEVENLABS_IDEMPOTENCY_REQUIRED");
   const retryAttempt=Number(projectRecord.prepaidRetryCount||0)+1;
   if(!Number.isInteger(retryAttempt)||retryAttempt<1||retryAttempt>20)
    throw fail("The prepaid first-language retry limit has been reached.","ELEVENLABS_PREPAID_RETRY_LIMIT");
   const input={providerProjectId:providerProject,sourceAssetId:assetId,targetLanguage:target,
    sourceAudioSeconds:Number(projectRecord.sourceAudioSeconds),originalRequestHash:projectRecord.requestHash,retryAttempt};
   const requestHash=sha({provider:"elevenlabs",operation:"dubbing.language.retry",input,ownerId,projectId,
    idempotencyKey:stableKey,rateCardVersion:selectedRateCard.version});
   let providerCreated=false,journalCreated=false;
   try{
    const journal=await recordDubbingSubmission({provider:"elevenlabs",operation:"dubbing.language.retry",ownerId,
     projectScopeId:projectId,providerProjectId:providerProject,sourceAssetId:assetId,targetLanguage:target,
     sourceLanguage:projectRecord.sourceLanguage||null,sourceAudioSeconds:Number(projectRecord.sourceAudioSeconds),
     quoteId:projectRecord.quoteId,reservationId:projectRecord.reservationId,requestHash,rateCardVersion:selectedRateCard.version,
     parentRequestHash:projectRecord.requestHash,retryAttempt});
    if(!journal?.created)throw fail("Prepaid retry was not durably journaled; no provider request was sent.","ELEVENLABS_SUBMISSION_JOURNAL_FAILED");
    journalCreated=true;
    const payload=await request("/v1/dubbing/project/"+encodeURIComponent(providerProject)+"/language",{
     method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({target_language:target}),signal
    });
    providerCreated=true;
    const languageId=safeId(payload.language_id);
    if(!languageId)throw fail("ElevenLabs returned no language identifier for the prepaid retry.","ELEVENLABS_TASK_INVALID");
    await persistDubbingTask({provider:"elevenlabs",operation:"dubbing.language.retry",ownerId,projectId:providerProject,
     projectScopeId:projectId,sourceAssetId:assetId,languageId,targetLanguage:target,
     sourceLanguage:projectRecord.sourceLanguage||null,sourceAudioSeconds:Number(projectRecord.sourceAudioSeconds),
     quoteId:projectRecord.quoteId,reservationId:projectRecord.reservationId,requestHash,
     rateCardVersion:selectedRateCard.version,state:"submitted"});
    return Object.freeze({provider:"elevenlabs",status:String(payload.status||"queued"),projectId:providerProject,
     projectScopeId:projectId,languageId,targetLanguage:target,operation:"dubbing.language.retry",reusedPrepaidReservation:true});
   }catch(error){
    if(journalCreated)try{await markDubbingSubmissionFailure({ownerId,requestHash,
     state:providerCreated||error?.code==="ELEVENLABS_SUBMISSION_UNKNOWN"?"reconciliation_required":"failed",
     errorCode:error?.code||"ELEVENLABS_PREPAID_RETRY_FAILED"});}catch{}
    throw error;
   }
  },
  async getDubbingStatus(projectId,languageId,{ownerId,projectScopeId,signal}={}){
   assertEnabled();requireScope(ownerId,projectScopeId);
   const project=safeId(projectId),language=safeId(languageId);
   if(typeof getDubbingTask!=="function")throw fail("Dubbing status requires owner-scoped durable task lookup.","ELEVENLABS_DUBBING_CONFIGURATION_REQUIRED");
   const task=await getDubbingTask({projectId:project,languageId:language,ownerId,projectScopeId});
   if(!task||task.provider!=="elevenlabs"||task.ownerId!==ownerId||task.projectScopeId!==projectScopeId)throw fail("Dubbing task is not authorized for this owner and project.","ELEVENLABS_TASK_FORBIDDEN");
   const [projectState,languageState]=await Promise.all([
    request("/v1/dubbing/project/"+encodeURIComponent(project),{signal}),
    request("/v1/dubbing/project/"+encodeURIComponent(project)+"/language/"+encodeURIComponent(language),{signal})
   ]);
   return Object.freeze({projectId:project,languageId:language,projectStatus:String(projectState.status||"unknown"),status:String(languageState.status||"unknown"),targetLanguage:languageState.target_language||null,revision:Number(languageState.revision)||0,outputRevision:Number(languageState.output_revision)||0,outputsAvailable:Boolean(languageState.outputs?.lossless_audio),error:languageState.error||projectState.error||null});
  },
  async getDubbingTranscript({providerProjectId,ownerId,projectScopeId,signal}={}){
   assertEnabled();requireScope(ownerId,projectScopeId);
   if(typeof resolveDubbingProject!=="function")throw fail("Dubbing transcript access requires owner-scoped project lookup.","ELEVENLABS_DUBBING_CONFIGURATION_REQUIRED");
   const project=safeId(providerProjectId),record=await resolveDubbingProject({providerProjectId:project,ownerId,projectScopeId});
   if(!record||record.authorized!==true||record.ownerId!==ownerId||record.projectScopeId!==projectScopeId||record.providerProjectId!==project)throw fail("Dubbing project is not authorized for this owner.","ELEVENLABS_DUBBING_PROJECT_FORBIDDEN");
   const sourceDuration=Number(record.sourceAudioSeconds);
   if(!Number.isFinite(sourceDuration)||sourceDuration<0.5||sourceDuration>10800)throw fail("Dubbing source transcript requires verified source duration metadata.","ELEVENLABS_SOURCE_DURATION_REQUIRED");
   const payload=await request("/v1/dubbing/project/"+encodeURIComponent(project)+"/transcript",{signal});
   if(!Array.isArray(payload.segments)||payload.segments.length>20000)throw fail("Provider source transcript is invalid or oversized.","ELEVENLABS_TRANSCRIPT_INVALID");
   const segments=payload.segments.map(segment=>({id:safeId(segment.id),text:bounded(String(segment.text||""),10000,"Transcript segment"),speakerId:segment.speaker_id||null,start:Number(segment.start_s),end:Number(segment.end_s)}));
   if(segments.some(segment=>!Number.isFinite(segment.start)||!Number.isFinite(segment.end)||segment.start<0||segment.end<=segment.start||segment.end>sourceDuration+2))throw fail("Provider source transcript has invalid segment timing.","ELEVENLABS_TRANSCRIPT_INVALID");
   return Object.freeze({providerProjectId:project,language:payload.language||null,revision:Number(payload.revision)||0,segments});
  },
  async getDubbingLanguageTranscript({projectId,languageId,ownerId,projectScopeId,signal}={}){
   assertEnabled();requireScope(ownerId,projectScopeId);
   const project=safeId(projectId),language=safeId(languageId);
   if(typeof getDubbingTask!=="function")throw fail("Language transcript access requires owner-scoped task lookup.","ELEVENLABS_DUBBING_CONFIGURATION_REQUIRED");
   const task=await getDubbingTask({projectId:project,languageId:language,ownerId,projectScopeId});
   if(!task||task.provider!=="elevenlabs"||task.ownerId!==ownerId||task.projectScopeId!==projectScopeId)throw fail("Dubbing language is not authorized for this owner.","ELEVENLABS_TASK_FORBIDDEN");
   const payload=await request("/v1/dubbing/project/"+encodeURIComponent(project)+"/language/"+encodeURIComponent(language)+"/transcript",{signal});
   if(!Array.isArray(payload.segments)||payload.segments.length>20000)throw fail("Provider language transcript is invalid or oversized.","ELEVENLABS_TRANSCRIPT_INVALID");
   const segments=payload.segments.map(segment=>({id:safeId(segment.id),speakerId:segment.speaker_id||null,start:Number(segment.start_s),end:Number(segment.end_s),sourceText:bounded(String(segment.source_text||""),10000,"Source segment"),translation:segment.translation===null?null:bounded(String(segment.translation||""),10000,"Translated segment")}));
   if(segments.some(segment=>!Number.isFinite(segment.start)||!Number.isFinite(segment.end)||segment.start<0||segment.end<=segment.start))throw fail("Provider language transcript contains invalid segment timing.","ELEVENLABS_TRANSCRIPT_INVALID");
   return Object.freeze({projectId:project,languageId:language,sourceLanguage:payload.source_language||null,targetLanguage:payload.target_language||null,revision:Number(payload.revision)||0,segments});
  },
  async updateDubbingTranslation({projectId,languageId,segmentId,translation,ownerId,projectScopeId,signal}={}){
   assertEnabled();requireScope(ownerId,projectScopeId);
   if(typeof hasDubbingEnterpriseEntitlement!=="function"||await hasDubbingEnterpriseEntitlement({ownerId,projectScopeId,feature:"dubbing.transcript_edit"})!==true)
    throw fail("Dubbing transcript editing requires a verified Enterprise entitlement.","ELEVENLABS_ENTERPRISE_REQUIRED");
   const project=safeId(projectId),language=safeId(languageId),segment=safeId(segmentId);
   if(typeof getDubbingTask!=="function")throw fail("Translation editing requires owner-scoped task lookup.","ELEVENLABS_DUBBING_CONFIGURATION_REQUIRED");
   const task=await getDubbingTask({projectId:project,languageId:language,ownerId,projectScopeId});
   if(!task||task.provider!=="elevenlabs"||task.ownerId!==ownerId||task.projectScopeId!==projectScopeId)throw fail("Dubbing language is not authorized for this owner.","ELEVENLABS_TASK_FORBIDDEN");
   if(translation!==null&&typeof translation!=="string")throw fail("Translation must be text or null.","ELEVENLABS_INPUT_INVALID");
   const text=translation===null?null:bounded(translation,10000,"Translated segment");
   const payload=await request("/v1/dubbing/project/"+encodeURIComponent(project)+"/language/"+encodeURIComponent(language)+"/transcript/segment/"+encodeURIComponent(segment),{method:"PATCH",headers:{"content-type":"application/json"},body:JSON.stringify({translation:text}),signal});
   return Object.freeze({projectId:project,languageId:language,segmentId:segment,revision:Number(payload.revision)||0,status:"stale"});
  },
  async regenerateDubbingLanguage({projectId,languageId,sourceAssetId,ownerId,projectScopeId,estimate,signal,idempotencyKey}={}){
   assertEnabled();const scope=requireScope(ownerId,projectScopeId),project=safeId(projectId),language=safeId(languageId),assetId=bounded(sourceAssetId,160,"Source asset ID");
   if(typeof hasDubbingEnterpriseEntitlement!=="function"||await hasDubbingEnterpriseEntitlement({ownerId,projectScopeId,feature:"dubbing.transcript_edit"})!==true)
    throw fail("Dubbing transcript regeneration requires a verified Enterprise entitlement.","ELEVENLABS_ENTERPRISE_REQUIRED");
   if(typeof getDubbingTask!=="function"||typeof recordDubbingSubmission!=="function"||typeof persistDubbingTask!=="function")throw fail("Dubbing regeneration requires durable task lookup and journaling.","ELEVENLABS_DUBBING_CONFIGURATION_REQUIRED");
   const task=await getDubbingTask({projectId:project,languageId:language,ownerId,projectScopeId});
   if(!task||task.provider!=="elevenlabs"||task.ownerId!==ownerId||task.projectScopeId!==projectScopeId||task.sourceAssetId!==assetId)throw fail("Dubbing language is not authorized for this owner and source asset.","ELEVENLABS_TASK_FORBIDDEN");
   const state=await request("/v1/dubbing/project/"+encodeURIComponent(project)+"/language/"+encodeURIComponent(language),{signal});
   if(!["stale","completed","failed"].includes(state.status))throw fail("Only a settled or stale dubbing language can be regenerated.","ELEVENLABS_REGENERATION_NOT_READY");
   const operation="dubbing.language.regenerate",selectedRateCard=rateCardFor(operation,"dubbing_v2");
   if(!selectedRateCard||typeof selectedRateCard.version!=="string"||!selectedRateCard.version.trim()||typeof selectedRateCard.sourceUrl!=="string"||!selectedRateCard.sourceUrl.startsWith("https://"))throw fail("A verified, versioned regeneration rate card is required.","ELEVENLABS_PRICE_UNVERIFIED");
   const input={projectId:project,languageId:language,sourceAssetId:assetId,targetLanguage:state.target_language,sourceAudioSeconds:Number(task.sourceAudioSeconds)};
   const stableKey=typeof idempotencyKey==="string"&&idempotencyKey.trim()?bounded(idempotencyKey,200,"Idempotency key"):null;
   const requestHash=sha({provider:"elevenlabs",operation,input,ownerId,projectScopeId,idempotencyKey:stableKey,rateCardVersion:selectedRateCard.version});
   const reservation=await authorizeAndReserve({provider:"elevenlabs",operation,requestHash,idempotencyKey:stableKey,input,estimate,rateCard:selectedRateCard,...scope});
   if(!reservation||reservation.approved!==true||!reservation.reservationId||!reservation.quoteId)throw fail("An approved quote and reservations are required before regeneration.","ELEVENLABS_APPROVAL_REQUIRED");
   let providerAccepted=false;
   try{
    const journal=await recordDubbingSubmission({provider:"elevenlabs",operation,ownerId,projectScopeId,projectId:project,languageId:language,sourceAssetId:assetId,targetLanguage:state.target_language,sourceAudioSeconds:Number(task.sourceAudioSeconds),quoteId:reservation.quoteId,reservationId:reservation.reservationId,requestHash,rateCardVersion:selectedRateCard.version});
    if(!journal?.created)throw fail("Regeneration was not durably journaled; no provider request was sent.","ELEVENLABS_SUBMISSION_JOURNAL_FAILED");
    const payload=await request("/v1/dubbing/project/"+encodeURIComponent(project)+"/language/"+encodeURIComponent(language)+"/transcript/regenerate",{method:"POST",signal});
    providerAccepted=true;
    await persistDubbingTask({...task,operation,provider:"elevenlabs",ownerId,projectId:project,projectScopeId,languageId:language,quoteId:reservation.quoteId,reservationId:reservation.reservationId,requestHash,rateCardVersion:selectedRateCard.version,state:"submitted"});
    return Object.freeze({provider:"elevenlabs",operation,status:String(payload.status||"queued"),projectId:project,languageId:language,revision:Number(payload.revision)||0,outputRevision:Number(payload.output_revision)||0});
   }catch(error){
    if(!providerAccepted&&error?.code!=="ELEVENLABS_SUBMISSION_UNKNOWN"){try{await releaseReservation({reservationId:reservation.reservationId,reasonCode:error?.code||"ELEVENLABS_REGENERATION_FAILED",...scope});}catch{}}
    throw error;
   }
  },

  async renewDubbingCompletion(input={}) {
   if(typeof renewDubbingCompletion!=="function")throw fail("Dubbing completion lease renewal is not configured.","ELEVENLABS_DUBBING_CONFIGURATION_REQUIRED");
   return renewDubbingCompletion(input);
  },

  async completeDubbing({projectId,languageId,ownerId,projectScopeId,workerId,leaseSeconds=90,onLease=()=>{},signal}={}){
   assertEnabled();requireScope(ownerId,projectScopeId);
   if(typeof workerId!=="string"||!workerId.trim()||workerId.length>128)throw fail("Dubbing completion requires a dedicated worker identity.","ELEVENLABS_COMPLETION_LEASE_INVALID");
   if(typeof getDubbingTask!=="function"||typeof claimDubbingCompletion!=="function"||typeof renewDubbingCompletion!=="function"||typeof checkpointDubbingOutput!=="function"||typeof markDubbingState!=="function")throw fail("Dubbing completion requires durable lookup, lease, checkpoint and terminal-state persistence.","ELEVENLABS_DUBBING_CONFIGURATION_REQUIRED");
   const task=await getDubbingTask({projectId,languageId,ownerId,projectScopeId});
   if(!task||task.provider!=="elevenlabs"||!task.reservationId||task.ownerId!==ownerId||task.projectScopeId!==projectScopeId)throw fail("Dubbing task is not authorized for this owner and project.","ELEVENLABS_TASK_FORBIDDEN");
   if(task.state==="completed"&&task.outputAssetId)return Object.freeze({status:"completed",provider:"elevenlabs",projectId,languageId,assetId:task.outputAssetId,settled:true,replayed:true});
   if(!["submitted","processing"].includes(task.state))throw fail("Dubbing completion is not claimable and requires reconciliation.","ELEVENLABS_COMPLETION_NOT_CLAIMABLE");
   const claim=await claimDubbingCompletion({projectId,languageId,ownerId,projectScopeId,workerId,leaseSeconds});
   if(!claim?.claimed)return Object.freeze({status:"processing",projectId,languageId,reason:"completion_lease_active"});
   const lease={projectId,languageId,ownerId,projectScopeId,workerId,claimToken:claim.claimToken,leaseSeconds};
   try{onLease(Object.freeze({...lease}));}catch(error){throw fail("Dubbing worker could not register its completion lease heartbeat.","ELEVENLABS_COMPLETION_LEASE_INVALID");}
   let assetId=claim.outputAssetId||task.outputAssetId||null;
   try{
    const [projectState,languageState]=await Promise.all([
     request("/v1/dubbing/project/"+encodeURIComponent(safeId(projectId)),{signal}),
     request("/v1/dubbing/project/"+encodeURIComponent(safeId(projectId))+"/language/"+encodeURIComponent(safeId(languageId)),{signal})
    ]);
    const state={projectId:safeId(projectId),languageId:safeId(languageId),projectStatus:String(projectState.status||"unknown"),status:String(languageState.status||"unknown"),targetLanguage:languageState.target_language||null,revision:Number(languageState.revision)||0,outputRevision:Number(languageState.output_revision)||0,outputs:languageState.outputs||null,error:languageState.error||projectState.error||null};
    if(state.projectStatus==="failed"){
     await releaseReservation({reservationId:task.reservationId,reasonCode:"ELEVENLABS_PROJECT_PREPARATION_FAILED",ownerId,projectId:projectScopeId});
     await markDubbingState({...lease,state:"failed",errorCode:"ELEVENLABS_PROJECT_PREPARATION_FAILED"});
     return Object.freeze({status:"project_failed",projectId,languageId,settled:false,reservationReleased:true});
    }
    if(state.projectStatus!=="ready")return Object.freeze({status:"project_"+state.projectStatus,projectId,languageId});
    if(["failed","error"].includes(state.status)){
     const firstLanguagePrepaid=["dubbing.create","dubbing.language.retry"].includes(task.operation);
     if(firstLanguagePrepaid){
      await markDubbingState({...lease,state:"failed",errorCode:"ELEVENLABS_FIRST_LANGUAGE_PREPAYMENT_RETAINED"});
      return Object.freeze({status:"failed_retry_available",projectId,languageId,settled:false,reservationReleased:false,reservationHeld:true,retryAvailable:true});
     }
     await releaseReservation({reservationId:task.reservationId,reasonCode:"ELEVENLABS_ADDITIONAL_LANGUAGE_FAILED",ownerId,projectId:projectScopeId});
     await markDubbingState({...lease,state:"failed",errorCode:"ELEVENLABS_ADDITIONAL_LANGUAGE_FAILED"});
     return Object.freeze({status:"failed",projectId,languageId,settled:false,reservationReleased:true});
    }
    if(state.status==="stale"||(state.status==="completed"&&state.outputRevision!==state.revision))
     return Object.freeze({status:"stale",projectId,languageId,revision:state.revision,outputRevision:state.outputRevision});
    if(state.status!=="completed"||!state.outputs?.lossless_audio)return Object.freeze({status:state.status,projectId,languageId});
    if(!assetId){
     const audioUrl=new URL(state.outputs.lossless_audio);
     if(audioUrl.protocol!=="https:"||audioUrl.hostname!=="storage.googleapis.com"||audioUrl.username||audioUrl.password||audioUrl.port||audioUrl.hash)throw fail("ElevenLabs returned an unsafe dubbing output URL.","ELEVENLABS_OUTPUT_URL_REJECTED");
     const outputExtension=audioUrl.pathname.toLowerCase().endsWith(".flac")?"flac":audioUrl.pathname.toLowerCase().endsWith(".wav")?"wav":null;
     if(!outputExtension)throw fail("ElevenLabs dubbing output must be a verified lossless FLAC or WAV file.","ELEVENLABS_OUTPUT_FORMAT_UNSUPPORTED");
     const outputMimeType=outputExtension==="flac"?"audio/flac":"audio/wav";
     const outputLocale=String(state.targetLanguage||"und").replace(/[^A-Za-z0-9-]/g,"-").slice(0,35);
     const downloadController=new AbortController(),downloadTimer=setTimeout(()=>downloadController.abort(),timeoutMs);
     const combinedSignal=signal?AbortSignal.any([downloadController.signal,signal]):downloadController.signal;
     let bytes;
     try{
      const response=await fetchImpl(audioUrl.toString(),{redirect:"error",signal:combinedSignal});
      if(!response.ok)throw fail("Dubbed audio download failed.","ELEVENLABS_OUTPUT_DOWNLOAD_FAILED");
      const data=new Uint8Array(await response.arrayBuffer());
      if(data.byteLength<1||data.byteLength>512*1024*1024)throw fail("Dubbed audio is empty or exceeds the maximum output size.","ELEVENLABS_OUTPUT_TOO_LARGE");
      bytes=data;
     }finally{clearTimeout(downloadTimer);}
     const idempotencyKey="elevenlabs:dubbing:output:"+(task.requestHash||sha({ownerId,projectScopeId,projectId,languageId}));
     if(signal?.aborted)throw fail("Dubbing completion lease was lost before private output ingestion.","ELEVENLABS_COMPLETION_LEASE_LOST");
     const asset=await ingestPrivateAudio({provider:"elevenlabs",operation:"dubbing.complete",ownerId,projectId:projectScopeId,filename:"dubbed-"+outputLocale+"."+outputExtension,idempotencyKey,signal,bytes,mimeType:outputMimeType,metadata:{ownerId,projectId:projectScopeId,projectIdProvider:projectId,languageId,targetLanguage:state.targetLanguage,sourceAssetId:task.sourceAssetId,requestHash:task.requestHash,idempotencyKey}});
     if(!asset?.assetId)throw fail("Private dubbing output ingestion failed.","ELEVENLABS_PRIVATE_INGESTION_FAILED");
     assetId=asset.assetId;
     if(signal?.aborted)throw fail("Dubbing completion lease was lost during private output ingestion.","ELEVENLABS_COMPLETION_LEASE_LOST");
     await checkpointDubbingOutput({...lease,assetId});
    }
    if(signal?.aborted)throw fail("Dubbing completion lease was lost before financial settlement.","ELEVENLABS_COMPLETION_LEASE_LOST");
    const operation=task.operation==="dubbing.language.retry"?"dubbing.create":task.operation||"dubbing.create";
    const settled=await settleActualCost({reservationId:task.reservationId,provider:"elevenlabs",operation,usage:{sourceAudioSeconds:Number(task.sourceAudioSeconds),targetLanguage:state.targetLanguage},providerReceipt:{projectId,languageId,retryOperation:task.operation==="dubbing.language.retry"?"dubbing.language.retry":null},idempotencyKey:"elevenlabs:dubbing:settlement:"+task.reservationId,rateCard:rateCardFor(operation,"dubbing_v2"),ownerId,projectId:projectScopeId});
    if(!settled?.settled)throw fail("Dubbing cost settlement requires reconciliation.","VIDEO_BUDGET_COST_UNRESOLVED");
    await markDubbingState({...lease,state:"completed",assetId});
    return Object.freeze({status:"completed",provider:"elevenlabs",projectId,languageId,assetId,settled:true});
   }catch(error){
    if(claim.attemptCount>=6){
     try{await markDubbingState({...lease,state:"reconciliation_required",errorCode:error?.code||"ELEVENLABS_COMPLETION_UNRESOLVED"});}catch{}
    }
    throw error;
   }
  }
 });
}
