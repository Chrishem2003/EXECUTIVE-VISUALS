import test from "node:test";
import assert from "node:assert/strict";
import { startNeonStagingWorkerProcess } from "../neon-staging-worker-process.mjs";
import { approvedNeonStagingIdentity, approvedNeonWorkerDatabaseUrl } from "./fixtures/neon-staging-identity.mjs";

const baseEnv = {
  ...approvedNeonStagingIdentity,
  NEON_STAGING_WORKER_PROCESS_ENABLED: "true",
  NEON_STAGING_RUNTIME_ENABLED: "true",
  NEON_CUSTOMER_CREDITS_PER_USD: "100",
  NEON_WORKER_DATABASE_URL: approvedNeonWorkerDatabaseUrl,
  NEON_STORAGE_ACCESS_KEY_ID: "api-storage-key-id",
  NEON_STORAGE_SECRET_ACCESS_KEY: "api-storage-secret-key",
  NEON_WORKER_STORAGE_ENDPOINT: "https://" + approvedNeonStagingIdentity.NEON_STAGING_BRANCH_ID + ".storage.c-9.us-east-2.aws.neon.tech",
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
  let received, providerEnv, started = 0, closed = 0;
  const runtime = {
    async checkReadiness() { return { workerReady: true, storage: { ready: true }, branch: "staging" }; },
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
  async checkReadiness(){return{workerReady:true,storage:{ready:true},branch:"staging",workflowExecution:{runtimeReady:true,storageReady:true}};},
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
  async checkReadiness(){return{workerReady:true,storage:{ready:true},branch:"staging",workflowExecution:{runtimeReady:true,storageReady:true}};},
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
        workerReady: true, storage: { ready: true }, branch: "staging",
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
    async createRuntime(args) { received = args; return runtime; }
  });
  assert.equal(transformationStarted, 1);
  assert.deepEqual(received.transformationAdapters, transformationDependencies.adapters);
  assert.equal(received.transformationMediaIO, transformationDependencies.mediaIO);
  assert.equal(received.transformationVisualQa, transformationDependencies.visualQa);
  assert.equal(received.resolveTransformationActualCost, transformationDependencies.resolveActualCost);
  assert.equal(typeof received.quoteCustomerCredits, "function");
  assert.equal(received.authorizeTransformationJob, transformationDependencies.authorizeJob);
  assert.equal(received.authorizeTransformationSubmit, transformationDependencies.authorizeSubmit);
  assert.equal(received.transformationWorkerId, transformationDependencies.workerId);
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
    async createRuntime() { runtimeCreated = true; return {}; }
  }), /incomplete adapter, private media, visual QA, billing or authorization contract/);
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

test("starts operator evidence cleanup only behind its explicit dedicated-worker gate and durable readiness",async()=>{
 const proc=processStub();
 let started=0,closed=0,received;
 const runtime={
  async checkReadiness(){return{workerReady:true,storage:{ready:true},evidenceCleanup:{workerReady:true},branch:"staging"};},
  async startVideoWorker(){return{started:true};},
  async startEvidenceCleanupWorker(){started++;return{started:true};},
  async close(){closed++;}
 };
 const worker=await startNeonStagingWorkerProcess({
  env:{...baseEnv,NEON_OPERATOR_EVIDENCE_CLEANUP_WORKER_ENABLED:"true"},
  processRef:proc,createProviderAdapters(){return provider;},async createRuntime(args){received=args;return runtime;}
 });
 assert.equal(started,1);
 assert.match(proc.stdout.last,/"evidenceCleanupWorker":"started"/);
 assert.equal(typeof received.onEvidenceCleanupEvent,"function");
 received.onEvidenceCleanupEvent({type:"video.worker.cycle_completed",claimed:true,finished:true,status:"succeeded"});
 assert.match(proc.stdout.last,/"component":"neon.operator_evidence_cleanup"/);
 received.onEvidenceCleanupEvent({type:"video.worker.cycle_failed",code:"NEON_STORAGE_HTTP_503",failures:1});
 assert.match(proc.stderr.last,/"code":"NEON_STORAGE_HTTP_503"/);
 received.onEvidenceCleanupEvent({type:"video.worker.cycle_completed",claimed:true,finished:false,status:"dead_letter"});
 assert.match(proc.stderr.last,/"status":"dead_letter"/);
 await worker.close();
 assert.equal(closed,1);
});

test("does not start operator evidence cleanup when its durable queue or worker grants are not ready",async()=>{
 let cleanupStarted=0,closed=0;
 await assert.rejects(startNeonStagingWorkerProcess({
  env:{...baseEnv,NEON_OPERATOR_EVIDENCE_CLEANUP_WORKER_ENABLED:"true"},
  processRef:null,createProviderAdapters(){return provider;},
  async createRuntime(){return{
   async checkReadiness(){return{workerReady:true,storage:{ready:true},evidenceCleanup:{workerReady:false}};},
   async startVideoWorker(){return{started:true};},
   async startEvidenceCleanupWorker(){cleanupStarted++;return{started:true};},
   async close(){closed++;}
  };}
 }),/Operator evidence cleanup worker startup blocked/);
 assert.equal(cleanupStarted,0);
 assert.equal(closed,1);
});

test("rejects a production-capable Neon project before constructing provider adapters",async()=>{
 let providerCalls=0;
 await assert.rejects(startNeonStagingWorkerProcess({
  env:{...baseEnv,NEON_STAGING_PROJECT_ID:"dawn-credit-96457353",NEON_STAGING_BRANCH_ID:"br-cool-meadow-befe3yf4"},
  processRef:null,
  createProviderAdapters(){providerCalls++;return provider;}
 }),/approved isolated project, branch, endpoint and database/);
 assert.equal(providerCalls,0);
});


test("worker close is idempotent and concurrent shutdown callers share one completion", async () => {
  const proc = processStub();
  let closed = 0;
  const runtime = {
    async checkReadiness() { return { workerReady: true, storage: { ready: true }, branch: "staging" }; },
    async startVideoWorker() { return { started: true }; },
    async close() { closed++; await Promise.resolve(); }
  };
  const worker = await startNeonStagingWorkerProcess({
    env: baseEnv, processRef: proc, workerId: "worker-idempotent-close",
    createProviderAdapters() { return provider; },
    async createRuntime() { return runtime; }
  });
  const first = worker.close();
  const second = worker.close();
  assert.equal(first, second);
  await Promise.all([first, second]);
  assert.equal(closed, 1);
  assert.equal(worker.isClosed(), true);
  assert.equal(proc.handlers.size, 0);
});

test("SIGTERM drains the worker and removes both signal listeners", async () => {
  const proc = processStub();
  let closed = 0;
  const runtime = {
    async checkReadiness() { return { workerReady: true, storage: { ready: true }, branch: "staging" }; },
    async startVideoWorker() { return { started: true }; },
    async close() { closed++; }
  };
  const worker = await startNeonStagingWorkerProcess({
    env: baseEnv, processRef: proc, workerId: "worker-sigterm",
    createProviderAdapters() { return provider; },
    async createRuntime() { return runtime; }
  });
  const handler = proc.handlers.get("SIGTERM");
  assert.equal(typeof handler, "function");
  await handler();
  assert.equal(closed, 1);
  assert.equal(worker.isClosed(), true);
  assert.equal(proc.handlers.size, 0);
  assert.equal(proc.exitCode, 0);
});

test("shutdown failures emit only a safe error code and never raw database errors", async () => {
  const proc = processStub();
  const secretMarker = "postgres://worker:DO_NOT_LOG_THIS_SECRET@db.example.test/app";
  const runtime = {
    async checkReadiness() { return { workerReady: true, storage: { ready: true }, branch: "staging" }; },
    async startVideoWorker() { return { started: true }; },
    async close() { throw new Error(secretMarker); }
  };
  await startNeonStagingWorkerProcess({
    env: baseEnv, processRef: proc, workerId: "worker-redacted-shutdown",
    createProviderAdapters() { return provider; },
    async createRuntime() { return runtime; }
  });
  await proc.handlers.get("SIGTERM")();
  assert.equal(proc.exitCode, 1);
  assert.match(proc.stderr.last, /WORKER_SHUTDOWN_FAILED/);
  assert.equal(proc.stderr.last.includes(secretMarker), false);
});

test("evidence cleanup lifecycle logs whitelist operational fields and discard arbitrary payloads", async () => {
  const proc = processStub();
  let runtimeArgs;
  const runtime = {
    async checkReadiness() { return { workerReady: true, storage: { ready: true }, evidenceCleanup: { workerReady: true }, branch: "staging" }; },
    async startVideoWorker() { return { started: true }; },
    async startEvidenceCleanupWorker() { return { started: true }; },
    async close() {}
  };
  const worker = await startNeonStagingWorkerProcess({
    env: { ...baseEnv, NEON_OPERATOR_EVIDENCE_CLEANUP_WORKER_ENABLED: "true" },
    processRef: proc,
    createProviderAdapters() { return provider; },
    async createRuntime(args) { runtimeArgs = args; return runtime; }
  });
  runtimeArgs.onEvidenceCleanupEvent({
    type: "video.worker.cycle_failed",
    status: "dead_letter",
    code: "NEON_STORAGE_HTTP_503",
    claimed: true,
    finished: false,
    failures: 2,
    message: "private customer data",
    objectKey: "tenant/private/file.mp4",
    api_token: "never-log-this-token",
    nested: { authorization: "Bearer never-log-this" }
  });
  assert.match(proc.stderr.last, /NEON_STORAGE_HTTP_503/);
  assert.match(proc.stderr.last, /dead_letter/);
  assert.equal(proc.stderr.last.includes("private customer data"), false);
  assert.equal(proc.stderr.last.includes("tenant/private/file.mp4"), false);
  assert.equal(proc.stderr.last.includes("never-log-this-token"), false);
  assert.equal(proc.stderr.last.includes("never-log-this"), false);
  await worker.close();
});
