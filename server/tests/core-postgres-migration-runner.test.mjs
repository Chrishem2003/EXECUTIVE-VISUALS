import test from "node:test";
import assert from "node:assert/strict";
import {
  buildCorePostgresMigrationPlan,
  validateCorePostgresMigrationTarget
} from "../../scripts/apply-core-postgres-migrations.mjs";

const hostname = "ep-rapid-cherry-bemy096c-pooler.c-4.us-east-2.aws.neon.tech";
const connectionString = "postgresql://migration:secret@" + hostname + "/executive_visuals?sslmode=require";

test("core migration plan sorts numeric migrations and derives ledger versions", () => {
  const plan = buildCorePostgresMigrationPlan([
    "0004-core-worker-leases.sql",
    "0002a-core-application-runtime-role-grants.sql",
    "README.md",
    "0001-core-application-schema.sql",
    "0003-core-runtime-persistence.sql",
    "0002-core-application-rls.sql"
  ]);
  assert.deepEqual(plan.map(item => item.version), [
    "0001_core_application_schema",
    "0002_core_application_rls",
    "0002a_core_application_runtime_role_grants",
    "0003_core_runtime_persistence",
    "0004_core_worker_leases"
  ]);
});

test("core migration plan rejects duplicate sequence numbers", () => {
  assert.throws(
    () => buildCorePostgresMigrationPlan(["0002-core-application-rls.sql", "0002-core-application-rls-hotfix.sql"]),
    /Duplicate core PostgreSQL migration sequence/
  );
});

test("core migration target requires exact staging host, branch, database and explicit confirmation", () => {
  assert.deepEqual(validateCorePostgresMigrationTarget({
    target: "staging",
    confirmation: "APPLY_TO_ISOLATED_STAGING",
    connectionString,
    expectedHostname: hostname,
    expectedBranchSlug: "rapid-cherry-bemy096c",
    expectedDatabase: "executive_visuals"
  }), { hostname, database: "executive_visuals" });
});

test("core migration target rejects production, mismatched host, branch and TLS settings", () => {
  const base = {
    target: "staging",
    confirmation: "APPLY_TO_ISOLATED_STAGING",
    connectionString,
    expectedHostname: hostname,
    expectedBranchSlug: "rapid-cherry-bemy096c",
    expectedDatabase: "executive_visuals"
  };
  assert.throws(() => validateCorePostgresMigrationTarget({ ...base, target: "production" }), /only target an explicitly named staging/);
  assert.throws(() => validateCorePostgresMigrationTarget({ ...base, expectedHostname: "ep-production-pooler.c-4.us-east-2.aws.neon.tech" }), /does not exactly match/);
  assert.throws(() => validateCorePostgresMigrationTarget({ ...base, expectedBranchSlug: "production", expectedHostname: "ep-production-pooler.c-4.us-east-2.aws.neon.tech" }), /approved isolated Neon staging branch slug/);
  assert.throws(() => validateCorePostgresMigrationTarget({ ...base, connectionString: connectionString.replace("sslmode=require", "sslmode=disable") }), /does not exactly match/);
  assert.throws(() => validateCorePostgresMigrationTarget({ ...base, confirmation: "" }), /APPLY_TO_ISOLATED_STAGING/);
});

test("core PostgreSQL migration files record replay-safe migration versions", async () => {
  const { readFile } = await import("node:fs/promises");
  const { fileURLToPath } = await import("node:url");
  const { resolve } = await import("node:path");
  const root = resolve(fileURLToPath(new URL(".", import.meta.url)), "../../server/migrations/postgres");
  for (const version of [
    "0001_core_application_schema",
    "0002_core_application_rls",
    "0003_core_runtime_persistence",
    "0004_core_worker_leases"
  ]) {
    const sql = await readFile(resolve(root, version.replaceAll("_", "-").replace(/^0001-core-application-schema$/, "0001-core-application-schema") + ".sql"), "utf8").catch(async () => {
      const map = {
        "0001_core_application_schema": "0001-core-application-schema.sql",
        "0002_core_application_rls": "0002-core-application-rls.sql",
        "0003_core_runtime_persistence": "0003-core-runtime-persistence.sql",
        "0004_core_worker_leases": "0004-core-worker-leases.sql"
      };
      return readFile(resolve(root, map[version]), "utf8");
    });
    assert.match(sql, new RegExp(version));
  }
});
