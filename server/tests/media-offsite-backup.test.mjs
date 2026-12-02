import test from "node:test";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { copyFile, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { validateMediaBackupEnvironment } from "../../scripts/run-neon-media-offsite-backup.mjs";
import { validateMediaRestoreEnvironment } from "../../scripts/restore-neon-media-offsite-backup.mjs";
import { validateMediaRestoreRecoveryEnvironment } from "../../scripts/recover-neon-media-offsite-restore.mjs";
import {
  readMediaBackupManifest,
  runMediaOffsiteBackup,
  runMediaOffsiteRestore,
  recoverInterruptedMediaOffsiteRestore
} from "../media-offsite-backup.mjs";

const owner = "123e4567-e89b-42d3-a456-426614174000";
const asset = "223e4567-e89b-42d3-a456-426614174000";
const path = owner + "/" + asset + "/master.mp4";
const bytes = Buffer.from("Executive Visuals isolated media backup fixture");
const sha256 = createHash("sha256").update(bytes).digest("hex");
const clock = () => new Date("2026-12-02T10:00:00.000Z");

function storage({ provider, bucket, endpoint, objects = new Map(), failVerify = false } = {}) {
  return {
    provider, bucket, endpoint, objects,
    async checkReadiness() { return { ready: true, storage: "private", provider, bucket }; },
    async listObjects() {
      return [...objects].map(([key, value]) => ({
        path: key, size: value.bytes.length,
        etag: value.etag || createHash("sha256").update(value.bytes).digest("hex")
      }));
    },
    async headObject(key) {
      const value = objects.get(key);
      return value ? {
        exists: true, size: value.bytes.length,
        etag: value.etag || createHash("sha256").update(value.bytes).digest("hex"),
        contentType: value.contentType
      } : { exists: false };
    },
    async downloadFile(key, filePath) {
      const value = objects.get(key);
      if (!value) throw Object.assign(new Error("missing object"), { code: "TEST_NOT_FOUND" });
      await writeFile(filePath, value.bytes, { flag: "wx" });
      return { path: key, size: value.bytes.length, sha256: createHash("sha256").update(value.bytes).digest("hex"), contentType: value.contentType };
    },
    async uploadFile(key, filePath, contentType) {
      const data = await readFile(filePath);
      objects.set(key, { bytes: data, contentType });
      return { path: key, size: data.length, sha256: createHash("sha256").update(data).digest("hex"), contentType };
    },
    async upload(key, data, contentType) {
      objects.set(key, { bytes: Buffer.from(data), contentType });
      return { path: key, size: data.length, contentType };
    },
    async verifyObject(key, expected) {
      const value = objects.get(key);
      if (!value) throw new Error("object missing");
      const digest = createHash("sha256").update(value.bytes).digest("hex");
      if (failVerify || value.bytes.length !== expected.expectedSize || digest !== expected.expectedSha256 ||
          expected.contentType && value.contentType !== expected.contentType) {
        throw Object.assign(new Error("checksum mismatch"), { code: "TEST_CHECKSUM_MISMATCH" });
      }
      return { path: key, size: value.bytes.length, sha256: digest, contentType: value.contentType };
    },
    async remove(key) { objects.delete(key); return true; }
  };
}

test("backs up every listed object to an independent private provider and verifies read-back", async () => {
  const sourceObjects = new Map([[path, { bytes, contentType: "video/mp4" }]]);
  const source = storage({ provider: "neon-object-storage", bucket: "executive-visuals-media", endpoint: "https://neon.test", objects: sourceObjects });
  const targetObjects = new Map();
  const target = storage({ provider: "cloudflare-r2", bucket: "executive-visuals-backups", endpoint: "https://r2.test", objects: targetObjects });
  const backupId = randomUUID();
  const receipt = await runMediaOffsiteBackup({ sourceStorage: source, destinationStorage: target, backupId, now: clock });
  assert.equal(receipt.status, "verified");
  assert.equal(receipt.objectCount, 1);
  assert.equal(receipt.totalBytes, bytes.length);
  assert.equal(targetObjects.size, 2);
  assert.equal(sourceObjects.size, 1);
  const manifest = await readMediaBackupManifest({
    backupStorage: target, manifestPath: receipt.manifestPath, expectedSha256: receipt.manifestSha256
  });
  assert.equal(manifest.objects[0].sourcePath, path);
  assert.equal(manifest.objects[0].sha256, sha256);
  assert.equal(manifest.objects[0].backupPath, owner + "/" + asset + "/" + sha256 + "/master.mp4");
});

test("binds media backup and restore to an exact coordinated recovery-point UUID", async () => {
  const recoveryPointId = randomUUID();
  const source = storage({ provider: "neon-object-storage", bucket: "executive-visuals-media", endpoint: "https://neon.test",
    objects: new Map([[path, { bytes, contentType: "video/mp4" }]]) });
  const backup = storage({ provider: "cloudflare-r2", bucket: "executive-visuals-backups", endpoint: "https://r2.test" });
  const backupReceipt = await runMediaOffsiteBackup({ sourceStorage: source, destinationStorage: backup,
    recoveryPointId, now: clock });
  const manifest = await readMediaBackupManifest({ backupStorage: backup, manifestPath: backupReceipt.manifestPath,
    expectedSha256: backupReceipt.manifestSha256 });
  assert.equal(manifest.recoveryPointId, recoveryPointId);
  source.objects.clear();
  const restored = await runMediaOffsiteRestore({ backupStorage: backup, destinationStorage: source, manifest,
    expectedRecoveryPointId: recoveryPointId, now: clock });
  assert.equal(restored.recoveryPointId, recoveryPointId);
  assert.equal(restored.status, "verified");
  assert.deepEqual(source.objects.get(path).bytes, bytes);
});

test("rejects a mismatched coordinated recovery point before destination mutation", async () => {
  const recoveryPointId = randomUUID();
  const wrongRecoveryPointId = randomUUID();
  const source = storage({ provider: "neon-object-storage", bucket: "executive-visuals-media", endpoint: "https://neon.test",
    objects: new Map([[path, { bytes, contentType: "video/mp4" }]]) });
  const backup = storage({ provider: "cloudflare-r2", bucket: "executive-visuals-backups", endpoint: "https://r2.test" });
  const receipt = await runMediaOffsiteBackup({ sourceStorage: source, destinationStorage: backup,
    recoveryPointId, now: clock });
  const manifest = await readMediaBackupManifest({ backupStorage: backup, manifestPath: receipt.manifestPath,
    expectedSha256: receipt.manifestSha256 });
  source.objects.clear();
  let writes = 0;
  const upload = source.uploadFile.bind(source);
  source.uploadFile = async (...args) => { writes += 1; return upload(...args); };
  await assert.rejects(runMediaOffsiteRestore({ backupStorage: backup, destinationStorage: source, manifest,
    expectedRecoveryPointId: wrongRecoveryPointId, now: clock }),
    error => error.code === "MEDIA_RECOVERY_POINT_ID_MISMATCH");
  assert.equal(writes, 0);
  assert.equal(source.objects.size, 0);
});

test("rejects malformed coordinated recovery-point IDs before starting a backup", async () => {
  const source = storage({ provider: "neon-object-storage", bucket: "executive-visuals-media", endpoint: "https://neon.test" });
  const backup = storage({ provider: "cloudflare-r2", bucket: "executive-visuals-backups", endpoint: "https://r2.test" });
  await assert.rejects(runMediaOffsiteBackup({ sourceStorage: source, destinationStorage: backup,
    recoveryPointId: "not-a-uuid", now: clock }), error => error.code === "MEDIA_RECOVERY_POINT_ID_INVALID");
});

test("restores only to the exact source provider and bucket in the verified manifest", async () => {
  const sourceObjects = new Map([[path, { bytes, contentType: "video/mp4" }]]);
  const source = storage({ provider: "neon-object-storage", bucket: "executive-visuals-media", endpoint: "https://neon.test", objects: sourceObjects });
  const backupObjects = new Map();
  const backup = storage({ provider: "cloudflare-r2", bucket: "executive-visuals-backups", endpoint: "https://r2.test", objects: backupObjects });
  const receipt = await runMediaOffsiteBackup({ sourceStorage: source, destinationStorage: backup, backupId: randomUUID(), now: clock });
  const manifest = await readMediaBackupManifest({ backupStorage: backup, manifestPath: receipt.manifestPath, expectedSha256: receipt.manifestSha256 });
  sourceObjects.delete(path);
  const restored = await runMediaOffsiteRestore({ backupStorage: backup, destinationStorage: source, manifest });
  assert.equal(restored.status, "verified");
  assert.equal(restored.restoredObjectCount, 1);
  assert.deepEqual(sourceObjects.get(path).bytes, bytes);
});

test("refuses same-provider same-bucket backup targets before inventory or writes", async () => {
  let listed = false;
  const source = storage({ provider: "neon", bucket: "same", endpoint: "https://one.test" });
  source.listObjects = async () => { listed = true; return []; };
  const target = storage({ provider: "neon", bucket: "same", endpoint: "https://one.test" });
  await assert.rejects(runMediaOffsiteBackup({ sourceStorage: source, destinationStorage: target }), error => error.code === "MEDIA_BACKUP_PROVIDER_NOT_INDEPENDENT");
  const sameProviderDifferentBucket = storage({ provider: "neon", bucket: "different-bucket", endpoint: "https://two.test" });
  await assert.rejects(runMediaOffsiteBackup({ sourceStorage: source, destinationStorage: sameProviderDifferentBucket }), error => error.code === "MEDIA_BACKUP_PROVIDER_NOT_INDEPENDENT");
  assert.equal(listed, false);
});


test("deduplicates identical media across backup runs and records destination usage", async () => {
  const source = storage({ provider: "neon", bucket: "source", endpoint: "https://neon.test", objects: new Map([[path, { bytes, contentType: "video/mp4" }]]) });
  const targetObjects = new Map();
  const target = storage({ provider: "r2", bucket: "backup", endpoint: "https://r2.test", objects: targetObjects });
  const first = await runMediaOffsiteBackup({ sourceStorage: source, destinationStorage: target, backupId: randomUUID(), now: clock });
  const second = await runMediaOffsiteBackup({ sourceStorage: source, destinationStorage: target, backupId: randomUUID(), now: clock });
  assert.equal(first.storedBytesAdded, bytes.length);
  assert.equal(second.storedBytesAdded, 0);
  assert.equal(second.destinationBytesBefore, first.destinationBytesAfter);
  assert.equal(targetObjects.size, 3);
  const manifest = await readMediaBackupManifest({ backupStorage: target, manifestPath: second.manifestPath, expectedSha256: second.manifestSha256 });
  assert.equal(manifest.objects[0].backupPath, owner + "/" + asset + "/" + sha256 + "/master.mp4");
});

test("refuses new media when existing R2 bucket usage would exceed the configured budget", async () => {
  const source = storage({ provider: "neon", bucket: "source", endpoint: "https://neon.test", objects: new Map([[path, { bytes, contentType: "video/mp4" }]]) });
  const fillerPath = owner + "/" + asset + "/" + "a".repeat(64) + "/older.bin";
  const targetObjects = new Map([[fillerPath, { bytes: Buffer.alloc(40, 1), contentType: "application/pdf" }]]);
  const target = storage({ provider: "r2", bucket: "backup", endpoint: "https://r2.test", objects: targetObjects });
  await assert.rejects(runMediaOffsiteBackup({
    sourceStorage: source, destinationStorage: target, maxTotalBytes: 60
  }), error => error.code === "MEDIA_BACKUP_DESTINATION_BUDGET_EXCEEDED");
  assert.equal(targetObjects.size, 1);
});

test("cleans partial backup objects after a failed destination verification", async () => {
  const source = storage({ provider: "neon", bucket: "source", endpoint: "https://neon.test", objects: new Map([[path, { bytes, contentType: "video/mp4" }]]) });
  const targetObjects = new Map();
  const target = storage({ provider: "r2", bucket: "backup", endpoint: "https://r2.test", objects: targetObjects, failVerify: true });
  await assert.rejects(runMediaOffsiteBackup({ sourceStorage: source, destinationStorage: target }), error => {
    assert.equal(error.code, "TEST_CHECKSUM_MISMATCH");
    assert.deepEqual(error.cleanupErrors, []);
    return true;
  });
  assert.equal(targetObjects.size, 0);
});


test("fails a backup if a source object version changes during streaming", async () => {
  const sourceObjects = new Map([[path, { bytes, contentType: "video/mp4", etag: "source-version-1" }]]);
  const source = storage({ provider: "neon", bucket: "source", endpoint: "https://neon.test", objects: sourceObjects });
  const originalDownload = source.downloadFile.bind(source);
  source.downloadFile = async (...args) => {
    const receipt = await originalDownload(...args);
    sourceObjects.get(path).etag = "source-version-2";
    return receipt;
  };
  const targetObjects = new Map();
  const target = storage({ provider: "r2", bucket: "backup", endpoint: "https://r2.test", objects: targetObjects });
  await assert.rejects(runMediaOffsiteBackup({ sourceStorage: source, destinationStorage: target }), error => error.code === "MEDIA_BACKUP_SOURCE_VERSION_CHANGED");
  assert.equal(targetObjects.size, 0);
  assert.equal(sourceObjects.size, 1);
});

test("enforces inventory count and total byte budgets before copying all data", async () => {
  const source = storage({ provider: "neon", bucket: "source", endpoint: "https://neon.test", objects: new Map([[path, { bytes, contentType: "video/mp4" }]]) });
  const target = storage({ provider: "r2", bucket: "backup", endpoint: "https://r2.test" });
  await assert.rejects(runMediaOffsiteBackup({ sourceStorage: source, destinationStorage: target, maxObjects: 1, maxTotalBytes: 4 }), error => error.code === "MEDIA_BACKUP_SIZE_LIMIT");
});


test("skips already-restored identical objects without rewriting them", async () => {
  const source = storage({ provider: "neon", bucket: "source", endpoint: "https://neon.test", objects: new Map([[path, { bytes, contentType: "video/mp4" }]]) });
  const backup = storage({ provider: "r2", bucket: "backup", endpoint: "https://r2.test" });
  const receipt = await runMediaOffsiteBackup({ sourceStorage: source, destinationStorage: backup, backupId: randomUUID(), now: clock });
  const manifest = await readMediaBackupManifest({ backupStorage: backup, manifestPath: receipt.manifestPath, expectedSha256: receipt.manifestSha256 });
  let uploads = 0;
  const originalUpload = source.uploadFile.bind(source);
  source.uploadFile = async (...args) => { uploads += 1; return originalUpload(...args); };
  const restored = await runMediaOffsiteRestore({ backupStorage: backup, destinationStorage: source, manifest });
  assert.equal(restored.restoredObjectCount, 0);
  assert.equal(restored.skippedExistingObjectCount, 1);
  assert.equal(uploads, 0);
});

test("refuses to overwrite a conflicting staging object unless explicit overwrite is enabled", async () => {
  const sourceObjects = new Map([[path, { bytes: Buffer.from("newer staging content"), contentType: "video/mp4" }]]);
  const source = storage({ provider: "neon", bucket: "source", endpoint: "https://neon.test", objects: sourceObjects });
  const backup = storage({ provider: "r2", bucket: "backup", endpoint: "https://r2.test" });
  const original = storage({ provider: "neon", bucket: "source", endpoint: "https://neon.test", objects: new Map([[path, { bytes, contentType: "video/mp4" }]]) });
  const receipt = await runMediaOffsiteBackup({ sourceStorage: original, destinationStorage: backup, backupId: randomUUID(), now: clock });
  const manifest = await readMediaBackupManifest({ backupStorage: backup, manifestPath: receipt.manifestPath, expectedSha256: receipt.manifestSha256 });
  await assert.rejects(runMediaOffsiteRestore({ backupStorage: backup, destinationStorage: source, manifest }), error => error.code === "MEDIA_RESTORE_TARGET_CONFLICT");
  assert.deepEqual(sourceObjects.get(path).bytes, Buffer.from("newer staging content"));
  const restoreId = randomUUID();
  const originalBytes = Buffer.from("newer staging content");
  const originalSha = createHash("sha256").update(originalBytes).digest("hex");
  const overwritten = await runMediaOffsiteRestore({ backupStorage: backup, destinationStorage: source, manifest,
    allowOverwrite: true, restoreId, now: clock });
  assert.equal(overwritten.restoredObjectCount, 1);
  assert.deepEqual(sourceObjects.get(path).bytes, bytes);
  const snapshotPath = restoreId + "/" + manifest.backupId + "/original-00000000-" + originalSha + ".blob";
  assert.deepEqual(backup.objects.get(snapshotPath).bytes, originalBytes);
  assert.match(overwritten.journalSha256, /^[a-f0-9]{64}$/);
});

test("does not turn destination verification transport errors into overwrite permission", async () => {
  const source = storage({ provider: "neon-object-storage", bucket: "executive-visuals-media", endpoint: "https://neon.test", objects: new Map([[path, { bytes, contentType: "video/mp4" }]]) });
  const backup = storage({ provider: "cloudflare-r2", bucket: "executive-visuals-backups", endpoint: "https://r2.test" });
  const receipt = await runMediaOffsiteBackup({ sourceStorage: source, destinationStorage: backup, backupId: randomUUID(), now: clock });
  const manifest = await readMediaBackupManifest({ backupStorage: backup, manifestPath: receipt.manifestPath, expectedSha256: receipt.manifestSha256 });
  const original = Buffer.from("preserve this staging object");
  const destination = storage({
    provider: "neon-object-storage", bucket: "executive-visuals-media", endpoint: "https://neon.test",
    objects: new Map([[path, { bytes: original, contentType: "video/mp4" }]])
  });
  let writes = 0;
  destination.verifyObject = async () => { throw Object.assign(new Error("temporary network failure"), { code: "ECONNRESET" }); };
  const upload = destination.uploadFile.bind(destination);
  destination.uploadFile = async (...args) => { writes += 1; return upload(...args); };
  await assert.rejects(runMediaOffsiteRestore({
    backupStorage: backup, destinationStorage: destination, manifest, allowOverwrite: true
  }), error => error.code === "ECONNRESET");
  assert.equal(writes, 0);
  assert.deepEqual(destination.objects.get(path).bytes, original);
});

test("preflights every backup object before writing any destination object", async () => {
  const secondPath = owner + "/323e4567-e89b-42d3-a456-426614174000/master.mp4";
  const sourceObjects = new Map([
    [path, { bytes, contentType: "video/mp4" }],
    [secondPath, { bytes: Buffer.from("second media object"), contentType: "video/mp4" }]
  ]);
  const source = storage({ provider: "neon-object-storage", bucket: "executive-visuals-media", endpoint: "https://neon.test", objects: sourceObjects });
  const backup = storage({ provider: "cloudflare-r2", bucket: "executive-visuals-backups", endpoint: "https://r2.test" });
  const receipt = await runMediaOffsiteBackup({ sourceStorage: source, destinationStorage: backup, backupId: randomUUID(), now: clock });
  const manifest = await readMediaBackupManifest({ backupStorage: backup, manifestPath: receipt.manifestPath, expectedSha256: receipt.manifestSha256 });
  const second = manifest.objects[1];
  backup.objects.set(second.backupPath, { bytes: Buffer.from("tampered object"), contentType: "video/mp4" });
  const destination = storage({ provider: "neon-object-storage", bucket: "executive-visuals-media", endpoint: "https://neon.test" });
  let writes = 0;
  const upload = destination.uploadFile.bind(destination);
  destination.uploadFile = async (...args) => { writes += 1; return upload(...args); };
  await assert.rejects(runMediaOffsiteRestore({ backupStorage: backup, destinationStorage: destination, manifest }), error =>
    error.code === "MEDIA_RESTORE_BACKUP_OBJECT_INVALID");
  assert.equal(writes, 0);
  assert.equal(destination.objects.size, 0);
});

test("rolls back all attempted new objects after an ambiguous later upload failure", async () => {
  const secondPath = owner + "/323e4567-e89b-42d3-a456-426614174000/master.mp4";
  const source = storage({
    provider: "neon-object-storage", bucket: "executive-visuals-media", endpoint: "https://neon.test",
    objects: new Map([
      [path, { bytes, contentType: "video/mp4" }],
      [secondPath, { bytes: Buffer.from("second media object"), contentType: "video/mp4" }]
    ])
  });
  const backup = storage({ provider: "cloudflare-r2", bucket: "executive-visuals-backups", endpoint: "https://r2.test" });
  const receipt = await runMediaOffsiteBackup({ sourceStorage: source, destinationStorage: backup, backupId: randomUUID(), now: clock });
  const manifest = await readMediaBackupManifest({ backupStorage: backup, manifestPath: receipt.manifestPath, expectedSha256: receipt.manifestSha256 });
  const destination = storage({ provider: "neon-object-storage", bucket: "executive-visuals-media", endpoint: "https://neon.test" });
  const upload = destination.uploadFile.bind(destination);
  destination.uploadFile = async (key, ...args) => {
    const result = await upload(key, ...args);
    if (key === secondPath) throw Object.assign(new Error("connection reset after successful object write"), { code: "TEST_AMBIGUOUS_UPLOAD" });
    return result;
  };
  await assert.rejects(runMediaOffsiteRestore({ backupStorage: backup, destinationStorage: destination, manifest }), error => {
    assert.equal(error.code, "MEDIA_RESTORE_FAILED_ROLLED_BACK");
    assert.equal(error.restoreReport.status, "failed_rolled_back");
    assert.equal(error.restoreReport.attemptedWriteCount, 2);
    assert.equal(error.restoreReport.rollbackConfirmed, true);
    assert.equal(error.restoreReport.rollbackRestoredCount, 2);
    return true;
  });
  assert.equal(destination.objects.size, 0);
});

test("stops an approved overwrite if the destination changes after preflight", async () => {
  const source = storage({ provider: "neon-object-storage", bucket: "executive-visuals-media", endpoint: "https://neon.test", objects: new Map([[path, { bytes, contentType: "video/mp4" }]]) });
  const backup = storage({ provider: "cloudflare-r2", bucket: "executive-visuals-backups", endpoint: "https://r2.test" });
  const receipt = await runMediaOffsiteBackup({ sourceStorage: source, destinationStorage: backup, backupId: randomUUID(), now: clock });
  const manifest = await readMediaBackupManifest({ backupStorage: backup, manifestPath: receipt.manifestPath, expectedSha256: receipt.manifestSha256 });
  const destination = storage({
    provider: "neon-object-storage", bucket: "executive-visuals-media", endpoint: "https://neon.test",
    objects: new Map([[path, { bytes: Buffer.from("original"), contentType: "video/mp4" }]])
  });
  const head = destination.headObject.bind(destination);
  let calls = 0;
  destination.headObject = async key => {
    calls += 1;
    if (calls === 3) destination.objects.set(path, { bytes: Buffer.from("concurrent update"), contentType: "video/mp4" });
    return head(key);
  };
  let writes = 0;
  const upload = destination.uploadFile.bind(destination);
  destination.uploadFile = async (...args) => { writes += 1; return upload(...args); };
  await assert.rejects(runMediaOffsiteRestore({
    backupStorage: backup, destinationStorage: destination, manifest, allowOverwrite: true
  }), error => error.code === "MEDIA_RESTORE_TARGET_CHANGED_BEFORE_WRITE");
  assert.equal(writes, 0);
  assert.deepEqual(destination.objects.get(path).bytes, Buffer.from("concurrent update"));
});

test("detects a later destination conflict before writing earlier objects", async () => {
  const secondPath = owner + "/323e4567-e89b-42d3-a456-426614174000/master.mp4";
  const source = storage({
    provider: "neon-object-storage", bucket: "executive-visuals-media", endpoint: "https://neon.test",
    objects: new Map([
      [path, { bytes, contentType: "video/mp4" }],
      [secondPath, { bytes: Buffer.from("second media object"), contentType: "video/mp4" }]
    ])
  });
  const backup = storage({ provider: "cloudflare-r2", bucket: "executive-visuals-backups", endpoint: "https://r2.test" });
  const receipt = await runMediaOffsiteBackup({ sourceStorage: source, destinationStorage: backup, backupId: randomUUID(), now: clock });
  const manifest = await readMediaBackupManifest({ backupStorage: backup, manifestPath: receipt.manifestPath, expectedSha256: receipt.manifestSha256 });
  const conflicting = Buffer.from("different existing media");
  const destination = storage({
    provider: "neon-object-storage", bucket: "executive-visuals-media", endpoint: "https://neon.test",
    objects: new Map([[secondPath, { bytes: conflicting, contentType: "video/mp4" }]])
  });
  let writes = 0;
  const upload = destination.uploadFile.bind(destination);
  destination.uploadFile = async (...args) => { writes += 1; return upload(...args); };
  await assert.rejects(runMediaOffsiteRestore({ backupStorage: backup, destinationStorage: destination, manifest }), error =>
    error.code === "MEDIA_RESTORE_TARGET_CONFLICT");
  assert.equal(writes, 0);
  assert.equal(destination.objects.has(path), false);
  assert.deepEqual(destination.objects.get(secondPath).bytes, conflicting);
});

test("reports rollback as unconfirmed when an ambiguous new object cannot be removed", async () => {
  const source = storage({ provider: "neon-object-storage", bucket: "executive-visuals-media", endpoint: "https://neon.test", objects: new Map([[path, { bytes, contentType: "video/mp4" }]]) });
  const backup = storage({ provider: "cloudflare-r2", bucket: "executive-visuals-backups", endpoint: "https://r2.test" });
  const receipt = await runMediaOffsiteBackup({ sourceStorage: source, destinationStorage: backup, backupId: randomUUID(), now: clock });
  const manifest = await readMediaBackupManifest({ backupStorage: backup, manifestPath: receipt.manifestPath, expectedSha256: receipt.manifestSha256 });
  const destination = storage({ provider: "neon-object-storage", bucket: "executive-visuals-media", endpoint: "https://neon.test" });
  destination.verifyObject = async () => { throw Object.assign(new Error("destination verification failed"), { code: "TEST_VERIFY_FAILED" }); };
  destination.remove = async () => true;
  await assert.rejects(runMediaOffsiteRestore({ backupStorage: backup, destinationStorage: destination, manifest }), error => {
    assert.equal(error.code, "MEDIA_RESTORE_ROLLBACK_UNCONFIRMED");
    assert.equal(error.restoreReport.status, "rollback_unconfirmed");
    assert.equal(error.restoreReport.rollbackConfirmed, false);
    assert.equal(error.restoreReport.rollbackFailedCount, 1);
    return true;
  });
  assert.equal(destination.objects.has(path), true);
});

test("restores original bytes and metadata when an approved overwrite batch fails partway through", async () => {
  const secondPath = owner + "/323e4567-e89b-42d3-a456-426614174000/master.mp4";
  const source = storage({
    provider: "neon-object-storage", bucket: "executive-visuals-media", endpoint: "https://neon.test",
    objects: new Map([
      [path, { bytes, contentType: "video/mp4" }],
      [secondPath, { bytes: Buffer.from("second media object"), contentType: "video/mp4" }]
    ])
  });
  const backup = storage({ provider: "cloudflare-r2", bucket: "executive-visuals-backups", endpoint: "https://r2.test" });
  const receipt = await runMediaOffsiteBackup({ sourceStorage: source, destinationStorage: backup, backupId: randomUUID(), now: clock });
  const manifest = await readMediaBackupManifest({ backupStorage: backup, manifestPath: receipt.manifestPath, expectedSha256: receipt.manifestSha256 });
  const originalOne = Buffer.from("original one");
  const originalTwo = Buffer.from("original two");
  const destination = storage({
    provider: "neon-object-storage", bucket: "executive-visuals-media", endpoint: "https://neon.test",
    objects: new Map([
      [path, { bytes: originalOne, contentType: "video/mp4" }],
      [secondPath, { bytes: originalTwo, contentType: "video/mp4" }]
    ])
  });
  const upload = destination.uploadFile.bind(destination);
  let injectFailure = true;
  destination.uploadFile = async (key, ...args) => {
    const result = await upload(key, ...args);
    if (injectFailure && key === secondPath && args[1] === "video/mp4") {
      injectFailure = false;
      throw Object.assign(new Error("connection reset after overwrite"), { code: "TEST_AMBIGUOUS_OVERWRITE" });
    }
    return result;
  };
  await assert.rejects(runMediaOffsiteRestore({
    backupStorage: backup, destinationStorage: destination, manifest, allowOverwrite: true
  }), error => {
    assert.equal(error.code, "MEDIA_RESTORE_FAILED_ROLLED_BACK");
    assert.equal(error.restoreReport.rollbackConfirmed, true);
    assert.equal(error.restoreReport.rollbackRestoredCount, 2);
    return true;
  });
  assert.deepEqual(destination.objects.get(path).bytes, originalOne);
  assert.deepEqual(destination.objects.get(secondPath).bytes, originalTwo);
});

test("rejects tampered manifests and wrong restore targets", async () => {
  const source = storage({ provider: "neon", bucket: "source", endpoint: "https://neon.test", objects: new Map([[path, { bytes, contentType: "video/mp4" }]]) });
  const backup = storage({ provider: "r2", bucket: "backup", endpoint: "https://r2.test" });
  const receipt = await runMediaOffsiteBackup({ sourceStorage: source, destinationStorage: backup, backupId: randomUUID(), now: clock });
  const manifest = await readMediaBackupManifest({ backupStorage: backup, manifestPath: receipt.manifestPath, expectedSha256: receipt.manifestSha256 });
  const wrong = storage({ provider: "neon", bucket: "production", endpoint: "https://prod.test" });
  await assert.rejects(runMediaOffsiteRestore({ backupStorage: backup, destinationStorage: wrong, manifest }), error => error.code === "MEDIA_RESTORE_IDENTITY_MISMATCH" && error.restoreReport.status === "preflight_failed_no_writes");
  await assert.rejects(readMediaBackupManifest({ backupStorage: backup, manifestPath: receipt.manifestPath, expectedSha256: "0".repeat(64) }), /SHA-256 verification failed/);
});

test("does not modify source objects when cancellation is requested before copying", async () => {
  const sourceObjects = new Map([[path, { bytes, contentType: "video/mp4" }]]);
  const source = storage({ provider: "neon", bucket: "source", endpoint: "https://neon.test", objects: sourceObjects });
  const target = storage({ provider: "r2", bucket: "backup", endpoint: "https://r2.test" });
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(runMediaOffsiteBackup({ sourceStorage: source, destinationStorage: target, signal: controller.signal }), error => error.code === "MEDIA_BACKUP_ABORTED");
  assert.equal(sourceObjects.size, 1);
});

test("rejects duplicate source object paths and invalid manifest paths", async () => {
  const source = storage({ provider: "neon", bucket: "source", endpoint: "https://neon.test" });
  source.objects.set(path, { bytes, contentType: "video/mp4" });
  source.listObjects = async () => [{ path, size: bytes.length, etag: sha256 }, { path, size: bytes.length, etag: sha256 }];
  const target = storage({ provider: "r2", bucket: "backup", endpoint: "https://r2.test" });
  await assert.rejects(runMediaOffsiteBackup({ sourceStorage: source, destinationStorage: target }), error => error.code === "MEDIA_BACKUP_DUPLICATE_SOURCE_OBJECT");
  const malformed = {
    schemaVersion: 1, backupType: "executive-visuals-media-offsite", backupId: randomUUID(),
    source: { provider: "neon", bucket: "source" }, destination: { provider: "r2", bucket: "backup" },
    objectCount: 1, totalBytes: 1,
    objects: [{ sourcePath: "../x", backupPath: randomUUID() + "/" + owner + "/x", size: 1, sha256, contentType: "video/mp4" }]
  };
  await assert.rejects(runMediaOffsiteRestore({ backupStorage: target, destinationStorage: source, manifest: malformed }), /object path/);
});


test("backup workflow is manual, protected, bounded and scoped to the dedicated staging branch", async () => {
  const workflow = await readFile(new URL("../../.github/workflows/neon-staging-media-offsite-backup.yml", import.meta.url), "utf8");
  assert.match(workflow, /workflow_dispatch:/);
  assert.match(workflow, /confirm_copy_staging_media_to_r2:/);
  assert.match(workflow, /confirm_backup_bucket_is_private:/);
  assert.match(workflow, /R2_ACCOUNT_ID: 73fcbb668f329e8ee333d6df4fdb078c/);
  assert.match(workflow, /type: boolean/);
  assert.match(workflow, /default: false/);
  assert.match(workflow, /environment:\s*\n\s+name: staging/);
  assert.match(workflow, /NEON_STORAGE_BUCKET: executive-visuals-media/);
  assert.match(workflow, /R2_BACKUP_BUCKET: executive-visuals-backups/);
  assert.match(workflow, /R2_SECRET_ACCESS_KEY: \$\{\{ secrets\.R2_SECRET_ACCESS_KEY \}\}/);
  assert.match(workflow, /MEDIA_OFFSITE_BACKUP_MAX_BYTES: "8000000000"/);
  assert.doesNotMatch(workflow, /^\s{2}(?:push|pull_request):/m);
  assert.match(workflow, /feat\/batch-232-independent-media-backup/);
  assert.match(workflow, /refs\/heads\/main/);
});


test("persists a verified write-ahead journal offsite before the first destination mutation", async () => {
  const source = storage({ provider: "neon-object-storage", bucket: "executive-visuals-media", endpoint: "https://neon.test", objects: new Map([[path, { bytes, contentType: "video/mp4" }]]) });
  const backup = storage({ provider: "cloudflare-r2", bucket: "executive-visuals-backups", endpoint: "https://r2.test" });
  const recoveryPointId = randomUUID();
  const backupReceipt = await runMediaOffsiteBackup({ sourceStorage: source, destinationStorage: backup, backupId: randomUUID(), recoveryPointId, now: clock });
  const manifest = await readMediaBackupManifest({ backupStorage: backup, manifestPath: backupReceipt.manifestPath, expectedSha256: backupReceipt.manifestSha256 });
  const destination = storage({ provider: "neon-object-storage", bucket: "executive-visuals-media", endpoint: "https://neon.test" });
  const recoveryPointId = randomUUID();
  const restoreId = randomUUID();
  const expectedJournalPath = restoreId + "/" + manifest.backupId + "/restore-journal.json";
  const upload = destination.uploadFile.bind(destination);
  let journalObservedBeforeWrite = false;
  destination.uploadFile = async (...args) => {
    const stored = backup.objects.get(expectedJournalPath);
    assert.ok(stored, "durable journal must exist before destination upload");
    const journal = JSON.parse(stored.bytes.toString("utf8"));
    assert.equal(journal.status, "publishing");
    assert.equal(journal.recoveryPointId, recoveryPointId);
    assert.equal(journal.entries[0].state, "write_intent");
    journalObservedBeforeWrite = true;
    return upload(...args);
  };
  const receipt = await runMediaOffsiteRestore({ backupStorage: backup, destinationStorage: destination, manifest, restoreId, now: clock,
    manifestSha256: backupReceipt.manifestSha256, expectedRecoveryPointId: recoveryPointId });
  assert.equal(journalObservedBeforeWrite, true);
  assert.equal(receipt.journalPath, expectedJournalPath);
  assert.match(receipt.journalSha256, /^[a-f0-9]{64}$/);
  assert.equal(backup.objects.has(expectedJournalPath), true);
  assert.equal(receipt.status, "verified");
});

test("recovers an interrupted new-object restore by removing only the exact attempted bytes", async () => {
  const restoreId = randomUUID();
  const backupId = randomUUID();
  const journalPath = restoreId + "/" + backupId + "/restore-journal.json";
  const manifestSha256 = "a".repeat(64);
  const destination = storage({ provider: "neon-object-storage", bucket: "executive-visuals-media", endpoint: "https://neon.test",
    objects: new Map([[path, { bytes, contentType: "video/mp4" }]]) });
  const backup = storage({ provider: "cloudflare-r2", bucket: "executive-visuals-backups", endpoint: "https://r2.test" });
  const journal = { schemaVersion: 1, type: "executive-visuals-media-restore-journal", restoreId, backupId,
    manifestSha256, backup: { provider: "cloudflare-r2", bucket: "executive-visuals-backups" },
    destination: { provider: "neon-object-storage", bucket: "executive-visuals-media" },
    status: "publishing", createdAt: clock().toISOString(), updatedAt: clock().toISOString(),
    entries: [{ index: 0, sourcePath: path, backupPath: "backup", size: bytes.length, sha256,
      contentType: "video/mp4", originalExists: false, state: "write_intent" }] };
  const journalBytes = Buffer.from(JSON.stringify(journal));
  const journalSha256 = createHash("sha256").update(journalBytes).digest("hex");
  await backup.upload(journalPath, journalBytes, "application/json");
  const receipt = await recoverInterruptedMediaOffsiteRestore({ journalStorage: backup, destinationStorage: destination,
    journalPath, expectedManifestSha256: manifestSha256, now: clock });
  assert.equal(receipt.status, "recovered_rollback");
  assert.equal(receipt.recoveredEntryCount, 1);
  assert.equal(destination.objects.has(path), false);
});

test("refuses interrupted recovery when the journal belongs to a different coordinated recovery point", async () => {
  const restoreId = randomUUID();
  const backupId = randomUUID();
  const recoveryPointId = randomUUID();
  const wrongRecoveryPointId = randomUUID();
  const journalPath = restoreId + "/" + backupId + "/restore-journal.json";
  const manifestSha256 = "d".repeat(64);
  const destination = storage({ provider: "neon-object-storage", bucket: "executive-visuals-media", endpoint: "https://neon.test",
    objects: new Map([[path, { bytes, contentType: "video/mp4" }]]) });
  const backup = storage({ provider: "cloudflare-r2", bucket: "executive-visuals-backups", endpoint: "https://r2.test" });
  const journal = { schemaVersion: 1, type: "executive-visuals-media-restore-journal", restoreId, backupId,
    recoveryPointId, manifestSha256, backup: { provider: "cloudflare-r2", bucket: "executive-visuals-backups" },
    destination: { provider: "neon-object-storage", bucket: "executive-visuals-media" },
    status: "publishing", createdAt: clock().toISOString(), updatedAt: clock().toISOString(),
    entries: [{ index: 0, sourcePath: path, backupPath: "backup", size: bytes.length, sha256,
      contentType: "video/mp4", originalExists: false, state: "write_intent" }] };
  const journalBytes = Buffer.from(JSON.stringify(journal));
  const journalSha256 = createHash("sha256").update(journalBytes).digest("hex");
  await backup.upload(journalPath, journalBytes, "application/json");
  let writes = 0;
  const upload = destination.uploadFile.bind(destination);
  destination.uploadFile = async (...args) => { writes += 1; return upload(...args); };
  await assert.rejects(recoverInterruptedMediaOffsiteRestore({ journalStorage: backup, destinationStorage: destination,
    journalPath, expectedJournalSha256: journalSha256, expectedManifestSha256: manifestSha256,
    expectedRecoveryPointId: wrongRecoveryPointId, now: clock }),
    error => error.code === "MEDIA_RECOVERY_POINT_ID_MISMATCH");
  assert.equal(writes, 0);
  assert.deepEqual(destination.objects.get(path).bytes, bytes);
});

test("recovers an interrupted approved overwrite from the independently stored original snapshot", async () => {
  const restoreId = randomUUID();
  const backupId = randomUUID();
  const journalPath = restoreId + "/" + backupId + "/restore-journal.json";
  const snapshotPath = restoreId + "/" + backupId + "/original-00000000-" + sha256 + ".blob";
  const manifestSha256 = "b".repeat(64);
  const original = Buffer.from("original staging bytes");
  const originalSha256 = createHash("sha256").update(original).digest("hex");
  const destination = storage({ provider: "neon-object-storage", bucket: "executive-visuals-media", endpoint: "https://neon.test",
    objects: new Map([[path, { bytes, contentType: "video/mp4" }]]) });
  const backup = storage({ provider: "cloudflare-r2", bucket: "executive-visuals-backups", endpoint: "https://r2.test" });
  await backup.upload(snapshotPath, original, "video/mp4");
  const journal = { schemaVersion: 1, type: "executive-visuals-media-restore-journal", restoreId, backupId,
    manifestSha256, backup: { provider: "cloudflare-r2", bucket: "executive-visuals-backups" },
    destination: { provider: "neon-object-storage", bucket: "executive-visuals-media" },
    status: "publishing", createdAt: clock().toISOString(), updatedAt: clock().toISOString(),
    entries: [{ index: 0, sourcePath: path, backupPath: "backup", size: bytes.length, sha256,
      contentType: "video/mp4", originalExists: true, originalSnapshotPath: snapshotPath,
      originalSize: original.length, originalSha256, originalContentType: "video/mp4",
      originalEtag: "original-etag", state: "write_intent" }] };
  const journalBytes = Buffer.from(JSON.stringify(journal));
  const journalSha256 = createHash("sha256").update(journalBytes).digest("hex");
  await backup.upload(journalPath, journalBytes, "application/json");
  const receipt = await recoverInterruptedMediaOffsiteRestore({ journalStorage: backup, destinationStorage: destination,
    journalPath, expectedJournalSha256: journalSha256, expectedManifestSha256: manifestSha256, now: clock });
  assert.equal(receipt.status, "recovered_rollback");
  assert.deepEqual(destination.objects.get(path).bytes, original);
});

test("refuses interrupted-restore recovery when destination bytes match neither attempted nor original content", async () => {
  const restoreId = randomUUID();
  const backupId = randomUUID();
  const journalPath = restoreId + "/" + backupId + "/restore-journal.json";
  const manifestSha256 = "c".repeat(64);
  const unexpected = Buffer.from("concurrent operator update");
  const destination = storage({ provider: "neon-object-storage", bucket: "executive-visuals-media", endpoint: "https://neon.test",
    objects: new Map([[path, { bytes: unexpected, contentType: "video/mp4" }]]) });
  const backup = storage({ provider: "cloudflare-r2", bucket: "executive-visuals-backups", endpoint: "https://r2.test" });
  const journal = { schemaVersion: 1, type: "executive-visuals-media-restore-journal", restoreId, backupId,
    manifestSha256, backup: { provider: "cloudflare-r2", bucket: "executive-visuals-backups" },
    destination: { provider: "neon-object-storage", bucket: "executive-visuals-media" },
    status: "publishing", createdAt: clock().toISOString(), updatedAt: clock().toISOString(),
    entries: [{ index: 0, sourcePath: path, backupPath: "backup", size: bytes.length, sha256,
      contentType: "video/mp4", originalExists: false, state: "write_intent" }] };
  const journalBytes = Buffer.from(JSON.stringify(journal));
  const journalSha256 = createHash("sha256").update(journalBytes).digest("hex");
  await backup.upload(journalPath, journalBytes, "application/json");
  await assert.rejects(recoverInterruptedMediaOffsiteRestore({ journalStorage: backup, destinationStorage: destination,
    journalPath, expectedJournalSha256: journalSha256, expectedManifestSha256: manifestSha256, now: clock }),
    error => error.code === "MEDIA_RESTORE_RECOVERY_TARGET_CONFLICT");
  assert.deepEqual(destination.objects.get(path).bytes, unexpected);
});

test("restore workflow requires explicit confirmation and defaults to no overwrites", async () => {
  const workflow = await readFile(new URL("../../.github/workflows/neon-staging-media-offsite-restore.yml", import.meta.url), "utf8");
  assert.match(workflow, /confirm_restore_to_staging:/);
  assert.match(workflow, /allow_overwrite_existing_staging_media:/);
  assert.match(workflow, /confirm_backup_bucket_is_private:/);
  assert.match(workflow, /default: false/);
  assert.match(workflow, /MEDIA_OFFSITE_RESTORE_ALLOW_OVERWRITE:/);
  assert.match(workflow, /MEDIA_OFFSITE_RESTORE_OVERWRITE_CONFIRMATION:/);
  assert.match(workflow, /expected_recovery_point_id:/);
  assert.match(workflow, /MEDIA_OFFSITE_EXPECTED_RECOVERY_POINT_ID:/);
  assert.match(workflow, /feat\/batch-237-coordinated-recovery-point-identity/);
  assert.match(workflow, /environment:\s*\n\s+name: staging/);
  assert.doesNotMatch(workflow, /^\s{2}(?:push|pull_request):/m);
  assert.match(workflow, /feat\/batch-232-independent-media-backup/);
  assert.match(workflow, /feat\/batch-235-transactional-media-restore/);
  assert.match(workflow, /refs\/heads\/main/);
});


test("backup workflow is manual, staging-protected and supports optional coordinated recovery-point identity", async () => {
  const workflow = await readFile(new URL("../../.github/workflows/neon-staging-media-offsite-backup.yml", import.meta.url), "utf8");
  assert.match(workflow, /workflow_dispatch:/);
  assert.match(workflow, /recovery_point_id:/);
  assert.match(workflow, /MEDIA_OFFSITE_RECOVERY_POINT_ID:/);
  assert.match(workflow, /environment:\s*\n\s+name: staging/);
  assert.doesNotMatch(workflow, /^\s{2}(?:push|pull_request|schedule):/m);
  assert.match(workflow, /feat\/batch-237-coordinated-recovery-point-identity/);
});

test("live backup runner requires exact staging source, dedicated private R2 bucket and explicit confirmation", () => {
  const env = {
    NEON_STORAGE_ENDPOINT: "https://br-rapid-cherry-bemy096c.storage.c-9.us-east-2.aws.neon.tech",
    NEON_STORAGE_REGION: "us-east-2",
    NEON_STORAGE_ACCESS_KEY_ID: "nak_live_123456789",
    NEON_STORAGE_SECRET_ACCESS_KEY: "nsk_live_123456789",
    NEON_STORAGE_BUCKET: "executive-visuals-media",
    R2_ACCOUNT_ID: "0123456789abcdef0123456789abcdef",
    R2_ACCESS_KEY_ID: "0123456789abcdef",
    R2_SECRET_ACCESS_KEY: "s".repeat(40),
    R2_BACKUP_BUCKET: "executive-visuals-backups",
    R2_BACKUP_BUCKET_PRIVACY_CONFIRMATION: "PRIVATE_BUCKET_VERIFIED_IN_CLOUDFLARE_DASHBOARD",
    MEDIA_OFFSITE_BACKUP_ENABLED: "true",
    MEDIA_OFFSITE_BACKUP_CONFIRMATION: "COPY_STAGING_MEDIA_TO_INDEPENDENT_PRIVATE_R2_BUCKET"
  };
  assert.equal(validateMediaBackupEnvironment(env), true);
  assert.throws(() => validateMediaBackupEnvironment({ ...env, MEDIA_OFFSITE_BACKUP_ENABLED: "false" }), /explicit staging copy confirmation/);
  assert.throws(() => validateMediaBackupEnvironment({ ...env, R2_BACKUP_BUCKET: "executive-visuals-media" }), /bucket identities/);
  assert.throws(() => validateMediaBackupEnvironment({ ...env, R2_BACKUP_BUCKET_PRIVACY_CONFIRMATION: "" }), /Missing required media backup settings/);
  assert.throws(() => validateMediaBackupEnvironment({ ...env, NEON_STORAGE_ENDPOINT: "https://br-mute-thunder-befc5kjf.storage.c-9.us-east-2.aws.neon.tech" }), /exact approved isolated staging branch/);
  assert.throws(() => validateMediaBackupEnvironment({ ...env, MEDIA_OFFSITE_RECOVERY_POINT_ID: "not-a-uuid" }), /recovery point ID must be a UUID/);
  assert.equal(validateMediaBackupEnvironment({ ...env, MEDIA_OFFSITE_RECOVERY_POINT_ID: randomUUID() }), true);
});

test("restore runner writes a sanitized failure receipt when the restore fails", async () => {
  const script = await readFile(new URL("../../scripts/restore-neon-media-offsite-backup.mjs", import.meta.url), "utf8");
  assert.match(script, /main\(\)\.catch\(async error =>/);
  assert.match(script, /error\?\.restoreReport/);
  assert.match(script, /MEDIA_OFFSITE_RESTORE_RECEIPT_WRITE_FAILED/);
  assert.match(script, /flag: "wx"/);
});



test("blocks restore writes when offsite journal reserve exceeds the configured storage ceiling", async () => {
  const source = storage({ provider: "neon-object-storage", bucket: "executive-visuals-media", endpoint: "https://neon.test",
    objects: new Map([[path, { bytes, contentType: "video/mp4" }]]) });
  const backup = storage({ provider: "cloudflare-r2", bucket: "executive-visuals-backups", endpoint: "https://r2.test" });
  const receipt = await runMediaOffsiteBackup({ sourceStorage: source, destinationStorage: backup, backupId: randomUUID(), now: clock });
  const manifest = await readMediaBackupManifest({ backupStorage: backup, manifestPath: receipt.manifestPath, expectedSha256: receipt.manifestSha256 });
  source.objects.clear();
  let writes = 0;
  const upload = source.uploadFile.bind(source);
  source.uploadFile = async (...args) => { writes += 1; return upload(...args); };
  await assert.rejects(runMediaOffsiteRestore({ backupStorage: backup, destinationStorage: source, manifest,
    maxJournalBucketBytes: 64 * 1024 * 1024, now: clock }),
    error => error.code === "MEDIA_RESTORE_JOURNAL_BUDGET_EXCEEDED");
  assert.equal(writes, 0);
  assert.equal(source.objects.size, 0);
});

test("interrupted recovery workflow carries an optional coordinated recovery-point UUID", async () => {
  const workflow = await readFile(new URL("../../.github/workflows/recover-neon-staging-media-offsite-restore.yml", import.meta.url), "utf8");
  assert.match(workflow, /expected_recovery_point_id:/);
  assert.match(workflow, /MEDIA_OFFSITE_EXPECTED_RECOVERY_POINT_ID:/);
  assert.match(workflow, /environment:\s*\n\s+name: staging/);
  assert.doesNotMatch(workflow, /^\s{2}(?:push|pull_request):/m);
});

test("interrupted restore recovery requires the exact private staging and offsite journal receipts", () => {
  const env = {
    NEON_STORAGE_ENDPOINT: "https://br-rapid-cherry-bemy096c.storage.hidden-boat-85273783.us-east-2.aws.neon.tech", NEON_STORAGE_REGION: "us-east-2",
    NEON_STORAGE_ACCESS_KEY_ID: "nak_live_abcdefgh", NEON_STORAGE_SECRET_ACCESS_KEY: "nsk_live_abcdefgh",
    NEON_STORAGE_BUCKET: "executive-visuals-media", R2_ACCOUNT_ID: "a".repeat(32),
    R2_ACCESS_KEY_ID: "r".repeat(20), R2_SECRET_ACCESS_KEY: "r".repeat(40),
    R2_BACKUP_BUCKET: "executive-visuals-backups",
    R2_BACKUP_BUCKET_PRIVACY_CONFIRMATION: "PRIVATE_BUCKET_VERIFIED_IN_CLOUDFLARE_DASHBOARD",
    MEDIA_OFFSITE_RESTORE_ID: randomUUID(),
    MEDIA_OFFSITE_BACKUP_MANIFEST_PATH: (() => { const id = randomUUID(); return id + "/" + id + "/manifest.json"; })(),
    MEDIA_OFFSITE_RESTORE_JOURNAL_SHA256: "a".repeat(64),
    MEDIA_OFFSITE_BACKUP_MANIFEST_SHA256: "b".repeat(64),
    MEDIA_OFFSITE_RESTORE_RECOVERY_ENABLED: "true",
    MEDIA_OFFSITE_RESTORE_RECOVERY_CONFIRMATION: "RECOVER_INTERRUPTED_RESTORE_IN_ISOLATED_STAGING"
  };
  assert.equal(validateMediaRestoreRecoveryEnvironment(env), true);
  assert.equal(validateMediaRestoreRecoveryEnvironment({ ...env, MEDIA_OFFSITE_RESTORE_JOURNAL_SHA256: "" }), true);
  assert.equal(validateMediaRestoreRecoveryEnvironment({ ...env, MEDIA_OFFSITE_EXPECTED_RECOVERY_POINT_ID: randomUUID() }), true);
  assert.throws(() => validateMediaRestoreRecoveryEnvironment({ ...env, MEDIA_OFFSITE_EXPECTED_RECOVERY_POINT_ID: "bad" }), /Expected coordinated recovery point ID must be a UUID/);
  assert.throws(() => validateMediaRestoreRecoveryEnvironment({ ...env, MEDIA_OFFSITE_RESTORE_RECOVERY_ENABLED: "false" }),
    /explicit isolated staging confirmation/);
  assert.throws(() => validateMediaRestoreRecoveryEnvironment({ ...env, MEDIA_OFFSITE_RESTORE_JOURNAL_SHA256: "bad" }),
    /backup identity or integrity receipt is invalid/);
  assert.throws(() => validateMediaRestoreRecoveryEnvironment({ ...env, R2_BACKUP_BUCKET: "another-bucket" }),
    /backup identity or integrity receipt is invalid/);
});
test("live restore runner requires a pinned manifest and independent overwrite confirmation", () => {
  const env = {
    NEON_STORAGE_ENDPOINT: "https://br-rapid-cherry-bemy096c.storage.c-9.us-east-2.aws.neon.tech",
    NEON_STORAGE_REGION: "us-east-2",
    NEON_STORAGE_ACCESS_KEY_ID: "nak_live_123456789",
    NEON_STORAGE_SECRET_ACCESS_KEY: "nsk_live_123456789",
    NEON_STORAGE_BUCKET: "executive-visuals-media",
    R2_ACCOUNT_ID: "0123456789abcdef0123456789abcdef",
    R2_ACCESS_KEY_ID: "0123456789abcdef",
    R2_SECRET_ACCESS_KEY: "s".repeat(40),
    R2_BACKUP_BUCKET: "executive-visuals-backups",
    R2_BACKUP_BUCKET_PRIVACY_CONFIRMATION: "PRIVATE_BUCKET_VERIFIED_IN_CLOUDFLARE_DASHBOARD",
    MEDIA_OFFSITE_BACKUP_MANIFEST_PATH: (() => { const id = randomUUID(); return id + "/" + id + "/manifest.json"; })(),
    MEDIA_OFFSITE_BACKUP_MANIFEST_SHA256: "a".repeat(64),
    MEDIA_OFFSITE_RESTORE_ID: randomUUID(),
    MEDIA_OFFSITE_RESTORE_ENABLED: "true",
    MEDIA_OFFSITE_RESTORE_CONFIRMATION: "RESTORE_VERIFIED_MEDIA_TO_ISOLATED_STAGING_BUCKET",
    MEDIA_OFFSITE_RESTORE_ALLOW_OVERWRITE: "false"
  };
  assert.equal(validateMediaRestoreEnvironment(env), true);
  assert.throws(() => validateMediaRestoreEnvironment({ ...env, MEDIA_OFFSITE_RESTORE_ENABLED: "false" }), /explicit isolated staging restore confirmation/);
  assert.throws(() => validateMediaRestoreEnvironment({
    ...env, MEDIA_OFFSITE_RESTORE_ALLOW_OVERWRITE: "true"
  }), /separate explicit confirmation/);
  assert.throws(() => validateMediaRestoreEnvironment({ ...env, MEDIA_OFFSITE_EXPECTED_RECOVERY_POINT_ID: "not-a-uuid" }), /Expected coordinated recovery point ID must be a UUID/);
  assert.equal(validateMediaRestoreEnvironment({ ...env, MEDIA_OFFSITE_EXPECTED_RECOVERY_POINT_ID: randomUUID() }), true);
  assert.equal(validateMediaRestoreEnvironment({
    ...env,
    MEDIA_OFFSITE_RESTORE_ALLOW_OVERWRITE: "true",
    MEDIA_OFFSITE_RESTORE_OVERWRITE_CONFIRMATION: "OVERWRITE_EXISTING_STAGING_MEDIA_WITH_VERIFIED_BACKUP"
  }), true);
});
