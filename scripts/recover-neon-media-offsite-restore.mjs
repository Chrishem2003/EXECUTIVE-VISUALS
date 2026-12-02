import { mkdir, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { createCloudflareR2Storage } from "../server/cloudflare-r2-storage.mjs";
import { createNeonObjectStorage } from "../server/neon-object-storage.mjs";
import { validateApprovedNeonStagingStorageIdentity } from "../server/neon-staging-storage-identity.mjs";
import { recoverInterruptedMediaOffsiteRestore } from "../server/media-offsite-backup.mjs";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const REQUIRED = [
  "NEON_STORAGE_ENDPOINT", "NEON_STORAGE_REGION", "NEON_STORAGE_ACCESS_KEY_ID",
  "NEON_STORAGE_SECRET_ACCESS_KEY", "NEON_STORAGE_BUCKET",
  "R2_ACCOUNT_ID", "R2_ACCESS_KEY_ID", "R2_SECRET_ACCESS_KEY", "R2_BACKUP_BUCKET",
  "R2_BACKUP_BUCKET_PRIVACY_CONFIRMATION", "MEDIA_OFFSITE_RESTORE_ID",
  "MEDIA_OFFSITE_BACKUP_MANIFEST_PATH", "MEDIA_OFFSITE_BACKUP_MANIFEST_SHA256"
];

function deriveJournalPath(restoreId, manifestPath) {
  if (!UUID.test(String(restoreId || "")) || typeof manifestPath !== "string") {
    throw new Error("Restore recovery requires the caller-pinned restore ID and exact manifest path.");
  }
  const parts = manifestPath.split("/");
  if (parts.length !== 3 || !UUID.test(parts[0]) || parts[0] !== parts[1] || parts[2] !== "manifest.json") {
    throw new Error("Restore recovery manifest path must be the exact immutable backup ID manifest path.");
  }
  return restoreId + "/" + parts[0] + "/restore-journal.json";
}

export function validateMediaRestoreRecoveryEnvironment(env = process.env) {
  const missing = REQUIRED.filter(name => !String(env[name] || "").trim());
  if (missing.length) throw new Error("Missing required restore recovery settings: " + missing.join(", "));
  if (env.MEDIA_OFFSITE_RESTORE_RECOVERY_ENABLED !== "true" ||
      env.MEDIA_OFFSITE_RESTORE_RECOVERY_CONFIRMATION !== "RECOVER_INTERRUPTED_RESTORE_IN_ISOLATED_STAGING") {
    throw new Error("Interrupted restore recovery requires explicit isolated staging confirmation.");
  }
  if (env.MEDIA_OFFSITE_EXPECTED_RECOVERY_POINT_ID && !UUID.test(String(env.MEDIA_OFFSITE_EXPECTED_RECOVERY_POINT_ID))) {
    throw new Error("Expected coordinated recovery point ID must be a UUID.");
  }
  if (env.R2_BACKUP_BUCKET !== "executive-visuals-backups" ||
      env.R2_BACKUP_BUCKET_PRIVACY_CONFIRMATION !== "PRIVATE_BUCKET_VERIFIED_IN_CLOUDFLARE_DASHBOARD" ||
      !/^[a-f0-9]{64}$/i.test(env.MEDIA_OFFSITE_BACKUP_MANIFEST_SHA256) ||
      (env.MEDIA_OFFSITE_RESTORE_JOURNAL_SHA256 && !/^[a-f0-9]{64}$/i.test(env.MEDIA_OFFSITE_RESTORE_JOURNAL_SHA256))) {
    throw new Error("Restore recovery backup identity or integrity receipt is invalid.");
  }
  deriveJournalPath(env.MEDIA_OFFSITE_RESTORE_ID, env.MEDIA_OFFSITE_BACKUP_MANIFEST_PATH);
  validateApprovedNeonStagingStorageIdentity({
    endpoint: env.NEON_STORAGE_ENDPOINT,
    region: env.NEON_STORAGE_REGION,
    bucket: env.NEON_STORAGE_BUCKET,
    accessKeyId: env.NEON_STORAGE_ACCESS_KEY_ID,
    secretAccessKey: env.NEON_STORAGE_SECRET_ACCESS_KEY
  });
  return true;
}

async function main() {
  validateMediaRestoreRecoveryEnvironment();
  const journalStorage = createCloudflareR2Storage({ bucket: process.env.R2_BACKUP_BUCKET });
  const destinationStorage = createNeonObjectStorage();
  const journalPath = deriveJournalPath(process.env.MEDIA_OFFSITE_RESTORE_ID, process.env.MEDIA_OFFSITE_BACKUP_MANIFEST_PATH);
  const expectedJournalSha256 = process.env.MEDIA_OFFSITE_RESTORE_JOURNAL_SHA256 || null;
  const receipt = await recoverInterruptedMediaOffsiteRestore({
    journalStorage, destinationStorage, journalPath, expectedJournalSha256,
    expectedManifestSha256: process.env.MEDIA_OFFSITE_BACKUP_MANIFEST_SHA256,
    expectedRecoveryPointId: process.env.MEDIA_OFFSITE_EXPECTED_RECOVERY_POINT_ID || null
  });
  const outputPath = resolve(process.env.MEDIA_OFFSITE_RESTORE_RECOVERY_OUTPUT || "reports/media-offsite-restore-recovery.json");
  await mkdir(dirname(outputPath), { recursive: true });
  await writeFile(outputPath, JSON.stringify(receipt, null, 2) + "\n", { encoding: "utf8", flag: "wx" });
  process.stdout.write(JSON.stringify(receipt) + "\n");
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(async error => {
    const code = typeof error?.code === "string" && /^[A-Z0-9_]{1,100}$/.test(error.code)
      ? error.code : "MEDIA_OFFSITE_RESTORE_RECOVERY_FAILED";
    const outputPath = resolve(process.env.MEDIA_OFFSITE_RESTORE_RECOVERY_OUTPUT || "reports/media-offsite-restore-recovery.json");
    try {
      await mkdir(dirname(outputPath), { recursive: true });
      await writeFile(outputPath, JSON.stringify({ status: "recovery_failed", completedAt: new Date().toISOString(), errorCode: code,
        restoreId: process.env.MEDIA_OFFSITE_RESTORE_ID || null,
        manifestPath: process.env.MEDIA_OFFSITE_BACKUP_MANIFEST_PATH || null,
        manifestSha256: process.env.MEDIA_OFFSITE_BACKUP_MANIFEST_SHA256 || null,
        recoveryPointId: process.env.MEDIA_OFFSITE_EXPECTED_RECOVERY_POINT_ID || null }, null, 2) + "\n",
      { encoding: "utf8", flag: "wx" });
    } catch {}
    process.stderr.write("MEDIA_OFFSITE_RESTORE_RECOVERY_FAILED " + code + "\n");
    process.exitCode = 1;
  });
}
