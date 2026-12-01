import { execFile } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const TYPES=Object.freeze({
 "audio/wav":{extension:"wav",formats:["wav"],codecs:["pcm_s16le","pcm_s24le","pcm_s32le","pcm_f32le","pcm_f64le","pcm_u8"]},
 "audio/x-wav":{extension:"wav",formats:["wav"],codecs:["pcm_s16le","pcm_s24le","pcm_s32le","pcm_f32le","pcm_f64le","pcm_u8"]},
 "audio/mpeg":{extension:"mp3",formats:["mp3"],codecs:["mp3"]},
 "audio/mp4":{extension:"m4a",formats:["mov","mp4","m4a"],codecs:["aac","alac","mp3"]},
 "audio/aac":{extension:"aac",formats:["aac"],codecs:["aac"]},
 "audio/ogg":{extension:"ogg",formats:["ogg"],codecs:["vorbis","opus","flac"]},
 "audio/flac":{extension:"flac",formats:["flac"],codecs:["flac"]}
});
const fail=(message,code="PRIVATE_AUDIO_OUTPUT_INVALID")=>Object.assign(new Error(message),{code});
const plain=value=>value!==null&&typeof value==="object"&&!Array.isArray(value);

function runProbe(execFileImpl,ffprobePath,path,timeoutMs){
 return new Promise((resolve,reject)=>{
  execFileImpl(ffprobePath,["-v","error","-show_entries","format=duration,format_name:stream=codec_type,codec_name,sample_rate,channels,duration","-of","json",path],
   {timeout:timeoutMs,maxBuffer:1024*1024,windowsHide:true},(error,stdout)=>error?reject(error):resolve(String(stdout)));
 });
}

/** Probe an actual audio container; filename and client MIME are not trusted as media evidence. */
export function createFfprobeAudioOutputValidator({
 ffprobePath=process.env.FFPROBE_PATH||"ffprobe",execFileImpl=execFile,
 timeoutMs=15000,maxDurationSeconds=10800,maxBytes=512*1024*1024
}={}){
 if(typeof ffprobePath!=="string"||!ffprobePath.trim()||typeof execFileImpl!=="function"||
  !Number.isInteger(timeoutMs)||timeoutMs<1000||timeoutMs>120000||
  !Number.isFinite(maxDurationSeconds)||maxDurationSeconds<=0||maxDurationSeconds>86400||
  !Number.isSafeInteger(maxBytes)||maxBytes<4||maxBytes>1024*1024*1024)
  throw new TypeError("Private audio FFprobe configuration is invalid.");
 return async function validate({path,contentType,size}={}){
  const type=TYPES[String(contentType||"").toLowerCase()];
  if(typeof path!=="string"||!path||!type||!Number.isSafeInteger(size)||size<4||size>maxBytes)
   return Object.freeze({valid:false,reason:"INPUT_INVALID"});
  let probe;
  try{probe=JSON.parse(await runProbe(execFileImpl,ffprobePath,path,timeoutMs));}
  catch{return Object.freeze({valid:false,reason:"FFPROBE_FAILED"});}
  const streams=Array.isArray(probe?.streams)?probe.streams:[];
  const audio=streams.filter(stream=>stream?.codec_type==="audio");
  const video=streams.filter(stream=>stream?.codec_type==="video");
  const duration=Number(probe?.format?.duration??audio[0]?.duration);
  const sampleRate=Number(audio[0]?.sample_rate),channels=Number(audio[0]?.channels);
  const codec=String(audio[0]?.codec_name||"").toLowerCase();
  const formats=String(probe?.format?.format_name||"").toLowerCase().split(",").map(x=>x.trim());
  if(audio.length!==1||video.length!==0||streams.length!==1||
   !Number.isFinite(duration)||duration<0.1||duration>maxDurationSeconds||
   !Number.isInteger(sampleRate)||sampleRate<8000||sampleRate>192000||
   !Number.isInteger(channels)||channels<1||channels>8||
   !type.codecs.includes(codec)||!type.formats.some(format=>formats.includes(format)))
   return Object.freeze({valid:false,reason:"AUDIO_STREAM_OR_CONTAINER_INVALID"});
  return Object.freeze({valid:true,durationSeconds:duration,sampleRate,channels,codec,container:formats[0]});
 };
}

/**
 * Validates provider output with FFprobe before it becomes a private asset.
 * Asset identity is deterministic for an owner/project/idempotency key, so a
 * worker retry can recover the same asset after upload or metadata persistence.
 */
export function createPrivateAudioOutputIngestor({
 assets,ffprobePath=process.env.FFPROBE_PATH||"ffprobe",execFileImpl=execFile,
 timeoutMs=15000,maxBytes=512*1024*1024,maxDurationSeconds=10800
}={}){
 if(typeof assets?.createIdempotent!=="function")throw new TypeError("Private audio ingestion requires idempotent cloud asset creation.");
 const validate=createFfprobeAudioOutputValidator({ffprobePath,execFileImpl,timeoutMs,maxBytes,maxDurationSeconds});
 return Object.freeze({
  async ingest({ownerId,projectId,bytes,mimeType,filename,idempotencyKey,metadata={},signal}={}){
   if(!UUID.test(String(ownerId||""))||!UUID.test(String(projectId||"")))throw fail("Private audio output requires canonical owner and project scope.","PRIVATE_AUDIO_SCOPE_REQUIRED");
   if(!(bytes instanceof Uint8Array)||bytes.byteLength<4||bytes.byteLength>maxBytes)throw fail("Private audio output is empty or exceeds the configured size limit.","PRIVATE_AUDIO_SIZE_INVALID");
   if(signal?.aborted)throw fail("Private audio ingestion was cancelled before media validation.","PRIVATE_AUDIO_INGESTION_ABORTED");
   const mime=String(mimeType||"").toLowerCase(),type=TYPES[mime];
   if(!type)throw fail("Private audio output media type is not supported.","PRIVATE_AUDIO_MIME_UNSUPPORTED");
   if(typeof filename!=="string"||filename.length<1||filename.length>180||filename.includes("/")||filename.includes("\\")||
    filename.toLowerCase().slice(filename.lastIndexOf(".")+1)!==type.extension)
    throw fail("Private audio filename extension does not match its media type.","PRIVATE_AUDIO_FILENAME_MISMATCH");
   if(typeof idempotencyKey!=="string"||!idempotencyKey.trim()||idempotencyKey.length>200)
    throw fail("Private audio output requires a bounded idempotency key.","PRIVATE_AUDIO_IDEMPOTENCY_REQUIRED");
   if(!plain(metadata)||Buffer.byteLength(JSON.stringify(metadata),"utf8")>8192)
    throw fail("Private audio metadata must be a JSON object no larger than 8 KiB.","PRIVATE_AUDIO_METADATA_INVALID");
   const directory=await mkdtemp(join(tmpdir(),"executive-visuals-audio-"));
   const path=join(directory,"output."+type.extension);
   try{
    await writeFile(path,bytes,{flag:"wx"});
    const probe=await validate({path,contentType:mime,size:bytes.byteLength});
    if(probe.valid!==true)throw fail("FFprobe rejected the provider audio output: "+probe.reason+".","PRIVATE_AUDIO_MEDIA_PROBE_FAILED");
    if(signal?.aborted)throw fail("Private audio ingestion was cancelled after media validation.","PRIVATE_AUDIO_INGESTION_ABORTED");
    const asset=await assets.createIdempotent({
     ownerId,projectId,originalName:filename,mediaType:mime,bytes,idempotencyKey,
     metadata:{...metadata,durationSeconds:probe.durationSeconds,audioProbe:{
      codec:probe.codec,container:probe.container,sampleRate:probe.sampleRate,channels:probe.channels
     }}
    });
    if(!asset||typeof asset.id!=="string"||asset.id!==asset.assetId&&asset.id.length===0)
     throw fail("Private asset registry did not return a stable asset identity.","PRIVATE_AUDIO_ASSET_REGISTRATION_FAILED");
    return Object.freeze({assetId:asset.id||asset.assetId,durationSeconds:probe.durationSeconds,
     mimeType:mime,mediaType:mime,size:bytes.byteLength,sha256:asset.sha256||null,
     audioProbe:probe,replayed:asset.metadata?.idempotencyKey===idempotencyKey});
   }finally{await rm(directory,{recursive:true,force:true});}
  }
 });
}
