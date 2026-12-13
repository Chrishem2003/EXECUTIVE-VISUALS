import test from "node:test";
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {createNeonWorkflowElevenLabsRuntimeOptionsFactory} from "../neon-workflow-elevenlabs-runtime-options.mjs";

const ownerId="11111111-1111-4111-8111-111111111111";
const projectId="22222222-2222-4222-8222-222222222222";
const jobId="33333333-3333-4333-8333-333333333333";
const runId="44444444-4444-4444-8444-444444444444";
const assetId="55555555-5555-4555-8555-555555555555";
const requestHash="a".repeat(64);
const fingerprint="b".repeat(64);

function rateCard(model,rates,billingUnit,version){
 return{provider:"elevenlabs",model,currency:"USD",version,billingUnit,sourceType:"admin_verified",
  verificationStatus:"admin_attested",sourceReference:"API rate card reviewed",sourceUrl:"https://elevenlabs.io/pricing/api",
  sourceCheckedAt:"2026-12-07T00:00:00.000Z",sourceFingerprint:fingerprint,effectiveFrom:"2026-01-01T00:00:00.000Z",
  effectiveTo:null,verifiedAt:"2026-12-07T00:00:00.000Z",sourceFreshnessMaxDays:365,rates};
}
const speechCard=rateCard("eleven_multilingual_v2",{characterBlockMinor:8},"character_block","speech-v1");
const dubbingCard=rateCard("dubbing_v2",{audioMinuteMinor:220},"minute","dubbing-v1");
function reservation(nodeId,model,amount,card){
 return{nodeId,provider:"elevenlabs",model,currency:"USD",reservedAmount:String(amount),reservationId:nodeId==="dub-1"?"77777777-7777-4777-8777-777777777777":null,requestHash,
  pricingEvidence:{sourceFingerprint:fingerprint,rateCardVersion:card.version,rateCardSnapshot:card}};
}
const financialContext={providerReservations:[
 reservation("speech-1","eleven_multilingual_v2",0.12,speechCard),
 reservation("dub-1","dubbing_v2",3,dubbingCard)
]};

function makeRuntimeOptions({fetchImpl=globalThis.fetch,assets={},storage={},dubbingEvidence=null}={}){
 const calls=[];
 const factory=createNeonWorkflowElevenLabsRuntimeOptionsFactory({
  env:{ELEVENLABS_ENABLED:"true",ELEVENLABS_ALLOW_REMOTE:"true",ELEVENLABS_API_KEY:"test-only-never-submitted"},
  fetchImpl
 });
 const optionsPromise=factory({storage:{
  bucket:"executive-visuals-media",
  upload:async(path,payload,contentType)=>{calls.push(["upload",path]);return{bucket:"executive-visuals-media",path,size:payload.length,sha256:createHash("sha256").update(payload).digest("hex"),contentType};},
  createSignedUrl:async()=> "https://storage.test/signed",
  verifyObject:async(path,expected)=>{calls.push(["verify",path,expected]);return{bucket:"executive-visuals-media",path,size:expected.expectedSize,sha256:expected.expectedSha256,contentType:expected.contentType};},
  remove:async path=>{calls.push(["remove",path]);return{removed:true};},
  ...storage
 },workflowAssets:{
  register:async input=>{calls.push(["register",input]);return{assetId:input.assetId};},
  get:async input=>assets[input.assetId]||null,
  ...assets
 },workflowExecutions:{getFinancialSettlementContext:async input=>{calls.push(["financial-context",input]);return financialContext;}},
 workflowDubbingRepository:{
  getDubbingFinancialEvidence:async input=>{
   calls.push(["dubbing-evidence",input]);
   return dubbingEvidence||{runId,nodeId:"dub-1",ownerId,projectId,reservationId:"77777777-7777-4777-8777-777777777777",
    provider:"elevenlabs",model:"dubbing_v2",currency:"USD",requestHash,reservedAmount:"3",reservationState:"reserved",
    quoteState:"reserved",approvalConsumedAt:"2026-12-07T00:00:00.000Z",pricingEvidence:financialContext.providerReservations[1].pricingEvidence};
  },
  registerTask:async input=>{calls.push(["register-dubbing",input]);return{recorded:true,taskId:"88888888-8888-4888-8888-888888888888",replayed:false};},
  getDubbingTaskByNode:async input=>{calls.push(["get-dubbing-node",input]);return{id:"88888888-8888-4888-8888-888888888888",reservationId:"77777777-7777-4777-8777-777777777777",
   provider:"elevenlabs",ownerId,projectScopeId:projectId,providerProjectId:"provider-project",providerLanguageId:"provider-language",
   requestHash,sourceAssetId:assetId,targetLanguage:"es",state:"submitted",maximumUsd:3,runId,nodeId:"dub-1",jobId};},
  getDubbingTask:async input=>{calls.push(["get-dubbing-task",input]);return{id:"88888888-8888-4888-8888-888888888888",reservationId:"77777777-7777-4777-8777-777777777777",
   provider:"elevenlabs",ownerId,projectScopeId:projectId,providerProjectId:"provider-project",providerLanguageId:"provider-language",
   requestHash,sourceAssetId:assetId,targetLanguage:"es",state:"submitted",maximumUsd:3,runId,nodeId:"dub-1",jobId};},
  claimDubbingCompletion:async input=>({claimed:true,claimToken:"99999999-9999-4999-8999-999999999999"}),
  renewDubbingLease:async()=>true,checkpointDubbingOutput:async()=>true,markDubbingState:async()=>true
 },
 workflowProviderOperationRepository:{
  beginOperation:async input=>{calls.push(["begin-operation",input]);return{operationId:"66666666-6666-4666-8666-666666666666",state:"new",replayed:false};},
  getOperation:async input=>{calls.push(["get-operation",input]);return{id:"66666666-6666-4666-8666-666666666666",...input};},
  markSubmitting:async input=>{calls.push(["mark-submitting",input]);return{recorded:true};},
  recordSubmission:async input=>{calls.push(["record-submission",input]);return{recorded:true};},
  completeOperation:async input=>{calls.push(["complete-operation",input]);return{settled:true};},
  markReconciliationRequired:async input=>{calls.push(["reconcile-operation",input]);return{recorded:true};}
 },
 authorizeJob:async()=>true});
 return{optionsPromise,calls};
}

test("runtime factory is disabled unless remote execution, provider enablement and a secret are all configured",()=>{
 assert.equal(createNeonWorkflowElevenLabsRuntimeOptionsFactory({env:{ELEVENLABS_ENABLED:"true",ELEVENLABS_ALLOW_REMOTE:"true"}}),null);
 assert.equal(createNeonWorkflowElevenLabsRuntimeOptionsFactory({env:{ELEVENLABS_ENABLED:"true",ELEVENLABS_ALLOW_REMOTE:"false",ELEVENLABS_API_KEY:"x"}}),null);
 assert.equal(createNeonWorkflowElevenLabsRuntimeOptionsFactory({env:{ELEVENLABS_ENABLED:"false",ELEVENLABS_ALLOW_REMOTE:"true",ELEVENLABS_API_KEY:"x"}}),null);
});

test("blocks asynchronous dubbing until signed webhook delivery is fully configured",async()=>{
 const {optionsPromise}=makeRuntimeOptions();const options=await optionsPromise;
 await assert.rejects(options.gateway.createDubbing({buffer:Buffer.from("source"),filename:"source.mp3",mimeType:"audio/mpeg",targetLanguage:"es"}),
  error=>error.code==="ELEVENLABS_DUBBING_WEBHOOK_CONFIGURATION_REQUIRED");
});

test("verifies estimates against the exact tenant/node reservation and source-fingerprinted rate-card snapshot",async()=>{
 const {optionsPromise}=makeRuntimeOptions();const options=await optionsPromise;
 const approved=await options.verifyEstimate({ownerId,projectId,job:{id:jobId},run:{id:runId},node:{id:"speech-1"},
  provider:"elevenlabs",model:"eleven_multilingual_v2",financialContext});
 assert.equal(approved.verified,true);
 assert.equal(approved.currency,"USD");
 assert.equal(approved.maximumUsd,0.12);
 assert.equal(approved.requestHash,requestHash);
 assert.equal(approved.rateCardSnapshot.version,"speech-v1");
 const rejected=await options.verifyEstimate({ownerId,projectId,job:{id:jobId},run:{id:runId},node:{id:"unknown"},
  provider:"elevenlabs",model:"eleven_multilingual_v2",financialContext});
 assert.equal(rejected,null);
});

test("prices speech actual usage from the immutable approved rate card and provider request identity",async()=>{
 const {optionsPromise}=makeRuntimeOptions();const options=await optionsPromise;
 const evidence=await options.resolveActualCost({ownerId,projectId,job:{id:jobId},run:{id:runId},node:{id:"speech-1"},
  provider:"elevenlabs",model:"eleven_multilingual_v2",operation:"speech",financialContext,
  providerTaskId:"request-tts-1",usage:{characterCount:1000}});
 assert.equal(evidence.amount,0.08);
 assert.equal(evidence.currency,"USD");
 assert.equal(evidence.providerTaskId,"request-tts-1");
 assert.equal(evidence.evidenceId,"request-tts-1");
 assert.match(evidence.evidenceReference,/speech-v1/);
});

test("resolves asynchronous dubbing cost from the task's persisted original reservation after worker restart",async()=>{
 const {optionsPromise,calls}=makeRuntimeOptions();const options=await optionsPromise;
 const evidence=await options.resolveActualCost({ownerId,projectId,job:{id:jobId},run:{id:runId},node:{id:"dub-1"},
  task:{provider:"elevenlabs",runId,nodeId:"dub-1",jobId,ownerId,projectScopeId:projectId,reservationId:"77777777-7777-4777-8777-777777777777",maximumUsd:3,requestHash},
  provider:"elevenlabs",model:"dubbing_v2",operation:"dubbing",
  providerReceipt:{projectId:"dubbing-project-1",languageId:"dubbing-language-1"},
  usage:{sourceAudioSeconds:60,targetLanguage:"es"}});
 assert.equal(evidence.amount,2.2);
 assert.equal(evidence.currency,"USD");
 assert.equal(evidence.providerTaskId,"dubbing-project-1:dubbing-language-1");
 assert.equal(calls.filter(x=>x[0]==="dubbing-evidence").length,1);
 assert.equal(calls.find(x=>x[0]==="dubbing-evidence")[1].reservationId,"77777777-7777-4777-8777-777777777777");
});

test("publishes audio only through the tenant-scoped private asset registry and verifies signed source downloads",async()=>{
 const bytes=Buffer.from("ID3private-audio"),sha256=createHash("sha256").update(bytes).digest("hex");
 const source={assetId,ownerId,projectId,objectPath:ownerId+"/"+projectId+"/"+assetId+"/source.mp3",
  originalName:"source.mp3",mediaType:"audio/mpeg",byteSize:bytes.length,sha256,metadata:{durationSeconds:12}};
 const fetchImpl=async()=>new Response(bytes,{status:200,headers:{"content-length":String(bytes.length),"content-type":"audio/mpeg"}});
 const {optionsPromise,calls}=makeRuntimeOptions({fetchImpl,assets:{[assetId]:source}});
 const options=await optionsPromise;
 const published=await options.publishAudioAsset({ownerId,projectId,jobId,runId,nodeId:"speech-1",buffer:bytes,
  mediaType:"audio/mpeg",extension:"mp3",metadata:{operation:"speech"}});
 assert.equal(published.mediaType,"audio/mpeg");
 assert.equal(published.byteSize,bytes.length);
 assert.equal(calls.filter(x=>x[0]==="upload").length,1);
 assert.equal(calls.filter(x=>x[0]==="verify").length,1);
 assert.equal(calls.filter(x=>x[0]==="register").length,1);
 assert.equal(calls.filter(x=>x[0]==="remove").length,0);
 const resolved=await options.resolveSourceAsset({assetId,ownerId,projectId});
 assert.deepEqual(resolved.buffer,bytes);
 assert.equal(resolved.durationSeconds,12);
 assert.equal(resolved.filename,"source.mp3");
});


test("ElevenLabs audio publication rejects mismatched upload receipts before readback and registration",async()=>{
 const bytes=Buffer.from("ID3private-audio"),sha256=createHash("sha256").update(bytes).digest("hex");
 const invalidReceipts=[
  {bucket:"production-media",path:"PATH",size:bytes.length,sha256,contentType:"audio/mpeg"},
  {bucket:"executive-visuals-media",path:"wrong/path",size:bytes.length,sha256,contentType:"audio/mpeg"},
  {bucket:"executive-visuals-media",path:"PATH",size:bytes.length+1,sha256,contentType:"audio/mpeg"},
  {bucket:"executive-visuals-media",path:"PATH",size:bytes.length,sha256:"f".repeat(64),contentType:"audio/mpeg"},
  {bucket:"executive-visuals-media",path:"PATH",size:bytes.length,sha256,contentType:"application/octet-stream"},
  true,null
 ];
 for(const invalid of invalidReceipts){
  const events=[];
  const {optionsPromise,calls}=makeRuntimeOptions({storage:{
   upload:async(path,payload,contentType)=>{events.push(["upload",path]);if(invalid===true||invalid===null)return invalid;return{...invalid,path:invalid.path==="PATH"?path:invalid.path};},
   verifyObject:async()=>{events.push(["verify"]);return{verified:true};},
   remove:async path=>{events.push(["remove",path]);return{removed:true};}
  }});
  const options=await optionsPromise;
  await assert.rejects(()=>options.publishAudioAsset({ownerId,projectId,jobId,runId,nodeId:"speech-1",
   buffer:bytes,mediaType:"audio/mpeg",extension:"mp3",metadata:{operation:"speech"}}),
   error=>error.code==="ELEVENLABS_PRIVATE_ASSET_REQUIRED");
  assert.equal(events.some(x=>x[0]==="verify"),false,"bad upload receipts must stop before readback");
  assert.equal(events.some(x=>x[0]==="remove"),true,"untrusted uploaded bytes must be cleaned up");
  assert.equal(calls.some(x=>x[0]==="register"),false,"unverified audio must never become a project asset");
 }
});

test("ElevenLabs audio publication rejects mismatched storage readback receipts before registration",async()=>{
 const bytes=Buffer.from("ID3private-audio"),sha256=createHash("sha256").update(bytes).digest("hex");
 const invalidReceipts=[
  {bucket:"production-media",path:"PATH",size:bytes.length,sha256,contentType:"audio/mpeg"},
  {bucket:"executive-visuals-media",path:"wrong/path",size:bytes.length,sha256,contentType:"audio/mpeg"},
  {bucket:"executive-visuals-media",path:"PATH",size:bytes.length+1,sha256,contentType:"audio/mpeg"},
  {bucket:"executive-visuals-media",path:"PATH",size:bytes.length,sha256:"f".repeat(64),contentType:"audio/mpeg"},
  {bucket:"executive-visuals-media",path:"PATH",size:bytes.length,sha256,contentType:"application/octet-stream"},
  true,null
 ];
 for(const invalid of invalidReceipts){
  const events=[];
  const {optionsPromise,calls}=makeRuntimeOptions({storage:{
   verifyObject:async(path)=>{events.push(["verify",path]);if(invalid===true||invalid===null)return invalid;return{...invalid,path:invalid.path==="PATH"?path:invalid.path};},
   remove:async path=>{events.push(["remove",path]);return{removed:true};}
  }});
  const options=await optionsPromise;
  await assert.rejects(()=>options.publishAudioAsset({ownerId,projectId,jobId,runId,nodeId:"speech-1",
   buffer:bytes,mediaType:"audio/mpeg",extension:"mp3",metadata:{operation:"speech"}}),
   error=>error.code==="ELEVENLABS_PRIVATE_ASSET_REQUIRED");
  assert.equal(events.some(x=>x[0]==="verify"),true);
  assert.equal(events.some(x=>x[0]==="remove"),true,"failed readback must trigger orphan cleanup");
  assert.equal(calls.some(x=>x[0]==="register"),false,"unverified audio must never become a project asset");
 }
});


test("runtime options persist ElevenLabs provider operations and task-bound dubbing lifecycle",async()=>{
 const {optionsPromise,calls}=makeRuntimeOptions();
 const options=await optionsPromise;
 const begun=await options.beginOperation({runId,jobId,ownerId,projectId,nodeId:"speech-1",provider:"elevenlabs",
  model:"eleven_multilingual_v2",operation:"speech",idempotencyKey:"workflow:"+runId+":speech-1",
  requestHash,maximumUsd:0.12,rateCardSnapshot:speechCard});
 assert.equal(begun.state,"new");
 const operationInput={runId,nodeId:"speech-1",ownerId,projectId,provider:"elevenlabs",operation:"speech",requestHash};
 assert.equal((await options.markSubmitting(operationInput)).recorded,true);
 assert.equal((await options.recordSubmission({...operationInput,providerRequestId:"provider-tts-1",usage:{characterCount:10}})).recorded,true);
 assert.equal((await options.settleOperation({...operationInput,assetId,mediaType:"audio/mpeg",usage:{characterCount:10},
  providerTaskId:"provider-tts-1",actualAmount:0.01,currency:"USD",evidenceId:"evidence-1",evidenceReference:"private://evidence/1"})).settled,true);
 assert.equal((await options.markReconciliationRequired({...operationInput,errorCode:"PROVIDER_TIMEOUT"})).recorded,true);
 const task=await options.recordDubbingTask({runId,jobId,nodeId:"dub-1",ownerId,projectId,sourceAssetId:assetId,
  sourceAudioSeconds:60,sourceLanguage:"en",providerProjectId:"provider-project",providerLanguageId:"provider-language",
  targetLanguage:"es",requestHash,maximumUsd:3,operation:"dubbing"});
 assert.equal(task.recorded,true);
 assert.equal(task.taskId,"88888888-8888-4888-8888-888888888888");
 assert.equal(task.reservationId,"77777777-7777-4777-8777-777777777777");
 assert.equal(typeof options.getExistingDubbingTask,"function");
 assert.equal(typeof options.dubbingLifecycleOptions.claimDubbingCompletion,"function");
 assert.equal(typeof options.dubbingLifecycleOptions.publishDubbingAudio,"function");
 assert.ok(calls.some(call=>call[0]==="begin-operation"));
 assert.ok(calls.some(call=>call[0]==="complete-operation"));
 assert.ok(calls.some(call=>call[0]==="register-dubbing"));
});
