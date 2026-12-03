import test from "node:test";
import assert from "node:assert/strict";
import {createNeonWorkflowAssetMediaWorker} from "../neon-workflow-asset-media-worker.mjs";

const workerId="123e4567-e89b-42d3-a456-426614174000";
function fixture(){
 const calls=[];
 const repository={
  async claim(...args){calls.push(["claim",...args]);return null;},
  async renew(...args){calls.push(["renew",...args]);return true;},
  async assertLease(...args){calls.push(["assert",...args]);return true;},
  async cancellationRequested(...args){calls.push(["cancel-check",...args]);return false;},
  async finish(...args){calls.push(["finish",...args]);return true;},
  async recover(...args){calls.push(["recover",...args]);return 2;},
  async reservePublication(){return{assetId:workerId,objectPath:""};},
  async finalizePublication(){return{};},
  async getAsset(){return{};},
  async enqueueObjectCleanup(){return true;}
 };
 const storage={bucket:"private-media",async createSignedUrl(){return"https://private.example";},
  async verifyObject(){return true;},async uploadFile(){return{};},async remove(){return true;}};
 return{calls,repository,storage};
}

test("composes the shared FFmpeg executor behind a dedicated UUID worker identity",async()=>{
 const f=fixture();
 const worker=createNeonWorkflowAssetMediaWorker({workerId,repository:f.repository,storage:f.storage,ffmpeg:"ffmpeg",ffprobe:"ffprobe"});
 assert.equal(worker.workerId,workerId);
 assert.deepEqual(await worker.runCycle(),{claimed:false});
 assert.deepEqual(f.calls,[["claim",workerId,90]]);
 assert.equal(await worker.recoverExpired(10),2);
 assert.deepEqual(f.calls[1],["recover",10]);
});

test("rejects incomplete queue and private storage contracts",()=>{
 assert.throws(()=>createNeonWorkflowAssetMediaWorker({workerId,repository:{},storage:{}}),/repository\.claim/);
 const f=fixture();
 assert.throws(()=>createNeonWorkflowAssetMediaWorker({workerId,repository:f.repository,storage:{}}),/private Neon object storage/);
});

test("requires an explicit UUID worker identity",()=>{
 const f=fixture();
 assert.throws(()=>createNeonWorkflowAssetMediaWorker({workerId:"worker-name",repository:f.repository,storage:f.storage}),/UUID identity/);
});
