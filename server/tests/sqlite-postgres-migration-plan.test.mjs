import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { buildSqlitePostgresMigrationPlan } from "../../scripts/build-sqlite-postgres-migration-plan.mjs";
import { EXPECTED_APPLICATION_TABLES } from "../../scripts/inspect-sqlite-migration-source.mjs";

const contract = JSON.parse(await readFile(new URL("../../docs/migrations/sqlite-postgres-table-dispositions.v1.json", import.meta.url), "utf8"));

function inventory(names = EXPECTED_APPLICATION_TABLES) {
  return {
    reportVersion: 1,
    source: { fileName: "staging.sqlite", sizeBytes: 4096, sha256: "a".repeat(64), fingerprintScope: "main-database-file-only" },
    sqlite: { version: "3.50.0", userVersion: 0, journalMode: "wal" },
    integrity: { quickCheck: "ok", foreignKeyViolationCount: 0 },
    summary: { tableCount: names.length },
    tables: names.map(name => ({
      name, rowCount: name === "sessions" ? 4 : 2,
      columns: [{ name: "id", type: "TEXT", notNull: false, primaryKeyPosition: 1, defaultValue: null }],
      indexes: [], foreignKeys: [], definitionSql: "CREATE TABLE " + name + " (id TEXT PRIMARY KEY)"
    })),
    sourceValuesExported: false,
    sourceMutated: false
  };
}

test("migration plan covers all 27 source tables without executing a migration", async () => {
  const result = await buildSqlitePostgresMigrationPlan({ inventory: inventory(), contract });
  assert.equal(result.ok, true);
  assert.equal(result.mode, "review-only-no-data-migration");
  assert.equal(result.schema.expectedApplicationTableCount, 27);
  assert.equal(result.schema.actualApplicationTableCount, 27);
  assert.equal(result.tables.length, 27);
  assert.equal(result.dispositionSummary.excludedSecurityMaterial, 1);
  assert.equal(result.execution.performed, false);
  assert.equal(result.execution.writesPerformed, false);
  assert.equal(result.execution.sourceChanged, false);
  assert.equal(result.execution.targetChanged, false);
  assert.equal(result.execution.productionTouched, false);
  assert.equal(result.source.journalMode, "wal");
  assert.equal(result.source.requiresVerifiedConsistentBackup, true);
  assert.match(result.source.note, /WAL-aware/);
  assert.equal(result.tables.find(table => table.sourceTable === "sessions").disposition, "exclude_security_material");
  assert.equal(result.tables.find(table => table.sourceTable === "users").disposition, "identity_mapping_only");
  assert.equal(result.tables.find(table => table.sourceTable === "projects").targetSystem, "supabase-postgres");
  assert.equal(result.tables.find(table => table.sourceTable === "projects").targetSchemaStatus, "exists");
  assert.equal(result.tables.find(table => table.sourceTable === "evidence_records").targetSchemaStatus, "missing");
  assert.equal(result.dispositionSummary.existingTargetSchemas, 16);
  assert.equal(result.dispositionSummary.candidateTargetSchemas, 1);
  assert.equal(result.dispositionSummary.missingTargetSchemas, 8);
  assert.equal(result.tables.find(table => table.sourceTable === "jobs").targetSystem, "supabase-postgres");
  for (const table of result.tables) assert.equal(Object.hasOwn(table, "definitionSql"), false);
});

test("migration plan blocks missing or unexpected source tables", async () => {
  const missing = await buildSqlitePostgresMigrationPlan({ inventory: inventory(EXPECTED_APPLICATION_TABLES.slice(1)), contract });
  assert.equal(missing.ok, false);
  assert.equal(missing.code, "SOURCE_SCHEMA_MISMATCH");
  assert.equal(missing.missingSourceTables.includes("users"), true);

  const unexpected = await buildSqlitePostgresMigrationPlan({ inventory: inventory([...EXPECTED_APPLICATION_TABLES, "mystery_table"]), contract });
  assert.equal(unexpected.ok, false);
  assert.equal(unexpected.unexpectedSourceTables.includes("mystery_table"), true);
});

test("migration plan blocks corrupt source and unsafe inventory claims", async () => {
  const corrupt = inventory();
  corrupt.integrity.foreignKeyViolationCount = 1;
  assert.equal((await buildSqlitePostgresMigrationPlan({ inventory: corrupt, contract })).code, "SOURCE_INTEGRITY_FAILED");

  const leaking = inventory();
  leaking.sourceValuesExported = true;
  assert.equal((await buildSqlitePostgresMigrationPlan({ inventory: leaking, contract })).code, "INVENTORY_SAFETY_ASSERTION_FAILED");
});

test("migration contract exactly matches the canonical application table list", async () => {
  const result = await buildSqlitePostgresMigrationPlan({
    inventory: inventory(),
    contract: { ...contract, tables: contract.tables.slice(1) }
  });
  assert.equal(result.ok, false);
  assert.equal(result.code, "CONTRACT_COVERAGE_INVALID");
});

test("migration contract explicitly excludes local password and session credentials", () => {
  assert.deepEqual(contract.rules.sensitiveColumnsNeverCopied, [
    "users.password_hash", "users.password_salt", "sessions.token_hash"
  ]);
  assert.equal(contract.rules.executeMigration, false);
  assert.equal(contract.rules.requireVerifiedSourceBackup, true);
});

test("migration plan rejects contract changes that weaken credential or environment safeguards", async () => {
  const unsafe = {
    ...contract,
    rules: { ...contract.rules, executeMigration: true }
  };
  assert.equal((await buildSqlitePostgresMigrationPlan({ inventory: inventory(), contract: unsafe })).code, "CONTRACT_SAFETY_POLICY_INVALID");

  const unknownTarget = {
    ...contract,
    tables: contract.tables.map((table, index) => index === 0 ? { ...table, targetSystem: "neon-postgres" } : table)
  };
  assert.equal((await buildSqlitePostgresMigrationPlan({ inventory: inventory(), contract: unknownTarget })).code, "CONTRACT_TARGET_SYSTEM_INVALID");
});
 
test("migration plan rejects moving local sessions or password identities into application tables", async () => {
  const unsafeUsers = {
    ...contract,
    tables: contract.tables.map(table => table.sourceTable === "users"
      ? { ...table, targetSystem: "supabase-postgres", disposition: "new_repository_required" }
      : table)
  };
  assert.equal((await buildSqlitePostgresMigrationPlan({ inventory: inventory(), contract: unsafeUsers })).code, "CONTRACT_IDENTITY_POLICY_INVALID");

  const unsafeSessions = {
    ...contract,
    tables: contract.tables.map(table => table.sourceTable === "sessions"
      ? { ...table, destination: "executive_visuals.sessions", targetSystem: "supabase-postgres", disposition: "new_repository_required" }
      : table)
  };
  assert.equal((await buildSqlitePostgresMigrationPlan({ inventory: inventory(), contract: unsafeSessions })).code, "CONTRACT_IDENTITY_POLICY_INVALID");
});
