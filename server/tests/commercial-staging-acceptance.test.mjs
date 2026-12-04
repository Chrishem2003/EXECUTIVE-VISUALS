import test from "node:test";
import assert from "node:assert/strict";
import { evaluateCommercialStagingHealth } from "../commercial-staging-acceptance.mjs";

const readyPayload=()=>({
  status:"ok",authMode:"supabase",
  authSession:{configurationReady:true,opaqueCookie:true,encryptedServerTokens:true},
  database:"postgres",
  cloudProjects:{ready:true,durableAcrossDeploys:true},
  creativeArtifacts:{ready:true,durableAcrossDeploys:true},
  cloudMedia:{enabled:true,ready:true,storage:"private-object-storage",blockers:[]},
  cloudVideoWorker:{enabled:true,remoteExecutionGates:true,providerCredentialConfigured:true,outputHostAllowlistConfigured:true},
  billing:{enabled:true,providerKeyConfigured:true,webhookSecretConfigured:true,paddlePesapal:{ready:true}}
});

test("commercial staging acceptance passes only when every critical customer-data-plane gate is ready",()=>{
  const result=evaluateCommercialStagingHealth({httpStatus:200,payload:readyPayload()});
  assert.equal(result.ready,true);
  assert.ok(result.checks.every(item=>item.status==="passed"));
});

test("HTTP 200 alone cannot make a SQLite and local-disk demo commercially ready",()=>{
  const payload=readyPayload();
  payload.database="sqlite";
  payload.cloudProjects={ready:false,durableAcrossDeploys:false};
  payload.cloudMedia={enabled:false,ready:false,storage:"local-disk"};
  const result=evaluateCommercialStagingHealth({httpStatus:200,payload});
  assert.equal(result.ready,false);
  assert.deepEqual(result.checks.filter(item=>item.status==="blocked").map(item=>item.id),[
    "durable-project-database","private-cloud-media"
  ]);
});

test("a Supabase creative-artifact 401 blocks acceptance even if other services report ready",()=>{
  const payload=readyPayload();
  payload.creativeArtifacts={backend:"supabase-postgres",configured:true,ready:false,durableAcrossDeploys:false,errorCode:"CREATIVE_ARTIFACT_DATABASE_HTTP_401"};
  const result=evaluateCommercialStagingHealth({httpStatus:200,payload});
  assert.equal(result.ready,false);
  assert.equal(result.checks.find(item=>item.id==="durable-creative-artifacts").status,"blocked");
});

test("billing and real provider-backed video worker cannot be inferred from configured UI flags",()=>{
  const payload=readyPayload();
  payload.billing={enabled:false,providerKeyConfigured:false,webhookSecretConfigured:false,paddlePesapal:{ready:false}};
  payload.cloudVideoWorker={enabled:true,remoteExecutionGates:false,providerCredentialConfigured:false,outputHostAllowlistConfigured:false};
  const result=evaluateCommercialStagingHealth({httpStatus:200,payload});
  assert.equal(result.ready,false);
  assert.equal(result.checks.find(item=>item.id==="commercial-billing").status,"blocked");
  assert.equal(result.checks.find(item=>item.id==="remote-video-worker").status,"blocked");
});

test("non-200 health responses always block commercial acceptance",()=>{
  const result=evaluateCommercialStagingHealth({httpStatus:503,payload:readyPayload()});
  assert.equal(result.ready,false);
  assert.equal(result.checks[0].status,"blocked");
});
