import { mkdir, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { createCloudflareR2Storage } from "../server/cloudflare-r2-storage.mjs";
import { auditMediaOffsiteBackup } from "../server/media-backup-audit.mjs";

const REQUIRED = ["R2_ACCOUNT_ID", "R2_ACCESS_KEY_ID", "R2_SECRET_ACCESS_KEY", "R2_BACKUP_BUCKET", "R2_BACKUP_BUCKET_PRIVACY_CONFIRMATION"];

export function validateMediaBackupAuditEnvironment(env = process.env) {
  const missing = REQUIRED.filter(name => !String(env[name] || "").trim());
  if (missing.length) throw new Error("Missing required media backup audit settings: " + missing.join(", "));
  if (env.MEDIA_BACKUP_AUDIT_ENABLED !== "true" ||
      env.MEDIA_BACKUP_AUDIT_CONFIRMATION !== "RUN_READ_ONLY_MEDIA_BACKUP_AUDIT") {
    throw new Error("Media backup audit requires explicit read-only audit confirmation.");
  }
  if (env.R2_BACKUP_BUCKET !== "executive-visuals-backups" ||
      env.R2_BACKUP_BUCKET_PRIVACY_CONFIRMATION !== "PRIVATE_BUCKET_VERIFIED_IN_CLOUDFLARE_DASHBOARD") {
    throw new Error("Media backup audit requires the approved private R2 backup bucket.");
  }
  if (env.MEDIA_BACKUP_AUDIT_VERIFY_OBJECTS === "true" &&
      env.MEDIA_BACKUP_AUDIT_FULL_VERIFY_CONFIRMATION !== "DOWNLOAD_AND_VERIFY_EVERY_BACKUP_OBJECT") {
    throw new Error("Full object read-back requires separate explicit confirmation.");
  }
  return true;
}

async function main() {
  validateMediaBackupAuditEnvironment();
  const storage = createCloudflareR2Storage({ bucket: process.env.R2_BACKUP_BUCKET });
  const maxAgeHours = Number(process.env.MEDIA_BACKUP_AUDIT_MAX_AGE_HOURS || 24);
  if (!Number.isFinite(maxAgeHours) || maxAgeHours <= 0 || maxAgeHours > 8760) {
    throw new Error("Media backup audit age threshold must be greater than zero and no more than one year.");
  }
  const maxAgeSeconds = Math.floor(maxAgeHours * 3600);
  const maxTotalBytes = Number(process.env.MEDIA_BACKUP_AUDIT_MAX_BYTES || 8_000_000_000);
  const verifyObjects = process.env.MEDIA_BACKUP_AUDIT_VERIFY_OBJECTS === "true";
  const report = await auditMediaOffsiteBackup({ backupStorage: storage, maxAgeSeconds, maxTotalBytes, verifyObjects });
  const outputPath = process.env.MEDIA_BACKUP_AUDIT_OUTPUT || "reports/media-backup-audit.json";
  const absolute = resolve(outputPath);
  await mkdir(dirname(absolute), { recursive: true });
  await writeFile(absolute, JSON.stringify(report, null, 2) + "\n", { encoding: "utf8", flag: "wx" });
  process.stdout.write(JSON.stringify(report) + "\n");
  if (report.status !== "fresh") {
    throw Object.assign(new Error("Media backup audit did not meet freshness, integrity and storage-budget requirements."), { code: "MEDIA_BACKUP_AUDIT_" + report.status.toUpperCase() });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(error => {
    const code = typeof error?.code === "string" && /^[A-Z0-9_]{1,100}$/.test(error.code)
      ? error.code : "MEDIA_BACKUP_AUDIT_FAILED";
    process.stderr.write("MEDIA_BACKUP_AUDIT_FAILED " + code + "\n");
    process.exitCode = 1;
  });
}
