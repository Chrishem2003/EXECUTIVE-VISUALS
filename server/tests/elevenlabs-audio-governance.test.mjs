import test from "node:test";
import assert from "node:assert/strict";
import { createElevenLabsAudioGovernance } from "../elevenlabs-audio-governance.mjs";

const OWNER="123e4567-e89b-42d3-a456-426614174000",PROJECT="123e4567-e89b-42d3-a456-426614174001";
const POLICY={targetGrossMargin:0.6,minimumMarkup:0.25,creditsPerUsd:1000,operatingCostUsd:0,paymentFeeRate:0.03,paymentFeeFixedUsd:0};
const card=(model,operation,unit,amountPerUnit)=>({provider:"elevenlabs",model,operation,unit,amountPerUnit,currency:"USD",sourceUrl:"https://elevenlabs.io/pricing",version:"elevenlabs-rate-2026-12",observedAt:"2026-12-01T00:00:00.000Z",expiresAt:"2027-01-01T00:00:00.000Z",marginFloor:0.1});
const CARDS=[
 card("eleven_multilingual_v2","speech.generate","characters",0.00003),
 card("eleven_text_to_sound_v3","sound_effect.generate","seconds",0.03),
 card("dubbing_v2","dubbing.create","seconds",0.002)
];
function fixture({authorized=true}={}){
 const calls={reserve:[],settle:[],release:[],authorize:[]};
 const customerCreditLedger={
  async reserveAudio(input){calls.reserve.push(input);return{reservationId:"123e4567-e89b-42d3-a456-426614174002",balance:1000,replayed:false};},
  async settleAudio(input){calls.settle.push(input);return{balance:900,adjustment:10,replayed:false,state:"settled"};},
  async releaseAudio(input){calls.release.push(input);return{balance:1000,adjustment:100,replayed:false,state:"released"};}
 };
 const governance=createElevenLabsAudioGovernance({customerCreditLedger,pricingRecords:CARDS,commercialPolicy:POLICY,
  authorizeProject:async input=>{calls.authorize.push(input);return authorized;},now:()=>new Date("2026-12-06T12:00:00.000Z")});
 return{governance,calls};
}

test("speech authorization creates a deterministic exact quote and reserves customer credits plus provider cost ceiling",async()=>{
 const {governance,calls}=fixture();
 const args={provider:"elevenlabs",operation:"speech.generate",requestHash:"a".repeat(64),
  input:{ownerId:OWNER,projectId:PROJECT,text:"x".repeat(1000),modelId:"eleven_multilingual_v2"},
  rateCard:CARDS[0]};
 const first=await governance.authorizeAndReserve(args),second=await governance.authorizeAndReserve(args);
 assert.equal(first.approved,true);assert.equal(first.customerCreditsReserved,true);assert.equal(first.providerBudgetReserved,true);
 assert.equal(first.operation,"speech.generate");assert.equal(first.providerCostCeilingUsd,0.03);
 assert.equal(first.quoteId,second.quoteId);assert.equal(calls.reserve[0].idempotencyKey,calls.reserve[1].idempotencyKey);
 assert.deepEqual(calls.reserve[0].evidence,calls.reserve[1].evidence);
 assert.ok(Number.isSafeInteger(first.estimatedCustomerCredits)&&first.estimatedCustomerCredits>0);
 assert.equal(first.commercialPolicySnapshot.model,"eleven_multilingual_v2");
});

test("sound-effect and dubbing estimates use their exact operation units and model rate cards",async()=>{
 const {governance,calls}=fixture();
 const sfx=await governance.authorizeAndReserve({provider:"elevenlabs",operation:"sound_effect.generate",requestHash:"b".repeat(64),
  input:{ownerId:OWNER,projectId:PROJECT,prompt:"Soft whoosh",durationSeconds:4,modelId:"eleven_text_to_sound_v3"},rateCard:CARDS[1]});
 const dub=await governance.authorizeAndReserve({provider:"elevenlabs",operation:"dubbing.create",requestHash:"c".repeat(64),
  input:{ownerId:OWNER,projectId:PROJECT,sourceAudioSeconds:30},rateCard:CARDS[2]});
 assert.equal(sfx.providerCostCeilingUsd,0.12);assert.equal(dub.providerCostCeilingUsd,0.06);
 assert.equal(calls.reserve[0].operation,"sound_effect.generate");assert.equal(calls.reserve[1].operation,"dubbing.create");
});

test("actual speech usage settles credits using the persisted policy and exact rate-card version",async()=>{
 const {governance,calls}=fixture();
 const reservation=await governance.authorizeAndReserve({provider:"elevenlabs",operation:"speech.generate",requestHash:"d".repeat(64),
  input:{ownerId:OWNER,projectId:PROJECT,text:"x".repeat(1000),modelId:"eleven_multilingual_v2"},rateCard:CARDS[0]});
 const settled=await governance.settleActualCost({reservationId:reservation.reservationId,provider:"elevenlabs",operation:"speech.generate",
  usage:{inputCharacters:1000},rateCard:CARDS[0],providerCostCeilingUsd:reservation.providerCostCeilingUsd,
  commercialPolicySnapshot:reservation.commercialPolicySnapshot,pricingVersionSnapshot:reservation.rateCardVersion,requestHash:"d".repeat(64)});
 assert.equal(settled.settled,true);assert.equal(settled.customerCreditsSettled,true);assert.equal(settled.providerBudgetSettled,true);
 assert.equal(calls.settle.length,1);assert.equal(calls.settle[0].evidence.provider,"elevenlabs");
 assert.equal(calls.settle[0].evidence.evidenceType,"provider_usage_reconciliation");
});

test("actual provider cost above the approved ceiling fails before wallet settlement",async()=>{
 const {governance,calls}=fixture();
 const reservation=await governance.authorizeAndReserve({provider:"elevenlabs",operation:"speech.generate",requestHash:"e".repeat(64),
  input:{ownerId:OWNER,projectId:PROJECT,text:"x".repeat(1000),modelId:"eleven_multilingual_v2"},rateCard:CARDS[0]});
 await assert.rejects(()=>governance.settleActualCost({reservationId:reservation.reservationId,provider:"elevenlabs",operation:"speech.generate",
  usage:{inputCharacters:2000},rateCard:CARDS[0],providerCostCeilingUsd:reservation.providerCostCeilingUsd,
  commercialPolicySnapshot:reservation.commercialPolicySnapshot,pricingVersionSnapshot:reservation.rateCardVersion,requestHash:"e".repeat(64)}),
  e=>e.code==="BILLING_AUDIO_PROVIDER_COST_EXCEEDS_RESERVED_CEILING");
 assert.equal(calls.settle.length,0);
});

test("project authorization and commercial policy are fail-closed before credit reservation",async()=>{
 const denied=fixture({authorized:false});
 await assert.rejects(()=>denied.governance.authorizeAndReserve({provider:"elevenlabs",operation:"speech.generate",requestHash:"f".repeat(64),
  input:{ownerId:OWNER,projectId:PROJECT,text:"Hello",modelId:"eleven_multilingual_v2"},rateCard:CARDS[0]}),e=>e.code==="PROJECT_PERMISSION_DENIED");
 assert.equal(denied.calls.reserve.length,0);
 const noPolicy=createElevenLabsAudioGovernance({customerCreditLedger:{reserveAudio:async()=>{throw new Error("must not reserve");},settleAudio:async()=>{},releaseAudio:async()=>{}},
  pricingRecords:CARDS,authorizeProject:async()=>true});
 await assert.rejects(()=>noPolicy.authorizeAndReserve({provider:"elevenlabs",operation:"speech.generate",requestHash:"1".repeat(64),
  input:{ownerId:OWNER,projectId:PROJECT,text:"Hello",modelId:"eleven_multilingual_v2"},rateCard:CARDS[0]}),e=>e.code==="PROVIDER_PROFIT_POLICY_INVALID");
});
