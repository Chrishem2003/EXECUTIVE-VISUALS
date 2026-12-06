import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtemp,rm,writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const AUDIO_TYPES=new Set(["audio/mpeg","audio/wav","audio/x-wav","audio/ogg","audio/mp4","application/octet-stream"]);
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const fail=(message,code)=>Object.assign(new Error(message),{code});

export function createFfprobeAudioOutputValidator({
 ffprobePath=process.env.FFPROBE_PATH||"ffprobe",execFileImpl=execFile,timeoutMs=15000,
 maxDurationSeconds=10800,maxChannels=8,minSampleRate=8000,maxSampleRate=192000
}={}){
 if(typeof ffprobePath!=="string"||!ffprobePath.trim()||typeof execFileImpl!=="function"||
   !Number.isInteger(timeoutMs)||timeoutMs<1000||timeoutMs>120000||
   !Number.isFinite(maxDurationSeconds)||maxDurationSeconds<=0||maxDurationSeconds>86400||
   !Number.isInteger(maxChannels)||maxChannels<1||maxChannels>32||
   !Number.isInteger(minSampleRate)||minSampleRate<4000||minSampleRate>192000||
   !Number.isInteger(maxSampleRate)||maxSampleRate<minSampleRate||maxSampleRate>384000){
  throw new Error("FFprobe audio validator configuration is invalid.");
 }
 return async function validateAudio({path,contentType,size}={}){
  if(typeof path!=="string"||!path||!Number.isSafeInteger(size)||size<1||!AUDIO_TYPES.has(contentType))return{valid:false,reason:"INPUT_INVALID"};
  const args=["-v","error","-show_entries","format=duration,format_name:stream=codec_type,codec_name,sample_rate,channels,duration","-of","json",path];
  let stdout;
  try{stdout=await new Promise((resolve,reject)=>execFileImpl(ffprobePath,args,{timeout:timeoutMs,maxBuffer:1024*1024,windowsHide:true},(error,output)=>error?reject(error):resolve(output)));}
  catch{return{valid:false,reason:"FFPROBE_FAILED"};}
  let probe;try{probe=JSON.parse(String(stdout));}catch{return{valid:false,reason:"FFPROBE_INVALID_JSON"};}
  const streams=Array.isArray(probe?.streams)?probe.streams:[];
  const audios=streams.filter(stream=>stream?.codec_type==="audio"),videos=streams.filter(stream=>stream?.codec_type==="video");
  const duration=Number(probe?.format?.duration),formats=String(probe?.format?.format_name||"").toLowerCase().split(",");
  if(audios.length!==1||videos.length>0||!Number.isFinite(duration)||duration<=0||duration>maxDurationSeconds)return{valid:false,reason:"STREAM_LAYOUT_OR_DURATION_INVALID"};
  const audio=audios[0],sampleRate=Number(audio.sample_rate),channels=Number(audio.channels);
  if(!Number.isInteger(sampleRate)||sampleRate<minSampleRate||sampleRate>maxSampleRate||!Number.isInteger(channels)||channels<1||channels>maxChannels)return{valid:false,reason:"AUDIO_STREAM_PARAMETERS_INVALID"};
  let mediaType;
  if(formats.includes("mp3"))mediaType="audio/mpeg";
  else if(formats.some(name=>["wav","wavpipe"].includes(name)))mediaType="audio/wav";
  else if(formats.includes("ogg"))mediaType="audio/ogg";
  else if(formats.some(name=>["mov","mp4","m4a","3gp"].includes(name)))mediaType="audio/mp4";
  else return{valid:false,reason:"AUDIO_CONTAINER_UNSUPPORTED"};
  if(contentType!=="application/octet-stream"&&
    ((contentType==="audio/mpeg"&&mediaType!=="audio/mpeg")||
     ((contentType==="audio/wav"||contentType==="audio/x-wav")&&mediaType!=="audio/wav")||
     (contentType==="audio/ogg"&&mediaType!=="audio/ogg")||
     (contentType==="audio/mp4"&&mediaType!=="audio/mp4")))return{valid:false,reason:"MIME_CONTAINER_MISMATCH"};
  return{valid:true,mediaType,metadata:{durationSeconds:duration,sampleRate,channels,audioCodec:String(audio.codec_name||"").slice(0,40),container:formats.slice(0,4)}};
 };
}

/** Ingests only validated audio bytes into the existing private asset boundary. */
export function createPrivateAudioOutputIngestor({
 assets,validateAudio,maxBytes=100*1024*1024,tempRoot=tmpdir()
}={}){
 if(!assets||typeof assets.create!=="function"||typeof validateAudio!=="function")throw new Error("Private audio ingestion requires the private asset repository and FFprobe validator.");
 if(!Number.isSafeInteger(maxBytes)||maxBytes<1024||maxBytes>512*1024*1024)throw new Error("Private audio ingestion size limit is invalid.");
 return Object.freeze({
  async ingest({ownerId,projectId,provider,operation,bytes,mimeType,metadata={}}={}){
   if(typeof ownerId!=="string"||!UUID.test(ownerId)||typeof projectId!=="string"||!UUID.test(projectId))throw fail("Audio output requires an authenticated owner and project UUID.","AUDIO_OUTPUT_SCOPE_INVALID");
   if(provider!=="elevenlabs"||!["speech.generate","sound_effect.generate","dubbing.complete"].includes(operation))throw fail("Audio output provider or operation is not allowed.","AUDIO_OUTPUT_OPERATION_INVALID");
   if(!(bytes instanceof Uint8Array)||bytes.byteLength<1||bytes.byteLength>maxBytes)throw fail("Audio output is empty or exceeds the private-ingestion size limit.","AUDIO_OUTPUT_SIZE_INVALID");
   if(!AUDIO_TYPES.has(mimeType)||!metadata||typeof metadata!=="object"||Array.isArray(metadata)||JSON.stringify(metadata).length>16000)throw fail("Audio output media type or metadata is invalid.","AUDIO_OUTPUT_METADATA_INVALID");
   const directory=await mkdtemp(join(tempRoot,"executive-visuals-audio-"));
   const extension=mimeType==="audio/wav"?"wav":mimeType==="audio/ogg"?"ogg":mimeType==="audio/mp4"?"m4a":"mp3";
   const path=join(directory,"output."+extension);
   try{
    await writeFile(path,bytes,{flag:"wx"});
    const validation=await validateAudio({path,contentType:mimeType,size:bytes.byteLength});
    if(validation?.valid!==true)throw fail("Generated audio failed private media validation ("+String(validation?.reason||"INVALID")+").","AUDIO_OUTPUT_VALIDATION_FAILED");
    const asset=await assets.create({
     ownerId,projectId,originalName:"elevenlabs-"+operation.replaceAll(".","-")+"-"+randomUUID()+"."+extension,
     mediaType:validation.mediaType,bytes,
     metadata:{...metadata,provider,operation,validatedAudio:validation.metadata}
    });
    if(!asset||typeof asset.id!=="string"||asset.ownerId!==ownerId||asset.projectId!==projectId)throw fail("Private audio asset repository returned an invalid asset receipt.","AUDIO_OUTPUT_PRIVATE_INGESTION_FAILED");
    return Object.freeze({assetId:asset.id,mediaType:asset.mediaType,size:asset.size,sha256:asset.sha256,metadata:validation.metadata});
   }finally{await rm(directory,{recursive:true,force:true});}
  }
 });
}
