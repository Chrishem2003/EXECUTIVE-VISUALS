import test from "node:test";
import assert from "node:assert/strict";
import {buildModelBenchmarkScorecard} from "../model-benchmark-scorecard.mjs";
const ratings={promptAdherence:4,visualQuality:5,motionQuality:4,temporalConsistency:4,controllability:5};
const makeAttempts=(count=20,overrides=()=>({}))=>Array.from({length:count},(_,i)=>({
 id:"attempt-"+i,caseId:"case-"+i,provider:"runway",model:"aleph2",status:"succeeded",
 latencyMs:1000+i*100,
 costEvidence:{amountUsd:0.25,source:"provider-usage-record",referenceId:"usage-"+i},
 humanReview:{approvedUsable:i!==19,reviewedBy:"reviewer-1",reviewedAt:"2026-12-04T10:00:00Z",rubricVersion:"v1",ratings},
 ...overrides(i)
}));
const build=(attempts=makeAttempts(),extra={})=>buildModelBenchmarkScorecard({
 benchmarkId:"ev-video-core",benchmarkVersion:"2026-12",taskCategory:"product-commercial",
 taskType:"image-to-video",provider:"runway",model:"aleph2",rubricVersion:"v1",attempts,...extra
});

test("builds evidence-backed scorecard with usable-output economics and latency percentiles",()=>{
 const result=build();
 assert.equal(result.sample.attemptCount,20);
 assert.equal(result.sample.usableCount,19);
 assert.equal(result.sample.usableRate,0.95);
 assert.equal(result.economics.totalVerifiedProviderCostUsd,5);
 assert.equal(result.economics.costPerUsableOutputUsd,roundForTest(5/19));
 assert.equal(result.latency.p50,1900);
 assert.equal(result.latency.p95,2800);
 assert.equal(result.quality.meanComposite,4.4);
 assert.equal(result.routingReadiness.eligible,true);
 assert.equal(result.routingReadiness.qualityObjectiveReady,true);
 assert.equal(result.routingReadiness.latencyObjectiveReady,true);
 assert.equal(result.sample.usableRateConfidence95.method,"wilson-score");
});
const roundForTest=value=>Number(value.toFixed(6));

test("keeps insufficient sample evidence out of model routing",()=>{
 const result=build(makeAttempts(19));
 assert.equal(result.routingReadiness.eligible,false);
 assert.ok(result.routingReadiness.reasons.includes("insufficient_sample_size"));
});

test("does not publish cost-per-usable when any provider cost evidence is missing",()=>{
 const attempts=makeAttempts(20).map((item,index)=>index===3?{...item,costEvidence:null}:item);
 const result=build(attempts);
 assert.equal(result.economics.costEvidenceComplete,false);
 assert.equal(result.economics.totalVerifiedProviderCostUsd,null);
 assert.equal(result.economics.costPerUsableOutputUsd,null);
 assert.equal(result.routingReadiness.eligible,false);
 assert.ok(result.routingReadiness.reasons.includes("incomplete_verified_cost_evidence"));
});

test("requires a versioned human review for every successful output",()=>{
 const attempts=makeAttempts(20).map((item,index)=>index===2?{...item,humanReview:null}:item);
 assert.throws(()=>build(attempts),error=>error.code==="MODEL_BENCHMARK_REVIEW_REQUIRED");
});

test("failed attempts remain in denominator and retain their measured provider cost",()=>{
 const attempts=makeAttempts(20).map((item,index)=>index===0?{...item,status:"failed",humanReview:undefined}:item);
 const result=build(attempts);
 assert.equal(result.sample.failedCount,1);
 assert.equal(result.sample.attemptCount,20);
 assert.equal(result.sample.usableCount,18);
 assert.equal(result.economics.totalVerifiedProviderCostUsd,5);
 assert.equal(result.economics.costPerUsableOutputUsd,roundForTest(5/18));
});

test("rejects mismatched models, duplicate IDs, invalid ratings and unsupported cost evidence",()=>{
 assert.throws(()=>build(makeAttempts(20).map((item,index)=>index===0?{...item,model:"other"}:item)));
 assert.throws(()=>build(makeAttempts(20).map((item,index)=>index===1?{...item,id:"attempt-0"}:item)));
 assert.throws(()=>build(makeAttempts(20).map((item,index)=>index===0?{...item,humanReview:{...item.humanReview,ratings:{...ratings,visualQuality:6}}}:item)));
 const estimatedOnly=build(makeAttempts(20).map(item=>({...item,costEvidence:{amountUsd:0.2,source:"estimate",referenceId:"estimate-1"}})),{minSampleSize:5});
 assert.equal(estimatedOnly.economics.costEvidenceComplete,false);
 assert.equal(estimatedOnly.routingReadiness.eligible,false);
});

test("supports actual settlement evidence without treating list-price estimates as spend",()=>{
 const result=build(makeAttempts(20).map((item,index)=>({...item,costEvidence:{amountUsd:0.1,source:"provider-settlement",referenceId:"invoice-line-"+index}})));
 assert.equal(result.economics.costBasis,"provider-settlement-or-usage-record");
 assert.equal(result.economics.totalVerifiedProviderCostUsd,2);
});
