import test from "node:test";
import assert from "node:assert/strict";
import { planVideoFinishingWorkflow } from "../video-finishing-workflow-planner.mjs";

const base={sourceDurationSeconds:8,sourceWidth:1920,sourceHeight:1080,sourceFrameRate:30,sourceDynamicRange:"sdr",pricingDate:"2026-12-03"};
test("prices an ordered upscale, frame-rate and HDR finishing chain with published provider formulas",()=>{
 const result=planVideoFinishingWorkflow({...base,steps:["upscale","frame_rate","hdr"],resolution:"4k",targetFrameRate:60,maxEstimatedUsd:10});
 assert.equal(result.planningOnly,true);
 assert.deepEqual(result.steps.map(step=>step.id),["upscale","frame-rate","hdr"]);
 assert.equal(result.steps[0].providerEstimate.model,"magnific_video_upscaler_creative");
 assert.equal(result.steps[0].config.outputFrames,240);
 assert.equal(result.steps[1].providerEstimate.model,"enhance_frame_rate");
 assert.equal(result.steps[2].providerEstimate.model,"ruby");
 assert.equal(result.source.estimatedHdrInputWidth,4096);
 assert.equal(result.source.estimatedHdrInputHeight,2304);
 assert.equal(result.steps[2].providerEstimate.estimatedUsd,3.2);
 assert.equal(result.totalEstimatedUsd,6.12);
 assert.equal(result.withinBudget,true);
 assert.equal(result.summary.executionAllowed,false);
 assert.equal(result.summary.providerRequestsSubmitted,false);
 assert.equal(result.summary.creditsReserved,false);
 assert.equal(result.summary.sourceMutationPerformed,false);
 assert.ok(result.steps.every(step=>step.remote&&step.estimatedCostMicros>=0&&step.providerEstimate.settlementEligible===false));
});
test("uses source frame rate for upscaler frame-count pricing when frame-rate enhancement is absent",()=>{
 const result=planVideoFinishingWorkflow({...base,steps:["upscale"],resolution:"2k"});
 assert.equal(result.steps[0].config.outputFrames,240);
 assert.equal(result.steps[0].providerEstimate.model,"magnific_video_upscaler_creative");
});
test("blocks over-budget plans without selecting a cheaper silent fallback",()=>{
 const result=planVideoFinishingWorkflow({...base,steps:["upscale","hdr"],resolution:"4k",maxEstimatedUsd:0.1});
 assert.equal(result.withinBudget,false);
 assert.equal(result.summary.executionAllowed,false);
 assert.equal(result.steps.length,2);
});
test("requires HDR conversion to be the final step and refuses already-HDR sources",()=>{
 assert.throws(()=>planVideoFinishingWorkflow({...base,steps:["hdr","upscale"],resolution:"4k"}),e=>e.code==="VIDEO_FINISHING_PLAN_INVALID");
 assert.throws(()=>planVideoFinishingWorkflow({...base,sourceDynamicRange:"hdr",steps:["hdr"]}),e=>e.code==="VIDEO_FINISHING_PLAN_INVALID");
});
test("validates explicit source metadata, frame rates, dates and operation-specific inputs",()=>{
 assert.throws(()=>planVideoFinishingWorkflow({...base,sourceFrameRate:29,steps:["frame_rate"],targetFrameRate:60}),e=>e.code==="VIDEO_FINISHING_PLAN_INVALID");
 assert.throws(()=>planVideoFinishingWorkflow({...base,steps:["frame_rate"],targetFrameRate:24}),e=>e.code==="VIDEO_FINISHING_PLAN_INVALID");
 assert.throws(()=>planVideoFinishingWorkflow({...base,steps:["upscale"],resolution:"8k"}),e=>e.code==="VIDEO_FINISHING_PLAN_INVALID");
 assert.throws(()=>planVideoFinishingWorkflow({...base,steps:["hdr"],pricingDate:"2026-02-31"}),e=>e.code==="VIDEO_FINISHING_PLAN_INVALID");
 assert.throws(()=>planVideoFinishingWorkflow({...base,steps:["hdr","hdr"]}),e=>e.code==="VIDEO_FINISHING_PLAN_INVALID");
 assert.throws(()=>planVideoFinishingWorkflow({...base,steps:["upscale"]}),e=>e.code==="VIDEO_FINISHING_PLAN_INVALID");
});

test("supports five-minute frame-rate-only plans without widening upscale or HDR limits",()=>{
 const result=planVideoFinishingWorkflow({...base,sourceDurationSeconds:120,steps:["frame_rate"],targetFrameRate:60});
 assert.equal(result.steps.length,1);
 assert.equal(result.steps[0].providerEstimate.model,"enhance_frame_rate");
 assert.throws(()=>planVideoFinishingWorkflow({...base,sourceDurationSeconds:31,steps:["upscale"],resolution:"4k"}),e=>e.code==="VIDEO_FINISHING_PLAN_INVALID");
});
