import pg from "pg";
import { pathToFileURL } from "node:url";
import { resolveNeonStagingIdentity } from "../server/neon-staging-identity.mjs";

const { Pool } = pg;

export async function runNeonStagingHostedAcceptance({
  env = process.env,
  PoolClass = Pool
} = {}) {
  if (env.NEON_STAGING_HOSTED_ACCEPTANCE_ENABLED !== "true") {
    throw new Error("Hosted Neon staging acceptance is disabled; explicitly enable it for a manual staging run.");
  }

  const identity = resolveNeonStagingIdentity({
    env: {
      ...env,
      NEON_STAGING_BRANCH_NAME: env.NEON_STAGING_BRANCH_NAME || "staging"
    },
    requireEndpointBinding: true,
    expectedRole: "executive_visuals_api_login"
  });

  if (typeof PoolClass !== "function") throw new Error("PostgreSQL pool implementation is unavailable.");

  const pool = new PoolClass({
    connectionString: env.NEON_DATABASE_URL,
    max: 1,
    connectionTimeoutMillis: 8000,
    idleTimeoutMillis: 1000,
    ssl: { rejectUnauthorized: true }
  });

  try {
    const identityResult = await pool.query(`
      SELECT
        current_database() AS database_name,
        current_user AS role_name,
        current_setting('server_version_num')::integer AS server_version_num,
        pg_is_in_recovery() AS in_recovery,
        r.rolsuper AS is_superuser,
        r.rolcreatedb AS can_create_database,
        r.rolcreaterole AS can_create_role,
        r.rolreplication AS can_replicate,
        r.rolbypassrls AS bypasses_rls
      FROM pg_roles r
      WHERE r.rolname = current_user
    `);

    const actual = identityResult?.rows?.[0];
    if (!actual) throw new Error("Connected PostgreSQL role could not be verified.");
    if (actual.database_name !== identity.databaseName) throw new Error("Connected database does not match the approved staging database.");
    if (actual.role_name !== "executive_visuals_api_login") throw new Error("Connected role is not the dedicated staging API login.");
    if (Number(actual.server_version_num) < 170000) throw new Error("Hosted staging PostgreSQL must be version 17 or newer.");
    if (actual.in_recovery !== false) throw new Error("Hosted staging connection is not attached to a writable primary.");
    if (actual.is_superuser || actual.can_create_database || actual.can_create_role ||
        actual.can_replicate || actual.bypasses_rls) {
      throw new Error("The staging API database role has excessive PostgreSQL privileges.");
    }

    const schemaResult = await pool.query(`
      SELECT
        to_regnamespace('executive_visuals') IS NOT NULL AS application_schema_exists,
        to_regclass('executive_visuals_meta.schema_migrations') IS NOT NULL AS migration_ledger_exists,
        (SELECT count(*)::integer FROM pg_tables WHERE schemaname = 'executive_visuals') AS application_tables,
        (SELECT count(*)::integer FROM pg_class c
          JOIN pg_namespace n ON n.oid = c.relnamespace
          WHERE n.nspname = 'executive_visuals' AND c.relkind IN ('r','p') AND c.relrowsecurity) AS rls_tables,
        (SELECT count(*)::integer FROM pg_class c
          JOIN pg_namespace n ON n.oid = c.relnamespace
          WHERE n.nspname = 'executive_visuals' AND c.relkind IN ('r','p') AND c.relforcerowsecurity) AS forced_rls_tables,
        (SELECT count(*)::integer FROM pg_policies WHERE schemaname = 'executive_visuals') AS rls_policies,
        (to_regrole('executive_visuals_api_login') IS NOT NULL) AS api_role_exists,
        (SELECT count(*)::integer FROM pg_class c
          JOIN pg_namespace n ON n.oid = c.relnamespace
          JOIN pg_roles api ON api.rolname = 'executive_visuals_api_login'
          WHERE n.nspname = 'executive_visuals' AND c.relkind IN ('r','p')
            AND c.relowner = api.oid) AS api_owned_tables,
        (SELECT count(DISTINCT c.oid)::integer FROM pg_class c
          JOIN pg_namespace n ON n.oid = c.relnamespace
          JOIN pg_roles api ON api.rolname = 'executive_visuals_api_login'
          WHERE n.nspname = 'executive_visuals' AND c.relkind IN ('r','p')
            AND (has_table_privilege(api.oid,c.oid,'SELECT')
              OR has_table_privilege(api.oid,c.oid,'INSERT')
              OR has_table_privilege(api.oid,c.oid,'UPDATE')
              OR has_table_privilege(api.oid,c.oid,'DELETE')
              OR has_table_privilege(api.oid,c.oid,'TRUNCATE')
              OR has_table_privilege(api.oid,c.oid,'REFERENCES')
              OR has_table_privilege(api.oid,c.oid,'TRIGGER'))) AS api_privileged_tables,
        (SELECT count(DISTINCT c.oid)::integer FROM pg_class c
          JOIN pg_namespace n ON n.oid = c.relnamespace
          JOIN pg_roles api ON api.rolname = 'executive_visuals_api_login'
          WHERE n.nspname = 'executive_visuals' AND c.relkind IN ('r','p')
            AND c.relrowsecurity IS NOT TRUE
            AND (has_table_privilege(api.oid,c.oid,'SELECT')
              OR has_table_privilege(api.oid,c.oid,'INSERT')
              OR has_table_privilege(api.oid,c.oid,'UPDATE')
              OR has_table_privilege(api.oid,c.oid,'DELETE')
              OR has_table_privilege(api.oid,c.oid,'TRUNCATE')
              OR has_table_privilege(api.oid,c.oid,'REFERENCES')
              OR has_table_privilege(api.oid,c.oid,'TRIGGER'))) AS api_unprotected_tables
    `);

    const schema = schemaResult?.rows?.[0];
    if (!schema?.application_schema_exists) throw new Error("The executive_visuals application schema is missing.");
    if (!schema?.migration_ledger_exists) throw new Error("The durable PostgreSQL migration ledger is missing.");
    if (!Number.isFinite(Number(schema.application_tables)) || Number(schema.application_tables) < 1) throw new Error("The hosted staging application schema contains no tables.");
    if (!schema.api_role_exists) throw new Error("The dedicated staging API database role is missing.");
    if (!Number.isFinite(Number(schema.rls_tables)) || Number(schema.rls_tables) < 1 || !Number.isFinite(Number(schema.rls_policies)) || Number(schema.rls_policies) < 1) {
      throw new Error("No row-level-security protected application tables and policies were found.");
    }
    if (!Number.isFinite(Number(schema.api_privileged_tables)) || Number(schema.api_privileged_tables) < 0) {
      throw new Error("The staging API table privilege metrics could not be verified.");
    }
    if (!Number.isFinite(Number(schema.api_owned_tables)) || Number(schema.api_owned_tables) !== 0) {
      throw new Error("The staging API role must not own application tables.");
    }
    if (!Number.isFinite(Number(schema.api_unprotected_tables)) || Number(schema.api_unprotected_tables) !== 0) {
      throw new Error("The staging API role has table privileges on tables without row-level security.");
    }

    return Object.freeze({
      provider: "neon-postgres",
      projectId: identity.projectId,
      branchId: identity.branchId,
      endpointId: identity.endpointId,
      database: identity.databaseName,
      role: actual.role_name,
      postgresMajor: Math.floor(Number(actual.server_version_num) / 10000),
      applicationTables: Number(schema.application_tables),
      rowLevelSecurityTables: Number(schema.rls_tables),
      forcedRowLevelSecurityTables: Number(schema.forced_rls_tables),
      rowLevelSecurityPolicies: Number(schema.rls_policies),
      apiOwnedTables: Number(schema.api_owned_tables),
      apiPrivilegedTables: Number(schema.api_privileged_tables),
      apiUnprotectedTables: Number(schema.api_unprotected_tables),
      migrationLedgerPresent: true,
      readOnly: true
    });
  } finally {
    await pool.end();
  }
}

async function main() {
  const result = await runNeonStagingHostedAcceptance();
  console.log("NEON_STAGING_HOSTED_ACCEPTANCE_OK " + JSON.stringify(result));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(error => {
    console.error("NEON_STAGING_HOSTED_ACCEPTANCE_FAILED " + String(error?.message || "Acceptance failed."));
    process.exitCode = 1;
  });
}
