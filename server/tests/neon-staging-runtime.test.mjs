import test from "node:test";
import assert from "node:assert/strict";
import { createNeonStagingRuntime } from "../neon-staging-runtime.mjs";

const env = {
  NEON_STAGING_RUNTIME_ENABLED: "true",
  NEON_STAGING_BRANCH_NAME: "executive-visuals-staging",
  NEON_DATABASE_URL: "postgresql://ev:secret@ep-staging-pooler.us-east-2.aws.neon.tech/neondb?sslmode=require"
};

test("Neon runtime is opt-in and refuses an unapproved branch name", async () => {
  await assert.rejects(() => createNeonStagingRuntime({ env: { ...env, NEON_STAGING_RUNTIME_ENABLED: "false" }, pool: { query() {} } }), /disabled/);
  await assert.rejects(() => createNeonStagingRuntime({ env: { ...env, NEON_STAGING_BRANCH_NAME: "production" }, pool: { query() {} } }), /explicitly named/);
});

test("composes Neon queue, submission and financial adapters without network activity", async () => {
  const calls = [];
  let ended = 0;
  const pool = {
    async query(sql) {
      calls.push(sql);
      if (sql.includes("to_regclass")) return { rows: [{ database_name: "neondb", jobs_ready: true, events_ready: true }] };
      if (sql.includes("get_video_financial_readiness_v1")) return { rows: [{ schema_ready: true, credit_ledger_ready: true, budget_ready: true, cost_ledger_ready: true, customer_credit_settlement_ready: true }] };
      if (sql.includes("to_regprocedure")) return { rows: [{ atomic_video_enqueue_ready: true }] };
      throw new Error("Unexpected query");
    },
    async end() { ended++; }
  };
  const runtime = await createNeonStagingRuntime({ env, pool, workflowGoogleVeoAdapterOptions: {
    env: { ...env, GOOGLE_CLOUD_PROJECT_ID: "executive-visuals-staging",
      GOOGLE_VEO_OUTPUT_GCS_URI: "gs://ev-staging-bucket/veo-output/" },
    identity: { identityMode: "test-workload-identity", getAccessToken: async () => "token",
      resolveGcsOutputUrl: async () => "https://storage.googleapis.com/ev-staging-bucket/veo-output/result.mp4?signature=test" },
    resolveActualCost: async () => ({ available: false }),
    ingestOutputs: async () => ({ assets: [] })
  } });
  assert.equal(runtime.backend, "neon-postgres");
  assert.equal(runtime.branch, "executive-visuals-staging");
  assert.equal(typeof runtime.queue.claim, "function");
  assert.equal(typeof runtime.submissions.prepare, "function");
  assert.equal(typeof runtime.financials.reserve, "function");
  assert.equal(typeof runtime.customerCredits.settleJob, "function");
  assert.equal(typeof runtime.videoEnqueue.enqueueVideoGenerationJob, "function");
  assert.equal(typeof runtime.workflowProviderOperations.beginOperation, "function");
  assert.equal(calls.length, 0, "composition must not perform I/O");

  const status = await runtime.checkReadiness();
  assert.equal(status.ready, true);
  assert.equal(status.queue.ready, true);
  assert.equal(status.financials.ready, true);
  assert.equal(status.videoEnqueue.ready, true);
  assert.equal(calls.length, 6, "legacy adapters plus durable workflow, asset and provider-operation readiness probes");
  assert.equal(status.workflowExecution.dispatchReady, false, "workflow dispatch must remain fail-closed before all gates pass");
  assert.equal(status.workflowExecution.audioExecutionReady, false);
  assert.equal(status.workflowExecution.providerOperationJournalReady, false);
  assert.equal(status.workflowExecution.providerOperationJournalBlocker, "NEON_WORKFLOW_PROVIDER_OPERATION_JOURNAL_NOT_READY");
  assert.equal(status.workflowExecution.imageExecutionReady, false);
  assert.equal(status.workflowExecution.imageExecutionBlocker, "WORKFLOW_IMAGE_ADAPTER_NOT_REGISTERED");
  assert.equal(status.workflowExecution.videoExecutionReady, false, "video stays unavailable without a verified Runway workflow adapter, quote and settlement path");
  assert.equal(status.workflowExecution.videoTranslationExecutionReady, false, "HeyGen translation stays unavailable until its durable completion worker is registered");
  assert.equal(status.workflowExecution.audioExecutionBlocker, "WORKFLOW_AUDIO_ADAPTER_NOT_REGISTERED");

  await runtime.close();
  await runtime.close();
  assert.equal(ended, 1);
  await assert.rejects(() => runtime.checkReadiness(), /closed/);
});

test("readiness includes private storage when an adapter is explicitly supplied", async () => {
  const pool = {
    async query(sql) {
      if (sql.includes("to_regclass")) return { rows: [{ database_name: "neondb", jobs_ready: true, events_ready: true }] };
      if (sql.includes("get_video_financial_readiness_v1")) return { rows: [{ schema_ready: true, credit_ledger_ready: true, budget_ready: true, cost_ledger_ready: true, customer_credit_settlement_ready: true }] };
      if (sql.includes("to_regprocedure")) return { rows: [{ atomic_video_enqueue_ready: true }] };
      throw new Error("Unexpected query");
    },
    async end() {}
  };
  const storage = { async checkReadiness() { return { ready: false, storage: "private", provider: "neon-object-storage" }; } };
  const runtime = await createNeonStagingRuntime({ env, pool, storage });
  const status = await runtime.checkReadiness();
  assert.equal(status.ready, false);
  assert.equal(status.storage.ready, false);
  assert.equal(status.workflowExecution.privateStorageReady, false);
  assert.ok(status.workflowExecution.blockers.includes("NEON_WORKFLOW_PRIVATE_STORAGE_NOT_READY"),
    "workflow readiness must report private object storage independently of database schema readiness");
  assert.equal(status.workflowExecution.videoExecutionReady, false,
    "video capability must remain unavailable when durable schema, asset registry or private storage readiness is unverified");
  await runtime.close();
});


test("Neon runtime exposes the multi-shot approval bridge only with an explicit server credit quote policy", async () => {
  const pool = {
    async query(sql) {
      if (sql.includes("video_generation_approvals")) return { rows: [{ approvals_ready: true, shots_ready: true }] };
      if (sql.includes("to_regclass")) return { rows: [{ database_name: "neondb", jobs_ready: true, events_ready: true }] };
      if (sql.includes("get_video_financial_readiness_v1")) return { rows: [{ schema_ready: true, credit_ledger_ready: true, budget_ready: true, cost_ledger_ready: true, customer_credit_settlement_ready: true }] };
      if (sql.includes("to_regprocedure")) return { rows: [{ atomic_video_enqueue_ready: true }] };
      throw new Error("Unexpected query");
    },
    async connect() { throw new Error("No transaction should be opened during composition or readiness."); },
    async end() {}
  };
  const runtime = await createNeonStagingRuntime({ env, pool, enableVideoApprovals: true, quoteCustomerCredits: ({ amountMicros }) => Math.ceil(amountMicros / 10000) });
  assert.equal(typeof runtime.videoApprovals.approvals.register, "function");
  assert.equal(typeof runtime.videoApprovals.approvals.enqueue, "function");
  const status = await runtime.checkReadiness();
  assert.equal(status.videoApprovals.ready, true);
  assert.equal(status.applicationDispatchReady, false, "approval dispatch must remain blocked until private storage is ready");
  assert.equal(status.workerReady, false);
  assert.equal(status.videoWorker.configured, false);
  assert.equal(status.storage, null);
  await runtime.close();
});

test("Neon worker and application dispatch have independent readiness gates", async () => {
  let ended = 0;
  let storageReady = false;
  const pool = {
    async query(sql) {
      if (sql.includes("to_regclass")) return { rows: [{ database_name: "neondb", jobs_ready: true, events_ready: true }] };
      if (sql.includes("get_video_financial_readiness_v1")) return { rows: [{ schema_ready: true, credit_ledger_ready: true, budget_ready: true, cost_ledger_ready: true, customer_credit_settlement_ready: true }] };
      if (sql.includes("to_regprocedure")) return { rows: [{ atomic_video_enqueue_ready: true }] };
      if (sql.includes("video_generation_approvals")) return { rows: [{ approvals_ready: true, shots_ready: true }] };
      throw new Error("Unexpected query");
    },
    async connect() { return { async query() { return { rows: [] }; }, release() {} }; },
    async end() { ended++; }
  };
  const storage = { async checkReadiness() { return { ready: storageReady, provider: "private-test-storage" }; } };
  const workerEnv = { ...env, NEON_STAGING_APPLICATION_DISPATCH_ENABLED: "true",
    CLOUD_VIDEO_WORKER_ENABLED: "true", VIDEO_GATEWAY_ENABLED: "true", VIDEO_GATEWAY_ALLOW_REMOTE: "true" };
  const adapter = { provider: "runway", model: "gen4.5",
    async submit() {}, async getStatus() {}, async ingestOutputs() { return { assetIds: [] }; },
    async resolveActualCost() { return { amount: 1, actualCredits: 1, currency: "USD", evidenceReference: "receipt" }; } };
  const runtime = await createNeonStagingRuntime({
    env: workerEnv, pool, storage, includeStorage: true,
    enableVideoApprovals: true,
    quoteCustomerCredits: () => 100,
    workerAdapters: [adapter], workerAuthorizeJob: async () => true, workerId: "neon-staging-worker"
  });
  assert.deepEqual(runtime.videoWorker.listSupported(), ["runway:gen4.5"]);
  const blocked = await runtime.checkReadiness();
  assert.equal(blocked.videoWorker.configured, true);
  assert.equal(blocked.videoWorker.running, false);
  assert.equal(blocked.applicationDispatchReady, false);
  assert.equal(blocked.workerReady, false);
  await assert.rejects(runtime.startVideoWorker(), /worker, financial and private-storage readiness/);
  assert.equal(runtime.videoWorker !== null, true);
  await runtime.close();
  assert.equal(ended, 1);
});

test("Neon worker composition requires private storage and a complete authorization contract", async () => {
  const pool = { async query() { return { rows: [] }; }, async end() {} };
  const adapter = { provider: "runway", model: "gen4.5",
    async submit() {}, async getStatus() {}, async ingestOutputs() {}, async resolveActualCost() {} };
  await assert.rejects(createNeonStagingRuntime({
    env: { ...env, CLOUD_VIDEO_WORKER_ENABLED: "true", VIDEO_GATEWAY_ENABLED: "true", VIDEO_GATEWAY_ALLOW_REMOTE: "true" },
    pool, quoteCustomerCredits: () => 100, workerAdapters: [adapter], workerAuthorizeJob: async () => true, workerId: "worker"
  }), /private object storage/);
});

test("Neon approval dispatch readiness fails closed when the worker or private storage is absent", async () => {
  const pool = {
    async query(sql) {
      if (sql.includes("video_generation_approvals")) return { rows: [{ approvals_ready: true, shots_ready: true }] };
      if (sql.includes("to_regclass")) return { rows: [{ database_name: "neondb", jobs_ready: true, events_ready: true }] };
      if (sql.includes("get_video_financial_readiness_v1")) return { rows: [{ schema_ready: true, credit_ledger_ready: true, budget_ready: true, cost_ledger_ready: true, customer_credit_settlement_ready: true }] };
      if (sql.includes("to_regprocedure")) return { rows: [{ atomic_video_enqueue_ready: true }] };
      throw new Error("Unexpected query");
    },
    async connect() {
      return { async query() { return { rows: [] }; }, release() {} };
    },
    async end() {}
  };
  const runtime = await createNeonStagingRuntime({ env, pool,
    enableVideoApprovals: true, quoteCustomerCredits: () => 100 });
  const status = await runtime.checkReadiness();
  assert.equal(status.ready, true);
  assert.equal(status.videoApprovals.ready, true);
  assert.equal(status.applicationDispatchReady, false);
  assert.equal(status.workerReady, false);
  assert.equal(status.videoWorker.configured, false);
  await assert.rejects(runtime.startVideoWorker(), /not configured/);
  await runtime.close();
});


test("application dispatch can be ready without an embedded worker process", async () => {
  const pool = {
    async query(sql) {
      if (sql.includes("video_generation_approvals")) return { rows: [{ approvals_ready: true, shots_ready: true }] };
      if (sql.includes("to_regclass")) return { rows: [{ database_name: "neondb", jobs_ready: true, events_ready: true }] };
      if (sql.includes("get_video_financial_readiness_v1")) return { rows: [{ schema_ready: true, credit_ledger_ready: true, budget_ready: true, cost_ledger_ready: true, customer_credit_settlement_ready: true }] };
      if (sql.includes("to_regprocedure")) return { rows: [{ atomic_video_enqueue_ready: true }] };
      throw new Error("Unexpected query");
    },
    async connect() { return { async query() { return { rows: [] }; }, release() {} }; },
    async end() {}
  };
  const storage = { async checkReadiness() { return { ready: true, provider: "private-test-storage" }; } };
  const runtime = await createNeonStagingRuntime({
    env, pool, storage, includeStorage: true,
    enableVideoApprovals: true,
    quoteCustomerCredits: () => 100
  });
  const status = await runtime.checkReadiness();
  assert.equal(status.applicationDispatchReady, true);
  assert.equal(status.workerReady, false);
  assert.equal(status.videoWorker.configured, false);
  await assert.rejects(runtime.startVideoWorker(), /not configured/);
  await runtime.close();
});

test("dedicated worker can start without the web process approval bridge", async () => {
  const pool = {
    async query(sql) {
      if (sql.includes("to_regclass")) return { rows: [{ database_name: "neondb", jobs_ready: true, events_ready: true }] };
      if (sql.includes("get_video_financial_readiness_v1")) return { rows: [{ schema_ready: true, credit_ledger_ready: true, budget_ready: true, cost_ledger_ready: true, customer_credit_settlement_ready: true }] };
      if (sql.includes("to_regprocedure")) return { rows: [{ atomic_video_enqueue_ready: true }] };
      throw new Error("Unexpected query");
    },
    async end() {}
  };
  const storage = { async checkReadiness() { return { ready: true }; } };
  const adapter = {
    provider: "fal", model: "fal-ai/wan/v2.7/text-to-video",
    async submit() {}, async getStatus() {},
    async ingestOutputs() { return { assetIds: [] }; },
    async resolveActualCost() { return { amount: 0.1, currency: "USD", evidenceReference: "test" }; }
  };
  const runtime = await createNeonStagingRuntime({
    env: { ...env, CLOUD_VIDEO_WORKER_ENABLED: "true", VIDEO_GATEWAY_ENABLED: "true", VIDEO_GATEWAY_ALLOW_REMOTE: "true" },
    pool, storage, includeStorage: true,
    quoteCustomerCredits: () => 100,
    workerAdapters: [adapter], workerAuthorizeJob: async () => true, workerId: "worker-test"
  });
  const status = await runtime.checkReadiness();
  assert.equal(status.applicationDispatchReady, false);
  assert.equal(status.workerReady, true);
  assert.equal((await runtime.startVideoWorker()).started, true);
  await runtime.close();
});


test("Neon staging runtime rejects an injected noncanonical object bucket", async () => {
  const pool = { async query() { return { rows: [] }; }, async end() {} };
  await assert.rejects(createNeonStagingRuntime({
    env, pool, includeStorage: true,
    storage: { bucket: "custom-media", async checkReadiness() { return { ready: true }; } }
  }), /canonical executive-visuals-media bucket/);
});


test("composes durable workflow application with independent project read, write and approval policies",async()=>{
 const calls=[];
 const pool={async query(){return{rows:[]};},async end(){}};
 const runtime=await createNeonStagingRuntime({
  env:{...env,NEON_WORKFLOW_EXECUTION_DISPATCH_ENABLED:"true"},
  pool,
  workflowQuoteService:async()=>({quote:{},providerReservations:[]}),
  workflowAuthorizeProjectWrite:async input=>{calls.push(["write",input]);return false;},
  workflowAuthorizeProjectRead:async input=>{calls.push(["read",input]);return true;},
  workflowAuthorizeProjectApproval:async input=>{calls.push(["approval",input]);return true;},
  workflowAudit:async(...args)=>calls.push(["audit",...args])
 });
 assert.equal(typeof runtime.workflowExecutions.create,"function");
 assert.equal(typeof runtime.workflowExecutionApplication.create,"function");
 const result=await runtime.workflowExecutionApplication.create({
  runId:"523e4567-e89b-42d3-a456-426614174000",
  workflowId:"423e4567-e89b-42d3-a456-426614174000",
  actorId:"123e4567-e89b-42d3-a456-426614174000",
  projectId:"223e4567-e89b-42d3-a456-426614174000",
  revision:1,snapshotHash:"a".repeat(64),snapshot:{nodes:[],edges:[]},nodes:[]
 });
 assert.equal(result.status,404);
 assert.deepEqual(calls,[["write",{actorId:"123e4567-e89b-42d3-a456-426614174000",projectId:"223e4567-e89b-42d3-a456-426614174000"}]]);
 await runtime.close();
});

test("composes workflow worker independently from legacy video worker adapters and keeps dispatch gated",async()=>{
 const workerEnv={...env,NEON_STAGING_WORKER_PROCESS_ENABLED:"true",NEON_WORKFLOW_WORKER_ENABLED:"true"};
 const pool={async query(){return{rows:[]};},async end(){}};
 const audioAdapter={provider:"elevenlabs",async generateSpeech(){},async generateSoundEffect(){},async createDubbing(){}};
 const runtime=await createNeonStagingRuntime({
  env:workerEnv,pool,workerId:"workflow-worker-test",workerAuthorizeJob:async()=>true,workflowAudioAdapter:audioAdapter,
  createWorkflowNodeExecutor:async context=>{
   assert.equal(typeof context.queue.claim,"function");
   assert.equal(typeof context.repository.setNodeState,"function");
   assert.equal(typeof context.workflowAssets.get,"function");
   assert.equal(typeof context.workflowProviderOperations.beginOperation,"function");
   assert.equal(typeof context.workflowDubbingRepository.getDubbingTaskByNode,"function");
   assert.equal(typeof context.authorizeJob,"function");
   assert.equal(context.audioAdapter,audioAdapter,"the governed audio adapter must be passed into the node-executor factory");
   return async()=>({ok:true});
  }
 });
 assert.equal(typeof runtime.workflowWorker.runCycle,"function");
 const readiness=await runtime.checkReadiness();
 assert.equal(readiness.workflowExecution.runtimeReady,true);
 assert.equal(readiness.workflowExecution.audioExecutionReady,false);
 assert.equal(readiness.workflowExecution.audioExecutionBlocker,"NEON_WORKFLOW_PROVIDER_OPERATION_JOURNAL_NOT_READY");
 assert.equal(readiness.workflowExecution.providerOperationJournalReady,false);
 assert.equal(readiness.workflowExecution.dispatchReady,false);
 await runtime.close();
});


test("exposes owner-scoped durable workflow history before quote configuration while keeping creation unavailable",async()=>{
 const pool={async query(){return{rows:[]};},async end(){}};
 const runtime=await createNeonStagingRuntime({env,pool,workflowAuthorizeProjectWrite:async()=>true});
 assert.equal(typeof runtime.workflowExecutionApplication.list,"function");
 assert.equal(typeof runtime.workflowExecutionApplication.get,"function");
 const listed=await runtime.workflowExecutionApplication.list({
  workflowId:"423e4567-e89b-42d3-a456-426614174000",
  actorId:"123e4567-e89b-42d3-a456-426614174000",
  projectId:"223e4567-e89b-42d3-a456-426614174000"
 });
 assert.equal(listed.status,200);
 assert.deepEqual(listed.body.runs,[]);
 await runtime.close();
});


test("workflow worker cannot start until the private object storage readiness probe passes",async()=>{
 const pool={async query(){return{rows:[]};},async end(){}};
 const storage={async checkReadiness(){return{ready:false,provider:"private-test-storage"};}};
 const runtime=await createNeonStagingRuntime({
  env:{...env,NEON_WORKFLOW_WORKER_ENABLED:"true",NEON_STAGING_WORKER_PROCESS_ENABLED:"true"},
  pool,storage,includeStorage:true,workerId:"workflow-storage-gate-test",workerAuthorizeJob:async()=>true,
  createWorkflowNodeExecutor:async()=>async()=>({ok:true})
 });
 const readiness=await runtime.checkReadiness();
 assert.equal(readiness.workflowExecution.runtimeReady,true);
 assert.equal(readiness.workflowExecution.privateStorageReady,false);
 assert.ok(readiness.workflowExecution.blockers.includes("NEON_WORKFLOW_PRIVATE_STORAGE_NOT_READY"));
 await assert.rejects(runtime.startWorkflowWorker(),/private object storage/);
 await runtime.close();
});


test("rejects incomplete ElevenLabs workflow adapters before worker composition",async()=>{
 const pool={async query(){return{rows:[]};},async end(){}};
 await assert.rejects(createNeonStagingRuntime({
  env,pool,workflowAudioAdapter:{provider:"elevenlabs",async generateSpeech(){},async generateSoundEffect(){}}
 }),/complete governed ElevenLabs adapter/);
});

test("injected image providers require explicit remote image opt-in",async()=>{
 const pool={async query(){return{rows:[]};},async end(){}};
 await assert.rejects(createNeonStagingRuntime({env,pool,workflowImageAdapters:[{provider:"fal",model:"fal-ai/nano-banana-2"}]}),
  /IMAGE_GATEWAY_ENABLED and IMAGE_GATEWAY_ALLOW_REMOTE/);
});

test("dubbing webhook worker requires explicit opt-in and a complete lease-fenced adapter",async()=>{
 const pool={async query(){throw new Error("composition must not query PostgreSQL");},async end(){}};
 const audioAdapter={provider:"elevenlabs",async generateSpeech(){},async generateSoundEffect(){},async createDubbing(){}};
 await assert.rejects(()=>createNeonStagingRuntime({env,pool,workflowAudioAdapter:audioAdapter,workflowDubbingWebhookWorkerEnabled:true,workerId:"dubbing-worker"}),/complete governed audio adapter and worker identity/);
});

test("Neon runtime rejects a HeyGen translation adapter without its full completion lifecycle",async()=>{
 const pool={async query(){throw new Error("composition must not query the database");},async end(){}};
 await assert.rejects(()=>createNeonStagingRuntime({env,pool,
  createWorkflowTranslationAdapter:async({repository})=>{
   assert.equal(typeof repository.registerTask,"function");
   assert.equal(typeof repository.claimNextCompletion,"function");
   return{provider:"heygen",supported:true,createTranslation:async()=>({}),completeTranslation:async()=>{},renewTranslationCompletion:async()=>{}};
  }}),/submission adapter and lease-fenced completion lifecycle together/);
});

test("Neon runtime requires independent HeyGen translation and worker gates before enabling its completion worker",async()=>{
 const pool={async query(){throw new Error("gates must fail before readiness I/O");},async end(){}};
 const complete=async()=>({status:"completed"});
 const renew=async()=>true;
 const adapter={provider:"heygen",supported:true,createTranslation:async()=>({}),
  completeTranslation:complete,completeClaimedTranslation:complete,renewTranslationCompletion:renew};
 await assert.rejects(()=>createNeonStagingRuntime({env:{...env,HEYGEN_TRANSLATION_ENABLED:"true",HEYGEN_TRANSLATION_ALLOW_REMOTE:"true"},pool,workflowTranslationAdapter:adapter,
  workflowTranslationWorkerEnabled:true,workflowTranslationWorkerId:"heygen-worker",
  workflowTranslationRepository:{registerTask:async()=>{},getTasksByNode:async()=>[],claimNextCompletion:async()=>null,
   finishCompletion:async()=>{},finishNodeSettlement:async()=>true,checkReadiness:async()=>({ready:true})}}),/explicit worker gate/);
});
