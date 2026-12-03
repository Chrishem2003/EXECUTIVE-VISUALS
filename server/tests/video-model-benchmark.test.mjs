import test from "node:test";
import assert from "node:assert/strict";
import {validateVideoModelBenchmarkRecord,summarizeVideoModelBenchmarks} from "../video-model-benchmark.mjs";

const digest=char=>char.repeat(64);
const now=new Date("2026-12-04T12:00:00.000Z");
function records({count=5,model="model-a",qualityReview="reviewed_pass",measuredAt="2026-12-04T10:00:00.000Z",executionStatus="passed"}={}){
 return Array.from({length:count},(_,i)=>({
  provider:"runway",model,modelVersion:"model-sha-1",suiteId:"edit-suite",suiteVersion:"1.0.0",
  sampleId:"sample-"+i,fixtureId:"fixture-"+(i%3),sampleNumber:i+1,
  taskType:"video-edit",resolution:"720p",durationSeconds:8,
  requestSha256:digest("a"),fixtureSha256:digest("b"),outputSha256:digest("c"),costEvidenceId:"settlement-"+i,costEvidenceSha256:digest("e"),
  measuredAt,currency:"USD",executionStatus,latencyMs:1000+i*100,actualCostUsd:0.25+i*0.01,
  qualityReview,
  ...(qualityReview!=="pending"?{
   qualityReviewer:"reviewer-01",qualityReviewedAt:measuredAt,
   qualityReviewNotes:"Reviewed complete clip against the source prompt and reference frames.",
   reviewArtifactSha256:digest("d"),
   metrics:{visualQuality:90+i,promptAdherence:88+i,temporalConsistency:87+i,identityConsistency:86+i,artifactControl:89+i}
  }:{})
 }));
}

test("validates pinned, comparable video-edit benchmark sample metadata",()=>{
 assert.equal(validateVideoModelBenchmarkRecord(records()[0],{now}).valid,true);
 const invalid=validateVideoModelBenchmarkRecord({...records()[0],outputSha256:"bad",resolution:"1440p",actualCostUsd:-1},{now});
 assert.equal(invalid.valid,false);
 assert.ok(invalid.issues.some(issue=>issue.includes("outputSha256")));
 assert.ok(invalid.issues.some(issue=>issue.includes("resolution")));
 assert.ok(invalid.issues.some(issue=>issue.includes("actualCostUsd")));
});

test("summarizes five successful samples across three fixtures with measured P50/P95 and actual cost",()=>{
 const result=summarizeVideoModelBenchmarks(records(),{now});
 const summary=result.summaries[0];
 assert.equal(summary.latencyVerified,true);
 assert.equal(summary.qualityVerified,true);
 assert.equal(summary.sampleCount,5);
 assert.equal(summary.fixtureCount,3);
 assert.equal(summary.p50LatencyMs,1200);
 assert.equal(summary.p95LatencyMs,1400);
 assert.equal(summary.medianActualCostUsd,0.27);
 assert.equal(summary.qualityMetrics.visualQuality,92);
 assert.ok(summary.qualityScore>0);
});

test("does not confuse successful execution with reviewed visual quality",()=>{
 const result=summarizeVideoModelBenchmarks(records({qualityReview:"pending"}),{now});
 assert.equal(result.summaries[0].latencyVerified,true);
 assert.equal(result.summaries[0].qualityVerified,false);
 assert.equal(result.summaries[0].qualityScore,null);
});

test("requires enough independent samples and distinct fixtures",()=>{
 assert.equal(summarizeVideoModelBenchmarks(records({count:4}),{now}).summaries[0].latencyVerified,false);
 const sameFixture=records().map(record=>({...record,fixtureId:"one-fixture"}));
 assert.equal(summarizeVideoModelBenchmarks(sameFixture,{now}).summaries[0].latencyVerified,false);
});

test("rejects duplicate sample identifiers and reports invalid records",()=>{
 const duplicate=records();
 duplicate[4]={...duplicate[4],sampleId:duplicate[0].sampleId};
 const result=summarizeVideoModelBenchmarks(duplicate,{now});
 assert.equal(result.summaries[0].latencyVerified,false);
 assert.equal(result.summaries[0].duplicateSampleCount,1);
 const malformed=summarizeVideoModelBenchmarks([{...records()[0],latencyMs:0}],{now});
 assert.equal(malformed.invalidRecords.length,1);
 assert.equal(malformed.summaries.length,0);
});

test("stale or future-dated evidence cannot authorize routing",()=>{
 const stale=summarizeVideoModelBenchmarks(records({measuredAt:"2026-10-01T00:00:00.000Z"}),{now});
 assert.equal(stale.summaries[0].fresh,false);
 assert.equal(stale.summaries[0].latencyVerified,false);
 const future=summarizeVideoModelBenchmarks(records({measuredAt:"2026-12-05T00:00:00.000Z"}),{now});
 assert.equal(future.invalidRecords.length,5);
 assert.equal(future.summaries.length,0);
});

test("keeps different pinned model versions and benchmark suites in separate groups",()=>{
 const data=[...records(),...records({model:"model-a"}).map(record=>({...record,modelVersion:"model-sha-2"})),...records({model:"model-b"})];
 const result=summarizeVideoModelBenchmarks(data,{now});
 assert.equal(result.summaries.length,3);
 assert.ok(result.summaries.every(item=>item.sampleCount===5));
});

test("requires complete bounded human review evidence before computing a quality score",()=>{
 const broken=records().map(record=>({...record,metrics:{...record.metrics,identityConsistency:101}}));
 const result=summarizeVideoModelBenchmarks(broken,{now});
 assert.equal(result.invalidRecords.length,5);
 assert.equal(result.summaries.length,0);
});

test("does not compare or merge benchmark suites with different task resolution or duration",()=>{
 const base=records();
 const variants=base.map(record=>({...record,resolution:"1080p"}));
 const other=base.map(record=>({...record,durationSeconds:10}));
 const result=summarizeVideoModelBenchmarks([...base,...variants,...other],{now});
 assert.equal(result.summaries.length,3);
 assert.ok(result.summaries.every(item=>item.sampleCount===5));
});

test("rejects invalid benchmark policy settings",()=>{
 assert.throws(()=>summarizeVideoModelBenchmarks(records(),{now,minSamples:2}),e=>e.code==="VIDEO_MODEL_BENCHMARK_INVALID");
 assert.throws(()=>summarizeVideoModelBenchmarks(records(),{now,minFixtures:8}),e=>e.code==="VIDEO_MODEL_BENCHMARK_INVALID");
});
