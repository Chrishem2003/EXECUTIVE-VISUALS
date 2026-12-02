import { mkdir, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { buildUnifiedDisasterRecoveryReadinessReport } from "../server/unified-disaster-recovery-readiness.mjs";

const REQUIRED_MEDIA_SETTINGS=[
  "R2_ACCOUNT_ID","R2_ACCESS_KEY_ID","R2_SECRET_ACCESS_KEY",
  "R2_BACKUP_BUCKET","R2_BACKUP_BUCKET_PRIVACY_CONFIRMATION"
];

export function validateUnifiedDisasterRecoveryEnvironment(env=process.env){
  if(env.NEON_RECOVERY_AUDIT_ENABLED!=="true"||
     env.NEON_RECOVERY_AUDIT_CONFIRMATION!=="RUN_READ_ONLY_NEON_RECOVERY_AUDIT"){
    throw new Error("Unified recovery audit requires explicit read-only staging confirmation.");
  }
  if(env.EXECUTIVE_VISUALS_RECOVERY_AUDIT_HOLD_LIFTED!=="true"){
    throw new Error("issue #953 recovery safety hold must be explicitly lifted before the unified audit can run.");
  }
  if(env.NEON_RECOVERY_PROJECT_ID!=="hidden-boat-85273783"||
     env.NEON_RECOVERY_BRANCH_ID!=="br-rapid-cherry-bemy096c"||
     env.NEON_RECOVERY_REGION!=="aws-us-east-2"){
    throw new Error("Unified recovery audit must target the exact approved isolated Neon staging branch.");
  }
  if(typeof env.NEON_API_KEY!=="string"||env.NEON_API_KEY.trim().length<16){
    throw new Error("Neon API key is required for the read-only recovery audit.");
  }
  const missing=REQUIRED_MEDIA_SETTINGS.filter(name=>!String(env[name]||"").trim());
  if(missing.length)throw new Error("Missing required media backup audit settings: "+missing.join(", "));
  if(env.MEDIA_BACKUP_AUDIT_ENABLED!=="true"||
     env.MEDIA_BACKUP_AUDIT_CONFIRMATION!=="RUN_READ_ONLY_MEDIA_BACKUP_AUDIT"){
    throw new Error("Media backup audit requires explicit read-only audit confirmation.");
  }
  if(env.R2_BACKUP_BUCKET!=="executive-visuals-backups"||
     env.R2_BACKUP_BUCKET_PRIVACY_CONFIRMATION!=="PRIVATE_BUCKET_VERIFIED_IN_CLOUDFLARE_DASHBOARD"){
    throw new Error("Media backup audit requires the approved private staging and offsite bucket identities.");
  }
  if(env.MEDIA_BACKUP_AUDIT_VERIFY_OBJECTS==="true"&&
     env.MEDIA_BACKUP_AUDIT_FULL_VERIFY_CONFIRMATION!=="DOWNLOAD_AND_VERIFY_EVERY_BACKUP_OBJECT"){
    throw new Error("Full object read-back requires separate explicit confirmation.");
  }
  const maxAgeHours=Number(env.MEDIA_BACKUP_AUDIT_MAX_AGE_HOURS||24);
  const maxTotalBytes=Number(env.MEDIA_BACKUP_AUDIT_MAX_BYTES||8_000_000_000);
  if(!Number.isFinite(maxAgeHours)||maxAgeHours<=0||maxAgeHours>8760||
     !Number.isSafeInteger(maxTotalBytes)||maxTotalBytes<=0){
    throw new Error("Unified media backup audit limits are invalid.");
  }
  return true;
}

async function main(){
  validateUnifiedDisasterRecoveryEnvironment();
  let neonAudit,cloudflareStorage,mediaAudit;
  try{
    [{runNeonRecoveryReadinessAudit:neonAudit},{createCloudflareR2Storage:cloudflareStorage},{auditMediaOffsiteBackup:mediaAudit}]=await Promise.all([
      import("./audit-neon-recovery-readiness.mjs"),
      import("../server/cloudflare-r2-storage.mjs"),
      import("../server/media-backup-audit.mjs")
    ]);
  }catch{
    throw new Error("Required read-only Neon and media audit adapters are not present. Merge and verify the Batch 237 recovery adapters before running this workflow.");
  }
  const postgresReport=await neonAudit({env:process.env});
  const storage=cloudflareStorage({bucket:process.env.R2_BACKUP_BUCKET});
  const reportMedia=await mediaAudit({
    backupStorage:storage,
    maxAgeSeconds:Math.floor(Number(process.env.MEDIA_BACKUP_AUDIT_MAX_AGE_HOURS||24)*3600),
    maxTotalBytes:Number(process.env.MEDIA_BACKUP_AUDIT_MAX_BYTES||8_000_000_000),
    verifyObjects:process.env.MEDIA_BACKUP_AUDIT_VERIFY_OBJECTS==="true"
  });
  const report=buildUnifiedDisasterRecoveryReadinessReport({postgresReport,mediaReport:reportMedia});
  const outputPath=resolve(process.env.UNIFIED_RECOVERY_AUDIT_OUTPUT||"reports/unified-disaster-recovery-readiness.json");
  await mkdir(dirname(outputPath),{recursive:true});
  await writeFile(outputPath,JSON.stringify(report,null,2)+"\n",{encoding:"utf8",flag:"wx"});
  process.stdout.write(JSON.stringify(report)+"\n");
  if(report.status==="blocked")process.exitCode=1;
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  main().catch(error=>{
    const code=typeof error?.code==="string"&&/^[A-Z0-9_]{1,100}$/.test(error.code)?"UNIFIED_RECOVERY_AUDIT_FAILED": "UNIFIED_RECOVERY_AUDIT_FAILED";
    process.stderr.write("UNIFIED_RECOVERY_AUDIT_FAILED "+code+"\n");
    process.exitCode=1;
  });
}
