import test from "node:test";
import assert from "node:assert/strict";
import {evaluateRenderNeonWorkerReadiness} from "../render-neon-worker-readiness.mjs";
import {readFile} from "node:fs/promises";
import {approvedNeonStagingIdentity,approvedNeonWorkerDatabaseUrl} from "./fixtures/neon-staging-identity.mjs";

const baseEnv={
 ...approvedNeonStagingIdentity,
 NEON_STAGING_RUNTIME_ENABLED:"true",NEON_STAGING_WORKER_PROCESS_ENABLED:"true",
 NEON_WORKER_DATABASE_URL:approvedNeonWorkerDatabaseUrl,
 NEON_STORAGE_ACCESS_KEY_ID:"api-key-id",NEON_STORAGE_SECRET_ACCESS_KEY:"api-storage-secret",
 NEON_WORKER_STORAGE_ENDPOINT:"https://"+approvedNeonStagingIdentity.NEON_STAGING_BRANCH_ID+".storage.c-9.us-east-2.aws.neon.tech",
 NEON_WORKER_STORAGE_REGION:"us-east-2",NEON_WORKER_STORAGE_ACCESS_KEY_ID:"worker-key-id",
 NEON_WORKER_STORAGE_SECRET_ACCESS_KEY:"worker-storage-secret",NEON_WORKER_STORAGE_BUCKET:"executive-visuals-media"
};
const render={serviceType:"background_worker",plan:"starter",environment:"staging",branch:"feat/batch-219-render-worker-readiness",autoDeploy:false};

test("blocks a free Render background worker because Render does not offer free worker compute",()=>{
 const result=evaluateRenderNeonWorkerReadiness({env:baseEnv,render:{...render,plan:"free"}});
 assert.equal(result.ready,false);
 assert.ok(result.blockers.includes("RENDER_BACKGROUND_WORKER_HAS_NO_FREE_COMPUTE"));
 assert.equal(result.secretsExposed,false);
});

test("requires explicit cost approval and a recorded monthly ceiling before paid worker readiness",()=>{
 const result=evaluateRenderNeonWorkerReadiness({env:baseEnv,render});
 assert.equal(result.ready,false);
 assert.ok(result.blockers.includes("EXPLICIT_RENDER_COST_APPROVAL_REQUIRED"));
});

test("passes only with staging-only manual deployment, dedicated worker credentials and explicit cost approval",()=>{
 const env={...baseEnv,RENDER_COST_APPROVED:"true",RENDER_APPROVED_MONTHLY_COST_USD:"7",RENDER_COST_APPROVAL_REFERENCE:"owner-approved-budget-2026-12"};
 const result=evaluateRenderNeonWorkerReadiness({env,render});
 assert.equal(result.ready,true);
 assert.deepEqual(result.blockers,[]);
 assert.equal(result.workerDatabaseRole,"executive_visuals_worker_login");
 assert.equal(result.workerBucket,"executive-visuals-media");
 assert.ok(result.warnings.includes("REMOTE_PROVIDER_EXECUTION_DISABLED"));
});

test("rejects production branch, auto deploy and a web service masquerading as a worker",()=>{
 const result=evaluateRenderNeonWorkerReadiness({env:baseEnv,render:{...render,serviceType:"web_service",branch:"main",autoDeploy:true}});
 assert.ok(result.blockers.includes("RENDER_SERVICE_TYPE_MUST_BE_BACKGROUND_WORKER"));
 assert.ok(result.blockers.includes("RENDER_BRANCH_MUST_NOT_BE_PRODUCTION"));
 assert.ok(result.blockers.includes("RENDER_STAGING_AUTO_DEPLOY_MUST_BE_DISABLED"));
});

test("rejects shared worker credentials and a storage endpoint from another branch",()=>{
 const result=evaluateRenderNeonWorkerReadiness({env:{...baseEnv,
  NEON_WORKER_DATABASE_URL:baseEnv.NEON_DATABASE_URL,
  NEON_WORKER_STORAGE_ACCESS_KEY_ID:baseEnv.NEON_STORAGE_ACCESS_KEY_ID,
  NEON_WORKER_STORAGE_SECRET_ACCESS_KEY:baseEnv.NEON_STORAGE_SECRET_ACCESS_KEY,
  NEON_WORKER_STORAGE_ENDPOINT:"https://br-other-branch.storage.c-9.us-east-2.aws.neon.tech"
 },render});
 assert.ok(result.blockers.includes("NEON_WORKER_DATABASE_CREDENTIALS_NOT_SEPARATE"));
 assert.ok(result.blockers.includes("NEON_WORKER_STORAGE_CREDENTIALS_NOT_SEPARATE"));
 assert.ok(result.blockers.includes("NEON_WORKER_STORAGE_BRANCH_MISMATCH"));
});

test("remote provider execution requires a separate explicit approval gate",()=>{
 const result=evaluateRenderNeonWorkerReadiness({env:{...baseEnv,VIDEO_GATEWAY_ALLOW_REMOTE:"true"},render});
 assert.ok(result.blockers.includes("EXPLICIT_RENDER_COST_APPROVAL_REQUIRED"));
 assert.ok(result.blockers.includes("REMOTE_PROVIDER_EXECUTION_APPROVAL_REQUIRED"));
});

test("deployment runbook records live service drift and free-tier durability limits without authorizing production changes",async()=>{
 const doc=await readFile(new URL("../../docs/ops/BATCH-219-RENDER-NEON-WORKER-READINESS.md",import.meta.url),"utf8");
 assert.match(doc,/no Render health-check path was configured/i);
 assert.match(doc,/Free web services have ephemeral filesystems/i);
 assert.match(doc,/DO NOT SYNC|Do not sync/i);
 assert.match(doc,/No dedicated background worker is currently deployed/i);
 assert.match(doc,/No background worker service has been created/i);
});

test("Render preflight rejects the production-capable Neon project even when the worker URL looks valid",()=>{
 const result=evaluateRenderNeonWorkerReadiness({env:{...baseEnv,
  NEON_STAGING_PROJECT_ID:"dawn-credit-96457353",NEON_STAGING_BRANCH_ID:"br-cool-meadow-befe3yf4",
  NEON_WORKER_STORAGE_ENDPOINT:"https://br-cool-meadow-befe3yf4.storage.c-9.us-east-2.aws.neon.tech"
 },render});
 assert.ok(result.blockers.includes("NEON_STAGING_IDENTITY_NOT_APPROVED"));
});
