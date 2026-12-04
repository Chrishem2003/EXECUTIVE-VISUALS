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

test("routing rejects malformed or contradictory policies and unsupported unbenchmarked objectives",()=>{
 assert.throws(()=>planVideoEditRoutes({sourceDurationSeconds:8,allowedRoutes:["runway"],pricingDate:"2026-12-03"}),e=>e.code==="VIDEO_EDIT_ROUTE_INPUT_INVALID");
 assert.throws(()=>planVideoEditRoutes({sourceDurationSeconds:8,deniedRoutes:["runway/aleph2","runway/aleph2"],pricingDate:"2026-12-03"}),e=>e.code==="VIDEO_EDIT_ROUTE_INPUT_INVALID");
 assert.throws(()=>planVideoEditRoutes({sourceDurationSeconds:8,optimizeFor:"quality",pricingDate:"2026-12-03"}),e=>e.code==="VIDEO_EDIT_ROUTE_BENCHMARK_SCOPE_REQUIRED");
 assert.throws(()=>planVideoEditRoutes({sourceDurationSeconds:8,optimizeFor:"latency",pricingDate:"2026-12-03"}),e=>e.code==="VIDEO_EDIT_ROUTE_BENCHMARK_SCOPE_REQUIRED");
 assert.throws(()=>planVideoEditRoutes({sourceDurationSeconds:8,optimizeFor:"magic",pricingDate:"2026-12-03"}),e=>e.code==="VIDEO_EDIT_ROUTE_INPUT_INVALID");
});

test("registry model capability metadata remains authoritative",()=>{
 const aleph=getVideoProviderModel("runway","aleph2");
 assert.equal(aleph.capabilities.videoEdit,true);
 assert.equal(aleph.executionAdapter,"runway-cloud-worker");
 const omni=getVideoProviderModel("runway","gemini_omni_flash_1.2");
 assert.equal(omni.executionAdapter,"not_implemented");
});


const benchmarkScope={
 benchmarkId:"executive-visuals-core",benchmarkVersion:"2026-12-v1",
 benchmarkTaskCategory:"product-commercial",benchmarkTaskType:"localized-edit"
};
const scorecardFor=(route,{quality=3.5,latency=2200,costPerUsable=0.8}={})=>({
 schemaVersion:1,
 benchmark:{id:benchmarkScope.benchmarkId,version:benchmarkScope.benchmarkVersion,
  taskCategory:benchmarkScope.benchmarkTaskCategory,taskType:benchmarkScope.benchmarkTaskType},
 subject:{provider:route.provider,model:route.model},
 sample:{attemptCount:25,usableRate:0.8},
 quality:{meanComposite:quality,reviewMethod:"versioned-human-review"},
 latency:{p95:latency},
 economics:{costEvidenceComplete:true,costPerUsableOutputUsd:costPerUsable},
 routingReadiness:{eligible:true,qualityObjectiveReady:true,latencyObjectiveReady:true}
});
const benchmarkFixtures=()=>{
 const base=planVideoEditRoutes({sourceDurationSeconds:8,pricingDate:"2026-12-03"});
 return base.routes.map((route,index)=>scorecardFor(route,{
  quality:index===0?3.2:4.8-index*0.1,
  latency:index===0?900:2600+index*100,
  costPerUsable:index===0?0.9:0.4+index*0.05
 }));
};
const benchmarkPlan=(optimizeFor,benchmarkScorecards=benchmarkFixtures(),extra={})=>planVideoEditRoutes({
 sourceDurationSeconds:8,pricingDate:"2026-12-03",optimizeFor,benchmarkScorecards,
 ...benchmarkScope,...extra
});

test("quality routing selects the highest eligible human-reviewed benchmark score",()=>{
 const plan=benchmarkPlan("quality");
 assert.ok(plan.routes.length>=2);
 assert.equal(plan.routeDecision.optimizeFor,"quality");
 assert.equal(plan.routeDecision.reasonCode,plan.selectedRoute.providerReady?"highest_benchmarked_quality":"highest_quality_candidate_provider_disabled");
 assert.equal(plan.selectedRoute.benchmarkEvidence.meanQuality,
  Math.max(...plan.routes.map(route=>route.benchmarkEvidence.meanQuality)));
 assert.equal(plan.routeDecision.executionAllowed,false);
 assert.equal(plan.routeDecision.providerRequestsSubmitted,false);
 assert.equal(plan.routeDecision.creditsReserved,false);
 assert.match(plan.routeDecision.explanation,/human-reviewed quality score/);
});

test("latency routing selects the lowest measured P95 benchmark result with quality and unit-cost tie breakers",()=>{
 const plan=benchmarkPlan("latency");
 assert.ok(plan.routes.length>=2);
 assert.equal(plan.routeDecision.optimizeFor,"latency");
 assert.equal(plan.routeDecision.reasonCode,plan.selectedRoute.providerReady?"lowest_benchmarked_p95_latency":"lowest_latency_candidate_provider_disabled");
 assert.equal(plan.selectedRoute.benchmarkEvidence.p95LatencyMs,
  Math.min(...plan.routes.map(route=>route.benchmarkEvidence.p95LatencyMs)));
 assert.equal(plan.routeDecision.executionAllowed,false);
 assert.match(plan.routeDecision.explanation,/P95 latency/);
});

test("benchmark-driven routing fails closed when no exact task-scope scorecard is eligible",()=>{
 assert.throws(()=>planVideoEditRoutes({sourceDurationSeconds:8,optimizeFor:"quality"}),
  error=>error.code==="VIDEO_EDIT_ROUTE_BENCHMARK_SCOPE_REQUIRED");
 const wrongScope=benchmarkFixtures().map(item=>({...item,benchmark:{...item.benchmark,taskCategory:"unrelated"}}));
 const plan=benchmarkPlan("quality",wrongScope);
 assert.equal(plan.selectedRoute,null);
 assert.equal(plan.routes.length,0);
 assert.equal(plan.routeDecision.reasonCode,"no_benchmark_eligible_route");
 assert.ok(plan.excluded.some(item=>item.reasonCode==="benchmark_missing"));
});

test("benchmark-driven routing rejects incomplete, undersampled, duplicate and unreviewed scorecards",()=>{
 const fixture=benchmarkFixtures();
 assert.throws(()=>benchmarkPlan("quality",[...fixture,fixture[0]]),
  error=>error.code==="VIDEO_EDIT_ROUTE_BENCHMARK_INVALID");
 const undersampled=fixture.map(item=>({...item,sample:{...item.sample,attemptCount:19}}));
 assert.throws(()=>benchmarkPlan("quality",undersampled),
  error=>error.code==="VIDEO_EDIT_ROUTE_BENCHMARK_NOT_READY");
 const invalidUsableRate=fixture.map(item=>({...item,sample:{...item.sample,usableRate:1.2}}));
 assert.throws(()=>benchmarkPlan("quality",invalidUsableRate),error=>error.code==="VIDEO_EDIT_ROUTE_BENCHMARK_NOT_READY");
 const missingCost=fixture.map(item=>({...item,economics:{...item.economics,costEvidenceComplete:false}}));
 assert.throws(()=>benchmarkPlan("latency",missingCost),
  error=>error.code==="VIDEO_EDIT_ROUTE_BENCHMARK_NOT_READY");
 const modelMismatch=fixture.map((item,index)=>({...item,subject:{...item.subject,model:"unknown-"+index}}));
 const plan=benchmarkPlan("quality",modelMismatch);
 assert.equal(plan.selectedRoute,null);
});

test("benchmark objective and task scope are preserved in the route request and decision",()=>{
 const plan=benchmarkPlan("quality");
 assert.equal(plan.request.optimizeFor,"quality");
 assert.equal(plan.request.benchmarkId,benchmarkScope.benchmarkId);
 assert.equal(plan.routeDecision.benchmarkScope.taskType,benchmarkScope.benchmarkTaskType);
 assert.ok(plan.routes.every(route=>route.benchmarkEvidence.attemptCount===25));
});
