import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { EXPECTED_APPLICATION_TABLES } from "./inspect-sqlite-migration-source.mjs";

const DEFAULT_CONTRACT = new URL("../docs/migrations/sqlite-postgres-table-dispositions.v1.json", import.meta.url);

function fail(code, message, details = {}) {
  return { ok: false, code, message, ...details };
}

export async function buildSqlitePostgresMigrationPlan({ inventory, contract, expectedTables = EXPECTED_APPLICATION_TABLES } = {}) {
  if (!inventory || typeof inventory !== "object" || Array.isArray(inventory)) {
    return fail("INVENTORY_INVALID", "A SQLite source inventory JSON object is required.");
  }
  if (!contract || typeof contract !== "object" || !Array.isArray(contract.tables)) {
    return fail("CONTRACT_INVALID", "A versioned SQLite-to-PostgreSQL table disposition contract is required.");
  }
  if (contract.contractVersion !== 1) {
    return fail("CONTRACT_VERSION_UNSUPPORTED", "The SQLite migration contract version is not supported.");
  }
  const requiredSensitiveColumns = ["users.password_hash", "users.password_salt", "sessions.token_hash"];
  if (contract.rules?.executeMigration !== false ||
      contract.rules?.preserveProduction !== true ||
      contract.rules?.requireVerifiedSourceBackup !== true ||
      JSON.stringify([...(contract.rules?.sensitiveColumnsNeverCopied ?? [])].sort()) !== JSON.stringify([...requiredSensitiveColumns].sort())) {
    return fail("CONTRACT_SAFETY_POLICY_INVALID", "The migration contract must prohibit execution, protect production, require a verified backup and exclude local credentials.");
  }
  const allowedTargetSystems = new Set([
    "supabase-auth", "excluded", "supabase-postgres",
    "supabase-postgres-and-private-object-storage"
  ]);
  if (contract.tables.some(table => !allowedTargetSystems.has(table?.targetSystem))) {
    return fail("CONTRACT_TARGET_SYSTEM_INVALID", "Every source table must resolve to one of the two existing durable data boundaries or an explicit exclusion.");
  }
  const sourceNames = inventory.tables?.map(table => table?.name);
  if (!Array.isArray(sourceNames) || sourceNames.some(name => typeof name !== "string")) {
    return fail("INVENTORY_TABLES_INVALID", "The inventory must contain named table metadata.");
  }
  if (new Set(sourceNames).size !== sourceNames.length) {
    return fail("INVENTORY_DUPLICATE_TABLE", "The inventory contains duplicate table names.");
  }
  const contractNames = contract.tables.map(table => table?.sourceTable);
  if (contractNames.some(name => typeof name !== "string") || new Set(contractNames).size !== contractNames.length) {
    return fail("CONTRACT_TABLES_INVALID", "The contract contains missing or duplicate source table names.");
  }
  const expected = [...expectedTables].sort();
  const declared = [...contractNames].sort();
  if (JSON.stringify(expected) !== JSON.stringify(declared)) {
    return fail("CONTRACT_COVERAGE_INVALID", "The disposition contract does not exactly match the canonical 27-table application schema.", {
      missingContractEntries: expected.filter(name => !declared.includes(name)),
      unexpectedContractEntries: declared.filter(name => !expected.includes(name))
    });
  }
  const bySourceTable = new Map(contract.tables.map(table => [table.sourceTable, table]));
  if (bySourceTable.get("users")?.disposition !== "identity_mapping_only" ||
      bySourceTable.get("users")?.targetSystem !== "supabase-auth" ||
      bySourceTable.get("sessions")?.disposition !== "exclude_security_material" ||
      bySourceTable.get("sessions")?.targetSystem !== "excluded" ||
      bySourceTable.get("sessions")?.destination !== null ||
      contract.tables.some(table => table.sourceTable !== "sessions" && table.disposition === "exclude_security_material")) {
    return fail("CONTRACT_IDENTITY_POLICY_INVALID", "Local users may only map to Supabase Auth identities and local sessions must be explicitly excluded.");
  }
  const actual = [...sourceNames].sort();
  const missing = expected.filter(name => !actual.includes(name));
  const unexpected = actual.filter(name => !expected.includes(name));
  if (missing.length || unexpected.length) {
    return fail("SOURCE_SCHEMA_MISMATCH", "The source inventory does not exactly match the expected application schema. Do not backfill until reconciled.", {
      missingSourceTables: missing,
      unexpectedSourceTables: unexpected,
      expectedApplicationTableCount: expected.length,
      actualTableCount: sourceNames.length
    });
  }
  if (inventory.sourceValuesExported !== false || inventory.sourceMutated !== false) {
    return fail("INVENTORY_SAFETY_ASSERTION_FAILED", "The inventory does not confirm that no row values were exported and the source was not mutated.");
  }
  if (inventory.integrity?.quickCheck !== "ok" || Number(inventory.integrity?.foreignKeyViolationCount) !== 0) {
    return fail("SOURCE_INTEGRITY_FAILED", "SQLite quick-check and foreign-key checks must pass before any migration planning.", {
      quickCheck: inventory.integrity?.quickCheck ?? null,
      foreignKeyViolationCount: inventory.integrity?.foreignKeyViolationCount ?? null
    });
  }
  const rowsByName = new Map(inventory.tables.map(table => [table.name, table]));
  for (const table of inventory.tables) {
    if (!Number.isSafeInteger(table.rowCount) || table.rowCount < 0 || !Array.isArray(table.columns) || !Array.isArray(table.foreignKeys)) {
      return fail("TABLE_METADATA_INVALID", "A source table has invalid row counts or incomplete structural metadata.", { table: table.name });
    }
  }
  const dispositionByName = new Map(contract.tables.map(table => [table.sourceTable, table]));
  const planTables = expected.map(name => {
    const source = rowsByName.get(name);
    const disposition = dispositionByName.get(name);
    return {
      sourceTable: name,
      rowCount: source.rowCount,
      columnCount: source.columns.length,
      foreignKeyCount: source.foreignKeys.length,
      targetSystem: disposition.targetSystem ?? null,
      targetSchemaStatus: disposition.targetSchemaStatus ?? "unverified",
      targetRepositoryStatus: disposition.targetRepositoryStatus ?? "unverified",
      targetRowsObserved: disposition.targetRowsObserved ?? null,
      targetObservedColumns: disposition.targetObservedColumns ?? [],
      destination: disposition.destination,
      disposition: disposition.disposition,
      rationale: disposition.rationale
    };
  });
  const metadataFingerprintInput = inventory.tables
    .map(table => ({
      name: table.name,
      rowCount: table.rowCount,
      definitionSql: table.definitionSql ?? null,
      columns: table.columns,
      indexes: table.indexes ?? [],
      foreignKeys: table.foreignKeys
    }))
    .sort((a, b) => a.name.localeCompare(b.name));
  const metadataFingerprint = createHash("sha256")
    .update(JSON.stringify(metadataFingerprintInput))
    .digest("hex");
  const blockers = planTables.filter(table =>
    !["exclude_security_material"].includes(table.disposition)
  );
  const excluded = planTables.filter(table => table.disposition === "exclude_security_material");
  return {
    ok: true,
    planVersion: 1,
    mode: "review-only-no-data-migration",
    source: {
      fileName: inventory.source?.fileName ?? null,
      sizeBytes: inventory.source?.sizeBytes ?? null,
      mainDatabaseFileSha256: inventory.source?.sha256 ?? null,
      mainDatabaseFingerprintOnly: inventory.source?.fingerprintScope === "main-database-file-only",
      journalMode: inventory.sqlite?.journalMode ?? null,
      requiresVerifiedConsistentBackup: true,
      note: "The main-file SHA-256 is not a complete WAL-aware database backup fingerprint. Verify the SQLite online backup or a stopped/checkpointed source separately."
    },
    integrity: {
      quickCheck: inventory.integrity.quickCheck,
      foreignKeyViolationCount: inventory.integrity.foreignKeyViolationCount
    },
    schema: {
      expectedApplicationTableCount: expected.length,
      actualApplicationTableCount: planTables.length,
      metadataFingerprintSha256: metadataFingerprint
    },
    dispositionSummary: {
      total: planTables.length,
      excludedSecurityMaterial: excluded.length,
      existingTargetSchemas: planTables.filter(table => table.targetSchemaStatus === "exists").length,
      candidateTargetSchemas: planTables.filter(table => table.targetSchemaStatus === "candidate-existing").length,
      missingTargetSchemas: planTables.filter(table => table.targetSchemaStatus === "missing").length,
      repositoriesStillRequired: planTables.filter(table => ["adapter-not-found", "schema-and-repository-required", "identity-mapping-only", "adapter-implemented-not-wired", "atomic-run-adapter-implemented-not-wired", "queue-adapter-exists-worker-integration-required"].includes(table.targetRepositoryStatus)).length,
      requiringMigrationOrReconciliation: blockers.length
    },
    tables: planTables,
    execution: {
      performed: false,
      writesPerformed: false,
      sourceChanged: false,
      targetChanged: false,
      productionTouched: false,
      paidResourcesProvisioned: false
    },
    gates: [
      "Verify a durable, staging-only, WAL-consistent source backup.",
      "Resolve Supabase Auth subject mapping without copying local password or session secrets.",
      "Implement and review every table-specific target repository or semantic transformation.",
      "Run row-count and deterministic row-content checksum parity per migrated table.",
      "Validate foreign keys, uniqueness, immutable histories and tenant isolation.",
      "Prove restore and redeploy persistence before switching canonical staging.",
      "Keep production separate until a distinct release review."
    ]
  };
}

async function main() {
  const inventoryPath = process.argv[2];
  const contractPath = process.argv[3] ? resolve(process.argv[3]) : DEFAULT_CONTRACT;
  if (!inventoryPath) {
    process.stderr.write("Usage: node scripts/build-sqlite-postgres-migration-plan.mjs <sqlite-source-inventory.json> [contract.json]\\n");
    process.exitCode = 2;
    return;
  }
  try {
    const [inventoryText, contractText] = await Promise.all([
      readFile(resolve(inventoryPath), "utf8"),
      readFile(contractPath, "utf8")
    ]);
    const result = await buildSqlitePostgresMigrationPlan({
      inventory: JSON.parse(inventoryText),
      contract: JSON.parse(contractText)
    });
    process.stdout.write(JSON.stringify(result, null, 2) + "\\n");
    if (!result.ok) process.exitCode = 1;
  } catch (error) {
    process.stderr.write("Migration plan validation failed: " + error.message + "\\n");
    process.exitCode = 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  await main();
}
