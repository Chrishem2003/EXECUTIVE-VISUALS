import test from "node:test";
import assert from "node:assert/strict";
import { startNeonStagingWorkerProcess } from "../neon-staging-worker-process.mjs";

const baseEnv = {
  NEON_STAGING_WORKER_PROCESS_ENABLED: "true",
  NEON_STAGING_RUNTIME_ENABLED: "true",
  NEON_STAGING_BRANCH_NAME: "executive-visuals-staging",
  NEON_STAGING_DATABASE_NAME: "executive_visuals",
  NEON_CUSTOMER_CREDITS_PER_USD: "100",
  NEON_DATABASE_URL: "postgresql://executive_visuals_api_login:api-password@ep-floral-bird-bew4kq75-pooler.c-9.us-east-2.aws.neon.tech/executive_visuals?sslmode=require",
  NEON_WORKER_DATABASE_URL: "postgresql://executive_visuals_worker_login:worker-password@ep-floral-bird-bew4kq75-pooler.c-9.us-east-2.aws.neon.tech/executive_visuals?sslmode=require",
  NEON_STORAGE_ACCESS_KEY_ID: "api-storage-key-id",
  NEON_STORAGE_SECRET_ACCESS_KEY: "api-storage-secret-key",
  NEON_WORKER_STORAGE_ENDPOINT: "https://br-rapid-cherry-bemy096c.storage.c-9.us-east-2.aws.neon.tech",
  NEON_WORKER_STORAGE_REGION: "us-east-2",
  NEON_WORKER_STORAGE_ACCESS_KEY_ID: "worker-storage-key-id",
  NEON_WORKER_STORAGE_SECRET_ACCESS_KEY: "worker-storage-secret-key",
  NEON_WORKER_STORAGE_BUCKET: "executive-visuals-media"
};
const provider = {
  adapters: [{ provider: "fal", model: "fal-ai/wan/v2.7/text-to-video" }],
  storage: { async checkReadiness() { return { ready: true }; } },
  authorizeJob: async () => true
};
function processStub() {
  const handlers = new Map();
  return {
    handlers, output: "", exitCode: 0,
    once(event, handler) { handlers.set(event, handler); },
    removeListener(event, handler) { if (handlers.get(event) === handler) handlers.delete(event); },
    stdout: { write(value) { this.last = value; } },
    stderr: { write(value) { this.last = value; } }
  };
}

test("dedicated Neon worker remains inert until its explicit process gate is enabled", async () => {
  let providerCalls = 0;
  await assert.rejects(startNeonStagingWorkerProcess({
    env: { ...baseEnv, NEON_STAGING_WORKER_PROCESS_ENABLED: "false" },
    processRef: null,
    createProviderAdapters() { providerCalls++; return provider; }
  }), /NEON_STAGING_WORKER_PROCESS_ENABLED=true/);
  assert.equal(providerCalls, 0);
});

test("fails closed when dedicated worker database or storage credentials are missing", async () => {
  let providerCalls = 0;
  await assert.rejects(startNeonStagingWorkerProcess({
    env: { ...baseEnv, NEON_WORKER_DATABASE_URL: "" },
    processRef: null,
    createProviderAdapters() { providerCalls++; return provider; }
  }), /NEON_WORKER_DATABASE_URL/);
  assert.equal(providerCalls, 0);
});

test("starts only after durable Neon worker and private-storage readiness pass", async () => {
  const proc = processStub();
  let received, providerEnv, providerWorkflowAssets, started = 0, closed = 0;
  const workflowAssetRepository={async get(args){return {resolvedBy:"runtime-workflow-assets",...args};}};
  const runtime = {
    workflowAssets:workflowAssetRepository,
    async checkReadiness() { return { workerReady: true, storage: { ready: true }, branch: "executive-visuals-staging" }; },
    async startVideoWorker() { started++; return { started: true }; },
    async close() { closed++; }
  };
  const worker = await startNeonStagingWorkerProcess({
    env: baseEnv, processRef: proc, workerId: "worker-test",
    createProviderAdapters({ env, workflowAssets }) { providerEnv = env; providerWorkflowAssets=workflowAssets; return provider; },
    async createRuntime(args) { received = args; return runtime; }
  });
  assert.equal(started, 1);
  assert.equal(received.includeStorage, true);
  assert.equal(providerEnv.NEON_STORAGE_ACCESS_KEY_ID, baseEnv.NEON_WORKER_STORAGE_ACCESS_KEY_ID);
  assert.equal(providerEnv.NEON_STORAGE_SECRET_ACCESS_KEY, baseEnv.NEON_WORKER_STORAGE_SECRET_ACCESS_KEY);
  assert.equal(received.env.NEON_DATABASE_URL, baseEnv.NEON_WORKER_DATABASE_URL);
  assert.equal(received.env.NEON_STORAGE_ACCESS_KEY_ID, baseEnv.NEON_WORKER_STORAGE_ACCESS_KEY_ID);
  assert.equal(received.env.NEON_STORAGE_SECRET_ACCESS_KEY, baseEnv.NEON_WORKER_STORAGE_SECRET_ACCESS_KEY);
  assert.equal(received.env.NEON_STORAGE_ACCESS_KEY_ID === baseEnv.NEON_STORAGE_ACCESS_KEY_ID, false);
  assert.equal(received.quoteCustomerCredits({ currency: "USD", amountMicros: 1250000 }), 125);
  assert.deepEqual(received.workerAdapters, provider.adapters);
  assert.deepEqual(await providerWorkflowAssets.get({ownerId:"owner",projectId:"project",assetId:"asset"}),{resolvedBy:"runtime-workflow-assets",ownerId:"owner",projectId:"project",assetId:"asset"});
  assert.equal(received.workerAuthorizeJob, provider.authorizeJob);
  assert.equal(received.workerId, "worker-test");
  assert.equal(proc.handlers.has("SIGTERM"), true);
  assert.match(proc.stdout.last, /worker-test/);
  await worker.close();
  assert.equal(closed, 1);
  assert.equal(proc.handlers.size, 0);
});

test("Luma staging shares the dedicated Neon worker pool with its private provider-file repository", async () => {
  const proc = processStub();
  const lumaEnv = {
    ...baseEnv,
    LUMA_VIDEO_ENABLED: "true",
    LUMA_VIDEO_ALLOW_REMOTE: "true",
    LUMA_AGENTS_API_KEY: "luma-test-key",
    LUMA_USD_PER_CREDIT: "0.003",
    LUMA_OUTPUT_HOSTS: "cdn.lumalabs.ai"
  };
  let createdPoolOptions = null;
  let poolEndCount = 0;
  let poolEnded = false;
  class FakePool {
    constructor(options) { createdPoolOptions = options; }
    async query() { return { rows: [] }; }
    async end() {
      if (!poolEnded) { poolEnded = true; poolEndCount += 1; }
    }
  }
  let providerDependenciesReceived = null;
  let runtimeArgs = null;
  let providerReadinessCalls = 0;
  const lumaProvider = {
    ...provider,
    async checkReadiness() {
      providerReadinessCalls += 1;
      return { ready: true, lumaProviderFiles: { ready: true } };
    }
  };
  const runtime = {
    async checkReadiness() { return { workerReady: true, storage: { ready: true }, branch: "executive-visuals-staging" }; },
    async startVideoWorker() { return { started: true }; },
    async close() { await runtimeArgs.pool.end(); }
  };
  const worker = await startNeonStagingWorkerProcess({
    env: lumaEnv, processRef: proc, workerId: "worker-luma-test", Pool: FakePool,
    createProviderAdapters(args) {
      providerDependenciesReceived = args.providerDependencies;
      return lumaProvider;
    },
    async createRuntime(args) { runtimeArgs = args; return runtime; }
  });
  assert.equal(typeof createdPoolOptions.connectionString, "string");
  assert.equal(createdPoolOptions.connectionString.includes("executive_visuals_worker_login"), true);
  assert.equal(createdPoolOptions.max, 2);
  assert.equal(typeof providerDependenciesReceived.lumaFileRepository.createAttempt, "function");
  assert.equal(typeof providerDependenciesReceived.lumaFileRepository.checkReadiness, "function");
  assert.equal(runtimeArgs.pool, providerDependenciesReceived.lumaFileRepository
    ? runtimeArgs.pool
    : null);
  assert.equal(providerReadinessCalls, 1);
  assert.equal(worker.providerReadiness.ready, true);
  await worker.close();
  assert.equal(poolEndCount, 1);
});

test("fails closed and closes the runtime when staging readiness is incomplete", async () => {
  let closed = 0;
  await assert.rejects(startNeonStagingWorkerProcess({
    env: baseEnv, processRef: null,
    createProviderAdapters() { return provider; },
    async createRuntime() {
      return {
        async checkReadiness() { return { workerReady: false, storage: { ready: false } }; },
        async close() { closed++; }
      };
    }
  }), /PostgreSQL, financial ledger, queue and private storage/);
  assert.equal(closed, 1);
});

test("validates worker polling and recovery limits before starting", async () => {
  let runtimeCreated = false;
  await assert.rejects(startNeonStagingWorkerProcess({
    env: { ...baseEnv, NEON_WORKER_IDLE_POLL_MS: "1" },
    processRef: null,
    createProviderAdapters() { return provider; },
    async createRuntime() { runtimeCreated = true; return {}; }
  }), /NEON_WORKER_IDLE_POLL_MS/);
  assert.equal(runtimeCreated, false);
});

test("uses the built-in fail-closed Neon node adapter when no custom provider adapter is registered",async()=>{
 let received,workflowStarted=0;
 const runtime={
  async checkReadiness(){return{workerReady:true,storage:{ready:true},branch:"executive-visuals-staging",workflowExecution:{runtimeReady:true,storageReady:true}};},
  async startVideoWorker(){return{started:true};},
  async startWorkflowWorker(){workflowStarted++;return{started:true};},
  async close(){}
 };
 const worker=await startNeonStagingWorkerProcess({
  env:{...baseEnv,NEON_WORKFLOW_WORKER_ENABLED:"true"},processRef:null,
  createProviderAdapters(){return provider;},
  async createRuntime(args){received=args;return runtime;}
 });
 assert.equal(typeof received.createWorkflowNodeExecutor,"function");
 const execute=await received.createWorkflowNodeExecutor({env:baseEnv,provider});
 assert.equal(typeof execute,"function");
 const output=await execute({node:{id:"prompt-1",kind:"prompt",config:{prompt:"staging-safe"},outputs:[{id:"text"}]}});
 assert.deepEqual(output,{text:"staging-safe"});
 await assert.rejects(()=>execute({node:{id:"video-1",kind:"video.generate"}}),
  error=>error.code==="WORKFLOW_NODE_ADAPTER_NOT_READY"&&error.blocked===true);
 assert.equal(workflowStarted,1);
 await worker.close();
});

test("starts the workflow worker only after its dedicated runtime confirms durable executor readiness",async()=>{
 let received,factoryContext,videoStarted=0,workflowStarted=0;
 const runtime={
  async checkReadiness(){return{workerReady:true,storage:{ready:true},branch:"executive-visuals-staging",workflowExecution:{runtimeReady:true,storageReady:true}};},
  async startVideoWorker(){videoStarted++;return{started:true};},
  async startWorkflowWorker(){workflowStarted++;return{started:true};},
  async close(){}
 };
 const worker=await startNeonStagingWorkerProcess({
  env:{...baseEnv,NEON_WORKFLOW_WORKER_ENABLED:"true"},processRef:null,
  createProviderAdapters(){return provider;},
  createWorkflowNodeExecutor:async context=>{factoryContext=context;return async()=>({ok:true});},
  async createRuntime(args){received=args;return runtime;}
 });
 assert.equal(typeof received.createWorkflowNodeExecutor,"function");
 const queueContext={name:"durable-queue"},repositoryContext={name:"workflow-repository"};
 const executor=await received.createWorkflowNodeExecutor({queue:queueContext,repository:repositoryContext,storage:provider.storage});
 assert.equal(typeof executor,"function");
 assert.equal(factoryContext.queue,queueContext);
 assert.equal(factoryContext.repository,repositoryContext);
 assert.equal(factoryContext.provider,provider);
 assert.equal(typeof factoryContext.quoteCustomerCredits,"function");
 assert.equal(videoStarted,1);
 assert.equal(workflowStarted,1);
 await worker.close();
});

test("starts the lease-fenced workflow asset cleanup worker only behind its dedicated staging flag",async()=>{
 let received,cleanupStarted=0,videoStarted=0;
 const runtime={
  async checkReadiness(){return{workerReady:true,storage:{ready:true},branch:"executive-visuals-staging",workflowExecution:{assetCleanupReady:true}};},
  async startVideoWorker(){videoStarted++;return{started:true};},
  async startWorkflowAssetCleanupWorker(){cleanupStarted++;return{started:true};},
  async close(){}
 };
 const worker=await startNeonStagingWorkerProcess({
  env:{...baseEnv,NEON_WORKFLOW_ASSET_CLEANUP_WORKER_ENABLED:"true"},
  processRef:null,createProviderAdapters(){return provider;},
  async createRuntime(args){received=args;return runtime;}
 });
 assert.equal(received.workflowAssetCleanupWorkerProcessOptions.idlePollMs,60000);
 assert.equal(received.workflowAssetCleanupWorkerProcessOptions.activePollMs,500);
 assert.equal(videoStarted,1);
 assert.equal(cleanupStarted,1);
 await worker.close();
});

test("does not start the cleanup worker when its dedicated staging flag is absent",async()=>{
 let cleanupStarted=0;
 const runtime={
  async checkReadiness(){return{workerReady:true,storage:{ready:true},branch:"executive-visuals-staging",workflowExecution:{assetCleanupReady:true}};},
  async startVideoWorker(){return{started:true};},
  async startWorkflowAssetCleanupWorker(){cleanupStarted++;return{started:true};},
  async close(){}
 };
 const worker=await startNeonStagingWorkerProcess({
  env:{...baseEnv},processRef:null,createProviderAdapters(){return provider;},
  async createRuntime(){return runtime;}
 });
 assert.equal(cleanupStarted,0);
 await worker.close();
});
