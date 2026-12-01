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


test("moment-scoped effects change live preview only inside their clip-local time windows",()=>{
 const clip={metadata:{timelineEffects:{brightness:0.05,contrast:1.1,saturation:0.9},timelineEffectSegments:[
  {id:"relight",startSeconds:2,endSeconds:4,effects:{brightness:0.2,contrast:1.2,saturation:0.8,sharpen:0.4}}
 ]}};
 const outside=timelineClipPreviewEffectValues(clip,1);
 assert.equal(outside.brightness,0.05);
 assert.equal(outside.contrast,1.1);
 assert.equal(outside.saturation,0.9);
 assert.ok(Math.abs(outside.intercept)<1e-12);
 const inside=timelineClipPreviewEffectValues(clip,3);
 assert.equal(inside.contrast,1.32);
 assert.equal(inside.saturation,0.7200000000000001);
 assert.ok(Math.abs(inside.intercept-0.1)<1e-9);
 assert.ok(Math.abs(inside.brightness-0.26)<1e-9);
 assert.equal(timelineClipPreviewFilter(clip,1),"url(#ev-timeline-clip-effects)");
 assert.equal(timelineClipPreviewFilter({metadata:{timelineEffectSegments:clip.metadata.timelineEffectSegments}},1),"none");
 assert.equal(timelineClipPreviewFilter({metadata:{timelineEffectSegments:clip.metadata.timelineEffectSegments}},3),"url(#ev-timeline-clip-effects)");
});

test("moment preview ignores malformed and out-of-range effect windows",()=>{
 const clip={metadata:{timelineEffectSegments:[
  {startSeconds:3,endSeconds:2,effects:{brightness:0.5}},
  {startSeconds:0,endSeconds:5,effects:{brightness:0.1,contrast:1.1,saturation:1.2}}
 ]}};
 const values=timelineClipPreviewEffectValues(clip,2);
 assert.equal(values.brightness,0.1);
 assert.equal(values.contrast,1.1);
 assert.equal(values.saturation,1.2);
});
