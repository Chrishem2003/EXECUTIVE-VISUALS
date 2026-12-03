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

test("registry model capability metadata remains authoritative",()=>{
 const aleph=getVideoProviderModel("runway","aleph2");
 assert.equal(aleph.capabilities.videoEdit,true);
 assert.equal(aleph.executionAdapter,"runway-cloud-worker");
 const omni=getVideoProviderModel("runway","gemini_omni_flash_1.2");
 assert.equal(omni.executionAdapter,"not_implemented");
});
