import test from "node:test";
import assert from "node:assert/strict";
import { createNeonBatch178Repositories } from "../neon-batch178-repositories.mjs";

const owner="123e4567-e89b-42d3-a456-426614174000";
const project="223e4567-e89b-42d3-a456-426614174000";
const asset="623e4567-e89b-42d3-a456-426614174000";
const token="523e4567-e89b-42d3-a456-426614174000";

function poolFor(responseFactory) {
  const calls=[];
  const pool={
    calls,
    async query(sql,values=[]) {
      calls.push({sql,values});
      return responseFactory(sql,values);
    },
    async connect() {
      return {
        async query(sql,values=[]) {
          calls.push({sql,values});
          if(sql==="BEGIN"||sql==="COMMIT"||sql==="ROLLBACK")return {rows:[],rowCount:0};
          if(sql.includes("set_config('app.owner_id'"))return {rows:[{set_config:owner}],rowCount:1};
          return responseFactory(sql,values);
        },
        release() {}
      };
    }
  };
  return pool;
}

test("dubbing task claim is owner-scoped, atomically reclaims expired leases and returns a fresh fence",async()=>{
  const pool=poolFor(sql=>({rows:[{id:"323e4567-e89b-42d3-a456-426614174000",completion_checkpoint:"output_ingested",output_asset_id:asset,completion_attempt_count:3}],rowCount:1}));
  const repositories=createNeonBatch178Repositories({pool});
  const claim=await repositories.audio.claimDubbingCompletion({ownerId:owner,projectScopeId:project,projectId:"proj_123456",languageId:"lang_123456",workerId:"worker-a",leaseSeconds:90});
  const query=pool.calls.find(x=>x.sql.includes("UPDATE executive_visuals.provider_audio_submissions"));
  assert.equal(claim.claimed,true);
  assert.equal(claim.attemptCount,3);
  assert.equal(claim.checkpoint,"output_ingested");
  assert.equal(claim.outputAssetId,asset);
  assert.match(claim.claimToken,/^[0-9a-f-]{36}$/i);
  assert.match(query.sql,/state='submitted' OR \(state='processing' AND completion_lease_expires_at<=clock_timestamp\(\)\)/);
  assert.equal(query.values[0],owner);
  assert.equal(query.values[4],"worker-a");
  assert.equal(query.values[5],claim.claimToken);
  assert.ok(pool.calls.some(x=>x.sql.includes("set_config('app.owner_id'")));
});

test("dubbing completion renewal requires the same worker, token and unexpired lease",async()=>{
  const pool=poolFor(sql=>({rows:[{id:"323e4567-e89b-42d3-a456-426614174000"}],rowCount:1}));
  const repositories=createNeonBatch178Repositories({pool});
  const renewed=await repositories.audio.renewDubbingCompletion({ownerId:owner,projectScopeId:project,projectId:"proj_123456",languageId:"lang_123456",workerId:"worker-a",claimToken:token,leaseSeconds:90});
  assert.equal(renewed,true);
  const query=pool.calls.find(x=>x.sql.includes("completion_lease_expires_at=clock_timestamp"));
  assert.match(query.sql,/completion_claim_worker=\$5/);
  assert.match(query.sql,/completion_claim_token=\$6::uuid/);
  assert.match(query.sql,/completion_lease_expires_at>clock_timestamp\(\)/);
  assert.equal(query.values.length,7);
  assert.equal(query.values[6],90);
});

test("dubbing output checkpoint is immutable and fenced to the active completion claim",async()=>{
  const pool=poolFor(sql=>({rows:[{output_asset_id:asset}],rowCount:1}));
  const repositories=createNeonBatch178Repositories({pool});
  const result=await repositories.audio.checkpointDubbingOutput({ownerId:owner,projectScopeId:project,projectId:"proj_123456",languageId:"lang_123456",workerId:"worker-a",claimToken:token,assetId:asset});
  const query=pool.calls.find(x=>x.sql.includes("completion_checkpoint='output_ingested'"));
  assert.equal(result.assetId,asset);
  assert.match(query.sql,/output_asset_id IS NULL OR output_asset_id=\$1::uuid/);
  assert.match(query.sql,/completion_claim_token=\$7::uuid/);
});

test("dubbing terminal completion clears the lease only after a fenced settlement checkpoint",async()=>{
  const pool=poolFor(sql=>({rows:[{id:"323e4567-e89b-42d3-a456-426614174000",state:"completed",output_asset_id:asset,completion_checkpoint:"settled"}],rowCount:1}));
  const repositories=createNeonBatch178Repositories({pool});
  const result=await repositories.audio.markDubbingState({ownerId:owner,projectScopeId:project,projectId:"proj_123456",languageId:"lang_123456",workerId:"worker-a",claimToken:token,state:"completed",assetId:asset});
  const query=pool.calls.find(x=>x.sql.includes("completion_claim_worker=NULL"));
  assert.equal(result.state,"completed");
  assert.equal(result.completionCheckpoint,"settled");
  assert.match(query.sql,/completion_lease_expires_at>clock_timestamp\(\)/);
  assert.match(query.sql,/completion_claim_token=\$10::uuid/);
});

test("dubbing completion repository rejects malformed worker, token and asset identities",async()=>{
  const pool=poolFor(()=>({rows:[],rowCount:0}));
  const repositories=createNeonBatch178Repositories({pool});
  await assert.rejects(()=>repositories.audio.claimDubbingCompletion({ownerId:owner,projectId:"p",languageId:"l",workerId:" ",leaseSeconds:90}),{code:"ELEVENLABS_COMPLETION_LEASE_INVALID"});
  await assert.rejects(()=>repositories.audio.renewDubbingCompletion({ownerId:owner,projectId:"p",languageId:"l",workerId:"worker",claimToken:"bad"}),{code:"ELEVENLABS_COMPLETION_RENEW_INVALID"});
  await assert.rejects(()=>repositories.audio.checkpointDubbingOutput({ownerId:owner,projectId:"p",languageId:"l",workerId:"worker",claimToken:token,assetId:"not-a-uuid"}),{code:"ELEVENLABS_OUTPUT_CHECKPOINT_INVALID"});
});
