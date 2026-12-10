import test from "node:test";
import assert from "node:assert/strict";
import {createNeonWorkflowTimelineComputeSettlement} from "../neon-workflow-timeline-compute-settlement.mjs";

const ownerId="33333333-3333-4333-8333-333333333333";
const projectId="44444444-4444-4444-8444-444444444444";
const runId="11111111-1111-4111-8111-111111111111";
const jobId="22222222-2222-4222-8222-222222222222";
const nodeId="timeline-render";
const operationId="55555555-5555-4555-8555-555555555555";
const assetId="66666666-6666-4666-8666-666666666666";
const requestHash="a".repeat(64);
const rateCardSnapshot={provider:"ffmpeg",model:"cloud-timeline-renderer",currency:"USD",version:"ffmpeg-rate-v1",
 billingUnit:"render_second",sourceType:"admin_verified",verificationStatus:"admin_attested",
 sourceReference:"owner-approved internal compute allocation",sourceUrl:"",
 sourceCheckedAt:"2026-12-08T00:00:00.000Z",sourceFingerprint:"c".repeat(64),
 effectiveFrom:"2026-12-01T00:00:00.000Z",effectiveTo:null,verifiedAt:"2026-12-08T00:00:00.000Z",
 sourceFreshnessMaxDays:365,rates:{renderSecondMinor:2}};
const financialContext={state:"reserved",runId,jobId,ownerId,projectId,
 providerReservations:[{nodeId,provider:"ffmpeg",model:"cloud-timeline-renderer",currency:"USD",requestHash,approvalId:operationId,reservedAmount:"0.120000"}],
 quoteSnapshot:{providerLines:[{nodeId,provider:"ffmpeg",model:"cloud-timeline-renderer",currency:"USD",requestHash,
  approvalId:operationId,reservedAmount:"0.120000",pricingEvidence:{rateCardSnapshot}}]}};
const job={id:jobId,owner_id:ownerId,project_id:projectId,lease_owner:"worker-1",lease_token:"77777777-7777-4777-8777-777777777777"};
const run={id:runId,ownerId,projectId};
const node={id:nodeId,kind:"timeline"};
const outputAsset={id:assetId,ownerId,projectId,mediaType:"video/mp4",sha256:"d".repeat(64),byteSize:1234};

function fixture({financial=financialContext,begun={operationId,state:"new",result:null,replayed:false},actualAmount=0.03}={}){
 const calls={financial:[],begin:[],mark:[],record:[],complete:[],reconciliation:[]};
 const executions={async getFinancialSettlementContext(input){calls.financial.push(input);return financial;}};
 const providerOperations={
  async beginOperation(input){calls.begin.push(input);return begun;},
  async markSubmitting(input){calls.mark.push(input);return{recorded:true};},
  async recordSubmission(input){calls.record.push(input);return{recorded:true};},
  async completeOperation(input){calls.complete.push(input);return{settled:true};},
  async markReconciliationRequired(input){calls.reconciliation.push(input);return{recorded:true};}
 };
 const resolveActualCost=async input=>({currency:"USD",amount:actualAmount,pricingVersion:"ffmpeg-rate-v1",
  evidenceReference:"ffmpeg:cloud-timeline-renderer:"+input.providerTaskId+":ffmpeg-rate-v1"});
 const settlement=createNeonWorkflowTimelineComputeSettlement({executions,providerOperations,workerId:"worker-1",resolveActualCost});
 return{...settlement,calls};
}

test("admits timeline compute only against the lease-scoped approved FFmpeg reservation",async()=>{
 const f=fixture();
 const operation=await f.beginTimelineRender({job,run,node});
 assert.equal(operation.state,"new");
 assert.equal(operation.taskId,jobId+":"+nodeId);
 assert.equal(f.calls.financial.length,1);
 assert.deepEqual(f.calls.begin[0],{
  runId,jobId,ownerId,projectId,nodeId,provider:"ffmpeg",model:"cloud-timeline-renderer",operation:"timeline_render",
  idempotencyKey:"workflow:"+runId+":"+nodeId,requestHash,maximumUsd:0.12,rateCardSnapshot
 });
 const marked=await f.markTimelineRenderSubmitting({operationContext:operation,assertLease:async()=>true});
 assert.equal(marked.started,true);
 assert.equal(f.calls.mark.length,1);
});

test("marks ambiguous prior timeline attempts for manual reconciliation instead of rerendering",async()=>{
 const f=fixture({begun:{operationId,state:"reconciliation_required",result:null,replayed:true}});
 await assert.rejects(()=>f.beginTimelineRender({job,run,node}),e=>e.code==="WORKFLOW_TIMELINE_COMPUTE_RECONCILIATION_REQUIRED");
 assert.equal(f.calls.reconciliation.length,1);
 assert.equal(f.calls.mark.length,0);
});

test("settles measured FFmpeg processing seconds into a durable task receipt",async()=>{
 const f=fixture();
 const operation=await f.beginTimelineRender({job,run,node});
 await f.markTimelineRenderSubmitting({operationContext:operation,assertLease:async()=>true});
 const result={timelineId:"campaign-master",timelineRevision:7,sha256:outputAsset.sha256,byteSize:1234,
  render:{durationSeconds:10},probeValidation:{valid:true},c2paPreservation:{preserved:true}};
 const settled=await f.settleTimelineRender({job,run,node,outputAsset,result,processingMs:12500,
  operationContext:operation,assertLease:async()=>true});
 assert.equal(settled.settled,true);
 assert.equal(settled.actualAmount,0.03);
 assert.equal(settled.currency,"USD");
 assert.equal(settled.providerTaskId,jobId+":"+nodeId);
 assert.equal(f.calls.record[0].usage.renderSeconds,12.5);
 assert.equal(f.calls.complete.length,1);
 assert.equal(f.calls.complete[0].result.operation,"timeline_render");
 assert.equal(f.calls.complete[0].result.evidenceType,"provider_task_receipt");
 assert.equal(f.calls.complete[0].result.assetId,assetId);
 assert.equal(f.calls.complete[0].result.processingMs,12500);
 assert.equal(f.calls.complete[0].result.timelineRevision,7);
});

test("returns completed journal receipts without re-admitting or recharging compute",async()=>{
 const prior={provider:"ffmpeg",model:"cloud-timeline-renderer",operation:"timeline_render",assetId,
  mediaType:"video/mp4",sha256:outputAsset.sha256,byteSize:1234,processingMs:12500,actualAmount:"0.030000",
  currency:"USD",evidenceType:"provider_task_receipt",providerTaskId:jobId+":"+nodeId,
  evidenceId:"ffmpeg-receipt",evidenceReference:"internal-compute:ffmpeg:receipt"};
 const f=fixture({begun:{operationId,state:"completed",result:prior,replayed:true}});
 const operation=await f.beginTimelineRender({job,run,node});
 assert.equal(operation.state,"completed");
 assert.equal(operation.result,prior);
 assert.equal(f.calls.mark.length,0);
 assert.equal(f.calls.begin.length,1);
});

test("fails closed for missing reservation, mismatched rate card and over-budget measured compute",async()=>{
 const f=fixture({financial:{...financialContext,providerReservations:[]}});
 await assert.rejects(()=>f.beginTimelineRender({job,run,node}),e=>e.code==="WORKFLOW_TIMELINE_FINANCIAL_RESERVATION_REQUIRED");
 const wrong=fixture({financial:{...financialContext,quoteSnapshot:{providerLines:[{...financialContext.quoteSnapshot.providerLines[0],
  pricingEvidence:{rateCardSnapshot:{...rateCardSnapshot,provider:"runway"}}}]}}});
 await assert.rejects(()=>wrong.beginTimelineRender({job,run,node}),e=>e.code==="WORKFLOW_TIMELINE_RATE_CARD_RESERVATION_INVALID");
 const expensive=fixture({actualAmount:0.13});
 const operation=await expensive.beginTimelineRender({job,run,node});
 await expensive.markTimelineRenderSubmitting({operationContext:operation});
 await assert.rejects(()=>expensive.settleTimelineRender({job,run,node,outputAsset,result:{timelineId:"campaign-master",timelineRevision:7},
  processingMs:12000,operationContext:operation}),e=>e.code==="WORKFLOW_TIMELINE_COMPUTE_COST_INVALID");
 assert.equal(expensive.calls.complete.length,0);
});
