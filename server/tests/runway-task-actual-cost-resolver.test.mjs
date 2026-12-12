import test from "node:test";
import assert from "node:assert/strict";
import { createRunwayTaskActualCostResolver } from "../runway-task-actual-cost-resolver.mjs";

const id="497f6eca-6276-4993-bfeb-53cbbbba6f08";
const createdAt="2026-11-16T10:00:00.000Z";
const input={provider:"runway",model:"aleph2"};
const task=(overrides={})=>({id,taskId:id,status:"succeeded",provider:"runway",model:"aleph2",
 cost:{credits:224},createdAt,...overrides});
const resolver=()=>createRunwayTaskActualCostResolver({enabled:true});

test("uses the final credits field from the exact terminal task receipt",async()=>{
 const resolve=resolver();
 assert.equal(await resolve.assertAvailable(),true);
 const cost=await resolve({input,task:task(),providerTaskId:id});
 assert.equal(cost.amount,2.24);
 assert.equal(cost.currency,"USD");
 assert.equal(cost.actualCostMicros,2_240_000);
 assert.equal(cost.creditsCharged,224);
 assert.equal(cost.evidenceType,"provider_task_cost");
 assert.match(cost.evidenceReference,new RegExp("^runway-task-cost:"+id+":224credits:[a-f0-9]{64}$"));
});

test("accepts fully refunded tasks with a final zero-credit receipt",async()=>{
 const resolve=resolver();
 for(const status of ["succeeded","failed","cancelled","canceled"]){
  const cost=await resolve({input,task:task({status,cost:{credits:0}}),providerTaskId:id});
  assert.equal(cost.actualCostMicros,0);
  assert.equal(cost.amount,0);
  assert.equal(cost.creditsCharged,0);
  assert.match(cost.evidenceReference,/0credits:/);
 }
});

test("reconciles the final provider charge for failed and cancelled tasks",async()=>{
 const resolve=resolver();
 for(const status of ["failed","cancelled"]){
  const cost=await resolve({input,task:task({status,cost:{credits:56}}),providerTaskId:id});
  assert.equal(cost.actualCostMicros,560_000);
  assert.equal(cost.creditsCharged,56);
  assert.equal(cost.status,status);
 }
});

test("never treats estimatedCost on pending or running tasks as actual billing",async()=>{
 const resolve=resolver();
 for(const status of ["pending","throttled","running"]){
  await assert.rejects(()=>resolve({input,task:task({status,cost:undefined,estimatedCost:{credits:224}}),providerTaskId:id}),
   error=>error.code==="RUNWAY_TASK_BILLING_INPUT_INVALID");
 }
 await assert.rejects(()=>resolve({input,task:task({status:"succeeded",cost:undefined,estimatedCost:{credits:224}}),providerTaskId:id}),
  error=>error.code==="VIDEO_PROVIDER_POLL_DEFERRED");
 await assert.rejects(()=>resolve({input,task:task({status:"succeeded",cost:undefined,estimatedCost:{credits:224},
  usageAggregate:{credits:224,evidenceGranularity:"unique-job-tag-daily-model-aggregate"}}),providerTaskId:id}),
  error=>error.code==="VIDEO_PROVIDER_POLL_DEFERRED");
});

test("rejects malformed final costs and missing authoritative task timestamps",async()=>{
 const resolve=resolver();
 for(const cost of [{credits:-1},{credits:1.5},{credits:"224"},null,undefined]){
  await assert.rejects(()=>resolve({input,task:task({cost}),providerTaskId:id}),
   error=>error.code==="VIDEO_PROVIDER_POLL_DEFERRED");
 }
 await assert.rejects(()=>resolve({input,task:task({createdAt:null}),providerTaskId:id}),
  error=>error.code==="RUNWAY_TASK_BILLING_TIMESTAMP_INVALID");
});

test("requires exact provider, model, terminal status and task identity",async()=>{
 const resolve=resolver();
 for(const bad of [
  {provider:"fal"},
  {model:"veo3.1"},
  {status:"running"},
  {taskId:"597f6eca-6276-4993-bfeb-53cbbbba6f08"},
  {id:"597f6eca-6276-4993-bfeb-53cbbbba6f08"}
 ]){
  await assert.rejects(()=>resolve({input,task:task(bad),providerTaskId:id}),
   error=>error.code==="RUNWAY_TASK_BILLING_INPUT_INVALID");
 }
});

test("evidence fingerprints are deterministic and change when the final charge changes",async()=>{
 const resolve=resolver();
 const first=await resolve({input,task:task(),providerTaskId:id});
 const replay=await resolve({input,task:task(),providerTaskId:id});
 const changed=await resolve({input,task:task({cost:{credits:225}}),providerTaskId:id});
 assert.equal(first.evidenceReference,replay.evidenceReference);
 assert.notEqual(first.evidenceReference,changed.evidenceReference);
});

test("requires explicit enablement when the task-cost resolver is disabled",()=>{
 assert.throws(()=>createRunwayTaskActualCostResolver({enabled:false}),
  error=>error.code==="RUNWAY_TASK_BILLING_DISABLED");
});
