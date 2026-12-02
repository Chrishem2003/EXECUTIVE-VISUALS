import { createHash, randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const SHA256 = /^[a-f0-9]{64}$/i;
const MAX_OBJECTS = 10000;
const MAX_TOTAL_BYTES = 10 * 1024 * 1024 * 1024;
const MAX_OBJECT_BYTES = 1024 * 1024 * 1024;
const MAX_RESTORE_JOURNAL_BUCKET_BYTES = 8_000_000_000;
const RESTORE_JOURNAL_RESERVE_BYTES = 64 * 1024 * 1024;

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
      !UUID.test(String(manifest.backupId || "")) ||
      (manifest.recoveryPointId !== undefined && manifest.recoveryPointId !== null && !UUID.test(String(manifest.recoveryPointId))) ||
      !Array.isArray(manifest.objects) ||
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
  recoveryPointId = null,
  now = () => new Date(),
  maxObjects = MAX_OBJECTS,
  maxTotalBytes = MAX_TOTAL_BYTES,
  signal = null
} = {}) {
  if (!UUID.test(String(backupId))) throw new Error("Media backup ID must be a UUID.");
  if (recoveryPointId !== null && !UUID.test(String(recoveryPointId))) {
    throw Object.assign(new Error("Coordinated recovery point ID must be a UUID."), { code: "MEDIA_RECOVERY_POINT_ID_INVALID" });
  }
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
      recoveryPointId,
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
      recoveryPointId,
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


function restoreJournalPath(restoreId, backupId) {
  if (!UUID.test(String(restoreId || "")) || !UUID.test(String(backupId || ""))) {
    throw Object.assign(new Error("Restore journal identity must use UUIDs."), { code: "MEDIA_RESTORE_JOURNAL_ID_INVALID" });
  }
  return restoreId + "/" + backupId + "/restore-journal.json";
}

function restoreJournalSnapshotPath(restoreId, backupId, index, sha256) {
  if (!Number.isInteger(index) || index < 0 || !SHA256.test(String(sha256 || ""))) {
    throw Object.assign(new Error("Restore rollback snapshot identity is invalid."), { code: "MEDIA_RESTORE_JOURNAL_SNAPSHOT_INVALID" });
  }
  return restoreId + "/" + backupId + "/original-" + String(index).padStart(8, "0") + "-" + sha256 + ".blob";
}

function restoreJournalAdapter(adapter) {
  validateAdapter(adapter, ["upload", "downloadFile", "verifyObject", "headObject", "remove", "listObjects"], "Restore journal");
}

async function persistRestoreJournal(storage, path, journal) {
  const bytes = Buffer.from(JSON.stringify(journal), "utf8");
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  await storage.upload(path, bytes, "application/json");
  const verified = await storage.verifyObject(path, {
    expectedSize: bytes.length, expectedSha256: sha256, contentType: "application/json"
  });
  if (verified?.size !== bytes.length || verified?.sha256 !== sha256 ||
      verified?.contentType !== "application/json") {
    throw Object.assign(new Error("Durable restore journal read-back verification failed."), { code: "MEDIA_RESTORE_JOURNAL_VERIFY_FAILED" });
  }
  return { path, sha256, size: bytes.length };
}

export async function runMediaOffsiteRestore({
  backupStorage,
  destinationStorage,
  manifest,
  allowOverwrite = false,
  signal = null,
  now = () => new Date(),
  journalStorage = backupStorage,
  restoreId = randomUUID(),
  manifestSha256 = null,
  expectedRecoveryPointId = null,
  maxJournalBucketBytes = MAX_RESTORE_JOURNAL_BUCKET_BYTES
} = {}) {
  validateAdapter(backupStorage, ["downloadFile", "verifyObject"], "Backup");
  validateAdapter(destinationStorage, ["headObject", "downloadFile", "uploadFile", "verifyObject", "remove"], "Restore destination");
  restoreJournalAdapter(journalStorage);
  if (journalStorage.bucket !== backupStorage.bucket || journalStorage.endpoint !== backupStorage.endpoint ||
      (journalStorage.bucket === destinationStorage.bucket && journalStorage.endpoint === destinationStorage.endpoint)) {
    throw Object.assign(new Error("Restore journal must remain in the exact independent private backup store."), { code: "MEDIA_RESTORE_JOURNAL_IDENTITY_MISMATCH" });
  }
  if (manifestSha256 !== null && !SHA256.test(String(manifestSha256))) throw new Error("Restore manifest SHA-256 is invalid.");
  if (typeof allowOverwrite !== "boolean") throw new Error("Media restore overwrite mode must be an explicit boolean.");
  validateMediaBackupManifest(manifest);
  if (expectedRecoveryPointId !== null && !UUID.test(String(expectedRecoveryPointId))) {
    throw Object.assign(new Error("Expected recovery point ID must be a UUID."), { code: "MEDIA_RECOVERY_POINT_ID_INVALID" });
  }
  if (expectedRecoveryPointId !== null && manifest.recoveryPointId !== expectedRecoveryPointId) {
    throw Object.assign(new Error("Media backup manifest is not bound to the requested coordinated recovery point."), { code: "MEDIA_RECOVERY_POINT_ID_MISMATCH" });
  }
  const journalPath = restoreJournalPath(restoreId, manifest.backupId);
  if (!Number.isSafeInteger(maxJournalBucketBytes) || maxJournalBucketBytes < 1 || maxJournalBucketBytes > MAX_RESTORE_JOURNAL_BUCKET_BYTES) {
    throw Object.assign(new Error("Restore journal storage budget must be between one byte and the approved 8 GB ceiling."), { code: "MEDIA_RESTORE_JOURNAL_BUDGET_INVALID" });
  }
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
  const journal = { schemaVersion: 1, type: "executive-visuals-media-restore-journal", restoreId, backupId: manifest.backupId,
    recoveryPointId: manifest.recoveryPointId || null,
    manifestSha256: manifestSha256 ? String(manifestSha256).toLowerCase() : null,
    backup: { provider: manifest.destination.provider, bucket: manifest.destination.bucket },
    destination: { provider: manifest.source.provider, bucket: manifest.source.bucket },
    status: "preflighting", createdAt: startedAt.toISOString(), updatedAt: startedAt.toISOString(), entries: [] };
  let journalReceipt = null;
  let journalInitialized = false;
  const persistJournal = async status => {
    journal.status = status;
    journal.updatedAt = now().toISOString();
    journalReceipt = await persistRestoreJournal(journalStorage, journalPath, journal);
  };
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

    const journalInventory = await journalStorage.listObjects({ maxObjects: 100000, signal });
    if (!Array.isArray(journalInventory) || journalInventory.length > 100000) {
      throw Object.assign(new Error("Restore journal bucket inventory is invalid or exceeds the object limit."), { code: "MEDIA_RESTORE_JOURNAL_INVENTORY_INVALID" });
    }
    let journalBucketBytes = 0;
    for (const item of journalInventory) {
      if (!Number.isSafeInteger(item?.size) || item.size < 0) {
        throw Object.assign(new Error("Restore journal bucket inventory contains an invalid object size."), { code: "MEDIA_RESTORE_JOURNAL_INVENTORY_INVALID" });
      }
      journalBucketBytes += item.size;
      if (!Number.isSafeInteger(journalBucketBytes) || journalBucketBytes > maxJournalBucketBytes) {
        throw Object.assign(new Error("Restore journal bucket already exceeds the approved storage budget."), { code: "MEDIA_RESTORE_JOURNAL_BUDGET_EXCEEDED" });
      }
    }
    if ((await journalStorage.headObject(journalPath))?.exists === true) {
      throw Object.assign(new Error("Restore journal path already exists; use a new restore ID."), { code: "MEDIA_RESTORE_JOURNAL_ALREADY_EXISTS" });
    }
    if (journalBucketBytes + RESTORE_JOURNAL_RESERVE_BYTES > maxJournalBucketBytes) {
      throw Object.assign(new Error("Restore journal reserve would exceed the approved offsite storage budget."), { code: "MEDIA_RESTORE_JOURNAL_BUDGET_EXCEEDED" });
    }
    let journalSnapshotBytes = 0;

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
        index, sourcePath: item.sourcePath,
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
        originalSnapshotPath: null,
        action: "write", state: "planned"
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
        record.originalSnapshotPath = restoreJournalSnapshotPath(restoreId, manifest.backupId, index, originalSha256);
        journalSnapshotBytes += originalBytes.length;
        if (!Number.isSafeInteger(journalSnapshotBytes) || journalBucketBytes + journalSnapshotBytes + RESTORE_JOURNAL_RESERVE_BYTES > maxJournalBucketBytes) {
          throw Object.assign(new Error("Verified rollback snapshots would exceed the approved offsite restore journal budget."), { code: "MEDIA_RESTORE_JOURNAL_BUDGET_EXCEEDED" });
        }
        await journalStorage.upload(record.originalSnapshotPath, originalBytes, originalDownload.contentType);
        const snapshotReceipt = await journalStorage.verifyObject(record.originalSnapshotPath, {
          expectedSize: originalBytes.length, expectedSha256: originalSha256, contentType: originalDownload.contentType
        });
        if (snapshotReceipt?.size !== originalBytes.length || snapshotReceipt?.sha256 !== originalSha256 ||
            snapshotReceipt?.contentType !== originalDownload.contentType) {
          throw Object.assign(new Error("Durable original-object rollback snapshot failed verification."), { code: "MEDIA_RESTORE_JOURNAL_SNAPSHOT_VERIFY_FAILED" });
        }
      }
      staged.push(record);
      journal.entries.push({ index, sourcePath: record.sourcePath, backupPath: item.backupPath,
        size: record.size, sha256: record.sha256, contentType: record.contentType,
        originalExists: record.originalExists, originalSnapshotPath: record.originalSnapshotPath,
        originalSize: record.originalSize, originalSha256: record.originalSha256,
        originalContentType: record.originalContentType, originalEtag: record.originalEtag,
        state: record.state, action: record.action });
    }
    await persistJournal("prepared");
    journalInitialized = true;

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
      record.state = "write_intent";
      const journalEntry = journal.entries.find(entry => entry.index === record.index);
      if (journalEntry) journalEntry.state = "write_intent";
      await persistJournal("publishing");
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
      record.state = "write_verified";
      if (journalEntry) journalEntry.state = "write_verified";
      await persistJournal("publishing");
      if (record.originalExists) overwrittenExisting += 1;
    }

    const completedAt = now();
    if (!(completedAt instanceof Date) || !Number.isFinite(completedAt.getTime()) || completedAt.getTime() < startedAt.getTime()) {
      throw new Error("Media restore completion clock is invalid.");
    }
    await persistJournal("verified");
    return Object.freeze({
      status: "verified",
      restoreId, journalPath, journalSha256: journalReceipt?.sha256 || null,
      backupId: manifest.backupId,
      recoveryPointId: manifest.recoveryPointId || null,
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
    if (journalInitialized || journalReceipt) {
      try { await persistJournal("rolling_back"); } catch { rollbackFailed = true; }
    }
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
        record.state = "rolled_back";
        const journalEntry = journal.entries.find(entry => entry.index === record.index);
        if (journalEntry) journalEntry.state = "rolled_back";
        await persistJournal("rolling_back");
        rollback.push({ restored: true });
      } catch (rollbackError) {
        rollbackFailed = true;
        const journalEntry = journal.entries.find(entry => entry.index === record.index);
        if (journalEntry) journalEntry.state = "rollback_unconfirmed";
        if (journalInitialized || journalReceipt) {
          try { await persistJournal("rollback_unconfirmed"); } catch {}
        }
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
    if (journalInitialized || journalReceipt) {
      try { await persistJournal(rollbackFailed ? "rollback_unconfirmed" : committed.length ? "failed_rolled_back" : "preflight_failed_no_writes"); } catch { rollbackFailed = true; }
    }
    error.restoreReport = Object.freeze({
      restoreId, journalPath, journalSha256: journalReceipt?.sha256 || null,
      recoveryPointId: manifest.recoveryPointId || null,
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


export async function recoverInterruptedMediaOffsiteRestore({
  journalStorage,
  destinationStorage,
  journalPath,
  expectedJournalSha256 = null,
  expectedManifestSha256 = null,
  expectedRecoveryPointId = null,
  now = () => new Date()
} = {}) {
  restoreJournalAdapter(journalStorage);
  validateAdapter(destinationStorage, ["headObject", "uploadFile", "downloadFile", "verifyObject", "remove"], "Restore destination");
  if (typeof journalPath !== "string" || (expectedJournalSha256 !== null && !SHA256.test(String(expectedJournalSha256 || "")))) {
    throw Object.assign(new Error("Recovery requires the exact journal path and an optional valid SHA-256 receipt."), { code: "MEDIA_RESTORE_JOURNAL_RECEIPT_REQUIRED" });
  }
  if (expectedRecoveryPointId !== null && !UUID.test(String(expectedRecoveryPointId))) {
    throw Object.assign(new Error("Expected recovery point ID must be a UUID."), { code: "MEDIA_RECOVERY_POINT_ID_INVALID" });
  }
  const tempDir = await mkdtemp(join(tmpdir(), "ev-media-restore-recovery-"));
  const localJournal = join(tempDir, "journal.json");
  const startedAt = now();
  let activeJournal = null;
  try {
    const downloaded = await journalStorage.downloadFile(journalPath, localJournal);
    const bytes = await readFile(localJournal);
    const digest = createHash("sha256").update(bytes).digest("hex");
    if (downloaded?.size !== bytes.length || downloaded?.sha256 !== digest ||
        (expectedJournalSha256 !== null && digest !== expectedJournalSha256.toLowerCase())) {
      throw Object.assign(new Error("Restore recovery journal failed exact SHA-256 verification."), { code: "MEDIA_RESTORE_JOURNAL_CHECKSUM_INVALID" });
    }
    const journal = JSON.parse(bytes.toString("utf8"));
    if (!journal || journal.schemaVersion !== 1 || journal.type !== "executive-visuals-media-restore-journal" ||
        !UUID.test(String(journal.restoreId || "")) || !UUID.test(String(journal.backupId || "")) ||
        restoreJournalPath(journal.restoreId, journal.backupId) !== journalPath ||
        !Array.isArray(journal.entries) || journal.entries.length > MAX_OBJECTS ||
        !journal.backup?.provider || !journal.backup?.bucket || !journal.destination?.provider || !journal.destination?.bucket ||
        (journal.recoveryPointId !== undefined && journal.recoveryPointId !== null && !UUID.test(String(journal.recoveryPointId))) ||
        (expectedManifestSha256 !== null && journal.manifestSha256 !== String(expectedManifestSha256).toLowerCase())) {
      throw Object.assign(new Error("Restore recovery journal schema, identity or manifest binding is invalid."), { code: "MEDIA_RESTORE_JOURNAL_INVALID" });
    }
    if (expectedRecoveryPointId !== null && journal.recoveryPointId !== expectedRecoveryPointId) {
      throw Object.assign(new Error("Interrupted restore journal does not match the requested coordinated recovery point."), { code: "MEDIA_RECOVERY_POINT_ID_MISMATCH" });
    }
    const [journalReady, destinationReady] = await Promise.all([journalStorage.checkReadiness(), destinationStorage.checkReadiness()]);
    if (journalReady?.ready !== true || journalReady.storage !== "private" ||
        journalReady.bucket !== journal.backup.bucket || journalReady.provider !== journal.backup.provider ||
        destinationStorage.bucket !== journal.destination.bucket || destinationReady?.provider !== journal.destination.provider) {
      throw Object.assign(new Error("Recovery storage identities do not match the durable restore journal."), { code: "MEDIA_RESTORE_JOURNAL_IDENTITY_MISMATCH" });
    }
    activeJournal = journal;
    if (["verified", "failed_rolled_back", "recovered_rollback"].includes(journal.status)) {
      return Object.freeze({ status: "already_terminal", restoreId: journal.restoreId, journalPath, journalSha256: digest,
        recoveredEntryCount: 0, elapsedSeconds: 0 });
    }
    if (!["prepared", "publishing", "rolling_back", "rollback_unconfirmed"].includes(journal.status)) {
      throw Object.assign(new Error("Restore journal is not in a recoverable interrupted state."), { code: "MEDIA_RESTORE_JOURNAL_STATE_INVALID" });
    }
    const ready = destinationReady;
    if (ready?.ready !== true || ready.storage !== "private" || ready.provider !== journal.destination.provider ||
        ready.bucket !== journal.destination.bucket) {
      throw Object.assign(new Error("Recovery destination is not the exact private destination recorded in the journal."), { code: "MEDIA_RESTORE_JOURNAL_DESTINATION_NOT_READY" });
    }
    const persist = async status => {
      journal.status = status;
      journal.updatedAt = now().toISOString();
      return persistRestoreJournal(journalStorage, journalPath, journal);
    };
    await persist("rolling_back");
    let recoveredEntryCount = 0;
    for (const entry of [...journal.entries].reverse()) {
      if (!["write_intent", "write_verified", "rollback_unconfirmed"].includes(entry.state)) continue;
      if (!Number.isSafeInteger(entry.index) || entry.index < 0 || typeof entry.sourcePath !== "string" || typeof entry.backupPath !== "string" ||
          !Number.isSafeInteger(entry.size) || entry.size < 1 || !SHA256.test(String(entry.sha256 || "")) ||
          typeof entry.contentType !== "string") {
        throw Object.assign(new Error("Restore recovery entry is invalid."), { code: "MEDIA_RESTORE_JOURNAL_ENTRY_INVALID" });
      }
      const current = await destinationStorage.headObject(entry.sourcePath);
      const currentMatches = async (size, sha256, contentType) => {
        if (current?.exists !== true) return false;
        try {
          const receipt = await destinationStorage.verifyObject(entry.sourcePath, {
            expectedSize: size, expectedSha256: sha256, contentType
          });
          return receipt?.size === size && receipt?.sha256 === sha256 && receipt?.contentType === contentType;
        } catch (error) {
          const mismatch = /(?:_SIZE_MISMATCH|_SHA256_MISMATCH|_MEDIA_TYPE_MISMATCH|^TEST_CHECKSUM_MISMATCH$)/.test(String(error?.code || ""));
          if (mismatch) return false;
          throw error;
        }
      };
      const targetIsNew = await currentMatches(entry.size, entry.sha256, entry.contentType);
      if (entry.originalExists === true) {
        const originalMatches = await currentMatches(entry.originalSize, entry.originalSha256, entry.originalContentType);
        if (!originalMatches) {
          if (current?.exists === true && !targetIsNew) {
            throw Object.assign(new Error("Recovery found a destination object matching neither the original snapshot nor the attempted restore; refusing to overwrite it."), { code: "MEDIA_RESTORE_RECOVERY_TARGET_CONFLICT" });
          }
          if (!entry.originalSnapshotPath || !Number.isSafeInteger(entry.originalSize) ||
              !SHA256.test(String(entry.originalSha256 || "")) || typeof entry.originalContentType !== "string") {
            throw Object.assign(new Error("Recovery is missing a verified original-object snapshot."), { code: "MEDIA_RESTORE_RECOVERY_SNAPSHOT_MISSING" });
          }
          const snapshotPath = join(tempDir, "original-" + String(entry.index).padStart(8, "0") + ".blob");
          const snapshot = await journalStorage.downloadFile(entry.originalSnapshotPath, snapshotPath);
          const snapshotBytes = await readFile(snapshotPath);
          const snapshotSha = createHash("sha256").update(snapshotBytes).digest("hex");
          if (snapshot?.size !== entry.originalSize || snapshot?.sha256 !== entry.originalSha256 ||
              snapshotBytes.length !== entry.originalSize || snapshotSha !== entry.originalSha256 ||
              snapshot?.contentType !== entry.originalContentType) {
            throw Object.assign(new Error("Durable original-object snapshot failed recovery verification."), { code: "MEDIA_RESTORE_RECOVERY_SNAPSHOT_INVALID" });
          }
          await destinationStorage.uploadFile(entry.sourcePath, snapshotPath, entry.originalContentType);
          const restored = await destinationStorage.verifyObject(entry.sourcePath, {
            expectedSize: entry.originalSize, expectedSha256: entry.originalSha256, contentType: entry.originalContentType
          });
          if (restored?.size !== entry.originalSize || restored?.sha256 !== entry.originalSha256 ||
              restored?.contentType !== entry.originalContentType) {
            throw Object.assign(new Error("Original destination object could not be re-established and verified."), { code: "MEDIA_RESTORE_RECOVERY_ROLLBACK_FAILED" });
          }
        }
      } else if (entry.originalExists === false) {
        if (current?.exists === true) {
          if (!targetIsNew) {
            throw Object.assign(new Error("Recovery found an unexpected destination object; refusing to delete it."), { code: "MEDIA_RESTORE_RECOVERY_TARGET_CONFLICT" });
          }
          await destinationStorage.remove(entry.sourcePath);
          const afterRemoval = await destinationStorage.headObject(entry.sourcePath);
          if (afterRemoval?.exists === true) {
            throw Object.assign(new Error("Recovery could not confirm removal of a newly created restore object."), { code: "MEDIA_RESTORE_RECOVERY_REMOVE_UNCONFIRMED" });
          }
        }
      } else {
        throw Object.assign(new Error("Restore journal omitted the original destination state."), { code: "MEDIA_RESTORE_JOURNAL_ENTRY_INVALID" });
      }
      entry.state = "rolled_back";
      await persist("rolling_back");
      recoveredEntryCount += 1;
    }
    const finished = now();
    if (!(finished instanceof Date) || !Number.isFinite(finished.getTime()) || finished.getTime() < startedAt.getTime()) {
      throw new Error("Restore recovery completion clock is invalid.");
    }
    const receipt = await persist("recovered_rollback");
    return Object.freeze({ status: "recovered_rollback", restoreId: journal.restoreId, journalPath,
      journalSha256: receipt.sha256, recoveredEntryCount, elapsedSeconds: Number(((finished.getTime() - startedAt.getTime()) / 1000).toFixed(3)) });
  } catch (error) {
    if (activeJournal && !["verified", "failed_rolled_back", "recovered_rollback"].includes(activeJournal.status)) {
      try {
        activeJournal.status = "rollback_unconfirmed";
        activeJournal.updatedAt = now().toISOString();
        await persistRestoreJournal(journalStorage, journalPath, activeJournal);
      } catch {}
    }
    throw error;
  } finally {
    await rm(tempDir, { recursive: true, force: true });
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
