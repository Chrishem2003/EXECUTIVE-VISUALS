import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { assertDirectStagingUrl, verifyNeonStagingMigrationTarget } from "./verify-neon-staging-migration-target.mjs";

async function migrations(t, count = 25) {
  const dir = await mkdtemp(join(tmpdir(), "ev-neon-staging-preflight-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const files = [];
  for (let version = 1; version <= count; version++) {
    const filename = String(version).padStart(4, "0") + "_migration_" + version + ".sql";
    const source = "select " + version + ";";
    await writeFile(join(dir, filename), source);
    files.push({ version, filename, checksum_sha256: createHash("sha256").update(source).digest("hex") });
  }
  return { dir, files };
}

function fakePool({ database = "executive_visuals", rows = [], ledger = true } = {}) {
  const state = { released: false, queries: [] };
  const client = {
    async query(sql) {
      state.queries.push(String(sql));
      if (String(sql).includes("current_database()")) return { rows: [{ database_name: database, database_user: "neondb_owner", server_address: "10.0.0.1", server_version_num: 180001, can_assume_owner: true }] };
      if (String(sql).includes("to_regclass")) return { rows: [{ ledger: ledger ? "executive_visuals_meta.schema_migrations" : null }] };
      if (String(sql).includes("select version, filename, checksum_sha256")) return { rows };
      throw new Error("Unexpected query: " + sql);
    },
    release() { state.released = true; }
  };
  return { state, connect: async () => client };
}

test("accepts only the exact staging database with a contiguous checksum-verified prefix and two expected pending migrations", async t => {
  const { dir, files } = await migrations(t);
  const pool = fakePool({ rows: files.slice(0, 23) });
  const result = await verifyNeonStagingMigrationTarget({
    pool, databaseName: "executive_visuals", expectedHost: "ep-staging.us-east-2.aws.neon.tech",
    migrationsDir: dir
  });
  assert.equal(result.verified, true);
  assert.equal(result.currentVersion, 23);
  assert.equal(result.targetVersion, 25);
  assert.deepEqual(result.pending.map(x => x.version), [24, 25]);
  assert.equal(pool.state.released, true);
});

test("refuses a different database name before migration execution", async t => {
  const { dir, files } = await migrations(t);
  const pool = fakePool({ database: "production", rows: files.slice(0, 23) });
  await assert.rejects(() => verifyNeonStagingMigrationTarget({
    pool, databaseName: "executive_visuals", expectedHost: "ep-staging.us-east-2.aws.neon.tech",
    migrationsDir: dir
  }), /does not match/);
  assert.equal(pool.state.released, true);
});

test("refuses a missing canonical migration ledger", async t => {
  const { dir } = await migrations(t);
  const pool = fakePool({ ledger: false });
  await assert.rejects(() => verifyNeonStagingMigrationTarget({
    pool, databaseName: "executive_visuals", expectedHost: "ep-staging.us-east-2.aws.neon.tech",
    migrationsDir: dir
  }), /ledger is missing/);
});

test("refuses a ledger not exactly at version 23", async t => {
  const { dir, files } = await migrations(t);
  const pool = fakePool({ rows: files.slice(0, 22) });
  await assert.rejects(() => verifyNeonStagingMigrationTarget({
    pool, databaseName: "executive_visuals", expectedHost: "ep-staging.us-east-2.aws.neon.tech",
    migrationsDir: dir
  }), /not at the expected version 23/);
});

test("refuses checksum drift in already-applied migration history", async t => {
  const { dir, files } = await migrations(t);
  const rows = files.slice(0, 23).map(x => ({ ...x }));
  rows[11].checksum_sha256 = "0".repeat(64);
  const pool = fakePool({ rows });
  await assert.rejects(() => verifyNeonStagingMigrationTarget({
    pool, databaseName: "executive_visuals", expectedHost: "ep-staging.us-east-2.aws.neon.tech",
    migrationsDir: dir
  }), /checksum mismatch at version 12/);
});

test("refuses migration sequence gaps and a target version outside the configured range", async t => {
  const { dir } = await migrations(t, 24);
  await assert.rejects(() => verifyNeonStagingMigrationTarget({
    pool: fakePool(), databaseName: "executive_visuals", expectedHost: "ep-staging.us-east-2.aws.neon.tech",
    migrationsDir: dir
  }), /does not contain every version/);
  await assert.rejects(() => verifyNeonStagingMigrationTarget({
    pool: fakePool(), databaseName: "executive_visuals", expectedHost: "ep-staging.us-east-2.aws.neon.tech",
    expectedCurrentVersion: 25, expectedTargetVersion: 25, migrationsDir: dir
  }), /increasing integers/);
});


test("requires the exact approved HTTPS Neon host and rejects pooled URLs", () => {
  assert.doesNotThrow(() => assertDirectStagingUrl(
    "postgresql://user:pass@ep-staging.us-east-2.aws.neon.tech/executive_visuals?sslmode=require",
    "ep-staging.us-east-2.aws.neon.tech"
  ));
  assert.throws(() => assertDirectStagingUrl(
    "postgresql://user:pass@ep-staging-pooler.us-east-2.aws.neon.tech/executive_visuals?sslmode=require",
    "ep-staging-pooler.us-east-2.aws.neon.tech"
  ), /direct, non-pooled/);
  assert.throws(() => assertDirectStagingUrl(
    "postgresql://user:pass@ep-production.us-east-2.aws.neon.tech/executive_visuals?sslmode=require",
    "ep-staging.us-east-2.aws.neon.tech"
  ), /does not exactly match/);
  assert.throws(() => assertDirectStagingUrl(
    "postgresql://user:pass@ep-staging.us-east-2.aws.neon.tech/executive_visuals",
    "ep-staging.us-east-2.aws.neon.tech"
  ), /TLS/);
});


test("allows later source-controlled migrations while approving only the explicitly selected version window", async t => {
  const { dir, files } = await migrations(t, 26);
  const pool = fakePool({ rows: files.slice(0, 23) });
  const result = await verifyNeonStagingMigrationTarget({
    pool, databaseName: "executive_visuals", expectedHost: "ep-staging.us-east-2.aws.neon.tech",
    expectedCurrentVersion: 23, expectedTargetVersion: 25, migrationsDir: dir
  });
  assert.equal(result.targetVersion, 25);
  assert.deepEqual(result.pending.map(x => x.version), [24, 25]);
});

test("refuses migration connections that cannot assume the schema owner role", async t => {
  const { dir, files } = await migrations(t);
  const pool = fakePool({ rows: files.slice(0, 23) });
  const client = await pool.connect();
  const original = client.query;
  client.query = async sql => {
    if (String(sql).includes("current_database()")) return { rows: [{
      database_name: "executive_visuals", database_user: "limited_login",
      server_address: "10.0.0.1", server_version_num: 180001, can_assume_owner: false
    }] };
    return original(sql);
  };
  const restrictedPool = { connect: async () => client };
  await assert.rejects(() => verifyNeonStagingMigrationTarget({
    pool: restrictedPool, databaseName: "executive_visuals", expectedHost: "ep-staging.us-east-2.aws.neon.tech",
    migrationsDir: dir
  }), /not a member of executive_visuals_owner/);
});


test("supports a later sequential window without treating earlier migrations as pending", async t => {
  const { dir, files } = await migrations(t, 26);
  const pool = fakePool({ rows: files.slice(0, 25) });
  const result = await verifyNeonStagingMigrationTarget({
    pool, databaseName: "executive_visuals", expectedHost: "ep-staging.us-east-2.aws.neon.tech",
    expectedCurrentVersion: 25, expectedTargetVersion: 26, migrationsDir: dir
  });
  assert.deepEqual(result.pending.map(x => x.version), [26]);
});
