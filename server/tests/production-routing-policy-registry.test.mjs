import test from "node:test";
import assert from "node:assert/strict";
import {mkdtemp,rm} from "node:fs/promises";
import {join} from "node:path";
import {tmpdir} from "node:os";
import {openDatabase} from "../db.mjs";
import {
 initializeProductionRoutingPolicyRegistry,createProductionRoutingPolicy,publishProductionRoutingPolicy,
 retireProductionRoutingPolicy,getProductionRoutingPolicy,listProductionRoutingPolicies,
 planVideoEditWithProductionPolicy,listProductionRoutingDecisions,listProductionRoutingPolicyEvents,
 verifyProductionRoutingPolicyEventChain,verifyProductionRoutingDecisionChain
} from "../production-routing-policy-registry.mjs";

const ownerId="owner",actorId="actor",otherOwnerId="other-owner";
const baseTime="2026-12-04T10:00:00.000Z";
const clock=value=>()=>new Date(value);
const budgets=(videoCap=100)=>({
 image:{enabled:true,maxPerGenerationUsd:1.5,monthlySpendLimitUsd:150,maxConcurrentJobs:3},
 video:{enabled:true,maxPerGenerationUsd:videoCap,monthlySpendLimitUsd:1000,maxConcurrentJobs:2},
 audio:{enabled:true,maxPerGenerationUsd:0.5,monthlySpendLimitUsd:75,maxConcurrentJobs:4}
});
const policyInput=(overrides={})=>({
 ownerId,actorId,policyId:"studio-default",version:"v1",objective:"cost",allowedRoutes:["runway/aleph2"],
 deniedRoutes:["runway/seedance2_5"],budgets:budgets(),notes:"Default studio production policy.",
 ...overrides
});
async function fixture(t){
 const dir=await mkdtemp(join(tmpdir(),"ev-routing-policy-"));
 const db=openDatabase(join(dir,"routing.sqlite"));
 for(const [id,email] of [[ownerId,"owner@example.test"],[actorId,"actor@example.test"],[otherOwnerId,"other@example.test"]])
  db.prepare("INSERT INTO users(id,email) VALUES(?,?)").run(id,email);
 initializeProductionRoutingPolicyRegistry(db);
 t.after(async()=>{db.close();await rm(dir,{recursive:true,force:true});});
 return db;
}
function publish(db,overrides={}){
 const input=policyInput(overrides);
 createProductionRoutingPolicy(db,{...input,now:clock(baseTime)});
 return publishProductionRoutingPolicy(db,{ownerId,actorId,policyId:input.policyId,version:input.version,now:clock(baseTime)});
}
function plan(db,overrides={}){
 return planVideoEditWithProductionPolicy(db,{ownerId,actorId,policyId:"studio-default",version:"v1",
  request:{sourceDurationSeconds:8,resolution:"720p",pricingDate:"2026-12-04",...overrides},now:clock(baseTime)});
}

test("initializes durable policy, event and decision tables idempotently",async t=>{
 const db=await fixture(t);
 assert.deepEqual(initializeProductionRoutingPolicyRegistry(db),{ready:true,storage:"sqlite",versionedPolicies:true,appendOnlyDecisionHistory:true});
});

test("creates and publishes immutable owner-scoped policy versions",async t=>{
 const db=await fixture(t),draft=createProductionRoutingPolicy(db,{...policyInput(),now:clock(baseTime)});
 assert.equal(draft.status,"draft");
 const published=publishProductionRoutingPolicy(db,{ownerId,actorId,policyId:"studio-default",version:"v1",now:clock(baseTime)});
 assert.equal(published.status,"published");
 assert.equal(getProductionRoutingPolicy(db,{ownerId,policyId:"studio-default",version:"v1"}).status,"published");
 assert.equal(getProductionRoutingPolicy(db,{ownerId:otherOwnerId,policyId:"studio-default",version:"v1"}),null);
 assert.equal(listProductionRoutingPolicies(db,{ownerId,status:"published"}).length,1);
 assert.throws(()=>createProductionRoutingPolicy(db,{...policyInput(),now:clock(baseTime)}),{code:"ROUTING_POLICY_VERSION_EXISTS"});
 assert.throws(()=>db.prepare("UPDATE production_routing_policies SET notes='tampered' WHERE owner_id=?").run(ownerId),/ROUTING_POLICY_IMMUTABLE/);
});

test("rejects invalid budgets, overlapping allow/deny routes and incomplete benchmark scopes",async t=>{
 const db=await fixture(t);
 assert.throws(()=>createProductionRoutingPolicy(db,{...policyInput({budgets:{...budgets(),video:{enabled:true,maxPerGenerationUsd:0,monthlySpendLimitUsd:100,maxConcurrentJobs:2}}}),now:clock(baseTime)}),{code:"ROUTING_POLICY_BUDGETS_INVALID"});
 assert.throws(()=>createProductionRoutingPolicy(db,{...policyInput({budgets:{...budgets(),video:{enabled:true,maxPerGenerationUsd:101,monthlySpendLimitUsd:100,maxConcurrentJobs:2}}}),now:clock(baseTime)}),{code:"ROUTING_POLICY_BUDGETS_INVALID"});
 assert.throws(()=>createProductionRoutingPolicy(db,{...policyInput({deniedRoutes:["runway/aleph2"]}),now:clock(baseTime)}),{code:"ROUTING_POLICY_CONFLICTING_ROUTES"});
 assert.throws(()=>createProductionRoutingPolicy(db,{...policyInput({objective:"quality"}),now:clock(baseTime)}),{code:"ROUTING_POLICY_BENCHMARK_SCOPE_REQUIRED"});
});

test("dry-run planning enforces published allowlists, denylists and per-generation caps",async t=>{
 const db=await fixture(t);publish(db);
 const result=plan(db);
 assert.equal(result.executionAllowed,false);
 assert.equal(result.providerRequestsSubmitted,false);
 assert.equal(result.creditsReserved,false);
 assert.equal(result.plan.planningOnly,true);
 assert.ok(result.plan.routes.every(route=>route.provider+"/"+route.model==="runway/aleph2"));
 assert.ok(result.plan.excluded.some(route=>route.reasonCode==="route_denied"));
 assert.equal(result.budgetGuard.monthlySpendEnforced,false);
 assert.equal(result.budgetGuard.concurrencyEnforced,false);
 const capped=plan(db,{maxEstimatedUsd:0.01});
 assert.equal(capped.plan.selectedRoute,null);
 assert.equal(capped.budgetGuard.appliedCeilingUsd,0.01);
 assert.throws(()=>planVideoEditWithProductionPolicy(db,{ownerId,actorId,policyId:"studio-default",version:"v1",request:{sourceDurationSeconds:8,maxEstimatedUsd:-1},now:clock(baseTime)}),{code:"ROUTING_POLICY_REQUEST_INVALID"});
});

test("does not allow callers to weaken policy restrictions or route around disabled modalities",async t=>{
 const db=await fixture(t);publish(db);
 const result=plan(db,{allowedRoutes:null,deniedRoutes:[],optimizeFor:"latency",maxEstimatedUsd:10000});
 assert.ok(result.plan.routes.every(route=>route.provider+"/"+route.model==="runway/aleph2"));
 assert.ok(result.plan.request.deniedRoutes.includes("runway/seedance2_5"));
 const disabledBudgets=budgets();disabledBudgets.video.enabled=false;
 const disabledDb=await fixture(t);
 publish(disabledDb,{budgets:disabledBudgets});
 assert.throws(()=>plan(disabledDb),{code:"ROUTING_POLICY_MODALITY_DISABLED"});
});

test("quality and latency policies require exact published benchmark evidence",async t=>{
 const db=await fixture(t);
 const benchmarkScope={benchmarkId:"ev-core",version:"v1",taskCategory:"commercial",taskType:"localized-edit"};
 createProductionRoutingPolicy(db,{...policyInput({policyId:"quality",objective:"quality",benchmarkScope}),now:clock(baseTime)});
 publishProductionRoutingPolicy(db,{ownerId,actorId,policyId:"quality",version:"v1",now:clock(baseTime)});
 const result=planVideoEditWithProductionPolicy(db,{ownerId,actorId,policyId:"quality",version:"v1",
  request:{sourceDurationSeconds:8,resolution:"720p",pricingDate:"2026-12-04"},now:clock(baseTime)});
 assert.equal(result.plan.routeDecision.reasonCode,"no_benchmark_eligible_route");
 assert.equal(result.executionAllowed,false);
});

test("records append-only planning decisions and verifies their hash chain",async t=>{
 const db=await fixture(t);publish(db);
 const first=plan(db);
 const second=plan(db,{sourceDurationSeconds:6});
 assert.notEqual(first.audit.decisionId,second.audit.decisionId);
 const decisions=listProductionRoutingDecisions(db,{ownerId});
 assert.equal(decisions.length,2);
 assert.equal(decisions[0].sequence,2);
 assert.equal(verifyProductionRoutingDecisionChain(db,{ownerId}).valid,true);
 assert.throws(()=>db.prepare("UPDATE production_routing_decisions SET plan_json='{}' WHERE decision_id=?").run(first.audit.decisionId),/ROUTING_DECISIONS_APPEND_ONLY/);
 assert.throws(()=>db.prepare("DELETE FROM production_routing_decisions WHERE decision_id=?").run(first.audit.decisionId),/ROUTING_DECISIONS_APPEND_ONLY/);
});

test("policy lifecycle and event history are append-only and auditable",async t=>{
 const db=await fixture(t);publish(db);
 const retired=retireProductionRoutingPolicy(db,{ownerId,actorId,policyId:"studio-default",version:"v1",now:clock(baseTime)});
 assert.equal(retired.status,"retired");
 assert.throws(()=>plan(db),{code:"ROUTING_POLICY_NOT_PUBLISHED"});
 const events=listProductionRoutingPolicyEvents(db,{ownerId});
 assert.deepEqual(events.map(event=>event.eventType),["routing_policy.created","routing_policy.published","routing_policy.retired"]);
 assert.equal(verifyProductionRoutingPolicyEventChain(db,{ownerId}).valid,true);
 assert.throws(()=>db.prepare("DELETE FROM production_routing_policy_events").run(),/ROUTING_POLICY_EVENTS_APPEND_ONLY/);
});

test("planning rejects unpublished policies and invalid request shapes",async t=>{
 const db=await fixture(t);
 createProductionRoutingPolicy(db,{...policyInput(),now:clock(baseTime)});
 assert.throws(()=>plan(db),{code:"ROUTING_POLICY_NOT_PUBLISHED"});
 publishProductionRoutingPolicy(db,{ownerId,actorId,policyId:"studio-default",version:"v1",now:clock(baseTime)});
 assert.throws(()=>planVideoEditWithProductionPolicy(db,{ownerId,actorId,policyId:"studio-default",version:"v1",request:[],now:clock(baseTime)}),{code:"ROUTING_POLICY_REQUEST_INVALID"});
});
