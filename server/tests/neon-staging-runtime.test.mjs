import test from "node:test";
import assert from "node:assert/strict";
import { createNeonStagingRuntime } from "../neon-staging-runtime.mjs";

const env = {
  NEON_STAGING_RUNTIME_ENABLED: "true",
  NEON_STAGING_BRANCH_NAME: "executive-visuals-staging",
  NEON_DATABASE_URL: "postgresql://ev:secret@ep-staging-pooler.us-east-2.aws.neon.tech/neondb?sslmode=require"
};

test("composes durable workflow execution storage but never advertises dispatch before executor integration",async()=>{
 const pool={async query(sql){
  if(sql.includes("workflow_runs"))return{rows:[{role_name:"executive_visuals_api_login",runs_ready:true,nodes_ready:true,create_ready:true,read_ready:true,list_ready:true,resume_ready:true,run_state_ready:true,node_state_ready:true,api_create_allowed:true,api_read_allowed:true,api_list_allowed:true,api_resume_allowed:true,worker_run_allowed:false,worker_node_allowed:false}]};
  if(sql.includes("workflow_assets"))return{rows:[{table_ready:true,register_ready:true,get_ready:true,quarantine_ready:true}]};
  if(sql.includes("to_regclass"))return{rows:[{database_name:"neondb",jobs_ready:true,events_ready:true}]};
  if(sql.includes("get_video_financial_readiness_v1"))return{rows:[{schema_ready:true,credit_ledger_ready:true,budget_ready:true,cost_ledger_ready:true,customer_credit_settlement_ready:true}]};
  if(sql.includes("to_regprocedure"))return{rows:[{atomic_video_enqueue_ready:true}]};
  throw new Error("Unexpected query: "+sql);
 },async end(){}};
 const runtime=await createNeonStagingRuntime({env,pool});
 assert.equal(typeof runtime.workflowExecutions.create,"function");
 assert.equal(typeof runtime.workflowExecutions.get,"function");
 assert.equal(typeof runtime.workflowExecutions.resumeAfterApproval,"function");
 assert.equal(typeof runtime.workflowExecutions.setRunState,"function");
 assert.equal(typeof runtime.workflowExecutions.setNodeState,"function");
 const status=await runtime.checkReadiness();
 assert.equal(status.workflowExecution.storageReady,true);
 assert.equal(status.workflowExecution.runtimeReady,false);
 assert.equal(status.workflowExecution.dispatchReady,false);
 assert.equal(status.workflowExecution.blocker,"NEON_WORKFLOW_WORKER_DISABLED");
 assert.ok(status.workflowExecution.blockers.includes("SQLITE_WORKFLOW_DEFINITIONS_NOT_PORTED"));
 assert.ok(status.workflowExecution.blockers.includes("NEON_WORKFLOW_WORKER_DISABLED"));
 await runtime.close();
});

test("clears the SQLite workflow-definition blocker only when Supabase definition storage is explicitly enabled",async()=>{
 const pool={async query(sql){
  if(sql.includes("workflow_runs"))return{rows:[{role_name:"executive_visuals_api_login",runs_ready:true,nodes_ready:true,create_ready:true,read_ready:true,list_ready:true,resume_ready:true,run_state_ready:true,node_state_ready:true,api_create_allowed:true,api_read_allowed:true,api_list_allowed:true,api_resume_allowed:true,worker_run_allowed:false,worker_node_allowed:false}]};
  if(sql.includes("workflow_assets"))return{rows:[{table_ready:true,register_ready:true,get_ready:true,quarantine_ready:true}]};
  if(sql.includes("to_regclass"))return{rows:[{database_name:"neondb",jobs_ready:true,events_ready:true}]};
  if(sql.includes("get_video_financial_readiness_v1"))return{rows:[{schema_ready:true,credit_ledger_ready:true,budget_ready:true,cost_ledger_ready:true,customer_credit_settlement_ready:true}]};
  if(sql.includes("to_regprocedure"))return{rows:[{atomic_video_enqueue_ready:true}]};
  throw new Error("Unexpected query: "+sql);
 },async end(){}};
 const runtime=await createNeonStagingRuntime({env:{...env,CLOUD_WORKFLOWS_POSTGRES_ENABLED:"true"},pool});
 const status=await runtime.checkReadiness();
 assert.equal(status.workflowExecution.dispatchReady,false);
 assert.ok(!status.workflowExecution.blockers.includes("SQLITE_WORKFLOW_DEFINITIONS_NOT_PORTED"));
 assert.ok(status.workflowExecution.blockers.includes("NEON_WORKFLOW_WORKER_DISABLED"));
 await runtime.close();
});

test("workflow runtime reports privilege drift separately from a missing migration",async()=>{
 const pool={async query(sql){
  if(sql.includes("workflow_runs"))return{rows:[{role_name:"executive_visuals_api_login",runs_ready:true,nodes_ready:true,create_ready:true,read_ready:true,list_ready:true,resume_ready:true,run_state_ready:true,node_state_ready:true,api_create_allowed:true,api_read_allowed:true,api_list_allowed:true,api_resume_allowed:true,worker_run_allowed:true,worker_node_allowed:false}]};
  if(sql.includes("workflow_assets"))return{rows:[{table_ready:true,register_ready:true,get_ready:true,quarantine_ready:true}]};
  if(sql.includes("to_regclass"))return{rows:[{database_name:"neondb",jobs_ready:true,events_ready:true}]};
  if(sql.includes("get_video_financial_readiness_v1"))return{rows:[{schema_ready:true,credit_ledger_ready:true,budget_ready:true,cost_ledger_ready:true,customer_credit_settlement_ready:true}]};
  if(sql.includes("to_regprocedure"))return{rows:[{atomic_video_enqueue_ready:true}]};
  throw new Error("Unexpected query: "+sql);
 },async end(){}};
 const runtime=await createNeonStagingRuntime({env,pool});
 const status=await runtime.checkReadiness();
 assert.equal(status.workflowExecution.storageReady,false);
 assert.equal(status.workflowExecution.blocker,"NEON_WORKFLOW_ROLE_PRIVILEGES_INVALID");
 await runtime.close();
});

test("workflow execution readiness remains isolated from other Neon runtime readiness",async()=>{
 const pool={async query(sql){
  if(sql.includes("workflow_runs"))return{rows:[{role_name:"executive_visuals_api_login",runs_ready:false,nodes_ready:false,create_ready:false,read_ready:false,list_ready:false,resume_ready:false,run_state_ready:false,node_state_ready:false,api_create_allowed:false,api_read_allowed:false,api_list_allowed:false,api_resume_allowed:false,worker_run_allowed:false,worker_node_allowed:false}]};
  if(sql.includes("workflow_assets"))return{rows:[{table_ready:true,register_ready:true,get_ready:true,quarantine_ready:true}]};
  if(sql.includes("to_regclass"))return{rows:[{database_name:"neondb",jobs_ready:true,events_ready:true}]};
  if(sql.includes("get_video_financial_readiness_v1"))return{rows:[{schema_ready:true,credit_ledger_ready:true,budget_ready:true,cost_ledger_ready:true,customer_credit_settlement_ready:true}]};
  if(sql.includes("to_regprocedure"))return{rows:[{atomic_video_enqueue_ready:true}]};
  throw new Error("Unexpected query: "+sql);
 },async end(){}};
 const runtime=await createNeonStagingRuntime({env,pool});
 const status=await runtime.checkReadiness();
 assert.equal(status.ready,true);
 assert.equal(status.workflowExecution.storageReady,false);
 assert.equal(status.workflowExecution.dispatchReady,false);
 assert.equal(status.workflowExecution.blocker,"NEON_WORKFLOW_MIGRATION_NOT_READY");
 await runtime.close();
});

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
      if (sql.includes("workflow_assets")) return { rows: [{ table_ready: true, register_ready: true, get_ready: true, quarantine_ready: true }] };
      if (sql.includes("to_regclass")) return { rows: [{ database_name: "neondb", jobs_ready: true, events_ready: true }] };
      if (sql.includes("get_video_financial_readiness_v1")) return { rows: [{ schema_ready: true, credit_ledger_ready: true, budget_ready: true, cost_ledger_ready: true, customer_credit_settlement_ready: true }] };
      if (sql.includes("to_regprocedure")) return { rows: [{ atomic_video_enqueue_ready: true }] };
      throw new Error("Unexpected query");
    },
    async end() { ended++; }
  };
  const runtime = await createNeonStagingRuntime({ env, pool });
  assert.equal(runtime.backend, "neon-postgres");
  assert.equal(runtime.branch, "executive-visuals-staging");
  assert.equal(typeof runtime.queue.claim, "function");
  assert.equal(typeof runtime.submissions.prepare, "function");
  assert.equal(typeof runtime.financials.reserve, "function");
  assert.equal(typeof runtime.customerCredits.settleJob, "function");
  assert.equal(typeof runtime.videoEnqueue.enqueueVideoGenerationJob, "function");
  assert.equal(calls.length, 0, "composition must not perform I/O");

  const status = await runtime.checkReadiness();
  assert.equal(status.ready, true);
  assert.equal(status.queue.ready, true);
  assert.equal(status.financials.ready, true);
  assert.equal(status.videoEnqueue.ready, true);
  assert.equal(calls.length, 8);
  assert.equal(typeof runtime.batch178Repositories.audio.recordDubbingSubmission, "function");
  assert.equal(status.batch178Persistence.ready, false, "Batch 178 persistence remains gated until its owner-RLS migration is applied and verified");

  await runtime.close();
  await runtime.close();
  assert.equal(ended, 1);
  await assert.rejects(() => runtime.checkReadiness(), /closed/);
});

test("readiness includes private storage when an adapter is explicitly supplied", async () => {
  const pool = {
    async query(sql) {
      if (sql.includes("workflow_assets")) return { rows: [{ table_ready: true, register_ready: true, get_ready: true, quarantine_ready: true }] };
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
  await runtime.close();
});


test("Neon runtime exposes the multi-shot approval bridge only with an explicit server credit quote policy", async () => {
  const pool = {
    async query(sql) {
      if (sql.includes("video_generation_approvals")) return { rows: [{ approvals_ready: true, shots_ready: true }] };
      if (sql.includes("workflow_assets")) return { rows: [{ table_ready: true, register_ready: true, get_ready: true, quarantine_ready: true }] };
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
      if (sql.includes("workflow_assets")) return { rows: [{ table_ready: true, register_ready: true, get_ready: true, quarantine_ready: true }] };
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
      if (sql.includes("workflow_assets")) return { rows: [{ table_ready: true, register_ready: true, get_ready: true, quarantine_ready: true }] };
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
      if (sql.includes("workflow_assets")) return { rows: [{ table_ready: true, register_ready: true, get_ready: true, quarantine_ready: true }] };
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
      if (sql.includes("workflow_assets")) return { rows: [{ table_ready: true, register_ready: true, get_ready: true, quarantine_ready: true }] };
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

test("dedicated worker runtime accepts only the separate worker login URL", async () => {
  let poolOptions;
  class FakePool {
    constructor(options) { poolOptions = options; }
    async query() { return { rows: [] }; }
    async end() {}
  }
  const workerUrl = "postgresql://executive_visuals_worker_login:worker-secret@ep-floral-bird-bew4kq75-pooler.c-9.us-east-2.aws.neon.tech/executive_visuals_clean?sslmode=require";
  const workerEnv = {
    ...env,
    NEON_STAGING_WORKER_PROCESS_ENABLED: "true",
    NEON_STAGING_BRANCH_NAME: "staging",
    NEON_STAGING_PROJECT_ID: "hidden-boat-85273783",
    NEON_STAGING_BRANCH_ID: "br-rapid-cherry-bemy096c",
    NEON_STAGING_ENDPOINT_ID: "ep-floral-bird-bew4kq75",
    NEON_STAGING_DATABASE_NAME: "executive_visuals_clean",
    NEON_DATABASE_URL: workerUrl
  };
  const runtime = await createNeonStagingRuntime({ env: workerEnv, Pool: FakePool });
  assert.equal(new URL(poolOptions.connectionString).username, "executive_visuals_worker_login");
  assert.equal(runtime.identity.databaseName, "executive_visuals_clean");
  await runtime.close();
});

test("composes the fenced workflow worker only with an explicit worker role, executor and authorization callback",async()=>{
 const workerEnv={...env,NEON_STAGING_WORKER_PROCESS_ENABLED:"true",NEON_WORKFLOW_WORKER_ENABLED:"true",NEON_DATABASE_URL:"postgresql://executive_visuals_worker_login:worker-password@ep-staging-pooler.us-east-2.aws.neon.tech/neondb?sslmode=require"};
 const pool={async query(sql){
  if(sql.includes("workflow_runs"))return{rows:[{role_name:"executive_visuals_worker_login",runs_ready:true,nodes_ready:true,create_ready:true,read_ready:true,list_ready:true,resume_ready:true,run_state_ready:true,node_state_ready:true,api_create_allowed:false,api_read_allowed:false,api_list_allowed:false,api_resume_allowed:false,worker_run_allowed:true,worker_node_allowed:true}]};
  if(sql.includes("workflow_assets"))return{rows:[{table_ready:true,register_ready:true,get_ready:true,quarantine_ready:true}]};
  if(sql.includes("to_regclass"))return{rows:[{database_name:"neondb",jobs_ready:true,events_ready:true}]};
  if(sql.includes("get_video_financial_readiness_v1"))return{rows:[{schema_ready:true,credit_ledger_ready:true,budget_ready:true,cost_ledger_ready:true,customer_credit_settlement_ready:true}]};
  if(sql.includes("to_regprocedure"))return{rows:[{atomic_video_enqueue_ready:true}]};
  throw new Error("Unexpected query: "+sql);
 },async end(){}};
 const runtime=await createNeonStagingRuntime({env:workerEnv,pool,includeStorage:true,
  storage:{async checkReadiness(){return{ready:true};}},
  workerId:"workflow-worker-runtime-test",workerAuthorizeJob:async()=>true,
  createWorkflowNodeExecutor:async context=>{
   assert.equal(typeof context.queue.claim,"function");
   assert.equal(typeof context.repository.setNodeState,"function");
   assert.equal(typeof context.storage.checkReadiness,"function");
   assert.equal(typeof context.workflowAssets.get,"function");
   assert.equal(typeof context.financials.settleJob,"function");
   assert.equal(typeof context.authorizeJob,"function");
   return async()=>({ok:true});
  },enableBatch178Persistence:false});
 const status=await runtime.checkReadiness();
 assert.equal(typeof runtime.workflowWorker.runCycle,"function");
 assert.equal(status.workflowExecution.storageReady,true);
 assert.equal(status.workflowExecution.runtimeReady,true);
 assert.equal(status.workflowExecution.blocker,"NEON_WORKFLOW_DISPATCH_DISABLED");
 assert.equal(status.workflowExecution.dispatchReady,false);
 await runtime.close();
});

test("composes the built-in fail-closed Neon node executor without a custom factory",async()=>{
 const workerEnv={...env,NEON_STAGING_WORKER_PROCESS_ENABLED:"true",NEON_WORKFLOW_WORKER_ENABLED:"true"};
 const pool={async query(){return{rows:[]};},async end(){}};
 const runtime=await createNeonStagingRuntime({env:workerEnv,pool,workerId:"worker",workerAuthorizeJob:async()=>true});
 assert.equal(typeof runtime.workflowWorker.runCycle,"function");
 assert.equal(typeof runtime.workflowAssets.get,"function");
 await runtime.close();
});

test("API dispatch readiness requires the explicit external worker release assertion",async()=>{
 const pool={async query(sql){
  if(sql.includes("workflow_runs"))return{rows:[{role_name:"executive_visuals_api_login",runs_ready:true,nodes_ready:true,create_ready:true,read_ready:true,list_ready:true,resume_ready:true,run_state_ready:true,node_state_ready:true,api_create_allowed:true,api_read_allowed:true,api_list_allowed:true,api_resume_allowed:true,worker_run_allowed:false,worker_node_allowed:false}]};
  if(sql.includes("workflow_assets"))return{rows:[{table_ready:true,register_ready:true,get_ready:true,quarantine_ready:true}]};
  if(sql.includes("to_regclass"))return{rows:[{database_name:"neondb",jobs_ready:true,events_ready:true}]};
  if(sql.includes("get_video_financial_readiness_v1"))return{rows:[{schema_ready:true,credit_ledger_ready:true,budget_ready:true,cost_ledger_ready:true,customer_credit_settlement_ready:true}]};
  if(sql.includes("to_regprocedure"))return{rows:[{atomic_video_enqueue_ready:true}]};
  throw new Error("Unexpected query: "+sql);
 },async end(){}};
 const runtime=await createNeonStagingRuntime({env:{...env,NEON_WORKFLOW_WORKER_RELEASE_READY:"true",NEON_WORKFLOW_EXECUTION_DISPATCH_ENABLED:"true"},pool});
 const status=await runtime.checkReadiness();
 assert.equal(status.workflowExecution.runtimeReady,true);
 assert.equal(status.workflowExecution.dispatchReady,true);
 assert.equal(status.workflowExecution.blocker,null);
 await runtime.close();
});


test("Neon staging runtime composes the signed dubbing inbox worker only behind its explicit gate", async () => {
  const calls = [];
  let ended = 0, adapterContext = null;
  const pool = {
    async query(sql) {
      calls.push(sql);
      if (sql.includes("workflow_runs")) return { rows: [{ role_name: "executive_visuals_api_login", runs_ready: true, nodes_ready: true, create_ready: true, read_ready: true, list_ready: true, resume_ready: true, run_state_ready: true, node_state_ready: true, api_create_allowed: true, api_read_allowed: true, api_list_allowed: true, api_resume_allowed: true, worker_run_allowed: false, worker_node_allowed: false }] };
      if (sql.includes("workflow_assets")) return { rows: [{ table_ready: true, register_ready: true, get_ready: true, quarantine_ready: true }] };
      if (sql.includes("provider_webhook_inbox")) return { rows: [{ inbox_ready: true, targets_ready: true, ingest_ready: true, claim_ready: true, finish_ready: true, renew_ready: true }] };
      if (sql.includes("information_schema.columns")) return { rows: [{ audio: true, localization: true, vectors: true, audio_forced_rls: true, localization_forced_rls: true, vectors_forced_rls: true, audio_owner_policy: true, localization_owner_policy: true, vectors_owner_policy: true, audio_completion_claim: true, audio_completion_lease: true, audio_completion_checkpoint: true, audio_api_schema_usage: true, audio_worker_schema_usage: true }] };
      if (sql.includes("to_regclass")) return { rows: [{ database_name: "neondb", jobs_ready: true, events_ready: true }] };
      if (sql.includes("get_video_financial_readiness_v1")) return { rows: [{ schema_ready: true, credit_ledger_ready: true, budget_ready: true, cost_ledger_ready: true, customer_credit_settlement_ready: true }] };
      if (sql.includes("ingest_elevenlabs_dubbing_webhook")) return { rows: [{ inbox_ready: true, targets_ready: true, ingest_ready: true, claim_ready: true, finish_ready: true, renew_ready: true }] };
      if (sql.includes("to_regprocedure")) return { rows: [{ atomic_video_enqueue_ready: true }] };
      if (sql.includes("claim_elevenlabs_dubbing_webhook")) return { rows: [] };
      throw new Error("Unexpected query: " + sql);
    },
    async end() { ended++; }
  };
  const audioAdapter = { provider: "elevenlabs", async renewDubbingCompletion() { return true; }, async completeDubbing() { return { status: "completed", settled: true }; } };
  const runtime = await createNeonStagingRuntime({
    env: { ...env, ELEVENLABS_DUBBING_WEBHOOK_WORKER_ENABLED: "true" },
    pool,
    storage: { async checkReadiness() { return { ready: true }; } },
    workerId: "neon-worker-test",
    createDubbingWebhookAudioAdapter: async context => {
      adapterContext = context;
      return audioAdapter;
    },
    dubbingWebhookWorkerProcessOptions: { sleep: () => new Promise(() => {}) }
  });
  assert.equal(typeof adapterContext.pool.query, "function");
  assert.equal(adapterContext.workerId, "neon-worker-test-dubbing");
  assert.equal(adapterContext.customerCredits, runtime.financials);
  assert.equal(runtime.dubbingWebhookWorker.workerId, "neon-worker-test-dubbing");
  assert.equal(runtime.dubbingWebhookWorker.start, undefined, "the raw worker start method cannot bypass staging readiness");
  const readiness = await runtime.checkReadiness();
  assert.equal(readiness.dubbingWebhookWorker.ready, true);
  assert.equal(readiness.dubbingWebhookWorker.process.running, false);
  assert.deepEqual(await runtime.startDubbingWebhookWorker(), { started: true });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(runtime.dubbingWebhookWorker.status().running, true);
  await runtime.stopDubbingWebhookWorker();
  assert.equal(runtime.dubbingWebhookWorker.status().running, false);
  await runtime.close();
  assert.equal(ended, 1);
});

test("Neon staging runtime refuses to enable dubbing worker without a governed adapter factory", async () => {
  let ended = 0;
  const pool = {
    async query() { return { rows: [] }; },
    async end() { ended++; }
  };
  await assert.rejects(createNeonStagingRuntime({
    env: { ...env, ELEVENLABS_DUBBING_WEBHOOK_WORKER_ENABLED: "true" },
    pool
  }), /explicit governed audio-adapter composition/);
  assert.equal(ended, 0, "a supplied pool remains caller-owned when composition fails");
});

test("composes a separately gated Neon transformation worker and dispatches only approved tenant-scoped plans",async()=>{
 const planId="33333333-3333-4333-8333-333333333333";
 const ownerId="11111111-1111-4111-8111-111111111111";
 const projectId="22222222-2222-4222-8222-222222222222";
 const plan={id:planId,ownerId,projectId,sourceAssetId:"88888888-8888-4888-8888-888888888888",status:"approved",requestHash:"a".repeat(64),approval:{approvedAt:"2026-12-01T00:00:00Z",
  adapterId:"runway:aleph2",estimatedCostMicros:100,approvedBudgetMicros:150,currency:"USD"}};
 const calls=[];
 const pool={async query(sql,values){
  calls.push({sql,values});
  if(sql.includes("video_transformation_plans"))return{rows:[{plans_ready:true,tasks_ready:true,create_plan_ready:true,
   approve_plan_ready:true,reserve_task_ready:true,transition_task_ready:true,succeed_task_ready:true,get_task_ready:true,list_plan_ready:true}]};
  if(sql.includes("workflow_runs"))return{rows:[{role_name:"executive_visuals_api_login",runs_ready:true,nodes_ready:true,create_ready:true,
   read_ready:true,list_ready:true,resume_ready:true,run_state_ready:true,node_state_ready:true,api_create_allowed:true,
   api_read_allowed:true,api_list_allowed:true,api_resume_allowed:true,worker_run_allowed:false,worker_node_allowed:false}]};
  if(sql.includes("get_workflow_asset_v1"))return{rows:[{asset:{id:"88888888-8888-4888-8888-888888888888",ownerId,projectId,
   objectPath:ownerId+"/"+projectId+"/88888888-8888-4888-8888-888888888888/source.mp4",sha256:"a".repeat(64),
   byteSize:1024,mediaType:"video/mp4",state:"ready",metadata:{width:1920,height:1080}}}]};
  if(sql.includes("workflow_assets"))return{rows:[{table_ready:true,register_ready:true,get_ready:true,quarantine_ready:true}]};
  if(sql.includes("get_video_transformation_financial_readiness_v1"))return{rows:[{reservation_table_ready:true,cost_ledger_ready:true,
   settlement_receipt_ready:true,reserve_rpc_ready:true,settle_rpc_ready:true,release_rpc_ready:true}]};
  if(sql.includes("get_video_transformation_failure_reconciliation_readiness_v1"))return{rows:[{cost_record_rpc_ready:true,
   zero_cost_release_rpc_ready:true,cost_recorded_state_ready:true,multi_action_receipts_ready:true}]};
  if(sql.includes("get_video_financial_readiness_v1"))return{rows:[{schema_ready:true,credit_ledger_ready:true,budget_ready:true,
   cost_ledger_ready:true,customer_credit_settlement_ready:true}]};
  if(sql.includes("atomic_video_enqueue")||sql.includes("to_regprocedure"))return{rows:[{atomic_video_enqueue_ready:true}]};
  if(sql.includes("get_video_transformation_plan_v1"))return{rows:[{plan}]};
  if(sql.includes("enqueue_job_v1"))return{rows:[{job_id:"44444444-4444-4444-8444-444444444444",status:"queued",replayed:false}]};
  if(sql.includes("to_regclass"))return{rows:[{database_name:"neondb",jobs_ready:true,events_ready:true}]};
  throw new Error("Unexpected query: "+sql);
 },async end(){}};
 const adapter={id:"runway:aleph2",provider:"runway",model:"aleph2",capabilities:{operations:["object_replace"],preserves:["camera_motion","timing","composition","source_audio"],maxDurationSeconds:30,maxReferenceImages:4},
  async submit(){throw new Error("Provider execution must not occur during dispatch.");},
  async poll(){throw new Error("Provider execution must not occur during dispatch.");},
  async download(){throw new Error("Provider execution must not occur during dispatch.");}};
 const storage={async checkReadiness(){return{ready:true};}};
 const enabledEnv={...env,NEON_VIDEO_TRANSFORMATION_WORKER_ENABLED:"true",CLOUD_VIDEO_WORKER_ENABLED:"true",
  VIDEO_GATEWAY_ENABLED:"true",VIDEO_GATEWAY_ALLOW_REMOTE:"true"};
 const quoteCustomerCredits=({currency,amountMicros})=>currency==="USD"?Math.ceil(amountMicros*100/1_000_000):0;
 Object.defineProperties(quoteCustomerCredits,{creditsPerUsd:{value:100},policyVersion:{value:"neon-customer-credit-v1"}});
 const runtime=await createNeonStagingRuntime({env:enabledEnv,pool,storage,includeStorage:true,enableBatch178Persistence:false,
  quoteCustomerCredits,
  transformationAdapters:[adapter],transformationMediaIO:{async prepareInput(){},async publish(){}},
  transformationVisualQa:{async inspect(){}},resolveTransformationActualCost:async()=>({}),
  authorizeTransformationJob:async()=>true,authorizeTransformationSubmit:async()=>true,
  transformationWorkerId:"worker-transform",preflightTransformation:async(args)=>({verified:true,adapterId:"runway:aleph2",model:"test-model",estimatedCostMicros:100,currency:"USD",requestHash:"a".repeat(64),expiresAt:"2099-01-01T00:00:00.000Z",evidenceId:"quote-evidence",pricing:{model:"test-model",outputFormat:"mp4",billableSeconds:8,baseCredits:224,surchargeCredits:0,width:1920,height:1080,credits:224,currency:"USD",amountMicros:2240000}})});
 const status=await runtime.checkReadiness();
 assert.equal(status.videoTransformations.workerConfigured,true);
 assert.equal(status.videoTransformations.workerReady,true);
 assert.deepEqual(status.videoTransformations.supportedAdapters,["runway:aleph2"]);
 const queued=await runtime.submitApprovedTransformation({planId,ownerId,projectId});
 assert.equal(queued.jobId,"44444444-4444-4444-8444-444444444444");
 const enqueue=calls.find(x=>x.sql.includes("enqueue_job_v1"));
 assert.equal(enqueue.values[2],"video.transform");
 assert.deepEqual(JSON.parse(enqueue.values[3]),{planId,adapterId:"runway:aleph2",
  preflightQuote:{verified:true,adapterId:"runway:aleph2",model:"test-model",estimatedCostMicros:100,currency:"USD",requestHash:"a".repeat(64),expiresAt:"2099-01-01T00:00:00.000Z",evidenceId:"quote-evidence",pricing:{model:"test-model",outputFormat:"mp4",billableSeconds:8,baseCredits:224,surchargeCredits:0,width:1920,height:1080,credits:224,currency:"USD",amountMicros:2240000}},
  customerCreditQuote:{credits:1,creditsPerUsd:100,policyVersion:"neon-customer-credit-v1"}});
 assert.equal(enqueue.values[4],"video-transformation:"+planId);
 await runtime.close();
});


test("exposes a request-scoped operator review repository without exposing the Neon pool",async()=>{
 const calls=[];
 const pool={async query(sql,values){
  calls.push({sql,values});
  if(sql.includes("workflow_runs"))return{rows:[{role_name:"executive_visuals_api_login",runs_ready:true,nodes_ready:true,create_ready:true,read_ready:true,list_ready:true,resume_ready:true,run_state_ready:true,node_state_ready:true,api_create_allowed:true,api_read_allowed:true,api_list_allowed:true,api_resume_allowed:true,worker_run_allowed:false,worker_node_allowed:false}]};
  if(sql.includes("workflow_assets"))return{rows:[{table_ready:true,register_ready:true,get_ready:true,quarantine_ready:true}]};
  if(sql.includes("to_regclass"))return{rows:[{database_name:"neondb",jobs_ready:true,events_ready:true}]};
  if(sql.includes("get_video_financial_readiness_v1"))return{rows:[{schema_ready:true,credit_ledger_ready:true,budget_ready:true,cost_ledger_ready:true,customer_credit_settlement_ready:true}]};
  if(sql.includes("to_regprocedure"))return{rows:[{atomic_video_enqueue_ready:true}]};
  if(sql.includes("open_video_transformation_submission_operator_review_v1"))return{rows:[{
   review_id:"22222222-2222-4222-8222-222222222222",status:"pending",replayed:false
  }]};
  throw new Error("Unexpected query: "+sql);
 },async end(){}};
 const runtime=await createNeonStagingRuntime({env,pool});
 let authorization;
 const repository=runtime.createOperatorReviewRepository({authorizeOperator:async context=>{authorization=context;return true;}});
 const cleanupRepository=runtime.createEvidenceCleanupRepository({authorizeOperator:async()=>true});
 assert.equal(typeof cleanupRepository.enqueue,"function");
 const result=await repository.openReview({
  receiptId:"11111111-1111-4111-8111-111111111111",
  actorId:"33333333-3333-4333-8333-333333333333",
  decision:"provider_absence_confirmed",evidenceType:"provider_dashboard",
  evidenceReference:"evidence://provider/absence",evidenceSha256:"a".repeat(64),
  rationale:"Provider account audit shows no matching task for the original submission."
 });
 assert.equal(result.reviewId,"22222222-2222-4222-8222-222222222222");
 assert.equal(authorization.operation,"open_submission_review");
 assert.equal(authorization.actorId,"33333333-3333-4333-8333-333333333333");
 assert.equal("pool" in runtime,false);
 await runtime.close();
});


test("evidence cleanup worker is opt-in and fails closed until its outbox and storage permissions are ready",async()=>{
 const workerEnv={...env,NEON_STAGING_WORKER_PROCESS_ENABLED:"true",
  NEON_DATABASE_URL:"postgresql://executive_visuals_worker_login:worker-password@ep-staging-pooler.us-east-2.aws.neon.tech/neondb?sslmode=require",
  NEON_OPERATOR_EVIDENCE_CLEANUP_WORKER_ENABLED:"true"};
 const pool={async query(){return{rows:[]};},async end(){}};
 const storage={bucket:"executive-visuals-media",async checkReadiness(){return{ready:true,storage:"private",provider:"neon-object-storage"};},async remove(){return true;}};
 const events=[];
 let processOptions;
 const runtime=await createNeonStagingRuntime({env:workerEnv,pool,storage,includeStorage:true,workerId:"cleanup-test",
  onEvidenceCleanupEvent:event=>events.push(event),
  createEvidenceCleanupWorkerProcess(options){processOptions=options;return{start(){return{started:true};},async stop(){return{stopped:true};},status(){return{running:false,cycles:0,claimed:0,finished:0,recovered:0,failures:0,stopRequested:false,lastCycleAt:null,lastRecoveryAt:null,lastErrorCode:null};}};}
 });
 assert.equal(runtime.evidenceCleanupWorker.workerId,"cleanup-test-evidence-cleanup");
 assert.equal(typeof processOptions.onEvent,"function");
 processOptions.onEvent({type:"video.worker.cycle_failed",code:"NEON_STORAGE_HTTP_503"});
 assert.deepEqual(events,[{type:"video.worker.cycle_failed",code:"NEON_STORAGE_HTTP_503"}]);
 const readiness=await runtime.checkReadiness();
 assert.equal(readiness.evidenceCleanup.workerConfigured,true);
 assert.equal(readiness.evidenceCleanup.workerReady,false);
 await assert.rejects(runtime.startEvidenceCleanupWorker(),/lease queue, worker grants and private storage/);
 await runtime.close();
});
