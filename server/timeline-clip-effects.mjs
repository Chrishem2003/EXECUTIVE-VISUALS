const clamp=(value,min,max)=>Math.max(min,Math.min(max,Number.isFinite(Number(value))?Number(value):0));
const fail=(message)=>Object.assign(new Error(message),{code:"INVALID_TIMELINE_EFFECT_STACK"});
const PRESETS=new Set(["warm-film","cool-cinema","monochrome","soft-highlight","clean-detail","night-scene"]);

function compileLayer(effects,preScale,postScale,label,strength=1){
 const amount=clamp(strength,0,1);
 const brightness=clamp(effects.brightness??0,-0.5,0.5)*amount;
 const contrast=1+(clamp(effects.contrast??1,0.5,2)-1)*amount;
 const saturation=1+(clamp(effects.saturation??1,0,2)-1)*amount;
 const denoise=clamp(effects.denoise??0,0,10)*amount;
 const sharpen=clamp(effects.sharpen??0,0,1)*amount;
 if(brightness!==0||contrast!==1||saturation!==1)
  preScale.push("eq=brightness="+brightness.toFixed(3)+":contrast="+contrast.toFixed(3)+":saturation="+saturation.toFixed(3));
 if(denoise>0)
  preScale.push("hqdn3d="+denoise.toFixed(2)+":"+denoise.toFixed(2)+":"+Math.max(0.5,denoise*4).toFixed(2)+":"+Math.max(0.5,denoise*4).toFixed(2));
 if(sharpen>0)postScale.push("unsharp=5:5:"+sharpen.toFixed(2)+":3:3:0");
}

/**
 * Compile legacy clip controls and an ordered, bounded stack of named effects.
 * Layer values are data only: no user-supplied text is ever interpolated into
 * FFmpeg filter syntax. Invalid stacks fail the render instead of being ignored.
 */
export function buildTimelineClipEffects(metadata={}){
 const effects=metadata&&typeof metadata==="object"&&metadata.timelineEffects&&typeof metadata.timelineEffects==="object"?metadata.timelineEffects:{};
 const preScale=[],postScale=[];
 compileLayer(effects,preScale,postScale,"base");

 if(effects.layers!==undefined){
  if(!Array.isArray(effects.layers)||effects.layers.length>12)throw fail("A timeline clip can contain at most 12 effect layers.");
  const ids=new Set();
  for(const layer of effects.layers){
   if(!layer||typeof layer!=="object"||Array.isArray(layer)||typeof layer.id!=="string"||!layer.id.trim()||layer.id.length>160||ids.has(layer.id)||
      typeof layer.name!=="string"||!layer.name.trim()||layer.name.length>80||
      typeof layer.preset!=="string"||!PRESETS.has(layer.preset)||typeof layer.enabled!=="boolean")throw fail("Timeline effect layer identity or state is invalid.");
   ids.add(layer.id);
   for(const [key,min,max] of [["brightness",-0.5,0.5],["contrast",0.5,2],["saturation",0,2],["denoise",0,10],["sharpen",0,1]]){
    if(typeof layer[key]!=="number"||!Number.isFinite(layer[key])||layer[key]<min||layer[key]>max)throw fail("Timeline effect layer "+key+" is outside its supported range.");
   }
   const intensity=layer.intensity===undefined?1:layer.intensity;
   if(typeof intensity!=="number"||!Number.isFinite(intensity)||intensity<0||intensity>1)throw fail("Timeline effect layer intensity is outside its supported range.");
   if(layer.enabled)compileLayer(layer,preScale,postScale,layer.name,intensity);
  }
 }
 return Object.freeze({
  preScale:Object.freeze(preScale),postScale:Object.freeze(postScale),
  enabled:preScale.length+postScale.length>0
 });
}
