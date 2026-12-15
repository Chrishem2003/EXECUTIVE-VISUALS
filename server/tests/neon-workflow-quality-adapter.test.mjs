import test from "node:test";
import assert from "node:assert/strict";
import {createNeonWorkflowQualityAdapter} from "../neon-workflow-quality-adapter.mjs";
import {createNeonWorkflowNodeExecutor,getNeonWorkflowNodeCapabilities} from "../neon-workflow-node-executor.mjs";

const ownerId="11111111-1111-4111-8111-111111111111";
const projectId="22222222-2222-4222-8222-222222222222";
const assetId="33333333-3333-4333-8333-333333333333";
const job={id:"job-1",owner_id:ownerId,project_id:projectId,lease_owner:"worker-1",lease_token:"lease-1"};
const run={id:"run-1",ownerId,projectId};
const node={id:"qc-1",kind:"quality-check",config:{sourceAssetId:assetId},outputs:[{id:"passed",type:"boolean"}]};
const assets={get:async({assetId:id})=>({id,ownerId,projectId,state:"ready",mediaType:"video/mp4"})};
const report=(overrides={})=>({
  schemaVersion:2,method:"ffprobe-and-ffmpeg-signal-analysis",status:"passed",durationSeconds:12,
  streams:{total:2,video:1,audio:1},video:[{codec:"h264",width:1920,height:1080,frameRate:"30/1"}],
  audio:[{codec:"aac",sampleRate:48000,channels:2}],counts:{errors:0,warnings:0},findings:[],
  limitations:["Automated checks do not certify perceptual quality."],...overrides
});
const settlement={settled:true,actualAmount:0.004,currency:"USD",evidenceId:"qc-ledger-1",evidenceReference:"ledger://qc/1"};

test("quality adapter requires private asset lookup, cloud FFprobe and durable settlement",()=>{
  assert.throws(()=>createNeonWorkflowQualityAdapter(),/lease-aware cloud media executor/);
  assert.throws(()=>createNeonWorkflowQualityAdapter({assets,executeMediaJob:async()=>({})}),/durable compute-cost settlement/);
  assert.throws(()=>createNeonWorkflowQualityAdapter({executeMediaJob:async()=>({}),settleMediaJob:async()=>({})}),/tenant-scoped PostgreSQL asset repository/);
});

test("quality adapter performs a tenant-scoped media probe and settles measured inspection cost",async()=>{
  let submitted,settled,leaseChecks=0;
  const adapter=createNeonWorkflowQualityAdapter({assets,
    executeMediaJob:async input=>{submitted=input;return{metadata:{qualityReport:report()}};},
    settleMediaJob:async input=>{settled=input;return settlement;}
  });
  const result=await adapter.execute({node,job,run,assertLease:async()=>{leaseChecks++;}});
  assert.equal(submitted.job.job_type,"media.probe");
  assert.equal(JSON.parse(submitted.job.input).sourceAssetId,assetId);
  assert.equal(settled.ownerId,ownerId);
  assert.equal(settled.projectId,projectId);
  assert.equal(result.passed,true);
  assert.equal(result.status,"passed");
  assert.equal(result.report.video[0].width,1920);
  assert.equal(result.settled,true);
  assert.equal(result.actualAmount,0.004);
  assert.equal(leaseChecks,3);
});

test("quality adapter enforces configured delivery dimensions and treats warnings as review, not pass",async()=>{
  const adapter=createNeonWorkflowQualityAdapter({assets,
    executeMediaJob:async()=>({metadata:{qualityReport:report({status:"review",counts:{errors:0,warnings:1},findings:[{code:"BELOW_HD",severity:"warning",message:"Below HD"}]})}}),
    settleMediaJob:async()=>settlement
  });
  const warning=await adapter.execute({node,job,run});
  assert.equal(warning.passed,false);
  assert.equal(warning.status,"review");
  const strict=await adapter.execute({node:{...node,config:{sourceAssetId:assetId,minimumWidth:3840}},job,run});
  assert.equal(strict.passed,false);
  assert.equal(strict.status,"needs-attention");
  assert.ok(strict.report.findings.some(x=>x.code==="MINIMUM_WIDTH_NOT_MET"));
});

test("quality adapter blocks cross-tenant and unavailable assets before probing",async()=>{
  let probes=0;
  const adapter=createNeonWorkflowQualityAdapter({assets:{get:async()=>({id:assetId,ownerId,projectId:ownerId,state:"ready"})},
    executeMediaJob:async()=>{probes++;},settleMediaJob:async()=>settlement});
  await assert.rejects(adapter.execute({node,job,run}),{code:"WORKFLOW_QUALITY_SOURCE_ASSET_NOT_FOUND"});
  await assert.rejects(adapter.execute({node,job,run:{...run,projectId:ownerId}}),{code:"WORKFLOW_TENANT_SCOPE_MISMATCH"});
  assert.equal(probes,0);
});

test("quality adapter rejects incomplete FFprobe reports and unsettled compute",async()=>{
  const missing=createNeonWorkflowQualityAdapter({assets,
    executeMediaJob:async()=>({metadata:{}}),settleMediaJob:async()=>settlement});
  await assert.rejects(missing.execute({node,job,run}),{code:"WORKFLOW_QUALITY_REPORT_INVALID"});
  const unsettled=createNeonWorkflowQualityAdapter({assets,
    executeMediaJob:async()=>({metadata:{qualityReport:report()}}),
    settleMediaJob:async()=>({settled:false,actualAmount:0,currency:"USD"})
  });
  await assert.rejects(unsettled.execute({node,job,run}),{code:"WORKFLOW_QUALITY_SETTLEMENT_UNVERIFIED"});
});

test("Neon workflow executor dispatches quality gates only when a verified adapter is registered",async()=>{
  assert.equal(getNeonWorkflowNodeCapabilities().nodes["quality-check"].ready,false);
  assert.equal(getNeonWorkflowNodeCapabilities({qualityExecutionReady:true}).nodes["quality-check"].ready,true);
  assert.equal(getNeonWorkflowNodeCapabilities({qualityExecutionReady:false,qualityExecutionBlocker:"NEON_WORKFLOW_PRIVATE_STORAGE_NOT_READY"}).nodes["quality-check"].reasonCode,"NEON_WORKFLOW_PRIVATE_STORAGE_NOT_READY");
  const adapter=createNeonWorkflowQualityAdapter({assets,
    executeMediaJob:async()=>({metadata:{qualityReport:report()}}),settleMediaJob:async()=>settlement});
  const execute=createNeonWorkflowNodeExecutor({qualityAdapter:adapter});
  const output=await execute({node,job,run,assertLease:async()=>true});
  assert.equal(output.passed,true);
  assert.equal(output.qualityReport.status,"passed");
  assert.equal(output.provider,"ffmpeg");
  assert.equal(output.evidenceId,"qc-ledger-1");
});

test("Neon workflow executor fails closed if a quality adapter returns an unverified result",async()=>{
  const execute=createNeonWorkflowNodeExecutor({qualityAdapter:{provider:"ffmpeg",supported:true,supportedKinds:["quality-check"],execute:async()=>({passed:true})}});
  await assert.rejects(execute({node,job,run}),{code:"WORKFLOW_QUALITY_RESULT_UNVERIFIED"});
});

test("quality adapter rejects image assets because FFprobe delivery QC is audio/video only",async()=>{
  let probes=0;
  const adapter=createNeonWorkflowQualityAdapter({
    assets:{get:async()=>({id:assetId,ownerId,projectId,state:"ready",mediaType:"image/png"})},
    executeMediaJob:async()=>{probes++;return{metadata:{qualityReport:report()}}},
    settleMediaJob:async()=>settlement
  });
  await assert.rejects(adapter.execute({node,job,run}),{code:"WORKFLOW_QUALITY_SOURCE_MEDIA_UNSUPPORTED"});
  assert.equal(probes,0);
});


test("quality adapter enforces professional stream, duration, frame-rate and channel policies",async()=>{
  const adapter=createNeonWorkflowQualityAdapter({assets,
    executeMediaJob:async()=>({metadata:{qualityReport:report()}}),settleMediaJob:async()=>settlement});
  const policy={...node,config:{sourceAssetId:assetId,requireVideo:true,requireAudio:true,
    minimumDurationSeconds:10,maximumDurationSeconds:15,minimumFrameRate:24,minimumAudioChannels:2}};
  const passed=await adapter.execute({node:policy,job,run});
  assert.equal(passed.passed,true);
  assert.equal(passed.status,"passed");
  const strict=await adapter.execute({node:{...policy,config:{...policy.config,minimumWidth:3840,
    minimumDurationSeconds:20,maximumDurationSeconds:30,minimumFrameRate:60,minimumAudioChannels:6}},job,run});
  assert.equal(strict.passed,false);
  assert.equal(strict.status,"needs-attention");
  const codes=strict.report.findings.map(item=>item.code);
  assert.ok(codes.includes("MINIMUM_WIDTH_NOT_MET"));
  assert.ok(codes.includes("MINIMUM_DURATION_NOT_MET"));
  assert.ok(codes.includes("MINIMUM_FRAME_RATE_NOT_MET"));
  assert.ok(codes.includes("MINIMUM_AUDIO_CHANNELS_NOT_MET"));
});

test("quality adapter rejects malformed or contradictory delivery policies before paid inspection",async()=>{
  let probes=0,settlements=0;
  const adapter=createNeonWorkflowQualityAdapter({assets,
    executeMediaJob:async()=>{probes++;return{metadata:{qualityReport:report()}};},
    settleMediaJob:async()=>{settlements++;return settlement;}});
  await assert.rejects(adapter.execute({node:{...node,config:{sourceAssetId:assetId,minimumDurationSeconds:30,maximumDurationSeconds:10}},job,run}),
    {code:"WORKFLOW_QUALITY_POLICY_INVALID"});
  await assert.rejects(adapter.execute({node:{...node,config:{sourceAssetId:assetId,minimumFrameRate:121}},job,run}),
    {code:"WORKFLOW_QUALITY_POLICY_INVALID"});
  await assert.rejects(adapter.execute({node:{...node,config:{sourceAssetId:assetId,requireAudio:"yes"}},job,run}),
    {code:"WORKFLOW_QUALITY_POLICY_INVALID"});
  assert.equal(probes,0);
  assert.equal(settlements,0);
});
