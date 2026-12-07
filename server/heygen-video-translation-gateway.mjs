import {createHash} from "node:crypto";

const MAX_JSON_BYTES=1024*1024,MAX_OUTPUT_BYTES=2*1024*1024,MAX_LANGUAGES=12;
const fail=(message,code)=>Object.assign(new Error(message),{code,blocked:true});
const object=value=>value!==null&&typeof value==="object"&&!Array.isArray(value);
const bounded=(value,label,max)=>{if(typeof value!=="string"||!value.trim()||value.length>max)throw fail(label+" is invalid.","HEYGEN_TRANSLATION_INPUT_INVALID");return value.trim();};
const safeId=value=>typeof value==="string"&&/^[A-Za-z0-9_-]{1,160}$/.test(value);
const hash=value=>createHash("sha256").update(JSON.stringify(value)).digest("hex");

function sourceUrl(value,allowedHosts){
 let parsed;try{parsed=new URL(bounded(value,"Private source URL",4096));}catch{throw fail("Translation requires a short-lived private HTTPS source URL.","HEYGEN_TRANSLATION_SOURCE_INVALID");}
 if(parsed.protocol!=="https:"||parsed.username||parsed.password||!allowedHosts.includes(parsed.hostname.toLowerCase())||
  parsed.hash||parsed.href.length>4096)throw fail("Translation source URL is not an approved private asset URL.","HEYGEN_TRANSLATION_SOURCE_INVALID");
 return parsed.href;
}
async function readLimited(response,maxBytes,label){
 const declared=Number(response.headers.get("content-length")||0);
 if(declared>maxBytes)throw fail("HeyGen "+label+" exceeds its size limit.","HEYGEN_TRANSLATION_RESPONSE_TOO_LARGE");
 if(!response.body?.getReader)throw fail("HeyGen "+label+" response cannot be streamed safely.","HEYGEN_TRANSLATION_RESPONSE_INVALID");
 const reader=response.body.getReader(),chunks=[];let size=0;
 try{
  while(true){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;
   if(size>maxBytes){await reader.cancel().catch(()=>{});throw fail("HeyGen "+label+" exceeds its size limit.","HEYGEN_TRANSLATION_RESPONSE_TOO_LARGE");}
   chunks.push(Buffer.from(value));
  }
 }finally{reader.releaseLock();}
 return Buffer.concat(chunks,size);
}
function responseData(payload,label){
 if(!object(payload))throw fail("HeyGen "+label+" response is not a JSON object.","HEYGEN_TRANSLATION_RESPONSE_INVALID");
 const data=object(payload.data)?payload.data:payload;
 return data;
}

/**
 * HeyGen's asynchronous video-translation and proofread API.
 * Mutating calls require a caller-supplied immutable idempotency key.
 * Only short-lived HTTPS URLs from the configured private-storage hosts are
 * accepted as source media; arbitrary user URLs and provider output URLs are
 * never fetched by this gateway.
 */
export function createHeyGenVideoTranslationGateway({env=process.env,fetchImpl=globalThis.fetch,now=Date.now}={}){
 if(typeof fetchImpl!=="function")throw new TypeError("HeyGen translation gateway requires fetch.");
 function config(){
  if(env.HEYGEN_TRANSLATION_ENABLED!=="true"||env.HEYGEN_TRANSLATION_ALLOW_REMOTE!=="true")
   throw fail("HeyGen translation is disabled until its independent provider and remote-execution gates are enabled.","HEYGEN_TRANSLATION_REMOTE_DISABLED");
  const key=String(env.HEYGEN_API_KEY||"").trim();
  if(!key)throw fail("HeyGen API credentials are not configured.","HEYGEN_TRANSLATION_CREDENTIALS_MISSING");
  const timeoutMs=Math.max(1000,Math.min(300000,Number(env.HEYGEN_TRANSLATION_TIMEOUT_MS)||120000));
  const allowedHosts=String(env.HEYGEN_TRANSLATION_SOURCE_HOSTS||"").split(",").map(x=>x.trim().toLowerCase()).filter(Boolean);
  const outputHosts=String(env.HEYGEN_TRANSLATION_OUTPUT_HOSTS||"").split(",").map(x=>x.trim().toLowerCase()).filter(Boolean);
  if(!allowedHosts.length||allowedHosts.length>20||allowedHosts.some(x=>!/^[a-z0-9.-]{1,253}$/.test(x)))
   throw fail("HeyGen translation requires a bounded allowlist of private source-storage hosts.","HEYGEN_TRANSLATION_SOURCE_HOSTS_REQUIRED");
  if(!outputHosts.length||outputHosts.length>30||outputHosts.some(x=>!/^[a-z0-9.-]{1,253}$/.test(x)))
   throw fail("HeyGen translation requires a bounded output-download host allowlist.","HEYGEN_TRANSLATION_OUTPUT_HOSTS_REQUIRED");
  return {key,timeoutMs,allowedHosts,outputHosts};
 }
 async function request(path,{method="GET",body,idempotencyKey,accept="application/json"}={}){
  const cfg=config(),controller=new AbortController(),timer=setTimeout(()=>controller.abort(),cfg.timeoutMs);
  try{
   const headers={"x-api-key":cfg.key,accept};
   if(body!==undefined)headers["content-type"]="application/json";
   if(idempotencyKey!==undefined){
    const key=bounded(idempotencyKey,"Idempotency key",255);
    if(!/^[A-Za-z0-9_:.-]{1,255}$/.test(key))throw fail("HeyGen idempotency key contains unsupported characters.","HEYGEN_TRANSLATION_IDEMPOTENCY_INVALID");
    headers["Idempotency-Key"]=key;
   }
   let response;
   try{response=await fetchImpl("https://api.heygen.com"+path,{method,headers,body:body===undefined?undefined:JSON.stringify(body),signal:controller.signal,redirect:"error"});}
   catch(error){throw fail(error?.name==="AbortError"?"HeyGen translation request timed out.":"HeyGen translation API is unavailable.",error?.name==="AbortError"?"HEYGEN_TRANSLATION_TIMEOUT":"HEYGEN_TRANSLATION_UNAVAILABLE");}
   if(response.status===401||response.status===403)throw fail("HeyGen rejected the configured credential or permission.","HEYGEN_TRANSLATION_AUTH_REJECTED");
   if(response.status===409)throw fail("HeyGen reports an idempotent request is already in progress; reconcile the existing task before retrying.","HEYGEN_TRANSLATION_REQUEST_IN_PROGRESS");
   if(response.status===429)throw fail("HeyGen translation rate or concurrency limit was reached. No automatic retry was attempted.","HEYGEN_TRANSLATION_RATE_LIMITED");
   if(response.status>=500)throw fail("HeyGen returned a temporary server error. The request is not retried automatically.","HEYGEN_TRANSLATION_SERVER_ERROR");
   const bytes=await readLimited(response,MAX_JSON_BYTES,"JSON response");
   let payload;try{payload=bytes.length?JSON.parse(bytes.toString("utf8")):{};}catch{throw fail("HeyGen returned malformed JSON.","HEYGEN_TRANSLATION_RESPONSE_INVALID");}
   if(!response.ok)throw fail("HeyGen rejected the request ("+response.status+").","HEYGEN_TRANSLATION_REQUEST_REJECTED");
   return payload;
  }finally{clearTimeout(timer);}
 }
 function validateLanguages(values,{tags=false}={}){
  if(!Array.isArray(values)||values.length<1||values.length>MAX_LANGUAGES)throw fail("Select between 1 and "+MAX_LANGUAGES+" target languages.","HEYGEN_TRANSLATION_LANGUAGES_INVALID");
  const list=values.map(value=>bounded(value,"Target language",100));
  if(new Set(list.map(x=>x.toLowerCase())).size!==list.length)throw fail("Target languages cannot contain duplicates.","HEYGEN_TRANSLATION_LANGUAGES_INVALID");
  if(tags&&list.some(x=>!/^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/.test(x)))throw fail("Proofread target languages must be valid language tags.","HEYGEN_TRANSLATION_LANGUAGES_INVALID");
  return list;
 }
 function normalizeIds(payload,key,label){
  const data=responseData(payload,label);
  const raw=data[key]??data.translations??data.items??(data.video_translation_id?[data.video_translation_id]:null);
  const ids=Array.isArray(raw)?raw:[];
  const normalized=ids.map(item=>typeof item==="string"?item:item?.video_translation_id??item?.translation_id??item?.id).filter(Boolean);
  if(!normalized.length||normalized.length>MAX_LANGUAGES||normalized.some(id=>!safeId(id)))
   throw fail("HeyGen did not return valid "+label+" identifiers.","HEYGEN_TRANSLATION_RECEIPT_INVALID");
  return normalized;
 }
 return Object.freeze({
  async listLanguages(){
   const payload=await request("/v3/video-translations/languages");
   const data=Array.isArray(payload?.data)?payload.data:responseData(payload,"language catalogue");
   const list=Array.isArray(data)?data:Array.isArray(data.languages)?data.languages:null;
   if(!object(data)&&!Array.isArray(data)||Array.isArray(data)&&(!data.length||data.length>1000)||
      object(data)&&Buffer.byteLength(JSON.stringify(data),"utf8")>MAX_JSON_BYTES)
    throw fail("HeyGen language catalogue is empty or malformed.","HEYGEN_TRANSLATION_LANGUAGE_CATALOGUE_INVALID");
   // Preserve plan-availability metadata from HeyGen so the UI can distinguish
   // supported languages from those enabled on the connected workspace plan.
   return Object.freeze(Array.isArray(data)?list.slice():{...data});
  },
  async createTranslation({videoUrl,targetLanguages,inputLanguage,mode="speed",translateAudioOnly=false,speakerCount,title,brandGlossaryId,enableDynamicDuration=true,removeBackgroundMusic=false,enhanceSpeech=false,keepSameFormat=false,startTime,endTime,idempotencyKey}={}){
   const cfg=config(),video=sourceUrl(videoUrl,cfg.allowedHosts),languages=validateLanguages(targetLanguages);
   if(!["speed","precision"].includes(mode)||typeof translateAudioOnly!=="boolean"||typeof enableDynamicDuration!=="boolean"||
    typeof removeBackgroundMusic!=="boolean"||typeof enhanceSpeech!=="boolean"||typeof keepSameFormat!=="boolean")
    throw fail("HeyGen translation mode or boolean settings are invalid.","HEYGEN_TRANSLATION_INPUT_INVALID");
   if(speakerCount!==undefined&&(!Number.isInteger(speakerCount)||speakerCount<1||speakerCount>20))throw fail("Speaker count must be between 1 and 20.","HEYGEN_TRANSLATION_INPUT_INVALID");
   if((startTime!==undefined||endTime!==undefined)&&(!Number.isFinite(startTime)||!Number.isFinite(endTime)||startTime<0||endTime<=startTime||endTime>18000))
    throw fail("Partial translation requires a valid bounded start and end time.","HEYGEN_TRANSLATION_INPUT_INVALID");
   const body={video:{type:"url",url:video},output_languages:languages,mode,translate_audio_only:translateAudioOnly,
    enable_dynamic_duration:enableDynamicDuration,disable_music_track:removeBackgroundMusic,enable_speech_enhancement:enhanceSpeech,
    keep_the_same_format:keepSameFormat,
    ...(inputLanguage?{input_language:bounded(inputLanguage,"Input language",100)}:{}),
    ...(speakerCount?{speaker_num:speakerCount}:{}),
    ...(title?{title:bounded(title,"Translation title",160)}:{}),
    ...(brandGlossaryId?{brand_glossary_id:bounded(brandGlossaryId,"Brand glossary ID",160)}:{}),
    ...(startTime!==undefined?{start_time:startTime,end_time:endTime}:{})};
   const payload=await request("/v3/video-translations",{method:"POST",body,idempotencyKey});
   const data=responseData(payload,"translation create");
   const ids=normalizeIds({data},"video_translation_ids","translation");
   return Object.freeze({provider:"heygen",operation:"video.translate",status:"queued",translationIds:Object.freeze(ids),targetLanguages:Object.freeze(languages),requestHash:hash(body),createdAt:new Date(now()).toISOString()});
  },
  async getTranslation(translationId){
   if(!safeId(translationId))throw fail("HeyGen translation ID is invalid.","HEYGEN_TRANSLATION_ID_INVALID");
   const data=responseData(await request("/v3/video-translations/"+encodeURIComponent(translationId)),"translation detail");
   if(data.id!==undefined&&data.id!==translationId)throw fail("HeyGen returned a mismatched translation record.","HEYGEN_TRANSLATION_RESPONSE_INVALID");
   return Object.freeze({id:translationId,status:String(data.status||"unknown"),outputLanguage:data.output_language||data.language||null,
    videoUrl:typeof data.video_url==="string"?data.video_url:null,captionUrl:typeof data.caption_url==="string"?data.caption_url:null,
    failureCode:typeof data.failure_code==="string"?data.failure_code:null,rawStatus:data});
  },
  async createProofread({videoUrl,targetLanguages,title,mode="speed",brandGlossaryId,speakerCount,enableDynamicDuration=true,removeBackgroundMusic=false,enhanceSpeech=false,keepSameFormat=false,srtUrl,idempotencyKey}={}){
   const cfg=config(),video=sourceUrl(videoUrl,cfg.allowedHosts),languages=validateLanguages(targetLanguages,{tags:true});
   if(!["speed","precision"].includes(mode))throw fail("Proofread mode must be speed or precision.","HEYGEN_TRANSLATION_INPUT_INVALID");
   if(speakerCount!==undefined&&(!Number.isInteger(speakerCount)||speakerCount<1||speakerCount>20))throw fail("Speaker count must be between 1 and 20.","HEYGEN_TRANSLATION_INPUT_INVALID");
   const body={video:{type:"url",url:video},output_languages:languages,title:bounded(title||"Proofread translation","Proofread title",160),mode,
    enable_video_stretching:enableDynamicDuration,disable_music_track:removeBackgroundMusic,enable_speech_enhancement:enhanceSpeech,
    keep_the_same_format:keepSameFormat,
    ...(brandGlossaryId?{brand_glossary_id:bounded(brandGlossaryId,"Brand glossary ID",160)}:{}),
    ...(speakerCount?{speaker_num:speakerCount}:{}),
    ...(srtUrl?{srt:{type:"url",url:sourceUrl(srtUrl,cfg.allowedHosts)}}:{})};
   const payload=await request("/v3/video-translations/proofreads",{method:"POST",body,idempotencyKey});
   const data=responseData(payload,"proofread create");
   const id=data.proofread_id||data.id;
   if(!safeId(id))throw fail("HeyGen did not return a valid proofread session ID.","HEYGEN_TRANSLATION_RECEIPT_INVALID");
   return Object.freeze({provider:"heygen",operation:"video.translate.proofread",status:String(data.status||"processing"),proofreadId:id,requestHash:hash(body)});
  },
  async getProofread(proofreadId){
   if(!safeId(proofreadId))throw fail("HeyGen proofread ID is invalid.","HEYGEN_TRANSLATION_ID_INVALID");
   const data=responseData(await request("/v3/video-translations/proofreads/"+encodeURIComponent(proofreadId)),"proofread detail");
   return Object.freeze({proofreadId,status:String(data.status||"unknown"),rawStatus:data});
  },
  async getProofreadSrt(proofreadId){
   if(!safeId(proofreadId))throw fail("HeyGen proofread ID is invalid.","HEYGEN_TRANSLATION_ID_INVALID");
   const cfg=config();
   const data=responseData(await request("/v3/video-translations/proofreads/"+encodeURIComponent(proofreadId)+"/srt"),"proofread SRT");
   const editedSrtUrl=data.edited_srt_url??data.edited_url??data.editedSrtUrl??null;
   const originalSrtUrl=data.original_srt_url??data.original_url??data.originalSrtUrl??null;
   const validateOutputUrl=value=>{
    if(typeof value!=="string"||value.length>4096)return null;
    let parsed;try{parsed=new URL(value);}catch{return null;}
    return parsed.protocol==="https:"&&!parsed.username&&!parsed.password&&cfg.outputHosts.includes(parsed.hostname.toLowerCase())?parsed.href:null;
   };
   if(!cfg.outputHosts.length)throw fail("HeyGen proofread downloads require an explicit output-host allowlist.","HEYGEN_TRANSLATION_OUTPUT_HOSTS_REQUIRED");
   const edited=validateOutputUrl(editedSrtUrl),original=validateOutputUrl(originalSrtUrl);
   if(!edited&&!original)throw fail("HeyGen proofread response did not contain approved SRT download URLs.","HEYGEN_TRANSLATION_SRT_INVALID");
   return Object.freeze({proofreadId,editedSrtUrl:edited,originalSrtUrl:original});
  },
  async downloadProofreadSrt({url}={}){
   const cfg=config();if(!cfg.outputHosts.length)throw fail("HeyGen proofread downloads require an explicit output-host allowlist.","HEYGEN_TRANSLATION_OUTPUT_HOSTS_REQUIRED");
   const safeUrl=sourceUrl(url,cfg.outputHosts);
   const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),cfg.timeoutMs);
   try{
    let response;try{response=await fetchImpl(safeUrl,{method:"GET",headers:{accept:"text/plain, application/x-subrip"},signal:controller.signal,redirect:"error"});}
    catch(error){throw fail(error?.name==="AbortError"?"HeyGen output download timed out.":"HeyGen output download failed.",error?.name==="AbortError"?"HEYGEN_TRANSLATION_TIMEOUT":"HEYGEN_TRANSLATION_OUTPUT_UNAVAILABLE");}
    if(!response.ok)throw fail("HeyGen output download was rejected ("+response.status+").","HEYGEN_TRANSLATION_OUTPUT_REJECTED");
    const bytes=await readLimited(response,MAX_OUTPUT_BYTES,"proofread subtitle");
    if(!bytes.length)throw fail("HeyGen subtitle output is empty.","HEYGEN_TRANSLATION_OUTPUT_TOO_LARGE");
    const mediaType=String(response.headers.get("content-type")||"").split(";")[0].toLowerCase();
    if(!["text/plain","application/x-subrip","application/octet-stream"].includes(mediaType))
     throw fail("HeyGen subtitle content type is unsupported.","HEYGEN_TRANSLATION_OUTPUT_INVALID");
    return Object.freeze({buffer:bytes,mediaType,sha256:createHash("sha256").update(bytes).digest("hex")});
   }finally{clearTimeout(timer);}
  },
  async downloadTranslationCaption({url}={}){return this.downloadProofreadSrt({url});},
  async updateProofreadSrt({proofreadId,srtUrl,idempotencyKey}={}){
   if(!safeId(proofreadId))throw fail("HeyGen proofread ID is invalid.","HEYGEN_TRANSLATION_ID_INVALID");
   const cfg=config(),url=sourceUrl(srtUrl,cfg.allowedHosts);
   return Object.freeze(responseData(await request("/v3/video-translations/proofreads/"+encodeURIComponent(proofreadId)+"/srt",{method:"PUT",body:{srt:{type:"url",url}},idempotencyKey}),"proofread SRT update"));
  },
  async generateFromProofread({proofreadId,translateAudioOnly=false,idempotencyKey}={}){
   if(!safeId(proofreadId)||typeof translateAudioOnly!=="boolean")throw fail("Proofread generation request is invalid.","HEYGEN_TRANSLATION_INPUT_INVALID");
   const data=responseData(await request("/v3/video-translations/proofreads/"+encodeURIComponent(proofreadId)+"/generate",{method:"POST",body:{translate_audio_only:translateAudioOnly},idempotencyKey}),"proofread generation");
   const ids=normalizeIds({data},"video_translation_ids","translation");
   return Object.freeze({provider:"heygen",operation:"video.translate",status:"queued",proofreadId,translationIds:Object.freeze(ids),requestHash:hash({proofreadId,translateAudioOnly})});
  }
 });
}
