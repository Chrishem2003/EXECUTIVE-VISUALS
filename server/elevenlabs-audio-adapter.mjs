import { createHash } from "node:crypto";

const ORIGIN="https://api.elevenlabs.io";
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const requireScope=(ownerId,projectId)=>{if(typeof ownerId!=="string"||!UUID.test(ownerId)||typeof projectId!=="string"||!UUID.test(projectId))throw fail("An authenticated owner and project scope are required for ElevenLabs audio.","ELEVENLABS_PROJECT_SCOPE_REQUIRED");return{ownerId,projectId};};
const requireReservation=reservation=>{if(!reservation||reservation.approved!==true||!reservation.reservationId||!reservation.quoteId||reservation.customerCreditsReserved!==true||reservation.providerBudgetReserved!==true||!Number.isFinite(reservation.providerCostCeilingUsd)||reservation.providerCostCeilingUsd<=0||!reservation.commercialPolicySnapshot||typeof reservation.commercialPolicySnapshot!=="object"||reservation.commercialPolicySnapshot.provider!=="elevenlabs"||reservation.commercialPolicySnapshot.operation!==reservation.operation||!Number.isFinite(reservation.commercialPolicySnapshot.targetGrossMargin)||!Number.isSafeInteger(reservation.commercialPolicySnapshot.creditsPerUsd))throw fail("An approved quote plus customer-credit and provider-budget reservations are required before ElevenLabs execution.","ELEVENLABS_APPROVAL_REQUIRED");return reservation;};
const requireSettlement=settled=>{if(!settled||settled.settled!==true||settled.customerCreditsSettled!==true||settled.providerBudgetSettled!==true)throw fail("Provider and customer actual-cost settlement is unresolved.","VIDEO_BUDGET_COST_UNRESOLVED");return settled;};
const fail=(message,code)=>Object.assign(new Error(message),{code});
const bounded=(value,max,label)=>{if(typeof value!=="string"||!value.trim()||value.length>max)throw fail(label+" is invalid.","ELEVENLABS_INPUT_INVALID");return value.trim();};
const safeId=value=>{const id=bounded(value,120,"Provider task ID");if(!/^[a-zA-Z0-9_-]{1,120}$/.test(id))throw fail("Provider task ID is invalid.","ELEVENLABS_TASK_INVALID");return id;};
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
 recordAudioSubmission,
 markAudioSubmission,
 resolveAuthorizedAsset,
 getDubbingTask,
 claimDubbingCompletion,
 markDubbingState,
 allowedSourceHosts=String(process.env.ELEVENLABS_SOURCE_ASSET_HOSTS||"storage.googleapis.com").split(",").map(value=>value.trim()).filter(Boolean),
 rateCard,rateCards=(()=>{try{const records=JSON.parse(String(process.env.PROVIDER_OPERATION_RATE_CARDS_JSON||"[]"));if(!Array.isArray(records))return {};return records.filter(card=>card?.provider==="elevenlabs").reduce((out,card)=>{out[card.operation]??={};out[card.operation][card.model]=card;return out;},{});}catch{return {};}})(),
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
 const rateCardFor=(operation,model)=>rateCards?.[operation]?.[model]||rateCards?.[operation]||rateCard;
 async function execute({operation,input,estimate,run,usageFromResponse}){
  assertEnabled();
  const selectedRateCard=rateCardFor(operation,input?.modelId);
  if(!selectedRateCard||typeof selectedRateCard.version!=="string"||!selectedRateCard.version.trim()||typeof selectedRateCard.sourceUrl!=="string"||!selectedRateCard.sourceUrl.startsWith("https://"))
   throw fail("A verified, versioned exact-operation ElevenLabs rate card is required.","ELEVENLABS_PRICE_UNVERIFIED");
  const requestHash=sha({provider:"elevenlabs",operation,input,rateCardVersion:selectedRateCard.version});
  let reservation,providerCompleted=false;
  try{
   reservation=requireReservation(await authorizeAndReserve({provider:"elevenlabs",operation,requestHash,input,estimate,rateCard:selectedRateCard}));
   if(reservation.commercialPolicySnapshot.model!==input.modelId)throw fail("The approved commercial policy snapshot does not match the selected audio model.","PROVIDER_PROFIT_POLICY_INVALID");
   if(typeof recordAudioSubmission!=="function"||typeof markAudioSubmission!=="function")throw fail("Speech and SFX require a durable pre-submission audio journal.","ELEVENLABS_SUBMISSION_JOURNAL_REQUIRED");
   const journal=await recordAudioSubmission({ownerId:input.ownerId,projectScopeId:input.projectId,provider:"elevenlabs",operation,requestHash,quoteId:reservation.quoteId,reservationId:reservation.reservationId,rateCardVersion:selectedRateCard.version,providerCostCeilingUsd:reservation.providerCostCeilingUsd,commercialPolicySnapshot:reservation.commercialPolicySnapshot,state:"submitting"});
   if(!journal?.created)throw fail("This exact audio request already has a durable submission record; reconcile it instead of submitting again.","ELEVENLABS_SUBMISSION_REPLAY");
   const result=await run(reservation);
   providerCompleted=true;
   await markAudioSubmission({ownerId:input.ownerId,requestHash,state:"processing"});
   const usage=usageFromResponse(result);
   const asset=await ingestPrivateAudio({ownerId:input.ownerId,projectId:input.projectId,provider:"elevenlabs",operation,bytes:result.bytes,mimeType:result.mimeType,metadata:{model:result.model,voiceId:result.voiceId||null,usage,requestHash,reservationId:reservation.reservationId,quoteId:reservation.quoteId}});
   if(!asset||typeof asset.assetId!=="string"||!asset.assetId)throw fail("Private audio ingestion did not return an internal asset ID.","ELEVENLABS_PRIVATE_INGESTION_FAILED");
   const settled=requireSettlement(await settleActualCost({reservationId:reservation.reservationId,provider:"elevenlabs",operation,usage,providerReceipt:result.receipt||null,rateCard:selectedRateCard,providerCostCeilingUsd:reservation.providerCostCeilingUsd,commercialPolicySnapshot:reservation.commercialPolicySnapshot,pricingVersionSnapshot:selectedRateCard.version,requestHash}));
   await markAudioSubmission({ownerId:input.ownerId,requestHash,state:"completed",assetId:asset.assetId});
   return Object.freeze({provider:"elevenlabs",operation,assetId:asset.assetId,model:result.model,usage,settlement:Object.freeze({settled:true,reference:settled.reference||null})});
  }catch(error){
   const ambiguous=["ELEVENLABS_SUBMISSION_UNKNOWN","ELEVENLABS_TEMPORARY_ERROR","ELEVENLABS_UNAVAILABLE"].includes(error?.code);
   if(providerCompleted||ambiguous){
    try{if(typeof markAudioSubmission==="function")await markAudioSubmission({ownerId:input.ownerId,requestHash,state:"reconciliation_required",errorCode:error?.code||"ELEVENLABS_OUTPUT_UNRESOLVED"});}catch{}
   }else if(reservation?.reservationId&&error?.code!=="ELEVENLABS_SUBMISSION_REPLAY"){
    try{if(typeof markAudioSubmission==="function")await markAudioSubmission({ownerId:input.ownerId,requestHash,state:"failed",errorCode:error?.code||"ELEVENLABS_OPERATION_FAILED"});}catch{}
    try{await releaseReservation({reservationId:reservation.reservationId,reasonCode:error?.code||"ELEVENLABS_OPERATION_FAILED"});}catch{}
   }
   throw error;
  }
 }
 return Object.freeze({
  provider:"elevenlabs",
  async generateSpeech({ownerId,projectId,voiceConsentRef,text,voiceId,modelId="eleven_multilingual_v2",outputFormat="mp3_44100_128",settings={},estimate,signal}={}){
   assertEnabled();
   requireScope(ownerId,projectId);
   const content=bounded(text,50000,"Speech text");
   if(!["mp3_44100_128","mp3_44100_192","wav_22050","wav_44100"].includes(outputFormat))throw fail("The selected ElevenLabs speech output format is not enabled.","ELEVENLABS_OUTPUT_FORMAT_NOT_ALLOWED");
   if(!/^[a-zA-Z0-9_-]{1,100}$/.test(String(voiceId||"")))throw fail("A valid voice ID is required.","ELEVENLABS_VOICE_INVALID");
   const voice=await resolveVoice({ownerId,projectId,voiceConsentRef,voiceId,action:"text_to_speech"});
   if(!voice||voice.authorized!==true||voice.consentVerified!==true||voice.voiceId!==voiceId)
    throw fail("The selected voice is not authorized for this project or lacks verified consent.","ELEVENLABS_VOICE_CONSENT_REQUIRED");
   if(!["eleven_multilingual_v2","eleven_flash_v2_5","eleven_turbo_v2_5","eleven_v3"].includes(modelId))
    throw fail("The selected ElevenLabs speech model is not in the server allowlist.","ELEVENLABS_MODEL_NOT_ALLOWED");
   return execute({operation:"speech.generate",input:{ownerId,projectId,voiceConsentRef,text:content,voiceId,modelId,outputFormat,settings},estimate,run:async()=>{
    const bytes=await request("/v1/text-to-speech/"+encodeURIComponent(voiceId)+"?output_format="+encodeURIComponent(outputFormat),{method:"POST",headers:{"content-type":"application/json","accept":"audio/mpeg"},body:JSON.stringify({text:content,model_id:modelId,voice_settings:settings}),signal,responseType:"bytes"});
    return {bytes,mimeType:outputFormat.startsWith("wav")?"audio/wav":"audio/mpeg",model:modelId,voiceId,receipt:null};
   },usageFromResponse:()=>({inputCharacters:content.length,billingUnit:"characters",modelId})});
  },
  async generateSoundEffect({ownerId,projectId,prompt,durationSeconds,modelId="eleven_text_to_sound_v3",promptInfluence=0.3,estimate,signal}={}){
   assertEnabled();
   requireScope(ownerId,projectId);
   const text=bounded(prompt,2000,"Sound-effect prompt");
   if(!Number.isFinite(durationSeconds)||durationSeconds<0.5||durationSeconds>30)throw fail("Sound-effect duration must be between 0.5 and 30 seconds.","ELEVENLABS_INPUT_INVALID");
   if(modelId!=="eleven_text_to_sound_v3")throw fail("Only the current SFX v3 model is enabled.","ELEVENLABS_MODEL_NOT_ALLOWED");
   if(!Number.isFinite(promptInfluence)||promptInfluence<0||promptInfluence>1)throw fail("Prompt influence must be between 0 and 1.","ELEVENLABS_INPUT_INVALID");
   return execute({operation:"sound_effect.generate",input:{ownerId,projectId,prompt:text,durationSeconds,modelId,promptInfluence},estimate,run:async()=>{
    const bytes=await request("/v1/sound-generation",{method:"POST",headers:{"content-type":"application/json","accept":"audio/mpeg"},body:JSON.stringify({text,duration_seconds:durationSeconds,model_id:modelId,prompt_influence:promptInfluence}),signal,responseType:"bytes"});
    return {bytes,mimeType:"audio/mpeg",model:modelId,receipt:null};
   },usageFromResponse:()=>({durationSeconds,billingUnit:"seconds",modelId})});
  },
  async createDubbing({sourceAssetId,targetLanguage,sourceLanguage,ownerId,projectId,estimate,signal}={}){
   assertEnabled();
   requireScope(ownerId,projectId);
   const assetId=bounded(sourceAssetId,160,"Source asset ID"),target=bounded(targetLanguage,20,"Target language");
   const source=sourceLanguage?bounded(sourceLanguage,20,"Source language"):undefined;
   if(typeof persistDubbingTask!=="function"||typeof recordDubbingSubmission!=="function"||typeof resolveAuthorizedAsset!=="function")throw fail("Dubbing requires an authorized source resolver and durable task persistence.","ELEVENLABS_DUBBING_CONFIGURATION_REQUIRED");
   const sourceAsset=await resolveAuthorizedAsset({assetId,ownerId,projectId,action:"dubbing_source"});
   if(!sourceAsset||sourceAsset.authorized!==true||!sourceAsset.downloadUrl)throw fail("Dubbing source must be an authorized private project asset.","ELEVENLABS_SOURCE_ASSET_REQUIRED");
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
   const requestHash=sha({provider:"elevenlabs",operation:"dubbing.create",input,rateCardVersion:selectedRateCard.version});
   const reservation=requireReservation(await authorizeAndReserve({provider:"elevenlabs",operation:"dubbing.create",requestHash,input,estimate,rateCard:selectedRateCard}));
   if(reservation.commercialPolicySnapshot.model!=="dubbing_v2")throw fail("The approved commercial policy snapshot does not match the dubbing model.","PROVIDER_PROFIT_POLICY_INVALID");
   let providerCreated=false;
   try{
    const journal=await recordDubbingSubmission({provider:"elevenlabs",operation:"dubbing.create",ownerId,projectScopeId:projectId,sourceAssetId:assetId,targetLanguage:target,sourceLanguage:source||null,sourceAudioSeconds,quoteId:reservation.quoteId,reservationId:reservation.reservationId,requestHash,rateCardVersion:selectedRateCard.version,providerCostCeilingUsd:reservation.providerCostCeilingUsd,commercialPolicySnapshot:reservation.commercialPolicySnapshot,state:"submitting"});
    if(!journal?.created)throw fail("Dubbing request was not durably journaled; no provider request was sent.","ELEVENLABS_SUBMISSION_JOURNAL_FAILED");
    const form=new FormData();form.append("source_url",sourceUrl.toString());form.append("target_language",target);form.append("model_id","dubbing_v2");form.append("reference","executive-visuals:"+requestHash);if(source)form.append("source_language",source);
    const payload=await request("/v1/dubbing/project",{method:"POST",body:form,signal});
    providerCreated=true;
    const providerProjectId=safeId(payload.project_id),languageId=safeId(payload.language_ids?.[0]);
    if(!providerProjectId||!languageId)throw fail("ElevenLabs returned an incomplete dubbing project handle.","ELEVENLABS_TASK_INVALID");
    await persistDubbingTask({provider:"elevenlabs",ownerId,projectId:providerProjectId,projectScopeId:projectId,sourceAssetId:assetId,languageId,targetLanguage:target,sourceLanguage:source||null,sourceAudioSeconds,quoteId:reservation.quoteId,reservationId:reservation.reservationId,requestHash,rateCardVersion:selectedRateCard.version,providerCostCeilingUsd:reservation.providerCostCeilingUsd});
    return Object.freeze({provider:"elevenlabs",status:"queued",projectId:providerProjectId,projectScopeId:projectId,languageId,reservationId:reservation.reservationId,targetLanguage:target});
   }catch(error){
    const ambiguous=["ELEVENLABS_SUBMISSION_UNKNOWN","ELEVENLABS_TEMPORARY_ERROR","ELEVENLABS_UNAVAILABLE"].includes(error?.code);
    if(providerCreated||ambiguous){
     try{if(typeof markAudioSubmission==="function")await markAudioSubmission({ownerId,requestHash,state:"reconciliation_required",errorCode:error?.code||"ELEVENLABS_DUBBING_CREATE_UNRESOLVED"});}catch{}
    }else if(error?.code!=="ELEVENLABS_SUBMISSION_REPLAY"){
     try{if(typeof markAudioSubmission==="function")await markAudioSubmission({ownerId,requestHash,state:"failed",errorCode:error?.code||"ELEVENLABS_DUBBING_CREATE_FAILED"});}catch{}
     try{await releaseReservation({reservationId:reservation.reservationId,reasonCode:error?.code||"ELEVENLABS_DUBBING_CREATE_FAILED"});}catch{}
    }
    throw error;
   }
  },
  async getDubbingStatus(projectId,languageId,{signal}={}){
   assertEnabled();const project=safeId(projectId),language=safeId(languageId);
   const [projectState,languageState]=await Promise.all([
    request("/v1/dubbing/project/"+encodeURIComponent(project),{signal}),
    request("/v1/dubbing/project/"+encodeURIComponent(project)+"/language/"+encodeURIComponent(language),{signal})
   ]);
   return Object.freeze({projectId:project,languageId:language,projectStatus:String(projectState.status||"unknown"),status:String(languageState.status||"unknown"),targetLanguage:languageState.target_language||null,outputs:languageState.outputs||null,error:languageState.error||projectState.error||null});
  },
  async completeDubbing({projectId,languageId,ownerId,projectScopeId}={}){
   assertEnabled();
   requireScope(ownerId,projectScopeId);
   if(typeof getDubbingTask!=="function"||typeof claimDubbingCompletion!=="function"||typeof markDubbingState!=="function")throw fail("Dubbing completion requires durable lookup, atomic claim and state persistence.","ELEVENLABS_DUBBING_CONFIGURATION_REQUIRED");
   const task=await getDubbingTask({projectId,languageId,ownerId,projectScopeId});
   if(!task||task.provider!=="elevenlabs"||!task.reservationId||task.ownerId!==ownerId)throw fail("Dubbing task is not authorized for this owner.","ELEVENLABS_TASK_FORBIDDEN");
   if(task.state==="completed"&&task.outputAssetId)return Object.freeze({status:"completed",provider:"elevenlabs",projectId,languageId,assetId:task.outputAssetId,settled:true,replayed:true});
   if(task.state!=="submitted")throw fail("Dubbing completion is already running or requires reconciliation.","ELEVENLABS_COMPLETION_NOT_CLAIMABLE");
   const [projectState,languageState]=await Promise.all([
    request("/v1/dubbing/project/"+encodeURIComponent(safeId(projectId)),{}),
    request("/v1/dubbing/project/"+encodeURIComponent(safeId(projectId))+"/language/"+encodeURIComponent(safeId(languageId)),{})
   ]);
   const state={projectId:safeId(projectId),languageId:safeId(languageId),projectStatus:String(projectState.status||"unknown"),status:String(languageState.status||"unknown"),targetLanguage:languageState.target_language||null,outputs:languageState.outputs||null,error:languageState.error||projectState.error||null};
   if(state.status!=="completed"||!state.outputs?.lossless_audio){
    if(["failed","error"].includes(state.status))await markDubbingState({ownerId,projectId,languageId,state:"failed",errorCode:"ELEVENLABS_DUBBING_FAILED"});
    return Object.freeze({status:state.status,projectId,languageId});
   }
   const completionClaim=await claimDubbingCompletion({projectId,languageId,ownerId,projectScopeId});
   if(!completionClaim?.claimed)throw fail("Dubbing completion has already been claimed; reconcile the existing task instead of downloading or settling it twice.","ELEVENLABS_COMPLETION_ALREADY_CLAIMED");
   try{
    const audioUrl=new URL(state.outputs.lossless_audio);
    if(audioUrl.protocol!=="https:"||audioUrl.hostname!=="storage.googleapis.com"||audioUrl.username||audioUrl.password||audioUrl.port||audioUrl.hash)throw fail("ElevenLabs returned an unsafe dubbing output URL.","ELEVENLABS_OUTPUT_URL_REJECTED");
    const downloadController=new AbortController(),downloadTimer=setTimeout(()=>downloadController.abort(),timeoutMs);
    let bytes;
    try{
     const response=await fetchImpl(audioUrl.toString(),{redirect:"error",signal:downloadController.signal});
     if(!response.ok)throw fail("Dubbed audio download failed.","ELEVENLABS_OUTPUT_DOWNLOAD_FAILED");
     const data=new Uint8Array(await response.arrayBuffer());
     if(data.byteLength<1||data.byteLength>512*1024*1024)throw fail("Dubbed audio is empty or exceeds the maximum output size.","ELEVENLABS_OUTPUT_TOO_LARGE");
     bytes=data;
    }finally{clearTimeout(downloadTimer);}
    const asset=await ingestPrivateAudio({ownerId,projectId:projectScopeId,provider:"elevenlabs",operation:"dubbing.complete",bytes,mimeType:"audio/wav",metadata:{projectId,languageId,targetLanguage:state.targetLanguage,sourceAssetId:task.sourceAssetId,requestHash:task.requestHash}});
    if(!asset?.assetId)throw fail("Private dubbing output ingestion failed.","ELEVENLABS_PRIVATE_INGESTION_FAILED");
    const settled=requireSettlement(await settleActualCost({reservationId:task.reservationId,provider:"elevenlabs",operation:"dubbing.create",usage:{sourceAudioSeconds:Number(task.sourceAudioSeconds),targetLanguage:state.targetLanguage},providerReceipt:{projectId,languageId},rateCard:rateCardFor("dubbing.create","dubbing_v2"),providerCostCeilingUsd:task.providerCostCeilingUsd,commercialPolicySnapshot:task.commercialPolicySnapshot,pricingVersionSnapshot:task.rateCardVersion}));
    await markDubbingState({ownerId,projectId,languageId,state:"completed",assetId:asset.assetId});
    return Object.freeze({status:"completed",provider:"elevenlabs",projectId,languageId,assetId:asset.assetId,settled:true});
   }catch(error){
    try{await markDubbingState({ownerId,projectId,languageId,state:"reconciliation_required",errorCode:error?.code||"ELEVENLABS_COMPLETION_UNRESOLVED"});}catch{}
    throw error;
   }
  }
 });
}
