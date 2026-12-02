import test from "node:test";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runMediaOffsiteBackup } from "../media-offsite-backup.mjs";
import { auditMediaOffsiteBackup } from "../media-backup-audit.mjs";
import { validateMediaBackupAuditEnvironment } from "../../scripts/audit-media-offsite-backup.mjs";

const owner = "123e4567-e89b-42d3-a456-426614174000";
const asset = "223e4567-e89b-42d3-a456-426614174000";
const objectPath = owner + "/" + asset + "/master.mp4";
const bytes = Buffer.from("audit fixture content");
const sha = createHash("sha256").update(bytes).digest("hex");
const fixedNow = new Date("2026-12-02T10:00:00.000Z");

function storage({ provider, bucket, objects = new Map(), wrongReadyBucket = false } = {}) {
  return {
    provider, bucket, objects,
    async checkReadiness() {
      return { ready: true, storage: "private", provider, bucket: wrongReadyBucket ? "other-bucket" : bucket };
    },
    async listObjects() {
      return [...objects].map(([path, value]) => ({
        path, size: value.bytes.length, etag: value.etag || createHash("sha256").update(value.bytes).digest("hex"),
        lastModified: value.lastModified || "2026-12-02T09:00:00.000Z"
      }));
    },
    async headObject(path) {
      const value = objects.get(path);
      return value ? {
        exists: true, size: value.bytes.length,
        etag: value.etag || createHash("sha256").update(value.bytes).digest("hex"),
        contentType: value.contentType
      } : { exists: false };
    },
    async downloadFile(path, filePath) {
      const value = objects.get(path);
      if (!value) throw Object.assign(new Error("missing"), { code: "TEST_NOT_FOUND" });
      await writeFile(filePath, value.bytes, { flag: "wx" });
      return {
        size: value.bytes.length,
        sha256: createHash("sha256").update(value.bytes).digest("hex"),
        contentType: value.contentType
      };
    },
    async uploadFile(path, filePath, contentType) {
      const data = await readFile(filePath);
      objects.set(path, { bytes: data, contentType });
      return { size: data.length, sha256: createHash("sha256").update(data).digest("hex") };
    },
    async upload(path, data, contentType) {
      objects.set(path, { bytes: Buffer.from(data), contentType });
      return { size: data.length };
    },
    async verifyObject(path, expected) {
      const value = objects.get(path);
      if (!value) throw new Error("missing");
      const digest = createHash("sha256").update(value.bytes).digest("hex");
      if (value.bytes.length !== expected.expectedSize || digest !== expected.expectedSha256 ||
          expected.contentType && value.contentType !== expected.contentType) {
        throw Object.assign(new Error("checksum mismatch"), { code: "TEST_CHECKSUM_MISMATCH" });
      }
      return { size: value.bytes.length, sha256: digest, contentType: value.contentType };
    },
    async remove(path) { objects.delete(path); return true; }
  };
}

async function seededBackup() {
  const source = storage({
    provider: "neon-object-storage", bucket: "executive-visuals-media",
    objects: new Map([[objectPath, { bytes, contentType: "video/mp4", etag: "source-etag" }]])
  });
  const destination = storage({ provider: "cloudflare-r2", bucket: "executive-visuals-backups" });
  const receipt = await runMediaOffsiteBackup({
    sourceStorage: source, destinationStorage: destination, backupId: randomUUID(),
    now: () => new Date("2026-12-02T09:00:00.000Z")
  });
  return { source, destination, receipt };
}

test("reports a fresh backup with full SHA-256 read-back and an explicit unmeasured RTO", async () => {
  const { destination } = await seededBackup();
  const report = await auditMediaOffsiteBackup({
    backupStorage: destination, now: () => fixedNow, maxAgeSeconds: 3600, verifyObjects: true
  });
  assert.equal(report.status, "fresh");
  assert.equal(report.rpo.status, "fresh");
  assert.equal(report.rpo.ageSeconds, 3600);
  assert.equal(report.integrity.mode, "full-sha256-readback");
  assert.equal(report.integrity.checkedObjectCount, 1);
  assert.equal(report.integrity.missingObjectCount, 0);
  assert.equal(report.integrity.mismatchObjectCount, 0);
  assert.equal(report.rto.status, "not_measured_full_restore_drill_required");
  assert.equal(report.latestBackup.objectCount, 1);
});

test("marks an old latest backup stale against the configured RPO threshold", async () => {
  const { destination } = await seededBackup();
  const report = await auditMediaOffsiteBackup({
    backupStorage: destination, now: () => new Date("2026-12-02T12:00:00.000Z"),
    maxAgeSeconds: 3600
  });
  assert.equal(report.status, "stale");
  assert.equal(report.rpo.status, "stale");
  assert.equal(report.rpo.ageSeconds, 10800);
});

test("detects missing backup objects without claiming a fresh recovery point", async () => {
  const { destination, receipt } = await seededBackup();
  const manifestPath = receipt.manifestPath;
  const manifest = JSON.parse((await readFileFromStorage(destination, manifestPath)).toString("utf8"));
  destination.objects.delete(manifest.objects[0].backupPath);
  const report = await auditMediaOffsiteBackup({ backupStorage: destination, now: () => fixedNow });
  assert.equal(report.status, "integrity_failure");
  assert.equal(report.integrity.missingObjectCount, 1);
});

async function readFileFromStorage(storageAdapter, path) {
  const root = await mkdtemp(join(tmpdir(), "ev-audit-test-"));
  const file = join(root, "object.json");
  try {
    await storageAdapter.downloadFile(path, file);
    return await readFile(file);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

test("detects same-size corruption when full object verification is explicitly enabled", async () => {
  const { destination, receipt } = await seededBackup();
  const manifest = JSON.parse((await readFileFromStorage(destination, receipt.manifestPath)).toString("utf8"));
  destination.objects.set(manifest.objects[0].backupPath, {
    bytes: Buffer.from("X".repeat(bytes.length)), contentType: "video/mp4"
  });
  const report = await auditMediaOffsiteBackup({
    backupStorage: destination, now: () => fixedNow, verifyObjects: true
  });
  assert.equal(report.status, "integrity_failure");
  assert.equal(report.integrity.mismatchObjectCount, 1);
});

test("reports missing backup manifest and over-budget bucket states", async () => {
  const empty = storage({ provider: "cloudflare-r2", bucket: "executive-visuals-backups" });
  const missing = await auditMediaOffsiteBackup({ backupStorage: empty, now: () => fixedNow });
  assert.equal(missing.status, "missing");
  assert.equal(missing.rpo.status, "missing");

  const { destination } = await seededBackup();
  const over = await auditMediaOffsiteBackup({
    backupStorage: destination, now: () => fixedNow, maxTotalBytes: 1
  });
  assert.equal(over.status, "over_budget");
  assert.equal(over.bucketUsage.withinBudget, false);
});

test("rejects a non-approved R2 bucket and invalid RPO thresholds", async () => {
  const wrong = storage({
    provider: "cloudflare-r2", bucket: "executive-visuals-backups", wrongReadyBucket: true
  });
  await assert.rejects(auditMediaOffsiteBackup({ backupStorage: wrong }), /approved private R2 backup bucket/);
  const { destination } = await seededBackup();
  await assert.rejects(auditMediaOffsiteBackup({ backupStorage: destination, maxAgeSeconds: 1 }), /audit limits/);
});

test("fails closed when the backup manifest is missing or invalid from the R2 inventory", async () => {
  const { destination } = await seededBackup();
  destination.listObjects = async () => [{ path: "not-a-manifest", size: 10 }];
  const report = await auditMediaOffsiteBackup({ backupStorage: destination, now: () => fixedNow });
  assert.equal(report.status, "missing");
});


test("read-only backup audit requires the dedicated private R2 bucket and explicit confirmation", () => {
  const env = {
    R2_ACCOUNT_ID: "73fcbb668f329e8ee333d6df4fdb078c",
    R2_ACCESS_KEY_ID: "0123456789abcdef",
    R2_SECRET_ACCESS_KEY: "s".repeat(40),
    R2_BACKUP_BUCKET: "executive-visuals-backups",
    R2_BACKUP_BUCKET_PRIVACY_CONFIRMATION: "PRIVATE_BUCKET_VERIFIED_IN_CLOUDFLARE_DASHBOARD",
    MEDIA_BACKUP_AUDIT_ENABLED: "true",
    MEDIA_BACKUP_AUDIT_CONFIRMATION: "RUN_READ_ONLY_MEDIA_BACKUP_AUDIT",
    MEDIA_BACKUP_AUDIT_VERIFY_OBJECTS: "false"
  };
  assert.equal(validateMediaBackupAuditEnvironment(env), true);
  assert.throws(() => validateMediaBackupAuditEnvironment({ ...env, MEDIA_BACKUP_AUDIT_ENABLED: "false" }), /explicit read-only audit confirmation/);
  assert.throws(() => validateMediaBackupAuditEnvironment({ ...env, R2_BACKUP_BUCKET: "wrong-bucket" }), /approved private R2 backup bucket/);
  assert.throws(() => validateMediaBackupAuditEnvironment({ ...env, MEDIA_BACKUP_AUDIT_VERIFY_OBJECTS: "true" }), /separate explicit confirmation/);
  assert.equal(validateMediaBackupAuditEnvironment({
    ...env,
    MEDIA_BACKUP_AUDIT_VERIFY_OBJECTS: "true",
    MEDIA_BACKUP_AUDIT_FULL_VERIFY_CONFIRMATION: "DOWNLOAD_AND_VERIFY_EVERY_BACKUP_OBJECT"
  }), true);
});

test("audit workflow is manual, staging-protected, budget-bounded and read-only", async () => {
  const workflow = await readFile(new URL("../../.github/workflows/neon-staging-media-backup-audit.yml", import.meta.url), "utf8");
  assert.match(workflow, /workflow_dispatch:/);
  assert.match(workflow, /confirm_read_only_media_backup_audit:/);
  assert.match(workflow, /confirm_backup_bucket_is_private:/);
  assert.match(workflow, /verify_all_object_checksums:/);
  assert.match(workflow, /confirm_full_object_readback:/);
  assert.match(workflow, /default: false/);
  assert.match(workflow, /environment:\s*\n\s+name: staging/);
  assert.match(workflow, /MEDIA_BACKUP_AUDIT_MAX_BYTES: "8000000000"/);
  assert.match(workflow, /R2_ACCOUNT_ID: 73fcbb668f329e8ee333d6df4fdb078c/);
  assert.match(workflow, /refs\/heads\/main/);
  assert.doesNotMatch(workflow, /^\s{2}(?:push|pull_request|schedule):/m);
});
