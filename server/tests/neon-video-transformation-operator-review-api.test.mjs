import test from "node:test";
import assert from "node:assert/strict";
import {createNeonVideoTransformationOperatorReviewApi} from "../neon-video-transformation-operator-review-api.mjs";

function fixture({ready=true}={}){
 const calls=[];
 const runtime={createOperatorReviewRepository:({authorizeOperator})=>{
  calls.push({type:"repository",authorizeOperator});
  return{
   checkReadiness:async()=>({ready}),
   listReviews:async args=>{calls.push({type:"list",args});return[{review_id:"review-1"}];},
   listCandidates:async args=>{calls.push({type:"candidates",args});return[{receipt_id:"receipt-1"}];},
   openReview:async args=>{calls.push({type:"open",args});return{reviewId:"review-1",status:"pending",replayed:false};},
   decideReview:async args=>{calls.push({type:"decide",args});return{reviewId:"review-1",status:"approved",replayed:false};}
  };
 }};
 return{api:createNeonVideoTransformationOperatorReviewApi({runtime}),calls};
}

test("lists operator reviews through a request-scoped authorization callback",async()=>{
 const {api,calls}=fixture();const authorizeOperator=async()=>true;
 const reviews=await api.listReviews({actorId:"11111111-1111-4111-8111-111111111111",authorizeOperator,status:"pending",limit:50});
 assert.deepEqual(reviews,[{review_id:"review-1"}]);
 assert.equal(calls[0].authorizeOperator,authorizeOperator);
 assert.deepEqual(calls[1],{type:"list",args:{actorId:"11111111-1111-4111-8111-111111111111",status:"pending",limit:50}});
});

test("opens and decides reviews without accepting actor identity from request data",async()=>{
 const {api,calls}=fixture();const authorizeOperator=async()=>true;
 const opened=await api.openReview({actorId:"11111111-1111-4111-8111-111111111111",authorizeOperator,
  receiptId:"22222222-2222-4222-8222-222222222222",decision:"provider_absence_confirmed",
  evidenceType:"provider_dashboard",evidenceReference:"evidence://provider/absence",
  evidenceSha256:"a".repeat(64),rationale:"The provider account audit shows no matching task."});
 const decided=await api.decideReview({actorId:"33333333-3333-4333-8333-333333333333",authorizeOperator,
  reviewId:opened.reviewId,decision:"approved",evidenceReference:"evidence://independent/review",
  evidenceSha256:"b".repeat(64),rationale:"Independent review confirms the absence evidence."});
 assert.equal(opened.status,"pending");
 assert.equal(decided.status,"approved");
 assert.equal(calls.find(x=>x.type==="open").args.actorId,"11111111-1111-4111-8111-111111111111");
 assert.equal(calls.find(x=>x.type==="decide").args.actorId,"33333333-3333-4333-8333-333333333333");
});

test("fails closed when operator review database readiness is incomplete",async()=>{
 const {api}=fixture({ready:false});
 await assert.rejects(()=>api.listReviews({actorId:"11111111-1111-4111-8111-111111111111",authorizeOperator:async()=>true}),
  error=>error.code==="VIDEO_TRANSFORMATION_OPERATOR_REVIEW_NOT_READY");
});

test("requires a request-scoped authorization callback",async()=>{
 const {api}=fixture();
 await assert.rejects(()=>api.listReviews({actorId:"11111111-1111-4111-8111-111111111111"}),
  error=>error.code==="VIDEO_TRANSFORMATION_OPERATOR_AUTH_REQUIRED");
});

test("lists ambiguous submission candidates through the same request-scoped authorization boundary",async()=>{
 const {api,calls}=fixture();const authorizeOperator=async()=>true;
 const candidates=await api.listCandidates({actorId:"11111111-1111-4111-8111-111111111111",authorizeOperator,limit:25});
 assert.deepEqual(candidates,[{receipt_id:"receipt-1"}]);
 assert.equal(calls[0].authorizeOperator,authorizeOperator);
 assert.deepEqual(calls[1],{type:"candidates",args:{actorId:"11111111-1111-4111-8111-111111111111",limit:25}});
});
