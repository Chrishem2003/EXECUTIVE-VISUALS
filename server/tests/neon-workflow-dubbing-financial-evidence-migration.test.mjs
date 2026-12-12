import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";

const migration=await readFile(new URL("../../database/neon/migrations/0027_workflow_dubbing_financial_evidence.sql",import.meta.url),"utf8");

test("dubbing financial evidence RPC joins the exact persisted tenant reservation to its immutable quote",()=>{
 assert.match(migration,/get_workflow_dubbing_financial_evidence_v1/);
 assert.match(migration,/workflow_provider_budget_reservations r/);
 assert.match(migration,/workflow_financial_quotes q ON q\.run_id=r\.run_id/);
 assert.match(migration,/workflow_provider_budget_approvals a ON a\.id=r\.approval_id/);
 assert.match(migration,/r\.id=p_reservation_id/);
 assert.match(migration,/r\.owner_id=p_owner_id AND r\.project_id=p_project_id/);
 assert.match(migration,/line\.value->>'requestHash'/);
 assert.match(migration,/line\.value->'pricingEvidence'/);
 assert.match(migration,/a\.consumed_at IS NOT NULL/);
 assert.match(migration,/r\.state IN \('reserved','settled'\)/);
});

test("dubbing financial evidence RPC is worker-only and does not expose direct table grants",()=>{
 assert.match(migration,/LANGUAGE sql STABLE SECURITY DEFINER[\s\S]*SET search_path=pg_catalog,executive_visuals,pg_temp/);
 assert.match(migration,/REVOKE ALL ON FUNCTION executive_visuals\.get_workflow_dubbing_financial_evidence_v1[\s\S]*FROM PUBLIC,executive_visuals_api_login/);
 assert.match(migration,/GRANT EXECUTE ON FUNCTION executive_visuals\.get_workflow_dubbing_financial_evidence_v1[\s\S]*TO executive_visuals_worker_login/);
});
