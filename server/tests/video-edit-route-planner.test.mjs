import test from "node:test";
import assert from "node:assert/strict";
import { planVideoEditRoutes } from "../video-edit-route-planner.mjs";
import { getVideoProviderModel } from "../video-provider-registry.mjs";

test("planner ranks only registry-backed edit models with supported local prices",()=>{
 const plan=planVideoEditRoutes({sourceDurationSeconds:8,resolution:"720p",pricingDate:"2026-12-03"});
 assert.equal(plan.planningOnly,true);
 assert.equal(plan.summary.executionAllowed,false);
 assert.equal(plan.summary.providerRequestsSubmitted,false);
 assert.equal(plan.summary.creditsReserved,false);
 assert.ok(plan.routes.length>=2);
 assert.deepEqual(plan.routes.map(x=>x.estimatedProviderCostUsd),[...plan.routes.map(x=>x.estimatedProviderCostUsd)].sort((a,b)=>a-b));
 assert.ok(plan.routes.every(x=>x.billable===false&&x.settlementEligible===false&&x.executionAllowed===false));
 assert.ok(plan.routes.every(x=>x.providerAvailability==="disabled"||x.modelAvailability==="disabled"));
 assert.ok(plan.routes.some(x=>x.model==="aleph2"));
 assert.ok(plan.routes.some(x=>x.model==="seedance2_5"));
});

test("planner never recommends an unimplemented adapter or an unpriced provider operation",()=>{
 const plan=planVideoEditRoutes({sourceDurationSeconds:8,resolution:"720p",pricingDate:"2026-12-03"});
 assert.ok(!plan.routes.some(x=>x.model==="gemini_omni_flash_1.2"));
 assert.ok(plan.excluded.some(x=>x.model==="gemini_omni_flash_1.2"&&/adapter/.test(x.reason)));
});

test("planner respects the customer's maximum estimate without silently exceeding it",()=>{
 const plan=planVideoEditRoutes({sourceDurationSeconds:8,resolution:"720p",maxEstimatedUsd:0.01,pricingDate:"2026-12-03"});
 assert.equal(plan.selectedRoute,null);
 assert.equal(plan.summary.withinBudget,0);
});

test("planner validates duration, references, resolution and operation inputs",()=>{
 assert.throws(()=>planVideoEditRoutes({sourceDurationSeconds:0}),e=>e.code==="VIDEO_EDIT_ROUTE_INPUT_INVALID");
 assert.throws(()=>planVideoEditRoutes({sourceDurationSeconds:8,referenceImageCount:31}),e=>e.code==="VIDEO_EDIT_ROUTE_INPUT_INVALID");
 assert.throws(()=>planVideoEditRoutes({sourceDurationSeconds:8,operation:"delete-account"}),e=>e.code==="VIDEO_EDIT_ROUTE_INPUT_INVALID");
});

test("cost routing honors exact allowlists and explicit denylists",()=>{
 const allow=planVideoEditRoutes({sourceDurationSeconds:8,allowedRoutes:["runway/aleph2"],pricingDate:"2026-12-03"});
 assert.ok(allow.routes.length>0);
 assert.ok(allow.routes.every(route=>route.provider+"/"+route.model==="runway/aleph2"));
 assert.equal(allow.request.allowedRoutes[0],"runway/aleph2");
 assert.ok(allow.excluded.some(route=>route.reasonCode==="not_allowlisted"));
 const denied=planVideoEditRoutes({sourceDurationSeconds:8,deniedRoutes:["runway/aleph2"],pricingDate:"2026-12-03"});
 assert.ok(!denied.routes.some(route=>route.provider==="runway"&&route.model==="aleph2"));
 assert.ok(denied.excluded.some(route=>route.provider==="runway"&&route.model==="aleph2"&&route.reasonCode==="route_denied"));
});

test("routing decision explains selected candidates and hard cost-cap failures without execution",()=>{
 const selected=planVideoEditRoutes({sourceDurationSeconds:8,pricingDate:"2026-12-03"});
 assert.equal(selected.routeDecision.dryRun,true);
 assert.equal(selected.routeDecision.optimizeFor,"cost");
 assert.equal(selected.routeDecision.status,"candidate-selected-provider-disabled");
 assert.equal(selected.routeDecision.reasonCode,"lowest_cost_but_provider_disabled");
 assert.equal(selected.routeDecision.executionAllowed,false);
 assert.equal(selected.routeDecision.providerRequestsSubmitted,false);
 assert.equal(selected.routeDecision.creditsReserved,false);
 const capped=planVideoEditRoutes({sourceDurationSeconds:8,maxEstimatedUsd:0.01,pricingDate:"2026-12-03"});
 assert.equal(capped.routeDecision.status,"no-eligible-route");
 assert.equal(capped.routeDecision.reasonCode,"price_cap_exceeded");
 assert.equal(capped.selectedRoute,null);
});

test("routing rejects malformed or contradictory policies and unsupported objectives",()=>{
 assert.throws(()=>planVideoEditRoutes({sourceDurationSeconds:8,allowedRoutes:["runway"],pricingDate:"2026-12-03"}),e=>e.code==="VIDEO_EDIT_ROUTE_INPUT_INVALID");
 assert.throws(()=>planVideoEditRoutes({sourceDurationSeconds:8,deniedRoutes:["runway/aleph2","runway/aleph2"],pricingDate:"2026-12-03"}),e=>e.code==="VIDEO_EDIT_ROUTE_INPUT_INVALID");
 assert.throws(()=>planVideoEditRoutes({sourceDurationSeconds:8,optimizeFor:"magic",pricingDate:"2026-12-03"}),e=>e.code==="VIDEO_EDIT_ROUTE_OBJECTIVE_UNAVAILABLE");
});

test("registry model capability metadata remains authoritative",()=>{
 const aleph=getVideoProviderModel("runway","aleph2");
 assert.equal(aleph.capabilities.videoEdit,true);
 assert.equal(aleph.executionAdapter,"runway-cloud-worker");
 const omni=getVideoProviderModel("runway","gemini_omni_flash_1.2");
 assert.equal(omni.executionAdapter,"not_implemented");
});

const digest=char=>char.repeat(64);
function benchmarkProviders(){
 return ["aleph2","seedance2_5"].map(id=>{
  const model=getVideoProviderModel("runway",id);
  return {id:"runway",name:"Runway",availability:"disabled",models:[{
   ...model,constraints:{...(model.constraints||{}),benchmarkVersion:"pinned-"+id}
  }]};
 });
}
function benchmarkRecords({alephQuality=80,seedanceQuality=95,alephLatency=5000,seedanceLatency=2500,reviewed=true,measuredAt=new Date().toISOString()}={}){
 const rows=[];
 for(const [model,quality,latency] of [["aleph2",alephQuality,alephLatency],["seedance2_5",seedanceQuality,seedanceLatency]]){
  for(let i=1;i<=5;i++)rows.push({
   provider:"runway",model,modelVersion:"pinned-"+model,suiteId:"edit-suite-v1",suiteVersion:"1.0.0",
   sampleId:model+"-sample-"+i,fixtureId:"fixture-"+((i-1)%3+1),sampleNumber:i,
   taskType:"video-edit",resolution:"720p",durationSeconds:8,
   requestSha256:digest("a"),fixtureSha256:digest("b"),outputSha256:digest("c"),costEvidenceId:model+"-settlement-"+i,costEvidenceSha256:digest("e"),
   measuredAt,currency:"USD",executionStatus:"passed",latencyMs:latency+i*10,actualCostUsd:0.5,
   qualityReview:reviewed?"reviewed_pass":"pending",
   ...(reviewed?{qualityReviewer:"reviewer-01",qualityReviewedAt:measuredAt,qualityReviewNotes:"Reviewed full output at native resolution against the pinned source fixture.",reviewArtifactSha256:digest("d"),
    metrics:{visualQuality:quality,promptAdherence:quality-1,temporalConsistency:quality-2,identityConsistency:quality-3,artifactControl:quality-4}}:{})
  });
 }
 return rows;
}

test("quality routing selects the strongest exact-match human-reviewed benchmark and preserves hard cost limits",()=>{
 const plan=planVideoEditRoutes({sourceDurationSeconds:8,resolution:"720p",optimizeFor:"quality",benchmarkRecords:benchmarkRecords(),providers:benchmarkProviders(),pricingDate:"2026-12-03"});
 assert.equal(plan.routeDecision.optimizeFor,"quality");
 assert.equal(plan.request.optimizeFor,"quality");
 assert.equal(plan.routeDecision.reasonCode,"highest_verified_quality_within_policy");
 assert.equal(plan.selectedRoute?.model,"seedance2_5");
 assert.equal(plan.selectedRoute?.benchmarkEvidence.qualityVerified,true);
 assert.equal(plan.selectedRoute?.executionAllowed,false);
 assert.equal(plan.routeDecision.providerRequestsSubmitted,false);
 assert.equal(plan.routeDecision.creditsReserved,false);
});

test("latency routing selects the lowest measured P95 exact-match candidate, not a guessed speed score",()=>{
 const plan=planVideoEditRoutes({sourceDurationSeconds:8,resolution:"720p",optimizeFor:"latency",benchmarkRecords:benchmarkRecords(),providers:benchmarkProviders(),pricingDate:"2026-12-03"});
 assert.equal(plan.selectedRoute?.model,"seedance2_5");
 assert.ok(plan.selectedRoute?.benchmarkEvidence.p95LatencyMs>0);
 assert.equal(plan.routeDecision.optimizeFor,"latency");
 assert.equal(plan.request.optimizeFor,"latency");
 assert.equal(plan.routeDecision.reasonCode,"lowest_verified_p95_latency_within_policy");
});

test("quality and latency objectives fail closed without fresh comparable benchmark evidence",()=>{
 const none=planVideoEditRoutes({sourceDurationSeconds:8,resolution:"720p",optimizeFor:"quality",pricingDate:"2026-12-03"});
 assert.equal(none.selectedRoute,null);
 assert.equal(none.routeDecision.reasonCode,"benchmark_evidence_unavailable");
 const stale=benchmarkRecords({measuredAt:"2026-09-01T00:00:00.000Z"});
 const latency=planVideoEditRoutes({sourceDurationSeconds:8,resolution:"720p",optimizeFor:"latency",benchmarkRecords:stale,providers:benchmarkProviders(),pricingDate:"2026-12-03"});
 assert.equal(latency.selectedRoute,null);
 assert.equal(latency.routeDecision.reasonCode,"benchmark_evidence_unavailable");
});

test("benchmark resolution and duration must match the exact edit request",()=>{
 const records=benchmarkRecords().map(record=>({...record,resolution:"1080p"}));
 const plan=planVideoEditRoutes({sourceDurationSeconds:8,resolution:"720p",optimizeFor:"quality",benchmarkRecords:records,providers:benchmarkProviders(),pricingDate:"2026-12-03"});
 assert.equal(plan.selectedRoute,null);
 assert.equal(plan.routeDecision.reasonCode,"benchmark_evidence_unavailable");
});

test("does not apply benchmark evidence unless the provider registry pins the exact model version",()=>{
 const providers=benchmarkProviders().map(provider=>({
  ...provider,models:provider.models.map(model=>({...model,constraints:{...model.constraints,benchmarkVersion:"different-version"}}))
 }));
 const plan=planVideoEditRoutes({sourceDurationSeconds:8,resolution:"720p",optimizeFor:"quality",benchmarkRecords:benchmarkRecords(),providers,pricingDate:"2026-12-03"});
 assert.equal(plan.selectedRoute,null);
 assert.equal(plan.routeDecision.reasonCode,"benchmark_evidence_unavailable");
});

test("cost routing remains backward compatible and does not require quality evidence",()=>{
 const plan=planVideoEditRoutes({sourceDurationSeconds:8,resolution:"720p",optimizeFor:"cost",pricingDate:"2026-12-03"});
 assert.ok(plan.selectedRoute);
 assert.equal(plan.selectedRoute.benchmarkEvidence,null);
 assert.equal(plan.routeDecision.optimizeFor,"cost");
});
