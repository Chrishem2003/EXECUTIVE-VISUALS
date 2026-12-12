import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";

const { Pool } = pg;
const DEFAULT_MIGRATIONS_DIR = join(dirname(fileURLToPath(import.meta.url)), "..", "database", "neon", "migrations");

function required(value, name) {
  if (typeof value !== "string" || !value.trim()) throw new Error(name + " is required.");
  return value.trim();
}

export function assertDirectStagingUrl(value, expectedHost) {
  let parsed;
  try { parsed = new URL(value); } catch { throw new Error("NEON_STAGING_DATABASE_URL_UNPOOLED must be a valid PostgreSQL URL."); }
  if (!["postgres:", "postgresql:"].includes(parsed.protocol)) throw new Error("Staging database URL must use PostgreSQL.");
  if (!parsed.hostname.endsWith(".neon.tech")) throw new Error("Staging database hostname must be a Neon endpoint.");
  if (parsed.hostname.includes("-pooler")) throw new Error("Staging migrations require a direct, non-pooled Neon connection.");
  if (parsed.hostname !== expectedHost) throw new Error("Staging database hostname does not exactly match the approved staging host.");
  if (parsed.searchParams.get("sslmode") !== "require") throw new Error("Staging database connection must require TLS (sslmode=require).");
  return parsed;
}

export async function verifyNeonStagingMigrationTarget({
  pool,
  databaseName,
  expectedHost,
  expectedCurrentVersion = 23,
  expectedTargetVersion = 25,
  migrationsDir = DEFAULT_MIGRATIONS_DIR
}) {
  if (!pool || typeof pool.connect !== "function") throw new TypeError("A PostgreSQL pool is required.");
  const expectedDatabase = required(databaseName, "NEON_STAGING_DATABASE_NAME");
  const host = required(expectedHost, "NEON_STAGING_DATABASE_HOST");
  if (!Number.isInteger(expectedCurrentVersion) || !Number.isInteger(expectedTargetVersion) || expectedTargetVersion <= expectedCurrentVersion) {
    throw new Error("Expected migration versions must be increasing integers.");
  }

  const files = (await readdir(migrationsDir))
    .filter(name => /^\d{4}_[a-z0-9_]+\.sql$/i.test(name))
    .sort();
  if (files.length < expectedTargetVersion) throw new Error("Repository migration sequence does not contain every version through the approved target.");
  for (let version = 1; version <= files.length; version++) {
    if (Number(files[version - 1].slice(0, 4)) !== version) throw new Error("Repository migration sequence contains a gap at version " + version + ".");
  }
  const targetFiles = files.filter(name => Number(name.slice(0, 4)) <= expectedTargetVersion);
  if (targetFiles.length !== expectedTargetVersion) throw new Error("Repository migration sequence does not contain every version through the approved target.");
  const pendingFiles = targetFiles.filter(name => Number(name.slice(0, 4)) > expectedCurrentVersion);
  if (pendingFiles.length !== expectedTargetVersion - expectedCurrentVersion ||
      pendingFiles.some((name, index) => Number(name.slice(0, 4)) !== expectedCurrentVersion + index + 1)) {
    throw new Error("Pending repository migrations do not exactly match the approved version range.");
  }

  const client = await pool.connect();
  try {
    const identity = await client.query("select current_database() as database_name, current_user as database_user, inet_server_addr()::text as server_address, current_setting('server_version_num')::integer as server_version_num, pg_has_role(current_user, 'executive_visuals_owner', 'MEMBER') as can_assume_owner");
    const row = identity.rows?.[0];
    if (!row || row.database_name !== expectedDatabase) throw new Error("Connected database name does not match the approved staging database.");
    if (!row.database_user || !row.server_version_num) throw new Error("Could not verify PostgreSQL connection identity.");
    if (row.can_assume_owner !== true) throw new Error("Migration connection is not a member of executive_visuals_owner.");
    const ledgerExists = await client.query("select to_regclass('executive_visuals_meta.schema_migrations') as ledger");
    if (!ledgerExists.rows?.[0]?.ledger) throw new Error("Canonical Neon migration ledger is missing; refusing to apply migrations.");
    const ledger = await client.query("select version, filename, checksum_sha256 from executive_visuals_meta.schema_migrations order by version");
    const rows = ledger.rows || [];
    if (rows.length !== expectedCurrentVersion) throw new Error("Staging migration ledger is not at the expected version " + expectedCurrentVersion + ".");
    for (let index = 0; index < rows.length; index++) {
      const version = index + 1;
      const record = rows[index];
      const filename = targetFiles[index];
      if (Number(record.version) !== version || record.filename !== filename) {
        throw new Error("Staging migration ledger is not a contiguous verified prefix at version " + version + ".");
      }
      const source = await readFile(join(migrationsDir, filename), "utf8");
      const checksum = createHash("sha256").update(source).digest("hex");
      if (record.checksum_sha256 !== checksum) throw new Error("Staging migration checksum mismatch at version " + version + ".");
    }
    const pending = await Promise.all(pendingFiles.map(async filename => ({
      version: Number(filename.slice(0, 4)),
      filename,
      checksum: createHash("sha256").update(await readFile(join(migrationsDir, filename), "utf8")).digest("hex")
    })));
    return {
      verified: true,
      database: row.database_name,
      databaseUser: row.database_user,
      serverVersion: Number(row.server_version_num),
      currentVersion: expectedCurrentVersion,
      targetVersion: expectedTargetVersion,
      pending
    };
  } finally {
    client.release();
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const connectionString = required(process.env.NEON_STAGING_DATABASE_URL_UNPOOLED, "NEON_STAGING_DATABASE_URL_UNPOOLED");
  const expectedHost = required(process.env.NEON_STAGING_DATABASE_HOST, "NEON_STAGING_DATABASE_HOST");
  const databaseName = required(process.env.NEON_STAGING_DATABASE_NAME, "NEON_STAGING_DATABASE_NAME");
  assertDirectStagingUrl(connectionString, expectedHost);
  const pool = new Pool({ connectionString, max: 1, connectionTimeoutMillis: 10000 });
  try {
    const rawCurrentVersion = process.env.NEON_STAGING_EXPECTED_CURRENT_VERSION ?? "23";
    const rawTargetVersion = process.env.NEON_STAGING_EXPECTED_TARGET_VERSION ?? "25";
    const expectedCurrentVersion = Number(rawCurrentVersion);
    const expectedTargetVersion = Number(rawTargetVersion);
    if (!Number.isInteger(expectedCurrentVersion) || !Number.isInteger(expectedTargetVersion)) {
      throw new Error("NEON_STAGING_EXPECTED_CURRENT_VERSION and NEON_STAGING_EXPECTED_TARGET_VERSION must be integers.");
    }
    const result = await verifyNeonStagingMigrationTarget({
      pool, databaseName, expectedHost, expectedCurrentVersion, expectedTargetVersion
    });
    process.stdout.write(JSON.stringify(result) + "\n");
  } finally {
    await pool.end();
  }
}
