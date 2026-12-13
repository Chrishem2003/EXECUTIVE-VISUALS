#!/usr/bin/env node
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const EXPECTED = Object.freeze({
  projectId: "hidden-boat-85273783",
  parentBranchId: "br-rapid-cherry-bemy096c",
  productionProjectId: "dawn-credit-96457353",
  productionBranchId: "br-mute-thunder-befc5kjf",
  bucket: "executive-visuals-media"
});

const fail = (message) => { throw new Error(`Recovery evidence rejected: ${message}`); };
const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const nonEmpty = (value) => typeof value === "string" && value.trim().length > 0;
const sha256 = (value) => typeof value === "string" && /^[a-f0-9]{64}$/i.test(value);
const isoDate = (value) => nonEmpty(value) && !Number.isNaN(Date.parse(value));
const assertTrue = (value, message) => { if (value !== true) fail(message); };

export function validateNeonRecoveryEvidence(evidence) {
  if (!isObject(evidence)) fail("top-level evidence must be a JSON object.");
  if (evidence.schemaVersion !== 1) fail("schemaVersion must be 1.");
  if (!isObject(evidence.target)) fail("target identity is required.");
  if (evidence.target.projectId !== EXPECTED.projectId ||
      evidence.target.parentBranchId !== EXPECTED.parentBranchId ||
      evidence.target.bucket !== EXPECTED.bucket) {
    fail("project, parent branch, and bucket must match the approved isolated staging identity.");
  }
  if (evidence.target.projectId === EXPECTED.productionProjectId ||
      evidence.target.parentBranchId === EXPECTED.productionBranchId) {
    fail("production identity is prohibited.");
  }
  if (evidence.target.region !== "us-east-2") fail("target region must be us-east-2.");
  if (!isObject(evidence.branches)) fail("branch identities are required.");
  const { inheritanceChildId, pitrChildId, resetChildId, resetBackupBranchId } = evidence.branches;
  for (const [name, id] of Object.entries({ inheritanceChildId, pitrChildId, resetChildId, resetBackupBranchId })) {
    if (!nonEmpty(id) || !/^br-[a-z0-9-]+$/.test(id)) fail(`${name} must be a valid Neon branch ID.`);
    if (id === EXPECTED.parentBranchId || id === EXPECTED.productionBranchId) fail(`${name} must be a disposable child/backup branch, never a protected branch.`);
  }
  if (new Set([inheritanceChildId, pitrChildId, resetChildId, resetBackupBranchId]).size !== 4) {
    fail("each recovery scenario must use a distinct disposable branch.");
  }
  if (!isObject(evidence.scenarios)) fail("scenario results are required.");
  const { inheritance, isolation, instantRestore, resetFromParent, cleanup } = evidence.scenarios;
  for (const [name, scenario] of Object.entries({ inheritance, isolation, instantRestore, resetFromParent, cleanup })) {
    if (!isObject(scenario)) fail(`${name} scenario evidence is required.`);
  }
  assertTrue(inheritance.bucketInherited, "child branch did not prove bucket inheritance.");
  assertTrue(inheritance.parentSentinelReadable, "inherited parent sentinel was not readable on child.");
  if (!sha256(inheritance.parentSentinelSha256)) fail("parent sentinel SHA-256 is missing or invalid.");
  assertTrue(isolation.childWriteReadableOnChild, "child-local write was not readable on child.");
  assertTrue(isolation.childWriteAbsentOnParent, "child-local write leaked to parent.");
  assertTrue(isolation.childDeleteDidNotDeleteParentObject, "child tombstone affected parent object.");
  assertTrue(instantRestore.databaseMarkerAbsentAfterRestore, "PITR did not rewind the database marker.");
  assertTrue(instantRestore.objectSentinelStillReadableAfterRestore, "PITR unexpectedly changed Object Storage sentinel.");
  assertTrue(resetFromParent.backupBranchPreservedBeforeReset, "pre-reset child state was not preserved.");
  assertTrue(resetFromParent.databaseMatchesParentAfterReset, "reset child database does not match parent baseline.");
  assertTrue(resetFromParent.objectStorageMatchesParentAfterReset, "reset child Object Storage does not match parent baseline.");
  assertTrue(cleanup.allDisposableBranchesRemoved, "one or more disposable branches remain.");
  assertTrue(cleanup.allSyntheticObjectsRemoved, "one or more synthetic objects remain.");
  assertTrue(cleanup.customerDataTouched === false, "customer data must never be used in a recovery drill.");
  assertTrue(cleanup.productionTouched === false, "production resources must never be used in a recovery drill.");
  if (!isoDate(evidence.startedAt) || !isoDate(evidence.completedAt) ||
      Date.parse(evidence.completedAt) < Date.parse(evidence.startedAt)) {
    fail("valid startedAt/completedAt timestamps are required.");
  }
  if (!isObject(evidence.measurements) ||
      !Number.isFinite(evidence.measurements.databaseRestoreSeconds) ||
      evidence.measurements.databaseRestoreSeconds < 0 ||
      !Number.isFinite(evidence.measurements.objectStorageVerificationSeconds) ||
      evidence.measurements.objectStorageVerificationSeconds < 0 ||
      !Number.isFinite(evidence.measurements.totalRecoverySeconds) ||
      evidence.measurements.totalRecoverySeconds < 0 ||
      !Number.isFinite(evidence.measurements.observedDataLossSeconds) ||
      evidence.measurements.observedDataLossSeconds < 0) {
    fail("non-negative numeric recovery timing and observed data-loss measurements are required.");
  }
  if (!Array.isArray(evidence.evidenceRefs) || evidence.evidenceRefs.length < 3 ||
      evidence.evidenceRefs.some((item) => !nonEmpty(item) || /^https?:\/\//i.test(item))) {
    fail("at least three non-URL evidence artifact names are required; do not include signed URLs or credentials.");
  }
  const serialized = JSON.stringify(evidence);
  if (/(?:postgres(?:ql)?:\/\/|(?:secret|access)[_-]?key\s*[:=]|(?:authorization|bearer)\s*[:=]|nak_live_|nsk_live_|x-amz-(?:signature|credential)|signature=)/i.test(serialized)) {
    fail("evidence contains a credential, connection string, signed URL, or authorization value.");
  }
  return Object.freeze({
    accepted: true,
    projectId: EXPECTED.projectId,
    parentBranchId: EXPECTED.parentBranchId,
    disposableBranches: 4,
    evidenceArtifacts: evidence.evidenceRefs.length,
    measured: Object.freeze({ ...evidence.measurements })
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const file = process.argv[2];
  if (!file) {
    console.error("Usage: node scripts/validate-neon-recovery-evidence.mjs <evidence.json>");
    process.exitCode = 2;
  } else {
    try {
      const evidence = JSON.parse(await readFile(file, "utf8"));
      const result = validateNeonRecoveryEvidence(evidence);
      console.log(JSON.stringify(result, null, 2));
    } catch (error) {
      console.error(error instanceof Error ? error.message : "Recovery evidence validation failed.");
      process.exitCode = 1;
    }
  }
}
