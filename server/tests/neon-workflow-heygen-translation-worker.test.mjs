import test from "node:test";
import assert from "node:assert/strict";
import {createNeonWorkflowHeyGenTranslationWorker} from "../neon-workflow-heygen-translation-worker.mjs";

const taskId="11111111-1111-4111-8111-111111111111",ownerId="22222222-2222-4222-8222-222222222222",
 projectId="33333333-3333-4333-8333-333333333333",claimToken="44444444-4444-4444-8444-444444444444";
const event={taskId,providerTranslationId:"translation_123456",ownerId,projectScopeId:projectId,claimToken,attemptCount:1};
const workerId="heygen-translation-worker-1";

test("HeyGen translation worker claims one durable task and delegates lease-fenced completion",async()=>{
 const events=[];
 const repository={claimNextCompletion:async(id,lease)=>{events.push(["claim",id,lease]);return event;},
  finishCompletion:async input=>{events.push(["finish",input]);return true;}};
 const lifecycle={completeClaimedTranslation:async input=>{events.push(["complete",input]);return{status:"completed"};},
  renewTranslationCompletion:async input=>{events.push(["renew",input]);return true;}};
 const worker=createNeonWorkflowHeyGenTranslationWorker({workerId,repository,lifecycle,leaseSeconds:15,heartbeatIntervalMs:1000});
 const result=await worker.runCycle();
 assert.equal(result.claimed,true);
 assert.equal(result.finished,true);
 assert.equal(events[0][0],"claim");
 assert.equal(events[1][0],"complete");
 assert.equal(events[1][1].lease.claimToken,claimToken);
});

test("HeyGen translation worker stops after the configured completion attempt ceiling",async()=>{
 let completionCalls=0,finish;
 const repository={claimNextCompletion:async()=>({...event,attemptCount:7}),finishCompletion:async input=>{finish=input;return true;}};
 const lifecycle={completeClaimedTranslation:async()=>{completionCalls++;},renewTranslationCompletion:async()=>true};
 const worker=createNeonWorkflowHeyGenTranslationWorker({workerId,repository,lifecycle,maxAttempts:6,leaseSeconds:15,heartbeatIntervalMs:1000});
 const result=await worker.runCycle();
 assert.equal(result.status,"reconciliation_required");
 assert.equal(finish.errorCode,"HEYGEN_TRANSLATION_MAX_ATTEMPTS_EXCEEDED");
 assert.equal(completionCalls,0);
});

test("HeyGen translation worker reports an idle cycle when no task is claimable",async()=>{
 const worker=createNeonWorkflowHeyGenTranslationWorker({workerId,
  repository:{claimNextCompletion:async()=>null,finishCompletion:async()=>true},
  lifecycle:{completeClaimedTranslation:async()=>{},renewTranslationCompletion:async()=>true},
  leaseSeconds:15,heartbeatIntervalMs:1000});
 assert.deepEqual(await worker.runCycle(),{claimed:false,finished:false,status:"idle"});
});
