import test from "node:test";
import assert from "node:assert/strict";
import {createElevenLabsAudioGateway} from "../neon-workflow-elevenlabs-audio-adapter.mjs";

const env={ELEVENLABS_ENABLED:"true",ELEVENLABS_ALLOW_REMOTE:"true",ELEVENLABS_API_KEY:"test-secret"};
const projectId="proj_1234567890",languageId="lang_1234567890";
const mp3=Buffer.from([0x49,0x44,0x33,0x04,0,0,0,0,0,0]);

test("dubbing project status uses authenticated project endpoint and validates lifecycle state",async()=>{
 let seen;
 const gateway=createElevenLabsAudioGateway({env,fetchImpl:async(url,options)=>{seen={url:String(url),options};return Response.json({project_id:projectId,status:"ready",language_ids:[languageId]});}});
 const result=await gateway.getDubbingProject({projectId});
 assert.equal(result.status,"ready");assert.deepEqual(result.languageIds,[languageId]);
 assert.equal(seen.url,"https://api.elevenlabs.io/v1/dubbing/project/"+projectId);
 assert.equal(seen.options.method,"GET");assert.equal(seen.options.headers["xi-api-key"],"test-secret");
});

test("dubbing language status returns output references only to the server adapter",async()=>{
 const gateway=createElevenLabsAudioGateway({env,fetchImpl:async()=>Response.json({project_id:projectId,language_id:languageId,status:"completed",target_language:"es",revision:2,output_revision:2,outputs:{lossless_audio:"https://storage.googleapis.com/bucket/audio.wav?X-Goog-Signature=longsignedvalue",subtitles:"https://storage.googleapis.com/bucket/audio.vtt?X-Goog-Signature=longsignedvalue"}})});
 const result=await gateway.getDubbingLanguage({projectId,languageId});
 assert.equal(result.status,"completed");assert.equal(result.outputs.lossless_audio.includes("X-Goog-Signature"),true);
});

test("additional language target is a governed authenticated POST with a validated language receipt",async()=>{
 let seen;
 const gateway=createElevenLabsAudioGateway({env,fetchImpl:async(url,options)=>{seen={url:String(url),options};return Response.json({project_id:projectId,language_id:languageId,target_language:"fr",status:"queued"},{status:201});}});
 const result=await gateway.createDubbingLanguage({projectId,targetLanguage:"fr"});
 assert.equal(result.languageId,languageId);assert.equal(result.status,"queued");
 assert.equal(seen.url,"https://api.elevenlabs.io/v1/dubbing/project/"+projectId+"/language");
 assert.deepEqual(JSON.parse(seen.options.body),{target_language:"fr"});
});

test("signed dubbed audio downloads only from approved Google storage and validates bytes",async()=>{
 let seen;
 const gateway=createElevenLabsAudioGateway({env,fetchImpl:async(url,options)=>{seen={url:String(url),options};return new Response(mp3,{status:200,headers:{"content-type":"audio/mpeg","content-length":String(mp3.length)}});}});
 const result=await gateway.downloadDubbingOutput({url:"https://storage.googleapis.com/bucket/audio.mp3?X-Goog-Signature=longsignedvalue",kind:"audio"});
 assert.equal(result.mediaType,"audio/mpeg");assert.deepEqual(result.buffer,mp3);
 assert.equal(seen.options.redirect,"error");assert.equal(seen.options.headers?.["xi-api-key"],undefined);
});

test("signed dubbing output rejects non-allowlisted hosts and malformed subtitles",async()=>{
 let calls=0;
 const gateway=createElevenLabsAudioGateway({env,fetchImpl:async()=>{calls++;return new Response("bad",{status:200});}});
 await assert.rejects(()=>gateway.downloadDubbingOutput({url:"https://attacker.example/audio.wav?X-Goog-Signature=longsignedvalue"}),e=>e.code==="ELEVENLABS_OUTPUT_URL_REJECTED");
 await assert.rejects(()=>gateway.downloadDubbingOutput({url:"https://storage.googleapis.com/bucket/audio.vtt?X-Goog-Signature=longsignedvalue",kind:"subtitle"}),e=>e.code==="ELEVENLABS_SUBTITLE_INVALID");
 assert.equal(calls,1);
});

test("dubbing project subscribes only to bounded configured workspace webhook IDs",async()=>{
 let seen;
 const gateway=createElevenLabsAudioGateway({env:{...env,ELEVENLABS_DUBBING_WEBHOOK_IDS:"webhook_123,webhook_456"},fetchImpl:async(url,options)=>{seen=options;return Response.json({project_id:projectId,status:"queued",language_ids:[languageId]},{status:201});}});
 await gateway.createDubbing({buffer:mp3,filename:"source.mp3",mimeType:"audio/mpeg",targetLanguage:"es"});
 assert.deepEqual(seen.body.getAll("webhook_ids"),["webhook_123","webhook_456"]);
});

test("lossless dubbing FLAC output is signature-checked and retained as audio/flac",async()=>{
 const flac=Buffer.from([0x66,0x4c,0x61,0x43,0,0,0,0x22]);
 const gateway=createElevenLabsAudioGateway({env,fetchImpl:async()=>new Response(flac,{status:200,headers:{"content-type":"audio/flac"}})});
 const result=await gateway.downloadDubbingOutput({url:"https://storage.googleapis.com/bucket/output.flac?X-Goog-Signature=longsignedvalue",kind:"audio"});
 assert.equal(result.mediaType,"audio/flac");assert.equal(result.extension,"flac");
});

test("dubbing project creation bounds streamed chunked JSON receipts before parsing",async()=>{
 const payload=JSON.stringify({project_id:projectId,status:"queued",language_ids:[languageId]});
 const gateway=createElevenLabsAudioGateway({env,fetchImpl:async()=>new Response(new ReadableStream({
  start(controller){controller.enqueue(new TextEncoder().encode(payload));controller.close();}
 }),{status:201})});
 const result=await gateway.createDubbing({buffer:mp3,filename:"source.mp3",mimeType:"audio/mpeg",targetLanguage:"es"});
 assert.equal(result.projectId,projectId);
 await assert.rejects(()=>createElevenLabsAudioGateway({env,fetchImpl:async()=>new Response(new Uint8Array(1024*1024+1),{status:201})})
  .createDubbing({buffer:mp3,filename:"source.mp3",mimeType:"audio/mpeg",targetLanguage:"es"}),
  {code:"ELEVENLABS_RESPONSE_TOO_LARGE"});
});

test("additional language creation bounds chunked JSON and rejects malformed receipts",async()=>{
 const payload=JSON.stringify({project_id:projectId,language_id:languageId,target_language:"fr",status:"queued"});
 const gateway=createElevenLabsAudioGateway({env,fetchImpl:async()=>new Response(new ReadableStream({
  start(controller){controller.enqueue(new TextEncoder().encode(payload));controller.close();}
 }),{status:201})});
 const result=await gateway.createDubbingLanguage({projectId,targetLanguage:"fr"});
 assert.equal(result.languageId,languageId);
 const malformed=createElevenLabsAudioGateway({env,fetchImpl:async()=>new Response("{not-json",{status:201})});
 await assert.rejects(()=>malformed.createDubbingLanguage({projectId,targetLanguage:"fr"}),
  {code:"ELEVENLABS_RESPONSE_INVALID"});
});
