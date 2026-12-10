import test from "node:test";
import assert from "node:assert/strict";
import { timelineClipPreviewEffectValues, timelineClipPreviewFilter } from "../../src/core/timeline-playback.ts";

test("default clip effects leave the live preview unchanged",()=>{
 assert.equal(timelineClipPreviewFilter({metadata:{}}),"none");
 assert.deepEqual(timelineClipPreviewEffectValues({metadata:{}}),{brightness:0,contrast:1,saturation:1,intercept:0});
});

test("clip preview uses the same brightness, contrast and saturation bounds as FFmpeg",()=>{
 const clip={metadata:{timelineEffects:{brightness:0.12,contrast:1.2,saturation:0.8}}};
 assert.equal(timelineClipPreviewFilter(clip),"url(#ev-timeline-clip-effects)");
 assert.deepEqual(timelineClipPreviewEffectValues(clip),{brightness:0.12,contrast:1.2,saturation:0.8,intercept:0.020000000000000018});
});

test("invalid and out-of-range effect values are clamped before preview",()=>{
 const values=timelineClipPreviewEffectValues({metadata:{timelineEffects:{brightness:99,contrast:-2,saturation:"bad"}}});
 assert.equal(values.brightness,0.5);
 assert.equal(values.contrast,0.5);
 assert.equal(values.saturation,1);
 assert.equal(values.intercept,0.75);
});


test("live clip preview composes enabled named effect layers and ignores disabled layers",()=>{
 const values=timelineClipPreviewEffectValues({metadata:{timelineEffects:{layers:[
  {id:"warm",name:"Warm film",preset:"warm-film",enabled:true,brightness:0.02,contrast:1.08,saturation:1.12,denoise:0,sharpen:0.12},
  {id:"off",name:"Disabled",preset:"clean-detail",enabled:false,brightness:0,contrast:1,saturation:1,denoise:2,sharpen:0.4},
  {id:"mono",name:"Monochrome",preset:"monochrome",enabled:true,brightness:0,contrast:1.1,saturation:0,denoise:0,sharpen:0}
 ]}}});
 assert.ok(Math.abs(values.brightness-0.022)<1e-12);
 assert.ok(Math.abs(values.contrast-1.188)<1e-12);
 assert.equal(values.saturation,0);
 assert.ok(Math.abs(values.intercept-(-0.072))<1e-12);
 assert.equal(timelineClipPreviewFilter({metadata:{timelineEffects:{layers:[
  {id:"off",name:"Disabled",preset:"warm-film",enabled:false,brightness:0,contrast:1,saturation:1,denoise:0,sharpen:0}
 ]}}}),"none");
});


test("live preview blends effect layers toward neutral at selected strength",()=>{
 const values=timelineClipPreviewEffectValues({metadata:{timelineEffects:{layers:[
  {id:"half",name:"Half warm",preset:"warm-film",enabled:true,intensity:0.5,brightness:0.2,contrast:1.4,saturation:1.6,denoise:0,sharpen:0}
 ]}}});
 assert.ok(Math.abs(values.brightness-0.1)<1e-12);
 assert.ok(Math.abs(values.contrast-1.2)<1e-12);
 assert.ok(Math.abs(values.saturation-1.3)<1e-12);
});
