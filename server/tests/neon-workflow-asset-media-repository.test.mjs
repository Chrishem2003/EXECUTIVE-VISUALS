import test from "node:test";
import assert from "node:assert/strict";
import {createNeonWorkflowAssetMediaRepository} from "../neon-workflow-asset-media-repository.mjs";

const ownerId="123e4567-e89b-42d3-a456-426614174000";
const projectId="223e4567-e89b-42d3-a456-426614174000";
const sourceAssetId="323e4567-e89b-42d3-a456-426614174000";
const jobId="423e4567-e89b-42d3-a456-426614174000";
const leaseToken="523e4567-e89b-42d3-a456-426614174000";
const assetId="623e4567-e89b-42d3-a456-426614174000";
const objectPath=ownerId+"/"+projectId+"/"+assetId+"/attempt-723e4567-e89b-42d3-a456-426614174000.mp4";
function makeRepo(handler){
 const calls=[];
 const pool={async query(sql,values){calls.push({sql,values});return handler(sql,values);}};
 const assetsRepository={async get(input){return{...input,id:input.assetId,state:"ready"};},async enqueueObjectCleanup(input){calls.push({cleanup:input});return true;}};
 return{repo:createNeonWorkflowAssetMediaRepository({pool,assetsRepository}),calls};
}

test("enqueues bounded safe media operations with a stable idempotency key",async()=>{
 const f=makeRepo(()=>({rows:[{job_id:jobId,state:"pending",job_type:"media.thumbnail",created_at:"2026-12-03T00:00:00Z",replayed:false}]}));
 const result=await f.repo.enqueueJob({jobId,ownerId,projectId,sourceAssetId,jobType:"media.thumbnail",input:{width:640},idempotencyKey:"thumb-v1"});
 assert.deepEqual(result,{id:jobId,state:"pending",jobType:"media.thumbnail",createdAt:"2026-12-03T00:00:00Z",replayed:false});
 assert.match(f.calls[0].sql,/enqueue_workflow_asset_media_job_v1/);
 assert.equal(f.calls[0].values[6],"thumb-v1");
});

test("rejects provider-backed or unsupported operations before SQL",async()=>{
 const f=makeRepo(()=>({rows:[]}));
 await assert.rejects(f.repo.enqueueJob({jobId,ownerId,projectId,sourceAssetId,jobType:"media.video-ai-upscale",input:{},idempotencyKey:"ai"}),error=>error.code==="WORKFLOW_ASSET_MEDIA_OPERATION_UNSUPPORTED");
 assert.equal(f.calls.length,0);
});

test("claims a worker lease and maps queue identity for the shared media executor",async()=>{
 const f=makeRepo(()=>({rows:[{id:jobId,owner_id:ownerId,project_id:projectId,job_type:"media.proxy",input:{height:720},lease_owner:"media-worker",lease_token:leaseToken,attempt:1}]}));
 const job=await f.repo.claim("media-worker",90);
 assert.deepEqual(job,{id:jobId,owner_id:ownerId,project_id:projectId,job_type:"media.proxy",input:{height:720},lease_owner:"media-worker",lease_token:leaseToken,attempt:1});
 assert.match(f.calls[0].sql,/claim_workflow_asset_media_job_v1/);
});

test("fences lease renewal, assertion, cancellation and job completion through RPCs",async()=>{
 const f=makeRepo((sql)=>({rows:[{renewed:true,valid:true,requested:false,finished:true}]}));
 assert.equal(await f.repo.renew(jobId,"media-worker",90,leaseToken),true);
 assert.equal(await f.repo.assertLease(jobId,"media-worker",leaseToken),true);
 assert.equal(await f.repo.cancellationRequested(jobId,"media-worker",leaseToken),false);
 assert.equal(await f.repo.finish(jobId,"media-worker","succeeded",{assetId},null,leaseToken),true);
 assert.ok(f.calls.some(x=>x.sql.includes("finish_workflow_asset_media_job_v1")));
});

test("stores generic user-safe error messages rather than worker paths",async()=>{
 const f=makeRepo(()=>({rows:[{finished:true}]}));
 await f.repo.finish(jobId,"media-worker","failed",null,{code:"FFMPEG_FAILED",message:"/tmp/private/tenant/file.mov"},leaseToken);
 assert.equal(f.calls[0].values[6],"Media processing failed. Review worker diagnostics for the internal failure details.");
});

test("lists and cancels only the requested project jobs",async()=>{
 const f=makeRepo((sql)=>sql.includes("list_workflow_asset_media_jobs_v1")
  ?{rows:[{id:jobId,source_asset_id:sourceAssetId,job_type:"media.thumbnail",state:"succeeded",attempts:1,result:{assetId},created_at:"now",updated_at:"now"}]}
  :{rows:[{cancelled:true}]});
 const rows=await f.repo.listJobs({ownerId,projectId,limit:20});
 assert.equal(rows[0].id,jobId);
 assert.equal(await f.repo.cancelJob({jobId,ownerId,projectId}),true);
 assert.ok(f.calls[0].sql.includes("list_workflow_asset_media_jobs_v1"));
 assert.deepEqual(f.calls[1].values,[jobId,ownerId,projectId]);
});

test("reserves and finalizes derivative publication with the current lease fence",async()=>{
 const f=makeRepo((sql)=>sql.includes("reserve_workflow_asset_media_publication_v1")
  ?{rows:[{asset_id:assetId,object_path:objectPath,state:"reserved"}]}
  :{rows:[{id:assetId,owner_id:ownerId,project_id:projectId,object_path:objectPath,media_type:"video/mp4",byte_size:120,sha256:"a".repeat(64),original_name:"proxy.mp4",metadata:{},state:"ready",derivative_of:sourceAssetId}]});
 const reserved=await f.repo.reservePublication({jobId,workerId:"media-worker",leaseToken,publicationKey:"output-v1",assetId,objectPath,ownerId,projectId,sourceAssetId,mediaType:"video/mp4",byteSize:120,sha256:"a".repeat(64),originalName:"proxy.mp4",metadata:{}});
 assert.deepEqual(reserved,{assetId,objectPath,state:"reserved"});
 const published=await f.repo.finalizePublication({jobId,workerId:"media-worker",leaseToken,publicationKey:"output-v1",assetId,objectPath,sha256:"a".repeat(64)});
 assert.equal(published.derivativeOf,sourceAssetId);
 assert.equal(published.state,"ready");
});

test("delegates private source reads and durable orphan cleanup to the asset repository",async()=>{
 const f=makeRepo(()=>({rows:[]}));
 assert.equal((await f.repo.getAsset({ownerId,projectId,assetId:sourceAssetId})).state,"ready");
 assert.equal(await f.repo.enqueueObjectCleanup({ownerId,projectId,objectPath}),true);
 assert.deepEqual(f.calls[0].cleanup,{ownerId,projectId,objectPath});
});
