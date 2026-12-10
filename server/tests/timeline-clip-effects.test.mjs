import test from "node:test";
import assert from "node:assert/strict";
import { buildTimelineClipEffects } from "../timeline-clip-effects.mjs";

test("timeline clip effects compile an empty layer to no filters",()=>{
 assert.deepEqual(buildTimelineClipEffects({}),{preScale:[],postScale:[],enabled:false});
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


test("timeline clip effects compile enabled named layers in stack order without flattening source media",()=>{
 const result=buildTimelineClipEffects({timelineEffects:{layers:[
  {id:"warm",name:"Warm film",preset:"warm-film",enabled:true,brightness:0.02,contrast:1.08,saturation:1.12,denoise:0,sharpen:0.12},
  {id:"mono",name:"Monochrome",preset:"monochrome",enabled:true,brightness:0,contrast:1.1,saturation:0,denoise:0,sharpen:0.08},
  {id:"disabled",name:"Disabled layer",preset:"clean-detail",enabled:false,brightness:0,contrast:1,saturation:1,denoise:1.5,sharpen:0.3}
 ]}});
 assert.deepEqual(result.preScale,[
  "eq=brightness=0.020:contrast=1.080:saturation=1.120",
  "eq=brightness=0.000:contrast=1.100:saturation=0.000"
 ]);
 assert.deepEqual(result.postScale,["unsharp=5:5:0.12:3:3:0","unsharp=5:5:0.08:3:3:0"]);
 assert.equal(result.enabled,true);
});

test("timeline clip effects preserve legacy controls alongside a new effect stack",()=>{
 const result=buildTimelineClipEffects({timelineEffects:{
  brightness:0.1,contrast:1.2,saturation:0.9,
  layers:[{id:"denoise",name:"Clean detail",preset:"clean-detail",enabled:true,brightness:0,contrast:1,saturation:1,denoise:2,sharpen:0.25}]
 }});
 assert.deepEqual(result.preScale,[
  "eq=brightness=0.100:contrast=1.200:saturation=0.900",
  "hqdn3d=2.00:2.00:8.00:8.00"
 ]);
 assert.deepEqual(result.postScale,["unsharp=5:5:0.25:3:3:0"]);
});

test("timeline clip effects reject malformed, duplicate, oversized and unsafe layers",()=>{
 const base={id:"layer-1",name:"Safe layer",preset:"warm-film",enabled:true,brightness:0,contrast:1,saturation:1,denoise:0,sharpen:0};
 for(const layers of [
  "not-an-array",
  Array.from({length:13},(_,index)=>({...base,id:"layer-"+index})),
  [base,{...base}],
  [{...base,brightness:"0.2,drawtext=text=INJECT"}],
  [{...base,sharpen:4}],
  [{...base,enabled:"yes"}],
  [{...base,name:""}],
  [{...base,preset:"arbitrary-filter"}]
 ]){
  assert.throws(()=>buildTimelineClipEffects({timelineEffects:{layers}}),error=>error.code==="INVALID_TIMELINE_EFFECT_STACK");
 }
});

test("disabled effect layers do not add filters and an empty stack remains render-neutral",()=>{
 const result=buildTimelineClipEffects({timelineEffects:{layers:[
  {id:"off",name:"Off",preset:"warm-film",enabled:false,brightness:0.2,contrast:1.2,saturation:1.2,denoise:1,sharpen:0.4}
 ]}});
 assert.deepEqual(result,{preScale:[],postScale:[],enabled:false});
});


test("effect layer strength blends presets toward neutral FFmpeg settings",()=>{
 const result=buildTimelineClipEffects({timelineEffects:{layers:[
  {id:"warm-half",name:"Warm film",preset:"warm-film",enabled:true,intensity:0.5,brightness:0.2,contrast:1.4,saturation:1.6,denoise:2,sharpen:0.8}
 ]}});
 assert.deepEqual(result.preScale,[
  "eq=brightness=0.100:contrast=1.200:saturation=1.300",
  "hqdn3d=1.00:1.00:4.00:4.00"
 ]);
 assert.deepEqual(result.postScale,["unsharp=5:5:0.40:3:3:0"]);
 assert.throws(()=>buildTimelineClipEffects({timelineEffects:{layers:[
  {id:"bad",name:"Bad",preset:"warm-film",enabled:true,intensity:2,brightness:0,contrast:1,saturation:1,denoise:0,sharpen:0}
 ]}}),error=>error.code==="INVALID_TIMELINE_EFFECT_STACK");
});
