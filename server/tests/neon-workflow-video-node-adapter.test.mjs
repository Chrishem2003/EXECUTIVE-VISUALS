import test from "node:test";
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {createNeonWorkflowVideoNodeAdapter} from "../neon-workflow-video-node-adapter.mjs";
import {createVideoWorkflowCloudRequest} from "../video-workflow-cloud-contract.mjs";

const ownerId="123e4567-e89b-42d3-a456-426614174000";
const projectId="223e4567-e89b-42d3-a456-426614174000";
const runId="323e4567-e89b-42d3-a456-426614174000";
const jobId="423e4567-e89b-42d3-a456-426614174000";
const approvalId="523e4567-e89b-42d3-a456-426614174000";
const assetId="623e4567-e89b-42d3-a456-426614174000";
const stableJson=value=>Array.isArray(value)?"["+value.map(stableJson).join(",")+"]":value&&typeof value==="object"?"{"+Object.keys(value).sort().map(key=>JSON.stringify(key)+":"+stableJson(value[key])).join(",")+"}":JSON.stringify(value);
const digest=value=>createHash("sha256").update(stableJson(value)).digest("hex");
const rawHash=value=>createHash("sha256").update(value).digest("hex");
const node={id:"video-main",kind:"video.generate",config:{provider:"runway",model:"model-router",prompt:"A cinematic aerial sunrise over a mountain lake",durationSeconds:5,aspectRatio:"16:9",resolution:"720p"},outputs:[{id:"video",type:"asset"}]};
const run={id:runId,ownerId,projectId};
const job={id:jobId,owner_id:ownerId,project_id:projectId,job_type:"workflow.execute"};
const requestId="workflow-"+createHash("sha256").update(runId+":"+node.id).digest("hex").slice(0,48);
const request=createVideoWorkflowCloudRequest({node,values:{},projectId,requestId});
const requestHash=digest({provider:"runway",model:"model-router",nodeId:node.id,request:request.input});
const usageTags=["product:executive-visuals","workflow:"+runId,"node:"+rawHash(node.id).slice(0,16),"request:"+rawHash(requestId).slice(0,40)];
const financialContext={state:"reserved",runId,ownerId,projectId,providerReservations:[{
 nodeId:node.id,provider:"runway",model:"model-router",currency:"USD",requestHash,approvalId,reservedAmount:"0.050000"
}],providerBudgetReservations:[{
 nodeId:node.id,provider:"runway",model:"model-router",currency:"USD",state:"reserved",approvalId,reservedAmount:"0.050000"
}],quoteSnapshot:{providerLines:[{
 nodeId:node.id,provider:"runway",model:"model-router",currency:"USD",requestHash,approvalId,reservedAmount:"0.050000"
}]}};

function adapterFixture({statuses=[{status:"queued"}],submitError=null,preflightUsd=0.02}={}){
 const calls={authorize:[],prepare:0,preflight:0,submit:0,poll:0,cost:0,ingest:0};
 const adapter={
  provider:"runway",model:"model-router",minimumPollIntervalMs:5000,
  async prepareInput(input){calls.prepare++;return input;},
  async preflight(){calls.preflight++;return {billable:false,estimatedUsd:preflightUsd,priceCeilingCredits:5,priceCeilingUsd:0.05,currency:"USD",model:"model-router",provider:"runway",configId:"dry-run"};},
  async submit(){calls.submit++;if(submitError)throw submitError;return {taskId:"runway-task-1",status:"queued",metadata:{routing:{model:"gen4.5"},usageTags,priceCeilingCredits:5,priceCeilingUsd:0.05}};},
  async getStatus(taskId){calls.poll++;assert.equal(taskId,"runway-task-1");return {...statuses[Math.min(calls.poll-1,statuses.length-1)],taskId};},
  async resolveActualCost(){calls.cost++;return {amount:0.03,currency:"USD",evidenceReference:"runway:usage:task-1"};},
  async ingestOutputs(){calls.ingest++;return {assetIds:[assetId],usage:{outputSeconds:5}};}
 };
 const videoAdapter=createNeonWorkflowVideoNodeAdapter({adapters:[adapter],authorizeJob:async input=>{calls.authorize.push(input.operation);return true;}});
 return {videoAdapter,calls};
}

test("persists the non-idempotent submission boundary and resumes by polling without a duplicate POST",async()=>{
 const f=adapterFixture({statuses:[{status:"queued"},{status:"succeeded",outputUrls:["https://provider.invalid/output.mp4"]}]});
 let checkpoint=null;
 const persistCheckpoint=async output=>{checkpoint=output;};
 const input={node,values:{},job,run,financialContext,idempotencyKey:"workflow:"+runId+":"+node.id,
  checkpointOutput:null,persistCheckpoint,assertLease:async()=>true};
 await assert.rejects(()=>f.videoAdapter.execute(input),error=>error.code==="WORKFLOW_NODE_DEFERRED"&&error.retryAfterSeconds>=5);
 assert.equal(checkpoint.submissionState,"submitted");
 assert.equal(checkpoint.providerTaskId,"runway-task-1");
 assert.equal(f.calls.submit,1);
 const output=await f.videoAdapter.execute({...input,checkpointOutput:checkpoint});
 assert.equal(output.submissionState,"completed");
 assert.equal(output.providerTaskId,"runway-task-1");
 assert.equal(output.actualAmount,0.03);
 assert.equal(output.assetIds[0],assetId);
 assert.equal(output.evidenceReference,"runway:usage:task-1");
 assert.deepEqual(output.usageTags,usageTags);
 assert.equal(output.priceCeilingCredits,5);
 assert.equal(output.priceCeilingUsd,0.05);
 assert.equal(f.calls.submit,1,"resuming a submitted node must never repeat provider POST");
 assert.equal(f.calls.poll,2);
 assert.equal(f.calls.cost,1);
 assert.equal(f.calls.ingest,1);
 assert.equal(checkpoint.submissionState,"completed");
 const replay=await f.videoAdapter.execute({...input,checkpointOutput:checkpoint});
 assert.deepEqual(replay.assetIds,[assetId]);
 assert.equal(f.calls.poll,2,"completed node replay must not poll or ingest again");
 assert.equal(f.calls.ingest,1);
 assert.ok(f.calls.authorize.includes("submit"));
 assert.ok(f.calls.authorize.includes("publish"));
});

test("holds an ambiguous submission in submitting state and refuses automatic replay",async()=>{
 const f=adapterFixture({submitError:new Error("connection reset after request write")});
 let checkpoint=null;
 const input={node,values:{},job,run,financialContext,idempotencyKey:"workflow:"+runId+":"+node.id,
  checkpointOutput:null,persistCheckpoint:async output=>{checkpoint=output;},assertLease:async()=>true};
 await assert.rejects(()=>f.videoAdapter.execute(input),error=>error.code==="WORKFLOW_VIDEO_SUBMISSION_REQUIRES_RECONCILIATION"&&error.blocked===true);
 assert.equal(checkpoint.submissionState,"submitting");
 await assert.rejects(()=>f.videoAdapter.execute({...input,checkpointOutput:checkpoint}),
  error=>error.code==="WORKFLOW_VIDEO_SUBMISSION_REQUIRES_RECONCILIATION"&&error.blocked===true);
 assert.equal(f.calls.submit,1);
});

test("rejects an immutable quote mismatch before provider calls",async()=>{
 const f=adapterFixture();
 const mismatched={...financialContext,providerReservations:[{...financialContext.providerReservations[0],requestHash:"a".repeat(64)}]};
 await assert.rejects(()=>f.videoAdapter.execute({node,values:{},job,run,financialContext:mismatched,idempotencyKey:"workflow:"+runId+":"+node.id,
  persistCheckpoint:async()=>{},assertLease:async()=>true}),
  error=>error.code==="WORKFLOW_VIDEO_QUOTE_MISMATCH"||error.code==="WORKFLOW_VIDEO_QUOTE_REQUEST_MISMATCH");
 assert.equal(f.calls.submit,0);
 assert.equal(f.calls.preflight,0);
});

test("blocks a provider dry-run quote above the approved workflow reservation",async()=>{
 const f=adapterFixture({preflightUsd:0.08});
 await assert.rejects(()=>f.videoAdapter.execute({node,values:{},job,run,financialContext,idempotencyKey:"workflow:"+runId+":"+node.id,
  persistCheckpoint:async()=>{},assertLease:async()=>true}),
  error=>error.code==="WORKFLOW_VIDEO_PREFLIGHT_REJECTED"&&error.blocked===true);
 assert.equal(f.calls.submit,0);
});


test("rechecks the worker lease after persisting submit intent and before provider POST",async()=>{
 const f=adapterFixture();
 let checkpoint=null,leaseChecks=0;
 await assert.rejects(()=>f.videoAdapter.execute({node,values:{},job,run,financialContext,idempotencyKey:"workflow:"+runId+":"+node.id,
  persistCheckpoint:async output=>{checkpoint=output;},
  assertLease:async()=>{leaseChecks++;if(leaseChecks===3)throw Object.assign(new Error("lease lost"),{code:"WORKFLOW_LEASE_LOST"});}
 }),error=>error.code==="WORKFLOW_LEASE_LOST");
 assert.equal(checkpoint.submissionState,"submitting");
 assert.equal(f.calls.submit,0);
});


test("supports USD-only provider ceilings and carries immutable rate-card policy into settlement",async()=>{
 const veoNode={...node,config:{...node.config,provider:"google-veo",model:"veo-3.1-generate-001",durationSeconds:8}};
 const veoRequest=createVideoWorkflowCloudRequest({node:veoNode,values:{},projectId,requestId});
 const veoHash=digest({provider:"google-veo",model:"veo-3.1-generate-001",nodeId:veoNode.id,request:veoRequest.input});
 const veoFinancial={...financialContext,providerReservations:[{
  nodeId:veoNode.id,provider:"google-veo",model:"veo-3.1-generate-001",currency:"USD",requestHash:veoHash,approvalId,reservedAmount:"0.050000"
 }],providerBudgetReservations:[{
  nodeId:veoNode.id,provider:"google-veo",model:"veo-3.1-generate-001",currency:"USD",state:"reserved",approvalId,reservedAmount:"0.050000"
 }],quoteSnapshot:{providerLines:[{
  nodeId:veoNode.id,provider:"google-veo",model:"veo-3.1-generate-001",currency:"USD",requestHash:veoHash,approvalId,reservedAmount:"0.050000"
 }]}};
 const policy=Object.freeze({provider:"google-veo",model:"veo-3.1-generate-001",operation:"video.generate",targetGrossMargin:0.4,minimumMarkup:0.1,creditsPerUsd:100});
 const preflightQuote={billable:false,estimatedUsd:0.02,priceCeilingCredits:null,priceCeilingUsd:0.05,maximumProviderCostUsd:0.05,
  currency:"USD",model:"veo-3.1-generate-001",provider:"google-veo",pricingVersion:"veo-card-v1",rateCardSnapshot:{version:"veo-card-v1",provider:"google-veo",model:"veo-3.1-generate-001",currency:"USD"},commercialPolicySnapshot:policy};
 let costArgs,checkpoint;
 const adapter={provider:"google-veo",model:"veo-3.1-generate-001",
  async prepareInput(input){return input;},async preflight(){return preflightQuote;},
  async submit(){return{taskId:"veo-operation-1",status:"queued"};},
  async getStatus(taskId){return{taskId,status:"succeeded",outputUrls:["https://storage.googleapis.com/private/output.mp4"]};},
  async resolveActualCost(args){costArgs=args;return{amount:0.03,currency:"USD",evidenceReference:"veo:operation-1:veo-card-v1"};},
  async ingestOutputs(){return{assetIds:[assetId],usage:{durationSeconds:8}};}
 };
 const unquotedFalAdapter={provider:"fal",model:"fal-test-model",async submit(){},async getStatus(){},async ingestOutputs(){},async resolveActualCost(){}};
 const worker=createNeonWorkflowVideoNodeAdapter({adapters:[unquotedFalAdapter,adapter],authorizeJob:async()=>true});
 assert.deepEqual(worker.providers,["google-veo:veo-3.1-generate-001"]);
 const output=await worker.execute({node:veoNode,values:{},job,run,financialContext:veoFinancial,
  idempotencyKey:"workflow:"+runId+":"+veoNode.id,persistCheckpoint:async value=>{checkpoint=value;},assertLease:async()=>true});
 assert.equal(output.priceCeilingCredits,null);
 assert.equal(output.priceCeilingUsd,0.05);
 assert.equal(output.maximumProviderCostUsd,0.05);
 assert.equal(costArgs.preflightQuote.pricingVersion,"veo-card-v1");
 assert.deepEqual(costArgs.preflightQuote.commercialPolicySnapshot,policy);
 assert.equal(checkpoint.submissionState,"completed");
});


test("executes HeyGen through the governed video registry and replays its immutable rate card",async()=>{
 const heyNode={...node,id:"heygen-main",config:{provider:"heygen",model:"avatar-iv",script:"A short product introduction",imageAssetId:assetId,voiceId:"voice-123",durationSeconds:12,resolution:"1080p",aspectRatio:"16:9"}};
 const heyRequestId="workflow-"+createHash("sha256").update(runId+":"+heyNode.id).digest("hex").slice(0,48);
 const heyRequest=createVideoWorkflowCloudRequest({node:heyNode,values:{},projectId,requestId:heyRequestId});
 const heyHash=digest({provider:"heygen",model:"avatar-iv",nodeId:heyNode.id,request:heyRequest.input});
 const heyFinancial={...financialContext,providerReservations:[{
  nodeId:heyNode.id,provider:"heygen",model:"avatar-iv",currency:"USD",requestHash:heyHash,approvalId,reservedAmount:"0.050000"
 }],providerBudgetReservations:[{
  nodeId:heyNode.id,provider:"heygen",model:"avatar-iv",currency:"USD",state:"reserved",approvalId,reservedAmount:"0.050000"
 }],quoteSnapshot:{providerLines:[{
  nodeId:heyNode.id,provider:"heygen",model:"avatar-iv",currency:"USD",requestHash:heyHash,approvalId,reservedAmount:"0.050000"
 }]}};
 const rateCardSnapshot={version:"heygen-card-v1",provider:"heygen",model:"avatar-iv",currency:"USD"};
 const preflightQuote={billable:false,estimatedUsd:0.02,priceCeilingCredits:null,priceCeilingUsd:0.05,maximumProviderCostUsd:0.05,
  currency:"USD",model:"avatar-iv",provider:"heygen",pricingVersion:"heygen-card-v1",rateCardSnapshot};
 let costArgs;const checkpoints=[];
 const adapter={provider:"heygen",model:"avatar-iv",
  async prepareInput(input){return input;},async preflight(){return preflightQuote;},
  async submit(){return{taskId:"heygen-task-1",status:"queued"};},
  async getStatus(taskId){return{taskId,status:"succeeded",outputUrls:["https://cdn.heygen.com/video.mp4"],usage:{durationSeconds:12}};},
  async resolveActualCost(args){costArgs=args;return{amount:0.03,currency:"USD",evidenceReference:"heygen:task-1:heygen-card-v1"};},
  async ingestOutputs(){return{assetIds:[assetId],usage:{durationSeconds:12}};}
 };
 const worker=createNeonWorkflowVideoNodeAdapter({adapters:[adapter],authorizeJob:async()=>true});
 const output=await worker.execute({node:heyNode,values:{},job,run,financialContext:heyFinancial,
  idempotencyKey:"workflow:"+runId+":"+heyNode.id,persistCheckpoint:async value=>{checkpoints.push(value);},assertLease:async()=>true});
 assert.equal(output.provider,"heygen");
 assert.equal(output.actualAmount,0.03);
 assert.equal(checkpoints[0].preflightQuote.rateCardSnapshot.version,"heygen-card-v1");
 assert.equal(checkpoints[1].preflightQuote.rateCardSnapshot.version,"heygen-card-v1");
 assert.equal(costArgs.preflightQuote.rateCardSnapshot.version,"heygen-card-v1");
});
