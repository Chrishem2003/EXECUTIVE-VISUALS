import test from "node:test";
import assert from "node:assert/strict";
import { buildTimelineClipEffects } from "../timeline-clip-effects.mjs";

test("timeline clip effects compile an empty layer to no filters",()=>{
 assert.deepEqual(buildTimelineClipEffects({}),{preScale:[],postScale:[],enabled:false,segmentCount:0,segments:[]});
});

test("timeline clip effects compile bounded deterministic color, denoise and sharpen filters",()=>{
 const result=buildTimelineClipEffects({timelineEffects:{brightness:0.12,contrast:1.2,saturation:0.8,denoise:2,sharpen:0.6}});
 assert.equal(result.enabled,true);
 assert.deepEqual(result.preScale,["eq=brightness=0.120:contrast=1.200:saturation=0.800","hqdn3d=2.00:2.00:8.00:8.00"]);
 assert.deepEqual(result.postScale,["unsharp=5:5:0.60:3:3:0"]);
});

test("timeline clip effects clamp unsafe numeric values and never accept filter text",()=>{
 const result=buildTimelineClipEffects({timelineEffects:{brightness:"0.5,drawtext=text=INJECT",contrast:99,saturation:-5,denoise:999,sharpen:99}});
 assert.deepEqual(result.preScale,["eq=brightness=0.000:contrast=2.000:saturation=0.000","hqdn3d=10.00:10.00:40.00:40.00"]);
 assert.deepEqual(result.postScale,["unsharp=5:5:1.00:3:3:0"]);
});


test("moment-scoped effect layers compile to clip-local FFmpeg enable windows",()=>{
 const result=buildTimelineClipEffects({timelineEffectSegments:[
  {id:"relight-1",startSeconds:1.25,endSeconds:3.5,effects:{brightness:0.2,contrast:1.15,saturation:0.8,sharpen:0.4}},
  {id:"detail-2",startSeconds:2,endSeconds:4,effects:{brightness:-0.1,contrast:1,saturation:1,sharpen:0.7}}
 ]});
 assert.deepEqual(result.preScale,[
  "eq=brightness=0.200:contrast=1.150:saturation=0.800:enable='between(t,1.250000,3.500000)'",
  "eq=brightness=-0.100:contrast=1.000:saturation=1.000:enable='between(t,2.000000,4.000000)'"
 ]);
 assert.deepEqual(result.postScale,[
  "unsharp=5:5:0.40:3:3:0:enable='between(t,1.250000,3.500000)'",
  "unsharp=5:5:0.70:3:3:0:enable='between(t,2.000000,4.000000)'"
 ]);
 assert.equal(result.segmentCount,2);
 assert.equal(result.enabled,true);
 assert.deepEqual(result.segments.map(x=>x.id),["relight-1","detail-2"]);
});

test("moment effect layers compose with clip-wide effects and clamp unsafe numeric values",()=>{
 const result=buildTimelineClipEffects({
  timelineEffects:{brightness:0.1,contrast:1.1,saturation:0.9,denoise:1,sharpen:0.2},
  timelineEffectSegments:[{id:"unsafe",startSeconds:0,endSeconds:2,effects:{brightness:"0.4,drawtext=text=INJECT",contrast:99,saturation:-4,sharpen:99}}]
 });
 assert.deepEqual(result.preScale,[
  "eq=brightness=0.100:contrast=1.100:saturation=0.900",
  "hqdn3d=1.00:1.00:4.00:4.00",
  "eq=brightness=0.000:contrast=2.000:saturation=0.000:enable='between(t,0.000000,2.000000)'"
 ]);
 assert.equal(result.postScale[0],"unsharp=5:5:0.20:3:3:0");
 assert.equal(result.postScale[1],"unsharp=5:5:1.00:3:3:0:enable='between(t,0.000000,2.000000)'");
});

test("moment effect layer count and time windows are bounded",()=>{
 assert.throws(()=>buildTimelineClipEffects({timelineEffectSegments:Array.from({length:25},(_,i)=>({id:String(i),startSeconds:0,endSeconds:1,effects:{}}))}),/at most 24/i);
 assert.throws(()=>buildTimelineClipEffects({timelineEffectSegments:[{startSeconds:2,endSeconds:2,effects:{brightness:0.1}}]}),/valid clip-local time range/i);
 assert.throws(()=>buildTimelineClipEffects({timelineEffectSegments:[{startSeconds:-1,endSeconds:2,effects:{brightness:0.1}}]}),/valid clip-local time range/i);
 assert.throws(()=>buildTimelineClipEffects({timelineEffectSegments:[{startSeconds:0,endSeconds:86401,effects:{brightness:0.1}}]}),/valid clip-local time range/i);
});
