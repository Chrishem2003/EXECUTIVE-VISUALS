import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {createNeonWorkflowProviderOperationRepository} from "../neon-workflow-provider-operation-repository.mjs";

const runId="11111111-1111-4111-8111-111111111111";
const jobId="22222222-2222-4222-8222-222222222222";
const ownerId="33333333-3333-4333-8333-333333333333";
const projectId="44444444-4444-4444-8444-444444444444";
const operationId="55555555-5555-4555-8555-555555555555";
const nodeId="speech-1",provider="elevenlabs",model="eleven_multilingual_v2",operation="speech";
const requestHash="a".repeat(64),idempotencyKey="workflow:"+runId+":"+nodeId;
const rateCardSnapshot={provider:"elevenlabs",model,currency:"USD",version:"rate-v1",billingUnit:"character_block",
 sourceType:"admin_verified",verificationStatus:"admin_attested",sourceReference:"reviewed API rate card",
 sourceUrl:"https://elevenlabs.io/pricing/api",sourceCheckedAt:"2026-12-07T00:00:00.000Z",
 sourceFingerprint:"b".repeat(64),effectiveFrom:"2026-01-01T00:00:00.000Z",effectiveTo:null,
 verifiedAt:"2026-12-07T00:00:00.000Z",sourceFreshnessMaxDays:365,rates:{characterBlockMinor:8}};
const output={provider,model,operation,assetId:"66666666-6666-4666-8666-666666666666",
 mediaType:"audio/mpeg",usage:{characterCount:120},submissionState:"completed",
 providerTaskId:"request-123",evidenceType:"provider_task_receipt",evidenceId:"request-123",
 evidenceReference:"elevenlabs:tts:request-123:rate-v1",actualAmount:0.01,currency:"USD"};

function makePool(responses={}){
 const calls=[];
 return{calls,pool:{async query(sql,values=[]){
  calls.push({sql,values});
  if(sql.includes("to_regclass"))return{rows:[{table_ready:true,begin_ready:true,submitting_ready:true,submission_ready:true,complete_ready:true,get_ready:true,reconciliation_ready:true,timeline_operation_ready:true,timeline_rate_card_ready:true,timeline_begin_ready:true}]};
  if(sql.includes("begin_workflow_provider_operation_v1"))return{rows:[{operation_id:operationId,state:"new",result:null,replayed:false}]};
  if(sql.includes("mark_workflow_provider_operation_submitting_v1"))return{rows:[{recorded:true}]};
  if(sql.includes("record_workflow_provider_operation_submission_v1"))return{rows:[{recorded:true}]};
  if(sql.includes("complete_workflow_provider_operation_v1"))return{rows:[{completed:true}]};
  if(sql.includes("mark_workflow_provider_operation_reconciliation_required_v1"))return{rows:[{recorded:true}]};
  if(sql.includes("get_workflow_provider_operation_v1"))return{rows:[{operation:{id:operationId,runId,nodeId,ownerId,projectId,provider,model,operation,state:"submitted",maximumUsd:0.12,requestHash,rateCardSnapshot}}]};
  return{rows:[]};
 }}};
}

test("reports readiness only when the complete PostgreSQL provider-operation journal exists",async()=>{
 const {pool,calls}=makePool();
 const repository=createNeonWorkflowProviderOperationRepository({pool});
 const readiness=await repository.checkReadiness();
 assert.equal(readiness.ready,true);
 assert.deepEqual(Object.values(readiness.checks),[true,true,true,true,true,true,true,true]);
 assert.equal(readiness.timelineRenderReady,true);
 assert.match(calls[0].sql,/workflow_provider_operations/);
});

test("keeps core provider operations ready but blocks timeline rendering until migration 0030 is present",async()=>{
 const {pool}=makePool();
 const original=pool.query.bind(pool);
 pool.query=async(sql,values)=>{
  if(sql.includes("to_regclass"))return{rows:[{table_ready:true,begin_ready:true,submitting_ready:true,submission_ready:true,
   complete_ready:true,get_ready:true,reconciliation_ready:true,timeline_operation_ready:false,timeline_rate_card_ready:false,timeline_begin_ready:false}]};
  return original(sql,values);
 };
 const readiness=await createNeonWorkflowProviderOperationRepository({pool}).checkReadiness();
 assert.equal(readiness.ready,true);
 assert.equal(readiness.timelineRenderReady,false);
});

test("begins an operation only against the immutable workflow identity and exact approved request hash",async()=>{
 const {pool,calls}=makePool();
 const repository=createNeonWorkflowProviderOperationRepository({pool});
 const begun=await repository.beginOperation({runId,jobId,ownerId,projectId,nodeId,provider,model,operation,idempotencyKey,requestHash,maximumUsd:0.12,rateCardSnapshot});
 assert.deepEqual(begun,{operationId,state:"new",result:null,replayed:false});
 assert.equal(calls[0].values[8],idempotencyKey);
 assert.equal(calls[0].values[9],requestHash);
 assert.equal(calls[0].values[10],"0.120000");
 assert.deepEqual(JSON.parse(calls[0].values[11]),rateCardSnapshot);
});

test("rejects operation admission with a mismatched idempotency key, hash, operation or budget",async()=>{
 const {pool}=makePool();const repository=createNeonWorkflowProviderOperationRepository({pool});
 await assert.rejects(()=>repository.beginOperation({runId,jobId,ownerId,projectId,nodeId,provider,model,operation,idempotencyKey,requestHash,maximumUsd:0.12}),
  e=>e.code==="WORKFLOW_PROVIDER_OPERATION_RATE_CARD_INVALID");
 await assert.rejects(()=>repository.beginOperation({runId,jobId,ownerId,projectId,nodeId,provider,model,operation,idempotencyKey:"wrong",requestHash,maximumUsd:0.12,rateCardSnapshot}),e=>e.code==="WORKFLOW_PROVIDER_OPERATION_INPUT_INVALID");
 await assert.rejects(()=>repository.beginOperation({runId,jobId,ownerId,projectId,nodeId,provider,model,operation,idempotencyKey,requestHash:"bad",maximumUsd:0.12,rateCardSnapshot}),e=>e.code==="WORKFLOW_PROVIDER_OPERATION_INPUT_INVALID");
 await assert.rejects(()=>repository.beginOperation({runId,jobId,ownerId,projectId,nodeId,provider,model,operation:"other",idempotencyKey,requestHash,maximumUsd:0.12,rateCardSnapshot}),e=>e.code==="WORKFLOW_PROVIDER_OPERATION_INPUT_INVALID");
 await assert.rejects(()=>repository.beginOperation({runId,jobId,ownerId,projectId,nodeId,provider,model,operation,idempotencyKey,requestHash,maximumUsd:0,rateCardSnapshot}),e=>e.code==="WORKFLOW_PROVIDER_OPERATION_INPUT_INVALID");
});

test("journals provider submission before completion and returns durable receipts",async()=>{
 const {pool,calls}=makePool();const repository=createNeonWorkflowProviderOperationRepository({pool});
 const marked=await repository.markSubmitting({operationId,ownerId,projectId,requestHash});
 const recorded=await repository.recordSubmission({operationId,ownerId,projectId,providerRequestId:"request-123",usage:{characterCount:120}});
 const completed=await repository.completeOperation({operationId,ownerId,projectId,result:output});
 assert.deepEqual(marked,{recorded:true});assert.equal(recorded.recorded,true);assert.equal(completed.settled,true);
 assert.equal(calls.length,3);
 assert.match(calls[0].sql,/mark_workflow_provider_operation_submitting_v1/);
 assert.match(calls[1].sql,/record_workflow_provider_operation_submission_v1/);
 assert.match(calls[2].sql,/complete_workflow_provider_operation_v1/);
});

test("rejects unapproved usage dimensions and incomplete provider settlement evidence",async()=>{
 const {pool}=makePool();const repository=createNeonWorkflowProviderOperationRepository({pool});
 await assert.rejects(()=>repository.recordSubmission({operationId,ownerId,projectId,providerRequestId:"request-123",usage:{characterCount:120,privateText:"not billable"}}),
  e=>e.code==="WORKFLOW_PROVIDER_OPERATION_USAGE_INVALID");
 await assert.rejects(()=>repository.recordSubmission({operationId,ownerId,projectId,providerRequestId:"request-123",usage:{characterCount:0}}),
  e=>e.code==="WORKFLOW_PROVIDER_OPERATION_USAGE_INVALID");
 await assert.rejects(()=>repository.recordSubmission({operationId,ownerId,projectId,providerRequestId:"request-123",usage:{audioMinutes:-0.5}}),
  e=>e.code==="WORKFLOW_PROVIDER_OPERATION_USAGE_INVALID");
 await assert.rejects(()=>repository.recordSubmission({operationId,ownerId,projectId,providerRequestId:"request-123",usage:{audioMinutes:"0.5"}}),
  e=>e.code==="WORKFLOW_PROVIDER_OPERATION_USAGE_INVALID");
 await assert.rejects(()=>repository.completeOperation({operationId,ownerId,projectId,result:{...output,evidenceType:"unknown"}}),
  e=>e.code==="WORKFLOW_PROVIDER_OPERATION_RESULT_INVALID");
 await assert.rejects(()=>repository.completeOperation({operationId,ownerId,projectId,result:{...output,actualAmount:-1}}),
  e=>e.code==="WORKFLOW_PROVIDER_OPERATION_RESULT_INVALID");
 await assert.rejects(()=>repository.completeOperation({operationId,ownerId,projectId,result:{...output,actualAmount:null}}),
  e=>e.code==="WORKFLOW_PROVIDER_OPERATION_RESULT_INVALID");
});

test("marks only an owner/project-scoped in-flight operation for reconciliation",async()=>{
 const {pool,calls}=makePool();const repository=createNeonWorkflowProviderOperationRepository({pool});
 const marked=await repository.markReconciliationRequired({operationId,ownerId,projectId,errorCode:"ELEVENLABS_TIMEOUT"});
 assert.deepEqual(marked,{recorded:true});
 assert.match(calls[0].sql,/mark_workflow_provider_operation_reconciliation_required_v1/);
 assert.deepEqual(calls[0].values,[operationId,ownerId,projectId,"ELEVENLABS_TIMEOUT"]);
 await assert.rejects(()=>repository.markReconciliationRequired({operationId,ownerId,projectId,errorCode:"bad code"}),
  e=>e.code==="WORKFLOW_PROVIDER_OPERATION_RECONCILIATION_INPUT_INVALID");
});

test("loads only an owner/project-scoped operation record",async()=>{
 const {pool,calls}=makePool();const repository=createNeonWorkflowProviderOperationRepository({pool});
 const found=await repository.getOperation({runId,nodeId,ownerId,projectId,provider,operation});
 assert.equal(found.id,operationId);
 assert.deepEqual(calls[0].values,[runId,nodeId,ownerId,projectId,provider,operation]);
});


test("journals internal FFmpeg timeline render compute with a verified render-second rate card",async()=>{
 const {pool,calls}=makePool();const repository=createNeonWorkflowProviderOperationRepository({pool});
 const ffmpegModel="cloud-timeline-renderer";
 const ffmpegCard={provider:"ffmpeg",model:ffmpegModel,currency:"USD",version:"ffmpeg-rate-v1",billingUnit:"render_second",
  sourceType:"admin_verified",verificationStatus:"admin_attested",sourceReference:"owner-approved internal compute allocation",
  sourceUrl:"",sourceCheckedAt:"2026-12-08T00:00:00.000Z",sourceFingerprint:"c".repeat(64),
  effectiveFrom:"2026-12-01T00:00:00.000Z",effectiveTo:null,verifiedAt:"2026-12-08T00:00:00.000Z",
  sourceFreshnessMaxDays:365,rates:{renderSecondMinor:2}};
 const begun=await repository.beginOperation({runId,jobId,ownerId,projectId,nodeId,provider:"ffmpeg",model:ffmpegModel,
  operation:"timeline_render",idempotencyKey,requestHash,maximumUsd:0.12,rateCardSnapshot:ffmpegCard});
 assert.equal(begun.state,"new");
 assert.deepEqual(JSON.parse(calls[0].values[11]),ffmpegCard);
 const marked=await repository.markSubmitting({operationId,ownerId,projectId,requestHash});
 const recorded=await repository.recordSubmission({operationId,ownerId,projectId,providerRequestId:jobId+":"+nodeId,usage:{renderSeconds:12.5}});
 const result={provider:"ffmpeg",model:ffmpegModel,operation:"timeline_render",assetId:"66666666-6666-4666-8666-666666666666",
  mediaType:"video/mp4",usage:{renderSeconds:12.5},submissionState:"completed",providerTaskId:jobId+":"+nodeId,
  evidenceType:"provider_task_receipt",evidenceId:"ffmpeg-receipt-123",evidenceReference:"ffmpeg:cloud-timeline-renderer:"+jobId+":"+nodeId+":ffmpeg-rate-v1",
  actualAmount:0.00025,currency:"USD"};
 const completed=await repository.completeOperation({operationId,ownerId,projectId,result});
 assert.equal(marked.recorded,true);assert.equal(recorded.recorded,true);assert.equal(completed.settled,true);
 assert.equal(calls.length,4);
});

test("rejects internal compute receipts with the wrong operation or evidence type",async()=>{
 const {pool}=makePool();const repository=createNeonWorkflowProviderOperationRepository({pool});
 const ffmpegModel="cloud-timeline-renderer";
 const ffmpegCard={provider:"ffmpeg",model:ffmpegModel,currency:"USD",version:"ffmpeg-rate-v1",billingUnit:"render_second",
  sourceType:"admin_verified",verificationStatus:"admin_attested",sourceReference:"owner-approved internal compute allocation",
  sourceUrl:"",sourceCheckedAt:"2026-12-08T00:00:00.000Z",sourceFingerprint:"c".repeat(64),
  effectiveFrom:"2026-12-01T00:00:00.000Z",effectiveTo:null,verifiedAt:"2026-12-08T00:00:00.000Z",
  sourceFreshnessMaxDays:365,rates:{renderSecondMinor:2}};
 const input={runId,jobId,ownerId,projectId,nodeId,provider:"ffmpeg",model:ffmpegModel,operation:"timeline_render",idempotencyKey,requestHash,maximumUsd:0.12,rateCardSnapshot:ffmpegCard};
 await assert.rejects(()=>repository.beginOperation({...input,operation:"speech"}),e=>e.code==="WORKFLOW_PROVIDER_OPERATION_RATE_CARD_INVALID");
 await assert.rejects(()=>repository.beginOperation({...input,rateCardSnapshot:{...ffmpegCard,rates:{renderSecondMinor:0}}}),e=>e.code==="WORKFLOW_PROVIDER_OPERATION_RATE_CARD_INVALID");
 await assert.rejects(()=>repository.completeOperation({operationId,ownerId,projectId,result:{
  provider:"ffmpeg",model:ffmpegModel,operation:"timeline_render",assetId:"66666666-6666-4666-8666-666666666666",
  mediaType:"video/mp4",usage:{renderSeconds:12.5},submissionState:"completed",providerTaskId:jobId+":"+nodeId,
  evidenceType:"internal_compute_receipt",evidenceId:"bad",evidenceReference:"bad",actualAmount:0.00025,currency:"USD"
 }}),e=>e.code==="WORKFLOW_PROVIDER_OPERATION_RESULT_INVALID");
});


test("migration 0030 limits render-second operation admission to the internal FFmpeg timeline contract",()=>{
 const migration=readFileSync(new URL("../../database/neon/migrations/0030_workflow_internal_ffmpeg_compute_settlement.sql",import.meta.url),"utf8");
 assert.match(migration,/operation IN \('speech','sound_effect','dubbing','timeline_render'\)/);
 assert.match(migration,/p_operation NOT IN \('speech','sound_effect','dubbing','timeline_render'\)/);
 assert.match(migration,/billingUnit' NOT IN \('character_block','minute','render_second'\)/);
 assert.match(migration,/p_operation='timeline_render' AND \(p_provider<>'ffmpeg' OR p_model<>'cloud-timeline-renderer'/);
 assert.match(migration,/workflow_provider_operations_operation_check/);
 assert.match(migration,/renderSecondMinor.*\^\[1-9\]/);
});
