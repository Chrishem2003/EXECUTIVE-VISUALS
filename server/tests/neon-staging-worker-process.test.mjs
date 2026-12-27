import test from "node:test";
import assert from "node:assert/strict";
import { createSafeWorkerEventLogger, startNeonStagingWorkerProcess } from "../neon-staging-worker-process.mjs";
import { approvedNeonStagingIdentity, approvedNeonWorkerDatabaseUrl } from "./fixtures/neon-staging-identity.mjs";

const baseEnv = {
  ...approvedNeonStagingIdentity,
  NEON_DATABASE_URL: approvedNeonWorkerDatabaseUrl,
  NEON_WORKER_DATABASE_URL: approvedNeonWorkerDatabaseUrl,
  NEON_WORKER_STORAGE_ENDPOINT: "https://br-rapid-cherry-bemy096c.storage.c-9.us-east-2.aws.neon.tech",
  NEON_WORKER_STORAGE_REGION: "us-east-2",
  NEON_WORKER_STORAGE_ACCESS_KEY_ID: "worker-storage-key-id",
  NEON_WORKER_STORAGE_SECRET_ACCESS_KEY: "worker-storage-secret-key",
  NEON_WORKER_STORAGE_BUCKET: "executive-visuals-media",
  NEON_STAGING_WORKER_PROCESS_ENABLED: "true",
  NEON_STAGING_RUNTIME_ENABLED: "true",
  CLOUD_VIDEO_WORKER_ENABLED: "true",
  VIDEO_GATEWAY_ENABLED: "true",
  VIDEO_GATEWAY_ALLOW_REMOTE: "true",
  NEON_CUSTOMER_CREDITS_PER_USD: "100",
  NEON_CUSTOMER_TARGET_MARGIN_BPS: "6000",
  NEON_CUSTOMER_PAYMENT_FEE_BPS: "0",
  NEON_CUSTOMER_SUPPORT_RESERVE_BPS: "0"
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

test("starts only after durable Neon worker and private-storage readiness pass", async () => {
  const proc = processStub();
  let received, started = 0, closed = 0;
  const runtime = {
    async checkReadiness() { return { workerReady: true, storage: { ready: true }, branch: "executive-visuals-staging" }; },
    async startVideoWorker() { started++; return { started: true }; },
    async close() { closed++; }
  };
  const worker = await startNeonStagingWorkerProcess({
    env: baseEnv, processRef: proc, workerId: "worker-test",
    createProviderAdapters() { return provider; },
    async createRuntime(args) { received = args; return runtime; }
  });
  assert.equal(started, 1);
  assert.equal(received.includeStorage, true);
  assert.equal(received.quoteCustomerCredits({ currency: "USD", amountMicros: 1250000 }), 313);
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
  }), /Neon video worker startup blocked/);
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

test("starts a workflow-only worker with Supabase project authorization and workspace context",async()=>{
 const proc=processStub();let received,workflowStarted=0,videoStarted=0,providerCalls=0,closed=0;
 const env={...baseEnv,CLOUD_VIDEO_WORKER_ENABLED:"false",VIDEO_GATEWAY_ENABLED:"false",VIDEO_GATEWAY_ALLOW_REMOTE:"false",
  NEON_WORKFLOW_WORKER_ENABLED:"true",NEON_WORKFLOW_EXECUTION_DISPATCH_ENABLED:"true",CLOUD_WORKFLOWS_POSTGRES_ENABLED:"true",
  AUTH_MODE:"supabase",SUPABASE_URL:"https://example.supabase.co",SUPABASE_SECRET_KEY:"sb_secret_test"};
 const worker=await startNeonStagingWorkerProcess({
  env,processRef:proc,workerId:"workflow-worker-test",fetchImpl:async()=>{throw new Error("No project access request should occur during startup.");},
  createProviderAdapters(){providerCalls++;throw new Error("Video adapters must not be created for a workflow-only worker.");},
  async createRuntime(args){received=args;return{
   async checkReadiness(){return{branch:"executive-visuals-staging",workflowExecution:{runtimeReady:true,storageReady:true,privateStorageReady:true,assetRegistryReady:true,dispatchReady:true}};},
   async startWorkflowWorker(){workflowStarted++;return{started:true};},
   async startVideoWorker(){videoStarted++;return{started:true};},
   async close(){closed++;}
  };}
 });
 assert.equal(providerCalls,0);assert.equal(workflowStarted,1);assert.equal(videoStarted,0);
 assert.equal(received.workerAdapters,null);assert.equal(received.workerId,"workflow-worker-test");
 assert.equal(typeof received.workerAuthorizeJob,"function");
 assert.equal(typeof received.workflowAuthorizeProjectWrite,"function");
 assert.equal(typeof received.workflowAuthorizeProjectRead,"function");
 assert.equal(typeof received.workflowAuthorizeProjectApproval,"function");
 assert.equal(typeof received.workflowWorkspaceContext,"function");
 assert.equal(typeof received.workflowDubbingEnterpriseEntitlement,"function");
 assert.equal(typeof received.workerProcessOptions.onEvent,"function");
 received.workerProcessOptions.onEvent({type:"workflow.worker.started",at:"2026-12-08T18:00:00.000Z",accessToken:"must-not-log"});
 assert.match(proc.stdout.last,/workflow.worker.started/);
 assert.doesNotMatch(proc.stdout.last,/must-not-log/);
 await worker.close();assert.equal(closed,1);
});

test("workflow-only worker forwards configured providers to durable workflow execution without starting legacy queue",async()=>{
 const proc=processStub();let received,providerArgs,workflowStarted=0,videoStarted=0,dubbingWebhookStarted=0,closed=0;
 const liveWorkflowAssets={get:async()=>null};
 const env={...baseEnv,CLOUD_VIDEO_WORKER_ENABLED:"false",VIDEO_GATEWAY_ENABLED:"true",VIDEO_GATEWAY_ALLOW_REMOTE:"true",
  GOOGLE_VEO_VIDEO_ENABLED:"true",NEON_WORKFLOW_WORKER_ENABLED:"true",NEON_WORKFLOW_EXECUTION_DISPATCH_ENABLED:"true",
  CLOUD_WORKFLOWS_POSTGRES_ENABLED:"true",AUTH_MODE:"supabase",SUPABASE_URL:"https://example.supabase.co",
  SUPABASE_SECRET_KEY:"sb_secret_test",ELEVENLABS_ENABLED:"true",ELEVENLABS_ALLOW_REMOTE:"true",
  ELEVENLABS_API_KEY:"test-only-never-submitted",ELEVENLABS_DUBBING_WEBHOOK_SECRET:"test-webhook-secret-123456",
  ELEVENLABS_DUBBING_WEBHOOK_IDS:"workspace-webhook-1"};
 const worker=await startNeonStagingWorkerProcess({
  env,processRef:proc,workerId:"workflow-video-worker-test",
  fetchImpl:async()=>{throw new Error("provider and project composition must not make network calls at startup");},
  createProviderAdapters(args){providerArgs=args;return provider;},
  async createRuntime(args){received=args;return{
   workflowAssets:liveWorkflowAssets,
   async checkReadiness(){return{branch:"executive-visuals-staging",workflowExecution:{runtimeReady:true,storageReady:true,
    privateStorageReady:true,assetRegistryReady:true,dispatchReady:true,dubbingLifecycleReady:true,dubbingWebhookWorkerEnabled:true}};},
   async startWorkflowWorker(){workflowStarted++;return{started:true};},
   async startDubbingWebhookWorker(){dubbingWebhookStarted++;return{started:true};},
   async startVideoWorker(){videoStarted++;return{started:true};},
   async close(){closed++;}
  };}
 });
 assert.equal(providerArgs.workflowOnly,true);
 assert.equal(typeof providerArgs.getWorkflowAssets,"function");
 assert.equal(providerArgs.getWorkflowAssets(),liveWorkflowAssets,"provider adapter must resolve the live workflow asset repository after runtime construction");
 assert.equal(received.workerAdapters,null);
 assert.deepEqual(received.workflowVideoAdapters,provider.adapters);
 assert.equal(received.storage,provider.storage);
 assert.equal(typeof received.workflowVideoAuthorizeJob,"function");
 assert.equal(typeof received.workflowAudioAdapterOptions,"function");
 assert.equal(received.workflowDubbingWebhookWorkerEnabled,true);
 assert.equal(received.workflowDubbingWebhookWorkerId,"workflow-video-worker-test-elevenlabs-dubbing");
 assert.equal(workflowStarted,1);assert.equal(videoStarted,0);assert.equal(dubbingWebhookStarted,1);
 await worker.close();assert.equal(closed,1);
});

test("workflow-only worker refuses to start without canonical Supabase workflow configuration",async()=>{
 let runtimeCreated=false;
 const env={...baseEnv,CLOUD_VIDEO_WORKER_ENABLED:"false",VIDEO_GATEWAY_ENABLED:"false",VIDEO_GATEWAY_ALLOW_REMOTE:"false",
  NEON_WORKFLOW_WORKER_ENABLED:"true",CLOUD_WORKFLOWS_POSTGRES_ENABLED:"false",AUTH_MODE:"supabase",
  SUPABASE_URL:"https://example.supabase.co",SUPABASE_SECRET_KEY:"sb_secret_test"};
 await assert.rejects(startNeonStagingWorkerProcess({env,processRef:null,async createRuntime(){runtimeCreated=true;return{};}}),
  /canonical workflow definitions/);
 assert.equal(runtimeCreated,false);
});

test("workflow worker startup remains blocked until financial and dispatch readiness pass",async()=>{
 let closed=0,started=0;
 const env={...baseEnv,CLOUD_VIDEO_WORKER_ENABLED:"false",VIDEO_GATEWAY_ENABLED:"false",VIDEO_GATEWAY_ALLOW_REMOTE:"false",
  NEON_WORKFLOW_WORKER_ENABLED:"true",NEON_WORKFLOW_EXECUTION_DISPATCH_ENABLED:"true",CLOUD_WORKFLOWS_POSTGRES_ENABLED:"true",
  AUTH_MODE:"supabase",SUPABASE_URL:"https://example.supabase.co",SUPABASE_SECRET_KEY:"sb_secret_test"};
 await assert.rejects(startNeonStagingWorkerProcess({env,processRef:null,fetchImpl:async()=>{throw new Error("unexpected fetch");},
  async createRuntime(){return{async checkReadiness(){return{workflowExecution:{runtimeReady:true,storageReady:true,assetRegistryReady:true,dispatchReady:false}};},
   async startWorkflowWorker(){started++;return{started:true};},async close(){closed++;}};}}),
  /quote admission and financial settlement/);
 assert.equal(started,0);assert.equal(closed,1);
});


test("workflow-only worker refuses startup when private object storage is not ready",async()=>{
 let closed=0,started=0;
 const env={...baseEnv,CLOUD_VIDEO_WORKER_ENABLED:"false",VIDEO_GATEWAY_ENABLED:"false",VIDEO_GATEWAY_ALLOW_REMOTE:"false",
  NEON_WORKFLOW_WORKER_ENABLED:"true",NEON_WORKFLOW_EXECUTION_DISPATCH_ENABLED:"true",CLOUD_WORKFLOWS_POSTGRES_ENABLED:"true",
  AUTH_MODE:"supabase",SUPABASE_URL:"https://example.supabase.co",SUPABASE_SECRET_KEY:"sb_secret_test"};
 await assert.rejects(startNeonStagingWorkerProcess({env,processRef:null,
  async createRuntime(){return{
   async checkReadiness(){return{workflowExecution:{runtimeReady:true,storageReady:true,privateStorageReady:false,assetRegistryReady:true,dispatchReady:true}};},
   async startWorkflowWorker(){started++;return{started:true};},async close(){closed++;}
  };}}),/private asset registry and object storage/);
 assert.equal(started,0);assert.equal(closed,1);
});


test("dedicated worker forwards Google workload identity and HeyGen consent resolvers to the provider registry",async()=>{
 const proc=processStub();
 const authorizeAvatar=async()=>({authorized:true,consentVerified:true});
 const getGoogleAccessToken=async()=>"short-lived-token";
 const resolveGcsOutputUrl=async({uri})=>"https://storage.googleapis.com/"+uri.slice(5)+"?signed=1";
 let providerArgs;
 const worker=await startNeonStagingWorkerProcess({
  env:baseEnv,processRef:proc,workerId:"identity-worker-test",
  authorizeAvatar,getGoogleAccessToken,resolveGcsOutputUrl,
  createProviderAdapters(args){providerArgs=args;return provider;},
  async createRuntime(){return{
   async checkReadiness(){return{workerReady:true,storage:{ready:true}};},
   async startVideoWorker(){return{started:true};},async close(){}
  };}
 });
 assert.equal(providerArgs.authorizeAvatar,authorizeAvatar);
 assert.equal(providerArgs.getGoogleAccessToken,getGoogleAccessToken);
 assert.equal(providerArgs.resolveGcsOutputUrl,resolveGcsOutputUrl);
 await worker.close();
});

test("workflow-only staging worker forwards the governed timeline adapter factory",async()=>{
 const proc=processStub();let received,started=0,closed=0;
 const createWorkflowTimelineAdapter=async()=>({provider:"ffmpeg",supported:true,supportedKinds:["timeline"],async execute(){}});
 const timelineWorkspaceContext=async()=>({projectId:"223e4567-e89b-42d3-a456-426614174000",document:{}});
 const env={...baseEnv,CLOUD_VIDEO_WORKER_ENABLED:"false",VIDEO_GATEWAY_ENABLED:"false",VIDEO_GATEWAY_ALLOW_REMOTE:"false",
  NEON_WORKFLOW_WORKER_ENABLED:"true",NEON_WORKFLOW_EXECUTION_DISPATCH_ENABLED:"true",CLOUD_WORKFLOWS_POSTGRES_ENABLED:"true",
  AUTH_MODE:"supabase",SUPABASE_URL:"https://example.supabase.co",SUPABASE_SECRET_KEY:"sb_secret_test"};
 const worker=await startNeonStagingWorkerProcess({env,processRef:proc,workerId:"timeline-worker-test",
  createWorkflowTimelineAdapter,workflowTimelineWorkspaceContext:timelineWorkspaceContext,fetchImpl:async()=>{throw new Error("no network access is expected during worker composition");},
  async createRuntime(args){received=args;return{
   async checkReadiness(){return{branch:"executive-visuals-staging",workflowExecution:{runtimeReady:true,storageReady:true,
    privateStorageReady:true,assetRegistryReady:true,dispatchReady:true}};},
   async startWorkflowWorker(){started++;return{started:true};},async close(){closed++;}
  };}});
 assert.equal(received.createWorkflowTimelineAdapter,createWorkflowTimelineAdapter);
 assert.equal(received.workflowTimelineWorkspaceContext,timelineWorkspaceContext);
 assert.equal(started,1);
 await worker.close();
 assert.equal(closed,1);
});


test("registers the built-in FFmpeg timeline adapter only behind the explicit timeline-render flag",async()=>{
 const proc=processStub();let received,started=0;
 const timelineWorkspaceContext=async()=>({projectId:"223e4567-e89b-42d3-a456-426614174000",document:{}});
 const env={...baseEnv,CLOUD_VIDEO_WORKER_ENABLED:"false",VIDEO_GATEWAY_ENABLED:"false",VIDEO_GATEWAY_ALLOW_REMOTE:"false",
  NEON_WORKFLOW_WORKER_ENABLED:"true",NEON_WORKFLOW_EXECUTION_DISPATCH_ENABLED:"true",NEON_WORKFLOW_TIMELINE_RENDER_ENABLED:"true",
  CLOUD_WORKFLOWS_POSTGRES_ENABLED:"true",CORE_POSTGRES_PROJECTS_ENABLED:"true",AUTH_MODE:"supabase",
  SUPABASE_URL:"https://example.supabase.co",SUPABASE_SECRET_KEY:"sb_secret_test"};
 const worker=await startNeonStagingWorkerProcess({env,processRef:proc,workerId:"timeline-worker-built-in",
  workflowTimelineWorkspaceContext:timelineWorkspaceContext,fetchImpl:async()=>{throw new Error("no network access is expected during adapter construction");},
  async createRuntime(args){received=args;return{
   async checkReadiness(){return{branch:"executive-visuals-staging",workflowExecution:{runtimeReady:true,storageReady:true,
    privateStorageReady:true,assetRegistryReady:true,dispatchReady:true,timelineExecutionReady:true}};},
   async startWorkflowWorker(){started++;return{started:true};},async close(){}
  };}});
 assert.equal(typeof received.createWorkflowTimelineAdapter,"function");
 const assets={get:async()=>null,register:async()=>({assetId:"66666666-6666-4666-8666-666666666666"})};
 const storage={uploadFile:async()=>({}),createSignedUrl:async()=>"https://private.example/source",verifyObject:async()=>({})};
 const executions={getFinancialSettlementContext:async()=>({})};
 const providerOperations={beginOperation:async()=>({}),markSubmitting:async()=>({}),recordSubmission:async()=>({}),
  completeOperation:async()=>({}),markReconciliationRequired:async()=>({})};
 const adapter=await received.createWorkflowTimelineAdapter({assets,storage,executions,providerOperations,
  workerId:"timeline-worker-built-in",timelineWorkspaceContext});
 assert.equal(adapter.provider,"ffmpeg");
 assert.equal(adapter.supported,true);
 assert.deepEqual(adapter.supportedKinds,["timeline"]);
 assert.equal(started,1);
 await worker.close();
});

test("dedicated worker composes Aleph 2.0 only from the canonical provider registry and starts behind transformation readiness",async()=>{
 const proc=processStub();let received,started=0,closed=0,registryCalls=0;
 const transformation={runwayAdapter:{id:"runway:aleph2"},sourceResolver:{prepare:async()=>({})},validateOutputUrl:()=>true};
 const registeredProvider={adapters:[],transformation,storage:provider.storage,authorizeJob:provider.authorizeJob,authorizeSubmit:async()=>true};
 const env={...baseEnv,CLOUD_VIDEO_WORKER_ENABLED:"false",NEON_VIDEO_TRANSFORMATION_WORKER_ENABLED:"true"};
 const worker=await startNeonStagingWorkerProcess({
  env,processRef:proc,workerId:"aleph2-composition-test",
  createProviderAdapters(args){registryCalls++;assert.equal(args.workflowOnly,true);return registeredProvider;},
  async createRuntime(args){received=args;return{
   async checkReadiness(){return{branch:"executive-visuals-staging",storage:{ready:true},transformationWorkerReady:true};},
   async startTransformationWorker(){started++;return{started:true};},
   async close(){closed++;}
  };}
 });
 assert.equal(registryCalls,1);
 assert.equal(received.transformationProvider,registeredProvider);
 assert.equal(typeof received.createTransformationDependencies,"function");
 assert.equal(started,1);
 assert.match(proc.stdout.last,/transformationWorker":"started/);
 await worker.close();assert.equal(closed,1);
});

test("requested Aleph 2.0 worker fails before runtime creation when canonical provider registry lacks its transformation boundary",async()=>{
 let runtimeCreated=false;
 const incomplete={adapters:[],transformation:{runwayAdapter:{provider:"runway",model:"aleph2"}},storage:provider.storage,authorizeJob:provider.authorizeJob};
 const env={...baseEnv,CLOUD_VIDEO_WORKER_ENABLED:"false",NEON_VIDEO_TRANSFORMATION_WORKER_ENABLED:"true"};
 await assert.rejects(startNeonStagingWorkerProcess({
  env,processRef:null,createProviderAdapters(){return incomplete;},
  async createRuntime(){runtimeCreated=true;return{};}
 }),/allowlisted Runway Aleph 2.0 adapter and separate submit authorization/);
 assert.equal(runtimeCreated,false);
});

test("worker event logger emits only bounded operational fields and excludes secrets or payloads", () => {
  const lines = [];
  const log = createSafeWorkerEventLogger(line => lines.push(line));
  log({
    type: "workflow.worker.cycle_failed",
    at: "2026-12-08T18:00:00.000Z",
    code: "PROVIDER_TIMEOUT",
    status: "failed",
    failures: 2,
    claimed: true,
    finished: false,
    accessToken: "must-not-appear",
    providerRequest: { prompt: "private prompt" },
    errorMessage: "private provider response"
  });
  assert.equal(lines.length, 1);
  const record = JSON.parse(lines[0]);
  assert.deepEqual(record, {
    type: "workflow.worker.cycle_failed",
    at: "2026-12-08T18:00:00.000Z",
    code: "PROVIDER_TIMEOUT",
    status: "failed",
    failures: 2,
    claimed: true,
    finished: false
  });
  log({ type: "invalid event with spaces", secret: "ignored" });
  log({ type: "x".repeat(200), accessToken: "ignored" });
  log({ type: "workflow.worker.cycle_failed", code: "token:secret", status: "provider response contains private data" });
  assert.equal(JSON.parse(lines[1]).code, undefined);
  assert.equal(JSON.parse(lines[1]).status, undefined);
  assert.equal(lines.length, 2);
});

test("worker event logger tolerates a failed log sink without disrupting worker control", () => {
  const log = createSafeWorkerEventLogger(() => { throw new Error("sink unavailable"); });
  assert.doesNotThrow(() => log({ type: "workflow.worker.started", at: "2026-12-08T18:00:00.000Z" }));
});


test("starts the default-off transformation worker only when its dedicated gate and readiness are enabled", async () => {
  const proc = processStub();
  const transformationProvider = {
    adapters: [],
    transformation: { runwayAdapter: {} },
    storage: { async checkReadiness() { return { ready: true }; } },
    authorizeJob: async () => true,
    authorizeSubmit: async () => true
  };
  let received, videoStarted = 0, transformationStarted = 0, closed = 0;
  const runtime = {
    async checkReadiness() { return { transformationWorkerReady: true, workerReady: false, storage: { ready: true }, branch: "staging" }; },
    async startVideoWorker() { videoStarted++; return { started: true }; },
    async startTransformationWorker() { transformationStarted++; return { started: true }; },
    async close() { closed++; }
  };
  const worker = await startNeonStagingWorkerProcess({
    env: { ...baseEnv, NEON_VIDEO_TRANSFORMATION_WORKER_ENABLED: "true", RUNWAY_ALEPH2_ENABLED: "true", RUNWAY_API_USAGE_ENABLED: "true" },
    processRef: proc, workerId: "worker-transform-test",
    createProviderAdapters() { return transformationProvider; },
    async createRuntime(args) { received = args; return runtime; }
  });
  assert.equal(videoStarted, 0, "transformation-only mode must not start the generic generation worker");
  assert.equal(transformationStarted, 1);
  assert.equal(received.transformationProvider, transformationProvider);
  assert.equal(received.transformationWorkerId, "worker-transform-test-transformation");
  assert.equal(typeof received.createTransformationDependencies, "function");
  assert.match(proc.stdout.last, /transformationWorker.*started/);
  await worker.close();
  assert.equal(closed, 1);
});

test("staging worker resolves Enterprise dubbing features from the active billing entitlement snapshot",async()=>{
 const proc=processStub();let received,requests=0;
 const ownerId="11111111-1111-4111-8111-111111111111";
 const env={...baseEnv,CLOUD_VIDEO_WORKER_ENABLED:"false",VIDEO_GATEWAY_ENABLED:"false",VIDEO_GATEWAY_ALLOW_REMOTE:"false",
  NEON_WORKFLOW_WORKER_ENABLED:"true",NEON_WORKFLOW_EXECUTION_DISPATCH_ENABLED:"true",CLOUD_WORKFLOWS_POSTGRES_ENABLED:"true",
  AUTH_MODE:"supabase",SUPABASE_URL:"https://example.supabase.co",SUPABASE_SECRET_KEY:"sb_secret_test"};
 const worker=await startNeonStagingWorkerProcess({
  env,processRef:proc,workerId:"workflow-entitlement-test",
  fetchImpl:async(url,options)=>{
   requests++;
   assert.match(String(url),/customer_subscriptions/);
   assert.match(String(url),/owner_id=eq\./);
   assert.equal(options.headers.apikey,"sb_secret_test");
   return Response.json([{status:"active",plan_code:"enterprise",plan_version:1,current_period_end:"2027-12-01T00:00:00.000Z",
    entitlements_snapshot:{dubbing:{transcript_edit:true,regeneration:true}}}]);
  },
  createProviderAdapters(){throw new Error("No video providers should be initialized.");},
  async createRuntime(args){received=args;return{
   async checkReadiness(){return{branch:"executive-visuals-staging",workflowExecution:{runtimeReady:true,storageReady:true,privateStorageReady:true,assetRegistryReady:true,dispatchReady:true}};},
   async startWorkflowWorker(){return{started:true};},async close(){}
  };}
 });
 assert.equal(await received.workflowDubbingEnterpriseEntitlement({ownerId,feature:"dubbing.transcript_edit"}),true);
 assert.equal(await received.workflowDubbingEnterpriseEntitlement({ownerId,feature:"dubbing.regeneration"}),true);
 assert.equal(await received.workflowDubbingEnterpriseEntitlement({ownerId,feature:"dubbing.other"}),false);
 assert.equal(requests,2);
 await worker.close();
});


test("starts a transformation-only worker without enabling the ordinary video or workflow workers",async()=>{
 const proc=processStub();let received,providerArgs,transformationStarted=0,videoStarted=0,workflowStarted=0,closed=0;
 const transformationProvider={
  adapters:[],
  transformation:{runwayAdapter:{provider:"runway",model:"aleph2"}},
  storage:{async checkReadiness(){return{ready:true};}},
  authorizeJob:async()=>true,
  authorizeSubmit:async()=>true
 };
 const env={...baseEnv,CLOUD_VIDEO_WORKER_ENABLED:"false",VIDEO_GATEWAY_ENABLED:"false",VIDEO_GATEWAY_ALLOW_REMOTE:"false",
  NEON_WORKFLOW_WORKER_ENABLED:"false",NEON_VIDEO_TRANSFORMATION_WORKER_ENABLED:"true"};
 const worker=await startNeonStagingWorkerProcess({
  env,processRef:proc,workerId:"transformation-only-worker-test",
  createProviderAdapters(args){providerArgs=args;return transformationProvider;},
  async createRuntime(args){received=args;return{
   async checkReadiness(){return{branch:"executive-visuals-staging",transformationWorkerReady:true};},
   async startTransformationWorker(){transformationStarted++;return{started:true};},
   async startVideoWorker(){videoStarted++;return{started:true};},
   async startWorkflowWorker(){workflowStarted++;return{started:true};},
   async close(){closed++;}
  };}
 });
 assert.equal(providerArgs.workflowOnly,true);
 assert.equal(received.transformationProvider,transformationProvider);
 assert.equal(typeof received.createTransformationDependencies,"function");
 assert.equal(transformationStarted,1);
 assert.equal(videoStarted,0);
 assert.equal(workflowStarted,0);
 assert.match(proc.stdout.last,/transformation-only-worker-test/);
 await worker.close();
 assert.equal(closed,1);
});


test("closes the dedicated timeline PostgreSQL pool exactly once on normal shutdown and startup failure",async()=>{
 const runCase=async({failReadiness})=>{
  const proc=processStub();let poolEnds=0,runtimeCloses=0;
  const env={...baseEnv,CLOUD_VIDEO_WORKER_ENABLED:"false",VIDEO_GATEWAY_ENABLED:"false",VIDEO_GATEWAY_ALLOW_REMOTE:"false",
   NEON_WORKFLOW_WORKER_ENABLED:"true",NEON_WORKFLOW_EXECUTION_DISPATCH_ENABLED:"true",
   NEON_WORKFLOW_TIMELINE_RENDER_ENABLED:"true",CLOUD_WORKFLOWS_POSTGRES_ENABLED:"true",
   CORE_POSTGRES_PROJECTS_ENABLED:"true",AUTH_MODE:"supabase",
   SUPABASE_URL:"https://example.supabase.co",SUPABASE_SECRET_KEY:"sb_secret_test"};
  const workerOptions={
   env,processRef:proc,workerId:"timeline-pool-close-test",
   createTimelinePool:async()=>({
    async connect(){return{async query(){return{rows:[]};},release(){}};},
    async end(){poolEnds++;}
   }),
   async createRuntime(args){
    assert.equal(typeof args.workflowTimelineWorkspaceContext,"function");
    return{
     async checkReadiness(){return{branch:"executive-visuals-staging",workflowExecution:{
      runtimeReady:!failReadiness,storageReady:true,assetRegistryReady:true,privateStorageReady:true,
      dispatchReady:true,timelineExecutionReady:true
     }};},
     async startWorkflowWorker(){return{started:true};},
     async close(){runtimeCloses++;}
    };
   }
  };
  if(failReadiness){
   await assert.rejects(()=>startNeonStagingWorkerProcess(workerOptions),/startup blocked/);
  }else{
   const worker=await startNeonStagingWorkerProcess(workerOptions);
   await worker.close();
  }
  assert.equal(poolEnds,1);
  assert.equal(runtimeCloses,1);
 };
 await runCase({failReadiness:false});
 await runCase({failReadiness:true});
});

test("still closes the timeline pool when runtime shutdown rejects",async()=>{
 const proc=processStub();let poolEnds=0;
 const env={...baseEnv,CLOUD_VIDEO_WORKER_ENABLED:"false",VIDEO_GATEWAY_ENABLED:"false",VIDEO_GATEWAY_ALLOW_REMOTE:"false",
  NEON_WORKFLOW_WORKER_ENABLED:"true",NEON_WORKFLOW_EXECUTION_DISPATCH_ENABLED:"true",
  NEON_WORKFLOW_TIMELINE_RENDER_ENABLED:"true",CLOUD_WORKFLOWS_POSTGRES_ENABLED:"true",
  CORE_POSTGRES_PROJECTS_ENABLED:"true",AUTH_MODE:"supabase",
  SUPABASE_URL:"https://example.supabase.co",SUPABASE_SECRET_KEY:"sb_secret_test"};
 const worker=await startNeonStagingWorkerProcess({
  env,processRef:proc,workerId:"timeline-pool-close-error-test",
  createTimelinePool:async()=>({
   async connect(){return{async query(){return{rows:[]};},release(){}};},
   async end(){poolEnds++;}
  }),
  async createRuntime(){return{
   async checkReadiness(){return{branch:"executive-visuals-staging",workflowExecution:{
    runtimeReady:true,storageReady:true,assetRegistryReady:true,privateStorageReady:true,
    dispatchReady:true,timelineExecutionReady:true
   }};},
   async startWorkflowWorker(){return{started:true};},
   async close(){throw new Error("runtime shutdown failed");}
  };}
 });
 await assert.rejects(()=>worker.close(),/runtime shutdown failed/);
 assert.equal(poolEnds,1);
});
