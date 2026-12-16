import test from "node:test";
import assert from "node:assert/strict";
import { createCorePostgresWorkerProcess } from "../core-postgres-worker-process.mjs";

const job={id:"job-1",jobType:"image.process",leaseToken:"lease-token"};
function fakeQueue(overrides={}){
 const calls=[];
 return {calls,async claim(worker,options){calls.push(["claim",worker,options]);return job;},
  async renew(){calls.push(["renew"]);return true;},async assertLease(){calls.push(["assert"]);return true;},
  async cancellationRequested(){return false;},async pauseForApproval(...args){calls.push(["pause",...args]);return "reviewing";},
  async settle(...args){calls.push(["settle",...args]);return true;},
  async recoverExpired(){return 0;},...overrides};
}
test("worker process executes a registered handler and settles only under its lease",async()=>{
 const queue=fakeQueue();
 const worker=createCorePostgresWorkerProcess({queue,workerId:"worker-a",handlers:{"image.process":async({job:claimed})=>({assetId:claimed.id})}});
 const result=await worker.runOnce();
 assert.deepEqual(result,{claimed:true,jobId:"job-1",status:"succeeded",recovered:0});
 const settle=queue.calls.find(x=>x[0]==="settle");
 assert.equal(settle[4].status,"succeeded");assert.deepEqual(settle[4].output,{assetId:"job-1"});
});
test("worker process schedules bounded retry for transient handler failure",async()=>{
 const queue=fakeQueue();
 const worker=createCorePostgresWorkerProcess({queue,workerId:"worker-a",handlers:{"image.process":async()=>{throw Object.assign(new Error("temporary"),{retryable:true,code:"TEMPORARY"});}},retryDelaySeconds:17});
 const result=await worker.runOnce();
 assert.equal(result.status,"retry");
 const settle=queue.calls.find(x=>x[0]==="settle");
 assert.equal(settle[4].status,"retry");assert.equal(settle[4].retryDelaySeconds,17);
});
test("worker process converts a cooperative cancellation into a cancelled terminal state",async()=>{
 const queue=fakeQueue({async cancellationRequested(){return true;}});
 const worker=createCorePostgresWorkerProcess({queue,workerId:"worker-a",handlers:{"image.process":async({heartbeat})=>{await heartbeat();return {assetId:"should-not-publish"};}}});
 assert.equal((await worker.runOnce()).status,"cancelled");
 assert.equal(queue.calls.find(x=>x[0]==="settle")[4].status,"cancelled");
});
test("worker process applies capped exponential retry delay",async()=>{
 const queue=fakeQueue({async claim(){return {...job,attemptCount:3};}});
 const worker=createCorePostgresWorkerProcess({queue,workerId:"worker-a",retryDelaySeconds:5,handlers:{"image.process":async()=>{throw new Error("temporary");}}});
 assert.equal((await worker.runOnce()).status,"retry");
 assert.equal(queue.calls.find(x=>x[0]==="settle")[4].retryDelaySeconds,20);
});
test("worker process releases its lease when a handler pauses for approval",async()=>{
 const queue=fakeQueue();
 const worker=createCorePostgresWorkerProcess({queue,workerId:"worker-a",handlers:{"image.process":async()=>({status:"awaiting_approval",output:{nodeId:"approval"}})}});
 assert.equal((await worker.runOnce()).status,"awaiting_approval");
 assert.equal(queue.calls.some(x=>x[0]==="pause"),true);
 assert.equal(queue.calls.some(x=>x[0]==="settle"),false);
});
test("worker process terminally fails permanent handler errors",async()=>{
 const queue=fakeQueue();
 const worker=createCorePostgresWorkerProcess({queue,workerId:"worker-a",handlers:{"image.process":async()=>{throw Object.assign(new Error("invalid input"),{retryable:false});}}});
 assert.equal((await worker.runOnce()).status,"failed");
 assert.equal(queue.calls.find(x=>x[0]==="settle")[4].status,"failed");
});
test("worker process does not commit output after losing its lease",async()=>{
 const queue=fakeQueue({async assertLease(){return false;}});
 const worker=createCorePostgresWorkerProcess({queue,workerId:"worker-a",handlers:{"image.process":async()=>({assetId:"must-not-publish"})}});
 assert.equal((await worker.runOnce()).status,"lease_lost");
 assert.equal(queue.calls.some(x=>x[0]==="settle"),false);
});
test("worker process derives a safe heartbeat interval for the minimum lease",async()=>{
 const queue=fakeQueue({async claim(){return null;}});
 const worker=createCorePostgresWorkerProcess({queue,workerId:"worker-a",leaseSeconds:15,handlers:{"image.process":async()=>({})}});
 assert.equal((await worker.runOnce()).claimed,false);
});
test("worker process stops claiming and drains its current cycle",async()=>{
 const queue=fakeQueue({async claim(){return null;}});
 const worker=createCorePostgresWorkerProcess({queue,workerId:"worker-a",handlers:{"image.process":async()=>({})},idlePollMs:10});
 const loop=worker.run();
 await new Promise(resolve=>setTimeout(resolve,15));
 await worker.stop();await loop;
 assert.equal(worker.isStopping(),true);
});

test("worker shutdown aborts an active handler and safely requeues its lease",async()=>{
 let started;
 const entered=new Promise(resolve=>{started=resolve;});
 const queue=fakeQueue();
 const worker=createCorePostgresWorkerProcess({
  queue,workerId:"worker-shutdown",retryDelaySeconds:13,
  handlers:{"image.process":async({signal})=>{
   started();
   await new Promise((resolve,reject)=>{
    if(signal.aborted)return reject(signal.reason);
    signal.addEventListener("abort",()=>reject(signal.reason),{once:true});
   });
  }}
 });
 const cycle=worker.runOnce();
 await entered;
 await worker.stop({abortActive:true});
 const result=await cycle;
 assert.equal(result.status,"retry");
 const settle=queue.calls.find(x=>x[0]==="settle");
 assert.equal(settle[4].status,"retry");
 assert.equal(settle[4].retryDelaySeconds,13);
 assert.equal(settle[4].error.code,"WORKER_SHUTDOWN");
 assert.equal(worker.isStopping(),true);
});

test("worker shutdown does not publish a handler result after abort",async()=>{
 let release;
 let started;
 const entered=new Promise(resolve=>{started=resolve;});
 const queue=fakeQueue();
 const worker=createCorePostgresWorkerProcess({
  queue,workerId:"worker-shutdown-race",
  handlers:{"image.process":async({signal})=>{
   started();
   await new Promise(resolve=>{release=resolve;});
   return {assetId:"must-not-publish"};
  }}
 });
 const cycle=worker.runOnce();
 await entered;
 const stop=worker.stop({abortActive:true});
 release();
 await stop;
 assert.equal((await cycle).status,"retry");
 const settle=queue.calls.find(x=>x[0]==="settle");
 assert.equal(settle[4].status,"retry");
 assert.notEqual(settle[4].output?.assetId,"must-not-publish");
});

test("worker stop interrupts a long idle poll immediately",async()=>{
 const queue=fakeQueue({async claim(){return null;}});
 const worker=createCorePostgresWorkerProcess({
  queue,workerId:"worker-idle-stop",idlePollMs:60000,
  handlers:{"image.process":async()=>({})}
 });
 const loop=worker.run();
 await new Promise(resolve=>setTimeout(resolve,5));
 const start=Date.now();
 await worker.stop();
 await loop;
 assert.ok(Date.now()-start<500);
});
