import test from "node:test";
import assert from "node:assert/strict";
import { issueCreativeCorrectionApprovalToken, verifyCreativeCorrectionApprovalToken } from "../creative-correction-approval-token.mjs";

const secret="test-only-approval-signing-secret-123456789";
const owner="123e4567-e89b-42d3-a456-426614174000";
const timeline={id:"523e4567-e89b-42d3-a456-426614174000",projectId:"423e4567-e89b-42d3-a456-426614174000",revision:7};
const plan={planFingerprint:"a".repeat(64)};
const approval={actorId:owner,approvalId:"623e4567-e89b-42d3-a456-426614174000",approvedAt:"2026-12-31T10:00:00.000Z"};
const receiptFingerprint="b".repeat(64);
const now=Date.parse("2026-12-31T10:00:00.000Z");
function issue(){return issueCreativeCorrectionApprovalToken({approval,receiptFingerprint,plan,timeline,ownerId:owner,secret,now:()=>now});}

test("server approval token is scoped to actor, plan and exact timeline revision",()=>{
 const token=issue();
 assert.equal(verifyCreativeCorrectionApprovalToken({token,secret,ownerId:owner,timeline,plan,receiptFingerprint,now:()=>now+1000}).valid,true);
 assert.equal(verifyCreativeCorrectionApprovalToken({token,secret,ownerId:"223e4567-e89b-42d3-a456-426614174000",timeline,plan,receiptFingerprint,now:()=>now+1000}).code,"CORRECTION_APPROVAL_TOKEN_SCOPE_MISMATCH");
 assert.equal(verifyCreativeCorrectionApprovalToken({token,secret,ownerId:owner,timeline:{...timeline,revision:8},plan,receiptFingerprint,now:()=>now+1000}).code,"CORRECTION_APPROVAL_TOKEN_SCOPE_MISMATCH");
 assert.equal(verifyCreativeCorrectionApprovalToken({token,secret,ownerId:owner,timeline,plan:{planFingerprint:"c".repeat(64)},receiptFingerprint,now:()=>now+1000}).code,"CORRECTION_APPROVAL_TOKEN_SCOPE_MISMATCH");
});

test("approval token rejects tampering, expiry and invalid signing configuration",()=>{
 const token=issue();
 const [payload,sig]=token.split(".");
 const tampered=payload.slice(0,-1)+(payload.endsWith("A")?"B":"A")+"."+sig;
 assert.equal(verifyCreativeCorrectionApprovalToken({token:tampered,secret,ownerId:owner,timeline,plan,receiptFingerprint,now:()=>now+1000}).valid,false);
 assert.equal(verifyCreativeCorrectionApprovalToken({token,secret,ownerId:owner,timeline,plan,receiptFingerprint,now:()=>now+5*60*1000+1}).code,"CORRECTION_APPROVAL_TOKEN_EXPIRED");
 assert.equal(verifyCreativeCorrectionApprovalToken({token,secret:"short",ownerId:owner,timeline,plan,receiptFingerprint,now:()=>now+1000}).code,"CORRECTION_APPROVAL_SIGNING_UNAVAILABLE");
 assert.throws(()=>issueCreativeCorrectionApprovalToken({approval,receiptFingerprint,plan,timeline,ownerId:owner,secret:"short",now:()=>now}),/signing secret/);
});
