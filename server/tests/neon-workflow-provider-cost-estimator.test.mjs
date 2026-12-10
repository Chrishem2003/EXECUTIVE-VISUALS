import test from "node:test";
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {createNeonWorkflowProviderCostEstimator,createNeonWorkflowProviderActualCostResolver} from "../neon-workflow-provider-cost-estimator.mjs";

const now=()=>new Date("2026-12-06T12:00:00.000Z");
const fingerprint=createHash("sha256").update("Runway Dev official Seedance 2.5 pricing page checked 2026-12-06: 480p 20 credits/sec, 720p 30 credits/sec, 1080p 68 credits/sec, 4K 110 credits/sec; video references 10, 15, 34, 57 credits/sec; minimum 80 credits; image/audio references free.").digest("hex");
const runwayCard={
 provider:"runway",model:"seedance2_5",currency:"USD",rateCardVersion:"2026-12-06.1",
 billingUnit:"video_second",videoSecondMinor:68,effectiveFrom:"2026-12-06T00:00:00.000Z",effectiveTo:null,
 sourceType:"provider_pricing",sourceReference:"Runway Dev official Seedance 2.5 API pricing checked 2026-12-06",
 sourceUrl:"https://dev.runwayml.com/learn/seedance-2-5-api",sourceCheckedAt:"2026-12-06T10:00:00.000Z",
 sourceFingerprint:fingerprint,verificationStatus:"source_linked",
 pricingDimensions:{referenceVideoSecondMinor:34,videoSecond480pMinor:20,videoSecond720pMinor:30,videoSecond1080pMinor:68,videoSecond4kMinor:110,referenceVideoSecond480pMinor:10,referenceVideoSecond720pMinor:15,referenceVideoSecond1080pMinor:34,referenceVideoSecond4kMinor:57,minGenerationMinor:80}
};
function fixture({card=runwayCard,description=null,clock=now,maxSourceAgeDays=30}={}){
 const calls=[];
 const estimator=createNeonWorkflowProviderCostEstimator({
  now:clock,maxSourceAgeDays,
  describeNode:async context=>description??({provider:"runway",model:"seedance2_5",currency:"USD",
   request:{model:"seedance2_5",duration:5,ratio:"1920:1080",prompt:"cinematic"},
   usage:{outputVideoSeconds:5,referenceVideoSeconds:5}}),
  resolveRateCard:async input=>{calls.push(input);return card;}
 });
 return{estimator,calls};
}

test("uses current source-linked rate cards and prices output plus reference video exactly",async()=>{
 const f=fixture();
 const result=await f.estimator({nodeId:"video"});
 assert.equal(result.estimatedAmount,"5.100000");
 assert.equal(result.pricingEvidence.totalMinor,510);
 assert.equal(result.pricingEvidence.subtotalMinor,510);
 assert.equal(result.pricingEvidence.minimumGenerationMinor,80);
 assert.equal(result.pricingEvidence.rateCardVersion,"2026-12-06.1");
 assert.equal(result.pricingEvidence.sourceFingerprint,fingerprint);
 assert.deepEqual(result.pricingEvidence.lines.map(line=>line.dimension),["outputVideoSeconds","referenceVideoSeconds"]);
 assert.deepEqual(f.calls,[{provider:"runway",model:"seedance2_5",currency:"USD",at:"2026-12-06T12:00:00.000Z"}]);
});

test("uses official resolution-specific Seedance 2.5 output and reference-video rates",async()=>{
 const cases=[
  ["854:480","1.500000",150],
  ["1280:720","2.250000",225],
  ["1920:1080","5.100000",510],
  ["3840:2160","8.350000",835]
 ];
 for(const [ratio,amount,totalMinor] of cases){
  const f=fixture({description:{provider:"runway",model:"seedance2_5",currency:"USD",
   request:{model:"seedance2_5",duration:5,ratio,prompt:"cinematic"},
   usage:{outputVideoSeconds:5,referenceVideoSeconds:5}}});
  const result=await f.estimator();
  assert.equal(result.estimatedAmount,amount,ratio);
  assert.equal(result.pricingEvidence.totalMinor,totalMinor,ratio);
 }
});
test("fails closed when a quality-specific rate card cannot determine the output resolution",async()=>{
 const f=fixture({description:{provider:"runway",model:"seedance2_5",currency:"USD",
  request:{model:"seedance2_5",duration:5,prompt:"cinematic"},
  usage:{outputVideoSeconds:5}}});
 await assert.rejects(f.estimator(),e=>e.code==="WORKFLOW_RATE_CARD_RESOLUTION_REQUIRED");
});
test("does not require a video resolution for non-video billable dimensions",async()=>{
 const card={...runwayCard,pricingDimensions:{...runwayCard.pricingDimensions,audioSecondMinor:4}};
 const f=fixture({card,description:{provider:"runway",model:"seedance2_5",currency:"USD",
  request:{model:"seedance2_5",prompt:"audio reference processing"},
  usage:{audioSeconds:5}}});
 const result=await f.estimator();
 assert.equal(result.estimatedAmount,"0.800000");
 assert.equal(result.pricingEvidence.lines[0].amountMinor,20);
 assert.equal(result.pricingEvidence.totalMinor,80);
});
test("applies a per-generation minimum when measured usage is below it",async()=>{
 const f=fixture({description:{provider:"runway",model:"seedance2_5",request:{model:"seedance2_5",ratio:"1920:1080"},usage:{outputVideoSeconds:1}}});
 const result=await f.estimator();
 assert.equal(result.estimatedAmount,"0.800000");
 assert.equal(result.pricingEvidence.subtotalMinor,68);
 assert.equal(result.pricingEvidence.totalMinor,80);
});

test("supports integer token and image rates without floating-point undercharging",async()=>{
 const card={...runwayCard,provider:"google",model:"image-model",billingUnit:"mixed",videoSecondMinor:null,
  inputPerMillionMinor:1,outputPerMillionMinor:2,imageUnitMinor:7,
  pricingDimensions:{minGenerationMinor:0}};
 const f=fixture({card,description:{provider:"google",model:"image-model",request:{model:"image-model"},usage:{inputTokens:1000001,outputTokens:1000001,imageCount:2}}});
 const result=await f.estimator();
 assert.equal(result.estimatedAmount,"0.190000");
 assert.equal(result.pricingEvidence.totalMinor,19);
});

test("rejects non-HTTPS source URLs even for admin-attested provider rate cards",async()=>{
 const invalid={...runwayCard,sourceType:"admin_verified",verificationStatus:"admin_attested",sourceUrl:"http://pricing.example.test/rates"};
 const f=fixture({card:invalid,clock:()=>new Date("2026-12-07T00:00:00.000Z")});
 await assert.rejects(()=>f.estimator({nodeId:"video"}),error=>error.code==="WORKFLOW_RATE_CARD_EVIDENCE_INVALID");
});

test("fails closed when rate card is missing, stale, not effective or scope-mismatched",async()=>{
 await assert.rejects(fixture({card:null}).estimator(),e=>e.code==="WORKFLOW_RATE_CARD_NOT_FOUND");
 await assert.rejects(fixture({card:{...runwayCard,sourceCheckedAt:"2026-10-01T00:00:00.000Z"}}).estimator(),e=>e.code==="WORKFLOW_RATE_CARD_SOURCE_STALE");
 await assert.rejects(fixture({card:{...runwayCard,effectiveFrom:"2026-12-07T00:00:00.000Z"}}).estimator(),e=>e.code==="WORKFLOW_RATE_CARD_NOT_EFFECTIVE");
 await assert.rejects(fixture({card:{...runwayCard,model:"another-model"}}).estimator(),e=>e.code==="WORKFLOW_RATE_CARD_SCOPE_MISMATCH");
});

test("rejects unsigned or mismatched pricing evidence and unsupported currencies",async()=>{
 await assert.rejects(fixture({card:{...runwayCard,sourceFingerprint:"bad"}}).estimator(),e=>e.code==="WORKFLOW_RATE_CARD_EVIDENCE_INVALID");
 await assert.rejects(fixture({card:{...runwayCard,verificationStatus:"admin_attested"}}).estimator(),e=>e.code==="WORKFLOW_RATE_CARD_EVIDENCE_INVALID");
 await assert.rejects(fixture({description:{provider:"runway",model:"seedance2_5",currency:"EUR",request:{model:"seedance2_5"},usage:{outputVideoSeconds:5}}}).estimator(),e=>e.code==="WORKFLOW_RATE_CARD_SCOPE_MISMATCH");
});

test("rejects missing billing dimensions, malformed usage and zero-cost quotes",async()=>{
 await assert.rejects(fixture({description:{provider:"runway",model:"seedance2_5",request:{model:"seedance2_5",ratio:"1920:1080"},usage:{audioSeconds:5}}}).estimator(),e=>e.code==="WORKFLOW_RATE_CARD_DIMENSION_MISSING");
 await assert.rejects(fixture({description:{provider:"runway",model:"seedance2_5",request:{model:"seedance2_5",ratio:"1920:1080"},usage:{outputVideoSeconds:-1}}}).estimator(),e=>e.code==="WORKFLOW_RATE_CARD_USAGE_INVALID");
 await assert.rejects(fixture({card:{...runwayCard,videoSecondMinor:0,pricingDimensions:{videoSecond1080pMinor:0,minGenerationMinor:0}},description:{provider:"runway",model:"seedance2_5",request:{model:"seedance2_5",ratio:"1920:1080"},usage:{outputVideoSeconds:1}}}).estimator(),e=>e.code==="WORKFLOW_RATE_CARD_COST_ZERO");
});

test("returns null for explicitly non-billable workflow nodes and never calls a provider",async()=>{
 const f=fixture({description:null});
 const estimator=createNeonWorkflowProviderCostEstimator({describeNode:async()=>null,resolveRateCard:async()=>{throw new Error("Must not resolve a card.");},now});
 assert.equal(await estimator({nodeId:"prompt"}),null);
 assert.equal(f.calls.length,0);
});

test("requires source freshness bounds and trusted resolver callbacks",()=>{
 assert.throws(()=>createNeonWorkflowProviderCostEstimator({}),/trusted workflow-node descriptor/);
 assert.throws(()=>createNeonWorkflowProviderCostEstimator({describeNode:async()=>null}),/rate-card resolver/);
 assert.throws(()=>createNeonWorkflowProviderCostEstimator({describeNode:async()=>null,resolveRateCard:async()=>null,maxSourceAgeDays:0}),/freshness/);
});


test("reconciles actual video usage against the exact approved rate-card snapshot after a restart",async()=>{
 const veoCard={...runwayCard,provider:"google-veo",model:"veo-3.1-generate-001",rateCardVersion:"veo-approved-v1",
  billingUnit:"video_second",videoSecondMinor:null,pricingDimensions:{videoSecond1080pMinor:15,minGenerationMinor:0}};
 const describeNode=async()=>({provider:"google-veo",model:"veo-3.1-generate-001",
  request:{resolution:"1080p",providerInput:{durationSeconds:8,sampleCount:2}},usage:{outputVideoSeconds:16}});
 const estimate=await createNeonWorkflowProviderCostEstimator({describeNode,resolveRateCard:async()=>veoCard,now})({nodeId:"veo-node"});
 const snapshot=estimate.pricingEvidence.rateCardSnapshot;
 assert.equal(snapshot.version,"veo-approved-v1");
 const resolveActualCost=createNeonWorkflowProviderActualCostResolver({now:()=>new Date("2026-12-20T00:00:00.000Z")});
 const actual=await resolveActualCost({mode:"actual",provider:"google-veo",model:"veo-3.1-generate-001",
  task:{usage:{durationSeconds:16,outputCount:2}},input:{providerInput:{resolution:"1080p",sampleCount:2}},providerTaskId:"projects/ev/operations/op-1",maxProviderCostUsd:3,rateCardSnapshot:snapshot});
 assert.equal(actual.amount,2.4);
 assert.equal(actual.currency,"USD");
 assert.equal(actual.pricingVersion,"veo-approved-v1");
 assert.match(actual.evidenceReference,/veo-approved-v1$/);
 await assert.rejects(()=>resolveActualCost({mode:"actual",provider:"google-veo",model:"veo-3.1-generate-001",
  task:{usage:{durationSeconds:16,outputCount:2}},input:{providerInput:{resolution:"1080p",sampleCount:2}},providerTaskId:"op-1",maxProviderCostUsd:1,rateCardSnapshot:snapshot}),
  error=>error.code==="WORKFLOW_PROVIDER_COST_EXCEEDS_RESERVATION");
 await assert.rejects(()=>resolveActualCost({mode:"actual",provider:"google-veo",model:"veo-3.1-generate-001",
  task:{usage:{durationSeconds:16,outputCount:2}},request:{resolution:"1080p"},providerTaskId:"op-1",maxProviderCostUsd:2}),
  error=>error.code==="WORKFLOW_RATE_CARD_SNAPSHOT_MISSING");
});


test("reconciles ElevenLabs speech, sound-effect and dubbing usage against each exact approved audio rate-card snapshot",async()=>{
 const audioCases=[
  {model:"eleven_multilingual_v2",billingUnit:"character_block",rates:{characterBlockMinor:8,minGenerationMinor:0},
   usage:{characterCount:1500},expected:"0.120000"},
  {model:"eleven_text_to_sound_v2",billingUnit:"minute",rates:{audioMinuteMinor:12,minGenerationMinor:0},
   usage:{audioMinutes:0.5},expected:"0.060000"},
  {model:"dubbing_v2",billingUnit:"minute",rates:{audioMinuteMinor:220,minGenerationMinor:0},
   usage:{audioMinutes:1.5},expected:"3.300000"}
 ];
 const resolveActualCost=createNeonWorkflowProviderActualCostResolver({now:()=>new Date("2026-12-20T00:00:00.000Z")});
 for(const item of audioCases){
  const fingerprint=createHash("sha256").update("ElevenLabs official API pricing checked 2026-12-06 "+item.model).digest("hex");
  const card={provider:"elevenlabs",model:item.model,currency:"USD",rateCardVersion:"elevenlabs-"+item.model+"-v1",
   billingUnit:item.billingUnit,effectiveFrom:"2026-12-06T00:00:00.000Z",effectiveTo:null,
   sourceType:"provider_pricing",sourceReference:"ElevenLabs official API pricing reviewed",
   sourceUrl:"https://elevenlabs.io/pricing/api",sourceCheckedAt:"2026-12-06T10:00:00.000Z",
   sourceFingerprint:fingerprint,verificationStatus:"source_linked",pricingDimensions:item.rates};
  const estimator=createNeonWorkflowProviderCostEstimator({
   describeNode:async()=>({provider:"elevenlabs",model:item.model,currency:"USD",
    request:{model:item.model,operation:item.model==="dubbing_v2"?"dubbing":item.model==="eleven_text_to_sound_v2"?"sound_effect":"speech"},
    usage:item.usage}),
   resolveRateCard:async()=>card,now
  });
  const quote=await estimator({nodeId:"audio-node"});
  assert.equal(quote.estimatedAmount,item.expected);
  const actual=await resolveActualCost({mode:"actual",provider:"elevenlabs",model:item.model,
   task:{usage:item.usage},input:{providerInput:{model:item.model}},providerTaskId:"elevenlabs-request-"+item.model,
   maxProviderCostUsd:Number(item.expected)+0.1,rateCardSnapshot:quote.pricingEvidence.rateCardSnapshot});
  assert.equal(actual.amount,Number(item.expected));
  assert.deepEqual(actual.usage,item.usage);
  assert.match(actual.evidenceReference,new RegExp(item.model+"-v1$"));
  await assert.rejects(()=>resolveActualCost({mode:"actual",provider:"elevenlabs",model:item.model,
   task:{usage:item.usage},input:{providerInput:{model:item.model}},providerTaskId:"elevenlabs-request-"+item.model,
   maxProviderCostUsd:0.01,rateCardSnapshot:quote.pricingEvidence.rateCardSnapshot}),
   error=>error.code==="WORKFLOW_PROVIDER_COST_EXCEEDS_RESERVATION");
 }
});

test("rejects actual provider receipts without a supported billable usage dimension",async()=>{
 const fingerprint=createHash("sha256").update("ElevenLabs official API pricing checked 2026-12-06 speech").digest("hex");
 const card={provider:"elevenlabs",model:"eleven_multilingual_v2",currency:"USD",version:"elevenlabs-speech-v1",
  billingUnit:"character_block",sourceType:"provider_pricing",verificationStatus:"source_linked",
  sourceReference:"ElevenLabs official API pricing reviewed",sourceUrl:"https://elevenlabs.io/pricing/api",
  sourceCheckedAt:"2026-12-06T10:00:00.000Z",sourceFingerprint:fingerprint,
  effectiveFrom:"2026-12-06T00:00:00.000Z",effectiveTo:null,pricingDimensions:{characterBlockMinor:8,minGenerationMinor:0}};
 const quote=await createNeonWorkflowProviderCostEstimator({
  describeNode:async()=>({provider:"elevenlabs",model:"eleven_multilingual_v2",request:{model:"eleven_multilingual_v2"},usage:{characterCount:1000}}),
  resolveRateCard:async()=>card,now
 })({nodeId:"speech"});
 const resolveActualCost=createNeonWorkflowProviderActualCostResolver({now});
 await assert.rejects(()=>resolveActualCost({mode:"actual",provider:"elevenlabs",model:"eleven_multilingual_v2",
  task:{usage:{requestId:"req-1"}},providerTaskId:"req-1",maxProviderCostUsd:1,
  rateCardSnapshot:quote.pricingEvidence.rateCardSnapshot}),error=>error.code==="WORKFLOW_RATE_CARD_USAGE_EMPTY");
});


test("quotes and reconciles internal FFmpeg timeline render seconds against the exact admin-attested snapshot",async()=>{
 const ffmpegCard={provider:"ffmpeg",model:"cloud-timeline-renderer",currency:"USD",rateCardVersion:"ffmpeg-internal-v1",
  billingUnit:"render_second",effectiveFrom:"2026-12-01T00:00:00.000Z",effectiveTo:null,
  sourceType:"admin_verified",sourceReference:"Owner-approved internal compute cost allocation",sourceUrl:"",
  sourceCheckedAt:"2026-12-08T10:00:00.000Z",sourceFingerprint:createHash("sha256").update("approved ffmpeg rate source").digest("hex"),
  verificationStatus:"admin_attested",pricingDimensions:{renderSecondMinor:2,minGenerationMinor:0}};
 const clock=()=>new Date("2026-12-08T12:00:00.000Z");
 const description={provider:"ffmpeg",model:"cloud-timeline-renderer",currency:"USD",
  request:{timelineId:"campaign-master",timelineRevision:7,estimatedRenderSeconds:12.5},usage:{renderSeconds:12.5}};
 const f=fixture({card:ffmpegCard,description,clock});
 const quote=await f.estimator({nodeId:"timeline-render"});
 assert.equal(quote.estimatedAmount,"0.250000");
 assert.equal(quote.pricingEvidence.totalMinor,25);
 assert.equal(quote.pricingEvidence.billingUnit,"render_second");
 const resolveActualCost=createNeonWorkflowProviderActualCostResolver({now:()=>new Date("2026-12-20T00:00:00.000Z")});
 const actual=await resolveActualCost({mode:"actual",provider:"ffmpeg",model:"cloud-timeline-renderer",
  task:{usage:{renderSeconds:10.5},taskId:"worker-job:timeline-render"},input:{providerInput:{}},
  providerTaskId:"worker-job:timeline-render",maxProviderCostUsd:0.25,
  rateCardSnapshot:quote.pricingEvidence.rateCardSnapshot});
 assert.equal(actual.amount,0.21);
 assert.equal(actual.currency,"USD");
 assert.equal(actual.pricingVersion,"ffmpeg-internal-v1");
 assert.match(actual.evidenceReference,/ffmpeg-internal-v1$/);
 await assert.rejects(()=>resolveActualCost({mode:"actual",provider:"ffmpeg",model:"cloud-timeline-renderer",
  task:{usage:{renderSeconds:20},taskId:"worker-job:timeline-render"},input:{providerInput:{}},
  providerTaskId:"worker-job:timeline-render",maxProviderCostUsd:0.25,
  rateCardSnapshot:quote.pricingEvidence.rateCardSnapshot}),error=>error.code==="WORKFLOW_PROVIDER_COST_EXCEEDS_RESERVATION");
});
