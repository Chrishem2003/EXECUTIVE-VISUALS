import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { validateMediaBackupManifest } from "./media-offsite-backup.mjs";

const MAX_BUCKET_OBJECTS = 100000;
const DEFAULT_BUCKET_LIMIT = 8_000_000_000;
const MANIFEST_PATH = /^([0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})\/\1\/manifest\.json$/i;

function validateAdapter(adapter) {
  if (!adapter || typeof adapter.checkReadiness !== "function") throw new Error("R2 audit storage adapter is required.");
  for (const method of ["listObjects", "downloadFile", "headObject", "verifyObject"]) {
    if (typeof adapter[method] !== "function") throw new Error("R2 audit storage adapter must implement " + method + "().");
  }
}

function safeErrorCode(error) {
  return typeof error?.code === "string" && /^[A-Z0-9_]{1,100}$/.test(error.code)
    ? error.code : "MEDIA_BACKUP_AUDIT_FAILED";
}

export async function auditMediaOffsiteBackup({
  backupStorage,
  now = () => new Date(),
  maxAgeSeconds = 24 * 60 * 60,
  maxTotalBytes = DEFAULT_BUCKET_LIMIT,
  verifyObjects = false,
  signal = null
} = {}) {
  validateAdapter(backupStorage);
  if (!Number.isSafeInteger(maxAgeSeconds) || maxAgeSeconds < 60 || maxAgeSeconds > 365 * 24 * 60 * 60 ||
      !Number.isSafeInteger(maxTotalBytes) || maxTotalBytes < 1 || maxTotalBytes > 10 * 1024 * 1024 * 1024 ||
      typeof verifyObjects !== "boolean") {
    throw new Error("Media backup audit limits or verification mode are invalid.");
  }
  const auditedAt = now();
  if (!(auditedAt instanceof Date) || !Number.isFinite(auditedAt.getTime())) throw new Error("Media backup audit clock is invalid.");
  const ready = await backupStorage.checkReadiness();
  if (ready?.ready !== true || ready?.storage !== "private" ||
      ready.provider !== "cloudflare-r2" || ready.bucket !== "executive-visuals-backups") {
    throw new Error("Media backup audit is not connected to the approved private R2 backup bucket.");
  }
  const inventory = await backupStorage.listObjects({ maxObjects: MAX_BUCKET_OBJECTS, signal });
  if (!Array.isArray(inventory) || inventory.length > MAX_BUCKET_OBJECTS) {
    throw new Error("R2 backup inventory is invalid or exceeds the audit limit.");
  }
  let bucketBytes = 0;
  const byPath = new Map();
  for (const item of inventory) {
    if (typeof item?.path !== "string" || !Number.isSafeInteger(item.size) || item.size < 1 || byPath.has(item.path)) {
      throw new Error("R2 backup inventory contains invalid or duplicate objects.");
    }
    bucketBytes += item.size;
    if (!Number.isSafeInteger(bucketBytes)) throw new Error("R2 backup bucket usage exceeds safe integer accounting.");
    byPath.set(item.path, item);
  }
  const manifestItems = inventory.filter(item => MANIFEST_PATH.test(item.path));
  const base = {
    schemaVersion: 1,
    auditType: "executive-visuals-media-backup-freshness",
    auditedAt: auditedAt.toISOString(),
    source: { provider: "neon-object-storage", bucket: "executive-visuals-media" },
    destination: { provider: ready.provider, bucket: ready.bucket },
    bucketUsage: {
      objectCount: inventory.length,
      totalBytes: bucketBytes,
      maxTotalBytes,
      withinBudget: bucketBytes <= maxTotalBytes
    },
    rpo: { targetSeconds: maxAgeSeconds, ageSeconds: null, status: "unknown" },
    rto: { status: "not_measured_full_restore_drill_required", seconds: null },
    databaseRecovery: { status: "separate_neon_pitr_readiness_audit_required" },
    integrity: {
      mode: verifyObjects ? "full-sha256-readback" : "metadata-head-check",
      checkedObjectCount: 0,
      missingObjectCount: 0,
      mismatchObjectCount: 0
    }
  };
  if (!manifestItems.length) {
    return Object.freeze({
      ...base,
      status: "missing",
      latestBackup: null,
      rpo: { ...base.rpo, status: "missing" }
    });
  }
  manifestItems.sort((a, b) => Date.parse(b.lastModified || "") - Date.parse(a.lastModified || ""));
  const latest = manifestItems[0];
  if (!Number.isFinite(Date.parse(latest.lastModified || ""))) {
    throw new Error("Latest R2 backup manifest has no valid LastModified timestamp.");
  }
  const tempDir = await mkdtemp(join(tmpdir(), "ev-media-backup-audit-"));
  const localPath = join(tempDir, "manifest.json");
  try {
    const download = await backupStorage.downloadFile(latest.path, localPath, { signal });
    const bytes = await readFile(localPath);
    const manifestSha256 = createHash("sha256").update(bytes).digest("hex");
    if (download.sha256 !== manifestSha256 || download.size !== bytes.byteLength || download.contentType !== "application/json") {
      throw Object.assign(new Error("Latest backup manifest failed its transfer integrity check."), { code: "MEDIA_BACKUP_MANIFEST_INTEGRITY_FAILED" });
    }
    const manifest = validateMediaBackupManifest(JSON.parse(bytes.toString("utf8")));
    if (latest.path !== manifest.backupId + "/" + manifest.backupId + "/manifest.json" ||
        manifest.source.provider !== "neon-object-storage" || manifest.source.bucket !== "executive-visuals-media" ||
        manifest.destination.provider !== "cloudflare-r2" || manifest.destination.bucket !== "executive-visuals-backups") {
      throw Object.assign(new Error("Latest backup manifest does not match the approved staging and R2 identities."), { code: "MEDIA_BACKUP_MANIFEST_IDENTITY_MISMATCH" });
    }
    const ageSeconds = Math.floor((auditedAt.getTime() - Date.parse(manifest.completedAt)) / 1000);
    const integrity = { ...base.integrity };
    for (const object of manifest.objects) {
      if (signal?.aborted) throw Object.assign(new Error("Media backup audit was cancelled."), { code: "MEDIA_BACKUP_AUDIT_ABORTED" });
      integrity.checkedObjectCount += 1;
      const listed = byPath.get(object.backupPath);
      if (!listed) {
        integrity.missingObjectCount += 1;
        continue;
      }
      if (listed.size !== object.size) {
        integrity.mismatchObjectCount += 1;
        continue;
      }
      const head = await backupStorage.headObject(object.backupPath);
      if (head?.exists !== true || head.size !== object.size || head.contentType !== object.contentType) {
        integrity.missingObjectCount += 1;
        continue;
      }
      if (verifyObjects) {
        try {
          const verified = await backupStorage.verifyObject(object.backupPath, {
            expectedSize: object.size,
            expectedSha256: object.sha256,
            contentType: object.contentType,
            signal
          });
          if (verified.size !== object.size || verified.sha256 !== object.sha256) {
            throw new Error("Backup object SHA-256 read-back receipt did not match the manifest.");
          }
        } catch {
          integrity.mismatchObjectCount += 1;
        }
      }
    }
    const rpoStatus = ageSeconds < 0 ? "invalid_future_timestamp" :
      ageSeconds > maxAgeSeconds ? "stale" : "fresh";
    const status = integrity.missingObjectCount || integrity.mismatchObjectCount ? "integrity_failure" :
      !base.bucketUsage.withinBudget ? "over_budget" :
      rpoStatus !== "fresh" ? "stale" : "fresh";
    return Object.freeze({
      ...base,
      status,
      rpo: { targetSeconds: maxAgeSeconds, ageSeconds, status: rpoStatus },
      integrity,
      latestBackup: {
        backupId: manifest.backupId,
        manifestPath: latest.path,
        manifestSha256,
        createdAt: manifest.createdAt,
        completedAt: manifest.completedAt,
        ageSeconds,
        objectCount: manifest.objectCount,
        totalBytes: manifest.totalBytes,
        storedBytesAdded: manifest.storedBytesAdded,
        destinationBytesBefore: manifest.destinationBytesBefore
      }
    });
  } finally {
    await rm(tempDir, { recursive: true, force: true });
  }
}
