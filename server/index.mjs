import { createServer } from "node:http";
import { createNeonPostgresPool } from "./neon-postgres-pool.mjs";
import { createCorePostgresProjectRepository } from "./core-postgres-project-repository.mjs";
import { createCorePostgresProjectApi } from "./core-postgres-project-api.mjs";
import { generateCreativeDirection } from "./creative-director.mjs";
import { generateStoryboard } from "./storyboard-compiler.mjs";
import { createHash, randomBytes, randomUUID, scryptSync, timingSafeEqual } from "node:crypto";
import { createReadStream, createWriteStream, existsSync, statSync } from "node:fs";
import { mkdir, unlink, open, readFile, stat, realpath, mkdtemp, rm } from "node:fs/promises";
import { dirname, extname, join, resolve, basename, sep, relative, isAbsolute } from "node:path";
import { pipeline } from "node:stream/promises";
import { Transform } from "node:stream";
import { tmpdir } from "node:os";
import { createSqliteConsistentBackup } from "../scripts/sqlite-consistent-backup.mjs";
import { createSqliteBackupArchiveStream, sqliteBackupArchiveNames } from "./sqlite-backup-archive.mjs";
import { evaluateLocalAssetUploadPolicy } from "./local-asset-upload-policy.mjs";
import { openDatabase, audit, addJobEvent, getOwnedProject, getOwnedAsset, getProjectAccess, canWriteProject, getAccessibleAsset, json, parseJson } from "./db.mjs";
import { executeMediaJob, executableAvailable } from "./media.mjs";
import { createWaveformCache } from "./waveform-cache.mjs";
import { createRealEsrganAdapter } from "./ai-upscale-engine.mjs";
import { createFlashVsrAdapter } from "./flashvsr-adapter.mjs";
import { loadUpscaleQualityEvidence } from "./upscale-quality-evidence.mjs";
import { createBatchIdempotencyKeys, inspectBatchReplay } from "./batch-idempotency.mjs";
import { normalizeMediaBatchRequest, inspectMediaBatchReplay } from "./media-batch.mjs";
import { validateWorkflowGraph, planWorkflowTarget } from "./workflow-validation.mjs";
import { validateTimelineDocument } from "./timeline-validation.mjs";
import { executeWorkflowRun } from "./workflow-executor.mjs";
import { resumeCompletedCloudVideoWorkflows } from "./workflow-cloud-video-resumer.mjs";
import { claimNextJob, completeJob, recoverExpiredJobs, renewJobLease } from "./queue.mjs";
import { createCloudQueue } from "./cloud-queue.mjs";
import { sanitizeCreativeWorkspaceDocument } from "./workspace-documents.mjs";
import { importResearchUrl, importProductPage } from "./research-import.mjs";
import { getProviderCatalog } from "./provider-registry.mjs";
import { buildCreativeProviderMarketplace } from "./creative-provider-marketplace.mjs";
import { resolveFalModelPricing } from "./fal-model-pricing.mjs";
import { buildAdminProviderReadiness, buildAdminProviderReadinessSummary } from "./admin-operations.mjs";
import { getProviderCapabilityAtlas } from "./provider-capability-atlas.mjs";
import { estimateVideoGenerationCost, estimateVideoProductionCost, parseVideoPricingCatalog } from "./video-cost-estimator.mjs";
import { preflightVideoProduction } from "./video-shot-preflight.mjs";
import { adviseVideoModels } from "./video-model-advisor.mjs";
import { planVideoEditRoutes } from "./video-edit-route-planner.mjs";
import { initializeProductionRoutingPolicyRegistry,createProductionRoutingPolicy,publishProductionRoutingPolicy,retireProductionRoutingPolicy,listProductionRoutingPolicies,planVideoEditWithProductionPolicy,listProductionRoutingDecisions,listProductionRoutingPolicyEvents } from "./production-routing-policy-registry.mjs";
import { planVideoEditSession } from "./video-edit-session-planner.mjs";
import { planVideoFinishingWorkflow } from "./video-finishing-workflow-planner.mjs";
import { buildVideoGenerationApproval } from "./video-generation-approval.mjs";
import { ensureRemoteUsageTable, getRemoteUsagePolicy } from "./usage-guardrails.mjs";
import { createCloudTimelineApi } from "./cloud-timeline-api.mjs";
import { resolveSupabaseServerKey } from "./supabase-server-credentials.mjs";
import { resolveCloudMediaMaxUploadBytes } from "./cloud-upload-limits.mjs";
import { buildCloudMediaHealth } from "./cloud-media-health.mjs";
import { createCloudAssetAuthorizer } from "./cloud-asset-auth.mjs";
import { createCloudPublicationAuditApi } from "./cloud-publication-audit-api.mjs";
import { createCloudVideoGenerationRepositories } from "./cloud-video-generation-repositories.mjs";
import { createCloudVideoGenerationDispatch } from "./cloud-video-generation-dispatch.mjs";
import { createSubscriptionEntitlementReader } from "./subscription-entitlements.mjs";
import { createNeonStagingApprovalDispatch } from "./neon-staging-application-runtime.mjs";
import { createNeonStagingReadinessProbe } from "./neon-staging-readiness-probe.mjs";
import { startEmbeddedNeonStagingWorker } from "./embedded-neon-staging-worker-runtime.mjs";
import { assertNeonStagingStorageCompatibility } from "./neon-staging-storage-compatibility.mjs";
import { selectVideoApprovalDispatch } from "./video-approval-dispatch-selection.mjs";
import { createCustomerCreditQuotePolicy } from "./customer-credit-quote-policy.mjs";
import { listNeonWorkflowRuns, getNeonWorkflowRun, approveNeonWorkflowRun, cancelNeonWorkflowRun } from "./neon-workflow-execution-http.mjs";
import { resolveCustomerCreditPolicy, quoteCustomerCredits as quoteCustomerCreditsFromEstimate, parseVideoModelQualityEvidence, compareCommercialProductionCandidates } from "./customer-credit-economics.mjs";
import { validateSrt, validateWebVtt } from "./caption-validation.mjs";
import { createAssetProvenanceRecord, verifyAssetProvenanceRecord } from "./provenance.mjs";
import { verifyC2paAsset } from "./c2pa-verification.mjs";
import { captureReviewAssetVersion, reviewAssetVersionStatus } from "./review-asset-version.mjs";
import { ensureTransformationPlanSchema, createTransformationPlan, approveTransformationPlan, listTransformationPlans, getTransformationPlan } from "./transformation-plans.mjs";
import { createNeonTransformationApi } from "./neon-transformation-api.mjs";
import { signInWithSupabasePassword, signUpWithSupabasePassword, refreshSupabaseSession, getSupabaseUser, revokeSupabaseSession, revokeSupabaseSessionGlobally, requestSupabasePasswordRecovery, updateSupabasePassword, isSupabaseRecoveryToken } from "./supabase-password-auth.mjs";
import { createSupabaseSessionStore, assertSameOriginMutation } from "./supabase-session-store.mjs";
import { createSupabaseSessionRefreshCoordinator } from "./supabase-session-refresh.mjs";
import { listSupabaseMfaFactors, enrollSupabaseTotp, challengeSupabaseMfa, verifySupabaseMfa, unenrollSupabaseMfaFactor, assertSupabaseMfaFactorRemovalAllowed } from "./supabase-mfa-auth.mjs";
import { isPlatformOwnerIdentity, isRecentOwnerAal2, isRecentOwnerIdentityAuth } from "./owner-admin-security.mjs";
import { inspectSqliteMigrationSource } from "../scripts/inspect-sqlite-migration-source.mjs";
import { evaluateStagingSqliteInspectionAccess, evaluateStagingSqliteBackupExportAccess } from "./staging-sqlite-inspection-policy.mjs";
import { listSupabaseAdminUsers, listSupabasePlatformAdminRoles, getSupabaseAdminUser, setSupabaseUserBan, getSupabasePlatformAdminRole, writeSupabaseAdminAudit, writeSupabaseSecurityEvent, listSupabaseAdminAudit, revokeSupabaseUserSessions } from "./supabase-admin-users.mjs";
import { createFinancialIntelligenceApi } from "./financial-intelligence-api.mjs";
import { createProviderSubscriptionBilling, getProviderSubscriptionBillingReadiness } from "./provider-subscription-billing.mjs";
import { createControlRemediationApi } from "./control-remediation-api.mjs";
import { isPlatformAdministrator, getAdminOperationsOverview, listAdminOperationUsers, listAdminOperationJobs, listAdminOperationAudit, listAdminOperationSessions, buildVideoDispatchReadiness } from "./admin-operations.mjs";
import { evaluateReadiness } from "./readiness.mjs";
import { getStagingLocalAuthPolicy, isStagingLocalAuthEmailAllowed } from "./staging-local-auth.mjs";
import { createGoogleDriveOAuth } from "./google-drive-oauth.mjs";
import { createGoogleDriveConnectionStore, createGoogleDriveOAuthStateStore } from "./google-drive-connection-store.mjs";
import { createGoogleDriveExportAttemptStore } from "./google-drive-export-attempt-store.mjs";
import { createGoogleDrivePrivateFileBridge } from "./google-drive-private-file-bridge.mjs";
import { createGoogleGeminiFilesComposition } from "./google-gemini-files-composition.mjs";
import { createGoogleGeminiFilesUploadService } from "./google-gemini-files-upload-service.mjs";
import { createGoogleGeminiGcsMirrorBootstrap } from "./google-gemini-gcs-mirror-bootstrap.mjs";
import { createGoogleGeminiGcsMirrorUploadService } from "./google-gemini-gcs-mirror-upload-service.mjs";
import { createGoogleGeminiGcsFilesComposition } from "./google-gemini-gcs-composition.mjs";
import { createCloudAssetService } from "./cloud-asset-service.mjs";
import { createB2MultipartUploadStore } from "./b2-multipart-upload-store.mjs";
import { createB2MultipartUploadApi } from "./b2-multipart-upload-api.mjs";
import { createEvidenceRecord, listEvidenceRecords, reviewEvidenceRecord, listEvidenceEvents, evidencePersistenceReady } from "./evidence-ledger.mjs";
import { getLatestCreativeGraphSnapshot, saveCreativeGraphSnapshot } from "./creative-graph-snapshots.mjs";
import { saveCreativeProjectArtifact, listCreativeProjectArtifacts, getCreativeProjectArtifact, appendCreativeProjectArtifactRevision, listCreativeProjectArtifactsForMigration } from "./creative-project-artifacts.mjs";
import { createCloudCreativeProjectArtifactRepository } from "./creative-project-artifacts-postgres.mjs";
import { startEmbeddedCloudWorker } from "./embedded-cloud-worker-runtime.mjs";

const PORT = Number(process.env.PORT || process.env.API_PORT || 4179);
const HOST = process.env.API_HOST || (process.env.NODE_ENV === "production" ? "0.0.0.0" : "127.0.0.1");
const AUTH_MODE = process.env.AUTH_MODE || "local";
const stagingLocalAuthPolicy = getStagingLocalAuthPolicy(process.env);
const DATA_DIR = resolve(process.env.DATA_DIR || "./data");
const MEDIA_ROOT = resolve(process.env.MEDIA_ROOT || join(DATA_DIR, "media"));
const WEB_ROOT = resolve(process.env.WEB_ROOT || "./dist");
const DB_FILE = resolve(process.env.DB_FILE || join(DATA_DIR, "executive-visuals.sqlite"));
const REQUIRE_PERSISTENT_DATA_DIR = process.env.REQUIRE_PERSISTENT_DATA_DIR === "true";
// Persistence is an operator assertion, not something inferred from a non-/tmp path.
const tempRelative = relative(resolve(tmpdir()), DATA_DIR);
const dataDirIsEphemeral = tempRelative === "" || (tempRelative !== ".." && !tempRelative.startsWith(".." + sep) && !isAbsolute(tempRelative));
const DATA_DIR_PERSISTENCE = process.env.DATA_DIR_PERSISTENCE === "persistent-volume" ? "operator-confirmed-volume" : dataDirIsEphemeral ? "ephemeral" : "unverified";
const isWithinDataDir = path => path === DATA_DIR || path.startsWith(DATA_DIR + sep);
if (REQUIRE_PERSISTENT_DATA_DIR && (!existsSync(DATA_DIR) || !isWithinDataDir(DB_FILE) || !isWithinDataDir(MEDIA_ROOT))) {
  throw new Error("Persistent storage is required. Mount the configured data volume before starting the service.");
}
const MAX_UPLOAD_BYTES = Number(process.env.MAX_UPLOAD_BYTES || 250 * 1024 * 1024);
const CLOUD_MEDIA_MAX_UPLOAD_BYTES = resolveCloudMediaMaxUploadBytes({
  storageProvider:process.env.CLOUD_MEDIA_STORAGE_PROVIDER || "supabase",
  configuredMaxBytes:process.env.CLOUD_MEDIA_MAX_UPLOAD_BYTES,
  fallbackMaxBytes:MAX_UPLOAD_BYTES
});
const SESSION_DAYS = 30;
const ALLOWED_MEDIA = new Set([
  "image/jpeg","image/png","image/webp","image/gif",
  "video/mp4","video/webm","video/quicktime","video/x-matroska",
  "audio/mpeg","audio/wav","audio/x-wav","audio/mp4","audio/ogg",
  "application/pdf","text/plain","text/vtt","application/json"
]);
const EXTENSIONS = {
  "image/jpeg":"jpg","image/png":"png","image/webp":"webp","image/gif":"gif",
  "video/mp4":"mp4","video/webm":"webm","video/quicktime":"mov","video/x-matroska":"mkv",
  "audio/mpeg":"mp3","audio/wav":"wav","audio/x-wav":"wav","audio/mp4":"m4a","audio/ogg":"ogg",
  "application/pdf":"pdf","text/plain":"txt","text/vtt":"vtt","application/json":"json"
};
const MEDIA_JOBS = new Set(["media.probe","media.thumbnail","media.transcode","media.audio_extract","media.audio-clean","media.audio-master","media.proxy","media.denoise","media.color","media.resize","media.interpolate","media.upscale","media.ai-upscale","media.video-ai-upscale","timeline.render"]);
const RETRYABLE_MEDIA_JOBS = new Set(["media.probe","media.thumbnail","media.transcode","media.audio_extract","media.audio-clean","media.audio-master","media.proxy","media.denoise","media.color","media.resize","media.interpolate","media.upscale","timeline.render"]);
const SUPABASE_SERVER_KEY=resolveSupabaseServerKey(process.env);
const db = openDatabase(DB_FILE);
const cloudProjectsPostgresEnabled=process.env.CLOUD_PROJECTS_POSTGRES_ENABLED==="true";
let cloudProjectRepository=null;
let cloudProjectsPostgresBlocker=!cloudProjectsPostgresEnabled?"CLOUD_PROJECTS_POSTGRES_DISABLED":AUTH_MODE!=="supabase"?"SUPABASE_AUTH_MODE_REQUIRED":!process.env.SUPABASE_URL?"SUPABASE_URL_REQUIRED":!SUPABASE_SERVER_KEY?"SUPABASE_SERVER_KEY_REQUIRED":null;
if(cloudProjectsPostgresEnabled){
 if(cloudProjectsPostgresBlocker)throw new Error("CLOUD_PROJECTS_POSTGRES_ENABLED requires verified Supabase staging configuration: "+cloudProjectsPostgresBlocker);
 try{
  cloudProjectRepository=createCloudProjectRepository({
   url:process.env.SUPABASE_URL,serviceRoleKey:SUPABASE_SERVER_KEY,fetchImpl:globalThis.fetch,
   authorize:async({ownerId,projectId,action})=>{
    const access=await cloudProjectRepository.getAccess({ownerId,projectId});
    if(!access)return false;
    return action==="read"||["owner","editor"].includes(access.accessRole);
   }
  });
  const projectDbReadiness=await cloudProjectRepository.checkReadiness();
  if(projectDbReadiness?.ready!==true)throw new Error("Cloud project Postgres readiness did not pass.");
 }catch(error){
  cloudProjectsPostgresBlocker="CLOUD_PROJECTS_POSTGRES_CONFIG_INVALID";
  throw new Error("Durable cloud projects were explicitly enabled but Postgres verification failed. Startup is blocked rather than falling back to SQLite.");
 }
}
const cloudWorkflowsPostgresEnabled=process.env.CLOUD_WORKFLOWS_POSTGRES_ENABLED==="true";
let cloudWorkflowRepository=null;
let cloudWorkflowPostgresBlocker=!cloudWorkflowsPostgresEnabled?"CLOUD_WORKFLOWS_POSTGRES_DISABLED":!cloudProjectRepository?"CLOUD_PROJECT_REPOSITORY_REQUIRED":null;
if(cloudWorkflowsPostgresEnabled){
 if(cloudWorkflowPostgresBlocker)throw new Error("Durable workflow definitions require the verified Supabase project repository: "+cloudWorkflowPostgresBlocker);
 try{
  cloudWorkflowRepository=createCloudWorkflowRepository({
   url:process.env.SUPABASE_URL,serviceRoleKey:SUPABASE_SERVER_KEY,fetchImpl:globalThis.fetch,
   authorize:async({actorId,ownerId,projectId,action})=>{
    if(!projectId)return actorId===ownerId;
    const access=await cloudProjectRepository.getAccess({ownerId:actorId,projectId});
    if(!access)return false;
    return action==="read"||["owner","editor"].includes(access.accessRole);
   }
  });
  const workflowDbReadiness=await cloudWorkflowRepository.checkReadiness();
  if(workflowDbReadiness?.ready!==true)throw new Error("Cloud workflow Postgres readiness did not pass.");
 }catch(error){
  cloudWorkflowPostgresBlocker="CLOUD_WORKFLOW_POSTGRES_CONFIG_INVALID";
  throw new Error("Durable workflow definitions were explicitly enabled but Supabase verification failed. Startup is blocked rather than falling back to SQLite.");
 }
}
const supabaseSessionStore = process.env.SUPABASE_SESSION_ENCRYPTION_KEY ? createSupabaseSessionStore({ db, encryptionKey: process.env.SUPABASE_SESSION_ENCRYPTION_KEY }) : null;
const supabaseSessionRefresh = supabaseSessionStore ? createSupabaseSessionRefreshCoordinator({store:supabaseSessionStore,refreshSession:refreshSupabaseSession,getUser:getSupabaseUser}) : null;
const corePostgresProjectsEnabled=process.env.CORE_POSTGRES_PROJECTS_ENABLED==="true";
if(corePostgresProjectsEnabled&&(AUTH_MODE!=="supabase"||!supabaseSessionStore||!String(process.env.CORE_POSTGRES_DATABASE_URL||"").trim())){
 throw new Error("Core PostgreSQL project routes require Supabase-authenticated sessions, SUPABASE_SESSION_ENCRYPTION_KEY and a dedicated pooled CORE_POSTGRES_DATABASE_URL.");
}
const corePostgresPool=corePostgresProjectsEnabled?await createNeonPostgresPool({
 connectionString:process.env.CORE_POSTGRES_DATABASE_URL,
 applicationName:"executive-visuals-core-projects"
}):null;
const corePostgresProjectRepository=corePostgresPool?createCorePostgresProjectRepository(corePostgresPool):null;
const corePostgresProjectApi=createCorePostgresProjectApi({repository:corePostgresProjectRepository});
const googleGeminiFilesEnabled=process.env.GOOGLE_GEMINI_FILES_ENABLED==="true";
if(googleGeminiFilesEnabled&&(AUTH_MODE!=="supabase"||!supabaseSessionStore||!process.env.SUPABASE_URL||!SUPABASE_SERVER_KEY)){
 throw new Error("Gemini Files uploads require verified Supabase sessions and server-side Supabase credentials.");
}
if(googleGeminiFilesEnabled&&!String(process.env.GEMINI_API_KEY||process.env.GOOGLE_GEMINI_API_KEY||"").trim()){
 throw new Error("Gemini Files uploads require a server-side Gemini API key.");
}
const googleGeminiFilesGateway=googleGeminiFilesEnabled?createGoogleGeminiFilesComposition({
 maxBytes:Number(process.env.GOOGLE_GEMINI_FILES_MAX_BYTES||process.env.CLOUD_MEDIA_MAX_UPLOAD_BYTES||MAX_UPLOAD_BYTES)
}):null;
const googleGeminiFilesUpload=googleGeminiFilesGateway?createGoogleGeminiFilesUploadService({
 gateway:googleGeminiFilesGateway,
 getProjectAccess:(ownerId,projectId)=>getProjectAccess(db,ownerId,projectId),
 canWriteProject:(ownerId,projectId)=>canWriteProject(db,ownerId,projectId),
 audit:(...args)=>audit(db,...args)
}):null;
const googleGeminiGcsMirrorEnabled=process.env.GEMINI_GCS_MIRROR_ENABLED==="true";
if(googleGeminiGcsMirrorEnabled&&(AUTH_MODE!=="supabase"||!supabaseSessionStore||!process.env.SUPABASE_URL||!SUPABASE_SERVER_KEY)){
 throw new Error("Private GCS mirroring requires verified Supabase sessions and server-side Supabase credentials.");
}
let googleGeminiGcsMirrorUpload=null;
if(googleGeminiGcsMirrorEnabled){
 const bootstrap=await createGoogleGeminiGcsMirrorBootstrap({env:process.env,fetchImpl:globalThis.fetch});
 const identity=await bootstrap.checkIdentity();
 if(identity?.ready!==true)throw new Error("Private GCS mirroring requires a verified Google workload identity.");
 const mirrorService=bootstrap.createService();
 const gcsPrivateAssets=createCloudAssetService({
  url:process.env.SUPABASE_URL,serviceRoleKey:SUPABASE_SERVER_KEY,
  fetchImpl:globalThis.fetch,
  maxBytes:Number(process.env.GEMINI_GCS_MAX_BYTES||process.env.CLOUD_MEDIA_MAX_UPLOAD_BYTES||MAX_UPLOAD_BYTES)
 });
 const geminiGcsFiles=createGoogleGeminiGcsFilesComposition({
  env:process.env,fetchImpl:globalThis.fetch,getAccessToken:bootstrap.getAccessToken,
  maxBytes:Number(process.env.GEMINI_GCS_MAX_BYTES||process.env.CLOUD_MEDIA_MAX_UPLOAD_BYTES||MAX_UPLOAD_BYTES),
  authorizePrivateAsset:async({assetId,ownerId,projectId,asset})=>{
   const signed=await gcsPrivateAssets.assets.createSignedUrl({ownerId,assetId,expiresIn:60});
   const current=signed?.asset;
   return Boolean(current&&current.id===assetId&&current.ownerId===ownerId&&
    (current.projectId||null)===(projectId||null)&&current.storageBucket==="executive-visuals-media"&&
    !current.deletedAt&&current.mediaType===asset.mediaType&&current.size===asset.sizeBytes&&current.sha256===asset.sha256);
  }
 });
 googleGeminiGcsMirrorUpload=createGoogleGeminiGcsMirrorUploadService({
  mirrorService,geminiFiles:geminiGcsFiles,
  getProjectAccess:(ownerId,projectId)=>getProjectAccess(db,ownerId,projectId),
  canWriteProject:(ownerId,projectId)=>canWriteProject(db,ownerId,projectId),
  audit:(...args)=>audit(db,...args)
 });
}
const googleDriveOAuthEnabled=process.env.GOOGLE_DRIVE_OAUTH_ENABLED==="true";
if(googleDriveOAuthEnabled&&(AUTH_MODE!=="supabase"||!supabaseSessionStore||!process.env.SUPABASE_URL||!SUPABASE_SERVER_KEY||!process.env.GOOGLE_DRIVE_EXPORT_SESSION_ENCRYPTION_KEY||String(process.env.GOOGLE_DRIVE_EXPORT_SESSION_ENCRYPTION_KEY).length<32||process.env.GOOGLE_DRIVE_EXPORT_SESSION_ENCRYPTION_KEY===process.env.GOOGLE_DRIVE_TOKEN_ENCRYPTION_KEY)){
 throw new Error("Google Drive OAuth requires verified Supabase sessions and server-side Supabase credentials.");
}
const googleDriveConnectionStore=googleDriveOAuthEnabled?createGoogleDriveConnectionStore():null;
const googleDriveExportAttemptStore=googleDriveOAuthEnabled?createGoogleDriveExportAttemptStore({encryptionKey:process.env.GOOGLE_DRIVE_EXPORT_SESSION_ENCRYPTION_KEY}):null;
const googleDriveOAuthStateStore=googleDriveOAuthEnabled?createGoogleDriveOAuthStateStore():null;
const googleDriveOAuth=googleDriveOAuthEnabled?createGoogleDriveOAuth({stateStore:googleDriveOAuthStateStore,connections:googleDriveConnectionStore}):null;
const googleDriveAssetService=googleDriveOAuthEnabled?createCloudAssetService({maxBytes:Number(process.env.CLOUD_MEDIA_MAX_UPLOAD_BYTES||MAX_UPLOAD_BYTES)}):null;
const googleDriveBridge=googleDriveOAuthEnabled?createGoogleDrivePrivateFileBridge({
 attempts:googleDriveExportAttemptStore,
 getUserAccessToken:({ownerId})=>googleDriveOAuth.getAccessToken({ownerId}),
 assets:googleDriveAssetService.assets,
 maxBytes:Number(process.env.CLOUD_MEDIA_MAX_UPLOAD_BYTES||MAX_UPLOAD_BYTES),
 loadPrivateAsset:async({ownerId,projectId=null,assetId})=>{
  const asset=await googleDriveAssetService.assets.get({ownerId,assetId});
  if((asset.projectId||null)!==(projectId||null))throw Object.assign(new Error("Private asset project scope does not match."),{code:"GOOGLE_DRIVE_ASSET_FORBIDDEN"});
  const signed=await googleDriveAssetService.assets.createSignedUrl({ownerId,assetId,expiresIn:60});
  const signedUrl=new URL(signed.url),storageOrigin=CLOUD_MEDIA_ORIGIN;
  if(signedUrl.protocol!=="https:"||signedUrl.origin!==storageOrigin||signedUrl.username||signedUrl.password)throw Object.assign(new Error("Private asset storage returned an unsafe signed URL."),{code:"GOOGLE_DRIVE_ASSET_INVALID"});
  const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),30000);
  try{
   const response=await fetch(signedUrl,{redirect:"error",signal:controller.signal});
   if(!response.ok||!response.body)throw Object.assign(new Error("Private asset download failed."),{code:"GOOGLE_DRIVE_ASSET_DOWNLOAD_FAILED"});
   const declared=Number(response.headers.get("content-length")||asset.size),maxBytes=Number(process.env.CLOUD_MEDIA_MAX_UPLOAD_BYTES||MAX_UPLOAD_BYTES);
   if(declared!==asset.size||declared>maxBytes)throw Object.assign(new Error("Private asset download size is invalid."),{code:"GOOGLE_DRIVE_ASSET_INVALID"});
   const reader=response.body.getReader(),chunks=[];let total=0;
   try{while(true){const part=await reader.read();if(part.done)break;total+=part.value.byteLength;if(total>maxBytes){await reader.cancel().catch(()=>{});throw Object.assign(new Error("Private asset exceeds the export limit."),{code:"GOOGLE_DRIVE_ASSET_INVALID"});}chunks.push(part.value);}}
   finally{reader.releaseLock();}
   const bytes=new Uint8Array(total);let offset=0;for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.byteLength;}
   if(bytes.byteLength!==asset.size||createHash("sha256").update(bytes).digest("hex")!==asset.sha256)throw Object.assign(new Error("Private asset integrity verification failed."),{code:"GOOGLE_DRIVE_ASSET_INVALID"});
   return{asset,bytes};
  }finally{clearTimeout(timer);}
 }
}):null;
const controlRemediationApi = createControlRemediationApi({db});
ensureTransformationPlanSchema(db);
const aiUpscaleAdapter = createRealEsrganAdapter();
const flashVsrAdapter = createFlashVsrAdapter();
const financialApiEnabled = process.env.BILLING_API_ENABLED === "true";
if (financialApiEnabled && AUTH_MODE !== "supabase") throw new Error("Financial intelligence API requires verified Supabase authentication.");
const financialApi = financialApiEnabled ? createFinancialIntelligenceApi() : null;
const providerSubscriptionBillingReadiness = getProviderSubscriptionBillingReadiness(process.env);
if (providerSubscriptionBillingReadiness.enabled && AUTH_MODE !== "supabase") throw new Error("Paddle/Pesapal subscription billing requires verified Supabase authentication.");
const providerSubscriptionBilling = providerSubscriptionBillingReadiness.ready ? createProviderSubscriptionBilling() : null;
const paymentReconciliationIntervalMinutes = Math.max(5,Math.min(1440,Number(process.env.PAYMENT_RECONCILIATION_INTERVAL_MINUTES)||60));
let paymentReconciliationBusy=false;
const paymentReconciliationTimer = financialApi && process.env.PAYMENT_RECONCILIATION_ENABLED !== "false"
  ? setInterval(async()=>{
      if(paymentReconciliationBusy)return;
      paymentReconciliationBusy=true;
      try{
        const result=await financialApi.reconcilePendingRefunds({limit:100});
        if(result.checked)process.stdout.write("Financial reconciliation checked "+result.checked+" pending refund(s).\\n");
      }catch(error){
        process.stderr.write("Financial reconciliation cycle failed: "+String(error.message||"unknown error")+"\\n");
      }finally{paymentReconciliationBusy=false;}
    },paymentReconciliationIntervalMinutes*60_000)
  : null;

paymentReconciliationTimer?.unref();
const subscriptionLifecycleIntervalMinutes=Math.max(5,Math.min(1440,Number(process.env.SUBSCRIPTION_LIFECYCLE_INTERVAL_MINUTES)||15));
let subscriptionLifecycleBusy=false;
const subscriptionLifecycleTimer=financialApi&&process.env.SUBSCRIPTION_LIFECYCLE_ENABLED!=="false"
  ?setInterval(async()=>{
    if(subscriptionLifecycleBusy)return;
    subscriptionLifecycleBusy=true;
    try{
      const result=await financialApi.expireDueSubscriptions();
      if(Number(result?.expiredCount)>0)process.stdout.write("Subscription lifecycle finalized "+result.expiredCount+" expired subscription(s), including "+(result.scheduledCancellationsFinalized||0)+" scheduled cancellation(s).\\n");
    }catch(error){
      process.stderr.write("Subscription lifecycle cycle failed: "+String(error.message||"unknown error")+"\\n");
    }finally{subscriptionLifecycleBusy=false;}
  },subscriptionLifecycleIntervalMinutes*60_000)
  :null;
subscriptionLifecycleTimer?.unref();
const creativeArtifactsPostgresEnabled=process.env.CREATIVE_ARTIFACTS_POSTGRES_ENABLED==="true";
let creativeArtifactsPostgresBlocker=!creativeArtifactsPostgresEnabled?"CREATIVE_ARTIFACTS_POSTGRES_DISABLED":AUTH_MODE!=="supabase"?"SUPABASE_AUTH_MODE_REQUIRED":!process.env.SUPABASE_URL?"SUPABASE_URL_REQUIRED":!SUPABASE_SERVER_KEY?"SUPABASE_SERVER_KEY_REQUIRED":null;
let creativeArtifactsPostgres=null;
if(!creativeArtifactsPostgresBlocker){
 try{creativeArtifactsPostgres=createCloudCreativeProjectArtifactRepository({
  url:process.env.SUPABASE_URL,serviceRoleKey:SUPABASE_SERVER_KEY,fetchImpl:globalThis.fetch
 });creativeArtifactsPostgresBlocker=null;}
 catch{creativeArtifactsPostgresBlocker="CREATIVE_ARTIFACTS_POSTGRES_CONFIG_INVALID";}
}
const creativeArtifactPersistence=()=>creativeArtifactsPostgres
 ?{backend:"supabase-postgres",runtimeStorage:"supabase-postgres",durableAcrossDeploys:true}
 :{backend:"sqlite",runtimeStorage:DATA_DIR_PERSISTENCE,durableAcrossDeploys:false};
const creativeArtifactBackfillProjects=new Set();
async function resolveCreativeArtifactProject(projectId,actorId,{write=false}={}){
 if(cloudProjectsPostgresEnabled)return resolveDurableCreativeArtifactProject({projectId,actorId,repository:cloudProjectRepository,write});
 const project=db.prepare("SELECT id,owner_id,name,description FROM projects WHERE id=?").get(projectId);
 if(!project||!getProjectAccess(db,actorId,projectId))throw Object.assign(new Error("Project not found or not accessible."),{code:"CREATIVE_ARTIFACT_PROJECT_NOT_FOUND"});
 if(write&&!canWriteProject(db,actorId,projectId))throw Object.assign(new Error("Owner or editor access is required."),{code:"CREATIVE_ARTIFACT_EDITOR_REQUIRED"});
 return project;
}
async function ensureCreativeArtifactBackfill(projectId,actorId,projectContext=null){
 if(cloudProjectsPostgresEnabled&&!creativeArtifactsPostgres)throw Object.assign(new Error("Durable cloud projects require the PostgreSQL creative-artifact store; SQLite fallback is disabled."),{code:"CREATIVE_ARTIFACT_POSTGRES_REQUIRED"});
 if(!creativeArtifactsPostgres||creativeArtifactBackfillProjects.has(projectId))return;
 await creativeArtifactsPostgres.checkReadiness();
 const project=projectContext||await resolveCreativeArtifactProject(projectId,actorId);
 const localProject=db.prepare("SELECT id,owner_id FROM projects WHERE id=?").get(projectId);
 const legacyArtifacts=localProject&&localProject.owner_id===project.owner_id
  ?listCreativeProjectArtifactsForMigration(db,{projectId}):[];
 await creativeArtifactsPostgres.importLegacyArtifacts({projectId,ownerId:project.owner_id,projectName:project.name,projectDescription:project.description,artifacts:legacyArtifacts});
 creativeArtifactBackfillProjects.add(projectId);
}
async function ensureCreativeArtifactWriter(projectId,createdBy){
 if(cloudProjectsPostgresEnabled&&!creativeArtifactsPostgres)throw Object.assign(new Error("Durable cloud projects require the PostgreSQL creative-artifact store; SQLite fallback is disabled."),{code:"CREATIVE_ARTIFACT_POSTGRES_REQUIRED"});
 const project=await resolveCreativeArtifactProject(projectId,createdBy,{write:true});
 if(creativeArtifactsPostgres)await creativeArtifactsPostgres.assertWriter({projectId,ownerId:project.owner_id,createdBy,projectName:project.name,projectDescription:project.description});
 return project;
}
async function recordCreativeArtifactAudit({actorId,projectId,projectContext,eventType,subjectType,subjectId,details}={}){
 if(cloudProjectRepository&&projectContext){
  return cloudProjectRepository.recordAudit({ownerId:projectContext.owner_id,projectId,eventType,subjectType,subjectId,details});
 }
 return audit(db,actorId,eventType,subjectType,subjectId,details,projectId);
}
let neonWorkflowNodeDispatch=null;
let neonWorkflowJobLookup=null;
let neonWorkflowJobCancel=null;
const cloudTimelineApiEnabled = process.env.CLOUD_TIMELINE_API_ENABLED === "true";
assertNeonStagingStorageCompatibility(process.env);
const cloudMediaJobsApiEnabled = process.env.CLOUD_MEDIA_JOBS_API_ENABLED === "true";
const customerCreditPolicyEnv={
 NEON_CUSTOMER_CREDITS_PER_USD:process.env.CUSTOMER_CREDITS_PER_USD||process.env.NEON_CUSTOMER_CREDITS_PER_USD,
 NEON_CUSTOMER_TARGET_MARGIN_BPS:process.env.CUSTOMER_TARGET_MARGIN_BPS||process.env.NEON_CUSTOMER_TARGET_MARGIN_BPS,
 NEON_CUSTOMER_PAYMENT_FEE_BPS:process.env.CUSTOMER_PAYMENT_FEE_BPS||process.env.NEON_CUSTOMER_PAYMENT_FEE_BPS,
 NEON_CUSTOMER_SUPPORT_RESERVE_BPS:process.env.CUSTOMER_SUPPORT_RESERVE_BPS||process.env.NEON_CUSTOMER_SUPPORT_RESERVE_BPS,
 NEON_CUSTOMER_FIXED_PAYMENT_FEE_MICROS:process.env.CUSTOMER_FIXED_PAYMENT_FEE_MICROS||process.env.NEON_CUSTOMER_FIXED_PAYMENT_FEE_MICROS
};
const customerCreditPricingConfigured=Boolean(customerCreditPolicyEnv.NEON_CUSTOMER_CREDITS_PER_USD&&customerCreditPolicyEnv.NEON_CUSTOMER_TARGET_MARGIN_BPS);
const quoteCustomerCredits=customerCreditPricingConfigured
 ?createCustomerCreditQuotePolicy({env:customerCreditPolicyEnv})
 :null;
const projectCreditPoolApiEnabled=process.env.PROJECT_CREDIT_POOL_API_ENABLED==="true";
if(projectCreditPoolApiEnabled&&(!cloudTimelineApiEnabled||AUTH_MODE!=="supabase")){
 throw new Error("Project credit pool API requires the verified cloud timeline API and Supabase authentication.");
}
if (cloudTimelineApiEnabled && AUTH_MODE !== "supabase") throw new Error("Cloud timeline API requires verified Supabase authentication.");
if (cloudMediaJobsApiEnabled && (!cloudTimelineApiEnabled || AUTH_MODE !== "supabase")) throw new Error("Cloud media job submission requires the verified cloud timeline API and Supabase authentication.");
const cloudTimelineApi = cloudTimelineApiEnabled ? createCloudTimelineApi({
 url:process.env.SUPABASE_URL,serviceRoleKey:SUPABASE_SERVER_KEY,
 fetchImpl:globalThis.fetch,maxUploadBytes:CLOUD_MEDIA_MAX_UPLOAD_BYTES,env:process.env,mediaJobsEnabled:cloudMediaJobsApiEnabled,
 projectRepository:cloudProjectRepository||undefined,
 authorize:cloudProjectRepository?async({ownerId,projectId,action})=>{
  const access=await cloudProjectRepository.getAccess({ownerId,projectId});
  if(!access)return false;
  return action==="read"||["owner","editor"].includes(access.accessRole);
 }:undefined,
 workflowNodeDispatch:input=>neonWorkflowNodeDispatch?neonWorkflowNodeDispatch(input):null,
 workflowNodeDispatchEnabled:()=>typeof neonWorkflowNodeDispatch==="function",
 workflowJobLookup:input=>neonWorkflowJobLookup?neonWorkflowJobLookup(input):null,
 workflowJobCancel:input=>neonWorkflowJobCancel?neonWorkflowJobCancel(input):null,
 quoteCustomerCredits
}) : null;
const cloudTimelineReadiness = cloudTimelineApi ? await cloudTimelineApi.checkReadiness() : { ready:false, storage:"disabled" };
const cloudMediaReadinessBlockers=[];
if(!cloudTimelineApiEnabled)cloudMediaReadinessBlockers.push("CLOUD_TIMELINE_API_ENABLED");
if(AUTH_MODE!=="supabase")cloudMediaReadinessBlockers.push("AUTH_MODE");
if(!process.env.SUPABASE_URL)cloudMediaReadinessBlockers.push("SUPABASE_URL");
if(!SUPABASE_SERVER_KEY)cloudMediaReadinessBlockers.push("SUPABASE_SECRET_KEY");
const cloudMediaStorageProvider=String(process.env.CLOUD_MEDIA_STORAGE_PROVIDER||"supabase").trim().toLowerCase();
if(cloudMediaStorageProvider==="neon"){
 for(const key of ["NEON_STORAGE_ENDPOINT","NEON_STORAGE_REGION","NEON_STORAGE_ACCESS_KEY_ID","NEON_STORAGE_SECRET_ACCESS_KEY"])
  if(!String(process.env[key]||"").trim())cloudMediaReadinessBlockers.push(key);
}else if(cloudMediaStorageProvider==="r2"){
 for(const key of ["R2_ACCOUNT_ID","R2_ACCESS_KEY_ID","R2_SECRET_ACCESS_KEY"])
  if(!String(process.env[key]||"").trim())cloudMediaReadinessBlockers.push(key);
}else if(cloudMediaStorageProvider==="b2"){
 for(const key of ["B2_REGION","B2_APPLICATION_KEY_ID","B2_APPLICATION_KEY"])
  if(!String(process.env[key]||"").trim())cloudMediaReadinessBlockers.push(key);
}
if(cloudTimelineApiEnabled&&!cloudTimelineReadiness.ready)cloudMediaReadinessBlockers.push("CLOUD_TIMELINE_READINESS");

const b2MultipartUploadEnabled=process.env.B2_MULTIPART_UPLOAD_API_ENABLED==="true";
const b2MultipartSupabaseServerKey=SUPABASE_SERVER_KEY;
if(b2MultipartUploadEnabled&&AUTH_MODE!=="supabase")throw new Error("B2 multipart uploads require verified Supabase authentication.");
if(b2MultipartUploadEnabled&&!cloudTimelineApiEnabled)throw new Error("B2 multipart uploads require CLOUD_TIMELINE_API_ENABLED=true for Asset Library integration.");
if(b2MultipartUploadEnabled&&!cloudTimelineReadiness.ready)throw new Error("B2 multipart uploads require a ready Cloud Timeline and Asset Library database.");
if(b2MultipartUploadEnabled&&String(process.env.CLOUD_MEDIA_STORAGE_PROVIDER||"").toLowerCase()!=="b2")throw new Error("B2 multipart uploads require CLOUD_MEDIA_STORAGE_PROVIDER=b2.");
if(b2MultipartUploadEnabled&&(!process.env.SUPABASE_URL||!b2MultipartSupabaseServerKey))throw new Error("B2 multipart uploads require server-side Supabase secret credentials.");
const b2MultipartAuthorize=b2MultipartUploadEnabled?createCloudAssetAuthorizer({url:process.env.SUPABASE_URL,serviceRoleKey:b2MultipartSupabaseServerKey,fetchImpl:globalThis.fetch}):null;
const b2MultipartAssetService=b2MultipartUploadEnabled?createCloudAssetService({
 url:process.env.SUPABASE_URL,serviceRoleKey:b2MultipartSupabaseServerKey,
 storageProvider:"b2",authorize:b2MultipartAuthorize,fetchImpl:globalThis.fetch,
 maxBytes:CLOUD_MEDIA_MAX_UPLOAD_BYTES
}):null;
const b2MultipartStore=b2MultipartUploadEnabled?createB2MultipartUploadStore({
 url:process.env.SUPABASE_URL,serviceRoleKey:b2MultipartSupabaseServerKey,fetchImpl:globalThis.fetch
}):null;
const b2MultipartStoreReadiness=b2MultipartStore?await b2MultipartStore.checkReadiness():{ready:false};
if(b2MultipartStore&&!b2MultipartStoreReadiness.ready)throw new Error("B2 multipart uploads cannot start until the durable session-ledger migration is applied.");
const b2MultipartUploadApi=b2MultipartUploadEnabled?createB2MultipartUploadApi({
 storage:b2MultipartAssetService.storage,store:b2MultipartStore,assets:b2MultipartAssetService.assets,
 authorize:b2MultipartAuthorize,maxBytes:CLOUD_MEDIA_MAX_UPLOAD_BYTES,
 partSize:Number(process.env.B2_MULTIPART_PART_BYTES||64*1024*1024)
}):null;
const cloudPublicationAuditApiEnabled=process.env.CLOUD_PUBLICATION_AUDIT_API_ENABLED==="true";
if(cloudPublicationAuditApiEnabled&&AUTH_MODE!=="supabase")throw new Error("Cloud publication audit API requires verified Supabase authentication.");
const cloudPublicationAuditAuthorize=cloudPublicationAuditApiEnabled?createCloudAssetAuthorizer():null;
const cloudPublicationAuditApi=cloudPublicationAuditApiEnabled?createCloudPublicationAuditApi({authorize:cloudPublicationAuditAuthorize}):null;
if(cloudPublicationAuditApi)await cloudPublicationAuditApi.checkReadiness();
const cloudVideoGenerationDispatchEnabled=process.env.CLOUD_VIDEO_GENERATION_DISPATCH_ENABLED==="true";
const cloudVideoSubscriptionEntitlementsRequired=process.env.CLOUD_VIDEO_SUBSCRIPTION_ENTITLEMENTS_REQUIRED==="true";
if(cloudVideoGenerationDispatchEnabled&&!cloudTimelineApiEnabled)throw new Error("Cloud video generation dispatch requires CLOUD_TIMELINE_API_ENABLED=true for authenticated job progress and asset access.");
if(cloudVideoGenerationDispatchEnabled&&AUTH_MODE!=="supabase")throw new Error("Cloud video generation dispatch requires verified Supabase authentication.");
if(cloudVideoGenerationDispatchEnabled&&(!process.env.SUPABASE_URL||!SUPABASE_SERVER_KEY))throw new Error("Cloud video generation dispatch requires server-side Supabase credentials.");
if(cloudVideoSubscriptionEntitlementsRequired&&(!cloudVideoGenerationDispatchEnabled||AUTH_MODE!=="supabase"||!process.env.SUPABASE_URL||!SUPABASE_SERVER_KEY))
 throw new Error("Cloud video subscription enforcement requires the authenticated cloud generation dispatch and server-side Supabase credentials.");
const cloudVideoSubscriptionEntitlementReader=cloudVideoSubscriptionEntitlementsRequired
 ?createSubscriptionEntitlementReader({supabaseUrl:process.env.SUPABASE_URL,serviceRoleKey:SUPABASE_SERVER_KEY})
 :null;
const cloudVideoGenerationDispatch=cloudVideoGenerationDispatchEnabled?createCloudVideoGenerationDispatch({
 db,queue:createCloudQueue(),repositories:createCloudVideoGenerationRepositories(),canWriteProject:(ownerId,projectId)=>canWriteProject(db,ownerId,projectId),
 authorizeSubscription:cloudVideoSubscriptionEntitlementReader,requireSubscription:cloudVideoSubscriptionEntitlementsRequired,
 audit:(ownerId,...args)=>audit(db,ownerId,...args)
}):null;
const neonStagingApprovalRuntime=await createNeonStagingApprovalDispatch({
 env:process.env,db,canWriteProject:(ownerId,projectId)=>canWriteProject(db,ownerId,projectId),
 authorizeProjectWrite:async({ownerId,projectId})=>{
  if(cloudProjectsPostgresEnabled){
   if(!cloudProjectRepository)return false;
   const access=await cloudProjectRepository.getAccess({ownerId,projectId});
   return ["owner","editor"].includes(access?.accessRole);
  }
  return canWriteProject(db,ownerId,projectId);
 },
 authorizeProjectRead:async({actorId,projectId})=>{
  if(cloudProjectsPostgresEnabled){
   if(!cloudProjectRepository)return false;
   const access=await cloudProjectRepository.getAccess({ownerId:actorId,projectId});
   return ["owner","editor","reviewer","viewer"].includes(access?.accessRole);
  }
  return Boolean(getProjectAccess(db,actorId,projectId)?.access_role);
 },
 authorizeProjectApproval:async({actorId,projectId})=>{
  if(cloudProjectsPostgresEnabled){
   if(!cloudProjectRepository)return false;
   const access=await cloudProjectRepository.getAccess({ownerId:actorId,projectId});
   return ["owner","editor","reviewer"].includes(access?.accessRole);
  }
  return ["owner","editor","reviewer"].includes(getProjectAccess(db,actorId,projectId)?.access_role||"");
 },
 audit:async(ownerId,eventType,subjectType,subjectId,details,projectId)=>{
  if(cloudProjectsPostgresEnabled&&cloudProjectRepository&&projectId){
   return cloudProjectRepository.recordAudit({ownerId,projectId,eventType,subjectType,subjectId,details});
  }
  return audit(db,ownerId,eventType,subjectType,subjectId,details,projectId);
 },
 runtimeOptions:{
  includeStorage:true,
  storageOptions:{
   endpoint:process.env.NEON_STORAGE_ENDPOINT,
   region:process.env.NEON_STORAGE_REGION,
   accessKeyId:process.env.NEON_STORAGE_ACCESS_KEY_ID,
   secretAccessKey:process.env.NEON_STORAGE_SECRET_ACCESS_KEY,
   bucket:process.env.NEON_STORAGE_BUCKET||"executive-visuals-media"
  }
 }
});
const neonTransformationApi=neonStagingApprovalRuntime.enabled&&neonStagingApprovalRuntime.runtime?.videoTransformations?createNeonTransformationApi({
 repository:neonStagingApprovalRuntime.runtime.videoTransformations,
 authorizeProjectWrite:async({ownerId,projectId})=>{
  if(cloudProjectsPostgresEnabled){
   if(!cloudProjectRepository)return false;
   const access=await cloudProjectRepository.getAccess({ownerId,projectId});
   return ["owner","editor"].includes(access?.accessRole);
  }
  return canWriteProject(db,ownerId,projectId);
 },
 authorizeProjectRead:async({ownerId,projectId})=>{
  if(cloudProjectsPostgresEnabled){
   if(!cloudProjectRepository)return false;
   const access=await cloudProjectRepository.getAccess({ownerId,projectId});
   return ["owner","editor","reviewer","viewer"].includes(access?.accessRole);
  }
  return Boolean(getProjectAccess(db,ownerId,projectId)?.access_role);
 },
 resolveAsset:async({ownerId,projectId,assetId})=>{
  if(cloudProjectsPostgresEnabled){
   const assets=neonStagingApprovalRuntime.runtime?.workflowAssets;
   if(!assets||typeof assets.get!=="function")return null;
   const asset=await assets.get({ownerId,projectId,assetId});
   if(!asset||asset.ownerId!==ownerId||asset.projectId!==projectId||asset.state!=="ready")return null;
   return {id:asset.id,projectId:asset.projectId,mediaType:asset.mediaType};
  }
  const asset=getAccessibleAsset(db,ownerId,assetId,true);
  if(!asset||asset.project_id!==projectId)return null;
  return {id:asset.id,projectId:asset.project_id,mediaType:asset.media_type};
 }
}):null;
const neonStagingReadinessProbe=await createNeonStagingReadinessProbe({env:process.env});
const neonStagingPersistenceReadiness=neonStagingReadinessProbe.enabled
 ?await neonStagingReadinessProbe.checkReadiness().catch(error=>({
   enabled:true,ready:false,errorCode:error?.code||"NEON_STAGING_READINESS_FAILED"
  }))
 :neonStagingApprovalRuntime.enabled
  ?Object.freeze({enabled:true,ready:neonStagingApprovalRuntime.readiness?.applicationDispatchReady===true,
    backend:"neon-postgres",branch:neonStagingApprovalRuntime.readiness?.branch||null,
    checks:{applicationDispatch:neonStagingApprovalRuntime.readiness?.applicationDispatchReady===true}})
  :Object.freeze({enabled:false,ready:false,reason:"NEON_STAGING_RUNTIME_NOT_ENABLED"});
const embeddedNeonStagingWorker=process.env.NODE_ENV==="test"
 ?null
 :await startEmbeddedNeonStagingWorker({env:process.env});
const neonWorkflowBridgeEnabled=neonStagingApprovalRuntime.enabled&&
 process.env.NEON_STAGING_WORKFLOW_NODE_DISPATCH_ENABLED==="true"&&
 process.env.NEON_STAGING_WORKER_RELEASE_READY==="true";
if(neonWorkflowBridgeEnabled){
 neonWorkflowNodeDispatch=input=>neonStagingApprovalRuntime.dispatch.submitWorkflowNode(input);
 neonWorkflowJobCancel=input=>neonStagingApprovalRuntime.dispatch.cancelJob(input);
 neonWorkflowJobLookup=async({jobId,ownerId}={})=>{
  const job=await neonStagingApprovalRuntime.runtime.queue.getOwnedJob(jobId,ownerId);
  if(!job||job.jobType!=="video.generate"||!job.input?.workflowQuoteId)return null;
  const status=job.status==="processing"?"running":
   ["blocked","partial"].includes(job.status)?"needs_input":job.status;
  return{
   id:job.id,owner_id:job.ownerId,project_id:job.projectId,job_type:job.jobType,status,
   progress:job.progress,input:job.input,output:job.output,error:job.error,
   created_at:job.createdAt,updated_at:job.updatedAt,completed_at:job.completedAt
  };
 };
}
const videoApprovalSubmitDispatch=selectVideoApprovalDispatch({
 neonStagingApprovalRuntime,
 cloudVideoGenerationDispatch,
 neonWorkerReleaseReady:process.env.NEON_STAGING_WORKER_RELEASE_READY==="true"
});
const activeProcesses = new Map();
const WORKER_ID = randomUUID();
const rateBuckets = new Map();
const AUTH_RATE_LIMIT = Math.max(1, Math.min(1000, Number(process.env.AUTH_RATE_LIMIT) || 20));
function rateAllowed(key,limit,windowMs){const time=Date.now();const old=rateBuckets.get(key);if(!old||time-old.start>=windowMs){rateBuckets.set(key,{start:time,count:1});return true;}old.count++;return old.count<=limit;}
await mkdir(join(MEDIA_ROOT,"uploads"), { recursive:true });
await mkdir(join(MEDIA_ROOT,"derived"), { recursive:true });
const waveformCache=createWaveformCache({mediaRoot:MEDIA_ROOT});

const now = () => new Date().toISOString();
const hash = value => createHash("sha256").update(value).digest("hex");
const stableJson = value => Array.isArray(value) ? "["+value.map(stableJson).join(",")+"]" : value && typeof value==="object" ? "{"+Object.keys(value).sort().map(key=>JSON.stringify(key)+":"+stableJson(value[key])).join(",")+"}" : JSON.stringify(value);
const safeName = value => basename(String(value || "upload")).replace(/[\u0000-\u001f\u007f]/g,"").replace(/[^\p{L}\p{N}._() -]/gu,"_").slice(0,180) || "upload";
function sanitizeAdminAuditReason(value){
 if(typeof value!=="string")return "";
 return value.trim()
  .replace(/Bearer\s+[A-Za-z0-9._~+\/-]+=*/gi,"[redacted]")
  .replace(/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g,"[redacted]")
  .replace(/\b(?:sb_secret_|sk-|pk_live_|rk_live_)[A-Za-z0-9_-]{12,}\b/gi,"[redacted]")
  .replace(/\b(?:password|token|secret|code)\s*[:=]\s*\S+/gi,"[redacted]")
  .replace(/\b[A-Za-z0-9_-]{40,}\b/g,"[redacted]")
  .replace(/\b\d{6}\b/g,"[redacted]")
  .slice(0,500);
}
const SECURITY_HEADERS = {
  "x-content-type-options":"nosniff",
  "x-frame-options":"DENY",
  "referrer-policy":"strict-origin-when-cross-origin",
  "cross-origin-opener-policy":"same-origin",
  "cross-origin-resource-policy":"same-origin",
  "permissions-policy":"camera=(), microphone=(), geolocation=()"
};
const CLOUD_MEDIA_ORIGIN = (()=>{const provider=String(process.env.CLOUD_MEDIA_STORAGE_PROVIDER||"supabase").trim().toLowerCase();if(provider==="r2"){const id=String(process.env.R2_ACCOUNT_ID||"");return /^[a-f0-9]{32}$/i.test(id)?"https://"+id+".r2.cloudflarestorage.com":"";}if(provider==="b2"){const region=String(process.env.B2_REGION||"");return /^[a-z0-9]+-[a-z0-9]+-\d{3}$/.test(region)?"https://s3."+region+".backblazeb2.com":"";}if(provider==="neon"){try{const value=new URL(process.env.NEON_STORAGE_ENDPOINT||"");return value.protocol==="https:"&&!value.username&&!value.password&&!value.search&&!value.hash&&value.pathname==="/"&&/^br-[a-z0-9-]+\.storage\.c-\d+\.[a-z0-9-]+\.aws\.neon\.tech$/i.test(value.hostname)?value.origin:"";}catch{return "";}}try{const value=new URL(process.env.SUPABASE_URL||"");return value.protocol==="https:"&&!value.username&&!value.password?value.origin:"";}catch{return "";}})();
const HTML_CSP = "default-src 'self'; script-src 'self' https://apis.google.com https://www.gstatic.com; frame-src 'self' https://drive.google.com https://docs.google.com; connect-src 'self' "+CLOUD_MEDIA_ORIGIN+" https://www.googleapis.com https://oauth2.googleapis.com https://content.googleapis.com; img-src 'self' data: blob: "+CLOUD_MEDIA_ORIGIN+" https://drive.google.com https://lh3.googleusercontent.com https://*.googleusercontent.com; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com data:; media-src 'self' blob: "+CLOUD_MEDIA_ORIGIN+"; worker-src 'self' blob:; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'";
const send = (res,status,body,headers={}) => { res.writeHead(status,{"content-type":"application/json; charset=utf-8","cache-control":"no-store",...SECURITY_HEADERS,...headers});res.end(JSON.stringify(body)); };
const fail = (res,status,code,message) => send(res,status,{error:{code,message}});
const readRawBody = async (req,limit=1024*1024) => {
  const chunks=[];let size=0;
  for await (const chunk of req) { size+=chunk.length;if(size>limit)throw Object.assign(new Error("Request body too large."),{status:413,code:"BODY_TOO_LARGE"});chunks.push(chunk); }
  return Buffer.concat(chunks);
};
const readJson = async (req,limit=1024*1024) => {
  const chunks=[];let size=0;
  for await (const chunk of req) { size+=chunk.length;if(size>limit)throw Object.assign(new Error("Request body too large."),{status:413,code:"BODY_TOO_LARGE"});chunks.push(chunk); }
  try { return JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}"); }
  catch { throw Object.assign(new Error("Request body must be valid JSON."),{status:400,code:"INVALID_JSON"}); }
};
const cookieValue = (req,name) => {
  const raw=req.headers.cookie||"";
  for(const part of raw.split(";")){const [key,...rest]=part.trim().split("=");if(key===name)return decodeURIComponent(rest.join("="));}
  return "";
};
const setCookie = (res,token,maxAge) => {
  const secure=process.env.COOKIE_SECURE==="true"||process.env.NODE_ENV==="production" ? "; Secure" : "";
  res.setHeader("set-cookie",`ev_session=${encodeURIComponent(token)}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${maxAge}${secure}`);
};
function createLocalSession(userId) {
  const token=randomBytes(32).toString("base64url");
  db.prepare("INSERT INTO sessions(token_hash,user_id,expires_at) VALUES(?,?,?)")
    .run(hash(token),userId,new Date(Date.now()+SESSION_DAYS*86400000).toISOString());
  return token;
}
function setSupabaseSessionCookies(res,token,maxAge=30*86400){
 const secure=process.env.NODE_ENV==="production"||process.env.COOKIE_SECURE==="true"?"; Secure":"";
 res.setHeader("set-cookie",["ev_supabase_session="+encodeURIComponent(token)+"; HttpOnly; SameSite=Strict; Path=/; Max-Age="+maxAge+secure,"ev_supabase_access=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0"+secure,"ev_supabase_refresh=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0"+secure]);
}
function clearSupabaseSessionCookies(res){
 const secure=process.env.NODE_ENV==="production"||process.env.COOKIE_SECURE==="true"?"; Secure":"";
 res.setHeader("set-cookie",["ev_supabase_session=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0"+secure,"ev_supabase_access=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0"+secure,"ev_supabase_refresh=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0"+secure]);
}
function createSupabaseBrowserSession(session){
 if(!supabaseSessionStore)throw Object.assign(new Error("Supabase browser sessions require SUPABASE_SESSION_ENCRYPTION_KEY (32 random bytes)."),{code:"SUPABASE_SESSION_ENCRYPTION_NOT_CONFIGURED",status:503});
 db.prepare("INSERT INTO users(id,email,auth_source) VALUES(?,?, 'supabase') ON CONFLICT(id) DO UPDATE SET email=excluded.email,auth_source=excluded.auth_source").run(session.user.id,session.user.email||session.user.id+"@supabase.invalid");
 return supabaseSessionStore.create({userId:session.user.id,accessToken:session.accessToken,refreshToken:session.refreshToken,expiresIn:session.expiresIn});
}
async function authenticate(req,res) {
 if (AUTH_MODE === "supabase") {
  if(!supabaseSessionStore)throw Object.assign(new Error("Supabase browser sessions are not configured. Set SUPABASE_SESSION_ENCRYPTION_KEY."),{code:"SUPABASE_SESSION_ENCRYPTION_NOT_CONFIGURED",status:503});
  const config={supabaseUrl:process.env.SUPABASE_URL,publishableKey:process.env.SUPABASE_PUBLISHABLE_KEY};
  const browserToken=cookieValue(req,"ev_supabase_session");
  if(!browserToken){if(cookieValue(req,"ev_supabase_access")||cookieValue(req,"ev_supabase_refresh"))clearSupabaseSessionCookies(res);return null;}
  let stored=supabaseSessionStore.get(browserToken);
  if(!stored){clearSupabaseSessionCookies(res);return null;}
  let user=await getSupabaseUser({...config,accessToken:stored.accessToken});
  if(user&&user.id!==stored.userId){supabaseSessionStore.delete(browserToken);clearSupabaseSessionCookies(res);return null;}
  if(!user){
   const refreshed=await supabaseSessionRefresh.refresh({token:browserToken,config});
   if(!refreshed){supabaseSessionStore.delete(browserToken);clearSupabaseSessionCookies(res);return null;}
   stored=refreshed.stored;user=refreshed.user;
  }
  if(!user||user.id!==stored.userId)return null;
  db.prepare("INSERT INTO users(id,email,auth_source) VALUES(?,?, 'supabase') ON CONFLICT(id) DO UPDATE SET email=excluded.email,auth_source=excluded.auth_source").run(user.id,user.email||user.id+"@supabase.invalid");
  const accessControl=db.prepare("SELECT is_disabled FROM user_access_controls WHERE user_id=?").get(user.id);
  if(Number(accessControl?.is_disabled||0)===1){
   const active=supabaseSessionStore.getSessionsForUser(user.id);
   if(active.length)await revokeSupabaseSession({supabaseUrl:process.env.SUPABASE_URL,publishableKey:process.env.SUPABASE_PUBLISHABLE_KEY,accessToken:active[0].accessToken});
   supabaseSessionStore.deleteAll(user.id);clearSupabaseSessionCookies(res);return null;
  }
  return {id:user.id,email:user.email||"",emailVerified:user.emailVerified===true,assuranceLevel:user.assuranceLevel||"aal1",authMethods:user.authMethods||[],authTime:user.authTime??null};
 }
 const token=cookieValue(req,"ev_session");
 if(!token)return null;
 const row=db.prepare("SELECT u.id,u.email,s.expires_at FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=?").get(hash(token));
 if(!row)return null;
 if(Date.parse(row.expires_at)<=Date.now()){db.prepare("DELETE FROM sessions WHERE token_hash=?").run(hash(token));return null;}
 const accessControl=db.prepare("SELECT is_disabled FROM user_access_controls WHERE user_id=?").get(row.id);
 if(Number(accessControl?.is_disabled||0)===1){db.prepare("DELETE FROM sessions WHERE user_id=?").run(row.id);res.setHeader("set-cookie","ev_session=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0"+(process.env.NODE_ENV==="production"||process.env.COOKIE_SECURE==="true"?"; Secure":""));return null;}
 return {id:row.id,email:row.email};
}
function originHeaders(req) {
  const origin=req.headers.origin;
  if(!origin)return {};
  const allowed=(process.env.CORS_ORIGINS||"http://localhost:5173,http://127.0.0.1:5173,http://localhost:4173,http://127.0.0.1:4173")
    .split(",").map(x=>x.trim()).filter(Boolean);
  let parsed;
  try { parsed=new URL(origin); } catch { return null; }
  if(!allowed.includes(origin) && parsed.host!==req.headers.host)return null;
  return {"access-control-allow-origin":origin,"access-control-allow-credentials":"true","vary":"Origin"};
}
function recordJob(dbRow) {
  return {
    id:dbRow.id,projectId:dbRow.project_id,jobType:dbRow.job_type,status:dbRow.status,
    progress:dbRow.progress,input:parseJson(dbRow.input_json),output:parseJson(dbRow.output_json,null),
    error:parseJson(dbRow.error_json,null),attempts:dbRow.attempt_count,availableAt:dbRow.available_at,
    createdAt:dbRow.created_at,updatedAt:dbRow.updated_at,startedAt:dbRow.started_at,completedAt:dbRow.completed_at
  };
}
function accessibleJob(ownerId,id,write=false) {
  const job=db.prepare("SELECT * FROM jobs WHERE id=?").get(id);
  if(!job)return null;
  if(!job.project_id)return job.owner_id===ownerId?job:null;
  const access=getProjectAccess(db,ownerId,job.project_id);
  if(!access||write&&!["owner","editor"].includes(access.access_role))return null;
  return job;
}

function validFileSignature(type,header){
  if(type==="image/png")return header.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]));
  if(type==="image/jpeg")return header[0]===0xff&&header[1]===0xd8&&header[2]===0xff;
  if(type==="image/webp")return header.subarray(0,4).toString()==="RIFF"&&header.subarray(8,12).toString()==="WEBP";
  if(type==="image/gif")return ["GIF87a","GIF89a"].includes(header.subarray(0,6).toString());
  if(["video/mp4","video/quicktime","audio/mp4"].includes(type))return header.subarray(4,8).toString()==="ftyp";
  if(["video/webm","video/x-matroska"].includes(type))return header.subarray(0,4).equals(Buffer.from([0x1a,0x45,0xdf,0xa3]));
  if(type==="audio/mpeg")return header.subarray(0,3).toString()==="ID3"||(header[0]===0xff&&(header[1]&0xe0)===0xe0);
  if(type==="audio/wav"||type==="audio/x-wav")return header.subarray(0,4).toString()==="RIFF"&&header.subarray(8,12).toString()==="WAVE";
  if(type==="audio/ogg")return header.subarray(0,4).toString()==="OggS";
  if(type==="application/pdf")return header.subarray(0,5).toString()==="%PDF-";
  if(type==="text/plain"||type==="text/vtt")return !header.includes(0);
  if(type==="application/json")return true;
  return false;
}
async function storeUpload(req,user,projectId) {
  const uploadPolicy=evaluateLocalAssetUploadPolicy({nodeEnv:process.env.NODE_ENV,dataDirPersistence:DATA_DIR_PERSISTENCE,requirePersistentDataDir:REQUIRE_PERSISTENT_DATA_DIR});
  if(!uploadPolicy.allowed)throw Object.assign(new Error(uploadPolicy.message),{status:503,code:uploadPolicy.code});
  const mediaType=String(req.headers["content-type"]||"application/octet-stream").split(";")[0].toLowerCase();
  if(!ALLOWED_MEDIA.has(mediaType))throw Object.assign(new Error("Unsupported media type."),{status:415,code:"UNSUPPORTED_MEDIA_TYPE"});
  if(projectId&&!canWriteProject(db,user.id,projectId))throw Object.assign(new Error("Project not found or you do not have editor access."),{status:404,code:"PROJECT_NOT_FOUND"});
  const declaredSize=Number(req.headers["content-length"]||0);
  if(declaredSize>MAX_UPLOAD_BYTES)throw Object.assign(new Error("Upload exceeds the configured size limit."),{status:413,code:"UPLOAD_TOO_LARGE"});
  let decodedName="upload";
  try{decodedName=decodeURIComponent(String(req.headers["x-file-name"]||"upload"));}
  catch{throw Object.assign(new Error("File name header is malformed."),{status:400,code:"INVALID_FILE_NAME"});}
  const originalName=safeName(decodedName);
  const id=randomUUID(), ext=EXTENSIONS[mediaType]||"bin", relative="uploads/"+id+"."+ext, absolute=join(MEDIA_ROOT,relative);
  const digest=createHash("sha256");let size=0;
  const meter=new Transform({transform(chunk,encoding,callback){size+=chunk.length;if(size>MAX_UPLOAD_BYTES){callback(Object.assign(new Error("Upload exceeds the configured size limit."),{status:413,code:"UPLOAD_TOO_LARGE"}));return;}digest.update(chunk);callback(null,chunk);}});
  try { await pipeline(req,meter,createWriteStream(absolute,{flags:"wx"})); }
  catch(error){await unlink(absolute).catch(()=>{});throw error;}
  if(size===0){await unlink(absolute).catch(()=>{});throw Object.assign(new Error("Empty uploads are not accepted."),{status:400,code:"EMPTY_UPLOAD"});}
  const handle=await open(absolute,"r");
  const header=Buffer.alloc(32);
  const read=await handle.read(header,0,32,0);
  await handle.close();
  if(!validFileSignature(mediaType,header.subarray(0,read.bytesRead))){
    await unlink(absolute).catch(()=>{});
    throw Object.assign(new Error("File signature does not match the declared media type."),{status:415,code:"MEDIA_SIGNATURE_MISMATCH"});
  }
  const sha256=digest.digest("hex");
  const extension=extname(originalName).toLowerCase();
  const createdAt=now();
  const provenance=createAssetProvenanceRecord({asset:{id,sha256,mediaType,size},createdAt});
  const metadata={
    ...((extension===".srt"&&(mediaType==="text/plain"||mediaType==="application/x-subrip"))?{captionValidation:validateSrt(await readFile(absolute,"utf8"))}:extension===".vtt"&&mediaType==="text/vtt"?{captionValidation:validateWebVtt(await readFile(absolute,"utf8"))}:{}),
    provenance
  };
  db.prepare("INSERT INTO assets(id,owner_id,project_id,original_name,media_type,byte_size,sha256,storage_path,metadata_json,created_at) VALUES(?,?,?,?,?,?,?,?,?,?)")
    .run(id,user.id,projectId||null,originalName,mediaType,size,sha256,relative,json(metadata),createdAt);
  audit(db,user.id,"asset.uploaded","asset",id,{name:originalName,mediaType,size,sha256,provenanceHash:provenance.recordHash},projectId||null);
  return {id,projectId:projectId||null,name:originalName,mediaType,size,sha256,provenance,createdAt};
}
async function verifyEvidenceSourceAsset(asset) {
  try {
    const root=await realpath(MEDIA_ROOT),file=await realpath(resolve(MEDIA_ROOT,asset.storage_path));
    const prefix=root.endsWith(sep)?root:root+sep;
    if(!file.startsWith(prefix))return false;
    const info=await stat(file);
    if(!info.isFile()||info.size!==Number(asset.byte_size)||info.size<1||info.size>MAX_UPLOAD_BYTES)return false;
    const digest=createHash("sha256");
    for await(const chunk of createReadStream(file))digest.update(chunk);
    return digest.digest("hex")===String(asset.sha256||"").toLowerCase();
  } catch { return false; }
}
function workspaceHasEvidenceTarget(projectId,targetType,targetId) {
  const row=db.prepare("SELECT document_json FROM project_workspace_documents WHERE project_id=?").get(projectId);
  const project=db.prepare("SELECT settings_json FROM projects WHERE id=? AND archived_at IS NULL").get(projectId);
  const documents=[row?parseJson(row.document_json,null):null,project?parseJson(project.settings_json,null):null].filter(value=>value&&typeof value==="object");
  if(!documents.length)return false;
  const collection=targetType==="shot"?"shots":"scenes";
  let visited=0;
  const walk=(value,depth=0)=>{
    if(depth>18||visited++>30000||!value||typeof value!=="object")return false;
    if(Array.isArray(value))return value.some(item=>walk(item,depth+1));
    for(const [key,child] of Object.entries(value)){
      if(key===collection&&Array.isArray(child)&&child.some(item=>item&&typeof item==="object"&&String(item.id||"")===targetId))return true;
      if(walk(child,depth+1))return true;
    }
    return false;
  };
  return documents.some(document=>walk(document));
}
function evidenceTargetExists(asset,targetType,targetId) {
  if(typeof targetId!=="string"||!targetId.trim()||targetId.length>160)return false;
  if(targetType==="project")return Boolean(asset.project_id&&asset.project_id===targetId);
  if(targetType==="asset"){
    const target=db.prepare("SELECT id,owner_id,project_id FROM assets WHERE id=? AND deleted_at IS NULL").get(targetId);
    return Boolean(target&&target.project_id===asset.project_id&&(asset.project_id||target.owner_id===asset.owner_id));
  }
  if(!asset.project_id)return false;
  if(targetType==="timeline")return Boolean(db.prepare("SELECT id FROM timelines WHERE id=? AND project_id=? AND archived_at IS NULL").get(targetId,asset.project_id));
  if(targetType==="shot"||targetType==="scene")return workspaceHasEvidenceTarget(asset.project_id,targetType,targetId);
  return false;
}
function evidencePersistenceGuard(res,cors) {
  if(evidencePersistenceReady({nodeEnv:process.env.NODE_ENV,persistence:DATA_DIR_PERSISTENCE}))return true;
  fail(res,503,"EVIDENCE_PERSISTENCE_REQUIRED","Evidence records and graph review baselines require an operator-confirmed persistent data volume. This runtime reports "+DATA_DIR_PERSISTENCE+".");
  return false;
}
async function processNextJob() {
  recoverExpiredJobs(db);
  const current=claimNextJob(db,WORKER_ID);
  if(!current)return;
  const job=current;
  addJobEvent(db,job.id,job.owner_id,"job.started",{attempt:current.attempt_count,workerLease:true});
  let leaseLost=false;
  const resourceMeasurements=[];
  const flushResourceMeasurements=async()=>{
    if(!financialApi||process.env.RESOURCE_COST_METERING_ENABLED!=="true"||!resourceMeasurements.length)return;
    const pending=resourceMeasurements.splice(0,resourceMeasurements.length);
    for(const measurement of pending){
      try{await financialApi.recordWorkerWorkloadTelemetry({job,measurement});}
      catch(error){process.stderr.write("Workload telemetry could not be recorded for job "+job.id+": "+String(error.message||error)+"\\n");}
      try{await financialApi.recordWorkerResourceUsage({job,measurement});}
      catch(error){process.stderr.write("Resource cost telemetry could not be recorded for job "+job.id+": "+String(error.message||error)+"\\n");}
    }
  };
  const heartbeat=setInterval(()=>{
    if(!renewJobLease(db,job.id,WORKER_ID)){
      leaseLost=true;
      const active=activeProcesses.get(job.id);
      if(active&&!active.killed)active.kill("SIGTERM");
    }
  },15000);
  heartbeat.unref();
  try {
    const execute=current.job_type==="workflow.execute"?executeWorkflowRun:executeMediaJob;
    const result=await execute({
      db,job:current,mediaRoot:MEDIA_ROOT,activeProcesses,cloudTimelineApi,
      onResourceMeasurement:value=>{if(value&&typeof value==="object")resourceMeasurements.push(value);},
      onProgress:value=>{
        const changed=db.prepare("UPDATE jobs SET progress=?,updated_at=? WHERE id=? AND status='running' AND lease_owner=? AND lease_expires_at>?")
          .run(value,now(),job.id,WORKER_ID,now());
        if(changed.changes===1)addJobEvent(db,job.id,job.owner_id,"job.progress",{progress:value});
      }
    });
    const latest=db.prepare("SELECT status,lease_owner,lease_expires_at FROM jobs WHERE id=?").get(job.id);
    if(latest?.status==="cancelled"||leaseLost||latest?.lease_owner!==WORKER_ID||!latest?.lease_expires_at||Date.parse(latest.lease_expires_at)<=Date.now())return;
    if(current.job_type==="media.probe"&&result.metadata){
      const input=parseJson(current.input_json),source=getAccessibleAsset(db,current.owner_id,String(input.sourceAssetId||""),true);
      if(source){const existing=parseJson(source.metadata_json,{});db.prepare("UPDATE assets SET metadata_json=? WHERE id=?").run(json({...existing,probe:result.metadata}),source.id);}
    }
    if(current.job_type==="workflow.execute"&&result?.status==="blocked"){
      const runId=String(parseJson(current.input_json,{}).runId||"");
      const workflowError=runId?db.prepare("SELECT error_json FROM workflow_runs WHERE id=?").get(runId):null;
      const details=parseJson(workflowError?.error_json,{code:"WORKFLOW_BLOCKED",message:"Workflow is waiting for an external job."});
      const changed=db.prepare("UPDATE jobs SET status='blocked',output_json=?,error_json=?,updated_at=?,completed_at=?,available_at=NULL,lease_owner=NULL,lease_expires_at=NULL,lease_heartbeat_at=NULL WHERE id=? AND status='running' AND lease_owner=? AND lease_expires_at>?")
        .run(json(result),json(details),now(),now(),job.id,WORKER_ID,now());
      if(changed.changes===1){
        addJobEvent(db,job.id,job.owner_id,"job.blocked",details);
        audit(db,job.owner_id,"job.blocked","job",job.id,{jobType:job.job_type,runId},job.project_id);
      }
    }else if(completeJob(db,job.id,WORKER_ID,result,now())){
      audit(db,job.owner_id,"job.succeeded","job",job.id,{jobType:job.job_type},job.project_id);
    }
  } catch(error) {
    const latest=db.prepare("SELECT status,attempt_count,max_attempts,lease_owner,lease_expires_at FROM jobs WHERE id=?").get(job.id);
    if(latest?.status==="cancelled"||leaseLost||latest?.lease_owner!==WORKER_ID||!latest?.lease_expires_at||Date.parse(latest.lease_expires_at)<=Date.now())return;
    const workflowRun=current.job_type==="workflow.execute"
      ?db.prepare("SELECT status FROM workflow_runs WHERE job_id=?").get(job.id)
      :null;
    const workflowBlocked=workflowRun?.status==="blocked";
    const retryable=["MEDIA_TIMEOUT","MEDIA_PROCESS_FAILED"].includes(error.code);
    const retry=retryable&&!workflowBlocked&&latest.attempt_count<latest.max_attempts;
    const status=workflowBlocked?"blocked":retry?"queued":"failed";
    const delayMs=retry?Math.min(60000,1000*Math.pow(2,Math.max(0,latest.attempt_count-1))):0;
    const availableAt=retry?new Date(Date.now()+delayMs).toISOString():null;
    const details={code:error.code||"MEDIA_JOB_FAILED",message:String(error.message||"Media job failed.").slice(0,1000),retryable,retryDelayMs:delayMs};
    const changed=db.prepare("UPDATE jobs SET status=?,error_json=?,updated_at=?,completed_at=?,available_at=?,lease_owner=NULL,lease_expires_at=NULL,lease_heartbeat_at=NULL WHERE id=? AND status='running' AND lease_owner=? AND lease_expires_at>?")
      .run(status,json(details),now(),retry?null:now(),availableAt,job.id,WORKER_ID,now());
    if(changed.changes===1)addJobEvent(db,job.id,job.owner_id,workflowBlocked?"job.blocked":retry?"job.retry_scheduled":"job.failed",details);
  } finally {
    await flushResourceMeasurements();
    clearInterval(heartbeat);
  }
}
let workerBusy=false;
const workerTimer=process.env.DISABLE_WORKER==="true"?null:setInterval(async()=>{if(workerBusy)return;workerBusy=true;try{await processNextJob();}catch(error){process.stderr.write("Worker cycle failed: "+String(error.message)+"\\n");}finally{workerBusy=false;}},500);
workerTimer?.unref();
let cloudWorkflowResumeBusy=false;
const cloudWorkflowResumeTimer=cloudTimelineApi&&process.env.DISABLE_WORKER!=="true"?setInterval(async()=>{
 if(cloudWorkflowResumeBusy)return;
 cloudWorkflowResumeBusy=true;
 try{await resumeCompletedCloudVideoWorkflows({db,cloudTimelineApi,onError:error=>process.stderr.write("Cloud workflow resume check failed: "+String(error?.code||error?.message||"RESUME_FAILED")+"\\n")});}
 catch(error){process.stderr.write("Cloud workflow resume cycle failed: "+String(error?.code||error?.message||"RESUME_FAILED")+"\\n");}
 finally{cloudWorkflowResumeBusy=false;}
},5000):null;
cloudWorkflowResumeTimer?.unref();

// Optional, explicitly gated: run only the remote video worker alongside the API process.
// Media/timeline workers remain separate because they can be CPU- and memory-intensive.
const embeddedCloudWorkerSupervisor = process.env.NODE_ENV === "test" ? null : await startEmbeddedCloudWorker();

export function createAppServer() {
  return createServer(async(req,res)=>{
    const cors=originHeaders(req);
    if(cors===null){fail(res,403,"ORIGIN_DENIED","Request origin is not allowed.");return;}
    if(req.method==="OPTIONS"){res.writeHead(204,{"access-control-allow-methods":"GET,POST,PUT,DELETE,OPTIONS","access-control-allow-headers":"content-type,authorization,x-file-name,x-project-id,idempotency-key","access-control-max-age":"600",...cors});res.end();return;}
    const url=new URL(req.url||"/","http://localhost");
    const path=url.pathname;
    if(AUTH_MODE==="supabase"&&!["GET","HEAD","OPTIONS"].includes(req.method)&&path!=="/api/webhooks/flutterwave"&&path!=="/api/webhooks/paddle"){
      const forwardedProto=String(req.headers["x-forwarded-proto"]||"").split(",")[0].trim();
      const scheme=forwardedProto==="https"||req.socket.encrypted?"https":"http";
      try{
        const expectedOrigin=process.env.PUBLIC_APP_URL?new URL(process.env.PUBLIC_APP_URL).origin:scheme+"://"+String(req.headers.host||"");
        assertSameOriginMutation({origin:req.headers.origin,expectedOrigin,secFetchSite:req.headers["sec-fetch-site"]});
      }catch(error){fail(res,error.status||403,error.code||"CSRF_ORIGIN_DENIED",error.message);return;}
    }
    const ratePath=path.startsWith("/api/core-postgres/")?"/core-postgres-projects":path==="/api/cloud/publication-audit"?"/publication-audit":path==="/api/creative/director"&&req.method==="POST"?"/creative-director":path==="/api/creative/storyboard"&&req.method==="POST"?"/creative-storyboard":path==="/api/auth/recover"?"/auth-recover":path.startsWith("/api/auth/")?"/auth":path.startsWith("/api/integrations/google-drive/")?"/google-drive-oauth":path.startsWith("/api/integrations/google-gemini/")?"/google-gemini-files":path.startsWith("/api/integrations/google-gcs/")?"/google-gcs-mirror":path.startsWith("/api/cloud/workflow-assets")?"/workflow-assets":(path==="/api/assets"||path==="/api/cloud/assets")&&req.method==="POST"?"/upload":path.endsWith("/research/import")&&req.method==="POST"?"/research":"";
    if(ratePath){const key=(req.socket.remoteAddress||"unknown")+ratePath;const limit=ratePath==="/auth-recover"?3:ratePath==="/auth"?AUTH_RATE_LIMIT:ratePath==="/google-drive-oauth"?20:ratePath==="/google-gemini-files"||ratePath==="/google-gcs-mirror"?5:ratePath==="/research"?10:ratePath==="/ai-upscale-self-test"?2:ratePath==="/publication-audit"||ratePath==="/workflow-assets"||ratePath==="/core-postgres-projects"?60:ratePath==="/creative-director"?5:ratePath==="/creative-storyboard"?5:30;const rateWindow=ratePath==="/auth-recover"?3600000:60000;if(!rateAllowed(key,limit,rateWindow)){fail(res,429,"RATE_LIMITED","Too many requests. Wait before trying again.");return;}}
    try {
      if(!path.startsWith("/api/")&&req.method==="GET"){
        const decoded=decodeURIComponent(path);
        let file=resolve(WEB_ROOT,"."+decoded);
        const webPrefix=WEB_ROOT.endsWith(sep)?WEB_ROOT:WEB_ROOT+sep;
        if(!file.startsWith(webPrefix)&&file!==join(WEB_ROOT,"index.html"))file=join(WEB_ROOT,"index.html");
        if(!existsSync(file)||!statSync(file).isFile())file=join(WEB_ROOT,"index.html");
        if(existsSync(file)&&statSync(file).isFile()){
          const ext=extname(file).toLowerCase();
          const types={".html":"text/html; charset=utf-8",".js":"text/javascript; charset=utf-8",".css":"text/css; charset=utf-8",".svg":"image/svg+xml",".png":"image/png",".jpg":"image/jpeg",".webp":"image/webp",".woff2":"font/woff2",".json":"application/json"};
          res.writeHead(200,{"content-type":types[ext]||"application/octet-stream","cache-control":ext===".html"?"no-cache":"public, max-age=31536000, immutable",...SECURITY_HEADERS,...(ext===".html"?{"content-security-policy":HTML_CSP}:{}),...cors});
          createReadStream(file).pipe(res);return;
        }
      }
      if(path==="/api/ready"&&req.method==="GET"){
        const readiness=evaluateReadiness({
          nodeEnv:process.env.NODE_ENV||"development",
          authMode:AUTH_MODE,
          requirePersistentDataDir:REQUIRE_PERSISTENT_DATA_DIR,
          dataDirExists:existsSync(DATA_DIR),
          databaseWithinDataDir:isWithinDataDir(DB_FILE),
          mediaWithinDataDir:isWithinDataDir(MEDIA_ROOT),
          dataDirPersistence:DATA_DIR_PERSISTENCE,
          cloudTimelineApiEnabled:Boolean(cloudTimelineApi),
          cloudTimelineStorageReady:cloudTimelineReadiness.ready===true&&cloudTimelineReadiness.storage==="private",
          serverManagedSessionsReady:Boolean(supabaseSessionStore&&supabaseSessionRefresh),
          supabaseUrl:process.env.SUPABASE_URL||"",
          supabasePublishableKey:process.env.SUPABASE_PUBLISHABLE_KEY||process.env.SUPABASE_ANON_KEY||"",
          supabaseServiceRoleKey:SUPABASE_SERVER_KEY||"",
          imageGatewayEnabled:process.env.IMAGE_GATEWAY_ENABLED==="true",
          imageGatewayConfigured:(()=>{const provider=String(process.env.IMAGE_GATEWAY_PROVIDER||"openai-compatible").toLowerCase();if(provider==="gemini")return Boolean(process.env.GEMINI_API_KEY&&process.env.GEMINI_IMAGE_MODEL&&process.env.IMAGE_GATEWAY_ALLOW_REMOTE==="true");if(provider==="fal")return Boolean(process.env.FAL_KEY&&process.env.FAL_IMAGE_MODEL&&process.env.IMAGE_GATEWAY_ALLOW_REMOTE==="true");try{const url=new URL(process.env.IMAGE_GATEWAY_URL||"");const local=["localhost","127.0.0.1","::1"].includes(url.hostname.toLowerCase());return Boolean(process.env.IMAGE_GATEWAY_MODEL&&(local||process.env.IMAGE_GATEWAY_ALLOW_REMOTE==="true"));}catch{return false;}})(),
          textGatewayEnabled:process.env.AI_GATEWAY_ENABLED==="true",
          textGatewayConfigured:(()=>{try{const url=new URL(process.env.AI_GATEWAY_URL||"");const local=["localhost","127.0.0.1","::1"].includes(url.hostname.toLowerCase());return Boolean(process.env.AI_GATEWAY_MODEL&&(local||process.env.AI_GATEWAY_ALLOW_REMOTE==="true"));}catch{return false;}})()
        });
        const neonReady=!neonStagingReadinessProbe.enabled||neonStagingPersistenceReadiness.ready===true;
        const combinedReadiness={...readiness,neonStagingPersistence:neonStagingPersistenceReadiness,ready:readiness.ready&&neonReady,status:readiness.ready&&neonReady?"ready":"not_ready"};
        send(res,combinedReadiness.ready?200:503,combinedReadiness,cors);return;
      }
      if(path==="/api/health"&&req.method==="GET"){
        const localAssetUploadPolicy=evaluateLocalAssetUploadPolicy({nodeEnv:process.env.NODE_ENV,dataDirPersistence:DATA_DIR_PERSISTENCE,requirePersistentDataDir:REQUIRE_PERSISTENT_DATA_DIR});
        const creativeArtifactsHealth=creativeArtifactsPostgres
          ?await creativeArtifactsPostgres.checkReadiness().catch(error=>({backend:"supabase-postgres",configured:true,ready:false,durableAcrossDeploys:false,errorCode:error.code||"CREATIVE_ARTIFACT_DATABASE_UNAVAILABLE"}))
          :{...creativeArtifactPersistence(),configured:false,ready:false,blocker:creativeArtifactsPostgresBlocker,blockers:[creativeArtifactsPostgresBlocker||"CREATIVE_ARTIFACTS_POSTGRES_NOT_READY"]};
        const cloudProjectsHealth=cloudProjectRepository
          ?await cloudProjectRepository.checkReadiness().catch(error=>({backend:"supabase-postgres",configured:true,ready:false,durableAcrossDeploys:false,errorCode:error.code||"CLOUD_PROJECT_DATABASE_UNAVAILABLE"}))
          :{backend:"sqlite",configured:false,ready:false,durableAcrossDeploys:false,blocker:cloudProjectsPostgresBlocker};
        const cloudWorkflowsHealth=cloudWorkflowRepository
          ?await cloudWorkflowRepository.checkReadiness().catch(error=>({backend:"supabase-postgres",configured:true,ready:false,durableAcrossDeploys:false,errorCode:error.code||"CLOUD_WORKFLOW_DATABASE_UNAVAILABLE"}))
          :{backend:"sqlite",configured:false,ready:false,durableAcrossDeploys:false,blocker:cloudWorkflowPostgresBlocker};
        send(res,200,{status:"ok",neonStagingPersistence:neonStagingPersistenceReadiness,localAssetUploads:{enabled:localAssetUploadPolicy.allowed,code:localAssetUploadPolicy.code,message:localAssetUploadPolicy.message},staging:{d1WorkspaceEnabled:Boolean(String(process.env.D1_STAGING_WORKER_URL||"").trim()),localAuthEnabled:stagingLocalAuthPolicy.enabled},storage:"local-disk",database:"sqlite",persistence:{dataDirectory:DATA_DIR_PERSISTENCE,persistentVolumeRequired:REQUIRE_PERSISTENT_DATA_DIR},cloudProjects:cloudProjectsHealth,cloudWorkflowDefinitions:{...cloudWorkflowsHealth,enabled:cloudWorkflowsPostgresEnabled},creativeArtifacts:creativeArtifactsHealth,media:{ffmpeg:executableAvailable("ffmpeg"),ffprobe:executableAvailable("ffprobe")},imageGateway:{enabled:process.env.IMAGE_GATEWAY_ENABLED==="true",configured:(()=>{const provider=String(process.env.IMAGE_GATEWAY_PROVIDER||"openai-compatible").toLowerCase();if(provider==="gemini")return Boolean(process.env.GEMINI_API_KEY&&process.env.GEMINI_IMAGE_MODEL&&process.env.IMAGE_GATEWAY_ALLOW_REMOTE==="true");if(provider==="fal")return Boolean(process.env.FAL_KEY&&process.env.FAL_IMAGE_MODEL&&process.env.IMAGE_GATEWAY_ALLOW_REMOTE==="true");try{const url=new URL(process.env.IMAGE_GATEWAY_URL||"");const local=["localhost","127.0.0.1","::1"].includes(url.hostname.toLowerCase());return Boolean(process.env.IMAGE_GATEWAY_MODEL&&(local||process.env.IMAGE_GATEWAY_ALLOW_REMOTE==="true"));}catch{return false;}})()},textGateway:{enabled:process.env.AI_GATEWAY_ENABLED==="true",configured:(()=>{try{const url=new URL(process.env.AI_GATEWAY_URL||"");const local=["localhost","127.0.0.1","::1"].includes(url.hostname.toLowerCase());return Boolean(process.env.AI_GATEWAY_MODEL&&(local||process.env.AI_GATEWAY_ALLOW_REMOTE==="true"));}catch{return false;}})()},authMode:AUTH_MODE,authSession:{opaqueCookie:true,encryptedServerTokens:Boolean(supabaseSessionStore),configurationReady:AUTH_MODE!=="supabase"||Boolean(supabaseSessionStore)},googleDriveOAuth:{enabled:googleDriveOAuthEnabled,configured:Boolean(googleDriveOAuth),exportRecoveryConfigured:Boolean(googleDriveExportAttemptStore)},cloudMedia:buildCloudMediaHealth({enabled:Boolean(cloudTimelineApi),readiness:cloudTimelineReadiness,storageProvider:process.env.CLOUD_MEDIA_STORAGE_PROVIDER||"supabase",uploadLimitBytes:CLOUD_MEDIA_MAX_UPLOAD_BYTES,blockers:cloudMediaReadinessBlockers}),cloudMediaJobsApi:{enabled:cloudMediaJobsApiEnabled&&Boolean(cloudTimelineApi),blockers:cloudMediaJobsApiEnabled?[]:["CLOUD_MEDIA_JOBS_API_ENABLED"]},billing:{enabled:financialApiEnabled,refundsEnabled:financialApiEnabled&&process.env.FLW_REFUNDS_ENABLED==="true",provider:process.env.FLW_API_BASE_URL==="https://f4bexperience.flutterwave.com"?"live":"sandbox",providerKeyConfigured:Boolean(process.env.FLW_CLIENT_ID&&process.env.FLW_CLIENT_SECRET),webhookSecretConfigured:Boolean(process.env.FLW_SECRET_HASH),paddlePesapal:providerSubscriptionBillingReadiness},cloudVideoWorker:{enabled:process.env.CLOUD_WORKER_ENABLED==="true"&&process.env.CLOUD_VIDEO_WORKER_ENABLED==="true",remoteExecutionGates:process.env.VIDEO_GATEWAY_ENABLED==="true"&&process.env.VIDEO_GATEWAY_ALLOW_REMOTE==="true",falAdapterConfigured:Boolean(process.env.FAL_VIDEO_MODEL&&process.env.FAL_KEY&&process.env.FAL_BILLING_KEY),lumaAdapterConfigured:process.env.LUMA_VIDEO_ENABLED==="true"&&process.env.LUMA_VIDEO_ALLOW_REMOTE==="true"&&Boolean(process.env.LUMA_AGENTS_API_KEY)&&Number.isFinite(Number(process.env.LUMA_USD_PER_CREDIT))&&Number(process.env.LUMA_USD_PER_CREDIT)>0&&Number(process.env.LUMA_USD_PER_CREDIT)<=1000,modelRouterEnabled:process.env.RUNWAY_MODEL_ROUTER_ENABLED==="true",modelRouterRemoteEnabled:process.env.RUNWAY_VIDEO_ALLOW_REMOTE==="true",modelRouterConfigPresent:/^[a-z][a-z0-9_-]{0,63}$/.test(String(process.env.RUNWAY_VIDEO_ROUTER_CONFIG||"")),providerCredentialConfigured:Boolean(process.env.RUNWAY_API_KEY||process.env.RUNWAYML_API_SECRET),outputHostAllowlistConfigured:(()=>{const hosts=String(process.env.CLOUD_VIDEO_OUTPUT_HOSTS||"").split(",").map(value=>value.trim()).filter(Boolean);return hosts.length>0&&hosts.length<=100&&hosts.every(host=>/^(?:\*\.)?[a-z0-9.-]{1,253}$/i.test(host));})(),supabaseCredentialsConfigured:Boolean(process.env.SUPABASE_URL&&SUPABASE_SERVER_KEY),directRunwayModelsRequested:Boolean(String(process.env.RUNWAY_VIDEO_MODELS||"").trim()),runtimeMode:embeddedCloudWorkerSupervisor?"embedded-api-process":"separate-process",inProcessSupervisorActive:Boolean(embeddedCloudWorkerSupervisor)},version:"0.1.0"},cors);return;
      }
      if(path==="/api/auth/recover"&&req.method==="POST"){
        if(AUTH_MODE!=="supabase"){fail(res,501,"PASSWORD_RECOVERY_UNAVAILABLE","Password recovery is available only when Supabase authentication is configured.");return;}const publicAppUrl=String(process.env.PUBLIC_APP_URL||"").trim();if(!publicAppUrl){fail(res,503,"PASSWORD_RECOVERY_NOT_CONFIGURED","Password recovery needs PUBLIC_APP_URL and an exact matching Supabase Auth redirect URL.");return;}let redirect;try{redirect=new URL(publicAppUrl);}catch{fail(res,503,"PASSWORD_RECOVERY_NOT_CONFIGURED","PUBLIC_APP_URL is not a valid absolute URL.");return;}const localRedirect=process.env.NODE_ENV!=="production"&&["localhost","127.0.0.1","::1"].includes(redirect.hostname);if((redirect.protocol!=="https:"&&!localRedirect)||redirect.username||redirect.password||redirect.search||redirect.hash||redirect.pathname!=="/"){fail(res,503,"PASSWORD_RECOVERY_NOT_CONFIGURED","PUBLIC_APP_URL must be an HTTPS site origin ending in /, without credentials, query parameters or fragments.");return;}const body=await readJson(req);await requestSupabasePasswordRecovery({supabaseUrl:process.env.SUPABASE_URL,publishableKey:process.env.SUPABASE_PUBLISHABLE_KEY,email:String(body.email||""),redirectTo:redirect.origin+"/"});send(res,200,{ok:true,message:"If an account exists for that address, a password recovery email has been sent."},cors);return;
      }
      if(path==="/api/auth/password"&&req.method==="PUT"){
        if(AUTH_MODE!=="supabase"){fail(res,501,"PASSWORD_RECOVERY_UNAVAILABLE","Password recovery is available only when Supabase authentication is configured.");return;}const accessToken=String(req.headers.authorization||"").replace(/^Bearer\s+/i,"");if(!accessToken){fail(res,401,"RECOVERY_SESSION_REQUIRED","Open the password recovery link from your email before choosing a new password.");return;}const config={supabaseUrl:process.env.SUPABASE_URL,publishableKey:process.env.SUPABASE_PUBLISHABLE_KEY};const recoveryUser=await getSupabaseUser({...config,accessToken});if(!recoveryUser||!isSupabaseRecoveryToken({accessToken,userId:recoveryUser.id,supabaseUrl:config.supabaseUrl})){fail(res,401,"RECOVERY_SESSION_INVALID","This password recovery link is invalid or expired. Request a new one.");return;}const body=await readJson(req);const updated=await updateSupabasePassword({...config,accessToken,password:String(body.password||"")});send(res,200,{ok:true,user:updated.user},cors);return;
      }
      if(path==="/api/auth/register"&&req.method==="POST"){
        const body=await readJson(req);const email=String(body.email||"").trim().toLowerCase();const password=String(body.password||"");
        if(AUTH_MODE==="supabase"){
          const result=await signUpWithSupabasePassword({supabaseUrl:process.env.SUPABASE_URL,publishableKey:process.env.SUPABASE_PUBLISHABLE_KEY,email,password});
          if(result.confirmationRequired){send(res,202,{confirmationRequired:true,user:result.user,authMode:"supabase"},cors);return;}
          const stored=createSupabaseBrowserSession(result);setSupabaseSessionCookies(res,stored.token,stored.expiresIn);send(res,201,{user:result.user,authMode:"supabase"},cors);return;
        }
        if(AUTH_MODE!=="local"||(process.env.NODE_ENV==="production"&&!stagingLocalAuthPolicy.enabled)){fail(res,403,"REGISTRATION_DISABLED","Local account registration is disabled in this environment.");return;}
        if(stagingLocalAuthPolicy.enabled){
          try{assertSameOriginMutation({origin:req.headers.origin,expectedOrigin:stagingLocalAuthPolicy.origin,secFetchSite:req.headers["sec-fetch-site"]});}
          catch(error){fail(res,error.status||403,error.code||"CSRF_ORIGIN_DENIED",error.message);return;}
          if(!isStagingLocalAuthEmailAllowed(stagingLocalAuthPolicy,email)){fail(res,403,"STAGING_EMAIL_NOT_ALLOWED","This staging account is not on the local test allowlist.");return;}
        }
        if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)||password.length<12){fail(res,400,"INVALID_CREDENTIALS","Enter a valid email and a password of at least 12 characters.");return;}
        const id=randomUUID(),salt=randomBytes(16).toString("hex"),passwordHash=scryptSync(password,salt,64).toString("hex");
        try{db.prepare("INSERT INTO users(id,email,password_hash,password_salt) VALUES(?,?,?,?)").run(id,email,passwordHash,salt);}
        catch{fail(res,409,"ACCOUNT_EXISTS","An account with this email already exists.");return;}
        const token=createLocalSession(id);setCookie(res,token,SESSION_DAYS*86400);audit(db,id,"account.created","user",id,{authMode:"local"});
        send(res,201,{user:{id,email},authMode:"local"},cors);return;
      }
      if(path==="/api/auth/login"&&req.method==="POST"){
        const body=await readJson(req);const email=String(body.email||"").trim().toLowerCase();const password=String(body.password||"");
        if(AUTH_MODE==="supabase"){
          const session=await signInWithSupabasePassword({supabaseUrl:process.env.SUPABASE_URL,publishableKey:process.env.SUPABASE_PUBLISHABLE_KEY,email,password});
          const stored=createSupabaseBrowserSession(session);setSupabaseSessionCookies(res,stored.token,stored.expiresIn);send(res,200,{user:session.user,authMode:"supabase"},cors);return;
        }
        if(AUTH_MODE!=="local"){fail(res,403,"USE_EXTERNAL_AUTH","Sign in through the configured identity provider.");return;}
        if(stagingLocalAuthPolicy.enabled){
          try{assertSameOriginMutation({origin:req.headers.origin,expectedOrigin:stagingLocalAuthPolicy.origin,secFetchSite:req.headers["sec-fetch-site"]});}
          catch(error){fail(res,error.status||403,error.code||"CSRF_ORIGIN_DENIED",error.message);return;}
          if(!isStagingLocalAuthEmailAllowed(stagingLocalAuthPolicy,email)){fail(res,401,"INVALID_CREDENTIALS","Email or password is incorrect.");return;}
        }
        if(password.length===0||password.length>256){fail(res,401,"INVALID_CREDENTIALS","Email or password is incorrect.");return;}
        const user=db.prepare("SELECT * FROM users WHERE email=? COLLATE NOCASE").get(email);
        const candidate=user?scryptSync(password,user.password_salt,64).toString("hex"):"";
        const valid=!!user&&candidate.length===user.password_hash.length&&timingSafeEqual(Buffer.from(candidate,"hex"),Buffer.from(user.password_hash,"hex"));
        if(!valid){fail(res,401,"INVALID_CREDENTIALS","Email or password is incorrect.");return;}
        const token=createLocalSession(user.id);setCookie(res,token,SESSION_DAYS*86400);
        send(res,200,{user:{id:user.id,email:user.email},authMode:"local"},cors);return;
      }
      if(path==="/api/auth/logout"&&req.method==="POST"){
        const localToken=cookieValue(req,"ev_session");if(localToken)db.prepare("DELETE FROM sessions WHERE token_hash=?").run(hash(localToken));
        if(AUTH_MODE==="supabase"){
          const browserToken=cookieValue(req,"ev_supabase_session");
          const stored=supabaseSessionStore?.get(browserToken);
          if(stored?.accessToken)await revokeSupabaseSession({supabaseUrl:process.env.SUPABASE_URL,publishableKey:process.env.SUPABASE_PUBLISHABLE_KEY,accessToken:stored.accessToken});
          supabaseSessionStore?.delete(browserToken);
          clearSupabaseSessionCookies(res);
        }else setCookie(res,"",0);
        send(res,200,{ok:true},cors);return;
      }
      if(path==="/api/webhooks/paddle"&&req.method==="POST"){
        if(!providerSubscriptionBilling){fail(res,503,"PADDLE_PESAPAL_BILLING_DISABLED","Paddle/Pesapal billing is not configured for this environment.");return;}
        const rawBody=await readRawBody(req,1024*1024);
        const result=await providerSubscriptionBilling.handlePaddleWebhook({rawBody,signature:String(req.headers["paddle-signature"]||"")});
        send(res,result.status,result.body,cors);return;
      }
      if(path==="/api/webhooks/pesapal"&&req.method==="GET"){
        if(!providerSubscriptionBilling){fail(res,503,"PADDLE_PESAPAL_BILLING_DISABLED","Paddle/Pesapal billing is not configured for this environment.");return;}
        const result=await providerSubscriptionBilling.handlePesapalIpn(Object.fromEntries(url.searchParams.entries()));
        send(res,result.status,result.body,cors);return;
      }
      if(path==="/api/webhooks/flutterwave"&&req.method==="POST"){
        if(!financialApi){fail(res,503,"BILLING_DISABLED","Flutterwave webhooks are disabled until financial staging is enabled.");return;}
        const rawBody=await readRawBody(req,1024*1024);
        const webhookResult=await financialApi.handleWebhook({rawBody,signatureV4:String(req.headers["flutterwave-signature"]||""),signatureV3:String(req.headers["verif-hash"]||"")});
        send(res,webhookResult.status,webhookResult.body,cors);return;
      }
      if(path==="/api/integrations/google-drive/callback"&&req.method==="GET"){
        if(!googleDriveOAuth){fail(res,503,"GOOGLE_DRIVE_OAUTH_NOT_CONFIGURED","Google Drive connection is not enabled.");return;}
        if(url.searchParams.has("error")){res.writeHead(303,{"location":"/?googleDrive=error","cache-control":"no-store",...SECURITY_HEADERS});res.end();return;}
        try{
          await googleDriveOAuth.complete({state:url.searchParams.get("state"),code:url.searchParams.get("code")});
          res.writeHead(303,{"location":"/?googleDrive=connected","cache-control":"no-store",...SECURITY_HEADERS});res.end();return;
        }catch(error){
          process.stderr.write("Google Drive OAuth callback failed: "+String(error.code||"GOOGLE_DRIVE_CALLBACK_FAILED")+"\\n");
          res.writeHead(303,{"location":"/?googleDrive=error","cache-control":"no-store",...SECURITY_HEADERS});res.end();return;
        }
      }
      const user=await authenticate(req,res);
      if(!user){fail(res,401,"AUTH_REQUIRED","Sign in to access this workspace.");return;}
      const corePostgresApiResponse=await corePostgresProjectApi.handle({
        method:req.method,
        path,
        user,
        readJson:()=>readJson(req)
      });
      if(corePostgresApiResponse){
        send(res,corePostgresApiResponse.status,corePostgresApiResponse.body,cors);return;
      }
      if(path==="/api/integrations/google-drive/status"&&req.method==="GET"){
        if(!googleDriveOAuth||!googleDriveConnectionStore){fail(res,503,"GOOGLE_DRIVE_OAUTH_NOT_CONFIGURED","Google Drive connection is not enabled.");return;}
        try{const connection=await googleDriveConnectionStore.get(user.id);send(res,200,{connected:Boolean(connection),email:connection?.email||null,grantedScopes:connection?.grantedScopes||[]},cors);return;}
        catch(error){fail(res,503,error.code||"GOOGLE_CONNECTION_STORE_UNAVAILABLE","Google Drive connection status is temporarily unavailable.");return;}
      }
      if(path==="/api/integrations/google-drive/connect"&&req.method==="POST"){
        if(!googleDriveOAuth){fail(res,503,"GOOGLE_DRIVE_OAUTH_NOT_CONFIGURED","Google Drive connection is not enabled.");return;}
        try{send(res,200,await googleDriveOAuth.begin({ownerId:user.id}),cors);return;}
        catch(error){fail(res,503,error.code||"GOOGLE_OAUTH_UNAVAILABLE","Google Drive authorization could not be started.");return;}
      }
      if(path==="/api/integrations/google-drive/picker-token"&&req.method==="POST"){
        if(!googleDriveOAuth){fail(res,503,"GOOGLE_DRIVE_OAUTH_NOT_CONFIGURED","Google Drive connection is not enabled.");return;}
        const developerKey=String(process.env.GOOGLE_PICKER_API_KEY||"").trim();
        const appId=String(process.env.GOOGLE_CLOUD_PROJECT_NUMBER||"").trim();
        if(!developerKey||developerKey.length>512||appId.length<6||appId.length>24||appId.split("").some(ch=>ch<"0"||ch>"9")){
          fail(res,503,"GOOGLE_PICKER_NOT_CONFIGURED","Google Picker API key and numeric Cloud project number are not configured.");return;
        }
        try{const accessToken=await googleDriveOAuth.getAccessToken({ownerId:user.id});send(res,200,{accessToken,developerKey,appId,expiresInSeconds:300},cors);return;}
        catch(error){fail(res,401,error.code||"GOOGLE_OAUTH_NOT_CONNECTED","Connect Google Drive before opening the file picker.");return;}
      }
      if(path==="/api/integrations/google-drive/disconnect"&&req.method==="POST"){
        if(!googleDriveOAuth){fail(res,503,"GOOGLE_DRIVE_OAUTH_NOT_CONFIGURED","Google Drive connection is not enabled.");return;}
        try{const result=await googleDriveOAuth.disconnect({ownerId:user.id});audit(db,user.id,"integration.google_drive.disconnected","integration","google-drive",{revoked:result.revoked});send(res,200,result,cors);return;}
        catch(error){fail(res,503,error.code||"GOOGLE_OAUTH_DISCONNECT_FAILED","Google Drive could not be disconnected cleanly.");return;}
      }
      if(path==="/api/integrations/google-drive/import"&&req.method==="POST"){
        if(!googleDriveBridge){fail(res,503,"GOOGLE_DRIVE_OAUTH_NOT_CONFIGURED","Google Drive file import is not enabled.");return;}
        const body=await readJson(req);
        if(!body||typeof body!=="object"||Array.isArray(body)){fail(res,400,"GOOGLE_DRIVE_IMPORT_INVALID","A file selection is required.");return;}
        try{
          const result=await googleDriveBridge.importFile({ownerId:user.id,projectId:body.projectId||null,fileId:body.fileId});
          audit(db,user.id,"integration.google_drive.file_imported","asset",result.asset.id,{providerFileId:result.sourceFileId,projectId:body.projectId||null});
          send(res,201,{asset:result.asset,source:result.source},cors);return;
        }catch(error){
          const code=error.code||"GOOGLE_DRIVE_IMPORT_FAILED";
          const status=code==="GOOGLE_DRIVE_AUTH_REQUIRED"?401:code==="GOOGLE_DRIVE_FILE_UNSUPPORTED"||code==="GOOGLE_DRIVE_FILE_ID_INVALID"?400:code==="GOOGLE_DRIVE_ACCESS_DENIED"||code==="GOOGLE_DRIVE_ASSET_FORBIDDEN"?403:502;
          fail(res,status,code,error.message||"Google Drive file import failed.");return;
        }
      }
      if(path==="/api/integrations/google-drive/export"&&req.method==="POST"){
        if(!googleDriveBridge){fail(res,503,"GOOGLE_DRIVE_OAUTH_NOT_CONFIGURED","Google Drive file export is not enabled.");return;}
        const body=await readJson(req);
        if(!body||typeof body!=="object"||Array.isArray(body)){fail(res,400,"GOOGLE_DRIVE_EXPORT_INVALID","A private asset selection is required.");return;}
        try{
          const result=await googleDriveBridge.uploadPrivateAsset({ownerId:user.id,projectId:body.projectId||null,assetId:body.assetId,parentFolderId:body.parentFolderId||null});
          audit(db,user.id,"integration.google_drive.file_exported","asset",body.assetId,{driveFileId:result.id,projectId:body.projectId||null});
          send(res,201,{file:result},cors);return;
        }catch(error){
          const code=error.code||"GOOGLE_DRIVE_EXPORT_FAILED";
          const status=code==="GOOGLE_DRIVE_AUTH_REQUIRED"?401:code==="GOOGLE_DRIVE_ASSET_FORBIDDEN"?403:code==="GOOGLE_DRIVE_EXPORT_SCOPE_INVALID"?400:502;
          fail(res,status,code,error.message||"Google Drive file export failed.");return;
        }
      }
      if(path==="/api/integrations/google-gemini/files/status"&&req.method==="GET"){
        send(res,200,{enabled:Boolean(googleGeminiFilesUpload)},cors);return;
      }
      if(path==="/api/integrations/google-gemini/files/prepare"&&req.method==="POST"){
        if(!googleGeminiFilesUpload){fail(res,503,"GOOGLE_GEMINI_FILES_DISABLED","Private Gemini Files uploads are disabled by server policy.");return;}
        const body=await readJson(req,12*1024);
        try{
          const result=await googleGeminiFilesUpload.prepare({
            ownerId:user.id,projectId:body?.projectId||null,assetId:body?.assetId,mediaType:body?.mediaType
          });
          send(res,200,{file:result},cors);return;
        }catch(error){
          const status=error.status||(
            error.code==="GEMINI_FILE_AUTH_REQUIRED"?401:
            error.code==="GEMINI_FILE_REQUEST_INVALID"?400:
            error.code==="PROJECT_NOT_FOUND"?404:
            error.code==="EDITOR_REQUIRED"?403:
            error.code==="GEMINI_FILE_ASSET_SCOPE_INVALID"?403:
            error.code==="GEMINI_FILE_ASSET_UNAVAILABLE"?404:502
          );
          fail(res,status,error.code||"GOOGLE_GEMINI_FILES_PREPARE_FAILED",error.message||"Private asset could not be prepared for Gemini.");return;
        }
      }
      if(path==="/api/integrations/google-gcs/mirror/status"&&req.method==="GET"){
        send(res,200,{enabled:Boolean(googleGeminiGcsMirrorUpload)},cors);return;
      }
      if(path==="/api/integrations/google-gcs/register"&&req.method==="POST"){
        if(!googleGeminiGcsMirrorUpload){fail(res,503,"GOOGLE_GCS_MIRROR_DISABLED","Private Gemini GCS registration is disabled by server policy.");return;}
        const body=await readJson(req,12*1024);
        try{
          const result=await googleGeminiGcsMirrorUpload.registerWithGemini({
            ownerId:user.id,projectId:body?.projectId||null,assetId:body?.assetId,mediaType:body?.mediaType
          });
          send(res,200,{file:result},cors);return;
        }catch(error){
          const status=error.status||(
            error.code==="PROJECT_NOT_FOUND"?404:
            error.code==="EDITOR_REQUIRED"?403:
            error.code==="GEMINI_GCS_MIRROR_REQUEST_INVALID"?400:
            ["GEMINI_GCS_ASSET_SCOPE_INVALID","GEMINI_GCS_ASSET_FORBIDDEN","GEMINI_GCS_ASSET_INVALID","GEMINI_GCS_IAM_ACCESS_DENIED"].includes(error.code)?403:
            ["GEMINI_GCS_ASSET_NOT_FOUND","GEMINI_GCS_SOURCE_NOT_FOUND","GEMINI_GCS_SOURCE_FILE_MISSING"].includes(error.code)?404:
            ["GEMINI_GCS_ATTEMPT_STORE_UNAVAILABLE","GEMINI_GCS_ATTEMPT_STORE_TIMEOUT"].includes(error.code)?503:
            error.code==="GEMINI_GCS_RATE_LIMITED"?429:502
          );
          fail(res,status,error.code||"GOOGLE_GCS_REGISTRATION_FAILED",error.message||"Private asset could not be registered with Gemini.");return;
        }
      }
      if(path==="/api/integrations/google-gcs/mirror"&&req.method==="POST"){
        if(!googleGeminiGcsMirrorUpload){fail(res,503,"GOOGLE_GCS_MIRROR_DISABLED","Private GCS mirroring is disabled by server policy.");return;}
        const body=await readJson(req,12*1024);
        try{
          const result=await googleGeminiGcsMirrorUpload.mirror({
            ownerId:user.id,projectId:body?.projectId||null,assetId:body?.assetId
          });
          send(res,200,{mirror:result},cors);return;
        }catch(error){
          const status=error.status||(
            error.code==="PROJECT_NOT_FOUND"?404:
            error.code==="EDITOR_REQUIRED"?403:
            error.code==="GEMINI_GCS_MIRROR_REQUEST_INVALID"?400:
            ["GEMINI_GCS_ASSET_SCOPE_INVALID","GEMINI_GCS_ASSET_FORBIDDEN","GEMINI_GCS_ASSET_INVALID"].includes(error.code)?403:
            error.code==="GEMINI_GCS_SOURCE_FILE_MISSING"?404:
            ["GEMINI_GCS_ATTEMPT_STORE_UNAVAILABLE","GEMINI_GCS_ATTEMPT_STORE_TIMEOUT"].includes(error.code)?503:502
          );
          fail(res,status,error.code||"GOOGLE_GCS_MIRROR_FAILED",error.message||"Private asset could not be mirrored to Google Cloud Storage.");return;
        }
      }
      if(path==="/api/security/owner"&&req.method==="GET"){
        const ownerIdentity=AUTH_MODE==="supabase"&&isPlatformOwnerIdentity(user);
        if(!ownerIdentity){send(res,200,{ownerIdentity:false,emailVerified:user.emailVerified===true,assuranceLevel:user.assuranceLevel||"aal1",adminAccess:false,factors:[]},cors);return;}
        const browserToken=cookieValue(req,"ev_supabase_session"),stored=supabaseSessionStore?.get(browserToken);
        if(!stored){fail(res,401,"AUTH_REQUIRED","A valid owner session is required.");return;}
        const factors=await listSupabaseMfaFactors({supabaseUrl:process.env.SUPABASE_URL,publishableKey:process.env.SUPABASE_PUBLISHABLE_KEY,accessToken:stored.accessToken});
        const safeFactors=(Array.isArray(factors?.factors)?factors.factors:[]).map(f=>({id:String(f.id||""),factor_type:String(f.factor_type||""),friendly_name:String(f.friendly_name||"Authenticator").slice(0,80),status:String(f.status||"unverified"),created_at:f.created_at||null})).filter(f=>/^[0-9a-f-]{36}$/i.test(f.id));
        res.setHeader("cache-control","no-store");send(res,200,{ownerIdentity:true,emailVerified:true,assuranceLevel:user.assuranceLevel||"aal1",adminAccess:isPlatformAdministrator(user),activeSessions:supabaseSessionStore.getSessionsForUser(user.id).length,factors:safeFactors},cors);return;
      }
      if(path==="/api/security/owner/sessions/revoke-all"&&req.method==="POST"){
        if(AUTH_MODE!=="supabase"||!isPlatformAdministrator(user)){fail(res,403,"OWNER_AAL2_REQUIRED","Only the verified owner with an AAL2 session may revoke all owner sessions.");return;}
        if(!isRecentOwnerAal2(user)){fail(res,403,"OWNER_REAUTH_REQUIRED","Complete MFA again before revoking owner sessions.");return;}
        if(!supabaseSessionStore||!SUPABASE_SERVER_KEY||!process.env.SUPABASE_PUBLISHABLE_KEY){fail(res,503,"OWNER_SESSION_REVOCATION_UNAVAILABLE","Encrypted session storage and server-side Supabase audit credentials are required.");return;}
        try{const scheme=String(req.headers["x-forwarded-proto"]||(req.socket?.encrypted?"https":"http")).split(",")[0].trim();assertSameOriginMutation({origin:req.headers.origin,expectedOrigin:scheme+"://"+String(req.headers.host||""),secFetchSite:req.headers["sec-fetch-site"]});}
        catch(error){fail(res,error.status||403,error.code||"CSRF_ORIGIN_DENIED",error.message||"A same-origin request is required.");return;}
        if(!rateAllowed("owner-revoke-all:"+user.id,1,300000)){fail(res,429,"RATE_LIMITED","Owner-wide session revocation is limited to one attempt every five minutes.");return;}
        const body=await readJson(req,12*1024),rawReason=typeof body.reason==="string"?body.reason.trim():"",reason=sanitizeAdminAuditReason(rawReason);
        if(rawReason.length<8||reason.length<8){fail(res,400,"ADMIN_ACTION_REASON_REQUIRED","Provide a meaningful audit reason of at least 8 characters; do not include passwords, tokens or authenticator codes.");return;}
        const auditBase={supabaseUrl:process.env.SUPABASE_URL,serviceRoleKey:SUPABASE_SERVER_KEY,actorId:user.id,subjectType:"owner",subjectId:user.id};
        try{
          await writeSupabaseAdminAudit({...auditBase,eventType:"platform_admin.owner_sessions_revocation_requested",details:{reason}});
          const result=await revokeSupabaseUserSessions({store:supabaseSessionStore,userId:user.id,supabaseUrl:process.env.SUPABASE_URL,publishableKey:process.env.SUPABASE_PUBLISHABLE_KEY,refreshSession:refreshSupabaseSession,revokeGlobally:revokeSupabaseSessionGlobally});
          clearSupabaseSessionCookies(res);
          await writeSupabaseAdminAudit({...auditBase,eventType:"platform_admin.owner_sessions_revoked",details:{reason,revokedSessions:result.revokedSessions,remoteRevoked:result.remoteRevoked}});
          audit(db,user.id,"platform_admin.owner_sessions_revoked","owner",user.id,{reason,revokedSessions:result.revokedSessions});
          send(res,200,{ok:true,revokedSessions:result.revokedSessions,remoteRevoked:result.remoteRevoked,reauthenticationRequired:true},cors);return;
        }catch(error){
          await writeSupabaseAdminAudit({...auditBase,eventType:"platform_admin.owner_sessions_revocation_failed",details:{reason,code:String(error.code||"SESSION_REVOCATION_FAILED").slice(0,100)}}).catch(()=>{});
          fail(res,error.status||503,error.code||"SESSION_REVOCATION_FAILED",String(error.message||"Owner sessions could not be revoked with confirmation.").slice(0,300));return;
        }
      }
      if(path.startsWith("/api/security/owner/mfa/")){
        if(AUTH_MODE!=="supabase"||!isPlatformOwnerIdentity(user)){fail(res,403,"OWNER_REQUIRED","Only the verified owner account may manage owner authentication.");return;}
        if(!supabaseSessionStore){fail(res,503,"MFA_UNAVAILABLE","Supabase session storage is not configured.");return;}
        if(!SUPABASE_SERVER_KEY){fail(res,503,"OWNER_SECURITY_AUDIT_UNAVAILABLE","Server-side audit storage is required for owner MFA changes.");return;}
        try{assertSameOriginMutation({origin:req.headers.origin,expectedOrigin:"https://"+String(req.headers.host||""),secFetchSite:req.headers["sec-fetch-site"]});}catch(error){fail(res,error.status||403,error.code||"CSRF_ORIGIN_DENIED",error.message);return;}
        const browserToken=cookieValue(req,"ev_supabase_session"),stored=supabaseSessionStore.get(browserToken);
        if(!stored){fail(res,401,"AUTH_REQUIRED","A valid owner session is required.");return;}
        const mfaConfig={supabaseUrl:process.env.SUPABASE_URL,publishableKey:process.env.SUPABASE_PUBLISHABLE_KEY,accessToken:stored.accessToken};
        if(path==="/api/security/owner/mfa/enroll"&&req.method==="POST"){
          if(!isRecentOwnerIdentityAuth(user)){fail(res,403,"OWNER_REAUTH_REQUIRED","Sign out and sign in again before enrolling an owner authenticator.");return;}
          if(!rateAllowed("owner-mfa-enroll:"+user.id,3,3600000)){fail(res,429,"RATE_LIMITED","Too many authenticator enrollment attempts.");return;}
          try{await writeSupabaseSecurityEvent({supabaseUrl:process.env.SUPABASE_URL,serviceRoleKey:SUPABASE_SERVER_KEY,actorId:user.id,eventType:"owner.mfa.enrollment_requested",subjectId:user.id,assuranceLevel:user.assuranceLevel||"aal1",details:{factorType:"totp"}});}
          catch(error){fail(res,503,error.code||"OWNER_SECURITY_AUDIT_UNAVAILABLE","Owner MFA enrollment could not be audited; no authenticator was created.");return;}
          let enrolled;
          try{enrolled=await enrollSupabaseTotp({...mfaConfig,friendlyName:"Executive Visuals owner authenticator"});}
          catch(error){await writeSupabaseSecurityEvent({supabaseUrl:process.env.SUPABASE_URL,serviceRoleKey:SUPABASE_SERVER_KEY,actorId:user.id,eventType:"owner.mfa.enrollment_failed",subjectId:user.id,assuranceLevel:user.assuranceLevel||"aal1",details:{code:String(error.code||"MFA_ENROLLMENT_FAILED").slice(0,100)}}).catch(()=>{});audit(db,user.id,"owner.mfa.enrollment_failed","user",user.id,{code:error.code||"MFA_ENROLLMENT_FAILED"});fail(res,error.status||502,error.code||"MFA_ENROLLMENT_FAILED","Supabase could not create the owner authenticator.");return;}
          await writeSupabaseSecurityEvent({supabaseUrl:process.env.SUPABASE_URL,serviceRoleKey:SUPABASE_SERVER_KEY,actorId:user.id,eventType:"owner.mfa.enrollment_started",subjectId:enrolled.id,assuranceLevel:user.assuranceLevel||"aal1",details:{factorType:"totp"}}).catch(()=>{});
          audit(db,user.id,"owner.mfa.enrollment_started","mfa_factor",enrolled.id,{factorType:"totp"});
          audit(db,user.id,"owner.mfa.enrollment_started","user",user.id,{factorType:"totp"});
          res.setHeader("cache-control","no-store");send(res,201,{id:enrolled.id,type:enrolled.type,totp:{qr_code:enrolled.totp?.qr_code,secret:enrolled.totp?.secret,uri:enrolled.totp?.uri}},cors);return;
        }
        const unenrollMatch=path.match(/^\/api\/security\/owner\/mfa\/factors\/([0-9a-f-]{36})$/i);
        if(unenrollMatch&&req.method==="DELETE"){
          if(!isPlatformAdministrator(user)){fail(res,403,"OWNER_AAL2_REQUIRED","Authenticator removal requires the verified owner with a current AAL2 session.");return;}
          if(!isRecentOwnerAal2(user)){fail(res,403,"OWNER_REAUTH_REQUIRED","Complete MFA again before removing an authenticator.");return;}
          if(!rateAllowed("owner-mfa-unenroll:"+user.id,3,3600000)){fail(res,429,"RATE_LIMITED","Too many authenticator removal attempts.");return;}
          const factorId=unenrollMatch[1],factorResponse=await listSupabaseMfaFactors(mfaConfig);
          const allFactors=Array.isArray(factorResponse?.factors)?factorResponse.factors:[];
          let removalCheck;try{removalCheck=assertSupabaseMfaFactorRemovalAllowed(allFactors,factorId);}
          catch(error){fail(res,error.status||400,error.code||"MFA_FACTOR_REMOVAL_DENIED",error.message||"Authenticator removal was denied.");return;}
          const targetFactor=removalCheck.target,verifiedCount=removalCheck.verifiedCount;
          await writeSupabaseSecurityEvent({supabaseUrl:process.env.SUPABASE_URL,serviceRoleKey:SUPABASE_SERVER_KEY,actorId:user.id,eventType:"owner.mfa.factor_removal_requested",subjectId:factorId,assuranceLevel:"aal2",details:{factorType:"totp"}});
          try{await unenrollSupabaseMfaFactor({...mfaConfig,factorId});}
          catch(error){await writeSupabaseSecurityEvent({supabaseUrl:process.env.SUPABASE_URL,serviceRoleKey:SUPABASE_SERVER_KEY,actorId:user.id,eventType:"owner.mfa.factor_removal_failed",subjectId:factorId,assuranceLevel:"aal2",details:{code:String(error.code||"MFA_UNENROLL_FAILED").slice(0,100)}}).catch(()=>{});audit(db,user.id,"owner.mfa.factor_removal_failed","mfa_factor",factorId,{code:error.code||"MFA_UNENROLL_FAILED"});fail(res,error.status||502,error.code||"MFA_UNENROLL_FAILED","Supabase could not remove the authenticator factor.");return;}
          await writeSupabaseSecurityEvent({supabaseUrl:process.env.SUPABASE_URL,serviceRoleKey:SUPABASE_SERVER_KEY,actorId:user.id,eventType:"owner.mfa.factor_removed",subjectId:factorId,assuranceLevel:"aal2",details:{factorType:"totp"}}).catch(()=>{});
          audit(db,user.id,"owner.mfa.factor_removed","mfa_factor",factorId,{factorType:"totp"});
          send(res,200,{removed:true,remainingVerifiedFactors:removalCheck.remainingVerifiedFactors},cors);return;
        }
        if(path==="/api/security/owner/mfa/challenge"&&req.method==="POST"){
          if(!rateAllowed("owner-mfa-challenge:"+user.id,10,60000)){fail(res,429,"RATE_LIMITED","Too many authenticator challenges.");return;}
          const body=await readJson(req,12*1024);
          await writeSupabaseSecurityEvent({supabaseUrl:process.env.SUPABASE_URL,serviceRoleKey:SUPABASE_SERVER_KEY,actorId:user.id,eventType:"owner.mfa.challenge_requested",subjectId:String(body.factorId||"").slice(0,80),assuranceLevel:user.assuranceLevel||"aal1",details:{factorType:"totp"}});
          let result;try{result=await challengeSupabaseMfa({...mfaConfig,factorId:body.factorId});}
          catch(error){await writeSupabaseSecurityEvent({supabaseUrl:process.env.SUPABASE_URL,serviceRoleKey:SUPABASE_SERVER_KEY,actorId:user.id,eventType:"owner.mfa.challenge_failed",subjectId:String(body.factorId||"").slice(0,80),assuranceLevel:user.assuranceLevel||"aal1",details:{code:String(error.code||"MFA_CHALLENGE_FAILED").slice(0,100)}}).catch(()=>{});audit(db,user.id,"owner.mfa.challenge_failed","mfa_factor",String(body.factorId||"").slice(0,80),{code:error.code||"MFA_CHALLENGE_FAILED"});fail(res,error.status||502,error.code||"MFA_CHALLENGE_FAILED","Supabase could not create the owner MFA challenge.");return;}
          await writeSupabaseSecurityEvent({supabaseUrl:process.env.SUPABASE_URL,serviceRoleKey:SUPABASE_SERVER_KEY,actorId:user.id,eventType:"owner.mfa.challenge_created",subjectId:String(body.factorId||"").slice(0,80),assuranceLevel:user.assuranceLevel||"aal1",details:{challengeId:String(result.id||"").slice(0,80)}}).catch(()=>{});
          audit(db,user.id,"owner.mfa.challenge_created","mfa_factor",String(body.factorId||"").slice(0,80),{});
          send(res,200,{id:result.id,expires_at:result.expires_at||null},cors);return;
        }
        if(path==="/api/security/owner/mfa/verify"&&req.method==="POST"){
          if(!rateAllowed("owner-mfa-verify:"+user.id,8,60000)){fail(res,429,"RATE_LIMITED","Too many authenticator verification attempts.");return;}
          const body=await readJson(req,12*1024);
          await writeSupabaseSecurityEvent({supabaseUrl:process.env.SUPABASE_URL,serviceRoleKey:SUPABASE_SERVER_KEY,actorId:user.id,eventType:"owner.mfa.verification_requested",subjectId:String(body.factorId||"").slice(0,80),assuranceLevel:user.assuranceLevel||"aal1",details:{factorType:"totp"}});
          let result;try{result=await verifySupabaseMfa({...mfaConfig,factorId:body.factorId,challengeId:body.challengeId,code:body.code});}
          catch(error){await writeSupabaseSecurityEvent({supabaseUrl:process.env.SUPABASE_URL,serviceRoleKey:SUPABASE_SERVER_KEY,actorId:user.id,eventType:"owner.mfa.verification_failed",subjectId:String(body.factorId||"").slice(0,80),assuranceLevel:user.assuranceLevel||"aal1",details:{code:String(error.code||"MFA_VERIFICATION_FAILED").slice(0,100)}}).catch(()=>{});audit(db,user.id,"owner.mfa.verification_failed","mfa_factor",String(body.factorId||"").slice(0,80),{code:error.code||"MFA_VERIFICATION_FAILED"});fail(res,error.status||401,error.code||"MFA_VERIFICATION_FAILED","The authenticator code could not be verified.");return;}
          if(typeof result.access_token!=="string"||typeof result.refresh_token!=="string"){fail(res,502,"MFA_SESSION_UPGRADE_FAILED","Supabase did not return an upgraded MFA session. Sign in again and retry.");return;}
          const verifiedUser=await getSupabaseUser({supabaseUrl:process.env.SUPABASE_URL,publishableKey:process.env.SUPABASE_PUBLISHABLE_KEY,accessToken:result.access_token});
          if(!verifiedUser||verifiedUser.id!==user.id||verifiedUser.assuranceLevel!=="aal2"){fail(res,403,"MFA_ASSURANCE_NOT_CONFIRMED","The identity provider did not confirm second-factor assurance.");return;}
          if(!supabaseSessionStore.rotate(browserToken,{accessToken:result.access_token,refreshToken:result.refresh_token,expiresIn:result.expires_in||3600})){fail(res,401,"SESSION_ROTATION_FAILED","The owner session expired. Sign in again.");return;}
          audit(db,user.id,"owner.mfa.verified","user",user.id,{assuranceLevel:"aal2",factorType:"totp"});
          await writeSupabaseSecurityEvent({supabaseUrl:process.env.SUPABASE_URL,serviceRoleKey:SUPABASE_SERVER_KEY,actorId:user.id,eventType:"owner.mfa.verified",subjectId:String(body.factorId||"").slice(0,80),assuranceLevel:"aal2",details:{factorType:"totp"}}).catch(()=>{});
          res.setHeader("cache-control","no-store");send(res,200,{verified:true,assuranceLevel:"aal2",adminAccess:isPlatformAdministrator(verifiedUser)},cors);return;
        }
        fail(res,404,"OWNER_MFA_ROUTE_NOT_FOUND","Owner authenticator route not found.");return;
      }
      if(path==="/api/me"&&req.method==="GET"){send(res,200,{user:{id:user.id,email:user.email,emailVerified:user.emailVerified===true},authMode:AUTH_MODE,capabilities:{admin:isPlatformAdministrator(user),owner:isPlatformOwnerIdentity(user),adminMfaRequired:true,adminMfaVerified:user.assuranceLevel==="aal2"}},cors);return;}
      if(["/api/billing/subscription/provider-checkout","/api/billing/subscription/provider-renewal-checkout","/api/billing/subscription/provider-portal"].includes(path)&&req.method==="POST"){
        if(!providerSubscriptionBilling){fail(res,503,"PADDLE_PESAPAL_BILLING_DISABLED","Paddle/Pesapal billing is not configured for this environment.");return;}
        const body=await readJson(req,32*1024);
        const result=await providerSubscriptionBilling.handle({method:req.method,path,ownerId:user.id,body,idempotencyKey:String(req.headers["idempotency-key"]||"")});
        if(result.status<300&&result.body?.checkout)audit(db,user.id,"subscription.provider_checkout.created","subscription_payment",String(result.body?.checkout?.paymentId||"unknown"),{provider:result.body?.checkout?.provider||String(body.provider||"")});
        send(res,result.status,result.body,cors);return;
      }
      if(path==="/api/creative/director"&&req.method==="POST"){
        const body=await readJson(req,16*1024);
        const projectId=String(body.projectId||"").trim()||null;
        if(projectId&&!cloudProjectsPostgresEnabled){
          const access=getProjectAccess(db,user.id,projectId);
          if(!access){fail(res,404,"PROJECT_NOT_FOUND","Project not found.");return;}
          if(!canWriteProject(db,user.id,projectId)){fail(res,403,"EDITOR_REQUIRED","Owner or editor access is required to request project creative direction.");return;}
        }
        try{
          const projectContext=projectId?await ensureCreativeArtifactWriter(projectId,user.id):null;
          if(projectId)await ensureCreativeArtifactBackfill(projectId,user.id,projectContext);
          const result=await generateCreativeDirection({input:body.input});
          const localProject=projectContext;
          const artifact=projectId?(creativeArtifactsPostgres
            ?await creativeArtifactsPostgres.save({projectId,ownerId:localProject?.owner_id,projectName:localProject?.name,projectDescription:localProject?.description,createdBy:user.id,type:"creative_direction",input:body.input,content:result.plan,inputHash:result.plan.inputHash,model:result.model,usage:result.usage})
            :saveCreativeProjectArtifact(db,{projectId,createdBy:user.id,type:"creative_direction",input:body.input,content:result.plan,inputHash:result.plan.inputHash,model:result.model,usage:result.usage})):null;
          const recordId=artifact?.id||randomUUID();
          await recordCreativeArtifactAudit({actorId:user.id,projectId,projectContext,eventType:"creative.director.generated",subjectType:"creative_plan",subjectId:recordId,details:{
            model:result.model,inputHash:result.plan.inputHash,
            promptTokens:result.usage?.promptTokens??null,completionTokens:result.usage?.completionTokens??null,
            totalTokens:result.usage?.totalTokens??null,outputSchemaVersion:result.plan.schemaVersion,
            ...(artifact?{artifactRevision:artifact.revision,contentHash:artifact.contentHash}:{})
          }});
          send(res,200,{...result,recordId,persistence:artifact
            ?{saved:true,artifactId:artifact.id,revision:artifact.revision,contentHash:artifact.contentHash,...creativeArtifactPersistence()}
            :{saved:false,reason:"project_required",...creativeArtifactPersistence()}},cors);return;
        }catch(error){
          const code=error.code||"CREATIVE_DIRECTOR_FAILED";
          const status=["CREATIVE_DIRECTOR_INPUT_INVALID","CREATIVE_DIRECTOR_BRIEF_REQUIRED"].includes(code)?400:
            code==="CREATIVE_DIRECTOR_OUTPUT_INVALID"||code==="CREATIVE_DIRECTOR_EMPTY_RESPONSE"?502:503;
          fail(res,status,code,error.message||"Creative direction could not be generated.");return;
        }
      }
      if(path==="/api/creative/storyboard"&&req.method==="POST"){
        const body=await readJson(req,48*1024);
        const projectId=String(body.projectId||"").trim()||null;
        if(projectId&&!cloudProjectsPostgresEnabled){
          const access=getProjectAccess(db,user.id,projectId);
          if(!access){fail(res,404,"PROJECT_NOT_FOUND","Project not found.");return;}
          if(!canWriteProject(db,user.id,projectId)){fail(res,403,"EDITOR_REQUIRED","Owner or editor access is required to request a project storyboard.");return;}
        }
        try{
          const projectContext=projectId?await ensureCreativeArtifactWriter(projectId,user.id):null;
          if(projectId)await ensureCreativeArtifactBackfill(projectId,user.id,projectContext);
          const result=await generateStoryboard({input:body.input});
          const localProject=projectContext;
          const artifact=projectId?(creativeArtifactsPostgres
            ?await creativeArtifactsPostgres.save({projectId,ownerId:localProject?.owner_id,projectName:localProject?.name,projectDescription:localProject?.description,createdBy:user.id,type:"storyboard",input:body.input,content:result.storyboard,inputHash:result.storyboard.inputHash,model:result.model,usage:result.usage})
            :saveCreativeProjectArtifact(db,{projectId,createdBy:user.id,type:"storyboard",input:body.input,content:result.storyboard,inputHash:result.storyboard.inputHash,model:result.model,usage:result.usage})):null;
          const recordId=artifact?.id||randomUUID();
          await recordCreativeArtifactAudit({actorId:user.id,projectId,projectContext,eventType:"creative.storyboard.generated",subjectType:"storyboard",subjectId:recordId,details:{
            model:result.model,inputHash:result.storyboard.inputHash,
            promptTokens:result.usage?.promptTokens??null,completionTokens:result.usage?.completionTokens??null,
            totalTokens:result.usage?.totalTokens??null,outputSchemaVersion:result.storyboard.schemaVersion,
            sceneCount:result.storyboard.scenes.length,
            shotCount:result.storyboard.scenes.reduce((sum,scene)=>sum+scene.shots.length,0),
            durationSeconds:result.storyboard.durationSeconds,
            ...(artifact?{artifactRevision:artifact.revision,contentHash:artifact.contentHash}:{})
          }});
          send(res,200,{...result,recordId,persistence:artifact
            ?{saved:true,artifactId:artifact.id,revision:artifact.revision,contentHash:artifact.contentHash,...creativeArtifactPersistence()}
            :{saved:false,reason:"project_required",...creativeArtifactPersistence()}},cors);return;
        }catch(error){
          const code=error.code||"STORYBOARD_COMPILER_FAILED";
          const status=["STORYBOARD_INPUT_INVALID","STORYBOARD_DIRECTION_REQUIRED","STORYBOARD_DIRECTION_INVALID"].includes(code)?400:
            ["STORYBOARD_OUTPUT_INVALID","STORYBOARD_DURATION_MISMATCH"].includes(code)?502:503;
          fail(res,status,code,error.message||"Storyboard could not be generated.");return;
        }
      }
      if(path==="/api/d1"||path.startsWith("/api/d1/")){
        const configuredWorker=String(process.env.D1_STAGING_WORKER_URL||"").trim();
        if(!configuredWorker){fail(res,503,"D1_STAGING_DISABLED","The isolated D1 staging bridge is not enabled in this environment.");return;}
        let workerOrigin;
        try{
          workerOrigin=new URL(configuredWorker);
          const localDevelopment=process.env.NODE_ENV!=="production"&&["localhost","127.0.0.1"].includes(workerOrigin.hostname);
          if((workerOrigin.protocol!=="https:"&&!localDevelopment)||workerOrigin.username||workerOrigin.password||workerOrigin.pathname!=="/"||workerOrigin.search||workerOrigin.hash||(!localDevelopment&&!workerOrigin.hostname.endsWith(".workers.dev"))){
            throw new Error("D1 staging URL is not an approved HTTPS Worker origin.");
          }
        }catch{
          fail(res,503,"D1_STAGING_CONFIG_INVALID","The isolated D1 staging Worker URL is invalid.");return;
        }
        if(!["GET","POST","PATCH","PUT","DELETE"].includes(req.method)){fail(res,405,"D1_METHOD_NOT_ALLOWED","This staging endpoint does not support the requested method.");return;}
        try{
          const headers=new Headers();
          for(const name of ["cookie","authorization","content-type","accept"]){
            const value=req.headers[name];
            if(typeof value==="string"&&value)headers.set(name,value);
          }
          let body;
          if(req.method!=="GET"&&req.method!=="HEAD"){
            const payload=await readJson(req,256*1024);
            body=JSON.stringify(payload);
            if(!headers.has("content-type"))headers.set("content-type","application/json");
          }
          const target=new URL(path+url.search,workerOrigin);
          const upstream=await fetch(new Request(target,{method:req.method,headers,body,redirect:"manual",signal:AbortSignal.timeout(15000)}));
          const payload=await upstream.json().catch(()=>null);
          if(payload===null){fail(res,502,"D1_STAGING_INVALID_RESPONSE","The staging Worker returned an invalid response.");return;}
          const cookies=typeof upstream.headers.getSetCookie==="function"?upstream.headers.getSetCookie():[upstream.headers.get("set-cookie")].filter(Boolean);
          send(res,upstream.status,payload,{...cors,...(cookies.length?{"set-cookie":cookies}:{})});return;
        }catch(error){
          fail(res,502,"D1_STAGING_UNAVAILABLE",error?.name==="TimeoutError"?"The staging Worker did not respond in time.":"The isolated D1 staging Worker could not be reached.");return;
        }
      }
      const hasDedicatedAdminGate=path==="/api/admin/ai-upscale/self-test";
      if((path.startsWith("/api/admin/")||path.startsWith("/api/finance/"))&&!hasDedicatedAdminGate&&!isPlatformAdministrator(user)){
        audit(db,user.id,"admin.access.denied","admin_endpoint",path,{assuranceLevel:user.assuranceLevel||"aal1"});
        if(AUTH_MODE==="supabase"&&SUPABASE_SERVER_KEY&&/^[0-9a-f-]{36}$/i.test(String(user.id||""))){
          void writeSupabaseSecurityEvent({supabaseUrl:process.env.SUPABASE_URL,serviceRoleKey:SUPABASE_SERVER_KEY,actorId:user.id,eventType:"admin.access.denied",subjectId:path,assuranceLevel:user.assuranceLevel||"aal1",details:{requestedPath:path}}).catch(()=>{});
        }
        fail(res,403,"ADMIN_REQUIRED","Administrator APIs require the verified platform owner with a current Supabase AAL2 session.");return;
      }
      if(path.startsWith("/api/admin/operations/")){
        if(!isPlatformAdministrator(user)){
          audit(db,user.id,"admin.access.denied","admin_endpoint",path,{assuranceLevel:user.assuranceLevel||"aal1"});
          if(AUTH_MODE==="supabase"&&SUPABASE_SERVER_KEY&&/^[0-9a-f-]{36}$/i.test(String(user.id||""))){
            void writeSupabaseSecurityEvent({supabaseUrl:process.env.SUPABASE_URL,serviceRoleKey:SUPABASE_SERVER_KEY,actorId:user.id,eventType:"admin.access.denied",subjectId:path,assuranceLevel:user.assuranceLevel||"aal1",details:{requestedPath:path}}).catch(()=>{});
          }
          fail(res,403,"ADMIN_REQUIRED","The verified platform owner must complete MFA before administrator access is granted.");return;
        }
        if(path==="/api/admin/operations/sqlite-source-backup"&&req.method==="GET"){
          const access=evaluateStagingSqliteBackupExportAccess({
            serviceId:process.env.RENDER_SERVICE_ID||"",
            enabled:process.env.STAGING_SQLITE_BACKUP_EXPORT_ENABLED==="true",
            sourcePersistence:DATA_DIR_PERSISTENCE,
            requirePersistentDataDir:REQUIRE_PERSISTENT_DATA_DIR,
            user
          });
          if(!access.allowed){
            if(access.reason==="recent_owner_mfa_required"){
              fail(res,403,"OWNER_REAUTH_REQUIRED","Complete owner MFA again before exporting the staging database backup.");return;
            }
            if(access.reason==="source_persistence_unverified"){
              fail(res,409,"SQLITE_SOURCE_PERSISTENCE_UNVERIFIED","Backup export is blocked because this service does not confirm a persistent SQLite source volume. Do not redeploy or restart the service until the existing source has been preserved through an approved method.");return;
            }
            fail(res,404,"NOT_FOUND","API route not found.");return;
          }
          if(AUTH_MODE!=="supabase"||!SUPABASE_SERVER_KEY){
            fail(res,503,"STAGING_BACKUP_AUDIT_UNAVAILABLE","The staging backup export requires Supabase authentication and durable security-event auditing.");return;
          }
          const fingerprintKey=String(req.headers["x-sqlite-backup-fingerprint-key"]||"");
          if(Buffer.byteLength(fingerprintKey,"utf8")<32||Buffer.byteLength(fingerprintKey,"utf8")>256){
            fail(res,400,"SQLITE_BACKUP_FINGERPRINT_KEY_REQUIRED","Supply a locally generated fingerprint key of 32 to 256 bytes in the x-sqlite-backup-fingerprint-key header. The key is never stored or logged.");return;
          }
          if(!rateAllowed("sqlite-source-backup:"+user.id,1,30*60*1000)){
            fail(res,429,"RATE_LIMITED","A staging database backup was exported recently. Wait 30 minutes before retrying.");return;
          }
          let temporaryDirectory="";
          try{
            temporaryDirectory=await mkdtemp(join(tmpdir(),"executive-visuals-staging-sqlite-backup-"));
            const names=sqliteBackupArchiveNames(new Date());
            const backupPath=join(temporaryDirectory,names.database);
            const result=await createSqliteConsistentBackup({
              sourcePath:DB_FILE,
              destinationPath:backupPath,
              fingerprintKey
            });
            const manifest=result.manifest;
            await writeSupabaseSecurityEvent({
              supabaseUrl:process.env.SUPABASE_URL,
              serviceRoleKey:SUPABASE_SERVER_KEY,
              actorId:user.id,
              eventType:"staging.sqlite_source_backup_exported",
              subjectId:"canonical-staging-sqlite",
              assuranceLevel:user.assuranceLevel||"aal2",
              details:{
                tableCount:manifest.summary.tableCount,
                totalRows:manifest.summary.totalRows,
                backupSha256:manifest.backup.sha256,
                backupSizeBytes:manifest.backup.sizeBytes,
                integrity:manifest.integrity,
                fingerprintKeyId:manifest.fingerprint.keyId,
                exportFormat:"tar-gzip",
                sourcePersistence:DATA_DIR_PERSISTENCE
              }
            });
            audit(db,user.id,"staging.sqlite_source_backup_exported","database","canonical-staging-sqlite",{
              tableCount:manifest.summary.tableCount,
              totalRows:manifest.summary.totalRows,
              backupSha256:manifest.backup.sha256,
              backupSizeBytes:manifest.backup.sizeBytes,
              fingerprintKeyId:manifest.fingerprint.keyId
            });
            const archiveStream=createSqliteBackupArchiveStream([
              {path:backupPath,name:names.database},
              {path:result.manifestPath,name:names.manifest}
            ]);
            res.statusCode=200;
            res.setHeader("content-type","application/gzip");
            res.setHeader("content-disposition",'attachment; filename="'+names.archive+'"');
            res.setHeader("cache-control","no-store, private, max-age=0");
            res.setHeader("pragma","no-cache");
            res.setHeader("x-content-type-options","nosniff");
            res.setHeader("content-security-policy","default-src 'none'");
            res.setHeader("x-sqlite-backup-sha256",manifest.backup.sha256);
            res.setHeader("x-sqlite-backup-table-count",String(manifest.summary.tableCount));
            res.setHeader("x-sqlite-backup-row-count",String(manifest.summary.totalRows));
            res.setHeader("x-sqlite-backup-integrity",manifest.integrity.quickCheck);
            await pipeline(archiveStream,res);
            return;
          }catch(error){
            if(res.headersSent){res.destroy(error);return;}
            fail(res,503,error.code||"SQLITE_BACKUP_EXPORT_FAILED","The staging SQLite backup could not be exported safely. No migration was attempted.");return;
          }finally{
            if(temporaryDirectory)await rm(temporaryDirectory,{recursive:true,force:true}).catch(()=>{});
          }
        }
        if(path==="/api/admin/operations/sqlite-source-inspection"&&req.method==="GET"){
          const access=evaluateStagingSqliteInspectionAccess({
            serviceId:process.env.RENDER_SERVICE_ID||"",
            enabled:process.env.STAGING_SQLITE_INSPECTION_ENABLED==="true",
            user
          });
          if(!access.allowed){
            if(access.reason==="recent_owner_mfa_required"){
              fail(res,403,"OWNER_REAUTH_REQUIRED","Complete owner MFA again before inspecting the staging database.");return;
            }
            fail(res,404,"NOT_FOUND","API route not found.");return;
          }
          if(!rateAllowed("sqlite-source-inspection:"+user.id,1,5*60*1000)){
            fail(res,429,"RATE_LIMITED","A staging database inspection was run recently. Wait five minutes before retrying.");return;
          }
          try{
            const report=await inspectSqliteMigrationSource(DB_FILE);
            if(report.integrity.quickCheck!=="ok"||report.integrity.foreignKeyViolationCount>0){
              res.setHeader("cache-control","no-store");
              send(res,409,{code:"SQLITE_SOURCE_INTEGRITY_FAILED",message:"The staging SQLite source failed its read-only integrity checks. No migration should proceed.",report},cors);return;
            }
            if(report.summary.missingApplicationTables.length>0){
              res.setHeader("cache-control","no-store");
              send(res,409,{code:"SQLITE_SOURCE_SCHEMA_MISMATCH",message:"The staging SQLite source does not contain the complete expected 27-table application schema. Reconcile the schema before planning a backfill.",report},cors);return;
            }
            void writeSupabaseSecurityEvent({
              supabaseUrl:process.env.SUPABASE_URL,
              serviceRoleKey:SUPABASE_SERVER_KEY,
              actorId:user.id,
              eventType:"staging.sqlite_source_inspected",
              subjectId:"canonical-staging-sqlite",
              assuranceLevel:user.assuranceLevel||"aal2",
              details:{tableCount:report.summary.tableCount,totalRows:report.summary.totalRows,sourceSha256:report.source.sha256}
            }).catch(()=>{});
            res.setHeader("cache-control","no-store");
            send(res,200,{ok:true,environment:"canonical-staging",database:"sqlite",sourcePersistence:"unverified-ephemeral",report},cors);return;
          }catch(error){
            fail(res,503,error.code||"SQLITE_SOURCE_INSPECTION_FAILED","The staging SQLite source could not be inspected safely.");return;
          }
        }
        if(path==="/api/admin/operations/overview"&&req.method==="GET"){
          send(res,200,{overview:getAdminOperationsOverview(db,{authMode:AUTH_MODE,dataPersistence:DATA_DIR_PERSISTENCE,persistentDataRequired:REQUIRE_PERSISTENT_DATA_DIR})},cors);return;
        }
        if(path==="/api/admin/operations/users"&&req.method==="GET"){
          const rows=listAdminOperationUsers(db,{query:String(url.searchParams.get("q")||""),limit:url.searchParams.get("limit")});
          if(AUTH_MODE!=="supabase"||!SUPABASE_SERVER_KEY){send(res,200,{users:rows.map(row=>({...row,isSuspended:null,bannedUntil:null,emailVerified:null,platformAdminRole:null,accountStatus:"unknown",ownerProtected:String(row.email||"").trim().toLowerCase()===String(process.env.PLATFORM_OWNER_EMAIL||"").trim().toLowerCase()})),accountControlsReady:false},cors);return;}
          try{
            const [authUsers,platformAdmins]=await Promise.all([
              listSupabaseAdminUsers({supabaseUrl:process.env.SUPABASE_URL,serviceRoleKey:SUPABASE_SERVER_KEY}),
              listSupabasePlatformAdminRoles({supabaseUrl:process.env.SUPABASE_URL,serviceRoleKey:SUPABASE_SERVER_KEY})
            ]);
            const statusById=new Map(authUsers.map(row=>[row.id,row]));
            const roleById=new Map(platformAdmins.map(row=>[row.userId,row.role]));
            send(res,200,{users:rows.map(row=>{const auth=statusById.get(row.id),platformAdminRole=roleById.get(row.id)||null,ownerProtected=Boolean(platformAdminRole)||String(row.email||"").trim().toLowerCase()===String(process.env.PLATFORM_OWNER_EMAIL||"").trim().toLowerCase();return {...row,isSuspended:auth?.isSuspended??null,bannedUntil:auth?.bannedUntil??null,emailVerified:auth?.emailVerified??null,lastSignInAt:auth?.lastSignInAt??null,platformAdminRole,accountStatus:auth?(auth.isSuspended?"suspended":"active"):"not_found",ownerProtected};}),accountControlsReady:Boolean(supabaseSessionStore&&process.env.SUPABASE_PUBLISHABLE_KEY)},cors);return;
          }catch(error){fail(res,503,error.code||"ADMIN_USER_DIRECTORY_UNAVAILABLE","Supabase account status could not be verified. Account controls are temporarily unavailable.");return;}
        }
        if(path==="/api/admin/operations/jobs"&&req.method==="GET"){
          send(res,200,{jobs:listAdminOperationJobs(db,{limit:url.searchParams.get("limit")})},cors);return;
        }
        if(path==="/api/admin/operations/sessions"&&req.method==="GET"){
          if(AUTH_MODE!=="supabase"||!supabaseSessionStore){fail(res,503,"ADMIN_SESSION_INVENTORY_UNAVAILABLE","Supabase session inventory is not configured.");return;}
          send(res,200,{sessions:listAdminOperationSessions(db,{limit:url.searchParams.get("limit")}),policy:{tokensExposed:false,refreshTokensExposed:false,accessTokensExposed:false}},cors);return;
        }
        if(path==="/api/admin/operations/providers"&&req.method==="GET"){
          const [modelProbes,qualityEvidence]=await Promise.all([Promise.all(["realesrgan-x4plus","realesrgan-x4plus-anime"].map(model=>aiUpscaleAdapter.probe(model))),loadUpscaleQualityEvidence()]);
          const upscaleModels=modelProbes.map(model=>({...model,qualityVerified:qualityEvidence.models[model.model]?.qualityVerified===true,qualityEvidence:qualityEvidence.models[model.model]?.qualityEvidence||null,qualityReason:qualityEvidence.models[model.model]?.reason||qualityEvidence.reason}));
          const aiUpscale={...upscaleModels[0],models:upscaleModels,qualityVerified:upscaleModels[0]?.qualityVerified===true,qualityEvidence:upscaleModels[0]?.qualityEvidence||null};
          const catalog=getProviderCatalog(process.env,{ffmpeg:executableAvailable("ffmpeg"),ffprobe:executableAvailable("ffprobe"),aiUpscale});
          const providers=buildAdminProviderReadiness(catalog);
          const generationReadiness=buildVideoDispatchReadiness({env:process.env,providerCatalog:catalog,dataPersistence:DATA_DIR_PERSISTENCE});
          send(res,200,{providers,summary:buildAdminProviderReadinessSummary(providers),generationReadiness,policy:{remoteCallsRequireExplicitOptIn:true,credentialsExposed:false,requestsSubmitted:false}},cors);return;
        }
        if(path==="/api/admin/operations/audit"&&req.method==="GET"){
          if(AUTH_MODE!=="supabase"||!SUPABASE_SERVER_KEY){fail(res,503,"ADMIN_AUDIT_STORE_UNAVAILABLE","Durable Supabase audit storage is not configured.");return;}
          try{
            const [localEvents,remoteEvents]=await Promise.all([
              Promise.resolve(listAdminOperationAudit(db,{limit:200})),
              listSupabaseAdminAudit({supabaseUrl:process.env.SUPABASE_URL,serviceRoleKey:SUPABASE_SERVER_KEY,limit:url.searchParams.get("limit")||100})
            ]);
            const durable=remoteEvents.map(event=>({id:event.id,ownerId:event.ownerId,customerId:event.customerId||null,email:db.prepare("SELECT email FROM users WHERE id=?").get(event.ownerId)?.email||"Account",eventType:event.eventType,subjectType:event.subjectType,subjectId:event.subjectId,createdAt:event.createdAt,durable:true}));
            const events=[...durable,...localEvents.map(event=>({...event,durable:false}))].sort((a,b)=>Date.parse(b.createdAt||0)-Date.parse(a.createdAt||0)).slice(0,200);
            send(res,200,{events,durableEvents:durable.length,localEvents:localEvents.length},cors);return;
          }catch(error){fail(res,503,error.code||"ADMIN_AUDIT_STORE_UNAVAILABLE","Durable administrator audit history could not be loaded.");return;}
        }
        const userAction=path.match(/^\/api\/admin\/operations\/users\/([0-9a-f-]{36})\/(revoke-sessions|suspend|restore)$/i);
        if(userAction){
          if(req.method!=="POST"){fail(res,405,"ADMIN_METHOD_NOT_ALLOWED","This administrator account action requires POST.");return;}
          if(!isRecentOwnerAal2(user)){fail(res,403,"OWNER_REAUTH_REQUIRED","Complete MFA again before suspending, restoring or revoking another account's sessions.");return;}
          try{const scheme=String(req.headers["x-forwarded-proto"]|| (req.socket?.encrypted?"https":"http")).split(",")[0].trim();assertSameOriginMutation({origin:req.headers.origin,expectedOrigin:scheme+"://"+String(req.headers.host||""),secFetchSite:req.headers["sec-fetch-site"]});}
          catch(error){fail(res,error.status||403,error.code||"CSRF_ORIGIN_DENIED",error.message||"A same-origin request is required.");return;}
          if(AUTH_MODE!=="supabase"||!SUPABASE_SERVER_KEY||!supabaseSessionStore||!process.env.SUPABASE_PUBLISHABLE_KEY){fail(res,503,"ADMIN_ACCOUNT_CONTROLS_UNAVAILABLE","Supabase admin credentials and encrypted session storage are required for account controls.");return;}
          if(!rateAllowed("owner-admin-account:"+user.id,6,60000)){fail(res,429,"RATE_LIMITED","Too many account security actions. Try again shortly.");return;}
          const targetId=userAction[1],action=userAction[2],body=await readJson(req,16*1024),rawReason=typeof body.reason==="string"?body.reason.trim():"",reason=sanitizeAdminAuditReason(rawReason);
          if(rawReason.length<8||reason.length<8){fail(res,400,"ADMIN_ACTION_REASON_REQUIRED","Provide a meaningful audit reason of at least 8 characters; do not include passwords, tokens or authenticator codes.");return;}
          const target=db.prepare("SELECT id,email,auth_source FROM users WHERE id=?").get(targetId);
          if(!target||target.auth_source!=="supabase"){fail(res,404,"ADMIN_USER_NOT_FOUND","A matching Supabase application account was not found.");return;}
          let targetAdminRole=null;
          try{targetAdminRole=await getSupabasePlatformAdminRole({supabaseUrl:process.env.SUPABASE_URL,serviceRoleKey:SUPABASE_SERVER_KEY,userId:target.id});}
          catch(error){fail(res,503,error.code||"ADMIN_ROLE_LOOKUP_UNAVAILABLE","Privileged account status could not be verified. The account action was not performed.");return;}
          if(targetAdminRole){fail(res,403,"PRIVILEGED_ACCOUNT_PROTECTED","Accounts with platform administrator roles cannot be modified through customer account controls.");return;}
          if(target.id===user.id||String(target.email||"").trim().toLowerCase()===String(process.env.PLATFORM_OWNER_EMAIL||"").trim().toLowerCase()){
            fail(res,403,"OWNER_ACCOUNT_PROTECTED","The platform owner account cannot be suspended or remotely revoked from this control.");return;
          }
          const auditBase={supabaseUrl:process.env.SUPABASE_URL,serviceRoleKey:SUPABASE_SERVER_KEY,actorId:user.id,subjectType:"user",subjectId:target.id};
          const actionName=action==="revoke-sessions"?"sessions_revocation":action==="suspend"?"suspension":"restoration";
          try{
            await writeSupabaseAdminAudit({...auditBase,eventType:"platform_admin.user_"+actionName+"_requested",details:{reason}});
            let result;
            if(action==="revoke-sessions"){
              result=await revokeSupabaseUserSessions({store:supabaseSessionStore,userId:target.id,supabaseUrl:process.env.SUPABASE_URL,publishableKey:process.env.SUPABASE_PUBLISHABLE_KEY,refreshSession:refreshSupabaseSession,revokeGlobally:revokeSupabaseSessionGlobally});
            }else{
              if(action==="restore")result={localSessionsInvalidated:supabaseSessionStore.deleteAllForUser(target.id)};
              const status=await setSupabaseUserBan({supabaseUrl:process.env.SUPABASE_URL,serviceRoleKey:SUPABASE_SERVER_KEY,userId:target.id,suspended:action==="suspend"});
              if(action==="suspend"&&!status.isSuspended)throw Object.assign(new Error("Supabase did not confirm the account ban."),{code:"ADMIN_SUSPENSION_NOT_CONFIRMED",status:502});
              if(action==="restore"&&status.isSuspended)throw Object.assign(new Error("Supabase did not confirm that the account ban was lifted."),{code:"ADMIN_RESTORATION_NOT_CONFIRMED",status:502});
              result={...result,...status};
              if(action==="suspend"){
                try{
                  const revocation=await revokeSupabaseUserSessions({store:supabaseSessionStore,userId:target.id,supabaseUrl:process.env.SUPABASE_URL,publishableKey:process.env.SUPABASE_PUBLISHABLE_KEY,refreshSession:refreshSupabaseSession,revokeGlobally:revokeSupabaseSessionGlobally});
                  result.sessionsRevoked=revocation.revokedSessions;result.remoteRevocationConfirmed=revocation.remoteRevoked;
                }catch(error){
                  const localSessionsInvalidated=supabaseSessionStore.deleteAllForUser(target.id);
                  const partial={reason,accountSuspended:true,localSessionsInvalidated,sessionRevocationConfirmed:false,code:String(error.code||"SESSION_REVOCATION_UNCONFIRMED").slice(0,100)};
                  await writeSupabaseAdminAudit({...auditBase,eventType:"platform_admin.user_suspension_partial",details:partial}).catch(()=>{});
                  audit(db,user.id,"platform_admin.user_suspension_partial","user",target.id,partial);
                  send(res,503,{error:{code:"ADMIN_SUSPENSION_PARTIAL",message:"The Supabase account ban is active and local app sessions were invalidated, but Supabase global session revocation was not confirmed. Existing JWTs may remain usable by stateless verifiers until expiry; review this account before restoring it."},partial:{accountSuspended:true,localSessionsInvalidated,sessionRevocationConfirmed:false}},cors);return;
                }
              }else result.reauthenticationRequired=true;
            }
            await writeSupabaseAdminAudit({...auditBase,eventType:"platform_admin.user_"+actionName+"_completed",details:{reason,...result}});
            audit(db,user.id,"platform_admin.user_"+actionName+"_completed","user",target.id,{reason,...result});
            send(res,200,{user:{id:target.id,email:target.email,accountStatus:action==="suspend"?"suspended":action==="restore"?"active":"unchanged"},result},cors);return;
          }catch(error){
            await writeSupabaseAdminAudit({...auditBase,eventType:"platform_admin.user_"+actionName+"_failed",details:{reason,code:String(error.code||"ADMIN_ACTION_FAILED").slice(0,100)}}).catch(()=>{});
            audit(db,user.id,"platform_admin.user_"+actionName+"_failed","user",target.id,{reason,code:error.code||"ADMIN_ACTION_FAILED"});
            fail(res,error.status||503,error.code||"ADMIN_ACTION_FAILED",String(error.message||"The account security action could not be confirmed.").slice(0,300));return;
          }
        }
        fail(res,404,"ADMIN_OPERATIONS_ROUTE_NOT_FOUND","Administrator operations route not found.");return;
      }
      if(path.startsWith("/api/finance/remediations")){
        const remediationBody=["POST","PATCH"].includes(req.method)?await readJson(req,64*1024):{};
        const remediationResult=await controlRemediationApi.handle({method:req.method,path,ownerId:user.id,body:remediationBody,query:Object.fromEntries(url.searchParams.entries())});
        if(remediationResult){send(res,remediationResult.status,remediationResult.body,cors);return;}
      }
      if(financialApi && (path.startsWith("/api/billing/")||path.startsWith("/api/admin/billing/")||path.startsWith("/api/admin/subscriptions/")||path.startsWith("/api/admin/finance/"))){
        const financialBody=req.method==="POST"?await readJson(req,64*1024):{};
        if(path==="/api/admin/subscriptions/grant"&&req.method==="POST"){
          if(!isRecentOwnerAal2(user)){fail(res,403,"OWNER_REAUTH_REQUIRED","Complete MFA again before granting a customer subscription.");return;}
          try{const scheme=String(req.headers["x-forwarded-proto"]||(req.socket?.encrypted?"https":"http")).split(",")[0].trim();assertSameOriginMutation({origin:req.headers.origin,expectedOrigin:scheme+"://"+String(req.headers.host||""),secFetchSite:req.headers["sec-fetch-site"]});}
          catch(error){fail(res,error.status||403,error.code||"CSRF_ORIGIN_DENIED",error.message||"A same-origin request is required.");return;}
          if(!rateAllowed("owner-subscription-grant:"+user.id,10,3600000)){fail(res,429,"RATE_LIMITED","Too many complimentary or administrator subscription grants. Try again later.");return;}
          const customerId=String(financialBody.customerId||"");
          const rawReason=typeof financialBody.reason==="string"?financialBody.reason.trim():"";
          const reason=sanitizeAdminAuditReason(rawReason);
          if(rawReason.length<8||reason.length<8){fail(res,400,"SUBSCRIPTION_GRANT_REASON_REQUIRED","Provide a meaningful audit reason of at least 8 characters; do not include passwords, tokens or authenticator codes.");return;}
          financialBody.reason=reason;
          let customer,customerAdminRole;
          try{customer=await getSupabaseAdminUser({supabaseUrl:process.env.SUPABASE_URL,serviceRoleKey:SUPABASE_SERVER_KEY,userId:customerId});}
          catch(error){if(Number(error.status)===404){fail(res,404,"SUBSCRIPTION_GRANT_CUSTOMER_NOT_FOUND","A matching Supabase customer account was not found.");return;}fail(res,503,error.code||"SUBSCRIPTION_GRANT_CUSTOMER_CHECK_FAILED","Customer verification could not be completed. No subscription was granted.");return;}
          if(!customer){fail(res,404,"SUBSCRIPTION_GRANT_CUSTOMER_NOT_FOUND","A matching Supabase customer account was not found.");return;}
          try{customerAdminRole=await getSupabasePlatformAdminRole({supabaseUrl:process.env.SUPABASE_URL,serviceRoleKey:SUPABASE_SERVER_KEY,userId:customerId});}
          catch(error){fail(res,503,error.code||"SUBSCRIPTION_GRANT_ADMIN_ROLE_CHECK_FAILED","Privileged account status could not be verified. No subscription was granted.");return;}
          if(!customer.emailVerified){fail(res,403,"SUBSCRIPTION_GRANT_EMAIL_UNVERIFIED","Only customers with verified email addresses can receive complimentary access.");return;}
          if(customer.isSuspended){fail(res,403,"SUBSCRIPTION_GRANT_ACCOUNT_SUSPENDED","Restore the customer account before granting subscription access.");return;}
          if(customerAdminRole||customer.email.trim().toLowerCase()===String(process.env.PLATFORM_OWNER_EMAIL||"").trim().toLowerCase()){fail(res,403,"PRIVILEGED_ACCOUNT_PROTECTED","The platform owner and administrator accounts are excluded from customer subscription grants.");return;}
        }
        const financialResult=await financialApi.handle({method:req.method,path,ownerId:user.id,ownerAdmin:isRecentOwnerAal2(user),body:financialBody,query:Object.fromEntries(url.searchParams.entries()),idempotencyKey:String(req.headers["idempotency-key"]||"")});
        if(financialResult){send(res,financialResult.status,financialResult.body,cors);return;}
      }
      if(cloudPublicationAuditApi&&path==="/api/cloud/publication-audit"){
        const auditResult=await cloudPublicationAuditApi.handle({
          method:req.method,path,user,
          query:Object.fromEntries(url.searchParams.entries())
        });
        if(auditResult){send(res,auditResult.status,auditResult.body,cors);return;}
      }
      if(path.startsWith("/api/cloud/workflow-assets")){
        const parsedBody=["POST","PUT","PATCH"].includes(req.method)?await readJson(req,32*1024):undefined;
        const requestBody=parsedBody&&typeof parsedBody==="object"&&!Array.isArray(parsedBody)?parsedBody:parsedBody;
        const result=await handleNeonWorkflowAssetHttp({
          uploads:neonStagingApprovalRuntime?.runtime?.workflowAssetUploads||null,
          method:req.method,path,actorId:user.id,body:requestBody,
          query:Object.fromEntries(url.searchParams.entries())
        });
        if(result.status<300&&result.body?.assetId){
          const projectId=requestBody?.projectId||url.searchParams.get("projectId")||null;
          const action=path.endsWith("/complete")?"workflow_asset.upload_completed"
            :path.endsWith("/cancel")?"workflow_asset.upload_cancelled"
            :path.endsWith("/download-url")?"workflow_asset.download_url_issued":"workflow_asset.upload_started";
          audit(db,user.id,action,"asset",result.body.assetId,
            {projectId,
             byteSize:result.body.byteSize??requestBody?.byteSize??null,
             mediaType:result.body.mediaType??requestBody?.mediaType??null,
             expiresInSeconds:path.endsWith("/download-url")?(result.body.expiresInSeconds??null):null,
             cleanupPending:result.body.cleanupPending===true},projectId);
        }
        send(res,result.status,result.body,cors);return;
      }
      if(path==="/api/cloud/uploads/status"&&req.method==="GET"){
        send(res,200,{enabled:Boolean(b2MultipartUploadApi),maxBytes:CLOUD_MEDIA_MAX_UPLOAD_BYTES,minimumMultipartBytes:5000000,partSize:Number(process.env.B2_MULTIPART_PART_BYTES||64*1024*1024)},cors);return;
      }
      if(b2MultipartUploadApi&&path==="/api/cloud/uploads"&&req.method==="POST"){
        if(!rateAllowed("b2-upload-start:"+user.id,10,60000)){fail(res,429,"RATE_LIMITED","Too many upload sessions. Try again shortly.");return;}
        const parsedBody=await readJson(req,32*1024);
        const body=parsedBody&&typeof parsedBody==="object"&&!Array.isArray(parsedBody)?parsedBody:{};
        const result=await b2MultipartUploadApi.start({ownerId:user.id,body,idempotencyKey:String(req.headers["idempotency-key"]||body.idempotencyKey||"")});
        if(result.status<300&&result.body?.session&&!result.body.idempotentReplay)audit(db,user.id,"asset.multipart_upload_started","asset",result.body.session.assetId,{sessionId:result.body.session.id,size:result.body.session.size,mediaType:body.mediaType},body.projectId||null);
        send(res,result.status,result.body,cors);return;
      }
      const b2UploadSessionMatch=path.match(/^\/api\/cloud\/uploads\/([0-9a-f-]{36})(?:\/(?:parts\/([0-9]{1,5})\/(url|receipt)|complete|abort))?$/i);
      if(b2MultipartUploadApi&&b2UploadSessionMatch){
        const sessionId=b2UploadSessionMatch[1],partNumber=b2UploadSessionMatch[2]?Number(b2UploadSessionMatch[2]):null,action=b2UploadSessionMatch[3]||path.split("/").at(-1);
        let result;
        if(req.method==="GET"&&path==="/api/cloud/uploads/"+sessionId){
          if(!rateAllowed("b2-upload-session-read:"+user.id,120,60000)){fail(res,429,"RATE_LIMITED","Too many upload-session reads. Try again shortly.");return;}
          result=await b2MultipartUploadApi.getSession({ownerId:user.id,sessionId});
        }
        else if(req.method==="POST"&&action==="url"&&partNumber!==null){
          if(!rateAllowed("b2-upload-part-url:"+user.id,120,60000)){fail(res,429,"RATE_LIMITED","Too many part URL requests. Try again shortly.");return;}
          result=await b2MultipartUploadApi.partUrl({ownerId:user.id,sessionId,partNumber});
        }
        else if(req.method==="POST"&&action==="receipt"&&partNumber!==null){
          if(!rateAllowed("b2-upload-part-receipt:"+user.id,120,60000)){fail(res,429,"RATE_LIMITED","Too many part receipts. Try again shortly.");return;}
          const body=await readJson(req,12*1024);result=await b2MultipartUploadApi.recordPart({ownerId:user.id,sessionId,partNumber,body});
        }
        else if(req.method==="POST"&&action==="complete"){
          if(!rateAllowed("b2-upload-complete:"+user.id,10,60000)){fail(res,429,"RATE_LIMITED","Too many upload completion attempts. Try again shortly.");return;}
          result=await b2MultipartUploadApi.complete({ownerId:user.id,sessionId});if(result.status<300&&result.body?.asset)audit(db,user.id,"asset.multipart_upload_completed","asset",result.body.asset.id,{sessionId,sha256:result.body.asset.sha256,size:result.body.asset.size},result.body.asset.projectId);
        }
        else if(req.method==="POST"&&action==="abort"){
          if(!rateAllowed("b2-upload-abort:"+user.id,10,60000)){fail(res,429,"RATE_LIMITED","Too many upload cancellation attempts. Try again shortly.");return;}
          result=await b2MultipartUploadApi.abort({ownerId:user.id,sessionId});
        }
        else{fail(res,405,"B2_MULTIPART_METHOD_NOT_ALLOWED","This upload session endpoint does not support the requested method.");return;}
        send(res,result.status,result.body,cors);return;
      }
      if(cloudTimelineApi && path==="/api/cloud/assets" && req.method==="POST"){
        const uploadResult=await cloudTimelineApi.uploadAsset({
          req,ownerId:user.id,projectId:String(req.headers["x-project-id"]||""),
          originalName:String(req.headers["x-file-name"]||"upload"),
          mediaType:String(req.headers["content-type"]||"application/octet-stream")
        });
        send(res,uploadResult.status,uploadResult.body,cors);return;
      }
      if(cloudTimelineApi && (path.startsWith("/api/cloud/timelines")||path.startsWith("/api/cloud/jobs")||path.startsWith("/api/cloud/assets")||path.startsWith("/api/cloud/projects")||path.startsWith("/api/cloud/transformations")||path.startsWith("/api/cloud/workflows")||path.startsWith("/api/cloud/reviews"))){
        const isCloudMutation=(path.startsWith("/api/cloud/reviews")&&(req.method==="POST"||req.method==="PATCH"))||(path.startsWith("/api/cloud/workflows")&&req.method==="POST")||(path.startsWith("/api/cloud/transformations")&&(req.method==="POST"||path.endsWith("/approve")&&req.method==="POST"||path.endsWith("/submit")&&req.method==="POST"))||(path.startsWith("/api/cloud/timelines")&&(req.method==="POST"||req.method==="PUT"))||(path.startsWith("/api/cloud/assets/")&&path.endsWith("/media-jobs")&&req.method==="POST")||(path==="/api/cloud/projects"&&req.method==="POST")||(path.startsWith("/api/cloud/projects/")&&((req.method==="PATCH"||req.method==="DELETE")||((path.includes("/credit-pool")||path.endsWith("/members"))&&(req.method==="POST"||req.method==="PUT"))));
        const body=isCloudMutation?await readJson(req,5*1024*1024):{};
        const cloudResult=await cloudTimelineApi.handle({
          method:req.method,path,ownerId:user.id,body,query:Object.fromEntries(url.searchParams.entries()),
          idempotencyKey:String(req.headers["idempotency-key"]||"")
        });
        if(cloudResult){send(res,cloudResult.status,cloudResult.body,cors);return;}
      }
      if(path==="/api/admin/ai-upscale/self-test"&&req.method==="POST"){
        if(!isPlatformAdministrator(user)){
          fail(res,403,"AI_UPSCALE_ADMIN_REQUIRED","The verified platform owner must complete MFA before running the worker inference self-test.");return;
        }
        // Rate-limit by authenticated administrator, not shared proxy IP. Anonymous
        // or ordinary-user traffic must not consume an administrator's test budget.
        if(!rateAllowed("ai-upscale-self-test:"+user.id,2,60000)){
          fail(res,429,"RATE_LIMITED","Too many AI inference self-test attempts. Try again shortly.");return;
        }
        const body=await readJson(req,16*1024);
        const sourceAssetId=String(body.sourceAssetId||"");
        if(!/^[0-9a-f-]{36}$/i.test(sourceAssetId)){
          fail(res,400,"AI_UPSCALE_INVALID_INPUT","Provide a valid uploaded image asset ID.");return;
        }
        const asset=getAccessibleAsset(db,user.id,sourceAssetId,true);
        if(!asset||!["image/png","image/jpeg","image/webp"].includes(asset.media_type)||asset.byte_size>5*1024*1024){
          fail(res,400,"AI_UPSCALE_INVALID_INPUT","The test asset must be an accessible PNG, JPEG or WebP image no larger than 5 MB.");return;
        }
        const inputPath=resolve(MEDIA_ROOT,asset.storage_path);
        const mediaPrefix=MEDIA_ROOT.endsWith(sep)?MEDIA_ROOT:MEDIA_ROOT+sep;
        if(!inputPath.startsWith(mediaPrefix)||!existsSync(inputPath)||!statSync(inputPath).isFile()){
          fail(res,400,"AI_UPSCALE_INVALID_INPUT","The uploaded test image is not available in managed media storage.");return;
        }
        try{
          const model=String(body.model||"realesrgan-x4plus");
          const scale=Number(body.scale||2);
          if(![2,3,4].includes(scale)){fail(res,400,"AI_UPSCALE_INVALID_OPTIONS","Self-test scale must be 2, 3 or 4.");return;}
          const result=await aiUpscaleAdapter.selfTest({inputPath,model,scale,format:"png"});
          audit(db,user.id,"ai_upscale.inference_self_test_passed","asset",asset.id,{engine:result.engine,model:result.model,scale:result.scale,outputBytes:result.outputBytes});
          send(res,200,{selfTest:{passed:true,executionVerified:result.executionVerified===true,inferenceVerified:result.inferenceVerified===true,qualityBenchmarkRequired:true,engine:result.engine,model:result.model,scale:result.scale,outputBytes:result.outputBytes}},cors);return;
        }catch(error){
          audit(db,user.id,"ai_upscale.inference_self_test_failed","asset",asset.id,{code:error.code||"AI_UPSCALE_SELF_TEST_FAILED"});
          fail(res,422,error.code||"AI_UPSCALE_SELF_TEST_FAILED",String(error.message||"Worker inference self-test failed.").slice(0,500));return;
        }
      }
      if(path==="/api/transformations"&&req.method==="GET"){
        const projectId=String(url.searchParams.get("projectId")||"");
        const plans=neonTransformationApi?await neonTransformationApi.list({ownerId:user.id,projectId}):listTransformationPlans(db,user.id,projectId);
        send(res,200,{plans},cors);return;
      }
      if(path==="/api/transformations"&&req.method==="POST"){
        const body=await readJson(req,64*1024);
        const requestKey=req.headers["idempotency-key"]??body.idempotencyKey;
        if(typeof requestKey!=="string"){fail(res,400,"IDEMPOTENCY_KEY_REQUIRED","An idempotency key must be a string of 8 to 180 characters.");return;}
        const result=neonTransformationApi
          ?await neonTransformationApi.create({ownerId:user.id,body,idempotencyKey:requestKey})
          :createTransformationPlan(db,{ownerId:user.id,body,idempotencyKey:requestKey});
        if(!result.idempotentReplay)audit(db,user.id,"transformation.draft_created","transformation",result.plan.id,{operation:result.plan.operation},result.plan.projectId);
        send(res,result.idempotentReplay?200:201,result,cors);return;
      }
      const transformationMatch=path.match(/^\/api\/transformations\/([0-9a-f-]+)(?:\/(approve|submit))?$/i);
      if(transformationMatch&&neonTransformationApi){
        const plan=await neonTransformationApi.get({ownerId:user.id,planId:transformationMatch[1]});
        if(!transformationMatch[2]&&req.method==="GET"){send(res,200,{plan},cors);return;}
        if(transformationMatch[2]==="approve"&&req.method==="POST"){
          const body=await readJson(req,16*1024);
          const approved=await neonTransformationApi.approve({ownerId:user.id,planId:plan.id,body});
          audit(db,user.id,"transformation.approved","transformation",plan.id,{approvalId:approved.approval.id,estimatedCostMicros:approved.approval.estimatedCostMicros,currency:approved.approval.currency},plan.projectId);
          send(res,200,{plan:approved},cors);return;
        }
        if(transformationMatch[2]==="submit"&&req.method==="POST"){
          if(plan.status!=="approved"){fail(res,409,"TRANSFORMATION_APPROVAL_REQUIRED","Approve the plan and budget before submission.");return;}
          const dispatch=neonStagingApprovalRuntime.runtime?.submitApprovedTransformation;
          if(typeof dispatch!=="function"){fail(res,503,"TRANSFORMATION_WORKER_NOT_READY","The approved plan is saved, but the durable transformation dispatcher is not configured.");return;}
          try{
            const job=await dispatch({planId:plan.id,ownerId:user.id,projectId:plan.projectId});
            audit(db,user.id,"transformation.submitted","transformation",plan.id,{jobId:job?.id||null},plan.projectId);
            send(res,202,{job},cors);return;
          }catch(error){
            fail(res,503,error?.code||"TRANSFORMATION_WORKER_NOT_READY",error?.message||"Transformation submission is blocked until worker, billing and private-storage readiness pass.");return;
          }
        }
      }
      if(transformationMatch&&!neonTransformationApi){
        const plan=db.prepare("SELECT * FROM transformation_plans WHERE id=?").get(transformationMatch[1]);
        if(!plan||!getProjectAccess(db,user.id,plan.project_id)){fail(res,404,"TRANSFORMATION_NOT_FOUND","Transformation plan not found.");return;}
        if(!transformationMatch[2]&&req.method==="GET"){send(res,200,{plan:getTransformationPlan(db,user.id,plan.id)},cors);return;}
        if(transformationMatch[2]==="approve"&&req.method==="POST"){
          const body=await readJson(req,16*1024);
          const approved=approveTransformationPlan(db,{ownerId:user.id,planId:plan.id,body});
          audit(db,user.id,"transformation.approved","transformation",plan.id,{approvalId:approved.approval.id,estimatedCostMicros:approved.approval.estimatedCostMicros,currency:approved.approval.currency},plan.project_id);
          send(res,200,{plan:approved},cors);return;
        }
        if(transformationMatch[2]==="submit"&&req.method==="POST"){
          if(!canWriteProject(db,user.id,plan.project_id)){fail(res,403,"EDITOR_REQUIRED","Owner or editor access is required to submit a transformation.");return;}
          if(plan.status!=="approved"){fail(res,409,"TRANSFORMATION_APPROVAL_REQUIRED","Approve the plan and budget before submission.");return;}
          fail(res,409,"TRANSFORMATION_ADAPTER_UNAVAILABLE","No verified video-transformation adapter is enabled. The approved plan remains saved; no provider request or charge was made.");return;
        }
      }
      if(path==="/api/video-model-advisor"&&req.method==="POST"){
        if(!rateAllowed("video-model-advisor:"+user.id,20,60000)){fail(res,429,"RATE_LIMITED","Too many model-advisor requests. Try again shortly.");return;}
        const body=await readJson(req,16*1024);
        try{
          const pricing=parseVideoPricingCatalog(process.env.VIDEO_MODEL_PRICING_JSON||"");
          const catalog=getProviderCatalog(process.env);
          const result=adviseVideoModels({
            request:body.request||body.shot||body,
            providerCatalog:catalog,
            pricingCatalog:pricing,
            lumaUsdPerCredit:process.env.LUMA_USD_PER_CREDIT,
            preferredProvider:body.preferredProvider||null,
            maxBudget:body.maxBudget??null,
            budgetCurrency:body.budgetCurrency||null
          });
          send(res,200,result,cors);return;
        }catch(error){
          fail(res,400,error.code||"VIDEO_MODEL_ADVISOR_INPUT_INVALID",error.message||"Model recommendations could not be calculated.");return;
        }
      }
      if(path==="/api/video-edit-route-advisor"&&req.method==="POST"){
        if(!rateAllowed("video-edit-route-advisor:"+user.id,20,60000)){fail(res,429,"RATE_LIMITED","Too many video edit route planning requests. Try again shortly.");return;}
        const body=await readJson(req,16*1024);
        try{
          const result=planVideoEditRoutes({
            sourceDurationSeconds:body.sourceDurationSeconds,
            resolution:body.resolution||"720p",
            operation:body.operation||"localized-edit",
            referenceImageCount:body.referenceImageCount??0,
            referenceVideoSeconds:body.referenceVideoSeconds??0,
            includeAudio:body.includeAudio===true,
            maxEstimatedUsd:body.maxEstimatedUsd??100
          });
          send(res,200,result,cors);return;
        }catch(error){
          fail(res,400,error.code||"VIDEO_EDIT_ROUTE_INPUT_INVALID",error.message||"Video edit routes could not be planned.");return;
        }
      }
      if(path==="/api/production-routing/policies"&&req.method==="GET"){
        try{
          const items=listProductionRoutingPolicies(db,{ownerId:user.id,status:url.searchParams.get("status")||null,limit:Number(url.searchParams.get("limit")||100)});
          send(res,200,{policies:items},cors);return;
        }catch(error){fail(res,400,error.code||"ROUTING_POLICY_LIST_FAILED",error.message||"Routing policies could not be listed.");return;}
      }
      if(path==="/api/production-routing/policies"&&req.method==="POST"){
        if(!rateAllowed("production-routing-policy-create:"+user.id,10,60000)){fail(res,429,"RATE_LIMITED","Too many routing policy changes. Try again shortly.");return;}
        const body=await readJson(req,32*1024);
        try{
          initializeProductionRoutingPolicyRegistry(db);
          const policy=createProductionRoutingPolicy(db,{...body,ownerId:user.id,actorId:user.id});
          send(res,201,{policy},cors);return;
        }catch(error){fail(res,400,error.code||"ROUTING_POLICY_CREATE_FAILED",error.message||"Routing policy could not be created.");return;}
      }
      const productionPolicyAction=path.match(/^\/api\/production-routing\/policies\/([A-Za-z0-9._:-]{1,160})\/([A-Za-z0-9._:-]{1,160})\/(publish|retire)$/);
      if(productionPolicyAction&&req.method==="POST"){
        if(!rateAllowed("production-routing-policy-lifecycle:"+user.id,10,60000)){fail(res,429,"RATE_LIMITED","Too many routing policy changes. Try again shortly.");return;}
        try{
          initializeProductionRoutingPolicyRegistry(db);
          const input={ownerId:user.id,actorId:user.id,policyId:productionPolicyAction[1],version:productionPolicyAction[2]};
          const policy=productionPolicyAction[3]==="publish"?publishProductionRoutingPolicy(db,input):retireProductionRoutingPolicy(db,input);
          send(res,200,{policy},cors);return;
        }catch(error){fail(res,400,error.code||"ROUTING_POLICY_LIFECYCLE_FAILED",error.message||"Routing policy lifecycle action failed.");return;}
      }
      if(path==="/api/production-routing/video-edit-plan"&&req.method==="POST"){
        if(!rateAllowed("production-routing-video-plan:"+user.id,12,60000)){fail(res,429,"RATE_LIMITED","Too many production route planning requests. Try again shortly.");return;}
        const body=await readJson(req,128*1024);
        try{
          initializeProductionRoutingPolicyRegistry(db);
          const result=planVideoEditWithProductionPolicy(db,{ownerId:user.id,actorId:user.id,policyId:body.policyId,version:body.version,request:body.request||{}});
          send(res,200,result,cors);return;
        }catch(error){fail(res,400,error.code||"PRODUCTION_ROUTING_PLAN_FAILED",error.message||"Production routes could not be planned.");return;}
      }
      if(path==="/api/production-routing/decisions"&&req.method==="GET"){
        try{
          initializeProductionRoutingPolicyRegistry(db);
          send(res,200,{decisions:listProductionRoutingDecisions(db,{ownerId:user.id,limit:Number(url.searchParams.get("limit")||100)})},cors);return;
        }catch(error){fail(res,400,error.code||"ROUTING_DECISIONS_LIST_FAILED",error.message||"Routing decisions could not be listed.");return;}
      }
      if(path==="/api/production-routing/events"&&req.method==="GET"){
        try{
          initializeProductionRoutingPolicyRegistry(db);
          send(res,200,{events:listProductionRoutingPolicyEvents(db,{ownerId:user.id,limit:Number(url.searchParams.get("limit")||100)})},cors);return;
        }catch(error){fail(res,400,error.code||"ROUTING_POLICY_EVENTS_LIST_FAILED",error.message||"Routing policy events could not be listed.");return;}
      }
      if(path==="/api/video-finishing-plan"&&req.method==="POST"){
        if(!rateAllowed("video-finishing-plan:"+user.id,12,60000)){fail(res,429,"RATE_LIMITED","Too many video finishing plan requests. Try again shortly.");return;}
        const body=await readJson(req,16*1024);
        try{
          const result=planVideoFinishingWorkflow({
            sourceDurationSeconds:body.sourceDurationSeconds,
            sourceWidth:body.sourceWidth,
            sourceHeight:body.sourceHeight,
            sourceFrameRate:body.sourceFrameRate,
            sourceDynamicRange:body.sourceDynamicRange,
            steps:body.steps,
            resolution:body.resolution,
            targetFrameRate:body.targetFrameRate,
            maxEstimatedUsd:body.maxEstimatedUsd??100,
            pricingDate:body.pricingDate
          });
          send(res,200,result,cors);return;
        }catch(error){
          fail(res,400,error.code||"VIDEO_FINISHING_PLAN_INVALID",error.message||"The finishing workflow could not be planned.");return;
        }
      }
      if(path==="/api/video-edit-session-plan"&&req.method==="POST"){
        if(!rateAllowed("video-edit-session-plan:"+user.id,12,60000)){fail(res,429,"RATE_LIMITED","Too many edit-session planning requests. Try again shortly.");return;}
        const body=await readJson(req,128*1024);
        try{
          const result=planVideoEditSession({
            sourceDurationSeconds:body.sourceDurationSeconds,
            edits:body.edits,
            resolution:body.resolution||"720p",
            maxEstimatedUsd:body.maxEstimatedUsd??100,
            pricingDate:body.pricingDate
          });
          send(res,200,result,cors);return;
        }catch(error){
          fail(res,400,error.code||"VIDEO_EDIT_SESSION_INVALID",error.message||"The edit session could not be planned.");return;
        }
      }
      if(path==="/api/video-cost-estimate"&&req.method==="POST"){
        if(!rateAllowed("video-cost-estimate:"+user.id,30,60000)){fail(res,429,"RATE_LIMITED","Too many cost estimate requests. Try again shortly.");return;}
        const body=await readJson(req,16*1024);
        const pricing=parseVideoPricingCatalog(process.env.VIDEO_MODEL_PRICING_JSON||"");
        const providerQuote=estimateVideoGenerationCost(body,pricing);
        const customerCreditQuote=quoteCustomerCreditsFromEstimate(providerQuote,resolveCustomerCreditPolicy(process.env).policy);
        send(res,200,{...providerQuote,customerCreditQuote},cors);return;
      }
      if(path==="/api/video-production-quote"&&req.method==="POST"){
        if(!rateAllowed("video-production-quote:"+user.id,20,60000)){fail(res,429,"RATE_LIMITED","Too many production quote requests. Try again shortly.");return;}
        const body=await readJson(req,32*1024);
        const pricing=parseVideoPricingCatalog(process.env.VIDEO_MODEL_PRICING_JSON||"");
        const providerQuote=estimateVideoProductionCost(body,pricing);
        const customerCreditQuote=quoteCustomerCreditsFromEstimate(providerQuote,resolveCustomerCreditPolicy(process.env).policy);
        send(res,200,{...providerQuote,customerCreditQuote},cors);return;
      }
      if(path==="/api/video-model-recommendations"&&req.method==="POST"){
        if(!rateAllowed("video-model-recommendations:"+user.id,20,60000)){fail(res,429,"RATE_LIMITED","Too many model recommendation requests. Try again shortly.");return;}
        const body=await readJson(req,16*1024);
        const pricing=parseVideoPricingCatalog(process.env.VIDEO_MODEL_PRICING_JSON||"");
        const evidence=parseVideoModelQualityEvidence(process.env.VIDEO_MODEL_QUALITY_EVIDENCE_JSON||"");
        const policy=resolveCustomerCreditPolicy(process.env).policy;
        const candidates=evidence.records
          .filter(record=>!body.provider||record.provider===String(body.provider).toLowerCase())
          .map(record=>{
            const providerQuote=estimateVideoGenerationCost({...body,provider:record.provider,model:record.model},pricing);
            return {
              id:record.provider+":"+record.model,provider:record.provider,model:record.model,
              creditQuote:quoteCustomerCreditsFromEstimate(providerQuote,policy),
              qualityEvidence:record
            };
          });
        const recommendation=candidates.length>=2
          ?compareCommercialProductionCandidates({candidates})
          :{mode:"recommendation_only",automaticRouting:false,recommended:null,candidates:[],reason:"At least two independently evaluated model candidates are required."};
        send(res,200,{evidenceConfigured:evidence.configured,automaticRouting:false,recommendation},cors);return;
      }
      if(path==="/api/video-production-approvals"&&req.method==="POST"){
        if(!rateAllowed("video-production-approval:"+user.id,10,60000)){fail(res,429,"RATE_LIMITED","Too many production approval requests. Try again shortly.");return;}
        const body=await readJson(req,48*1024);
        const projectId=body.projectId?String(body.projectId):null;
        if(projectId&&!canWriteProject(db,user.id,projectId)){fail(res,404,"PROJECT_NOT_FOUND","Project not found or editor access required.");return;}
        const idempotencyKey=String(req.headers["idempotency-key"]||body.idempotencyKey||"").trim();
        if(idempotencyKey.length<8||idempotencyKey.length>180){fail(res,400,"IDEMPOTENCY_KEY_REQUIRED","Provide an idempotency key between 8 and 180 characters.");return;}
        const pricing=parseVideoPricingCatalog(process.env.VIDEO_MODEL_PRICING_JSON||"");
        const catalog=getProviderCatalog(process.env);
        const preflight=preflightVideoProduction({shots:body.shots,providerCatalog:catalog,pricingCatalog:pricing,lumaUsdPerCredit:process.env.LUMA_USD_PER_CREDIT});
        let approval;
        try{
          approval=buildVideoGenerationApproval({shots:body.shots,preflight,budget:body.budget,confirmed:body.confirm===true});
        }catch(error){
          const status=error.code==="VIDEO_APPROVAL_CONFIRMATION_REQUIRED"?400:error.code==="VIDEO_APPROVAL_BUDGET_EXCEEDED"?409:error.code==="VIDEO_APPROVAL_PREFLIGHT_REQUIRED"||error.code==="VIDEO_APPROVAL_PRICE_UNVERIFIED"?409:400;
          fail(res,status,error.code||"VIDEO_APPROVAL_INVALID",error.message||"Production approval could not be created.");return;
        }
        const existing=db.prepare("SELECT * FROM video_generation_approvals WHERE owner_id=? AND idempotency_key=?").get(user.id,idempotencyKey);
        if(existing){
          if(existing.request_hash!==approval.requestHash||existing.project_id!==projectId||existing.currency!==approval.currency||existing.quoted_amount_micros!==approval.quotedAmountMicros||existing.budget_ceiling_micros!==approval.budgetCeilingMicros){
            fail(res,409,"IDEMPOTENCY_CONFLICT","This idempotency key was already used for a different approval request.");return;
          }
          send(res,200,{approval:{id:existing.id,status:existing.status,requestHash:existing.request_hash,currency:existing.currency,quotedAmount:existing.quoted_amount_micros/1000000,budgetCeiling:existing.budget_ceiling_micros/1000000,createdAt:existing.created_at},idempotentReplay:true,requestsSubmitted:false},cors);return;
        }
        const id=randomUUID();
        db.prepare("INSERT INTO video_generation_approvals(id,owner_id,project_id,idempotency_key,request_hash,snapshot_json,currency,quoted_amount_micros,budget_ceiling_micros,status) VALUES(?,?,?,?,?,?,?,?,?,'approved_pending_submission')")
          .run(id,user.id,projectId,idempotencyKey,approval.requestHash,approval.snapshotJson,approval.currency,approval.quotedAmountMicros,approval.budgetCeilingMicros);
        audit(db,user.id,"video_generation.approved","video_generation_approval",id,{requestHash:approval.requestHash,shotCount:approval.shotCount,currency:approval.currency,quotedAmountMicros:approval.quotedAmountMicros,budgetCeilingMicros:approval.budgetCeilingMicros,status:approval.status},projectId);
        send(res,201,{approval:{id,status:approval.status,requestHash:approval.requestHash,shotCount:approval.shotCount,currency:approval.currency,quotedAmount:approval.quotedAmountMicros/1000000,budgetCeiling:approval.budgetCeilingMicros/1000000},requestsSubmitted:false,message:"Budget approval recorded. No provider request, credit reservation or generation job was submitted."},cors);return;
      }
      if(path==="/api/video-production-approvals"&&req.method==="GET"){
        const projectId=url.searchParams.get("projectId");
        if(projectId&&!getProjectAccess(db,user.id,projectId)){fail(res,404,"PROJECT_NOT_FOUND","Project not found.");return;}
        const rows=projectId
          ?db.prepare("SELECT id,project_id,request_hash,currency,quoted_amount_micros,budget_ceiling_micros,status,created_at,updated_at FROM video_generation_approvals WHERE owner_id=? AND project_id=? ORDER BY created_at DESC LIMIT 100").all(user.id,projectId)
          :db.prepare("SELECT id,project_id,request_hash,currency,quoted_amount_micros,budget_ceiling_micros,status,created_at,updated_at FROM video_generation_approvals WHERE owner_id=? ORDER BY created_at DESC LIMIT 100").all(user.id);
        send(res,200,{approvals:rows.map(row=>({...row,quoted_amount:row.quoted_amount_micros/1000000,budget_ceiling:row.budget_ceiling_micros/1000000}))},cors);return;
      }
      const neonApprovalStatusMatch=path.match(/^\/api\/neon-staging\/video-production-approvals\/([0-9a-f-]{36})$/i);
      if(neonApprovalStatusMatch&&req.method==="GET"){
        if(!neonStagingApprovalRuntime.enabled||typeof neonStagingApprovalRuntime.dispatch?.getApprovalStatus!=="function"){
          fail(res,503,"NEON_STAGING_APPROVAL_STATUS_DISABLED","Neon staging approval status is not enabled.");return;
        }
        if(!rateAllowed("neon-approval-status:"+user.id,60,60000)){
          fail(res,429,"RATE_LIMITED","Too many approval status requests. Try again shortly.");return;
        }
        const result=await neonStagingApprovalRuntime.dispatch.getApprovalStatus({approvalId:neonApprovalStatusMatch[1],ownerId:user.id});
        send(res,result.status,result.body,cors);return;
      }
      const videoSubmitMatch=path.match(/^\/api\/video-production-approvals\/([0-9a-f-]{36})\/submit$/i);
      if(videoSubmitMatch&&req.method==="POST"){
        if(!videoApprovalSubmitDispatch){fail(res,503,"VIDEO_GENERATION_DISPATCH_DISABLED","Video generation dispatch is disabled. No jobs or provider requests were created.");return;}
        if(!rateAllowed("video-production-submit:"+user.id,10,60000)){fail(res,429,"RATE_LIMITED","Too many generation submissions. Try again shortly.");return;}
        const result=await videoApprovalSubmitDispatch.submit({approvalId:videoSubmitMatch[1],ownerId:user.id});
        send(res,result.status,result.body,cors);return;
      }
      const neonVideoJobStatusMatch=path.match(/^\/api\/neon-staging\/video-generation-jobs\/([0-9a-f-]{36})$/i);
      if(neonVideoJobStatusMatch&&req.method==="GET"){
        if(!neonStagingApprovalRuntime.enabled){fail(res,503,"NEON_STAGING_STATUS_DISABLED","Neon staging job status is not enabled.");return;}
        if(!rateAllowed("neon-video-job-status:"+user.id,120,60000)){fail(res,429,"RATE_LIMITED","Too many job status requests. Try again shortly.");return;}
        const job=await neonStagingApprovalRuntime.runtime.queue.getOwnedJob(neonVideoJobStatusMatch[1],user.id);
        if(!job){fail(res,404,"VIDEO_JOB_NOT_FOUND","Video job not found.");return;}
        const events=await neonStagingApprovalRuntime.runtime.queue.listOwnedJobEvents(job.id,user.id,100);
        const output=job.output||{},error=job.error||{};
        send(res,200,{job:{
          id:job.id,projectId:job.projectId,jobType:job.jobType,status:job.status,progress:job.progress,
          attemptCount:job.attemptCount,maxAttempts:job.maxAttempts,createdAt:job.createdAt,
          updatedAt:job.updatedAt,completedAt:job.completedAt,
          output:job.status==="succeeded"?{assetIds:Array.isArray(output.assetIds)?output.assetIds:[],provider:output.provider||null,model:output.model||null,actualAmount:output.actualAmount??null,currency:output.currency||null}:null,
          error:error&&typeof error.code==="string"?{code:error.code,message:typeof error.message==="string"?error.message.slice(0,300):"Generation requires attention."}:null
        },events:events.map(event=>({id:event.id,type:event.type,createdAt:event.createdAt,data:{
          status:event.data?.status||null,code:event.data?.code||null,
          retryable:event.data?.retryable===true,
          retryDelaySeconds:Number.isSafeInteger(event.data?.retryDelaySeconds)?event.data.retryDelaySeconds:null
        }}))},cors);return;
      }
      const neonVideoJobCancelMatch=path.match(/^\/api\/neon-staging\/video-generation-jobs\/([0-9a-f-]{36})\/cancel$/i);
      if(neonVideoJobCancelMatch&&req.method==="POST"){
        if(!neonStagingApprovalRuntime.enabled){fail(res,503,"NEON_STAGING_CANCELLATION_DISABLED","Neon staging cancellation is not enabled.");return;}
        if(!rateAllowed("neon-video-job-cancel:"+user.id,20,60000)){fail(res,429,"RATE_LIMITED","Too many video cancellation requests. Try again shortly.");return;}
        const result=await neonStagingApprovalRuntime.dispatch.cancelJob({jobId:neonVideoJobCancelMatch[1],ownerId:user.id});
        send(res,result.status,result.body,cors);return;
      }
      const cloudVideoJobCancelMatch=path.match(/^\/api\/video-generation-jobs\/([0-9a-f-]{36})\/cancel$/i);
      if(cloudVideoJobCancelMatch&&req.method==="POST"){
        if(!rateAllowed("video-job-cancel:"+user.id,20,60000)){fail(res,429,"RATE_LIMITED","Too many video cancellation requests. Try again shortly.");return;}
        if(!cloudVideoGenerationDispatch){fail(res,503,"CLOUD_VIDEO_DISPATCH_DISABLED","Cloud video job cancellation is disabled.");return;}
        const result=await cloudVideoGenerationDispatch.cancelJob({jobId:cloudVideoJobCancelMatch[1],ownerId:user.id});
        send(res,result.status,result.body,cors);return;
      }
      const videoApprovalMatch=path.match(/^\/api\/video-production-approvals\/([0-9a-f-]{36})\/withdraw$/i);
      if(videoApprovalMatch&&req.method==="POST"){
        const changed=db.prepare("UPDATE video_generation_approvals SET status='withdrawn',updated_at=? WHERE id=? AND owner_id=? AND status='approved_pending_submission'").run(now(),videoApprovalMatch[1],user.id);
        if(changed.changes!==1){fail(res,409,"VIDEO_APPROVAL_NOT_WITHDRAWABLE","Approval was not found, is not owned by this user, or is no longer pending.");return;}
        audit(db,user.id,"video_generation.approval_withdrawn","video_generation_approval",videoApprovalMatch[1],{status:"withdrawn"});
        send(res,200,{ok:true,status:"withdrawn",requestsSubmitted:false},cors);return;
      }
      if(path==="/api/video-shot-preflight"&&req.method==="POST"){
        if(!rateAllowed("video-shot-preflight:"+user.id,20,60000)){fail(res,429,"RATE_LIMITED","Too many shot preflight requests. Try again shortly.");return;}
        const body=await readJson(req,32*1024);
        const pricing=parseVideoPricingCatalog(process.env.VIDEO_MODEL_PRICING_JSON||"");
        const catalog=getProviderCatalog(process.env);
        const result=preflightVideoProduction({shots:body.shots,providerCatalog:catalog,pricingCatalog:pricing,lumaUsdPerCredit:process.env.LUMA_USD_PER_CREDIT});
        if(result.readyForApproval===true&&result.pricing?.quote){
          if(typeof quoteCustomerCredits!=="function"){
            result.status="pricing_unverified";result.readyForApproval=false;
            result.pricing={...result.pricing,customerCreditQuote:{status:"unavailable"}};
            result.reason="Provider pricing is available, but customer-credit pricing is not configured. No approval or paid submission is allowed.";
          }else{
            try{
              const pricedShots=result.pricing.quote.shots;
              if(!Array.isArray(pricedShots)||pricedShots.length!==body.shots.length)throw new Error("Per-shot provider cost evidence is incomplete.");
              const perShotCredits=pricedShots.map((shot,index)=>{
                const amountMicros=Math.round(Number(shot.amount)*1000000);
                if(shot.currency!=="USD"||!Number.isSafeInteger(amountMicros)||amountMicros<1||
                   Math.abs(Number(shot.amount)*1000000-amountMicros)>0.0001)throw new Error("Per-shot USD cost could not be normalized.");
                const credits=quoteCustomerCredits({currency:"USD",amountMicros});
                if(!Number.isSafeInteger(credits)||credits<1||credits>100000000)throw new Error("Per-shot customer credit quote is outside safe bounds.");
                return{shotId:String(shot.shotId||body.shots[index]?.id||"shot-"+(index+1)),credits};
              });
              const totalCredits=perShotCredits.reduce((sum,item)=>sum+item.credits,0);
              if(!Number.isSafeInteger(totalCredits)||totalCredits<1||totalCredits>100000000)throw new Error("Total customer credit quote is outside safe bounds.");
              result.pricing={...result.pricing,quote:{...result.pricing.quote,customerCreditQuote:{
                unit:"customer_credits",totalCredits,perShot:perShotCredits,pricingBasis:"server-side cost, margin and fee policy"
              }}};
              result.status="customer_credit_settlement_pending";result.readyForApproval=false;
              result.reason="Provider cost and customer credit estimates are available, but the direct storyboard shot queue is held until atomic customer-credit reservation and authoritative provider-usage settlement are implemented. Use the customer-credit-gated workflow route for paid cloud generation.";
            }catch{
              result.status="pricing_unverified";result.readyForApproval=false;
              result.pricing={...result.pricing,customerCreditQuote:{status:"unavailable"}};
              result.reason="Customer credits could not be calculated safely for every shot. No approval or paid submission is allowed.";
            }
          }
        }
        send(res,200,result,cors);return;
      }
      if(path==="/api/capabilities"&&req.method==="GET"){
        const atlas=getProviderCapabilityAtlas({runwayModel:process.env.RUNWAY_VIDEO_MODEL||""});
        send(res,200,atlas,cors);return;
      }
      if(path==="/api/providers"&&req.method==="GET"){
        const [modelProbes,qualityEvidence]=await Promise.all([Promise.all(["realesrgan-x4plus","realesrgan-x4plus-anime"].map(model=>aiUpscaleAdapter.probe(model))),loadUpscaleQualityEvidence()]);
        const upscaleModels=modelProbes.map(model=>({...model,qualityVerified:qualityEvidence.models[model.model]?.qualityVerified===true,qualityEvidence:qualityEvidence.models[model.model]?.qualityEvidence||null,qualityReason:qualityEvidence.models[model.model]?.reason||qualityEvidence.reason}));
        const aiUpscale={...upscaleModels[0],models:upscaleModels,qualityVerified:upscaleModels[0]?.qualityVerified===true,qualityEvidence:upscaleModels[0]?.qualityEvidence||null};
        const catalog=getProviderCatalog(process.env,{ffmpeg:executableAvailable("ffmpeg"),ffprobe:executableAvailable("ffprobe"),aiUpscale});
        const upscaleProvider=catalog.providers.find(provider=>provider.id==="ai-upscale");
        if(upscaleProvider){
          upscaleProvider.selfTestAllowed=isPlatformAdministrator(user);
          upscaleProvider.videoAiUpscaleEnabled=process.env.AI_VIDEO_UPSCALE_ENABLED==="true";
          upscaleProvider.videoAiUpscaleWorkerSelfTestPassed=process.env.AI_VIDEO_UPSCALE_WORKER_SELF_TEST_PASSED==="true";
          upscaleProvider.videoAiUpscaleReason=!upscaleProvider.videoAiUpscaleEnabled
            ?"Video AI upscaling is disabled on the cloud worker."
            :!upscaleProvider.videoAiUpscaleWorkerSelfTestPassed
              ?"A worker-side video inference self-test has not been confirmed."
              :"Video AI upscaling is enabled; every result still requires human quality review.";
          const flashVsrStatus=process.env.FLASHVSR_ENABLED==="true"?await flashVsrAdapter.probe():{ready:false,reason:"FLASHVSR_ENABLED is not true."};
          upscaleProvider.flashVsrEnabled=process.env.FLASHVSR_ENABLED==="true";
          upscaleProvider.flashVsrReady=flashVsrStatus.ready===true;
          upscaleProvider.flashVsrReason=flashVsrStatus.reason||(!upscaleProvider.flashVsrReady?"FlashVSR requires a provisioned CUDA worker, official v1.1 weights and a successful operator inference self-test.":"FlashVSR is ready; human review remains mandatory.");
        }
        catalog.marketplace=buildCreativeProviderMarketplace({providerCatalog:catalog});
        send(res,200,catalog,cors);return;
      }
      if(path==="/api/providers/fal/pricing"&&req.method==="GET"){
        if(!rateAllowed("fal-model-pricing:"+user.id,30,60000)){fail(res,429,"RATE_LIMITED","Too many provider pricing lookups. Try again shortly.");return;}
        const model=String(url.searchParams.get("model")||"").trim();
        const allowedModels=[process.env.FAL_VIDEO_MODEL,process.env.FAL_IMAGE_MODEL,
          ...String(process.env.FAL_VIDEO_MODELS||"").split(","),
          ...String(process.env.FAL_ALLOWED_MODELS||"").split(",")]
          .map(value=>String(value||"").trim()).filter(Boolean);
        if(!allowedModels.length){fail(res,503,"FAL_PRICING_ALLOWLIST_EMPTY","No FAL model endpoints are allowlisted on the server. Configure exact FAL_VIDEO_MODEL, FAL_IMAGE_MODEL or FAL_ALLOWED_MODELS values.");return;}
        if(!model||!allowedModels.includes(model)){fail(res,403,"FAL_MODEL_NOT_ALLOWLISTED","Live pricing is available only for exact model endpoints configured in the server-side FAL allowlist.");return;}
        try{
          const pricing=await resolveFalModelPricing({model});
          send(res,200,{pricing},cors);return;
        }catch(error){
          const status=error?.code==="FAL_PRICING_NOT_FOUND"?404:
            error?.code==="FAL_PRICING_RATE_LIMITED"?429:
            ["FAL_PRICING_ACCESS_DENIED","FAL_PRICING_CONFIG_INVALID"].includes(error?.code)?503:
            error?.code==="FAL_PRICING_TIMEOUT"?504:
            error?.code==="FAL_PRICING_INPUT_INVALID"?400:502;
          fail(res,status,error?.code||"FAL_PRICING_UNAVAILABLE",error?.message||"Live provider pricing is temporarily unavailable.");return;
        }
      }
      if(path==="/api/usage"&&req.method==="GET"){
        const projectId=url.searchParams.get("projectId");
        if(projectId&&!getProjectAccess(db,user.id,projectId)){fail(res,404,"PROJECT_NOT_FOUND","Project not found.");return;}
        const rows=projectId
          ?db.prepare("SELECT id,project_id,job_id,workflow_run_id,node_id,provider,capability,model,prompt_tokens,completion_tokens,total_tokens,duration_ms,estimated_cost_micros,created_at FROM model_usage_events WHERE project_id=? ORDER BY created_at DESC LIMIT 200").all(projectId)
          :db.prepare("SELECT id,project_id,job_id,workflow_run_id,node_id,provider,capability,model,prompt_tokens,completion_tokens,total_tokens,duration_ms,estimated_cost_micros,created_at FROM model_usage_events WHERE owner_id=? ORDER BY created_at DESC LIMIT 200").all(user.id);
        const totals=rows.reduce((sum,row)=>({requests:sum.requests+1,promptTokens:sum.promptTokens+(row.prompt_tokens||0),completionTokens:sum.completionTokens+(row.completion_tokens||0),totalTokens:sum.totalTokens+(row.total_tokens||0),durationMs:sum.durationMs+(row.duration_ms||0)}),{requests:0,promptTokens:0,completionTokens:0,totalTokens:0,durationMs:0});
        ensureRemoteUsageTable(db);
        const usagePolicy=getRemoteUsagePolicy();
        const accountUsage=db.prepare("SELECT COUNT(*) AS count FROM remote_usage_reservations WHERE owner_id=? AND created_at>=strftime('%Y-%m-%dT%H:%M:%fZ','now','-24 hours')").get(user.id).count;
        const projectUsage=projectId?db.prepare("SELECT COUNT(*) AS count FROM remote_usage_reservations WHERE owner_id=? AND project_id=? AND created_at>=strftime('%Y-%m-%dT%H:%M:%fZ','now','-24 hours')").get(user.id,projectId).count:null;
        const remoteUsage={window:"rolling_24_hours",configurationValid:usagePolicy.valid,limit:usagePolicy.limit,used:accountUsage,remaining:usagePolicy.valid?Math.max(0,usagePolicy.limit-accountUsage):null,projectUsed:projectUsage,remoteDisabled:usagePolicy.valid&&usagePolicy.limit===0};
        send(res,200,{events:rows.map(row=>({id:row.id,projectId:row.project_id,jobId:row.job_id,workflowRunId:row.workflow_run_id,nodeId:row.node_id,provider:row.provider,capability:row.capability,model:row.model,promptTokens:row.prompt_tokens,completionTokens:row.completion_tokens,totalTokens:row.total_tokens,durationMs:row.duration_ms,estimatedCostMicros:row.estimated_cost_micros,createdAt:row.created_at})),totals,remoteUsage,costs:"not_estimated"},cors);return;
      }

      if(path==="/api/projects"&&req.method==="GET"){
        if(cloudProjectRepository){
          const projects=await cloudProjectRepository.list({ownerId:user.id,limit:100,offset:0});
          send(res,200,{projects:projects.map(p=>({id:p.id,owner_id:p.ownerId,name:p.name,description:p.description,settings_json:JSON.stringify(p.settings),revision:p.revision,created_at:p.createdAt,updated_at:p.updatedAt,access_role:p.accessRole||"owner",settings:p.settings,persistence:"supabase-postgres"}))},cors);return;
        }
        const rows=db.prepare("SELECT DISTINCT p.id,p.name,p.description,p.settings_json,p.revision,p.created_at,p.updated_at,CASE WHEN p.owner_id=? THEN 'owner' ELSE m.role END AS access_role FROM projects p LEFT JOIN project_members m ON m.project_id=p.id AND m.member_id=? WHERE (p.owner_id=? OR m.member_id=?) AND p.archived_at IS NULL ORDER BY p.updated_at DESC").all(user.id,user.id,user.id,user.id);
        send(res,200,{projects:rows.map(x=>({...x,settings:parseJson(x.settings_json)}))},cors);return;
      }
      if(path==="/api/projects"&&req.method==="POST"){
        const body=await readJson(req);const name=String(body.name||"").trim().slice(0,160);
        if(!name){fail(res,400,"PROJECT_NAME_REQUIRED","Project name is required.");return;}
        const description=String(body.description||"").slice(0,4000),settings=body.settings??{};
        if(cloudProjectRepository){
          const project=await cloudProjectRepository.create({ownerId:user.id,name,description,settings});
          await cloudProjectRepository.recordAudit({ownerId:user.id,projectId:project.id,eventType:"project.created",subjectType:"project",subjectId:project.id,details:{name,durable:true}});
          send(res,201,{project:{id:project.id,name:project.name,description:project.description,settings:project.settings,revision:project.revision,persistence:"supabase-postgres"}},cors);return;
        }
        const id=randomUUID();db.prepare("INSERT INTO projects(id,owner_id,name,description,settings_json) VALUES(?,?,?,?,?)").run(id,user.id,name,description,json(settings));
        audit(db,user.id,"project.created","project",id,{name});send(res,201,{project:{id,name,description,revision:1}},cors);return;
      }
      const membersMatch=path.match(/^\/api\/projects\/([0-9a-f-]+)\/members(?:\/([0-9a-f-]+))?$/i);
      if(membersMatch){
        const projectId=membersMatch[1];
        const durableAccess=cloudProjectRepository?await cloudProjectRepository.getAccess({ownerId:user.id,projectId}):null;
        const access=cloudProjectRepository
          ?durableAccess?{owner_id:durableAccess.ownerId,access_role:durableAccess.accessRole}:null
          :getProjectAccess(db,user.id,projectId);
        if(!access){fail(res,404,"PROJECT_NOT_FOUND","Project not found.");return;}
        if(req.method==="GET"){
          if(cloudProjectRepository){
            try{const result=await cloudProjectRepository.listMembers({ownerId:user.id,projectId});send(res,200,result,cors);return;}
            catch(error){fail(res,503,error.code||"PROJECT_MEMBERS_UNAVAILABLE",error.message||"Project membership could not be loaded.");return;}
          }
          const members=db.prepare("SELECT u.id,u.email,m.role,m.created_at FROM project_members m JOIN users u ON u.id=m.member_id WHERE m.project_id=? ORDER BY m.created_at").all(projectId);
          send(res,200,{owner:{id:access.owner_id},members:members.map(m=>({id:m.id,email:m.email,role:m.role,createdAt:m.created_at}))},cors);return;
        }
        if(cloudProjectRepository){
          if(access.access_role!=="owner"){fail(res,403,"OWNER_REQUIRED","Only the project owner can manage membership.");return;}
          if(req.method==="POST"&&!membersMatch[2]){
            const body=await readJson(req),email=String(body.email||"").trim().toLowerCase(),role=String(body.role||"viewer");
            if(!["editor","reviewer","viewer"].includes(role)){fail(res,400,"INVALID_ROLE","Choose editor, reviewer or viewer.");return;}
            const member=await cloudProjectRepository.findAuthUserByEmail(email);
            if(!member){fail(res,404,"USER_NOT_FOUND","This email has no registered account. Ask the person to register first.");return;}
            if(member.id===access.owner_id){fail(res,409,"OWNER_MEMBERSHIP","The owner already has full access.");return;}
            const result=await cloudProjectRepository.mutateMembership({actorId:user.id,projectId,memberId:member.id,role,action:"upsert"});
            send(res,201,{member:{id:member.id,email:member.email,role,changed:result.changed}},cors);return;
          }
          if(req.method==="DELETE"&&membersMatch[2]){
            const result=await cloudProjectRepository.mutateMembership({actorId:user.id,projectId,memberId:membersMatch[2],action:"remove"});
            send(res,200,{ok:true,changed:result.changed},cors);return;
          }
          fail(res,405,"METHOD_NOT_ALLOWED","Unsupported project membership operation.");return;
        }
        if(access.access_role!=="owner"){fail(res,403,"OWNER_REQUIRED","Only the project owner can manage membership.");return;}
        if(req.method==="POST"&&!membersMatch[2]){
          const body=await readJson(req),email=String(body.email||"").trim().toLowerCase(),role=String(body.role||"viewer");
          if(!["editor","reviewer","viewer"].includes(role)){fail(res,400,"INVALID_ROLE","Choose editor, reviewer or viewer.");return;}
          const member=db.prepare("SELECT id,email FROM users WHERE email=? COLLATE NOCASE").get(email);
          if(!member){fail(res,404,"USER_NOT_FOUND","This email has no account in this workspace. Ask the person to register first.");return;}
          if(member.id===access.owner_id){fail(res,409,"OWNER_MEMBERSHIP","The owner already has full access.");return;}
          db.prepare("INSERT INTO project_members(project_id,member_id,role,invited_by) VALUES(?,?,?,?) ON CONFLICT(project_id,member_id) DO UPDATE SET role=excluded.role")
            .run(projectId,member.id,role,user.id);
          audit(db,user.id,"project.member_added","project_member",member.id,{role,email},projectId);
          send(res,201,{member:{id:member.id,email:member.email,role}},cors);return;
        }
        if(req.method==="DELETE"&&membersMatch[2]){
          db.prepare("DELETE FROM project_members WHERE project_id=? AND member_id=?").run(projectId,membersMatch[2]);
          audit(db,user.id,"project.member_removed","project_member",membersMatch[2],{},projectId);
          send(res,200,{ok:true},cors);return;
        }
      }
      const projectMatch=path.match(/^\/api\/projects\/([0-9a-f-]+)$/i);
      if(projectMatch){
        const id=projectMatch[1];
        if(cloudProjectRepository){
          const access=await cloudProjectRepository.getAccess({ownerId:user.id,projectId:id});
          if(!access){fail(res,404,"PROJECT_NOT_FOUND","Project not found.");return;}
          const project=await cloudProjectRepository.get({ownerId:user.id,projectId:id});
          if(!project){fail(res,404,"PROJECT_NOT_FOUND","Project not found.");return;}
          if(req.method==="GET"){send(res,200,{project:{id:project.id,name:project.name,description:project.description,settings:project.settings,revision:project.revision,accessRole:access.accessRole,persistence:"supabase-postgres"}},cors);return;}
          if(req.method==="PUT"){
            if(access.accessRole!=="owner"){fail(res,403,"OWNER_REQUIRED","Only the project owner can change project settings.");return;}
            const body=await readJson(req);
            if(Number(body.revision)!==project.revision){fail(res,409,"REVISION_CONFLICT","Project changed since it was loaded. Refresh and retry.");return;}
            const name=String(body.name??project.name).trim().slice(0,160);
            const description=String(body.description??project.description).slice(0,4000);
            const settings=body.settings??project.settings;
            const updated=await cloudProjectRepository.update({ownerId:user.id,projectId:id,expectedRevision:project.revision,name,description,settings});
            await cloudProjectRepository.recordAudit({ownerId:user.id,projectId:id,eventType:"project.updated",subjectType:"project",subjectId:id,details:{revision:updated.revision,durable:true}});
            send(res,200,{ok:true,revision:updated.revision,persistence:"supabase-postgres"},cors);return;
          }
          if(req.method==="DELETE"){
            if(access.accessRole!=="owner"){fail(res,403,"OWNER_REQUIRED","Only the project owner can archive this project.");return;}
            const result=await cloudProjectRepository.archive({ownerId:user.id,projectId:id,expectedRevision:project.revision});
            await cloudProjectRepository.recordAudit({ownerId:user.id,projectId:id,eventType:"project.archived",subjectType:"project",subjectId:id,details:{durable:true,revision:result.revision}});
            send(res,200,{ok:true,persistence:"supabase-postgres"},cors);return;
          }
        }
        if(req.method==="GET"){
          const project=getProjectAccess(db,user.id,id);if(!project){fail(res,404,"PROJECT_NOT_FOUND","Project not found.");return;}
          send(res,200,{project:{id:project.id,name:project.name,description:project.description,settings:parseJson(project.settings_json),revision:project.revision,accessRole:project.access_role,persistence:"local"}},cors);return;
        }
        const project=getProjectAccess(db,user.id,id);if(!project){fail(res,404,"PROJECT_NOT_FOUND","Project not found.");return;}
        if(req.method==="PUT"){
          if(project.access_role!=="owner"){fail(res,403,"OWNER_REQUIRED","Only the project owner can change project settings.");return;}
          const body=await readJson(req);if(Number(body.revision)!==project.revision){fail(res,409,"REVISION_CONFLICT","Project changed since it was loaded. Refresh and retry.");return;}
          const name=String(body.name||project.name).trim().slice(0,160);
          const description=String(body.description??project.description).slice(0,4000);
          const settings=body.settings??parseJson(project.settings_json);
          db.prepare("UPDATE projects SET name=?,description=?,settings_json=?,revision=revision+1,updated_at=? WHERE id=? AND owner_id=?").run(name,description,json(settings),now(),id,user.id);
          audit(db,user.id,"project.updated","project",id,{revision:project.revision+1});send(res,200,{ok:true,revision:project.revision+1},cors);return;
        }
        if(req.method==="DELETE"){
          if(project.access_role!=="owner"){fail(res,403,"OWNER_REQUIRED","Only the project owner can archive this project.");return;}
          db.prepare("UPDATE projects SET archived_at=?,updated_at=? WHERE id=? AND owner_id=?").run(now(),now(),id,user.id);
          audit(db,user.id,"project.archived","project",id,{});send(res,200,{ok:true},cors);return;
        }
      }

      const campaignProductImportMatch=path.match(new RegExp("^/api/projects/([0-9a-f-]+)/campaign-product/preview$","i"));
      if(campaignProductImportMatch&&req.method==="POST"){
        const projectId=campaignProductImportMatch[1];
        if(cloudProjectRepository){
          const access=await cloudProjectRepository.getAccess({ownerId:user.id,projectId});
          if(!access){fail(res,404,"PROJECT_NOT_FOUND","Project not found.");return;}
          if(!["owner","editor"].includes(access.accessRole)){fail(res,403,"EDITOR_REQUIRED","Owner or editor access is required to inspect a campaign product source.");return;}
          const body=await readJson(req,16*1024),sourceUrl=typeof body.url==="string"?body.url.trim():"";
          if(!sourceUrl||sourceUrl.length>2048){fail(res,400,"INVALID_PRODUCT_SOURCE_URL","A product URL of at most 2048 characters is required.");return;}
          const profile=await importProductPage(sourceUrl);
          await cloudProjectRepository.recordAudit({ownerId:access.ownerId,projectId,eventType:"campaign.product_source_previewed",subjectType:"project",subjectId:projectId,details:{host:new URL(profile.sourceUrl).hostname,images:profile.images.length,hasPrice:profile.price!==null,structuredData:profile.extraction==="structured_data_and_open_graph"}});
          send(res,200,{ok:true,profile},cors);return;
        }
        const access=getProjectAccess(db,user.id,projectId);
        if(!access){fail(res,404,"PROJECT_NOT_FOUND","Project not found.");return;}
        if(!canWriteProject(db,user.id,projectId)){fail(res,403,"EDITOR_REQUIRED","Owner or editor access is required to inspect a campaign product source.");return;}
        const body=await readJson(req,16*1024),sourceUrl=typeof body.url==="string"?body.url.trim():"";
        if(!sourceUrl||sourceUrl.length>2048){fail(res,400,"INVALID_PRODUCT_SOURCE_URL","A product URL of at most 2048 characters is required.");return;}
        const profile=await importProductPage(sourceUrl);
        audit(db,user.id,"campaign.product_source_previewed","project",projectId,{host:new URL(profile.sourceUrl).hostname,images:profile.images.length,hasPrice:profile.price!==null,structuredData:profile.extraction==="structured_data_and_open_graph"},projectId);
        send(res,200,{ok:true,profile},cors);return;
      }

      const researchImportMatch=path.match(new RegExp("^/api/projects/([0-9a-f-]+)/research/import$","i"));
      if(researchImportMatch&&req.method==="POST"){
        if(cloudProjectRepository){
          const projectId=researchImportMatch[1],access=await cloudProjectRepository.getAccess({ownerId:user.id,projectId});
          if(!access){fail(res,404,"PROJECT_NOT_FOUND","Project not found.");return;}
          if(!["owner","editor"].includes(access.accessRole)){fail(res,403,"EDITOR_REQUIRED","Owner or editor access is required to import research.");return;}
          const body=await readJson(req,16*1024),current=await cloudProjectRepository.getWorkspaceDocument({ownerId:user.id,projectId});
          const expected=Number(body.revision);
          if(!Number.isInteger(expected)||expected!==current.revision){fail(res,409,"REVISION_CONFLICT","Project knowledge changed since it was loaded. Refresh before importing.");return;}
          const extracted=await importResearchUrl(body.url),timestamp=now(),sourceId=randomUUID(),recordId=randomUUID();
          const prior=current.document||{};
          const source={id:sourceId,title:extracted.title,url:extracted.url,sourceType:"Web article",author:extracted.author,publishedAt:extracted.publishedAt,accessedAt:extracted.fetchedAt,summary:"Imported "+extracted.characterCount+" source characters ("+extracted.contentType+").",rights:"Imported public webpage; verify copyright and licensing before reuse.",createdAt:timestamp};
          const record={id:recordId,title:extracted.title+" — extracted source text",content:extracted.text,tags:["imported-source","needs-review"],sourceIds:[sourceId],kind:"Source extract",status:"Needs verification",createdAt:timestamp,updatedAt:timestamp};
          let document;
          try{document=sanitizeCreativeWorkspaceDocument({...prior,researchSources:[...(prior.researchSources||[]),source],knowledgeRecords:[...(prior.knowledgeRecords||[]),record]});}
          catch(error){fail(res,400,error.code||"INVALID_WORKSPACE_DOCUMENT",error.message);return;}
          const saved=await cloudProjectRepository.saveWorkspaceDocument({ownerId:user.id,projectId,expectedRevision:expected,document});
          await cloudProjectRepository.recordAudit({ownerId:access.ownerId,projectId,eventType:"workspace.research_imported",subjectType:"project_workspace",subjectId:projectId,details:{sourceId,recordId,host:new URL(extracted.url).hostname,characters:extracted.text.length,revision:saved.revision}});
          send(res,201,{ok:true,revision:saved.revision,source,record,extracted:{contentType:extracted.contentType,characterCount:extracted.characterCount}},cors);return;
        }
        const projectId=researchImportMatch[1],access=getProjectAccess(db,user.id,projectId);
        if(!access){fail(res,404,"PROJECT_NOT_FOUND","Project not found.");return;}
        if(!canWriteProject(db,user.id,projectId)){fail(res,403,"EDITOR_REQUIRED","Owner or editor access is required to import research.");return;}
        const body=await readJson(req,16*1024);
        const current=db.prepare("SELECT revision,document_json FROM project_workspace_documents WHERE project_id=?").get(projectId);
        const expected=Number(body.revision);
        if(!Number.isInteger(expected)||expected!==(current?.revision||0)){fail(res,409,"REVISION_CONFLICT","Project knowledge changed since it was loaded. Refresh before importing.");return;}
        const extracted=await importResearchUrl(body.url);
        const timestamp=now(),sourceId=randomUUID(),recordId=randomUUID();
        const prior=parseJson(current?.document_json,{});
        const source={id:sourceId,title:extracted.title,url:extracted.url,sourceType:"Web article",author:extracted.author,publishedAt:extracted.publishedAt,accessedAt:extracted.fetchedAt,summary:"Imported "+extracted.characterCount+" source characters ("+extracted.contentType+").",rights:"Imported public webpage; verify copyright and licensing before reuse.",createdAt:timestamp};
        const record={id:recordId,title:extracted.title+" — extracted source text",content:extracted.text,tags:["imported-source","needs-review"],sourceIds:[sourceId],kind:"Source extract",status:"Needs verification",createdAt:timestamp,updatedAt:timestamp};
        let document;
        try{document=sanitizeCreativeWorkspaceDocument({...prior,researchSources:[...(prior.researchSources||[]),source],knowledgeRecords:[...(prior.knowledgeRecords||[]),record]});}
        catch(error){fail(res,400,error.code||"INVALID_WORKSPACE_DOCUMENT",error.message);return;}
        const nextRevision=expected+1;
        const changed=current
          ?db.prepare("UPDATE project_workspace_documents SET revision=?,document_json=?,updated_at=? WHERE project_id=? AND revision=?").run(nextRevision,json(document),timestamp,projectId,expected)
          :db.prepare("INSERT OR IGNORE INTO project_workspace_documents(project_id,revision,document_json,updated_at) VALUES(?,?,?,?)").run(projectId,nextRevision,json(document),timestamp);
        if(changed.changes!==1){fail(res,409,"REVISION_CONFLICT","Project knowledge changed while importing. Refresh and retry.");return;}
        audit(db,user.id,"workspace.research_imported","project_workspace",projectId,{sourceId,recordId,host:new URL(extracted.url).hostname,characters:extracted.text.length},projectId);
        send(res,201,{ok:true,revision:nextRevision,source,record,extracted:{contentType:extracted.contentType,characterCount:extracted.characterCount}},cors);return;
      }

      const workspaceMatch=path.match(new RegExp("^/api/projects/([0-9a-f-]+)/workspace$","i"));
      if(workspaceMatch){
        if(cloudProjectRepository){
          const projectId=workspaceMatch[1],access=await cloudProjectRepository.getAccess({ownerId:user.id,projectId});
          if(!access){fail(res,404,"PROJECT_NOT_FOUND","Project not found.");return;}
          if(req.method==="GET"){
            const row=await cloudProjectRepository.getWorkspaceDocument({ownerId:user.id,projectId});
            send(res,200,{document:row.document,revision:row.revision,updatedAt:row.updatedAt,persistence:"supabase-postgres"},cors);return;
          }
          if(req.method==="PUT"){
            if(!["owner","editor"].includes(access.accessRole)){fail(res,403,"EDITOR_REQUIRED","Owner or editor access is required to save creative workspace data.");return;}
            const body=await readJson(req,3*1024*1024),current=await cloudProjectRepository.getWorkspaceDocument({ownerId:user.id,projectId});
            const expected=Number(body.revision);
            if(!Number.isInteger(expected)||expected!==current.revision){fail(res,409,"REVISION_CONFLICT","Creative workspace changed since it was loaded. Refresh before saving again.");return;}
            let document;
            try{document=sanitizeCreativeWorkspaceDocument({...current.document,...(body.document||{})});}
            catch(error){fail(res,400,error.code||"INVALID_WORKSPACE_DOCUMENT",error.message);return;}
            const saved=await cloudProjectRepository.saveWorkspaceDocument({ownerId:user.id,projectId,expectedRevision:expected,document});
            await cloudProjectRepository.recordAudit({ownerId:access.ownerId,projectId,eventType:"workspace.document_saved",subjectType:"project_workspace",subjectId:projectId,details:{revision:saved.revision}});
            send(res,200,{ok:true,revision:saved.revision,updatedAt:saved.updatedAt,persistence:"supabase-postgres"},cors);return;
          }
        }
        const projectId=workspaceMatch[1],access=getProjectAccess(db,user.id,projectId);
        if(!access){fail(res,404,"PROJECT_NOT_FOUND","Project not found.");return;}
        if(req.method==="GET"){
          const row=db.prepare("SELECT revision,document_json,updated_at FROM project_workspace_documents WHERE project_id=?").get(projectId);
          send(res,200,{document:row?parseJson(row.document_json,{}):{},revision:row?.revision||0,updatedAt:row?.updated_at||null},cors);return;
        }
        if(req.method==="PUT"){
          if(!canWriteProject(db,user.id,projectId)){fail(res,403,"EDITOR_REQUIRED","Owner or editor access is required to save creative workspace data.");return;}
          const body=await readJson(req,3*1024*1024);
          let document;
          const prior=db.prepare("SELECT document_json FROM project_workspace_documents WHERE project_id=?").get(projectId);
          try{document=sanitizeCreativeWorkspaceDocument({...parseJson(prior?.document_json,{}),...(body.document||{})});}catch(error){fail(res,400,error.code||"INVALID_WORKSPACE_DOCUMENT",error.message);return;}
          const current=db.prepare("SELECT revision FROM project_workspace_documents WHERE project_id=?").get(projectId);
          const expected=Number(body.revision);
          if(!Number.isInteger(expected)||expected!==(current?.revision||0)){fail(res,409,"REVISION_CONFLICT","Creative workspace changed since it was loaded. Refresh before saving again.");return;}
          const nextRevision=expected+1;
          const changed=current
            ?db.prepare("UPDATE project_workspace_documents SET revision=?,document_json=?,updated_at=? WHERE project_id=? AND revision=?").run(nextRevision,json(document),now(),projectId,expected)
            :db.prepare("INSERT OR IGNORE INTO project_workspace_documents(project_id,revision,document_json,updated_at) VALUES(?,?,?,?)").run(projectId,nextRevision,json(document),now());
          if(changed.changes!==1){fail(res,409,"REVISION_CONFLICT","Creative workspace changed while saving. Refresh and retry.");return;}
          audit(db,user.id,"workspace.document_saved","project_workspace",projectId,{revision:nextRevision},projectId);
          send(res,200,{ok:true,revision:nextRevision,updatedAt:now()},cors);return;
        }
      }

      if(path==="/api/assets"&&req.method==="GET"){
        const projectId=url.searchParams.get("projectId");
        const rows=projectId&&!getProjectAccess(db,user.id,projectId)?[]:db.prepare("SELECT id,project_id,original_name,media_type,byte_size,sha256,derivative_of,metadata_json,created_at FROM assets WHERE deleted_at IS NULL AND ((project_id IS NULL AND owner_id=?) OR project_id IN (SELECT id FROM projects WHERE owner_id=?) OR project_id IN (SELECT project_id FROM project_members WHERE member_id=?)) AND (? IS NULL OR project_id=?) ORDER BY created_at DESC").all(user.id,user.id,user.id,projectId,projectId);
        send(res,200,{assets:rows.map(x=>({id:x.id,projectId:x.project_id,name:x.original_name,mediaType:x.media_type,size:x.byte_size,sha256:x.sha256,derivativeOf:x.derivative_of,metadata:parseJson(x.metadata_json),createdAt:x.created_at}))},cors);return;
      }
      if(path==="/api/assets"&&req.method==="POST"){
        const result=await storeUpload(req,user,req.headers["x-project-id"]||null);send(res,201,{asset:result},cors);return;
      }
      const evidenceMatch=path.match(/^\/api\/assets\/([0-9a-f-]+)\/evidence(?:\/([0-9a-f-]+)\/(review|events))?$/i);
      if(evidenceMatch){
        const evidenceAsset=getAccessibleAsset(db,user.id,evidenceMatch[1],req.method==="POST"&&!evidenceMatch[2]);
        if(!evidenceAsset){fail(res,404,"ASSET_NOT_FOUND","Asset not found.");return;}
        if(!evidenceMatch[2]&&req.method==="GET"){
          send(res,200,{assetId:evidenceAsset.id,records:listEvidenceRecords(db,{sourceAssetId:evidenceAsset.id}),notice:"Evidence review status does not independently prove the underlying claim."},cors);return;
        }
        if(!evidenceMatch[2]&&req.method==="POST"){
          if(!evidencePersistenceGuard(res,cors))return;
          if(evidenceAsset.project_id&&!canWriteProject(db,user.id,evidenceAsset.project_id)){fail(res,403,"EVIDENCE_WRITE_FORBIDDEN","Editor access is required to submit evidence.");return;}
          const body=await readJson(req);
          if(body.status!==undefined){fail(res,400,"EVIDENCE_STATUS_SERVER_MANAGED","Evidence submissions always begin in submitted status and must be reviewed separately.");return;}
          if(!evidenceTargetExists(evidenceAsset,body.targetType,body.targetId)){fail(res,404,"EVIDENCE_TARGET_NOT_FOUND","Evidence target is not available in the same project.");return;}
          if(!await verifyEvidenceSourceAsset(evidenceAsset)){fail(res,409,"EVIDENCE_SOURCE_INTEGRITY_FAILED","The stored source asset no longer matches its recorded size and SHA-256.");return;}
          const record=createEvidenceRecord(db,{ownerId:user.id,projectId:evidenceAsset.project_id,sourceAsset:{id:evidenceAsset.id,sha256:evidenceAsset.sha256},targetType:body.targetType,targetId:body.targetId,kind:body.kind,claim:body.claim,method:body.method,sourceRef:body.sourceRef,observedAt:body.observedAt,note:body.note});
          audit(db,user.id,"evidence.submitted","evidence",record.id,{sourceAssetId:evidenceAsset.id,target:record.target,kind:record.kind},evidenceAsset.project_id);
          send(res,201,{record,events:listEvidenceEvents(db,record.id)},cors);return;
        }
        const recordRow=db.prepare("SELECT id,source_asset_id,project_id,status FROM evidence_records WHERE id=? AND source_asset_id=?").get(evidenceMatch[2],evidenceAsset.id);
        if(!recordRow){fail(res,404,"EVIDENCE_NOT_FOUND","Evidence record not found.");return;}
        if(evidenceMatch[3]==="events"&&req.method==="GET"){
          const access=recordRow.project_id?getProjectAccess(db,user.id,recordRow.project_id):null;
          if(recordRow.project_id&&!access||!recordRow.project_id&&evidenceAsset.owner_id!==user.id){fail(res,404,"EVIDENCE_NOT_FOUND","Evidence record not found.");return;}
          send(res,200,{evidenceId:recordRow.id,events:listEvidenceEvents(db,recordRow.id)},cors);return;
        }
        if(evidenceMatch[3]==="review"&&req.method==="POST"){
          if(!evidencePersistenceGuard(res,cors))return;
          const access=recordRow.project_id?getProjectAccess(db,user.id,recordRow.project_id):null;
          const allowed=recordRow.project_id?Boolean(access&&["owner","editor","reviewer"].includes(access.access_role)):evidenceAsset.owner_id===user.id;
          if(!allowed){fail(res,403,"EVIDENCE_REVIEW_FORBIDDEN","Project reviewer, editor or owner access is required to review evidence.");return;}
          if(["verified","rejected"].includes(recordRow.status)){fail(res,409,"EVIDENCE_ALREADY_REVIEWED","This evidence record already has a final reviewer decision.");return;}
          const body=await readJson(req);
          if(typeof body.reviewNote!=="string"||body.reviewNote.trim().length<8){fail(res,400,"EVIDENCE_REVIEW_REASON_REQUIRED","Provide a review reason of at least eight characters for every evidence decision.");return;}
          if(!await verifyEvidenceSourceAsset(evidenceAsset)){fail(res,409,"EVIDENCE_SOURCE_INTEGRITY_FAILED","Evidence cannot be reviewed until the source asset matches its recorded checksum.");return;}
          const record=reviewEvidenceRecord(db,{evidenceId:recordRow.id,reviewerId:user.id,status:body.status,reviewNote:body.reviewNote});
          if(!record){fail(res,404,"EVIDENCE_NOT_FOUND","Evidence record not found.");return;}
          audit(db,user.id,"evidence.reviewed","evidence",record.id,{status:record.status,sourceAssetId:evidenceAsset.id},evidenceAsset.project_id);
          send(res,200,{record,events:listEvidenceEvents(db,record.id)},cors);return;
        }
        fail(res,405,"METHOD_NOT_ALLOWED","Method not allowed for this evidence resource.");return;
      }
      if(path==="/api/evidence"&&req.method==="GET"){
        const projectId=url.searchParams.get("projectId")||"";
        if(!getProjectAccess(db,user.id,projectId)){fail(res,404,"PROJECT_NOT_FOUND","Project not found.");return;}
        send(res,200,{projectId,records:listEvidenceRecords(db,{projectId})},cors);return;
      }
      const creativeArtifactRevisionMatch=path.match(/^\/api\/projects\/([0-9a-f-]+)\/creative-artifacts\/([0-9a-f-]+)\/revisions$/i);
      if(creativeArtifactRevisionMatch&&req.method==="POST"){
        const projectId=creativeArtifactRevisionMatch[1],artifactId=creativeArtifactRevisionMatch[2];
        if(!cloudProjectsPostgresEnabled){
          if(!getProjectAccess(db,user.id,projectId)){fail(res,404,"PROJECT_NOT_FOUND","Project not found.");return;}
          if(!canWriteProject(db,user.id,projectId)){fail(res,403,"EDITOR_REQUIRED","Owner or editor access is required to save a storyboard revision.");return;}
        }
        try{
          const projectContext=await ensureCreativeArtifactWriter(projectId,user.id);
          await ensureCreativeArtifactBackfill(projectId,user.id,projectContext);
          const body=await readJson(req,1024*1024);
          const localProject=projectContext;
          const artifact=creativeArtifactsPostgres
            ?await creativeArtifactsPostgres.appendRevision({projectId,ownerId:localProject?.owner_id,projectName:localProject?.name,projectDescription:localProject?.description,artifactId,createdBy:user.id,content:body.content})
            :appendCreativeProjectArtifactRevision(db,{projectId,artifactId,createdBy:user.id,content:body.content});
          await recordCreativeArtifactAudit({actorId:user.id,projectId,projectContext,eventType:"creative.storyboard.revision_saved",subjectType:"storyboard",subjectId:artifact.id,details:{revision:artifact.revision,parentArtifactId:artifactId,inputHash:artifact.inputHash,contentHash:artifact.contentHash}});
          send(res,artifact.unchanged?200:201,{artifact,unchanged:artifact.unchanged===true,persistence:creativeArtifactPersistence()},cors);return;
        }catch(error){
          const code=error.code||"CREATIVE_ARTIFACT_REVISION_FAILED";
          const status=code==="CREATIVE_ARTIFACT_NOT_FOUND"||code==="CREATIVE_ARTIFACT_PROJECT_NOT_FOUND"?404:
            code==="CREATIVE_ARTIFACT_REVISION_INVALID"||code==="CREATIVE_ARTIFACT_INVALID"||code==="CREATIVE_ARTIFACT_INPUT_HASH_INVALID"?400:
            code==="CREATIVE_ARTIFACT_TOO_LARGE"?413:
            ["CREATIVE_ARTIFACT_TYPE_INVALID","CREATIVE_ARTIFACT_PROJECT_SCOPE_MISMATCH","CREATIVE_ARTIFACT_IMPORT_CONFLICT"].includes(code)?409:
            code==="CREATIVE_ARTIFACT_IMPORT_INVALID"?400:
            code==="CREATIVE_ARTIFACT_EDITOR_REQUIRED"?403:
            code.startsWith("CREATIVE_ARTIFACT_DATABASE")||code==="CREATIVE_ARTIFACT_PERSISTENCE_FAILED"||code==="CREATIVE_ARTIFACT_POSTGRES_REQUIRED"?503:500;
          fail(res,status,code,error.message||"Storyboard revision could not be saved.");return;
        }
      }
      const creativeArtifactMatch=path.match(/^\/api\/projects\/([0-9a-f-]+)\/creative-artifacts(?:\/([0-9a-f-]+))?$/i);
      if(creativeArtifactMatch){
        const projectId=creativeArtifactMatch[1],artifactId=creativeArtifactMatch[2]||null;
        if(!cloudProjectsPostgresEnabled&&!getProjectAccess(db,user.id,projectId)){fail(res,404,"PROJECT_NOT_FOUND","Project not found.");return;}
        if(req.method==="GET"){
          let projectContext=null;
          try{
            projectContext=await resolveCreativeArtifactProject(projectId,user.id);
            await ensureCreativeArtifactBackfill(projectId,user.id,projectContext);
          }catch(error){
            const code=error.code||"CREATIVE_ARTIFACT_IMPORT_FAILED";
            fail(res,code==="CREATIVE_ARTIFACT_PROJECT_NOT_FOUND"?404:["CREATIVE_ARTIFACT_IMPORT_CONFLICT","CREATIVE_ARTIFACT_PROJECT_SCOPE_MISMATCH"].includes(code)?409:code==="CREATIVE_ARTIFACT_IMPORT_INVALID"?400:503,code,error.message||"Creative artifact cloud backfill failed.");return;
          }
          if(artifactId){
            const artifact=creativeArtifactsPostgres?await creativeArtifactsPostgres.get({projectId,artifactId}):getCreativeProjectArtifact(db,{projectId,artifactId});
            if(!artifact){fail(res,404,"CREATIVE_ARTIFACT_NOT_FOUND","Creative project artifact not found.");return;}
            send(res,200,{artifact,persistence:creativeArtifactPersistence()},cors);return;
          }
          const type=url.searchParams.get("type")||null;
          const limit=Number(url.searchParams.get("limit")||20);
          try{const artifacts=creativeArtifactsPostgres?await creativeArtifactsPostgres.list({projectId,type,limit}):listCreativeProjectArtifacts(db,{projectId,type,limit});send(res,200,{projectId,artifacts,persistence:creativeArtifactPersistence()},cors);return;}
          catch(error){const code=error.code||"CREATIVE_ARTIFACT_QUERY_INVALID";fail(res,code==="CREATIVE_ARTIFACT_TYPE_INVALID"||code==="CREATIVE_ARTIFACT_QUERY_INVALID"?400:503,code,error.message);return;}
        }
        fail(res,405,"METHOD_NOT_ALLOWED","Creative project artifacts are read-only version records.");return;
      }
      const graphSnapshotMatch=path.match(/^\/api\/projects\/([0-9a-f-]+)\/creative-graph\/snapshots$/i);
      if(graphSnapshotMatch){
        const projectId=graphSnapshotMatch[1],access=getProjectAccess(db,user.id,projectId);
        if(!access){fail(res,404,"PROJECT_NOT_FOUND","Project not found.");return;}
        if(req.method==="GET"){send(res,200,{snapshot:getLatestCreativeGraphSnapshot(db,projectId)},cors);return;}
        if(req.method==="POST"){
          if(!evidencePersistenceGuard(res,cors))return;
          if(!["owner","editor"].includes(access.access_role)){fail(res,403,"CREATIVE_GRAPH_WRITE_FORBIDDEN","Editor access is required to save a creative graph review baseline.");return;}
          const body=await readJson(req),snapshot=saveCreativeGraphSnapshot(db,{projectId,ownerId:user.id,graph:body.graph});
          audit(db,user.id,"creative_graph.snapshot_saved","creative_graph",snapshot.id,{revision:snapshot.revision,graphHash:snapshot.graphHash},projectId);
          send(res,201,{snapshot},cors);return;
        }
        fail(res,405,"METHOD_NOT_ALLOWED","Method not allowed for this creative graph snapshot.");return;
      }
      const assetMatch=path.match(/^\/api\/assets\/([0-9a-f-]+)(?:\/(file|provenance|c2pa|waveform))?$/i);
      if(assetMatch){
        const asset=getAccessibleAsset(db,user.id,assetMatch[1],req.method==="DELETE");if(!asset){fail(res,404,"ASSET_NOT_FOUND","Asset not found.");return;}
        if(assetMatch[2]==="waveform"&&req.method==="GET"){
          if(!asset.media_type.startsWith("audio/")){fail(res,415,"WAVEFORM_UNSUPPORTED_MEDIA","Waveforms are available only for audio assets.");return;}
          try{
            const waveformPath=await waveformCache.get(asset),waveformStat=await stat(waveformPath);
            res.writeHead(200,{"content-type":"image/png","content-length":waveformStat.size,"cache-control":"private, max-age=31536000, immutable","vary":"cookie",...SECURITY_HEADERS,...cors});
            createReadStream(waveformPath).pipe(res);return;
          }catch(error){
            const code=error.code||"WAVEFORM_FAILED";
            const status=code==="WAVEFORM_SOURCE_MISSING"?404:code==="WAVEFORM_SIZE_LIMIT"||code==="WAVEFORM_DURATION_LIMIT"?413:code==="WAVEFORM_UNSUPPORTED_MEDIA"?415:code==="WAVEFORM_TOOL_UNAVAILABLE"?503:422;
            fail(res,status,code,String(error.message||"Waveform generation failed.").slice(0,300));return;
          }
        }
        if(assetMatch[2]==="provenance"&&req.method==="GET"){
          const metadata=parseJson(asset.metadata_json,{}),provenance=metadata.provenance||null;
          const verification=verifyAssetProvenanceRecord(provenance,{id:asset.id,sha256:asset.sha256,mediaType:asset.media_type,size:Number(asset.byte_size)});
          send(res,200,{assetId:asset.id,provenance,verification,notice:"Internal integrity verification is not a C2PA signature, identity proof, rights clearance or factual verification."},cors);return;
        }
        if(assetMatch[2]==="c2pa"&&req.method==="GET"){
           const file=resolve(MEDIA_ROOT,asset.storage_path),mediaPrefix=MEDIA_ROOT.endsWith(sep)?MEDIA_ROOT:MEDIA_ROOT+sep;
           if(!file.startsWith(mediaPrefix)){fail(res,404,"ASSET_NOT_FOUND","Asset not found.");return;}
           const verification=await verifyC2paAsset({filePath:file,mediaType:asset.media_type,expectedSha256:asset.sha256,expectedSize:Number(asset.byte_size)});
           send(res,200,{assetId:asset.id,verification,notice:"C2PA validity and signer trust are separate from application provenance, identity, rights clearance and factual accuracy."},cors);return;
         }
         if(assetMatch[2]==="file"&&req.method==="GET"){
          const file=resolve(MEDIA_ROOT,asset.storage_path),mediaPrefix=MEDIA_ROOT.endsWith(sep)?MEDIA_ROOT:MEDIA_ROOT+sep;
          if(!file.startsWith(mediaPrefix)||!existsSync(file)||!statSync(file).isFile()){fail(res,404,"ASSET_NOT_FOUND","Asset not found.");return;}
          res.once("finish",()=>{
            if(res.statusCode!==200)return;
            audit(db,user.id,"asset.downloaded","asset",asset.id,{mediaType:asset.media_type,size:Number(asset.byte_size),sha256:asset.sha256},asset.project_id);
            controlRemediationApi.recordEvidenceDownload({ownerId:user.id,assetId:asset.id});
          });
          res.writeHead(200,{"content-type":asset.media_type,"content-length":asset.byte_size,"content-disposition":`inline; filename="${safeName(asset.original_name)}"`,"cache-control":"private, no-store",...SECURITY_HEADERS,...cors});
          createReadStream(file).pipe(res);return;
        }
        if(req.method==="DELETE"){
          const changed=db.prepare("UPDATE assets SET deleted_at=? WHERE id=? AND deleted_at IS NULL").run(now(),asset.id);
          if(changed.changes!==1){fail(res,404,"ASSET_NOT_FOUND","Asset not found.");return;}
          audit(db,user.id,"asset.archived","asset",asset.id,{},asset.project_id);send(res,200,{ok:true},cors);return;
        }
      }

      if(path==="/api/workflows"&&req.method==="GET"){
        if(cloudWorkflowRepository){
          const projects=await cloudProjectRepository.list({ownerId:user.id,limit:100});
          const rows=await cloudWorkflowRepository.list({actorId:user.id,projectIds:projects.map(project=>project.id)});
          send(res,200,{workflows:rows.map(x=>({id:x.id,projectId:x.project_id,name:x.name,revision:x.revision,
            graph:x.graph,graphHash:x.graph_hash,createdAt:x.created_at,updatedAt:x.updated_at,backend:"supabase-postgres"}))},cors);return;
        }
        const rows=db.prepare("SELECT id,project_id,name,revision,graph_json,graph_hash,created_at,updated_at FROM workflows WHERE (project_id IS NULL AND owner_id=?) OR project_id IN (SELECT id FROM projects WHERE owner_id=?) OR project_id IN (SELECT project_id FROM project_members WHERE member_id=?) ORDER BY updated_at DESC").all(user.id,user.id,user.id);
        send(res,200,{workflows:rows.map(x=>({id:x.id,projectId:x.project_id,name:x.name,revision:x.revision,graph:parseJson(x.graph_json),graphHash:x.graph_hash,createdAt:x.created_at,updatedAt:x.updated_at}))},cors);return;
      }
      if(path==="/api/workflows"&&req.method==="POST"){
        const body=await readJson(req);const name=String(body.name||"Untitled workflow").trim().slice(0,160);const graph=body.graph;
        if(!graph||!Array.isArray(graph.nodes)||!Array.isArray(graph.edges)){fail(res,400,"INVALID_WORKFLOW","A workflow graph with nodes and edges is required.");return;}
        const validation=validateWorkflowGraph(graph);
        if(!validation.valid){send(res,422,{error:{code:"WORKFLOW_INVALID",message:"Workflow graph failed validation.",issues:validation.issues}},cors);return;}
        if(body.projectId&&!cloudWorkflowRepository&&!canWriteProject(db,user.id,body.projectId)){fail(res,404,"PROJECT_NOT_FOUND","Project not found or editor access required.");return;}
        const id=randomUUID(),projectId=body.projectId||null,persistedGraph={...graph,id,projectId:projectId||""},graphJson=json(persistedGraph),graphHash=hash(graphJson);
        if(cloudWorkflowRepository){
          const saved=await cloudWorkflowRepository.create({actorId:user.id,workflowId:id,ownerId:user.id,projectId,name,graph:persistedGraph,graphHash});
          send(res,201,{workflow:{id:saved.id,projectId:saved.project_id,name:saved.name,revision:saved.revision,
            graphHash:saved.graph_hash,graph:saved.graph,createdAt:saved.created_at,updatedAt:saved.updated_at,backend:"supabase-postgres"}},cors);return;
        }
        db.prepare("INSERT INTO workflows(id,owner_id,project_id,name,graph_json,graph_hash) VALUES(?,?,?,?,?,?)").run(id,user.id,projectId,name,graphJson,graphHash);
        audit(db,user.id,"workflow.created","workflow",id,{graphHash},projectId);send(res,201,{workflow:{id,projectId,name,revision:1,graphHash,graph:persistedGraph}},cors);return;
      }

      if(path==="/api/timelines"&&req.method==="GET"){
        const projectId=url.searchParams.get("projectId")||null,includeGraphData=Boolean(projectId&&url.searchParams.get("includeGraphData")==="true");
        if(projectId&&!getProjectAccess(db,user.id,projectId)){fail(res,404,"PROJECT_NOT_FOUND","Project not found.");return;}
        const rows=db.prepare("SELECT id,project_id,name,revision,created_at,updated_at,timeline_json FROM timelines WHERE archived_at IS NULL AND ((project_id IS NULL AND owner_id=?) OR project_id IN (SELECT id FROM projects WHERE owner_id=?) OR project_id IN (SELECT project_id FROM project_members WHERE member_id=?)) AND (? IS NULL OR project_id=?) ORDER BY updated_at DESC LIMIT ?").all(user.id,user.id,user.id,projectId,projectId,includeGraphData?25:500);
        const timelines=rows.map(x=>{
          const item={id:x.id,projectId:x.project_id,name:x.name,revision:x.revision,createdAt:x.created_at,updatedAt:x.updated_at};
          if(!includeGraphData)return item;
          const parsed=parseJson(x.timeline_json,{}),document=parsed&&typeof parsed==="object"?parsed:{};
          const markers=Array.isArray(document.markers)?document.markers.slice(0,200).map(marker=>({id:marker.id,name:marker.name,note:marker.note})):[];
          const tracks=Array.isArray(document.tracks)?document.tracks.slice(0,20).map(track=>({clips:Array.isArray(track.clips)?track.clips.slice(0,100).map(clip=>({id:clip.id,assetId:clip.assetId,name:clip.name})):[]})):[];
          return {...item,graphData:{markers,tracks}};
        });
        send(res,200,{timelines},cors);return;
      }
      if(path==="/api/timelines"&&req.method==="POST"){
        const body=await readJson(req,4*1024*1024),timeline=body.timeline;
        const projectId=body.projectId||timeline?.projectId||null;
        if(projectId&&!canWriteProject(db,user.id,projectId)){fail(res,404,"PROJECT_NOT_FOUND","Project not found or editor access required.");return;}
        const validation=validateTimelineDocument(timeline,db,user.id);
        if(!validation.valid){send(res,422,{error:{code:"TIMELINE_INVALID",message:"Timeline failed validation.",issues:validation.issues}},cors);return;}
        const id=randomUUID(),name=String(body.name||timeline.name||"Untitled sequence").trim().slice(0,160);
        const saved={...timeline,id,projectId,name,revision:1};
        db.prepare("INSERT INTO timelines(id,owner_id,project_id,name,timeline_json,otio_json) VALUES(?,?,?,?,?,?)")
          .run(id,user.id,projectId,name,json(saved),body.otio?json(body.otio):null);
        audit(db,user.id,"timeline.created","timeline",id,{revision:1},projectId);
        send(res,201,{timeline:{id,projectId,name,revision:1,document:saved}},cors);return;
      }
      const timelineMatch=path.match(/^\/api\/timelines\/([0-9a-f-]+)(?:\/(otio))?$/i);
      if(timelineMatch){
        const record=db.prepare("SELECT * FROM timelines WHERE id=? AND archived_at IS NULL AND ((project_id IS NULL AND owner_id=?) OR project_id IN (SELECT id FROM projects WHERE owner_id=?) OR project_id IN (SELECT project_id FROM project_members WHERE member_id=?))").get(timelineMatch[1],user.id,user.id,user.id);
        if(!record){fail(res,404,"TIMELINE_NOT_FOUND","Timeline not found.");return;}
        if(timelineMatch[2]==="otio"&&req.method==="GET"){
          if(!record.otio_json){fail(res,404,"INTERCHANGE_NOT_AVAILABLE","No interchange export has been saved.");return;}
          send(res,200,{otio:parseJson(record.otio_json)},cors);return;
        }
        if(!timelineMatch[2]&&req.method==="GET"){
          send(res,200,{timeline:{id:record.id,projectId:record.project_id,name:record.name,revision:record.revision,document:parseJson(record.timeline_json),createdAt:record.created_at,updatedAt:record.updated_at}},cors);return;
        }
        if(!timelineMatch[2]&&req.method==="PUT"){
          if(record.project_id?!canWriteProject(db,user.id,record.project_id):record.owner_id!==user.id){fail(res,403,"EDITOR_REQUIRED","Editor access is required to edit this timeline.");return;}
          const body=await readJson(req,4*1024*1024);
          if(Number(body.revision)!==record.revision){fail(res,409,"REVISION_CONFLICT","Timeline changed since it was loaded. Refresh and retry.");return;}
          const timeline=body.timeline,validation=validateTimelineDocument(timeline,db,user.id);
          if(!validation.valid){send(res,422,{error:{code:"TIMELINE_INVALID",message:"Timeline failed validation.",issues:validation.issues}},cors);return;}
          const projectId=body.projectId??record.project_id;
          if(projectId&&!canWriteProject(db,user.id,projectId)){fail(res,404,"PROJECT_NOT_FOUND","Project not found or editor access required.");return;}
          const revision=record.revision+1,name=String(body.name||timeline.name||record.name).trim().slice(0,160);
          const saved={...timeline,id:record.id,projectId,name,revision};
          const changed=db.prepare("UPDATE timelines SET project_id=?,name=?,revision=?,timeline_json=?,otio_json=?,updated_at=? WHERE id=? AND revision=?")
            .run(projectId,name,revision,json(saved),body.otio?json(body.otio):record.otio_json,now(),record.id,record.revision);
          if(changed.changes!==1){fail(res,409,"REVISION_CONFLICT","Timeline changed while saving. Refresh and retry.");return;}
          audit(db,user.id,"timeline.updated","timeline",record.id,{revision},projectId);
          send(res,200,{ok:true,revision},cors);return;
        }
        if(!timelineMatch[2]&&req.method==="DELETE"){
          if(record.owner_id!==user.id){fail(res,403,"OWNER_REQUIRED","Only the timeline owner can archive it.");return;}
          db.prepare("UPDATE timelines SET archived_at=?,updated_at=? WHERE id=? AND owner_id=?").run(now(),now(),record.id,user.id);
          audit(db,user.id,"timeline.archived","timeline",record.id,{},record.project_id);
          send(res,200,{ok:true},cors);return;
        }
      }
      const workflowRunMatch=path.match(/^\/api\/workflows\/([0-9a-f-]+)\/run$/i);
      if(workflowRunMatch&&req.method==="POST"){
        if(process.env.NEON_WORKFLOW_EXECUTION_DISPATCH_ENABLED==="true"&&(!cloudWorkflowRepository||!cloudProjectRepository||!cloudProjectsPostgresEnabled)){
          fail(res,503,"DURABLE_WORKFLOW_PROJECT_CONTEXT_REQUIRED","Neon workflow execution requires the verified Supabase workflow-definition and project-membership repositories. No SQLite fallback was attempted.");return;
        }
        const workflow=cloudWorkflowRepository
          ?await cloudWorkflowRepository.get({actorId:user.id,workflowId:workflowRunMatch[1]})
          :db.prepare("SELECT * FROM workflows WHERE id=? AND ((project_id IS NULL AND owner_id=?) OR project_id IN (SELECT id FROM projects WHERE owner_id=?) OR project_id IN (SELECT project_id FROM project_members WHERE member_id=?))")
            .get(workflowRunMatch[1],user.id,user.id,user.id);
        if(!workflow){fail(res,404,"WORKFLOW_NOT_FOUND","Workflow not found.");return;}
        if(cloudWorkflowRepository){
          const access=workflow.project_id?await cloudProjectRepository.getAccess({ownerId:user.id,projectId:workflow.project_id}):{accessRole:workflow.owner_id===user.id?"owner":null};
          if(!["owner","editor"].includes(access?.accessRole||"")){fail(res,403,"EDITOR_REQUIRED","Editor access is required to run this workflow.");return;}
        }else if(workflow.project_id?!canWriteProject(db,user.id,workflow.project_id):workflow.owner_id!==user.id){
          fail(res,403,"EDITOR_REQUIRED","Editor access is required to run this workflow.");return;
        }
        if(cloudWorkflowRepository&&process.env.NEON_WORKFLOW_EXECUTION_DISPATCH_ENABLED!=="true"){
          fail(res,503,"NEON_WORKFLOW_EXECUTION_REQUIRED","This workflow definition is stored durably in Supabase, but execution remains disabled until Neon worker, executor and billing integration pass staging acceptance.");return;
        }
        const graph=parseJson(workflow.graph_json),validation=validateWorkflowGraph(graph);
        if(!validation.valid){send(res,422,{error:{code:"WORKFLOW_INVALID",message:"Workflow graph failed validation.",issues:validation.issues}},cors);return;}
        const body=await readJson(req),target=body.target||{kind:"all"},plan=planWorkflowTarget(graph,target);
        if(!plan.valid){send(res,422,{error:{code:"WORKFLOW_TARGET_INVALID",message:"Workflow run target failed validation.",issues:plan.issues}},cors);return;}
        for(const nodeId of plan.reusedNodeIds){
          const node=graph.nodes.find(item=>item.id===nodeId);
          for(const assetId of node?.lockedOutputIds||[]){
            if(!getAccessibleAsset(db,user.id,String(assetId),false)){fail(res,422,"LOCKED_OUTPUT_MISSING","A locked node references an output asset that is not accessible.");return;}
          }
        }
        const runId=randomUUID(),jobId=randomUUID();
        const snapshot={...graph,runPlan:{target:plan.target,includedNodeIds:plan.includedNodeIds,executionOrder:plan.executionOrder,runNodeIds:plan.runNodeIds,reusedNodeIds:plan.reusedNodeIds}};
        const snapshotJson=json(snapshot),snapshotHash=hash(stableJson(snapshot));
        if(process.env.NEON_WORKFLOW_EXECUTION_DISPATCH_ENABLED==="true"){
          if(!cloudWorkflowRepository){fail(res,503,"DURABLE_WORKFLOW_DEFINITIONS_REQUIRED","Neon workflow execution requires the verified Supabase workflow-definition repository. No SQLite definition was dispatched.");return;}
          const durable=neonStagingApprovalRuntime.dispatch?.workflowExecutions;
          if(!durable){fail(res,503,"NEON_WORKFLOW_DISPATCH_UNAVAILABLE","The durable workflow application boundary is not configured. No workflow was queued.");return;}
          const executionOrder=new Set(plan.executionOrder);
          const checkpointOrder=[...plan.executionOrder,...plan.includedNodeIds.filter(nodeId=>!executionOrder.has(nodeId))];
          const initialNodes=checkpointOrder.map(nodeId=>{
            const node=graph.nodes.find(item=>item.id===nodeId),reused=plan.reusedNodeIds.includes(nodeId);
            return {nodeId,status:reused?"skipped":"pending",...(reused?{output:{lockedOutputIds:node?.lockedOutputIds||[]}}:{})};
          });
          const result=await durable.create({runId,workflowId:workflow.id,actorId:user.id,projectId:workflow.project_id,
            revision:workflow.revision,snapshotHash,snapshot,nodes:initialNodes});
          send(res,result.status,result.body,cors);return;
        }
        db.prepare("INSERT INTO workflow_runs(id,workflow_id,owner_id,project_id,workflow_revision,snapshot_hash,snapshot_json,status,job_id) VALUES(?,?,?,?,?,?,?,'queued',?)")
          .run(runId,workflow.id,user.id,workflow.project_id,workflow.revision,snapshotHash,snapshotJson,jobId);
        for(const nodeId of plan.includedNodeIds){
          const node=graph.nodes.find(item=>item.id===nodeId),reused=plan.reusedNodeIds.includes(nodeId);
          db.prepare("INSERT INTO workflow_node_runs(id,run_id,node_id,status,output_json) VALUES(?,?,?,?,?)")
            .run(randomUUID(),runId,nodeId,reused?"skipped":"pending",reused?json({lockedOutputIds:node?.lockedOutputIds||[]}):null);
        }
        db.prepare("INSERT INTO jobs(id,owner_id,project_id,job_type,status,progress,input_json) VALUES(?,?,?,'workflow.execute','queued',0,?)")
          .run(jobId,user.id,workflow.project_id,json({runId}));
        addJobEvent(db,jobId,user.id,"job.queued",{jobType:"workflow.execute",runId});
        audit(db,user.id,"workflow.run_queued","workflow_run",runId,{workflowId:workflow.id,revision:workflow.revision,snapshotHash,target:plan.target,includedNodes:plan.includedNodeIds},workflow.project_id);
        send(res,202,{runId,jobId,status:"queued",snapshotHash,target:plan.target,executionOrder:plan.executionOrder,reusedNodeIds:plan.reusedNodeIds},cors);return;
      }
      const workflowRunsMatch=path.match(/^\/api\/workflows\/([0-9a-f-]+)\/runs$/i);
      if(workflowRunsMatch&&req.method==="GET"){
        if(process.env.NEON_WORKFLOW_EXECUTION_DISPATCH_ENABLED==="true"&&(!cloudWorkflowRepository||!cloudProjectRepository||!cloudProjectsPostgresEnabled)){
          fail(res,503,"DURABLE_WORKFLOW_PROJECT_CONTEXT_REQUIRED","Neon workflow history requires the verified Supabase workflow-definition and project-membership repositories. No SQLite fallback was attempted.");return;
        }
        const workflow=cloudWorkflowRepository
          ?await cloudWorkflowRepository.get({actorId:user.id,workflowId:workflowRunsMatch[1]})
          :db.prepare("SELECT * FROM workflows WHERE id=? AND ((project_id IS NULL AND owner_id=?) OR project_id IN (SELECT id FROM projects WHERE owner_id=?) OR project_id IN (SELECT project_id FROM project_members WHERE member_id=?))")
            .get(workflowRunsMatch[1],user.id,user.id,user.id);
        if(!workflow){fail(res,404,"WORKFLOW_NOT_FOUND","Workflow not found.");return;}
        if(process.env.NEON_WORKFLOW_EXECUTION_DISPATCH_ENABLED==="true"){
          const result=await listNeonWorkflowRuns({
            durable:neonStagingApprovalRuntime.dispatch?.workflowExecutions,
            workflowId:workflow.id,actorId:user.id,projectId:workflow.project_id
          });
          send(res,result.status,result.body,cors);return;
        }
        const runs=db.prepare("SELECT id,workflow_id,workflow_revision,snapshot_hash,status,job_id,error_json,created_at,updated_at,completed_at FROM workflow_runs WHERE workflow_id=? ORDER BY created_at DESC LIMIT 50").all(workflow.id);
        const responseRuns=runs.map(run=>({...run,error:parseJson(run.error_json,null)}));
        send(res,200,{runs:responseRuns},cors);return;
      }
      const workflowRunDetail=path.match(/^\/api\/workflow-runs\/([0-9a-f-]+)(?:\/(approve|cancel))?$/i);
      if(workflowRunDetail){
        if(process.env.NEON_WORKFLOW_EXECUTION_DISPATCH_ENABLED==="true"){
          if(!cloudProjectRepository||!cloudProjectsPostgresEnabled){
            fail(res,503,"DURABLE_WORKFLOW_PROJECT_CONTEXT_REQUIRED","Neon workflow history and approvals require the verified Supabase project-membership repository. No SQLite fallback was attempted.");return;
          }
          const durable=neonStagingApprovalRuntime.dispatch?.workflowExecutions;
          if(!durable){
            fail(res,503,"NEON_WORKFLOW_API_UNAVAILABLE","The durable Neon workflow application boundary is unavailable. No SQLite fallback was attempted.");return;
          }
          if(req.method==="GET"&&!workflowRunDetail[2]){
            const result=await getNeonWorkflowRun({durable,runId:workflowRunDetail[1],actorId:user.id});
            send(res,result.status,result.body,cors);return;
          }
          if(req.method==="POST"&&workflowRunDetail[2]==="approve"){
            if(!rateAllowed("neon-workflow-approve:"+user.id,20,60000)){fail(res,429,"RATE_LIMITED","Too many workflow approval requests. Try again shortly.");return;}
            const approvalBody=await readJson(req,32*1024);
            const approvalKey=String(req.headers["idempotency-key"]||approvalBody.idempotencyKey||hash("workflow-approval:"+workflowRunDetail[1]+":"+user.id));
            const result=await approveNeonWorkflowRun({durable,runId:workflowRunDetail[1],actorId:user.id,approvalKey});
            send(res,result.status,result.body,cors);return;
          }
          if(req.method==="POST"&&workflowRunDetail[2]==="cancel"){
            if(!rateAllowed("neon-workflow-cancel:"+user.id,30,60000)){fail(res,429,"RATE_LIMITED","Too many workflow cancellation requests. Try again shortly.");return;}
            const cancellationBody=await readJson(req,32*1024);
            const cancellationKey=String(req.headers["idempotency-key"]||cancellationBody.idempotencyKey||hash("workflow-cancel:"+workflowRunDetail[1]+":"+user.id));
            const result=await cancelNeonWorkflowRun({durable,runId:workflowRunDetail[1],actorId:user.id,cancellationKey});
            send(res,result.status,result.body,cors);return;
          }
          fail(res,405,"WORKFLOW_RUN_METHOD_NOT_ALLOWED","This durable workflow run endpoint does not support the requested method.");return;
        }
        if(req.method==="POST"&&workflowRunDetail[2]==="cancel"){
          fail(res,503,"NEON_WORKFLOW_EXECUTION_REQUIRED","Durable workflow cancellation is not enabled. No local SQLite fallback was attempted.");return;
        }
        const run=db.prepare("SELECT * FROM workflow_runs WHERE id=? AND ((project_id IS NULL AND owner_id=?) OR project_id IN (SELECT id FROM projects WHERE owner_id=?) OR project_id IN (SELECT project_id FROM project_members WHERE member_id=?))")
          .get(workflowRunDetail[1],user.id,user.id,user.id);
        if(!run){
          if(req.method==="GET"&&!workflowRunDetail[2]&&process.env.NEON_WORKFLOW_EXECUTION_DISPATCH_ENABLED==="true"){
            const durable=neonStagingApprovalRuntime.dispatch?.workflowExecutions;
            if(durable){
              const result=await durable.get({runId:workflowRunDetail[1],actorId:user.id});
              if(result.status===200){
                const execution=result.body,record=execution.run,snapshot=record.snapshot||{};
                send(res,200,{run:{id:record.id,workflowId:record.workflowId,revision:record.revision,status:record.status,
                  snapshotHash:record.snapshotHash,target:snapshot.runPlan?.target||{kind:"all"},
                  executionOrder:snapshot.runPlan?.executionOrder||[],error:record.error||null,
                  createdAt:record.createdAt,updatedAt:record.updatedAt,completedAt:record.completedAt},
                  nodes:execution.nodes.map(node=>({node_id:node.nodeId,node_index:node.nodeIndex,status:node.status,
                    attempt:node.attempt,input:node.input||{},output:node.output??null,error:node.error??null,
                    started_at:node.startedAt,completed_at:node.completedAt}))},cors);return;
              }
              if(result.status!==404){send(res,result.status,result.body,cors);return;}
            }
          }
          fail(res,404,"WORKFLOW_RUN_NOT_FOUND","Workflow run not found.");return;
        }
        const access=run.project_id?getProjectAccess(db,user.id,run.project_id):{access_role:run.owner_id===user.id?"owner":null};
        if(req.method==="GET"&&!workflowRunDetail[2]){
          const nodes=db.prepare("SELECT node_id,status,attempt,input_json,output_json,error_json,started_at,completed_at FROM workflow_node_runs WHERE run_id=? ORDER BY rowid").all(run.id);
          const snapshot=parseJson(run.snapshot_json);
          send(res,200,{run:{id:run.id,workflowId:run.workflow_id,revision:run.workflow_revision,status:run.status,snapshotHash:run.snapshot_hash,target:snapshot.runPlan?.target||{kind:"all"},executionOrder:snapshot.runPlan?.executionOrder||[],error:parseJson(run.error_json,null),createdAt:run.created_at,updatedAt:run.updated_at,completedAt:run.completed_at},nodes:nodes.map(node=>({...node,input:parseJson(node.input_json,{}),output:parseJson(node.output_json,null),error:parseJson(node.error_json,null)}))},cors);return;
        }
        if(req.method==="POST"&&workflowRunDetail[2]==="approve"){
          if(!["owner","editor","reviewer"].includes(access?.access_role||"")){fail(res,403,"REVIEWER_REQUIRED","Reviewer permission is required to approve this step.");return;}
          const durableApplication=process.env.NEON_WORKFLOW_EXECUTION_DISPATCH_ENABLED==="true"?neonStagingApprovalRuntime.dispatch?.workflowExecutions:null;
          const durableRepository=process.env.NEON_WORKFLOW_EXECUTION_DISPATCH_ENABLED==="true"?neonStagingApprovalRuntime.runtime?.workflowExecutions:null;
          if(durableApplication&&durableRepository){
            let durableExecution=null;
            try{durableExecution=await durableRepository.get({runId:run.id,ownerId:run.owner_id});}
            catch{fail(res,503,"NEON_WORKFLOW_READ_FAILED","The durable workflow state could not be verified. No approval was applied.");return;}
            if(durableExecution){
              const waitingNode=durableExecution.nodes.find(node=>node.status==="awaiting_approval");
              if(!waitingNode){fail(res,409,"APPROVAL_NODE_NOT_FOUND","The durable workflow has no pending approval checkpoint.");return;}
              const graph=durableExecution.run.snapshot||{};
              const node=graph.nodes?.find(item=>item.id===waitingNode.nodeId);
              if(node?.kind==="video.generate"){
                fail(res,503,"NEON_VIDEO_WORKFLOW_RESUME_NOT_READY","Durable video quote approval is not yet connected to the Neon workflow resume transaction. No legacy SQLite resume was attempted.");return;
              }
              const approvalBody=await readJson(req,32*1024);
              const approvalKey=String(req.headers["idempotency-key"]||approvalBody.idempotencyKey||hash("workflow-approval:"+run.id+":"+waitingNode.nodeId+":"+user.id));
              const result=await durableApplication.approve({runId:run.id,actorId:user.id,ownerId:run.owner_id,
                projectId:run.project_id,nodeId:waitingNode.nodeId,approvalKey});
              send(res,result.status,result.body,cors);return;
            }
          }
          if(run.status!=="awaiting_approval"){fail(res,409,"APPROVAL_NOT_PENDING","This workflow is not waiting for approval.");return;}
          const waiting=db.prepare("SELECT * FROM workflow_node_runs WHERE run_id=? AND status='awaiting_approval' ORDER BY rowid LIMIT 1").get(run.id);
          if(!waiting){fail(res,409,"APPROVAL_NODE_NOT_FOUND","No approval node is waiting.");return;}
          const graph=parseJson(run.snapshot_json),node=graph.nodes.find(item=>item.id===waiting.node_id),nodeInput=parseJson(waiting.input_json,{});
          const waitingOutput=parseJson(waiting.output_json,{});
          if(node?.kind==="video.generate"){
            if(access?.access_role!=="owner"||!run.project_id||!cloudTimelineApi){fail(res,403,"VIDEO_WORKFLOW_PROJECT_OWNER_REQUIRED","Only the project owner with an authenticated cloud workspace can approve this paid generation quote.");return;}
            const quote=waitingOutput.videoQuote;
            if(!quote||!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(String(quote.quoteId||""))||!/^[A-Za-z0-9._:-]{1,160}$/.test(String(quote.requestId||""))||!/^[a-f0-9]{64}$/.test(String(quote.requestHash||""))||
               !Number.isFinite(Number(quote.estimatedAmount))||Number(quote.estimatedAmount)<=0||
               !Number.isSafeInteger(Number(quote.estimatedCustomerCredits))||Number(quote.estimatedCustomerCredits)<=0||
               !quote.cloudNode||!quote.cloudValues){
              fail(res,409,"VIDEO_WORKFLOW_QUOTE_NOT_PENDING","This workflow has no valid pending cloud video quote. Refresh the workflow and request a new quote.");return;
            }
            const approvalBody=await readJson(req,32*1024);
            if(approvalBody.confirmed!==true){fail(res,403,"VIDEO_WORKFLOW_APPROVAL_CONFIRMATION_REQUIRED","Explicit confirmation of the exact cloud quote is required.");return;}
            const approvedMaxAmount=Number(approvalBody.approvedMaxAmount);
            if(!Number.isFinite(approvedMaxAmount)||approvedMaxAmount<Number(quote.estimatedAmount)||approvedMaxAmount>1000000||
               Math.abs(approvedMaxAmount*1000000-Math.round(approvedMaxAmount*1000000))>0.0001){
              fail(res,400,"VIDEO_WORKFLOW_APPROVED_AMOUNT_INVALID","Approved USD ceiling must be at least the quote and have at most six decimal places.");return;
            }
            const approval=await cloudTimelineApi.handle({method:"POST",path:"/api/cloud/workflows/video/approve",ownerId:user.id,body:{
              confirmed:true,projectId:run.project_id,quoteId:quote.quoteId,requestId:quote.requestId,
              node:quote.cloudNode,values:quote.cloudValues,approvedMaxAmount,
              approvalNote:String(approvalBody.approvalNote||"Approved by project owner in Video Studio").slice(0,1000)
            }});
            if(!approval||![200,202].includes(approval.status)){send(res,approval?.status||503,{error:approval?.body?.error||{code:"VIDEO_WORKFLOW_APPROVAL_FAILED",message:"The cloud quote could not be approved. No workflow job was queued."}},cors);return;}
            const cloudJobId=String(approval.body?.job?.id||"");
            if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(cloudJobId)){fail(res,502,"VIDEO_WORKFLOW_JOB_RECEIPT_INVALID","Cloud approval did not return a valid durable job receipt.");return;}
            const receipt={cloudJobId,quoteId:quote.quoteId,requestId:quote.requestId,requestHash:quote.requestHash,
              routedModel:quote.routedModel,estimatedProviderCredits:Number(quote.estimatedProviderCredits||quote.estimatedCredits),
              estimatedCustomerCredits:Number(quote.estimatedCustomerCredits),approvedMaxAmount,
              status:approval.body?.job?.status||"queued",approvedBy:user.id,approvedAt:now()};
            const enqueueApprovedRun=db.transaction(()=>{
              const claimed=db.prepare("UPDATE workflow_node_runs SET status='blocked',output_json=?,error_json=NULL,completed_at=NULL WHERE id=? AND status='awaiting_approval'").run(json(receipt),waiting.id);
              if(claimed.changes!==1)return null;
              const localJobId=randomUUID();
              db.prepare("UPDATE workflow_runs SET status='queued',job_id=?,updated_at=?,error_json=NULL,completed_at=NULL WHERE id=?").run(localJobId,now(),run.id);
              db.prepare("INSERT INTO jobs(id,owner_id,project_id,job_type,status,progress,input_json) VALUES(?,?,?,'workflow.execute','queued',0,?)").run(localJobId,run.owner_id,run.project_id,json({runId:run.id}));
              addJobEvent(db,localJobId,run.owner_id,"job.queued",{jobType:"workflow.execute",runId:run.id,approvedVideoQuoteId:quote.quoteId,cloudJobId});
              audit(db,user.id,"workflow.video_generation_approved","workflow_run",run.id,{nodeId:waiting.node_id,quoteId:quote.quoteId,cloudJobId,approvedMaxAmount},run.project_id);
              return localJobId;
            });
            const jobId=enqueueApprovedRun();
            if(!jobId){
              const current=db.prepare("SELECT status,output_json FROM workflow_node_runs WHERE id=?").get(waiting.id);
              const currentReceipt=parseJson(current?.output_json,{});
              if(currentReceipt.cloudJobId===cloudJobId){send(res,200,{runId:run.id,status:"queued",cloudJobId,idempotentReplay:true},cors);return;}
              fail(res,409,"VIDEO_WORKFLOW_APPROVAL_RACE","The workflow approval changed while the cloud job was being queued. Refresh the run before retrying.");return;
            }
            send(res,202,{runId:run.id,jobId,status:"queued",cloudJobId},cors);return;
          }
          const passthrough=nodeInput.media??nodeInput.asset??nodeInput.input??null;
          const output=Object.fromEntries((node?.outputs||[]).map(port=>[port.id,nodeInput[port.id]??passthrough]));
          output.approved=true;output.approvedBy=user.id;output.approvedAt=now();
          db.prepare("UPDATE workflow_node_runs SET status='completed',output_json=?,completed_at=? WHERE id=?").run(json(output),now(),waiting.id);
          const jobId=randomUUID();
          db.prepare("UPDATE workflow_runs SET status='queued',job_id=?,updated_at=?,error_json=NULL WHERE id=?").run(jobId,now(),run.id);
          db.prepare("INSERT INTO jobs(id,owner_id,project_id,job_type,status,progress,input_json) VALUES(?,?,?,'workflow.execute','queued',0,?)").run(jobId,run.owner_id,run.project_id,json({runId:run.id}));
          addJobEvent(db,jobId,run.owner_id,"job.queued",{jobType:"workflow.execute",runId:run.id,approvedNodeId:waiting.node_id});
          audit(db,user.id,"workflow.step_approved","workflow_run",run.id,{nodeId:waiting.node_id},run.project_id);
          send(res,202,{runId:run.id,jobId,status:"queued"},cors);return;
        }
      }
      const workflowMatch=path.match(/^\/api\/workflows\/([0-9a-f-]+)$/i);
      if(workflowMatch){
        const workflow=cloudWorkflowRepository
          ?await cloudWorkflowRepository.get({actorId:user.id,workflowId:workflowMatch[1]})
          :db.prepare("SELECT * FROM workflows WHERE id=? AND ((project_id IS NULL AND owner_id=?) OR project_id IN (SELECT id FROM projects WHERE owner_id=?) OR project_id IN (SELECT project_id FROM project_members WHERE member_id=?))").get(workflowMatch[1],user.id,user.id,user.id);
        if(!workflow){fail(res,404,"WORKFLOW_NOT_FOUND","Workflow not found.");return;}
        if(req.method==="GET"){
          send(res,200,{workflow:{id:workflow.id,projectId:workflow.project_id,name:workflow.name,revision:workflow.revision,
            graph:workflow.graph||parseJson(workflow.graph_json),graphHash:workflow.graph_hash,createdAt:workflow.created_at,
            updatedAt:workflow.updated_at,...(cloudWorkflowRepository?{backend:"supabase-postgres"}:{})}},cors);return;
        }
        if(req.method==="PUT"){
          if(!cloudWorkflowRepository&&(workflow.project_id?!canWriteProject(db,user.id,workflow.project_id):workflow.owner_id!==user.id)){fail(res,403,"EDITOR_REQUIRED","Editor access is required to change this workflow.");return;}
          const body=await readJson(req);
          if(Number(body.revision)!==workflow.revision){fail(res,409,"REVISION_CONFLICT","Workflow changed since it was loaded. Refresh and retry.");return;}
          if(!body.graph||!Array.isArray(body.graph.nodes)||!Array.isArray(body.graph.edges)){fail(res,400,"INVALID_WORKFLOW","A workflow graph with nodes and edges is required.");return;}
          const validation=validateWorkflowGraph(body.graph);
          if(!validation.valid){send(res,422,{error:{code:"WORKFLOW_INVALID",message:"Workflow graph failed validation.",issues:validation.issues}},cors);return;}
          const graphJson=json(body.graph),graphHash=hash(graphJson),name=String(body.name||workflow.name).trim().slice(0,160);
          if(cloudWorkflowRepository){
            const updated=await cloudWorkflowRepository.update({actorId:user.id,workflowId:workflow.id,expectedRevision:workflow.revision,name,graph:body.graph});
            send(res,200,{ok:true,revision:updated.revision,graphHash:updated.graph_hash,backend:"supabase-postgres"},cors);return;
          }
          const changed=db.prepare("UPDATE workflows SET name=?,graph_json=?,graph_hash=?,revision=revision+1,updated_at=? WHERE id=? AND revision=?")
            .run(name,graphJson,graphHash,now(),workflow.id,workflow.revision);
          if(changed.changes!==1){fail(res,409,"REVISION_CONFLICT","Workflow changed while saving. Refresh and retry.");return;}
          audit(db,user.id,"workflow.updated","workflow",workflow.id,{revision:workflow.revision+1,graphHash},workflow.project_id);
          send(res,200,{ok:true,revision:workflow.revision+1,graphHash},cors);return;
        }
      }
      if(path==="/api/jobs/media-batch"&&req.method==="POST"){
        const body=await readJson(req);
        const jobType=String(body.jobType||"");
        let normalized;
        try{
          normalized=normalizeMediaBatchRequest({
            ownerId:user.id,projectId:body.projectId??null,jobType,
            options:body.options??{},items:body.items,
            getAsset:assetId=>getAccessibleAsset(db,user.id,assetId,true),
            canWriteProject:(ownerId,projectId)=>canWriteProject(db,ownerId,projectId)
          });
        }catch(error){
          fail(res,Number(error.status)||400,String(error.code||"INVALID_MEDIA_BATCH"),String(error.message||"Media batch request is invalid."));return;
        }
        const idempotencyKey=String(req.headers["idempotency-key"]||body.idempotencyKey||"");
        if(!idempotencyKey||idempotencyKey.length>180){fail(res,400,"INVALID_IDEMPOTENCY_KEY","Media batches require an idempotency key no longer than 180 characters.");return;}
        const batchKeys=createBatchIdempotencyKeys(idempotencyKey,normalized.items.length);

        const existing=batchKeys.map(key=>db.prepare("SELECT * FROM jobs WHERE owner_id=? AND idempotency_key=?").get(user.id,key)||null);
        const replay=inspectMediaBatchReplay(existing,normalized.items,normalized.projectId,jobType);
        if(replay.exists){
          if(!replay.matches){fail(res,409,"IDEMPOTENCY_CONFLICT","This idempotency key was already used for a different or incomplete media batch.");return;}
          const jobs=existing.map(recordJob);
          send(res,200,{batchId:replay.batchId,status:"replayed",total:jobs.length,jobs,idempotentReplay:true},cors);return;
        }
        const batchId=randomUUID(),jobs=[];
        db.exec("BEGIN IMMEDIATE");
        try{
          const concurrent=batchKeys.map(key=>db.prepare("SELECT * FROM jobs WHERE owner_id=? AND idempotency_key=?").get(user.id,key)||null);
          const concurrentReplay=inspectMediaBatchReplay(concurrent,normalized.items,normalized.projectId,jobType);
          if(concurrentReplay.exists){
            if(!concurrentReplay.matches){db.exec("ROLLBACK");fail(res,409,"IDEMPOTENCY_CONFLICT","This idempotency key was concurrently used for a different or incomplete media batch.");return;}
            db.exec("COMMIT");
            const replayJobs=concurrent.map(recordJob);
            send(res,200,{batchId:concurrentReplay.batchId,status:"replayed",total:replayJobs.length,jobs:replayJobs,idempotentReplay:true},cors);return;
          }
          for(const [index,item] of normalized.items.entries()){
            const id=randomUUID();
            const input={sourceAssetId:item.sourceAssetId,...item.options,batchOperation:jobType,batchId,batchIndex:index,batchTotal:normalized.items.length};
            db.prepare("INSERT INTO jobs(id,owner_id,project_id,job_type,status,input_json,idempotency_key) VALUES(?,?,?,?,'queued',?,?)")
              .run(id,user.id,normalized.projectId,jobType,json(input),batchKeys[index]);
            addJobEvent(db,id,user.id,"job.queued",{jobType,batchId,batchIndex:index,batchTotal:normalized.items.length});
            jobs.push(recordJob(db.prepare("SELECT * FROM jobs WHERE id=?").get(id)));
          }
          audit(db,user.id,"media.batch_queued","batch",batchId,{total:jobs.length,jobType},normalized.projectId);
          db.exec("COMMIT");
        }catch(error){
          try{db.exec("ROLLBACK");}catch{}
          throw error;
        }
        send(res,202,{batchId,status:"queued",total:jobs.length,jobs},cors);return;
      }
      if(path==="/api/jobs/batch"&&req.method==="POST"){
        const body=await readJson(req);
        const items=body.items;
        if(!Array.isArray(items)||items.length<1||items.length>100){
          fail(res,400,"INVALID_BATCH","Batch must contain between 1 and 100 image assets.");return;
        }
        let projectId=body.projectId||null;
        if(projectId&&!canWriteProject(db,user.id,projectId)){
          fail(res,404,"PROJECT_NOT_FOUND","Project not found or editor access required.");return;
        }
        const normalized=[];
        const seenAssets=new Set();
        for(const [index,item] of items.entries()){
          if(!item||typeof item!=="object"||Array.isArray(item)){
            fail(res,400,"INVALID_BATCH_ITEM","Every batch item must be an object.");return;
          }
          const sourceAssetId=String(item.sourceAssetId||"");
          if(!sourceAssetId||seenAssets.has(sourceAssetId)){
            fail(res,400,"INVALID_BATCH_ITEM","Each batch item needs a unique sourceAssetId.");return;
          }
          seenAssets.add(sourceAssetId);
          const source=getAccessibleAsset(db,user.id,sourceAssetId,true);
          if(!source||!String(source.media_type||"").startsWith("image/")){
            fail(res,404,"SOURCE_ASSET_NOT_FOUND","Every source must be an accessible image.");return;
          }
          const sourceProjectId=source.project_id||null;
          if(index===0&&!body.projectId)projectId=sourceProjectId;
          if(sourceProjectId!==projectId){
            fail(res,400,"PROJECT_MISMATCH","All batch images must belong to the same selected project or private workspace.");return;
          }
          const model=String(item.model||body.model||"realesrgan-x4plus");
          try{
            aiUpscaleAdapter.plan({
              inputPath:"/tmp/executive-visuals-batch-input",
              outputPath:"/tmp/executive-visuals-batch-output",
              model,scale:item.scale??body.scale??4,tile:item.tile??body.tile??0,
              format:item.format||body.format||"png"
            });
          }catch(error){
            fail(res,400,error.code||"INVALID_MEDIA_OPTIONS",error.message);return;
          }
          normalized.push({
            sourceAssetId,model,scale:item.scale??body.scale??4,tile:item.tile??body.tile??0,
            format:item.format||body.format||"png",index
          });
        }
        const idempotencyKey=String(req.headers["idempotency-key"]||body.idempotencyKey||"");
        if(idempotencyKey.length>180){fail(res,400,"INVALID_IDEMPOTENCY_KEY","Batch idempotency keys must not exceed 180 characters.");return;}
        const batchKeys=createBatchIdempotencyKeys(idempotencyKey,normalized.length);
        if(batchKeys.length){
          const existing=batchKeys.map(key=>db.prepare("SELECT * FROM jobs WHERE owner_id=? AND idempotency_key=?").get(user.id,key)||null);
          const replay=inspectBatchReplay(existing,normalized,projectId);
          if(replay.exists){
            if(!replay.matches){fail(res,409,"IDEMPOTENCY_CONFLICT","This idempotency key was already used for a different or incomplete batch request.");return;}
            const replayJobs=existing.map(recordJob);
            send(res,200,{batchId:replay.batchId,status:"replayed",total:replayJobs.length,jobs:replayJobs,idempotentReplay:true},cors);return;
          }
        }
        const evidence=await loadUpscaleQualityEvidence();
        const models=[...new Set(normalized.map(item=>item.model))];
        for(const model of models){
          if(evidence.models[model]?.qualityVerified!==true){
            fail(res,409,"AI_UPSCALE_QUALITY_NOT_VERIFIED","Every selected model must pass its model-specific five-category human-reviewed benchmark before batch submission.");return;
          }
          const readiness=await aiUpscaleAdapter.probe(model);
          if(!readiness.available||!readiness.executionEnabled||!readiness.executionVerified){
            fail(res,409,"AI_UPSCALE_MODEL_NOT_READY","Every selected model must have installed weights, explicit worker enablement and a successful model-specific execution self-test.");return;
          }
        }
        const batchId=randomUUID();
        const jobs=[];
        db.exec("BEGIN IMMEDIATE");
        try{
          if(batchKeys.length){
            const existing=batchKeys.map(key=>db.prepare("SELECT * FROM jobs WHERE owner_id=? AND idempotency_key=?").get(user.id,key)||null);
            const replay=inspectBatchReplay(existing,normalized,projectId);
            if(replay.exists){
              if(!replay.matches){
                db.exec("ROLLBACK");
                fail(res,409,"IDEMPOTENCY_CONFLICT","This idempotency key was already used for a different or incomplete batch request.");return;
              }
              const replayJobs=existing.map(recordJob);
              db.exec("COMMIT");
              send(res,200,{batchId:replay.batchId,status:"replayed",total:replayJobs.length,jobs:replayJobs,idempotentReplay:true},cors);return;
            }
          }
          for(const item of normalized){
            const id=randomUUID();
            const input={sourceAssetId:item.sourceAssetId,model:item.model,scale:item.scale,tile:item.tile,format:item.format,batchId,batchIndex:item.index,batchTotal:normalized.length};
            db.prepare("INSERT INTO jobs(id,owner_id,project_id,job_type,status,input_json,idempotency_key) VALUES(?,?,?,'media.ai-upscale','queued',?,?)")
              .run(id,user.id,projectId,json(input),batchKeys[item.index]||null);
            addJobEvent(db,id,user.id,"job.queued",{jobType:"media.ai-upscale",batchId,batchIndex:item.index,batchTotal:normalized.length});
            jobs.push(recordJob(db.prepare("SELECT * FROM jobs WHERE id=?").get(id)));
          }
          audit(db,user.id,"upscale.batch_queued","batch",batchId,{total:jobs.length,models},projectId);
          db.exec("COMMIT");
        }catch(error){
          try{db.exec("ROLLBACK");}catch{}
          throw error;
        }
        send(res,202,{batchId,status:"queued",total:jobs.length,jobs},cors);return;
      }
      if(path==="/api/jobs"&&req.method==="GET"){
        const rows=db.prepare("SELECT * FROM jobs WHERE (project_id IS NULL AND owner_id=?) OR project_id IN (SELECT id FROM projects WHERE owner_id=?) OR project_id IN (SELECT project_id FROM project_members WHERE member_id=?) ORDER BY created_at DESC LIMIT 100").all(user.id,user.id,user.id);
        send(res,200,{jobs:rows.map(recordJob)},cors);return;
      }
      if(path==="/api/jobs"&&req.method==="POST"){
        const body=await readJson(req);const type=String(body.jobType||"");
        if(!MEDIA_JOBS.has(type)){fail(res,409,"ENGINE_UNAVAILABLE","This capability has no connected execution adapter yet. No paid request was sent.");return;}
        if(type==="media.video-ai-upscale"){
          if(process.env.AI_VIDEO_UPSCALE_ENABLED!=="true"){
            fail(res,409,"VIDEO_AI_UPSCALE_DISABLED","Video AI upscaling is disabled until the cloud worker is explicitly configured and verified.");return;
          }
          if(process.env.AI_VIDEO_UPSCALE_WORKER_SELF_TEST_PASSED!=="true"){
            fail(res,409,"VIDEO_AI_UPSCALE_WORKER_NOT_VERIFIED","A worker-side video inference self-test must be completed before video enhancement jobs can be queued.");return;
          }
        }
        if(type==="media.ai-upscale"){
          const model=String(body.model||"realesrgan-x4plus");
          const evidence=await loadUpscaleQualityEvidence();
          if(evidence.models[model]?.qualityVerified!==true){fail(res,409,"AI_UPSCALE_QUALITY_NOT_VERIFIED","The selected model is not enabled. Complete its model-specific five-category human-reviewed benchmark before submitting an upscale job.");return;}
          const readiness=await aiUpscaleAdapter.probe(model);
          if(!readiness.available||!readiness.executionEnabled||!readiness.executionVerified){fail(res,409,"AI_UPSCALE_MODEL_NOT_READY","The selected model must have installed weights, explicit worker enablement and a successful model-specific execution self-test.");return;}
        }
        if(type==="media.video-ai-upscale"){
          const source=getAccessibleAsset(db,user.id,String(body.sourceAssetId||""),true);
          if(!source||!source.media_type.startsWith("video/")){fail(res,415,"UNSUPPORTED_MEDIA_TYPE","Choose an accessible video asset for AI video enhancement.");return;}
          const engine=String(body.engine||"realesrgan-framewise");
          if(engine==="flashvsr-v1.1-tiny-long"){
            if(Number(body.scale??4)!==4){fail(res,400,"FLASHVSR_SCALE_UNSUPPORTED","FlashVSR v1.1 supports 4× video enhancement only.");return;}
            const readiness=await flashVsrAdapter.probe();
            if(!readiness.ready||process.env.AI_VIDEO_UPSCALE_ENABLED!=="true"||process.env.AI_VIDEO_UPSCALE_WORKER_SELF_TEST_PASSED!=="true"){
              fail(res,409,"FLASHVSR_NOT_READY",readiness.reason||"FlashVSR requires explicit video-worker and model-specific self-test gates.");return;
            }
          }else if(engine==="realesrgan-framewise"){
            if(![2,4].includes(Number(body.scale??2))){fail(res,400,"INVALID_MEDIA_OPTIONS","Framewise video enhancement supports 2× or 4× scale.");return;}
            const model=String(body.model||"realesrgan-x4plus");
            const evidence=await loadUpscaleQualityEvidence();
            if(evidence.models[model]?.qualityVerified!==true){fail(res,409,"AI_UPSCALE_QUALITY_NOT_VERIFIED","The selected model is not enabled. Complete its model-specific five-category human-reviewed benchmark before submitting an upscale job.");return;}
            const readiness=await aiUpscaleAdapter.probe(model);
            if(!readiness.available||!readiness.executionEnabled||!readiness.executionVerified){fail(res,409,"AI_UPSCALE_MODEL_NOT_READY","The selected model must have installed weights, explicit worker enablement and a successful model-specific execution self-test.");return;}
          }else{fail(res,400,"VIDEO_AI_UPSCALE_ENGINE_UNSUPPORTED","Choose a supported video enhancement engine.");return;}
        }
        let projectId=body.projectId||null;
        if(type==="timeline.render"){
          const timeline=db.prepare("SELECT * FROM timelines WHERE id=? AND archived_at IS NULL").get(String(body.timelineId||""));
          if(!timeline){fail(res,404,"TIMELINE_NOT_FOUND","Timeline not found.");return;}
          if(timeline.project_id?!canWriteProject(db,user.id,timeline.project_id):timeline.owner_id!==user.id){fail(res,404,"TIMELINE_NOT_FOUND","Timeline not found or editor access required.");return;}
          if(projectId&&projectId!==timeline.project_id){fail(res,400,"PROJECT_MISMATCH","Job project must match the saved timeline.");return;}
          projectId=timeline.project_id;
        }else{
          if(projectId&&!canWriteProject(db,user.id,projectId)){fail(res,404,"PROJECT_NOT_FOUND","Project not found or editor access required.");return;}
          if(!body.sourceAssetId||!getAccessibleAsset(db,user.id,String(body.sourceAssetId),true)){fail(res,404,"SOURCE_ASSET_NOT_FOUND","Choose a source asset you own or can edit.");return;}
        }
        const key=String(req.headers["idempotency-key"]||body.idempotencyKey||"");
        if(key.length>180){fail(res,400,"INVALID_IDEMPOTENCY_KEY","Job idempotency keys must not exceed 180 characters.");return;}
        const input={...body};delete input.idempotencyKey;
        const inputJson=stableJson(input);
        if(key){
          const existing=db.prepare("SELECT * FROM jobs WHERE owner_id=? AND idempotency_key=?").get(user.id,key);
          if(existing){
            const sameRequest=existing.job_type===type&&existing.project_id===projectId&&stableJson(parseJson(existing.input_json))===inputJson;
            if(!sameRequest){fail(res,409,"IDEMPOTENCY_CONFLICT","This idempotency key was already used for a different job request.");return;}
            send(res,200,{job:recordJob(existing),idempotentReplay:true},cors);return;
          }
        }
        const id=randomUUID();
        db.prepare("INSERT INTO jobs(id,owner_id,project_id,job_type,status,input_json,idempotency_key) VALUES(?,?,?,?,'queued',?,?)")
          .run(id,user.id,projectId,type,inputJson,key||null);
        addJobEvent(db,id,user.id,"job.queued",{jobType:type});audit(db,user.id,"job.queued","job",id,{jobType:type},projectId);
        send(res,202,{job:recordJob(db.prepare("SELECT * FROM jobs WHERE id=?").get(id))},cors);return;
      }
      const jobMatch=path.match(/^\/api\/jobs\/([0-9a-f-]+)(?:\/(cancel|events|retry))?$/i);
      if(jobMatch){
        const job=accessibleJob(user.id,jobMatch[1],jobMatch[2]==="cancel"||jobMatch[2]==="retry");if(!job){fail(res,404,"JOB_NOT_FOUND","Job not found.");return;}
        if(jobMatch[2]==="retry"&&req.method==="POST"){
          if(job.status!=="failed"){fail(res,409,"JOB_NOT_RETRYABLE","Only failed jobs can be retried. Cancelled or active jobs must be handled separately.");return;}
          if(!RETRYABLE_MEDIA_JOBS.has(job.job_type)){fail(res,409,"JOB_RETRY_UNSUPPORTED","This job type requires a fresh approval or a dedicated recovery workflow and cannot be retried here.");return;}
          const idempotencyKey=String(req.headers["idempotency-key"]||"");
          if(!idempotencyKey||idempotencyKey.length>180){fail(res,400,"INVALID_IDEMPOTENCY_KEY","Job retries require an idempotency key no longer than 180 characters.");return;}
          const originalInput=parseJson(job.input_json,{});
          db.exec("BEGIN IMMEDIATE");
          try{
            const existing=db.prepare("SELECT * FROM jobs WHERE owner_id=? AND idempotency_key=?").get(user.id,idempotencyKey);
            if(existing){
              const existingInput=parseJson(existing.input_json,{});
              if(existing.job_type!==job.job_type||existing.project_id!==job.project_id||existingInput.retryOfJobId!==job.id||!Number.isSafeInteger(existingInput.retrySequence)||existingInput.retrySequence<1){
                db.exec("ROLLBACK");fail(res,409,"IDEMPOTENCY_CONFLICT","This idempotency key was already used for a different job retry.");return;
              }
              db.exec("COMMIT");
              send(res,200,{job:recordJob(existing),retryOfJobId:job.id,idempotentReplay:true},cors);return;
            }
            const priorRetries=db.prepare("SELECT status FROM jobs WHERE owner_id=? AND json_extract(input_json,'$.retryOfJobId')=?").all(user.id,job.id);
            if(priorRetries.some(item=>["queued","running","succeeded"].includes(item.status))){
              db.exec("ROLLBACK");fail(res,409,"JOB_RETRY_ALREADY_ACTIVE","A retry for this job is already queued, running or completed.");return;
            }
            const retrySequence=priorRetries.length+1;
            if(retrySequence>5){db.exec("ROLLBACK");fail(res,409,"JOB_RETRY_LIMIT","This job has reached the five-retry safety limit.");return;}
            if(job.job_type==="timeline.render"){
              const timeline=db.prepare("SELECT * FROM timelines WHERE id=? AND archived_at IS NULL").get(String(originalInput.timelineId||""));
              if(!timeline||timeline.project_id!==job.project_id||(timeline.project_id?!canWriteProject(db,user.id,timeline.project_id):timeline.owner_id!==user.id)){
                db.exec("ROLLBACK");fail(res,404,"TIMELINE_NOT_FOUND","The original timeline is no longer accessible for retry.");return;
              }
            }else{
              const source=getAccessibleAsset(db,user.id,String(originalInput.sourceAssetId||""),true);
              if(!source){db.exec("ROLLBACK");fail(res,404,"SOURCE_ASSET_NOT_FOUND","The original source asset is no longer accessible for retry.");return;}
            }
            const id=randomUUID(),retryInput={...originalInput,retryOfJobId:job.id,retrySequence};
            db.prepare("INSERT INTO jobs(id,owner_id,project_id,job_type,status,input_json,idempotency_key) VALUES(?,?,?,?,'queued',?,?)")
              .run(id,user.id,job.project_id,job.job_type,json(retryInput),idempotencyKey);
            addJobEvent(db,id,user.id,"job.retry_queued",{retryOfJobId:job.id,retrySequence,jobType:job.job_type});
            audit(db,user.id,"job.retry_queued","job",id,{retryOfJobId:job.id,retrySequence,jobType:job.job_type},job.project_id);
            db.exec("COMMIT");
            send(res,202,{job:recordJob(db.prepare("SELECT * FROM jobs WHERE id=?").get(id)),retryOfJobId:job.id,idempotentReplay:false},cors);return;
          }catch(error){
            try{db.exec("ROLLBACK");}catch{}
            throw error;
          }
        }
        if(jobMatch[2]==="cancel"&&req.method==="POST"){
          if(["succeeded","failed","cancelled"].includes(job.status)){fail(res,409,"JOB_TERMINAL","This job has already finished.");return;}
          db.prepare("UPDATE jobs SET status='cancelled',updated_at=?,completed_at=? WHERE id=?").run(now(),now(),job.id);
          addJobEvent(db,job.id,user.id,"job.cancelled",{});
          const active=activeProcesses.get(job.id);
          if(active&&!active.killed)active.kill("SIGTERM");
          send(res,200,{ok:true},cors);return;
        }
        if(jobMatch[2]==="events"&&req.method==="GET"){
          const events=db.prepare("SELECT id,event_type,event_json,created_at FROM job_events WHERE job_id=? ORDER BY id ASC").all(job.id);
          send(res,200,{events:events.map(x=>({id:x.id,type:x.event_type,data:parseJson(x.event_json),createdAt:x.created_at}))},cors);return;
        }
        if(!jobMatch[2]&&req.method==="GET"){
          const events=db.prepare("SELECT id,event_type,event_json,created_at FROM job_events WHERE job_id=? AND owner_id=? ORDER BY id ASC").all(job.id,user.id);
          send(res,200,{job:recordJob(job),events:events.map(x=>({id:x.id,type:x.event_type,data:parseJson(x.event_json),createdAt:x.created_at}))},cors);return;
        }
      }

      if(path==="/api/reviews"&&req.method==="GET"){
        const projectId=url.searchParams.get("projectId");
        if(projectId&&!getProjectAccess(db,user.id,projectId)){fail(res,404,"PROJECT_NOT_FOUND","Project not found.");return;}
        const rows=projectId
          ? db.prepare("SELECT reviews.*,CASE WHEN assets.deleted_at IS NULL THEN assets.sha256 ELSE NULL END AS current_asset_sha256 FROM reviews LEFT JOIN assets ON assets.id=reviews.asset_id WHERE reviews.project_id=? ORDER BY reviews.created_at DESC").all(projectId)
          : db.prepare("SELECT reviews.*,CASE WHEN assets.deleted_at IS NULL THEN assets.sha256 ELSE NULL END AS current_asset_sha256 FROM reviews LEFT JOIN assets ON assets.id=reviews.asset_id WHERE (reviews.project_id IS NULL AND reviews.owner_id=?) OR reviews.project_id IN (SELECT id FROM projects WHERE owner_id=?) OR reviews.project_id IN (SELECT project_id FROM project_members WHERE member_id=?) ORDER BY reviews.created_at DESC LIMIT 200").all(user.id,user.id,user.id);
        send(res,200,{reviews:rows.map(row=>{const {current_asset_sha256,...review}=row;return{...review,asset_version_status:reviewAssetVersionStatus(review.asset_sha256,current_asset_sha256)};})},cors);return;
      }
      if(path==="/api/reviews"&&req.method==="POST"){
        const body=await readJson(req),projectId=String(body.projectId||"");
        const access=getProjectAccess(db,user.id,projectId);
        if(!access){fail(res,404,"PROJECT_NOT_FOUND","Project not found.");return;}
        if(!["owner","editor","reviewer"].includes(access.access_role)){fail(res,403,"REVIEWER_REQUIRED","Reviewer permission is required to comment or approve.");return;}
        const text=String(body.body||"").trim(),decision=String(body.decision||"comment");
        if(!text||text.length>10000){fail(res,400,"INVALID_REVIEW","Review text must contain 1 to 10,000 characters.");return;}
        if(!["comment","approve","request_changes"].includes(decision)){fail(res,400,"INVALID_DECISION","Choose comment, approve or request_changes.");return;}
        const timecode=body.timecodeSeconds===undefined||body.timecodeSeconds===null?null:Number(body.timecodeSeconds);
        if(timecode!==null&&(!Number.isFinite(timecode)||timecode<0)){fail(res,400,"INVALID_TIMECODE","Review timecode must be a non-negative number.");return;}
        const assetId=body.assetId||null;
        let assetSha256=null;
        if(assetId){
          const asset=getAccessibleAsset(db,user.id,String(assetId));
          if(!asset||asset.project_id&&asset.project_id!==projectId){fail(res,404,"ASSET_NOT_FOUND","Review asset is not accessible in this project.");return;}
          try{assetSha256=captureReviewAssetVersion(asset,body.assetSha256);}
          catch(error){fail(res,error.status||409,error.code||"REVIEW_ASSET_VERSION_INVALID",error.message);return;}
        }else if(body.assetSha256!==undefined&&body.assetSha256!==null){
          fail(res,400,"REVIEW_ASSET_REQUIRED","An asset version fingerprint requires an assetId.");return;
        }
        const id=randomUUID(),status=decision==="approve"?"resolved":"open";
        db.prepare("INSERT INTO reviews(id,owner_id,project_id,asset_id,asset_sha256,reviewer_id,timecode_seconds,decision,body,status,resolved_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)")
          .run(id,user.id,projectId,assetId,assetSha256,decision==="comment"?null:user.id,timecode,decision,text,status,status==="resolved"?now():null);
        audit(db,user.id,"review.created","review",id,{decision,timecodeSeconds:timecode,assetSha256},projectId);
        send(res,201,{review:{id,projectId,assetId,assetSha256,assetVersionStatus:assetSha256?"current":"unbound",version:1,decision,body:text,status,timecodeSeconds:timecode,createdAt:now()}},cors);return;
      }
      const reviewMatch=path.match(/^\/api\/reviews\/([0-9a-f-]+)$/i);
      if(reviewMatch){
        const review=db.prepare("SELECT * FROM reviews WHERE id=?").get(reviewMatch[1]);
        if(!review||!getProjectAccess(db,user.id,review.project_id)){fail(res,404,"REVIEW_NOT_FOUND","Review not found.");return;}
        const access=getProjectAccess(db,user.id,review.project_id);
        if(req.method==="PUT"){
          if(!["owner","editor","reviewer"].includes(access.access_role)){fail(res,403,"REVIEWER_REQUIRED","Reviewer permission is required to update review status.");return;}
          const body=await readJson(req),status=String(body.status||"");
          if(!["open","resolved","dismissed"].includes(status)){fail(res,400,"INVALID_REVIEW_STATUS","Choose open, resolved or dismissed.");return;}
          db.prepare("UPDATE reviews SET status=?,resolved_at=? WHERE id=?").run(status,status==="open"?null:now(),review.id);
          audit(db,user.id,"review.status_changed","review",review.id,{status},review.project_id);
          send(res,200,{ok:true,status},cors);return;
        }
      }
      if(path==="/api/audit"&&req.method==="GET"){
        const rows=db.prepare("SELECT id,project_id,event_type,subject_type,subject_id,details_json,created_at FROM audit_events WHERE (project_id IS NULL AND owner_id=?) OR project_id IN (SELECT id FROM projects WHERE owner_id=?) OR project_id IN (SELECT project_id FROM project_members WHERE member_id=?) ORDER BY id DESC LIMIT 200").all(user.id,user.id,user.id);
        send(res,200,{events:rows.map(x=>({id:x.id,projectId:x.project_id,type:x.event_type,subjectType:x.subject_type,subjectId:x.subject_id,details:parseJson(x.details_json),createdAt:x.created_at}))},cors);return;
      }
      fail(res,404,"NOT_FOUND","API route not found.");
    } catch(error) {
      process.stderr.write("API request failed: "+String(error.stack||error)+"\n");
      fail(res,error.status||500,error.code||"INTERNAL_ERROR",error.status?error.message:"The request could not be completed.");
    }
  });
}

if (AUTH_MODE==="local"&&process.env.NODE_ENV==="production"&&!stagingLocalAuthPolicy.enabled) {
  throw new Error("AUTH_MODE=local is development-only unless the exact isolated D1 staging origin, Worker and email allowlist are explicitly configured.");
}
if (AUTH_MODE==="supabase"&&(!process.env.SUPABASE_URL||!process.env.SUPABASE_PUBLISHABLE_KEY)) {
  throw new Error("Supabase authentication requires SUPABASE_URL and SUPABASE_PUBLISHABLE_KEY.");
}
// Keep static health and planning surfaces available when the operator has not provisioned the session-encryption secret. Supabase-authenticated routes fail closed with a clear 503 until configured.
if (process.env.NODE_ENV!=="test") {
  const server=createAppServer();
  server.listen(PORT,HOST,()=>process.stdout.write(`Executive Visuals API listening on http://${HOST}:${PORT}\n`));
  let shuttingDown=false;
  const shutdown=async()=>{if(shuttingDown)return;shuttingDown=true;if(workerTimer)clearInterval(workerTimer);if(cloudWorkflowResumeTimer)clearInterval(cloudWorkflowResumeTimer);if(embeddedCloudWorkerSupervisor){try{await embeddedCloudWorkerSupervisor.stop();}catch(error){process.stderr.write("Embedded cloud worker shutdown failed: "+String(error?.message||error)+"\\n");}}if(embeddedNeonStagingWorker){try{await embeddedNeonStagingWorker.stop();}catch(error){process.stderr.write("Embedded Neon staging worker shutdown failed: "+String(error?.message||error)+"\\n");}}for(const child of activeProcesses.values())if(!child.killed)child.kill("SIGTERM");server.close(async()=>{try{await neonStagingReadinessProbe.close();}catch(error){process.stderr.write("Neon staging probe shutdown failed: "+String(error?.message||error)+"\\n");}try{await neonStagingApprovalRuntime.close();}catch(error){process.stderr.write("Neon staging shutdown failed: "+String(error?.message||error)+"\\n");}if(corePostgresPool){try{await corePostgresPool.end();}catch(error){process.stderr.write("Core PostgreSQL shutdown failed: "+String(error?.message||error)+"\\n");}}db.close();process.exit(0);});setTimeout(()=>process.exit(1),10000).unref();};
  process.on("SIGINT",shutdown);process.on("SIGTERM",shutdown);
}
