import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";

test("dubbing completion persists provider receipt evidence under the active task lease",async()=>{
 const sql=await readFile(new URL("../../database/neon/migrations/0024_workflow_dubbing_settlement_evidence.sql",import.meta.url),"utf8");
 assert.match(sql,/actual_amount numeric\(14,6\)/);
 assert.match(sql,/evidence_type text/);
 assert.match(sql,/evidence_reference text/);
 assert.match(sql,/provider_task_id text/);
 assert.match(sql,/actual_amount<=maximum_usd/);
 assert.match(sql,/WORKFLOW_DUBBING_SETTLEMENT_EVIDENCE_INVALID/);
 assert.match(sql,/completion_claim_worker=p_worker AND completion_claim_token=p_claim_token/);
});

test("legacy completed dubbing rows are moved to reconciliation before evidence becomes mandatory",async()=>{
 const sql=await readFile(new URL("../../database/neon/migrations/0024_workflow_dubbing_settlement_evidence.sql",import.meta.url),"utf8");
 assert.match(sql,/UPDATE executive_visuals\.workflow_dubbing_tasks SET state='reconciliation_required'/);
 assert.match(sql,/completion_checkpoint='outputs_ingested'/);
 assert.match(sql,/DUBBING_COMPLETION_EVIDENCE_MIGRATION_REQUIRED/);
});

test("completed task lookup returns authoritative evidence for workflow finalization",async()=>{
 const sql=await readFile(new URL("../../database/neon/migrations/0024_workflow_dubbing_settlement_evidence.sql",import.meta.url),"utf8");
 assert.match(sql,/get_workflow_dubbing_task_by_node_v1/);
 assert.match(sql,/'actualAmount',t\.actual_amount/);
 assert.match(sql,/'evidenceId',t\.evidence_id/);
 assert.match(sql,/'evidenceReference',t\.evidence_reference/);
 assert.match(sql,/'providerTaskId',t\.provider_task_id/);
 assert.match(sql,/GRANT EXECUTE ON FUNCTION executive_visuals\.finish_workflow_dubbing_completion_v1[\s\S]*TO executive_visuals_worker_login/);
});
