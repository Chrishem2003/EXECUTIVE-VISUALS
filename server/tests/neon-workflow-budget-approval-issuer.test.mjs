import test from "node:test";
import assert from "node:assert/strict";
import {createNeonWorkflowBudgetApprovalIssuer} from "../neon-workflow-budget-approval-issuer.mjs";

const ownerId="aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const projectId="cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const approvalId="11111111-1111-4111-8111-111111111111";
const input={ownerId,approvedBy:ownerId,projectId,provider:"ElevenLabs",model:"eleven_multilingual_v2",
 nodeId:"speech-1",requestHash:"a".repeat(64),currency:"USD",approvedMaxAmount:0.25,
 approvalKey:"workflow:run-1:speech:request-1",approvalNote:"workflow budget",ttlMinutes:30};

test("finance issuer verifies its least-privilege database role and returns stable approval receipts",async()=>{
 const calls=[];
 const issuer=createNeonWorkflowBudgetApprovalIssuer({pool:{query:async(sql,values)=>{
  calls.push({sql,values});
  if(sql.includes("current_user"))return{rows:[{role_name:"executive_visuals_finance_login",can_issue:true}]};
  return{rows:[{approval_id:approvalId,expires_at:new Date("2027-01-01T00:30:00.000Z"),replayed:true}]};
 }}});
 const readiness=await issuer.checkReadiness();
 assert.equal(readiness.ready,true);
 assert.equal(readiness.leastPrivilege,true);
 const receipt=await issuer.issue(input);
 assert.equal(receipt.approvalId,approvalId);
 assert.equal(receipt.replayed,true);
 assert.equal(receipt.expiresAt,"2027-01-01T00:30:00.000Z");
 assert.equal(calls.length,2);
 assert.match(calls[1].sql,/issue_workflow_provider_budget_approval_v2/);
 assert.equal(calls[1].values[3],"elevenlabs");
});

test("finance issuer refuses a non-finance role and invalid approval amounts",async()=>{
 const issuer=createNeonWorkflowBudgetApprovalIssuer({pool:{query:async()=>({rows:[{role_name:"executive_visuals_api_login",can_issue:false}]})}});
 assert.equal((await issuer.checkReadiness()).ready,false);
 await assert.rejects(()=>issuer.issue(input),error=>error.code==="WORKFLOW_BUDGET_APPROVAL_ISSUER_NOT_READY");
 const readyIssuer=createNeonWorkflowBudgetApprovalIssuer({pool:{query:async(sql)=>sql.includes("current_user")
  ?{rows:[{role_name:"executive_visuals_finance_login",can_issue:true}]}
  :{rows:[{approval_id:approvalId,expires_at:new Date(),replayed:false}]}}});
 await assert.rejects(()=>readyIssuer.issue({...input,approvedMaxAmount:0.0000001}),
  error=>error.code==="WORKFLOW_BUDGET_APPROVAL_INPUT_INVALID");
});
