import test from "node:test";
import assert from "node:assert/strict";
import { createSafeWorkerEventLogger, startNeonStagingWorkerProcess } from "../neon-staging-worker-process.mjs";

const baseEnv = {
  NEON_STAGING_WORKER_PROCESS_ENABLED: "true",
  NEON_STAGING_RUNTIME_ENABLED: "true",
  NEON_STAGING_BRANCH_NAME: "executive-visuals-staging",
  CLOUD_VIDEO_WORKER_ENABLED: "true",
  VIDEO_GATEWAY_ENABLED: "true",
  VIDEO_GATEWAY_ALLOW_REMOTE: "true",
  NEON_CUSTOMER_CREDITS_PER_USD: "100"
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
test("worker process recovery limit matches the worker's maximum bounded batch",async()=>{
 let runtimeCreated=false;
 await assert.rejects(startNeonStagingWorkerProcess({
  env:{...baseEnv,NEON_WORKER_RECOVERY_LIMIT:"101"},processRef:null,
  createProviderAdapters(){return provider;},
  async createRuntime(){runtimeCreated=true;return{};}
 }),/NEON_WORKER_RECOVERY_LIMIT/);
 assert.equal(runtimeCreated,false);
 let received;
 const worker=await startNeonStagingWorkerProcess({
  env:{...baseEnv,NEON_WORKER_RECOVERY_LIMIT:"100"},processRef:null,
  createProviderAdapters(){return provider;},
  async createRuntime(args){received=args;return{
   async checkReadiness(){return{workerReady:true,storage:{ready:true},branch:"executive-visuals-staging"};},
   async startVideoWorker(){return{started:true};},async close(){}
  };}
 });
 assert.equal(received.workerProcessOptions.recoveryLimit,100);
 await worker.close();
});


test("keeps Supabase project authorization separate from Core PostgreSQL workspace context",async()=>{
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
 assert.equal(received.workflowWorkspaceContext,null,"Supabase project authorization must not be reused as a workspace-document source");
 assert.equal(typeof received.workerProcessOptions.onEvent,"function");
 received.workerProcessOptions.onEvent({type:"workflow.worker.started",at:"2026-12-08T18:00:00.000Z",accessToken:"must-not-log"});
 assert.match(proc.stdout.last,/workflow.worker.started/);
 assert.doesNotMatch(proc.stdout.last,/must-not-log/);
 await worker.close();assert.equal(closed,1);
});

test("workflow-only worker uses the Core PostgreSQL workspace resolver instead of Supabase workspace reads",async()=>{
 const proc=processStub();let received,closed=0,workspaceReads=0;
 const env={...baseEnv,CLOUD_VIDEO_WORKER_ENABLED:"false",VIDEO_GATEWAY_ENABLED:"false",VIDEO_GATEWAY_ALLOW_REMOTE:"false",
  NEON_WORKFLOW_WORKER_ENABLED:"true",NEON_WORKFLOW_EXECUTION_DISPATCH_ENABLED:"true",CLOUD_WORKFLOWS_POSTGRES_ENABLED:"true",
  CORE_POSTGRES_PROJECTS_ENABLED:"true",NEON_DATABASE_URL:"postgresql://user:password@ep-example-pooler.us-east-2.aws.neon.tech/executive_visuals?sslmode=require",
  AUTH_MODE:"supabase",SUPABASE_URL:"https://example.supabase.co",SUPABASE_SECRET_KEY:"sb_secret_test"};
 class PoolStub{
  constructor(options){this.options=options;}
  async query(){return{rows:[]};}
  async connect(){return{async query(sql){
   if(sql.includes("FROM executive_visuals_core.projects"))return{rows:[{id:"22222222-2222-4222-8222-222222222222",owner_id:"11111111-1111-4111-8111-111111111111",name:"Workspace",description:"",settings_json:"{}",revision:1,created_at:"2026-01-01",updated_at:"2026-01-01",archived_at:null}]};
   if(sql.includes("FROM executive_visuals_core.project_workspace_documents")){workspaceReads++;return{rows:[{project_id:"22222222-2222-4222-8222-222222222222",revision:7,document_json:"{\"timeline\":{\"tracks\":[]}}",updated_at:"2026-01-01"}]};}
   return{rows:[]};
  },release(){}};}
  async end(){closed++;}
 }
 const worker=await startNeonStagingWorkerProcess({env,processRef:proc,Pool:PoolStub,workerId:"core-workspace-worker",
  fetchImpl:async()=>{throw new Error("No network access is expected during startup.");},
  async createRuntime(args){received=args;return{
   async checkReadiness(){return{branch:"executive-visuals-staging",workflowExecution:{runtimeReady:true,storageReady:true,privateStorageReady:true,assetRegistryReady:true,dispatchReady:true}};},
   async startWorkflowWorker(){return{started:true};},async close(){}
  };}
 });
 assert.equal(typeof received.workflowWorkspaceContext,"function");
 assert.equal(received.workflowWorkspaceContext,received.workflowTimelineWorkspaceContext);
 const ownerId="11111111-1111-4111-8111-111111111111",projectId="22222222-2222-4222-8222-222222222222";
 const resolved=await received.workflowWorkspaceContext({ownerId,projectId});
 assert.deepEqual(resolved,{projectId,revision:7,document:{timeline:{tracks:[]}}});
 const collaboratorResolution=await received.workflowWorkspaceContext({ownerId:"33333333-3333-4333-8333-333333333333",projectId});
 assert.equal(collaboratorResolution,null,"a collaborator-visible project must not be rebound to another tenant owner");
 assert.equal(workspaceReads,1,"workspace documents must not be read after the owner fence rejects the project");
 await worker.close();
 assert.equal(closed,1,"Core PostgreSQL workspace pool must close with the worker");
});

test("workflow-only worker forwards configured providers to durable workflow execution without starting legacy queue",async()=>{
 const proc=processStub();let received,providerArgs,workflowStarted=0,videoStarted=0,dubbingWebhookStarted=0,closed=0;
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
   async checkReadiness(){return{branch:"executive-visuals-staging",workflowExecution:{runtimeReady:true,storageReady:true,
    privateStorageReady:true,assetRegistryReady:true,dispatchReady:true,dubbingLifecycleReady:true,dubbingWebhookWorkerEnabled:true}};},
   async startWorkflowWorker(){workflowStarted++;return{started:true};},
   async startDubbingWebhookWorker(){dubbingWebhookStarted++;return{started:true};},
   async startVideoWorker(){videoStarted++;return{started:true};},
   async close(){closed++;}
  };}
 });
 assert.equal(providerArgs.workflowOnly,true);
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
