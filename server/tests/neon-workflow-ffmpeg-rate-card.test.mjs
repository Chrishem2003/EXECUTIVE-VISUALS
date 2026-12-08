import test from "node:test";
import assert from "node:assert/strict";
import {createNeonWorkflowFfmpegQuoteConfiguration} from "../neon-workflow-ffmpeg-rate-card.mjs";
import {createNeonWorkflowProviderCostEstimator} from "../neon-workflow-provider-cost-estimator.mjs";

const base={
 NEON_WORKFLOW_TIMELINE_RENDER_ENABLED:"true",
 NEON_WORKFLOW_FFMPEG_RATE_CARD_ENABLED:"true",
 NEON_WORKFLOW_FFMPEG_RATE_CARD_VERSION:"internal-2026-12-v1",
 NEON_WORKFLOW_FFMPEG_RATE_SOURCE_REFERENCE:"Owner-approved Render compute allocation",
 NEON_WORKFLOW_FFMPEG_RATE_SOURCE_FINGERPRINT:"a".repeat(64),
 NEON_WORKFLOW_FFMPEG_RATE_CHECKED_AT:"2026-12-08T00:00:00.000Z",
 NEON_WORKFLOW_FFMPEG_RATE_EFFECTIVE_FROM:"2026-12-01T00:00:00.000Z",
 NEON_WORKFLOW_FFMPEG_RENDER_SECOND_MINOR:"2",
 NEON_WORKFLOW_FFMPEG_MIN_GENERATION_MINOR:"10"
};

test("keeps internal FFmpeg pricing disabled unless explicitly enabled",()=>{
 assert.equal(createNeonWorkflowFfmpegQuoteConfiguration({env:{}}),null);
 assert.equal(createNeonWorkflowFfmpegQuoteConfiguration({env:{...base,NEON_WORKFLOW_FFMPEG_RATE_CARD_ENABLED:"false"}}),null);
 assert.equal(createNeonWorkflowFfmpegQuoteConfiguration({env:{...base,NEON_WORKFLOW_TIMELINE_RENDER_ENABLED:"false"}}),null);
});

test("builds a source-fingerprinted admin-attested render-second rate card",async()=>{
 const config=createNeonWorkflowFfmpegQuoteConfiguration({env:base});
 assert.equal(config.rateCard.provider,"ffmpeg");
 assert.equal(config.rateCard.model,"cloud-timeline-renderer");
 assert.equal(config.rateCard.billingUnit,"render_second");
 assert.equal(config.rateCard.sourceType,"admin_verified");
 assert.equal(config.rateCard.verificationStatus,"admin_attested");
 assert.equal(config.rateCard.pricingDimensions.renderSecondMinor,2);
 assert.equal(await config.resolveRateCard({provider:"runway",model:"seedance",currency:"USD"}),null);
 assert.equal((await config.resolveRateCard({provider:"ffmpeg",model:"cloud-timeline-renderer",currency:"USD"})).rateCardVersion,"internal-2026-12-v1");
});

test("quotes only saved timeline nodes with explicit bounded render-time estimates",async()=>{
 const config=createNeonWorkflowFfmpegQuoteConfiguration({env:base});
 const estimate=await config.describeNode({node:{kind:"timeline",config:{timelineId:"main-timeline",timelineRevision:4,estimatedRenderSeconds:120.5}}});
 assert.deepEqual(estimate,{provider:"ffmpeg",model:"cloud-timeline-renderer",currency:"USD",
  request:{timelineId:"main-timeline",timelineRevision:4,estimatedRenderSeconds:120.5},
  usage:{renderSeconds:120.5}});
 assert.equal(await config.describeNode({node:{kind:"prompt"}}),null);
});

test("fails closed for missing evidence, malformed rate and missing timeline estimate",async()=>{
 assert.throws(()=>createNeonWorkflowFfmpegQuoteConfiguration({env:{...base,NEON_WORKFLOW_FFMPEG_RATE_SOURCE_FINGERPRINT:"bad"}}),
  error=>error.code==="WORKFLOW_FFMPEG_RATE_CARD_CONFIG_INVALID");
 assert.throws(()=>createNeonWorkflowFfmpegQuoteConfiguration({env:{...base,NEON_WORKFLOW_FFMPEG_RENDER_SECOND_MINOR:"0"}}),
  error=>error.code==="WORKFLOW_FFMPEG_RATE_CARD_CONFIG_INVALID");
 const config=createNeonWorkflowFfmpegQuoteConfiguration({env:base});
 await assert.rejects(()=>config.describeNode({node:{kind:"timeline",config:{timelineId:"main-timeline",timelineRevision:4}}}),
  error=>error.code==="WORKFLOW_FFMPEG_RENDER_ESTIMATE_REQUIRED");
 await assert.rejects(()=>config.describeNode({node:{kind:"timeline",config:{timelineId:"main-timeline",timelineRevision:4,estimatedRenderSeconds:21601}}}),
  error=>error.code==="WORKFLOW_FFMPEG_RENDER_ESTIMATE_REQUIRED");
});


test("composes the FFmpeg quote configuration with the shared immutable provider-cost estimator",async()=>{
 const config=createNeonWorkflowFfmpegQuoteConfiguration({env:base});
 const estimator=createNeonWorkflowProviderCostEstimator({now:()=>new Date("2026-12-08T12:00:00.000Z"),
  describeNode:config.describeNode,resolveRateCard:config.resolveRateCard});
 const estimate=await estimator({nodeId:"timeline-render",node:{kind:"timeline",config:{
  timelineId:"campaign-master",timelineRevision:7,estimatedRenderSeconds:120}}});
 assert.equal(estimate.provider,"ffmpeg");
 assert.equal(estimate.model,"cloud-timeline-renderer");
 assert.equal(estimate.estimatedAmount,"2.400000");
 assert.equal(estimate.pricingEvidence.rateCardVersion,"internal-2026-12-v1");
 assert.equal(estimate.pricingEvidence.rateCardSnapshot.billingUnit,"render_second");
 assert.equal(estimate.pricingEvidence.rateCardSnapshot.sourceType,"admin_verified");
});
