import test from "node:test";
import assert from "node:assert/strict";
import {createNeonVideoTransformationEvidenceCleanupRepository} from "../neon-video-transformation-evidence-cleanup-repository.mjs";

const actorId="11111111-1111-4111-8111-111111111111";
const objectPath=actorId+"/operator-reviews/22222222-2222-4222-8222-222222222222/33333333-3333-4333-8333-333333333333.png";
function fixture(rows=[]){const calls=[];return{calls,repository:createNeonVideoTransformationEvidenceCleanupRepository({authorizeOperator:async()=>true,pool:{query:async(sql,values)=>{calls.push({sql,values});return{rows:rows.shift()||[]};}}})};}

test("enqueues a durable cleanup receipt with actor and exact object identity",async()=>{
 const {repository,calls}=fixture([[{cleanup_id:"55555555-5555-4555-8555-555555555555",state:"pending"}]]);
 const result=await repository.enqueue({actorId,objectPath,reason:"NEON_STORAGE_HTTP_503",cleanupId:"55555555-5555-4555-8555-555555555555"});
 assert.deepEqual(result,{cleanupId:"55555555-5555-4555-8555-555555555555",state:"pending"});
 assert.deepEqual(calls[0].values,["55555555-5555-4555-8555-555555555555",actorId,objectPath,"NEON_STORAGE_HTTP_503"]);
});

test("rejects malformed actor identity before reaching PostgreSQL",async()=>{
 const {repository,calls}=fixture();
 await assert.rejects(()=>repository.enqueue({actorId:"not-a-uuid",objectPath,reason:"failure"}),
  error=>error.code==="VIDEO_TRANSFORMATION_OPERATOR_EVIDENCE_CLEANUP_INPUT_INVALID");
 assert.equal(calls.length,0);
});

test("claims a typed lease receipt and preserves its fencing token",async()=>{
 const {repository}=fixture([[{cleanup_id:"55555555-5555-4555-8555-555555555555",actor_id:actorId,object_path:objectPath,
  attempts:1,max_attempts:8,lease_token:"66666666-6666-4666-8666-666666666666",lease_expires_at:"2026-12-02T00:00:00Z"}]]);
 const result=await repository.claim({workerId:"worker-1",leaseSeconds:60});
 assert.equal(result.leaseToken,"66666666-6666-4666-8666-666666666666");
 assert.equal(result.objectPath,objectPath);
});

test("maps empty claim result to idle",async()=>{
 const {repository}=fixture([[]]);
 assert.equal(await repository.claim({workerId:"worker-1"}),null);
});

test("requires explicit operator authorization before enqueue",async()=>{
 const calls=[];
 const repository=createNeonVideoTransformationEvidenceCleanupRepository({authorizeOperator:async()=>false,
  pool:{query:async(...args)=>{calls.push(args);return{rows:[]};}}});
 await assert.rejects(()=>repository.enqueue({actorId,objectPath,reason:"failure"}),
  error=>error.code==="VIDEO_TRANSFORMATION_OPERATOR_AUTH_DENIED");
 assert.equal(calls.length,0);
});
