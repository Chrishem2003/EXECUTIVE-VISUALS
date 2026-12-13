import { mkdir, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { createCloudflareR2Storage } from "../server/cloudflare-r2-storage.mjs";
import { createNeonObjectStorage } from "../server/neon-object-storage.mjs";
import { validateApprovedNeonStagingStorageIdentity } from "../server/neon-staging-storage-identity.mjs";
import { runMediaOffsiteBackup } from "../server/media-offsite-backup.mjs";

const REQUIRED = [
  "NEON_STORAGE_ENDPOINT", "NEON_STORAGE_REGION", "NEON_STORAGE_ACCESS_KEY_ID",
  "NEON_STORAGE_SECRET_ACCESS_KEY", "NEON_STORAGE_BUCKET",
  "R2_ACCOUNT_ID", "R2_ACCESS_KEY_ID", "R2_SECRET_ACCESS_KEY", "R2_BACKUP_BUCKET", "R2_BACKUP_BUCKET_PRIVACY_CONFIRMATION"
];

export function validateMediaBackupEnvironment(env = process.env) {
  const missing = REQUIRED.filter(name => !String(env[name] || "").trim());
  if (missing.length) throw new Error("Missing required media backup settings: " + missing.join(", "));
  if (env.MEDIA_OFFSITE_BACKUP_ENABLED !== "true" ||
      env.MEDIA_OFFSITE_BACKUP_CONFIRMATION !== "COPY_STAGING_MEDIA_TO_INDEPENDENT_PRIVATE_R2_BUCKET") {
    throw new Error("Media offsite backup requires explicit staging copy confirmation.");
  }
  if (env.NEON_STORAGE_BUCKET !== "executive-visuals-media" ||
      env.R2_BACKUP_BUCKET !== "executive-visuals-backups" ||
      env.R2_BACKUP_BUCKET_PRIVACY_CONFIRMATION !== "PRIVATE_BUCKET_VERIFIED_IN_CLOUDFLARE_DASHBOARD") {
    throw new Error("Media backup bucket identities do not match the approved staging source and dedicated backup bucket.");
  }
  if (env.MEDIA_OFFSITE_RECOVERY_POINT_ID && !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(env.MEDIA_OFFSITE_RECOVERY_POINT_ID)) {
    throw new Error("Coordinated media recovery point ID must be a UUID.");
  }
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
  validateMediaBackupEnvironment();
  const source = createNeonObjectStorage();
  const destination = createCloudflareR2Storage({
    bucket: process.env.R2_BACKUP_BUCKET,
    maxBytes: 250 * 1024 * 1024
  });
  const maxTotalBytes = Number(process.env.MEDIA_OFFSITE_BACKUP_MAX_BYTES || 8_000_000_000);
  const maxObjects = Number(process.env.MEDIA_OFFSITE_BACKUP_MAX_OBJECTS || 10000);
  const receipt = await runMediaOffsiteBackup({ sourceStorage: source, destinationStorage: destination, maxTotalBytes, maxObjects, recoveryPointId: process.env.MEDIA_OFFSITE_RECOVERY_POINT_ID || null });
  const outputPath = process.env.MEDIA_OFFSITE_BACKUP_OUTPUT || "reports/media-offsite-backup.json";
  const absolute = resolve(outputPath);
  await mkdir(dirname(absolute), { recursive: true });
  await writeFile(absolute, JSON.stringify(receipt, null, 2) + "\n", { encoding: "utf8", flag: "wx" });
  process.stdout.write(JSON.stringify(receipt) + "\n");
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(error => {
    const code = typeof error?.code === "string" && /^[A-Z0-9_]{1,100}$/.test(error.code)
      ? error.code : "MEDIA_OFFSITE_BACKUP_FAILED";
    process.stderr.write("MEDIA_OFFSITE_BACKUP_FAILED " + code + "\n");
    if (Array.isArray(error?.cleanupErrors) && error.cleanupErrors.length) {
      process.stderr.write("MEDIA_OFFSITE_BACKUP_CLEANUP_ERRORS " + error.cleanupErrors.join(",") + "\n");
    }
    process.exitCode = 1;
  });
}
