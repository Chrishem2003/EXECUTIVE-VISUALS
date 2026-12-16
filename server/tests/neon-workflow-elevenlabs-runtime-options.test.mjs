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
 const storageBucket="private-audio-test-bucket";
 const optionsPromise=factory({storage:{
  bucket:storageBucket,
  upload:async(objectPath,buffer,mediaType)=>{calls.push(["upload",objectPath]);const sha256=createHash("sha256").update(buffer).digest("hex");return{bucket:storageBucket,path:objectPath,size:buffer.byteLength,sha256,contentType:mediaType};},
  createSignedUrl:async()=> "https://storage.test/signed",
  verifyObject:async(objectPath,{expectedSize,expectedSha256,contentType})=>({bucket:storageBucket,path:objectPath,size:expectedSize,sha256:expectedSha256,contentType}),
  remove:async()=>({removed:true}),
  ...storage
 },workflowAssets:{
  register:async input=>{calls.push(["register",input]);return{assetId:input.assetId};},
  get:async input=>assets[input.assetId]||null,
  ...assets
 },workflowExecutions:{getFinancialSettlementContext:async input=>{calls.push(["financial-context",input]);return financialContext;}},
 workflowDubbingRepository:{getDubbingFinancialEvidence:async input=>{
  calls.push(["dubbing-evidence",input]);
  return dubbingEvidence||{runId,nodeId:"dub-1",ownerId,projectId,reservationId:"77777777-7777-4777-8777-777777777777",
   provider:"elevenlabs",model:"dubbing_v2",currency:"USD",requestHash,reservedAmount:"3",reservationState:"reserved",
   quoteState:"reserved",approvalConsumedAt:"2026-12-07T00:00:00.000Z",pricingEvidence:financialContext.providerReservations[1].pricingEvidence};
 }},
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
 assert.equal(calls.filter(x=>x[0]==="register").length,1);
 const resolved=await options.resolveSourceAsset({assetId,ownerId,projectId});
 assert.deepEqual(resolved.buffer,bytes);
 assert.equal(resolved.durationSeconds,12);
 assert.equal(resolved.filename,"source.mp3");
});

test("settles free dubbing regeneration from provider-confirmed zero charged seconds",async()=>{
 const {optionsPromise}=makeRuntimeOptions();const options=await optionsPromise;
 const evidence=await options.resolveActualCost({ownerId,projectId,job:{id:jobId},run:{id:runId},node:{id:"regen-free"},
  task:{provider:"elevenlabs",runId,nodeId:"regen-free",jobId,ownerId,projectScopeId:projectId,reservationId:"77777777-7777-4777-8777-777777777777",maximumUsd:3,requestHash},
  providerTaskId:"dubbing-project-1:dubbing-language-1:regeneration:"+runId+":regen-free",provider:"elevenlabs",model:"dubbing_v2",operation:"dubbing.language.regenerate",
  providerReceipt:{projectId:"dubbing-project-1",languageId:"dubbing-language-1"},
  usage:{sourceAudioSeconds:60,billableAudioSeconds:0,targetLanguage:"es"}});
 assert.equal(evidence.amount,0);assert.equal(evidence.currency,"USD");
 assert.equal(evidence.providerTaskId,"dubbing-project-1:dubbing-language-1:regeneration:"+runId+":regen-free");
 assert.match(evidence.evidenceReference,/dubbing:regeneration:free/);
});

test("prices dubbing regeneration using provider-confirmed charged seconds rather than full source duration",async()=>{
 const {optionsPromise}=makeRuntimeOptions();const options=await optionsPromise;
 const evidence=await options.resolveActualCost({ownerId,projectId,job:{id:jobId},run:{id:runId},node:{id:"regen-paid"},
  task:{provider:"elevenlabs",runId,nodeId:"regen-paid",jobId,ownerId,projectScopeId:projectId,reservationId:"77777777-7777-4777-8777-777777777777",maximumUsd:3,requestHash},
  providerTaskId:"dubbing-project-1:dubbing-language-1:regeneration:"+runId+":regen-paid",provider:"elevenlabs",model:"dubbing_v2",operation:"dubbing.language.regenerate",
  providerReceipt:{projectId:"dubbing-project-1",languageId:"dubbing-language-1"},
  usage:{sourceAudioSeconds:60,billableAudioSeconds:12.5,targetLanguage:"es"}});
 assert.equal(evidence.amount,0.46);
 assert.equal(evidence.currency,"USD");
 assert.equal(evidence.usage.audioMinutes,0.208333);
});
