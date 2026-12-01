import test from "node:test";
import assert from "node:assert/strict";
import { access, readFile } from "node:fs/promises";
import { createFfprobeAudioOutputValidator, createPrivateAudioOutputIngestor } from "../private-audio-output-ingestion.mjs";

const ownerId="123e4567-e89b-42d3-a456-426614174000";
const projectId="223e4567-e89b-42d3-a456-426614174000";
const assetId="323e4567-e89b-42d3-a456-426614174000";
const bytes=new Uint8Array([0x52,0x49,0x46,0x46,1,2,3,4]);
const validProbe={format:{duration:"4.25",format_name:"wav"},streams:[{codec_type:"audio",codec_name:"pcm_s16le",sample_rate:"48000",channels:2}]};
function probeStub(payload=validProbe,seen=[]){
 return (command,args,options,callback)=>{
  seen.push({command,args,options,path:args.at(-1)});
  callback(null,JSON.stringify(payload));
 };
}

test("FFprobe audio validator accepts a real single-stream WAV with bounded media properties",async()=>{
 const validate=createFfprobeAudioOutputValidator({execFileImpl:probeStub()});
 const result=await validate({path:"/tmp/test.wav",contentType:"audio/wav",size:bytes.byteLength});
 assert.equal(result.valid,true);
 assert.equal(result.durationSeconds,4.25);
 assert.equal(result.sampleRate,48000);
 assert.equal(result.channels,2);
 assert.equal(result.codec,"pcm_s16le");
 assert.equal(result.container,"wav");
});

test("FFprobe audio validator rejects video streams, multiple audio streams, bad codecs and invalid duration",async()=>{
 for(const payload of [
  {...validProbe,streams:[...validProbe.streams,{codec_type:"video",codec_name:"h264"}]},
  {...validProbe,streams:[...validProbe.streams,{...validProbe.streams[0]}]},
  {...validProbe,streams:[{...validProbe.streams[0],codec_name:"aac"}]},
  {...validProbe,format:{...validProbe.format,duration:"0"}}
 ]){
  const validate=createFfprobeAudioOutputValidator({execFileImpl:probeStub(payload)});
  const result=await validate({path:"/tmp/test.wav",contentType:"audio/wav",size:bytes.byteLength});
  assert.equal(result.valid,false);
 }
});

test("private audio ingestion probes bytes before creating a deterministic private asset and persists measured metadata",async()=>{
 const calls=[],seen=[];
 const assets={async createIdempotent(input){calls.push(input);return{id:assetId,sha256:"a".repeat(64),replayed:false};}};
 const ingest=createPrivateAudioOutputIngestor({assets,execFileImpl:(command,args,options,callback)=>{
  seen.push(args.at(-1));
  readFile(args.at(-1)).then(file=>{assert.deepEqual(file,Buffer.from(bytes));callback(null,JSON.stringify(validProbe));},callback);
 }});
 const result=await ingest.ingest({
  ownerId,projectId,bytes,mimeType:"audio/wav",filename:"dub-fr.wav",
  idempotencyKey:"elevenlabs:dubbing:output:request-123",
  metadata:{provider:"elevenlabs",projectIdProvider:"provider-project-1",languageId:"provider-language-1",targetLanguage:"fr-FR",sourceAssetId:"private-source"}
 });
 assert.equal(result.assetId,assetId);
 assert.equal(result.durationSeconds,4.25);
 assert.equal(result.mediaType,"audio/wav");
 assert.equal(result.replayed,false);
 assert.equal(calls.length,1);
 assert.equal(calls[0].metadata.durationSeconds,4.25);
 assert.deepEqual(calls[0].metadata.audioProbe,{codec:"pcm_s16le",container:"wav",sampleRate:48000,channels:2});
 assert.equal(calls[0].idempotencyKey,"elevenlabs:dubbing:output:request-123");
 await assert.rejects(access(seen[0]));
});

test("private audio ingestion refuses MIME-extension mismatch and never registers unprobed media",async()=>{
 let registrations=0;
 const ingest=createPrivateAudioOutputIngestor({assets:{async createIdempotent(){registrations++;return{id:assetId};}},execFileImpl:probeStub()});
 await assert.rejects(ingest.ingest({ownerId,projectId,bytes,mimeType:"audio/wav",filename:"dub.mp3",idempotencyKey:"key-1",metadata:{}}),error=>error.code==="PRIVATE_AUDIO_FILENAME_MISMATCH");
 assert.equal(registrations,0);
});

test("private audio ingestion rejects video disguised as audio and cleans its temporary file",async()=>{
 let registrations=0,path;
 const videoProbe={format:{duration:"4.25",format_name:"mov,mp4,m4a"},streams:[{codec_type:"audio",codec_name:"aac",sample_rate:"48000",channels:2},{codec_type:"video",codec_name:"h264"}]};
 const ingest=createPrivateAudioOutputIngestor({assets:{async createIdempotent(){registrations++;return{id:assetId};}},execFileImpl:(command,args,options,callback)=>{path=args.at(-1);callback(null,JSON.stringify(videoProbe));}});
 await assert.rejects(ingest.ingest({ownerId,projectId,bytes,mimeType:"audio/wav",filename:"dub.wav",idempotencyKey:"key-2",metadata:{}}),error=>error.code==="PRIVATE_AUDIO_MEDIA_PROBE_FAILED");
 assert.equal(registrations,0);
 await assert.rejects(access(path));
});

test("private audio ingestion requires canonical project scope and a durable idempotency key",async()=>{
 const ingest=createPrivateAudioOutputIngestor({assets:{async createIdempotent(){return{id:assetId};}},execFileImpl:probeStub()});
 await assert.rejects(ingest.ingest({ownerId,projectId:"not-a-uuid",bytes,mimeType:"audio/wav",filename:"dub.wav",idempotencyKey:"key",metadata:{}}),error=>error.code==="PRIVATE_AUDIO_SCOPE_REQUIRED");
 await assert.rejects(ingest.ingest({ownerId,projectId,bytes,mimeType:"audio/wav",filename:"dub.wav",metadata:{}}),error=>error.code==="PRIVATE_AUDIO_IDEMPOTENCY_REQUIRED");
});
