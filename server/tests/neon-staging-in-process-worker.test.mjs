import test from "node:test";
import assert from "node:assert/strict";
import { startNeonStagingInProcessWorker } from "../neon-staging-in-process-worker.mjs";

const base={
  NODE_ENV:"production",
  RENDER_GIT_BRANCH:"feat/agency-business-intelligence-release-batch-2026-12-05",
  RENDER_SERVICE_ID:"srv-dbtajsek1f9s73bbe97g",
  NEON_STAGING_RUNTIME_ENABLED:"true",
  NEON_STAGING_BRANCH_NAME:"staging",
  NEON_STAGING_WORKER_IN_PROCESS_ENABLED:"true",
  CLOUD_VIDEO_WORKER_ENABLED:"true",
  VIDEO_GATEWAY_ENABLED:"true",
  VIDEO_GATEWAY_ALLOW_REMOTE:"true"
};

test("in-process worker stays inert without a separate explicit release approval",async()=>{
  let called=0;
  const result=await startNeonStagingInProcessWorker({
    env:base,startWorker:async()=>{called++;throw new Error("must not start");}
  });
  assert.equal(result.enabled,false);
  assert.equal(result.reason,"explicit_staging_worker_release_approval_required");
  assert.equal(called,0);
});

test("in-process worker stays inert when provider remote-execution gates are closed",async()=>{
  let called=0;
  const result=await startNeonStagingInProcessWorker({
    env:{...base,NEON_STAGING_WORKER_IN_PROCESS_RELEASE_APPROVED:"true",VIDEO_GATEWAY_ALLOW_REMOTE:"false"},
    startWorker:async()=>{called++;throw new Error("must not start");}
  });
  assert.equal(result.enabled,false);
  assert.equal(result.reason,"provider_execution_gates_not_enabled");
  assert.equal(called,0);
});

test("approved in-process worker reuses the dedicated worker readiness contract",async()=>{
  let args,closed=0;
  const result=await startNeonStagingInProcessWorker({
    env:{...base,NEON_STAGING_WORKER_IN_PROCESS_RELEASE_APPROVED:"true"},
    processRef:{},
    startWorker:async value=>{
      args=value;
      return {workerId:"staging-worker-test",readiness:{workerReady:true},close:async()=>{closed++;}};
    }
  });
  assert.equal(result.enabled,true);
  assert.equal(result.workerId,"staging-worker-test");
  assert.equal(args.env.NEON_STAGING_WORKER_PROCESS_ENABLED,"true");
  assert.equal(args.env.NEON_STAGING_WORKER_IN_PROCESS_RELEASE_APPROVED,"true");
  await result.close();
  assert.equal(closed,1);
});

test("approved in-process worker close is idempotent across overlapping shutdown signals",async()=>{
 let closed=0;
 const result=await startNeonStagingInProcessWorker({
  env:{...base,NEON_STAGING_WORKER_IN_PROCESS_RELEASE_APPROVED:"true"},
  processRef:{},
  startWorker:async()=>({workerId:"staging-worker-shutdown",readiness:{workerReady:true},close:async()=>{closed++;}})
 });
 await Promise.all([result.close(),result.close(),result.close()]);
 assert.equal(closed,1);
});

test("worker cannot start from production or main",async()=>{
  await assert.rejects(()=>startNeonStagingInProcessWorker({
    env:{...base,NEON_STAGING_WORKER_IN_PROCESS_RELEASE_APPROVED:"true",RENDER_GIT_BRANCH:"main"},
    startWorker:async()=>({workerId:"x",close:async()=>{}})
  }),/restricted to the canonical staging Render branch/);
  await assert.rejects(()=>startNeonStagingInProcessWorker({
    env:{...base,NEON_STAGING_WORKER_IN_PROCESS_RELEASE_APPROVED:"true",RENDER_SERVICE_ID:"srv-production"},
    startWorker:async()=>({workerId:"x",close:async()=>{}})
  }),/restricted to the approved staging Render service/);
});

test("explicit release approval requires the exact staging database identity",async()=>{
  await assert.rejects(()=>startNeonStagingInProcessWorker({
    env:{...base,NEON_STAGING_WORKER_IN_PROCESS_RELEASE_APPROVED:"true",NEON_STAGING_BRANCH_NAME:"production"},
    startWorker:async()=>({workerId:"x",close:async()=>{}})
  }),/exact isolated staging runtime identity/);
});


test("worker rejects the production-capable Neon branch alias",async()=>{
  await assert.rejects(()=>startNeonStagingInProcessWorker({
    env:{...base,NEON_STAGING_WORKER_IN_PROCESS_RELEASE_APPROVED:"true",NEON_STAGING_BRANCH_NAME:"executive-visuals-staging"},
    startWorker:async()=>({workerId:"x",close:async()=>{}})
  }),/exact isolated staging runtime identity/);
});

test("worker readiness failures leave the staging API process available",async()=>{
 const writes=[];
 const result=await startNeonStagingInProcessWorker({
  env:{...base,NEON_STAGING_WORKER_IN_PROCESS_RELEASE_APPROVED:"true"},
  processRef:{stderr:{write:value=>writes.push(value)}},
  startWorker:async()=>{throw Object.assign(new Error("private provider adapter is not ready"),{code:"PROVIDER_NOT_READY"});}
 });
 assert.equal(result.enabled,false);
 assert.equal(result.reason,"worker_readiness_or_provider_configuration_failed");
 assert.match(writes.join(""),/worker not started/);
});
