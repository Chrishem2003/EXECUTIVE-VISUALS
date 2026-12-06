import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";

const migrationUrl=new URL("../../database/neon/migrations/0018_workflow_financial_admission.sql",import.meta.url);
const approvalResolverMigrationUrl=new URL("../../database/neon/migrations/0020_workflow_budget_approval_resolution.sql",import.meta.url);

test("workflow finance migration creates immutable quote, multi-provider reservation and cost ledgers",async()=>{
  const sql=await readFile(migrationUrl,"utf8");
  for(const table of [
    "workflow_financial_quotes",
    "workflow_provider_budget_approvals",
    "workflow_provider_budget_reservations",
    "workflow_provider_cost_ledger"
  ]) assert.match(sql,new RegExp("CREATE TABLE executive_visuals\\."+table,"i"));
  assert.match(sql,/UNIQUE \(run_id, node_id\)/);
  assert.match(sql,/UNIQUE \(job_id, node_id\)/);
  assert.match(sql,/UNIQUE \(run_id, node_id\)[\s\S]*?workflow_provider_cost_ledger/);
  assert.match(sql,/quote_hash text NOT NULL CHECK \(quote_hash ~ '\^\[a-f0-9\]\{64\}\$'\)/);
  assert.match(sql,/snapshot_hash text NOT NULL CHECK \(snapshot_hash ~ '\^\[a-f0-9\]\{64\}\$'\)/);
  assert.match(sql,/provider_reservations jsonb NOT NULL CHECK/);
  assert.match(sql,/reserved_credits bigint NOT NULL CHECK/);
  assert.match(sql,/evidence_type text NOT NULL CHECK/);
  assert.match(sql,/reject_financial_ledger_mutation_v1/);
  assert.match(sql,/guard_workflow_financial_quote_mutation_v1/);
  assert.match(sql,/guard_workflow_budget_approval_mutation_v1/);
  assert.match(sql,/guard_workflow_budget_reservation_mutation_v1/);
  assert.match(sql,/BEFORE UPDATE OR DELETE ON executive_visuals\.workflow_financial_quotes/);
  assert.match(sql,/BEFORE UPDATE OR DELETE ON executive_visuals\.workflow_provider_budget_approvals/);
  assert.match(sql,/BEFORE UPDATE OR DELETE ON executive_visuals\.workflow_provider_budget_reservations/);
});

test("workflow financial admission binds quote to immutable owner, project, run and snapshot",async()=>{
  const sql=await readFile(migrationUrl,"utf8");
  assert.match(sql,/v_run\.snapshot_hash<>p_quote->>'snapshotHash'/);
  assert.match(sql,/WHERE id=p_run_id AND owner_id=p_owner_id FOR UPDATE/);
  assert.match(sql,/AND job_type='workflow\.execute' FOR UPDATE/);
  assert.match(sql,/quote_snapshot<>p_quote/);
  assert.match(sql,/provider_reservations<>p_provider_reservations/);
  assert.match(sql,/WORKFLOW_FINANCIAL_RESERVATION_IDEMPOTENCY_CONFLICT/);
  assert.match(sql,/WORKFLOW_FINANCIAL_SNAPSHOT_MISMATCH/);
  assert.match(sql,/WORKFLOW_PROVIDER_RESERVATION_NODE_DUPLICATE/);
  assert.match(sql,/WORKFLOW_PROVIDER_RESERVATION_NODE_NOT_IN_RUN/);
  assert.match(sql,/create_workflow_execution_financial_v1/);
  assert.ok(sql.includes("GRANT EXECUTE ON FUNCTION executive_visuals.create_workflow_execution_financial_v1"));
});

test("provider budget reservations require exact approval, policy, node and model scope",async()=>{
  const sql=await readFile(migrationUrl,"utf8");
  assert.match(sql,/v_approval\.request_hash<>v_line->>'requestHash'/);
  assert.match(sql,/v_approval\.node_id<>v_line->>'nodeId'/);
  assert.match(sql,/v_approval\.provider<>lower\(v_line->>'provider'\)/);
  assert.match(sql,/v_approval\.model<>v_line->>'model'/);
  assert.match(sql,/v_line->>'reservedAmount'\)::numeric>v_approval\.approved_max_amount/);
  assert.match(sql,/v_policy\.reserved_amount\+v_policy\.spent_amount\+\(v_line->>'reservedAmount'\)::numeric>v_policy\.spend_limit_amount/);
  assert.match(sql,/ORDER BY a\.id FOR UPDATE OF a/);
  assert.match(sql,/ORDER BY p\.id FOR UPDATE OF p/);
  assert.match(sql,/consumed_at=clock_timestamp\(\)/);
  assert.match(sql,/approved_by uuid NOT NULL/);
  assert.match(sql,/v_requested_amount>v_policy\.max_per_job_amount/);
  assert.ok(sql.includes("::numeric>1000000"));
  assert.match(sql,/WORKFLOW_PROVIDER_ROLLING_REQUEST_LIMIT/);
});

test("workflow credit admission uses one job-scoped reservation and append-only ledger debit",async()=>{
  const sql=await readFile(migrationUrl,"utf8");
  assert.match(sql,/billing_credit_reservations\(owner_id,job_id,idempotency_key,reserved_credits\)/);
  assert.match(sql,/workflow-credit:'\|\|p_run_id::text/);
  assert.match(sql,/workflow-credit-reserve:'\|\|p_run_id::text/);
  assert.match(sql,/'generation_reserve'/);
  assert.match(sql,/BILLING_INSUFFICIENT_CREDITS/);
  assert.match(sql,/WHERE owner_id=p_owner_id AND status='active' FOR UPDATE/);
});

test("financial RPCs stay private and legacy queue-only workflow creation is revoked from API",async()=>{
  const sql=await readFile(migrationUrl,"utf8");
  assert.match(sql,/REVOKE ALL ON FUNCTION executive_visuals\.issue_workflow_provider_budget_approval_v1[\s\S]*?FROM PUBLIC/);
  assert.match(sql,/REVOKE ALL ON FUNCTION executive_visuals\.reserve_workflow_financials_v1[\s\S]*?FROM PUBLIC/);
  assert.match(sql,/REVOKE ALL ON FUNCTION executive_visuals\.create_workflow_execution_v1[\s\S]*?FROM executive_visuals_api_login/);
  assert.doesNotMatch(sql,/GRANT EXECUTE ON FUNCTION executive_visuals\.(reserve_workflow_financials_v1|issue_workflow_provider_budget_approval_v1)/);
  assert.doesNotMatch(sql,/DROP TABLE|TRUNCATE|DELETE FROM|auth\.users/i);
  assert.match(sql,/FROM PUBLIC, executive_visuals_api_login, executive_visuals_worker_login/);
});

test("provider budget approval resolver exposes only exact, active approvals to the API role",async()=>{
  const sql=await readFile(approvalResolverMigrationUrl,"utf8");
  assert.match(sql,/CREATE OR REPLACE FUNCTION executive_visuals\.resolve_workflow_provider_budget_approval_v1/);
  assert.match(sql,/SECURITY DEFINER/);
  assert.match(sql,/SET search_path = pg_catalog, executive_visuals, pg_temp/);
  for(const scope of ["owner_id=p_owner_id","project_id=p_project_id","provider=lower\\(btrim\\(p_provider\\)\\)","model=p_model","node_id=p_node_id","request_hash=p_request_hash","currency=p_currency","consumed_at IS NULL","expires_at>statement_timestamp\\(\\)","approved_max_amount>=p_estimated_amount","p.enabled","p.max_per_job_amount>=p_estimated_amount","p.spend_limit_amount","rolling_24h_request_limit"]) assert.match(sql,new RegExp(scope));
  assert.match(sql,/GRANT EXECUTE ON FUNCTION executive_visuals\.resolve_workflow_provider_budget_approval_v1[\s\S]*?TO executive_visuals_api_login/);
  assert.match(sql,/REVOKE ALL ON FUNCTION executive_visuals\.resolve_workflow_provider_budget_approval_v1[\s\S]*?FROM PUBLIC, executive_visuals_worker_login/);
  assert.doesNotMatch(sql,/GRANT SELECT|GRANT ALL ON executive_visuals\.workflow_provider_budget_approvals/);
  assert.doesNotMatch(sql,/INSERT INTO executive_visuals\.workflow_provider_budget_approvals|UPDATE executive_visuals\.workflow_provider_budget_approvals/);
  assert.doesNotMatch(sql,/DROP TABLE|TRUNCATE|DELETE FROM/i);
});
