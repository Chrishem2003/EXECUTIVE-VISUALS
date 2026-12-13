import { mkdir, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { createCloudflareR2Storage } from "../server/cloudflare-r2-storage.mjs";
import { auditMediaOffsiteBackup } from "../server/media-backup-audit.mjs";
import { buildUnifiedDisasterRecoveryReadinessReport } from "../server/unified-disaster-recovery-readiness.mjs";
import { runNeonRecoveryReadinessAudit, validateNeonRecoveryAuditTarget } from "./audit-neon-recovery-readiness.mjs";
import { validateMediaBackupAuditEnvironment } from "./audit-media-offsite-backup.mjs";

export function validateUnifiedDisasterRecoveryEnvironment(env = process.env) {
  validateNeonRecoveryAuditTarget(env);
  validateMediaBackupAuditEnvironment(env);
  if (!String(env.NEON_API_KEY || "").trim() || !String(env.R2_ACCOUNT_ID || "").trim()) {
    throw new Error("Unified disaster recovery audit requires both approved Neon and Cloudflare account identities.");
  }
  return true;
}

async function main() {
  validateUnifiedDisasterRecoveryEnvironment();
  const maxAgeHours = Number(process.env.MEDIA_BACKUP_AUDIT_MAX_AGE_HOURS || 24);
  if (!Number.isFinite(maxAgeHours) || maxAgeHours <= 0 || maxAgeHours > 8760) {
    throw new Error("Unified disaster recovery media RPO threshold must be greater than zero and no more than one year.");
  }
  const auditTime = new Date();
  const now = () => auditTime;
  const postgresReport = await runNeonRecoveryReadinessAudit({ env: process.env, now });
  const storage = createCloudflareR2Storage({ bucket: process.env.R2_BACKUP_BUCKET });
  const mediaReport = await auditMediaOffsiteBackup({
    backupStorage: storage,
    now,
    maxAgeSeconds: Math.floor(maxAgeHours * 3600),
    maxTotalBytes: Number(process.env.MEDIA_BACKUP_AUDIT_MAX_BYTES || 8_000_000_000),
    verifyObjects: process.env.MEDIA_BACKUP_AUDIT_VERIFY_OBJECTS === "true"
  });
  const report = buildUnifiedDisasterRecoveryReadinessReport({ postgresReport, mediaReport, auditedAt: auditTime });
  const outputDir = resolve(process.env.UNIFIED_DISASTER_RECOVERY_OUTPUT_DIR || "reports");
  await mkdir(outputDir, { recursive: true });
  await writeFile(resolve(outputDir, "neon-recovery-readiness.json"), JSON.stringify(postgresReport, null, 2) + "\n", { encoding: "utf8", flag: "wx" });
  await writeFile(resolve(outputDir, "media-backup-audit.json"), JSON.stringify(mediaReport, null, 2) + "\n", { encoding: "utf8", flag: "wx" });
  await writeFile(resolve(outputDir, "unified-disaster-recovery-readiness.json"), JSON.stringify(report, null, 2) + "\n", { encoding: "utf8", flag: "wx" });
  process.stdout.write(JSON.stringify(report) + "\n");
  if (report.status === "blocked") {
    throw Object.assign(new Error("Unified disaster recovery readiness is blocked by one or more critical database or media recovery gates."), { code: "UNIFIED_DISASTER_RECOVERY_BLOCKED" });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(error => {
    const code = typeof error?.code === "string" && /^[A-Z0-9_]{1,100}$/.test(error.code)
      ? error.code : "UNIFIED_DISASTER_RECOVERY_AUDIT_FAILED";
    process.stderr.write("UNIFIED_DISASTER_RECOVERY_AUDIT_FAILED " + code + "\n");
    process.exitCode = 1;
  });
}
