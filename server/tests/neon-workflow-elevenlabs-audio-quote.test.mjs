import test from "node:test";
import assert from "node:assert/strict";
import {createNeonWorkflowVideoQuoteConfiguration} from "../neon-workflow-video-quote-configuration.mjs";
import {createNeonWorkflowProviderCostEstimator} from "../neon-workflow-provider-cost-estimator.mjs";

const cards=[
 {provider:"elevenlabs",model:"eleven_multilingual_v2",currency:"USD",version:"test-tts",billingUnit:"character_block",sourceType:"admin_verified",verificationStatus:"admin_attested",sourceReference:"ElevenLabs API pricing reviewed",sourceUrl:"https://elevenlabs.io/pricing/api",sourceCheckedAt:"2026-12-07T00:00:00.000Z",sourceFingerprint:"a".repeat(64),effectiveFrom:"2026-01-01T00:00:00.000Z",pricingDimensions:{characterBlockMinor:8}},
 {provider:"elevenlabs",model:"eleven_text_to_sound_v2",currency:"USD",version:"test-sfx-v2-legacy",billingUnit:"minute",sourceType:"admin_verified",verificationStatus:"admin_attested",sourceReference:"fixture-only legacy SFX v2 card",sourceUrl:"https://elevenlabs.io/pricing/api",sourceCheckedAt:"2026-12-07T00:00:00.000Z",sourceFingerprint:"b".repeat(64),effectiveFrom:"2026-01-01T00:00:00.000Z",pricingDimensions:{audioMinuteMinor:12}},
 {provider:"elevenlabs",model:"eleven_text_to_sound_v3",currency:"USD",version:"test-sfx-v3",billingUnit:"minute",sourceType:"admin_verified",verificationStatus:"admin_attested",sourceReference:"fixture-only SFX v3 card; production requires separate administrator verification",sourceUrl:"https://elevenlabs.io/pricing/api",sourceCheckedAt:"2026-12-07T00:00:00.000Z",sourceFingerprint:"d".repeat(64),effectiveFrom:"2026-01-01T00:00:00.000Z",pricingDimensions:{audioMinuteMinor:15}},
 {provider:"elevenlabs",model:"dubbing_v2",currency:"USD",version:"test-dubbing",billingUnit:"minute",sourceType:"admin_verified",verificationStatus:"admin_attested",sourceReference:"ElevenLabs API pricing reviewed",sourceUrl:"https://elevenlabs.io/pricing/api",sourceCheckedAt:"2026-12-07T00:00:00.000Z",sourceFingerprint:"c".repeat(64),effectiveFrom:"2026-01-01T00:00:00.000Z",pricingDimensions:{audioMinuteMinor:220}}
];
const quoteConfig=createNeonWorkflowVideoQuoteConfiguration({env:{NEON_WORKFLOW_PROVIDER_RATE_CARDS_JSON:JSON.stringify(cards)}});
const context=node=>({node,nodeId:node.id,runId:"run-1",projectId:"project-1",snapshot:{nodes:[node],edges:[]}});

test("ElevenLabs speech quote is bound to the exact text, voice, model and character count",async()=>{
 const node={id:"speech-1",kind:"audio.speech.generate",config:{text:"A".repeat(1500),voiceId:"approved_voice_1",modelId:"eleven_multilingual_v2",outputFormat:"mp3_44100_128"}};
 const described=await quoteConfig.describeNode(context(node));
 assert.equal(described.provider,"elevenlabs");
 assert.equal(described.model,"eleven_multilingual_v2");
 assert.equal(described.usage.characterCount,1500);
 assert.equal(described.request.voiceId,"approved_voice_1");
 const estimate=await createNeonWorkflowProviderCostEstimator({describeNode:quoteConfig.describeNode,resolveRateCard:quoteConfig.resolveRateCard,now:()=>new Date("2026-12-07T12:00:00.000Z")})(context(node));
 assert.equal(estimate.estimatedAmount,"0.120000");
});

test("ElevenLabs sound-effect quote requires explicit duration and prices per minute",async()=>{
 const node={id:"sfx-1",kind:"audio.sound_effect.generate",config:{prompt:"Rain on a metal roof",durationSeconds:30,promptInfluence:0.3,modelId:"eleven_text_to_sound_v3"}};
 const described=await quoteConfig.describeNode(context(node));
 assert.equal(described.model,"eleven_text_to_sound_v3");
 assert.equal(described.request.loop,false);
 assert.equal(described.request.outputFormat,"mp3_44100_128");
 assert.equal(described.usage.audioMinutes,0.5);
 const looping=await quoteConfig.describeNode(context({...node,config:{...node.config,loop:true}}));
 assert.equal(looping.request.loop,true);
 const compact=await quoteConfig.describeNode(context({...node,config:{...node.config,outputFormat:"mp3_22050_32"}}));
 assert.equal(compact.request.outputFormat,"mp3_22050_32");
 await assert.rejects(()=>quoteConfig.describeNode(context({...node,config:{...node.config,outputFormat:"wav_44100"}})),error=>error.code==="WORKFLOW_ELEVENLABS_SOUND_QUOTE_INVALID");
 const fractional=await quoteConfig.describeNode(context({...node,config:{...node.config,durationSeconds:4.1}}));
 assert.equal(fractional.usage.audioMinutes,0.068333);
 const estimate=await createNeonWorkflowProviderCostEstimator({describeNode:quoteConfig.describeNode,resolveRateCard:quoteConfig.resolveRateCard,now:()=>new Date("2026-12-07T12:00:00.000Z")})(context(node));
 assert.equal(estimate.estimatedAmount,"0.080000");
 await assert.rejects(()=>quoteConfig.describeNode(context({...node,config:{...node.config,durationSeconds:undefined}})),error=>error.code==="WORKFLOW_ELEVENLABS_SOUND_QUOTE_INVALID");
});

test("saved SFX v2 nodes remain bound to their exact legacy rate card",async()=>{
 const node={id:"sfx-legacy",kind:"audio.sound_effect.generate",config:{prompt:"Legacy effect",durationSeconds:10,promptInfluence:0.3,modelId:"eleven_text_to_sound_v2"}};
 const described=await quoteConfig.describeNode(context(node));
 assert.equal(described.model,"eleven_text_to_sound_v2");
 const estimate=await createNeonWorkflowProviderCostEstimator({describeNode:quoteConfig.describeNode,resolveRateCard:quoteConfig.resolveRateCard,now:()=>new Date("2026-12-07T12:00:00.000Z")})(context(node));
 assert.equal(estimate.estimatedAmount,"0.020000");
});

test("legacy SFX v2 quote is blocked on and after the provider retirement date",async()=>{
 const retired=createNeonWorkflowVideoQuoteConfiguration({
  env:{NEON_WORKFLOW_PROVIDER_RATE_CARDS_JSON:JSON.stringify(cards)},
  now:()=>new Date("2027-03-01T00:00:00.000Z")
 });
 const node={id:"sfx-v2-retired",kind:"audio.sound_effect.generate",config:{prompt:"Legacy effect",durationSeconds:5,modelId:"eleven_text_to_sound_v2"}};
 await assert.rejects(()=>retired.describeNode(context(node)),error=>error.code==="WORKFLOW_ELEVENLABS_SOUND_MODEL_RETIRED");
});

test("SFX v3 refuses approval pricing when only the legacy v2 rate card is configured",async()=>{
 const legacyOnly=createNeonWorkflowVideoQuoteConfiguration({env:{NEON_WORKFLOW_PROVIDER_RATE_CARDS_JSON:JSON.stringify(cards.filter(card=>card.model!=="eleven_text_to_sound_v3"))}});
 const node={id:"sfx-v3-no-card",kind:"audio.sound_effect.generate",config:{prompt:"Rain",durationSeconds:5,modelId:"eleven_text_to_sound_v3"}};
 const estimate=createNeonWorkflowProviderCostEstimator({describeNode:legacyOnly.describeNode,resolveRateCard:legacyOnly.resolveRateCard,now:()=>new Date("2026-12-07T12:00:00.000Z")});
 await assert.rejects(()=>estimate(context(node)),error=>error.code==="WORKFLOW_RATE_CARD_NOT_FOUND");
});

test("ElevenLabs dubbing quote binds the source, target locale and source-minute usage",async()=>{
 const node={id:"dub-1",kind:"audio.dubbing.create",config:{sourceAssetId:"asset-1",targetLanguage:"sw",sourceLanguage:"en",sourceDurationSeconds:90,modelId:"dubbing_v2"}};
 const described=await quoteConfig.describeNode(context(node));
 assert.equal(described.request.sourceAssetId,"asset-1");
 assert.equal(described.request.targetLanguage,"sw");
 assert.equal(described.request.operation,"dubbing");
 assert.equal(described.usage.audioMinutes,1.5);
 const estimate=await createNeonWorkflowProviderCostEstimator({describeNode:quoteConfig.describeNode,resolveRateCard:quoteConfig.resolveRateCard,now:()=>new Date("2026-12-07T12:00:00.000Z")})(context(node));
 assert.equal(estimate.estimatedAmount,"3.300000");
 await assert.rejects(()=>quoteConfig.describeNode(context({...node,config:{...node.config,targetLanguage:"not a locale"}})),error=>error.code==="WORKFLOW_ELEVENLABS_DUBBING_QUOTE_INVALID");
});


test("ElevenLabs dubbing quote resolves a connected private source asset deterministically",async()=>{
 const upload={id:"upload-1",kind:"upload",config:{assetId:"asset-connected"},outputs:[{id:"asset"}]};
 const node={id:"dub-connected",kind:"audio.dubbing.create",inputs:[{id:"sourceAssetId"}],config:{targetLanguage:"fr-FR",sourceDurationSeconds:30,modelId:"dubbing_v2"}};
 const snapshot={nodes:[upload,node],edges:[{sourceNodeId:"upload-1",sourcePortId:"asset",targetNodeId:"dub-connected",targetPortId:"sourceAssetId"}]};
 const described=await quoteConfig.describeNode({node,nodeId:node.id,runId:"run-1",projectId:"project-1",snapshot});
 assert.equal(described.request.sourceAssetId,"asset-connected");
});

test("additional dubbing language quote reserves against the verified full source duration",async()=>{
 const node={id:"dub-add-fr",kind:"audio.dubbing.add_language",config:{sourceAssetId:"asset-1",providerProjectId:"proj_1234567890",
  providerLanguageId:"lang_1234567890",targetLanguage:"fr",sourceDurationSeconds:60,modelId:"dubbing_v2"}};
 const described=await quoteConfig.describeNode(context(node));
 assert.equal(described.provider,"elevenlabs");assert.equal(described.model,"dubbing_v2");
 assert.equal(described.request.operation,"dubbing.language.create");
 assert.equal(described.request.targetLanguage,"fr");
 assert.equal("providerProjectId" in described.request,false);assert.equal(described.usage.audioMinutes,1);
 const estimate=await createNeonWorkflowProviderCostEstimator({describeNode:quoteConfig.describeNode,resolveRateCard:quoteConfig.resolveRateCard,now:()=>new Date("2026-12-07T12:00:00.000Z")})(context(node));
 assert.equal(estimate.estimatedAmount,"2.200000");
});

test("dubbing regeneration quote reserves against the full source duration before provider reports edited-region seconds",async()=>{
 const node={id:"dub-regen-fr",kind:"audio.dubbing.regenerate_language",config:{sourceAssetId:"asset-1",providerProjectId:"proj_1234567890",
  providerLanguageId:"lang_1234567890",sourceDurationSeconds:60,modelId:"dubbing_v2"}};
 const described=await quoteConfig.describeNode(context(node));
 assert.equal(described.request.operation,"dubbing.language.regenerate");
 assert.equal(described.request.sourceAssetId,"asset-1");
 assert.equal(described.usage.audioMinutes,1);
 const estimate=await createNeonWorkflowProviderCostEstimator({describeNode:quoteConfig.describeNode,resolveRateCard:quoteConfig.resolveRateCard,now:()=>new Date("2026-12-07T12:00:00.000Z")})(context(node));
 assert.equal(estimate.estimatedAmount,"2.200000");
});

test("dubbing regeneration quote fails closed without exact project, language and source duration",async()=>{
 const node={id:"dub-regen-invalid",kind:"audio.dubbing.regenerate_language",config:{providerProjectId:"proj_1234567890",providerLanguageId:"lang_1234567890"}};
 await assert.rejects(()=>quoteConfig.describeNode(context(node)),error=>error.code==="WORKFLOW_ELEVENLABS_DUBBING_LANGUAGE_QUOTE_INVALID");
});

test("dubbing follow-on quote resolves private source metadata while deferring dynamic provider IDs to execution",async()=>{
 const upload={id:"source-upload",kind:"upload",config:{assetId:"asset-1",metadata:{durationSeconds:45}},
  outputs:[{id:"asset"},{id:"sourceVideoDurationSeconds"}]};
 const create={id:"create-project",kind:"audio.dubbing.create",config:{},outputs:[{id:"providerProjectId"},{id:"languageId"}]};
 const approval={id:"approval",kind:"approval",config:{approved:true},outputs:[{id:"approved"}]};
 const node={id:"add-fr",kind:"audio.dubbing.add_language",config:{targetLanguage:"fr",modelId:"dubbing_v2"},
  inputs:[{id:"providerProjectId"},{id:"providerLanguageId"},{id:"sourceAssetId"},{id:"sourceDurationSeconds"},{id:"approval"}]};
 const snapshot={nodes:[upload,create,approval,node],edges:[
  {id:"project",sourceNodeId:create.id,sourcePortId:"providerProjectId",targetNodeId:node.id,targetPortId:"providerProjectId"},
  {id:"language",sourceNodeId:create.id,sourcePortId:"languageId",targetNodeId:node.id,targetPortId:"providerLanguageId"},
  {id:"asset",sourceNodeId:upload.id,sourcePortId:"asset",targetNodeId:node.id,targetPortId:"sourceAssetId"},
  {id:"duration",sourceNodeId:upload.id,sourcePortId:"sourceVideoDurationSeconds",targetNodeId:node.id,targetPortId:"sourceDurationSeconds"},
  {id:"approval",sourceNodeId:approval.id,sourcePortId:"approved",targetNodeId:node.id,targetPortId:"approval"}
 ]};
 const described=await quoteConfig.describeNode({node,nodeId:node.id,runId:"run-1",projectId:"project-1",snapshot});
 assert.equal(described.request.sourceAssetId,"asset-1");assert.equal(described.request.targetLanguage,"fr");
 assert.equal(described.usage.audioMinutes,0.75);
});

test("regeneration quote resolves only the private upload cost drivers and ignores dynamic task IDs",async()=>{
 const upload={id:"source-upload",kind:"upload",config:{assetId:"asset-1",metadata:{durationSeconds:90}},
  outputs:[{id:"asset"},{id:"sourceVideoDurationSeconds"}]};
 const edited={id:"edit",kind:"audio.dubbing.update_translation",config:{},outputs:[{id:"providerProjectId"},{id:"providerLanguageId"}]};
 const approval={id:"approval",kind:"approval",config:{},outputs:[{id:"approved"}]};
 const node={id:"regen",kind:"audio.dubbing.regenerate_language",config:{modelId:"dubbing_v2"},
  inputs:[{id:"providerProjectId"},{id:"providerLanguageId"},{id:"sourceAssetId"},{id:"sourceDurationSeconds"},{id:"approval"}]};
 const snapshot={nodes:[upload,edited,approval,node],edges:[
  {id:"project",sourceNodeId:edited.id,sourcePortId:"providerProjectId",targetNodeId:node.id,targetPortId:"providerProjectId"},
  {id:"language",sourceNodeId:edited.id,sourcePortId:"providerLanguageId",targetNodeId:node.id,targetPortId:"providerLanguageId"},
  {id:"asset",sourceNodeId:upload.id,sourcePortId:"asset",targetNodeId:node.id,targetPortId:"sourceAssetId"},
  {id:"duration",sourceNodeId:upload.id,sourcePortId:"sourceVideoDurationSeconds",targetNodeId:node.id,targetPortId:"sourceDurationSeconds"},
  {id:"approval",sourceNodeId:approval.id,sourcePortId:"approved",targetNodeId:node.id,targetPortId:"approval"}
 ]};
 const described=await quoteConfig.describeNode({node,nodeId:node.id,runId:"run-2",projectId:"project-1",snapshot});
 assert.equal(described.request.operation,"dubbing.language.regenerate");
 assert.equal(described.request.sourceAssetId,"asset-1");assert.equal(described.request.sourceDurationSeconds,90);
 assert.equal(described.usage.audioMinutes,1.5);
});
