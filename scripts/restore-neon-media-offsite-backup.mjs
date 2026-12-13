import { mkdir, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { createCloudflareR2Storage } from "../server/cloudflare-r2-storage.mjs";
import { createNeonObjectStorage } from "../server/neon-object-storage.mjs";
import { validateApprovedNeonStagingStorageIdentity } from "../server/neon-staging-storage-identity.mjs";
import { readMediaBackupManifest, runMediaOffsiteRestore } from "../server/media-offsite-backup.mjs";

const REQUIRED = [
  "NEON_STORAGE_ENDPOINT", "NEON_STORAGE_REGION", "NEON_STORAGE_ACCESS_KEY_ID",
  "NEON_STORAGE_SECRET_ACCESS_KEY", "NEON_STORAGE_BUCKET",
  "R2_ACCOUNT_ID", "R2_ACCESS_KEY_ID", "R2_SECRET_ACCESS_KEY", "R2_BACKUP_BUCKET", "R2_BACKUP_BUCKET_PRIVACY_CONFIRMATION",
  "MEDIA_OFFSITE_BACKUP_MANIFEST_PATH", "MEDIA_OFFSITE_BACKUP_MANIFEST_SHA256", "MEDIA_OFFSITE_RESTORE_ID"
];

export function validateMediaRestoreEnvironment(env = process.env) {
  const missing = REQUIRED.filter(name => !String(env[name] || "").trim());
  if (missing.length) throw new Error("Missing required media restore settings: " + missing.join(", "));
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(env.MEDIA_OFFSITE_RESTORE_ID)) {
    throw new Error("Media restore requires a caller-pinned UUID restore ID.");
  }
  if (env.MEDIA_OFFSITE_RESTORE_ENABLED !== "true" ||
      env.MEDIA_OFFSITE_RESTORE_CONFIRMATION !== "RESTORE_VERIFIED_MEDIA_TO_ISOLATED_STAGING_BUCKET") {
    throw new Error("Media restore requires explicit isolated staging restore confirmation.");
  }
  if (env.R2_BACKUP_BUCKET !== "executive-visuals-backups" ||
      env.R2_BACKUP_BUCKET_PRIVACY_CONFIRMATION !== "PRIVATE_BUCKET_VERIFIED_IN_CLOUDFLARE_DASHBOARD" ||
      !/^[a-f0-9]{64}$/i.test(env.MEDIA_OFFSITE_BACKUP_MANIFEST_SHA256)) {
    throw new Error("Media restore source, destination or manifest identity is invalid.");
  }
  if (env.MEDIA_OFFSITE_EXPECTED_RECOVERY_POINT_ID && !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(env.MEDIA_OFFSITE_EXPECTED_RECOVERY_POINT_ID)) {
    throw new Error("Expected coordinated recovery point ID must be a UUID.");
  }
  validateApprovedNeonStagingStorageIdentity({
    endpoint: env.NEON_STORAGE_ENDPOINT,
    region: env.NEON_STORAGE_REGION,
    bucket: env.NEON_STORAGE_BUCKET,
    accessKeyId: env.NEON_STORAGE_ACCESS_KEY_ID,
    secretAccessKey: env.NEON_STORAGE_SECRET_ACCESS_KEY
  });
  if (env.MEDIA_OFFSITE_RESTORE_ALLOW_OVERWRITE === "true" &&
      env.MEDIA_OFFSITE_RESTORE_OVERWRITE_CONFIRMATION !== "OVERWRITE_EXISTING_STAGING_MEDIA_WITH_VERIFIED_BACKUP") {
    throw new Error("Overwriting existing staging media requires a separate explicit confirmation.");
  }
  return true;
}

async function main() {
  validateMediaRestoreEnvironment();
  const backup = createCloudflareR2Storage({ bucket: process.env.R2_BACKUP_BUCKET });
  const destination = createNeonObjectStorage();
  const manifest = await readMediaBackupManifest({
    backupStorage: backup,
    manifestPath: process.env.MEDIA_OFFSITE_BACKUP_MANIFEST_PATH,
    expectedSha256: process.env.MEDIA_OFFSITE_BACKUP_MANIFEST_SHA256
  });
  const restoreReceipt = await runMediaOffsiteRestore({
    backupStorage: backup,
    destinationStorage: destination,
    manifest,
    allowOverwrite: process.env.MEDIA_OFFSITE_RESTORE_ALLOW_OVERWRITE === "true",
    manifestSha256: process.env.MEDIA_OFFSITE_BACKUP_MANIFEST_SHA256,
    restoreId: process.env.MEDIA_OFFSITE_RESTORE_ID,
    expectedRecoveryPointId: process.env.MEDIA_OFFSITE_EXPECTED_RECOVERY_POINT_ID || null
  });
  const receipt = {
    ...restoreReceipt,
    manifestPath: process.env.MEDIA_OFFSITE_BACKUP_MANIFEST_PATH,
    manifestSha256: process.env.MEDIA_OFFSITE_BACKUP_MANIFEST_SHA256,
    restoreId: restoreReceipt.restoreId || null,
    journalPath: restoreReceipt.journalPath || null,
    journalSha256: restoreReceipt.journalSha256 || null
  };
  const outputPath = process.env.MEDIA_OFFSITE_RESTORE_OUTPUT || "reports/media-offsite-restore.json";
  const absolute = resolve(outputPath);
  await mkdir(dirname(absolute), { recursive: true });
  await writeFile(absolute, JSON.stringify(receipt, null, 2) + "\n", { encoding: "utf8", flag: "wx" });
  process.stdout.write(JSON.stringify(receipt) + "\n");
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(async error => {
    const code = typeof error?.code === "string" && /^[A-Z0-9_]{1,100}$/.test(error.code)
      ? error.code : "MEDIA_OFFSITE_RESTORE_FAILED";
    const outputPath = resolve(process.env.MEDIA_OFFSITE_RESTORE_OUTPUT || "reports/media-offsite-restore.json");
    const failureReceipt = {
      ...(error?.restoreReport || {}),
      status: error?.restoreReport?.status || "failed_before_restore",
      completedAt: new Date().toISOString(),
      errorCode: code,
      manifestPath: process.env.MEDIA_OFFSITE_BACKUP_MANIFEST_PATH || null,
      manifestSha256: process.env.MEDIA_OFFSITE_BACKUP_MANIFEST_SHA256 || null,
      recoveryPointId: process.env.MEDIA_OFFSITE_EXPECTED_RECOVERY_POINT_ID || null
    };
    try {
      await mkdir(dirname(outputPath), { recursive: true });
      await writeFile(outputPath, JSON.stringify(failureReceipt, null, 2) + "\n", { encoding: "utf8", flag: "wx" });
    } catch {
      process.stderr.write("MEDIA_OFFSITE_RESTORE_RECEIPT_WRITE_FAILED\n");
    }
    process.stderr.write("MEDIA_OFFSITE_RESTORE_FAILED " + code + "\n");
    process.exitCode = 1;
  });
}
