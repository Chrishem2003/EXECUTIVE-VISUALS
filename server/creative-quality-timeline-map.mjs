const seconds=time=>{
 const value=Number(time?.value),rate=Number(time?.rate);
 return Number.isFinite(value)&&Number.isFinite(rate)&&rate>0?value/rate:null;
};
const finiteRange=(item)=>Number.isFinite(item?.startSeconds)&&Number.isFinite(item?.endSeconds)&&item.startSeconds>=0&&item.endSeconds>item.startSeconds;
const roundFrame=value=>Math.max(0,Math.round(value));
export function buildCreativeQualityTimelineMap({report={},timeline,maxMappings=1000}={}){
 if(!timeline||!Array.isArray(timeline.tracks)||!timeline.frameRate)return {schemaVersion:1,status:"timeline_unavailable",mappings:[],unmapped:[],limitations:["A valid timeline and frame rate are required to map media findings to clips."]};
 const numerator=Number(timeline.frameRate.numerator),denominator=Number(timeline.frameRate.denominator),fps=numerator/denominator;
 if(!Number.isFinite(fps)||fps<=0||fps>240||!Number.isSafeInteger(maxMappings)||maxMappings<1||maxMappings>5000)return {schemaVersion:1,status:"timeline_invalid",mappings:[],unmapped:[],limitations:["Timeline frame rate or mapping limit is invalid."]};
 const clips=[];
 for(const track of timeline.tracks.slice(0,200)){
  if(!Array.isArray(track?.clips))continue;
  for(const clip of track.clips.slice(0,5000)){
   if(clip?.enabled===false)continue;
   const timelineStart=seconds(clip.timelineStart),timelineDuration=seconds(clip.duration),sourceStart=seconds(clip.sourceRange?.start),sourceDuration=seconds(clip.sourceRange?.duration);
   if(!clip.id||!clip.assetId||![timelineStart,timelineDuration,sourceStart,sourceDuration].every(Number.isFinite)||timelineStart<0||timelineDuration<=0||sourceStart<0||sourceDuration<=0)continue;
   clips.push({trackId:track.id||null,trackKind:track.kind||null,clipId:clip.id,assetId:clip.assetId,timelineStart,timelineDuration,sourceStart,sourceDuration});
  }
 }
 const findings=Array.isArray(report.findings)?report.findings:[];
 const mappings=[],unmapped=[];
 for(const finding of findings){
  if(!finiteRange(finding)){unmapped.push({code:finding?.code||"UNKNOWN_QUALITY_FINDING",reason:"finding_has_no_source_time_range"});continue;}
  const matches=clips.filter(clip=>finding.startSeconds<clip.sourceStart+clip.sourceDuration&&finding.endSeconds>clip.sourceStart);
  if(!matches.length){unmapped.push({code:finding.code||"UNKNOWN_QUALITY_FINDING",startSeconds:finding.startSeconds,endSeconds:finding.endSeconds,reason:"finding_outside_timeline_source_ranges"});continue;}
  for(const clip of matches){
   if(mappings.length>=maxMappings)return {schemaVersion:1,status:"mapping_limit_exceeded",mappings:[],unmapped:[{reason:"mapping_limit_exceeded",limit:maxMappings}],limitations:["No partial mapping is returned when the safety limit is exceeded."]};
   const sourceStart=Math.max(finding.startSeconds,clip.sourceStart),sourceEnd=Math.min(finding.endSeconds,clip.sourceStart+clip.sourceDuration);
   if(sourceEnd<=sourceStart)continue;
   const timelineStart=clip.timelineStart+(sourceStart-clip.sourceStart);
   const timelineEnd=clip.timelineStart+(sourceEnd-clip.sourceStart);
   mappings.push({
    code:finding.code||"UNKNOWN_QUALITY_FINDING",severity:finding.severity||"warning",
    trackId:clip.trackId,trackKind:clip.trackKind,clipId:clip.clipId,assetId:clip.assetId,
    sourceRange:{startSeconds:sourceStart,endSeconds:sourceEnd},
    timelineRange:{startSeconds:timelineStart,endSeconds:timelineEnd,startFrame:roundFrame(timelineStart*fps),endFrame:roundFrame(timelineEnd*fps)},
    message:typeof finding.message==="string"?finding.message.slice(0,500):null,
    suggestedAction:report.qualityGate?.recommendations?.find(item=>item.code===finding.code)?.action||"Inspect the indicated timeline interval and determine whether correction is required."
   });
  }
 }
 mappings.sort((a,b)=>a.timelineRange.startFrame-b.timelineRange.startFrame||String(a.trackId).localeCompare(String(b.trackId))||String(a.clipId).localeCompare(String(b.clipId)));
 return {
  schemaVersion:1,status:unmapped.length?"mapped_with_unmapped_findings":"mapped",
  timelineFrameRate:{numerator,denominator,fps},
  counts:{sourceFindings:findings.length,mappedOccurrences:mappings.length,unmappedFindings:unmapped.length},
  mappings,unmapped,
  limitations:[
   "Source-time mapping assumes constant 1x playback; the current timeline validator rejects unsupported speed changes.",
   "A finding can map to multiple timeline clips when the same source interval is reused.",
   "This produces review locations and suggested actions only; it does not modify clips, apply effects, create markers, or certify a correction."
  ]
 };
}
