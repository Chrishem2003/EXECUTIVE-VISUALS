import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { validateMediaBackupManifest } from "./media-offsite-backup.mjs";

const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}";
const MANIFEST_PATH = new RegExp("^(" + UUID + ")/\\1/manifest\\.json$", "i");
const MAX_BUCKET_OBJECTS = 100000;
const MAX_MANIFESTS = 1000;
const APPROVAL = "DELETE_ONLY_UNREFERENCED_BACKUP_OBJECTS_AND_EXPIRED_MANIFESTS";

function validateStorage(storage) {
  if (!storage || typeof storage.checkReadiness !== "function") throw new Error("R2 retention storage adapter is required.");
  for (const method of ["listObjects", "downloadFile", "headObject", "remove"]) {
    if (typeof storage[method] !== "function") throw new Error("R2 retention adapter must implement " + method + "().");
  }
}

function isContentAddressedPath(path) {
  const parts = String(path || "").split("/");
  return parts.length >= 4 && parts.length <= 12 &&
    new RegExp("^" + UUID + "$", "i").test(parts[0]) &&
    new RegExp("^" + UUID + "$", "i").test(parts[1]) &&
    /^[a-f0-9]{64}$/i.test(parts[2]);
}

function inventoryFingerprint(inventory) {
  const stable = inventory.map(item => ({
    path: item.path, size: item.size, etag: item.etag || null, lastModified: item.lastModified || null
  })).sort((a, b) => a.path.localeCompare(b.path));
  return createHash("sha256").update(JSON.stringify(stable)).digest("hex");
}

function errorCode(error) {
  return typeof error?.code === "string" && /^[A-Z0-9_]{1,100}$/.test(error.code)
    ? error.code : "MEDIA_BACKUP_RETENTION_FAILED";
}

async function readManifest(storage, item, tempDir) {
  const localPath = join(tempDir, createHash("sha256").update(item.path).digest("hex") + ".json");
  const receipt = await storage.downloadFile(item.path, localPath);
  const bytes = await readFile(localPath);
  const digest = createHash("sha256").update(bytes).digest("hex");
  if (receipt.sha256 !== digest || receipt.size !== bytes.byteLength || receipt.contentType !== "application/json") {
    throw Object.assign(new Error("Backup retention manifest failed its read-back integrity check."), { code: "MEDIA_BACKUP_RETENTION_MANIFEST_INVALID" });
  }
  const manifest = validateMediaBackupManifest(JSON.parse(bytes.toString("utf8")));
  if (item.path !== manifest.backupId + "/" + manifest.backupId + "/manifest.json" ||
      manifest.source.provider !== "neon-object-storage" || manifest.source.bucket !== "executive-visuals-media" ||
      manifest.destination.provider !== "cloudflare-r2" || manifest.destination.bucket !== "executive-visuals-backups") {
    throw Object.assign(new Error("Backup retention manifest does not match the approved storage identities."), { code: "MEDIA_BACKUP_RETENTION_IDENTITY_MISMATCH" });
  }
  return { manifest, sha256: digest, path: item.path, size: item.size, lastModified: item.lastModified };
}

export async function buildMediaBackupRetentionPlan({
  backupStorage,
  now = () => new Date(),
  keepLatestCount = 7,
  minimumAgeSeconds = 30 * 24 * 60 * 60,
  maxBucketBytes = 8_000_000_000
} = {}) {
  validateStorage(backupStorage);
  if (!Number.isInteger(keepLatestCount) || keepLatestCount < 1 || keepLatestCount > 100 ||
      !Number.isSafeInteger(minimumAgeSeconds) || minimumAgeSeconds < 7 * 24 * 60 * 60 ||
      minimumAgeSeconds > 3650 * 24 * 60 * 60 ||
      !Number.isSafeInteger(maxBucketBytes) || maxBucketBytes < 1 || maxBucketBytes > 10 * 1024 * 1024 * 1024) {
    throw new Error("Media backup retention limits are invalid.");
  }
  const createdAt = now();
  if (!(createdAt instanceof Date) || !Number.isFinite(createdAt.getTime())) throw new Error("Media backup retention clock is invalid.");
  const ready = await backupStorage.checkReadiness();
  if (ready?.ready !== true || ready?.storage !== "private" ||
      ready.provider !== "cloudflare-r2" || ready.bucket !== "executive-visuals-backups") {
    throw new Error("Retention plan is not connected to the approved private R2 backup bucket.");
  }
  const inventory = await backupStorage.listObjects({ maxObjects: MAX_BUCKET_OBJECTS });
  if (!Array.isArray(inventory) || inventory.length > MAX_BUCKET_OBJECTS) throw new Error("R2 retention inventory is invalid.");
  let bucketBytes = 0;
  const byPath = new Map();
  for (const item of inventory) {
    if (typeof item?.path !== "string" || !Number.isSafeInteger(item.size) || item.size < 1 || byPath.has(item.path)) {
      throw new Error("R2 retention inventory contains invalid or duplicate objects.");
    }
    bucketBytes += item.size;
    if (!Number.isSafeInteger(bucketBytes)) throw new Error("R2 retention inventory exceeds safe integer accounting.");
    byPath.set(item.path, item);
  }
  const manifestItems = inventory.filter(item => MANIFEST_PATH.test(item.path));
  if (manifestItems.length > MAX_MANIFESTS) throw new Error("R2 retention manifest inventory exceeds the supported limit.");
  if (manifestItems.length === 0) {
    const planBody = {
      schemaVersion: 1, planType: "executive-visuals-media-backup-retention",
      createdAt: createdAt.toISOString(),
      source: { provider: "neon-object-storage", bucket: "executive-visuals-media" },
      destination: { provider: ready.provider, bucket: ready.bucket },
      policy: { keepLatestCount, minimumAgeSeconds, maxBucketBytes },
      bucketBefore: { objectCount: inventory.length, totalBytes: bucketBytes },
      retained: { manifestCount: 0, manifestIds: [], uniqueContentObjectCount: 0 },
      candidates: { objectCount: 0, totalBytes: 0, projectedBucketBytesAfter: bucketBytes, withinBudgetAfterPrune: bucketBytes <= maxBucketBytes, items: [] },
      inventoryFingerprint: inventoryFingerprint(inventory), status: "no_manifests"
    };
    const planSha256 = createHash("sha256").update(JSON.stringify(planBody)).digest("hex");
    return Object.freeze({ ...planBody, planSha256 });
  }
  const tempDir = await mkdtemp(join(tmpdir(), "ev-media-retention-"));
  try {
    const manifests = [];
    for (const item of manifestItems) manifests.push(await readManifest(backupStorage, item, tempDir));
    manifests.sort((a, b) => Date.parse(b.manifest.completedAt) - Date.parse(a.manifest.completedAt));
    const retained = [];
    const expired = [];
    for (let index = 0; index < manifests.length; index += 1) {
      const entry = manifests[index];
      const ageSeconds = Math.floor((createdAt.getTime() - Date.parse(entry.manifest.completedAt)) / 1000);
      if (ageSeconds < 0) throw new Error("A backup manifest has a future completion timestamp; retention is blocked.");
      const modifiedAt = Date.parse(entry.lastModified || "");
      const objectAgeSeconds = Number.isFinite(modifiedAt) ? Math.floor((createdAt.getTime() - modifiedAt) / 1000) : -1;
      if (index < keepLatestCount || ageSeconds < minimumAgeSeconds || objectAgeSeconds < minimumAgeSeconds) retained.push(entry);
      else expired.push(entry);
    }
    const retainedObjectPaths = new Set();
    for (const entry of retained) {
      for (const object of entry.manifest.objects) {
        const listed = byPath.get(object.backupPath);
        if (!listed || listed.size !== object.size) {
          throw Object.assign(new Error("A retained backup manifest references a missing or size-mismatched object; pruning is blocked."), { code: "MEDIA_BACKUP_RETENTION_RETAINED_OBJECT_MISSING" });
        }
        const head = await backupStorage.headObject(object.backupPath);
        if (head?.exists !== true || head.size !== object.size || head.contentType !== object.contentType) {
          throw Object.assign(new Error("A retained backup object failed its metadata check; pruning is blocked."), { code: "MEDIA_BACKUP_RETENTION_RETAINED_OBJECT_INVALID" });
        }
        retainedObjectPaths.add(object.backupPath);
      }
    }
    const deleteItems = [];
    for (const entry of expired) {
      deleteItems.push({
        path: entry.path, size: entry.size, etag: byPath.get(entry.path)?.etag || null, kind: "manifest",
        reason: "outside_keep_latest_count_and_minimum_age"
      });
    }
    for (const item of inventory) {
      if (!isContentAddressedPath(item.path) || retainedObjectPaths.has(item.path)) continue;
      const lastModified = Date.parse(item.lastModified || "");
      if (!Number.isFinite(lastModified)) continue;
      const ageSeconds = Math.floor((createdAt.getTime() - lastModified) / 1000);
      if (ageSeconds >= minimumAgeSeconds) {
        deleteItems.push({
          path: item.path, size: item.size, etag: item.etag || null, kind: "content_object",
          reason: "unreferenced_by_all_retained_manifests_and_older_than_minimum_age"
        });
      }
    }
    deleteItems.sort((a, b) => (a.kind === "content_object" ? -1 : 1) - (b.kind === "content_object" ? -1 : 1) || a.path.localeCompare(b.path));
    const deleteBytes = deleteItems.reduce((sum, item) => sum + item.size, 0);
    const planBody = {
      schemaVersion: 1,
      planType: "executive-visuals-media-backup-retention",
      createdAt: createdAt.toISOString(),
      source: { provider: "neon-object-storage", bucket: "executive-visuals-media" },
      destination: { provider: ready.provider, bucket: ready.bucket },
      policy: { keepLatestCount, minimumAgeSeconds, maxBucketBytes },
      bucketBefore: { objectCount: inventory.length, totalBytes: bucketBytes },
      retained: {
        manifestCount: retained.length,
        manifestIds: retained.map(entry => entry.manifest.backupId),
        uniqueContentObjectCount: retainedObjectPaths.size
      },
      candidates: {
        objectCount: deleteItems.length,
        totalBytes: deleteBytes,
        projectedBucketBytesAfter: Math.max(0, bucketBytes - deleteBytes),
        withinBudgetAfterPrune: Math.max(0, bucketBytes - deleteBytes) <= maxBucketBytes,
        items: deleteItems
      },
      inventoryFingerprint: inventoryFingerprint(inventory),
      status: deleteItems.length ? "prune_candidates" : "nothing_to_prune"
    };
    const planSha256 = createHash("sha256").update(JSON.stringify(planBody)).digest("hex");
    return Object.freeze({ ...planBody, planSha256 });
  } finally {
    await rm(tempDir, { recursive: true, force: true });
  }
}

export async function pruneMediaOffsiteBackups({
  backupStorage,
  apply = false,
  confirmation = "",
  now = () => new Date(),
  keepLatestCount = 7,
  minimumAgeSeconds = 30 * 24 * 60 * 60,
  maxBucketBytes = 8_000_000_000
} = {}) {
  if (typeof apply !== "boolean") throw new Error("Retention apply mode must be an explicit boolean.");
  const planTime = now();
  if (!(planTime instanceof Date) || !Number.isFinite(planTime.getTime())) throw new Error("Media backup retention clock is invalid.");
  const fixedNow = () => planTime;
  const plan = await buildMediaBackupRetentionPlan({
    backupStorage, now: fixedNow, keepLatestCount, minimumAgeSeconds, maxBucketBytes
  });
  if (!apply) return Object.freeze({ ...plan, applied: false, status: plan.status });
  if (confirmation !== APPROVAL) {
    throw Object.assign(new Error("Retention deletion requires the exact explicit approval token."), { code: "MEDIA_BACKUP_RETENTION_CONFIRMATION_REQUIRED" });
  }
  const revalidated = await buildMediaBackupRetentionPlan({
    backupStorage, now: fixedNow, keepLatestCount, minimumAgeSeconds, maxBucketBytes
  });
  if (revalidated.planSha256 !== plan.planSha256) {
    throw Object.assign(new Error("Retention inventory changed after planning; no objects were deleted."), { code: "MEDIA_BACKUP_RETENTION_PLAN_STALE" });
  }
  const deleted = [];
  const failed = [];
  for (const item of plan.candidates.items) {
    try {
      const head = await backupStorage.headObject(item.path);
      if (head?.exists !== true || head.size !== item.size || (item.etag && head.etag !== item.etag)) {
        if (head?.exists === false) {
          deleted.push({ path: item.path, size: item.size, kind: item.kind, alreadyAbsent: true });
          continue;
        }
        throw new Error("Retention candidate changed after the plan was validated.");
      }
      let deleteError = null;
      try {
        await backupStorage.remove(item.path);
      } catch (error) {
        deleteError = error;
      }
      const after = await backupStorage.headObject(item.path);
      if (after?.exists === false) {
        deleted.push({ path: item.path, size: item.size, kind: item.kind, alreadyAbsent: false });
      } else {
        failed.push({ path: item.path, kind: item.kind, errorCode: errorCode(deleteError) });
      }
    } catch (error) {
      failed.push({ path: item.path, kind: item.kind, errorCode: errorCode(error) });
    }
  }
  const deletedBytes = deleted.reduce((sum, item) => sum + item.size, 0);
  return Object.freeze({
    ...plan,
    applied: true,
    status: failed.length ? "partial_failure" : plan.candidates.objectCount === 0 ? plan.status : "pruned",
    deletion: { deletedObjectCount: deleted.length, deletedBytes, failedObjectCount: failed.length, deleted, failed }
  });
}
