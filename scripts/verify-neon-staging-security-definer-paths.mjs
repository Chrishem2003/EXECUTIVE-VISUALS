import { fileURLToPath } from "node:url";
import pg from "pg";

const { Pool } = pg;

export async function verifyNeonStagingSecurityDefinerPaths({ pool }) {
  if (!pool || typeof pool.connect !== "function") throw new TypeError("A PostgreSQL pool is required.");
  const client = await pool.connect();
  try {
    const result = await client.query(`
      WITH RECURSIVE privileged AS (
        SELECT p.oid, p.proconfig, p.proowner
        FROM pg_proc p
        JOIN pg_namespace n ON n.oid = p.pronamespace
        WHERE n.nspname = 'executive_visuals'
          AND p.prosecdef
      ),
      runtime_roles AS (
        SELECT oid, rolname, rolcanlogin, rolsuper, rolbypassrls, rolcreatedb, rolcreaterole
        FROM pg_roles
        WHERE rolname IN ('executive_visuals_api_login', 'executive_visuals_worker_login')
      ),
      role_memberships(runtime_role_oid, member_role_oid, can_inherit, can_set, can_admin) AS (
        SELECT oid, oid, true, true, true FROM runtime_roles
        UNION
        SELECT memberships.runtime_role_oid, grants.roleid,
          memberships.can_inherit AND grants.inherit_option,
          memberships.can_set AND grants.set_option,
          memberships.can_admin
        FROM role_memberships memberships
        JOIN pg_auth_members grants ON grants.member = memberships.member_role_oid
        WHERE memberships.can_admin OR memberships.can_inherit OR memberships.can_set
      )
      SELECT
        (SELECT count(*)::integer FROM privileged) AS routine_count,
        (SELECT count(*)::integer FROM runtime_roles WHERE rolcanlogin) AS runtime_login_count,
        (SELECT count(*)::integer FROM runtime_roles
          WHERE rolsuper OR rolbypassrls OR rolcreatedb OR rolcreaterole
        ) AS runtime_elevated_role_count,
        (SELECT count(DISTINCT memberships.runtime_role_oid)::integer
          FROM role_memberships memberships
          WHERE memberships.member_role_oid <> memberships.runtime_role_oid
            AND (memberships.can_inherit OR memberships.can_set)
            AND memberships.member_role_oid = (
              SELECT oid FROM pg_roles WHERE rolname = 'executive_visuals_owner'
            )
        ) AS runtime_owner_membership_count,
        (SELECT count(DISTINCT memberships.runtime_role_oid)::integer
          FROM role_memberships memberships
          JOIN pg_roles inherited ON inherited.oid = memberships.member_role_oid
          WHERE memberships.can_set
            AND (
              inherited.rolsuper
              OR inherited.rolbypassrls
              OR inherited.rolcreatedb
              OR inherited.rolcreaterole
            )
        ) AS runtime_elevated_attribute_membership_count,
        (SELECT count(DISTINCT memberships.runtime_role_oid)::integer
          FROM role_memberships memberships
          JOIN pg_auth_members grants
            ON grants.member = memberships.member_role_oid
           AND grants.admin_option
          JOIN pg_roles target ON target.oid = grants.roleid
          WHERE memberships.can_admin
            AND (
              target.rolname = 'executive_visuals_owner'
              OR target.rolsuper
              OR target.rolbypassrls
              OR target.rolcreatedb
              OR target.rolcreaterole
            )
        ) AS runtime_admin_option_membership_count,
        (SELECT count(*)::integer FROM privileged p
          WHERE NOT EXISTS (
            SELECT 1
            FROM unnest(coalesce(p.proconfig, ARRAY[]::text[])) cfg
            WHERE cfg IN (
              'search_path=pg_catalog, executive_visuals, pg_temp',
              'search_path=pg_catalog, pg_temp'
            )
          )
        ) AS unsafe_search_path_count,
        (SELECT count(*)::integer FROM privileged p
          WHERE has_function_privilege('public', p.oid, 'EXECUTE')
        ) AS public_execute_count,
        (SELECT count(*)::integer FROM privileged p
          WHERE pg_get_userbyid(p.proowner) <> 'executive_visuals_owner'
        ) AS unexpected_owner_count,
        (SELECT n.nspowner = r.oid FROM pg_namespace n CROSS JOIN pg_roles r WHERE n.nspname = 'executive_visuals' AND r.rolname = 'executive_visuals_owner') AS expected_schema_owner,
        has_schema_privilege('executive_visuals_owner', 'executive_visuals', 'USAGE') AS owner_schema_usage,
        has_schema_privilege('executive_visuals_owner', 'executive_visuals', 'CREATE') AS owner_schema_create,
        (SELECT count(*)::integer FROM (VALUES
          ('executive_visuals_api_login'), ('executive_visuals_worker_login')
        ) AS runtime_roles(role_name)
          WHERE has_schema_privilege(role_name, 'executive_visuals', 'USAGE')
        ) AS runtime_schema_usage_count,
        (SELECT count(*)::integer FROM (VALUES
          ('executive_visuals_api_login'), ('executive_visuals_worker_login')
        ) AS runtime_roles(role_name)
          WHERE has_schema_privilege(role_name, 'executive_visuals', 'CREATE')
        ) AS runtime_schema_create_count,
        has_schema_privilege('public', 'executive_visuals', 'CREATE') AS public_schema_create,
        (SELECT count(*)::integer FROM executive_visuals_meta.schema_migrations WHERE version = 26) AS migration_26_count,
        (SELECT max(version)::integer FROM executive_visuals_meta.schema_migrations) AS latest_migration
    `);
    const row = result.rows?.[0];
    if (!row) throw new Error("Security-definer verification returned no result.");
    const checks = {
      routinesPresent: Number(row.routine_count) > 0,
      runtimeLoginsPresent: Number(row.runtime_login_count) === 2,
      runtimeRolesLeastPrivilege: Number(row.runtime_elevated_role_count) === 0,
      noRuntimeOwnerMembership: Number(row.runtime_owner_membership_count) === 0,
      noSettableElevatedRoleMembership: Number(row.runtime_elevated_attribute_membership_count) === 0,
      noDelegatedPrivilegedRoleAdministration: Number(row.runtime_admin_option_membership_count) === 0,
      safeSearchPaths: Number(row.unsafe_search_path_count) === 0,
      noPublicExecute: Number(row.public_execute_count) === 0,
      expectedOwner: Number(row.unexpected_owner_count) === 0,
      trustedSchemaOwner: row.expected_schema_owner === true,
      ownerSchemaAccess: row.owner_schema_usage === true && row.owner_schema_create === true,
      runtimeSchemaUsage: Number(row.runtime_schema_usage_count) === 2,
      runtimeSchemaCreateDenied: Number(row.runtime_schema_create_count) === 0,
      publicSchemaCreateDenied: row.public_schema_create === false,
      migration26Applied: Number(row.migration_26_count) === 1,
      latestMigration: Number(row.latest_migration) === 26
    };
    const failed = Object.entries(checks).filter(([, passed]) => !passed).map(([name]) => name);
    if (failed.length) throw new Error("Neon staging SECURITY DEFINER verification failed: " + failed.join(", ") + ".");
    return { verified: true, checks, routineCount: Number(row.routine_count) };
  } finally {
    client.release();
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const connectionString = process.env.NEON_STAGING_DATABASE_URL_UNPOOLED;
  if (!connectionString) throw new Error("NEON_STAGING_DATABASE_URL_UNPOOLED is required.");
  const parsed = new URL(connectionString);
  if (!["postgres:", "postgresql:"].includes(parsed.protocol) ||
      !parsed.hostname.endsWith(".neon.tech") ||
      parsed.hostname.includes("-pooler") ||
      parsed.searchParams.get("sslmode") !== "require") {
    throw new Error("Verification requires a direct, non-pooled Neon TLS connection.");
  }
  if (parsed.hostname !== process.env.NEON_STAGING_DATABASE_HOST) {
    throw new Error("Verification target does not match the approved staging host.");
  }
  if (parsed.pathname.replace(/^\//, "") !== process.env.NEON_STAGING_DATABASE_NAME) {
    throw new Error("Verification database does not match the approved staging database.");
  }
  const pool = new Pool({ connectionString, max: 1, connectionTimeoutMillis: 10000 });
  try {
    const result = await verifyNeonStagingSecurityDefinerPaths({ pool });
    process.stdout.write(JSON.stringify(result) + "\n");
  } finally {
    await pool.end();
  }
}
