import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { applyNeonMigrations, assertApprovedNeonMigrationTarget } from "./apply-neon-postgres-migrations.mjs";

async function fixture(t, files) {
  const dir = await mkdtemp(join(tmpdir(), "ev-neon-migrations-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  for (const [name, content] of Object.entries(files)) await writeFile(join(dir, name), content);
  return dir;
}
function fakePool({ applied = [] } = {}) {
  const state = { applied: new Map(applied.map(x => [x.version, x])), queries: [], released: false };
  const client = {
    async query(sql, params = []) {
      state.queries.push({ sql: String(sql), params });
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


const approvedMigrationEnv = {
  NEON_MIGRATION_TARGET: "isolated-staging",
  NEON_MIGRATION_CONFIRMATION: "APPLY_ISOLATED_STAGING",
  NEON_STAGING_PROJECT_ID: "hidden-boat-85273783",
  NEON_STAGING_BRANCH_ID: "br-rapid-cherry-bemy096c",
  NEON_STAGING_ENDPOINT_ID: "ep-floral-bird-bew4kq75",
  NEON_STAGING_DATABASE_NAME: "executive_visuals",
  NEON_STAGING_BRANCH_NAME: "staging"
};
const approvedDirectStagingUrl = "postgresql://executive_visuals_migrator:secret@ep-floral-bird-bew4kq75.c-9.us-east-2.aws.neon.tech/executive_visuals?sslmode=require";

test("allows disposable local PostgreSQL only inside CI", () => {
  assert.deepEqual(
    assertApprovedNeonMigrationTarget("postgresql://ci:ci@localhost:5432/executive_visuals", { CI: "true" }),
    { target: "ci-local" }
  );
  assert.throws(
    () => assertApprovedNeonMigrationTarget("postgresql://ci:ci@localhost:5432/executive_visuals", {}),
    /permitted only in CI/
  );
});

test("requires explicit confirmation and the exact isolated staging tuple for every remote migration", () => {
  assert.throws(
    () => assertApprovedNeonMigrationTarget(approvedDirectStagingUrl, {}),
    /explicit confirmation and the exact allowlisted isolated staging/
  );
  assert.deepEqual(
    assertApprovedNeonMigrationTarget(approvedDirectStagingUrl, approvedMigrationEnv),
    {
      target: "isolated-staging",
      projectId: "hidden-boat-85273783",
      branchId: "br-rapid-cherry-bemy096c",
      endpointId: "ep-floral-bird-bew4kq75",
      databaseName: "executive_visuals"
    }
  );
});

test("rejects the production-capable Neon project even with a matching branch label", () => {
  const productionUrl = "postgresql://executive_visuals_migrator:secret@ep-production-00000000.c-9.us-east-2.aws.neon.tech/executive_visuals?sslmode=require";
  assert.throws(
    () => assertApprovedNeonMigrationTarget(productionUrl, {
      ...approvedMigrationEnv,
      NEON_STAGING_PROJECT_ID: "dawn-credit-96457353",
      NEON_STAGING_BRANCH_ID: "br-mute-thunder-befc5kjf",
      NEON_STAGING_ENDPOINT_ID: "ep-production-00000000"
    }),
    /exact allowlisted isolated staging/
  );
});

test("rejects pooled, wrong endpoint, wrong database and non-TLS remote migration URLs", () => {
  assert.throws(
    () => assertApprovedNeonMigrationTarget(approvedDirectStagingUrl.replace(".c-9.", "-pooler.c-9."), approvedMigrationEnv),
    /approved direct, TLS-required isolated staging endpoint/
  );
  assert.throws(
    () => assertApprovedNeonMigrationTarget(approvedDirectStagingUrl.replace("ep-floral-bird-bew4kq75", "ep-other-00000000"), approvedMigrationEnv),
    /approved direct, TLS-required isolated staging endpoint/
  );
  assert.throws(
    () => assertApprovedNeonMigrationTarget(approvedDirectStagingUrl.replace("/executive_visuals?", "/other_db?"), approvedMigrationEnv),
    /approved direct, TLS-required isolated staging endpoint/
  );
  assert.throws(
    () => assertApprovedNeonMigrationTarget(approvedDirectStagingUrl.replace("sslmode=require", "sslmode=disable"), approvedMigrationEnv),
    /approved direct, TLS-required isolated staging endpoint/
  );
});
