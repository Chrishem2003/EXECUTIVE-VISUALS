import test from "node:test";
import assert from "node:assert/strict";
import {
 appendTimelineEffectLayer,createTimelineEffectLayer,normalizeTimelineEffectLayers,
 removeTimelineEffectLayer,toggleTimelineEffectLayer,moveTimelineEffectLayer
} from "../../src/core/timeline-effect-stack.ts";

test("effect presets create bounded, named and independently enabled layers",()=>{
 const layer=createTimelineEffectLayer("layer-warm","warm-film");
 assert.equal(layer.id,"layer-warm");
 assert.equal(layer.name,"Warm film");
 assert.equal(layer.enabled,true);
 assert.equal(layer.intensity,1);
 assert.equal(layer.brightness,0.02);
 assert.equal(layer.preset,"warm-film");
 assert.deepEqual(normalizeTimelineEffectLayers([layer]),[layer]);
});

test("effect stack appends in order, toggles without deleting and removes only the selected layer",()=>{
 const warm=createTimelineEffectLayer("warm","warm-film");
 const mono=createTimelineEffectLayer("mono","monochrome");
 const first=appendTimelineEffectLayer([],warm);
 const stacked=appendTimelineEffectLayer(first,mono);
 assert.deepEqual(stacked.map(layer=>layer.id),["warm","mono"]);
 const toggled=toggleTimelineEffectLayer(stacked,"warm");
 assert.equal(toggled[0].enabled,false);
 assert.equal(toggled[1].enabled,true);
 const removed=removeTimelineEffectLayer(toggled,"mono");
 assert.deepEqual(removed.map(layer=>layer.id),["warm"]);
 assert.equal(removed[0].enabled,false);
});

test("effect stack enforces a maximum of twelve layers and unique identifiers",()=>{
 const layers=Array.from({length:12},(_,index)=>createTimelineEffectLayer("layer-"+index,"warm-film"));
 assert.equal(normalizeTimelineEffectLayers(layers).length,12);
 assert.throws(()=>appendTimelineEffectLayer(layers,createTimelineEffectLayer("layer-13","cool-cinema")),/at most 12/i);
 assert.throws(()=>appendTimelineEffectLayer(layers,createTimelineEffectLayer("layer-0","cool-cinema")),/already exists/i);
});

test("effect stack rejects malformed identities, presets, state and out-of-range values",()=>{
 const layer=createTimelineEffectLayer("layer","warm-film");
 const invalid=[
  {...layer,id:""},
  {...layer,name:""},
  {...layer,preset:"invented"},
  {...layer,enabled:"yes"},
  {...layer,intensity:-0.1},
  {...layer,intensity:1.1},
  {...layer,intensity:"0.5"},
  {...layer,brightness:1},
  {...layer,contrast:3},
  {...layer,saturation:-1},
  {...layer,denoise:11},
  {...layer,sharpen:2}
 ];
 for(const item of invalid)assert.throws(()=>normalizeTimelineEffectLayers([item]));
 assert.throws(()=>normalizeTimelineEffectLayers("not-an-array"));
 assert.throws(()=>normalizeTimelineEffectLayers([layer,layer]),/unique/i);
});

test("effect stack refuses removal or toggling of an unknown layer",()=>{
 const layers=[createTimelineEffectLayer("known","clean-detail")];
 assert.throws(()=>removeTimelineEffectLayer(layers,"missing"),/not found/i);
 assert.throws(()=>toggleTimelineEffectLayer(layers,"missing"),/not found/i);
});


test("effect stack reorders layers without changing their identities or settings",()=>{
 const layers=[
  createTimelineEffectLayer("warm","warm-film"),
  createTimelineEffectLayer("mono","monochrome"),
  createTimelineEffectLayer("clean","clean-detail")
 ];
 const moved=moveTimelineEffectLayer(layers,"clean","up");
 assert.deepEqual(moved.map(layer=>layer.id),["warm","clean","mono"]);
 assert.deepEqual(moved[1],layers[2]);
 assert.deepEqual(moveTimelineEffectLayer(moved,"warm","up").map(layer=>layer.id),["warm","clean","mono"]);
 assert.deepEqual(moveTimelineEffectLayer(moved,"mono","down").map(layer=>layer.id),["warm","clean","mono"]);
 assert.throws(()=>moveTimelineEffectLayer(moved,"missing","up"),/not found/i);
});

test("legacy saved effect layers default to full strength without losing settings",()=>{
 const legacy={...createTimelineEffectLayer("legacy","warm-film")};delete legacy.intensity;
 const normalized=normalizeTimelineEffectLayers([legacy]);
 assert.equal(normalized[0].intensity,1);
 assert.equal(normalized[0].brightness,legacy.brightness);
});
