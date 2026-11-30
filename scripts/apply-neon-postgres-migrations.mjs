import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";

const { Pool } = pg;
const DEFAULT_MIGRATIONS_DIR = join(dirname(fileURLToPath(import.meta.url)), "..", "database", "neon", "migrations");
const LOCK_KEY = "executive_visuals:neon_schema_migrations";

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
