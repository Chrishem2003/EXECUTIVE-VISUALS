import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";

const appliedMigrations = [
  ["0001_worker_queue.sql", "5e483620aee88ce1b5baede544f2d889da7af392"],
  ["0002_video_submission_ledger.sql", "48763d547c8f36a75dedf85bf1ba1ea703dd79bf"],
  ["0003_video_financial_controls.sql", "097f661f2d4b4b669175b4b0ab309fc1256cd63c"],
  ["0004_queue_admission_and_recovery.sql", "dcb50986c2d02e5cd8009720e1146cf658b1c88e"],
  ["0005_pre_ingestion_credit_settlement.sql", "bd8cfb1f9ac1b07a71d53bc244cf0498013029c8"],
  ["0006_atomic_video_enqueue.sql", "043062f00f371d9cd664761e0c32b78eac9bbaab"],
  ["0007_video_approval_bridge.sql", "a06989879d1450e26e014a51af5ee33be426cce5"],
  ["0008_retryable_submission_recovery.sql", "a85f0cd4d761e65130508749d78dd98dc19900a0"],
  ["0009_safe_queued_video_cancellation.sql", "c70aeecae444f953e836f71c90d8e035fdcfaf60"],
  ["0010_tenant_scoped_queue_read_rpcs.sql", "3124f1004f0cb1b3c349b3081a2d2a5e667ac5f2"],
  ["0011_tenant_scoped_video_approval_rpcs.sql", "87617ff26139dd402376ede54b13b03e7a011ed7"],
  ["0012_video_commercial_policy_snapshots.sql", "d8c5d93f3976f7392ca3e858b6fd63edbf29902d"],
  ["0013_batch_178_audio_localization_vector_artifacts.sql", "f32c740deb16e8613856e67a0df8beac7f21f73e"]
];

test("every applied Neon migration source matches its recorded Git blob SHA", async () => {
  for (const [filename, expectedSha] of appliedMigrations) {
    const bytes = await readFile(new URL("../../database/neon/migrations/" + filename, import.meta.url));
    const header = Buffer.from("blob " + bytes.length + "\0");
    const actualSha = createHash("sha1").update(header).update(bytes).digest("hex");
    assert.equal(actualSha, expectedSha, filename + " must exactly match the applied staging ledger source");
  }
});

test("unapplied financial replay guard follows the actual staging ledger version 0013", async () => {
  const source = await readFile(new URL("../../database/neon/migrations/0014_financial_replay_lifecycle_guard.sql", import.meta.url), "utf8");
  assert.match(source, /VIDEO_FINANCIAL_REPLAY_LIFECYCLE_CONFLICT/);
});

test("Neon migration directory contains no duplicate numeric version prefixes", async () => {
  const filenames = await readdir(new URL("../../database/neon/migrations/", import.meta.url));
  const versions = filenames
    .filter((filename) => /^\d{4}_.+\.sql$/.test(filename))
    .map((filename) => filename.slice(0, 4));
  assert.equal(new Set(versions).size, versions.length, "migration version prefixes must be unique");
});


test("financial integration applies restored migration history in order", async () => {
  const workflow = await readFile(new URL("../../.github/workflows/neon-postgres-financials.yml", import.meta.url), "utf8");
  const expected = [
    "0010_tenant_scoped_queue_read_rpcs.sql",
    "0011_tenant_scoped_video_approval_rpcs.sql",
    "0012_video_commercial_policy_snapshots.sql",
    "0013_batch_178_audio_localization_vector_artifacts.sql",
    "0014_financial_replay_lifecycle_guard.sql",
    "0015_durable_workflow_execution.sql",
    "0016_durable_workflow_asset_registry.sql",
    "0017_workflow_execution_cancellation.sql",
    "0018_workflow_financial_admission.sql",
    "0019_workflow_financial_settlement.sql",
    "0020_workflow_budget_approval_resolution.sql",
    "0021_workflow_deferred_video_polling.sql",
    "0022_workflow_elevenlabs_dubbing_tasks.sql",
    "0023_workflow_asset_upload_reservations_and_flac.sql",
    "0024_workflow_dubbing_settlement_evidence.sql",
    "0025_workflow_heygen_video_translation_tasks.sql",
    "0026_workflow_provider_operation_journal.sql",
    "0027_workflow_dubbing_financial_evidence.sql",
    "0028_workflow_provider_operation_rate_card_snapshot.sql",
    "0029_workflow_provider_operation_reconciliation.sql",
    "0030_workflow_internal_ffmpeg_compute_settlement.sql",
    "0031_workflow_runtime_default_deny_existing_tables.sql",
    "0032_durable_video_transformations.sql",
    "0033_transformation_keyframes_api_lifecycle.sql",
    "0034_provider_submission_evidence.sql",
    "0035_transformation_provider_submission_timestamp.sql",
    "0038_atomic_subscription_video_concurrency_limits.sql"
  ];
  const positions = expected.map((filename) => workflow.indexOf(filename));
  assert.ok(positions.every((position) => position >= 0), "all migrations must be applied by the integration workflow");
  assert.deepEqual(positions, [...positions].sort((a, b) => a - b), "migrations must be applied in numeric ledger order");
  assert.doesNotMatch(workflow, /0010_financial_replay_lifecycle_guard\.sql/);
  const transformationSql = await readFile(new URL("../../scripts/verify-neon-video-transformations-postgres.sql", import.meta.url), "utf8");
  const transformationRepository = await readFile(new URL("../neon-video-transformation-repository.mjs", import.meta.url), "utf8");
  assert.match(workflow, /scripts\/verify-neon-video-transformations-postgres\.sql/);
  assert.match(transformationSql, /video_transformation_plans/);
  assert.match(transformationRepository, /provider_submission_timestamp_ready/);
});


test("Neon disposable integration provisions runtime roles before role-grant migrations", async () => {
  const workflow = await readFile(new URL("../../.github/workflows/neon-workflow-execution.yml", import.meta.url), "utf8");
  const roles = await readFile(new URL("../../scripts/prepare-neon-runtime-roles-postgres.sql", import.meta.url), "utf8");
  assert.match(roles, /CREATE ROLE executive_visuals_api_login NOLOGIN/);
  assert.match(roles, /CREATE ROLE executive_visuals_worker_login NOLOGIN/);
  const bootstrap = workflow.indexOf("scripts/prepare-neon-runtime-roles-postgres.sql");
  const firstRoleGrantMigration = workflow.indexOf("0010_tenant_scoped_queue_read_rpcs.sql");
  assert.ok(bootstrap >= 0 && firstRoleGrantMigration > bootstrap, "roles must exist before grants are applied");
});

test("incomplete operator evidence migration is deferred outside the numbered sequence", async () => {
  const pending = await readFile(new URL("../../database/neon/pending/0029_operator_review_verified_evidence.sql", import.meta.url), "utf8");
  const migrations = await readdir(new URL("../../database/neon/migrations/", import.meta.url));
  assert.match(pending, /video_transformation_submission_operator_review_evidence/);
  assert.ok(!migrations.includes("0029_operator_review_verified_evidence.sql"));
  assert.ok(!migrations.includes("0030_durable_workflow_asset_registry.sql"));
});

test("private workflow asset upload adapters use durable reservations and verified storage", async () => {
  const service = await readFile(new URL("../neon-workflow-asset-upload-service.mjs", import.meta.url), "utf8");
  const repository = await readFile(new URL("../neon-workflow-asset-repository.mjs", import.meta.url), "utf8");
  const http = await readFile(new URL("../neon-workflow-asset-upload-http.mjs", import.meta.url), "utf8");
  const storage = await readFile(new URL("../neon-object-storage.mjs", import.meta.url), "utf8");
  const runtime = await readFile(new URL("../neon-staging-runtime.mjs", import.meta.url), "utf8");
  const api = await readFile(new URL("../index.mjs", import.meta.url), "utf8");
  assert.match(service, /assets\.reserveUpload/);
  assert.match(service, /assets\.completeUpload/);
  assert.match(service, /assets\.cancelUpload/);
  assert.match(service, /storage\.verifyObject/);
  assert.match(repository, /async reserveUpload/);
  assert.match(repository, /async completeUpload/);
  assert.match(repository, /async cancelUpload/);
  assert.match(http, /\/api\/workflow-assets\/uploads/);
  assert.match(storage, /createSignedUploadUrl/);
  assert.match(runtime, /createNeonWorkflowAssetUploadService/);
  assert.match(runtime, /workflowAssetUploads/);
  assert.match(api, /handleNeonWorkflowAssetUploadHttp/);
  assert.match(api, /workflowAuthorizeProjectWrite/);
  assert.match(api, /createSupabaseProjectAccessRepository/);
  assert.match(api, /workflowAuthorizeProjectWrite:\(\{actorId,projectId\}\)=>neonWorkflowProjectAccess/);
  assert.match(api, /workflowAuthorizeProjectRead:\(\{actorId,projectId\}\)=>neonWorkflowProjectAccess/);
  assert.match(api, /workflowWorkspaceContext:async\(\{ownerId,projectId\}\)=>neonWorkflowProjectAccess/);
});
