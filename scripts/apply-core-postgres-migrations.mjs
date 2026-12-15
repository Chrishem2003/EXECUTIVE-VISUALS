import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { Pool } from "pg";

const MIGRATIONS_DIR = fileURLToPath(new URL("../server/migrations/postgres/", import.meta.url));
const APPLY_CONFIRMATION = "APPLY_TO_ISOLATED_STAGING";
const APPROVED_STAGING_BRANCH_SLUG = "rapid-cherry-bemy096c";

export function buildCorePostgresMigrationPlan(entries) {
  const files = entries
    .filter(name => /^\d{4}[a-z]?-[a-z0-9-]+\.sql$/.test(name))
    .sort((a, b) => a.localeCompare(b, "en"));
  const seen = new Set();
  return files.map(name => {
    const sequenceKey = name.match(/^(\d{4}[a-z]?)-/)[1];
    if (seen.has(sequenceKey)) throw new Error("Duplicate core PostgreSQL migration sequence: " + sequenceKey);
    seen.add(sequenceKey);
    return {
      name,
      version: name.replace(/\.sql$/, "").replaceAll("-", "_"),
      sequence: Number(sequenceKey.slice(0, 4)),
      sequenceSuffix: sequenceKey.slice(4)
    };
  });
}

export function validateCorePostgresMigrationTarget({
  target,
  confirmation,
  connectionString,
  expectedHostname,
  expectedBranchSlug,
  expectedDatabase
}) {
  if (target !== "staging") throw new Error("Core PostgreSQL migrations may only target an explicitly named staging environment.");
  if (confirmation !== APPLY_CONFIRMATION) throw new Error("Set CORE_POSTGRES_MIGRATION_CONFIRM=APPLY_TO_ISOLATED_STAGING to authorize this staging migration run.");
  if (expectedBranchSlug !== APPROVED_STAGING_BRANCH_SLUG) {
    throw new Error("This runner is restricted to the approved isolated Neon staging branch slug.");
  }
  if (!expectedHostname || !expectedBranchSlug || !expectedDatabase) {
    throw new Error("Expected Neon hostname, branch slug and database must all be explicitly allowlisted.");
  }
  let url;
  try { url = new URL(String(connectionString || "")); }
  catch { throw new Error("CORE_POSTGRES_MIGRATION_DATABASE_URL must be a valid PostgreSQL URL."); }
  if (!["postgres:", "postgresql:"].includes(url.protocol) ||
      !url.hostname.endsWith(".neon.tech") ||
      url.hostname !== expectedHostname ||
      !url.hostname.includes(expectedBranchSlug) ||
      url.pathname.replace(/^\//, "") !== expectedDatabase ||
      url.searchParams.get("sslmode") !== "require" ||
      !url.username || !url.password) {
    throw new Error("Migration target does not exactly match the explicitly allowlisted Neon staging hostname, branch slug, database and TLS requirements.");
  }
  return { hostname: url.hostname, database: expectedDatabase };
}

async function loadPlan() {
  const names = await readdir(MIGRATIONS_DIR);
  const plan = buildCorePostgresMigrationPlan(names);
  return Promise.all(plan.map(async item => {
    const sql = await readFile(resolve(MIGRATIONS_DIR, item.name), "utf8");
    return { ...item, sql, sha256: createHash("sha256").update(sql, "utf8").digest("hex") };
  }));
}

async function run() {
  const plan = await loadPlan();
  const apply = process.argv.includes("--apply");
  if (!plan.length) throw new Error("No core PostgreSQL migrations were found.");
  if (!apply) {
    process.stdout.write("DRY RUN — no database connection opened and no SQL executed.\n");
    for (const item of plan) process.stdout.write(item.name + "  " + item.sha256 + "\n");
    process.stdout.write("To apply, explicitly configure the staging allowlist and pass --apply.\n");
    return;
  }

  const target = validateCorePostgresMigrationTarget({
    target: process.env.CORE_POSTGRES_MIGRATION_TARGET,
    confirmation: process.env.CORE_POSTGRES_MIGRATION_CONFIRM,
    connectionString: process.env.CORE_POSTGRES_MIGRATION_DATABASE_URL,
    expectedHostname: process.env.CORE_POSTGRES_EXPECTED_HOSTNAME,
    expectedBranchSlug: process.env.CORE_POSTGRES_EXPECTED_BRANCH_SLUG,
    expectedDatabase: process.env.CORE_POSTGRES_EXPECTED_DATABASE
  });
  const pool = new Pool({
    connectionString: process.env.CORE_POSTGRES_MIGRATION_DATABASE_URL,
    max: 1,
    connectionTimeoutMillis: 5000,
    idleTimeoutMillis: 10000,
    ssl: { rejectUnauthorized: true }
  });

  try {
    const identity = await pool.query("SELECT current_database() AS database, current_user AS role");
    if (identity.rows[0]?.database !== target.database) {
      throw new Error("Connected database identity does not match the allowlisted staging database.");
    }
    process.stdout.write("Connected to allowlisted staging database " + target.database + " using migration role " + identity.rows[0].role + ".\n");

    for (const item of plan) {
      const ledger = await pool.query("SELECT to_regclass('executive_visuals_core.schema_migrations') IS NOT NULL AS exists");
      if (ledger.rows[0]?.exists) {
        const applied = await pool.query(
          "SELECT version FROM executive_visuals_core.schema_migrations WHERE version = $1",
          [item.version]
        );
        if (applied.rowCount) {
          process.stdout.write("SKIP already applied: " + item.version + "\n");
          continue;
        }
      } else if (item.sequence !== 1) {
        throw new Error("Core migration ledger is missing before " + item.name + "; only migration 0001 can bootstrap it.");
      }

      process.stdout.write("APPLY " + item.name + " sha256=" + item.sha256 + "\n");
      await pool.query(item.sql);
      const verified = await pool.query(
        "SELECT version FROM executive_visuals_core.schema_migrations WHERE version = $1",
        [item.version]
      );
      if (!verified.rowCount) throw new Error("Migration completed without recording its version: " + item.version);
      process.stdout.write("VERIFIED " + item.version + "\n");
    }

    const runtimeRole = String(process.env.CORE_POSTGRES_RUNTIME_LOGIN_ROLE || "").trim();
    if (!/^[A-Za-z_][A-Za-z0-9_$]{0,62}$/.test(runtimeRole)) {
      throw new Error("Set CORE_POSTGRES_RUNTIME_LOGIN_ROLE to the dedicated non-owner login role used by the staging application.");
    }
    const roleCheckSql =
      "SELECT r.rolcanlogin, r.rolsuper, r.rolbypassrls, r.rolinherit, " +
      "EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace " +
      "WHERE n.nspname = 'executive_visuals_core' AND c.relowner = r.oid) " +
      "OR EXISTS (SELECT 1 FROM pg_namespace n WHERE n.nspname = 'executive_visuals_core' AND n.nspowner = r.oid) " +
      "AS owns_core_objects FROM pg_roles r WHERE r.rolname = $1";
    const roleCheck = await pool.query(roleCheckSql, [runtimeRole]);
    const role = roleCheck.rows[0];
    if (!role || !role.rolcanlogin || role.rolsuper || role.rolbypassrls || !role.rolinherit || role.owns_core_objects) {
      throw new Error("Runtime login role must exist, inherit privileges, be non-superuser, not BYPASSRLS, and own no core schema objects.");
    }
    const quotedRole = '"' + runtimeRole.replace(/"/g, '""') + '"';
    await pool.query("GRANT ev_core_app TO " + quotedRole);
    process.stdout.write("Verified non-owner runtime role and granted ev_core_app membership: " + runtimeRole + ".\n");
    process.stdout.write("Core PostgreSQL migration sequence completed. Application cutover and worker/provider gates remain separate approvals.\n");
  } finally {
    await pool.end();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  run().catch(error => {
    process.stderr.write("Core PostgreSQL migration failed: " + String(error?.message || error) + "\n");
    process.exitCode = 1;
  });
}
