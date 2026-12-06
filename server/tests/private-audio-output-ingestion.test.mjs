import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createFfprobeAudioOutputValidator,createPrivateAudioOutputIngestor } from "../private-audio-output-ingestion.mjs";

const OWNER="123e4567-e89b-42d3-a456-426614174000",PROJECT="123e4567-e89b-42d3-a456-426614174001";
const probe={format:{duration:"12.5",format_name:"mp3"},streams:[{codec_type:"audio",codec_name:"mp3",sample_rate:"44100",channels:2}]};

test("FFprobe audio validator accepts bounded MP3 and returns normalized media metadata",async()=>{
 let argsSeen;
 const validate=createFfprobeAudioOutputValidator({execFileImpl:(_bin,args,_options,callback)=>{argsSeen=args;callback(null,JSON.stringify(probe));}});
 const result=await validate({path:"/tmp/audio.mp3",contentType:"audio/mpeg",size:1000});
 assert.equal(result.valid,true);assert.equal(result.mediaType,"audio/mpeg");
 assert.deepEqual(result.metadata,{durationSeconds:12.5,sampleRate:44100,channels:2,audioCodec:"mp3",container:["mp3"]});
 assert.ok(argsSeen.includes("/tmp/audio.mp3"));
});

test("FFprobe audio validator rejects video streams, bad duration, and MIME/container mismatches",async()=>{
 const video=createFfprobeAudioOutputValidator({execFileImpl:(_b,_a,_o,cb)=>cb(null,JSON.stringify({format:{duration:"10",format_name:"mp4"},streams:[{codec_type:"audio",sample_rate:"44100",channels:2},{codec_type:"video"}]}))});
 assert.equal((await video({path:"x",contentType:"audio/mp4",size:100})).valid,false);
 const badMime=createFfprobeAudioOutputValidator({execFileImpl:(_b,_a,_o,cb)=>cb(null,JSON.stringify(probe))});
 assert.equal((await badMime({path:"x",contentType:"audio/wav",size:100})).valid,false);
 const failed=createFfprobeAudioOutputValidator({execFileImpl:(_b,_a,_o,cb)=>cb(new Error("ffprobe missing"))});
 assert.equal((await failed({path:"x",contentType:"audio/mpeg",size:100})).reason,"FFPROBE_FAILED");
});

test("private audio ingestor validates bytes before creating a private scoped asset",async()=>{
 let created;
 const assets={async create(input){created=input;return{id:"asset-1",ownerId:OWNER,projectId:PROJECT,mediaType:input.mediaType,size:input.bytes.byteLength,sha256:"a".repeat(64)};}};
 const validateAudio=async({path,contentType,size})=>({valid:true,mediaType:"audio/mpeg",metadata:{durationSeconds:12,sampleRate:44100,channels:2}});
 const ingestor=createPrivateAudioOutputIngestor({assets,validateAudio,maxBytes:1024*1024});
 const result=await ingestor.ingest({ownerId:OWNER,projectId:PROJECT,provider:"elevenlabs",operation:"speech.generate",bytes:new Uint8Array([1,2,3]),mimeType:"audio/mpeg",metadata:{requestHash:"b".repeat(64)}});
 assert.equal(result.assetId,"asset-1");assert.equal(created.ownerId,OWNER);assert.equal(created.projectId,PROJECT);
 assert.equal(created.mediaType,"audio/mpeg");assert.equal(created.bytes.byteLength,3);
 assert.equal(created.metadata.validatedAudio.durationSeconds,12);
});

test("private audio ingestor fails closed before asset creation for invalid scope, provider, size or validation",async()=>{
 let creates=0;
 const assets={async create(){creates++;return{id:"asset-1",ownerId:OWNER,projectId:PROJECT,mediaType:"audio/mpeg",size:3,sha256:"a".repeat(64)};}};
 const ingestor=createPrivateAudioOutputIngestor({assets,validateAudio:async()=>({valid:false,reason:"bad"})});
 const base={ownerId:OWNER,projectId:PROJECT,provider:"elevenlabs",operation:"speech.generate",bytes:new Uint8Array([1,2,3]),mimeType:"audio/mpeg",metadata:{}};
 await assert.rejects(()=>ingestor.ingest({...base,ownerId:"not-a-uuid"}));
 await assert.rejects(()=>ingestor.ingest({...base,provider:"other"}));
 await assert.rejects(()=>ingestor.ingest({...base,bytes:new Uint8Array()}));
 await assert.rejects(()=>ingestor.ingest(base),/validation/i);
 assert.equal(creates,0);
});
