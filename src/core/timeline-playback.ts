import { evaluateSpeedCurve, sourceElapsedSeconds, type EditorialTimeline, type TimelineClip, type TimelineTrack } from "./timeline.ts";

export interface TimelinePlaybackItem {
  clipId: string;
  trackId: string;
  trackKind: TimelineTrack["kind"];
  trackIndex: number;
  assetId: string;
  timelineStartSeconds: number;
  timelineEndSeconds: number;
  mediaTimeSeconds: number;
  gainDb: number;
  speed: number;
  opacity: number;
  transitionGain:number;
}

export interface TimelinePlaybackFrame {
  playheadSeconds: number;
  durationSeconds: number;
  active: TimelinePlaybackItem[];
  activeVideo: TimelinePlaybackItem[];
  activeAudio: TimelinePlaybackItem[];
  activeImages: TimelinePlaybackItem[];
}

const positive = (value: number, fallback: number) =>
  Number.isFinite(value) && value > 0 ? value : fallback;

export function timelineDurationSeconds(timeline: EditorialTimeline): number {
  return Math.max(0, ...timeline.tracks.flatMap(track =>
    track.clips.map(clip => clip.timelineStart.value / clip.timelineStart.rate + clip.duration.value / clip.duration.rate)
  ));
}

export function frameToTimelineSeconds(frame: number, timeline: EditorialTimeline): number {
  const rate = positive(timeline.frameRate.numerator / timeline.frameRate.denominator, 24);
  return Math.max(0, Math.round(Number.isFinite(frame) ? frame : 0)) / rate;
}

export function timelineSecondsToFrame(seconds: number, timeline: EditorialTimeline): number {
  const rate = positive(timeline.frameRate.numerator / timeline.frameRate.denominator, 24);
  return Math.max(0, Math.round((Number.isFinite(seconds) ? seconds : 0) * rate));
}

export function clampTimelineFrame(frame: number, timeline: EditorialTimeline): number {
  return Math.min(timelineSecondsToFrame(timelineDurationSeconds(timeline), timeline), Math.max(0, Math.round(Number.isFinite(frame) ? frame : 0)));
}

export function timelineClipMediaTimeSeconds(clip: TimelineClip, timelineSeconds: number): number {
  const start = clip.timelineStart.value / clip.timelineStart.rate;
  const sourceStart = clip.sourceRange.start.value / clip.sourceRange.start.rate;
  const sourceDuration = clip.sourceRange.duration.value / clip.sourceRange.duration.rate;
  const elapsed = Math.max(0, timelineSeconds - start);
  const mediaOffset = Math.min(sourceDuration, sourceElapsedSeconds(clip, elapsed));
  return sourceStart + mediaOffset;
}

export function getTimelinePlaybackFrame(timeline: EditorialTimeline, playheadSeconds: number): TimelinePlaybackFrame {
  const durationSeconds = timelineDurationSeconds(timeline);
  const safeTime = Math.min(durationSeconds, Math.max(0, Number.isFinite(playheadSeconds) ? playheadSeconds : 0));
  const active: TimelinePlaybackItem[] = [];

  timeline.tracks.forEach((track, trackIndex) => {
    if (!track.enabled || track.kind === "caption") return;
    const enabledVideoClips=track.kind==="video"?track.clips.filter(item=>item.enabled).slice().sort((a,b)=>a.timelineStart.value/a.timelineStart.rate-b.timelineStart.value/b.timelineStart.rate):[];
    const enabledAudioClips=track.kind==="audio"?track.clips.filter(item=>item.enabled).slice().sort((a,b)=>a.timelineStart.value/a.timelineStart.rate-b.timelineStart.value/b.timelineStart.rate):[];
    for (const clip of track.clips) {
      if (!clip.enabled) continue;
      const start = clip.timelineStart.value / clip.timelineStart.rate;
      const end = start + clip.duration.value / clip.duration.rate;
      if (safeTime < start || safeTime >= end) continue;
      let opacity=1,transitionGain=1;
      if(track.kind==="video"){
        const index=enabledVideoClips.findIndex(item=>item.id===clip.id),previous=enabledVideoClips[index-1];
        const incomingTransition=previous?.transitionToNext;
        const outgoingTransition=clip.transitionToNext;
        const fadeIn=incomingTransition&&(incomingTransition.type==="dip-to-black"||incomingTransition.type==="crossfade")?incomingTransition.fadeFrames/(timeline.frameRate.numerator/timeline.frameRate.denominator):0;
        const fadeOut=outgoingTransition&&(outgoingTransition.type==="dip-to-black"||outgoingTransition.type==="crossfade")?outgoingTransition.fadeFrames/(timeline.frameRate.numerator/timeline.frameRate.denominator):0;
        if(fadeIn>0)opacity=Math.min(opacity,Math.max(0,Math.min(1,(safeTime-start)/fadeIn)));
        if(fadeOut>0)opacity=Math.min(opacity,Math.max(0,Math.min(1,(end-safeTime)/fadeOut)));
      }
      if(track.kind==="audio"){
        const index=enabledAudioClips.findIndex(item=>item.id===clip.id),previous=enabledAudioClips[index-1];
        const fadeIn=previous?.transitionToNext?.type==="crossfade"?previous.transitionToNext.fadeFrames/(timeline.frameRate.numerator/timeline.frameRate.denominator):0;
        const fadeOut=clip.transitionToNext?.type==="crossfade"?clip.transitionToNext.fadeFrames/(timeline.frameRate.numerator/timeline.frameRate.denominator):0;
        if(fadeIn>0)transitionGain=Math.min(transitionGain,Math.max(0,Math.min(1,(safeTime-start)/fadeIn)));
        if(fadeOut>0)transitionGain=Math.min(transitionGain,Math.max(0,Math.min(1,(end-safeTime)/fadeOut)));
      }
      active.push({
        clipId: clip.id,
        trackId: track.id,
        trackKind: track.kind,
        trackIndex,
        assetId: clip.assetId,
        timelineStartSeconds: start,
        timelineEndSeconds: end,
        mediaTimeSeconds: timelineClipMediaTimeSeconds(clip, safeTime),
        gainDb: Math.max(-60, Math.min(24, Number.isFinite(clip.gainDb) ? clip.gainDb! : 0)),
        speed: evaluateSpeedCurve(clip.speedCurve, safeTime-start, positive(clip.speed ?? 1, 1)),
        opacity,
        transitionGain,
      });
    }
  });

  active.sort((a, b) => a.trackIndex - b.trackIndex || a.timelineStartSeconds - b.timelineStartSeconds);
  return {
    playheadSeconds: safeTime,
    durationSeconds,
    active,
    activeVideo: active.filter(item => item.trackKind === "video"),
    activeAudio: active.filter(item => item.trackKind === "audio"),
    activeImages: active.filter(item => item.trackKind === "overlay"),
  };
}

export type TimelineClipPreviewEffectValues={brightness:number;contrast:number;saturation:number;intercept:number};

/** Keep preview color controls numerically aligned with FFmpeg's eq filter. */
export function timelineClipPreviewEffectValues(clip:Pick<TimelineClip,"metadata">,timeSeconds?:number):TimelineClipPreviewEffectValues {
  const metadata=clip.metadata||{};
  const effects=(metadata.timelineEffects&&typeof metadata.timelineEffects==="object"?metadata.timelineEffects:{}) as Record<string,unknown>;
  const bounded=(value:unknown,fallback:number,min:number,max:number)=>{
    const parsed=Number(value);
    return Math.max(min,Math.min(max,Number.isFinite(parsed)?parsed:fallback));
  };
  let brightness=bounded(effects.brightness,0,-0.5,0.5);
  let contrast=bounded(effects.contrast,1,0.5,2);
  let saturation=bounded(effects.saturation,1,0,2);
  let intercept=0.5*(1-contrast)+brightness;
  const segments=Array.isArray(metadata.timelineEffectSegments)?metadata.timelineEffectSegments as Array<{startSeconds?:unknown;endSeconds?:unknown;effects?:Record<string,unknown>}>:[];
  if(Number.isFinite(timeSeconds))for(const segment of segments){
    const start=Number(segment.startSeconds),end=Number(segment.endSeconds);
    const playhead=Number(timeSeconds);
    if(!Number.isFinite(playhead)||playhead<start||playhead>=end||!Number.isFinite(start)||!Number.isFinite(end)||end<=start)continue;
    const layer=segment.effects||{},layerBrightness=bounded(layer.brightness,0,-0.5,0.5),layerContrast=bounded(layer.contrast,1,0.5,2),layerSaturation=bounded(layer.saturation,1,0,2);
    intercept=intercept*layerContrast+0.5*(1-layerContrast)+layerBrightness;
    contrast*=layerContrast;saturation*=layerSaturation;
    brightness=intercept-0.5*(1-contrast);
  }
  return {brightness,contrast,saturation,intercept};
}

/** The SVG filter uses linear component transfer followed by saturation, matching FFmpeg eq semantics. */
export function timelineClipPreviewFilter(clip:Pick<TimelineClip,"metadata">,timeSeconds?:number):string {
  const {brightness,contrast,saturation}=timelineClipPreviewEffectValues(clip,timeSeconds);
  return brightness===0&&contrast===1&&saturation===1?"none":"url(#ev-timeline-clip-effects)";
}


export interface TimelinePreviewAssetRef {
  id:string;
  mediaType:string;
  derivativeOf?:string|null;
}

/** Prefer a source-linked video proxy only when it is present in the caller's authorized asset set. */
export function selectTimelinePreviewAsset<T extends TimelinePreviewAssetRef>(
  clip:Pick<TimelineClip,"metadata">,
  source:T,
  authorizedAssets:readonly T[],
):T {
  const proxyId=typeof clip.metadata?.proxyAssetId==="string"?clip.metadata.proxyAssetId:"";
  if(!proxyId)return source;
  const proxy=authorizedAssets.find(asset=>asset.id===proxyId&&asset.mediaType.startsWith("video/")&&asset.derivativeOf===source.id);
  return proxy||source;
}

/** Signed preview URLs must be renewed before their storage token expires. */
export function isTimelinePreviewUrlFresh(expiresAtMs:number,nowMs=Date.now(),minimumValidityMs=30_000):boolean {
  return Number.isFinite(expiresAtMs)&&Number.isFinite(nowMs)&&Number.isFinite(minimumValidityMs)&&
    minimumValidityMs>=0&&expiresAtMs>nowMs+minimumValidityMs;
}

/** Allow one authenticated signed-URL renewal per cloud asset during a preview session. */
export function shouldRetryTimelinePreviewUrl(
  mode:"local"|"cloud",assetId:string,attemptedAssetIds:readonly string[],
):boolean {
  return mode==="cloud"&&assetId.length>0&&!attemptedAssetIds.includes(assetId);
}

/** A failed derivative may fall back only to its own canonical source, once per preview session. */
export function shouldFallbackToTimelineSourcePreview(
  isProxy:boolean,sourceAssetId:string,proxyAssetId:string,unavailableProxyAssetIds:readonly string[],
):boolean {
  return isProxy&&sourceAssetId.length>0&&proxyAssetId.length>0&&
    sourceAssetId!==proxyAssetId&&!unavailableProxyAssetIds.includes(proxyAssetId);
}


export type DirectionalVideoTransitionType="wipeleft"|"wiperight"|"wipeup"|"wipedown"|"slideleft"|"slideright"|"slideup"|"slidedown";
export type DirectionalVideoTransitionRole="incoming"|"outgoing";
export interface DirectionalVideoTransitionPreviewStyle { clipPath:string; transform:string; }

/** Return deterministic browser-compositor styles for the directional FFmpeg transitions. */
export function directionalVideoTransitionPreviewStyle(
  type:string,progress:number,role:DirectionalVideoTransitionRole,
):DirectionalVideoTransitionPreviewStyle {
  const p=Math.max(0,Math.min(1,Number.isFinite(progress)?progress:0));
  if(type==="wipeleft"||type==="wiperight"||type==="wipeup"||type==="wipedown"){
    if(role==="outgoing")return {clipPath:"none",transform:"none"};
    const inset=(100*(1-p)).toFixed(3)+"%";
    const clipPath=type==="wipeleft"?"inset(0 0 0 "+inset+")":
      type==="wiperight"?"inset(0 "+inset+" 0 0)":
      type==="wipeup"?"inset(0 0 "+inset+" 0)":"inset("+inset+" 0 0 0)";
    return {clipPath,transform:"none"};
  }
  if(type==="slideleft")return {clipPath:"none",transform:role==="incoming"?"translateX("+(100*(1-p)).toFixed(3)+"%)":"translateX("+(-100*p).toFixed(3)+"%)"};
  if(type==="slideright")return {clipPath:"none",transform:role==="incoming"?"translateX("+(-100*(1-p)).toFixed(3)+"%)":"translateX("+(100*p).toFixed(3)+"%)"};
  if(type==="slideup")return {clipPath:"none",transform:role==="incoming"?"translateY("+(100*(1-p)).toFixed(3)+"%)":"translateY("+(-100*p).toFixed(3)+"%)"};
  if(type==="slidedown")return {clipPath:"none",transform:role==="incoming"?"translateY("+(-100*(1-p)).toFixed(3)+"%)":"translateY("+(100*p).toFixed(3)+"%)"};
  return {clipPath:"none",transform:"none"};
}
