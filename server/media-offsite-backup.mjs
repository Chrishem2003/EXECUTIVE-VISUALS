import { createHash, randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const SHA256 = /^[a-f0-9]{64}$/i;
const MAX_OBJECTS = 10000;
const MAX_TOTAL_BYTES = 10 * 1024 * 1024 * 1024;
const MAX_OBJECT_BYTES = 1024 * 1024 * 1024;

function validateObjectPath(value) {
  if (typeof value !== "string" || value.length > 1024 || value.startsWith("/") || value.includes("\\")) {
    throw new Error("Media backup object path is invalid.");
  }
  const parts = value.split("/");
  if (parts.length < 2 || parts.length > 12 || !UUID.test(parts[0]) ||
      parts.some(part => !part || part === "." || part === ".." || !/^[A-Za-z0-9._-]{1,180}$/.test(part))) {
    throw new Error("Media backup object path must be UUID-scoped and contain safe path segments.");
  }
  return value;
}

function validateAdapter(adapter, methods, label) {
  if (!adapter || typeof adapter.checkReadiness !== "function") throw new Error(label + " storage adapter is required.");
  for (const method of methods) {
    if (typeof adapter[method] !== "function") throw new Error(label + " storage adapter must implement " + method + "().");
  }
}

export function validateMediaBackupManifest(manifest) {
  if (!manifest || manifest.schemaVersion !== 1 || manifest.backupType !== "executive-visuals-media-offsite" ||
      !UUID.test(String(manifest.backupId || "")) || !Array.isArray(manifest.objects) ||
      manifest.objects.length > MAX_OBJECTS || !manifest.source?.provider || !manifest.destination?.provider) {
    throw new Error("Media backup manifest schema is invalid.");
  }
  let totalBytes = 0;
  const seenSource = new Set();
  const seenDestination = new Set();
  for (const item of manifest.objects) {
    validateObjectPath(item.sourcePath);
    validateObjectPath(item.backupPath);
    const sourceParts = item.sourcePath.split("/");
    const expectedBackupPath = sourceParts[0] + "/" + sourceParts[1] + "/" + item.sha256 + "/" + sourceParts.slice(2).join("/");
    if (sourceParts.length < 3 || item.backupPath !== expectedBackupPath) {
      throw new Error("Media backup manifest contains an invalid content-addressed object path.");
    }
    if (seenSource.has(item.sourcePath) || seenDestination.has(item.backupPath) ||
        !Number.isSafeInteger(item.size) || item.size < 1 || item.size > MAX_OBJECT_BYTES ||
        !SHA256.test(String(item.sha256 || "")) ||
        typeof item.sourceEtag !== "string" || item.sourceEtag.length < 1 || item.sourceEtag.length > 256 ||
        typeof item.contentType !== "string" || item.contentType.length > 128) {
      throw new Error("Media backup manifest contains an invalid or duplicate object receipt.");
    }
    seenSource.add(item.sourcePath);
    seenDestination.add(item.backupPath);
    totalBytes += item.size;
    if (!Number.isSafeInteger(totalBytes) || totalBytes > MAX_TOTAL_BYTES) {
      throw new Error("Media backup manifest exceeds the supported total size.");
    }
  }
  if (!Number.isFinite(Date.parse(manifest.createdAt)) || !Number.isFinite(Date.parse(manifest.completedAt)) ||
      Date.parse(manifest.completedAt) < Date.parse(manifest.createdAt)) {
    throw new Error("Media backup manifest timestamps are invalid.");
  }
  if (!Number.isSafeInteger(manifest.destinationBytesBefore) || manifest.destinationBytesBefore < 0 ||
      !Number.isSafeInteger(manifest.storedBytesAdded) || manifest.storedBytesAdded < 0 ||
      manifest.storedBytesAdded > totalBytes) {
    throw new Error("Media backup manifest storage budget totals are invalid.");
  }
  if (manifest.objectCount !== manifest.objects.length || manifest.totalBytes !== totalBytes) {
    throw new Error("Media backup manifest totals do not match its object receipts.");
  }
  return manifest;
}

function errorCode(error, prefix) {
  return typeof error?.code === "string" && /^[A-Z0-9_]{1,100}$/.test(error.code)
    ? error.code : prefix + "_FAILED";
}

export async function runMediaOffsiteBackup({
  sourceStorage,
  destinationStorage,
  backupId = randomUUID(),
  now = () => new Date(),
  maxObjects = MAX_OBJECTS,
  maxTotalBytes = MAX_TOTAL_BYTES,
  signal = null
} = {}) {
  if (!UUID.test(String(backupId))) throw new Error("Media backup ID must be a UUID.");
  if (!Number.isInteger(maxObjects) || maxObjects < 1 || maxObjects > MAX_OBJECTS ||
      !Number.isSafeInteger(maxTotalBytes) || maxTotalBytes < 1 || maxTotalBytes > MAX_TOTAL_BYTES) {
    throw new Error("Media backup safety limits are invalid.");
  }
  validateAdapter(sourceStorage, ["listObjects", "headObject", "downloadFile"], "Source");
  validateAdapter(destinationStorage, ["listObjects", "headObject", "uploadFile", "upload", "verifyObject", "remove"], "Destination");
  const startedAt = now();
  if (!(startedAt instanceof Date) || !Number.isFinite(startedAt.getTime())) throw new Error("Media backup clock is invalid.");
  const tempDir = await mkdtemp(join(tmpdir(), "ev-media-backup-"));
  const uploaded = [];
  let manifestPath = null;
  let primaryError = null;
  let cleanupErrors = [];
  let manifest = null;
  try {
    const [sourceReady, destinationReady] = await Promise.all([
      sourceStorage.checkReadiness(), destinationStorage.checkReadiness()
    ]);
    if (sourceReady?.ready !== true || sourceReady?.storage !== "private" ||
        destinationReady?.ready !== true || destinationReady?.storage !== "private") {
      throw new Error("Both source and destination must confirm private storage readiness.");
    }
    if (sourceReady.provider === destinationReady.provider) {
      throw Object.assign(new Error("Offsite backup source and destination must be different storage providers."), { code: "MEDIA_BACKUP_PROVIDER_NOT_INDEPENDENT" });
    }
    const destinationInventory = await destinationStorage.listObjects({ maxObjects: 100000, signal });
    if (!Array.isArray(destinationInventory) || destinationInventory.length > 100000) throw new Error("Destination storage inventory is invalid or exceeds the object limit.");
    let destinationBytesBefore = 0;
    for (const existing of destinationInventory) {
      if (!Number.isSafeInteger(existing?.size) || existing.size < 1) throw new Error("Destination inventory contains an invalid object size.");
      destinationBytesBefore += existing.size;
      if (!Number.isSafeInteger(destinationBytesBefore) || destinationBytesBefore > maxTotalBytes) {
        throw Object.assign(new Error("Existing backup bucket usage already exceeds the configured storage budget."), { code: "MEDIA_BACKUP_DESTINATION_BUDGET_EXCEEDED" });
      }
    }
    const inventory = await sourceStorage.listObjects({ maxObjects, signal });
    if (!Array.isArray(inventory) || inventory.length > maxObjects) throw new Error("Source storage inventory is invalid or exceeds the object limit.");
    const seen = new Set();
    let totalBytes = 0;
    let storedBytesAdded = 0;
    const receipts = [];
    for (let index = 0; index < inventory.length; index += 1) {
      if (signal?.aborted) throw Object.assign(new Error("Media backup was cancelled."), { code: "MEDIA_BACKUP_ABORTED" });
      const item = inventory[index];
      const sourcePath = validateObjectPath(item?.path);
      if (sourcePath.split("/").length < 3 || sourcePath.split("/").length > 11) throw new Error("Source object path depth is unsupported for content-addressed backup storage.");
      if (seen.has(sourcePath)) throw Object.assign(new Error("Source storage returned a duplicate object path."), { code: "MEDIA_BACKUP_DUPLICATE_SOURCE_OBJECT" });
      seen.add(sourcePath);
      if (!Number.isSafeInteger(item.size) || item.size < 1 || item.size > MAX_OBJECT_BYTES) {
        throw new Error("Source inventory contains an empty or oversized object.");
      }
      totalBytes += item.size;
      if (!Number.isSafeInteger(totalBytes) || totalBytes > maxTotalBytes) {
        throw Object.assign(new Error("Media backup exceeded its configured total byte limit."), { code: "MEDIA_BACKUP_SIZE_LIMIT" });
      }
      if (typeof item.etag !== "string" || !item.etag) throw new Error("Source inventory omitted the object ETag required for a consistent backup snapshot.");
      const before = await sourceStorage.headObject(sourcePath);
      if (before?.exists !== true || before.size !== item.size || before.etag !== item.etag) {
        throw Object.assign(new Error("Source object changed after inventory or its current version could not be verified."), { code: "MEDIA_BACKUP_SOURCE_VERSION_CHANGED" });
      }
      const localPath = join(tempDir, String(index).padStart(8, "0") + ".blob");
      const downloaded = await sourceStorage.downloadFile(sourcePath, localPath, { signal });
      const after = await sourceStorage.headObject(sourcePath);
      if (after?.exists !== true || after.size !== item.size || after.etag !== before.etag) {
        throw Object.assign(new Error("Source object changed while its backup bytes were being read."), { code: "MEDIA_BACKUP_SOURCE_VERSION_CHANGED" });
      }
      if (downloaded.size !== item.size || !SHA256.test(String(downloaded.sha256 || "")) ||
          typeof downloaded.contentType !== "string" || downloaded.contentType.length > 128) {
        throw new Error("Source download receipt does not match the inventory.");
      }
      const sourceParts = sourcePath.split("/");
      const backupPath = sourceParts[0] + "/" + sourceParts[1] + "/" + downloaded.sha256 + "/" + sourceParts.slice(2).join("/");
      const existingBackup = await destinationStorage.headObject(backupPath);
      if (existingBackup?.exists === true) {
        const verified = await destinationStorage.verifyObject(backupPath, {
          expectedSize: downloaded.size, expectedSha256: downloaded.sha256,
          contentType: downloaded.contentType, signal
        });
        if (verified.size !== downloaded.size || verified.sha256 !== downloaded.sha256) {
          throw new Error("Existing content-addressed backup object failed checksum verification.");
        }
      } else if (existingBackup?.exists === false) {
        if (destinationBytesBefore + storedBytesAdded + downloaded.size > maxTotalBytes) {
          throw Object.assign(new Error("New media backup data would exceed the dedicated R2 bucket storage budget."), { code: "MEDIA_BACKUP_DESTINATION_BUDGET_EXCEEDED" });
        }
        uploaded.push(backupPath);
        const uploadedReceipt = await destinationStorage.uploadFile(backupPath, localPath, downloaded.contentType, { signal });
        if (uploadedReceipt.size !== downloaded.size || uploadedReceipt.sha256 !== downloaded.sha256) {
          throw new Error("Offsite backup upload receipt does not match the source checksum.");
        }
        const verified = await destinationStorage.verifyObject(backupPath, {
          expectedSize: downloaded.size, expectedSha256: downloaded.sha256,
          contentType: downloaded.contentType, signal
        });
        if (verified.size !== downloaded.size || verified.sha256 !== downloaded.sha256) {
          throw new Error("Offsite backup read-back verification failed.");
        }
        storedBytesAdded += downloaded.size;
      } else {
        throw new Error("Destination object existence could not be determined safely.");
      }
      receipts.push({
        sourcePath, backupPath, sourceEtag: item.etag, size: downloaded.size,
        sha256: downloaded.sha256, contentType: downloaded.contentType
      });
    }
    const completedAt = now();
    manifest = validateMediaBackupManifest({
      schemaVersion: 1,
      backupType: "executive-visuals-media-offsite",
      backupId,
      createdAt: startedAt.toISOString(),
      completedAt: completedAt.toISOString(),
      source: { provider: sourceReady.provider, bucket: sourceReady.bucket },
      destination: { provider: destinationReady.provider, bucket: destinationReady.bucket },
      objectCount: receipts.length,
      totalBytes,
      destinationBytesBefore,
      storedBytesAdded,
      checksumAlgorithm: "SHA-256",
      verification: "destination-readback",
      objects: receipts
    });
    const bytes = Buffer.from(JSON.stringify(manifest, null, 2) + "\n");
    const manifestSha256 = createHash("sha256").update(bytes).digest("hex");
    manifestPath = backupId + "/" + backupId + "/manifest.json";
    if (destinationBytesBefore + storedBytesAdded + bytes.byteLength > maxTotalBytes) {
      throw Object.assign(new Error("Backup manifest would exceed the dedicated R2 bucket storage budget."), { code: "MEDIA_BACKUP_DESTINATION_BUDGET_EXCEEDED" });
    }
    uploaded.push(manifestPath);
    await destinationStorage.upload(manifestPath, bytes, "application/json");
    const verifiedManifest = await destinationStorage.verifyObject(manifestPath, {
      expectedSize: bytes.byteLength,
      expectedSha256: manifestSha256,
      contentType: "application/json",
      signal
    });
    if (verifiedManifest.sha256 !== manifestSha256) throw new Error("Offsite backup manifest verification failed.");
    return Object.freeze({
      status: "verified",
      backupId,
      manifestPath,
      manifestSha256,
      objectCount: receipts.length,
      totalBytes,
      storedBytesAdded,
      destinationBytesBefore,
      destinationBytesAfter: destinationBytesBefore + storedBytesAdded + bytes.byteLength,
      source: manifest.source,
      destination: manifest.destination,
      createdAt: manifest.createdAt,
      completedAt: manifest.completedAt,
      verification: "destination-readback"
    });
  } catch (error) {
    primaryError = error;
    for (const path of [...uploaded].reverse()) {
      try {
        if (await destinationStorage.remove(path) !== true) throw new Error("Backup cleanup was not confirmed.");
      } catch (cleanupError) {
        cleanupErrors.push(errorCode(cleanupError, "MEDIA_BACKUP_CLEANUP"));
      }
    }
  } finally {
    await rm(tempDir, { recursive: true, force: true });
  }
  const failure = new Error(cleanupErrors.length
    ? "Media backup failed and one or more temporary backup objects could not be cleaned up."
    : "Media backup failed; source objects were not modified.");
  failure.code = errorCode(primaryError, "MEDIA_BACKUP");
  failure.cleanupErrors = cleanupErrors;
  throw failure;
}

export async function runMediaOffsiteRestore({
  backupStorage,
  destinationStorage,
  manifest,
  allowOverwrite = false,
  signal = null,
  now = () => new Date()
} = {}) {
  validateAdapter(backupStorage, ["downloadFile", "verifyObject"], "Backup");
  validateAdapter(destinationStorage, ["headObject", "downloadFile", "uploadFile", "verifyObject", "remove"], "Restore destination");
  if (typeof allowOverwrite !== "boolean") throw new Error("Media restore overwrite mode must be an explicit boolean.");
  validateMediaBackupManifest(manifest);
  if (backupStorage.bucket === destinationStorage.bucket &&
      backupStorage.endpoint === destinationStorage.endpoint) {
    throw new Error("Restore destination must be independent from the backup source.");
  }
  const startedAt = now();
  if (!(startedAt instanceof Date) || !Number.isFinite(startedAt.getTime())) throw new Error("Media restore clock is invalid.");
  const tempDir = await mkdtemp(join(tmpdir(), "ev-media-restore-"));
  const staged = [];
  const committed = [];
  const rollback = [];
  let skippedExisting = 0;
  let overwrittenExisting = 0;
  let primaryError = null;
  let rollbackFailed = false;
  const safeCode = error => typeof error?.code === "string" && /^[A-Z0-9_]{1,100}$/.test(error.code)
    ? error.code : "MEDIA_OFFSITE_RESTORE_FAILED";
  try {
    const backupReady = await backupStorage.checkReadiness();
    const destinationReady = await destinationStorage.checkReadiness();
    if (backupReady?.ready !== true || backupReady?.storage !== "private" ||
        destinationReady?.ready !== true || destinationReady?.storage !== "private") {
      throw new Error("Backup and restore destination must confirm private storage readiness.");
    }
    if (backupReady.provider !== manifest.destination.provider || backupReady.bucket !== manifest.destination.bucket ||
        destinationReady.provider !== manifest.source.provider || destinationReady.bucket !== manifest.source.bucket) {
      throw Object.assign(new Error("Restore provider and bucket identities do not match the signed-off backup manifest."), { code: "MEDIA_RESTORE_IDENTITY_MISMATCH" });
    }

    // Phase 1: download and verify every backup object before making any destination change.
    for (let index = 0; index < manifest.objects.length; index += 1) {
      if (signal?.aborted) throw Object.assign(new Error("Media restore was cancelled during preflight."), { code: "MEDIA_RESTORE_ABORTED" });
      const item = manifest.objects[index];
      const backupPath = join(tempDir, "backup-" + String(index).padStart(8, "0") + ".blob");
      const downloaded = await backupStorage.downloadFile(item.backupPath, backupPath, { signal });
      const backupBytes = await readFile(backupPath);
      const backupSha256 = createHash("sha256").update(backupBytes).digest("hex");
      if (downloaded.size !== item.size || downloaded.sha256 !== item.sha256 ||
          backupBytes.length !== item.size || backupSha256 !== item.sha256 ||
          downloaded.contentType !== item.contentType) {
        throw Object.assign(new Error("Offsite backup object failed checksum or metadata verification."), { code: "MEDIA_RESTORE_BACKUP_OBJECT_INVALID" });
      }
      const existing = await destinationStorage.headObject(item.sourcePath);
      const record = {
        sourcePath: item.sourcePath,
        backupPath,
        size: item.size,
        sha256: item.sha256,
        contentType: item.contentType,
        originalExists: existing?.exists === true,
        originalPath: null,
        originalSize: null,
        originalSha256: null,
        originalContentType: null,
        originalEtag: null,
        action: "write"
      };
      if (record.originalExists) {
        try {
          const existingVerified = await destinationStorage.verifyObject(item.sourcePath, {
            expectedSize: item.size, expectedSha256: item.sha256, contentType: item.contentType, signal
          });
          if (existingVerified.size !== item.size) throw Object.assign(new Error("Existing destination size differs from the backup."), { code: "MEDIA_RESTORE_TARGET_SIZE_MISMATCH" });
          if (existingVerified.sha256 !== item.sha256) throw Object.assign(new Error("Existing destination checksum differs from the backup."), { code: "MEDIA_RESTORE_TARGET_SHA256_MISMATCH" });
          if (existingVerified.contentType !== item.contentType) throw Object.assign(new Error("Existing destination media type differs from the backup."), { code: "MEDIA_RESTORE_TARGET_MEDIA_TYPE_MISMATCH" });
          record.action = "skip";
          skippedExisting += 1;
          staged.push(record);
          continue;
        } catch (verificationError) {
          const mismatchCode = /(?:_SIZE_MISMATCH|_SHA256_MISMATCH|_MEDIA_TYPE_MISMATCH|^TEST_CHECKSUM_MISMATCH$)/.test(String(verificationError?.code || ""));
          if (!mismatchCode) throw verificationError;
          if (!allowOverwrite) {
            const conflict = new Error("Restore refused to overwrite an existing staging object that differs from the backup.");
            conflict.code = "MEDIA_RESTORE_TARGET_CONFLICT";
            throw conflict;
          }
        }
        if (typeof existing.etag !== "string" || !existing.etag || !Number.isSafeInteger(existing.size) || existing.size < 1) {
          throw Object.assign(new Error("Existing destination object lacks stable metadata required for a safe overwrite snapshot."), { code: "MEDIA_RESTORE_TARGET_METADATA_UNAVAILABLE" });
        }
        const originalPath = join(tempDir, "original-" + String(index).padStart(8, "0") + ".blob");
        const originalDownload = await destinationStorage.downloadFile(item.sourcePath, originalPath, { signal });
        const originalBytes = await readFile(originalPath);
        const originalSha256 = createHash("sha256").update(originalBytes).digest("hex");
        const afterSnapshot = await destinationStorage.headObject(item.sourcePath);
        if (afterSnapshot?.exists !== true || afterSnapshot.size !== existing.size ||
            afterSnapshot.etag !== existing.etag || originalDownload.size !== originalBytes.length ||
            originalDownload.sha256 !== originalSha256 ||
            (existing.contentType && originalDownload.contentType !== existing.contentType)) {
          throw Object.assign(new Error("Existing destination object changed while its rollback snapshot was being captured."), { code: "MEDIA_RESTORE_TARGET_CHANGED_DURING_PREFLIGHT" });
        }
        record.originalPath = originalPath;
        record.originalSize = originalBytes.length;
        record.originalSha256 = originalSha256;
        record.originalContentType = originalDownload.contentType;
        record.originalEtag = existing.etag;
      }
      staged.push(record);
    }

    // Phase 2: apply the fully preflighted plan. Every attempted write is journaled
    // before the network call so ambiguous upload outcomes are included in rollback.
    for (const record of staged) {
      if (record.action === "skip") continue;
      if (signal?.aborted) throw Object.assign(new Error("Media restore was cancelled during publication."), { code: "MEDIA_RESTORE_ABORTED" });
      const currentTarget = await destinationStorage.headObject(record.sourcePath);
      if (record.originalExists) {
        if (currentTarget?.exists !== true || currentTarget.size !== record.originalSize || currentTarget.etag !== record.originalEtag) {
          throw Object.assign(new Error("Destination object changed after restore preflight; publication was stopped."), { code: "MEDIA_RESTORE_TARGET_CHANGED_BEFORE_WRITE" });
        }
      } else if (currentTarget?.exists === true) {
        throw Object.assign(new Error("Destination object appeared after restore preflight; publication was stopped."), { code: "MEDIA_RESTORE_TARGET_CONFLICT" });
      }
      committed.push(record);
      await destinationStorage.uploadFile(record.sourcePath, record.backupPath, record.contentType, { signal });
      const verified = await destinationStorage.verifyObject(record.sourcePath, {
        expectedSize: record.size,
        expectedSha256: record.sha256,
        contentType: record.contentType,
        signal
      });
      if (verified.size !== record.size || verified.sha256 !== record.sha256 ||
          verified.contentType !== record.contentType) {
        throw Object.assign(new Error("Restored media object failed destination verification."), { code: "MEDIA_RESTORE_DESTINATION_VERIFY_FAILED" });
      }
      if (record.originalExists) overwrittenExisting += 1;
    }

    const completedAt = now();
    if (!(completedAt instanceof Date) || !Number.isFinite(completedAt.getTime()) || completedAt.getTime() < startedAt.getTime()) {
      throw new Error("Media restore completion clock is invalid.");
    }
    return Object.freeze({
      status: "verified",
      backupId: manifest.backupId,
      restoredObjectCount: committed.length,
      skippedExistingObjectCount: skippedExisting,
      overwrittenExistingObjectCount: overwrittenExisting,
      totalBytes: manifest.totalBytes,
      destination: { provider: destinationReady.provider, bucket: destinationReady.bucket },
      verification: "complete-backup-preflight-and-destination-sha256",
      rollback: { attempted: false, confirmed: null },
      startedAt: startedAt.toISOString(),
      completedAt: completedAt.toISOString(),
      elapsedSeconds: Number(((completedAt.getTime() - startedAt.getTime()) / 1000).toFixed(3))
    });
  } catch (error) {
    primaryError = error;
    // Reverse the applied prefix. Restore overwritten objects from their verified
    // snapshots; remove newly created objects and confirm absence.
    for (const record of [...committed].reverse()) {
      try {
        if (record.originalExists) {
          await destinationStorage.uploadFile(record.sourcePath, record.originalPath, record.originalContentType);
          const restored = await destinationStorage.verifyObject(record.sourcePath, {
            expectedSize: record.originalSize,
            expectedSha256: record.originalSha256,
            contentType: record.originalContentType
          });
          if (restored.size !== record.originalSize || restored.sha256 !== record.originalSha256 ||
              restored.contentType !== record.originalContentType) {
            throw new Error("Original destination object failed rollback verification.");
          }
        } else {
          await destinationStorage.remove(record.sourcePath);
          const afterRemoval = await destinationStorage.headObject(record.sourcePath);
          if (afterRemoval?.exists === true) throw new Error("New destination object remains after rollback removal.");
        }
        rollback.push({ restored: true });
      } catch (rollbackError) {
        rollbackFailed = true;
        rollback.push({ restored: false, errorCode: safeCode(rollbackError) });
      }
    }
  } finally {
    await rm(tempDir, { recursive: true, force: true });
  }

  if (primaryError) {
    const code = safeCode(primaryError);
    const error = new Error(
      rollbackFailed
        ? "Media restore failed and rollback could not be fully confirmed."
        : committed.length
          ? "Media restore failed; all attempted destination changes were rolled back and verified."
          : "Media restore failed during preflight before destination changes were made."
    );
    error.code = rollbackFailed ? "MEDIA_RESTORE_ROLLBACK_UNCONFIRMED" :
      committed.length ? "MEDIA_RESTORE_FAILED_ROLLED_BACK" : code;
    error.restoreReport = Object.freeze({
      status: rollbackFailed ? "rollback_unconfirmed" : committed.length ? "failed_rolled_back" : "preflight_failed_no_writes",
      backupId: manifest.backupId,
      attemptedWriteCount: committed.length,
      rollbackAttempted: committed.length > 0,
      rollbackConfirmed: committed.length > 0 ? !rollbackFailed : null,
      rollbackRestoredCount: rollback.filter(item => item.restored).length,
      rollbackFailedCount: rollback.filter(item => !item.restored).length,
      primaryErrorCode: code,
      rollback
    });
    throw error;
  }
}

export async function readMediaBackupManifest({ backupStorage, manifestPath, expectedSha256 } = {}) {
  validateAdapter(backupStorage, ["downloadFile"], "Backup");
  if (typeof manifestPath !== "string" || !SHA256.test(String(expectedSha256 || ""))) {
    throw new Error("Media backup manifest locator and SHA-256 are required.");
  }
  validateObjectPath(manifestPath);
  const tempDir = await mkdtemp(join(tmpdir(), "ev-media-manifest-"));
  const localPath = join(tempDir, "manifest.json");
  try {
    const receipt = await backupStorage.downloadFile(manifestPath, localPath);
    const bytes = await readFile(localPath);
    const digest = createHash("sha256").update(bytes).digest("hex");
    if (receipt.sha256 !== digest || digest !== expectedSha256.toLowerCase()) {
      throw new Error("Media backup manifest SHA-256 verification failed.");
    }
    const manifest = validateMediaBackupManifest(JSON.parse(bytes.toString("utf8")));
    if (manifestPath !== manifest.backupId + "/" + manifest.backupId + "/manifest.json") {
      throw new Error("Media backup manifest path does not match its immutable backup ID.");
    }
    return manifest;
  } finally {
    await rm(tempDir, { recursive: true, force: true });
  }
}
