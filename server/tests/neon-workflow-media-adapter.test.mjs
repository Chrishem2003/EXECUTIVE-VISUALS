import test from "node:test";
import assert from "node:assert/strict";
import {createNeonWorkflowMediaAdapter} from "../neon-workflow-media-adapter.mjs";
import {createNeonWorkflowNodeExecutor,getNeonWorkflowNodeCapabilities} from "../neon-workflow-node-executor.mjs";

const ownerId="11111111-1111-4111-8111-111111111111";
const projectId="22222222-2222-4222-8222-222222222222";
const sourceAssetId="33333333-3333-4333-8333-333333333333";
const outputAssetId="44444444-4444-4444-8444-444444444444";
const job={id:"job-1",owner_id:ownerId,project_id:projectId,lease_owner:"worker-1",lease_token:"lease-1"};
const run={id:"run-1",ownerId,projectId};
const node={id:"node-1",kind:"media.resize",config:{sourceAssetId,width:1920,height:1080}};
const assets={get:async({assetId})=>({id:assetId,ownerId,projectId,state:"ready",mediaType:assetId===sourceAssetId?"video/mp4":"audio/mpeg"})};

test("media adapter requires both the lease-aware executor and durable settlement",()=>{
  assert.throws(()=>createNeonWorkflowMediaAdapter(),/lease-aware cloud media executor/);
  assert.throws(()=>createNeonWorkflowMediaAdapter({assets,executeMediaJob:async()=>({})}),/durable compute-cost settlement/);
});

test("media adapter maps workflow resize to the cloud executor and settles the private output",async()=>{
  let submitted,settled;
  const adapter=createNeonWorkflowMediaAdapter({assets,
    executeMediaJob:async input=>{
      submitted=input;
      return {outputAsset:{id:outputAssetId,mediaType:"video/mp4",byteSize:1024,sha256:"a".repeat(64)},processing:{method:"ffmpeg"},c2paPreservation:{status:"preserved"}};
    },
    settleMediaJob:async input=>{settled=input;return {settled:true,actualAmount:0.012,currency:"USD",evidenceId:"receipt-1",evidenceReference:"ledger://media/receipt-1"};}
  });
  const result=await adapter.execute({node,job,run,values:{},assertLease:async()=>true});
  assert.equal(submitted.job.job_type,"media.resize");
  assert.equal(JSON.parse(submitted.job.input).sourceAssetId,sourceAssetId);
  assert.equal(settled.ownerId,ownerId);
  assert.equal(result.assetId,outputAssetId);
  assert.equal(result.settled,true);
  assert.equal(result.actualAmount,0.012);
  assert.equal(result.c2paPreservation.status,"preserved");
});

test("media adapter rejects cross-tenant scopes and unsafe raw paths",async()=>{
  const adapter=createNeonWorkflowMediaAdapter({assets,executeMediaJob:async()=>{throw new Error("must not run");},settleMediaJob:async()=>({})});
  await assert.rejects(adapter.execute({node,job,run:{...run,projectId:ownerId}}),{code:"WORKFLOW_TENANT_SCOPE_MISMATCH"});
  await assert.rejects(adapter.execute({node:{...node,config:{sourceAssetId:"/tmp/secret.mp4"}},job,run}),{code:"WORKFLOW_MEDIA_SOURCE_ASSET_REQUIRED"});
  const crossTenantAssets={get:async()=>({id:sourceAssetId,ownerId,projectId:ownerId,state:"ready",mediaType:"video/mp4"})};
  const scoped=createNeonWorkflowMediaAdapter({assets:crossTenantAssets,executeMediaJob:async()=>{throw new Error("must not run");},settleMediaJob:async()=>({})});
  await assert.rejects(scoped.execute({node,job,run}),{code:"WORKFLOW_MEDIA_SOURCE_ASSET_NOT_FOUND"});
});

test("soundtrack replacement requires a second distinct private audio asset",async()=>{
  const adapter=createNeonWorkflowMediaAdapter({assets,executeMediaJob:async()=>{throw new Error("must not run");},settleMediaJob:async()=>({})});
  await assert.rejects(adapter.execute({node:{id:"replace",kind:"video.replace-audio",config:{sourceAssetId}},job,run}),{code:"WORKFLOW_MEDIA_REPLACEMENT_ASSET_REQUIRED"});
});

test("Neon node executor exposes media capabilities only when the governed adapter is registered",()=>{
  assert.equal(getNeonWorkflowNodeCapabilities().nodes["media.resize"].ready,false);
  assert.equal(getNeonWorkflowNodeCapabilities({mediaExecutionReady:true}).nodes["media.resize"].ready,true);
});

test("Neon node executor routes media nodes through the governed adapter and checkpoints a settled asset",async()=>{
  const adapter=createNeonWorkflowMediaAdapter({assets,
    executeMediaJob:async()=>({outputAsset:{id:outputAssetId,mediaType:"video/mp4",byteSize:1024,sha256:"b".repeat(64)}}),
    settleMediaJob:async()=>({settled:true,actualAmount:0.01,currency:"USD",evidenceId:"receipt-2",evidenceReference:"ledger://media/receipt-2"})
  });
  const execute=createNeonWorkflowNodeExecutor({mediaAdapter:adapter});
  const output=await execute({node,job,run,assertLease:async()=>true});
  assert.equal(output.assetId,outputAssetId);
  assert.equal(output.settled,true);
  assert.equal(output.provider,"ffmpeg");
});
