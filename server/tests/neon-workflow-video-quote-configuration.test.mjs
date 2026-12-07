import test from "node:test";
import assert from "node:assert/strict";
import {createNeonWorkflowVideoQuoteConfiguration} from "../neon-workflow-video-quote-configuration.mjs";
import {createNeonWorkflowProviderCostEstimator} from "../neon-workflow-provider-cost-estimator.mjs";

const card={provider:"runway",model:"model-router",currency:"USD",rateCardVersion:"router-max-v1",
 billingUnit:"mixed",sourceType:"admin_verified",verificationStatus:"admin_attested",
 sourceReference:"internal-approved-runway-router-rate-card",sourceUrl:"https://docs.dev.runwayml.com/guides/pricing/",
 sourceCheckedAt:"2026-12-07T00:00:00.000Z",sourceFingerprint:"a".repeat(64),
 effectiveFrom:"2026-12-01T00:00:00.000Z",effectiveTo:null,
 pricingDimensions:{videoSecondMinor:250,requestUnitMinor:100}};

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
 assert.equal(quote.pricingEvidence.totalMinor,1350);
 assert.equal(quote.estimatedAmount,"13.500000");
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
