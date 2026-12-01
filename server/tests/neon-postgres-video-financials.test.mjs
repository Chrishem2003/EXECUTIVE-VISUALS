import test from "node:test";
import assert from "node:assert/strict";
import {createNeonVideoFinancials} from "../neon-postgres-video-financials.mjs";
const id="123e4567-e89b-42d3-a456-426614174000",hash="a".repeat(64);
test("credit grants are parameterized and return a verified receipt",async()=>{let call;const f=createNeonVideoFinancials({pool:{query:async(sql,values)=>{call={sql,values};return{rows:[{ledger_id:id,balance:"500",replayed:false}]};}}});assert.deepEqual(await f.grantCredits({ownerId:id,amount:500,idempotencyKey:"grant-1"}),{ledgerId:id,balance:500,replayed:false});assert.match(call.sql,/grant_generation_credits_v1/);assert.equal(call.values[0],id);});
test("policy configuration validates bounded limits",async()=>{let call;const f=createNeonVideoFinancials({pool:{query:async(sql,values)=>{call={sql,values};return{rows:[{policy_id:id}]};}}});assert.equal(await f.configurePolicy({ownerId:id,provider:"runway",model:"gen4.5",spendLimit:50,maxPerJob:5,enabled:true}),id);assert.equal(call.values[6],5);await assert.rejects(()=>f.configurePolicy({ownerId:id,provider:"runway",model:"gen4.5",spendLimit:1,maxPerJob:2}),/invalid/);});
test("budget approvals bind exact request hash and short expiry",async()=>{const f=createNeonVideoFinancials({pool:{query:async(_s,v)=>({rows:[{approval_id:id}]})}});assert.equal(await f.issueApproval({ownerId:id,provider:"runway",model:"gen4.5",requestHash:hash,approvedMax:4}),id);await assert.rejects(()=>f.issueApproval({ownerId:id,provider:"runway",model:"gen4.5",requestHash:"bad",approvedMax:4}),/hash/);});
test("reservation and finalization call atomic database functions",async()=>{const calls=[];const f=createNeonVideoFinancials({pool:{query:async(sql,v)=>{calls.push({sql,v});return sql.includes("reserve_video")?{rows:[{budget_reservation_id:id,credit_reservation_id:id,available_credits:"400",replayed:false}]}:{rows:[{balance:"450",credit_adjustment:50,replayed:false}]};}}});assert.equal((await f.reserve({jobId:id,ownerId:id,approvalId:id,reservedAmount:4,reservedCredits:100,creditIdempotencyKey:"job-"+id})).availableCredits,400);assert.equal((await f.finalize({jobId:id,ownerId:id,status:"succeeded",actualAmount:3,actualCredits:50,evidence:{provider:"runway",model:"gen4.5",providerTaskId:"task-1",evidenceType:"provider_task_receipt",evidenceReference:"receipt-1"}})).creditAdjustment,50);assert.match(calls[0].sql,/reserve_video_generation_financials_v1/);assert.match(calls[1].sql,/finalize_video_generation_financials_v1/);});
test("pre-ingestion customer credit settlement uses a dedicated idempotent Neon RPC",async()=>{let call;const f=createNeonVideoFinancials({pool:{query:async(sql,values)=>{call={sql,values};return{rows:[{balance:"450",adjustment:50,replayed:true}]};}}});const evidence={provider:"runway",evidenceType:"provider_task_receipt",evidenceId:"task-1",evidenceReference:"receipt-1"};assert.deepEqual(await f.settleJob({jobId:id,ownerId:id,provider:"runway",actualCredits:50,evidence}),{balance:450,adjustment:50,replayed:true});assert.match(call.sql,/settle_video_generation_customer_credits_v1/);assert.equal(call.values[3],50);assert.equal(JSON.parse(call.values[4]).evidenceId,"task-1");await assert.rejects(()=>f.settleJob({jobId:id,ownerId:id,provider:"runway",actualCredits:-1,evidence}),/non-negative/);await assert.rejects(()=>f.settleJob({jobId:id,ownerId:id,provider:"runway",actualCredits:50,evidence:{provider:"other"}}),/authoritative provider task evidence/);});

test("transformation customer credits reserve atomically against the approved plan and fenced lease",async()=>{
 let call;
 const f=createNeonVideoFinancials({pool:{query:async(sql,values)=>{
  call={sql,values};return{rows:[{reservation_id:id,ledger_entry_id:id,available_credits:"400",replayed:false}]};
 }}});
 const receipt=await f.reserveTransformationCredits({
  taskId:id,jobId:id,ownerId:id,projectId:id,provider:"runway",model:"aleph2",
  idempotencyKey:"video-transformation:"+id,lease:{jobId:id,workerId:"worker-a",leaseToken:id},
  reservedAmountMicros:2000000,reservedCredits:200,currency:"USD"
 });
 assert.deepEqual(receipt,{reserved:true,reservationId:id,ledgerEntryId:id,availableCredits:400,replayed:false});
 assert.match(call.sql,/reserve_video_transformation_customer_credits_v1/);
 assert.equal(call.values[6],"runway");assert.equal(call.values[7],"aleph2");
});

test("transformation customer-credit settlement returns an immutable ledger receipt",async()=>{
 let call;
 const f=createNeonVideoFinancials({pool:{query:async(sql,values)=>{
  call={sql,values};return{rows:[{balance:"450",ledger_entry_id:id,replayed:true}]};
 }}});
 const evidence={provider:"runway",model:"aleph2",providerTaskId:"provider-task-1",
  evidenceType:"provider_usage_reconciliation",evidenceId:"usage-proof",evidenceReference:"usage-proof"};
 const receipt=await f.settleTransformationCredits({
  taskId:id,jobId:id,actualCostMicros:1250000,currency:"USD",evidence,
  lease:{jobId:id,workerId:"worker-a",leaseToken:id}
 });
 assert.deepEqual(receipt,{settled:true,ledgerEntryId:id,balance:450,replayed:true});
 assert.match(call.sql,/settle_video_transformation_customer_credits_v1/);
 assert.equal(call.values[4],1250000);
 assert.equal(JSON.parse(call.values[6]).providerTaskId,"provider-task-1");
});

test("transformation reservation release requires a verified no-submission evidence receipt",async()=>{
 let call;
 const f=createNeonVideoFinancials({pool:{query:async(sql,values)=>{
  call={sql,values};return{rows:[{balance:"500",ledger_entry_id:id,replayed:false}]};
 }}});
 const receipt=await f.releaseTransformationCredits({
  taskId:id,jobId:id,lease:{jobId:id,workerId:"worker-a",leaseToken:id},
  evidence:{evidenceType:"verified_no_submission",evidenceId:"provider-rejection:"+id,evidenceReference:"provider-rejection:"+id,providerRejectionCode:"RUNWAY_REQUEST_REJECTED"}
 });
 assert.deepEqual(receipt,{released:true,ledgerEntryId:id,balance:500,replayed:false});
 assert.match(call.sql,/release_video_transformation_customer_credits_v1/);
});

test("successful finalization requires measured actuals and evidence",async()=>{const f=createNeonVideoFinancials({pool:{query:async()=>({rows:[]})}});await assert.rejects(()=>f.finalize({jobId:id,ownerId:id,status:"succeeded"}),/actual amount and credits/);});
test("readiness is read-only and exposes transformation financial migration status separately",async()=>{let count=0;const f=createNeonVideoFinancials({pool:{query:async()=>{count++;return count===1?{rows:[{schema_ready:true,credit_ledger_ready:true,budget_ready:true,cost_ledger_ready:true,customer_credit_settlement_ready:true}]}:{rows:[{reservations_ready:true,costs_ready:true,reserve_ready:true,settle_ready:false,release_ready:true}]};}}});const status=await f.checkReadiness();assert.equal(status.ready,true);assert.equal(status.transformationReady,false);assert.equal(status.transformation_financials.settle_ready,false);assert.equal(count,2);});
test("SQL migration keeps identity separate from auth and protects append-only evidence",async()=>{const {readFile}=await import("node:fs/promises");const sql=await readFile(new URL("../../database/neon/migrations/0003_video_financial_controls.sql",import.meta.url),"utf8");const nextSql=await readFile(new URL("../../database/neon/migrations/0005_pre_ingestion_credit_settlement.sql",import.meta.url),"utf8");const transformationSql=await readFile(new URL("../../database/neon/migrations/0021_transformation_customer_credit_reservations.sql",import.meta.url),"utf8");assert.match(sql,/billing_credit_ledger/);assert.match(sql,/reserve_video_generation_financials_v1/);assert.match(sql,/finalize_video_generation_financials_v1/);assert.match(nextSql,/settle_video_generation_customer_credits_v1/);assert.match(nextSql,/VIDEO_CUSTOMER_CREDIT_SETTLEMENT_PROVIDER_TASK_UNVERIFIED/);assert.match(nextSql,/VIDEO_SETTLED_CREDITS_CANNOT_BE_RELEASED/);assert.match(sql,/reject_financial_ledger_mutation_v1/);assert.match(sql,/VIDEO_FAILURE_REQUIRES_VERIFIED_NO_CHARGE_EVIDENCE/);assert.match(sql,/finish_video_generation_job_v1/);assert.doesNotMatch(sql,/auth\.users|drop table|truncate|delete from/i);assert.doesNotMatch(nextSql,/auth\.users|drop table|truncate|delete from/i);assert.match(transformationSql,/reserve_video_transformation_customer_credits_v1/);assert.match(transformationSql,/settle_video_transformation_customer_credits_v1/);assert.match(transformationSql,/transformation_reserve/);assert.match(transformationSql,/transformation_refund/);assert.doesNotMatch(transformationSql,/drop table|truncate|delete from/i);});

test("lease-fenced finalization commits job and financial settlement through one database function",async()=>{let call;const f=createNeonVideoFinancials({pool:{query:async(sql,values)=>{call={sql,values};return{rows:[{finished:true}]};}}});assert.equal(await f.finishVideoJob({jobId:id,ownerId:id,workerId:"worker-a",leaseToken:"223e4567-e89b-42d3-a456-426614174000",status:"succeeded",output:{provider:"runway",model:"gen4.5",providerTaskId:"task-1",costEvidenceReference:"receipt-1"},actualAmount:0,actualCredits:0,financialEvidence:{provider:"runway",model:"gen4.5",providerTaskId:"task-1",evidenceType:"provider_task_receipt",evidenceReference:"receipt-1"}}),true);assert.match(call.sql,/finish_video_generation_job_v1/);assert.equal(call.values[2],"worker-a");assert.equal(call.values[7],0);});
test("video finalization rejects missing lease and invalid terminal states before database access",async()=>{const f=createNeonVideoFinancials({pool:{query:async()=>{throw new Error("must not query");}}});await assert.rejects(()=>f.finishVideoJob({jobId:id,ownerId:id,workerId:"worker",leaseToken:"bad",status:"succeeded"}),/lease identifiers/);await assert.rejects(()=>f.finishVideoJob({jobId:id,ownerId:id,workerId:"worker",leaseToken:"223e4567-e89b-42d3-a456-426614174000",status:"unknown"}),/terminal status/);});
