import test from "node:test";
import assert from "node:assert/strict";
import { quoteProviderOperation, assertQuoteBinding } from "../provider-operation-pricing.mjs";
import { sanitizeSvg } from "../svg-artifact-sanitizer.mjs";
import { recommendCreativeModels } from "../creative-model-router.mjs";
import { createReplicateCloudVideoAdapter } from "../replicate-cloud-video-adapter.mjs";
import { createElevenLabsAudioAdapter } from "../elevenlabs-audio-adapter.mjs";
import { createHeyGenAvatarVideoAdapter } from "../heygen-avatar-video-adapter.mjs";
import { createGoogleVeoCloudVideoAdapter } from "../google-veo-cloud-video-adapter.mjs";

test("provider operation quote binds exact model, operation, unit and fresh pricing",()=>{
 const pricingRecords=[{provider:"elevenlabs",model:"eleven_multilingual_v2",operation:"speech.generate",currency:"USD",sourceUrl:"https://elevenlabs.io/pricing",version:"2026-11",observedAt:"2026-11-01T00:00:00Z",expiresAt:"2026-12-01T00:00:00Z",unit:"characters",amountPerUnit:0.00003,marginFloor:0.25}];
 const quote=quoteProviderOperation({provider:"elevenlabs",model:"eleven_multilingual_v2",operation:"speech.generate",quantity:1000,unit:"characters",pricingRecords,marginMarkup:0.3,now:new Date("2026-11-30T00:00:00Z")});
 assert.equal(quote.available,true);assert.equal(quote.providerCost,0.03);assert.equal(quote.customerAmount,0.039);
 assert.equal(quoteProviderOperation({provider:"elevenlabs",model:"eleven_multilingual_v2",operation:"speech.generate",quantity:1000,unit:"seconds",pricingRecords,marginMarkup:0.3,now:new Date("2026-11-30T00:00:00Z")}).available,false);
 assert.throws(()=>assertQuoteBinding({quote,requestHash:"a",approvedRequestHash:"b",approvedQuoteId:"q",reservationId:"r"}),{code:"PROVIDER_APPROVAL_REQUIRED"});
 assert.equal(assertQuoteBinding({quote,requestHash:"a",approvedRequestHash:"a",approvedQuoteId:"q",reservationId:"r",now:new Date("2026-11-30T00:00:00Z")}),true);
});

test("SVG sanitizer permits bounded local vectors and rejects active content",()=>{
 const safe=sanitizeSvg('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><path d="M0 0 L10 10" fill="#fff"/></svg>');
 assert.match(safe,/<path/);
 assert.throws(()=>sanitizeSvg('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'),{code:"SVG_ARTIFACT_REJECTED"});
 assert.throws(()=>sanitizeSvg('<svg xmlns="http://www.w3.org/2000/svg"><image href="https://evil.example/x.png"/></svg>'),{code:"SVG_ARTIFACT_REJECTED"});
 assert.throws(()=>sanitizeSvg('<svg xmlns="http://www.w3.org/2000/svg"><path onload="alert(1)" d="M0 0"/></svg>'),{code:"SVG_ARTIFACT_REJECTED"});
});

test("creative model router requires live capability, verified price and benchmark evidence",()=>{
 const providers=[{id:"p",enabled:true,availability:"ready",models:[{id:"m",availability:"ready",executionVerified:true,capabilities:{textToVideo:true},verifiedQuote:{available:true,amount:0.5,currency:"USD",expiresAt:"2026-12-01T00:00:00Z",pricingVersion:"r1"}}]}];
 const benchmarks=[{id:"b",provider:"p",model:"m",operation:"video.generate",observedAt:"2026-11-01T00:00:00Z",expiresAt:"2026-12-01T00:00:00Z",qualityScore:90,successRate:0.99,p95LatencyMs:10000}];
 const result=recommendCreativeModels({request:{operation:"video.generate",capabilities:["textToVideo"],maxProviderCost:1},providers,benchmarks,now:new Date("2026-11-30T00:00:00Z")});
 assert.equal(result.recommendations[0].model,"m");assert.equal(result.executionStarted,false);assert.equal(result.requiresHumanApproval,true);
});

test("Replicate adapter pins version, requires approval metadata and polls async predictions",async()=>{
 const calls=[];
 const adapter=createReplicateCloudVideoAdapter({
  model:"owner/video-model",version:"a".repeat(64),apiToken:"test-token",enabled:true,allowRemote:true,
  outputHosts:["replicate.delivery"],costPerSecond:"0.01",pricingVersion:"rate-1",
  ingestOutputs:async()=>({assetIds:["asset-1"]}),
  resolveActualCost:async()=>({actualAmount:0.02,currency:"USD"}),
  fetchImpl:async(url,init)=>{calls.push({url,init});if(init.method==="POST")return {ok:true,status:201,json:async()=>({id:"pred_123",status:"starting"})};return {ok:true,status:200,json:async()=>({id:"pred_123",status:"succeeded",output:{video:{url:"https://replicate.delivery/video.mp4"}},metrics:{predict_time:2}})};}
 });
 const submitted=await adapter.submit({provider:"replicate",model:"owner/video-model",approvedQuoteId:"q1",reservationId:"r1",input:{prompt:"test"}});
 assert.equal(submitted.taskId,"pred_123");
 const status=await adapter.getStatus("pred_123");
 assert.equal(status.status,"succeeded");assert.deepEqual(status.outputUrls,["https://replicate.delivery/video.mp4"]);
 assert.match(calls[0].init.body,/"version":"aaaaaaaa/);
});

test("ElevenLabs fails closed before voice lookup when disabled",async()=>{
 let calls=0;
 const adapter=createElevenLabsAudioAdapter({apiKey:"test",enabled:false,allowRemote:false,fetchImpl:async()=>{calls++;throw new Error("must not call");},
  authorizeAndReserve:async()=>({approved:true,quoteId:"q",reservationId:"r"}),settleActualCost:async()=>({settled:true}),releaseReservation:async()=>{},
  resolveVoice:async()=>{calls++;return {authorized:true,consentVerified:true,voiceId:"voice_1"};},ingestPrivateAudio:async()=>({assetId:"a"}),
  rateCard:{version:"r1",sourceUrl:"https://elevenlabs.io/pricing"}});
 await assert.rejects(()=>adapter.generateSpeech({text:"hello",voiceId:"voice_1"}),{code:"ELEVENLABS_DISABLED"});
 assert.equal(calls,0);
});

test("HeyGen v3 and direct Veo preflight are estimates, never billable receipts",async()=>{
 const heygen=createHeyGenAvatarVideoAdapter({apiKey:"test",enabled:true,allowRemote:true,outputHosts:["heygen.com"],fetchImpl:async()=>{throw new Error("no network");},
  ingestOutputs:async()=>({assetIds:["a"]}),authorizeAvatar:async()=>({authorized:true,consentVerified:true}),
  resolveActualCost:async()=>({available:true,estimatedUsd:0.4,currency:"USD",pricingVersion:"h1"})});
 const h=await heygen.preflight({provider:"heygen",model:"avatar-v3",providerInput:{durationSeconds:10}});
 assert.equal(h.billable,false);
 const veo=createGoogleVeoCloudVideoAdapter({projectId:"project-123",location:"us-central1",model:"veo-3.1-generate-001",enabled:true,allowRemote:true,
  getAccessToken:async()=>"token",resolveGcsOutputUrl:async()=> "https://storage.googleapis.com/bucket/video.mp4",resolveActualCost:async()=>({available:true,estimatedUsd:0.8,currency:"USD",pricingVersion:"v1"}),
  ingestOutputs:async()=>({assetIds:["v"]}),fetchImpl:async()=>{throw new Error("no network");},outputHosts:["storage.googleapis.com"]});
 const v=await veo.preflight({provider:"google-veo",model:"veo-3.1-generate-001",providerInput:{durationSeconds:8,resolution:"1080p",generateAudio:true}});
 assert.equal(v.billable,false);
});
