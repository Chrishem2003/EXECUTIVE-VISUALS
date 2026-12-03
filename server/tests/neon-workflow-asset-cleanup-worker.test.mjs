import test from "node:test";
import assert from "node:assert/strict";
import {createNeonWorkflowAssetCleanupWorker} from "../neon-workflow-asset-cleanup-worker.mjs";

const workerId="823e4567-e89b-42d3-a456-426614174000";
const ownerId="123e4567-e89b-42d3-a456-426614174000";
const projectId="223e4567-e89b-42d3-a456-426614174000";
const assetId="323e4567-e89b-42d3-a456-426614174000";
const leaseToken="423e4567-e89b-42d3-a456-426614174000";
const objectPath=ownerId+"/"+projectId+"/"+assetId+"/source.mp4";
function fixture({rows=[{assetId,ownerId,projectId,objectPath,uploadState:"cancelled",leaseToken,attempt:1}],objectRows=[],remove=true,complete=true,retry=true,objectComplete=true,objectRetry=true}={}){
 const calls=[];
 const repository={
  async claimCleanup(input){calls.push(["claim",input]);return rows;},
  async completeCleanup(input){calls.push(["complete",input]);return complete;},
  async retryCleanup(input){calls.push(["retry",input]);return retry;},
  async claimObjectCleanup(input){calls.push(["claim-object",input]);return objectRows;},
  async completeObjectCleanup(input){calls.push(["complete-object",input]);return objectComplete;},
  async retryObjectCleanup(input){calls.push(["retry-object",input]);return objectRetry;}
 };
 const storage={async remove(path){calls.push(["remove",path]);if(remove instanceof Error)throw remove;return remove;}};
 return{worker:createNeonWorkflowAssetCleanupWorker({workerId,repository,storage,onEvent:event=>calls.push(["event",event])}),calls};
}

test("claims cancelled upload, removes its exact private object and completes with the current lease",async()=>{
 const f=fixture();
 const result=await f.worker.runCycle();
 assert.deepEqual(result,{claimed:true,finished:true,status:"completed",completed:1,retried:0,objectsCompleted:0,objectsRetried:0});
 assert.deepEqual(f.calls[0],["claim",{workerId,leaseSeconds:90,limit:25}]);
 assert.deepEqual(f.calls[1],["claim-object",{workerId,leaseSeconds:90,limit:24}]);
 assert.deepEqual(f.calls[2],["remove",objectPath]);
 assert.deepEqual(f.calls[3],["complete",{assetId,workerId,leaseToken}]);
 assert.equal(f.calls.some(x=>x[0]==="retry"),false);
});

test("retries storage failures without acknowledging cleanup completion",async()=>{
 const f=fixture({remove:Object.assign(new Error("private storage timeout"),{code:"storage_timeout"})});
 const result=await f.worker.runCycle();
 assert.deepEqual(result,{claimed:true,finished:true,status:"retry_recorded",completed:0,retried:1,objectsCompleted:0,objectsRetried:0});
 assert.deepEqual(f.calls[3],["retry",{assetId,workerId,leaseToken,errorCode:"STORAGE_TIMEOUT"}]);
 assert.equal(f.calls.some(x=>x[0]==="complete"),false);
});

test("fails closed when the cleanup lease is lost after object deletion",async()=>{
 const f=fixture({complete:false});
 await assert.rejects(f.worker.runCycle(),error=>error.code==="NEON_WORKFLOW_ASSET_CLEANUP_LEASE_LOST");
 assert.equal(f.calls.some(x=>x[0]==="retry"),false);
});

test("does not delete an object when the claim has a mismatched tenant path",async()=>{
 const f=fixture({rows:[{assetId,ownerId,projectId,objectPath:"other-owner/"+projectId+"/"+assetId+"/source.mp4",uploadState:"cancelled",leaseToken,attempt:1}]});
 await assert.rejects(f.worker.runCycle(),error=>error.code==="NEON_WORKFLOW_ASSET_CLEANUP_INVALID_CLAIM");
 assert.equal(f.calls.some(x=>x[0]==="remove"),false);
});

test("returns idle when no expired or cancelled upload intents are claimable",async()=>{
 const f=fixture({rows:[]});
 assert.deepEqual(await f.worker.runCycle(),{claimed:false,finished:false,status:"idle"});
 assert.equal(f.calls.some(x=>x[0]==="remove"),false);
});

test("reclaims expired leases through the atomic claim RPC rather than an unfenced local sweep",async()=>{
 const f=fixture({rows:[]});
 assert.equal(await f.worker.recoverExpired(),0);
 assert.deepEqual(await f.worker.runCycle(),{claimed:false,finished:false,status:"idle"});
});

test("validates worker identity, repository methods and private storage",()=>{
 assert.throws(()=>createNeonWorkflowAssetCleanupWorker({workerId:"not-a-uuid"}),/UUID identity/);
 assert.throws(()=>createNeonWorkflowAssetCleanupWorker({workerId,repository:{},storage:{remove:async()=>true}}),/repository.claimCleanup/);
 assert.throws(()=>createNeonWorkflowAssetCleanupWorker({workerId,repository:{claimCleanup(){},completeCleanup(){},retryCleanup(){}},storage:{}}),/private object removal/);
});

test("removes orphan derivative objects from the durable cleanup outbox",async()=>{
 const cleanupId="523e4567-e89b-42d3-a456-426614174000";
 const attemptId="623e4567-e89b-42d3-a456-426614174000";
 const derivativePath=ownerId+"/"+projectId+"/"+assetId+"/attempt-"+attemptId+".mp4";
 const f=fixture({rows:[],objectRows:[{id:cleanupId,ownerId,projectId,objectPath:derivativePath,leaseToken,attempt:1}]});
 const result=await f.worker.runCycle();
 assert.deepEqual(result,{claimed:true,finished:true,status:"completed",completed:0,retried:0,objectsCompleted:1,objectsRetried:0});
 assert.ok(f.calls.some(x=>x[0]==="remove"&&x[1]===derivativePath));
 assert.ok(f.calls.some(x=>x[0]==="complete-object"&&x[1].id===cleanupId&&x[1].leaseToken===leaseToken));
});

test("does not delete orphan derivative objects with an unsafe path",async()=>{
 const cleanupId="523e4567-e89b-42d3-a456-426614174000";
 const f=fixture({rows:[],objectRows:[{id:cleanupId,ownerId,projectId,objectPath:"other/"+projectId+"/"+assetId+"/attempt-"+leaseToken+".mp4",leaseToken,attempt:1}]});
 await assert.rejects(f.worker.runCycle(),error=>error.code==="NEON_WORKFLOW_ASSET_CLEANUP_INVALID_CLAIM");
 assert.equal(f.calls.some(x=>x[0]==="remove"),false);
});

test("records orphan derivative storage failures for bounded retry",async()=>{
 const cleanupId="523e4567-e89b-42d3-a456-426614174000";
 const attemptId="623e4567-e89b-42d3-a456-426614174000";
 const derivativePath=ownerId+"/"+projectId+"/"+assetId+"/attempt-"+attemptId+".mp4";
 const f=fixture({rows:[],objectRows:[{id:cleanupId,ownerId,projectId,objectPath:derivativePath,leaseToken,attempt:2}],
  remove:Object.assign(new Error("storage unavailable"),{code:"storage_timeout"})});
 const result=await f.worker.runCycle();
 assert.equal(result.objectsRetried,1);
 assert.ok(f.calls.some(x=>x[0]==="retry-object"&&x[1].id===cleanupId&&x[1].errorCode==="STORAGE_TIMEOUT"));
});
