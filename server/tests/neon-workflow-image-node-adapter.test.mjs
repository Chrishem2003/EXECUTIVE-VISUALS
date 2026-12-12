import test from "node:test";
import assert from "node:assert/strict";
import {createNeonWorkflowImageNodeAdapter,createNeonWorkflowImageRequestHash} from "../neon-workflow-image-node-adapter.mjs";

const ownerId="123e4567-e89b-42d3-a456-426614174000";
const projectId="223e4567-e89b-42d3-a456-426614174000";
const runId="323e4567-e89b-42d3-a456-426614174000";
const jobId="423e4567-e89b-42d3-a456-426614174000";
const approvalId="523e4567-e89b-42d3-a456-426614174000";
const node={id:"image-node-1",kind:"image.generate",config:{provider:"gemini",model:"gemini-3.1-flash-image",prompt:"A cinematic landscape"}};
const values={};
const requestHash=createNeonWorkflowImageRequestHash({provider:"gemini",model:"gemini-3.1-flash-image",node,values});
const job={id:jobId,owner_id:ownerId,project_id:projectId};
const run={id:runId,ownerId,projectId};
const financialContext={state:"reserved",runId,ownerId,projectId,providerReservations:[{nodeId:node.id,provider:"gemini",model:"gemini-3.1-flash-image",currency:"USD",reservedAmount:0.05,requestHash,approvalId,state:"reserved"}],
 providerBudgetReservations:[{nodeId:node.id,provider:"gemini",model:"gemini-3.1-flash-image",currency:"USD",reservedAmount:0.05,approvalId,state:"reserved"}],
 quoteSnapshot:{providerLines:[{nodeId:node.id,provider:"gemini",model:"gemini-3.1-flash-image",currency:"USD",reservedAmount:0.05,requestHash,approvalId}]}};
function fixture(overrides={}){
 const calls=[];
 const assets={
  async reserveUpload(input){calls.push(["reserve",input]);return {assetId:input.assetId};},
  async completeUpload(input){calls.push(["complete",input]);await storage.verifyObject(input.objectPath,{expectedSize:input.byteSize,expectedSha256:input.sha256,contentType:input.mediaType});return {assetId:input.assetId,state:"ready"};},
  async cancelUpload(input){calls.push(["cancel",input]);return {cancelled:true};}
 };
 const storage={
  async upload(path,bytes,mediaType){calls.push(["upload",path,bytes.length,mediaType]);return {path,size:bytes.length};},
  async verifyObject(){calls.push(["verify"]);return true;},
  async remove(path){calls.push(["remove",path]);return true;}
 };
 const provider={
  provider:"gemini",model:"gemini-3.1-flash-image",
  async preflight(){calls.push(["preflight"]);return {billable:false,estimatedUsd:0.04,currency:"USD",provider:"gemini",model:"gemini-3.1-flash-image",rateCardVersion:"2026-12-01"};},
  async generate(){calls.push(["generate"]);return {buffer:Buffer.from("image-bytes"),mediaType:"image/png",usage:{outputImages:1}};},
  async resolveActualCost(){calls.push(["cost"]);return {amount:0.03,currency:"USD",evidenceReference:"provider-invoice:img-1",evidenceId:"img-1"};}
 };
 return {calls,assets,storage,provider,...overrides};
}
const executeInput=(extra={})=>({node,values,job,run,financialContext,idempotencyKey:"workflow:"+runId+":"+node.id,
 persistCheckpoint:async value=>{extra.checkpoints?.push(value);},assertLease:async()=>true,...extra});

test("publishes generated image only after tenant authorization, reservation, private upload and verification",async()=>{
 const f=fixture(),checkpoints=[];
 const adapter=createNeonWorkflowImageNodeAdapter({adapters:[f.provider],assets:f.assets,storage:f.storage,authorizeJob:async input=>{f.calls.push(["authorize",input.operation]);return true;}});
 const result=await adapter.execute(executeInput({checkpoints}));
 assert.equal(result.provider,"gemini");assert.equal(result.model,"gemini-3.1-flash-image");
 assert.equal(result.assetIds.length,1);assert.equal(result.actualAmount,0.03);assert.equal(result.currency,"USD");
 assert.equal(result.evidenceId,"img-1");assert.equal(result.submissionState,"completed");
 assert.deepEqual(checkpoints.map(x=>x.submissionState),["submitting","completed"]);
 assert.ok(f.calls.findIndex(x=>x[0]==="reserve")<f.calls.findIndex(x=>x[0]==="upload"));
 assert.ok(f.calls.findIndex(x=>x[0]==="upload")<f.calls.findIndex(x=>x[0]==="complete"));
 assert.ok(f.calls.some(x=>x[0]==="verify"),"completeUpload must verify the private object before marking it ready");
});

test("does not call provider when immutable quote request hash does not match",async()=>{
 const f=fixture();const bad={...financialContext,providerReservations:[{...financialContext.providerReservations[0],requestHash:"a".repeat(64)}]};
 const adapter=createNeonWorkflowImageNodeAdapter({adapters:[f.provider],assets:f.assets,storage:f.storage,authorizeJob:async()=>true});
 await assert.rejects(()=>adapter.execute({...executeInput(),financialContext:bad}),e=>e.code==="WORKFLOW_IMAGE_QUOTE_MISMATCH");
 assert.equal(f.calls.includes(["generate"]),false);
});

test("requires a non-billable preflight under the reserved amount before generation",async()=>{
 const f=fixture();f.provider.preflight=async()=>({billable:true,estimatedUsd:0.04,currency:"USD",provider:"gemini",model:"gemini-3.1-flash-image",rateCardVersion:"v1"});
 const adapter=createNeonWorkflowImageNodeAdapter({adapters:[f.provider],assets:f.assets,storage:f.storage,authorizeJob:async()=>true});
 await assert.rejects(()=>adapter.execute(executeInput()),e=>e.code==="WORKFLOW_IMAGE_PREFLIGHT_REJECTED");
 assert.equal(f.calls.includes(["generate"]),false);
});

test("holds ambiguous provider outcomes for reconciliation instead of resubmitting",async()=>{
 const f=fixture();f.provider.generate=async()=>{f.calls.push(["generate"]);throw new Error("connection lost");};
 const checkpoints=[];
 const adapter=createNeonWorkflowImageNodeAdapter({adapters:[f.provider],assets:f.assets,storage:f.storage,authorizeJob:async()=>true});
 await assert.rejects(()=>adapter.execute(executeInput({checkpoints})),e=>e.code==="WORKFLOW_IMAGE_SUBMISSION_REQUIRES_RECONCILIATION");
 await assert.rejects(()=>adapter.execute({...executeInput(),checkpointOutput:checkpoints[0]}),e=>e.code==="WORKFLOW_IMAGE_SUBMISSION_REQUIRES_RECONCILIATION");
 assert.equal(f.calls.filter(x=>x[0]==="generate").length,1);
});

test("rejects actual provider cost above the immutable reservation before publishing an asset",async()=>{
 const f=fixture();f.provider.resolveActualCost=async()=>({amount:0.06,currency:"USD",evidenceReference:"invoice",evidenceId:"img-2"});
 const adapter=createNeonWorkflowImageNodeAdapter({adapters:[f.provider],assets:f.assets,storage:f.storage,authorizeJob:async()=>true});
 await assert.rejects(()=>adapter.execute(executeInput()),e=>e.code==="WORKFLOW_IMAGE_COST_UNRESOLVED");
 assert.equal(f.calls.some(x=>x[0]==="reserve"),false);
});

test("requires every provider lifecycle operation to be authorized",async()=>{
 const f=fixture();const operations=[];
 const adapter=createNeonWorkflowImageNodeAdapter({adapters:[f.provider],assets:f.assets,storage:f.storage,authorizeJob:async input=>{operations.push(input.operation);return input.operation!=="publish";}});
 await assert.rejects(()=>adapter.execute(executeInput()),e=>e.code==="IMAGE_TENANT_AUTHORIZATION_DENIED");
 assert.deepEqual(operations,["preflight","generate","reconcile_cost","publish"]);
});

test("recovers a durable provider request by its exact ID without a second generation submission",async()=>{
 const f=fixture(),checkpoints=[];
 let generationCalls=0,recoveryCalls=0;
 f.provider.generate=async()=>{generationCalls++;throw new Error("must not submit during recovery");};
 f.provider.recover=async({checkpointOutput})=>{recoveryCalls++;assert.equal(checkpointOutput.providerTaskId,"fal-request-123");
  return {buffer:Buffer.from("image-bytes"),mediaType:"image/png",requestId:"fal-request-123"};};
 const adapter=createNeonWorkflowImageNodeAdapter({adapters:[f.provider],assets:f.assets,storage:f.storage,authorizeJob:async()=>true});
 const receipt={submissionState:"submitting",requestHash,provider:"gemini",model:"gemini-3.1-flash-image",providerTaskId:"fal-request-123"};
 const result=await adapter.execute({...executeInput(),checkpointOutput:receipt});
 assert.equal(result.submissionState,"completed");
 assert.equal(recoveryCalls,1);
 assert.equal(generationCalls,0);
});
