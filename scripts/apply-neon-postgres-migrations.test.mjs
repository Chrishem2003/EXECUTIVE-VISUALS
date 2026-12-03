import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { applyNeonMigrations } from "./apply-neon-postgres-migrations.mjs";

async function fixture(t, files) {
  const dir = await mkdtemp(join(tmpdir(), "ev-neon-migrations-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  for (const [name, content] of Object.entries(files)) await writeFile(join(dir, name), content);
  return dir;
}
function fakePool({ applied = [], legacyApplied = [], legacyTablePresent = false } = {}) {
  const state = { applied: new Map(applied.map(x => [x.version, x])), legacyApplied, legacyTablePresent, queries: [], released: false };
  const client = {
    async query(sql, params = []) {
      state.queries.push({ sql: String(sql), params });
      if (String(sql).includes("select to_regclass('executive_visuals.schema_migrations')")) {
        return { rows: [{ legacy_table: state.legacyTablePresent ? "executive_visuals.schema_migrations" : null }] };
      }
      if (String(sql).includes("select migration_name, source_git_blob_sha, applied_at from executive_visuals.schema_migrations")) {
        return { rows: state.legacyApplied };
      }
      if (String(sql).includes("select filename, checksum_sha256")) {
        const row = state.applied.get(params[0]);
        return { rows: row ? [row] : [] };
      }
      if (String(sql).startsWith("insert into executive_visuals_meta.schema_migrations")) {
        state.applied.set(params[0], { filename: params[1], checksum_sha256: params[2] });
      }
      return { rows: [] };
    },
    release() { state.released = true; }
  };
  return { state, connect: async () => client };
}

test("applies numbered migrations in order and records checksums", async t => {
  const dir = await fixture(t, {
    "0002_second.sql": "begin; select 2; commit;",
    "0001_first.sql": "begin; select 1; commit;"
  });
  const pool = fakePool();
  const result = await applyNeonMigrations({ pool, migrationsDir: dir });
  assert.deepEqual(result.map(x => x.version), [1, 2]);
  assert.equal(result.filter(x => x.status === "applied").length, 2);
  assert.equal(pool.state.applied.size, 2);
  assert.ok(pool.state.queries.some(x => x.sql === "begin"));
  assert.equal(pool.state.released, true);
});

test("strips leading SQL comments with the outer transaction wrapper", async t => {
  const dir = await fixture(t, { "0001_first.sql": "-- source-controlled migration header\nbegin;\nselect 1;\ncommit;" });
  const pool = fakePool();
  await applyNeonMigrations({ pool, migrationsDir: dir });
  const executed = pool.state.queries.find(x => x.sql.includes("select 1;"));
  assert.ok(executed, "migration body must execute after the leading comment");
  assert.doesNotMatch(executed.sql, /begin\\s*;|commit\\s*;/i, "outer transaction wrappers must be stripped");
});

test("is idempotent for an identical applied migration", async t => {
  const dir = await fixture(t, { "0001_first.sql": "begin; select 1; commit;" });
  const { createHash } = await import("node:crypto");
  const source = "begin; select 1; commit;";
  const pool = fakePool({ applied: [{
    version: 1, filename: "0001_first.sql",
    checksum_sha256: createHash("sha256").update(source).digest("hex")
  }] });
  const result = await applyNeonMigrations({ pool, migrationsDir: dir });
  assert.equal(result[0].status, "already_applied");
  assert.equal(pool.state.queries.some(x => x.sql === "select 1"), false);
});

test("refuses checksum drift instead of silently changing applied history", async t => {
  const dir = await fixture(t, { "0001_first.sql": "begin; select 9; commit;" });
  const pool = fakePool({ applied: [{ version: 1, filename: "0001_first.sql", checksum_sha256: "a".repeat(64) }] });
  await assert.rejects(() => applyNeonMigrations({ pool, migrationsDir: dir }), /checksum mismatch/);
  assert.equal(pool.state.released, true);
});

test("rejects gaps and nested transaction statements", async t => {
  const gap = await fixture(t, { "0001_first.sql": "select 1;", "0003_third.sql": "select 3;" });
  await assert.rejects(() => applyNeonMigrations({ pool: fakePool(), migrationsDir: gap }), /sequence gap/);
  const nested = await fixture(t, { "0001_bad.sql": "begin; select 1; begin; select 2; commit;" });
  await assert.rejects(() => applyNeonMigrations({ pool: fakePool(), migrationsDir: nested }), /nested transaction control/);
});


test("adopts an exact Git-blob-verified legacy migration ledger without re-executing applied SQL", async t => {
  const source = "begin; select 1; commit;";
  const dir = await fixture(t, { "0001_first.sql": source, "0002_second.sql": "begin; select 2; commit;" });
  const { createHash } = await import("node:crypto");
  const gitBlobSha = createHash("sha1")
    .update(Buffer.from("blob " + Buffer.byteLength(source) + String.fromCharCode(0), "utf8"))
    .update(source).digest("hex");
  const pool = fakePool({
    legacyTablePresent: true,
    legacyApplied: [{
      migration_name: "0001_first.sql",
      source_git_blob_sha: gitBlobSha,
      applied_at: "2026-11-28T10:00:00.000Z"
    }]
  });
  const logs = [];
  const result = await applyNeonMigrations({ pool, migrationsDir: dir, logger: message => logs.push(message) });
  assert.equal(result[0].status, "already_applied");
  assert.equal(result[1].status, "applied");
  assert.equal(pool.state.applied.size, 2);
  assert.equal(pool.state.queries.some(x => x.sql === "select 1"), false);
  assert.ok(pool.state.queries.some(x => x.sql.startsWith("insert into executive_visuals_meta.schema_migrations") && x.params[0] === 1));
  assert.ok(logs.includes("Adopted verified legacy migration 0001_first.sql"));
  assert.equal(pool.state.released, true);
});

test("refuses to adopt a legacy migration when the Git blob hash differs from repository content", async t => {
  const dir = await fixture(t, { "0001_first.sql": "begin; select 1; commit;" });
  const pool = fakePool({
    legacyTablePresent: true,
    legacyApplied: [{ migration_name: "0001_first.sql", source_git_blob_sha: "a".repeat(40), applied_at: "2026-11-28T10:00:00.000Z" }]
  });
  await assert.rejects(() => applyNeonMigrations({ pool, migrationsDir: dir }), /Git blob checksum mismatch/);
  assert.equal(pool.state.applied.size, 0);
  assert.equal(pool.state.released, true);
});

test("refuses to guess when the legacy ledger is not a contiguous prefix", async t => {
  const dir = await fixture(t, {
    "0001_first.sql": "select 1;",
    "0002_second.sql": "select 2;"
  });
  const pool = fakePool({
    legacyTablePresent: true,
    legacyApplied: [{ migration_name: "0002_second.sql", source_git_blob_sha: "b".repeat(40), applied_at: "2026-11-28T10:00:00.000Z" }]
  });
  await assert.rejects(() => applyNeonMigrations({ pool, migrationsDir: dir }), /not a contiguous applied prefix/);
  assert.equal(pool.state.applied.size, 0);
});

test("refuses a legacy migration missing from the checked-out repository", async t => {
  const dir = await fixture(t, { "0001_first.sql": "select 1;" });
  const pool = fakePool({
    legacyTablePresent: true,
    legacyApplied: [{ migration_name: "0001_missing.sql", source_git_blob_sha: "b".repeat(40), applied_at: "2026-11-28T10:00:00.000Z" }]
  });
  await assert.rejects(() => applyNeonMigrations({ pool, migrationsDir: dir }), /references a migration missing/);
});

test("refuses to adopt legacy history that conflicts with the canonical checksum ledger", async t => {
  const source = "select 1;";
  const dir = await fixture(t, { "0001_first.sql": source });
  const { createHash } = await import("node:crypto");
  const gitBlobSha = createHash("sha1")
    .update(Buffer.from("blob " + Buffer.byteLength(source) + String.fromCharCode(0), "utf8"))
    .update(source).digest("hex");
  const pool = fakePool({
    applied: [{ version: 1, filename: "0001_first.sql", checksum_sha256: "c".repeat(64) }],
    legacyTablePresent: true,
    legacyApplied: [{ migration_name: "0001_first.sql", source_git_blob_sha: gitBlobSha, applied_at: "2026-11-28T10:00:00.000Z" }]
  });
  await assert.rejects(() => applyNeonMigrations({ pool, migrationsDir: dir }), /checksum mismatch/);
});


test("applies only through the explicitly approved maximum version while validating the full repository sequence", async t => {
  const dir = await fixture(t, {
    "0001_first.sql": "select 1;",
    "0002_second.sql": "select 2;",
    "0003_third.sql": "select 3;"
  });
  const pool = fakePool();
  const result = await applyNeonMigrations({ pool, migrationsDir: dir, maxVersion: 2 });
  assert.deepEqual(result.map(x => x.version), [1, 2]);
  assert.equal(pool.state.applied.has(1), true);
  assert.equal(pool.state.applied.has(2), true);
  assert.equal(pool.state.applied.has(3), false);
});

test("rejects an invalid migration ceiling before connecting", async t => {
  const dir = await fixture(t, { "0001_first.sql": "select 1;" });
  const pool = fakePool();
  await assert.rejects(() => applyNeonMigrations({ pool, migrationsDir: dir, maxVersion: 0 }), /positive integer/);
  assert.equal(pool.state.queries.length, 0);
});


test("sets the explicitly approved schema owner role before acquiring the migration lock", async t => {
  const dir = await fixture(t, { "0001_first.sql": "select 1;" });
  const pool = fakePool();
  await applyNeonMigrations({
    pool, migrationsDir: dir, migrationRole: "executive_visuals_owner"
  });
  assert.equal(pool.state.queries[0].sql, 'SET ROLE "executive_visuals_owner"');
  assert.ok(pool.state.queries[1].sql.includes("pg_advisory_lock"));
});

test("rejects unsafe migration role identifiers before connecting", async t => {
  const dir = await fixture(t, { "0001_first.sql": "select 1;" });
  const pool = fakePool();
  await assert.rejects(() => applyNeonMigrations({
    pool, migrationsDir: dir, migrationRole: 'owner"; DROP SCHEMA public CASCADE; --'
  }), /simple PostgreSQL role identifier/);
  assert.equal(pool.state.queries.length, 0);
});
