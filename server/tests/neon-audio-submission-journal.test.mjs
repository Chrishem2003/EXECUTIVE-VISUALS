import test from "node:test";
import assert from "node:assert/strict";
import { createNeonBatch178Repositories } from "../neon-batch178-repositories.mjs";

const OWNER="123e4567-e89b-42d3-a456-426614174000",PROJECT="123e4567-e89b-42d3-a456-426614174001";
const HASH="a".repeat(64),QUOTE="quote-001",RESERVATION="reservation-001",ASSET="123e4567-e89b-42d3-a456-426614174002";
const POLICY={provider:"elevenlabs",model:"eleven_multilingual_v2",operation:"speech.generate",operatingCostUsd:0,paymentFeeRate:0.03,paymentFeeFixedUsd:0,targetGrossMargin:0.6,minimumMarkup:0.2,creditsPerUsd:1000};
function row(overrides={}){return{id:"123e4567-e89b-42d3-a456-426614174003",owner_id:OWNER,project_scope_id:PROJECT,provider:"elevenlabs",operation:"speech.generate",request_hash:HASH,source_asset_id:null,target_language:null,source_language:null,source_audio_seconds:null,quote_id:QUOTE,reservation_id:RESERVATION,rate_card_version:"2026-12",provider_cost_ceiling_usd:"0.420000",commercial_policy_snapshot:POLICY,state:"submitting",provider_project_id:null,provider_language_id:null,output_asset_id:null,error_code:null,created_at:"2026-12-06T12:00:00.000Z",updated_at:"2026-12-06T12:00:00.000Z",...overrides};}
function fakePool(handler){const calls=[];return{calls,async query(sql,params){calls.push({sql,params});return handler(sql,params,calls.length);}};}

test("audio pre-submission journal stores project, quote, reservation and provider cost ceiling",async()=>{
 const pool=fakePool(()=>({rows:[{id:row().id,state:"submitting"}],rowCount:1}));
 const repositories=createNeonBatch178Repositories({pool});
 const result=await repositories.audio.recordAudioSubmission({ownerId:OWNER,projectScopeId:PROJECT,provider:"elevenlabs",operation:"speech.generate",requestHash:HASH,quoteId:QUOTE,reservationId:RESERVATION,rateCardVersion:"2026-12",providerCostCeilingUsd:0.42,commercialPolicySnapshot:POLICY});
 assert.equal(result.created,true);assert.equal(result.state,"submitting");
 assert.match(pool.calls[0].sql,/provider_cost_ceiling_usd/);
 assert.equal(pool.calls[0].params[9],0.42);
});

test("duplicate audio request does not create a second provider submission",async()=>{
 const pool=fakePool((sql)=>sql.startsWith("SELECT * FROM executive_visuals.provider_audio_submissions")
  ?{rows:[row({operation:"sound_effect.generate",provider_cost_ceiling_usd:"0.500000",commercial_policy_snapshot:{...POLICY,model:"eleven_text_to_sound_v3",operation:"sound_effect.generate"}})],rowCount:1}
  :{rows:[],rowCount:0});
 const repositories=createNeonBatch178Repositories({pool});
 const result=await repositories.audio.recordAudioSubmission({ownerId:OWNER,projectScopeId:PROJECT,provider:"elevenlabs",operation:"sound_effect.generate",requestHash:HASH,quoteId:QUOTE,reservationId:RESERVATION,rateCardVersion:"2026-12",providerCostCeilingUsd:0.5,commercialPolicySnapshot:{...POLICY,model:"eleven_text_to_sound_v3",operation:"sound_effect.generate"}});
 assert.equal(result.created,false);assert.equal(result.state,"existing");
});

test("audio submission state updates are owner scoped and map the provider cost ceiling",async()=>{
 const pool=fakePool(()=>({rows:[row({state:"completed",output_asset_id:ASSET})],rowCount:1}));
 const repositories=createNeonBatch178Repositories({pool});
 const result=await repositories.audio.markAudioSubmission({ownerId:OWNER,requestHash:HASH,state:"completed",assetId:ASSET});
 assert.equal(result.state,"completed");assert.equal(result.outputAssetId,ASSET);assert.equal(result.providerCostCeilingUsd,0.42);
 assert.match(pool.calls[0].sql,/owner_id=\$4/);assert.match(pool.calls[0].sql,/request_hash=\$5/);
});

test("dubbing journal persists its provider cost ceiling for completion settlement",async()=>{
 const pool=fakePool(()=>({rows:[{id:row().id,state:"submitting"}],rowCount:1}));
 const repositories=createNeonBatch178Repositories({pool});
 const result=await repositories.audio.recordDubbingSubmission({ownerId:OWNER,projectScopeId:PROJECT,provider:"elevenlabs",operation:"dubbing.create",requestHash:HASH,sourceAssetId:ASSET,targetLanguage:"fr",sourceAudioSeconds:30,quoteId:QUOTE,reservationId:RESERVATION,rateCardVersion:"2026-12",providerCostCeilingUsd:0.9,commercialPolicySnapshot:{...POLICY,model:"dubbing_v2",operation:"dubbing.create"}});
 assert.equal(result.created,true);assert.match(pool.calls[0].sql,/provider_cost_ceiling_usd/);assert.equal(pool.calls[0].params[13],0.9);
});

test("audio journal rejects invalid project scope, operation or missing cost ceiling",async()=>{
 const pool=fakePool(()=>({rows:[],rowCount:0}));
 const repositories=createNeonBatch178Repositories({pool});
 await assert.rejects(()=>repositories.audio.recordAudioSubmission({ownerId:OWNER,projectScopeId:"bad",provider:"elevenlabs",operation:"speech.generate",requestHash:HASH,quoteId:QUOTE,reservationId:RESERVATION,rateCardVersion:"2026-12",providerCostCeilingUsd:0.42}));
 await assert.rejects(()=>repositories.audio.recordAudioSubmission({ownerId:OWNER,projectScopeId:PROJECT,provider:"other",operation:"speech.generate",requestHash:HASH,quoteId:QUOTE,reservationId:RESERVATION,rateCardVersion:"2026-12",providerCostCeilingUsd:0.42}));
 await assert.rejects(()=>repositories.audio.recordAudioSubmission({ownerId:OWNER,projectScopeId:PROJECT,provider:"elevenlabs",operation:"speech.generate",requestHash:HASH,quoteId:QUOTE,reservationId:RESERVATION,rateCardVersion:"2026-12",providerCostCeilingUsd:0}));
 assert.equal(pool.calls.length,0);
});
