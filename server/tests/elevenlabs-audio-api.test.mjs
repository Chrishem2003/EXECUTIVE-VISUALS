import test from "node:test";
import assert from "node:assert/strict";
import { createElevenLabsAudioApi } from "../elevenlabs-audio-api.mjs";

const OWNER="123e4567-e89b-42d3-a456-426614174000",PROJECT="123e4567-e89b-42d3-a456-426614174001";
const CONSENT="123e4567-e89b-42d3-a456-426614174002";
function fixture({authorized=true,task=null}={}){
 const calls={speech:[],sfx:[],dubbing:[],status:[],complete:[],auth:[]};
 const adapter={
  async generateSpeech(input){calls.speech.push(input);return{assetId:"asset-speech",model:"eleven_multilingual_v2",usage:{inputCharacters:20},settlement:{settled:true}};},
  async generateSoundEffect(input){calls.sfx.push(input);return{assetId:"asset-sfx",model:"eleven_text_to_sound_v3",usage:{durationSeconds:4},settlement:{settled:true}};},
  async createDubbing(input){calls.dubbing.push(input);return{status:"queued",projectId:"provider-project-1",languages:["fr"]};},
  async getDubbingStatus(projectId,languageId){calls.status.push({projectId,languageId});return{status:"completed",outputs:{lossless_audio:"https://provider.example/private"}};},
  async completeDubbing(input){calls.complete.push(input);return{status:"completed",assetId:"asset-dubbed"};}
 };
 const api=createElevenLabsAudioApi({adapter,
  authorizeProject:async input=>{calls.auth.push(input);return authorized;},
  getDubbingTask:async()=>task===undefined?{ownerId:OWNER,projectId:PROJECT,id:"audio-row-1",providerProjectId:"provider-project-1",providerLanguageId:"language-1",state:"submitted"}:task,
  listDubbingTasks:async()=>[{ownerId:OWNER,projectId:PROJECT,id:"audio-row-1",providerProjectId:"provider-project-1",providerLanguageId:"language-1",reservationId:"secret-reservation",requestHash:"secret-hash",state:"submitted"}]
 });
 return{api,calls};
}
const json=body=>async()=>body;

test("speech API requires authentication, project scope and explicit voice consent, then returns only private asset identity",async()=>{
 const {api,calls}=fixture();
 const result=await api.handle({method:"POST",path:"/api/audio/speech",user:{id:OWNER},readJson:json({projectId:PROJECT,voiceConsentRef:CONSENT,text:"Hello",voiceId:"voice-1"})});
 assert.equal(result.status,201);assert.equal(result.body.assetId,"asset-speech");
 assert.equal(calls.speech[0].ownerId,OWNER);assert.equal(calls.speech[0].voiceConsentRef,CONSENT);
 assert.equal(JSON.stringify(result.body).includes("provider.example"),false);
 const missing=await api.handle({method:"POST",path:"/api/audio/speech",user:{id:OWNER},readJson:json({projectId:PROJECT,text:"Hello",voiceId:"voice-1"})});
 assert.equal(missing.status,400);assert.equal(calls.speech.length,1);
});

test("audio generation denies project write access before calling the provider",async()=>{
 const {api,calls}=fixture({authorized:false});
 const result=await api.handle({method:"POST",path:"/api/audio/sfx",user:{id:OWNER},readJson:json({projectId:PROJECT,prompt:"Soft whoosh",durationSeconds:4})});
 assert.equal(result.status,403);assert.equal(result.body.error.code,"PROJECT_PERMISSION_DENIED");
 assert.equal(calls.sfx.length,0);
});

test("SFX API scopes requests to the authenticated project and returns the private asset reference",async()=>{
 const {api,calls}=fixture();
 const result=await api.handle({method:"POST",path:"/api/audio/sfx",user:{id:OWNER},readJson:json({projectId:PROJECT,prompt:"Soft whoosh",durationSeconds:4})});
 assert.equal(result.status,201);assert.equal(result.body.assetId,"asset-sfx");
 assert.equal(calls.sfx[0].ownerId,OWNER);assert.equal(calls.sfx[0].projectId,PROJECT);
});

test("dubbing creation and list endpoints are project scoped and never expose reservation internals",async()=>{
 const {api,calls}=fixture();
 const created=await api.handle({method:"POST",path:"/api/audio/dubbing",user:{id:OWNER},readJson:json({projectId:PROJECT,sourceAssetId:"asset-1",targetLanguage:"fr"})});
 assert.equal(created.status,202);assert.equal(created.body.projectId,"provider-project-1");
 const listed=await api.handle({method:"GET",path:"/api/audio/dubbing",user:{id:OWNER},searchParams:new URLSearchParams("projectId="+PROJECT)});
 assert.equal(listed.status,200);assert.equal(listed.body.tasks.length,1);
 assert.equal("reservationId" in listed.body.tasks[0],false);assert.equal("requestHash" in listed.body.tasks[0],false);
 assert.equal(calls.dubbing[0].ownerId,OWNER);
});

test("dubbing status and completion require an owner-scoped durable task before provider access",async()=>{
 const {api,calls}=fixture();
 const prefix="/api/audio/dubbing/"+PROJECT+"/provider-project-1/language-1";
 const status=await api.handle({method:"GET",path:prefix,user:{id:OWNER}});
 assert.equal(status.status,200);assert.equal(status.body.status,"completed");
 assert.equal(JSON.stringify(status.body).includes("provider.example"),false);
 const complete=await api.handle({method:"POST",path:prefix+"/complete",user:{id:OWNER}});
 assert.equal(complete.status,200);assert.equal(complete.body.assetId,"asset-dubbed");
 assert.equal(calls.complete[0].projectScopeId,PROJECT);
 const missing=fixture({task:null});
 const missingResult=await missing.api.handle({method:"GET",path:prefix,user:{id:OWNER}});
 assert.equal(missingResult.status,404);assert.equal(missing.calls.status.length,0);
});

test("audio API returns safe provider errors without leaking raw provider payloads",async()=>{
 const adapter={async generateSoundEffect(){throw Object.assign(new Error("raw provider secret"),{code:"ELEVENLABS_SUBMISSION_UNKNOWN"});}};
 const api=createElevenLabsAudioApi({adapter,authorizeProject:async()=>true,getDubbingTask:async()=>null,listDubbingTasks:async()=>[]});
 const result=await api.handle({method:"POST",path:"/api/audio/sfx",user:{id:OWNER},readJson:json({projectId:PROJECT,prompt:"Whoosh",durationSeconds:3})});
 assert.equal(result.status,409);assert.equal(result.body.error.code,"ELEVENLABS_SUBMISSION_UNKNOWN");
 assert.equal(result.body.error.message.includes("raw provider secret"),false);
});

test("unmatched routes pass through and unauthenticated requests fail closed",async()=>{
 const {api}=fixture();
 assert.equal(await api.handle({method:"GET",path:"/api/other",user:{id:OWNER}}),null);
 const result=await api.handle({method:"GET",path:"/api/audio/dubbing",user:null});
 assert.equal(result.status,401);
});
