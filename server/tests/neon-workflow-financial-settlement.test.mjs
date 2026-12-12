import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";

const migrationUrl=new URL("../../database/neon/migrations/0019_workflow_financial_settlement.sql",import.meta.url);

test("workflow settlement is lease-fenced to the current owner, job, run and worker token",async()=>{
  const sql=await readFile(migrationUrl,"utf8");
  assert.match(sql,/v_job\.status<>'processing'/);
  assert.match(sql,/v_job\.lease_owner<>p_worker_id/);
  assert.match(sql,/v_job\.lease_token<>p_lease_token/);
  assert.match(sql,/v_job\.lease_expires_at<=clock_timestamp\(\)/);
  assert.match(sql,/v_run\.job_id<>p_job_id/);
  assert.match(sql,/WORKFLOW_FINANCIAL_LEASE_FINALIZATION_FAILED/);
  assert.match(sql,/WORKFLOW_FINANCIAL_FINALIZATION_REQUIRED/);
});

test("provider settlement requires one exact, scoped evidence record for every reserved node",async()=>{
  const sql=await readFile(migrationUrl,"utf8");
  assert.match(sql,/WORKFLOW_PROVIDER_SETTLEMENT_EVIDENCE_INCOMPLETE/);
  assert.match(sql,/WORKFLOW_PROVIDER_SETTLEMENT_EVIDENCE_DUPLICATE/);
  assert.match(sql,/WORKFLOW_PROVIDER_SETTLEMENT_NODE_MISMATCH/);
  assert.match(sql,/WORKFLOW_PROVIDER_SETTLEMENT_SCOPE_MISMATCH/);
  assert.match(sql,/WORKFLOW_PROVIDER_ACTUAL_COST_EXCEEDS_RESERVATION/);
  assert.match(sql,/WORKFLOW_NO_CHARGE_EVIDENCE_HAS_COST/);
  assert.match(sql,/WORKFLOW_PROVIDER_TASK_RECEIPT_REQUIRED/);
  assert.match(sql,/workflow_provider_cost_ledger/);
  assert.match(sql,/workflow-provider-cost:/);
});

test("settlement reconciles provider budgets, customer credits and durable terminal state atomically",async()=>{
  const sql=await readFile(migrationUrl,"utf8");
  assert.match(sql,/reserved_amount=reserved_amount-v_reservation\.reserved_amount/);
  assert.match(sql,/spent_amount=spent_amount\+v_actual_amount/);
  assert.match(sql,/generation_refund/);
  assert.match(sql,/workflow-credit-finalize:/);
  assert.match(sql,/actual_credits=p_actual_credits/);
  assert.match(sql,/settlement_evidence=p_provider_evidence/);
  assert.match(sql,/set_workflow_run_state_v1\(/);
  assert.match(sql,/WORKFLOW_FINANCIAL_SETTLEMENT_IDEMPOTENCY_CONFLICT/);
  assert.match(sql,/v_quote\.settlement_evidence<>p_provider_evidence/);
});

test("only the worker role can invoke financial finalization",async()=>{
  const sql=await readFile(migrationUrl,"utf8");
  assert.match(sql,/REVOKE ALL ON FUNCTION executive_visuals\.finalize_workflow_execution_financials_v1[\s\S]*?FROM PUBLIC, executive_visuals_api_login, executive_visuals_worker_login/);
  assert.match(sql,/GRANT EXECUTE ON FUNCTION executive_visuals\.finalize_workflow_execution_financials_v1[\s\S]*?TO executive_visuals_worker_login/);
  assert.doesNotMatch(sql,/GRANT EXECUTE ON FUNCTION executive_visuals\.finalize_workflow_execution_financials_v1[\s\S]*?TO executive_visuals_api_login/);
  assert.match(sql,/get_workflow_financial_settlement_context_v1/);
  assert.match(sql,/lease_token=p_lease_token/);
  assert.match(sql,/lease_expires_at>clock_timestamp\(\)/);
  assert.match(sql,/WORKFLOW_FINANCIAL_CONTEXT_LEASE_INVALID/);
  assert.match(sql,/REVOKE ALL ON FUNCTION executive_visuals\.get_workflow_financial_settlement_context_v1\(uuid,text,uuid,uuid\)[\s\S]*?FROM PUBLIC, executive_visuals_api_login, executive_visuals_worker_login/);
  assert.match(sql,/GRANT EXECUTE ON FUNCTION executive_visuals\.get_workflow_financial_settlement_context_v1\(uuid,text,uuid,uuid\)[\s\S]*?TO executive_visuals_worker_login/);
  assert.doesNotMatch(sql,/GRANT EXECUTE ON FUNCTION executive_visuals\.get_workflow_financial_settlement_context_v1[\s\S]*?TO executive_visuals_api_login/);
});
