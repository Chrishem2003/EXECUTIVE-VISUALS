import {createHash} from "node:crypto";
import {createNeonWorkflowElevenLabsDubbingLifecycle} from "./neon-workflow-elevenlabs-dubbing-lifecycle.mjs";

const MAX_AUDIO_BYTES=50*1024*1024;
const SFX_V2_RETIRES_AT=Date.parse("2027-03-01T00:00:00.000Z");
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const object=value=>value!==null&&typeof value==="object"&&!Array.isArray(value);
const fail=(message,code)=>Object.assign(new Error(message),{code,blocked:true});
const bounded=(value,label,max)=>{if(typeof value!=="string"||!value.trim()||value.length>max)throw fail(label+" is invalid.","ELEVENLABS_INPUT_INVALID");return value.trim();};
const digest=value=>createHash("sha256").update(JSON.stringify(value)).digest("hex");
const billableAudioMinutes=seconds=>Number((Math.floor(seconds*1_000_000/60)/1_000_000).toFixed(6));

function assertDubbingQuoteMatches(estimate,{sourceAssetId,sourceAudioSeconds,targetLanguage,sourceLanguage,model="dubbing_v2",operation}={}){
 const request=object(estimate?.request)?estimate.request:null;
 const duration=Number(request?.sourceDurationSeconds);
 if(!request||request.sourceAssetId!==sourceAssetId||!Number.isFinite(duration)||
    Math.round(duration*10)!==Math.round(Number(sourceAudioSeconds)*10)||request.modelId!==model||
    request.operation!==operation||(targetLanguage!==undefined&&request.targetLanguage!==targetLanguage)||
    (sourceLanguage!==undefined&&String(request.sourceLanguage||"")!==String(sourceLanguage||"")))
  throw fail("Approved dubbing quote does not match the exact private source, language and verified duration.","ELEVENLABS_SOURCE_DURATION_QUOTE_MISMATCH");
}

function audioFormat(buffer){
 if(!Buffer.isBuffer(buffer)||buffer.length<4||buffer.length>MAX_AUDIO_BYTES)throw fail("ElevenLabs returned empty or oversized audio.","ELEVENLABS_AUDIO_INVALID");
 if(buffer.length>=3&&buffer.subarray(0,3).toString("ascii")==="ID3"||buffer[0]===0xff&&(buffer[1]&0xe0)===0xe0)return {format:"mp3",mediaType:"audio/mpeg",extension:"mp3"};
 if(buffer.length>=12&&buffer.toString("ascii",0,4)==="RIFF"&&buffer.toString("ascii",8,12)==="WAVE")return {format:"wav",mediaType:"audio/wav",extension:"wav"};
 if(buffer.subarray(0,4).toString("ascii")==="fLaC")return {format:"flac",mediaType:"audio/flac",extension:"flac"};
 if(buffer.subarray(0,4).toString("ascii")==="OggS")return {format:"ogg",mediaType:"audio/ogg",extension:"ogg"};
 throw fail("ElevenLabs returned an unsupported audio binary.","ELEVENLABS_AUDIO_INVALID");
}

export function createElevenLabsAudioGateway({env=process.env,fetchImpl=globalThis.fetch,now=()=>new Date()}={}){
 if(typeof fetchImpl!=="function")throw new TypeError("ElevenLabs gateway requires fetch.");
 function config(){
  if(env.ELEVENLABS_ENABLED!=="true"||env.ELEVENLABS_ALLOW_REMOTE!=="true")throw fail("ElevenLabs execution is disabled until both provider and remote spending gates are explicitly enabled.","ELEVENLABS_REMOTE_DISABLED");
  const key=String(env.ELEVENLABS_API_KEY||"").trim();
  if(!key)throw fail("ElevenLabs API key is not configured.","ELEVENLABS_CREDENTIALS_MISSING");
  return {key,timeout:Math.max(1000,Math.min(300000,Number(env.ELEVENLABS_TIMEOUT_MS)||120000))};
 }
 async function request(path,{method="POST",body,headers={},json=true}={}){
  const {key,timeout}=config(),controller=new AbortController(),timer=setTimeout(()=>controller.abort(),timeout);
  try{
   let response;
   try{response=await fetchImpl("https://api.elevenlabs.io"+path,{method,headers:{"xi-api-key":key,...headers},body:json?JSON.stringify(body):body,signal:controller.signal,redirect:"error"});}
   catch(error){throw fail(error?.name==="AbortError"?"ElevenLabs request timed out.":"ElevenLabs could not be reached.",error?.name==="AbortError"?"ELEVENLABS_TIMEOUT":"ELEVENLABS_UNAVAILABLE");}
   if(response.status===401||response.status===403)throw fail("ElevenLabs rejected the configured credential or permission.","ELEVENLABS_AUTH_REJECTED");
   if(response.status===429)throw fail("ElevenLabs rate or concurrency limit was reached. No automatic retry was attempted.","ELEVENLABS_RATE_LIMITED");
   if(response.status>=500)throw fail("ElevenLabs returned a temporary server error. The request is not retried automatically.","ELEVENLABS_SERVER_ERROR");
   if(!response.ok)throw fail("ElevenLabs rejected the request ("+response.status+").","ELEVENLABS_REQUEST_REJECTED");
   return response;
  }finally{clearTimeout(timer);}
 }
 async function readAudio(response){
  const declared=Number(response.headers.get("content-length")||0);
  if(declared>MAX_AUDIO_BYTES)throw fail("ElevenLabs audio exceeds the 50 MiB limit.","ELEVENLABS_AUDIO_INVALID");
  if(!response.body?.getReader)throw fail("ElevenLabs audio response is not safely streamable.","ELEVENLABS_AUDIO_INVALID");
  const reader=response.body.getReader(),chunks=[];let size=0;
  try{while(true){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>MAX_AUDIO_BYTES){await reader.cancel().catch(()=>{});throw fail("ElevenLabs audio exceeds the 50 MiB limit.","ELEVENLABS_AUDIO_INVALID");}chunks.push(Buffer.from(value));}}finally{reader.releaseLock();}
  const buffer=Buffer.concat(chunks,size),detected=audioFormat(buffer);
  const declaredType=String(response.headers.get("content-type")||"").split(";")[0].toLowerCase();
  const allowed=new Set([detected.mediaType,"application/octet-stream"]);
  if(!allowed.has(declaredType))throw fail("ElevenLabs audio content type does not match its binary signature.","ELEVENLABS_AUDIO_INVALID");
  return {buffer,...detected,characterCost:Number(response.headers.get("character-cost"))||null,requestId:response.headers.get("request-id")||null};
 }
 async function generateSpeech({text,voiceId,modelId="eleven_multilingual_v2",outputFormat="mp3_44100_128",settings={}}={}){
  const input=bounded(text,"Speech text",10000),voice=bounded(voiceId,"Voice ID",100);
  if(!/^[A-Za-z0-9_-]+$/.test(voice))throw fail("ElevenLabs voice ID contains invalid characters.","ELEVENLABS_INPUT_INVALID");
  if(!["mp3_22050_32","mp3_44100_128","mp3_44100_192"].includes(outputFormat))throw fail("ElevenLabs output format is not enabled by this gateway.","ELEVENLABS_FORMAT_UNSUPPORTED");
  if(!object(settings))throw fail("Voice settings must be a JSON object.","ELEVENLABS_INPUT_INVALID");
  const response=await request("/v1/text-to-speech/"+encodeURIComponent(voice)+"?output_format="+encodeURIComponent(outputFormat),{
   body:{text:input,model_id:bounded(modelId,"Model ID",100),voice_settings:settings},headers:{"content-type":"application/json"}});
  return {...await readAudio(response),provider:"elevenlabs",operation:"speech",model:modelId,voiceId:voice};
 }
 async function generateSoundEffect({prompt,durationSeconds,promptInfluence=0.3,loop=false,outputFormat="mp3_44100_128",modelId="eleven_text_to_sound_v3"}={}){
  const text=bounded(prompt,"Sound-effect prompt",2000);
  if(typeof loop!=="boolean")throw fail("Sound-effect loop must be a boolean.","ELEVENLABS_INPUT_INVALID");
  if(modelId==="eleven_text_to_sound_v2"){
   const current=now();
   if(!(current instanceof Date)||!Number.isFinite(current.getTime()))throw fail("SFX model retirement clock is invalid; legacy model execution is blocked.","ELEVENLABS_MODEL_RETIREMENT_CLOCK_INVALID");
   if(current.getTime()>=SFX_V2_RETIRES_AT)throw fail("ElevenLabs Sound Effects v2 is retired; use v3 with a separately verified rate card.","ELEVENLABS_MODEL_RETIRED");
  }
  if(durationSeconds!==undefined&&(!Number.isFinite(durationSeconds)||durationSeconds<0.5||durationSeconds>30))throw fail("Sound-effect duration must be between 0.5 and 30 seconds.","ELEVENLABS_INPUT_INVALID");
  if(!Number.isFinite(promptInfluence)||promptInfluence<0||promptInfluence>1)throw fail("Sound-effect prompt influence must be between 0 and 1.","ELEVENLABS_INPUT_INVALID");
  if(!["mp3_22050_32","mp3_44100_128"].includes(outputFormat))throw fail("Sound-effect output format is not enabled by this gateway.","ELEVENLABS_FORMAT_UNSUPPORTED");
  const params=new URLSearchParams({output_format:outputFormat});
  const response=await request("/v1/sound-generation?"+params.toString(),{body:{text,model_id:bounded(modelId,"Model ID",100),duration_seconds:durationSeconds??null,prompt_influence:promptInfluence,loop}});
  return {...await readAudio(response),provider:"elevenlabs",operation:"sound_effect",model:modelId,loop,outputFormat};
 }
 async function readBoundedBody(response,maxBytes,label){
  const declared=Number(response.headers.get("content-length")||0);
  if(declared>maxBytes)throw fail(label+" exceeds its size limit.","ELEVENLABS_RESPONSE_TOO_LARGE");
  if(!response.body?.getReader)throw fail(label+" response cannot be streamed safely.","ELEVENLABS_RESPONSE_INVALID");
  const reader=response.body.getReader(),chunks=[];let size=0,timedOut=false;
  const timeout=setTimeout(()=>{timedOut=true;reader.cancel().catch(()=>{});},config().timeout);
  try{
   while(true){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;
    if(size>maxBytes){await reader.cancel().catch(()=>{});throw fail(label+" exceeds its size limit.","ELEVENLABS_RESPONSE_TOO_LARGE");}
    chunks.push(Buffer.from(value));
   }
  }catch(error){if(timedOut)throw fail(label+" response timed out.","ELEVENLABS_TIMEOUT");throw error;}
  finally{clearTimeout(timeout);reader.releaseLock();}
  return Buffer.concat(chunks,size);
 }
 async function readBoundedJson(response,label){
  const bytes=await readBoundedBody(response,1024*1024,label);
  try{
   const value=JSON.parse(bytes.toString("utf8"));
   if(!object(value))throw new Error("not an object");
   return value;
  }catch{throw fail(label+" is invalid JSON.","ELEVENLABS_RESPONSE_INVALID");}
 }
 async function createDubbing({buffer,filename,mimeType,targetLanguage,sourceLanguage,reference,modelId="dubbing_v2"}={}){
  if(!Buffer.isBuffer(buffer)||buffer.length<4||buffer.length>MAX_AUDIO_BYTES)throw fail("Dubbing source must be a verified private audio/video asset under 50 MiB.","ELEVENLABS_DUBBING_SOURCE_INVALID");
  const language=bounded(targetLanguage,"Target language",20);
  if(!/^[a-zA-Z]{2,3}(?:-[a-zA-Z0-9]{2,8})*$/.test(language))throw fail("Dubbing target language must be a valid language tag.","ELEVENLABS_INPUT_INVALID");
  const safeMime=bounded(mimeType,"Source media type",100).toLowerCase();
  if(!["audio/mpeg","audio/wav","audio/x-wav","audio/mp4","audio/aac","audio/webm","video/mp4","video/webm","video/quicktime"].includes(safeMime))throw fail("Dubbing source media type is not supported.","ELEVENLABS_DUBBING_SOURCE_INVALID");
  const safeFilename=bounded(filename||"source-media.bin","Source filename",160).replace(/[^A-Za-z0-9._-]/g,"_");
  const form=new FormData();form.append("file",new Blob([buffer],{type:safeMime}),safeFilename);
  form.append("target_language",language);form.append("model_id",bounded(modelId,"Dubbing model",100));
  if(reference)form.append("reference",bounded(reference,"Dubbing reference",500));
  if(sourceLanguage)form.append("source_language",bounded(sourceLanguage,"Source language",20));
  const webhookIds=String(env.ELEVENLABS_DUBBING_WEBHOOK_IDS||"").split(",").map(value=>value.trim()).filter(Boolean);
  if(webhookIds.length>3||webhookIds.some(value=>!/^[A-Za-z0-9_-]{1,120}$/.test(value)))throw fail("Configured ElevenLabs dubbing webhook IDs are invalid; at most three IDs are supported.","ELEVENLABS_WEBHOOK_CONFIGURATION_INVALID");
  for(const webhookId of webhookIds)form.append("webhook_ids",webhookId);
  const response=await request("/v1/dubbing/project",{body:form,headers:{},json:false});
  const payload=await readBoundedJson(response,"Dubbing project receipt");
  if(!object(payload)||typeof payload.project_id!=="string"||!/^proj_[A-Za-z0-9_-]{8,120}$/.test(payload.project_id)||payload.status!=="queued")
   throw fail("ElevenLabs returned an invalid dubbing project receipt.","ELEVENLABS_DUBBING_RECEIPT_INVALID");
  const languages=Array.isArray(payload.language_ids)?payload.language_ids:[];
  const languageId=languages[0];
  if(typeof languageId!=="string"||!/^lang_[A-Za-z0-9_-]{8,120}$/.test(languageId))throw fail("ElevenLabs did not return the created language target ID; task creation cannot be journaled safely.","ELEVENLABS_DUBBING_RECEIPT_INVALID");
  return {provider:"elevenlabs",operation:"dubbing",projectId:payload.project_id,status:"queued",languageId,targetLanguage:language,model:modelId};
 }
 async function getDubbingProject({projectId}={}){
  const id=bounded(projectId,"Dubbing project ID",128);
  if(!/^proj_[A-Za-z0-9_-]{8,120}$/.test(id))throw fail("Dubbing project ID is invalid.","ELEVENLABS_DUBBING_RECEIPT_INVALID");
  const response=await request("/v1/dubbing/project/"+encodeURIComponent(id),{method:"GET",json:false});
  const payload=await readBoundedBody(response,1024*1024,"Dubbing project receipt");
  let data;try{data=JSON.parse(payload.toString("utf8"));}catch{throw fail("Dubbing project receipt is invalid JSON.","ELEVENLABS_DUBBING_RECEIPT_INVALID");}
  if(!object(data)||data.project_id!==id||!["queued","preparing","ready","failed"].includes(data.status))throw fail("Dubbing project status response is invalid.","ELEVENLABS_DUBBING_RECEIPT_INVALID");
  return Object.freeze({projectId:id,status:data.status,languageIds:Array.isArray(data.language_ids)?data.language_ids.filter(v=>typeof v==="string"):[],error:object(data.error)?data.error:null,media:object(data.media)?data.media:null});
 }
 async function getDubbingLanguage({projectId,languageId}={}){
  const project=bounded(projectId,"Dubbing project ID",128),language=bounded(languageId,"Dubbing language ID",128);
  if(!/^proj_[A-Za-z0-9_-]{8,120}$/.test(project)||!/^lang_[A-Za-z0-9_-]{8,120}$/.test(language))throw fail("Dubbing project or language ID is invalid.","ELEVENLABS_DUBBING_RECEIPT_INVALID");
  const response=await request("/v1/dubbing/project/"+encodeURIComponent(project)+"/language/"+encodeURIComponent(language),{method:"GET",json:false});
  const payload=await readBoundedBody(response,1024*1024,"Dubbing language receipt");
  let data;try{data=JSON.parse(payload.toString("utf8"));}catch{throw fail("Dubbing language receipt is invalid JSON.","ELEVENLABS_DUBBING_RECEIPT_INVALID");}
  if(!object(data)||data.project_id!==project||data.language_id!==language||!["queued","processing","completed","stale","failed"].includes(data.status))throw fail("Dubbing language status response is invalid.","ELEVENLABS_DUBBING_RECEIPT_INVALID");
  return Object.freeze({projectId:project,languageId:language,status:data.status,targetLanguage:typeof data.target_language==="string"?data.target_language:null,outputs:object(data.outputs)?data.outputs:null,error:object(data.error)?data.error:null,revision:Number(data.revision)||0,outputRevision:Number(data.output_revision)||0});
 }
 async function downloadDubbingOutput({url,kind="audio"}={}){
  const raw=bounded(url,"Dubbing output URL",8192);let parsed;
  try{parsed=new URL(raw);}catch{throw fail("Dubbing output URL is invalid.","ELEVENLABS_OUTPUT_URL_REJECTED");}
  if(parsed.protocol!=="https:"||parsed.hostname!=="storage.googleapis.com"||parsed.username||parsed.password||parsed.port||parsed.hash||parsed.search.length<20)
   throw fail("Dubbing output URL is not an approved signed storage URL.","ELEVENLABS_OUTPUT_URL_REJECTED");
  const {timeout}=config(),controller=new AbortController(),timer=setTimeout(()=>controller.abort(),timeout);
  let response;
  try{response=await fetchImpl(parsed.toString(),{method:"GET",signal:controller.signal,redirect:"error"});}
  catch(error){throw fail(error?.name==="AbortError"?"Dubbing output download timed out.":"Dubbing output download failed.",error?.name==="AbortError"?"ELEVENLABS_TIMEOUT":"ELEVENLABS_OUTPUT_DOWNLOAD_FAILED");}
  finally{clearTimeout(timer);}
  if(response.status===401||response.status===403||response.status===404)throw fail("Dubbing output URL has expired or is no longer available; refresh the provider language receipt before retrying.","ELEVENLABS_OUTPUT_URL_EXPIRED");
  if(!response.ok)throw fail("Dubbing output download returned HTTP "+response.status+".","ELEVENLABS_OUTPUT_DOWNLOAD_FAILED");
  if(kind==="subtitle"){
   const bytes=await readBoundedBody(response,4*1024*1024,"Dubbing subtitles"),text=bytes.toString("utf8");
   if(!text.startsWith("WEBVTT")||text.includes("\u0000"))throw fail("Dubbing subtitle output is not valid WebVTT.","ELEVENLABS_SUBTITLE_INVALID");
   return Object.freeze({text,mediaType:"text/vtt",extension:"vtt"});
  }
  if(kind!=="audio")throw fail("Dubbing output kind is unsupported.","ELEVENLABS_INPUT_INVALID");
  const bytes=await readBoundedBody(response,MAX_AUDIO_BYTES,"Dubbed audio"),detected=audioFormat(bytes);
  const declared=String(response.headers.get("content-type")||"").split(";")[0].toLowerCase();
  if(![detected.mediaType,"application/octet-stream"].includes(declared))throw fail("Dubbed audio content type does not match its binary signature.","ELEVENLABS_AUDIO_INVALID");
  return Object.freeze({buffer:bytes,...detected});
 }
 async function createDubbingLanguage({projectId,targetLanguage}={}){
  const project=bounded(projectId,"Dubbing project ID",128),language=bounded(targetLanguage,"Target language",20);
  if(!/^proj_[A-Za-z0-9_-]{8,120}$/.test(project)||!/^[a-zA-Z]{2,3}(?:-[a-zA-Z0-9]{2,8})*$/.test(language))throw fail("Dubbing project or target language is invalid.","ELEVENLABS_INPUT_INVALID");
  const response=await request("/v1/dubbing/project/"+encodeURIComponent(project)+"/language",{body:{target_language:language},headers:{"content-type":"application/json"}});
  const payload=await readBoundedJson(response,"Dubbing language receipt");
  if(!object(payload)||payload.project_id!==project||typeof payload.language_id!=="string"||!/^lang_[A-Za-z0-9_-]{8,120}$/.test(payload.language_id)||!["queued","processing","completed"].includes(payload.status))throw fail("ElevenLabs returned an invalid language-target receipt.","ELEVENLABS_DUBBING_RECEIPT_INVALID");
  return Object.freeze({projectId:project,languageId:payload.language_id,targetLanguage:language,status:payload.status});
 }

 async function getDubbingTranscript({projectId}={}){
  const project=bounded(projectId,"Dubbing project ID",128);
  if(!/^proj_[A-Za-z0-9_-]{8,120}$/.test(project))throw fail("Dubbing project ID is invalid.","ELEVENLABS_DUBBING_RECEIPT_INVALID");
  const response=await request("/v1/dubbing/project/"+encodeURIComponent(project)+"/transcript",{method:"GET",json:false});
  const payload=await readBoundedJson(response,"Dubbing source transcript");
  if(!Array.isArray(payload.segments)||payload.segments.length<1||payload.segments.length>20000)throw fail("Dubbing source transcript is empty or oversized.","ELEVENLABS_TRANSCRIPT_INVALID");
  const segments=payload.segments.map(segment=>({
   id:bounded(String(segment.id||""),"Transcript segment ID",120),
   text:bounded(String(segment.text||""),"Transcript segment text",10000),
   speakerId:segment.speaker_id===null||segment.speaker_id===undefined?null:bounded(String(segment.speaker_id),"Transcript speaker ID",120),
   start:Number(segment.start_s),end:Number(segment.end_s)
  }));
  if(segments.some(segment=>!/^[A-Za-z0-9_-]{1,120}$/.test(segment.id)||!Number.isFinite(segment.start)||!Number.isFinite(segment.end)||segment.start<0||segment.end<=segment.start))
   throw fail("Dubbing source transcript contains invalid segment identity or timing.","ELEVENLABS_TRANSCRIPT_INVALID");
  return Object.freeze({projectId:project,language:typeof payload.language==="string"?payload.language:null,revision:Number(payload.revision)||0,segments:Object.freeze(segments)});
 }
 async function getDubbingLanguageTranscript({projectId,languageId}={}){
  const project=bounded(projectId,"Dubbing project ID",128),language=bounded(languageId,"Dubbing language ID",128);
  if(!/^proj_[A-Za-z0-9_-]{8,120}$/.test(project)||!/^lang_[A-Za-z0-9_-]{8,120}$/.test(language))
   throw fail("Dubbing project or language ID is invalid.","ELEVENLABS_DUBBING_RECEIPT_INVALID");
  const response=await request("/v1/dubbing/project/"+encodeURIComponent(project)+"/language/"+encodeURIComponent(language)+"/transcript",{method:"GET",json:false});
  const payload=await readBoundedJson(response,"Dubbing language transcript");
  if(!Array.isArray(payload.segments)||payload.segments.length<1||payload.segments.length>20000)throw fail("Dubbing language transcript is empty or oversized.","ELEVENLABS_TRANSCRIPT_INVALID");
  const segments=payload.segments.map(segment=>({
   id:bounded(String(segment.id||""),"Transcript segment ID",120),
   speakerId:segment.speaker_id===null||segment.speaker_id===undefined?null:bounded(String(segment.speaker_id),"Transcript speaker ID",120),
   start:Number(segment.start_s),end:Number(segment.end_s),
   sourceText:bounded(String(segment.source_text||""),"Source segment text",10000),
   translation:segment.translation===null?null:bounded(String(segment.translation||""),"Translated segment",10000)
  }));
  if(segments.some(segment=>!/^[A-Za-z0-9_-]{1,120}$/.test(segment.id)||!Number.isFinite(segment.start)||!Number.isFinite(segment.end)||segment.start<0||segment.end<=segment.start))
   throw fail("Dubbing language transcript contains invalid segment identity or timing.","ELEVENLABS_TRANSCRIPT_INVALID");
  return Object.freeze({projectId:project,languageId:language,sourceLanguage:payload.source_language||null,targetLanguage:payload.target_language||null,revision:Number(payload.revision)||0,segments:Object.freeze(segments)});
 }
 async function updateDubbingTranslation({projectId,languageId,segmentId,translation}={}){
  const project=bounded(projectId,"Dubbing project ID",128),language=bounded(languageId,"Dubbing language ID",128),segment=bounded(segmentId,"Transcript segment ID",120);
  if(!/^proj_[A-Za-z0-9_-]{8,120}$/.test(project)||!/^lang_[A-Za-z0-9_-]{8,120}$/.test(language)||!/^[A-Za-z0-9_-]{1,120}$/.test(segment))
   throw fail("Dubbing transcript identity is invalid.","ELEVENLABS_INPUT_INVALID");
  if(translation!==null&&typeof translation!=="string")throw fail("Translation must be text or null.","ELEVENLABS_INPUT_INVALID");
  const text=translation===null?null:bounded(translation,"Translated segment",10000);
  const response=await request("/v1/dubbing/project/"+encodeURIComponent(project)+"/language/"+encodeURIComponent(language)+"/transcript/segment/"+encodeURIComponent(segment),{
   method:"PATCH",body:{translation:text},headers:{"content-type":"application/json"}});
  const payload=await readBoundedJson(response,"Dubbing translation edit receipt");
  if(!Number.isSafeInteger(Number(payload.revision))||Number(payload.revision)<0)
   throw fail("Dubbing translation edit returned no valid revision.","ELEVENLABS_RESPONSE_INVALID");
  return Object.freeze({projectId:project,languageId:language,segmentId:segment,revision:Number(payload.revision),status:"stale"});
 }
 async function regenerateDubbingLanguage({projectId,languageId}={}){
  const project=bounded(projectId,"Dubbing project ID",128),language=bounded(languageId,"Dubbing language ID",128);
  if(!/^proj_[A-Za-z0-9_-]{8,120}$/.test(project)||!/^lang_[A-Za-z0-9_-]{8,120}$/.test(language))
   throw fail("Dubbing project or language ID is invalid.","ELEVENLABS_DUBBING_RECEIPT_INVALID");
  const response=await request("/v1/dubbing/project/"+encodeURIComponent(project)+"/language/"+encodeURIComponent(language)+"/transcript/regenerate",{method:"POST",json:false});
  const payload=await readBoundedJson(response,"Dubbing regeneration receipt");
  const ids=Array.isArray(payload.regenerated_segment_ids)?payload.regenerated_segment_ids:[];
  if(ids.length>20000||ids.some(id=>typeof id!=="string"||!/^[A-Za-z0-9_-]{1,120}$/.test(id)))
   throw fail("Dubbing regeneration returned invalid segment evidence.","ELEVENLABS_RESPONSE_INVALID");
  const regeneratedSeconds=Number(payload.regenerated_seconds),chargedSeconds=Number(payload.charged_seconds),freeSeconds=Number(payload.free_regeneration_seconds_remaining);
  if(!Number.isFinite(regeneratedSeconds)||regeneratedSeconds<0||!Number.isFinite(chargedSeconds)||chargedSeconds<0||chargedSeconds>regeneratedSeconds||
     !Number.isFinite(freeSeconds)||freeSeconds<0)
   throw fail("Dubbing regeneration returned invalid billable usage evidence.","ELEVENLABS_USAGE_EVIDENCE_REQUIRED");
  return Object.freeze({projectId:project,languageId:language,regeneratedSegmentIds:Object.freeze(ids),regeneratedSeconds,chargedSeconds,freeRegenerationSecondsRemaining:freeSeconds,status:"processing"});
 }

 return Object.freeze({generateSpeech,generateSoundEffect,createDubbing,getDubbingProject,getDubbingLanguage,downloadDubbingOutput,createDubbingLanguage,getDubbingTranscript,getDubbingLanguageTranscript,updateDubbingTranslation,regenerateDubbingLanguage});
}

/**
 * Financially governed adapter boundary. The app supplies durable, tenant-scoped
 * journal, private asset publication, quote verification and settlement functions;
 * this module never treats provider usage headers as monetary cost by themselves.
 */
export function createNeonWorkflowElevenLabsAdapter({
 gateway,authorizeJob,verifyEstimate,beginOperation,recordSubmission,publishAudioAsset,
 resolveActualCost,settleOperation,resolveSourceAsset,recordDubbingTask,markSubmitting,markReconciliationRequired=null,dubbingLifecycleOptions=null,getExistingDubbingTask=null,resolveDubbingProject=null,getDubbingTask=null,hasDubbingEnterpriseEntitlement=null
}={}){
 const required={gateway,authorizeJob,verifyEstimate,beginOperation,recordSubmission,publishAudioAsset,resolveActualCost,settleOperation,resolveSourceAsset,recordDubbingTask,markSubmitting,getExistingDubbingTask};
 for(const [name,value] of Object.entries(required))if(!value||typeof value!=="object"&&typeof value!=="function")throw new TypeError("ElevenLabs workflow adapter requires "+name+".");
 for(const name of ["generateSpeech","generateSoundEffect","createDubbing"])if(typeof gateway[name]!=="function")throw new TypeError("ElevenLabs gateway is missing "+name+".");
 const dubbingLifecycle=dubbingLifecycleOptions?createNeonWorkflowElevenLabsDubbingLifecycle({gateway,...dubbingLifecycleOptions}):null;
 for(const name of ["authorizeJob","verifyEstimate","beginOperation","recordSubmission","publishAudioAsset","resolveActualCost","settleOperation","resolveSourceAsset","recordDubbingTask","markSubmitting","getExistingDubbingTask"])if(typeof required[name]!=="function")throw new TypeError("ElevenLabs workflow adapter requires "+name+" callback.");
 async function runAudio({operation,ownerId,projectId,job,run,node,estimate,financialContext,idempotencyKey,signal,generate,modelId,actualUsage,onSubmitting,markReconciliationRequired}){
  if(!UUID.test(String(ownerId||""))||!UUID.test(String(projectId||""))||!object(job)||!object(run)||!object(node))throw fail("Audio operation requires canonical tenant, job, run and node identity.","ELEVENLABS_SCOPE_INVALID");
  if(idempotencyKey!=="workflow:"+run.id+":"+node.id)throw fail("Audio idempotency key does not match its immutable workflow node.","ELEVENLABS_IDEMPOTENCY_INVALID");
  if(signal?.aborted)throw fail("Audio generation was cancelled before submission.","ELEVENLABS_CANCELLED");
  const approved=await verifyEstimate({estimate,financialContext,ownerId,projectId,job,run,node,provider:"elevenlabs",model:modelId,operation});
  if(!object(approved)||approved.verified!==true||approved.currency!=="USD"||!Number.isFinite(approved.maximumUsd)||approved.maximumUsd<=0||typeof approved.requestHash!=="string"||!/^[a-f0-9]{64}$/.test(approved.requestHash))
   throw fail("Audio operation lacks a verified, source-linked USD quote and approved maximum.","ELEVENLABS_QUOTE_UNVERIFIED");
  const auth=await authorizeJob({ownerId,projectId,jobId:job.id,run,node,financialContext,provider:"elevenlabs",model:modelId,operation});
  if(auth!==true)throw fail("Owner/project authorization denied ElevenLabs operation.","ELEVENLABS_AUTHORIZATION_DENIED");
  const begun=await beginOperation({ownerId,projectId,jobId:job.id,runId:run.id,nodeId:node.id,financialContext,idempotencyKey,requestHash:approved.requestHash,maximumUsd:approved.maximumUsd,rateCardSnapshot:approved.rateCardSnapshot,provider:"elevenlabs",model:modelId,operation});
  if(!object(begun)||!["new","completed"].includes(begun.state))throw fail("A prior ElevenLabs submission is pending or ambiguous; automatic resubmission is blocked for billing reconciliation.","ELEVENLABS_SUBMISSION_RECONCILIATION_REQUIRED");
  if(begun.state==="completed")return begun.result;
  if(signal?.aborted)throw fail("Audio generation was cancelled before provider submission.","ELEVENLABS_CANCELLED");
  const marked=await markSubmitting({ownerId,projectId,jobId:job.id,runId:run.id,nodeId:node.id,financialContext,idempotencyKey,requestHash:approved.requestHash,provider:"elevenlabs",model:modelId,operation});
  if(!object(marked)||marked.recorded!==true)throw fail("Durable pre-submission journal could not be confirmed; provider generation is blocked.","ELEVENLABS_SUBMISSION_JOURNAL_REQUIRED");
  const reconcile = async error => {
   if(typeof markReconciliationRequired!=="function")return;
   const rawCode=String(error?.code||"PROVIDER_OPERATION_AMBIGUOUS");
   const errorCode=/^[A-Z0-9_]{1,100}$/.test(rawCode)?rawCode:"PROVIDER_OPERATION_AMBIGUOUS";
   try {
    await markReconciliationRequired({ownerId,projectId,runId:run.id,nodeId:node.id,provider:"elevenlabs",operation,errorCode});
   } catch {}
  };
  try {
   if(typeof onSubmitting==="function")await onSubmitting({provider:"elevenlabs",model:modelId,operation,idempotencyKey,requestHash:approved.requestHash});
   const submitted=await generate();
   if(!object(submitted)||!Buffer.isBuffer(submitted.buffer))throw fail("ElevenLabs returned no validated audio bytes.","ELEVENLABS_AUDIO_INVALID");
   const usage=typeof actualUsage==="function"?actualUsage(submitted):actualUsage;
   if(!object(usage))throw fail("ElevenLabs operation requires an explicit billable usage dimension for actual-cost reconciliation.","ELEVENLABS_USAGE_EVIDENCE_REQUIRED");
   const receipt=await recordSubmission({ownerId,projectId,runId:run.id,nodeId:node.id,financialContext,idempotencyKey,provider:"elevenlabs",model:modelId,operation,submittedAt:new Date().toISOString(),usage,providerRequestId:submitted.requestId||null});
   if(!object(receipt)||receipt.recorded!==true)throw fail("Provider submission receipt was not durably recorded.","ELEVENLABS_SUBMISSION_RECEIPT_REQUIRED");
   const published=await publishAudioAsset({ownerId,projectId,jobId:job.id,runId:run.id,nodeId:node.id,financialContext,buffer:submitted.buffer,mediaType:submitted.mediaType,extension:submitted.extension,metadata:{provider:"elevenlabs",model:modelId,operation}});
   if(!object(published)||!UUID.test(String(published.assetId||"")))throw fail("Generated audio was not published as a private tenant-scoped asset.","ELEVENLABS_PRIVATE_ASSET_REQUIRED");
   const evidence=await resolveActualCost({ownerId,projectId,job,run,node,financialContext,provider:"elevenlabs",model:modelId,operation,providerReceipt:receipt,providerTaskId:submitted.requestId||receipt.providerRequestId||null,idempotencyKey,usage});
   if(!object(evidence)||evidence.currency!=="USD"||!Number.isFinite(evidence.amount)||evidence.amount<0||evidence.amount>approved.maximumUsd+0.000001||typeof evidence.evidenceId!=="string"||!evidence.evidenceId.trim()||typeof evidence.evidenceReference!=="string"||!evidence.evidenceReference.trim())
    throw fail("Authoritative ElevenLabs actual-cost evidence is missing or exceeds the approved ceiling.","ELEVENLABS_COST_EVIDENCE_INVALID");
   const providerTaskId=String(submitted.requestId||evidence.providerTaskId||evidence.evidenceId);
   const settlement=await settleOperation({ownerId,projectId,job,run,node,financialContext,idempotencyKey,provider:"elevenlabs",model:modelId,operation,assetId:published.assetId,mediaType:submitted.mediaType,usage,providerTaskId,actualAmount:evidence.amount,currency:evidence.currency,evidenceId:evidence.evidenceId,evidenceReference:evidence.evidenceReference});
   if(!object(settlement)||settlement.settled!==true)throw fail("Audio output is private but financial settlement is not confirmed.","ELEVENLABS_SETTLEMENT_REQUIRED");
   return Object.freeze({provider:"elevenlabs",model:modelId,operation,assetId:published.assetId,mediaType:submitted.mediaType,usage:Object.freeze({...usage}),settlement,submissionState:"completed",providerTaskId:String(submitted.requestId||evidence.providerTaskId||evidence.evidenceId),evidenceType:"provider_task_receipt",evidenceId:evidence.evidenceId,evidenceReference:evidence.evidenceReference,actualAmount:evidence.amount,currency:evidence.currency});
  } catch(error) {
   await reconcile(error);
   throw error;
  }
 }
 return Object.freeze({
  provider:"elevenlabs",
  async getExistingDubbingTask(input){return typeof getExistingDubbingTask==="function"?getExistingDubbingTask(input):null;},
  ...(dubbingLifecycle||{}),
  async generateSpeech(input){
   const modelId=String(input.modelId||"eleven_multilingual_v2");
   const result=await runAudio({...input,markReconciliationRequired,operation:"speech",modelId,actualUsage:submitted=>({characterCount:Number.isSafeInteger(submitted.characterCost)&&submitted.characterCost>0?submitted.characterCost:String(input.text||"").length}),generate:()=>gateway.generateSpeech({text:input.text,voiceId:input.voiceId,modelId,outputFormat:input.outputFormat,settings:input.settings})});
   return result;
  },
  async generateSoundEffect(input){
   const modelId=String(input.modelId||"eleven_text_to_sound_v3");
   return runAudio({...input,markReconciliationRequired,operation:"sound_effect",modelId,actualUsage:()=>{const seconds=Number(input.durationSeconds);if(!Number.isFinite(seconds)||seconds<0.5||seconds>30)throw fail("Sound-effect actual usage requires the approved 0.5–30 second duration.","ELEVENLABS_USAGE_EVIDENCE_REQUIRED");return{audioMinutes:billableAudioMinutes(seconds)};},generate:()=>gateway.generateSoundEffect({prompt:input.prompt,durationSeconds:input.durationSeconds,promptInfluence:input.promptInfluence,loop:input.loop===true,outputFormat:input.outputFormat,modelId})});
  },
  async createDubbing({ownerId,projectId,sourceAssetId,targetLanguage,sourceLanguage,sourceDurationSeconds,estimate,financialContext,signal,idempotencyKey,job,run,node,onSubmitting}={}){
   if(!UUID.test(String(ownerId||""))||!UUID.test(String(projectId||""))||!object(job)||!object(run)||!object(node)||idempotencyKey!=="workflow:"+run.id+":"+node.id)throw fail("Dubbing requires canonical tenant and workflow identity.","ELEVENLABS_SCOPE_INVALID");
   const approved=await verifyEstimate({estimate,financialContext,ownerId,projectId,job,run,node,provider:"elevenlabs",model:"dubbing_v2",operation:"dubbing"});
   if(!object(approved)||approved.verified!==true||approved.currency!=="USD"||!Number.isFinite(approved.maximumUsd)||approved.maximumUsd<=0||typeof approved.requestHash!=="string"||!/^[a-f0-9]{64}$/.test(approved.requestHash))throw fail("Dubbing lacks a verified source-linked USD quote.","ELEVENLABS_QUOTE_UNVERIFIED");
   if(await authorizeJob({ownerId,projectId,jobId:job.id,run,node,financialContext,provider:"elevenlabs",model:"dubbing_v2",operation:"dubbing"})!==true)throw fail("Owner/project authorization denied dubbing.","ELEVENLABS_AUTHORIZATION_DENIED");
   if(typeof getExistingDubbingTask==="function"){
    const existing=await getExistingDubbingTask({runId:run.id,nodeId:node.id,ownerId,projectId});
    if(existing){
     if(existing.provider!=="elevenlabs"||existing.ownerId!==ownerId||existing.projectScopeId!==projectId||existing.requestHash!==approved.requestHash||existing.sourceAssetId!==sourceAssetId||existing.targetLanguage!==targetLanguage)
      throw fail("An existing dubbing task conflicts with this immutable workflow node request.","ELEVENLABS_DUBBING_IDEMPOTENCY_CONFLICT");
     if(existing.state==="reconciliation_required")throw fail("An existing dubbing task requires financial or provider reconciliation; duplicate project creation is blocked.","ELEVENLABS_SUBMISSION_RECONCILIATION_REQUIRED");
     if(existing.state==="completed"&&existing.outputAssetId)return Object.freeze({provider:"elevenlabs",status:"completed",projectId:existing.providerProjectId,languageId:existing.providerLanguageId,targetLanguage:existing.targetLanguage,sourceAudioSeconds:Number(existing.sourceAudioSeconds),assetId:existing.outputAssetId,subtitleAssetId:existing.subtitleAssetId||null,replayed:true,financialState:"settled",providerTaskId:existing.providerTaskId,actualAmount:existing.actualAmount,currency:existing.currency,evidenceId:existing.evidenceId,evidenceReference:existing.evidenceReference});
     return Object.freeze({provider:"elevenlabs",status:"queued",projectId:existing.providerProjectId,languageId:existing.providerLanguageId,targetLanguage:existing.targetLanguage,sourceAudioSeconds:Number(existing.sourceAudioSeconds),replayed:true,financialState:existing.state});
    }
   }
   const prior=await beginOperation({ownerId,projectId,jobId:job.id,runId:run.id,nodeId:node.id,financialContext,idempotencyKey,requestHash:approved.requestHash,maximumUsd:approved.maximumUsd,provider:"elevenlabs",model:"dubbing_v2",operation:"dubbing"});
   if(object(prior)&&prior.state==="completed"&&object(prior.result))return prior.result;
   if(!object(prior)||prior.state!=="new")throw fail("Dubbing request already exists or is ambiguous; duplicate project creation is blocked.","ELEVENLABS_SUBMISSION_RECONCILIATION_REQUIRED");
   if(signal?.aborted)throw fail("Dubbing was cancelled before provider submission.","ELEVENLABS_CANCELLED");
   const source=await resolveSourceAsset({assetId:sourceAssetId,ownerId,projectId});
   if(!object(source)||!Buffer.isBuffer(source.buffer)||!source.buffer.length||source.buffer.length>MAX_AUDIO_BYTES||typeof source.mimeType!=="string")throw fail("Dubbing source is not a verified private asset in this tenant.","ELEVENLABS_DUBBING_SOURCE_INVALID");
   const sourceAudioSeconds=Number(source.durationSeconds),quotedSourceAudioSeconds=Number(sourceDurationSeconds);
   if(!Number.isFinite(sourceAudioSeconds)||sourceAudioSeconds<0.5||sourceAudioSeconds>10800)throw fail("Dubbing requires verified source duration metadata before provider submission.","ELEVENLABS_SOURCE_DURATION_REQUIRED");
   if(!Number.isFinite(quotedSourceAudioSeconds)||quotedSourceAudioSeconds<0.5||quotedSourceAudioSeconds>10800)throw fail("Dubbing requires a source-duration-bound immutable quote.","ELEVENLABS_SOURCE_DURATION_QUOTE_REQUIRED");
   if(Math.round(sourceAudioSeconds*10)!==Math.round(quotedSourceAudioSeconds*10))throw fail("Verified private media duration differs from the approved quote; request a fresh quote before dubbing.","ELEVENLABS_SOURCE_DURATION_QUOTE_MISMATCH");
   assertDubbingQuoteMatches(estimate,{sourceAssetId,sourceAudioSeconds,targetLanguage,sourceLanguage:sourceLanguage||null,model:"dubbing_v2",operation:"dubbing"});
   const marked=await markSubmitting({ownerId,projectId,jobId:job.id,runId:run.id,nodeId:node.id,financialContext,idempotencyKey,requestHash:approved.requestHash,provider:"elevenlabs",model:"dubbing_v2",operation:"dubbing"});
   if(!object(marked)||marked.recorded!==true)throw fail("Durable dubbing pre-submission journal could not be confirmed; provider submission is blocked.","ELEVENLABS_SUBMISSION_JOURNAL_REQUIRED");
   if(typeof onSubmitting==="function")await onSubmitting({provider:"elevenlabs",model:"dubbing_v2",operation:"dubbing",idempotencyKey,requestHash:approved.requestHash});
   const result=await gateway.createDubbing({buffer:source.buffer,filename:source.filename,mimeType:source.mimeType,targetLanguage,sourceLanguage,reference:idempotencyKey});
   const recorded=await recordDubbingTask({ownerId,projectId,job,run,node,financialContext,jobId:job.id,runId:run.id,nodeId:node.id,sourceAssetId,sourceAudioSeconds,sourceLanguage:sourceLanguage||null,idempotencyKey,requestHash:approved.requestHash,providerProjectId:result.projectId,providerLanguageId:result.languageId,targetLanguage:result.targetLanguage,status:result.status,maximumUsd:approved.maximumUsd,operation:"dubbing"});
   if(!object(recorded)||recorded.recorded!==true)throw fail("Dubbing project was created but its durable provider-task journal could not be confirmed; reconcile before retrying.","ELEVENLABS_DUBBING_JOURNAL_REQUIRED");
   return Object.freeze({provider:"elevenlabs",status:"queued",projectId:result.projectId,languageId:result.languageId,targetLanguage:result.targetLanguage,sourceAudioSeconds,financialState:"reserved",reservationId:recorded.reservationId||null});
  },

  async addDubbingLanguage({ownerId,projectId,providerProjectId,providerLanguageId,sourceAssetId,targetLanguage,estimate,financialContext,signal,idempotencyKey,job,run,node,onSubmitting}={}){
   const operation="dubbing.language.create",model="dubbing_v2";
   if(!UUID.test(String(ownerId||""))||!UUID.test(String(projectId||""))||!object(job)||!object(run)||!object(node)||idempotencyKey!=="workflow:"+run.id+":"+node.id)
    throw fail("Additional dubbing language requires canonical tenant and workflow identity.","ELEVENLABS_SCOPE_INVALID");
   const project=bounded(providerProjectId,"Dubbing provider project ID",128);
   const anchorLanguage=bounded(providerLanguageId,"Existing dubbing language ID",128);
   const asset=String(sourceAssetId||"");
   if(!UUID.test(asset))throw fail("Additional dubbing language requires the original private source asset.","ELEVENLABS_DUBBING_SOURCE_INVALID");
   const language=bounded(targetLanguage,"Target language",20);
   if(!/^[a-zA-Z]{2,3}(?:-[a-zA-Z0-9]{2,8})*$/.test(language))throw fail("Target language must be a valid BCP-47 language tag.","ELEVENLABS_INPUT_INVALID");
   if(typeof resolveDubbingProject!=="function"||typeof gateway.getDubbingProject!=="function"||typeof gateway.createDubbingLanguage!=="function")
    throw fail("Additional dubbing languages require an owner-scoped project resolver and Dubbing v2 gateway.","ELEVENLABS_DUBBING_CONFIGURATION_REQUIRED");
   const anchor=await resolveDubbingProject({providerProjectId:project,providerLanguageId:anchorLanguage,ownerId,projectScopeId:projectId});
   if(!object(anchor)||anchor.provider!=="elevenlabs"||anchor.ownerId!==ownerId||anchor.projectScopeId!==projectId||
      anchor.providerProjectId!==project||anchor.providerLanguageId!==anchorLanguage||anchor.sourceAssetId!==asset)
    throw fail("The existing dubbing project is not authorized for this owner, project and source asset.","ELEVENLABS_DUBBING_PROJECT_FORBIDDEN");
   const sourceAudioSeconds=Number(anchor.sourceAudioSeconds);
   if(!Number.isFinite(sourceAudioSeconds)||sourceAudioSeconds<0.5||sourceAudioSeconds>10800)
    throw fail("Dubbing project has no verified source duration.","ELEVENLABS_SOURCE_DURATION_REQUIRED");
   assertDubbingQuoteMatches(estimate,{sourceAssetId:asset,sourceAudioSeconds,targetLanguage:language,model,operation});
   const projectState=await gateway.getDubbingProject({projectId:project});
   if(!object(projectState)||projectState.projectId!==project||projectState.status!=="ready"||
      !Array.isArray(projectState.languageIds)||projectState.languageIds.length<1||projectState.languageIds.length>12||
      !projectState.languageIds.includes(anchorLanguage)||typeof gateway.getDubbingLanguage!=="function")
    throw fail("Additional languages can only be added to a ready, verifiable dubbing project.","ELEVENLABS_DUBBING_PROJECT_NOT_READY");
   const existingLanguages=await Promise.all(projectState.languageIds.map(languageId=>gateway.getDubbingLanguage({projectId:project,languageId})));
   if(existingLanguages.some(existing=>String(existing?.targetLanguage||"").toLowerCase()===language.toLowerCase()))
    throw fail("This target language already exists in the dubbing project.","ELEVENLABS_LANGUAGE_ALREADY_EXISTS");
   const approved=await verifyEstimate({estimate,financialContext,ownerId,projectId,job,run,node,provider:"elevenlabs",model,operation});
   if(!object(approved)||approved.verified!==true||approved.currency!=="USD"||!Number.isFinite(approved.maximumUsd)||approved.maximumUsd<=0||
      typeof approved.requestHash!=="string"||!/^[a-f0-9]{64}$/.test(approved.requestHash))
    throw fail("Additional language lacks a verified, source-linked USD quote and approved maximum.","ELEVENLABS_QUOTE_UNVERIFIED");
   if(await authorizeJob({ownerId,projectId,jobId:job.id,run,node,financialContext,provider:"elevenlabs",model,operation})!==true)
    throw fail("Owner/project authorization denied additional dubbing language generation.","ELEVENLABS_AUTHORIZATION_DENIED");
   if(typeof getExistingDubbingTask==="function"){
    const existing=await getExistingDubbingTask({runId:run.id,nodeId:node.id,ownerId,projectId});
    if(existing){
     if(existing.provider!=="elevenlabs"||existing.ownerId!==ownerId||existing.projectScopeId!==projectId||
        existing.requestHash!==approved.requestHash||existing.sourceAssetId!==asset||existing.targetLanguage!==language||
        existing.providerProjectId!==project||existing.operation!==operation)
      throw fail("Existing additional-language task conflicts with this immutable workflow node request.","ELEVENLABS_DUBBING_IDEMPOTENCY_CONFLICT");
     if(existing.state==="reconciliation_required")throw fail("Existing language task requires provider or financial reconciliation; duplicate submission is blocked.","ELEVENLABS_SUBMISSION_RECONCILIATION_REQUIRED");
     if(existing.state==="completed"&&existing.outputAssetId)return Object.freeze({provider:"elevenlabs",status:"completed",projectId:project,languageId:existing.providerLanguageId,targetLanguage:language,sourceAudioSeconds,replayed:true,assetId:existing.outputAssetId,operation,financialState:"settled"});
     return Object.freeze({provider:"elevenlabs",status:"queued",projectId:project,languageId:existing.providerLanguageId,targetLanguage:language,sourceAudioSeconds,replayed:true,operation,financialState:existing.state});
    }
   }
   const prior=await beginOperation({ownerId,projectId,jobId:job.id,runId:run.id,nodeId:node.id,financialContext,idempotencyKey,requestHash:approved.requestHash,maximumUsd:approved.maximumUsd,provider:"elevenlabs",model,operation});
   if(object(prior)&&prior.state==="completed"&&object(prior.result))return prior.result;
   if(!object(prior)||prior.state!=="new")throw fail("Additional-language submission is pending or ambiguous; automatic resubmission is blocked.","ELEVENLABS_SUBMISSION_RECONCILIATION_REQUIRED");
   if(signal?.aborted)throw fail("Additional dubbing language was cancelled before provider submission.","ELEVENLABS_CANCELLED");
   const marked=await markSubmitting({ownerId,projectId,jobId:job.id,runId:run.id,nodeId:node.id,financialContext,idempotencyKey,requestHash:approved.requestHash,provider:"elevenlabs",model,operation});
   if(!object(marked)||marked.recorded!==true)throw fail("Durable additional-language pre-submission journal could not be confirmed.","ELEVENLABS_SUBMISSION_JOURNAL_REQUIRED");
   if(typeof onSubmitting==="function")await onSubmitting({provider:"elevenlabs",model,operation,idempotencyKey,requestHash:approved.requestHash});
   let providerAccepted=false;
   try{
    const receipt=await gateway.createDubbingLanguage({projectId:project,targetLanguage:language});
    providerAccepted=true;
    if(!object(receipt)||receipt.projectId!==project||typeof receipt.languageId!=="string"||!/^lang_[A-Za-z0-9_-]{8,120}$/.test(receipt.languageId)||
       !["queued","processing","completed"].includes(receipt.status))
     throw fail("ElevenLabs returned an invalid additional-language receipt.","ELEVENLABS_DUBBING_RECEIPT_INVALID");
    const recorded=await recordDubbingTask({ownerId,projectId,job,run,node,financialContext,jobId:job.id,runId:run.id,nodeId:node.id,
     sourceAssetId:asset,sourceAudioSeconds,sourceLanguage:anchor.sourceLanguage||null,idempotencyKey,requestHash:approved.requestHash,
     providerProjectId:project,providerLanguageId:receipt.languageId,targetLanguage:language,status:receipt.status,
     maximumUsd:approved.maximumUsd,operation});
    if(!object(recorded)||recorded.recorded!==true)throw fail("Provider accepted the language target but its durable task journal failed; reconciliation is required.","ELEVENLABS_DUBBING_JOURNAL_REQUIRED");
    return Object.freeze({provider:"elevenlabs",status:"queued",projectId:project,languageId:receipt.languageId,targetLanguage:language,sourceAudioSeconds,
     operation,financialState:"reserved",reservationId:recorded.reservationId||null});
   }catch(error){
    if(providerAccepted||error?.code==="ELEVENLABS_SUBMISSION_UNKNOWN"){
     if(typeof markReconciliationRequired==="function"){
      try{await markReconciliationRequired({ownerId,projectId,runId:run.id,nodeId:node.id,provider:"elevenlabs",operation,errorCode:String(error?.code||"ELEVENLABS_DUBBING_JOURNAL_REQUIRED").slice(0,100)});}catch{}
     }
    }
    throw error;
   }
  },
  async getDubbingTranscript({ownerId,projectId,providerProjectId,providerLanguageId}={}){
   if(!UUID.test(String(ownerId||""))||!UUID.test(String(projectId||"")))throw fail("Transcript access requires canonical owner and project scope.","ELEVENLABS_DUBBING_SCOPE_INVALID");
   const project=bounded(providerProjectId,"Dubbing provider project ID",128),language=bounded(providerLanguageId,"Existing dubbing language ID",128);
   if(typeof resolveDubbingProject!=="function"||typeof gateway.getDubbingTranscript!=="function")throw fail("Source transcript access is not connected to an owner-scoped project resolver.","ELEVENLABS_DUBBING_CONFIGURATION_REQUIRED");
   const record=await resolveDubbingProject({providerProjectId:project,providerLanguageId:language,ownerId,projectScopeId:projectId});
   if(!object(record)||record.provider!=="elevenlabs"||record.ownerId!==ownerId||record.projectScopeId!==projectId||
      record.providerProjectId!==project||record.providerLanguageId!==language)
    throw fail("Dubbing project is not authorized for this owner.","ELEVENLABS_DUBBING_PROJECT_FORBIDDEN");
   const duration=Number(record.sourceAudioSeconds);
   if(!Number.isFinite(duration)||duration<0.5||duration>10800)throw fail("Source transcript requires verified private asset duration.","ELEVENLABS_SOURCE_DURATION_REQUIRED");
   const transcript=await gateway.getDubbingTranscript({projectId:project});
   if(!object(transcript)||!Array.isArray(transcript.segments)||transcript.segments.some(segment=>segment.end>duration+2))
    throw fail("Source transcript segment timing exceeds the verified private source duration.","ELEVENLABS_TRANSCRIPT_INVALID");
   return Object.freeze({...transcript,provider:"elevenlabs",sourceAssetId:record.sourceAssetId,sourceAudioSeconds:duration});
  },
  async getDubbingLanguageTranscript({ownerId,projectId,providerProjectId,providerLanguageId}={}){
   if(!UUID.test(String(ownerId||""))||!UUID.test(String(projectId||"")))throw fail("Transcript access requires canonical owner and project scope.","ELEVENLABS_DUBBING_SCOPE_INVALID");
   const project=bounded(providerProjectId,"Dubbing provider project ID",128),language=bounded(providerLanguageId,"Dubbing language ID",128);
   if(typeof getDubbingTask!=="function"||typeof gateway.getDubbingLanguageTranscript!=="function")throw fail("Language transcript access requires owner-scoped task lookup.","ELEVENLABS_DUBBING_CONFIGURATION_REQUIRED");
   const task=await getDubbingTask({providerProjectId:project,providerLanguageId:language,ownerId,projectScopeId:projectId});
   if(!object(task)||task.provider!=="elevenlabs"||task.ownerId!==ownerId||task.projectScopeId!==projectId||
      task.providerProjectId!==project||task.providerLanguageId!==language)
    throw fail("Dubbing language is not authorized for this owner.","ELEVENLABS_DUBBING_TASK_FORBIDDEN");
   const transcript=await gateway.getDubbingLanguageTranscript({projectId:project,languageId:language});
   if(!object(transcript)||!Array.isArray(transcript.segments)||transcript.segments.some(segment=>segment.end>Number(task.sourceAudioSeconds)+2))
    throw fail("Language transcript segment timing exceeds the verified private source duration.","ELEVENLABS_TRANSCRIPT_INVALID");
   return Object.freeze({...transcript,provider:"elevenlabs",sourceAssetId:task.sourceAssetId,sourceAudioSeconds:Number(task.sourceAudioSeconds),targetLanguage:task.targetLanguage});
  },
  async updateDubbingTranslation({ownerId,projectId,providerProjectId,providerLanguageId,segmentId,translation}={}){
   if(!UUID.test(String(ownerId||""))||!UUID.test(String(projectId||"")))throw fail("Translation editing requires canonical owner and project scope.","ELEVENLABS_DUBBING_SCOPE_INVALID");
   if(typeof hasDubbingEnterpriseEntitlement!=="function"||
      await hasDubbingEnterpriseEntitlement({ownerId,projectScopeId:projectId,feature:"dubbing.transcript_edit"})!==true)
    throw fail("Dubbing translation editing requires a verified Enterprise entitlement.","ELEVENLABS_ENTERPRISE_REQUIRED");
   const project=bounded(providerProjectId,"Dubbing provider project ID",128),language=bounded(providerLanguageId,"Dubbing language ID",128);
   const segment=bounded(segmentId,"Transcript segment ID",120);
   if(typeof getDubbingTask!=="function"||typeof gateway.updateDubbingTranslation!=="function")throw fail("Translation editing requires owner-scoped task lookup.","ELEVENLABS_DUBBING_CONFIGURATION_REQUIRED");
   const task=await getDubbingTask({providerProjectId:project,providerLanguageId:language,ownerId,projectScopeId:projectId});
   if(!object(task)||task.provider!=="elevenlabs"||task.ownerId!==ownerId||task.projectScopeId!==projectId||
      task.providerProjectId!==project||task.providerLanguageId!==language)
    throw fail("Dubbing language is not authorized for this owner.","ELEVENLABS_DUBBING_TASK_FORBIDDEN");
   if(translation!==null&&typeof translation!=="string")throw fail("Translation must be text or null.","ELEVENLABS_INPUT_INVALID");
   const result=await gateway.updateDubbingTranslation({projectId:project,languageId:language,segmentId:segment,translation});
   return Object.freeze({...result,provider:"elevenlabs",status:"stale",sourceAssetId:task.sourceAssetId,sourceAudioSeconds:Number(task.sourceAudioSeconds),targetLanguage:task.targetLanguage});
  },
  async regenerateDubbingLanguage({ownerId,projectId,providerProjectId,providerLanguageId,estimate,financialContext,signal,idempotencyKey,job,run,node,onSubmitting}={}){
   const operation="dubbing.language.regenerate",model="dubbing_v2";
   if(!UUID.test(String(ownerId||""))||!UUID.test(String(projectId||""))||!object(job)||!object(run)||!object(node)||
      idempotencyKey!=="workflow:"+run.id+":"+node.id)
    throw fail("Dubbing regeneration requires canonical tenant and workflow identity.","ELEVENLABS_SCOPE_INVALID");
   if(typeof hasDubbingEnterpriseEntitlement!=="function"||
      await hasDubbingEnterpriseEntitlement({ownerId,projectScopeId:projectId,feature:"dubbing.regeneration"})!==true)
    throw fail("Dubbing language regeneration requires a verified Enterprise entitlement.","ELEVENLABS_ENTERPRISE_REQUIRED");
   const project=bounded(providerProjectId,"Dubbing provider project ID",128),language=bounded(providerLanguageId,"Dubbing language ID",128);
   if(typeof getDubbingTask!=="function"||typeof gateway.getDubbingLanguage!=="function"||typeof gateway.regenerateDubbingLanguage!=="function")
    throw fail("Dubbing regeneration requires owner-scoped task lookup and provider gateway.","ELEVENLABS_DUBBING_CONFIGURATION_REQUIRED");
   const task=await getDubbingTask({providerProjectId:project,providerLanguageId:language,ownerId,projectScopeId:projectId});
   if(!object(task)||task.provider!=="elevenlabs"||task.ownerId!==ownerId||task.projectScopeId!==projectId||
      task.providerProjectId!==project||task.providerLanguageId!==language||!UUID.test(String(task.sourceAssetId||"")))
    throw fail("Dubbing language is not authorized for this owner and project.","ELEVENLABS_DUBBING_TASK_FORBIDDEN");
   const sourceAudioSeconds=Number(task.sourceAudioSeconds);
   if(!Number.isFinite(sourceAudioSeconds)||sourceAudioSeconds<0.5||sourceAudioSeconds>10800)
    throw fail("Dubbing regeneration requires verified source media duration.","ELEVENLABS_SOURCE_DURATION_REQUIRED");
   assertDubbingQuoteMatches(estimate,{sourceAssetId:task.sourceAssetId,sourceAudioSeconds,model,operation});
   const languageState=await gateway.getDubbingLanguage({projectId:project,languageId:language});
   if(!object(languageState)||languageState.projectId!==project||languageState.languageId!==language||
      languageState.status!=="stale"&&!(languageState.status==="completed"&&languageState.outputRevision!==languageState.revision))
    throw fail("Dubbing regeneration is available only after a translation edit has made the language output stale.","ELEVENLABS_DUBBING_OUTPUT_NOT_STALE");
   const approved=await verifyEstimate({estimate,financialContext,ownerId,projectId,job,run,node,provider:"elevenlabs",model,operation});
   if(!object(approved)||approved.verified!==true||approved.currency!=="USD"||!Number.isFinite(approved.maximumUsd)||approved.maximumUsd<=0||
      typeof approved.requestHash!=="string"||!/^[a-f0-9]{64}$/.test(approved.requestHash))
    throw fail("Dubbing regeneration lacks a verified, source-linked USD quote and approved maximum.","ELEVENLABS_QUOTE_UNVERIFIED");
   if(await authorizeJob({ownerId,projectId,jobId:job.id,run,node,financialContext,provider:"elevenlabs",model,operation})!==true)
    throw fail("Owner/project authorization denied dubbing language regeneration.","ELEVENLABS_AUTHORIZATION_DENIED");
   if(typeof getExistingDubbingTask==="function"){
    const existing=await getExistingDubbingTask({runId:run.id,nodeId:node.id,ownerId,projectId});
    if(existing){
     if(existing.provider!=="elevenlabs"||existing.ownerId!==ownerId||existing.projectScopeId!==projectId||
        existing.requestHash!==approved.requestHash||existing.sourceAssetId!==task.sourceAssetId||
        existing.providerProjectId!==project||existing.providerLanguageId!==language||existing.operation!==operation)
      throw fail("Existing regeneration task conflicts with this immutable workflow node request.","ELEVENLABS_DUBBING_IDEMPOTENCY_CONFLICT");
     if(existing.state==="reconciliation_required")throw fail("Existing regeneration requires provider or financial reconciliation; duplicate submission is blocked.","ELEVENLABS_SUBMISSION_RECONCILIATION_REQUIRED");
     if(existing.state==="completed"&&existing.outputAssetId)return Object.freeze({provider:"elevenlabs",status:"completed",projectId:project,languageId:language,replayed:true,assetId:existing.outputAssetId,operation,financialState:"settled"});
     return Object.freeze({provider:"elevenlabs",status:"queued",projectId:project,languageId:language,replayed:true,operation,financialState:existing.state});
    }
   }
   const prior=await beginOperation({ownerId,projectId,jobId:job.id,runId:run.id,nodeId:node.id,financialContext,idempotencyKey,requestHash:approved.requestHash,maximumUsd:approved.maximumUsd,provider:"elevenlabs",model,operation});
   if(object(prior)&&prior.state==="completed"&&object(prior.result))return prior.result;
   if(!object(prior)||prior.state!=="new")throw fail("Dubbing regeneration submission is pending or ambiguous; automatic resubmission is blocked.","ELEVENLABS_SUBMISSION_RECONCILIATION_REQUIRED");
   if(signal?.aborted)throw fail("Dubbing regeneration was cancelled before provider submission.","ELEVENLABS_CANCELLED");
   const marked=await markSubmitting({ownerId,projectId,jobId:job.id,runId:run.id,nodeId:node.id,financialContext,idempotencyKey,requestHash:approved.requestHash,provider:"elevenlabs",model,operation});
   if(!object(marked)||marked.recorded!==true)throw fail("Durable regeneration pre-submission journal could not be confirmed.","ELEVENLABS_SUBMISSION_JOURNAL_REQUIRED");
   if(typeof onSubmitting==="function")await onSubmitting({provider:"elevenlabs",model,operation,idempotencyKey,requestHash:approved.requestHash});
   let providerAccepted=false;
   try{
    const receipt=await gateway.regenerateDubbingLanguage({projectId:project,languageId:language});
    providerAccepted=true;
    if(!object(receipt)||receipt.projectId!==project||receipt.languageId!==language||receipt.status!=="processing"||
       !Number.isFinite(receipt.regeneratedSeconds)||receipt.regeneratedSeconds<=0||receipt.regeneratedSeconds>sourceAudioSeconds||
       !Number.isFinite(receipt.chargedSeconds)||receipt.chargedSeconds<0||receipt.chargedSeconds>receipt.regeneratedSeconds||
       !Array.isArray(receipt.regeneratedSegmentIds)||receipt.regeneratedSegmentIds.length<1)
     throw fail("ElevenLabs regeneration receipt lacks valid regenerated segments or billable usage.","ELEVENLABS_USAGE_EVIDENCE_REQUIRED");
    if(signal?.aborted)throw fail("Dubbing regeneration was accepted but workflow cancellation requires reconciliation.","ELEVENLABS_SUBMISSION_UNKNOWN");
    const recorded=await recordDubbingTask({ownerId,projectId,job,run,node,financialContext,jobId:job.id,runId:run.id,nodeId:node.id,
     sourceAssetId:task.sourceAssetId,sourceAudioSeconds,sourceLanguage:task.sourceLanguage||null,idempotencyKey,requestHash:approved.requestHash,
     providerProjectId:project,providerLanguageId:language,targetLanguage:task.targetLanguage,status:"processing",
     maximumUsd:approved.maximumUsd,operation,billableAudioSeconds:receipt.chargedSeconds});
    if(!object(recorded)||recorded.recorded!==true)throw fail("Provider accepted regeneration but its durable financial task journal failed; reconciliation is required.","ELEVENLABS_DUBBING_JOURNAL_REQUIRED");
    return Object.freeze({provider:"elevenlabs",status:"queued",projectId:project,languageId:language,targetLanguage:task.targetLanguage,sourceAudioSeconds,
     operation,regeneratedSeconds:receipt.regeneratedSeconds,chargedSeconds:receipt.chargedSeconds,
     freeRegenerationSecondsRemaining:receipt.freeRegenerationSecondsRemaining,financialState:"reserved"});
   }catch(error){
    if(providerAccepted||error?.code==="ELEVENLABS_SUBMISSION_UNKNOWN"){
     if(typeof markReconciliationRequired==="function"){
      try{await markReconciliationRequired({ownerId,projectId,runId:run.id,nodeId:node.id,provider:"elevenlabs",operation,errorCode:String(error?.code||"ELEVENLABS_DUBBING_JOURNAL_REQUIRED").slice(0,100)});}catch{}
     }
    }
    throw error;
   }
  }
 });
}
