const TARGET=Object.freeze({
  projectId:"hidden-boat-85273783",
  branchId:"br-rapid-cherry-bemy096c",
  branchName:"staging",
  region:"aws-us-east-2"
});
const SOURCE=Object.freeze({provider:"neon-object-storage",bucket:"executive-visuals-media"});
const DESTINATION=Object.freeze({provider:"cloudflare-r2",bucket:"executive-visuals-backups"});
const TERMINAL_MEDIA_FAILURES=new Set(["missing","integrity_failure","over_budget"]);

function gate(code,severity,details=null){
 return details?{code,severity,details}:{code,severity};
}
function finiteNonNegative(value){
 const number=Number(value);
 return Number.isFinite(number)&&number>=0?number:null;
}
function assertTarget(postgresReport){
 const target=postgresReport?.target;
 if(postgresReport?.auditType!=="read-only-neon-recovery-readiness"||
    target?.projectId!==TARGET.projectId||target?.branchId!==TARGET.branchId||
    target?.branchName!==TARGET.branchName||target?.region!==TARGET.region){
  throw new Error("PostgreSQL recovery evidence must match the approved isolated staging target.");
 }
}
function assertMediaIdentity(mediaReport){
 if(mediaReport?.auditType!=="executive-visuals-media-backup-freshness"||
    mediaReport?.source?.provider!==SOURCE.provider||mediaReport?.source?.bucket!==SOURCE.bucket||
    mediaReport?.destination?.provider!==DESTINATION.provider||mediaReport?.destination?.bucket!==DESTINATION.bucket){
  throw new Error("Media recovery evidence must match the approved staging and offsite bucket identities.");
 }
}

export function buildUnifiedDisasterRecoveryReadinessReport({
 postgresReport,mediaReport,auditedAt=new Date()
}={}){
 if(!(auditedAt instanceof Date)||!Number.isFinite(auditedAt.getTime())){
  throw new Error("Unified recovery audit timestamp must be a valid Date.");
 }
 assertTarget(postgresReport);
 assertMediaIdentity(mediaReport);

 const db=postgresReport.postgres||{};
 const mediaRpo=mediaReport.rpo||{};
 const integrity=mediaReport.integrity||{};
 const usage=mediaReport.bucketUsage||{};
 const historyRetentionSeconds=finiteNonNegative(db.historyRetentionSeconds);
 const snapshotAgeSeconds=finiteNonNegative(db.latestSnapshot?.ageSeconds);
 const mediaBackupAgeSeconds=finiteNonNegative(mediaRpo.ageSeconds);
 const mediaRpoTargetSeconds=finiteNonNegative(mediaRpo.targetSeconds);
 const gates=[];

 for(const item of Array.isArray(postgresReport.gates)?postgresReport.gates:[]){
  if(item?.code==="OBJECT_STORAGE_OFF_PLATFORM_BACKUP_NOT_ASSESSED"||
     item?.code==="RECOVERY_TIME_OBJECTIVE_NOT_MEASURED")continue;
  if(typeof item?.code==="string")gates.push(gate(item.code,item.severity==="critical"?"critical":"warning"));
 }
 if(historyRetentionSeconds===null||historyRetentionSeconds<21600){
  gates.push(gate("POSTGRES_HISTORY_BELOW_STAGING_FLOOR","critical"));
 }else if(historyRetentionSeconds<604800){
  gates.push(gate("POSTGRES_HISTORY_BELOW_SEVEN_DAY_TARGET","warning"));
 }
 if(db.latestSnapshotWithin24Hours!==true||snapshotAgeSeconds===null){
  gates.push(gate("LATEST_POSTGRES_SNAPSHOT_NOT_FRESH","warning"));
 }
 if(!Array.isArray(db.automaticSnapshotSchedule)||db.automaticSnapshotSchedule.length===0){
  gates.push(gate("AUTOMATED_POSTGRES_SNAPSHOT_SCHEDULE_MISSING","warning"));
 }

 const mediaStatus=String(mediaReport.status||"missing");
 if(TERMINAL_MEDIA_FAILURES.has(mediaStatus)){
  const code=mediaStatus==="missing"?"OFFSITE_MEDIA_BACKUP_MISSING":
    mediaStatus==="integrity_failure"?"OFFSITE_MEDIA_BACKUP_INTEGRITY_FAILED":"OFFSITE_MEDIA_BACKUP_BUDGET_EXCEEDED";
  gates.push(gate(code,"critical"));
 }else if(mediaStatus==="stale"||mediaRpo.status==="stale"||
          (mediaBackupAgeSeconds!==null&&mediaRpoTargetSeconds!==null&&mediaBackupAgeSeconds>mediaRpoTargetSeconds)){
  gates.push(gate("OFFSITE_MEDIA_BACKUP_EXCEEDS_RPO_TARGET","warning"));
 }else if(mediaStatus!=="fresh"){
  gates.push(gate("OFFSITE_MEDIA_BACKUP_STATUS_UNVERIFIED","critical"));
 }
 if(usage.withinBudget!==true){
  if(!gates.some(item=>item.code==="OFFSITE_MEDIA_BACKUP_BUDGET_EXCEEDED"))gates.push(gate("OFFSITE_MEDIA_BACKUP_BUDGET_EXCEEDED","critical"));
 }
 if(integrity.mode!=="full-sha256-readback"){
  gates.push(gate("OFFSITE_MEDIA_BACKUP_FULL_READBACK_NOT_VERIFIED","warning"));
 }
 if(Number(integrity.missingObjectCount||0)>0||Number(integrity.mismatchObjectCount||0)>0){
  if(!gates.some(item=>item.code==="OFFSITE_MEDIA_BACKUP_INTEGRITY_FAILED"))gates.push(gate("OFFSITE_MEDIA_BACKUP_INTEGRITY_FAILED","critical"));
 }
 if(!mediaReport.latestBackup?.backupId){
  if(!gates.some(item=>item.code==="OFFSITE_MEDIA_BACKUP_MISSING"))gates.push(gate("OFFSITE_MEDIA_BACKUP_MISSING","critical"));
 }
 gates.push(gate("RECOVERY_TIME_OBJECTIVE_NOT_MEASURED","warning"));

 if(postgresReport.status==="blocked")gates.push(gate("POSTGRES_RECOVERY_READINESS_BLOCKED","critical"));
 const blocked=gates.some(item=>item.severity==="critical");
 const nextActions=[];
 if(mediaStatus==="stale"||gates.some(item=>item.code==="OFFSITE_MEDIA_BACKUP_EXCEEDS_RPO_TARGET")){
  nextActions.push("Run a new verified staging media offsite backup and confirm its manifest, object checksums and RPO age.");
 }
 if(TERMINAL_MEDIA_FAILURES.has(mediaStatus)||usage.withinBudget===false||
    Number(integrity.missingObjectCount||0)>0||Number(integrity.mismatchObjectCount||0)>0){
  nextActions.push("Resolve the media backup availability, integrity and storage-budget findings before relying on offsite recovery.");
 }
 if(db.latestSnapshotWithin24Hours!==true){
  nextActions.push("Capture and verify a fresh Neon snapshot for the approved isolated staging branch.");
 }
 nextActions.push("Complete an isolated PostgreSQL and media restore drill, validate tenant references, and record the measured end-to-end recovery time.");

 return {
  schemaVersion:1,
  auditType:"executive-visuals-unified-disaster-recovery-readiness",
  auditedAt:auditedAt.toISOString(),
  status:blocked?"blocked":"attention_required",
  launchReady:false,
  database:{
   projectId:TARGET.projectId,branchId:TARGET.branchId,branchName:TARGET.branchName,region:TARGET.region,
   historyRetentionSeconds,historyRetentionHours:historyRetentionSeconds===null?null:historyRetentionSeconds/3600,
   latestSnapshotAgeSeconds:snapshotAgeSeconds,latestSnapshotWithin24Hours:db.latestSnapshotWithin24Hours===true,
   automaticSnapshotSchedule:Array.isArray(db.automaticSnapshotSchedule)?db.automaticSnapshotSchedule:[]
  },
  media:{
   status:mediaStatus,source:{...SOURCE},destination:{...DESTINATION},
   latestBackupId:mediaReport.latestBackup?.backupId||null,
   objectCount:finiteNonNegative(mediaReport.latestBackup?.objectCount),
   totalBytes:finiteNonNegative(mediaReport.latestBackup?.totalBytes),
   rpoTargetSeconds:mediaRpoTargetSeconds,ageSeconds:mediaBackupAgeSeconds,
   integrity:{
    mode:typeof integrity.mode==="string"?integrity.mode:"unknown",
    checkedObjectCount:finiteNonNegative(integrity.checkedObjectCount),
    missingObjectCount:finiteNonNegative(integrity.missingObjectCount)??0,
    mismatchObjectCount:finiteNonNegative(integrity.mismatchObjectCount)??0
   },
   bucketUsage:{
    objectCount:finiteNonNegative(usage.objectCount),totalBytes:finiteNonNegative(usage.totalBytes),
    maxTotalBytes:finiteNonNegative(usage.maxTotalBytes),withinBudget:usage.withinBudget===true
   }
  },
  recoveryObjectives:{
   postgresSnapshotAgeSeconds:snapshotAgeSeconds,
   mediaBackupAgeSeconds,
   mediaBackupRpoTargetSeconds:mediaRpoTargetSeconds,
   recoveryTimeObjectiveStatus:"not_measured_full_restore_drill_required"
  },
  gates,
  nextActions
 };
}
