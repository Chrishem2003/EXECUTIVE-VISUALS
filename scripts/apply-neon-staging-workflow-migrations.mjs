import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { Pool } from "pg";

const MIGRATIONS_DIR = fileURLToPath(new URL("../database/neon/migrations/", import.meta.url));
const APPLY_CONFIRMATION = "APPLY_TO_ISOLATED_STAGING";
const BASELINE_SEQUENCE = 20;

export function buildNeonStagingMigrationPlan({ migrations, appliedRows }) {
  const files = [...migrations]
    .filter(item => /^\d{4}_[a-z0-9_]+\.sql$/.test(item.name))
    .map(item => ({ ...item, sequence: Number(item.name.slice(0, 4)) }))
    .sort((a, b) => a.sequence - b.sequence || a.name.localeCompare(b.name, "en"));
  if (!files.length) throw new Error("No numbered Neon migrations were supplied.");

  const byName = new Map();
  const byVersion = new Map();
  for (const row of appliedRows) {
    const version = Number(row.version);
    const filename = String(row.filename || "");
    const checksum = String(row.checksum_sha256 || "");
    if (!Number.isInteger(version) || version < 1 || !filename || !/^[a-f0-9]{64}$/.test(checksum)) {
      throw new Error("The Neon migration ledger contains an invalid row.");
    }
    if (byName.has(filename) || byVersion.has(version)) {
      throw new Error("The Neon migration ledger contains duplicate filenames or versions.");
    }
    byName.set(filename, { version, checksum_sha256: checksum });
    byVersion.set(version, filename);
  }

  const seenSequences = new Set();
  for (const file of files) {
    if (seenSequences.has(file.sequence)) {
      throw new Error("Duplicate Neon migration file sequence: " + file.sequence);
    }
    seenSequences.add(file.sequence);
  }

  for (let sequence = 1; sequence <= BASELINE_SEQUENCE; sequence += 1) {
    const file = files.find(item => item.sequence === sequence);
    if (!file) throw new Error("Required baseline migration is missing: " + String(sequence).padStart(4, "0"));
    const applied = byName.get(file.name);
    if (!applied) throw new Error("Staging baseline migration is not recorded: " + file.name);
    if (applied.checksum_sha256 !== file.sha256) {
      throw new Error("Applied baseline migration checksum differs from source: " + file.name);
    }
  }

  const pendingFiles = files.filter(file => file.sequence > BASELINE_SEQUENCE);
  if (!pendingFiles.length) return [];
  const firstPending = pendingFiles[0].sequence;
  if (firstPending !== BASELINE_SEQUENCE + 1) {
    throw new Error("The canonical Neon workflow migration sequence must continue at 0021.");
  }
  for (let index = 1; index < pendingFiles.length; index += 1) {
    if (pendingFiles[index].sequence !== pendingFiles[index - 1].sequence + 1) {
      throw new Error("The canonical Neon migration sequence contains a gap.");
    }
  }

  let nextVersion = Math.max(0, ...appliedRows.map(row => Number(row.version) || 0)) + 1;
  const plan = [];
  for (const file of pendingFiles) {
    const applied = byName.get(file.name);
    if (applied) {
      if (applied.checksum_sha256 !== file.sha256) {
        throw new Error("Applied migration checksum differs from source: " + file.name);
      }
      continue;
    }
    if (byVersion.has(nextVersion)) {
      throw new Error("The next available Neon migration ledger version is unexpectedly occupied.");
    }
    plan.push({ ...file, version: nextVersion });
    nextVersion += 1;
  }
  return plan;
}

export function validateNeonStagingMigrationTarget({
  target,
  confirmation,
  connectionString,
  expectedHostname,
  expectedBranchId,
  expectedProjectId,
  expectedEndpointId,
  expectedDatabase,
  expectedRole,
  apply = false
}) {
  if (target !== "staging") throw new Error("Neon workflow migrations may only target an explicitly named staging environment.");
  if (apply && confirmation !== APPLY_CONFIRMATION) {
    throw new Error("Set NEON_STAGING_MIGRATION_CONFIRM=APPLY_TO_ISOLATED_STAGING to authorize this staging migration run.");
  }
  if (!expectedHostname || !expectedBranchId || !expectedProjectId || !expectedEndpointId ||
      !expectedDatabase || !expectedRole) {
    throw new Error("The Neon staging project, branch, endpoint, hostname, database and migration role must all be explicitly allowlisted.");
  }
  if (expectedRole !== "executive_visuals_owner") {
    throw new Error("Staging migrations must use the dedicated executive_visuals_owner role, never a superuser or runtime login.");
  }
  let url;
  try { url = new URL(String(connectionString || "")); }
  catch { throw new Error("NEON_STAGING_MIGRATION_DATABASE_URL must be a valid PostgreSQL URL."); }
  const username = decodeURIComponent(url.username || "");
  if (!["postgres:", "postgresql:"].includes(url.protocol) ||
      url.hostname !== expectedHostname ||
      !url.hostname.startsWith(expectedEndpointId + ".") ||
      !url.hostname.endsWith(".us-east-2.aws.neon.tech") ||
      url.hostname.includes("-pooler") ||
      url.pathname.replace(/^\//, "") !== expectedDatabase ||
      url.searchParams.get("sslmode") !== "require" ||
      username !== expectedRole ||
      !url.password) {
    throw new Error("Migration connection does not match the explicitly allowlisted direct Neon staging endpoint, database, owner role and TLS requirements.");
  }
  return { hostname: url.hostname, database: expectedDatabase, role: username };
}

export function stripOuterMigrationTransaction(sql) {
  let value = String(sql || "").replace(/^\uFEFF/, "");
  value = value.replace(/^((?:\s*--[^\n]*\n|\s*\n)*)BEGIN\s*;\s*/i, "$1");
  value = value.replace(/\s*COMMIT\s*;\s*$/i, "\n");
  if (!value.trim()) throw new Error("Neon migration SQL is empty after removing its outer transaction wrapper.");
  return value;
}

async function loadMigrations() {
  const names = await readdir(MIGRATIONS_DIR);
  const files = names.filter(name => /^\d{4}_[a-z0-9_]+\.sql$/.test(name)).sort((a, b) => a.localeCompare(b, "en"));
  return Promise.all(files.map(async name => {
    const sql = await readFile(resolve(MIGRATIONS_DIR, name), "utf8");
    return { name, sql, sha256: createHash("sha256").update(sql, "utf8").digest("hex") };
  }));
}

function migrationTargetFromEnv(apply) {
  return validateNeonStagingMigrationTarget({
    target: process.env.NEON_STAGING_MIGRATION_TARGET,
    confirmation: process.env.NEON_STAGING_MIGRATION_CONFIRM,
    connectionString: process.env.NEON_STAGING_MIGRATION_DATABASE_URL,
    expectedHostname: process.env.NEON_STAGING_MIGRATION_EXPECTED_HOSTNAME,
    expectedBranchId: process.env.NEON_STAGING_MIGRATION_EXPECTED_BRANCH_ID,
    expectedProjectId: process.env.NEON_STAGING_MIGRATION_EXPECTED_PROJECT_ID,
    expectedEndpointId: process.env.NEON_STAGING_MIGRATION_EXPECTED_ENDPOINT_ID,
    expectedDatabase: process.env.NEON_STAGING_MIGRATION_EXPECTED_DATABASE,
    expectedRole: process.env.NEON_STAGING_MIGRATION_EXPECTED_ROLE,
    apply
  });
}

async function verifyConnectedIdentity(client, target) {
  const result = await client.query(
    "SELECT current_database() AS database, current_user AS role, " +
    "current_setting('neon.branch_id', true) AS branch_id, " +
    "current_setting('neon.project_id', true) AS project_id, " +
    "current_setting('neon.endpoint_id', true) AS endpoint_id, " +
    "has_schema_privilege(current_user, 'executive_visuals', 'CREATE') AS can_create_app_schema, " +
    "has_schema_privilege(current_user, 'executive_visuals_meta', 'CREATE') AS can_create_meta_schema"
  );
  const identity = result.rows[0];
  if (!identity ||
      identity.database !== target.database ||
      identity.role !== target.role ||
      identity.branch_id !== process.env.NEON_STAGING_MIGRATION_EXPECTED_BRANCH_ID ||
      identity.project_id !== process.env.NEON_STAGING_MIGRATION_EXPECTED_PROJECT_ID ||
      identity.endpoint_id !== process.env.NEON_STAGING_MIGRATION_EXPECTED_ENDPOINT_ID ||
      !identity.can_create_app_schema || !identity.can_create_meta_schema) {
    throw new Error("Connected Neon database identity does not match the allowlisted isolated staging project, branch, endpoint, role and schemas.");
  }
  const roleResult = await client.query(
    "SELECT rolcanlogin, rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user"
  );
  const role = roleResult.rows[0];
  if (!role || !role.rolcanlogin || role.rolsuper || !role.rolbypassrls) {
    throw new Error("Migration role must be the non-superuser staging owner login with the required migration privileges.");
  }
  return identity;
}

async function readMigrationLedger(client) {
  const exists = await client.query(
    "SELECT to_regclass('executive_visuals_meta.schema_migrations') IS NOT NULL AS exists"
  );
  if (!exists.rows[0]?.exists) {
    throw new Error("The executive_visuals_meta.schema_migrations ledger is missing; refusing to bootstrap an unknown staging database.");
  }
  const result = await client.query(
    "SELECT version, filename, checksum_sha256 FROM executive_visuals_meta.schema_migrations ORDER BY version"
  );
  return result.rows;
}

async function inspectRequiredSchema(client) {
  const result = await client.query(
    "SELECT " +
    "to_regclass('executive_visuals.workflow_asset_upload_reservations') IS NOT NULL AS upload_reservations, " +
    "to_regclass('executive_visuals.workflow_dubbing_tasks') IS NOT NULL AS dubbing_tasks, " +
    "to_regclass('executive_visuals.workflow_dubbing_webhook_inbox') IS NOT NULL AS dubbing_webhook_inbox, " +
    "to_regclass('executive_visuals.workflow_video_translation_tasks') IS NOT NULL AS video_translation_tasks, " +
    "to_regclass('executive_visuals.workflow_provider_operations') IS NOT NULL AS provider_operations, " +
    "to_regclass('executive_visuals.video_transformation_plans') IS NOT NULL AS video_transformation_plans, to_regclass('executive_visuals.video_transformation_tasks') IS NOT NULL AS video_transformation_tasks, " +
    "to_regclass('executive_visuals.workflow_dubbing_tasks') IS NOT NULL AND EXISTS (" +
    "SELECT 1 FROM information_schema.columns WHERE table_schema='executive_visuals' " +
    "AND table_name='workflow_dubbing_tasks' AND column_name='billable_audio_seconds') AS billable_audio_seconds, " +
    "to_regprocedure('executive_visuals.register_workflow_dubbing_task_v2(uuid,uuid,text,uuid,uuid,uuid,text,text,text,text,numeric,text,numeric,text,numeric)') IS NOT NULL AS dubbing_register_v2"
  );
  return result.rows[0] || {};
}

async function verifyPostMigrationSecurity(client) {
  const result = await client.query(
    "WITH protected(table_name) AS (SELECT unnest(ARRAY[" +
    "'workflow_asset_upload_reservations','workflow_assets','workflow_cancellation_requests'," +
    "'workflow_financial_quotes','workflow_node_runs','workflow_provider_budget_approvals'," +
    "'workflow_provider_budget_reservations','workflow_provider_cost_ledger','workflow_runs'," +
    "'workflow_dubbing_tasks','workflow_dubbing_webhook_inbox','workflow_video_translation_tasks'," +
    "'workflow_provider_operations']::text[])) " +
    "SELECT count(c.oid)=13 AS all_workflow_tables_present, " +
    "bool_and(c.relrowsecurity) AS all_workflow_tables_rls, " +
    "bool_and(NOT has_table_privilege(api.oid,c.oid,'SELECT') AND NOT has_table_privilege(api.oid,c.oid,'INSERT') " +
    "AND NOT has_table_privilege(api.oid,c.oid,'UPDATE') AND NOT has_table_privilege(api.oid,c.oid,'DELETE')) AS api_no_direct_access, " +
    "bool_and(NOT has_table_privilege(worker.oid,c.oid,'SELECT') AND NOT has_table_privilege(worker.oid,c.oid,'INSERT') " +
    "AND NOT has_table_privilege(worker.oid,c.oid,'UPDATE') AND NOT has_table_privilege(worker.oid,c.oid,'DELETE')) AS worker_no_direct_access, " +
    "(SELECT has_function_privilege('executive_visuals_worker_login'," +
    "'executive_visuals.register_workflow_dubbing_task_v2(uuid,uuid,text,uuid,uuid,uuid,text,text,text,text,numeric,text,numeric,text,numeric)','EXECUTE')) AS worker_can_register_dubbing, " +
    "(SELECT has_function_privilege('executive_visuals_api_login'," +
    "'executive_visuals.register_workflow_dubbing_task_v2(uuid,uuid,text,uuid,uuid,uuid,text,text,text,text,numeric,text,numeric,text,numeric)','EXECUTE')) AS api_can_register_dubbing " +
    "FROM protected p LEFT JOIN pg_class c ON c.oid=to_regclass('executive_visuals.'||p.table_name) " +
    "CROSS JOIN pg_roles api CROSS JOIN pg_roles worker " +
    "WHERE api.rolname='executive_visuals_api_login' AND worker.rolname='executive_visuals_worker_login'"
  );
  const row = result.rows[0];
  if (!row || !row.all_workflow_tables_present || !row.all_workflow_tables_rls ||
      !row.api_no_direct_access || !row.worker_no_direct_access ||
      !row.worker_can_register_dubbing || row.api_can_register_dubbing) {
    throw new Error("Post-migration workflow RLS and worker-only RPC privileges did not pass acceptance.");
  }
}

async function run() {
  const apply = process.argv.includes("--apply");
  const target = migrationTargetFromEnv(apply);
  const migrations = await loadMigrations();
  const pool = new Pool({
    connectionString: process.env.NEON_STAGING_MIGRATION_DATABASE_URL,
    max: 1,
    connectionTimeoutMillis: 5000,
    idleTimeoutMillis: 10000,
    ssl: { rejectUnauthorized: true }
  });
  const client = await pool.connect();
  try {
    const identity = await verifyConnectedIdentity(client, target);
    const appliedRows = await readMigrationLedger(client);
    const plan = buildNeonStagingMigrationPlan({ migrations, appliedRows });
    process.stdout.write("Neon staging migration target verified: project=" + identity.project_id +
      " branch=" + identity.branch_id + " endpoint=" + identity.endpoint_id +
      " database=" + identity.database + " role=" + identity.role + "\n");
    if (!apply) {
      process.stdout.write("DRY RUN — no migration SQL executed. Existing ledger rows: " + appliedRows.length + "\n");
      for (const item of plan) {
        process.stdout.write("PLAN ledger-version=" + item.version + " source-file=" + item.name + " sha256=" + item.sha256 + "\n");
      }
      const current = await inspectRequiredSchema(client);
      const missing = Object.entries(current).filter(([, value]) => value !== true).map(([key]) => key);
      process.stdout.write("Current canonical workflow schema gaps: " + (missing.length ? missing.join(", ") : "none") + "\n");
      process.stdout.write("To apply only after explicit isolated-staging approval, rerun with --apply and the confirmation variable.\n");
      return;
    }

    if (!plan.length) {
      await verifyPostMigrationSecurity(client);
      process.stdout.write("No pending Neon workflow migrations. Post-migration security acceptance passed.\n");
      return;
    }

    for (const item of plan) {
      process.stdout.write("APPLY ledger-version=" + item.version + " source-file=" + item.name + "\n");
      await client.query("BEGIN");
      try {
        await client.query("SET LOCAL lock_timeout = '5s'");
        await client.query("SET LOCAL statement_timeout = '120s'");
        await client.query(stripOuterMigrationTransaction(item.sql));
        await client.query(
          "INSERT INTO executive_visuals_meta.schema_migrations(version, filename, checksum_sha256) VALUES ($1, $2, $3)",
          [item.version, item.name, item.sha256]
        );
        await client.query("COMMIT");
      } catch (error) {
        await client.query("ROLLBACK");
        throw new Error("Neon staging migration failed and was rolled back: " + item.name + ": " + String(error?.message || error));
      }
      process.stdout.write("VERIFIED ledger-version=" + item.version + " source-file=" + item.name + "\n");
    }

    const remaining = await inspectRequiredSchema(client);
    const missing = Object.entries(remaining).filter(([, value]) => value !== true).map(([key]) => key);
    if (missing.length) throw new Error("Migrations completed but required canonical workflow objects are missing: " + missing.join(", "));
    await verifyPostMigrationSecurity(client);
    process.stdout.write("Canonical Neon workflow schema and worker-only RLS acceptance passed. No application deploy was performed.\n");
  } finally {
    client.release();
    await pool.end();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  run().catch(error => {
    process.stderr.write("Neon staging migration reconciliation failed: " + String(error?.message || error) + "\n");
    process.exitCode = 1;
  });
}
