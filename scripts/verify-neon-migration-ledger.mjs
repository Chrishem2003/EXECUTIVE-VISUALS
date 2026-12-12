import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";

const { Pool } = pg;
const DEFAULT_MIGRATIONS_DIR = join(dirname(fileURLToPath(import.meta.url)), "..", "database", "neon", "migrations");

export function gitBlobSha(source) {
  const bytes = Buffer.isBuffer(source) ? source : Buffer.from(String(source), "utf8");
  return createHash("sha1")
    .update(Buffer.from(`blob ${bytes.length}\0`))
    .update(bytes)
    .digest("hex");
}

export async function verifyNeonMigrationLedger({ migrationsDir = DEFAULT_MIGRATIONS_DIR, appliedRows = [] } = {}) {
  if (!Array.isArray(appliedRows)) throw new TypeError("Applied migration rows must be an array.");
  const names = (await readdir(migrationsDir)).filter(name => /^\d{4}_[a-z0-9_]+\.sql$/i.test(name)).sort();
  if (!names.length) throw new Error("No numbered Neon PostgreSQL migration source files were found.");

  const byVersion = new Map();
  for (const name of names) {
    const version = Number(name.slice(0, 4));
    if (byVersion.has(version)) throw new Error(`Duplicate migration version ${version}: ${byVersion.get(version)} and ${name}.`);
    byVersion.set(version, name);
  }
  const orderedVersions = [...byVersion.keys()].sort((a, b) => a - b);
  for (let i = 1; i < orderedVersions.length; i++) {
    if (orderedVersions[i] !== orderedVersions[i - 1] + 1) {
      throw new Error(`Migration source sequence gap between ${byVersion.get(orderedVersions[i - 1])} and ${byVersion.get(orderedVersions[i])}.`);
    }
  }

  const applied = new Map();
  for (const row of appliedRows) {
    const name = row?.migration_name;
    const sourceSha = row?.source_git_blob_sha;
    if (typeof name !== "string" || !/^\d{4}_[a-z0-9_]+\.sql$/i.test(name) ||
        typeof sourceSha !== "string" || !/^[a-f0-9]{40}$/.test(sourceSha)) {
      throw new Error("The Neon migration ledger contains a malformed migration name or Git blob SHA.");
    }
    const version = Number(name.slice(0, 4));
    if (applied.has(version)) throw new Error(`The Neon migration ledger contains duplicate version ${version}.`);
    const sourceName = byVersion.get(version);
    if (!sourceName) throw new Error(`Applied migration ${name} has no source file in this checkout.`);
    if (sourceName !== name) throw new Error(`Applied migration version ${version} is named ${name}, but source contains ${sourceName}.`);
    const source = await readFile(join(migrationsDir, sourceName));
    const actualSha = gitBlobSha(source);
    if (actualSha !== sourceSha) {
      throw new Error(`Applied migration ${name} Git blob SHA mismatch: ledger ${sourceSha}, source ${actualSha}.`);
    }
    applied.set(version, { name, sourceSha });
  }

  const appliedVersions = [...applied.keys()].sort((a, b) => a - b);
  if (appliedVersions.length && appliedVersions[0] !== orderedVersions[0]) {
    throw new Error(`Applied migration ledger starts at version ${appliedVersions[0]}, but source history starts at ${orderedVersions[0]}.`);
  }
  for (let i = 1; i < appliedVersions.length; i++) {
    if (appliedVersions[i] !== appliedVersions[i - 1] + 1) {
      throw new Error(`Applied migration ledger sequence gap between versions ${appliedVersions[i - 1]} and ${appliedVersions[i]}.`);
    }
  }
  const pending = names.filter(name => !applied.has(Number(name.slice(0, 4))));
  return {
    status: "verified",
    appliedCount: applied.size,
    latestApplied: appliedVersions.length ? byVersion.get(appliedVersions.at(-1)) : null,
    pendingMigrations: pending
  };
}

export async function readAppliedNeonMigrations(pool) {
  if (!pool || typeof pool.connect !== "function") throw new TypeError("A PostgreSQL pool is required.");
  const client = await pool.connect();
  let transactionOpen = false;
  try {
    await client.query("BEGIN READ ONLY");
    transactionOpen = true;
    const result = await client.query(
      "SELECT migration_name, source_git_blob_sha FROM executive_visuals.schema_migrations ORDER BY migration_name"
    );
    await client.query("COMMIT");
    transactionOpen = false;
    return result.rows;
  } catch (error) {
    if (transactionOpen) {
      try { await client.query("ROLLBACK"); } catch {}
    }
    throw error;
  } finally {
    client.release();
  }
}

function assertDirectConnection(connectionString) {
  const parsed = new URL(connectionString);
  if (parsed.hostname.includes("-pooler")) {
    throw new Error("Use Neon's direct (unpooled) connection string for the read-only migration ledger check.");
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
        const appliedRows = await readAppliedNeonMigrations(pool);
        const result = await verifyNeonMigrationLedger({ appliedRows });
        process.stdout.write(JSON.stringify(result, null, 2) + "\n");
      } finally {
        await pool.end();
      }
    } catch (error) {
      process.stderr.write(String(error?.message || error) + "\n");
      process.exitCode = 1;
    }
  }
}
