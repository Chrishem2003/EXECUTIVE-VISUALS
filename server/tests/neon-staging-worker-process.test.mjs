import test from "node:test";
import assert from "node:assert/strict";
import { startNeonStagingWorkerProcess } from "../neon-staging-worker-process.mjs";

const baseEnv = {
  NEON_STAGING_WORKER_PROCESS_ENABLED: "true",
  NEON_STAGING_RUNTIME_ENABLED: "true",
  NEON_STAGING_BRANCH_NAME: "executive-visuals-staging",
  NEON_WORKER_DATABASE_URL: "postgresql://executive_visuals_worker_login:test@ep-staging-pooler.us-east-2.aws.neon.tech/executive_visuals?sslmode=require",
  NEON_WORKER_STORAGE_ENDPOINT: "https://br-staging.storage.c-9.us-east-2.aws.neon.tech",
  NEON_WORKER_STORAGE_REGION: "us-east-2",
  NEON_WORKER_STORAGE_ACCESS_KEY_ID: "worker_test_key",
  NEON_WORKER_STORAGE_SECRET_ACCESS_KEY: "w".repeat(40),
  NEON_WORKER_STORAGE_BUCKET: "executive-visuals-media",
  NEON_CUSTOMER_CREDITS_PER_USD: "100",
  NEON_CUSTOMER_TARGET_MARGIN_BPS: "3000",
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
  assert.equal(received.quoteCustomerCredits({ currency: "USD", amountMicros: 1250000 }), 179);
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


test("workflow worker loads knowledge context only from the canonical Supabase project workspace",async()=>{
 const ownerId="123e4567-e89b-42d3-a456-426614174000";
 const projectId="223e4567-e89b-42d3-a456-426614174000";
 const requests=[];
 const fetchImpl=async(url,options={})=>{
  requests.push(String(url));
  let payload=[];
  if(String(url).includes("/rest/v1/projects?select=id&limit=0"))payload=[];
  else if(String(url).includes("/rest/v1/projects?select=id,owner_id&id=eq."))payload=[{id:projectId,owner_id:ownerId}];
  else if(String(url).includes("/rest/v1/project_workspace_documents?"))payload=[{project_id:projectId,revision:9,document:{researchSources:[],knowledgeRecords:[{id:"knowledge-1",title:"Launch notes",content:"Verified customer positioning",tags:["launch"],kind:"Finding",status:"Verified",sourceIds:[]}]},updated_at:"2026-12-13T03:00:00.000Z"}];
  else throw new Error("Unexpected Supabase request: "+url);
  return {ok:true,status:200,async text(){return JSON.stringify(payload);}};
 };
 const workerEnv={...baseEnv,NEON_WORKFLOW_WORKER_ENABLED:"true",AUTH_MODE:"supabase",
  SUPABASE_URL:"https://supabase.example.test",SUPABASE_SECRET_KEY:"sb_secret_test",
  CLOUD_PROJECTS_POSTGRES_ENABLED:"true",CLOUD_WORKFLOWS_POSTGRES_ENABLED:"true"};
 const processRef=processStub();
 let runtimeOptions=null,startedWorkflow=false;
 const runtime={
  async checkReadiness(){return{workerReady:true,storage:{ready:true},workflowExecution:{runtimeReady:true,storageReady:true,assetRegistryReady:true,privateStorageReady:true,dispatchReady:true}};},
  async startVideoWorker(){return{started:true};},
  async startWorkflowWorker(){startedWorkflow=true;return{started:true};},
  async close(){}
 };
 const result=await startNeonStagingWorkerProcess({
  env:workerEnv,fetchImpl,processRef,createProviderAdapters:()=>provider,
  createWorkflowNodeExecutor:async()=>async()=>({ok:true}),
  createRuntime:async options=>{runtimeOptions=options;return runtime;}
 });
 assert.equal(typeof runtimeOptions.workflowWorkspaceContext,"function");
 const context=await runtimeOptions.workflowWorkspaceContext({ownerId,projectId});
 assert.equal(context.revision,9);
 assert.equal(context.document.knowledgeRecords[0].content,"Verified customer positioning");
 assert.equal(startedWorkflow,true);
 assert.ok(requests.some(url=>url.includes("/rest/v1/project_workspace_documents?")));
 await result.close();
});

test("workflow worker refuses SQLite project/workspace fallback when canonical Supabase storage is disabled",async()=>{
 const workerEnv={...baseEnv,NEON_WORKFLOW_WORKER_ENABLED:"true",AUTH_MODE:"supabase",
  SUPABASE_URL:"https://supabase.example.test",SUPABASE_SECRET_KEY:"sb_secret_test",
  CLOUD_PROJECTS_POSTGRES_ENABLED:"false",CLOUD_WORKFLOWS_POSTGRES_ENABLED:"true"};
 await assert.rejects(startNeonStagingWorkerProcess({
  env:workerEnv,processRef:processStub(),createProviderAdapters:()=>provider,
  createRuntime:async()=>{throw new Error("runtime must not be created");}
 }),/canonical Supabase project\/workspace/);
});
