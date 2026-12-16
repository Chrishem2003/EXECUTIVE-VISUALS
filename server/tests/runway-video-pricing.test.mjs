import test from "node:test";
import assert from "node:assert/strict";
import { estimateRunwayVideoCredits } from "../runway-video-pricing.mjs";

const date="2026-11-04";

test("prices straightforward models from the dated published rate card",()=>{
  assert.equal(estimateRunwayVideoCredits({model:"gen4.5",durationSeconds:5,pricingDate:date}).estimatedCredits,60);
  assert.equal(estimateRunwayVideoCredits({model:"gen4_turbo",durationSeconds:5,pricingDate:date}).estimatedCredits,25);
  assert.equal(estimateRunwayVideoCredits({model:"act_two",durationSeconds:4,pricingDate:date}).estimatedUsd,0.2);
});

test("requires audio choice for models whose rates differ by audio",()=>{
  assert.throws(()=>estimateRunwayVideoCredits({model:"kling3.0_standard",durationSeconds:5,pricingDate:date}),e=>e.code==="RUNWAY_PRICE_INPUT_REQUIRED");
  assert.equal(estimateRunwayVideoCredits({model:"kling3.0_standard",durationSeconds:5,audio:false,pricingDate:date}).estimatedCredits,45);
  assert.equal(estimateRunwayVideoCredits({model:"kling3.0_standard",durationSeconds:5,audio:true,pricingDate:date}).estimatedCredits,65);
  assert.equal(estimateRunwayVideoCredits({model:"veo3.1_fast",durationSeconds:4,audio:true,pricingDate:date}).estimatedCredits,60);
});

test("uses resolution-specific rates and rejects unsupported resolutions",()=>{
  assert.equal(estimateRunwayVideoCredits({model:"wan3",durationSeconds:5,resolution:"1080p",pricingDate:date}).estimatedCredits,100);
  assert.equal(estimateRunwayVideoCredits({model:"wan3_prime",durationSeconds:5,resolution:"480p",pricingDate:date}).estimatedCredits,34);
  assert.throws(()=>estimateRunwayVideoCredits({model:"wan3",durationSeconds:5,resolution:"4k",pricingDate:date}));
});

test("applies minimum credit charges for Seedance tiers",()=>{
  assert.equal(estimateRunwayVideoCredits({model:"seedance2",durationSeconds:2,resolution:"480p",pricingDate:date}).estimatedCredits,56);
  assert.equal(estimateRunwayVideoCredits({model:"seedance2",durationSeconds:4,resolution:"2160p",pricingDate:date}).estimatedCredits,600);
  assert.equal(estimateRunwayVideoCredits({model:"seedance2_fast",durationSeconds:2,resolution:"720p",pricingDate:date}).estimatedCredits,48);
  assert.equal(estimateRunwayVideoCredits({model:"seedance2_mini",durationSeconds:2,resolution:"480p",pricingDate:date}).estimatedCredits,28);
});

test("accounts for Seedance 2.5 input and reference video duration with a 30-second cap",()=>{
  const estimate=estimateRunwayVideoCredits({model:"seedance2_5",durationSeconds:5,resolution:"720p",inputVideoSeconds:20,referenceVideoSeconds:20,pricingDate:date});
  assert.equal(estimate.estimatedCredits,600);
  assert.equal(estimate.settlementEligible,false);
});

test("prices Seedance 2.5 Flash at its dated 480p and 720p rates with a 52-credit minimum",()=>{
 const low=estimateRunwayVideoCredits({model:"seedance2_5_flash",durationSeconds:4,resolution:"480p",pricingDate:date});
 const high=estimateRunwayVideoCredits({model:"seedance2_5_flash",durationSeconds:5,resolution:"720p",pricingDate:date});
 assert.equal(low.estimatedCredits,52);
 assert.equal(high.estimatedCredits,100);
 assert.equal(high.estimatedUsd,1);
 assert.equal(high.settlementEligible,false);
 assert.throws(()=>estimateRunwayVideoCredits({model:"seedance2_5_flash",durationSeconds:5,resolution:"1080p",pricingDate:date}),e=>e.code==="RUNWAY_PRICE_INVALID_INPUT"||e.code==="RUNWAY_PRICE_INPUT_REQUIRED");
 assert.throws(()=>estimateRunwayVideoCredits({model:"seedance2_5_flash",durationSeconds:5,resolution:"4k",pricingDate:date}),e=>e.code==="RUNWAY_PRICE_INVALID_INPUT"||e.code==="RUNWAY_PRICE_INPUT_REQUIRED");
});
test("Seedance 2.5 Flash includes video input and reference seconds and enforces the 30-second cap",()=>{
 const estimate=estimateRunwayVideoCredits({model:"seedance2_5_flash",durationSeconds:5,resolution:"720p",inputVideoSeconds:20,referenceVideoSeconds:20,referenceVideoCount:4,inputType:"video",pricingDate:date});
 assert.equal(estimate.estimatedCredits,400);
 assert.throws(()=>estimateRunwayVideoCredits({model:"seedance2_5_flash",durationSeconds:5,resolution:"720p",inputVideoSeconds:20,referenceVideoCount:5,inputType:"video",pricingDate:date}),e=>e.code==="RUNWAY_PRICE_INVALID_INPUT");
});
test("Seedance 2.5 Flash accepts only documented image, video and audio reference counts",()=>{
 assert.equal(estimateRunwayVideoCredits({model:"seedance2_5_flash",durationSeconds:5,resolution:"720p",referenceImageCount:10,referenceAudioCount:5,referenceVideoCount:5,pricingDate:date}).estimatedCredits,100);
 assert.throws(()=>estimateRunwayVideoCredits({model:"seedance2_5_flash",durationSeconds:5,resolution:"720p",referenceImageCount:11,pricingDate:date}),e=>e.code==="RUNWAY_PRICE_INVALID_INPUT");
 assert.throws(()=>estimateRunwayVideoCredits({model:"seedance2_5_flash",durationSeconds:5,resolution:"720p",referenceAudioCount:6,pricingDate:date}),e=>e.code==="RUNWAY_PRICE_INVALID_INPUT");
 assert.throws(()=>estimateRunwayVideoCredits({model:"seedance2_5_flash",durationSeconds:5,resolution:"720p",referenceVideoCount:6,pricingDate:date}),e=>e.code==="RUNWAY_PRICE_INVALID_INPUT");
});
test("accounts for reference media charges on Grok and Hailuo models",()=>{
  assert.equal(estimateRunwayVideoCredits({model:"grok_imagine_1_5",durationSeconds:5,resolution:"720p",referenceImageCount:2,referenceAudioCount:1,pricingDate:date}).estimatedCredits,83);
  assert.equal(estimateRunwayVideoCredits({model:"grok_imagine_1_5",durationSeconds:5,resolution:"720p",hasStartFrame:true,referenceImageCount:2,pricingDate:date}).estimatedCredits,83);
  assert.equal(estimateRunwayVideoCredits({model:"grok_imagine_1_5_lite",durationSeconds:5,resolution:"720p",hasStartFrame:true,pricingDate:date}).estimatedCredits,16);
  assert.equal(estimateRunwayVideoCredits({model:"hailuo3",durationSeconds:5,resolution:"768p",referenceImageCount:2,referenceVideoSeconds:20,pricingDate:date}).estimatedCredits,204);
  assert.equal(estimateRunwayVideoCredits({model:"hailuo3",durationSeconds:5,resolution:"768p",hasStartFrame:true,referenceImageCount:2,pricingDate:date}).estimatedCredits,56);
  assert.equal(estimateRunwayVideoCredits({model:"hailuo3",durationSeconds:5,resolution:"768p",referenceImageCount:2,inputVideoSeconds:5,pricingDate:date}).estimatedCredits,104);
});

test("uses the dated Kling 4 promotion and automatically reverts to list pricing",()=>{
  const promo=estimateRunwayVideoCredits({model:"kling_4",durationSeconds:5,resolution:"720p",pricingDate:"2026-11-04"});
  const regular=estimateRunwayVideoCredits({model:"kling_4",durationSeconds:5,resolution:"720p",pricingDate:"2026-12-01"});
  assert.equal(promo.estimatedCredits,64);
  assert.equal(promo.discount,"20% promotion through 2026-11-30 UTC");
  assert.equal(regular.estimatedCredits,79);
  assert.equal(estimateRunwayVideoCredits({model:"kling_4",durationSeconds:5,resolution:"1080p",pricingDate:date}).estimatedCredits,95);
  assert.equal(estimateRunwayVideoCredits({model:"kling_4",durationSeconds:5,resolution:"1080p",pricingDate:"2026-12-01"}).estimatedCredits,118);
  const referenced=estimateRunwayVideoCredits({model:"kling_4",durationSeconds:5,referenceVideoSeconds:10,resolution:"720p",pricingDate:date});
  assert.equal(referenced.estimatedCredits,113);
});

test("refuses unsupported models and malformed or missing price inputs",()=>{
  assert.throws(()=>estimateRunwayVideoCredits({model:"ruby",sourceDynamicRange:"sdr",durationSeconds:5,pricingDate:date}),e=>e.code==="RUNWAY_PRICE_INPUT_REQUIRED");
  assert.throws(()=>estimateRunwayVideoCredits({model:"gen4.5",durationSeconds:5}),e=>e.code==="RUNWAY_PRICE_INPUT_REQUIRED");
  assert.throws(()=>estimateRunwayVideoCredits({model:"gen4.5",durationSeconds:-1,pricingDate:date}));
  assert.throws(()=>estimateRunwayVideoCredits({model:"gen4.5",durationSeconds:31,pricingDate:date}));
  assert.throws(()=>estimateRunwayVideoCredits({model:"gen4.5",durationSeconds:5,pricingDate:"2026-02-31"}));
});

test("prices Magnific video upscaling by output frame count and resolution",()=>{
  assert.equal(estimateRunwayVideoCredits({model:"magnific_video_upscaler_creative",durationSeconds:10,outputFrames:300,resolution:"720p",pricingDate:date}).estimatedCredits,210);
  assert.equal(estimateRunwayVideoCredits({model:"magnific_video_upscaler_creative",durationSeconds:10,outputFrames:300,resolution:"2k",pricingDate:date}).estimatedCredits,270);
  assert.equal(estimateRunwayVideoCredits({model:"magnific_video_upscaler_creative",durationSeconds:10,outputFrames:300,resolution:"4k",pricingDate:date}).estimatedCredits,360);
  assert.throws(()=>estimateRunwayVideoCredits({model:"magnific_video_upscaler_creative",durationSeconds:10,resolution:"4k",pricingDate:date}),e=>e.code==="RUNWAY_PRICE_INPUT_REQUIRED");
});

test("prices frame-rate enhancement and Ruby HDR from input duration and source dimensions",()=>{
  assert.equal(estimateRunwayVideoCredits({model:"enhance_frame_rate",durationSeconds:5,inputVideoSeconds:5,targetFramerate:60,pricingDate:date}).estimatedCredits,3);
  assert.equal(estimateRunwayVideoCredits({model:"enhance_frame_rate",durationSeconds:300,targetFramerate:60,pricingDate:date}).estimatedCredits,150);
  assert.throws(()=>estimateRunwayVideoCredits({model:"enhance_frame_rate",durationSeconds:301,targetFramerate:60,pricingDate:date}),e=>e.code==="RUNWAY_PRICE_INVALID_INPUT");
  assert.throws(()=>estimateRunwayVideoCredits({model:"enhance_frame_rate",durationSeconds:10,pricingDate:date}),e=>e.code==="RUNWAY_PRICE_INPUT_REQUIRED");
  assert.throws(()=>estimateRunwayVideoCredits({model:"enhance_frame_rate",durationSeconds:10,targetFramerate:15,pricingDate:date}),e=>e.code==="RUNWAY_PRICE_INPUT_REQUIRED");
  assert.equal(estimateRunwayVideoCredits({model:"ruby",sourceDynamicRange:"sdr",durationSeconds:10,sourceWidth:1920,sourceHeight:1080,pricingDate:date}).estimatedCredits,200);
  assert.equal(estimateRunwayVideoCredits({model:"ruby",sourceDynamicRange:"sdr",durationSeconds:10,sourceWidth:3840,sourceHeight:2160,pricingDate:date}).estimatedCredits,400);
  assert.equal(estimateRunwayVideoCredits({model:"ruby",sourceDynamicRange:"sdr",durationSeconds:10,sourceWidth:4096,sourceHeight:2160,pricingDate:date}).estimatedCredits,400);
  assert.equal(estimateRunwayVideoCredits({model:"ruby",sourceDynamicRange:"sdr",durationSeconds:10,sourceWidth:2000,sourceHeight:2000,pricingDate:date}).estimatedCredits,200);
  assert.equal(estimateRunwayVideoCredits({model:"ruby",sourceDynamicRange:"sdr",durationSeconds:10,sourceWidth:2001,sourceHeight:2000,pricingDate:date}).estimatedCredits,400);
  assert.throws(()=>estimateRunwayVideoCredits({model:"ruby",sourceDynamicRange:"sdr",durationSeconds:10,pricingDate:date}),e=>e.code==="RUNWAY_PRICE_INPUT_REQUIRED");
  assert.throws(()=>estimateRunwayVideoCredits({model:"gen4.5",durationSeconds:5,pricingDate:date,outputFormat:"unverified_format"}),e=>e.code==="RUNWAY_PRICE_UNSUPPORTED_OPTION");
  assert.throws(()=>estimateRunwayVideoCredits({model:"ruby",durationSeconds:5,sourceWidth:1920,sourceHeight:1080,pricingDate:date}),e=>e.code==="RUNWAY_PRICE_INPUT_REQUIRED");
});

test("includes Aleph 2 minimum charge and Gemini Omni Flash 1.1 4K tier",()=>{
  assert.equal(estimateRunwayVideoCredits({model:"aleph2",durationSeconds:1,pricingDate:date}).estimatedCredits,56);
  assert.equal(estimateRunwayVideoCredits({model:"gemini_omni_flash_1.1",durationSeconds:5,resolution:"4k",pricingDate:date}).estimatedCredits,150);
  assert.equal(estimateRunwayVideoCredits({model:"gemini_omni_flash_1.1",durationSeconds:5,resolution:"720p",inputVideoSeconds:5,referenceImageCount:2,hasStartFrame:true,pricingDate:date}).estimatedCredits,58);
  assert.equal(estimateRunwayVideoCredits({model:"gemini_omni_flash",durationSeconds:5,inputType:"image",pricingDate:date}).estimatedCredits,51);
});

test("Kling O3 video-to-video bills against input duration rather than output duration",()=>{
  const estimate=estimateRunwayVideoCredits({model:"klingO3_pro",durationSeconds:5,inputType:"video",inputVideoSeconds:12,pricingDate:date});
  assert.equal(estimate.estimatedCredits,204);
  assert.throws(()=>estimateRunwayVideoCredits({model:"klingO3_pro",durationSeconds:5,inputType:"video",pricingDate:date}),
    error=>error.code==="RUNWAY_PRICE_INPUT_REQUIRED");
  assert.throws(()=>estimateRunwayVideoCredits({model:"gen4.5",durationSeconds:5,inputType:"audio",pricingDate:date}),
    error=>error.code==="RUNWAY_PRICE_INVALID_INPUT");
});

test("prices Gen-4.5 and Aleph professional editorial containers",()=>{
  assert.equal(estimateRunwayVideoCredits({model:"gen4.5",durationSeconds:5,outputFormat:"prores",pricingDate:date}).estimatedCredits,85);
  assert.equal(estimateRunwayVideoCredits({model:"aleph2",durationSeconds:2,outputFormat:"png_sequence",pricingDate:date}).estimatedCredits,66);
  assert.equal(estimateRunwayVideoCredits({model:"seedance2_5",durationSeconds:5,resolution:"720p",outputFormat:"mov",pricingDate:date}).estimatedCredits,150);
  assert.throws(()=>estimateRunwayVideoCredits({model:"wan3",durationSeconds:5,resolution:"720p",outputFormat:"prores",pricingDate:date}),e=>e.code==="RUNWAY_PRICE_UNSUPPORTED_OPTION");
});

test("prices 10-bit SDR and Gen-4.5 HDR output by output megapixels",()=>{
  const base={model:"gen4.5",durationSeconds:5,pricingDate:date,outputWidth:1920,outputHeight:1080};
  assert.equal(estimateRunwayVideoCredits({...base,outputFormat:"sdr_rec709_10bit"}).estimatedCredits,160);
  assert.equal(estimateRunwayVideoCredits({...base,outputFormat:"hdr10"}).estimatedCredits,160);
  assert.equal(estimateRunwayVideoCredits({...base,outputFormat:"hdr_prores"}).estimatedCredits,160);
  assert.equal(estimateRunwayVideoCredits({...base,outputWidth:3840,outputHeight:2160,outputFormat:"hdr10"}).estimatedCredits,260);
  assert.equal(estimateRunwayVideoCredits({...base,outputWidth:2000,outputHeight:2000,outputFormat:"hdr10"}).estimatedCredits,160);
  assert.equal(estimateRunwayVideoCredits({...base,outputWidth:2001,outputHeight:2000,outputFormat:"hdr10"}).estimatedCredits,260);
  assert.throws(()=>estimateRunwayVideoCredits({model:"aleph2",durationSeconds:5,outputWidth:1920,outputHeight:1080,outputFormat:"hdr10",pricingDate:date}),e=>e.code==="RUNWAY_PRICE_UNSUPPORTED_OPTION");
  assert.throws(()=>estimateRunwayVideoCredits({model:"gen4.5",durationSeconds:5,outputFormat:"hdr10",pricingDate:date}),e=>e.code==="RUNWAY_PRICE_INPUT_REQUIRED");
});

test("prices Ruby HDR delivery profiles at the base HDR rate without a second surcharge",()=>{
  const source={model:"ruby",sourceDynamicRange:"sdr",durationSeconds:10,sourceWidth:1920,sourceHeight:1080,pricingDate:date};
  for(const outputFormat of ["hdr10","hlg","hdr_prores","hdr_exr_sequence","hdr_exr_acescg_sequence_1_3","hdr_exr_acescg_sequence_2_0"]) {
    assert.equal(estimateRunwayVideoCredits({...source,outputFormat}).estimatedCredits,200);
  }
  assert.equal(estimateRunwayVideoCredits({...source,sourceWidth:3840,sourceHeight:2160,outputFormat:"hdr10"}).estimatedCredits,400);
  assert.throws(()=>estimateRunwayVideoCredits({...source,outputFormat:"hdr_pq_12bit_master"}),e=>e.code==="RUNWAY_PRICE_UNSUPPORTED_OPTION");
  assert.throws(()=>estimateRunwayVideoCredits({...source,outputFormat:"hdr_png_sequence"}),e=>e.code==="RUNWAY_PRICE_UNSUPPORTED_OPTION");
  assert.equal(estimateRunwayVideoCredits({...source,sourceWidth:4096,sourceHeight:2160,outputFormat:"hdr10"}).estimatedCredits,400);
  const { sourceHeight: omittedHeight, ...missingHeight } = source;
  assert.throws(()=>estimateRunwayVideoCredits({...missingHeight,sourceWidth:4096}),e=>e.code==="RUNWAY_PRICE_INPUT_REQUIRED");
});

test("Gen-4.5 HDR formats add the documented professional surcharge",()=>{
  const base={model:"gen4.5",durationSeconds:5,outputWidth:1920,outputHeight:1080,pricingDate:date};
  assert.equal(estimateRunwayVideoCredits({...base,outputFormat:"hdr_pq_12bit_master"}).estimatedCredits,160);
  assert.equal(estimateRunwayVideoCredits({...base,outputFormat:"hdr_png_sequence"}).estimatedCredits,160);
  assert.equal(estimateRunwayVideoCredits({...base,outputFormat:"hdr_exr_acescg_sequence_2_0"}).estimatedCredits,160);
});

test("prices Kling 4.0 Flash with its minimum, input-video formula and combined-reference cap",()=>{
  assert.equal(estimateRunwayVideoCredits({model:"kling_4_flash",durationSeconds:5,resolution:"720p",pricingDate:"2026-11-07"}).estimatedCredits,47);
  assert.equal(estimateRunwayVideoCredits({model:"kling_4_flash",durationSeconds:5,resolution:"720p",inputVideoSeconds:3,pricingDate:"2026-11-07"}).estimatedCredits,63);
  assert.equal(estimateRunwayVideoCredits({model:"kling_4_flash",durationSeconds:5,resolution:"720p",inputVideoSeconds:10,pricingDate:"2026-11-07"}).estimatedCredits,95);
  assert.equal(estimateRunwayVideoCredits({model:"kling_4_flash",durationSeconds:3,resolution:"720p",pricingDate:"2026-11-07"}).estimatedCredits,29);
  assert.throws(()=>estimateRunwayVideoCredits({model:"kling_4_flash",durationSeconds:2,resolution:"720p",pricingDate:"2026-11-07"}),e=>e.code==="RUNWAY_PRICE_INVALID_INPUT");
  assert.throws(()=>estimateRunwayVideoCredits({model:"kling_4_flash",durationSeconds:5,resolution:"1080p",pricingDate:"2026-11-07"}),e=>e.code==="RUNWAY_PRICE_INPUT_REQUIRED");
  assert.throws(()=>estimateRunwayVideoCredits({model:"kling_4_flash",durationSeconds:5,resolution:"720p",referenceImageCount:10,hasStartFrame:true,pricingDate:"2026-11-07"}),e=>e.code==="RUNWAY_PRICE_INVALID_INPUT");
});

test("prices Gemini Omni 1.2 by output resolution, image/keyframe and input-video charges",()=>{
  assert.equal(estimateRunwayVideoCredits({model:"gemini_omni_flash_1.2",durationSeconds:5,resolution:"360p",pricingDate:"2026-11-07"}).estimatedCredits,10);
  assert.equal(estimateRunwayVideoCredits({model:"gemini_omni_flash_1.2",durationSeconds:5,resolution:"720p",pricingDate:"2026-11-07"}).estimatedCredits,35);
  assert.equal(estimateRunwayVideoCredits({model:"gemini_omni_flash_1.2",durationSeconds:5,resolution:"1080p",pricingDate:"2026-11-07"}).estimatedCredits,50);
  assert.equal(estimateRunwayVideoCredits({model:"gemini_omni_flash_1.2",durationSeconds:5,resolution:"4k",pricingDate:"2026-11-07"}).estimatedCredits,105);
  assert.equal(estimateRunwayVideoCredits({model:"gemini_omni_flash_1.2",durationSeconds:5,resolution:"720p",referenceImageCount:2,hasStartFrame:true,inputVideoSeconds:4,pricingDate:"2026-11-07"}).estimatedCredits,42);
  assert.equal(estimateRunwayVideoCredits({model:"gemini_omni_flash_1.2",durationSeconds:3,resolution:"360p",pricingDate:"2026-11-07"}).estimatedCredits,6);
  assert.throws(()=>estimateRunwayVideoCredits({model:"gemini_omni_flash_1.2",durationSeconds:16,resolution:"720p",pricingDate:"2026-11-07"}),e=>e.code==="RUNWAY_PRICE_INVALID_INPUT");
  assert.throws(()=>estimateRunwayVideoCredits({model:"gemini_omni_flash_1.2",durationSeconds:5,resolution:"720p",referenceImageCount:5,hasStartFrame:true,pricingDate:"2026-11-07"}),e=>e.code==="RUNWAY_PRICE_INVALID_INPUT");
});

test("Gemini Omni 1.2 auto-duration reserves the documented 15-second maximum",()=>{
  const estimate=estimateRunwayVideoCredits({model:"gemini_omni_flash_1.2",durationAuto:true,resolution:"720p",pricingDate:"2026-11-07"});
  assert.equal(estimate.estimatedCredits,105);
  assert.equal(estimate.durationAutoReservationSeconds,15);
  assert.equal(estimate.billable,false);
  assert.equal(estimate.settlementEligible,false);
  assert.throws(()=>estimateRunwayVideoCredits({model:"gemini_omni_flash_1.2",durationAuto:true,durationSeconds:5,resolution:"720p",pricingDate:"2026-11-07"}),e=>e.code==="RUNWAY_PRICE_INVALID_INPUT");
});

test("Gemini Omni 1.2 image-to-video pricing accepts first and optional last keyframes only",()=>{
  assert.equal(estimateRunwayVideoCredits({model:"gemini_omni_flash_1.2",durationSeconds:5,inputType:"image",hasStartFrame:true,referenceImageCount:1,resolution:"720p",pricingDate:"2026-11-07"}).estimatedCredits,37);
  assert.throws(()=>estimateRunwayVideoCredits({model:"gemini_omni_flash_1.2",durationSeconds:5,inputType:"image",hasStartFrame:true,referenceImageCount:2,resolution:"720p",pricingDate:"2026-11-07"}),e=>e.code==="RUNWAY_PRICE_INVALID_INPUT");
});

test("Seedance 2.5 4K preflight uses the documented 110 output and 57 input credits per second",()=>{
 const estimate=estimateRunwayVideoCredits({model:"seedance2_5",durationSeconds:5,resolution:"4k",inputVideoSeconds:10,pricingDate:date});
 assert.equal(estimate.estimatedCredits,1120);
 assert.equal(estimate.estimatedUsd,11.2);
});
test("Kling 3.0 4K pricing is independent of the optional audio toggle",()=>{
 const withAudio=estimateRunwayVideoCredits({model:"kling3.0_4k",durationSeconds:5,audio:true,pricingDate:date});
 const withoutAudio=estimateRunwayVideoCredits({model:"kling3.0_4k",durationSeconds:5,audio:false,pricingDate:date});
 assert.equal(withAudio.estimatedCredits,215);
 assert.equal(withoutAudio.estimatedCredits,215);
});


test("Seedance 2.5 reference audio and image counts are accepted without per-reference charges", () => {
 const baseline = estimateRunwayVideoCredits({
  model: "seedance2_5", durationSeconds: 5, resolution: "720p", pricingDate: date
 });
 const withFreeReferences = estimateRunwayVideoCredits({
  model: "seedance2_5", durationSeconds: 5, resolution: "720p",
  referenceImageCount: 30, referenceAudioCount: 10, pricingDate: date
 });
 assert.equal(withFreeReferences.estimatedCredits, baseline.estimatedCredits);
 assert.throws(() => estimateRunwayVideoCredits({
  model: "seedance2_5", durationSeconds: 5, resolution: "720p",
  referenceAudioCount: 11, pricingDate: date
 }), e => e.code === "RUNWAY_PRICE_INVALID_INPUT");
});

test("Seedance 2.5 pads 2-to-under-4-second reference videos before applying the input rate",()=>{
  const padded=estimateRunwayVideoCredits({
    model:"seedance2_5",durationSeconds:5,resolution:"720p",referenceVideoSeconds:2.5,pricingDate:"2026-12-11"
  });
  assert.equal(padded.estimatedCredits,213.75);
  assert.equal(padded.estimatedUsd,2.1375);
  assert.match(padded.formula,/4.25s billable reference video/);
  assert.equal(padded.billable,false);
  assert.equal(padded.settlementEligible,false);

  const boundary=estimateRunwayVideoCredits({
    model:"seedance2_5",durationSeconds:5,resolution:"720p",referenceVideoSeconds:4,pricingDate:"2026-12-11"
  });
  assert.equal(boundary.estimatedCredits,210);
  assert.throws(()=>estimateRunwayVideoCredits({
    model:"seedance2_5",durationSeconds:5,resolution:"720p",referenceVideoSeconds:1.99,pricingDate:"2026-12-11"
  }),error=>error.code==="RUNWAY_PRICE_INVALID_INPUT");
});

test("Seedance 2.5 applies the 30-second combined input cap after reference-video padding",()=>{
  const capped=estimateRunwayVideoCredits({
    model:"seedance2_5",durationSeconds:5,resolution:"720p",inputVideoSeconds:27,referenceVideoSeconds:3,pricingDate:"2026-12-11"
  });
  assert.equal(capped.estimatedCredits,600);
  assert.match(capped.formula,/min\(30s, 27s input \+ 4.25s billable reference video\)/);
});


test("Seedance 2.5 enforces the documented 4-to-30-second explicit duration range",()=>{
  assert.equal(estimateRunwayVideoCredits({
    model:"seedance2_5",durationSeconds:4,resolution:"720p",pricingDate:"2026-12-11"
  }).estimatedCredits,120);
  assert.throws(()=>estimateRunwayVideoCredits({
    model:"seedance2_5",durationSeconds:3.99,resolution:"720p",pricingDate:"2026-12-11"
  }),error=>error.code==="RUNWAY_PRICE_INVALID_INPUT");
  assert.equal(estimateRunwayVideoCredits({
    model:"seedance2_5",durationSeconds:30,resolution:"720p",pricingDate:"2026-12-11"
  }).estimatedCredits,900);
});

test("Seedance 2.5 auto duration reserves the documented 30-second maximum without treating it as settlement",()=>{
  const estimate=estimateRunwayVideoCredits({
    model:"seedance2_5",durationAuto:true,resolution:"1080p",pricingDate:"2026-12-11"
  });
  assert.equal(estimate.estimatedCredits,2040);
  assert.equal(estimate.estimatedUsd,20.4);
  assert.equal(estimate.durationAutoReservationSeconds,30);
  assert.equal(estimate.evidenceType,"published_price_estimate");
  assert.equal(estimate.billable,false);
  assert.equal(estimate.settlementEligible,false);

  const withReference=estimateRunwayVideoCredits({
    model:"seedance2_5",durationAuto:true,resolution:"1080p",referenceVideoSeconds:2.5,pricingDate:"2026-12-11"
  });
  assert.equal(withReference.estimatedCredits,2184.5);
  assert.equal(withReference.durationAutoReservationSeconds,30);

  assert.throws(()=>estimateRunwayVideoCredits({
    model:"seedance2_5",durationAuto:true,durationSeconds:5,resolution:"1080p",pricingDate:"2026-12-11"
  }),error=>error.code==="RUNWAY_PRICE_INVALID_INPUT");
  assert.throws(()=>estimateRunwayVideoCredits({
    model:"gen4.5",durationAuto:true,pricingDate:"2026-12-11"
  }),error=>error.code==="RUNWAY_PRICE_UNSUPPORTED_OPTION");
});


test("prices Kling 4.5 at the current dated 480p and 1080p rates",()=>{
  const draft=estimateRunwayVideoCredits({model:"kling_4_5",durationSeconds:5,resolution:"480p",pricingDate:"2026-12-14"});
  const direct=estimateRunwayVideoCredits({model:"kling_4_5",durationSeconds:5,resolution:"1080p",pricingDate:"2026-12-14"});
  assert.equal(draft.estimatedCredits,33);
  assert.equal(draft.estimatedUsd,0.33);
  assert.equal(direct.estimatedCredits,123);
  assert.equal(direct.estimatedUsd,1.23);
  assert.equal(direct.evidenceType,"published_price_estimate");
  assert.equal(direct.billable,false);
  assert.equal(direct.settlementEligible,false);
});

test("supports Kling 4.5 duration bounds and the 30-second automatic reservation",()=>{
  assert.equal(estimateRunwayVideoCredits({model:"kling_4_5",durationSeconds:3,resolution:"480p",pricingDate:"2026-12-14"}).estimatedCredits,20);
  assert.equal(estimateRunwayVideoCredits({model:"kling_4_5",durationSeconds:45,resolution:"1080p",pricingDate:"2026-12-14"}).estimatedCredits,1107);
  const automatic=estimateRunwayVideoCredits({model:"kling_4_5",durationAuto:true,resolution:"1080p",pricingDate:"2026-12-14"});
  assert.equal(automatic.durationAutoReservationSeconds,30);
  assert.equal(automatic.estimatedCredits,738);
  assert.throws(()=>estimateRunwayVideoCredits({model:"kling_4_5",durationSeconds:2,resolution:"480p",pricingDate:"2026-12-14"}),e=>e.code==="RUNWAY_PRICE_INVALID_INPUT");
  assert.throws(()=>estimateRunwayVideoCredits({model:"kling_4_5",durationSeconds:46,resolution:"1080p",pricingDate:"2026-12-14"}),e=>e.code==="RUNWAY_PRICE_INVALID_INPUT");
});

test("rejects unsupported Kling 4.5 resolutions, video-to-video and reference audio",()=>{
  assert.throws(()=>estimateRunwayVideoCredits({model:"kling_4_5",durationSeconds:5,resolution:"720p",pricingDate:"2026-12-14"}),e=>e.code==="RUNWAY_PRICE_INPUT_REQUIRED");
  assert.throws(()=>estimateRunwayVideoCredits({model:"kling_4_5",durationSeconds:5,resolution:"4k",pricingDate:"2026-12-14"}),e=>e.code==="RUNWAY_PRICE_INPUT_REQUIRED");
  assert.throws(()=>estimateRunwayVideoCredits({model:"kling_4_5",durationSeconds:5,resolution:"1080p",inputType:"video",inputVideoSeconds:5,pricingDate:"2026-12-14"}),e=>e.code==="RUNWAY_PRICE_UNSUPPORTED_OPTION");
  assert.throws(()=>estimateRunwayVideoCredits({model:"kling_4_5",durationSeconds:5,resolution:"1080p",referenceAudioCount:1,pricingDate:"2026-12-14"}),e=>e.code==="RUNWAY_PRICE_UNSUPPORTED_OPTION");
});

test("allows up to two Kling 4.5 image frames and refuses pre-release pricing dates",()=>{
  const quote=estimateRunwayVideoCredits({model:"kling_4_5",durationSeconds:5,resolution:"1080p",inputType:"image",hasStartFrame:true,referenceImageCount:1,pricingDate:"2026-12-14"});
  assert.equal(quote.estimatedCredits,123);
  assert.throws(()=>estimateRunwayVideoCredits({model:"kling_4_5",durationSeconds:5,resolution:"1080p",inputType:"image",hasStartFrame:true,referenceImageCount:2,pricingDate:"2026-12-14"}),e=>e.code==="RUNWAY_PRICE_UNSUPPORTED_OPTION");
  assert.throws(()=>estimateRunwayVideoCredits({model:"kling_4_5",durationSeconds:5,resolution:"1080p",pricingDate:"2026-12-13"}),e=>e.code==="RUNWAY_PRICE_DATE_UNAVAILABLE");
});


test("prices PixVerse V7 output and rounded combined reference-video duration from its 2026-12-15 release",()=>{
  const expected={ "480p":18, "720p":36, "1080p":72, "2k":134 };
  for(const [resolution,credits] of Object.entries(expected)) {
    const result=estimateRunwayVideoCredits({model:"pixverse_v7",durationSeconds:5,resolution,pricingDate:"2026-12-15"});
    assert.equal(result.estimatedCredits,credits);
    assert.equal(result.settlementEligible,false);
  }
  const referenced=estimateRunwayVideoCredits({model:"pixverse_v7",durationSeconds:5,resolution:"720p",referenceVideoSeconds:4.2,referenceVideoCount:1,pricingDate:"2026-12-16"});
  assert.equal(referenced.estimatedCredits,72);
  assert.match(referenced.formula,/5s output \+ 5s rounded combined input\/reference video/);
});

test("PixVerse V7 applies its 3-second minimum, 60-second maximum and no-charge image/audio references",()=>{
  assert.equal(estimateRunwayVideoCredits({model:"pixverse_v7",durationSeconds:3,resolution:"480p",pricingDate:"2026-12-15"}).estimatedCredits,11);
  assert.equal(estimateRunwayVideoCredits({model:"pixverse_v7",durationSeconds:3,resolution:"2k",pricingDate:"2026-12-15"}).estimatedCredits,80);
  const plain=estimateRunwayVideoCredits({model:"pixverse_v7",durationSeconds:5,resolution:"720p",pricingDate:"2026-12-15"});
  const refs=estimateRunwayVideoCredits({model:"pixverse_v7",durationSeconds:5,resolution:"720p",referenceImageCount:30,referenceAudioCount:5,pricingDate:"2026-12-15"});
  assert.equal(refs.estimatedCredits,plain.estimatedCredits);
  assert.throws(()=>estimateRunwayVideoCredits({model:"pixverse_v7",durationSeconds:2,resolution:"720p",pricingDate:"2026-12-15"}),e=>e.code==="RUNWAY_PRICE_INVALID_INPUT");
  assert.throws(()=>estimateRunwayVideoCredits({model:"pixverse_v7",durationSeconds:61,resolution:"720p",pricingDate:"2026-12-15"}),e=>e.code==="RUNWAY_PRICE_INVALID_INPUT");
  assert.throws(()=>estimateRunwayVideoCredits({model:"pixverse_v7",durationSeconds:5,resolution:"720p",pricingDate:"2026-12-14"}),e=>e.code==="RUNWAY_PRICE_DATE_UNAVAILABLE");
});

test("PixVerse V7 video-to-video enforces reference limits and combined 30-second input budget",()=>{
  const result=estimateRunwayVideoCredits({model:"pixverse_v7",durationSeconds:5,resolution:"720p",inputType:"video",inputVideoSeconds:3.4,referenceVideoSeconds:3.2,referenceVideoCount:4,pricingDate:"2026-12-15"});
  assert.equal(result.estimatedCredits,86);
  assert.throws(()=>estimateRunwayVideoCredits({model:"pixverse_v7",durationSeconds:5,resolution:"720p",inputType:"video",inputVideoSeconds:2.9,pricingDate:"2026-12-15"}),e=>e.code==="RUNWAY_PRICE_INPUT_REQUIRED");
  assert.throws(()=>estimateRunwayVideoCredits({model:"pixverse_v7",durationSeconds:5,resolution:"720p",inputType:"video",inputVideoSeconds:20,referenceVideoSeconds:10.1,pricingDate:"2026-12-15"}),e=>e.code==="RUNWAY_PRICE_INVALID_INPUT");
  assert.throws(()=>estimateRunwayVideoCredits({model:"pixverse_v7",durationSeconds:5,resolution:"720p",inputType:"video",inputVideoSeconds:5,referenceVideoCount:5,pricingDate:"2026-12-15"}),e=>e.code==="RUNWAY_PRICE_INVALID_INPUT");
});


test("PixVerse V7 audio toggle does not change the provider cost and must be boolean",()=>{
  const withAudio=estimateRunwayVideoCredits({model:"pixverse_v7",durationSeconds:5,resolution:"720p",audio:true,pricingDate:"2026-12-15"});
  const withoutAudio=estimateRunwayVideoCredits({model:"pixverse_v7",durationSeconds:5,resolution:"720p",audio:false,pricingDate:"2026-12-15"});
  assert.equal(withAudio.estimatedCredits,withoutAudio.estimatedCredits);
  assert.throws(()=>estimateRunwayVideoCredits({model:"pixverse_v7",durationSeconds:5,resolution:"720p",audio:"false",pricingDate:"2026-12-15"}),e=>e.code==="RUNWAY_PRICE_INVALID_INPUT");
});


test("prices HappyWan output and input/reference video at each documented resolution",()=>{
  const date="2026-12-16";
  const expected={ "480p":{output:25,input:65}, "720p":{output:50,input:130}, "1080p":{output:100,input:260} };
  for(const [resolution,rates] of Object.entries(expected)) {
    const output=estimateRunwayVideoCredits({model:"happywan",durationSeconds:5,resolution,pricingDate:date});
    const video=estimateRunwayVideoCredits({model:"happywan",durationSeconds:5,resolution,inputType:"video",inputVideoSeconds:3,referenceVideoSeconds:5,pricingDate:date});
    assert.equal(output.estimatedCredits,rates.output);
    assert.equal(video.estimatedCredits,rates.input);
    assert.equal(video.settlementEligible,false);
  }
});

test("prices HappyWan Prime output and input/reference video at its discounted input rates",()=>{
  const date="2026-12-16";
  const expected={ "480p":{output:34,input:66.64}, "720p":{output:70,input:137.2}, "1080p":{output:140,input:274.4} };
  for(const [resolution,rates] of Object.entries(expected)) {
    const output=estimateRunwayVideoCredits({model:"happywan_prime",durationSeconds:5,resolution,pricingDate:date});
    const video=estimateRunwayVideoCredits({model:"happywan_prime",durationSeconds:5,resolution,inputType:"video",inputVideoSeconds:3,referenceVideoSeconds:5,pricingDate:date});
    assert.equal(output.estimatedCredits,rates.output);
    assert.equal(video.estimatedCredits,rates.input);
  }
});

test("HappyWan enforces 2-to-45 second durations, video input and documented reference limits",()=>{
  const base={model:"happywan",resolution:"720p",pricingDate:"2026-12-16"};
  assert.equal(estimateRunwayVideoCredits({...base,durationSeconds:2}).estimatedCredits,20);
  assert.equal(estimateRunwayVideoCredits({...base,durationSeconds:2,pricingDate:"2026-12-07"}).estimatedCredits,20);
  assert.equal(estimateRunwayVideoCredits({...base,durationSeconds:45}).estimatedCredits,450);
  assert.throws(()=>estimateRunwayVideoCredits({...base,durationSeconds:1.99}),e=>e.code==="RUNWAY_PRICE_INVALID_INPUT");
  assert.throws(()=>estimateRunwayVideoCredits({...base,durationSeconds:46}),e=>e.code==="RUNWAY_PRICE_INVALID_INPUT");
  assert.throws(()=>estimateRunwayVideoCredits({...base,durationSeconds:5,pricingDate:"2026-12-06"}),e=>e.code==="RUNWAY_PRICE_DATE_UNAVAILABLE");
  assert.throws(()=>estimateRunwayVideoCredits({...base,durationSeconds:5,inputType:"video"}),e=>e.code==="RUNWAY_PRICE_INPUT_REQUIRED");
  assert.throws(()=>estimateRunwayVideoCredits({...base,durationSeconds:5,inputType:"text",inputVideoSeconds:3}),e=>e.code==="RUNWAY_PRICE_UNSUPPORTED_OPTION");
  assert.throws(()=>estimateRunwayVideoCredits({...base,durationSeconds:5,referenceImageCount:51}),e=>e.code==="RUNWAY_PRICE_INVALID_INPUT");
  assert.throws(()=>estimateRunwayVideoCredits({...base,durationSeconds:5,inputType:"image",referenceImageCount:50}),e=>e.code==="RUNWAY_PRICE_INVALID_INPUT");
  assert.equal(estimateRunwayVideoCredits({...base,durationSeconds:5,inputType:"image",referenceImageCount:49}).estimatedCredits,50);
  assert.throws(()=>estimateRunwayVideoCredits({...base,durationSeconds:5,referenceVideoCount:11}),e=>e.code==="RUNWAY_PRICE_INVALID_INPUT");
  assert.throws(()=>estimateRunwayVideoCredits({...base,durationSeconds:5,referenceAudioCount:11}),e=>e.code==="RUNWAY_PRICE_INVALID_INPUT");
});

test("HappyWan native audio is optional and does not alter its published video cost",()=>{
  const base={model:"happywan_prime",durationSeconds:5,resolution:"720p",pricingDate:"2026-12-16"};
  assert.equal(estimateRunwayVideoCredits({...base,audio:true}).estimatedCredits,70);
  assert.equal(estimateRunwayVideoCredits({...base,audio:false}).estimatedCredits,70);
  assert.throws(()=>estimateRunwayVideoCredits({...base,audio:"true"}),e=>e.code==="RUNWAY_PRICE_INVALID_INPUT");
});

 
test("HappyWan accepts documented image and audio references without adding reference charges",()=>{
  const base={model:"happywan",durationSeconds:5,resolution:"720p",pricingDate:"2026-12-16"};
  const plain=estimateRunwayVideoCredits(base);
  const refs=estimateRunwayVideoCredits({...base,referenceImageCount:50,referenceVideoCount:10,referenceAudioCount:10,audio:true});
  assert.equal(refs.estimatedCredits,plain.estimatedCredits);
  assert.equal(estimateRunwayVideoCredits({...base,audio:false}).estimatedCredits,plain.estimatedCredits);
  assert.throws(()=>estimateRunwayVideoCredits({...base,referenceAudioCount:11}),e=>e.code==="RUNWAY_PRICE_INVALID_INPUT");
});
