import test from "node:test";
import assert from "node:assert/strict";
import { createCloudMediaWorker } from "../cloud-media-worker.mjs";
import { CLOUD_MEDIA_JOB_TYPES } from "../cloud-media-job-types.mjs";

test("cloud media worker composes the leased queue and injected media executor", async () => {
  const calls = [];
  let claimedTypes;
  const queue = {
    async claim(workerId, leaseSeconds, jobTypes) { calls.push("claim"); claimedTypes = jobTypes; return null; },
    async renew() { return true; },
    async assertLease() { return true; },
    async finish() { return true; },
    async recover(limit) { calls.push("recover:" + limit); return 2; }
  };
  const worker = createCloudMediaWorker({
    workerId: "media-worker-a",
    queue,
    assetService: { assets: {} },
    mediaIO: {},
    execute: async () => ({ ok: true })
  });
  assert.deepEqual(await worker.runCycle({ onEvent: event => calls.push(event.type) }), { claimed: false });
  assert.strictEqual(claimedTypes, CLOUD_MEDIA_JOB_TYPES);
  assert.equal(Object.isFrozen(claimedTypes), true);
  assert.equal(await worker.recoverExpired(25), 2);
  assert.deepEqual(calls, ["claim", "recover:25"]);
});

test("cloud media worker requires an explicit stable worker identity", () => {
  assert.throws(
    () => createCloudMediaWorker({ workerId: " " }),
    /worker ID/
  );
});

test("cloud media worker forwards owner cancellation to the generic worker",async()=>{
 const calls=[];const queue={
  async claim(){return{id:"media-job",lease_token:"11111111-1111-4111-8111-111111111111"};},
  async cancellationRequested(){calls.push("cancel-check");return true;},
  async renew(){return true;},async assertLease(){return true;},
  async finish(id,worker,status,output,error){calls.push(status);return true;},async recover(){return 0;}
 };
 let executed=false;
 const worker=createCloudMediaWorker({workerId:"media-worker-cancel",queue,assetService:{assets:{}},mediaIO:{},execute:async()=>{executed=true;return{};}});
 const result=await worker.runCycle();
 assert.equal(result.status,"cancelled");assert.equal(executed,false);assert.deepEqual(calls,["cancel-check","cancelled"]);
});

test("cloud media worker exposes bounded durable storage cleanup reconciliation",async()=>{
 const calls=[];
 const expected={examined:3,removed:2,results:[{id:"cleanup-1",removed:true},{id:"cleanup-2",removed:true},{id:"cleanup-3",removed:false,retryScheduled:true}]};
 const worker=createCloudMediaWorker({
  workerId:"media-worker-cleanup",
  queue:{async claim(){return null;},async renew(){return true;},async assertLease(){return true;},async finish(){return true;},async recover(){return 0;}},
  assetService:{assets:{async reconcilePendingStorageCleanup(options){calls.push(options);return expected;}}},
  mediaIO:{},execute:async()=>({})
 });
 assert.strictEqual(await worker.reconcileStorageCleanup(37),expected);
 assert.deepEqual(calls,[{limit:37}]);
});

test("cloud media worker cleanup reconciliation is a safe no-op when the adapter has no cleanup outbox",async()=>{
 const worker=createCloudMediaWorker({
  workerId:"media-worker-no-cleanup",
  queue:{async claim(){return null;},async renew(){return true;},async assertLease(){return true;},async finish(){return true;},async recover(){return 0;}},
  assetService:{assets:{}},mediaIO:{},execute:async()=>({})
 });
 assert.deepEqual(await worker.reconcileStorageCleanup(10),{examined:0,removed:0,results:[]});
});

test("cloud media worker does not hide durable cleanup reconciliation failures",async()=>{
 const failure=Object.assign(new Error("cleanup ledger unavailable"),{code:"CLEANUP_LEDGER_UNAVAILABLE"});
 const worker=createCloudMediaWorker({
  workerId:"media-worker-cleanup-error",
  queue:{async claim(){return null;},async renew(){return true;},async assertLease(){return true;},async finish(){return true;},async recover(){return 0;}},
  assetService:{assets:{async reconcilePendingStorageCleanup(){throw failure;}}},
  mediaIO:{},execute:async()=>({})
 });
 await assert.rejects(worker.reconcileStorageCleanup(10),error=>error===failure);
});

test("cloud media worker clamps cleanup batches before calling injected repositories",async()=>{
 const calls=[];
 const worker=createCloudMediaWorker({
  workerId:"media-worker-cleanup-bounds",
  queue:{async claim(){return null;},async renew(){return true;},async assertLease(){return true;},async finish(){return true;},async recover(){return 0;}},
  assetService:{assets:{async reconcilePendingStorageCleanup(options){calls.push(options.limit);return{examined:0,removed:0,results:[]};}}},
  mediaIO:{},execute:async()=>({})
 });
 await worker.reconcileStorageCleanup(-5);
 await worker.reconcileStorageCleanup(1000);
 await worker.reconcileStorageCleanup(2.5);
 assert.deepEqual(calls,[1,100,20]);
});
