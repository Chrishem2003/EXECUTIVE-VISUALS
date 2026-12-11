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
  storage: { async checkReadiness() { return { ready: true }; }, async verifyObject() { return { bucket: "executive-visuals-media" }; } },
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


test("rejects a provider registry without independent private-object verification before creating runtime", async () => {
  let runtimeCreated = false;
  await assert.rejects(startNeonStagingWorkerProcess({
    env: baseEnv, processRef: null,
    createProviderAdapters() {
      return { ...provider, storage: { async checkReadiness() { return { ready: true }; } } };
    },
    async createRuntime() { runtimeCreated = true; return {}; }
  }), /storage verification/);
  assert.equal(runtimeCreated, false);
});

test("starts only after durable Neon worker and private-storage readiness pass", async () => {
  const proc = processStub();
  let received, providerEnv, started = 0, closed = 0;
  const runtime = {
    async checkReadiness() { return { workerReady: true, storage: { ready: true }, branch: "executive-visuals-staging" }; },
    async startVideoWorker() { started++; return { started: true }; },
    async close() { closed++; }
  };
  const worker = await startNeonStagingWorkerProcess({
    env: baseEnv, processRef: proc, workerId: "worker-test",
    createProviderAdapters({ env }) { providerEnv = env; return provider; },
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
  assert.equal(received.workerAuthorizeJob, provider.authorizeJob);
  assert.equal(received.workerId, "worker-test");
  assert.equal(proc.handlers.has("SIGTERM"), true);
  assert.match(proc.stdout.last, /worker-test/);
  await worker.close();
  assert.equal(closed, 1);
  assert.equal(proc.handlers.size, 0);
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
  }), /configured worker type, PostgreSQL, financial ledger, queue and private storage/);
  assert.equal(closed, 1);
});

test("validates worker polling and recovery limits before starting", async () => {
  let runtimeCreated = false;
  await assert.rejects(startNeonStagingWorkerProcess({
    env: { ...baseEnv, NEON_WORKER_IDLE_POLL_MS: "1" },
    processRef: null,
    createProviderAdapters() { return provider; },
    createTransformationDependencies: null,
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


const transformationDependencies = {
  adapters: [{
    id: "runway:aleph2", provider: "runway", model: "aleph2",
    async submit() {}, async poll() {}, async download() {}, async preflight() { return { verified: true }; },
    async resolveActualCost() { return { actualCostMicros: 1, currency: "USD", evidenceId: "cost-evidence" }; }
  }],
  mediaIO: { async prepareInput() {}, async publish() {} },
  visualQa: { async inspect() { return { passed: true, evidenceId: "qa-evidence" }; } },
  resolveActualCost: async () => ({ actualCostMicros: 1, currency: "USD", evidenceId: "cost-evidence" }),
  settleCustomerCredits: async () => ({ settled: true, ledgerEntryId: "credit-ledger-entry" }),
  authorizeJob: async () => true,
  authorizeSubmit: async () => true,
  workerId: "worker-test-transform"
};

test("composes and starts the transformation worker only with the complete explicit dependency contract", async () => {
  const proc = processStub();
  let received, transformationStarted = 0, closed = 0;
  const runtime = {
    async checkReadiness() {
      return {
        workerReady: true, storage: { ready: true }, branch: "executive-visuals-staging",
        videoTransformations: { workerReady: true, supportedAdapters: ["runway:aleph2"] }
      };
    },
    async startVideoWorker() { return { started: true }; },
    async startVideoTransformationWorker() { transformationStarted++; return { started: true }; },
    async close() { closed++; }
  };
  const enabledEnv = {
    ...baseEnv, NEON_VIDEO_TRANSFORMATION_WORKER_ENABLED: "true",
    CLOUD_VIDEO_WORKER_ENABLED: "true", VIDEO_GATEWAY_ENABLED: "true", VIDEO_GATEWAY_ALLOW_REMOTE: "true"
  };
  const worker = await startNeonStagingWorkerProcess({
    env: enabledEnv, processRef: proc, workerId: "worker-test",
    createProviderAdapters() { return provider; },
    createTransformationDependencies: async context => {
      assert.equal(context.env.NEON_DATABASE_URL, baseEnv.NEON_WORKER_DATABASE_URL);
      assert.equal(context.provider, provider);
      assert.equal(typeof context.quoteCustomerCredits, "function");
      assert.equal(context.workerId, "worker-test-transform");
      return transformationDependencies;
    },
    async createRuntime(args) {
      received = args;
      assert.equal(typeof args.createTransformationDependencies, "function");
      const dependencies = await args.createTransformationDependencies({
        pool: {}, storage: provider.storage, queue: {}, plans: {}, tasks: {},
        workflowAssets: {}, financials: {}
      });
      assert.equal(dependencies, transformationDependencies);
      return runtime;
    }
  });
  assert.equal(transformationStarted, 1);
  assert.equal(received.transformationProvider, provider);
  assert.equal(received.transformationWorkerId, "worker-test-transform");
  assert.equal(received.transformationWorkerProcessOptions.idlePollMs, 1500);
  assert.match(proc.stdout.last, /"transformationWorker":"started"/);
  await worker.close();
  assert.equal(closed, 1);
});

test("does not create the Neon runtime when transformation execution is enabled without complete dependencies", async () => {
  let runtimeCreated = false;
  await assert.rejects(startNeonStagingWorkerProcess({
    env: {
      ...baseEnv, NEON_VIDEO_TRANSFORMATION_WORKER_ENABLED: "true",
      CLOUD_VIDEO_WORKER_ENABLED: "true", VIDEO_GATEWAY_ENABLED: "true", VIDEO_GATEWAY_ALLOW_REMOTE: "true"
    },
    processRef: null,
    createProviderAdapters() { return provider; },
    createTransformationDependencies: null,
    async createRuntime() { runtimeCreated = true; return {}; }
  }), /requires an explicit transformation dependency factory/);
  assert.equal(runtimeCreated, false);
});

test("closes the runtime and never starts transformations when transformation-specific readiness is false", async () => {
  let transformationStarted = 0, closed = 0;
  await assert.rejects(startNeonStagingWorkerProcess({
    env: {
      ...baseEnv, NEON_VIDEO_TRANSFORMATION_WORKER_ENABLED: "true",
      CLOUD_VIDEO_WORKER_ENABLED: "true", VIDEO_GATEWAY_ENABLED: "true", VIDEO_GATEWAY_ALLOW_REMOTE: "true"
    },
    processRef: null,
    createProviderAdapters() { return provider; },
    createTransformationDependencies: async () => transformationDependencies,
    async createRuntime() {
      return {
        async checkReadiness() {
          return {
            workerReady: true, storage: { ready: true },
            videoTransformations: { workerReady: false }
          };
        },
        async startVideoWorker() { return { started: true }; },
        async startVideoTransformationWorker() { transformationStarted++; return { started: true }; },
        async close() { closed++; }
      };
    }
  }), /durable transformation schema, fenced queue, private media, billing and visual-QA readiness/);
  assert.equal(transformationStarted, 0);
  assert.equal(closed, 1);
});


test("accepts a transformation-only provider registry without requiring an unrelated generic video adapter", async () => {
  const proc = processStub();
  const transformationProvider = {
    adapters: [],
    transformation: { runwayAdapter: { provider: "runway", model: "aleph2" } },
    storage: provider.storage,
    authorizeJob: provider.authorizeJob,
    authorizeSubmit: async () => true
  };
  let received, started = 0, closed = 0;
  const enabledEnv = {
    ...baseEnv,
    NEON_VIDEO_TRANSFORMATION_WORKER_ENABLED: "true",
    CLOUD_VIDEO_WORKER_ENABLED: "true",
    VIDEO_GATEWAY_ENABLED: "true",
    VIDEO_GATEWAY_ALLOW_REMOTE: "true"
  };
  const runtime = {
    async checkReadiness() {
      return {
        workerReady: false,
        storage: { ready: true },
        videoTransformations: { workerReady: true, supportedAdapters: ["runway:aleph2"] }
      };
    },
    async startVideoWorker() { throw new Error("generic video worker must remain unconfigured"); },
    async startVideoTransformationWorker() { started++; return { started: true }; },
    async close() { closed++; }
  };
  const worker = await startNeonStagingWorkerProcess({
    env: enabledEnv,
    processRef: proc,
    workerId: "worker-aleph2-only",
    createProviderAdapters() { return transformationProvider; },
    createTransformationDependencies: async context => {
      assert.equal(context.provider, transformationProvider);
      return transformationDependencies;
    },
    async createRuntime(args) {
      received = args;
      assert.equal(args.workerAdapters, null);
      assert.equal(args.transformationProvider, transformationProvider);
      const dependencies = await args.createTransformationDependencies({
        pool: {},
        storage: transformationProvider.storage,
        queue: {},
        plans: {},
        tasks: {},
        workflowAssets: {},
        financials: {}
      });
      assert.equal(dependencies, transformationDependencies);
      return runtime;
    }
  });
  assert.equal(started, 1);
  assert.equal(received.transformationWorkerId, "worker-aleph2-only-transform");
  assert.match(proc.stdout.last, /"transformationWorker":"started"/);
  await worker.close();
  assert.equal(closed, 1);
});

test("does not accept a transformation-only registry when the dedicated worker gate is off", async () => {
  let runtimeCreated = false;
  const transformationProvider = {
    adapters: [],
    transformation: { runwayAdapter: { provider: "runway", model: "aleph2" } },
    storage: provider.storage,
    authorizeJob: provider.authorizeJob
  };
  await assert.rejects(startNeonStagingWorkerProcess({
    env: baseEnv,
    processRef: null,
    createProviderAdapters() { return transformationProvider; },
    async createRuntime() { runtimeCreated = true; return {}; }
  }), /at least one video adapter or an explicit transformation boundary/);
  assert.equal(runtimeCreated, false);
});
