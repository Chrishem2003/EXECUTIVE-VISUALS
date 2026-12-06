import test from "node:test";
import assert from "node:assert/strict";
import { estimateVideoGenerationCost, estimateVideoProductionCost, parseVideoPricingCatalog } from "../video-cost-estimator.mjs";

const now=()=>new Date("2026-11-07T12:00:00.000Z");
const pricing=[{
 provider:"fal",model:"fal-ai/example-video",currency:"USD",
 sourceUrl:"https://fal.ai/pricing",observedAt:"2026-11-01T00:00:00.000Z",expiresAt:"2026-11-08T00:00:00.000Z",
 ratesPerSecond:{"720p":0.12,provider_default:0.1},minimumCharge:0.5,
 audioSurchargePerSecond:0.02,referenceImageFee:0.03,billingIncrementSeconds:2
}];
const request={provider:"fal",model:"fal-ai/example-video",durationSeconds:5,resolution:"720p",audioMode:"generated",referenceImageCount:2};

test("estimates exact model pricing with billing increments, audio, references and minimums",()=>{
 const quote=estimateVideoGenerationCost(request,pricing,{now});
 assert.equal(quote.available,true);
 assert.equal(quote.amount,0.9);
 assert.equal(quote.billableSeconds,6);
 assert.deepEqual(quote.breakdown,{video:0.72,audio:0.12,references:0.06,inputVideo:0,minimumApplied:0});
 assert.equal(quote.pricing.sourceUrl,"https://fal.ai/pricing");
 assert.equal(quote.estimated,true);
});

test("uses minimum charge when the computed amount is lower",()=>{
 const quote=estimateVideoGenerationCost({...request,durationSeconds:1,audioMode:"none",referenceImageCount:0},pricing,{now});
 assert.equal(quote.amount,0.5);
 assert.equal(quote.breakdown.minimumApplied,0.26);
});

test("never guesses pricing for an unknown provider/model or missing resolution rate",()=>{
 assert.equal(estimateVideoGenerationCost({...request,model:"another-model"},pricing,{now}).available,false);
 assert.equal(estimateVideoGenerationCost({...request,resolution:"1080p"},pricing,{now}).available,false);
 assert.equal(estimateVideoGenerationCost(request,[],{now}).available,false);
});

test("accepts explicitly priced Luma 360p and 540p draft tiers without resolution substitution",()=>{
 const luma=[{provider:"luma",model:"ray-3.2",currency:"USD",sourceUrl:"https://lumalabs.ai/pricing",
  observedAt:"2026-11-01T00:00:00.000Z",expiresAt:"2026-11-08T00:00:00.000Z",
  ratesPerSecond:{"360p":0.01,"540p":0.025,"720p":0.06}}];
 for(const [resolution,expected] of [["360p",0.05],["540p",0.125]]){
  const quote=estimateVideoGenerationCost({provider:"luma",model:"ray-3.2",durationSeconds:5,resolution,audioMode:"none",referenceImageCount:0},luma,{now});
  assert.equal(quote.available,true);
  assert.equal(quote.amount,expected);
 }
 assert.equal(estimateVideoGenerationCost({provider:"luma",model:"ray-3.2",durationSeconds:5,resolution:"1080p",audioMode:"none"},luma,{now}).available,false);
});
test("supports explicitly priced 1k, 2k and 4k provider tiers without resolution substitution",()=>{
 const highRes=[{...pricing[0],ratesPerSecond:{...pricing[0].ratesPerSecond,"1k":0.15,"2k":0.22,"4k":0.4}}];
 for(const [resolution,expected] of [["1k",0.9],["2k",1.32],["4k",2.4]]){
  const quote=estimateVideoGenerationCost({...request,resolution,durationSeconds:6,audioMode:"none",referenceImageCount:0},highRes,{now});
  assert.equal(quote.available,true);
  assert.equal(quote.amount,expected);
 }
 assert.equal(estimateVideoGenerationCost({...request,resolution:"4k"},pricing,{now}).available,false);
});

test("rejects expired or future-dated pricing schedules",()=>{
 const expired=[{...pricing[0],expiresAt:"2026-11-07T11:59:59.000Z"}];
 const future=[{...pricing[0],observedAt:"2026-11-07T12:00:01.000Z"}];
 assert.match(estimateVideoGenerationCost(request,expired,{now}).reason,/expired/);
 assert.match(estimateVideoGenerationCost(request,future,{now}).reason,/expired/);
});

test("rejects invalid requests and malformed pricing metadata",()=>{
 assert.equal(estimateVideoGenerationCost({...request,durationSeconds:181},pricing,{now}).available,false);
 assert.equal(estimateVideoGenerationCost({...request,referenceImageCount:13},pricing,{now}).available,false);
 const invalid=parseVideoPricingCatalog(JSON.stringify([{...pricing[0],sourceUrl:"http://insecure.test"}]));
 assert.equal(invalid.configured,false);
 assert.equal(invalid.rejectedCount,1);
});

test("parses only unique, bounded, source-attributed pricing records",()=>{
 const parsed=parseVideoPricingCatalog(JSON.stringify([...pricing,pricing[0]]));
 assert.equal(parsed.records.length,1);
 assert.equal(parsed.rejectedCount,1);
 assert.equal(parsed.configured,true);
 assert.equal(parseVideoPricingCatalog("not-json").configured,false);
 assert.equal(parseVideoPricingCatalog(JSON.stringify({})).configured,false);
});

test("aggregates a multi-shot production quote with itemized totals",()=>{
 const quote=estimateVideoProductionCost({shots:[
  {id:"opening",provider:"fal",model:"fal-ai/example-video",durationSeconds:5,resolution:"720p",audioMode:"generated",referenceImageCount:1},
  {id:"close",provider:"fal",model:"fal-ai/example-video",durationSeconds:3,resolution:"720p",audioMode:"none",referenceImageCount:0}
 ]},pricing,{now});
 assert.equal(quote.available,true);
 assert.equal(quote.shotCount,2);
 assert.equal(quote.totalDurationSeconds,8);
 assert.equal(quote.amount,1.37);
 assert.equal(quote.currency,"USD");
 assert.equal(quote.shots[0].shotId,"opening");
 assert.equal(quote.breakdown.video,1.2);
 assert.equal(quote.breakdown.audio,0.12);
 assert.equal(quote.breakdown.references,0.03);
 assert.equal(quote.breakdown.minimumApplied,0.02);
});

test("rejects duplicate shot IDs, too many shots and overlong production plans",()=>{
 const shot={id:"same",provider:"fal",model:"fal-ai/example-video",durationSeconds:90,resolution:"720p"};
 assert.match(estimateVideoProductionCost({shots:[shot,{...shot}]},pricing,{now}).reason,/unique/);
 assert.equal(estimateVideoProductionCost({shots:Array.from({length:13},(_,i)=>({...shot,id:"s"+i}))},pricing,{now}).available,false);
 assert.match(estimateVideoProductionCost({shots:[{...shot,id:"a",durationSeconds:91},{...shot,id:"b",durationSeconds:90}]},pricing,{now}).reason,/180 seconds/);
});

test("does not produce a total when any shot lacks a verified rate or currencies differ",()=>{
 const missing=estimateVideoProductionCost({shots:[
  {id:"a",provider:"fal",model:"fal-ai/example-video",durationSeconds:3,resolution:"720p"},
  {id:"b",provider:"fal",model:"fal-ai/example-video",durationSeconds:3,resolution:"1080p"}
 ]},pricing,{now});
 assert.equal(missing.available,false);
 assert.equal(missing.shotId,"b");
 const euro=[{...pricing[0],provider:"other",currency:"EUR"}];
 const mixed=estimateVideoProductionCost({shots:[
  {id:"a",provider:"fal",model:"fal-ai/example-video",durationSeconds:3,resolution:"720p"},
  {id:"b",provider:"other",model:"fal-ai/example-video",durationSeconds:3,resolution:"720p"}
 ]},[...pricing,...euro],{now});
 assert.match(mixed.reason,/different currencies/);
});


test("prices verified reference and source video seconds separately from output seconds",()=>{
 const runwayFlash=[{
  provider:"runway",model:"seedance2_5_flash",currency:"USD",
  sourceUrl:"https://dev.runwayml.com/endpoints/text_to_video?modelId=seedance2_5_flash",
  observedAt:"2026-12-06T00:00:00.000Z",expiresAt:"2026-12-13T00:00:00.000Z",
  ratesPerSecond:{"provider_default":0.20,"480p":0.13,"720p":0.20},
  inputVideoRatesPerSecond:{"provider_default":0.10,"480p":0.07,"720p":0.10},
  minimumCharge:0.52,billingIncrementSeconds:1
 }];
 const outputOnly=estimateVideoGenerationCost({
  provider:"runway",model:"seedance2_5_flash",durationSeconds:5,resolution:"720p",audioMode:"none"
 },runwayFlash,{now:()=>new Date("2026-12-06T12:00:00.000Z")});
 assert.equal(outputOnly.amount,1);
 assert.deepEqual(outputOnly.breakdown,{video:1,audio:0,references:0,inputVideo:0,minimumApplied:0});
 const withReference=estimateVideoGenerationCost({
  provider:"runway",model:"seedance2_5_flash",durationSeconds:5,resolution:"720p",audioMode:"none",referenceVideoSeconds:6
 },runwayFlash,{now:()=>new Date("2026-12-06T12:00:00.000Z")});
 assert.equal(withReference.amount,1.6);
 assert.equal(withReference.breakdown.inputVideo,0.6);
 const sourceEdit=estimateVideoGenerationCost({
  provider:"runway",model:"seedance2_5_flash",durationSeconds:8,resolution:"720p",audioMode:"generated",inputVideoSeconds:8
 },runwayFlash,{now:()=>new Date("2026-12-06T12:00:00.000Z")});
 assert.equal(sourceEdit.amount,2.4);
 assert.equal(sourceEdit.breakdown.inputVideo,0.8);
 const low=estimateVideoGenerationCost({
  provider:"runway",model:"seedance2_5_flash",durationSeconds:5,resolution:"480p",audioMode:"none"
 },runwayFlash,{now:()=>new Date("2026-12-06T12:00:00.000Z")});
 assert.equal(low.amount,0.65);
});

test("fails closed when input/reference video duration is present but no matching rate is configured",()=>{
 const noInputRate=[{...pricing[0],inputVideoRatesPerSecond:undefined}];
 const quote=estimateVideoGenerationCost({...request,inputVideoSeconds:4},noInputRate,{now});
 assert.equal(quote.available,false);
 assert.match(quote.reason,/input\/reference-video rate/);
});

test("rejects malformed input-video pricing rate maps",()=>{
 const parsed=parseVideoPricingCatalog(JSON.stringify([{
  ...pricing[0],inputVideoRatesPerSecond:{"720p":-0.1}
 }]));
 assert.equal(parsed.records.length,0);
 assert.equal(parsed.rejectedCount,1);
});
