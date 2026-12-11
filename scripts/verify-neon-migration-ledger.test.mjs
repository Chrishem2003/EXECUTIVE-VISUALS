import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gitBlobSha, readAppliedNeonMigrations, verifyNeonMigrationLedger } from "./verify-neon-migration-ledger.mjs";

async function fixture(t, files) {
  const dir = await mkdtemp(join(tmpdir(), "ev-neon-ledger-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  for (const [name, source] of Object.entries(files)) await writeFile(join(dir, name), source);
  return dir;
}

function fakePool(rows) {
  const state = { queries: [], released: false };
  const client = {
    async query(sql) {
      state.queries.push(String(sql));
      if (String(sql).startsWith("SELECT migration_name")) return { rows };
      return { rows: [] };
    },
    release() { state.released = true; }
  };
  return { state, connect: async () => client };
}

test("matches applied migration names and Git blob SHAs and reports unapplied source", async t => {
  const files = {
    "0001_first.sql": "select 1;\n",
    "0002_second.sql": "select 2;\n",
    "0003_future.sql": "select 3;\n"
  };
  const dir = await fixture(t, files);
  const rows = [
    { migration_name: "0001_first.sql", source_git_blob_sha: gitBlobSha(files["0001_first.sql"]) },
    { migration_name: "0002_second.sql", source_git_blob_sha: gitBlobSha(files["0002_second.sql"]) }
  ];
  assert.deepEqual(await verifyNeonMigrationLedger({ migrationsDir: dir, appliedRows: rows }), {
    status: "verified",
    appliedCount: 2,
    latestApplied: "0002_second.sql",
    pendingMigrations: ["0003_future.sql"]
  });
});

test("fails when an applied migration source file is missing", async t => {
  const dir = await fixture(t, { "0001_first.sql": "select 1;" });
  await assert.rejects(() => verifyNeonMigrationLedger({
    migrationsDir: dir,
    appliedRows: [{ migration_name: "0002_missing.sql", source_git_blob_sha: "a".repeat(40) }]
  }), /has no source file/);
});

test("fails when the source Git blob SHA differs from the applied ledger", async t => {
  const dir = await fixture(t, { "0001_first.sql": "select 1;" });
  await assert.rejects(() => verifyNeonMigrationLedger({
    migrationsDir: dir,
    appliedRows: [{ migration_name: "0001_first.sql", source_git_blob_sha: "a".repeat(40) }]
  }), /Git blob SHA mismatch/);
});

test("fails closed on malformed or duplicate ledger rows", async t => {
  const dir = await fixture(t, { "0001_first.sql": "select 1;" });
  await assert.rejects(() => verifyNeonMigrationLedger({
    migrationsDir: dir,
    appliedRows: [{ migration_name: "0001_first.sql", source_git_blob_sha: "not-a-sha" }]
  }), /malformed/);
  const sha = gitBlobSha("select 1;");
  await assert.rejects(() => verifyNeonMigrationLedger({
    migrationsDir: dir,
    appliedRows: [
      { migration_name: "0001_first.sql", source_git_blob_sha: sha },
      { migration_name: "0001_first.sql", source_git_blob_sha: sha }
    ]
  }), /duplicate version/);
});

test("rejects source and applied-ledger sequence gaps", async t => {
  const gap = await fixture(t, {
    "0001_first.sql": "select 1;",
    "0003_third.sql": "select 3;"
  });
  await assert.rejects(() => verifyNeonMigrationLedger({ migrationsDir: gap }), /source sequence gap/);

  const contiguous = await fixture(t, {
    "0001_first.sql": "select 1;",
    "0002_second.sql": "select 2;",
    "0003_third.sql": "select 3;"
  });
  await assert.rejects(() => verifyNeonMigrationLedger({
    migrationsDir: contiguous,
    appliedRows: [
      { migration_name: "0001_first.sql", source_git_blob_sha: gitBlobSha("select 1;") },
      { migration_name: "0003_third.sql", source_git_blob_sha: gitBlobSha("select 3;") }
    ]
  }), /ledger sequence gap/);
  await assert.rejects(() => verifyNeonMigrationLedger({
    migrationsDir: contiguous,
    appliedRows: [
      { migration_name: "0002_second.sql", source_git_blob_sha: gitBlobSha("select 2;") }
    ]
  }), /starts at version 2/);
});

test("reads the migration ledger inside a read-only transaction and always releases the client", async () => {
  const rows = [{ migration_name: "0001_first.sql", source_git_blob_sha: "a".repeat(40) }];
  const pool = fakePool(rows);
  assert.deepEqual(await readAppliedNeonMigrations(pool), rows);
  assert.deepEqual(pool.state.queries, [
    "BEGIN READ ONLY",
    "SELECT migration_name, source_git_blob_sha FROM executive_visuals.schema_migrations ORDER BY migration_name",
    "COMMIT"
  ]);
  assert.equal(pool.state.released, true);
});

test("rolls back a failed ledger read and releases the client", async () => {
  const state = { queries: [], released: false };
  const pool = {
    connect: async () => ({
      async query(sql) {
        state.queries.push(String(sql));
        if (String(sql).startsWith("SELECT migration_name")) throw new Error("ledger unavailable");
        return { rows: [] };
      },
      release() { state.released = true; }
    })
  };
  await assert.rejects(() => readAppliedNeonMigrations(pool), /ledger unavailable/);
  assert.deepEqual(state.queries, [
    "BEGIN READ ONLY",
    "SELECT migration_name, source_git_blob_sha FROM executive_visuals.schema_migrations ORDER BY migration_name",
    "ROLLBACK"
  ]);
  assert.equal(state.released, true);
});
