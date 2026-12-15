import test from "node:test";
import assert from "node:assert/strict";
import { createNeonStagingRuntime } from "../neon-staging-runtime.mjs";

const env = {
  NEON_STAGING_RUNTIME_ENABLED: "true",
  NEON_STAGING_BRANCH_NAME: "staging",
  NEON_DATABASE_URL: "postgresql://ev:secret@ep-staging-pooler.us-east-2.aws.neon.tech/neondb?sslmode=require",
  NEON_VIDEO_TRANSFORMATION_WORKER_ENABLED: "true",
  CLOUD_VIDEO_WORKER_ENABLED: "true",
  VIDEO_GATEWAY_ENABLED: "true",
  VIDEO_GATEWAY_ALLOW_REMOTE: "true"
};

function fakePool() {
  const calls=[];
  return {
    calls,
    async query(sql) {
      calls.push(sql);
      if (sql.includes("video_transformation_plans")) return { rows: [{
        plans_ready:true,tasks_ready:true,provider_submission_timestamp_ready:true,
        create_plan_ready:true,approve_plan_ready:true,reserve_task_ready:true,
        transition_task_ready:true,succeed_task_ready:true,get_task_ready:true,list_plan_ready:true
      }] };
      if (sql.includes("workflow_assets")) return { rows: [{
        table_ready:true,register_ready:true,get_ready:true,quarantine_ready:true,
        reserve_upload_ready:true,complete_upload_ready:true,cancel_upload_ready:true
      }] };
      if (sql.includes("get_video_financial_readiness_v1")) return { rows: [{
        schema_ready:true,credit_ledger_ready:true,budget_ready:true,cost_ledger_ready:true,
        customer_credit_settlement_ready:true
      }] };
      if (sql.includes("enqueue_video_generation_job_v1")) return { rows: [{ atomic_video_enqueue_ready:true }] };
      if (sql.includes("to_regclass")) return { rows: [{ database_name:"neondb",jobs_ready:true,events_ready:true }] };
      throw new Error("Unexpected readiness query: "+sql);
    },
    async end() {}
  };
}

const storage = {
  bucket:"executive-visuals-media",
  async checkReadiness(){return {ready:true,provider:"neon-object-storage"};},
  async verifyObject(){return {size:1,sha256:"a".repeat(64),contentType:"video/mp4"};},
  async upload(){return {size:1,sha256:"a".repeat(64)};},
  async remove(){return true;}
};

function dependencies() {
  return {
    adapters:[{id:"runway:aleph2",provider:"runway",model:"aleph2",
      async submit(){return {taskId:"11111111-1111-4111-8111-111111111111"};},
      async poll(){return {status:"succeeded"};},
      async download(){return {assetIds:[]};},
      async preflight(){return {verified:true};}}],
    mediaIO:{async prepareInput(){return {};},async publish(){return {}; }},
    visualQa:{async inspect(){return {passed:true,evidenceId:"qa:test"};}},
    async resolveActualCost(){return {actualCostMicros:1,currency:"USD",evidenceId:"cost:test"};},
    async settleCustomerCredits(){return {settled:true,ledgerEntryId:"ledger:test"};},
    async authorizeJob(){return true;},
    async authorizeSubmit(){return true;},
    workerId:"neon-staging-aleph2-test-worker"
  };
}

test("Neon transformation worker remains opt-in and requires private storage plus complete runtime-owned dependencies", async () => {
  const pool=fakePool();
  const runtime=await createNeonStagingRuntime({
    env,pool,storage,includeStorage:true,quoteCustomerCredits:()=>100,
    createTransformationDependencies:async()=>dependencies(),
    transformationWorkerId:"neon-staging-aleph2-test-worker"
  });
  assert.equal(runtime.backend,"neon-postgres");
  assert.equal(typeof runtime.videoTransformations.createPlan,"function");
  assert.equal(typeof runtime.transformationWorker.runCycle,"function");
  const readiness=await runtime.checkReadiness();
  assert.equal(readiness.videoTransformations.ready,true);
  assert.equal(readiness.transformationWorkerReady,true);
  assert.equal(runtime.transformationWorkerProcess.status().running,false);
  assert.equal(pool.calls.some(sql=>sql.includes("video_transformation_plans")),true);
  await runtime.close();
});

test("transformation worker fails closed when its dependency factory is absent", async () => {
  await assert.rejects(
    createNeonStagingRuntime({env,pool:fakePool(),storage,includeStorage:true}),
    /requires adapters, private media I\/O/
  );
});

test("transformation worker fails closed without explicitly configured private storage", async () => {
  await assert.rejects(
    createNeonStagingRuntime({
      env,pool:fakePool(),includeStorage:false,
      createTransformationDependencies:async()=>dependencies(),
      transformationWorkerId:"neon-staging-aleph2-test-worker"
    }),
    /explicitly configured private object storage/
  );
});
