import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {createNeonWorkflowExecutionRepository} from "../neon-workflow-execution-repository.mjs";

const id="123e4567-e89b-42d3-a456-426614174000";
const runId="223e4567-e89b-42d3-a456-426614174000";
const workflowId="323e4567-e89b-42d3-a456-426614174000";
const projectId="423e4567-e89b-42d3-a456-426614174000";
const jobId="623e4567-e89b-42d3-a456-426614174000";
const lease="523e4567-e89b-42d3-a456-426614174000";
const hash="a".repeat(64);
const snapshot={nodes:[{id:"prompt",kind:"prompt"}],edges:[]};
const quote={quoteHash:"b".repeat(64),snapshotHash:hash,currency:"USD",reservedCredits:100,expiresAt:"2099-01-01T00:00:00.000Z"};
const providerReservations=[{nodeId:"prompt",provider:"runway",model:"gen4.5",currency:"USD",requestHash:"c".repeat(64),approvalId:projectId,reservedAmount:1.25}];

test("resolves only exact, current, unconsumed provider budget approvals through the restricted database function",async()=>{
 let call;
 const repository=createNeonWorkflowExecutionRepository({pool:{query:async(sql,values)=>{
  call={sql,values};return{rows:[{approval_id:projectId,approved_max_amount:"2.500000",expires_at:"2099-01-01T00:00:00.000Z"}]};
 }}});
 const resolved=await repository.resolveApprovedBudget({ownerId:id,projectId,provider:"Runway",model:"gen4.5",nodeId:"prompt",requestHash:"c".repeat(64),currency:"USD",estimatedAmount:"1.250000"});
 assert.deepEqual(resolved,{approvalId:projectId,approvedMaxAmount:"2.500000",expiresAt:"2099-01-01T00:00:00.000Z"});
 assert.match(call.sql,/resolve_workflow_provider_budget_approval_v1/);
 assert.deepEqual(call.values,[id,projectId,"runway","gen4.5","prompt","c".repeat(64),"USD","1.250000"]);
 const missing=createNeonWorkflowExecutionRepository({pool:{query:async()=>({rows:[]})}});
 assert.equal(await missing.resolveApprovedBudget({ownerId:id,projectId,provider:"runway",model:"gen4.5",nodeId:"prompt",requestHash:"c".repeat(64),currency:"USD",estimatedAmount:1.25}),null);
 let calls=0;
 const invalid=createNeonWorkflowExecutionRepository({pool:{query:async()=>{calls++;return{rows:[]};}}});
 await assert.rejects(invalid.resolveApprovedBudget({ownerId:id,projectId,provider:"runway",model:"gen4.5",nodeId:"prompt",requestHash:"bad",currency:"USD",estimatedAmount:1.25}),/SHA-256/);
 await assert.rejects(invalid.resolveApprovedBudget({ownerId:id,projectId,provider:"runway",model:"gen4.5",nodeId:"prompt",requestHash:"c".repeat(64),currency:"EUR",estimatedAmount:1.25}),/USD/);
 await assert.rejects(invalid.resolveApprovedBudget({ownerId:id,projectId,provider:"runway",model:"gen4.5",nodeId:"prompt",requestHash:"c".repeat(64),currency:"USD",estimatedAmount:0}),/positive USD/);
 assert.equal(calls,0);
});
 
test("creates one durable Neon execution and validates the database receipt",async()=>{
 let call;
 const repository=createNeonWorkflowExecutionRepository({pool:{query:async(sql,values)=>{call={sql,values};return{rows:[{run_id:runId,job_id:id,status:"queued",replayed:false,quote_hash:quote.quoteHash,credit_reservation_id:projectId,provider_reservation_count:1,available_credits:"400"}]};}}});
 assert.deepEqual(await repository.create({runId,workflowId,ownerId:id,projectId,revision:2,snapshotHash:hash,snapshot,nodes:[{nodeId:"prompt"}],quote,providerReservations}),
 {runId,jobId:id,status:"queued",replayed:false,quoteHash:quote.quoteHash,creditReservationId:projectId,providerReservationCount:1,availableCredits:400});
 assert.match(call.sql,/create_workflow_execution_financial_v1/);
 assert.deepEqual(call.values,[runId,workflowId,id,projectId,2,hash,JSON.stringify(snapshot),JSON.stringify([{nodeId:"prompt",status:"pending"}]),JSON.stringify(quote),JSON.stringify([{...providerReservations[0],reservedAmount:"1.250000"}]),3]);
});

test("preserves verified provider rate-card evidence in the durable reservation JSON",async()=>{
 let call;
 const evidence={rateCardVersion:"2026-12-02.1",billingUnit:"video_second",sourceType:"provider_pricing",
  verificationStatus:"source_linked",sourceReference:"Official pricing",sourceUrl:"https://dev.runway.com/pricing",
  sourceCheckedAt:"2026-12-02T10:00:00.000Z",sourceFingerprint:"d".repeat(64),
  effectiveFrom:"2026-12-01T00:00:00.000Z",effectiveTo:null,currency:"USD",
  subtotalMinor:68,minimumGenerationMinor:80,totalMinor:80,
  lines:[{dimension:"outputVideoSeconds",quantity:1,rateMinor:68,amountMinor:68}]};
 const repository=createNeonWorkflowExecutionRepository({pool:{query:async(sql,values)=>{
  call={sql,values};return{rows:[{run_id:runId,job_id:id,status:"queued",replayed:false,quote_hash:quote.quoteHash,credit_reservation_id:projectId,provider_reservation_count:1,available_credits:"400"}]};
 }}});
 await repository.create({runId,workflowId,ownerId:id,projectId,revision:2,snapshotHash:hash,snapshot,
  nodes:[{nodeId:"prompt"}],quote,providerReservations:[{...providerReservations[0],reservedAmount:"0.800000",pricingEvidence:evidence}]});
 const stored=JSON.parse(call.values[9])[0];
 assert.deepEqual(stored.pricingEvidence,evidence);
 const invalid=createNeonWorkflowExecutionRepository({pool:{query:async()=>{throw new Error("Invalid evidence must not reach the database.");}}});
 await assert.rejects(invalid.create({runId,workflowId,ownerId:id,projectId,revision:2,snapshotHash:hash,snapshot,
  nodes:[{nodeId:"prompt"}],quote,providerReservations:[{...providerReservations[0],reservedAmount:"0.800000",
   pricingEvidence:{...evidence,totalMinor:81}}]}),/does not reconcile/);
});
 
test("creation enforces UUIDs, hashes, bounded immutable snapshots and unique initial nodes",async()=>{
 let calls=0;const repository=createNeonWorkflowExecutionRepository({pool:{query:async()=>{calls++;return{rows:[]};}}});
 const base={runId,workflowId,ownerId:id,revision:1,snapshotHash:hash,snapshot,nodes:[{nodeId:"n1"}],quote,providerReservations:[{...providerReservations[0],nodeId:"n1"}]};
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
 const duplicate=createNeonWorkflowExecutionRepository({pool:{query:async()=>({rows:[{executions:[rows[0],rows[0]]}]})}});
 await assert.rejects(duplicate.list({workflowId,ownerId:id}),error=>error.code==="NEON_WORKFLOW_INVALID_RECEIPT");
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

test("readiness verifies complete schema and mutually exclusive API/worker grants",async()=>{
 const api={role_name:"executive_visuals_api_login",runs_ready:true,nodes_ready:true,create_ready:true,read_ready:true,list_ready:true,resume_ready:true,run_state_ready:true,node_state_ready:true,cancel_ready:true,financial_finalize_ready:true,financial_context_ready:true,approval_resolver_ready:true,api_approval_resolver_allowed:true,api_create_allowed:true,api_legacy_create_allowed:false,worker_financial_finalize_allowed:false,worker_financial_context_allowed:false,api_read_allowed:true,api_list_allowed:true,api_resume_allowed:true,api_cancel_allowed:true,worker_run_allowed:false,worker_node_allowed:false};
 const repository=createNeonWorkflowExecutionRepository({pool:{query:async()=>({rows:[api]})}});
 assert.equal((await repository.checkReadiness()).ready,true);
 assert.equal((await repository.checkReadiness()).roleKind,"api");
 const worker={...api,role_name:"executive_visuals_worker_login",api_create_allowed:false,api_read_allowed:false,api_list_allowed:false,api_resume_allowed:false,api_cancel_allowed:false,api_approval_resolver_allowed:false,worker_run_allowed:true,worker_node_allowed:true,worker_financial_finalize_allowed:true,worker_financial_context_allowed:true};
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
 assert.ok(sql.includes("CREATE TABLE executive_visuals.workflow_runs"));
 assert.ok(sql.includes("CREATE TABLE executive_visuals.workflow_node_runs"));
 assert.ok(sql.includes("node_index integer NOT NULL"));
 assert.ok(sql.includes("WITH ORDINALITY"));
 assert.ok(sql.includes("jsonb_typeof(p_snapshot->'nodes') IS DISTINCT FROM 'array'"));
 assert.ok(sql.includes("graph_node.value->>'id'=item.value->>'nodeId'"));
 assert.ok(sql.includes("existing_node.run_id=p_run_id"));
 assert.ok(sql.includes("approval_node.status='awaiting_approval'"));
 assert.ok(sql.includes("WORKFLOW_APPROVAL_NODE_KIND_INVALID"));
 assert.ok(sql.includes("WORKFLOW_APPROVAL_RUN_PLAN_INVALID"));
 assert.ok(sql.includes("WORKFLOW_APPROVAL_CHECKPOINT_INVALID"));
 assert.ok(sql.includes("graph_node.value->>'kind'='approval'"));
 assert.ok(sql.includes("v_node.output->>'approvedBy'=p_approver_id::text"));
 assert.ok(sql.includes("jsonb_array_elements_text(v_run.snapshot->'runPlan'->'includedNodeIds')"));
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
 assert.match(sql,/cancel_requested_at=coalesce\(j\.cancel_requested_at/);
 assert.match(sql,/status='processing' AND v_run.status IN \('queued','running'\)/);
 assert.match(sql,/status IN \('pending','awaiting_approval'\)/);
 assert.match(sql,/GRANT EXECUTE ON FUNCTION executive_visuals.cancel_workflow_execution_v1/);
 assert.ok(sql.includes("v_job.cancel_requested_at IS NOT NULL AND p_status<>'cancelled'"));
 assert.ok(sql.includes("p_expected_status='running' AND p_status IN ('completed','skipped')"));
 assert.match(sql,/FROM PUBLIC/);
});

test("finalizes workflow provider costs and customer credits through the lease-fenced settlement RPC",async()=>{
 let call;
 const providerEvidence=[{nodeId:"prompt",provider:"runway",model:"model-router",currency:"USD",actualAmount:1.25,
  evidenceType:"provider_task_receipt",evidenceReference:"ci://receipt",evidenceId:"receipt-001",providerTaskId:"task-001"}];
 const output={render:"complete"};
 const repository=createNeonWorkflowExecutionRepository({pool:{query:async(sql,values)=>{
  call={sql,values};
  return{rows:[{run_id:runId,job_id:jobId,status:"completed",finalized:true,replayed:false,
    quote_hash:"f".repeat(64),provider_cost_total:"1.25",credit_adjustment:"400",available_credits:"9400"}]};
 }}});
 const result=await repository.finalizeFinancials({jobId,ownerId:id,workerId:"worker-1",leaseToken:lease,runId,
  status:"completed",actualCredits:600,providerEvidence,output});
 assert.deepEqual(result,{runId,jobId,status:"completed",finalized:true,replayed:false,quoteHash:"f".repeat(64),
  providerCostTotal:1.25,creditAdjustment:400,availableCredits:9400});
 assert.match(call.sql,/finalize_workflow_execution_financials_v1/);
 assert.deepEqual(call.values,[jobId,id,"worker-1",lease,runId,"completed",600,
  JSON.stringify([{...providerEvidence[0],actualAmount:"1.250000"}]),JSON.stringify(output),null]);
});

test("rejects invalid, duplicate or unsupported workflow settlement evidence before database access",async()=>{
 let calls=0;
 const repository=createNeonWorkflowExecutionRepository({pool:{query:async()=>{calls++;return{rows:[]};}}});
 const base={jobId,ownerId:id,workerId:"worker-1",leaseToken:lease,runId,status:"completed",actualCredits:100,
  output:{ok:true},providerEvidence:[{nodeId:"prompt",provider:"runway",model:"model-router",currency:"USD",actualAmount:1,
   evidenceType:"provider_task_receipt",evidenceReference:"receipt",evidenceId:"receipt-001",providerTaskId:"task-001"}]};
 await assert.rejects(repository.finalizeFinancials({...base,providerEvidence:[...base.providerEvidence,...base.providerEvidence]}),/unique/);
 await assert.rejects(repository.finalizeFinancials({...base,providerEvidence:[{...base.providerEvidence[0],evidenceType:"unsupported"}]}),/not supported/);
 await assert.rejects(repository.finalizeFinancials({...base,providerEvidence:[{...base.providerEvidence[0],providerTaskId:null}]}),/required/);
 await assert.rejects(repository.finalizeFinancials({...base,status:"completed",output:null}),/requires an output/);
 assert.equal(calls,0);
});

test("reads immutable financial quote context only through the active worker lease",async()=>{
 let call;
 const context={runId,jobId,ownerId:id,quoteHash:"f".repeat(64),snapshotHash:"a".repeat(64),state:"reserved",
  providerReservations:[{nodeId:"prompt"}],providerBudgetReservations:[{nodeId:"prompt",reservedAmount:1.5}]};
 const repository=createNeonWorkflowExecutionRepository({pool:{query:async(sql,values)=>{call={sql,values};return{rows:[{context}]};}}});
 const result=await repository.getFinancialSettlementContext({jobId,ownerId:id,workerId:"worker-1",leaseToken:lease,runId});
 assert.equal(result.quoteHash,context.quoteHash);
 assert.match(call.sql,/get_workflow_financial_settlement_context_v1/);
 assert.deepEqual(call.values,[id,"worker-1",lease,runId]);
});


test("resolves project run scope without loading private node history",async()=>{
 let call;
 const scope={id:runId,workflowId,ownerId:id,projectId,status:"queued"};
 const repository=createNeonWorkflowExecutionRepository({pool:{query:async(sql,values)=>{call={sql,values};return{rows:[{scope}]};}}});
 assert.deepEqual(await repository.getScope({runId}),{runId,workflowId,ownerId:id,projectId,status:"queued"});
 assert.match(call.sql,/get_workflow_execution_scope_v1/);
 assert.deepEqual(call.values,[runId]);
 const missing=createNeonWorkflowExecutionRepository({pool:{query:async()=>({rows:[{scope:null}]})}});
 assert.equal(await missing.getScope({runId}),null);
 const invalid=createNeonWorkflowExecutionRepository({pool:{query:async()=>({rows:[{scope:{...scope,projectId:"not-a-uuid"}}]})}});
 await assert.rejects(invalid.getScope({runId}),error=>error.code==="NEON_WORKFLOW_INVALID_RECEIPT");
});

test("loads project-scoped execution only through the matching project RPC",async()=>{
 let call;
 const execution={run:{id:runId,workflowId,ownerId:id,projectId,revision:2,snapshotHash:hash,snapshot,status:"running"},nodes:[{nodeId:"prompt",status:"completed"}]};
 const repository=createNeonWorkflowExecutionRepository({pool:{query:async(sql,values)=>{call={sql,values};return{rows:[{execution}]};}}});
 assert.deepEqual(await repository.getForProject({runId,projectId}),execution);
 assert.match(call.sql,/get_workflow_execution_for_project_v1/);
 assert.deepEqual(call.values,[runId,projectId]);
 const invalid=createNeonWorkflowExecutionRepository({pool:{query:async()=>({rows:[{execution:{...execution,run:{...execution.run,projectId:workflowId}}}]})}});
 await assert.rejects(invalid.getForProject({runId,projectId}),error=>error.code==="NEON_WORKFLOW_INVALID_RECEIPT");
});

test("lists project executions across owners with a strict project and workflow boundary",async()=>{
 let call;
 const runs=[{id:runId,workflowId,ownerId:id,projectId,workflowRevision:2,snapshotHash:hash,snapshot,status:"completed",created_at:"2026-12-08T10:00:00.000Z"}];
 const repository=createNeonWorkflowExecutionRepository({pool:{query:async(sql,values)=>{call={sql,values};return{rows:[{executions:runs}]};}}});
 assert.deepEqual(await repository.listForProject({workflowId,projectId}),runs);
 assert.match(call.sql,/list_workflow_executions_for_project_v1/);
 assert.deepEqual(call.values,[workflowId,projectId]);
 const invalid=createNeonWorkflowExecutionRepository({pool:{query:async()=>({rows:[{executions:[{...runs[0],projectId:workflowId}]}]})}});
 await assert.rejects(invalid.listForProject({workflowId,projectId}),error=>error.code==="NEON_WORKFLOW_INVALID_RECEIPT");
 for(const malformed of [
  {...runs[0],workflowId:projectId},
  {...runs[0],projectId:workflowId},
  {...runs[0],snapshot:null},
  null
 ]){
  const rejected=createNeonWorkflowExecutionRepository({pool:{query:async()=>({rows:[{executions:[malformed]}]})}});
  await assert.rejects(rejected.listForProject({workflowId,projectId}),error=>error.code==="NEON_WORKFLOW_INVALID_RECEIPT");
 }
 const wrongShape=createNeonWorkflowExecutionRepository({pool:{query:async()=>({rows:[{executions:{id:runId}}]})}});
 await assert.rejects(wrongShape.listForProject({workflowId,projectId}),error=>error.code==="NEON_WORKFLOW_INVALID_RECEIPT");
 const oversized=createNeonWorkflowExecutionRepository({pool:{query:async()=>({rows:[{executions:Array.from({length:51},(_,index)=>({...runs[0],id:index===0?runId:projectId}))}]})}});
 await assert.rejects(oversized.listForProject({workflowId,projectId}),error=>error.code==="NEON_WORKFLOW_INVALID_RECEIPT");
 const empty=createNeonWorkflowExecutionRepository({pool:{query:async()=>({rows:[{executions:null}]})}});
 assert.deepEqual(await empty.listForProject({workflowId,projectId}),[]);
 const duplicate=createNeonWorkflowExecutionRepository({pool:{query:async()=>({rows:[{executions:[runs[0],runs[0]]}]})}});
 await assert.rejects(duplicate.listForProject({workflowId,projectId}),error=>error.code==="NEON_WORKFLOW_INVALID_RECEIPT");
});
