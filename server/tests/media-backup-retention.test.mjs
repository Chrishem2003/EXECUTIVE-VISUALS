import test from "node:test";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runMediaOffsiteBackup } from "../media-offsite-backup.mjs";
import {
  buildMediaBackupRetentionPlan,
  pruneMediaOffsiteBackups
} from "../media-backup-retention.mjs";
import { validateMediaBackupRetentionEnvironment } from "../../scripts/prune-media-offsite-backups.mjs";

const owner = "123e4567-e89b-42d3-a456-426614174000";
const asset = "223e4567-e89b-42d3-a456-426614174000";
const objectPath = owner + "/" + asset + "/master.mp4";
const token = "DELETE_ONLY_UNREFERENCED_BACKUP_OBJECTS_AND_EXPIRED_MANIFESTS";
const day = 24 * 60 * 60 * 1000;

function createStorage({ provider, bucket, objects = new Map(), clock = () => new Date() } = {}) {
  return {
    provider, bucket, objects,
    async checkReadiness() { return { ready: true, storage: "private", provider, bucket }; },
    async listObjects() {
      return [...objects].map(([path, value]) => ({
        path, size: value.bytes.length,
        etag: value.etag || createHash("sha256").update(value.bytes).digest("hex"),
        lastModified: value.lastModified || clock().toISOString()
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
      const bytes = await readFile(filePath);
      objects.set(path, { bytes, contentType, lastModified: clock().toISOString() });
      return { size: bytes.length, sha256: createHash("sha256").update(bytes).digest("hex") };
    },
    async upload(path, bytes, contentType) {
      const data = Buffer.from(bytes);
      objects.set(path, { bytes: data, contentType, lastModified: clock().toISOString() });
      return { size: data.length };
    },
    async verifyObject(path, expected) {
      const value = objects.get(path);
      if (!value) throw new Error("missing");
      const sha256 = createHash("sha256").update(value.bytes).digest("hex");
      if (value.bytes.length !== expected.expectedSize || sha256 !== expected.expectedSha256 ||
          expected.contentType && value.contentType !== expected.contentType) throw new Error("checksum mismatch");
      return { size: value.bytes.length, sha256, contentType: value.contentType };
    },
    async remove(path) { objects.delete(path); return true; }
  };
}

async function createBackups() {
  let clock = new Date("2026-10-01T09:00:00.000Z");
  const sourceObjects = new Map();
  const source = createStorage({
    provider: "neon-object-storage", bucket: "executive-visuals-media",
    objects: sourceObjects, clock: () => clock
  });
  const targetObjects = new Map();
  const target = createStorage({
    provider: "cloudflare-r2", bucket: "executive-visuals-backups",
    objects: targetObjects, clock: () => clock
  });
  const backups = [];
  for (const [date, content] of [
    ["2026-10-01T09:00:00.000Z", "old version one"],
    ["2026-11-01T09:00:00.000Z", "old version two"],
    ["2026-11-30T09:00:00.000Z", "latest version three"]
  ]) {
    clock = new Date(date);
    const bytes = Buffer.from(content);
    sourceObjects.set(objectPath, {
      bytes, contentType: "video/mp4",
      etag: createHash("sha256").update(bytes).digest("hex")
    });
    backups.push(await runMediaOffsiteBackup({
      sourceStorage: source, destinationStorage: target,
      backupId: randomUUID(), now: () => clock
    }));
  }
  return { target, targetObjects, backups };
}

test("builds a dry-run plan that retains the newest backup and deletes only old unreferenced data", async () => {
  const { target, targetObjects, backups } = await createBackups();
  const before = targetObjects.size;
  const plan = await buildMediaBackupRetentionPlan({
    backupStorage: target, now: () => new Date("2026-12-02T09:00:00.000Z"),
    keepLatestCount: 1, minimumAgeSeconds: 30 * day
  });
  assert.equal(plan.status, "prune_candidates");
  assert.equal(plan.retained.manifestCount, 1);
  assert.deepEqual(plan.retained.manifestIds, [backups[2].backupId]);
  assert.equal(plan.candidates.items.filter(item => item.kind === "manifest").length, 2);
  assert.equal(plan.candidates.items.filter(item => item.kind === "content_object").length, 2);
  const latestHash = createHash("sha256").update(Buffer.from("latest version three")).digest("hex");
  const latestObjectPath = owner + "/" + asset + "/" + latestHash + "/master.mp4";
  assert.ok(!plan.candidates.items.some(item => item.path === latestObjectPath));
  const dryRun = await pruneMediaOffsiteBackups({
    backupStorage: target, apply: false, now: () => new Date("2026-12-02T09:00:00.000Z"),
    keepLatestCount: 1, minimumAgeSeconds: 30 * day
  });
  assert.equal(dryRun.applied, false);
  assert.equal(targetObjects.size, before);
});

test("requires exact explicit approval and removes only planned objects with absence confirmation", async () => {
  const { target, targetObjects, backups } = await createBackups();
  const result = await pruneMediaOffsiteBackups({
    backupStorage: target, apply: true, confirmation: token,
    now: () => new Date("2026-12-02T09:00:00.000Z"),
    keepLatestCount: 1, minimumAgeSeconds: 30 * day
  });
  assert.equal(result.status, "pruned");
  assert.equal(result.deletion.failedObjectCount, 0);
  assert.equal(result.deletion.deletedObjectCount, 4);
  assert.equal(targetObjects.size, 2);
  assert.ok(targetObjects.has(backups[2].manifestPath));
  assert.ok(targetObjects.has(owner + "/" + asset + "/" + createHash("sha256").update(Buffer.from("latest version three")).digest("hex") + "/master.mp4"));
});

test("refuses deletion without a separate confirmation token", async () => {
  const { target, targetObjects } = await createBackups();
  const before = targetObjects.size;
  await assert.rejects(pruneMediaOffsiteBackups({
    backupStorage: target, apply: true, confirmation: "",
    now: () => new Date("2026-12-02T09:00:00.000Z"),
    keepLatestCount: 1, minimumAgeSeconds: 30 * day
  }), error => error.code === "MEDIA_BACKUP_RETENTION_CONFIRMATION_REQUIRED");
  assert.equal(targetObjects.size, before);
});

test("refuses to prune if a retained manifest references a missing object", async () => {
  const { target, targetObjects, backups } = await createBackups();
  const latestManifest = JSON.parse((await readFileObject(target, backups[2].manifestPath)).toString("utf8"));
  targetObjects.delete(latestManifest.objects[0].backupPath);
  await assert.rejects(buildMediaBackupRetentionPlan({
    backupStorage: target, now: () => new Date("2026-12-02T09:00:00.000Z"),
    keepLatestCount: 1, minimumAgeSeconds: 30 * day
  }), error => error.code === "MEDIA_BACKUP_RETENTION_RETAINED_OBJECT_MISSING");
});

async function readFileObject(storage, path) {
  const file = join(tmpdir(), "ev-retention-" + randomUUID() + ".json");
  try {
    await storage.downloadFile(path, file);
    return await readFile(file);
  } finally {
    await import("node:fs/promises").then(fs => fs.rm(file, { force: true }));
  }
}

test("fails closed if inventory changes between planning and approved deletion", async () => {
  const { target, targetObjects } = await createBackups();
  const originalList = target.listObjects.bind(target);
  let calls = 0;
  target.listObjects = async (...args) => {
    calls += 1;
    if (calls === 2) {
      const path = owner + "/" + asset + "/" + "f".repeat(64) + "/concurrent.bin";
      targetObjects.set(path, { bytes: Buffer.from("concurrent"), contentType: "video/mp4", lastModified: "2026-12-02T09:00:00.000Z" });
    }
    return originalList(...args);
  };
  const before = targetObjects.size;
  await assert.rejects(pruneMediaOffsiteBackups({
    backupStorage: target, apply: true, confirmation: token,
    now: () => new Date("2026-12-02T09:00:00.000Z"),
    keepLatestCount: 1, minimumAgeSeconds: 30 * day
  }), error => error.code === "MEDIA_BACKUP_RETENTION_PLAN_STALE");
  assert.equal(targetObjects.size, before + 1);
});

test("never deletes orphaned content objects when no valid backup manifest exists", async () => {
  const orphanPath = owner + "/" + asset + "/" + "a".repeat(64) + "/orphan.mp4";
  const target = createStorage({
    provider: "cloudflare-r2", bucket: "executive-visuals-backups",
    objects: new Map([[orphanPath, { bytes: Buffer.from("orphan"), contentType: "video/mp4", lastModified: "2026-10-01T00:00:00.000Z" }]])
  });
  const plan = await buildMediaBackupRetentionPlan({
    backupStorage: target, now: () => new Date("2026-12-02T09:00:00.000Z"),
    keepLatestCount: 1, minimumAgeSeconds: 30 * day
  });
  assert.equal(plan.status, "no_manifests");
  assert.equal(plan.candidates.objectCount, 0);
});

test("retention workflow is manual, staging-protected, serialized with backups and dry-run by default", async () => {
  const workflow = await readFile(new URL("../../.github/workflows/neon-staging-media-backup-retention.yml", import.meta.url), "utf8");
  assert.match(workflow, /workflow_dispatch:/);
  assert.match(workflow, /confirm_run_retention_plan:/);
  assert.match(workflow, /confirm_delete_expired_backup_objects:/);
  assert.match(workflow, /default: false/);
  assert.match(workflow, /minimum_age_days:/);
  assert.match(workflow, /keep_latest_count:/);
  assert.match(workflow, /environment:\s*\n\s+name: staging/);
  assert.match(workflow, /group: neon-staging-media-offsite-backup/);
  assert.match(workflow, /R2_BACKUP_BUCKET: executive-visuals-backups/);
  assert.match(workflow, /refs\/heads\/main/);
  assert.doesNotMatch(workflow, /^\s{2}(?:push|pull_request|schedule):/m);
});

test("retention runner requires the exact private bucket and a separate deletion confirmation", () => {
  const env = {
    R2_ACCOUNT_ID: "73fcbb668f329e8ee333d6df4fdb078c",
    R2_ACCESS_KEY_ID: "0123456789abcdef",
    R2_SECRET_ACCESS_KEY: "s".repeat(40),
    R2_BACKUP_BUCKET: "executive-visuals-backups",
    R2_BACKUP_BUCKET_PRIVACY_CONFIRMATION: "PRIVATE_BUCKET_VERIFIED_IN_CLOUDFLARE_DASHBOARD",
    MEDIA_BACKUP_RETENTION_ENABLED: "true",
    MEDIA_BACKUP_RETENTION_CONFIRMATION: "CREATE_READ_ONLY_RETENTION_PLAN",
    MEDIA_BACKUP_RETENTION_APPLY: "false"
  };
  assert.equal(validateMediaBackupRetentionEnvironment(env), true);
  assert.throws(() => validateMediaBackupRetentionEnvironment({
    ...env, MEDIA_BACKUP_RETENTION_APPLY: "true"
  }), /separate explicit confirmation/);
  assert.equal(validateMediaBackupRetentionEnvironment({
    ...env,
    MEDIA_BACKUP_RETENTION_APPLY: "true",
    MEDIA_BACKUP_RETENTION_DELETE_CONFIRMATION: token
  }), true);
});
