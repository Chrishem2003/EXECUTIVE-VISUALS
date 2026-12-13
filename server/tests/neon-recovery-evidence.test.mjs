import test from "node:test";
import assert from "node:assert/strict";
import { validateNeonRecoveryEvidence } from "../../scripts/validate-neon-recovery-evidence.mjs";

const validEvidence = () => ({
  schemaVersion: 1,
  target: {
    projectId: "hidden-boat-85273783",
    parentBranchId: "br-rapid-cherry-bemy096c",
    region: "us-east-2",
    bucket: "executive-visuals-media"
  },
  branches: {
    inheritanceChildId: "br-calm-sunrise-12345678",
    pitrChildId: "br-quiet-forest-23456789",
    resetChildId: "br-soft-river-34567890",
    resetBackupBranchId: "br-safe-meadow-45678901"
  },
  scenarios: {
    inheritance: { bucketInherited: true, parentSentinelReadable: true, parentSentinelSha256: "a".repeat(64) },
    isolation: { childWriteReadableOnChild: true, childWriteAbsentOnParent: true, childDeleteDidNotDeleteParentObject: true },
    instantRestore: { databaseMarkerAbsentAfterRestore: true, objectSentinelStillReadableAfterRestore: true },
    resetFromParent: { backupBranchPreservedBeforeReset: true, databaseMatchesParentAfterReset: true, objectStorageMatchesParentAfterReset: true },
    cleanup: { allDisposableBranchesRemoved: true, allSyntheticObjectsRemoved: true, customerDataTouched: false, productionTouched: false }
  },
  startedAt: "2026-12-02T08:00:00.000Z",
  completedAt: "2026-12-02T08:12:00.000Z",
  measurements: { databaseRestoreSeconds: 8, objectStorageVerificationSeconds: 12, totalRecoverySeconds: 720, observedDataLossSeconds: 0 },
  evidenceRefs: ["branch-inventory.json", "sentinel-checksums.txt", "restore-timings.csv"]
});

test("accepts complete isolated-staging recovery evidence and returns only sanitized summary", () => {
  const evidence = validEvidence();
  const result = validateNeonRecoveryEvidence(evidence);
  assert.equal(result.accepted, true);
  assert.equal(result.disposableBranches, 4);
  assert.equal(result.evidenceArtifacts, 3);
  assert.equal(JSON.stringify(result).includes("nak_live_"), false);
});

test("rejects production project, production branch, and parent branch used as a disposable target", () => {
  for (const patch of [
    { target: { ...validEvidence().target, projectId: "dawn-credit-96457353" } },
    { target: { ...validEvidence().target, parentBranchId: "br-mute-thunder-befc5kjf" } },
    { branches: { ...validEvidence().branches, pitrChildId: "br-rapid-cherry-bemy096c" } }
  ]) {
    assert.throws(() => validateNeonRecoveryEvidence({ ...validEvidence(), ...patch }), /recovery evidence rejected/i);
  }
});

test("requires branch-specific object storage semantics for inheritance, tombstones, PITR and reset", () => {
  const scenarios = validEvidence().scenarios;
  const cases = [
    ["inheritance", "bucketInherited"],
    ["isolation", "childWriteAbsentOnParent"],
    ["isolation", "childDeleteDidNotDeleteParentObject"],
    ["instantRestore", "databaseMarkerAbsentAfterRestore"],
    ["instantRestore", "objectSentinelStillReadableAfterRestore"],
    ["resetFromParent", "backupBranchPreservedBeforeReset"],
    ["resetFromParent", "objectStorageMatchesParentAfterReset"]
  ];
  for (const [scenario, key] of cases) {
    const evidence = validEvidence();
    evidence.scenarios[scenario][key] = false;
    assert.throws(() => validateNeonRecoveryEvidence(evidence), /recovery evidence rejected/i);
  }
});

test("rejects incomplete cleanup, customer/production access, invalid timings and missing evidence", () => {
  const cases = [
    (e) => { e.scenarios.cleanup.allDisposableBranchesRemoved = false; },
    (e) => { e.scenarios.cleanup.customerDataTouched = true; },
    (e) => { e.scenarios.cleanup.productionTouched = true; },
    (e) => { e.measurements.totalRecoverySeconds = -1; },
    (e) => { e.evidenceRefs = []; },
    (e) => { e.completedAt = "2026-12-01T00:00:00Z"; }
  ];
  for (const mutate of cases) {
    const evidence = validEvidence();
    mutate(evidence);
    assert.throws(() => validateNeonRecoveryEvidence(evidence), /recovery evidence rejected/i);
  }
});

test("rejects secrets, connection strings, signed URLs and credentials in evidence payload", () => {
  for (const value of [
    "postgresql://user:secret@example.neon.tech/db",
    "nak_live_123456789",
    "nsk_live_123456789",
    "Authorization: Bearer abc123",
    "https://storage.example/object?X-Amz-Signature=secret"
  ]) {
    const evidence = validEvidence();
    evidence.evidenceRefs[0] = value;
    assert.throws(() => validateNeonRecoveryEvidence(evidence), /recovery evidence rejected/i);
  }

  const signedUrlInMetadata = validEvidence();
  signedUrlInMetadata.measurements.operatorNote = "X-Amz-Credential=leaked";
  assert.throws(() => validateNeonRecoveryEvidence(signedUrlInMetadata), /recovery evidence rejected/i);
});
