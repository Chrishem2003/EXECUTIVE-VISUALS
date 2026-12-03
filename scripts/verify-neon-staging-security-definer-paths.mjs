import { fileURLToPath } from "node:url";
import pg from "pg";

const { Pool } = pg;

export async function verifyNeonStagingSecurityDefinerPaths({ pool }) {
  if (!pool || typeof pool.connect !== "function") throw new TypeError("A PostgreSQL pool is required.");
  const client = await pool.connect();
  try {
    const result = await client.query(`
      WITH privileged AS (
        SELECT p.oid, p.proconfig, p.proowner
        FROM pg_proc p
        JOIN pg_namespace n ON n.oid = p.pronamespace
        WHERE n.nspname = 'executive_visuals'
          AND p.prosecdef
      )
      SELECT
        (SELECT count(*)::integer FROM privileged) AS routine_count,
        (SELECT count(*)::integer FROM privileged p
          WHERE NOT EXISTS (
            SELECT 1
            FROM unnest(coalesce(p.proconfig, ARRAY[]::text[])) cfg
            WHERE cfg LIKE 'search_path=%' AND right(cfg, 7) = 'pg_temp'
          )
        ) AS unsafe_search_path_count,
        (SELECT count(*)::integer FROM privileged p
          WHERE has_function_privilege('public', p.oid, 'EXECUTE')
        ) AS public_execute_count,
        (SELECT count(*)::integer FROM privileged p
          WHERE pg_get_userbyid(p.proowner) <> 'executive_visuals_owner'
        ) AS unexpected_owner_count,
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
      safeSearchPaths: Number(row.unsafe_search_path_count) === 0,
      noPublicExecute: Number(row.public_execute_count) === 0,
      expectedOwner: Number(row.unexpected_owner_count) === 0,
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
