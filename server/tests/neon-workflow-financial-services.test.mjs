import test from "node:test";
import assert from "node:assert/strict";
import {createNeonWorkflowQuoteService,createNeonWorkflowSettlementResolver} from "../neon-workflow-financial-services.mjs";

const runId="dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const workflowId="bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const ownerId="aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const projectId="cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const snapshotHash="a".repeat(64);
const approvalIds={
  speech:"11111111-1111-4111-8111-111111111111",
  sfx:"22222222-2222-4222-8222-222222222222"
};
const expiry="2027-01-01T00:30:00.000Z";
const estimateFor=node=>({
  available:true,billable:false,provider:"elevenlabs",model:node.id==="speech"?"eleven_multilingual_v2":"eleven_text_to_sound_v3",
  operation:node.id==="speech"?"speech.generate":"sound_effect.generate",unit:"characters",
  currency:"USD",estimatedUsd:0.1,maximumProviderCostUsd:0.15,
  estimatedCustomerCredits:100,maximumCustomerCredits:150,
  pricingVersion:"elevenlabs-2026-12",sourceUrl:"https://elevenlabs.io/pricing",
  commercialPolicySnapshot:{provider:"elevenlabs",targetGrossMargin:0.6,creditsPerUsd:1000,policyVersion:"margin-v3"},
  usage:{characters:node.id==="speech"?100:50}
});
const input={
  runId,workflowId,ownerId,projectId,revision:3,snapshotHash,
  snapshot:{nodes:[
    {id:"speech",kind:"voice.generate",config:{text:"Hello",voiceId:"voice-a"}},
    {id:"sfx",kind:"audio.sound_effect.generate",config:{prompt:"Rain"}},
    {id:"copy",kind:"text",config:{value:"intro"}}
  ]},
  nodes:[{nodeId:"speech",status:"pending"},{nodeId:"sfx",status:"pending"},{nodeId:"copy",status:"pending"}]
};

test("workflow quote reserves every provider node with a stable immutable quote and idempotent approvals",async()=>{
 const calls=[];
 const service=createNeonWorkflowQuoteService({
  resolveProviderEstimate:async({node})=>estimateFor(node),
  issueProviderBudgetApproval:async args=>{
   calls.push(args);
   return {approvalId:approvalIds[args.nodeId],expiresAt:expiry,replayed:calls.filter(x=>x.nodeId===args.nodeId).length>1};
  },
  clock:()=>new Date("2026-12-02T00:00:00.000Z")
 });
 const first=await service(input);
 const replay=await service(input);
 assert.equal(first.quote.quoteHash,replay.quote.quoteHash);
 assert.equal(first.quote.reservedCredits,300);
 assert.equal(first.providerReservations.length,2);
 assert.equal(first.providerReservations[0].approvalId,approvalIds.speech);
 assert.equal(first.providerReservations[1].approvalId,approvalIds.sfx);
 assert.equal(first.quote.quoteSnapshot.lines.length,2);
 assert.equal(first.quote.expiresAt,expiry);
 assert.equal(calls.length,4);
 assert.equal(calls[0].approvalKey,calls[2].approvalKey);
 assert.equal(calls[1].approvalKey,calls[3].approvalKey);
 assert.equal(first.quote.quoteSnapshot.lines[0].requestHash,calls[0].requestHash);
});

test("workflow quote fails closed on unsupported provider declarations and missing exact estimates",async()=>{
 const service=createNeonWorkflowQuoteService({
  resolveProviderEstimate:async({node})=>estimateFor(node),
  issueProviderBudgetApproval:async()=>({approvalId:approvalIds.speech,expiresAt:expiry})
 });
 await assert.rejects(()=>service({...input,snapshot:{nodes:[...input.snapshot.nodes,{id:"x",kind:"text",config:{provider:"unknown",model:"x"}}]}}),
  error=>error.code==="WORKFLOW_PROVIDER_ESTIMATOR_NOT_REGISTERED");
 const unavailable=createNeonWorkflowQuoteService({
  resolveProviderEstimate:async()=>({available:false,reason:"no rate card"}),
  issueProviderBudgetApproval:async()=>({approvalId:approvalIds.speech,expiresAt:expiry})
 });
 await assert.rejects(()=>unavailable(input),error=>error.code==="WORKFLOW_PROVIDER_ESTIMATE_UNAVAILABLE");
});

test("workflow quote rejects provider nodes without durable checkpoints or valid budget approval",async()=>{
 const service=createNeonWorkflowQuoteService({
  resolveProviderEstimate:async({node})=>estimateFor(node),
  issueProviderBudgetApproval:async()=>({approvalId:"not-a-uuid",expiresAt:expiry})
 });
 await assert.rejects(()=>service({...input,nodes:input.nodes.filter(x=>x.nodeId!=="sfx")}),
  error=>error.code==="WORKFLOW_PROVIDER_CHECKPOINT_MISSING");
 await assert.rejects(()=>service(input),error=>error.code==="WORKFLOW_BUDGET_APPROVAL_RECEIPT_INVALID");
});

const line=(nodeId,provider="elevenlabs",model="eleven_multilingual_v2")=>({
 nodeId,provider,model,currency:"USD",reservedAmount:0.15,requestHash:(nodeId==="speech"?"b":"c").repeat(64)
});
const reservation=(nodeId,provider="elevenlabs",model="eleven_multilingual_v2")=>({
 nodeId,provider,model,currency:"USD",reservedAmount:0.15,requestHash:(nodeId==="speech"?"b":"c").repeat(64)
});
const financialContext={
 state:"reserved",reservedCredits:300,
 quoteSnapshot:{runId,ownerId,projectId,snapshotHash,reservedCredits:300,lines:[line("speech"),line("sfx","elevenlabs","eleven_text_to_sound_v3")]},
 providerBudgetReservations:[reservation("speech"),reservation("sfx","elevenlabs","eleven_text_to_sound_v3")]
};
const resolveActual=async({reservation:row})=>({
 actualAmount:0.1,currency:"USD",evidenceType:"provider_usage_reconciliation",
 evidenceReference:"elevenlabs:"+row.nodeId+":usage",evidenceId:"usage-"+row.nodeId,
 providerTaskId:"task-"+row.nodeId,actualCredits:100
});
const verifyNone=async({reservation:row})=>({
 actualAmount:0,currency:"USD",evidenceType:"verified_no_submission",
 evidenceReference:"elevenlabs:"+row.nodeId+":not-submitted",evidenceId:"none-"+row.nodeId,
 actualCredits:0
});

test("settlement resolver emits one verified receipt per provider reservation and releases verified no-submission nodes",async()=>{
 const service=createNeonWorkflowSettlementResolver({resolveProviderActual:resolveActual,verifyNoSubmission:verifyNone});
 const result=await service({
  run:{id:runId,snapshotHash},job:{owner_id:ownerId,project_id:projectId},
  financialContext,outputs:{speech:{providerReceipt:{requestHash:"b".repeat(64)}}},
  checkpoints:[{nodeId:"speech",status:"completed"},{nodeId:"sfx",status:"skipped"}],
  status:"partial",output:{ok:true}
 });
 assert.equal(result.actualCredits,100);
 assert.equal(result.providerEvidence.length,2);
 assert.equal(result.providerEvidence[0].evidenceType,"provider_usage_reconciliation");
 assert.equal(result.providerEvidence[1].evidenceType,"verified_no_submission");
});

test("settlement resolver rejects mismatched quote lines, unverified billed costs and over-reservation",async()=>{
 const service=createNeonWorkflowSettlementResolver({resolveProviderActual:resolveActual,verifyNoSubmission:verifyNone});
 const base={
  run:{id:runId,snapshotHash},job:{owner_id:ownerId,project_id:projectId},financialContext,
  outputs:{speech:{providerReceipt:{requestHash:"b".repeat(64)}}},
  checkpoints:[{nodeId:"speech",status:"completed"},{nodeId:"sfx",status:"skipped"}],status:"completed",output:{ok:true}
 };
 const mismatch={...financialContext,providerBudgetReservations:[{...reservation("speech"),requestHash:"f".repeat(64)},reservation("sfx","elevenlabs","eleven_text_to_sound_v3")]};
 await assert.rejects(()=>service({...base,financialContext:mismatch}),
  error=>error.code==="WORKFLOW_PROVIDER_RESERVATION_SCOPE_MISMATCH");
 const overBudget=createNeonWorkflowSettlementResolver({
  resolveProviderActual:async()=>({...await resolveActual({reservation:reservation("speech")}),actualAmount:0.2}),
  verifyNoSubmission:verifyNone
 });
 await assert.rejects(()=>overBudget(base),error=>error.code==="WORKFLOW_PROVIDER_SETTLEMENT_EVIDENCE_INVALID");
 const noTask=createNeonWorkflowSettlementResolver({
  resolveProviderActual:async()=>({actualAmount:0.1,currency:"USD",evidenceType:"provider_invoice",
    evidenceReference:"invoice",evidenceId:"invoice-1",actualCredits:100}),
  verifyNoSubmission:verifyNone
 });
 await assert.rejects(()=>noTask(base),error=>error.code==="WORKFLOW_PROVIDER_TASK_RECEIPT_REQUIRED");
});
