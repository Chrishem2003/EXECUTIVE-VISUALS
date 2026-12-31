const seconds=time=>{
 const value=Number(time?.value),rate=Number(time?.rate);
 return Number.isFinite(value)&&Number.isFinite(rate)&&rate>0?value/rate:null;
};
const finiteRange=item=>Number.isFinite(item?.startSeconds)&&Number.isFinite(item?.endSeconds)&&item.startSeconds>=0&&item.endSeconds>item.startSeconds;
const roundSeconds=value=>Math.round(value*1_000_000)/1_000_000;
const roundFrame=value=>Math.max(0,Math.round(value));
const speedAt=(curve,time,fallback)=>{
 if(!Array.isArray(curve)||!curve.length)return fallback;
 if(time<=curve[0].timeSeconds)return curve[0].speed;
 for(let i=1;i<curve.length;i++){
  const left=curve[i-1],right=curve[i];
  if(time<=right.timeSeconds){
   const span=right.timeSeconds-left.timeSeconds;
   return span<=0?right.speed:left.speed+(right.speed-left.speed)*(time-left.timeSeconds)/span;
  }
 }
 return curve[curve.length-1].speed;
};
const integrateSpeed=(curve,duration,fallback)=>{
 if(!curve?.length)return duration*fallback;
 const boundaries=[0,...curve.map(point=>point.timeSeconds).filter(time=>time>0&&time<duration),duration].sort((a,b)=>a-b);
 let source=0;
 for(let i=1;i<boundaries.length;i++){
  const left=boundaries[i-1],right=boundaries[i];
  source+=(speedAt(curve,left,fallback)+speedAt(curve,right,fallback))*.5*(right-left);
 }
 return source;
};
const timelineElapsedForSource=(clip,sourceElapsed)=>{
 const target=Math.max(0,Math.min(clip.sourceDuration,sourceElapsed));
 let low=0,high=clip.timelineDuration;
 for(let i=0;i<48;i++){
  const middle=(low+high)/2;
  if(integrateSpeed(clip.speedCurve,middle,clip.speed)<target)low=middle;else high=middle;
 }
 return (low+high)/2;
};
const validSpeedCurve=(curve,duration)=>{
 if(curve===undefined||curve===null||(Array.isArray(curve)&&curve.length===0))return true;
 if(!Array.isArray(curve)||curve.length<1||curve.length>64)return false;
 let previous=-Infinity;
 for(const point of curve){
  if(!point||!Number.isFinite(point.timeSeconds)||!Number.isFinite(point.speed)||point.timeSeconds<0||point.timeSeconds>duration||point.timeSeconds<=previous||point.speed<0.25||point.speed>4)return false;
  previous=point.timeSeconds;
 }
 return true;
};
export function buildCreativeQualityTimelineMap({report={},timeline,sourceAssetId,maxMappings=1000}={}){
 if(!timeline||!Array.isArray(timeline.tracks)||!timeline.frameRate)return {schemaVersion:1,status:"timeline_unavailable",mappings:[],unmapped:[],limitations:["A valid timeline and frame rate are required to map media findings to clips."]};
 if(typeof sourceAssetId!=="string"||!sourceAssetId.trim()||sourceAssetId.length>256)return {schemaVersion:1,status:"source_asset_required",mappings:[],unmapped:[],limitations:["An authorized source asset ID is required to prevent findings from being attributed to unrelated clips."]};
 sourceAssetId=sourceAssetId.trim();
 if(timeline.tracks.length>200||!Array.isArray(report.findings)||report.findings.length>5000)return {schemaVersion:1,status:"timeline_invalid",mappings:[],unmapped:[],limitations:["Timeline track or quality finding count exceeds supported safety limits."]};
 const numerator=Number(timeline.frameRate.numerator),denominator=Number(timeline.frameRate.denominator),fps=numerator/denominator;
 if(!Number.isFinite(fps)||fps<=0||fps>240||!Number.isSafeInteger(maxMappings)||maxMappings<1||maxMappings>5000)return {schemaVersion:1,status:"timeline_invalid",mappings:[],unmapped:[],limitations:["Timeline frame rate or mapping limit is invalid."]};
 const clips=[];let clipCount=0;
 for(const track of timeline.tracks){
  if(track?.enabled===false)continue;
  if(!Array.isArray(track?.clips))continue;
  for(const clip of track.clips){
   clipCount++;
   if(clipCount>5000)return {schemaVersion:1,status:"timeline_invalid",mappings:[],unmapped:[],limitations:["Timeline exceeds the 5,000 clip safety limit."]};
   if(clip?.enabled===false||clip.assetId!==sourceAssetId)continue;
   const timelineStart=seconds(clip.timelineStart),timelineDuration=seconds(clip.duration),sourceStart=seconds(clip.sourceRange?.start),sourceDuration=seconds(clip.sourceRange?.duration),speed=Number(clip.speed??1);
   if(!clip.id||![timelineStart,timelineDuration,sourceStart,sourceDuration,speed].every(Number.isFinite)||timelineStart<0||timelineDuration<=0||sourceStart<0||sourceDuration<=0||speed<0.25||speed>4||!validSpeedCurve(clip.speedCurve,timelineDuration))continue;
   const effectiveSourceDuration=integrateSpeed(clip.speedCurve,timelineDuration,speed);
   if(Math.abs(effectiveSourceDuration-sourceDuration)>Math.max(0.001,0.5/Number(clip.sourceRange.duration.rate)))continue;
   clips.push({trackId:track.id||null,trackKind:track.kind||null,clipId:clip.id,assetId:clip.assetId,timelineStart,timelineDuration,sourceStart,sourceDuration,speed,speedCurve:clip.speedCurve||null,effectiveSourceDuration});
  }
 }
 const findings=Array.isArray(report.findings)?report.findings:[];
 const mappings=[],unmapped=[];
 const assetWideAudioCodes=new Set(["AUDIO_CLIPPING","AUDIO_PEAK_NEAR_FULL_SCALE","AUDIO_TRUE_PEAK_NEAR_CEILING"]);
 for(const finding of findings){
  if(!finiteRange(finding)&&assetWideAudioCodes.has(finding?.code)){
   const audioMatches=clips.filter(clip=>clip.trackKind==="audio");
   if(!audioMatches.length){unmapped.push({code:finding.code,reason:"no_matching_audio_track_clip_for_source_asset"});continue;}
   for(const clip of audioMatches){
    if(mappings.length>=maxMappings)return {schemaVersion:1,status:"mapping_limit_exceeded",mappings:[],unmapped:[{reason:"mapping_limit_exceeded",limit:maxMappings}],limitations:["No partial mapping is returned when the safety limit is exceeded."]};
    const start=clip.timelineStart,end=start+clip.timelineDuration;
    mappings.push({code:finding.code,severity:finding.severity||"warning",trackId:clip.trackId,trackKind:clip.trackKind,clipId:clip.clipId,assetId:clip.assetId,sourceRange:{startSeconds:roundSeconds(clip.sourceStart),endSeconds:roundSeconds(clip.sourceStart+clip.sourceDuration)},timelineRange:{startSeconds:roundSeconds(start),endSeconds:roundSeconds(end),startFrame:roundFrame(start*fps),endFrame:roundFrame(end*fps)},playback:{speed:clip.speed,speedCurve:clip.speedCurve||null},message:typeof finding.message==="string"?finding.message.slice(0,500):null,suggestedAction:report.qualityGate?.recommendations?.find(item=>item.code===finding.code)?.action||"Inspect the complete audio clip and its delivery headroom before adjusting gain."});
   }
   continue;
  }
  if(!finiteRange(finding)){unmapped.push({code:finding?.code||"UNKNOWN_QUALITY_FINDING",reason:"finding_has_no_source_time_range"});continue;}
  const matches=clips.filter(clip=>finding.startSeconds<clip.sourceStart+clip.sourceDuration&&finding.endSeconds>clip.sourceStart);
  if(!matches.length){unmapped.push({code:finding.code||"UNKNOWN_QUALITY_FINDING",startSeconds:finding.startSeconds,endSeconds:finding.endSeconds,reason:"no_matching_clip_for_source_asset"});continue;}
  for(const clip of matches){
   if(mappings.length>=maxMappings)return {schemaVersion:1,status:"mapping_limit_exceeded",mappings:[],unmapped:[{reason:"mapping_limit_exceeded",limit:maxMappings}],limitations:["No partial mapping is returned when the safety limit is exceeded."]};
   const sourceStart=Math.max(finding.startSeconds,clip.sourceStart),sourceEnd=Math.min(finding.endSeconds,clip.sourceStart+clip.sourceDuration);
   if(sourceEnd<=sourceStart)continue;
   const elapsedStart=timelineElapsedForSource(clip,sourceStart-clip.sourceStart),elapsedEnd=timelineElapsedForSource(clip,sourceEnd-clip.sourceStart);
   const timelineStart=clip.timelineStart+elapsedStart,timelineEnd=clip.timelineStart+elapsedEnd;
   mappings.push({
    code:finding.code||"UNKNOWN_QUALITY_FINDING",severity:finding.severity||"warning",
    trackId:clip.trackId,trackKind:clip.trackKind,clipId:clip.clipId,assetId:clip.assetId,
    sourceRange:{startSeconds:sourceStart,endSeconds:sourceEnd},
    timelineRange:{startSeconds:roundSeconds(timelineStart),endSeconds:roundSeconds(timelineEnd),startFrame:roundFrame(timelineStart*fps),endFrame:roundFrame(timelineEnd*fps)},
    playback:{speed:clip.speed,speedCurve:clip.speedCurve||null},
    message:typeof finding.message==="string"?finding.message.slice(0,500):null,
    suggestedAction:report.qualityGate?.recommendations?.find(item=>item.code===finding.code)?.action||"Inspect the indicated timeline interval and determine whether correction is required."
   });
  }
 }
 mappings.sort((a,b)=>a.timelineRange.startFrame-b.timelineRange.startFrame||String(a.trackId).localeCompare(String(b.trackId))||String(a.clipId).localeCompare(String(b.clipId)));
 return {
  schemaVersion:2,status:unmapped.length?"mapped_with_unmapped_findings":"mapped",
  sourceAssetId,timelineRevision:Number.isSafeInteger(timeline.revision)?timeline.revision:null,
  timelineFrameRate:{numerator,denominator,fps},
  counts:{sourceFindings:findings.length,mappedOccurrences:mappings.length,unmappedFindings:unmapped.length},
  mappings,unmapped,
  limitations:[
   "Mapping uses the clip's constant speed or piecewise-linear speed curve and requires the integrated source duration to match the declared source range.",
   "A finding can map to multiple timeline clips when the same source interval is reused.",
   "This produces review locations and correction proposals only; it does not modify clips, apply effects, create markers, or certify a correction."
  ]
 };
}
