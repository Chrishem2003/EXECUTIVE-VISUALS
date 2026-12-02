import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";

const { Pool } = pg;
const DEFAULT_MIGRATIONS_DIR = join(dirname(fileURLToPath(import.meta.url)), "..", "database", "neon", "migrations");
const LOCK_KEY = "executive_visuals:neon_schema_migrations";

const APPROVED_STAGING_MIGRATION_TARGET = Object.freeze({
  target: "isolated-staging",
  projectId: "hidden-boat-85273783",
  branchId: "br-rapid-cherry-bemy096c",
  endpointId: "ep-floral-bird-bew4kq75",
  databaseName: "executive_visuals",
  branchName: "staging"
});

/**
 * Guard the CLI entry point before it opens a database connection.
 * Disposable local PostgreSQL is allowed only in CI. Any remote target must
 * prove the exact approved isolated staging identity and explicit confirmation.
 */
export function assertApprovedNeonMigrationTarget(connectionString, env = process.env) {
  let url;
  try { url = new URL(String(connectionString || "")); }
  catch { throw new Error("A valid PostgreSQL migration connection URL is required."); }
  if (!["postgres:", "postgresql:"].includes(url.protocol) || !url.hostname) {
    throw new Error("Migration target must be a PostgreSQL connection URL.");
  }

  const host = url.hostname.toLowerCase();
  if (["localhost", "127.0.0.1", "::1"].includes(host)) {
    if (env.CI !== "true") {
      throw new Error("Local PostgreSQL migration targets are permitted only in CI verification.");
    }
    return Object.freeze({ target: "ci-local" });
  }

  const approved = APPROVED_STAGING_MIGRATION_TARGET;
  if (env.NEON_MIGRATION_TARGET !== approved.target ||
      env.NEON_MIGRATION_CONFIRMATION !== "APPLY_ISOLATED_STAGING" ||
      env.NEON_STAGING_PROJECT_ID !== approved.projectId ||
      env.NEON_STAGING_BRANCH_ID !== approved.branchId ||
      env.NEON_STAGING_ENDPOINT_ID !== approved.endpointId ||
      env.NEON_STAGING_DATABASE_NAME !== approved.databaseName ||
      env.NEON_STAGING_BRANCH_NAME !== approved.branchName) {
    throw new Error("Remote Neon migrations require explicit confirmation and the exact allowlisted isolated staging project, branch, endpoint and database.");
  }

  const endpoint = host.split(".")[0];
  if (endpoint !== approved.endpointId ||
      !host.endsWith(".us-east-2.aws.neon.tech") ||
      endpoint.endsWith("-pooler") ||
      decodeURIComponent(url.pathname.replace(/^\\/+/, "")) !== approved.databaseName ||
      url.searchParams.get("sslmode") !== "require" ||
      !decodeURIComponent(url.username)) {
    throw new Error("Remote Neon migration connection does not match the approved direct, TLS-required isolated staging endpoint and database.");
  }

  return Object.freeze({
    target: approved.target,
    projectId: approved.projectId,
    branchId: approved.branchId,
    endpointId: approved.endpointId,
    databaseName: approved.databaseName
  });
}

function normalizeMigrationSql(source, filename) {
  let sql = String(source).replace(/^\uFEFF/, "").trim();
  sql = sql.replace(/^((?:\s*--[^\n]*(?:\n|$))*)begin\s*;/i, "$1").replace(/commit\s*;\s*$/i, "").trim();
  if (!sql) throw new Error(`Migration ${filename} is empty.`);
  if (/(?:^|;)\s*(?:begin|commit)\s*;/i.test(sql)) {
    throw new Error(`Migration ${filename} contains nested transaction control; split it into a single top-level transaction.`);
  }
  return sql;
}

function migrationVersion(filename) {
  const match = /^(\d{4})_[a-z0-9_]+\.sql$/i.exec(filename);
  return match ? Number(match[1]) : null;
}

export async function applyNeonMigrations({ pool, migrationsDir = DEFAULT_MIGRATIONS_DIR, logger = () => {} }) {
  if (!pool || typeof pool.connect !== "function") throw new TypeError("A PostgreSQL pool is required.");
  const files = (await readdir(migrationsDir))
    .map(name => ({ name, version: migrationVersion(name) }))
    .filter(item => item.version !== null)
    .sort((a, b) => a.version - b.version);
  if (!files.length) throw new Error("No numbered Neon PostgreSQL migrations were found.");
  for (let i = 1; i < files.length; i++) {
    if (files[i].version !== files[i - 1].version + 1) {
      throw new Error(`Migration sequence gap between ${files[i - 1].name} and ${files[i].name}.`);
    }
  }

  const client = await pool.connect();
  let locked = false;
  try {
    await client.query("select pg_advisory_lock(hashtext($1))", [LOCK_KEY]);
    locked = true;
    await client.query("create schema if not exists executive_visuals_meta");
    await client.query(`create table if not exists executive_visuals_meta.schema_migrations (
      version integer primary key,
      filename text not null,
      checksum_sha256 text not null check (checksum_sha256 ~ '^[a-f0-9]{64}$'),
      applied_at timestamptz not null default clock_timestamp()
    )`);

    const applied = [];
    for (const file of files) {
      const source = await readFile(join(migrationsDir, file.name), "utf8");
      const checksum = createHash("sha256").update(source).digest("hex");
      const existing = await client.query(
        "select filename, checksum_sha256 from executive_visuals_meta.schema_migrations where version=$1",
        [file.version]
      );
      if (existing.rows.length) {
        const row = existing.rows[0];
        if (row.filename !== file.name || row.checksum_sha256 !== checksum) {
          throw new Error(`Applied migration ${file.version} checksum mismatch; refusing to continue.`);
        }
        applied.push({ version: file.version, filename: file.name, status: "already_applied" });
        continue;
      }

      const sql = normalizeMigrationSql(source, file.name);
      await client.query("begin");
      try {
        await client.query(sql);
        await client.query(
          "insert into executive_visuals_meta.schema_migrations(version,filename,checksum_sha256) values($1,$2,$3)",
          [file.version, file.name, checksum]
        );
        await client.query("commit");
      } catch (error) {
        try { await client.query("rollback"); } catch {}
        throw new Error(`Migration ${file.name} failed: ${error.message}`, { cause: error });
      }
      applied.push({ version: file.version, filename: file.name, status: "applied" });
      logger(`Applied ${file.name}`);
    }
    return applied;
  } finally {
    if (locked) {
      try { await client.query("select pg_advisory_unlock(hashtext($1))", [LOCK_KEY]); } catch {}
    }
    client.release();
  }
}

function assertDirectConnection(connectionString) {
  const parsed = new URL(connectionString);
  if (parsed.hostname.includes("-pooler")) {
    throw new Error("Use Neon's direct (unpooled) connection string for schema migrations.");
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const connectionString = process.env.DATABASE_URL_UNPOOLED || process.env.DATABASE_URL;
  if (!connectionString) {
    process.stderr.write("Set DATABASE_URL_UNPOOLED (preferred) or DATABASE_URL.\n");
    process.exitCode = 1;
  } else {
    try {
      assertDirectConnection(connectionString);
      assertApprovedNeonMigrationTarget(connectionString, process.env);
      const pool = new Pool({ connectionString, max: 1, connectionTimeoutMillis: 10000 });
      try {
        const results = await applyNeonMigrations({
          pool,
          logger: message => process.stdout.write(message + "\n")
        });
        process.stdout.write(JSON.stringify({ migrationCount: results.length, applied: results.filter(x => x.status === "applied").length }) + "\n");
      } finally {
        await pool.end();
      }
    } catch (error) {
      process.stderr.write(String(error?.message || error) + "\n");
      process.exitCode = 1;
    }
  }
}
