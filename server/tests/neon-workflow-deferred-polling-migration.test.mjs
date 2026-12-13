import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";

test("deferred workflow polling migration permits only the fenced running-to-queued transition",async()=>{
 const sql=await readFile(new URL("../../database/neon/migrations/0021_workflow_deferred_video_polling.sql",import.meta.url),"utf8");
 assert.match(sql,/CREATE OR REPLACE FUNCTION executive_visuals\.set_workflow_run_state_v1/);
 assert.match(sql,/p_status NOT IN \('queued','running','awaiting_approval','completed','partial','failed','blocked','cancelled'\)/);
 assert.match(sql,/v_run\.status='running' AND p_status IN \('queued','awaiting_approval','completed','partial','failed','blocked','cancelled'\)/);
 assert.match(sql,/GRANT EXECUTE ON FUNCTION executive_visuals\.set_workflow_run_state_v1[\s\S]*TO executive_visuals_worker_login/);
 assert.match(sql,/v_job\.cancel_requested_at IS NOT NULL AND p_status NOT IN \('cancelled','running','queued','blocked'\)/);
 assert.match(sql,/WORKFLOW_FINANCIAL_FINALIZATION_REQUIRED/);
 assert.doesNotMatch(sql,/GRANT EXECUTE ON FUNCTION executive_visuals\.set_workflow_run_state_v1[\s\S]*TO executive_visuals_api_login/);
});
