import test from "node:test";
import assert from "node:assert/strict";
import {createNeonVideoTransformationOperatorReviewApi} from "../neon-video-transformation-operator-review-api.mjs";

function fixture({ready=true,verify=true,uploadError=null,removeError=null,cleanupError=null,cleanupReady=true,registerError=null,readEvidence=null,getEvidenceError=null}={}){
 const calls=[];
 const runtime={
  storage:{
   bucket:"executive-visuals-media",
   checkReadiness:async()=>{calls.push({type:"storageReady"});return{ready:true,storage:"private",provider:"neon-object-storage"};},
   upload:async(objectPath,bytes,contentType)=>{calls.push({type:"upload",objectPath,size:bytes.byteLength,contentType});if(uploadError)throw uploadError;},
   verifyObject:async(objectPath,expected)=>{calls.push({type:"verify",objectPath,expected});return verify?{size:expected.expectedSize,sha256:expected.expectedSha256,contentType:expected.contentType}:{size:expected.expectedSize,sha256:"0".repeat(64),contentType:expected.contentType};},
   createSignedUrl:async objectPath=>{calls.push({type:"sign",objectPath});return "https://private.example/signed";},
   remove:async objectPath=>{calls.push({type:"remove",objectPath});if(removeError)throw removeError;return true;}
  },
  createEvidenceCleanupRepository:()=>({checkReadiness:async()=>({ready:cleanupReady}),enqueue:async args=>{calls.push({type:"cleanupEnqueue",args});if(cleanupError)throw cleanupError;return{cleanupId:"55555555-5555-4555-8555-555555555555",state:"pending"};}}),
  createOperatorReviewRepository:({authorizeOperator})=>{
  calls.push({type:"repository",authorizeOperator});
  return{
   checkReadiness:async()=>({ready}),
   registerEvidence:async args=>{calls.push({type:"registerEvidence",args});if(registerError)throw registerError;return{evidenceId:args.evidenceId,evidenceReference:"neon-evidence://"+args.evidenceId,objectPath:args.objectPath,contentType:args.contentType,byteSize:args.byteSize,sha256:args.sha256};},
   getEvidence:async args=>{calls.push({type:"getEvidence",args});if(getEvidenceError)throw getEvidenceError;if(readEvidence===true){const registered=calls.find(x=>x.type==="registerEvidence").args;return{evidenceId:registered.evidenceId,receiptId:registered.receiptId,reviewId:registered.reviewId,purpose:registered.purpose,objectPath:registered.objectPath,contentType:registered.contentType,byteSize:registered.byteSize,sha256:registered.sha256,consumedAt:null};}return typeof readEvidence==="function"?readEvidence(args):readEvidence||{evidenceId:args.evidenceId,objectPath:"11111111-1111-4111-8111-111111111111/operator-reviews/22222222-2222-4222-8222-222222222222/file.png",contentType:"image/png",byteSize:8,sha256:"a".repeat(64),consumedAt:"2026-12-01T00:00:00Z"};},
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

test("uploads, reads back and hashes private evidence before registering its immutable reference",async()=>{
 const {api,calls}=fixture();const authorizeOperator=async()=>true;
 const bytes=new Uint8Array([137,80,78,71,13,10,26,10]);
 const result=await api.uploadEvidence({actorId:"11111111-1111-4111-8111-111111111111",
  authorizeOperator,receiptId:"22222222-2222-4222-8222-222222222222",purpose:"opening",bytes,contentType:"image/png"});
 assert.match(result.evidenceReference,/^neon-evidence:\/\/[0-9a-f-]{36}$/);
 assert.equal(result.byteSize,8);
 assert.match(result.sha256,/^[a-f0-9]{64}$/);
 assert.equal(result.signedUrl,"https://private.example/signed");
 assert.deepEqual(calls.map(x=>x.type).filter(x=>["storageReady","upload","verify","sign","registerEvidence"].includes(x)),
  ["storageReady","upload","verify","sign","registerEvidence"]);
 assert.equal(calls.find(x=>x.type==="registerEvidence").args.sha256,result.sha256);
});

test("rejects an unauthorized evidence upload before writing to private object storage",async()=>{
 const {api,calls}=fixture();
 await assert.rejects(()=>api.uploadEvidence({actorId:"11111111-1111-4111-8111-111111111111",
  authorizeOperator:async()=>false,receiptId:"22222222-2222-4222-8222-222222222222",
  purpose:"opening",bytes:new Uint8Array([1]),contentType:"image/png"}),
  error=>error.code==="VIDEO_TRANSFORMATION_OPERATOR_AUTH_DENIED");
 assert.equal(calls.some(x=>x.type==="upload"),false);
});

test("removes unregistered objects when read-back verification detects altered bytes",async()=>{
 const {api,calls}=fixture({verify:false});
 await assert.rejects(()=>api.uploadEvidence({actorId:"11111111-1111-4111-8111-111111111111",
  authorizeOperator:async()=>true,receiptId:"22222222-2222-4222-8222-222222222222",
  purpose:"opening",bytes:new Uint8Array([137,80,78,71,13,10,26,10]),contentType:"image/png"}),
  error=>error.code==="VIDEO_TRANSFORMATION_OPERATOR_EVIDENCE_VERIFICATION_FAILED");
 assert.equal(calls.some(x=>x.type==="remove"),true);
 assert.equal(calls.some(x=>x.type==="registerEvidence"),false);
});

test("issues a short-lived private viewing URL only after evidence read authorization",async()=>{
 const {api,calls}=fixture();const authorizeOperator=async()=>true;
 const result=await api.createEvidenceViewUrl({actorId:"22222222-2222-4222-8222-222222222222",
  authorizeOperator,evidenceId:"44444444-4444-4444-8444-444444444444"});
 assert.equal(result.signedUrl,"https://private.example/signed");
 assert.equal(result.expiresInSeconds,300);
 assert.equal(calls.find(x=>x.type==="getEvidence").args.actorId,"22222222-2222-4222-8222-222222222222");
});

test("rejects forged MIME declarations before any object storage write",async()=>{
 const {api,calls}=fixture();
 await assert.rejects(()=>api.uploadEvidence({actorId:"11111111-1111-4111-8111-111111111111",
  authorizeOperator:async()=>true,receiptId:"22222222-2222-4222-8222-222222222222",
  purpose:"opening",bytes:new Uint8Array([1,2,3,4]),contentType:"image/png"}),
  error=>error.code==="VIDEO_TRANSFORMATION_OPERATOR_EVIDENCE_TYPE_MISMATCH");
 assert.equal(calls.some(x=>x.type==="upload"),false);
});

test("rejects actual NUL bytes in plain-text evidence before any object storage write",async()=>{
 const {api,calls}=fixture();
 const bytes=new TextEncoder().encode("provider evidence\u0000hidden payload");
 await assert.rejects(()=>api.uploadEvidence({actorId:"11111111-1111-4111-8111-111111111111",
  authorizeOperator:async()=>true,receiptId:"22222222-2222-4222-8222-222222222222",
  purpose:"opening",bytes,contentType:"text/plain"}),
  error=>error.code==="VIDEO_TRANSFORMATION_OPERATOR_EVIDENCE_TYPE_MISMATCH");
 assert.equal(calls.some(x=>x.type==="upload"),false);
});

test("compensates a possibly committed object when the upload request times out",async()=>{
 const {api,calls}=fixture({uploadError:Object.assign(new Error("connection reset after PUT"),{code:"NEON_STORAGE_TIMEOUT"})});
 await assert.rejects(()=>api.uploadEvidence({actorId:"11111111-1111-4111-8111-111111111111",
  authorizeOperator:async()=>true,receiptId:"22222222-2222-4222-8222-222222222222",
  purpose:"opening",bytes:new Uint8Array([137,80,78,71,13,10,26,10]),contentType:"image/png"}),
  error=>error.code==="NEON_STORAGE_TIMEOUT");
 const upload=calls.find(x=>x.type==="upload");
 const remove=calls.find(x=>x.type==="remove");
 assert.ok(upload);
 assert.ok(remove,"must attempt deletion because the PUT may have committed before the connection failed");
 assert.equal(remove.objectPath,upload.objectPath);
 assert.equal(calls.some(x=>x.type==="registerEvidence"),false);
});

test("persists a durable cleanup intent when immediate deletion of an unregistered object fails",async()=>{
 const {api,calls}=fixture({verify:false,removeError:Object.assign(new Error("storage temporarily unavailable"),{code:"NEON_STORAGE_HTTP_503"})});
 await assert.rejects(()=>api.uploadEvidence({actorId:"11111111-1111-4111-8111-111111111111",
  authorizeOperator:async()=>true,receiptId:"22222222-2222-4222-8222-222222222222",
  purpose:"opening",bytes:new Uint8Array([137,80,78,71,13,10,26,10]),contentType:"image/png"}),
  error=>error.code==="VIDEO_TRANSFORMATION_OPERATOR_EVIDENCE_VERIFICATION_FAILED");
 const cleanup=calls.find(x=>x.type==="cleanupEnqueue");
 assert.ok(cleanup,"failed compensation must be recorded durably");
 assert.equal(cleanup.args.actorId,"11111111-1111-4111-8111-111111111111");
 assert.ok(cleanup.args.objectPath.startsWith("11111111-1111-4111-8111-111111111111/operator-reviews/22222222-2222-4222-8222-222222222222/"));
 assert.equal(cleanup.args.reason,"NEON_STORAGE_HTTP_503");
});

test("fails explicitly when failed storage compensation cannot be persisted",async()=>{
 const {api}=fixture({verify:false,removeError:new Error("storage unavailable"),cleanupError:new Error("database unavailable")});
 await assert.rejects(()=>api.uploadEvidence({actorId:"11111111-1111-4111-8111-111111111111",
  authorizeOperator:async()=>true,receiptId:"22222222-2222-4222-8222-222222222222",
  purpose:"opening",bytes:new Uint8Array([137,80,78,71,13,10,26,10]),contentType:"image/png"}),
  error=>error.code==="VIDEO_TRANSFORMATION_OPERATOR_EVIDENCE_CLEANUP_UNRECORDED");
});

test("blocks evidence upload until durable cleanup queue and worker grants are ready",async()=>{
 const {api,calls}=fixture({cleanupReady:false});
 await assert.rejects(()=>api.uploadEvidence({actorId:"11111111-1111-4111-8111-111111111111",
  authorizeOperator:async()=>true,receiptId:"22222222-2222-4222-8222-222222222222",
  purpose:"opening",bytes:new Uint8Array([137,80,78,71,13,10,26,10]),contentType:"image/png"}),
  error=>error.code==="VIDEO_TRANSFORMATION_OPERATOR_EVIDENCE_CLEANUP_NOT_READY");
 assert.equal(calls.some(x=>x.type==="upload"),false);
});

test("reconciles a lost registration response without deleting an object whose database commit succeeded",async()=>{
 const actorId="11111111-1111-4111-8111-111111111111",receiptId="22222222-2222-4222-8222-222222222222";
 const registerError=Object.assign(new Error("connection reset after commit"),{code:"ECONNRESET"});
 const {api,calls}=fixture({registerError,readEvidence:true});
 const result=await api.uploadEvidence({actorId,authorizeOperator:async()=>true,receiptId,
  purpose:"opening",bytes:new Uint8Array([137,80,78,71,13,10,26,10]),contentType:"image/png"});
 assert.match(result.evidenceReference,/^neon-evidence:\/\/[0-9a-f-]{36}$/);
 assert.equal(calls.some(x=>x.type==="getEvidence"),true);
 assert.equal(calls.some(x=>x.type==="remove"),false);
});

test("retains an object and reports ambiguity when the registration outcome cannot be read",async()=>{
 const {api,calls}=fixture({registerError:new Error("connection reset"),getEvidenceError:Object.assign(new Error("database unavailable"),{code:"VIDEO_TRANSFORMATION_OPERATOR_REVIEW_DATABASE_ERROR"})});
 await assert.rejects(()=>api.uploadEvidence({actorId:"11111111-1111-4111-8111-111111111111",
  authorizeOperator:async()=>true,receiptId:"22222222-2222-4222-8222-222222222222",
  purpose:"opening",bytes:new Uint8Array([137,80,78,71,13,10,26,10]),contentType:"image/png"}),
  error=>error.code==="VIDEO_TRANSFORMATION_OPERATOR_EVIDENCE_REGISTRATION_AMBIGUOUS");
 assert.equal(calls.some(x=>x.type==="remove"),false);
 assert.equal(calls.some(x=>x.type==="cleanupEnqueue"),false);
});

test("deletes only after a failed registration is confirmed absent from PostgreSQL",async()=>{
 const {api,calls}=fixture({registerError:Object.assign(new Error("constraint failure"),{code:"VIDEO_TRANSFORMATION_OPERATOR_REVIEW_DATABASE_ERROR"}),
  getEvidenceError:Object.assign(new Error("not found"),{code:"VIDEO_TRANSFORMATION_OPERATOR_EVIDENCE_NOT_FOUND"})});
 await assert.rejects(()=>api.uploadEvidence({actorId:"11111111-1111-4111-8111-111111111111",
  authorizeOperator:async()=>true,receiptId:"22222222-2222-4222-8222-222222222222",
  purpose:"opening",bytes:new Uint8Array([137,80,78,71,13,10,26,10]),contentType:"image/png"}),
  error=>error.code==="VIDEO_TRANSFORMATION_OPERATOR_REVIEW_DATABASE_ERROR");
 assert.equal(calls.some(x=>x.type==="getEvidence"),true);
 assert.equal(calls.some(x=>x.type==="remove"),true);
});
