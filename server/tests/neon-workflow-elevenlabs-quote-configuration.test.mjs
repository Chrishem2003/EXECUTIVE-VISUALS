import test from "node:test";
import assert from "node:assert/strict";
import {createNeonWorkflowElevenLabsQuoteConfiguration} from "../neon-workflow-elevenlabs-quote-configuration.mjs";

const card=(model,billingUnit,pricingDimensions)=>({provider:"elevenlabs",model,currency:"USD",rateCardVersion:"audio-v1",billingUnit,sourceType:"admin_verified",verificationStatus:"admin_attested",sourceReference:"approved-audio-rate-card",sourceFingerprint:"a".repeat(64),sourceCheckedAt:"2026-12-07T00:00:00.000Z",effectiveFrom:"2026-12-01T00:00:00.000Z",effectiveTo:null,pricingDimensions});
const env={NEON_WORKFLOW_PROVIDER_RATE_CARDS_JSON:JSON.stringify([
 card("eleven_multilingual_v2","character_block",{characterBlockMinor:20}),
 card("eleven_text_to_sound_v2","second",{soundEffectSecondMinor:4}),
 card("dubbing_v2","minute",{dubbingMinuteMinor:25})
])};

test("describes speech generation using exact Unicode character blocks",async()=>{
 const config=createNeonWorkflowElevenLabsQuoteConfiguration({env});
 const quote=await config.describeNode({node:{id:"speech-1",kind:"audio.speech.generate",config:{text:"Hello 🌍",voiceId:"voice-123"}},nodeId:"speech-1",runId:"run-1",projectId:"22222222-2222-4222-8222-222222222222",snapshot:{nodes:[],edges:[]}});
 assert.equal(quote.provider,"elevenlabs");assert.equal(quote.model,"eleven_multilingual_v2");
 assert.equal(quote.usage.characterBlocks,1);assert.equal(quote.request.text,"Hello 🌍");
});

test("describes bounded sound-effect duration and prompt",async()=>{
 const config=createNeonWorkflowElevenLabsQuoteConfiguration({env});
 const quote=await config.describeNode({node:{id:"sfx-1",kind:"audio.sound_effect.generate",config:{prompt:"Thunder",durationSeconds:4}},nodeId:"sfx-1",runId:"run-1",projectId:"22222222-2222-4222-8222-222222222222",snapshot:{nodes:[],edges:[]}});
 assert.equal(quote.model,"eleven_text_to_sound_v2");assert.deepEqual(quote.usage,{soundEffectSeconds:4});
});

test("quotes dubbing by conservative whole-minute source duration",async()=>{
 const config=createNeonWorkflowElevenLabsQuoteConfiguration({env});
 const quote=await config.describeNode({node:{id:"dub-1",kind:"audio.dubbing.create",config:{sourceAssetId:"66666666-6666-4666-8666-666666666666",targetLanguage:"es",sourceDurationSeconds:61}},nodeId:"dub-1",runId:"run-1",projectId:"22222222-2222-4222-8222-222222222222",snapshot:{nodes:[],edges:[]}});
 assert.equal(quote.model,"dubbing_v2");assert.deepEqual(quote.usage,{dubbingMinutes:2});
 assert.equal(quote.request.sourceDurationSeconds,61);
});

test("resolves connected text and source assets only from immutable graph outputs",async()=>{
 const config=createNeonWorkflowElevenLabsQuoteConfiguration({env});
 const snapshot={nodes:[
  {id:"text-1",kind:"text",config:{text:"Narration"},outputs:[{id:"text"}]},
  {id:"upload-1",kind:"upload",config:{assetId:"66666666-6666-4666-8666-666666666666"},outputs:[{id:"asset"}]}
 ],edges:[
  {sourceNodeId:"text-1",sourcePortId:"text",targetNodeId:"speech-1",targetPortId:"text"},
  {sourceNodeId:"upload-1",sourcePortId:"asset",targetNodeId:"dub-1",targetPortId:"sourceAssetId"}
 ]};
 const speech=await config.describeNode({node:{id:"speech-1",kind:"audio.speech.generate",config:{voiceId:"voice-123"}},nodeId:"speech-1",runId:"run-1",projectId:"22222222-2222-4222-8222-222222222222",snapshot});
 const dubbing=await config.describeNode({node:{id:"dub-1",kind:"audio.dubbing.create",config:{targetLanguage:"es",sourceDurationSeconds:90}},nodeId:"dub-1",runId:"run-1",projectId:"22222222-2222-4222-8222-222222222222",snapshot});
 assert.equal(speech.request.text,"Narration");assert.equal(dubbing.request.sourceAssetId,"66666666-6666-4666-8666-666666666666");
});

test("blocks unbounded source duration and dynamic connected text",async()=>{
 const config=createNeonWorkflowElevenLabsQuoteConfiguration({env});
 await assert.rejects(()=>config.describeNode({node:{id:"dub-1",kind:"audio.dubbing.create",config:{sourceAssetId:"66666666-6666-4666-8666-666666666666",targetLanguage:"es"}},nodeId:"dub-1",runId:"run-1",projectId:"22222222-2222-4222-8222-222222222222",snapshot:{nodes:[],edges:[]}}),e=>e.code==="WORKFLOW_AUDIO_QUOTE_SOURCE_DURATION_REQUIRED");
 const snapshot={nodes:[{id:"dynamic",kind:"image.generate",config:{},outputs:[{id:"asset"}]}],edges:[{sourceNodeId:"dynamic",sourcePortId:"asset",targetNodeId:"speech",targetPortId:"text"}]};
 await assert.rejects(()=>config.describeNode({node:{id:"speech",kind:"audio.speech.generate",config:{voiceId:"voice-123"}},nodeId:"speech",runId:"run-1",projectId:"22222222-2222-4222-8222-222222222222",snapshot}),e=>e.code==="WORKFLOW_AUDIO_QUOTE_INPUT_UNRESOLVED");
});
