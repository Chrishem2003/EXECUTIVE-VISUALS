import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {createNeonWorkflowExecutionRepository} from "../neon-workflow-execution-repository.mjs";

const id="123e4567-e89b-42d3-a456-426614174000";
const runId="223e4567-e89b-42d3-a456-426614174000";
const workflowId="323e4567-e89b-42d3-a456-426614174000";
const projectId="423e4567-e89b-42d3-a456-426614174000";
const lease="523e4567-e89b-42d3-a456-426614174000";
const hash="a".repeat(64);
const snapshot={nodes:[{id:"prompt",kind:"prompt"}],edges:[]};

test("creates one durable Neon execution and validates the database receipt",async()=>{
 let call;
 const repository=createNeonWorkflowExecutionRepository({pool:{query:async(sql,values)=>{call={sql,values};return{rows:[{run_id:runId,job_id:id,status:"queued",replayed:false}]};}}});
 assert.deepEqual(await repository.create({runId,workflowId,ownerId:id,projectId,revision:2,snapshotHash:hash,snapshot,nodes:[{nodeId:"prompt"}]}),
 {runId,jobId:id,status:"queued",replayed:false});
 assert.match(call.sql,/create_workflow_execution_v1/);
 assert.deepEqual(call.values,[runId,workflowId,id,projectId,2,hash,JSON.stringify(snapshot),JSON.stringify([{nodeId:"prompt",status:"pending"}]),3]);
});

test("creation enforces UUIDs, hashes, bounded immutable snapshots and unique initial nodes",async()=>{
 let calls=0;const repository=createNeonWorkflowExecutionRepository({pool:{query:async()=>{calls++;return{rows:[]};}}});
 const base={runId,workflowId,ownerId:id,revision:1,snapshotHash:hash,snapshot,nodes:[{nodeId:"n1"}]};
 await assert.rejects(repository.create({...base,ownerId:"bad"}),/UUID/);
 await assert.rejects(repository.create({...base,snapshotHash:"bad"}),/SHA-256/);
 await assert.rejects(repository.create({...base,snapshot:[]}),/JSON object/);
 await assert.rejects(repository.create({...base,nodes:[{nodeId:"n1"},{nodeId:"n1"}]}),/unique/);
 await assert.rejects(repository.create({...base,nodes:[{nodeId:"n1",status:"running"}]}),/Initial/);
 await assert.rejects(repository.create({...base,nodes:[]}),/1–500/);
 assert.equal(calls,0);
});

test("reads only an owner-scoped execution and rejects malformed database data",async()=>{
 let values;
 const execution={run:{id:runId,ownerId:id,status:"queued"},nodes:[{nodeId:"prompt",status:"pending"}]};
 const repository=createNeonWorkflowExecutionRepository({pool:{query:async(_sql,v)=>{values=v;return{rows:[{execution}]};}}});
 assert.deepEqual(await repository.get({runId,ownerId:id}),execution);
 assert.deepEqual(values,[runId,id]);
 const hidden=createNeonWorkflowExecutionRepository({pool:{query:async()=>({rows:[{execution:null}]})}});
 assert.equal(await hidden.get({runId,ownerId:id}),null);
 const invalid=createNeonWorkflowExecutionRepository({pool:{query:async()=>({rows:[{execution:{run:{id,ownerId:id},nodes:[]}}]})}});
 await assert.rejects(invalid.get({runId,ownerId:id}),error=>error.code==="NEON_WORKFLOW_INVALID_RECEIPT");
});

test("lists only validated executions for the requested workflow owner",async()=>{
 let values;
 const rows=[{id:runId,workflowId,ownerId:id,projectId,snapshot,status:"completed"}];
 const repository=createNeonWorkflowExecutionRepository({pool:{query:async(_sql,v)=>{values=v;return{rows:[{executions:rows}]};}}});
 assert.deepEqual(await repository.list({workflowId,ownerId:id}),rows);
 assert.deepEqual(values,[workflowId,id]);
 const hidden=createNeonWorkflowExecutionRepository({pool:{query:async()=>({rows:[{executions:[]}]})}});
 assert.deepEqual(await hidden.list({workflowId,ownerId:id}),[]);
 const invalid=createNeonWorkflowExecutionRepository({pool:{query:async()=>({rows:[{executions:[{...rows[0],ownerId:projectId}]}]})}});
 await assert.rejects(invalid.list({workflowId,ownerId:id}),error=>error.code==="NEON_WORKFLOW_INVALID_RECEIPT");
});

test("approval resume requires explicit approver evidence and returns idempotent queue receipts",async()=>{
 let call;
 const repository=createNeonWorkflowExecutionRepository({pool:{query:async(sql,values)=>{call={sql,values};return{rows:[{job_id:projectId,status:"queued",replayed:false}]};}}});
 assert.deepEqual(await repository.resumeAfterApproval({
  runId,ownerId:id,nodeId:"approval",approverId:id,approvalKey:"approve-request-001",
  approvalOutput:{approved:true,approvedBy:id,approvedAt:"2026-11-30T20:00:00.000Z"}
 }),{jobId:projectId,status:"queued",replayed:false});
 assert.match(call.sql,/resume_workflow_after_approval_v1/);
 assert.deepEqual(call.values,[runId,id,"approval",id,"approve-request-001",JSON.stringify({approved:true,approvedBy:id,approvedAt:"2026-11-30T20:00:00.000Z"}),3]);
 const replay=createNeonWorkflowExecutionRepository({pool:{query:async()=>({rows:[{job_id:projectId,status:"queued",replayed:true}]})}});
 assert.equal((await replay.resumeAfterApproval({runId,ownerId:id,nodeId:"approval",approverId:id,approvalKey:"approve-request-001",approvalOutput:{approved:true,approvedBy:id}})).replayed,true);
 const missing=createNeonWorkflowExecutionRepository({pool:{query:async()=>({rows:[]})}});
 assert.equal(await missing.resumeAfterApproval({runId,ownerId:id,nodeId:"approval",approverId:id,approvalKey:"approve-request-001",approvalOutput:{approved:true,approvedBy:id}}),null);
});

test("approval resume rejects missing approval evidence and invalid idempotency keys before database access",async()=>{
 let calls=0;const repository=createNeonWorkflowExecutionRepository({pool:{query:async()=>{calls++;return{rows:[]};}}});
 const base={runId,ownerId:id,nodeId:"approval",approverId:id,approvalKey:"approve-request-001"};
 await assert.rejects(repository.resumeAfterApproval({...base,approvalOutput:{approved:false,approvedBy:id}}),/explicitly identify/);
 await assert.rejects(repository.resumeAfterApproval({...base,approvalOutput:{approved:true,approvedBy:projectId}}),/explicitly identify/);
 await assert.rejects(repository.resumeAfterApproval({...base,approvalKey:"short",approvalOutput:{approved:true,approvedBy:id}}),/at least 8/);
 assert.equal(calls,0);
});

test("run and node writes carry the exact job, worker and attempt lease token",async()=>{
 const calls=[];
 const repository=createNeonWorkflowExecutionRepository({pool:{query:async(sql,values)=>{calls.push({sql,values});return{rows:[{changed:true}]};}}});
 assert.equal(await repository.setRunState({jobId:id,workerId:"worker-a",leaseToken:lease,runId,status:"running"}),true);
 assert.equal(await repository.setNodeState({jobId:id,workerId:"worker-a",leaseToken:lease,runId,nodeId:"prompt",expectedStatus:"pending",status:"running",attempt:1,input:{prompt:"hello"}}),true);
 assert.match(calls[0].sql,/set_workflow_run_state_v1/);
 assert.match(calls[1].sql,/set_workflow_node_state_v1/);
 assert.equal(calls[0].values[2],lease);assert.equal(calls[1].values[2],lease);
 assert.equal(calls[1].values[5],"pending");assert.equal(calls[1].values[6],"running");
});

test("lost lease and compare-and-set misses are not retried",async()=>{
 let calls=0;
 const repository=createNeonWorkflowExecutionRepository({pool:{query:async()=>{calls++;return{rows:[{changed:false}]};}}});
 assert.equal(await repository.setRunState({jobId:id,workerId:"worker-a",leaseToken:lease,runId,status:"completed"}),false);
 assert.equal(await repository.setNodeState({jobId:id,workerId:"worker-a",leaseToken:lease,runId,nodeId:"prompt",expectedStatus:"pending",status:"running",attempt:1}),false);
 assert.equal(calls,2);
});

test("records bounded provider usage through the worker-only, lease-fenced Neon RPC",async()=>{
 let call;
 const repository=createNeonWorkflowExecutionRepository({pool:{query:async(sql,values)=>{call={sql,values};return{rows:[{event_id:"623e4567-e89b-42d3-a456-426614174000",replayed:false}]};}}});
 const usage={provider:"elevenlabs",model:"eleven_turbo_v2_5",capability:"audio.speech",
  promptTokens:12,completionTokens:8,totalTokens:20,durationMs:900,estimatedCostMicros:350,currency:"USD",pricingRevision:"2026-12-01",evidence:{evidenceType:"provider_usage_response"}};
 const result=await repository.recordUsage({jobId:id,workerId:"worker-a",leaseToken:lease,runId,nodeId:"speech",idempotencyKey:"workflow:"+runId+":speech",usage});
 assert.deepEqual(result,{eventId:"623e4567-e89b-42d3-a456-426614174000",replayed:false});
 assert.match(call.sql,/record_workflow_usage_v1/);
 assert.deepEqual(call.values.slice(0,6),[id,"worker-a",lease,runId,"speech","workflow:"+runId+":speech"]);
 assert.deepEqual(JSON.parse(call.values[6]),{...usage});
});

test("rejects unmetered prompt payloads, unknown fields and unreconciled usage before database access",async()=>{
 let calls=0;
 const repository=createNeonWorkflowExecutionRepository({pool:{query:async()=>{calls++;return{rows:[]};}}});
 const base={jobId:id,workerId:"worker-a",leaseToken:lease,runId,nodeId:"speech",idempotencyKey:"workflow:"+runId+":speech",
  usage:{provider:"test",model:"test-model",capability:"text.generate"}};
 await assert.rejects(repository.recordUsage({...base,usage:{...base.usage,prompt:"raw user prompt"}}),/unsupported field/);
 await assert.rejects(repository.recordUsage({...base,usage:{...base.usage,promptTokens:2,completionTokens:3,totalTokens:8}}),/do not reconcile/);
 await assert.rejects(repository.recordUsage({...base,usage:{...base.usage,estimatedCostMicros:10}}),/requires an ISO/);
 await assert.rejects(repository.recordUsage({...base,usage:{...base.usage,evidence:{prompt:"raw provider prompt"}}}),/receipt fields/);
 assert.equal(calls,0);
});

test("readiness verifies complete schema and mutually exclusive API/worker grants",async()=>{
 const api={role_name:"executive_visuals_api_login",runs_ready:true,nodes_ready:true,create_ready:true,read_ready:true,list_ready:true,resume_ready:true,run_state_ready:true,node_state_ready:true,cancel_ready:true,usage_table_ready:true,usage_record_ready:true,worker_usage_allowed:true,api_usage_allowed:false,api_create_allowed:true,api_read_allowed:true,api_list_allowed:true,api_resume_allowed:true,api_cancel_allowed:true,worker_run_allowed:false,worker_node_allowed:false};
 const repository=createNeonWorkflowExecutionRepository({pool:{query:async()=>({rows:[api]})}});
 assert.equal((await repository.checkReadiness()).ready,true);
 assert.equal((await repository.checkReadiness()).roleKind,"api");
 const worker={...api,role_name:"executive_visuals_worker_login",api_create_allowed:false,api_read_allowed:false,api_list_allowed:false,api_resume_allowed:false,api_cancel_allowed:false,worker_run_allowed:true,worker_node_allowed:true,worker_usage_allowed:true,api_usage_allowed:false};
 const workerRepository=createNeonWorkflowExecutionRepository({pool:{query:async()=>({rows:[worker]})}});
 assert.equal((await workerRepository.checkReadiness()).ready,true);
 assert.equal((await workerRepository.checkReadiness()).roleKind,"worker");
 const missing=createNeonWorkflowExecutionRepository({pool:{query:async()=>({rows:[{...api,create_ready:false}]})}});
 assert.equal((await missing.checkReadiness()).ready,false);
 const overprivileged=createNeonWorkflowExecutionRepository({pool:{query:async()=>({rows:[{...api,worker_run_allowed:true}]})}});
 assert.equal((await overprivileged.checkReadiness()).ready,false);
 const wrongRole=createNeonWorkflowExecutionRepository({pool:{query:async()=>({rows:[{...api,role_name:"postgres"}]})}});
 assert.equal((await wrongRole.checkReadiness()).ready,false);
});

test("migration pins secure search path, role grants and lease checks",async()=>{
 const sql=await readFile(new URL("../../database/neon/migrations/0015_durable_workflow_execution.sql",import.meta.url),"utf8");
 const usageSql=await readFile(new URL("../../database/neon/migrations/0018_workflow_usage_metering.sql",import.meta.url),"utf8");
 assert.ok(sql.includes("CREATE TABLE executive_visuals.workflow_runs"));
 assert.ok(sql.includes("CREATE TABLE executive_visuals.workflow_node_runs"));
 assert.ok(sql.includes("node_index integer NOT NULL"));
 assert.ok(sql.includes("WITH ORDINALITY"));
 assert.ok(sql.includes("jsonb_typeof(p_snapshot->'nodes') IS DISTINCT FROM 'array'"));
 assert.ok(sql.includes("graph_node.value->>'id'=item.value->>'nodeId'"));
 assert.ok(sql.includes("existing_node.run_id=p_run_id"));
 assert.ok(sql.includes("approval_node.status='awaiting_approval'"));
 assert.ok(sql.includes("enqueue_job_v1"));
 assert.ok(sql.includes("lease_token=p_lease_token"));
 assert.ok(sql.includes("lease_expires_at>clock_timestamp()"));
 assert.ok(sql.includes("FOR UPDATE"));
 assert.ok(sql.includes("SET search_path = pg_catalog, executive_visuals, pg_temp"));
 assert.ok(sql.includes("TO executive_visuals_api_login"));
 assert.ok(sql.includes("resume_workflow_after_approval_v1"));
 assert.ok(sql.includes("list_workflow_executions_v1"));
 assert.ok(sql.includes("ORDER BY created_at DESC LIMIT 50"));
 assert.ok(sql.includes("approvalKey"));
 assert.ok(sql.includes("TO executive_visuals_worker_login"));
 assert.ok(sql.includes("REVOKE ALL ON FUNCTION executive_visuals.set_workflow_run_state_v1"));
 assert.ok(sql.includes("REVOKE ALL ON FUNCTION executive_visuals.create_workflow_execution_v1"));
 assert.ok(usageSql.includes("CREATE TABLE executive_visuals.workflow_usage_events"));
 assert.ok(usageSql.includes("record_workflow_usage_v1"));
 assert.ok(usageSql.includes("lease_token=p_lease_token"));
 assert.ok(usageSql.includes("lease_expires_at>clock_timestamp()"));
 assert.ok(usageSql.includes("status='running'"));
 assert.ok(usageSql.includes("ON CONFLICT(idempotency_key) DO NOTHING"));
 assert.ok(usageSql.includes("WORKFLOW_USAGE_IDEMPOTENCY_CONFLICT"));
 assert.ok(usageSql.includes("WORKFLOW_USAGE_EVIDENCE_INVALID"));
 assert.ok(usageSql.includes("evidenceReference"));
 assert.ok(usageSql.includes("WORKFLOW_USAGE_LEDGER_IS_APPEND_ONLY"));
 assert.ok(usageSql.includes("WORKFLOW_USAGE_LEDGER_IS_APPEND_ONLY"));
 assert.ok(usageSql.includes("TO executive_visuals_worker_login"));
 assert.ok(usageSql.includes("FROM PUBLIC,executive_visuals_api_login,executive_visuals_worker_login"));
});

test("cancels an owner/project-scoped workflow using an idempotent durable receipt",async()=>{
 let call;
 const repository=createNeonWorkflowExecutionRepository({pool:{query:async(sql,values)=>{
  call={sql,values};
  return{rows:[{run_id:runId,job_id:id,status:"cancellation_requested",cancellation_requested:true,replayed:false,reason:"cancellation_requested"}]};
 }}});
 const result=await repository.cancel({runId,ownerId:id,projectId,actorId:id,cancellationKey:"cancel-key-001"});
 assert.deepEqual(result,{runId,jobId:id,status:"cancellation_requested",cancellationRequested:true,replayed:false,reason:"cancellation_requested"});
 assert.match(call.sql,/cancel_workflow_execution_v1/);
 assert.deepEqual(call.values,[runId,id,projectId,id,"cancel-key-001"]);
});

test("workflow cancellation rejects invalid scope and idempotency keys before database access",async()=>{
 let calls=0;
 const repository=createNeonWorkflowExecutionRepository({pool:{query:async()=>{calls++;return{rows:[]};}}});
 const base={runId,ownerId:id,projectId,actorId:id,cancellationKey:"cancel-key-001"};
 await assert.rejects(repository.cancel({...base,projectId:"bad"}),/UUID/);
 await assert.rejects(repository.cancel({...base,cancellationKey:"short"}),/invalid/);
 await assert.rejects(repository.cancel({...base,cancellationKey:"bad key value"}),/invalid/);
 assert.equal(calls,0);
});

test("workflow cancellation migration is lease-aware and API-only",async()=>{
 const sql=await readFile(new URL("../../database/neon/migrations/0017_workflow_execution_cancellation.sql",import.meta.url),"utf8");
 assert.match(sql,/cancel_workflow_execution_v1/);
 assert.match(sql,/cancel_requested_at=coalesce\(cancel_requested_at/);
 assert.match(sql,/status='processing' AND v_run.status IN \('queued','running'\)/);
 assert.match(sql,/status IN \('pending','awaiting_approval'\)/);
 assert.match(sql,/GRANT EXECUTE ON FUNCTION executive_visuals.cancel_workflow_execution_v1/);
 assert.ok(sql.includes("v_job.cancel_requested_at IS NOT NULL AND p_status<>'cancelled'"));
 assert.ok(sql.includes("p_expected_status='running' AND p_status IN ('completed','skipped')"));
 assert.match(sql,/FROM PUBLIC/);
});
