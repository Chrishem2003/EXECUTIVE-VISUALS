import test from "node:test";
import assert from "node:assert/strict";
import {createNeonVideoTransformationOperatorReviewRepository} from "../neon-video-transformation-operator-review-repository.mjs";

const actorA="11111111-1111-4111-8111-111111111111";
const actorB="22222222-2222-4222-8222-222222222222";
const receipt="33333333-3333-4333-8333-333333333333";
const review="44444444-4444-4444-8444-444444444444";
const hash="a".repeat(64);
const valid={receiptId:receipt,actorId:actorA,decision:"provider_task_found",providerTaskId:"runway-task-123",
 evidenceType:"provider_account_audit",evidenceReference:"evidence://audit/123",evidenceSha256:hash,
 rationale:"Provider dashboard confirms the exact task identifier for this submission."};

test("requires trusted operator authorization before opening a review",async()=>{
 let calls=0;
 const repo=createNeonVideoTransformationOperatorReviewRepository({pool:{query:async()=>{calls++;return{rows:[]};}},
  authorizeOperator:async()=>false});
 await assert.rejects(()=>repo.openReview(valid),{code:"VIDEO_TRANSFORMATION_OPERATOR_AUTH_DENIED"});
 assert.equal(calls,0);
});

test("opens a provider-task-found review with an immutable evidence digest",async()=>{
 let args;
 const repo=createNeonVideoTransformationOperatorReviewRepository({pool:{query:async(sql,values)=>{
  args={sql,values};return{rows:[{review_id:review,status:"pending",replayed:false}]};
 }},authorizeOperator:async identity=>identity.actorId===actorA&&identity.operation==="open_submission_review"});
 const result=await repo.openReview(valid);
 assert.deepEqual(result,{reviewId:review,status:"pending",replayed:false});
 assert.match(args.sql,/open_video_transformation_submission_operator_review_v1/);
 assert.equal(args.values[1],actorA);
 assert.equal(args.values[6],hash);
});

test("requires a separate authorized operator to approve or reject",async()=>{
 let args;
 const repo=createNeonVideoTransformationOperatorReviewRepository({pool:{query:async(sql,values)=>{
  args={sql,values};return{rows:[{review_id:review,status:"approved",replayed:false}]};
 }},authorizeOperator:async identity=>identity.actorId===actorB});
 const result=await repo.decideReview({reviewId:review,actorId:actorB,decision:"approved",
  evidenceReference:"evidence://second-review/123",evidenceSha256:"b".repeat(64),
  rationale:"Independent review confirms the provider evidence and tenant scope."});
 assert.equal(result.status,"approved");
 assert.match(args.sql,/decide_video_transformation_submission_operator_review_v1/);
 assert.equal(args.values[1],actorB);
});

test("validates absence decisions and never accepts an absent task with a provider ID",async()=>{
 let calls=0;
 const repo=createNeonVideoTransformationOperatorReviewRepository({pool:{query:async()=>{calls++;return{rows:[]};}},
  authorizeOperator:async()=>true});
 await assert.rejects(()=>repo.openReview({...valid,decision:"provider_absence_confirmed"}),
  {code:"VIDEO_TRANSFORMATION_OPERATOR_REVIEW_INPUT_INVALID"});
 assert.equal(calls,0);
});

test("validates evidence hashes, rationale, UUIDs and bounded review queries",async()=>{
 const repo=createNeonVideoTransformationOperatorReviewRepository({pool:{query:async()=>({rows:[]})},authorizeOperator:async()=>true});
 await assert.rejects(()=>repo.openReview({...valid,evidenceSha256:"not-a-hash"}),
  {code:"VIDEO_TRANSFORMATION_OPERATOR_REVIEW_INPUT_INVALID"});
 await assert.rejects(()=>repo.openReview({...valid,evidenceSha256:hash.toUpperCase()}),
  {code:"VIDEO_TRANSFORMATION_OPERATOR_REVIEW_INPUT_INVALID"});
 await assert.rejects(()=>repo.openReview({...valid,rationale:"short"}),
  {code:"VIDEO_TRANSFORMATION_OPERATOR_REVIEW_INPUT_INVALID"});
 const deniedRepo=createNeonVideoTransformationOperatorReviewRepository({
  pool:{query:async()=>{throw new Error("Database must not be reached after authorization denial.");}},
  authorizeOperator:async()=>false
 });
 await assert.rejects(()=>deniedRepo.decideReview({reviewId:review,actorId:actorA,decision:"approved",
  evidenceReference:"ref",evidenceSha256:hash,rationale:"Independent review confirms this evidence."}),
  {code:"VIDEO_TRANSFORMATION_OPERATOR_AUTH_DENIED"});
 await assert.rejects(()=>repo.listReviews({actorId:actorA,limit:201}),
  {code:"VIDEO_TRANSFORMATION_OPERATOR_REVIEW_INPUT_INVALID"});
});

test("lists review cases only after explicit operator authorization",async()=>{
 let values;
 const repo=createNeonVideoTransformationOperatorReviewRepository({pool:{query:async(_sql,args)=>{
  values=args;return{rows:[{review_id:review,status:"pending",decision:"provider_absence_confirmed"}]};
 }},authorizeOperator:async identity=>identity.operation==="list_submission_reviews"});
 const rows=await repo.listReviews({actorId:actorA,status:"pending",limit:20});
 assert.equal(rows.length,1);
 assert.deepEqual(values,["pending",20]);
});


test("requires API-only grants and pinned search paths before exposing operator review controls",async()=>{
 const readiness={review_table_ready:true,review_events_ready:true,open_review_ready:true,
  decide_review_ready:true,list_reviews_ready:true,list_candidates_ready:true,review_rpc_search_paths_ready:true,
  review_rpc_least_privilege_ready:true,evidence_table_ready:true,register_evidence_ready:true,evidence_guard_ready:true,get_evidence_ready:true};
 let sql="";
 const repo=createNeonVideoTransformationOperatorReviewRepository({pool:{query:async(query)=>{
  sql=query;return{rows:[readiness]};
 }},authorizeOperator:async()=>true});
 assert.equal((await repo.checkReadiness()).ready,true);
 assert.match(sql,/aclexplode/);
 assert.match(sql,/search_path=pg_catalog%pg_temp/);
});

test("fails closed when review RPC search paths or least-privilege grants are incomplete",async()=>{
 const repo=createNeonVideoTransformationOperatorReviewRepository({pool:{query:async()=>({rows:[{
  review_table_ready:true,review_events_ready:true,open_review_ready:true,decide_review_ready:true,
  list_reviews_ready:true,list_candidates_ready:true,review_rpc_search_paths_ready:true,review_rpc_least_privilege_ready:false
 }]})},authorizeOperator:async()=>true});
 assert.equal((await repo.checkReadiness()).ready,false);
});


test("lists ambiguous submission candidates only after operator authorization",async()=>{
 let values,sql;
 const repo=createNeonVideoTransformationOperatorReviewRepository({pool:{query:async(query,args)=>{
  sql=query;values=args;return{rows:[{receipt_id:receipt,receipt_state:"unknown",task_state:"submission_unknown"}]};
 }},authorizeOperator:async identity=>identity.actorId===actorA&&identity.operation==="list_submission_review_candidates"});
 const result=await repo.listCandidates({actorId:actorA,limit:25});
 assert.equal(result[0].receipt_id,receipt);
 assert.match(sql,/list_video_transformation_submission_operator_review_candidates_v1/);
 assert.deepEqual(values,[25]);
});

test("registers evidence metadata only through the API-only Neon evidence RPC",async()=>{
 let sql,values;
 const repo=createNeonVideoTransformationOperatorReviewRepository({pool:{query:async(query,args)=>{
  sql=query;values=args;return{rows:[{evidence_id:"55555555-5555-4555-8555-555555555555",
   evidence_reference:"neon-evidence://55555555-5555-4555-8555-555555555555",
   object_path:actorA+"/operator-reviews/"+receipt+"/55555555-5555-4555-8555-555555555555.png",
   content_type:"image/png",byte_size:"64",sha256:hash}]};
 }},authorizeOperator:async identity=>identity.actorId===actorA&&identity.operation==="upload_submission_review_evidence"});
 const result=await repo.registerEvidence({evidenceId:"55555555-5555-4555-8555-555555555555",
  receiptId:receipt,actorId:actorA,purpose:"opening",
  objectPath:actorA+"/operator-reviews/"+receipt+"/55555555-5555-4555-8555-555555555555.png",
  contentType:"image/png",byteSize:64,sha256:hash});
 assert.equal(result.evidenceReference,"neon-evidence://55555555-5555-4555-8555-555555555555");
 assert.match(sql,/register_video_transformation_submission_operator_review_evidence_v1/);
 assert.equal(values[3],actorA);
 assert.equal(values[8],hash);
});

test("evidence registration validates purpose, review scope, bytes and digest before database access",async()=>{
 let calls=0;
 const repo=createNeonVideoTransformationOperatorReviewRepository({pool:{query:async()=>{calls++;return{rows:[]};}},authorizeOperator:async()=>true});
 await assert.rejects(()=>repo.registerEvidence({evidenceId:review,receiptId:receipt,actorId:actorA,
  purpose:"decision",reviewId:null,objectPath:"invalid",contentType:"image/png",byteSize:1,sha256:hash}),
  {code:"VIDEO_TRANSFORMATION_OPERATOR_REVIEW_INPUT_INVALID"});
 assert.equal(calls,0);
});

test("reads evidence metadata only after request-scoped operator authorization",async()=>{
 let values,sql;
 const repo=createNeonVideoTransformationOperatorReviewRepository({pool:{query:async(query,args)=>{
  sql=query;values=args;return{rows:[{evidence_id:review,receipt_id:receipt,review_id:null,purpose:"opening",
   object_path:actorA+"/operator-reviews/"+receipt+"/"+review+".png",content_type:"image/png",
   byte_size:"64",sha256:hash,consumed_at:"2026-12-01T00:00:00Z"}]};
 }},authorizeOperator:async identity=>identity.actorId===actorB&&identity.operation==="read_submission_review_evidence"});
 const result=await repo.getEvidence({evidenceId:review,actorId:actorB});
 assert.equal(result.evidenceId,review);
 assert.equal(result.byteSize,64);
 assert.match(sql,/get_video_transformation_submission_operator_review_evidence_v1/);
 assert.deepEqual(values,[review]);
});
