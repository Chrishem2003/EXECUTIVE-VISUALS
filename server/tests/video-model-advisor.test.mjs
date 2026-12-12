import test from "node:test";
import assert from "node:assert/strict";
import { adviseVideoModels } from "../video-model-advisor.mjs";

const now=()=>new Date("2026-11-28T12:00:00.000Z");
const request={
 prompt:"A premium product reveal with controlled camera movement.",
 durationSeconds:8,aspectRatio:"16:9",resolution:"720p",audioMode:"none",
 referenceImageCount:0,rightsConfirmed:true
};
const runway={
 id:"video",provider:"runway",status:"ready",capabilities:["video.generate"],
 availableModels:[
  {id:"seedance2_5",label:"Seedance 2.5",available:true,executionVerified:true,minDurationSeconds:4,maxDurationSeconds:30,
   aspectRatios:["16:9","9:16"],resolutions:["720p","1080p"],audioModes:["none"],operations:["generate"]},
  {id:"kling_4",label:"Kling 4",available:true,executionVerified:true,minDurationSeconds:3,maxDurationSeconds:30,
   aspectRatios:["16:9","9:16"],resolutions:["720p"],audioModes:["none"],operations:["generate"]}
 ]
};
const fal={
 id:"video-fal",provider:"fal",model:"fal-ai/wan/v2.7/text-to-video",status:"ready",capabilities:["video.generate"],
 modelCapabilities:{minDurationSeconds:1,maxDurationSeconds:30,aspectRatios:["16:9"],resolutions:["720p"],referenceImages:false,audioModes:[]}
};
const luma={
 id:"video-luma",provider:"luma",model:"ray-3.2",status:"ready",capabilities:["video.generate"],
 modelCapabilities:{minDurationSeconds:5,maxDurationSeconds:10,aspectRatios:["16:9"],resolutions:["720p"],referenceImages:false,audioModes:["none"],durationsSeconds:[5,10],operations:["generate"]},
 availableModels:[{id:"ray-3.2",label:"Luma Ray 3.2",available:true,executionVerified:true,minDurationSeconds:5,maxDurationSeconds:10,
  aspectRatios:["16:9"],resolutions:["720p"],referenceImages:false,audioModes:["none"],durationsSeconds:[5,10],operations:["generate"]}]
};
const pricing=[
 {provider:"runway",model:"seedance2_5",currency:"USD",sourceUrl:"https://pricing.example.test/runway",observedAt:"2026-11-27T00:00:00Z",expiresAt:"2026-12-15T00:00:00Z",ratesPerSecond:{"720p":0.12}},
 {provider:"runway",model:"kling_4",currency:"USD",sourceUrl:"https://pricing.example.test/kling",observedAt:"2026-11-27T00:00:00Z",expiresAt:"2026-12-15T00:00:00Z",ratesPerSecond:{"720p":0.08}},
 {provider:"fal",model:"fal-ai/wan/v2.7/text-to-video",currency:"USD",sourceUrl:"https://pricing.example.test/fal",observedAt:"2026-11-27T00:00:00Z",expiresAt:"2026-12-15T00:00:00Z",ratesPerSecond:{"720p":0.1}}
];

test("ranks verified compatible models by current source-attributed cost without submitting jobs",()=>{
 const result=adviseVideoModels({request,providerCatalog:{providers:[runway,fal]},pricingCatalog:pricing,lumaUsdPerCredit:"0.003",now});
 assert.equal(result.status,"recommendations_available");
 assert.equal(result.recommendations.USD.provider,"runway");
 assert.equal(result.recommendations.USD.model,"kling_4");
 assert.equal(result.recommendations.USD.estimatedCost.amount,0.64);
 assert.equal(result.requestsSubmitted,false);
 assert.equal(result.providerCallsMade,0);
 assert.equal(result.disclaimer.includes("do not predict visual quality"),true);
});

test("keeps different currencies in separate rankings and applies budget only in its named currency",()=>{
 const eur=[{...pricing[0],currency:"EUR"}];
 const result=adviseVideoModels({request,providerCatalog:{providers:[runway]},pricingCatalog:eur,maxBudget:0.5,budgetCurrency:"EUR",now});
 assert.equal(result.status,"no_verified_option");
 assert.equal(result.candidates[0].status,"over_budget");
 assert.deepEqual(Object.keys(result.recommendations),[]);
});

test("excludes providers that are not ready and models without execution verification",()=>{
 const result=adviseVideoModels({request,providerCatalog:{providers:[
  {...runway,status:"remote_opt_in_required"},
  {...fal,availableModels:[{id:fal.model,available:true,executionVerified:false}]}
 ]},pricingCatalog:pricing,now});
 assert.equal(result.status,"no_verified_option");
 assert.equal(result.unavailableProviders[0].status,"remote_opt_in_required");
 assert.equal(result.candidates.length,0);
});

test("requires explicit rights confirmation and bounded valid request inputs",()=>{
 assert.throws(()=>adviseVideoModels({request:{...request,rightsConfirmed:false},providerCatalog:{providers:[]}}),e=>e.code==="VIDEO_MODEL_ADVISOR_INPUT_INVALID");
 assert.throws(()=>adviseVideoModels({request:{...request,durationSeconds:0},providerCatalog:{providers:[]}}),e=>e.code==="VIDEO_MODEL_ADVISOR_INPUT_INVALID");
 assert.throws(()=>adviseVideoModels({request,providerCatalog:{providers:[]},maxBudget:5}),e=>e.code==="VIDEO_MODEL_ADVISOR_BUDGET_INVALID");
});

test("does not recommend models when exact current pricing is absent or expired",()=>{
 const result=adviseVideoModels({request,providerCatalog:{providers:[runway]},pricingCatalog:[],now});
 assert.equal(result.status,"no_verified_option");
 assert.equal(result.candidates.every(item=>item.status==="pricing_unverified"),true);
 assert.equal(result.requestsSubmitted,false);
});
