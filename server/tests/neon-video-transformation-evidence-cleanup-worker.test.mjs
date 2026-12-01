import test from "node:test";
import assert from "node:assert/strict";
import {createNeonVideoTransformationEvidenceCleanupWorker} from "../neon-video-transformation-evidence-cleanup-worker.mjs";

const task={cleanupId:"55555555-5555-4555-8555-555555555555",actorId:"11111111-1111-4111-8111-111111111111",
 objectPath:"11111111-1111-4111-8111-111111111111/operator-reviews/22222222-2222-4222-8222-222222222222/33333333-3333-4333-8333-333333333333.png",
 attempts:2,maxAttempts:8,leaseToken:"66666666-6666-4666-8666-666666666666"};

function fixture({removeError=null,removeResult=true,complete=false}={}){
 const calls=[];
 const repository={
  claim:async args=>{calls.push({type:"claim",args});return task;},
  complete:async args=>{calls.push({type:"complete",args});return complete;},
  fail:async args=>{calls.push({type:"fail",args});return "pending";},
  recoverExpired:async limit=>{calls.push({type:"recover",limit});return 3;},
  checkReadiness:async()=>({ready:true})
 };
 const storage={bucket:"executive-visuals-media",checkReadiness:async()=>({ready:true,storage:"private",provider:"neon-object-storage"}),remove:async path=>{calls.push({type:"remove",path});if(removeError)throw removeError;return removeResult;}};
 return{worker:createNeonVideoTransformationEvidenceCleanupWorker({repository,storage,workerId:"staging-evidence-cleanup"}),calls};
}

test("deletes the private object and completes only with the claimed lease token",async()=>{
 const {worker,calls}=fixture({complete:true});
 const result=await worker.runCycle();
 assert.deepEqual(result,{claimed:true,finished:true,status:"succeeded"});
 assert.equal(calls.find(x=>x.type==="remove").path,task.objectPath);
 assert.deepEqual(calls.find(x=>x.type==="complete").args,{cleanupId:task.cleanupId,workerId:"staging-evidence-cleanup",leaseToken:task.leaseToken});
 assert.equal(calls.some(x=>x.type==="fail"),false);
});

test("records transient deletion failures with bounded exponential retry delay",async()=>{
 const {worker,calls}=fixture({removeError:Object.assign(new Error("temporary"),{code:"NEON_STORAGE_HTTP_503"})});
 const result=await worker.runCycle();
 assert.deepEqual(result,{claimed:true,finished:false,status:"pending"});
 const failure=calls.find(x=>x.type==="fail").args;
 assert.equal(failure.cleanupId,task.cleanupId);
 assert.equal(failure.leaseToken,task.leaseToken);
 assert.equal(failure.errorCode,"NEON_STORAGE_HTTP_503");
 assert.equal(failure.retryDelaySeconds,60);
});

test("uses the durable lease recovery operation",async()=>{
 const {worker,calls}=fixture();
 assert.equal(await worker.recoverExpired(25),3);
 assert.deepEqual(calls.find(x=>x.type==="recover"),{type:"recover",limit:25});
});

test("requires both database and private storage readiness",async()=>{
 const {worker}=fixture();
 assert.equal((await worker.checkReadiness()).ready,true);
});

test("refuses to delete a cleanup key outside the claimed actor evidence namespace",async()=>{
 const {worker,calls}=fixture();
 const repository={claim:async()=>({...task,objectPath:"99999999-9999-4999-8999-999999999999/private/other.mp4"}),
  complete:async()=>true,fail:async args=>{calls.push({type:"fail",args});return"dead_letter";},
  recoverExpired:async()=>0,checkReadiness:async()=>({ready:true})};
 const guarded=createNeonVideoTransformationEvidenceCleanupWorker({repository,
  storage:{bucket:"executive-visuals-media",checkReadiness:async()=>({ready:true,storage:"private",provider:"neon-object-storage"}),
   remove:async path=>calls.push({type:"remove",path})},workerId:"staging-evidence-cleanup"});
 const result=await guarded.runCycle();
 assert.equal(result.status,"dead_letter");
 assert.equal(calls.some(x=>x.type==="remove"),false);
 assert.equal(calls.find(x=>x.type==="fail").args.errorCode,"CLEANUP_OBJECT_SCOPE_INVALID");
});

test("does not mark cleanup complete when storage fails to confirm deletion",async()=>{
 const {worker,calls}=fixture({removeResult:false});
 const result=await worker.runCycle();
 assert.equal(result.finished,false);
 assert.equal(result.status,"pending");
 const failure=calls.find(x=>x.type==="fail");
 assert.equal(failure.args.errorCode,"NEON_STORAGE_DELETE_NOT_CONFIRMED");
});
