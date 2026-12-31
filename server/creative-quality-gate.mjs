const ACTIONS={
 NO_STREAMS:"Re-upload the original media or export it again from the editing timeline, then rerun the probe.",
 INVALID_DURATION:"Check the source file and re-export with a valid, non-zero duration.",
 VIDEO_STREAM_MISSING:"Choose a video source or export a file containing the required video stream.",
 AUDIO_STREAM_MISSING:"Add the required soundtrack or narration, or explicitly change the delivery requirement.",
 INVALID_VIDEO_DIMENSIONS:"Re-export with valid, non-zero frame dimensions.",
 BELOW_HD:"Review the delivery specification and render at an approved resolution.",
 INVALID_FRAME_RATE:"Inspect the source and export with a supported, explicit frame rate.",
 SUSTAINED_BLACK_FRAME:"Inspect the flagged interval and trim or replace unintended black frames.",
 BLACK_AT_END:"Check whether the ending black interval is intentional; trim it if it is not.",
 SUSTAINED_SILENCE:"Review the audio interval and repair unintended silence or missing audio.",
 FROZEN_VIDEO_INTERVAL:"Inspect the frozen interval and replace or repair unintended stalled footage.",
 AUDIO_CLIPPING:"Reduce gain or apply mastering so clipped samples are removed, then rerun audio analysis.",
 AUDIO_PEAK_NEAR_FULL_SCALE:"Leave appropriate headroom and re-export the audio mix.",
 AUDIO_TRUE_PEAK_NEAR_CEILING:"Review true-peak headroom against the destination platform's delivery specification.",
 ALTERNATING_LUMINANCE_INSTABILITY:"Inspect the flagged interval for exposure pumping or flicker and correct the grade if unintended.",
 ABRUPT_LUMINANCE_CHANGE:"Confirm the brightness transition is intentional or correct the exposure/grade.",
 ALTERNATING_SATURATION_INSTABILITY:"Inspect the interval for saturation pumping and stabilize the color grade if unintended.",
 ALTERNATING_CHROMA_INSTABILITY:"Inspect the interval for chroma flicker and correct inconsistent color processing.",
 SIGNAL_ANALYSIS_UNAVAILABLE:"Repair the unavailable media-analysis step or send the asset for manual technical review."
};
const REQUIRED=[
 {key:"black-frame",label:"Black-frame scan",media:"video",performed:["black-frame"],unavailable:["black-frame"]},
 {key:"freeze-and-scene-change",label:"Freeze and scene-change scan",media:"video",performed:["freeze-detect","scene-change"],unavailable:["freeze-and-scene-change"]},
 {key:"temporal-luma",label:"Temporal brightness and color scan",media:"video",performed:["temporal-signalstats-8fps"],unavailable:["temporal-luma"]},
 {key:"audio-signal-and-metrics",label:"Silence, clipping and loudness scan",media:"audio",performed:["silence","audio-metrics"],unavailable:["audio-signal-and-metrics"]}
];
export function buildCreativeQualityGate({streams=[],signalAnalysis={},findings=[]}={}){
 const video=streams.some(item=>item?.codec_type==="video"),audio=streams.some(item=>item?.codec_type==="audio");
 const performed=new Set(Array.isArray(signalAnalysis?.performed)?signalAnalysis.performed:[]);
 const unavailable=Array.isArray(signalAnalysis?.unavailable)?signalAnalysis.unavailable:[];
 const requiredChecks=REQUIRED.filter(item=>item.media==="video"?video:audio).map(item=>{
  const complete=item.performed.every(name=>performed.has(name));
  const unavailableEvidence=unavailable.find(entry=>item.unavailable.includes(entry?.check));
  return {check:item.key,label:item.label,status:complete?"performed":unavailableEvidence?"unavailable":"missing",reason:unavailableEvidence?.reason||null};
 });
 const missingEvidence=requiredChecks.filter(item=>item.status!=="performed").length;
 const blockingFindings=findings.filter(item=>item?.severity==="error");
 const reviewFindings=findings.filter(item=>item?.severity==="warning");
 const status=blockingFindings.length?"blocked":reviewFindings.length||missingEvidence?"review_required":"ready_for_human_approval";
 const recommendationMap=new Map();
 for(const finding of findings){
  const code=typeof finding?.code==="string"?finding.code:"UNKNOWN_QUALITY_FINDING";
  recommendationMap.set(code,{code,priority:finding.severity==="error"?"critical":"review",action:ACTIONS[code]||"Inspect the finding and resolve it or record a documented human disposition before approval.",evidence:finding.message||finding.detail||null});
 }
 for(const check of requiredChecks.filter(item=>item.status!=="performed")){
  const code=check.status==="unavailable"?"SIGNAL_ANALYSIS_UNAVAILABLE":"QUALITY_EVIDENCE_INCOMPLETE";
  recommendationMap.set(code,{code,priority:"review",action:check.status==="unavailable"?ACTIONS.SIGNAL_ANALYSIS_UNAVAILABLE:"Run the missing analysis or complete a documented manual technical review; missing evidence is not a pass.",evidence:check.label+(check.reason?" ("+check.reason+")":"")});
 }
 return {
  schemaVersion:1,status,publicationAuthorized:false,humanApprovalRequired:true,
  counts:{blockingFindings:blockingFindings.length,reviewFindings:reviewFindings.length,missingEvidence,completedRequiredChecks:requiredChecks.length-missingEvidence,totalRequiredChecks:requiredChecks.length},
  requiredChecks,recommendations:[...recommendationMap.values()]
 };
}
