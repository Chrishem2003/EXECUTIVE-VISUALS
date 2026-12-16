const SCHEMA_CHECK_SQL = `
SELECT
  to_regclass('executive_visuals_core.schema_migrations') IS NOT NULL AS schema_migrations,
  to_regclass('executive_visuals_core.users') IS NOT NULL AS users,
  to_regclass('executive_visuals_core.projects') IS NOT NULL AS projects,
  to_regclass('executive_visuals_core.project_workspace_documents') IS NOT NULL AS project_workspace_documents,
  to_regclass('executive_visuals_core.project_members') IS NOT NULL AS project_members,
  to_regclass('executive_visuals_core.assets') IS NOT NULL AS assets,
  to_regclass('executive_visuals_core.workflows') IS NOT NULL AS workflows,
  to_regclass('executive_visuals_core.jobs') IS NOT NULL AS jobs,
  to_regclass('executive_visuals_core.workflow_runs') IS NOT NULL AS workflow_runs,
  to_regclass('executive_visuals_core.workflow_node_runs') IS NOT NULL AS workflow_node_runs,
  to_regclass('executive_visuals_core.job_events') IS NOT NULL AS job_events,
  to_regclass('executive_visuals_core.model_usage_events') IS NOT NULL AS model_usage_events,
  to_regprocedure('executive_visuals_core.claim_next_job_v1(text,text,integer,text[])') IS NOT NULL AS claim_next_job_v1,
  to_regprocedure('executive_visuals_core.renew_job_lease_v1(text,text,text,integer)') IS NOT NULL AS renew_job_lease_v1,
  to_regprocedure('executive_visuals_core.settle_job_v1(text,text,text,text,text,text,integer)') IS NOT NULL AS settle_job_v1,
  to_regprocedure('executive_visuals_core.recover_expired_jobs_v1(integer)') IS NOT NULL AS recover_expired_jobs_v1
`;

const REQUIRED_RELATIONS = Object.freeze([
  "schema_migrations", "users", "projects", "project_workspace_documents",
  "project_members", "assets", "workflows", "jobs", "workflow_runs", "workflow_node_runs",
  "job_events", "model_usage_events"
]);

const REQUIRED_WORKER_FUNCTIONS = Object.freeze([
  "claim_next_job_v1", "renew_job_lease_v1", "settle_job_v1",
  "recover_expired_jobs_v1"
]);

/**
 * Checks that the isolated core schema contains the relations used by the
 * project/runtime repositories. Worker RPCs are optional until the worker
 * execution gate is explicitly enabled. This performs read-only catalog queries.
 */
export async function inspectCorePostgresSchema(pool, { requireWorkerFunctions = false } = {}) {
  if (!pool || typeof pool.query !== "function") {
    throw new TypeError("A PostgreSQL pool with a query method is required.");
  }
  const result = await pool.query(SCHEMA_CHECK_SQL);
  const row = result?.rows?.[0] || {};
  const missingRelations = REQUIRED_RELATIONS.filter((name) => row[name] !== true);
  const missingWorkerFunctions = requireWorkerFunctions
    ? REQUIRED_WORKER_FUNCTIONS.filter((name) => row[name] !== true)
    : [];
  return Object.freeze({
    ready: missingRelations.length === 0 && missingWorkerFunctions.length === 0,
    missingRelations: Object.freeze(missingRelations),
    missingWorkerFunctions: Object.freeze(missingWorkerFunctions)
  });
}
