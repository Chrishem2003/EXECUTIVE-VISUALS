import assert from "node:assert/strict";
import test from "node:test";
import {
  buildNeonStagingMigrationPlan,
  stripOuterMigrationTransaction,
  validateNeonStagingMigrationTarget
} from "../../scripts/apply-neon-staging-workflow-migrations.mjs";

const hash = value => String(value).padEnd(64, "0").slice(0, 64);
const baseline = Array.from({ length: 20 }, (_, index) => {
  const sequence = String(index + 1).padStart(4, "0");
  return { name: sequence + "_baseline_" + (index + 1) + ".sql", sha256: hash("b" + (index + 1)) };
});
const pending = Array.from({ length: 16 }, (_, index) => {
  const sequence = String(index + 21).padStart(4, "0");
  return { name: sequence + "_workflow_" + (index + 21) + ".sql", sha256: hash("w" + (index + 21)) };
});
const applied = [
  ...baseline.map((item, index) => ({ version: index + 1, filename: item.name, checksum_sha256: item.sha256 })),
  { version: 21, filename: "0021_workflow_asset_upload_intents.sql", checksum_sha256: hash("legacy21") },
  { version: 22, filename: "0022_workflow_asset_upload_cleanup_worker.sql", checksum_sha256: hash("legacy22") },
  { version: 23, filename: "0023_workflow_asset_library_list.sql", checksum_sha256: hash("legacy23") }
];

test("maps divergent legacy ledger versions 21-23 to new monotonic versions without overwriting history", () => {
  const plan = buildNeonStagingMigrationPlan({ migrations: [...baseline, ...pending], appliedRows: applied });
  assert.equal(plan.length, 16);
  assert.deepEqual(plan.map(item => item.version), Array.from({ length: 16 }, (_, index) => index + 24));
  assert.equal(plan[0].name, "0021_workflow_21.sql");
  assert.equal(plan.at(-1).name, "0036_workflow_36.sql");
});

test("skips an already-applied current migration by filename and preserves the next ledger version", () => {
  const rows = [...applied, { version: 24, filename: pending[0].name, checksum_sha256: pending[0].sha256 }];
  const plan = buildNeonStagingMigrationPlan({ migrations: [...baseline, ...pending], appliedRows: rows });
  assert.equal(plan.length, 15);
  assert.equal(plan[0].version, 25);
  assert.equal(plan[0].name, pending[1].name);
});

test("fails closed when a baseline migration is missing or has a changed checksum", () => {
  assert.throws(
    () => buildNeonStagingMigrationPlan({ migrations: [...baseline.slice(1), ...pending], appliedRows: applied }),
    /Required baseline migration is missing/
  );
  const changed = baseline.map(item => item.name === baseline[14].name ? { ...item, sha256: hash("changed") } : item);
  assert.throws(
    () => buildNeonStagingMigrationPlan({ migrations: [...changed, ...pending], appliedRows: applied }),
    /baseline migration checksum differs/
  );
});

test("rejects duplicate filenames, duplicate sequence numbers and gaps in the pending migration series", () => {
  assert.throws(
    () => buildNeonStagingMigrationPlan({ migrations: [...baseline, ...pending, { ...pending[0] }], appliedRows: applied }),
    /Duplicate Neon migration file sequence/
  );
  assert.throws(
    () => buildNeonStagingMigrationPlan({ migrations: [...baseline, ...pending.filter(item => item !== pending[1])], appliedRows: applied }),
    /sequence contains a gap/
  );
  assert.throws(
    () => buildNeonStagingMigrationPlan({ migrations: [...baseline, ...pending], appliedRows: [...applied, { ...applied[0], version: 40 }] }),
    /duplicate filenames or versions/
  );
});

test("requires an exact direct Neon staging endpoint, branch, database, owner role and TLS", () => {
  const valid = {
    target: "staging",
    confirmation: "APPLY_TO_ISOLATED_STAGING",
    apply: true,
    connectionString: "postgresql://executive_visuals_owner:secret@ep-test.c-9.us-east-2.aws.neon.tech/executive_visuals?sslmode=require",
    expectedHostname: "ep-test.c-9.us-east-2.aws.neon.tech",
    expectedBranchId: "br-test",
    expectedProjectId: "project-test",
    expectedEndpointId: "ep-test",
    expectedDatabase: "executive_visuals",
    expectedRole: "executive_visuals_owner"
  };
  assert.deepEqual(validateNeonStagingMigrationTarget(valid), {
    hostname: valid.expectedHostname,
    database: valid.expectedDatabase,
    role: valid.expectedRole
  });
  assert.throws(() => validateNeonStagingMigrationTarget({ ...valid, target: "production" }), /only target an explicitly named staging/);
  assert.throws(() => validateNeonStagingMigrationTarget({ ...valid, expectedEndpointId: "ep-other" }), /does not match/);
  assert.throws(() => validateNeonStagingMigrationTarget({ ...valid, connectionString: valid.connectionString.replace("ep-test.", "ep-test-pooler.") }), /does not match/);
  assert.throws(() => validateNeonStagingMigrationTarget({ ...valid, expectedRole: "executive_visuals_api_login" }), /dedicated executive_visuals_owner/);
  assert.throws(() => validateNeonStagingMigrationTarget({ ...valid, confirmation: "" }), /APPLY_TO_ISOLATED_STAGING/);
});

test("plan mode validates the same staging target without requiring the apply confirmation", () => {
  const target = validateNeonStagingMigrationTarget({
    target: "staging",
    apply: false,
    connectionString: "postgresql://executive_visuals_owner:secret@ep-test.c-9.us-east-2.aws.neon.tech/executive_visuals?sslmode=require",
    expectedHostname: "ep-test.c-9.us-east-2.aws.neon.tech",
    expectedBranchId: "br-test",
    expectedProjectId: "project-test",
    expectedEndpointId: "ep-test",
    expectedDatabase: "executive_visuals",
    expectedRole: "executive_visuals_owner"
  });
  assert.equal(target.role, "executive_visuals_owner");
});

test("strips only the outer migration transaction and preserves PL/pgSQL BEGIN blocks", () => {
  const sql = "-- migration comment\nBEGIN;\nCREATE FUNCTION x() RETURNS void LANGUAGE plpgsql AS $function$\nBEGIN\n PERFORM 1;\nEND;\n$function$;\nCOMMIT;\n";
  const stripped = stripOuterMigrationTransaction(sql);
  assert.match(stripped, /CREATE FUNCTION x/);
  assert.match(stripped, /\nBEGIN\n PERFORM 1;\nEND;/);
  assert.doesNotMatch(stripped, /^-- migration comment\nBEGIN;/);
  assert.doesNotMatch(stripped, /COMMIT;\s*$/);
});
