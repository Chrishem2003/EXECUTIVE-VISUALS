import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { Pool } from "pg";
import { createCorePostgresRuntimeRepository, CorePostgresRuntimeTransitionError } from "../core-postgres-runtime-repository.mjs";
import { createCorePostgresProjectRepository } from "../core-postgres-project-repository.mjs";
import { createCorePostgresWorkerQueue } from "../core-postgres-worker-queue.mjs";

function fakePool(queryImpl){
 const calls=[];
 const client={async query(sql,values=[]){calls.push({sql,values});return queryImpl(sql,values,calls);},release(){calls.push({sql:"RELEASE"});}};
 return {calls,pool:{async connect(){return client;}}};
}
test("runtime repository registers private object metadata only with a normalized key and digest",async()=>{
 const {calls,pool}=fakePool(async(sql,values)=>sql.includes("INSERT INTO executive_visuals_core.assets")?{rows:[{id:values[0],owner_id:values[1],project_id:values[2],original_name:values[3],media_type:values[4],byte_size:values[5],sha256:values[6],storage_path:values[7],derivative_of:values[8],metadata_json:values[9],created_at:"now",deleted_at:null}]}:{rows:[]});
 const repo=createCorePostgresRuntimeRepository(pool);
 const asset=await repo.createAsset("actor-1",{id:"asset-1",projectId:"project-1",originalName:"clip.mp4",mediaType:"video/mp4",byteSize:12,sha256:"a".repeat(64),storagePath:"project-1/asset-1/clip.mp4",metadata:{verified:true}});
 assert.equal(asset.id,"asset-1");assert.equal(asset.byteSize,12);assert.equal(asset.metadata.verified,true);
 assert.ok(calls.some(x=>x.sql==="COMMIT"));
 await assert.rejects(repo.createAsset("actor-1",{id:"bad",originalName:"x",mediaType:"video/mp4",byteSize:1,sha256:"bad",storagePath:"../escape"}),/sha256/);
 await assert.rejects(repo.createAsset("actor-1",{id:"bad",originalName:"x",mediaType:"video/mp4",byteSize:1,sha256:"a".repeat(64),storagePath:"../escape"}),/storagePath/);
});
test("workflow repository snapshots canonical graph and persists idempotent run/job pair",async()=>{
 const {calls,pool}=fakePool(async(sql,values)=>{
  if(sql.includes("FROM executive_visuals_core.workflows WHERE id=$1"))return {rows:[{id:"wf-1",owner_id:"actor-1",project_id:"project-1",name:"Launch",revision:2,graph_json:'{"nodes":[]}',graph_hash:"f".repeat(64),created_at:"t",updated_at:"t"}]};
  if(sql.includes("INSERT INTO executive_visuals_core.jobs"))return {rows:[{id:values[0],owner_id:values[1],project_id:values[2],job_type:"workflow.execute",status:"queued",progress:0,input_json:values[3],idempotency_key:values[4],attempt_count:0,max_attempts:values[5],created_at:"t",updated_at:"t"}]};
  if(sql.includes("INSERT INTO executive_visuals_core.workflow_runs"))return {rows:[{id:values[0],workflow_id:values[1],owner_id:values[2],project_id:values[3],workflow_revision:values[4],snapshot_hash:values[5],snapshot_json:values[6],status:"queued",job_id:values[7],created_at:"t",updated_at:"t"}]};
  return {rows:[]};
 });
 const repo=createCorePostgresRuntimeRepository(pool,{idFactory:()=> "generated"});
 const queued=await repo.enqueueWorkflowRun("actor-1",{workflowId:"wf-1",runId:"run-1",jobId:"job-1",idempotencyKey:"request-1"});
 assert.equal(queued.run.id,"run-1");assert.equal(queued.job.id,"job-1");assert.equal(queued.job.input.runId,"run-1");assert.equal(queued.replayed,false);
 assert.ok(calls.some(x=>x.sql==="COMMIT"));
 assert.ok(calls.some(x=>x.sql.includes("workflow.queued")));
});
test("idempotency replay rejects a key already bound to another workflow",async()=>{
 const {pool}=fakePool(async(sql,values)=>{
  if(sql.includes("FROM executive_visuals_core.workflows WHERE id=$1"))return {rows:[{id:"wf-new",owner_id:"actor-1",project_id:"project-1",name:"New",revision:1,graph_json:"{}",graph_hash:"a".repeat(64),created_at:"t",updated_at:"t"}]};
  if(sql.includes("INSERT INTO executive_visuals_core.jobs"))return {rows:[]};
  if(sql.includes("FROM executive_visuals_core.jobs WHERE owner_id=$1"))return {rows:[{id:"job-existing",owner_id:"actor-1",project_id:"project-1",job_type:"workflow.execute",status:"queued",progress:0,input_json:JSON.stringify({workflowId:"wf-old"}),idempotency_key:"same-key",attempt_count:0,max_attempts:2,created_at:"t",updated_at:"t"}]};
  return {rows:[]};
 });
 const repo=createCorePostgresRuntimeRepository(pool);
 await assert.rejects(repo.enqueueWorkflowRun("actor-1",{workflowId:"wf-new",idempotencyKey:"same-key"}),error=>error instanceof CorePostgresRuntimeTransitionError&&error.code==="CORE_POSTGRES_IDEMPOTENCY_CONFLICT");
});
test("idempotency replay rejects a job payload bound to a different run",async()=>{
 const {pool}=fakePool(async(sql,values)=>{
  if(sql.includes("FROM executive_visuals_core.workflows WHERE id=$1"))return {rows:[{id:"wf-1",owner_id:"actor-1",project_id:"project-1",name:"Workflow",revision:1,graph_json:"{}",graph_hash:"a".repeat(64),created_at:"t",updated_at:"t"}]};
  if(sql.includes("INSERT INTO executive_visuals_core.jobs"))return {rows:[]};
  if(sql.includes("FROM executive_visuals_core.jobs WHERE owner_id=$1"))return {rows:[{id:"job-existing",owner_id:"actor-1",project_id:"project-1",job_type:"workflow.execute",status:"queued",progress:0,input_json:JSON.stringify({workflowId:"wf-1",runId:"run-old"}),idempotency_key:"same-key",attempt_count:0,max_attempts:2,created_at:"t",updated_at:"t"}]};
  if(sql.includes("FROM executive_visuals_core.workflow_runs WHERE job_id=$1"))return {rows:[{id:"run-existing",workflow_id:"wf-1",owner_id:"actor-1",project_id:"project-1",workflow_revision:1,snapshot_hash:"a".repeat(64),snapshot_json:"{}",status:"queued",job_id:"job-existing",created_at:"t",updated_at:"t"}]};
  return {rows:[]};
 });
 const repo=createCorePostgresRuntimeRepository(pool);
 await assert.rejects(repo.enqueueWorkflowRun("actor-1",{workflowId:"wf-1",runId:"run-new",idempotencyKey:"same-key"}),error=>error instanceof CorePostgresRuntimeTransitionError&&error.code==="CORE_POSTGRES_IDEMPOTENCY_CONFLICT");
});
test("workflow run and node transitions reject illegal terminal rewrites",async()=>{
 let runStatus="running",nodeStatus="completed";
 const {pool}=fakePool(async(sql,values)=>{
  if(sql.includes("SELECT status,job_id FROM executive_visuals_core.workflow_runs"))return {rows:[{status:runStatus,job_id:"job-1"}]};
  if(sql.includes("UPDATE executive_visuals_core.workflow_runs")){runStatus=values[1];return {rows:[{id:"run-1",workflow_id:"wf-1",owner_id:"actor-1",project_id:"project-1",workflow_revision:1,snapshot_hash:"h",snapshot_json:"{}",status:runStatus,job_id:"job-1",created_at:"t",updated_at:"t"}]};}
  if(sql.includes("SELECT id FROM executive_visuals_core.workflow_runs"))return {rows:[{id:"run-1"}]};
  if(sql.includes("SELECT id,status,attempt FROM executive_visuals_core.workflow_node_runs"))return {rows:[{id:"node-1",status:nodeStatus,attempt:1}]};
  return {rows:[]};
 });
 const repo=createCorePostgresRuntimeRepository(pool);
 const transitioned=await repo.transitionWorkflowRun("actor-1","run-1","completed",{expectedStatus:"running"});
 assert.equal(transitioned.status,"completed");
 await assert.rejects(repo.saveWorkflowNodeRun("actor-1",{runId:"run-1",nodeId:"node-1",status:"running"}),CorePostgresRuntimeTransitionError);
});
test("runtime API repository integration enforces tenant scope, idempotency, run and usage persistence",{skip:!process.env.CORE_POSTGRES_TEST_URL},async()=>{
 const pool=new Pool({connectionString:process.env.CORE_POSTGRES_TEST_URL,max:1,ssl:false});
 const repo=createCorePostgresRuntimeRepository(pool);
 const queue=createCorePostgresWorkerQueue({pool});
 const projects=createCorePostgresProjectRepository(pool);
 const suffix=randomUUID();
 const projectId="batch377-"+suffix,workflowId="batch377-wf-"+suffix;
 try{
  await repo.ensureActorIdentity("rls-owner-a",{email:"rls-owner-a@example.invalid",authSource:"supabase"});
  await repo.ensureActorIdentity("rls-other-b",{email:"rls-other-b@example.invalid",authSource:"supabase"});
  await projects.createProject("rls-owner-a",{id:projectId,name:"Batch 377 integration",settings:{}});
  const asset=await repo.createAsset("rls-owner-a",{id:"batch377-asset-"+suffix,projectId,originalName:"frame.png",mediaType:"image/png",byteSize:8,sha256:"b".repeat(64),storagePath:projectId+"/assets/frame.png",metadata:{fixture:true}});
  assert.equal((await repo.getAsset("rls-owner-a",asset.id)).id,asset.id);
  assert.equal(await repo.getAsset("rls-other-b",asset.id),null);
  const graph={nodes:[{id:"approval",kind:"approval"}],edges:[]};
  const workflow=await repo.createWorkflow("rls-owner-a",{id:workflowId,projectId,name:"Batch 377 workflow",graph});
  assert.equal(workflow.graphHash.length,64);
  assert.equal((await repo.getWorkflow("rls-other-b",workflowId)),null);
  const first=await repo.enqueueWorkflowRun("rls-owner-a",{workflowId,idempotencyKey:"batch377-"+suffix});
  const replay=await repo.enqueueWorkflowRun("rls-owner-a",{workflowId,idempotencyKey:"batch377-"+suffix});
  assert.equal(first.replayed,false);assert.equal(replay.replayed,true);assert.equal(replay.run.id,first.run.id);assert.equal(replay.job.id,first.job.id);
  const claimed=await queue.claim("batch377-runtime-worker",{leaseSeconds:60,jobTypes:["workflow.execute"]});
  assert.equal(claimed.id,first.job.id);assert.equal(claimed.input.runId,first.run.id);
  const pending=await repo.saveWorkflowNodeRun("rls-owner-a",{runId:first.run.id,nodeId:"approval",status:"pending",input:{prompt:"approved source only"}});
  assert.equal(pending.status,"pending");
  const running=await repo.saveWorkflowNodeRun("rls-owner-a",{runId:first.run.id,nodeId:"approval",status:"running",attempt:1,input:{prompt:"approved source only"}});
  assert.equal(running.status,"running");
  const done=await repo.saveWorkflowNodeRun("rls-owner-a",{runId:first.run.id,nodeId:"approval",status:"completed",attempt:1,output:{approved:true}});
  assert.equal(done.status,"completed");
  const completed=await repo.transitionWorkflowRun("rls-owner-a",first.run.id,"running",{expectedStatus:"queued"});
  assert.equal(completed.status,"running");
  const final=await repo.transitionWorkflowRun("rls-owner-a",first.run.id,"completed",{expectedStatus:"running"});
  assert.equal(final.status,"completed");
  assert.equal(await queue.settle(claimed.id,"batch377-runtime-worker",claimed.leaseToken,{status:"succeeded",output:{workflowRunId:first.run.id}}),true);
  await repo.appendModelUsageEvent("rls-owner-a",{projectId,jobId:first.job.id,workflowRunId:first.run.id,nodeId:"approval",provider:"test",capability:"approval",model:"fixture",durationMs:1,usage:{totalTokens:0}});
  const details=await repo.getWorkflowRun("rls-owner-a",first.run.id);
  assert.equal(details.status,"completed");assert.equal(details.nodes.length,1);assert.equal(details.job.status,"succeeded");
  assert.equal(await repo.getWorkflowRun("rls-other-b",first.run.id),null);
  await assert.rejects(repo.createWorkflow("rls-other-b",{id:"batch377-denied-"+suffix,projectId,name:"Denied",graph}),/permission|denied|violat|new row/i);
 }finally{await pool.end();}
});
