import test from "node:test";
import assert from "node:assert/strict";
import {createNeonWorkflowVideoQuoteConfiguration} from "../neon-workflow-video-quote-configuration.mjs";
import {createNeonWorkflowProviderCostEstimator} from "../neon-workflow-provider-cost-estimator.mjs";
import {createNeonWorkflowImageRequestHash} from "../neon-workflow-image-node-adapter.mjs";

const card={provider:"runway",model:"model-router",currency:"USD",rateCardVersion:"router-max-v1",
 billingUnit:"mixed",sourceType:"admin_verified",verificationStatus:"admin_attested",
 sourceReference:"internal-approved-runway-router-rate-card",sourceUrl:"https://docs.dev.runwayml.com/guides/pricing/",
 sourceCheckedAt:"2026-12-07T00:00:00.000Z",sourceFingerprint:"a".repeat(64),
 effectiveFrom:"2026-12-01T00:00:00.000Z",effectiveTo:null,
 pricingDimensions:{videoSecondMinor:250}};

test("does not configure a workflow provider quote service without an explicit rate card",()=>{
 assert.equal(createNeonWorkflowVideoQuoteConfiguration({env:{}}),null);
});

test("builds a quote from immutable connected prompt nodes and resolves the exact model rate card",async()=>{
 const config=createNeonWorkflowVideoQuoteConfiguration({env:{NEON_WORKFLOW_PROVIDER_RATE_CARDS_JSON:JSON.stringify([card])}});
 assert.equal(config.cardCount,1);
 const node={id:"video-1",kind:"video.generate",config:{provider:"runway",model:"model-router",durationSeconds:5},
  inputs:[{id:"prompt",type:"text"}],outputs:[{id:"video",type:"asset"}]};
 const snapshot={nodes:[
  {id:"prompt-1",kind:"prompt",config:{prompt:"A cinematic sunrise"},outputs:[{id:"text",type:"text"}]},
  node
 ],edges:[{sourceNodeId:"prompt-1",sourcePortId:"text",targetNodeId:"video-1",targetPortId:"prompt"}]};
 const described=await config.describeNode({node,nodeId:node.id,runId:"323e4567-e89b-42d3-a456-426614174000",
  projectId:"223e4567-e89b-42d3-a456-426614174000",snapshot});
 assert.equal(described.provider,"runway");
 assert.equal(described.model,"model-router");
 assert.equal(described.request.prompt,"A cinematic sunrise");
 assert.equal(described.usage.outputVideoSeconds,5);
 const estimator=createNeonWorkflowProviderCostEstimator({
  describeNode:config.describeNode,resolveRateCard:config.resolveRateCard,
  now:()=>new Date("2026-12-07T00:00:00.000Z")
 });
 const quote=await estimator({node,nodeId:node.id,runId:"323e4567-e89b-42d3-a456-426614174000",
  projectId:"223e4567-e89b-42d3-a456-426614174000",snapshot});
 assert.equal(quote.provider,"runway");
 assert.equal(quote.model,"model-router");
 assert.equal(quote.pricingEvidence.totalMinor,1250);
 assert.equal(quote.estimatedAmount,"12.500000");
 await assert.rejects(()=>config.describeNode({node,nodeId:node.id,runId:"323e4567-e89b-42d3-a456-426614174000",projectId:"223e4567-e89b-42d3-a456-426614174000"}),error=>error.code==="WORKFLOW_VIDEO_QUOTE_GRAPH_INVALID");
 const resolved=await config.resolveRateCard({provider:"runway",model:"model-router"});
 assert.equal(resolved.rateCardVersion,"router-max-v1");
 assert.equal(await config.resolveRateCard({provider:"runway",model:"gen4.5"}),null);
});

test("refuses to quote dynamic connected video inputs it cannot reconstruct",async()=>{
 const config=createNeonWorkflowVideoQuoteConfiguration({env:{NEON_WORKFLOW_PROVIDER_RATE_CARDS_JSON:JSON.stringify([card])}});
 const node={id:"video-2",kind:"video.generate",config:{provider:"runway",model:"model-router",durationSeconds:5},
  inputs:[{id:"prompt",type:"text"}],outputs:[{id:"video",type:"asset"}]};
 const snapshot={nodes:[
  {id:"transform-1",kind:"transform",config:{operation:"rewrite"},outputs:[{id:"text",type:"text"}]},
  node
 ],edges:[{sourceNodeId:"transform-1",sourcePortId:"text",targetNodeId:"video-2",targetPortId:"prompt"}]};
 await assert.rejects(()=>config.describeNode({node,nodeId:node.id,runId:"323e4567-e89b-42d3-a456-426614174000",
  projectId:"223e4567-e89b-42d3-a456-426614174000",snapshot}),
  error=>error.code==="WORKFLOW_VIDEO_QUOTE_INPUT_UNRESOLVED");
});

test("rejects malformed rate-card configuration instead of silently quoting unpriced nodes",()=>{
 assert.throws(()=>createNeonWorkflowVideoQuoteConfiguration({env:{NEON_WORKFLOW_PROVIDER_RATE_CARDS_JSON:"not-json"}}),
  error=>error.code==="WORKFLOW_RATE_CARD_CONFIG_INVALID");
});


test("refuses unrecognized connected inputs rather than silently underquoting them",async()=>{
 const config=createNeonWorkflowVideoQuoteConfiguration({env:{NEON_WORKFLOW_PROVIDER_RATE_CARDS_JSON:JSON.stringify([card])}});
 const node={id:"video-3",kind:"video.generate",config:{provider:"runway",model:"model-router",prompt:"A scene",durationSeconds:5},
  inputs:[{id:"style",type:"text"}],outputs:[{id:"video",type:"asset"}]};
 const snapshot={nodes:[{id:"style-1",kind:"prompt",config:{prompt:"cinematic"},outputs:[{id:"text",type:"text"}]},node],
  edges:[{sourceNodeId:"style-1",sourcePortId:"text",targetNodeId:"video-3",targetPortId:"style"}]};
 await assert.rejects(()=>config.describeNode({node,nodeId:node.id,runId:"323e4567-e89b-42d3-a456-426614174000",
  projectId:"223e4567-e89b-42d3-a456-426614174000",snapshot}),error=>error.code==="WORKFLOW_VIDEO_QUOTE_INPUT_UNRESOLVED");
});


test("describes image generation from immutable graph inputs with the same request hash used at execution",async()=>{
 const imageCard={...card,provider:"gemini",model:"gemini-3.1-flash-image",rateCardVersion:"gemini-image-v1",
  billingUnit:"image",pricingDimensions:{imageUnitMinor:4}};
 const config=createNeonWorkflowVideoQuoteConfiguration({env:{NEON_WORKFLOW_PROVIDER_RATE_CARDS_JSON:JSON.stringify([imageCard])}});
 const node={id:"image-1",kind:"image.generate",config:{provider:"gemini",model:"gemini-3.1-flash-image",prompt:"A cinematic sunrise"},
  inputs:[{id:"prompt",type:"text"}],outputs:[{id:"image",type:"asset"}]};
 const snapshot={nodes:[{id:"prompt-1",kind:"prompt",config:{prompt:"A cinematic sunrise"},outputs:[{id:"text",type:"text"}]},node],
  edges:[{sourceNodeId:"prompt-1",sourcePortId:"text",targetNodeId:"image-1",targetPortId:"prompt"}]};
 const described=await config.describeNode({node,nodeId:node.id,runId:"323e4567-e89b-42d3-a456-426614174000",
  projectId:"223e4567-e89b-42d3-a456-426614174000",snapshot});
 assert.equal(described.provider,"gemini");
 assert.equal(described.model,"gemini-3.1-flash-image");
 assert.equal(described.usage.imageCount,1);
 assert.deepEqual(described.request.values,{prompt:"A cinematic sunrise"});
 const quote=await createNeonWorkflowProviderCostEstimator({describeNode:config.describeNode,resolveRateCard:config.resolveRateCard,
  now:()=>new Date("2026-12-07T00:00:00.000Z")})({node,nodeId:node.id,runId:"323e4567-e89b-42d3-a456-426614174000",
  projectId:"223e4567-e89b-42d3-a456-426614174000",snapshot});
 assert.deepEqual(quote.request,described.request);
 assert.equal(createNeonWorkflowImageRequestHash({provider:described.provider,model:described.model,node,values:described.request.values}).length,64);
});


test("quotes Google Veo and HeyGen from exact provider/model rate cards and preserves immutable pricing snapshots",async()=>{
 const veoCard={...card,provider:"google-veo",model:"veo-3.1-generate-001",rateCardVersion:"veo-31-v1",
  pricingDimensions:{videoSecond720pMinor:10,videoSecond1080pMinor:15}};
 const heygenCard={...card,provider:"heygen",model:"avatar-iv",rateCardVersion:"heygen-avatar-iv-v1",
  pricingDimensions:{videoSecond1080pMinor:8}};
 const heygenVCard={...card,provider:"heygen",model:"avatar-v",rateCardVersion:"heygen-avatar-v-v1",
  pricingDimensions:{videoSecond1080pMinor:11}};
 const config=createNeonWorkflowVideoQuoteConfiguration({env:{NEON_WORKFLOW_PROVIDER_RATE_CARDS_JSON:JSON.stringify([veoCard,heygenCard,heygenVCard])}});
 const veoNode={id:"veo-1",kind:"video.generate",config:{provider:"google-veo",model:"veo-3.1-generate-001",durationSeconds:8,resolution:"1080p"},
  inputs:[{id:"prompt",type:"text"}],outputs:[{id:"video",type:"asset"}]};
 const heygenNode={id:"heygen-1",kind:"video.generate",config:{provider:"heygen",model:"avatar-iv",
  imageAssetId:"123e4567-e89b-42d3-a456-426614174000",voiceId:"voice_123",durationSeconds:12,resolution:"1080p",aspectRatio:"auto"},
  inputs:[{id:"script",type:"text"}],outputs:[{id:"video",type:"asset"}]};
 const heygenVNode={id:"heygen-v-1",kind:"video.generate",config:{provider:"heygen",model:"avatar-v",
  avatarLookId:"avatar_123",referenceLookId:"look_456",voiceId:"voice_123",durationSeconds:12,resolution:"1080p",aspectRatio:"9:16"},
  inputs:[{id:"script",type:"text"}],outputs:[{id:"video",type:"asset"}]};
 const snapshot={nodes:[
  {id:"veo-prompt",kind:"prompt",config:{prompt:"A sunrise"},outputs:[{id:"text",type:"text"}]},veoNode,
  {id:"heygen-script",kind:"prompt",config:{prompt:"Welcome"},outputs:[{id:"text",type:"text"}]},heygenNode,
  {id:"heygen-v-script",kind:"prompt",config:{prompt:"A product introduction"},outputs:[{id:"text",type:"text"}]},heygenVNode
 ],edges:[
  {sourceNodeId:"veo-prompt",sourcePortId:"text",targetNodeId:"veo-1",targetPortId:"prompt"},
  {sourceNodeId:"heygen-script",sourcePortId:"text",targetNodeId:"heygen-1",targetPortId:"script"},
  {sourceNodeId:"heygen-v-script",sourcePortId:"text",targetNodeId:"heygen-v-1",targetPortId:"script"}
 ]};
 const args={runId:"323e4567-e89b-42d3-a456-426614174000",projectId:"223e4567-e89b-42d3-a456-426614174000",snapshot};
 const veo=await config.describeNode({node:veoNode,nodeId:veoNode.id,...args});
 const heygen=await config.describeNode({node:heygenNode,nodeId:heygenNode.id,...args});
 const heygenV=await config.describeNode({node:heygenVNode,nodeId:heygenVNode.id,...args});
 assert.equal(veo.provider,"google-veo");assert.equal(veo.usage.outputVideoSeconds,8);
 assert.equal(heygen.provider,"heygen");assert.equal(heygen.usage.outputVideoSeconds,12);
 assert.equal(heygenV.provider,"heygen");assert.equal(heygenV.model,"avatar-v");
 assert.equal(heygenV.usage.outputVideoSeconds,12);
 assert.equal(heygenV.request.providerInput.engine.type,"avatar_v");
 const estimator=createNeonWorkflowProviderCostEstimator({describeNode:config.describeNode,resolveRateCard:config.resolveRateCard,
  now:()=>new Date("2026-12-07T00:00:00.000Z")});
 const veoQuote=await estimator({node:veoNode,nodeId:veoNode.id,...args});
 const heygenQuote=await estimator({node:heygenNode,nodeId:heygenNode.id,...args});
 const heygenVQuote=await estimator({node:heygenVNode,nodeId:heygenVNode.id,...args});
 assert.equal(veoQuote.pricingEvidence.rateCardSnapshot.version,"veo-31-v1");
 assert.equal(heygenQuote.pricingEvidence.rateCardSnapshot.version,"heygen-avatar-iv-v1");
 assert.equal(heygenVQuote.pricingEvidence.rateCardSnapshot.version,"heygen-avatar-v-v1");
 assert.equal(veoQuote.estimatedAmount,"1.200000");
 assert.equal(heygenQuote.estimatedAmount,"0.960000");
 assert.equal(heygenVQuote.estimatedAmount,"1.320000");
});

test("quotes HeyGen localization by source-video seconds multiplied by target-language count",async()=>{
 const translationCard={...card,provider:"heygen",model:"video-translation",rateCardVersion:"heygen-translation-v1",
  billingUnit:"video_second",pricingDimensions:{referenceVideoSecondMinor:5}};
 const config=createNeonWorkflowVideoQuoteConfiguration({env:{NEON_WORKFLOW_PROVIDER_RATE_CARDS_JSON:JSON.stringify([translationCard])}});
 const node={id:"translate-1",kind:"video.translate",config:{provider:"heygen",model:"video-translation",
  sourceAssetId:"323e4567-e89b-42d3-a456-426614174000",sourceDurationSeconds:60,
  targetLanguages:["es-ES","fr-FR"],mode:"precision"},inputs:[{id:"video",type:"video"}],outputs:[{id:"translations",type:"structured-data"}]};
 const snapshot={nodes:[node],edges:[]};
 const args={node,nodeId:node.id,runId:"423e4567-e89b-42d3-a456-426614174000",
  projectId:"223e4567-e89b-42d3-a456-426614174000",snapshot};
 const described=await config.describeNode(args);
 assert.equal(described.provider,"heygen");
 assert.equal(described.model,"video-translation");
 assert.equal(described.usage.referenceVideoSeconds,120);
 assert.equal(described.request.sourceDurationSeconds,60);
 assert.deepEqual(described.request.targetLanguages,["es-ES","fr-FR"]);
 const quote=await createNeonWorkflowProviderCostEstimator({describeNode:config.describeNode,resolveRateCard:config.resolveRateCard,
  now:()=>new Date("2026-12-07T00:00:00.000Z")})(args);
 assert.equal(quote.pricingEvidence.rateCardSnapshot.version,"heygen-translation-v1");
 assert.equal(quote.pricingEvidence.lines[0].dimension,"referenceVideoSeconds");
 assert.equal(quote.estimatedAmount,"6.000000");
});

test("refuses HeyGen translation quotes without source duration or exact target language list",async()=>{
 const config=createNeonWorkflowVideoQuoteConfiguration({env:{NEON_WORKFLOW_PROVIDER_RATE_CARDS_JSON:JSON.stringify([card])}});
 const node={id:"translate-1",kind:"video.translate",config:{sourceAssetId:"323e4567-e89b-42d3-a456-426614174000",
  targetLanguages:["es-ES"]},inputs:[],outputs:[]};
 await assert.rejects(()=>config.describeNode({node,nodeId:node.id,runId:"423e4567-e89b-42d3-a456-426614174000",
  projectId:"223e4567-e89b-42d3-a456-426614174000",snapshot:{nodes:[node],edges:[]}}),
  error=>error.code==="WORKFLOW_VIDEO_TRANSLATION_QUOTE_USAGE_INVALID");
});

test("resolves the exact private source asset and duration from connected upload and media-probe nodes",async()=>{
 const assetId="323e4567-e89b-42d3-a456-426614174000";
 const upload={id:"upload-1",kind:"upload",config:{assetId},outputs:[{id:"asset",type:"video"}]};
 const probe={id:"probe-1",kind:"media.probe",config:{durationSeconds:42},outputs:[{id:"durationSeconds",type:"number"}]};
 const node={id:"translate-1",kind:"video.translate",config:{provider:"heygen",model:"video-translation",
  targetLanguages:["es-ES","fr-FR"],mode:"speed"},inputs:[{id:"video",type:"video"},{id:"sourceVideoDurationSeconds",type:"number"}],outputs:[]};
 const snapshot={nodes:[upload,probe,node],edges:[
  {sourceNodeId:"upload-1",sourcePortId:"asset",targetNodeId:"translate-1",targetPortId:"video"},
  {sourceNodeId:"probe-1",sourcePortId:"durationSeconds",targetNodeId:"translate-1",targetPortId:"sourceVideoDurationSeconds"}
 ]};
 const config=createNeonWorkflowVideoQuoteConfiguration({env:{NEON_WORKFLOW_PROVIDER_RATE_CARDS_JSON:JSON.stringify([card])}});
 const described=await config.describeNode({node,nodeId:node.id,runId:"423e4567-e89b-42d3-a456-426614174000",
  projectId:"223e4567-e89b-42d3-a456-426614174000",snapshot});
 assert.equal(described.request.sourceAssetId,assetId);
 assert.equal(described.request.sourceDurationSeconds,42);
 assert.equal(described.usage.referenceVideoSeconds,84);
});


test("quotes Replicate from a pinned model and immutable render-time rate card",async()=>{
 const replicateCard={...card,provider:"replicate",model:"owner/video-model",rateCardVersion:"replicate-render-v1",
  billingUnit:"render_second",pricingDimensions:{renderSecondMinor:2}};
 const config=createNeonWorkflowVideoQuoteConfiguration({env:{NEON_WORKFLOW_PROVIDER_RATE_CARDS_JSON:JSON.stringify([replicateCard])}});
 const node={id:"replicate-video-1",kind:"video.generate",config:{
  provider:"replicate",model:"owner/video-model",prompt:"A cinematic waterfall",
  durationSeconds:5,estimatedRuntimeSeconds:12,
  providerInput:{prompt:"A cinematic waterfall",durationSeconds:5,aspect_ratio:"16:9"}
 },outputs:[{id:"video",type:"asset"}]};
 const snapshot={nodes:[node],edges:[]};
 const args={node,nodeId:node.id,runId:"323e4567-e89b-42d3-a456-426614174000",
  projectId:"223e4567-e89b-42d3-a456-426614174000",snapshot};
 const described=await config.describeNode(args);
 assert.equal(described.provider,"replicate");
 assert.equal(described.model,"owner/video-model");
 assert.equal(described.usage.renderSeconds,12);
 const quote=await createNeonWorkflowProviderCostEstimator({describeNode:config.describeNode,resolveRateCard:config.resolveRateCard,
  now:()=>new Date("2026-12-07T00:00:00.000Z")})(args);
 assert.equal(quote.pricingEvidence.totalMinor,24);
 assert.equal(quote.estimatedAmount,"0.240000");
});


test("rejects Replicate raw media URLs, private media fields and provider-controlled submission fields",async()=>{
 const config=createNeonWorkflowVideoQuoteConfiguration({env:{NEON_WORKFLOW_PROVIDER_RATE_CARDS_JSON:JSON.stringify([
  {...card,provider:"replicate",model:"owner/video-model",rateCardVersion:"replicate-render-v1",billingUnit:"render_second",pricingDimensions:{renderSecondMinor:2}}
 ])}});
 const base={id:"replicate-video-invalid",kind:"video.generate",config:{provider:"replicate",model:"owner/video-model",
  prompt:"A cinematic waterfall",durationSeconds:5,estimatedRuntimeSeconds:12,providerInput:{prompt:"A cinematic waterfall"}},outputs:[{id:"video",type:"asset"}]};
 const args={node:base,nodeId:base.id,runId:"323e4567-e89b-42d3-a456-426614174000",
  projectId:"223e4567-e89b-42d3-a456-426614174000",snapshot:{nodes:[base],edges:[]}};
 for(const providerInput of [
  {prompt:"A scene",video_url:"https://evil.example/source.mp4"},
  {prompt:"A scene",version:"untrusted-version"},
  {prompt:"A scene",image:"623e4567-e89b-42d3-a456-426614174000"}
 ]){
  await assert.rejects(()=>config.describeNode({...args,node:{...base,config:{...base.config,providerInput}}}),
   error=>error.code==="VIDEO_WORKFLOW_CLOUD_INPUT_INVALID");
 }
});
