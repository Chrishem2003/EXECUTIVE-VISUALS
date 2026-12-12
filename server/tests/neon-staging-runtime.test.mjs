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
  assert.equal(calls.length, 7, "legacy adapters plus combined execution/queue, asset and provider-operation readiness probes");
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

test("Core PostgreSQL workspace context overrides Supabase document reads in the staging runtime",async()=>{
 const ownerId="11111111-1111-4111-8111-111111111111";
 const projectId="22222222-2222-4222-8222-222222222222";
 const workspaceReads=[];
 let timelineWorkspaceContext=null;
 const pool={
  async query(){return{rows:[]};},
  async connect(){return{async query(sql,values=[]){
   if(sql==="BEGIN"||sql==="COMMIT"||sql==="ROLLBACK")return{rows:[]};
   if(sql.includes("set_config('app.current_user_id'"))return{rows:[{set_config:ownerId}]};
   if(sql.includes("FROM executive_visuals_core.projects")){
    return{rows:[{id:projectId,owner_id:ownerId,name:"Staging project",description:"",settings_json:"{}",revision:1,created_at:"2026-01-01",updated_at:"2026-01-01",archived_at:null}]};
   }
   if(sql.includes("FROM executive_visuals_core.project_workspace_documents")){
    workspaceReads.push({sql,values});
    return{rows:[{project_id:projectId,revision:9,document_json:"{\"timeline\":{\"tracks\":[]}}",updated_at:"2026-01-01"}]};
   }
   throw new Error("Unexpected Core PostgreSQL query: "+sql);
  },release(){}};},
  async end(){}
 };
 const runtime=await createNeonStagingRuntime({
  env:{...env,CORE_POSTGRES_PROJECTS_ENABLED:"true"},pool,
  workflowWorkspaceContext:async()=>{throw new Error("Supabase workspace document source must not be called.");},
  createWorkflowTimelineAdapter:async args=>{
   timelineWorkspaceContext=args.timelineWorkspaceContext;
   return{provider:"ffmpeg",supported:true,supportedKinds:["timeline"],async execute(){}};
  }
 });
 assert.equal(typeof timelineWorkspaceContext,"function");
 const workspace=await timelineWorkspaceContext({ownerId,projectId});
 assert.deepEqual(workspace,{projectId,revision:9,document:{timeline:{tracks:[]}}});
 assert.equal(workspaceReads.length,1);
 const denied=await timelineWorkspaceContext({ownerId:"33333333-3333-4333-8333-333333333333",projectId});
 assert.equal(denied,null,"a project owned by another tenant must not be exposed through the workspace resolver");
 assert.equal(workspaceReads.length,1,"the document read must not run after the owner check fails");
 await runtime.close();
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

  storageReady = true;
  const ready = await runtime.checkReadiness();
  assert.equal(ready.workerReady, true);
  assert.equal(ready.videoWorker.running, false);
  assert.equal(ready.videoWorker.eventPrefix, "video.worker");
  assert.equal(ready.videoWorker.startedAt, null);

  assert.deepEqual(await runtime.startVideoWorker(), { started: true });
  const running = await runtime.checkReadiness();
  assert.equal(running.videoWorker.running, true);
  assert.equal(running.videoWorker.eventPrefix, "video.worker");
  assert.equal(typeof running.videoWorker.startedAt, "string");
  assert.equal(running.videoWorker.stoppedAt, null);
  assert.match(running.videoWorker.lastEventType, /^video\.worker\.(started|recovery_failed|recovery_completed|cycle_failed|cycle_completed)$/);
  assert.equal(Number.isNaN(Date.parse(running.videoWorker.lastEventAt)), false);

  assert.equal((await runtime.stopVideoWorker()).stopped, true);
  const stopped = await runtime.checkReadiness();
  assert.equal(stopped.videoWorker.running, false);
  assert.equal(stopped.videoWorker.lastEventType, "video.worker.stopped");
  assert.equal(stopped.videoWorker.nextRecoveryAt, null);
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

test("wires reviewer cancellation authorization through the composed Neon runtime without granting editor writes",async()=>{
 const ownerId="123e4567-e89b-42d3-a456-426614174000";
 const reviewerId="223e4567-e89b-42d3-a456-426614174000";
 const projectId="323e4567-e89b-42d3-a456-426614174000";
 const workflowId="423e4567-e89b-42d3-a456-426614174000";
 const runId="523e4567-e89b-42d3-a456-426614174000";
 const jobId="623e4567-e89b-42d3-a456-426614174000";
 const queries=[],authorization=[],audits=[];
 const pool={async query(sql,values=[]){
  queries.push({sql,values});
  if(sql.includes("get_workflow_execution_scope_v1")){
   return{rows:[{scope:{id:runId,workflowId,ownerId,projectId,status:"running"}}]};
  }
  if(sql.includes("cancel_workflow_execution_v1")){
   return{rows:[{run_id:runId,job_id:jobId,status:"cancellation_requested",
    cancellation_requested:true,replayed:false,reason:"cancellation_requested"}]};
  }
  return{rows:[]};
 },async end(){}};
 const runtime=await createNeonStagingRuntime({env,pool,
  workflowAuthorizeProjectWrite:async input=>{authorization.push(["write",input]);return false;},
  workflowAuthorizeProjectApproval:async input=>{authorization.push(["review",input]);return true;},
  workflowAudit:async(...args)=>audits.push(args)
 });
 const result=await runtime.workflowExecutionApplication.cancel({
  runId,actorId:reviewerId,cancellationKey:"reviewer-runtime-500"
 });
 assert.equal(result.status,202);
 assert.equal(result.body.status,"cancellation_requested");
 assert.deepEqual(authorization,[["review",{actorId:reviewerId,projectId}]]);
 assert.equal(queries.length,2);
 assert.ok(queries[0].sql.includes("get_workflow_execution_scope_v1"));
 assert.ok(queries[1].sql.includes("cancel_workflow_execution_v1"));
 assert.equal(audits.length,1);
 await runtime.close();

 const deniedQueries=[],deniedAuthorization=[];
 const deniedPool={async query(sql,values=[]){
  deniedQueries.push({sql,values});
  if(sql.includes("get_workflow_execution_scope_v1")){
   return{rows:[{scope:{id:runId,workflowId,ownerId,projectId,status:"running"}}]};
  }
  return{rows:[]};
 },async end(){}};
 const deniedRuntime=await createNeonStagingRuntime({env,pool:deniedPool,
  workflowAuthorizeProjectWrite:async input=>{deniedAuthorization.push(["write",input]);return false;},
  workflowAuthorizeProjectApproval:async input=>{deniedAuthorization.push(["review",input]);return false;}
 });
 const denied=await deniedRuntime.workflowExecutionApplication.cancel({
  runId,actorId:reviewerId,cancellationKey:"reviewer-runtime-denied"
 });
 assert.equal(denied.status,404);
 assert.deepEqual(deniedAuthorization,[["review",{actorId:reviewerId,projectId}]]);
 assert.equal(deniedQueries.length,1,"unauthorized reviewer must not reach the durable cancellation RPC");
 await deniedRuntime.close();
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
   assert.equal(context.queue,context.repository,"worker claim/lease and workflow execution state must share one lifecycle facade");
   assert.equal(typeof context.workflowAssets.get,"function");
   assert.equal(typeof context.workflowProviderOperations.beginOperation,"function");
   assert.equal(typeof context.workflowDubbingRepository.getDubbingTaskByNode,"function");
   assert.equal(typeof context.authorizeJob,"function");
   assert.equal(context.audioAdapter,audioAdapter,"the governed audio adapter must be passed into the node-executor factory");
   return async()=>({ok:true});
  }
 });
 assert.equal(typeof runtime.workflowWorker.runCycle,"function");
 assert.equal(typeof runtime.workflowLifecycle.create,"function");
 assert.equal(typeof runtime.workflowLifecycle.claim,"function");
 assert.equal(typeof runtime.workflowLifecycle.finalizeFinancials,"function");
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


test("composes ElevenLabs speech with the durable provider-operation journal before any provider submission",async()=>{
 const runId="11111111-1111-4111-8111-111111111111",jobId="22222222-2222-4222-8222-222222222222";
 const ownerId="33333333-3333-4333-8333-333333333333",projectId="44444444-4444-4444-8444-444444444444";
 const operationId="55555555-5555-4555-8555-555555555555",assetId="66666666-6666-4666-8666-666666666666";
 const requestHash="a".repeat(64),queries=[];
 const pool={async query(sql,values=[]){
  queries.push({sql,values});
  if(sql.includes("begin_workflow_provider_operation_v1"))return{rows:[{operation_id:operationId,state:"new",result:null,replayed:false}]};
  if(sql.includes("mark_workflow_provider_operation_submitting_v1"))return{rows:[{recorded:true}]};
  if(sql.includes("record_workflow_provider_operation_submission_v1"))return{rows:[{recorded:true}]};
  if(sql.includes("complete_workflow_provider_operation_v1"))return{rows:[{completed:true}]};
  if(sql.includes("get_workflow_provider_operation_v1"))return{rows:[{operation:{
   id:operationId,runId,jobId,ownerId,projectId,nodeId:"speech-1",provider:"elevenlabs",
   model:"eleven_multilingual_v2",operation:"speech",providerRequestId:"elevenlabs-request-1",state:"submitted",
   rateCardSnapshot:{provider:"elevenlabs",model:"eleven_multilingual_v2",currency:"USD",version:"speech-v1",
    billingUnit:"character_block",sourceType:"admin_verified",verificationStatus:"admin_attested",
    sourceReference:"test-only reviewed rate card",sourceUrl:"https://elevenlabs.io/pricing/api",
    sourceCheckedAt:"2026-12-07T00:00:00.000Z",sourceFingerprint:requestHash,
    effectiveFrom:"2026-01-01T00:00:00.000Z",effectiveTo:null,verifiedAt:"2026-12-07T00:00:00.000Z",
    sourceFreshnessMaxDays:365,rates:{characterBlockMinor:8}}
  }}]};
  if(sql.includes("to_regclass"))return{rows:[{database_name:"neondb",jobs_ready:true,events_ready:true}]};
  if(sql.includes("get_video_financial_readiness_v1"))return{rows:[{schema_ready:true,credit_ledger_ready:true,budget_ready:true,cost_ledger_ready:true,customer_credit_settlement_ready:true}]};
  if(sql.includes("to_regprocedure"))return{rows:[{atomic_video_enqueue_ready:true}]};
  return{rows:[]};
 },async end(){}};
 let audioAdapter;
 const workerEnv={...env,NEON_STAGING_WORKER_PROCESS_ENABLED:"true",NEON_WORKFLOW_WORKER_ENABLED:"true",
  ELEVENLABS_ENABLED:"true",ELEVENLABS_ALLOW_REMOTE:"true",ELEVENLABS_API_KEY:"test-only-never-submitted"};
 const runtime=await createNeonStagingRuntime({env:workerEnv,pool,workerId:"audio-journal-test",workerAuthorizeJob:async()=>true,
  workflowAudioAdapterOptions:async runtimeContext=>{
   assert.equal(typeof runtimeContext.workflowProviderOperations.beginOperation,"function");
   assert.equal(typeof runtimeContext.workflowAssets.register,"function");
   assert.equal(typeof runtimeContext.workflowExecutions.getFinancialSettlementContext,"function");
   assert.equal(typeof runtimeContext.workflowDubbingRepository.getDubbingFinancialEvidence,"function");
   return {gateway:{generateSpeech:async()=>({buffer:Buffer.from("ID3audio"),mediaType:"audio/mpeg",extension:"mp3",characterCost:12,requestId:"elevenlabs-request-1"}),
    generateSoundEffect:async()=>({buffer:Buffer.from("ID3audio"),mediaType:"audio/mpeg",extension:"mp3",requestId:"elevenlabs-request-2"}),
    createDubbing:async()=>({projectId:"dubbing-project-1",languageId:"es",targetLanguage:"es",status:"queued"}),
    getDubbingProject:async()=>({status:"completed"}),getDubbingLanguage:async()=>({status:"completed",outputs:{}}),
    downloadDubbingOutput:async()=>({buffer:Buffer.from("ID3audio"),text:"",mediaType:"audio/mpeg",extension:"mp3"})},
   authorizeJob:async()=>true,
   verifyEstimate:async()=>({verified:true,currency:"USD",maximumUsd:0.12,requestHash,rateCardSnapshot:{
    provider:"elevenlabs",model:"eleven_multilingual_v2",currency:"USD",version:"speech-v1",billingUnit:"character_block",
    sourceType:"admin_verified",verificationStatus:"admin_attested",sourceReference:"test-only reviewed rate card",
    sourceUrl:"https://elevenlabs.io/pricing/api",sourceCheckedAt:"2026-12-07T00:00:00.000Z",
    sourceFingerprint:requestHash,effectiveFrom:"2026-01-01T00:00:00.000Z",effectiveTo:null,
    verifiedAt:"2026-12-07T00:00:00.000Z",sourceFreshnessMaxDays:365,rates:{characterBlockMinor:8}
   }}),
   beginOperation:async()=>({state:"new"}),
   markSubmitting:async()=>({recorded:true}),
   recordSubmission:async()=>({recorded:true}),
   publishAudioAsset:async()=>({assetId}),
   resolveActualCost:async()=>({amount:0.12,currency:"USD",evidenceId:"elevenlabs-request-1",evidenceReference:"elevenlabs:tts:request-1"}),
   settleOperation:async()=>({settled:true}),
   resolveSourceAsset:async()=>({buffer:Buffer.from("source"),filename:"source.mp3",mimeType:"audio/mpeg",durationSeconds:4})
   };
  },
  createWorkflowNodeExecutor:async context=>{audioAdapter=context.audioAdapter;assert.equal(typeof context.workflowProviderOperations.beginOperation,"function");return async()=>({ok:true});}
 });
 assert.equal(typeof audioAdapter.generateSpeech,"function");
 const result=await audioAdapter.generateSpeech({ownerId,projectId,job:{id:jobId},run:{id:runId},
  node:{id:"speech-1",kind:"audio.speech.generate"},text:"Hello world",voiceId:"voice-1",
  estimate:{},idempotencyKey:"workflow:"+runId+":speech-1"});
 assert.equal(result.submissionState,"completed");
 assert.equal(result.evidenceType,"provider_task_receipt");
 assert.deepEqual(result.usage,{characterCount:12});
 assert.equal(result.assetId,assetId);
 assert.equal(queries.filter(x=>x.sql.includes("begin_workflow_provider_operation_v1")).length,1);
 assert.equal(queries.filter(x=>x.sql.includes("mark_workflow_provider_operation_submitting_v1")).length,1);
 assert.equal(queries.filter(x=>x.sql.includes("record_workflow_provider_operation_submission_v1")).length,1);
 assert.equal(queries.filter(x=>x.sql.includes("complete_workflow_provider_operation_v1")).length,1);
 await runtime.close();
});

test("refuses workflow worker composition without an explicit financial settlement resolver",async()=>{
 const pool={async query(){throw new Error("worker composition must fail before database I/O");},async end(){}};
 await assert.rejects(createNeonStagingRuntime({
  env:{...env,NEON_WORKFLOW_WORKER_ENABLED:"true",NEON_STAGING_WORKER_PROCESS_ENABLED:"true"},
  pool,workerId:"workflow-settlement-gate-test",workerAuthorizeJob:async()=>true,
  createWorkflowNodeExecutor:async()=>async()=>({ok:true})
 }),/explicit financial settlement resolver/);
});

test("workflow worker cannot start until the private object storage readiness probe passes",async()=>{
 const pool={async query(){return{rows:[]};},async end(){}};
 const storage={async checkReadiness(){return{ready:false,provider:"private-test-storage"};}};
 const runtime=await createNeonStagingRuntime({
  env:{...env,NEON_WORKFLOW_WORKER_ENABLED:"true",NEON_STAGING_WORKER_PROCESS_ENABLED:"true"},
  pool,storage,includeStorage:true,workerId:"workflow-storage-gate-test",workerAuthorizeJob:async()=>true,
  workflowSettlementResolver:async()=>({actualCredits:0,providerEvidence:[]}),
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


test("Neon runtime composes a governed quality adapter exactly once and rejects ambiguous registration", async () => {
  const pool = {
    async query(sql) {
      if (sql.includes("to_regclass")) return { rows: [{ database_name: "neondb", jobs_ready: true, events_ready: true }] };
      if (sql.includes("get_video_financial_readiness_v1")) return { rows: [{ schema_ready: true, credit_ledger_ready: true, budget_ready: true, cost_ledger_ready: true, customer_credit_settlement_ready: true }] };
      if (sql.includes("to_regprocedure")) return { rows: [{ atomic_video_enqueue_ready: true }] };
      throw new Error("Unexpected query");
    },
    async end() {}
  };
  let factoryCalls = 0;
  const adapter = { provider: "ffmpeg", supported: true, supportedKinds: ["quality-check"], async execute() {} };
  const runtime = await createNeonStagingRuntime({
    env, pool,
    createWorkflowQualityAdapter: async context => {
      factoryCalls++;
      assert.equal(typeof context.assets.get, "function");
      assert.equal(typeof context.executions.create, "function");
      return adapter;
    }
  });
  assert.equal(factoryCalls, 1);
  assert.equal(runtime.workflowQualityAdapter, adapter);
  await runtime.close();

  await assert.rejects(createNeonStagingRuntime({
    env, pool,
    workflowQualityAdapter: adapter,
    createWorkflowQualityAdapter: async () => adapter
  }), /either a prebuilt workflow quality adapter or its staging factory/);
});

test("all workflow adapters receive the unified lifecycle repository rather than the raw execution store",async()=>{
 const pool={async query(){return{rows:[]};},async end(){}};
 const contexts={};
 const media={provider:"ffmpeg",supported:true,supportedKinds:["media"],async execute(){}};
 const quality={provider:"ffmpeg",supported:true,supportedKinds:["quality-check"],async execute(){}};
 const timeline={provider:"ffmpeg",supported:true,supportedKinds:["timeline"],async execute(){}};
 const runtime=await createNeonStagingRuntime({env,pool,
  createWorkflowMediaAdapter:async context=>{contexts.media=context;return media;},
  createWorkflowQualityAdapter:async context=>{contexts.quality=context;return quality;},
  createWorkflowTimelineAdapter:async context=>{contexts.timeline=context;return timeline;}
 });
 assert.ok(runtime.workflowLifecycle);
 for(const [name,context] of Object.entries(contexts)){
  assert.equal(context.executions,runtime.workflowLifecycle,name+" adapter must use the shared lifecycle facade");
  assert.equal(typeof context.executions.create,"function");
  assert.equal(typeof context.executions.getScope,"function");
  assert.equal(typeof context.executions.setNodeState,"function");
 }
 assert.equal(runtime.workflowMediaAdapter,media);
 assert.equal(runtime.workflowQualityAdapter,quality);
 assert.equal(runtime.workflowTimelineAdapter,timeline);
 await runtime.close();
});

test("Neon runtime composes one governed timeline adapter and rejects ambiguous registration",async()=>{
 const pool={async query(sql){
  if(sql.includes("to_regclass"))return{rows:[{database_name:"neondb",jobs_ready:true,events_ready:true}]};
  if(sql.includes("get_video_financial_readiness_v1"))return{rows:[{schema_ready:true,credit_ledger_ready:true,budget_ready:true,cost_ledger_ready:true,customer_credit_settlement_ready:true}]};
  if(sql.includes("to_regprocedure"))return{rows:[{atomic_video_enqueue_ready:true}]};
  throw new Error("Unexpected query");
 },async end(){}};
 let factoryCalls=0;
 const adapter={provider:"ffmpeg",supported:true,supportedKinds:["timeline"],async execute(){}};
 const timelineWorkspaceContext=async()=>({projectId:"223e4567-e89b-42d3-a456-426614174000",document:{}});
 const runtime=await createNeonStagingRuntime({env,pool,workflowTimelineWorkspaceContext:timelineWorkspaceContext,
  createWorkflowTimelineAdapter:async context=>{
   factoryCalls++;
   assert.equal(typeof context.assets.get,"function");
   assert.equal(typeof context.executions.create,"function");
   assert.equal(context.timelineWorkspaceContext,timelineWorkspaceContext);
   return adapter;
  }});
 assert.equal(factoryCalls,1);
 assert.equal(runtime.workflowTimelineAdapter,adapter);
 await runtime.close();
 await assert.rejects(()=>createNeonStagingRuntime({env,pool,workflowTimelineAdapter:adapter,
  createWorkflowTimelineAdapter:async()=>adapter}),/either a prebuilt workflow timeline adapter or its staging factory/);
});


test("Neon workflow dispatch stays blocked until every SQLite-backed API lifecycle dependency is ported",async()=>{
 const cutoverEnv={...env,CLOUD_WORKFLOWS_POSTGRES_ENABLED:"true",
  NEON_WORKFLOW_WORKER_RELEASE_READY:"true",NEON_WORKFLOW_EXECUTION_DISPATCH_ENABLED:"true"};
 const pool={
  async query(sql){
   if(sql.includes("workflow_runs"))return{rows:[{
    role_name:"executive_visuals_api_login",
    runs_ready:true,nodes_ready:true,create_ready:true,read_ready:true,list_ready:true,
    resume_ready:true,run_state_ready:true,node_state_ready:true,cancel_ready:true,
    usage_table_ready:true,usage_record_ready:true,worker_usage_allowed:true,api_usage_allowed:false,
    api_create_allowed:true,api_read_allowed:true,api_list_allowed:true,api_resume_allowed:true,
    api_cancel_allowed:true,worker_run_allowed:false,worker_node_allowed:false
   }]};
   if(sql.includes("workflow_assets"))return{rows:[{table_ready:true,register_ready:true,get_ready:true,quarantine_ready:true}]};
   if(sql.includes("get_video_financial_readiness_v1"))return{rows:[{
    schema_ready:true,credit_ledger_ready:true,budget_ready:true,cost_ledger_ready:true,
    customer_credit_settlement_ready:true
   }]};
   if(sql.includes("to_regprocedure"))return{rows:[{atomic_video_enqueue_ready:true}]};
   if(sql.includes("to_regclass"))return{rows:[{database_name:"neondb",jobs_ready:true,events_ready:true}]};
   throw new Error("Unexpected readiness query: "+sql);
  },
  async end(){}
 };
 const runtime=await createNeonStagingRuntime({
  env:cutoverEnv,pool,
  workspaceDocuments:{async getWorkspaceDocument(){return{
   projectId:"123e4567-e89b-42d3-a456-426614174000",revision:1,document:{}
  };}},
  storage:{async checkReadiness(){return{ready:true};},async verifyObject(){}}
 });
 const status=await runtime.checkReadiness();
 const blockers=status.workflowExecution.blockers;
 for(const blocker of [
  "SQLITE_WORKFLOW_EXECUTOR_NOT_PORTED",
  "SQLITE_WORKFLOW_RUN_STATE_NOT_PORTED",
  "SQLITE_WORKFLOW_QUEUE_NOT_PORTED",
  "SQLITE_WORKFLOW_APPROVALS_NOT_PORTED",
  "SQLITE_WORKFLOW_ASSET_AUTHORIZATION_NOT_PORTED",
  "SQLITE_WORKFLOW_USAGE_ACCOUNTING_NOT_PORTED"
 ])assert.ok(blockers.includes(blocker),"missing explicit blocker: "+blocker);
 assert.equal(status.workflowExecution.dispatchReady,false);
 assert.equal(status.workflowExecution.blocker,"SQLITE_WORKFLOW_EXECUTOR_NOT_PORTED");
 await runtime.close();
});
