const clamp=(value,min,max)=>Math.max(min,Math.min(max,Number.isFinite(Number(value))?Number(value):0));
const segmentValue=(value,min,max,fallback)=>clamp(value??fallback,min,max);

/**
 * Compile non-destructive clip-wide and moment-scoped visual effects.
 * Segment values are numeric and bounded; no user-provided text enters FFmpeg.
 * Segment time is clip-local seconds, after source trim and PTS reset.
 */
export function buildTimelineClipEffects(metadata={}){
 const safe=metadata&&typeof metadata==="object"?metadata:{};
 const effects=safe.timelineEffects&&typeof safe.timelineEffects==="object"?safe.timelineEffects:{};
 const brightness=clamp(effects.brightness??0,-0.5,0.5);
 const contrast=clamp(effects.contrast??1,0.5,2);
 const saturation=clamp(effects.saturation??1,0,2);
 const denoise=clamp(effects.denoise??0,0,10);
 const sharpen=clamp(effects.sharpen??0,0,1);
 const preScale=[],postScale=[],segments=[];
 if(brightness!==0||contrast!==1||saturation!==1)preScale.push("eq=brightness="+brightness.toFixed(3)+":contrast="+contrast.toFixed(3)+":saturation="+saturation.toFixed(3));
 if(denoise>0)preScale.push("hqdn3d="+denoise.toFixed(2)+":"+denoise.toFixed(2)+":"+Math.max(0.5,denoise*4).toFixed(2)+":"+Math.max(0.5,denoise*4).toFixed(2));
 if(sharpen>0)postScale.push("unsharp=5:5:"+sharpen.toFixed(2)+":3:3:0");
 const requested=Array.isArray(safe.timelineEffectSegments)?safe.timelineEffectSegments:[];
 if(requested.length>24)throw new Error("A clip can contain at most 24 moment effect layers.");
 for(let index=0;index<requested.length;index++){
  const item=requested[index];
  if(!item||typeof item!=="object"||Array.isArray(item))throw new Error("Moment effect layer "+(index+1)+" is invalid.");
  const start=Number(item.startSeconds),end=Number(item.endSeconds);
  if(!Number.isFinite(start)||!Number.isFinite(end)||start<0||end<=start||end>86400)
   throw new Error("Moment effect layer "+(index+1)+" requires a valid clip-local time range.");
  const values=item.effects&&typeof item.effects==="object"?item.effects:{};
  const b=segmentValue(values.brightness,-0.5,0.5,0);
  const c=segmentValue(values.contrast,0.5,2,1);
  const sat=segmentValue(values.saturation,0,2,1);
  const sharp=segmentValue(values.sharpen,0,1,0);
  const enable=":enable='between(t,"+start.toFixed(6)+","+end.toFixed(6)+")'";
  if(b!==0||c!==1||sat!==1){
   preScale.push("eq=brightness="+b.toFixed(3)+":contrast="+c.toFixed(3)+":saturation="+sat.toFixed(3)+enable);
  }
  if(sharp>0)postScale.push("unsharp=5:5:"+sharp.toFixed(2)+":3:3:0"+enable);
  segments.push(Object.freeze({id:String(item.id||"moment-"+(index+1)),startSeconds:start,endSeconds:end,effects:Object.freeze({brightness:b,contrast:c,saturation:sat,sharpen:sharp})}));
 }
 return Object.freeze({preScale:Object.freeze(preScale),postScale:Object.freeze(postScale),enabled:preScale.length+postScale.length>0,segmentCount:segments.length,segments:Object.freeze(segments)});
}
