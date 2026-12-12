import test from "node:test";
import assert from "node:assert/strict";
import { planVideoFinishingForCloudAsset } from "../video-finishing-source-planner.mjs";

const owner="11111111-1111-4111-8111-111111111111";
const project="22222222-2222-4222-8222-222222222222";
const assetId="33333333-3333-4333-8333-333333333333";
const asset={
 id:assetId,ownerId:owner,projectId:project,name:"product-shot.mp4",mediaType:"video/mp4",size:1000,sha256:"a".repeat(64),
 metadata:{probe:{format:{duration:"8.0"},streams:[{codec_type:"video",width:1920,height:1080,avg_frame_rate:"30/1",r_frame_rate:"30/1",color_transfer:"bt709",color_primaries:"bt709"}]}}
};
const base={asset,ownerId:owner,projectId:project,steps:["upscale","frame_rate","hdr"],resolution:"4k",targetFrameRate:60,maxEstimatedUsd:10,pricingDate:"2026-12-03"};
test("builds a costed finishing plan from authorized asset probe evidence and post-upscale HDR dimensions",()=>{
 const result=planVideoFinishingForCloudAsset(base);
 assert.equal(result.planningOnly,true);
 assert.equal(result.sourceEvidence.probed,true);
 assert.equal(result.sourceEvidence.probeMethod,"ffprobe-cloud-media-worker");
 assert.equal(result.sourceEvidence.sha256,"a".repeat(64));
 assert.equal(result.sourceEvidence.dynamicRange,"sdr");
 assert.equal(result.sourceEvidence.estimatedPostUpscaleWidth,4096);
 assert.equal(result.sourceEvidence.estimatedPostUpscaleHeight,2304);
 assert.equal(result.steps[2].config.sourceWidth,4096);
 assert.equal(result.steps[2].config.sourceHeight,2304);
 assert.equal(result.steps[2].providerEstimate.estimatedUsd,3.2);
 assert.equal(result.totalEstimatedUsd,6.12);
 assert.equal(result.summary.executionAllowed,false);
 assert.ok(result.executionBlockers.some(item=>item.includes("re-probed")));
});
test("uses ffprobe average frame rate and accepts a supported fractional rate",()=>{
 const fractional={...asset,metadata:{probe:{format:{duration:"8"},streams:[{codec_type:"video",width:1920,height:1080,avg_frame_rate:"30000/1001",r_frame_rate:"30/1",color_transfer:"bt709"}]}}};
 const result=planVideoFinishingForCloudAsset({...base,asset:fractional,steps:["frame_rate"],resolution:undefined,targetFrameRate:60});
 assert.equal(result.sourceEvidence.frameRate,"29_97");
});
test("rejects unprobed assets, audio-only assets and missing/unsupported color transfer",()=>{
 assert.throws(()=>planVideoFinishingForCloudAsset({...base,asset:{...asset,metadata:{}}}),e=>e.code==="VIDEO_FINISHING_SOURCE_NOT_PROBED");
 assert.throws(()=>planVideoFinishingForCloudAsset({...base,asset:{...asset,mediaType:"audio/wav"}}),e=>e.code==="VIDEO_FINISHING_SOURCE_INVALID");
 const unknown={...asset,metadata:{probe:{format:{duration:"8"},streams:[{codec_type:"video",width:1920,height:1080,avg_frame_rate:"30/1",color_transfer:"unknown"}]}}};
 assert.throws(()=>planVideoFinishingForCloudAsset({...base,asset:unknown}),e=>e.code==="VIDEO_FINISHING_SOURCE_DYNAMIC_RANGE_UNKNOWN");
});
test("rejects cross-owner and cross-project assets before reading probe evidence",()=>{
 assert.throws(()=>planVideoFinishingForCloudAsset({...base,asset:{...asset,ownerId:"44444444-4444-4444-8444-444444444444"}}),e=>e.code==="VIDEO_FINISHING_SOURCE_SCOPE_INVALID");
 assert.throws(()=>planVideoFinishingForCloudAsset({...base,projectId:"55555555-5555-4555-8555-555555555555"}),e=>e.code==="VIDEO_FINISHING_SOURCE_SCOPE_INVALID");
});
test("rejects sources beyond the provider duration limit and already-HDR conversion requests",()=>{
 const long={...asset,metadata:{probe:{format:{duration:"31"},streams:asset.metadata.probe.streams}}};
 assert.throws(()=>planVideoFinishingForCloudAsset({...base,asset:long}),e=>e.code==="VIDEO_FINISHING_SOURCE_UNSUPPORTED");
 const hdr={...asset,metadata:{probe:{format:{duration:"8"},streams:[{...asset.metadata.probe.streams[0],color_transfer:"smpte2084"}]}}};
 assert.throws(()=>planVideoFinishingForCloudAsset({...base,asset:hdr}),e=>e.code==="VIDEO_FINISHING_PLAN_INVALID");
});

test("allows five-minute source assets for frame-rate-only planning",()=>{
 const longAsset={...asset,metadata:{probe:{format:{duration:"120"},streams:asset.metadata.probe.streams}}};
 const result=planVideoFinishingForCloudAsset({...base,asset:longAsset,steps:["frame_rate"],resolution:undefined,targetFrameRate:60});
 assert.equal(result.sourceEvidence.durationSeconds,120);
 assert.equal(result.steps[0].providerEstimate.model,"enhance_frame_rate");
});
