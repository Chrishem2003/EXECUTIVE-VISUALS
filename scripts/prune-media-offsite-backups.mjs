import { mkdir, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { createCloudflareR2Storage } from "../server/cloudflare-r2-storage.mjs";
import { pruneMediaOffsiteBackups } from "../server/media-backup-retention.mjs";

const REQUIRED = ["R2_ACCOUNT_ID", "R2_ACCESS_KEY_ID", "R2_SECRET_ACCESS_KEY", "R2_BACKUP_BUCKET", "R2_BACKUP_BUCKET_PRIVACY_CONFIRMATION"];

export function validateMediaBackupRetentionEnvironment(env = process.env) {
  const missing = REQUIRED.filter(name => !String(env[name] || "").trim());
  if (missing.length) throw new Error("Missing required media backup retention settings: " + missing.join(", "));
  if (env.MEDIA_BACKUP_RETENTION_ENABLED !== "true" ||
      env.MEDIA_BACKUP_RETENTION_CONFIRMATION !== "CREATE_READ_ONLY_RETENTION_PLAN") {
    throw new Error("Media backup retention requires explicit plan confirmation.");
  }
  if (env.R2_BACKUP_BUCKET !== "executive-visuals-backups" ||
      env.R2_BACKUP_BUCKET_PRIVACY_CONFIRMATION !== "PRIVATE_BUCKET_VERIFIED_IN_CLOUDFLARE_DASHBOARD") {
    throw new Error("Media backup retention requires the approved private R2 bucket.");
  }
  if (env.MEDIA_BACKUP_RETENTION_APPLY === "true" &&
      env.MEDIA_BACKUP_RETENTION_DELETE_CONFIRMATION !== "DELETE_ONLY_UNREFERENCED_BACKUP_OBJECTS_AND_EXPIRED_MANIFESTS") {
    throw new Error("Deleting expired backup objects requires a separate explicit confirmation.");
  }
  return true;
}

async function main() {
  validateMediaBackupRetentionEnvironment();
  const minimumAgeDays = Number(process.env.MEDIA_BACKUP_RETENTION_MINIMUM_AGE_DAYS || 30);
  const keepLatestCount = Number(process.env.MEDIA_BACKUP_RETENTION_KEEP_LATEST_COUNT || 7);
  if (!Number.isInteger(minimumAgeDays) || minimumAgeDays < 7 || minimumAgeDays > 3650 ||
      !Number.isInteger(keepLatestCount) || keepLatestCount < 1 || keepLatestCount > 100) {
    throw new Error("Media backup retention age or manifest count is invalid.");
  }
  const storage = createCloudflareR2Storage({ bucket: process.env.R2_BACKUP_BUCKET });
  const report = await pruneMediaOffsiteBackups({
    backupStorage: storage,
    apply: process.env.MEDIA_BACKUP_RETENTION_APPLY === "true",
    confirmation: process.env.MEDIA_BACKUP_RETENTION_DELETE_CONFIRMATION || "",
    keepLatestCount,
    minimumAgeSeconds: minimumAgeDays * 24 * 60 * 60,
    maxBucketBytes: 8_000_000_000
  });
  const outputPath = process.env.MEDIA_BACKUP_RETENTION_OUTPUT || "reports/media-backup-retention.json";
  const absolute = resolve(outputPath);
  await mkdir(dirname(absolute), { recursive: true });
  await writeFile(absolute, JSON.stringify(report, null, 2) + "\n", { encoding: "utf8", flag: "wx" });
  process.stdout.write(JSON.stringify(report) + "\n");
  if (report.status === "partial_failure") {
    throw Object.assign(new Error("One or more approved backup retention deletions could not be confirmed."), { code: "MEDIA_BACKUP_RETENTION_PARTIAL_FAILURE" });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(error => {
    const code = typeof error?.code === "string" && /^[A-Z0-9_]{1,100}$/.test(error.code)
      ? error.code : "MEDIA_BACKUP_RETENTION_FAILED";
    process.stderr.write("MEDIA_BACKUP_RETENTION_FAILED " + code + "\n");
    process.exitCode = 1;
  });
}
