import test from "node:test";
import assert from "node:assert/strict";
import { createNeonStagingRuntime } from "../neon-staging-runtime.mjs";

const env = {
  NEON_STAGING_RUNTIME_ENABLED: "true",
  NEON_STAGING_BRANCH_NAME: "executive-visuals-staging",
  NEON_DATABASE_URL: "postgresql://ev:secret@ep-staging-pooler.us-east-2.aws.neon.tech/neondb?sslmode=require",
  CLOUD_WORKFLOWS_POSTGRES_ENABLED: "true",
  NEON_WORKFLOW_WORKER_RELEASE_READY: "true",
  NEON_WORKFLOW_EXECUTION_DISPATCH_ENABLED: "true"
};

test("dispatch stays blocked while any active workflow lifecycle dependency remains SQLite-backed", async () => {
  const pool = {
    async query(sql) {
      if (sql.includes("workflow_runs")) return { rows: [{
        role_name: "executive_visuals_api_login",
        runs_ready: true, nodes_ready: true, create_ready: true, read_ready: true,
        list_ready: true, resume_ready: true, run_state_ready: true, node_state_ready: true,
        cancel_ready: true, usage_table_ready: true, usage_record_ready: true,
        worker_usage_allowed: true, api_usage_allowed: false,
        api_create_allowed: true, api_read_allowed: true, api_list_allowed: true,
        api_resume_allowed: true, api_cancel_allowed: true,
        worker_run_allowed: false, worker_node_allowed: false
      }] };
      if (sql.includes("workflow_assets")) return { rows: [{
        table_ready: true, register_ready: true, get_ready: true, quarantine_ready: true
      }] };
      if (sql.includes("to_regclass")) return { rows: [{ database_name: "neondb", jobs_ready: true, events_ready: true }] };
      if (sql.includes("get_video_financial_readiness_v1")) return { rows: [{
        schema_ready: true, credit_ledger_ready: true, budget_ready: true,
        cost_ledger_ready: true, customer_credit_settlement_ready: true
      }] };
      if (sql.includes("to_regprocedure")) return { rows: [{ atomic_video_enqueue_ready: true }] };
      throw new Error("Unexpected query: " + sql);
    },
    async end() {}
  };
  const runtime = await createNeonStagingRuntime({
    env,
    pool,
    workspaceDocuments: {
      async getWorkspaceDocument() {
        return { projectId: "123e4567-e89b-42d3-a456-426614174000", revision: 1, document: {} };
      }
    },
    storage: {
      async checkReadiness() { return { ready: true }; },
      async verifyObject() {}
    }
  });

  const status = await runtime.checkReadiness();
  const blockers = status.workflowExecution.blockers;
  for (const blocker of [
    "SQLITE_WORKFLOW_EXECUTOR_NOT_PORTED",
    "SQLITE_WORKFLOW_RUN_STATE_NOT_PORTED",
    "SQLITE_WORKFLOW_QUEUE_NOT_PORTED",
    "SQLITE_WORKFLOW_APPROVALS_NOT_PORTED",
    "SQLITE_WORKFLOW_ASSET_AUTHORIZATION_NOT_PORTED",
    "SQLITE_WORKFLOW_USAGE_ACCOUNTING_NOT_PORTED",
    "WORKFLOW_USAGE_SETTLEMENT_NOT_PORTED"
  ]) {
    assert.ok(blockers.includes(blocker), "missing explicit blocker: " + blocker);
  }
  assert.equal(status.workflowExecution.dispatchReady, false);
  assert.equal(status.workflowExecution.blocker, "SQLITE_WORKFLOW_EXECUTOR_NOT_PORTED");
  await runtime.close();
});
