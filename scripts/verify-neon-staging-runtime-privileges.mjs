import { fileURLToPath } from "node:url";
import pg from "pg";

const { Pool } = pg;

export async function verifyNeonStagingRuntimePrivileges({ pool, expectedLatestMigration = 28 }) {
  if (!pool || typeof pool.connect !== "function") throw new TypeError("A PostgreSQL pool is required.");
  const client = await pool.connect();
  try {
    const result = await client.query(`
      WITH required_roles(role_name) AS (
        VALUES ('executive_visuals_api_login'), ('executive_visuals_worker_login')
      ),
      required_tables(table_name) AS (
        VALUES
          ('executive_visuals.workflow_asset_upload_intents'),
          ('executive_visuals.workflow_assets'),
          ('executive_visuals.workflow_runs'),
          ('executive_visuals.workflow_node_runs'),
          ('executive_visuals.workflow_cancellation_requests')
      ),
      direct_reads AS (
        SELECT r.role_name, t.table_name,
          has_table_privilege(r.role_name, t.table_name, 'SELECT') AS can_select,
          has_table_privilege(r.role_name, t.table_name, 'DELETE') AS can_delete
        FROM required_roles r CROSS JOIN required_tables t
      ),
      default_reads AS (
        SELECT count(*)::integer AS count
        FROM pg_default_acl d
        JOIN pg_namespace n ON n.oid = d.defaclnamespace
        CROSS JOIN LATERAL aclexplode(d.defaclacl) a
        WHERE d.defaclrole = 'executive_visuals_owner'::regrole
          AND n.nspname = 'executive_visuals'
          AND d.defaclobjtype = 'r'
          AND a.grantee IN ('executive_visuals_api_login'::regrole, 'executive_visuals_worker_login'::regrole)
          AND a.privilege_type = 'SELECT'
      ),
      runtime_access AS (
        SELECT c.oid, c.relname, c.relrowsecurity, c.relforcerowsecurity
        FROM pg_class c
        JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'executive_visuals'
          AND c.relkind IN ('r', 'p')
          AND (
            has_table_privilege('executive_visuals_api_login', c.oid, 'SELECT')
            OR has_table_privilege('executive_visuals_api_login', c.oid, 'INSERT')
            OR has_table_privilege('executive_visuals_api_login', c.oid, 'UPDATE')
            OR has_table_privilege('executive_visuals_api_login', c.oid, 'DELETE')
            OR has_table_privilege('executive_visuals_worker_login', c.oid, 'SELECT')
            OR has_table_privilege('executive_visuals_worker_login', c.oid, 'INSERT')
            OR has_table_privilege('executive_visuals_worker_login', c.oid, 'UPDATE')
            OR has_table_privilege('executive_visuals_worker_login', c.oid, 'DELETE')
          )
      )
      SELECT
        (SELECT count(*) FROM pg_roles WHERE rolname IN ('executive_visuals_api_login', 'executive_visuals_worker_login'))::integer AS role_count,
        (SELECT count(*)::integer FROM pg_roles
          WHERE rolname IN ('executive_visuals_api_login','executive_visuals_worker_login')
            AND (rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb)) AS elevated_runtime_role_count,
        (SELECT count(*)::integer FROM pg_auth_members m
          WHERE pg_get_userbyid(m.member) IN ('executive_visuals_api_login','executive_visuals_worker_login')) AS runtime_membership_count,
        (SELECT count(*)::integer FROM pg_auth_members m
          WHERE (pg_get_userbyid(m.member)='executive_visuals_api_login'
                 AND pg_get_userbyid(m.roleid)<>'executive_visuals_api')
             OR (pg_get_userbyid(m.member)='executive_visuals_worker_login'
                 AND pg_get_userbyid(m.roleid)<>'executive_visuals_worker')
             OR (pg_get_userbyid(m.member) IN ('executive_visuals_api_login','executive_visuals_worker_login')
                 AND (m.admin_option OR NOT m.inherit_option OR NOT m.set_option))) AS invalid_runtime_membership_count,
        (SELECT count(*)::integer FROM pg_roles r
          WHERE r.rolname IN ('executive_visuals_api_login','executive_visuals_worker_login')
            AND has_schema_privilege(r.rolname,'executive_visuals','CREATE')) AS runtime_schema_create_grants,
        (SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
          WHERE n.nspname='executive_visuals' AND c.relname IN (
            'workflow_asset_upload_intents','workflow_assets','workflow_runs',
            'workflow_node_runs','workflow_cancellation_requests'
          ) AND c.relkind='r')::integer AS table_count,
        (SELECT count(*) FROM direct_reads WHERE can_select)::integer AS direct_select_grants,
        (SELECT count(*) FROM direct_reads WHERE table_name='executive_visuals.workflow_asset_upload_intents' AND can_delete)::integer AS upload_intent_delete_grants,
        (SELECT count FROM default_reads) AS default_select_grants,
        (SELECT count(*)::integer FROM runtime_access WHERE NOT relrowsecurity OR NOT relforcerowsecurity) AS unprotected_runtime_tables,
        (SELECT count(*)::integer FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
          WHERE n.nspname='executive_visuals' AND c.relname IN ('localization_locales','provider_audio_submissions','vector_design_artifacts')
            AND c.relkind IN ('r','p') AND c.relrowsecurity AND c.relforcerowsecurity) AS owner_rls_table_count,
        (SELECT count(*)::integer FROM pg_policy p JOIN pg_class c ON c.oid=p.polrelid
          JOIN pg_namespace n ON n.oid=c.relnamespace
          WHERE n.nspname='executive_visuals'
            AND c.relname IN ('localization_locales','provider_audio_submissions','vector_design_artifacts')
            AND pg_get_expr(p.polqual,p.polrelid) LIKE '%app.owner_id%'
            AND pg_get_expr(p.polwithcheck,p.polrelid) LIKE '%app.owner_id%') AS owner_scope_policy_count,
        (SELECT count(*) FROM executive_visuals_meta.schema_migrations WHERE version BETWEEN 24 AND 25)::integer AS security_migrations_applied,
        (SELECT max(version) FROM executive_visuals_meta.schema_migrations)::integer AS latest_migration
    `);
    const row = result.rows?.[0];
    if (!row) throw new Error("Staging privilege verification returned no result.");
    const checks = {
      roles: Number(row.role_count) === 2,
      leastPrivilegeRoles: Number(row.elevated_runtime_role_count) === 0,
      expectedRoleMemberships: Number(row.runtime_membership_count) === 2 && Number(row.invalid_runtime_membership_count) === 0,
      noRuntimeSchemaCreate: Number(row.runtime_schema_create_grants) === 0,
      tables: Number(row.table_count) === 5,
      directSelect: Number(row.direct_select_grants) === 0,
      uploadIntentDelete: Number(row.upload_intent_delete_grants) === 0,
      defaultSelect: Number(row.default_select_grants) === 0,
      runtimeTablesForcedRls: Number(row.unprotected_runtime_tables) === 0,
      ownerScopedTables: Number(row.owner_rls_table_count) === 3,
      ownerScopePolicies: Number(row.owner_scope_policy_count) === 3,
      securityMigrations: Number(row.security_migrations_applied) === 2,
      latestMigration: Number(row.latest_migration) === expectedLatestMigration
    };
    const failed = Object.entries(checks).filter(([, passed]) => !passed).map(([name]) => name);
    if (failed.length) throw new Error("Neon staging runtime privilege verification failed: " + failed.join(", ") + ".");
    return { verified: true, checks };
  } finally {
    client.release();
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const connectionString = process.env.NEON_STAGING_DATABASE_URL_UNPOOLED;
  if (!connectionString) throw new Error("NEON_STAGING_DATABASE_URL_UNPOOLED is required.");
  const parsed = new URL(connectionString);
  if (parsed.hostname.includes("-pooler") || parsed.searchParams.get("sslmode") !== "require") {
    throw new Error("Privilege verification requires the direct TLS staging connection.");
  }
  if (parsed.hostname !== process.env.NEON_STAGING_DATABASE_HOST) {
    throw new Error("Privilege verification target does not match the approved staging host.");
  }
  const pool = new Pool({ connectionString, max: 1, connectionTimeoutMillis: 10000 });
  try {
    const expectedLatestMigration = Number(process.env.NEON_STAGING_EXPECTED_LATEST_MIGRATION ?? "28");
    if (!Number.isInteger(expectedLatestMigration) || expectedLatestMigration < 28) {
      throw new Error("NEON_STAGING_EXPECTED_LATEST_MIGRATION must be an integer of at least 28.");
    }
    const result = await verifyNeonStagingRuntimePrivileges({ pool, expectedLatestMigration });
    process.stdout.write(JSON.stringify(result) + "\n");
  } finally {
    await pool.end();
  }
}
