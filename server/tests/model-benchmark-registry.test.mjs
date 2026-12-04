import test from "node:test";
import assert from "node:assert/strict";
import {mkdtemp,rm} from "node:fs/promises";
import {join} from "node:path";
import {tmpdir} from "node:os";
import {openDatabase} from "../db.mjs";
import {buildModelBenchmarkScorecard} from "../model-benchmark-scorecard.mjs";
import {
 initializeModelBenchmarkRegistry,createModelBenchmarkDefinition,publishModelBenchmarkDefinition,retireModelBenchmarkDefinition,
 submitModelBenchmarkScorecard,reviewModelBenchmarkScorecard,listModelBenchmarkScorecards,listModelBenchmarkDefinitions,
 listRoutableModelBenchmarkScorecards,listModelBenchmarkRegistryEvents,verifyModelBenchmarkRegistryChain
} from "../model-benchmark-registry.mjs";
import {planVideoEditRoutesFromBenchmarkRegistry} from "../video-edit-route-planner.mjs";

const scope={benchmarkId:"ev-core",version:"2026-12-v1",taskCategory:"product-commercial",taskType:"image-to-video"};
const ownerId="owner",submitterId="submitter",reviewerId="reviewer";
const baseTime="2026-12-04T10:00:00.000Z";
const clock=value=>()=>new Date(value);
async function fixture(t){
 const dir=await mkdtemp(join(tmpdir(),"ev-benchmark-registry-"));
 const db=openDatabase(join(dir,"registry.sqlite"));
 for(const [id,email] of [[ownerId,"owner@example.test"],[submitterId,"submitter@example.test"],[reviewerId,"reviewer@example.test"],["other-owner","other@example.test"]])
  db.prepare("INSERT INTO users(id,email) VALUES(?,?)").run(id,email);
 initializeModelBenchmarkRegistry(db);
 t.after(async()=>{db.close();await rm(dir,{recursive:true,force:true});});
 createModelBenchmarkDefinition(db,{ownerId,actorId:ownerId,...scope,rubricVersion:"rubric-v1",now:clock(baseTime)});
 publishModelBenchmarkDefinition(db,{ownerId,actorId:ownerId,...scope,now:clock(baseTime)});
 return db;
}
function makeScorecard({model="aleph2",rating=4,reviewer=reviewerId}={}){
 const attempts=Array.from({length:20},(_,index)=>({
  id:"attempt-"+index,caseId:"case-"+index,provider:"runway",model,status:"succeeded",
  latencyMs:1000+index*50,
  costEvidence:{amountUsd:0.2,source:"provider-usage-record",referenceId:"usage-"+index},
  humanReview:{approvedUsable:true,reviewedBy:reviewer,reviewedAt:baseTime,rubricVersion:"rubric-v1",
   ratings:{promptAdherence:rating,visualQuality:rating,motionQuality:rating,temporalConsistency:rating,controllability:rating}}
 }));
 return buildModelBenchmarkScorecard({
  benchmarkId:scope.benchmarkId,benchmarkVersion:scope.version,taskCategory:scope.taskCategory,
  taskType:scope.taskType,provider:"runway",model,rubricVersion:"rubric-v1",attempts
 });
}
function submit(db,{key="submit-scorecard-001",payload=makeScorecard(),model="aleph2",at=baseTime}={}){
 return submitModelBenchmarkScorecard(db,{ownerId,actorId:submitterId,...scope,provider:"runway",model,
  idempotencyKey:key,payload,now:clock(at)});
}
function approve(db,record,{at=baseTime,actor=reviewerId}={}){
 return reviewModelBenchmarkScorecard(db,{ownerId,actorId:actor,scorecardId:record.id,decision:"approved",
  note:"Independent benchmark evidence reviewed and accepted.",now:clock(at)});
}

test("initializes durable owner-scoped registry tables and append-only integrity controls",async t=>{
 const db=await fixture(t);
 assert.deepEqual(initializeModelBenchmarkRegistry(db),{ready:true,storage:"sqlite",appendOnlyEvents:true});
 const record=submit(db);
 assert.throws(()=>db.prepare("DELETE FROM model_benchmark_registry_events").run(),/BENCHMARK_REGISTRY_EVENTS_APPEND_ONLY/);
 assert.throws(()=>db.prepare("DELETE FROM model_benchmark_scorecards WHERE id=?").run(record.id),/BENCHMARK_SCORECARD_APPEND_ONLY/);
});

test("lists benchmark definitions only inside the requested owner scope",async t=>{
 const db=await fixture(t);
 const definitions=listModelBenchmarkDefinitions(db,{ownerId,status:"published"});
 assert.equal(definitions.length,1);
 assert.equal(definitions[0].benchmarkId,scope.benchmarkId);
 assert.equal(listModelBenchmarkDefinitions(db,{ownerId:"other-owner"}).length,0);
 assert.throws(()=>listModelBenchmarkDefinitions(db,{ownerId,status:"unknown"}),{code:"BENCHMARK_REGISTRY_FILTER_INVALID"});
});

test("publishes immutable benchmark definitions and records a verifiable event chain",async t=>{
 const db=await fixture(t);
 const events=listModelBenchmarkRegistryEvents(db,{ownerId});
 assert.deepEqual(events.map(event=>event.eventType),["benchmark.created","benchmark.published"]);
 const result=verifyModelBenchmarkRegistryChain(db,{ownerId});
 assert.equal(result.valid,true);assert.equal(result.verifiedCount,2);
 assert.throws(()=>db.prepare("UPDATE model_benchmark_definitions SET rubric_version='rubric-v2' WHERE owner_id=?").run(ownerId),/BENCHMARK_DEFINITION_IMMUTABLE/);
 assert.throws(()=>publishModelBenchmarkDefinition(db,{ownerId,actorId:ownerId,...scope,now:clock(baseTime)}),{code:"BENCHMARK_REGISTRY_DEFINITION_FINAL"});
});

test("requires an independently recomputed scorecard and registered independent reviewers",async t=>{
 const db=await fixture(t);
 const payload=makeScorecard();
 const forged={...payload,quality:{...payload.quality,meanComposite:4.9}};
 assert.throws(()=>submit(db,{payload:forged}),{code:"BENCHMARK_REGISTRY_AGGREGATE_MISMATCH"});
 const noReviewer=makeScorecard({reviewer:"missing-user"});
 assert.throws(()=>submit(db,{payload:noReviewer,key:"submit-scorecard-002"}),{code:"BENCHMARK_REGISTRY_REVIEWER_IDENTITY_INVALID"});
 const ownReview=makeScorecard({reviewer:submitterId});
 assert.throws(()=>submit(db,{payload:ownReview,key:"submit-scorecard-003"}),{code:"BENCHMARK_REGISTRY_REVIEWER_IDENTITY_INVALID"});
});

test("submits scorecards idempotently, forbids payload substitution and self-approval",async t=>{
 const db=await fixture(t),payload=makeScorecard();
 const first=submit(db,{payload});
 const retry=submit(db,{payload});
 assert.equal(first.id,retry.id);
 assert.equal(first.status,"pending_review");
 assert.throws(()=>submit(db,{payload:makeScorecard({rating:5})}),{code:"BENCHMARK_REGISTRY_IDEMPOTENCY_CONFLICT"});
 assert.throws(()=>reviewModelBenchmarkScorecard(db,{ownerId,actorId:submitterId,scorecardId:first.id,decision:"approved",note:"Attempt self approval.",now:clock(baseTime)}),{code:"BENCHMARK_REGISTRY_SELF_REVIEW_FORBIDDEN"});
 assert.equal(listModelBenchmarkScorecards(db,{ownerId,status:"pending_review"}).length,1);
});

test("only independently approved, fresh scorecards for published exact scopes are routable",async t=>{
 const db=await fixture(t),record=submit(db);
 assert.equal(listRoutableModelBenchmarkScorecards(db,{ownerId,...{benchmarkId:scope.benchmarkId,version:scope.version,taskCategory:scope.taskCategory,taskType:scope.taskType},now:clock(baseTime)}).length,0);
 approve(db,record);
 const scorecards=listRoutableModelBenchmarkScorecards(db,{ownerId,benchmarkId:scope.benchmarkId,version:scope.version,taskCategory:scope.taskCategory,taskType:scope.taskType,now:clock(baseTime)});
 assert.equal(scorecards.length,1);
 assert.equal(scorecards[0].subject.model,"aleph2");
 assert.equal(listRoutableModelBenchmarkScorecards(db,{ownerId:"other-owner",benchmarkId:scope.benchmarkId,version:scope.version,taskCategory:scope.taskCategory,taskType:scope.taskType,now:clock(baseTime)}).length,0);
 const plan=planVideoEditRoutesFromBenchmarkRegistry({
  db,ownerId,benchmarkId:scope.benchmarkId,benchmarkVersion:scope.version,
  benchmarkTaskCategory:scope.taskCategory,benchmarkTaskType:scope.taskType,
  sourceDurationSeconds:8,resolution:"720p",pricingDate:"2026-12-04",optimizeFor:"quality",now:clock(baseTime)
 });
 assert.equal(plan.request.optimizeFor,"quality");
 assert.ok(plan.routes.every(route=>route.benchmarkEvidence?.benchmarkId===scope.benchmarkId));
 assert.equal(plan.routeDecision.executionAllowed,false);
 assert.equal(plan.routeDecision.providerRequestsSubmitted,false);
});

test("new approval supersedes the previous approved scorecard for the exact model scope",async t=>{
 const db=await fixture(t),first=submit(db,{key:"first-scorecard-0001"});
 approve(db,first);
 const second=submit(db,{key:"second-scorecard-0002",payload:makeScorecard({rating:5})});
 approve(db,second);
 const records=listModelBenchmarkScorecards(db,{ownerId,benchmarkId:scope.benchmarkId,version:scope.version,taskCategory:scope.taskCategory,taskType:scope.taskType});
 assert.equal(records.find(item=>item.id===first.id).status,"superseded");
 assert.equal(records.find(item=>item.id===second.id).status,"approved");
 assert.equal(listRoutableModelBenchmarkScorecards(db,{ownerId,benchmarkId:scope.benchmarkId,version:scope.version,taskCategory:scope.taskCategory,taskType:scope.taskType,now:clock(baseTime)}).length,1);
});

test("expires old approvals, rejects expired review attempts and enforces freshness limits",async t=>{
 const db=await fixture(t),record=submit(db,{key:"expires-scorecard-0001"});
 assert.throws(()=>submitModelBenchmarkScorecard(db,{ownerId,actorId:submitterId,...scope,provider:"runway",model:"aleph2",idempotencyKey:"invalid-freshness-001",payload:makeScorecard(),freshnessDays:91,now:clock(baseTime)}),{code:"BENCHMARK_REGISTRY_FRESHNESS_INVALID"});
 assert.throws(()=>approve(db,record,{at:"2027-01-05T10:00:00.000Z"}),{code:"BENCHMARK_REGISTRY_SCORECARD_EXPIRED"});
});

test("registry event hash chain detects tampering and stores no mutable event history",async t=>{
 const db=await fixture(t),record=submit(db);
 approve(db,record);
 const chain=verifyModelBenchmarkRegistryChain(db,{ownerId});
 assert.equal(chain.valid,true);
 assert.ok(chain.verifiedCount>=4);
 const event=listModelBenchmarkRegistryEvents(db,{ownerId})[0];
 assert.throws(()=>db.prepare("UPDATE model_benchmark_registry_events SET event_type='forged' WHERE event_id=?").run(event.eventId),/BENCHMARK_REGISTRY_EVENTS_APPEND_ONLY/);
 assert.equal(verifyModelBenchmarkRegistryChain(db,{ownerId}).valid,true);
});

test("scorecards cannot be submitted before the benchmark version is published",async t=>{
 const db=await fixture(t);
 const otherScope={benchmarkId:"draft-only",version:"v1",taskCategory:"ads",taskType:"text-to-video"};
 createModelBenchmarkDefinition(db,{ownerId,actorId:ownerId,...otherScope,rubricVersion:"rubric-v1",now:clock(baseTime)});
 const payload=buildModelBenchmarkScorecard({benchmarkId:"draft-only",benchmarkVersion:"v1",taskCategory:"ads",taskType:"text-to-video",provider:"runway",model:"aleph2",rubricVersion:"rubric-v1",attempts:makeScorecard().attempts});
 assert.throws(()=>submitModelBenchmarkScorecard(db,{ownerId,actorId:submitterId,...otherScope,provider:"runway",model:"aleph2",idempotencyKey:"draft-submit-0001",payload,now:clock(baseTime)}),{code:"BENCHMARK_REGISTRY_DEFINITION_NOT_PUBLISHED"});
});

test("retiring a benchmark definition immediately removes its scorecards from routing",async t=>{
 const db=await fixture(t),record=submit(db);
 approve(db,record);
 const retired=retireModelBenchmarkDefinition(db,{ownerId,actorId:ownerId,...scope,now:clock(baseTime)});
 assert.equal(retired.status,"retired");
 assert.equal(listRoutableModelBenchmarkScorecards(db,{ownerId,benchmarkId:scope.benchmarkId,version:scope.version,taskCategory:scope.taskCategory,taskType:scope.taskType,now:clock(baseTime)}).length,0);
 assert.equal(verifyModelBenchmarkRegistryChain(db,{ownerId}).valid,true);
});
