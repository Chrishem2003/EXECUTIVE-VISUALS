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
  to_regprocedure('executive_visuals_core.recover_expired_jobs_v1(integer)') IS NOT NULL AS recover_expired_jobs_v1,
  COALESCE((
    SELECT json_agg(json_build_object(
      'table', required.table_name,
      'rlsEnabled', COALESCE(c.relrowsecurity, false),
      'policyCount', COALESCE(p.policy_count, 0)
    ) ORDER BY required.table_name)
    FROM (VALUES
      ('users'), ('projects'), ('project_workspace_documents'), ('project_members'),
      ('assets'), ('workflows'), ('jobs'), ('workflow_runs'), ('workflow_node_runs'),
      ('job_events'), ('model_usage_events')
    ) AS required(table_name)
    LEFT JOIN pg_class c
      ON c.oid = to_regclass('executive_visuals_core.' || quote_ident(required.table_name))
    LEFT JOIN LATERAL (
      SELECT COUNT(*)::integer AS policy_count
      FROM pg_policies
      WHERE schemaname = 'executive_visuals_core'
        AND tablename = required.table_name
    ) p ON TRUE
  ), '[]'::json) AS rls_status,
  CASE
    WHEN EXISTS (
      SELECT 1 FROM pg_roles
      WHERE rolname = 'ev_core_app'
        AND rolcanlogin = false
        AND rolsuper = false
        AND rolbypassrls = false
    )
    THEN (
      SELECT
        runtime_login.rolcanlogin = true
        AND runtime_login.rolinherit = true
        AND runtime_login.rolsuper = false
        AND runtime_login.rolbypassrls = false
        AND pg_has_role(current_user, 'ev_core_app', 'member')
        AND NOT EXISTS (
          SELECT 1
          FROM pg_class owned
          JOIN pg_namespace ns ON ns.oid = owned.relnamespace
          WHERE ns.nspname = 'executive_visuals_core'
            AND owned.relname = ANY(ARRAY[
              'users', 'projects', 'project_workspace_documents', 'project_members',
              'assets', 'workflows', 'jobs', 'workflow_runs', 'workflow_node_runs',
              'job_events', 'model_usage_events'
            ])
            AND owned.relowner = runtime_login.oid
        )
      FROM pg_roles runtime_login
      WHERE runtime_login.rolname = current_user
    )
    ELSE false
  END AS runtime_role_safe
`;

const REQUIRED_RELATIONS = Object.freeze([
  "schema_migrations", "users", "projects", "project_workspace_documents",
  "project_members", "assets", "workflows", "jobs", "workflow_runs", "workflow_node_runs",
  "job_events", "model_usage_events"
]);

const REQUIRED_RLS_RELATIONS = Object.freeze([
  "users", "projects", "project_workspace_documents", "project_members",
  "assets", "workflows", "jobs", "workflow_runs", "workflow_node_runs",
  "job_events", "model_usage_events"
]);

const REQUIRED_WORKER_FUNCTIONS = Object.freeze([
  "claim_next_job_v1", "renew_job_lease_v1", "settle_job_v1",
  "recover_expired_jobs_v1"
]);

function parseRlsStatus(value) {
  if (Array.isArray(value)) return value;
  if (typeof value === "string") {
    try {
      const parsed = JSON.parse(value);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }
  return [];
}

/**
 * Read-only startup verification for core project/runtime tables and tenant RLS.
 * Worker RPCs are optional until worker execution is explicitly enabled.
 */
export async function inspectCorePostgresSchema(pool, { requireWorkerFunctions = false } = {}) {
  if (!pool || typeof pool.query !== "function") {
    throw new TypeError("A PostgreSQL pool with a query method is required.");
  }
  const result = await pool.query(SCHEMA_CHECK_SQL);
  const row = result?.rows?.[0] || {};
  const missingRelations = REQUIRED_RELATIONS.filter((name) => row[name] !== true);
  const rlsStatus = parseRlsStatus(row.rls_status);
  const rlsByTable = new Map(rlsStatus.map((item) => [item.table, item]));
  const missingRlsRelations = REQUIRED_RLS_RELATIONS.filter((name) => rlsByTable.get(name)?.rlsEnabled !== true);
  const missingRlsPolicies = REQUIRED_RLS_RELATIONS.filter((name) => {
    const policyCount = Number(rlsByTable.get(name)?.policyCount ?? 0);
    return !Number.isSafeInteger(policyCount) || policyCount < 1;
  });
  const missingRuntimeRolePrivileges = row.runtime_role_safe === true
    ? []
    : ["runtime login must be a non-owner, non-superuser, non-BYPASSRLS member of ev_core_app"];
  const missingWorkerFunctions = requireWorkerFunctions
    ? REQUIRED_WORKER_FUNCTIONS.filter((name) => row[name] !== true)
    : [];
  return Object.freeze({
    ready: missingRelations.length === 0 &&
      missingRlsRelations.length === 0 &&
      missingRlsPolicies.length === 0 &&
      missingRuntimeRolePrivileges.length === 0 &&
      missingWorkerFunctions.length === 0,
    missingRelations: Object.freeze(missingRelations),
    missingRlsRelations: Object.freeze(missingRlsRelations),
    missingRlsPolicies: Object.freeze(missingRlsPolicies),
    missingRuntimeRolePrivileges: Object.freeze(missingRuntimeRolePrivileges),
    missingWorkerFunctions: Object.freeze(missingWorkerFunctions)
  });
}
