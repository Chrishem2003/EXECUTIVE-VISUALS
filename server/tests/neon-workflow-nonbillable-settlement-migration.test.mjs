import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const migration=readFileSync(new URL("../../database/neon/migrations/0030_nonbillable_workflow_settlement.sql",import.meta.url),"utf8");
const workflow=readFileSync(new URL("../../.github/workflows/neon-workflow-execution.yml",import.meta.url),"utf8");
const integration=readFileSync(new URL("../../scripts/neon-workflow-execution-postgres-integration.sql",import.meta.url),"utf8");

test("zero-cost workflow migration permits only nonnegative quote credits and zero-to-500 provider lines",()=>{
 assert.match(migration,/reserved_credits_nonnegative_check/);
 assert.match(migration,/reserved_credits >= 0 AND reserved_credits <= 100000000/);
 assert.match(migration,/provider_reservations_nonnegative_check/);
 assert.match(migration,/jsonb_array_length\(provider_reservations\) BETWEEN 0 AND 500/);
});

test("admission requires an exact zero quote when the provider reservation array is empty",()=>{
 assert.match(migration,/WORKFLOW_ZERO_COST_QUOTE_INVALID/);
 assert.match(migration,/WORKFLOW_BILLABLE_QUOTE_INVALID/);
 assert.match(migration,/jsonb_array_length\(p_provider_reservations\)>500/);
 assert.match(migration,/IF v_reserved_credits>0 THEN[\s\S]*?billing_credit_reservations/);
 assert.match(migration,/IF v_reserved_credits>0 THEN[\s\S]*?billing_credit_ledger/);
});

test("settlement permits empty evidence only when no credit or provider reservation exists",()=>{
 assert.match(migration,/jsonb_array_length\(p_provider_evidence\)>500/);
 assert.match(migration,/v_expected_count=0 AND \(v_evidence_count<>0 OR v_quote\.reserved_credits<>0 OR p_actual_credits<>0\)/);
 assert.match(migration,/IF v_has_credit THEN[\s\S]*?UPDATE executive_visuals\.billing_credit_reservations/);
 assert.match(migration,/v_credit_adjustment:=coalesce\(v_credit\.reserved_credits,0\)-p_actual_credits/);
});

test("PostgreSQL CI applies migration 0030 and executes a real zero-cost lifecycle integration",()=>{
 assert.match(workflow,/0030_nonbillable_workflow_settlement\.sql/);
 assert.match(integration,/deterministic zero-cost workflow/);
 assert.match(integration,/create_workflow_execution_financial_v1/);
 assert.match(integration,/finalize_workflow_execution_financials_v1/);
 assert.match(integration,/zero-cost workflow created a financial side effect/);
});
