import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";

const migration=await readFile(new URL("../../database/neon/migrations/0037_workflow_financial_evidence_idempotency.sql",import.meta.url),"utf8");
const workflow=await readFile(new URL("../../.github/workflows/neon-workflow-execution.yml",import.meta.url),"utf8");

test("provider evidence IDs are unique per workflow run in the durable cost ledger",()=>{
 assert.match(migration,/CREATE UNIQUE INDEX IF NOT EXISTS ev_workflow_provider_cost_evidence_per_run/);
 assert.match(migration,/ON executive_visuals\.workflow_provider_cost_ledger\(run_id, evidence_id\)/);
});

test("financial quote settlement evidence rejects missing, oversized and duplicate evidence IDs",()=>{
 assert.match(migration,/guard_workflow_settlement_evidence_ids_v1/);
 assert.match(migration,/jsonb_array_elements\(NEW\.settlement_evidence\)/);
 assert.match(migration,/count\(DISTINCT item\.value->>'evidenceId'\)/);
 assert.match(migration,/char_length\(item\.value->>'evidenceId'\)<=256/);
 assert.match(migration,/WORKFLOW_PROVIDER_SETTLEMENT_EVIDENCE_DUPLICATE_OR_INVALID/);
 assert.match(migration,/BEFORE INSERT OR UPDATE OF settlement_evidence/);
});

test("settlement evidence guard runs with the complete Neon workflow migration chain",()=>{
 const previous=workflow.indexOf("0036_workflow_dubbing_regeneration_ledger.sql");
 const current=workflow.indexOf("0037_workflow_financial_evidence_idempotency.sql");
 assert.ok(previous>=0,"previous migration is included");
 assert.ok(current>previous,"evidence idempotency migration runs after existing workflow migrations");
});
