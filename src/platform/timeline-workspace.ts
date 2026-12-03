import { apiRequest, apiRequestBlob } from "../core/api";
import { resolveCloudRenderSelection } from "../core/cloud-render-selection.ts";
import { hasCloudRenderJobFinished } from "./cloud-render-polling";
import { AudioPreviewEngine } from "../core/audio-preview";
import { createAudioDuckingAutomation } from "../core/audio-automation.ts";
import { createAudioWaveformPreview } from "../core/audio-waveform-preview";
import { evaluateMotionKeyframes, normalizeMotionKeyframes, retimeMotionKeyframes, type MotionKeyframe, type MotionPlaybackMode } from "../core/timeline-motion.ts";
import { analyzeTimelineQuality } from "../core/timeline-quality";
import { buildProductionReadinessReport } from "../core/production-readiness";
import { assessSourceMediaEvidence } from "../core/source-media-evidence";
import { assessRightsEvidence } from "../core/rights-evidence";
import { assessAudioEvidence } from "../core/audio-evidence";
import { assessCaptionEvidence } from "../core/caption-evidence";
import { applyCaptionPreset, applyCaptionPresetToClips, CAPTION_PRESETS } from "../core/caption-presets";
import { resolveCaptionSafeAreaGuide } from "../core/caption-safe-area";
import { createTimelineFromTemplate, TIMELINE_TEMPLATES } from "../core/timeline-templates";
import { assessDeliveryEvidence } from "../core/delivery-evidence";
import { analyzeCreativeTraceability, readCreativeTrace } from "../core/creative-traceability";
import { appendCreativeDecision, readCreativeDecisionHistory } from "../core/creative-decision-ledger";
import { compareTimelineVariants, createTimelineVariant, type TimelineVariantComparison } from "../core/timeline-variants";
import { compileCampaignFormatVariants } from "../core/campaign-format-compiler";
import { assessCampaignDeliveryPreflight } from "../core/campaign-delivery-preflight";
import { addClip, addMarker, addTrack, createGeneratedVideoClip, createTimeline, evaluateSpeedCurve, integrateSpeedCurve, moveClip, moveTrack, moveSpeedKeyframe, removeClip, removeTrack, normalizeAudioMasteringSettings, rational, splitClip, toOpenTimelineIo, trimClip, validateTimeline, type EditorialTimeline, type TimelineTrack, type SpeedKeyframe } from "../core/timeline";
import { clampTimelineFrame, frameToTimelineSeconds, getTimelinePlaybackFrame, timelineDurationSeconds, selectTimelinePreviewAsset, isTimelinePreviewUrlFresh, shouldRetryTimelinePreviewUrl, shouldFallbackToTimelineSourcePreview, timelineClipPreviewFilter, timelineClipPreviewEffectValues, directionalVideoTransitionPreviewStyle } from "../core/timeline-playback";
import { TimelineRecoveryStore, assessTimelineRecovery, checksumTimeline, requestPersistentBrowserStorage, timelineRecoveryKey, type TimelineRecoveryDraft } from "../core/timeline-recovery";
import { createTimelineHistory, createTimelineHistoryOperation, applyTimelineHistoryOperation, recordTimelineHistory, redoTimelineHistory, undoTimelineHistory, type TimelineHistory } from "../core/timeline-history-operations";
import { retryTimelineSave } from "../core/timeline-save-retry";
import { createStoryboardTimeline, reflowStoryboardTimelinePlan, getStoryboardShotAssetAttachments, attachStoryboardShotAsset, type StoryboardTimelinePlan } from "../core/storyboard-timeline";
import { insertWorkflowCaptionAsset } from "../core/timeline.ts";
import { mapSceneChangesToTimelineFrames } from "../core/scene-detection.ts";
import { analyzeTranscriptPauses, analyzeTranscriptText, createTranscriptPaperEditTrack, parseTranscriptInput, suggestShortFormHighlights } from "../core/transcript-paper-edit.ts";
import { rankMediaAssets, type MediaSearchHit } from "../core/media-library-search.ts";
import type { RevisionImpactGraph, RevisionOperation } from "../core/revision-impact-graph.ts";

type Asset={id:string;name:string;mediaType:string;size:number;projectId?:string|null;sha256?:string;derivativeOf?:string|null;metadata?:Record<string,unknown>};
type SavedTimeline={id:string;projectId?:string|null;name:string;revision:number;document?:EditorialTimeline};
type CloudProject={id:string;name:string};
type CloudReview={id:string;projectId:string;assetId:string|null;assetSha256?:string|null;timelineId:string|null;timelineRevision:number|null;frameNumber:number|null;durationFrames:number|null;timecodeSeconds:number|null;body:string;decision:"comment"|"approve"|"request_changes";status:"open"|"resolved"|"dismissed";visibility:"project"|"internal";authorId:string;createdAt:string;updatedAt:string};
type CloudSavedTimeline={id:string;projectId?:string|null;name:string;revision:number;timeline:EditorialTimeline;updatedAt:string};
type CloudRenderJob={id:string;status:string;progress?:number;input?:{timelineId?:string;timelineRevision?:number};output?:{outputAsset?:{id:string;name?:string};render?:{audioMastering?:CloudAudioMasteringReceipt}};error?:{code?:string;message?:string};cancel_requested_at?:string|null;created_at?:string};
type TimelineRevisionSummary={timelineId:string;revision:number;name:string;createdAt:string};
type TimelineRevisionSnapshot=TimelineRevisionSummary&{timeline:EditorialTimeline;otio:Record<string,unknown>|null};
type CloudAudioMasteringReceipt={applied?:boolean;profile?:string;measurement?:{integratedLoudness?:number|null;loudnessRange?:number|null;truePeak?:number|null};qualityControl?:{passed?:boolean}};
type CloudTimelineJobOutput={outputAsset?:{id:string;name?:string};render?:{audioMastering?:CloudAudioMasteringReceipt}};
let motionClipboard:{durationSeconds:number;keyframes:MotionKeyframe[];playbackMode:MotionPlaybackMode;base:Record<string,number>}|null=null;
type VideoEditSessionPlan={planningOnly:boolean;edits:Array<{id:string;shotId:string;tool:string;status:string;recommendedRoute:{provider:string;model:string;estimatedProviderCostUsd:number;currency:string}|null;routeCandidates:number}>;summary:{editCount:number;shotCount:number;pricedEditCount:number;blockedEditCount:number;estimatedProviderCostTotal:number|null;currency:string|null;withinBudget:boolean;requiresApproval:boolean;executionAllowed:boolean;providerRequestsSubmitted:boolean;creditsReserved:boolean;sourceMutationPerformed:boolean};executionBlockers:string[];};
type VideoFinishingPlan={planningOnly:boolean;totalEstimatedUsd:number;maxEstimatedUsd:number;withinBudget:boolean;steps:Array<{id:string;kind:string;providerEstimate:{provider:string;model:string;estimatedUsd:number;estimatedCredits:number;formula:string;pricingDate:string}}>;sourceEvidence:{assetId:string;sha256:string;durationSeconds:number;width:number;height:number;frameRate:number|string;dynamicRange:string;probed:boolean;estimatedPostUpscaleWidth:number;estimatedPostUpscaleHeight:number};summary:{executionAllowed:boolean;providerRequestsSubmitted:boolean;creditsReserved:boolean;sourceMutationPerformed:boolean};executionBlockers:string[];};
const state:{finishingPlan:VideoFinishingPlan|null;finishingPlanTimelineId:string;finishingPlanRevision:number;finishingPlanStatus:string;editSessionPlan:VideoEditSessionPlan|null;editSessionTimelineId:string;editSessionRevision:number;editSessionStatus:string;timeline:EditorialTimeline|null;serverRevision:number;timelines:SavedTimeline[];cloudTimelines:CloudSavedTimeline[];cloudRenderJobs:CloudRenderJob[];cloudRenderOutputAssetId:string;cloudRenderOutputName:string;cloudRenderOutputUrl:string;cloudProjects:CloudProject[];cloudProjectId:string;mode:"local"|"cloud";cloudRenderJobId:string;cloudRenderJobStatus:string;variantBase:EditorialTimeline|null;variantReport:TimelineVariantComparison|null;variantBaseName:string;revisionHistory:TimelineRevisionSummary[];revisionHistoryOpen:boolean;revisionImpactGraph:RevisionImpactGraph|null;revisionImpactTimelineId:string;revisionImpactStatus:string;selectedHistoryRevision:number;historyCompareTimeline:EditorialTimeline|null;historyComparison:TimelineVariantComparison|null;reviews:CloudReview[];reviewMessage:string;reviewLoading:boolean;assets:Asset[];status:"loading"|"ready"|"offline"|"auth";message:string;selectedTrack:string;selectedClipId:string;ffmpeg:boolean;mediaJobId:string;mediaJobType:"media.proxy"|"media.thumbnail"|"media.probe"|"";mediaClipId:string;previewFrameUrl:string;proxyPreviewUrl:string;previewAssetUrls:Record<string,string>;previewAssetUrlExpiresAt:Record<string,number>;previewLoaded:boolean;previewLoading:boolean;previewSafeAreaVisible:boolean;playheadFrame:number;isPlaying:boolean;playbackRaf:number;playbackLastTimestamp:number;previewUnavailableAssetIds:string[];previewRefreshAttemptedAssetIds:string[];recoveryStatus:"idle"|"saved"|"recovered"|"conflict"|"unavailable";recoveredDraft:TimelineRecoveryDraft|null;recoveryServerSnapshot:EditorialTimeline|null;recoveryComparison:TimelineVariantComparison|null;previewDiagnostics:{droppedFrames:number;totalFrames:number;stalls:number;errors:number;sourceCount:number;proxyCount:number;proxyFallbacks:number};audioPreviewEngine:AudioPreviewEngine|null;audioMasterVolume:number;audioMasterMuted:boolean;audioTrackStates:Record<string,{muted:boolean;solo:boolean}>;cloudWaveformPreviews:Record<string,string>;cloudWaveformStatus:Record<string,string>;timelineHistory:TimelineHistory;mediaSearchQuery:string;mediaSearchResults:MediaSearchHit[];mediaSearchStatus:string;creativePlan:Record<string,unknown>|null;creativeStatus:string;storyboard:Record<string,unknown>|null;storyboardStatus:string;creativeBrief:{title:string;brief:string;audience:string;channel:string;style:string;targetDurationSeconds:number;aspectRatio:string;frameRate:number}}={
 finishingPlan:null,finishingPlanTimelineId:"",finishingPlanRevision:0,finishingPlanStatus:"Choose a probed video asset in this cloud project. No provider work or credits are used.",editSessionPlan:null,editSessionTimelineId:"",editSessionRevision:0,editSessionStatus:"Choose two or more video shots to preview a costed edit session. No provider work or credits are used.",timeline:null,serverRevision:0,timelines:[],cloudTimelines:[],cloudRenderJobs:[],cloudRenderOutputAssetId:"",cloudRenderOutputName:"",cloudRenderOutputUrl:"",cloudProjects:[],cloudProjectId:"",mode:"local",cloudRenderJobId:"",cloudRenderJobStatus:"",variantBase:null,variantReport:null,variantBaseName:"",revisionHistory:[],revisionHistoryOpen:false,revisionImpactGraph:null,revisionImpactTimelineId:"",revisionImpactStatus:"Choose a video clip and describe the change to preview downstream impact. No provider work or credits are used.",selectedHistoryRevision:0,historyCompareTimeline:null,historyComparison:null,reviews:[],reviewMessage:"",reviewLoading:false,assets:[],status:"loading",message:"Loading editorial workspace…",selectedTrack:"",selectedClipId:"",ffmpeg:false,mediaJobId:"",mediaJobType:"",mediaClipId:"",previewFrameUrl:"",proxyPreviewUrl:"",previewAssetUrls:{},previewAssetUrlExpiresAt:{},previewLoaded:false,previewLoading:false,previewSafeAreaVisible:false,playheadFrame:0,isPlaying:false,playbackRaf:0,playbackLastTimestamp:0,previewUnavailableAssetIds:[],previewRefreshAttemptedAssetIds:[],recoveryStatus:"idle",recoveredDraft:null,recoveryServerSnapshot:null,recoveryComparison:null,previewDiagnostics:{droppedFrames:0,totalFrames:0,stalls:0,errors:0,sourceCount:0,proxyCount:0,proxyFallbacks:0},audioPreviewEngine:null,audioMasterVolume:0.85,audioMasterMuted:false,audioTrackStates:{},cloudWaveformPreviews:{},cloudWaveformStatus:{},timelineHistory:createTimelineHistory(),mediaSearchQuery:"",mediaSearchResults:[],mediaSearchStatus:"Search filenames, transcripts, tags and indexed descriptions.",creativePlan:null,creativeStatus:"Creative direction requires an explicitly configured text gateway.",storyboard:null,storyboardStatus:"A reviewed creative direction is required.",creativeBrief:{title:"",brief:"",audience:"",channel:"",style:"",targetDurationSeconds:60,aspectRatio:"9:16",frameRate:30}
};
let timelineHistoryTimelineId="";
let pendingTimelineEdit:EditorialTimeline|null=null;
function resetTimelineHistory(timelineId=""){state.timelineHistory=createTimelineHistory();timelineHistoryTimelineId=timelineId;pendingTimelineEdit=null;}
function ensureTimelineHistory(){if(state.timeline&&timelineHistoryTimelineId!==state.timeline.id)resetTimelineHistory(state.timeline.id);}
function recordUndo(){if(!state.timeline)return;ensureTimelineHistory();pendingTimelineEdit=structuredClone(state.timeline);}
function cancelPendingTimelineEdit(){pendingTimelineEdit=null;}
function commitUndo(label="Edit timeline"){const before=pendingTimelineEdit;pendingTimelineEdit=null;if(!before||!state.timeline)return;const operation=createTimelineHistoryOperation(before,state.timeline,{label,origin:"local"});if(!operation)return;state.timeline=applyTimelineHistoryOperation(before,operation,"forward");state.timelineHistory=recordTimelineHistory(state.timelineHistory,operation);}
let cloudRenderPollingTimer:ReturnType<typeof setInterval>|null=null;
let cloudRenderPollingBusy=false;
let cloudRenderPollingStatus="Live updates every 5 seconds while this timeline is open.";
let timelineRecoveryStore:TimelineRecoveryStore|null=null;
let timelineRecoverySequence=0;
function recoveryStore(){if(!timelineRecoveryStore)timelineRecoveryStore=new TimelineRecoveryStore();return timelineRecoveryStore;}
function currentRecoveryKey(){
 if(!state.timeline)return "";
 const projectId=state.mode==="cloud"?(state.timeline.projectId||state.cloudProjectId):state.timeline.projectId||"";
 return timelineRecoveryKey(state.mode,projectId,state.timeline.id);
}
async function saveRecoveryDraft(reason:string,snapshot:EditorialTimeline=state.timeline!,mode:"local"|"cloud"=state.mode,baseRevision=state.serverRevision):Promise<TimelineRecoveryDraft|null>{
 if(!snapshot)return null;
 try{
  const projectId=mode==="cloud"?(snapshot.projectId||state.cloudProjectId):snapshot.projectId||"";
  const draft=await recoveryStore().saveDraft({key:timelineRecoveryKey(mode,projectId,snapshot.id),projectId,timelineId:snapshot.id,mode,baseRevision,localRevision:snapshot.revision,sequence:++timelineRecoverySequence,updatedAt:new Date().toISOString(),reason,snapshot:structuredClone(snapshot)});
  state.recoveryStatus="saved";return draft;
 }catch(error){state.recoveryStatus="unavailable";state.message="Browser recovery storage is unavailable: "+(error instanceof Error?error.message:"unknown storage error")+". The server save will still be attempted.";return null;}
}
async function timelineContentMatches(expected:EditorialTimeline,actual:EditorialTimeline,revision:number):Promise<boolean>{
 const left=structuredClone(expected),right=structuredClone(actual);
 left.revision=revision;right.revision=revision;
 return checksumTimeline(left)===checksumTimeline(right);
}
async function completeRecoveryCheckpoint(draft:TimelineRecoveryDraft|null,revision:number):Promise<void>{
 if(!draft)return;
 try{await recoveryStore().saveCheckpoint(draft,revision,"Server-confirmed timeline save");state.recoveryStatus="saved";state.recoveredDraft=null;}
 catch(error){state.recoveryStatus="unavailable";state.message="Timeline saved on the server, but its local checkpoint could not be finalized: "+(error instanceof Error?error.message:"storage error")+". The recovery draft was retained where possible.";}
}
async function restoreTimelineRecovery():Promise<void>{
 if(!state.timeline)return;
 try{
  const key=currentRecoveryKey(),draft=await recoveryStore().getDraft(key);
  if(draft)timelineRecoverySequence=Math.max(timelineRecoverySequence,draft.sequence);
  state.recoveredDraft=null;state.recoveryServerSnapshot=null;state.recoveryComparison=null;state.recoveryStatus="idle";
  const assessment=await assessTimelineRecovery(draft,state.serverRevision);
  if(assessment.disposition==="recover"&&assessment.draft){
   if(await checksumTimeline(state.timeline)===assessment.draft.checksum){await recoveryStore().saveCheckpoint(assessment.draft,state.serverRevision,"Confirmed server save recovered after interrupted checkpoint");state.recoveryStatus="saved";return;}
   state.recoveryServerSnapshot=structuredClone(state.timeline);
   state.recoveryComparison=compareTimelineVariants(state.timeline,assessment.draft.snapshot);
   state.timeline=structuredClone(assessment.draft.snapshot);state.recoveredDraft=assessment.draft;state.recoveryStatus="recovered";state.message=assessment.reason+" Review the recovered changes before saving or discarding them.";
  }else if(assessment.disposition==="conflict"&&assessment.draft){
   state.recoveryServerSnapshot=structuredClone(state.timeline);
   state.recoveryComparison=compareTimelineVariants(state.timeline,assessment.draft.snapshot);
   state.recoveredDraft=assessment.draft;state.recoveryStatus="conflict";state.message=assessment.reason+" The latest server timeline remains loaded and unchanged.";
  }else if(assessment.disposition==="invalid"){state.recoveryStatus="unavailable";state.message=assessment.reason;}
 }catch(error){state.recoveryStatus="unavailable";state.message="Could not inspect the browser recovery journal: "+(error instanceof Error?error.message:"unknown error")+".";}
}
const esc=(v:unknown)=>String(v??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]||c));
const fps=()=>state.timeline?state.timeline.frameRate.numerator/state.timeline.frameRate.denominator:24;
const maxEnd=()=>Math.max(1,...(state.timeline?.tracks.flatMap(t=>t.clips.map(c=>c.timelineStart.value+c.duration.value))||[240]));
function sourceRate(asset:Asset,kind:string){
 const probe=asset.metadata?.probe as {streams?:Array<{codec_type?:string;r_frame_rate?:string;avg_frame_rate?:string;sample_rate?:string}>}|undefined;
 const stream=probe?.streams?.find(item=>item.codec_type===(kind==="audio"?"audio":"video"));
 if(kind==="audio"){const sample=Number(stream?.sample_rate);return sample>0?sample:fps();}
 const raw=stream?.avg_frame_rate&&stream.avg_frame_rate!=="0/0"?stream.avg_frame_rate:stream?.r_frame_rate;
 if(raw){const [n,d]=raw.split("/").map(Number);if(n>0&&d>0)return n/d;}
 return fps();
}
function timelineMediaTools(track:TimelineTrack,clip:TimelineTrack["clips"][number],sourceIn:number,proxyAssetId:string,proxyName:string){
 const asset=state.assets.find(item=>item.id===clip.assetId);
 if(track.kind==="overlay"&&asset?.mediaType.startsWith("video/"))return '<div class="timeline-media-tools"><p class="muted">Video overlays are composited in final master renders and browser program-monitor previews with position, size and opacity. Motion keyframes are reflected in final renders.</p></div>';
 if(track.kind!=="video")return "";
 if(!asset||!asset.mediaType.startsWith("video/"))return "";
 if(state.mode==="cloud")return '<div class="timeline-media-tools"><div class="eyebrow">CLOUD PROXY & FRAME PREVIEW</div><p class="muted">Cloud proxy and thumbnail job APIs and worker code are implemented, but this hosted deployment has no active, verified cloud media worker and isolated durable storage. Actions are intentionally gated to prevent jobs from remaining queued without execution. Local proxy and frame-preview processing remains available.</p></div>';
 const description="Generate a compact editing copy for playback. Final master rendering continues to use the original source asset.";
 return '<div class="timeline-media-tools"><div class="eyebrow">PROXY & FRAME PREVIEW</div><p class="muted">'+description+'</p><label>Source frame to extract</label><input id="tl-preview-source-frame" type="number" min="0" value="'+sourceIn+'"><p class="muted">'+(proxyAssetId?'Proxy linked · '+esc(proxyName||proxyAssetId.slice(0,8)):'No proxy attached')+'</p><div class="timeline-media-actions"><button type="button" class="secondary" data-tl-action="generate-proxy" data-clip="'+esc(clip.id)+'">'+(proxyAssetId?'Regenerate 960p proxy':'Generate 960p proxy')+'</button><button type="button" class="secondary" data-tl-action="generate-frame-preview" data-clip="'+esc(clip.id)+'">Extract source frame</button>'+(proxyAssetId?'<button type="button" class="secondary" data-tl-action="preview-proxy" data-clip="'+esc(clip.id)+'">Load proxy preview</button>':'')+'</div>'+(state.proxyPreviewUrl&&state.mediaClipId===clip.id?'<video class="timeline-proxy-preview" controls preload="metadata" src="'+esc(state.proxyPreviewUrl)+'"></video>':'')+(state.previewFrameUrl&&state.mediaClipId===clip.id?'<img class="timeline-frame-preview" alt="Extracted source frame" src="'+esc(state.previewFrameUrl)+'">':'')+'</div>';
}
const assetOptions=()=>state.assets.map(a=>{const probe=a.metadata?.probe as {format?:{duration?:string}}|undefined;const duration=Number(probe?.format?.duration);return '<option value="'+esc(a.id)+'">'+esc(a.name)+' · '+esc(a.mediaType)+(Number.isFinite(duration)?' · '+duration.toFixed(1)+'s':' · inspect for duration')+'</option>';}).join("");
function timelineCanvas(){
 if(!state.timeline)return '<div class="empty">'+esc(state.message)+'</div>';
 const total=maxEnd(),tracks=state.timeline.tracks;
 return '<div class="timeline-ruler"><span>00:00</span><span>'+Math.round(total/2/fps())+'s</span><span>'+Math.round(total/fps())+'s</span></div>'+
 tracks.map((track,trackIndex)=>'<div class="editor-track"><div class="editor-track-label"><b>'+esc(track.name)+'</b><small>'+esc(track.kind)+(track.locked?' · locked':'')+'</small><div class="track-order-controls"><button type="button" data-tl-action="move-track" data-track="'+esc(track.id)+'" data-direction="up" '+(track.locked||trackIndex===0||tracks[trackIndex-1]?.locked?'disabled':'')+' aria-label="Move '+esc(track.name)+' up" title="Move track up">↑</button><button type="button" data-tl-action="move-track" data-track="'+esc(track.id)+'" data-direction="down" '+(track.locked||trackIndex===tracks.length-1||tracks[trackIndex+1]?.locked?'disabled':'')+' aria-label="Move '+esc(track.name)+' down" title="Move track down">↓</button></div>'+(track.kind==="audio"?'<div class="audio-track-toggles"><button type="button" data-tl-audio-state="mute" data-track="'+esc(track.id)+'" aria-pressed="'+Boolean(state.audioTrackStates[track.id]?.muted)+'">M</button><button type="button" data-tl-audio-state="solo" data-track="'+esc(track.id)+'" aria-pressed="'+Boolean(state.audioTrackStates[track.id]?.solo)+'">S</button></div>':'')+(tracks.length>1?'<button type="button" class="track-remove" data-tl-action="remove-track" data-track="'+esc(track.id)+'" '+(track.locked?'disabled title="Unlock this track before removing it"':'title="Remove track and its clips · Undo restores them"')+' aria-label="Remove track '+esc(track.name)+'">Remove track</button>':'')+'</div><div class="editor-track-lane">'+track.clips.map(clip=>'<article class="editor-clip '+(state.selectedClipId===clip.id?'selected':'')+'" data-tl-select="true" data-track="'+esc(track.id)+'" data-clip="'+esc(clip.id)+'" style="left:'+Math.max(0,clip.timelineStart.value/total*100)+'%;width:'+Math.max(4,clip.duration.value/total*100)+'%"><b>'+esc(clip.name)+'</b><small>'+esc(clip.assetId.slice(0,8))+' · '+Math.round(clip.duration.value)+'f</small>'+(clip.transitionToNext?'<small class="editor-clip-transition">'+(clip.transitionToNext.type==="crossfade"?'Video crossfade':clip.transitionToNext.type==="dip-to-black"?'Dip to black':String(clip.transitionToNext.type).replace("wipe","Wipe ").replace("slide","Slide "))+' · '+clip.transitionToNext.fadeFrames+'f</small>':'')+(track.kind==="audio"?(state.mode==="local"?'<img class="editor-clip-waveform" src="/api/assets/'+encodeURIComponent(clip.assetId)+'/waveform" alt="Audio waveform" loading="lazy">':'<div class="editor-clip-waveform cloud-waveform" data-cloud-waveform="'+esc(clip.assetId)+'"><span>'+esc(state.cloudWaveformStatus[clip.assetId]||"Load preview to generate waveform")+'</span></div>'):'')+'<div class="editor-clip-actions"><button data-tl-action="split" data-track="'+esc(track.id)+'" data-clip="'+esc(clip.id)+'">Split</button><button data-tl-action="trim" data-track="'+esc(track.id)+'" data-clip="'+esc(clip.id)+'">Trim 12f</button><button data-tl-action="move" data-track="'+esc(track.id)+'" data-clip="'+esc(clip.id)+'">Next track</button><button type="button" data-tl-action="remove" data-track="'+esc(track.id)+'" data-clip="'+esc(clip.id)+'" title="Delete clip · leaves a gap" aria-label="Delete '+esc(clip.name)+'">Delete</button></div></article>').join("")+'</div></div>').join("");
}
function speedCurveEditor(clip:TimelineTrack["clips"][number],enabled=true){
 const duration=clip.duration.value/clip.duration.rate,speed=Number(clip.speed??1),curve=clip.speedCurve||[],points=curve.length?curve:[{timeSeconds:0,speed},{timeSeconds:duration,speed}];
 const x=(time:number)=>12+Math.max(0,Math.min(1,time/Math.max(duration,0.000001)))*276;
 const y=(value:number)=>68-(Math.max(0.25,Math.min(4,value))-0.25)/3.75*60;
 const path=points.map(point=>x(point.timeSeconds).toFixed(1)+","+y(point.speed).toFixed(1)).join(" ");
 const rows=curve.map((point,index)=>'<div class="speed-curve-point"><span class="speed-curve-index">'+(index+1)+'</span><label>Time (s)<input name="speedPointTime" type="number" min="0" max="'+duration.toFixed(4)+'" step="0.001" value="'+point.timeSeconds.toFixed(4)+'"></label><label>Speed (×)<input name="speedPointSpeed" type="number" min="0.25" max="4" step="0.05" value="'+point.speed.toFixed(2)+'"></label><button type="button" class="secondary" data-tl-speed-remove="'+index+'" '+(curve.length<=2?'disabled':'')+' aria-label="Remove speed keyframe '+(index+1)+'">Remove</button></div>').join("");
 return '<fieldset class="speed-curve-fieldset" '+(enabled?'':'disabled')+'><div class="speed-curve-editor"><div class="speed-curve-heading"><b>Speed curve</b><span>'+(curve.length?curve.length+' keyframes':'Constant '+speed.toFixed(2)+'×')+'</span></div><svg class="speed-curve-graph" data-speed-curve-graph viewBox="0 0 300 82" preserveAspectRatio="none" role="group" aria-label="Draggable speed keyframes. Drag vertically to change speed and horizontally to change clip-local time."><path d="M12 8V68H288" fill="none" stroke="currentColor" opacity=".25"/><path d="M12 8H288M12 38H288" fill="none" stroke="currentColor" opacity=".12" stroke-dasharray="3 4"/><polyline data-speed-curve-line points="'+path+'" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/>'+points.map((point,index)=>'<circle data-speed-curve-point="'+index+'" cx="'+x(point.timeSeconds).toFixed(1)+'" cy="'+y(point.speed).toFixed(1)+'" r="5" fill="currentColor" stroke="var(--panel)" stroke-width="2" tabindex="0" role="slider" aria-label="Speed keyframe '+(index+1)+'" aria-valuemin="0.25" aria-valuemax="4" aria-valuenow="'+point.speed.toFixed(2)+'"/>').join("")+'<text x="14" y="79" font-size="8" fill="currentColor" opacity=".7">0s</text><text x="286" y="79" text-anchor="end" font-size="8" fill="currentColor" opacity=".7">'+duration.toFixed(2)+'s</text></svg><div class="speed-curve-scale"><span>4×</span><span>0.25×</span></div>'+(curve.length?'<div class="speed-curve-points">'+rows+'</div>':'<p class="muted">Add a keyframe to create a variable-speed ramp. The first and last points define the ramp boundaries.</p>')+'<button type="button" class="secondary" data-tl-speed-add data-clip="'+esc(clip.id)+'">Add keyframe at playhead</button><small class="muted">Keyframes use clip-local seconds. Speeds are limited to 0.25×–4×. Save clip properties to commit manual edits.</small></div></fieldset>';
}
function applySpeedCurveEdit(track:TimelineTrack,clip:TimelineTrack["clips"][number],curve:SpeedKeyframe[]){
 if(!state.timeline)return;
 const asset=state.assets.find(item=>item.id===clip.assetId);if(!asset)return;
 const originalTimeline=structuredClone(state.timeline);
 clip.speedCurve=curve;
 const duration=clip.duration.value/clip.duration.rate,sourceDuration=integrateSpeedCurve(curve,duration,Number(clip.speed??1)),rate=sourceRate(asset,track.kind);
 clip.sourceRange={...clip.sourceRange,duration:rational(sourceDuration*rate,rate)};
 const validation=validateTimeline(state.timeline);
 if(!validation.valid){state.timeline=originalTimeline;alert(validation.issues[0].message);paint();return;}
 pendingTimelineEdit=originalTimeline;commitUndo("Edit speed curve");
 state.message="Saving speed-curve keyframe…";
 void persist().then(()=>{state.message="Speed curve saved.";paint();}).catch(error=>{state.message=error instanceof Error?error.message:"Could not save speed curve.";paint();});
}
async function applyMotionPreset(track:TimelineTrack,clip:TimelineTrack["clips"][number],preset:string){
 if(!state.timeline||track.locked||!(track.kind==="video"||track.kind==="overlay")){state.message="Unlock a video or overlay track before applying a motion preset.";paint();return;}
 const duration=clip.duration.value/clip.duration.rate;
 if(!Number.isFinite(duration)||duration<=0){state.message="This clip has no valid duration for a motion preset.";paint();return;}
 const metadata=clip.metadata||{},base={x:Number(metadata.x)||0,y:Number(metadata.y)||0,width:Math.max(16,Number(metadata.width)||(track.kind==="video"?state.timeline.width:Math.round(state.timeline.width*.24))),height:Math.max(16,Number(metadata.height)||(track.kind==="video"?state.timeline.height:Math.round(state.timeline.height*.24))),opacity:Math.max(0,Math.min(1,Number(metadata.opacity??1))),rotation:Number(metadata.rotation)||0};
 const endTime=Number(Math.min(duration,0.6).toFixed(4)),from:MotionKeyframe={timeSeconds:0,...base},to:MotionKeyframe={timeSeconds:endTime,...base};
 const offset=Math.max(48,Math.min(240,Math.round(state.timeline.width*.12)));
 if(preset==="fade-in"){from.opacity=0;to.opacity=base.opacity;to.interpolation="ease-in-out";}
 else if(preset==="slide-left"){from.x=base.x-offset;to.x=base.x;to.interpolation="ease-out";}
 else if(preset==="zoom-in"){from.width=Math.max(16,base.width*.82);from.height=Math.max(16,base.height*.82);from.x=base.x+(base.width-from.width)/2;from.y=base.y+(base.height-from.height)/2;to.interpolation="ease-out";}
 else if(preset==="pop"){from.opacity=0;from.width=Math.max(16,base.width*.78);from.height=Math.max(16,base.height*.78);from.x=base.x+(base.width-from.width)/2;from.y=base.y+(base.height-from.height)/2;to.interpolation="ease-out";}
 else{state.message="Unknown motion preset.";paint();return;}
 const previous=structuredClone(state.timeline),previousHistory=state.timelineHistory;
 try{
  const next=normalizeMotionKeyframes([from,to],duration);recordUndo();
  clip.metadata={...metadata,...base,motionPlaybackMode:"none",motionKeyframes:next};commitUndo("Apply "+preset.replaceAll("-"," ")+" motion preset");
  state.selectedTrack=track.id;state.selectedClipId=clip.id;state.message="Applying "+preset.replaceAll("-"," ")+" motion preset…";paint();
  await persist();state.message="Motion preset applied and saved. Adjust its keyframes or undo to restore the previous animation.";
 }catch(error){state.timeline=previous;state.timelineHistory=previousHistory;cancelPendingTimelineEdit();state.message=error instanceof Error?error.message:"Motion preset could not be saved.";}
 paint();
}
function copyMotionAnimation(track:TimelineTrack,clip:TimelineTrack["clips"][number]){
 if(!state.timeline||track.locked||!(track.kind==="video"||track.kind==="overlay")){state.message="Select an unlocked video or overlay clip to copy motion.";paint();return;}
 const duration=clip.duration.value/clip.duration.rate;
 try{
  const keyframes=normalizeMotionKeyframes(clip.metadata?.motionKeyframes as MotionKeyframe[]|undefined,duration);
  if(!keyframes.length){state.message="The selected clip has no transform keyframes to copy.";paint();return;}
  const metadata=clip.metadata||{},mode=metadata.motionPlaybackMode;
  motionClipboard={durationSeconds:duration,keyframes:structuredClone(keyframes),
   playbackMode:mode==="loop"||mode==="ping-pong"?mode:"none",
   base:{x:Number(metadata.x)||0,y:Number(metadata.y)||0,width:Number(metadata.width)||(track.kind==="video"?state.timeline.width:Math.round(state.timeline.width*.24)),
    height:Number(metadata.height)||(track.kind==="video"?state.timeline.height:Math.round(state.timeline.height*.24)),
    opacity:Number(metadata.opacity??1),rotation:Number(metadata.rotation)||0}};
  state.message="Copied "+keyframes.length+" transform keyframe(s). Select another video or overlay clip and paste to scale the animation to its duration.";
 }catch(error){state.message=error instanceof Error?error.message:"Motion could not be copied.";}
 paint();
}
async function pasteMotionAnimation(track:TimelineTrack,clip:TimelineTrack["clips"][number]){
 if(!state.timeline||track.locked||!(track.kind==="video"||track.kind==="overlay")){state.message="Select an unlocked video or overlay clip before pasting motion.";paint();return;}
 if(!motionClipboard){state.message="Copy a transform animation first.";paint();return;}
 const duration=clip.duration.value/clip.duration.rate,previous=structuredClone(state.timeline),previousHistory=state.timelineHistory,metadata=clip.metadata||{};
 try{
  const keyframes=retimeMotionKeyframes(motionClipboard.keyframes,motionClipboard.durationSeconds,duration);
  recordUndo();
  clip.metadata={...metadata,...motionClipboard.base,motionPlaybackMode:motionClipboard.playbackMode,motionKeyframes:keyframes};
  commitUndo("Paste transform animation");
  state.selectedTrack=track.id;state.selectedClipId=clip.id;state.message="Pasting transform animation…";paint();
  await persist();
  state.message="Pasted "+keyframes.length+" transform keyframe(s), scaled to the destination clip duration. Undo is available.";
 }catch(error){
  state.timeline=previous;state.timelineHistory=previousHistory;cancelPendingTimelineEdit();
  state.message=error instanceof Error?error.message:"Motion could not be pasted.";
 }
 paint();
}
function clipInspector(){
 if(!state.timeline||!state.selectedClipId)return '<div class="timeline-clip-inspector"><div class="eyebrow">CLIP INSPECTOR</div><p class="muted">Select a clip on the timeline to edit its timing, gain or visual properties.</p></div>';
 const track=state.timeline.tracks.find(item=>item.clips.some(clip=>clip.id===state.selectedClipId));
 const clip=track?.clips.find(item=>item.id===state.selectedClipId);
 if(!track||!clip)return '<div class="timeline-clip-inspector"><div class="eyebrow">CLIP INSPECTOR</div><p class="muted">Select a clip on the timeline to edit its properties.</p></div>';
 const metadata=clip.metadata||{},motionKeys=Array.isArray(metadata.motionKeyframes)?metadata.motionKeyframes as MotionKeyframe[]:[],bezierHandles=motionKeys.at(-1)?.bezier??{x1:0.25,y1:0.1,x2:0.25,y2:1},effects=(metadata.timelineEffects||{}) as Record<string,number>,speedAsset=state.assets.find(item=>item.id===clip.assetId),speedEditable=Boolean(speedAsset&&((track.kind==="audio"&&speedAsset.mediaType.startsWith("audio/"))||(track.kind==="video"&&speedAsset.mediaType.startsWith("video/")))),speedInputDisabled=speedEditable?"":"disabled",proxyAssetId=typeof metadata.proxyAssetId==="string"?metadata.proxyAssetId:"",trace=readCreativeTrace(clip)||{storyBeat:"",purpose:"",audiencePromise:"",proofReference:"",decisionNote:""},decisions=readCreativeDecisionHistory(clip),start=Math.round(clip.timelineStart.value),duration=Math.round(clip.duration.value),sourceIn=Math.round(clip.sourceRange.start.value);
 let specific="";
  const clipFadeControls=(track.kind==="video"||track.kind==="audio")?"<div><label>Fade in (seconds)</label><input name=\"fadeInSeconds\" type=\"number\" min=\"0\" max=\"30\" step=\"0.05\" value=\""+esc(metadata.fadeInSeconds??0)+"\"></div><div><label>Fade out (seconds)</label><input name=\"fadeOutSeconds\" type=\"number\" min=\"0\" max=\"30\" step=\"0.05\" value=\""+esc(metadata.fadeOutSeconds??0)+"\"></div><small class=\"muted\">Fades are clamped to clip duration and applied during final FFmpeg rendering. Original media remains unchanged.</small>":"";
const duckingTracks=track.kind==="audio"?state.timeline.tracks.filter(item=>item.kind==="audio"&&item.enabled&&item.id!==track.id):[];
 const duckingControls=track.kind==="audio"?'<div class="full"><label>Dialogue track</label><select name="duckingVoiceTrackId">'+(duckingTracks.length?duckingTracks.map(item=>'<option value="'+esc(item.id)+'">'+esc(item.name)+'</option>').join(""):'<option value="">Add another audio track first</option>')+'</select><div class="audio-ducking-options"><label>Music reduction (dB)<input name="duckingAttenuationDb" type="number" min="0" max="36" step="1" value="12"></label><label>Attack (s)<input name="duckingAttackSeconds" type="number" min="0.01" max="2" step="0.01" value="0.12"></label><label>Release (s)<input name="duckingReleaseSeconds" type="number" min="0.01" max="5" step="0.05" value="0.30"></label></div><button type="button" class="secondary" data-tl-generate-ducking '+(duckingTracks.length?'':'disabled')+'>Generate ducking</button><small class="muted">Creates editable gain keyframes from the selected dialogue track. Review and adjust the envelope; existing pan automation is preserved.</small></div>':"";
     const transitionControls=track.kind==="video"?'<div><label>Transition to next clip</label><select name="transitionType"><option value="" '+(!clip.transitionToNext?'selected':'')+'>Cut (none)</option><option value="dip-to-black" '+(clip.transitionToNext?.type==="dip-to-black"?'selected':'')+'>Dip to black</option><option value="crossfade" '+(clip.transitionToNext?.type==="crossfade"?'selected':'')+'>Video crossfade</option><option value="wipeleft" '+(clip.transitionToNext?.type==="wipeleft"?'selected':'')+'>Wipe left</option><option value="wiperight" '+(clip.transitionToNext?.type==="wiperight"?'selected':'')+'>Wipe right</option><option value="wipeup" '+(clip.transitionToNext?.type==="wipeup"?'selected':'')+'>Wipe up</option><option value="wipedown" '+(clip.transitionToNext?.type==="wipedown"?'selected':'')+'>Wipe down</option><option value="slideleft" '+(clip.transitionToNext?.type==="slideleft"?'selected':'')+'>Slide left</option><option value="slideright" '+(clip.transitionToNext?.type==="slideright"?'selected':'')+'>Slide right</option><option value="slideup" '+(clip.transitionToNext?.type==="slideup"?'selected':'')+'>Slide up</option><option value="slidedown" '+(clip.transitionToNext?.type==="slidedown"?'selected':'')+'>Slide down</option></select></div><div><label>Transition length (frames)</label><input name="transitionFadeFrames" type="number" min="1" max="240" step="1" value="'+esc(clip.transitionToNext?.fadeFrames??12)+'"></div><small class="muted">Dip to black requires adjacent clips. Crossfade, wipes and slides require the next clip to overlap by exactly this many frames. Program-monitor preview composites directional wipes and slides; final FFmpeg renders use the same selected transition.</small>':track.kind==="audio"?'<div><label>Transition to next audio clip</label><select name="transitionType"><option value="" '+(!clip.transitionToNext?'selected':'')+'>Cut (none)</option><option value="crossfade" '+(clip.transitionToNext?.type==="crossfade"?'selected':'')+'>Linear crossfade</option></select></div><div><label>Crossfade length (frames)</label><input name="transitionFadeFrames" type="number" min="1" max="240" step="1" value="'+esc(clip.transitionToNext?.fadeFrames??12)+'"></div><small class="muted">The next enabled audio clip on this track must overlap by exactly this many frames. Preview and cloud render use matching linear-gain envelopes.</small>':"";
 if(track.kind==="audio")specific='<div><label>Playback speed (×)</label><input name="speed" type="number" min="0.25" max="4" step="0.05" '+speedInputDisabled+' value="'+esc(clip.speed??1)+'"></div><div class="full">'+speedCurveEditor(clip,speedEditable)+'</div><small class="muted">Variable-speed audio export requires an FFmpeg worker with the Rubber Band filter (librubberband). The render is rejected clearly if that capability is unavailable.</small><div><label>Gain (dB)</label><input name="gainDb" type="number" min="-60" max="24" step="0.5" value="'+esc(clip.gainDb??0)+'"></div><div><label>Pan (L −1 · C 0 · R +1)</label><input name="pan" type="number" min="-1" max="1" step="0.05" value="'+esc(clip.pan??0)+'"></div><div class="full"><small class="muted">'+(clip.audioAutomation?.length||0)+' automation keyframe(s). Move the playhead inside this clip to record a gain / pan point.</small><button type="button" class="secondary" data-tl-audio-keyframe data-track="'+esc(track.id)+'" data-clip="'+esc(clip.id)+'">Add keyframe at playhead</button></div>'+clipFadeControls+transitionControls+duckingControls;
 if(track.kind==="overlay")specific='<div><label>X position</label><input name="x" type="number" min="-16384" max="16384" value="'+esc(metadata.x??Math.max(0,(state.timeline.width||1920)-Math.round((state.timeline.width||1920)*0.24)-24))+'"></div><div><label>Y position</label><input name="y" type="number" min="-16384" max="16384" value="'+esc(metadata.y??24)+'"></div><div><label>Width (px)</label><input name="width" type="number" min="16" max="16384" value="'+esc(metadata.width??Math.round((state.timeline.width||1920)*0.24))+'"></div><div><label>Height (px)</label><input name="height" type="number" min="16" max="16384" value="'+esc(metadata.height??Math.round((state.timeline.height||1080)*0.24))+'"></div><div><label>Opacity</label><input name="opacity" type="number" min="0" max="1" step="0.05" value="'+esc(metadata.opacity??1)+'"></div><div><label>Rotation (degrees)</label><input name="rotation" type="number" min="-3600" max="3600" step="1" value="'+esc(metadata.rotation??0)+'"></div><div><label>New keyframe interpolation</label><select name="motionInterpolation"><option value="linear">Linear</option><option value="ease-in">Ease in</option><option value="ease-out">Ease out</option><option value="ease-in-out">Ease in / out</option><option value="bezier">Custom cubic Bezier</option><option value="step">Hold (step)</option></select></div><svg class="motion-bezier-graph" viewBox="0 0 300 110" role="group" aria-label="Draggable cubic Bezier easing control points. Drag either handle to shape interpolation."><path d="M18 90L282 10" class="motion-bezier-diagonal"/><line data-motion-bezier-line="1" x1="18" y1="90" x2="'+(18+264*bezierHandles.x1).toFixed(1)+'" y2="'+(50-20*bezierHandles.y1).toFixed(1)+'" class="motion-bezier-guide"/><line data-motion-bezier-line="2" x1="282" y1="10" x2="'+(18+264*bezierHandles.x2).toFixed(1)+'" y2="'+(50-20*bezierHandles.y2).toFixed(1)+'" class="motion-bezier-guide"/><path data-motion-bezier-path d="M18 90 C'+(18+264*bezierHandles.x1).toFixed(1)+' '+(50-20*bezierHandles.y1).toFixed(1)+' '+(18+264*bezierHandles.x2).toFixed(1)+' '+(50-20*bezierHandles.y2).toFixed(1)+' 282 10" class="motion-bezier-curve"/><circle data-tl-bezier-handle="1" cx="'+(18+264*bezierHandles.x1).toFixed(1)+'" cy="'+(50-20*bezierHandles.y1).toFixed(1)+'" r="6" tabindex="0" role="slider" aria-label="Bezier first control handle"/><circle data-tl-bezier-handle="2" cx="'+(18+264*bezierHandles.x2).toFixed(1)+'" cy="'+(50-20*bezierHandles.y2).toFixed(1)+'" r="6" tabindex="0" role="slider" aria-label="Bezier second control handle"/></svg><small class="muted">Drag the handles or edit their numeric values. X controls timing; Y controls easing strength. Select Custom cubic Bezier to use this curve.</small><div class="motion-bezier-handles"><div><label>Bezier X1</label><input name="bezierX1" type="number" min="0" max="1" step="0.01" value="'+esc((motionKeys.at(-1)?.bezier?.x1??0.25))+'"></div><div><label>Bezier Y1</label><input name="bezierY1" type="number" min="-2" max="2" step="0.01" value="'+esc((motionKeys.at(-1)?.bezier?.y1??0.1))+'"></div><div><label>Bezier X2</label><input name="bezierX2" type="number" min="0" max="1" step="0.01" value="'+esc((motionKeys.at(-1)?.bezier?.x2??0.25))+'"></div><div><label>Bezier Y2</label><input name="bezierY2" type="number" min="-2" max="2" step="0.01" value="'+esc((motionKeys.at(-1)?.bezier?.y2??1))+'"></div></div><div><label>Playback mode</label><select name="motionPlaybackMode"><option value="none" '+(metadata.motionPlaybackMode!=="loop"&&metadata.motionPlaybackMode!=="ping-pong"?"selected":"")+'>Once</option><option value="loop" '+(metadata.motionPlaybackMode==="loop"?"selected":"")+'>Loop</option><option value="ping-pong" '+(metadata.motionPlaybackMode==="ping-pong"?"selected":"")+'>Ping-pong</option></select></div><div class="full"><small class="muted">'+motionKeys.length+' transform keyframe(s). Position, size, opacity and rotation interpolate in preview and exports. Loop/ping-pong repeats between the first and last keyframes; start at 0s for a full-clip loop.</small><div class="motion-keyframe-list">'+motionKeys.map((point,index)=>'<div class="speed-curve-point"><span class="speed-curve-index">'+(index+1)+'</span><button type="button" class="secondary" data-tl-motion-select="'+index+'">'+point.timeSeconds.toFixed(3)+'s · '+esc(point.interpolation||"linear")+'</button><button type="button" class="secondary" data-tl-motion-remove="'+index+'">Remove</button></div>').join("")+'</div><button type="button" class="secondary" data-tl-motion-keyframe data-track="'+esc(track.id)+'" data-clip="'+esc(clip.id)+'">◆ Add transform keyframe at playhead</button><div class="motion-preset-actions"><button type="button" class="secondary" data-tl-motion-preset="fade-in">Fade in</button><button type="button" class="secondary" data-tl-motion-preset="slide-left">Slide in</button><button type="button" class="secondary" data-tl-motion-preset="zoom-in">Zoom in</button><button type="button" class="secondary" data-tl-motion-preset="pop">Pop</button></div><div class="motion-preset-actions"><button type="button" class="secondary" data-tl-motion-copy '+(motionKeys.length?'':'disabled')+'>Copy motion</button><button type="button" class="secondary" data-tl-motion-paste '+(motionClipboard?'':'disabled')+'>Paste motion</button></div></div>';
 const videoMotionControls='<div class="full timeline-effect-stack"><div class="eyebrow">PRIMARY VIDEO TRANSFORM · NON-DESTRUCTIVE</div><div class="form-grid"><div><label>X position (px)</label><input name="x" type="number" min="-16384" max="16384" value="'+esc(metadata.x??0)+'"></div><div><label>Y position (px)</label><input name="y" type="number" min="-16384" max="16384" value="'+esc(metadata.y??0)+'"></div><div><label>Width (px)</label><input name="width" type="number" min="16" max="16384" value="'+esc(metadata.width??state.timeline.width)+'"></div><div><label>Height (px)</label><input name="height" type="number" min="16" max="16384" value="'+esc(metadata.height??state.timeline.height)+'"></div><div><label>Opacity</label><input name="opacity" type="number" min="0" max="1" step="0.05" value="'+esc(metadata.opacity??1)+'"></div><div><label>Rotation (degrees)</label><input name="rotation" type="number" min="-3600" max="3600" step="1" value="'+esc(metadata.rotation??0)+'"></div><div class="full"><label>New keyframe interpolation</label><select name="transformInterpolation"><option value="linear">Linear</option><option value="ease-in">Ease in</option><option value="ease-out">Ease out</option><option value="ease-in-out">Ease in / out</option><option value="bezier">Custom cubic Bezier</option><option value="step">Hold (step)</option></select></div><div class="motion-bezier-handles"><div><label>Bezier X1</label><input name="bezierX1" type="number" min="0" max="1" step="0.01" value="'+esc((motionKeys.at(-1)?.bezier?.x1??0.25))+'"></div><div><label>Bezier Y1</label><input name="bezierY1" type="number" min="-2" max="2" step="0.01" value="'+esc((motionKeys.at(-1)?.bezier?.y1??0.1))+'"></div><div><label>Bezier X2</label><input name="bezierX2" type="number" min="0" max="1" step="0.01" value="'+esc((motionKeys.at(-1)?.bezier?.x2??0.25))+'"></div><div><label>Bezier Y2</label><input name="bezierY2" type="number" min="-2" max="2" step="0.01" value="'+esc((motionKeys.at(-1)?.bezier?.y2??1))+'"></div></div><div><label>Playback mode</label><select name="motionPlaybackMode"><option value="none" '+(metadata.motionPlaybackMode!=="loop"&&metadata.motionPlaybackMode!=="ping-pong"?"selected":"")+'>Once</option><option value="loop" '+(metadata.motionPlaybackMode==="loop"?"selected":"")+'>Loop</option><option value="ping-pong" '+(metadata.motionPlaybackMode==="ping-pong"?"selected":"")+'>Ping-pong</option></select></div></div><small class="muted">'+motionKeys.length+' transform keyframe(s). The same animation is used by preview, local export and cloud export. Loop/ping-pong repeats between the first and last keyframes; start at 0s for a full-clip loop.</small><div class="motion-keyframe-list">'+motionKeys.map((point,index)=>'<div class="speed-curve-point"><span class="speed-curve-index">'+(index+1)+'</span><button type="button" class="secondary" data-tl-motion-select="'+index+'">'+point.timeSeconds.toFixed(3)+'s · '+esc(point.interpolation||"linear")+'</button><button type="button" class="secondary" data-tl-motion-remove="'+index+'">Remove</button></div>').join("")+'</div><button type="button" class="secondary" data-tl-motion-keyframe data-track="'+esc(track.id)+'" data-clip="'+esc(clip.id)+'">◆ Add transform keyframe at playhead</button><div class="motion-preset-actions"><button type="button" class="secondary" data-tl-motion-preset="fade-in">Fade in</button><button type="button" class="secondary" data-tl-motion-preset="slide-left">Slide in</button><button type="button" class="secondary" data-tl-motion-preset="zoom-in">Zoom in</button><button type="button" class="secondary" data-tl-motion-preset="pop">Pop</button></div><div class="motion-preset-actions"><button type="button" class="secondary" data-tl-motion-copy '+(motionKeys.length?'':'disabled')+'>Copy motion</button><button type="button" class="secondary" data-tl-motion-paste '+(motionClipboard?'':'disabled')+'>Paste motion</button></div></div>';
 if(track.kind==="video")specific='<div><label>Playback speed (×)</label><input name="speed" type="number" min="0.25" max="4" step="0.05" '+speedInputDisabled+' value="'+esc(clip.speed??1)+'"></div><div class="full">'+speedCurveEditor(clip,speedEditable)+'</div><div><label>Slow-motion interpolation</label><select name="motionInterpolation"><option value="" '+(metadata.motionInterpolation!=="optical-flow"?'selected':'')+'>Off · native frame cadence</option><option value="optical-flow" '+(metadata.motionInterpolation==="optical-flow"?'selected':'')+'>Optical flow · motion compensated</option></select></div><small class="muted">Optical flow synthesizes intermediate frames for clips with playback below 1×. Requires FFmpeg minterpolate; the worker fails clearly if unavailable.</small>'+videoMotionControls+transitionControls+'<div class="full timeline-effect-stack"><div class="eyebrow">NON-DESTRUCTIVE EFFECT LAYER</div><p class="muted">Brightness, contrast and saturation preview live. Denoise and sharpen are applied during rendering. Original media remains unchanged.</p><div class="form-grid"><div><label>Brightness</label><input name="effectBrightness" type="number" min="-0.5" max="0.5" step="0.01" value="'+esc(effects.brightness??0)+'"></div><div><label>Contrast</label><input name="effectContrast" type="number" min="0.5" max="2" step="0.05" value="'+esc(effects.contrast??1)+'"></div><div><label>Saturation</label><input name="effectSaturation" type="number" min="0" max="2" step="0.05" value="'+esc(effects.saturation??1)+'"></div><div><label>Denoise</label><input name="effectDenoise" type="number" min="0" max="10" step="0.25" value="'+esc(effects.denoise??0)+'"></div><div><label>Sharpen</label><input name="effectSharpen" type="number" min="0" max="1" step="0.05" value="'+esc(effects.sharpen??0)+'"></div></div></div>'+clipFadeControls;
 if(track.kind==="caption")specific='<div class="caption-preset-control"><label>Caption style preset</label><select id="tl-caption-preset" name="captionPreset"><option value="">Custom · current settings</option>'+CAPTION_PRESETS.map(preset=>'<option value="'+preset.id+'" '+(metadata.presetId===preset.id?"selected":"")+' title="'+esc(preset.description)+'">'+esc(preset.label)+'</option>').join("")+'</select><small>Presets update the same properties used by the FFmpeg subtitle renderer. Fine-tune this clip or apply the selected look to the entire track.</small><button type="button" class="secondary" data-tl-action="apply-caption-preset-track" '+(track.locked?"disabled":"")+'>Apply preset to entire caption track</button></div><div><label>Font family</label><input name="fontName" value="'+esc(metadata.fontName??"DejaVu Sans")+'"></div><div><label>Font size</label><input name="fontSize" type="number" min="12" max="96" value="'+esc(metadata.fontSize??32)+'"></div><div><label>Text color</label><input name="primaryColor" type="color" value="'+esc(metadata.primaryColor??"#FFFFFF")+'"></div><div><label>Caption placement</label><select name="alignment">'+[1,2,3,4,5,6,7,8,9].map(n=>'<option value="'+n+'" '+(Number(metadata.alignment??2)===n?"selected":"")+'">'+n+'</option>').join("")+'</select></div><div><label>Background panel</label><select name="backgroundMode"><option value="box" '+(metadata.backgroundMode!=="none"?"selected":"")+' >Behind captions</option><option value="none" '+(metadata.backgroundMode==="none"?"selected":"")+' >No panel</option></select></div><div><label>Panel color</label><input name="backgroundColor" type="color" value="'+esc(metadata.backgroundColor??"#000000")+'"></div><div><label>Panel opacity</label><input name="backgroundOpacity" type="number" min="0" max="1" step="0.05" value="'+esc(metadata.backgroundOpacity??0.68)+'"></div><div><label>Outline</label><input name="outline" type="number" min="0" max="8" step="0.5" value="'+esc(metadata.outline??2)+'"></div><div><label>Shadow</label><input name="shadow" type="number" min="0" max="8" step="0.5" value="'+esc(metadata.shadow??1)+'"></div><div><label>Bottom safe-area margin</label><input name="marginV" type="number" min="0" max="240" value="'+esc(metadata.marginV??42)+'"></div>';
 const sourceDuration=Number(speedAsset?.metadata?.durationSeconds??speedAsset?.metadata?.duration??0);
  const lumaSourceEligible=state.mode==="cloud"&&track.kind==="video"&&Boolean(state.cloudProjectId&&speedAsset&&speedAsset.projectId===state.cloudProjectId&&speedAsset.mediaType.startsWith("video/")&&Number.isFinite(sourceDuration)&&sourceDuration>0),lumaSourceSeconds=Math.ceil(sourceDuration),lumaHandoff=lumaSourceEligible?'<div class="full timeline-effect-stack"><div class="eyebrow">AI SOURCE OPERATIONS · LUMA RAY 3.2</div>'+((lumaSourceSeconds===5||lumaSourceSeconds===10)?'<button type="button" class="secondary wide" data-tl-action="send-to-luma-edit" data-tl-asset-id="'+esc(speedAsset?.id??"")+'" data-tl-source-duration="'+esc(lumaSourceSeconds)+'">✦ Edit selected source with Luma Ray 3.2</button>':"")+((lumaSourceSeconds>=2&&lumaSourceSeconds<=10)?'<button type="button" class="secondary wide" data-tl-action="send-to-luma-reframe" data-tl-asset-id="'+esc(speedAsset?.id??"")+'" data-tl-source-duration="'+esc(lumaSourceSeconds)+'">▣ Reframe selected source with Luma Ray 3.2</button>':"")+(lumaSourceSeconds>=2&&lumaSourceSeconds<=10?'<small class="muted">Reframe preserves source footage frame-for-frame and outpaints to the selected aspect ratio. Source duration: '+sourceDuration.toFixed(2)+'s. The original timeline clip is preserved.</small>':'<small class="muted">Luma source reframe requires a 2–10 second source. Current source: '+sourceDuration.toFixed(2)+'s.</small>')+'</div>':"";
 return '<div class="timeline-clip-inspector"><div class="eyebrow">CLIP INSPECTOR · '+esc(track.kind.toUpperCase())+'</div><form id="tl-clip-inspector" data-track="'+esc(track.id)+'" data-clip="'+esc(clip.id)+'"><div class="form-grid"><div><label>Clip name</label><input name="name" value="'+esc(clip.name)+'" required></div><div><label>Timeline start (frames)</label><input name="start" type="number" min="0" value="'+start+'"></div><div><label>Duration (frames)</label><input name="duration" type="number" min="1" value="'+duration+'"></div><div><label>Source in (source frames)</label><input name="sourceIn" type="number" min="0" value="'+sourceIn+'"></div>'+lumaHandoff+specific+'</div><div class="eyebrow" style="margin-top:16px">CREATIVE INTENT LINK</div><div class="form-grid"><div><label>Story beat</label><input name="storyBeat" maxlength="120" value="'+esc(trace.storyBeat)+'" placeholder="Opening hook / Proof / Payoff"></div><div><label>Audience promise served</label><input name="audiencePromise" maxlength="300" value="'+esc(trace.audiencePromise)+'" placeholder="What did we promise viewers?"></div><div class="full"><label>Why this shot exists</label><textarea name="purpose" maxlength="500" rows="2" placeholder="What information, emotion or transition does it contribute?">'+esc(trace.purpose)+'</textarea></div><div><label>Proof / source reference</label><input name="proofReference" maxlength="300" value="'+esc(trace.proofReference)+'" placeholder="Evidence ID, source or approved claim"></div><div><label>Creative decision note</label><input name="decisionNote" maxlength="500" value="'+esc(trace.decisionNote)+'" placeholder="Why this take, framing or edit was chosen"></div></div>'+(decisions.length?'<div class="eyebrow" style="margin-top:16px">CREATIVE DECISION HISTORY · '+decisions.length+'</div><div class="timeline-quality-list">'+decisions.slice().reverse().slice(0,8).map(item=>'<article class="timeline-quality-item info"><b>r'+item.sequence+' · '+esc(item.summary)+'</b><p>'+esc(item.recordedAt)+'</p></article>').join("")+'</div>':'')+'<button class="secondary">Save clip properties and intent</button></form>'+timelineMediaTools(track,clip,sourceIn,proxyAssetId,String(metadata.proxyAssetName||""))+'</div>';
}
async function loadRevisionHistory(){
 if(state.mode!=="cloud"||!state.timeline)throw new Error("Revision history is available for a selected cloud timeline.");
 const result=await apiRequest<{revisions:TimelineRevisionSummary[]}>("/api/cloud/timelines/"+encodeURIComponent(state.timeline.id)+"/revisions?limit=50");
 state.revisionHistory=result.revisions||[];state.revisionHistoryOpen=true;state.historyCompareTimeline=null;state.historyComparison=null;state.selectedHistoryRevision=0;
}
function timelineRevisionPanel(){
 if(!state.revisionHistoryOpen)return "";
 const rows=state.revisionHistory.map(item=>'<article class="timeline-history-row"><div><b>r'+item.revision+' · '+esc(item.name)+'</b><small>'+esc(new Date(item.createdAt).toLocaleString())+'</small></div><div class="timeline-history-actions"><button class="secondary" data-tl-action="compare-revision" data-revision="'+item.revision+'">Compare</button><button class="secondary" data-tl-action="restore-revision" data-revision="'+item.revision+'" '+(item.revision===state.serverRevision?'disabled':'')+'>Restore</button></div></article>').join("");
 const comparison=state.historyComparison?'<div class="timeline-history-comparison"><b>Comparison · r'+state.selectedHistoryRevision+' → current r'+state.serverRevision+'</b><p>'+esc(state.historyComparison.summary)+'</p>'+(state.historyComparison.changes.length?'<ul>'+state.historyComparison.changes.slice(0,24).map(change=>'<li>'+esc(change.kind)+' · '+esc(change.clipName)+' — '+esc(change.fields.join(", "))+'</li>').join("")+'</ul>':'<p class="muted">No clip-level differences detected.</p>')+'</div>':"";
 return '<section class="panel timeline-history"><div class="timeline-panel-heading"><div><div class="eyebrow">DURABLE CLOUD REVISION HISTORY</div><h3>Saved sequence versions</h3></div><button class="secondary" data-tl-action="close-revision-history">Close</button></div><p class="muted">Immutable snapshots are captured by the database when a timeline revision is created or updated. Restoring a snapshot creates a new current revision; it never rewrites history.</p>'+(rows||'<p class="muted">No saved revisions are available yet. Apply the revision-history database migration to enable snapshots.</p>')+comparison+'</section>';
}

function intelligentEditSessionPanel(){
 if(state.mode!=="cloud"||!state.timeline)return "";
 const clips=state.timeline.tracks.filter(track=>track.kind==="video").flatMap(track=>track.clips);
 const plan=state.editSessionPlan&&state.editSessionTimelineId===state.timeline.id&&state.editSessionRevision===state.serverRevision?state.editSessionPlan:null;
 const status=state.editSessionPlan&&!plan?"The saved timeline changed after this plan. Generate a fresh plan before relying on its estimates.":state.editSessionStatus;
 const rows=plan?plan.edits.map(edit=>{
  const route=edit.recommendedRoute;
  return '<article class="timeline-history-row"><div><b>'+esc(edit.tool.replace(/-/g," "))+' · '+esc(edit.shotId)+'</b><small>'+esc(edit.status.replace(/-/g," "))+' · '+(route?esc(route.provider+" / "+route.model+" · "+route.currency+" "+route.estimatedProviderCostUsd.toFixed(4)):"No verified priced route")+'</small></div></article>';
 }).join(""):"";
 const summary=plan?'<div class="timeline-quality-grid"><div class="timeline-quality-item info"><b>'+plan.summary.editCount+'</b><small>Edits</small></div><div class="timeline-quality-item info"><b>'+plan.summary.shotCount+'</b><small>Shots</small></div><div class="timeline-quality-item info"><b>'+plan.summary.pricedEditCount+'</b><small>Priced routes</small></div><div class="timeline-quality-item '+(plan.summary.withinBudget?"info":"warning")+'"><b>'+(plan.summary.estimatedProviderCostTotal===null?"Mixed / unavailable":esc(String(plan.summary.currency||"USD")+" "+plan.summary.estimatedProviderCostTotal.toFixed(4)))+'</b><small>'+(plan.summary.withinBudget?"Within estimate budget":"Budget or route gate")+'</small></div></div><div class="timeline-history-list">'+(rows||'<p class="muted">No edit routes are available.</p>')+'</div><div class="notice">Preview only · No provider request submitted · No credits reserved · Source and timeline unchanged. Execution requires fresh quotes, explicit approval, budget reservation, worker readiness and private output ingestion.</div>':"";
 return '<section class="panel timeline-history" style="margin-top:16px"><div class="timeline-panel-heading"><div><div class="eyebrow">INTELLIGENT EDITING ROOM · BATCH 306</div><h3>Plan a multi-shot editing session</h3></div><span class="muted">Saved cloud revision r'+state.serverRevision+'</span></div><p class="muted">Choose multiple shots, define a localized change and preview compatible priced routes before deciding whether to generate. Overlapping edits to the same shot must be explicitly stacked in the advanced API.</p><form id="tl-edit-session-form"><label>Video shots <small>(select multiple)</small></label><select name="clipIds" multiple size="5" required>'+(clips.map(clip=>'<option value="'+esc(clip.id)+'" '+(clip.id===state.selectedClipId?'selected':'')+'>'+esc(clip.name||clip.id)+'</option>').join("")||'<option value="">No video clips available</option>')+'</select><small>Select two or more shots for a campaign-wide edit, or one shot for a focused revision.</small><div class="timeline-quality-grid"><div><label>Start (seconds)</label><input name="startSeconds" type="number" min="0" max="28" step="0.1" value="0" required></div><div><label>End (seconds)</label><input name="endSeconds" type="number" min="2" max="30" step="0.1" value="8" required></div></div><label>Editing operation</label><select name="tool"><option value="prompt-edit">Prompt edit</option><option value="object-remove">Remove object</option><option value="object-replace">Replace object</option><option value="person-replace">Replace person</option><option value="location-change">Change location</option><option value="relight">Relight</option><option value="camera-change">Change camera</option><option value="restyle">Restyle</option></select><label>Requested change and preservation instructions</label><textarea name="prompt" maxlength="1000" rows="3" required placeholder="Describe exactly what should change and what must remain untouched."></textarea><div class="timeline-quality-grid"><div><label>Output resolution</label><select name="resolution"><option value="720p">720p</option><option value="1080p">1080p</option><option value="480p">480p</option><option value="4k">4K</option></select></div><div><label>Maximum provider estimate (USD)</label><input name="maxEstimatedUsd" type="number" min="0.01" max="100000" step="0.01" value="20" required></div></div><button class="primary wide" type="submit" '+(clips.length?"":"disabled")+'>'+ (state.editSessionPlan?"Refresh editing plan":"Preview editing plan")+'</button></form><p class="muted" aria-live="polite">'+esc(status)+'</p>'+summary+'</section>';
}


function videoFinishingPlannerPanel(){
 if(state.mode!=="cloud"||!state.timeline||!state.cloudProjectId)return "";
 const videoAssets=state.assets.filter(asset=>asset.mediaType.startsWith("video/")&&asset.projectId===state.cloudProjectId);
 const probedAssets=videoAssets.filter(asset=>{
  const probe=asset.metadata?.probe as {format?:{duration?:unknown};streams?:Array<{codec_type?:string}>}|undefined;
  return Number.isFinite(Number(probe?.format?.duration))&&Array.isArray(probe?.streams)&&probe.streams.some(stream=>stream.codec_type==="video");
 });
 const current=state.finishingPlan&&state.finishingPlanTimelineId===state.timeline.id&&state.finishingPlanRevision===state.serverRevision?state.finishingPlan:null;
 const stale=Boolean(state.finishingPlan&&!current);
 const rows=current?current.steps.map(step=>'<article class="timeline-history-row"><div><b>'+esc(step.kind.replaceAll("_"," "))+' · '+esc(step.providerEstimate.model)+'</b><small>'+esc(step.providerEstimate.provider)+' · '+step.providerEstimate.estimatedCredits+' credits · '+esc(step.providerEstimate.formula)+'</small></div><strong>
 if(state.mode!=="cloud"||!state.timeline)return "";
 const videoClips=state.timeline.tracks.filter(track=>track.kind==="video").flatMap(track=>track.clips.map(clip=>({clip,track})));
 const graph=state.revisionImpactGraph&&state.revisionImpactTimelineId===state.timeline.id&&state.revisionImpactGraph.sourceRevision===state.serverRevision?state.revisionImpactGraph:null;
 const impactStatus=state.revisionImpactGraph&&!graph?"The saved timeline changed after this preview. Generate a fresh preview before relying on these results.":state.revisionImpactStatus;
 const rows=graph?graph.nodes.filter(node=>node.impact!=="unaffected").slice(0,80).map(node=>'<article class="timeline-history-row"><div><b>'+esc(node.kind.toUpperCase())+' · '+esc(node.id)+'</b><small>'+esc(node.impact.replace(/_/g," "))+' · '+esc(node.strategy.replace(/_/g," "))+(node.distance===null?"":" · distance "+node.distance)+'</small></div></article>').join(""):"";
 const summary=graph?'<div class="timeline-quality-grid"><div class="timeline-quality-item info"><b>'+graph.directlyChangedIds.length+'</b><small>Direct changes</small></div><div class="timeline-quality-item info"><b>'+graph.dependentIds.length+'</b><small>Downstream artifacts</small></div><div class="timeline-quality-item info"><b>'+graph.unaffectedIds.length+'</b><small>Preserved artifacts</small></div><div class="timeline-quality-item '+(graph.requiresHumanReview?"warning":"info")+'"><b>'+(graph.requiresHumanReview?"Required":"Not flagged")+'</b><small>Human review</small></div></div><p class="muted">'+(graph.invalidatedApprovalIds.length?graph.invalidatedApprovalIds.length+" approval(s) require re-review. ":"No approval nodes were affected. ")+'Only impacted work is listed below; unaffected artifacts remain preserved.</p><div class="timeline-history-list">'+(rows||'<p class="muted">No downstream dependencies were found.</p>')+'</div><div class="notice">Planning only · Provider not submitted · Pricing not quoted · Execution disabled. Fresh preflight and explicit approval are required before any execution.</div>':"";
 return '<section class="panel timeline-history" style="margin-top:16px"><div class="timeline-panel-heading"><div><div class="eyebrow">REVISION INTELLIGENCE · READ-ONLY</div><h3>Preview the impact of a change</h3></div><span class="muted">Saved cloud revision r'+state.serverRevision+'</span></div><p class="muted">Select the shot you intend to change. We will trace its source asset through dependent timeline clips, render segments and delivery outputs before you spend credits.</p><form id="tl-revision-impact-form"><label>Video shot</label><select name="clipId" required>'+(videoClips.map(({clip})=>'<option value="'+esc(clip.id)+'" '+(clip.id===state.selectedClipId?'selected':'')+'>'+esc(clip.name)+'</option>').join("")||'<option value="">No video clips available</option>')+'</select><label>Requested change</label><textarea name="changeRequest" maxlength="2000" rows="3" required placeholder="e.g. Replace the product label with the approved blue packaging; preserve the actor, camera move and background."></textarea><label>Revision operation</label><select name="operation"><option value="local-edit">Localized edit · preserve the shot</option><option value="replace-shot">Replace the selected shot</option><option value="structural-replan">Structural re-plan</option></select><small>Localized edits remain blocked until the selected provider exposes a verified capability contract. This preview never calls a provider, reserves credits or changes your timeline.</small><button class="primary wide" type="submit" '+(videoClips.length?"":"disabled")+'>Preview downstream impact</button></form><p class="muted" aria-live="polite">'+esc(impactStatus)+'</p>'+summary+'</section>';
}
function previewAssetForClip(clip:TimelineTrack["clips"][number],source:Asset){
 const selected=selectTimelinePreviewAsset(clip,source,state.assets);return state.previewUnavailableAssetIds.includes(selected.id)?source:selected;
}
function updatePreviewDiagnostics(){
 const output=document.querySelector<HTMLElement>("#tl-preview-diagnostics");
 if(output)output.textContent="Sources "+state.previewDiagnostics.sourceCount+" · proxies "+state.previewDiagnostics.proxyCount+" · proxy fallbacks "+state.previewDiagnostics.proxyFallbacks+" · dropped frames "+state.previewDiagnostics.droppedFrames+"/"+state.previewDiagnostics.totalFrames+" · stalls "+state.previewDiagnostics.stalls+" · media errors "+state.previewDiagnostics.errors;
}
function releaseTimelinePreview(){
 stopTimelinePlayback();
 state.audioPreviewEngine?.dispose();state.audioPreviewEngine=null;
 for(const url of Object.values(state.previewAssetUrls))if(url.startsWith("blob:"))URL.revokeObjectURL(url);
 state.previewAssetUrls={};state.previewAssetUrlExpiresAt={};state.previewUnavailableAssetIds=[];state.previewRefreshAttemptedAssetIds=[];state.previewLoaded=false;state.previewLoading=false;state.playheadFrame=0;state.previewDiagnostics={droppedFrames:0,totalFrames:0,stalls:0,errors:0,sourceCount:0,proxyCount:0,proxyFallbacks:0};
}
async function signedCloudPreviewUrl(asset:Asset):Promise<string>{
 const signed=await apiRequest<{asset:Asset;url:string;expiresIn:number}>("/api/cloud/assets/"+encodeURIComponent(asset.id));
 let mediaUrl:URL;try{mediaUrl=new URL(signed.url);}catch{throw new Error("Cloud storage returned an invalid preview URL.");}
 if(signed.asset?.id!==asset.id||signed.asset.mediaType!==asset.mediaType||mediaUrl.protocol!=="https:"||mediaUrl.username||mediaUrl.password||mediaUrl.hash||!mediaUrl.pathname.includes("/storage/v1/object/sign/")||!Number.isInteger(signed.expiresIn)||signed.expiresIn<30||signed.expiresIn>3600)throw new Error("Cloud storage returned an unsafe or mismatched preview asset.");
 state.previewAssetUrlExpiresAt[asset.id]=Date.now()+signed.expiresIn*1000;
 return mediaUrl.href;
}
async function previewUrlForAsset(asset:Asset):Promise<string>{
 const cached=state.previewAssetUrls[asset.id];
 if(state.mode==="cloud"){
  if(cached&&isTimelinePreviewUrlFresh(state.previewAssetUrlExpiresAt[asset.id]||0))return cached;
  try{
   const renewed=await signedCloudPreviewUrl(asset);
   state.previewAssetUrls[asset.id]=renewed;
   return renewed;
  }catch(error){
   delete state.previewAssetUrls[asset.id];
   delete state.previewAssetUrlExpiresAt[asset.id];
   throw error;
  }
 }
 if(cached)return cached;
 const blob=await apiRequestBlob("/api/assets/"+encodeURIComponent(asset.id)+"/file");
 const url=URL.createObjectURL(blob);
 state.previewAssetUrls[asset.id]=url;
 return url;
}
function updateCloudWaveformElement(assetId:string){
 const imageUrl=state.cloudWaveformPreviews[assetId],message=state.cloudWaveformStatus[assetId]||"Waveform appears after preview loads.";
 document.querySelectorAll<HTMLElement>('[data-cloud-waveform="'+CSS.escape(assetId)+'"]').forEach(container=>{
  if(imageUrl){const image=document.createElement("img");image.src=imageUrl;image.alt="Audio waveform";image.loading="lazy";container.replaceChildren(image);}
  else container.textContent=message;
 });
}
let cloudWaveformLoadInFlight:Promise<void>|null=null;
function loadCloudAudioWaveforms():Promise<void>{
 if(state.mode!=="cloud"||!state.timeline||!state.previewLoaded)return Promise.resolve();
 if(cloudWaveformLoadInFlight)return cloudWaveformLoadInFlight;
 cloudWaveformLoadInFlight=(async()=>{
  const timeline=state.timeline!;
  const ids=[...new Set(timeline.tracks.filter(track=>track.enabled&&track.kind==="audio").flatMap(track=>track.clips.filter(clip=>clip.enabled).map(clip=>clip.assetId)))];
  const pending=ids.filter(id=>!state.cloudWaveformPreviews[id]);
  if(!pending.length)return;
  const Context=window.AudioContext;
  if(typeof Context!=="function"){
   for(const id of pending){state.cloudWaveformStatus[id]="Unavailable · browser audio decoding is not supported.";updateCloudWaveformElement(id);}
   return;
  }
  const context=new Context();
  try{
   for(const id of pending){
    const source=state.assets.find(asset=>asset.id===id);
    if(!source||!source.mediaType.startsWith("audio/"))continue;
    const clip=timeline.tracks.flatMap(track=>track.clips).find(item=>item.assetId===id);
    if(!clip)continue;
    const selected=previewAssetForClip(clip,source);
    const url=state.previewAssetUrls[selected.id]||state.previewAssetUrls[id];
    if(!url){state.cloudWaveformStatus[id]="Unavailable · load preview media first.";updateCloudWaveformElement(id);continue;}
    state.cloudWaveformStatus[id]="Generating waveform…";updateCloudWaveformElement(id);
    try{
     const svg=await createAudioWaveformPreview(url,{decodeAudioData:data=>context.decodeAudioData(data.slice(0)),bucketCount:180,width:540,height:42,maxBytes:24*1024*1024});
     state.cloudWaveformPreviews[id]="data:image/svg+xml;charset=utf-8,"+encodeURIComponent(svg);
     delete state.cloudWaveformStatus[id];
    }catch(error){
     const message=error instanceof Error?error.message:"waveform decode failed";
     state.cloudWaveformStatus[id]=message.includes("size limit")?"Unavailable · audio exceeds the 24 MB preview limit.":"Unavailable · "+message;
    }
    updateCloudWaveformElement(id);
   }
  }finally{
   await context.close().catch(()=>{});
  }
 })().finally(()=>{cloudWaveformLoadInFlight=null;});
 return cloudWaveformLoadInFlight;
}
async function loadTimelinePreview(){
 if(!state.timeline)throw new Error("Open a timeline before loading playback media.");
 state.previewLoading=true;state.previewUnavailableAssetIds=[];
 const required=new Map<string,{asset:Asset;source:Asset}>();let proxyCount=0;
 for(const track of state.timeline.tracks){
  if(!track.enabled||track.kind==="caption")continue;
  for(const clip of track.clips){
   if(!clip.enabled)continue;
   const source=state.assets.find(item=>item.id===clip.assetId);
   if(!source||!(source.mediaType.startsWith("video/")||source.mediaType.startsWith("audio/")||source.mediaType.startsWith("image/")))continue;
   const selected=previewAssetForClip(clip,source);if(selected.id!==source.id)proxyCount++;
   if(track.kind==="overlay"&&!selected.mediaType.startsWith("image/")&&!selected.mediaType.startsWith("video/"))continue;required.set(selected.id,{asset:selected,source});
  }
 }
 if(!required.size){state.previewLoading=false;throw new Error("No enabled accessible video, audio or image clips are available for preview.");}
 try{
  let fallbacks=0;
  for(const {asset,source} of required.values()){
   try{await previewUrlForAsset(asset);}
   catch(error){
    if(asset.id===source.id)throw error;
    state.previewUnavailableAssetIds.push(asset.id);fallbacks++;
    await previewUrlForAsset(source);
   }
  }
  state.previewDiagnostics={...state.previewDiagnostics,droppedFrames:0,totalFrames:0,stalls:0,errors:0,sourceCount:required.size,proxyCount,proxyFallbacks:fallbacks};
  state.previewLoaded=true;state.previewLoading=false;state.message="Preview media loaded for "+required.size+" accessible source(s)"+(proxyCount?" · "+proxyCount+" verified proxy selection(s)":"")+(fallbacks?" · "+fallbacks+" proxy fallback(s) to originals":"")+".";
  if(state.mode==="cloud")void loadCloudAudioWaveforms();
 }catch(error){releaseTimelinePreview();throw error;}
}
function stopTimelinePlayback(){
 state.isPlaying=false;
 if(state.playbackRaf)cancelAnimationFrame(state.playbackRaf);
 state.playbackRaf=0;state.playbackLastTimestamp=0;
 document.querySelectorAll<HTMLMediaElement>("#timeline-playback video[data-preview-media], #timeline-playback audio[data-preview-media]").forEach(media=>media.pause());
}
function syncPreviewAtFrame(frame:number){
 if(!state.timeline)return;
 const maxFrame=Math.ceil(timelineDurationSeconds(state.timeline)*fps());state.playheadFrame=Math.min(maxFrame,Math.max(0,Number.isFinite(frame)?frame:0));
 const seconds=frameToTimelineSeconds(Math.round(state.playheadFrame),state.timeline);
 const playback=getTimelinePlaybackFrame(state.timeline,seconds);
 const active=new Map(playback.active.map(item=>[item.clipId,item]));
 const topVideo=playback.activeVideo[playback.activeVideo.length-1];
 const activeVideoClip=topVideo?state.timeline.tracks.flatMap(track=>track.clips).find(clip=>clip.id===topVideo.clipId):null;
 const effectValues=activeVideoClip?timelineClipPreviewEffectValues(activeVideoClip):{brightness:0,contrast:1,saturation:1,intercept:0};
 for(const id of ["ev-preview-red","ev-preview-green","ev-preview-blue"]){
  const component=document.getElementById(id);
  component?.setAttribute("slope",String(effectValues.contrast));
  component?.setAttribute("intercept",String(effectValues.intercept));
 }
 document.getElementById("ev-preview-saturation")?.setAttribute("values",String(effectValues.saturation));
 const audioActive=playback.activeAudio.length>0;
 if(state.audioPreviewEngine){
  const audioTracks=playback.activeAudio.flatMap(item=>{
   const track=state.timeline!.tracks.find(candidate=>candidate.clips.some(clip=>clip.id===item.clipId));
   const clip=track?.clips.find(candidate=>candidate.id===item.clipId);
   const media=document.querySelector<HTMLMediaElement>('#timeline-playback audio[data-preview-clip="'+CSS.escape(item.clipId)+'"]');
   if(!track||!clip||!media)return [];
   const trackState=state.audioTrackStates[track.id]||{muted:false,solo:false};
   return [{id:item.clipId,media,gainDb:item.gainDb,pan:clip.pan??0,automation:clip.audioAutomation??[],automationTime:Math.max(0,seconds-clip.timelineStart.value/clip.timelineStart.rate),transitionGain:item.transitionGain,muted:trackState.muted,solo:trackState.solo}];
  });
  try{state.audioPreviewEngine.sync(audioTracks);state.audioPreviewEngine.setMasterVolume(state.audioMasterVolume);state.audioPreviewEngine.setMasterMuted(state.audioMasterMuted);state.audioPreviewEngine.setSoloMode(Object.values(state.audioTrackStates).some(track=>track.solo));}catch(error){state.message=error instanceof Error?"Audio preview: "+error.message:"Audio preview could not synchronize.";}
 }
 const hasPicture=playback.active.some(item=>state.assets.some(asset=>asset.id===item.assetId&&((item.trackKind==="video"&&(asset.mediaType.startsWith("video/")||asset.mediaType.startsWith("image/")))||(item.trackKind==="overlay"&&asset.mediaType.startsWith("image/")))));
 const placeholder=document.querySelector<HTMLElement>("#timeline-playback .timeline-preview-placeholder");if(placeholder)placeholder.style.display=hasPicture?"none":"grid";
 document.querySelectorAll<HTMLElement>("#timeline-playback [data-preview-media]").forEach(element=>{
  const clipId=element.dataset.previewClip||"",item=active.get(clipId),kind=element.dataset.previewKind||"";
  const isAudio=kind==="audio",isImage=kind==="image";
  const previewTrack=state.timeline!.tracks.find(track=>track.clips.some(clip=>clip.id===clipId));
  const previewClip=previewTrack?.clips.find(clip=>clip.id===clipId);
  const pictureClip=previewTrack?.kind==="video"&&previewClip?previewClip:null;
  let directionalTransform="none";
  element.style.clipPath="none";
  if(pictureClip&&item&&previewTrack){
   const ordered=previewTrack.clips.filter(clip=>clip.enabled).slice().sort((a,b)=>a.timelineStart.value/a.timelineStart.rate-b.timelineStart.value/b.timelineStart.rate);
   const index=ordered.findIndex(clip=>clip.id===pictureClip.id),previous=ordered[index-1];
   const incoming=previous?.transitionToNext;
   const outgoing=pictureClip.transitionToNext;
   const frameRate=state.timeline!.frameRate.numerator/state.timeline!.frameRate.denominator;
   let transition:NonNullable<typeof incoming>|null=null,role:"incoming"|"outgoing"="incoming",transitionStart=0;
   if(incoming&&["wipeleft","wiperight","wipeup","wipedown","slideleft","slideright","slideup","slidedown"].includes(incoming.type)){
    transition=incoming;role="incoming";transitionStart=pictureClip.timelineStart.value/pictureClip.timelineStart.rate;
   }else if(outgoing&&["wipeleft","wiperight","wipeup","wipedown","slideleft","slideright","slideup","slidedown"].includes(outgoing.type)){
    transition=outgoing;role="outgoing";transitionStart=pictureClip.timelineStart.value/pictureClip.timelineStart.rate+pictureClip.duration.value/pictureClip.duration.rate-outgoing.fadeFrames/frameRate;
   }
   if(transition){
    const transitionDuration=transition.fadeFrames/frameRate;
    const progress=transitionDuration>0?(seconds-transitionStart)/transitionDuration:1;
    const style=directionalVideoTransitionPreviewStyle(transition.type,progress,role);
    element.style.clipPath=style.clipPath;directionalTransform=style.transform;
   }
   element.style.zIndex=String(item.trackIndex*100000+Math.round(item.timelineStartSeconds*1000));
  }else if(item){
   element.style.zIndex=String(item.trackIndex*100000);
  }
  element.style.filter=pictureClip?timelineClipPreviewFilter(pictureClip):"none";
  element.style.opacity=isAudio?"1":String(item?.opacity??1);
  if(isImage){
   element.style.display=item?"block":"none";
   if(pictureClip)element.style.transform=directionalTransform;
   if(previewTrack?.kind==="overlay"&&previewClip&&item){
    const metadata=previewClip.metadata||{},duration=previewClip.duration.value/previewClip.duration.rate,localTime=Math.max(0,seconds-previewClip.timelineStart.value/previewClip.timelineStart.rate),base={x:Number(metadata.x)||0,y:Number(metadata.y)||0,width:Math.max(16,Number(metadata.width)||state.timeline!.width*.24),height:Math.max(16,Number(metadata.height)||state.timeline!.height*.24),opacity:Math.max(0,Math.min(1,Number(metadata.opacity??1))),rotation:Number(metadata.rotation)||0};
    const motion=evaluateMotionKeyframes(metadata.motionKeyframes as MotionKeyframe[]|undefined,localTime,base,duration,(metadata.motionPlaybackMode==="loop"||metadata.motionPlaybackMode==="ping-pong"?metadata.motionPlaybackMode:"none") as MotionPlaybackMode);
    element.style.left=(motion.x/state.timeline!.width*100)+"%";element.style.top=(motion.y/state.timeline!.height*100)+"%";element.style.width=(motion.width/state.timeline!.width*100)+"%";element.style.height=(motion.height/state.timeline!.height*100)+"%";element.style.opacity=String(motion.opacity);element.style.transform="rotate("+motion.rotation+"deg)";element.style.transformOrigin="center center";
   }
   return;
  }
  const media=element as HTMLMediaElement;
  if(!item){media.pause();media.style.display="none";return;}
  media.style.display=isAudio?"none":"block";
  const drift=Math.abs(media.currentTime-item.mediaTimeSeconds);
  if(Number.isFinite(item.mediaTimeSeconds)&&drift>(state.isPlaying?(isAudio?0.08:0.12):0.025)){
   try{media.currentTime=Math.max(0,item.mediaTimeSeconds);}catch{/* wait for media metadata */}
  }
  media.playbackRate=Math.max(0.25,Math.min(4,item.speed||1));
  if(isAudio){
   media.volume=state.audioPreviewEngine?1:Math.max(0,Math.min(1,Math.pow(10,item.gainDb/20)));
  }else{
   media.muted=audioActive||item.clipId!==topVideo?.clipId;
   media.volume=Math.max(0,Math.min(1,Math.pow(10,item.gainDb/20)));
   if(pictureClip){
    const metadata=pictureClip.metadata||{},duration=pictureClip.duration.value/pictureClip.duration.rate,localTime=Math.max(0,seconds-pictureClip.timelineStart.value/pictureClip.timelineStart.rate),base={x:Number(metadata.x)||0,y:Number(metadata.y)||0,width:Math.max(16,Number(metadata.width)||state.timeline!.width),height:Math.max(16,Number(metadata.height)||state.timeline!.height),opacity:Math.max(0,Math.min(1,Number(metadata.opacity??1))),rotation:Number(metadata.rotation)||0},motion=evaluateMotionKeyframes(metadata.motionKeyframes as MotionKeyframe[]|undefined,localTime,base,duration,(metadata.motionPlaybackMode==="loop"||metadata.motionPlaybackMode==="ping-pong"?metadata.motionPlaybackMode:"none") as MotionPlaybackMode);
    media.style.left=(motion.x/state.timeline!.width*100)+"%";media.style.top=(motion.y/state.timeline!.height*100)+"%";media.style.right="auto";media.style.bottom="auto";media.style.width=(motion.width/state.timeline!.width*100)+"%";media.style.height=(motion.height/state.timeline!.height*100)+"%";media.style.opacity=String(motion.opacity);media.style.transform=(directionalTransform!=="none"?directionalTransform+" ":"")+"rotate("+motion.rotation+"deg)";media.style.transformOrigin="center center";
   }else{
    media.style.left="0";media.style.top="0";media.style.right="0";media.style.bottom="0";media.style.width="100%";media.style.height="100%";media.style.opacity="1";media.style.transform="none";
   }
  }
  if(state.isPlaying&&media.paused)void media.play().catch(()=>{state.message="Browser playback was blocked. Press Play again after interacting with the preview.";stopTimelinePlayback();paint();});
  if(!state.isPlaying&&!media.paused)media.pause();
 });
 const output=document.querySelector<HTMLElement>("#tl-preview-time");
 if(output)output.textContent=formatPlaybackTime(state.playheadFrame);
 const slider=document.querySelector<HTMLInputElement>("#tl-preview-seek");
 if(slider&&document.activeElement!==slider)slider.value=String(Math.round(state.playheadFrame));
 let dropped=0,total=0;
 document.querySelectorAll<HTMLVideoElement>("#timeline-playback video[data-preview-media]").forEach(video=>{
  const quality=video.getVideoPlaybackQuality?.();
  if(quality){dropped+=quality.droppedVideoFrames;total+=quality.totalVideoFrames;}
  else{const legacy=video as HTMLVideoElement&{webkitDroppedFrameCount?:number;webkitDecodedFrameCount?:number};dropped+=Number(legacy.webkitDroppedFrameCount||0);total+=Number(legacy.webkitDecodedFrameCount||0);}
 });
 state.previewDiagnostics.droppedFrames=dropped;state.previewDiagnostics.totalFrames=total;updatePreviewDiagnostics();
}
function formatPlaybackTime(frame:number){
 const rate=fps(),seconds=Math.floor(Math.max(0,frame)/rate),ff=Math.floor(Math.max(0,frame)%rate);
 const hh=Math.floor(seconds/3600),mm=Math.floor(seconds%3600/60),ss=seconds%60;
 return [hh,mm,ss,ff].map(value=>String(value).padStart(2,"0")).join(":");
}
async function startTimelinePlayback(){
 if(!state.audioPreviewEngine&&typeof AudioContext!=="undefined"){
  try{state.audioPreviewEngine=new AudioPreviewEngine(new AudioContext());await state.audioPreviewEngine.resume();}
  catch(error){state.audioPreviewEngine?.dispose();state.audioPreviewEngine=null;throw new Error("Audio preview could not initialize: "+(error instanceof Error?error.message:"browser audio is unavailable."));}
 }
 if(!state.previewLoaded)await loadTimelinePreview();
 if(!state.timeline)return;
 const endFrame=clampTimelineFrame(timelineDurationSeconds(state.timeline)*fps(),state.timeline);
 if(state.playheadFrame>=endFrame)state.playheadFrame=0;
 state.isPlaying=true;state.playbackLastTimestamp=performance.now();
 syncPreviewAtFrame(state.playheadFrame);
 const tick=(now:number)=>{
  if(!state.isPlaying||!state.timeline)return;
  const delta=Math.max(0,Math.min(0.1,(now-state.playbackLastTimestamp)/1000));
  state.playbackLastTimestamp=now;
  const next=state.playheadFrame+delta*fps();
  if(next>=endFrame){state.playheadFrame=endFrame;stopTimelinePlayback();syncPreviewAtFrame(endFrame);return;}
  state.playheadFrame=next;syncPreviewAtFrame(next);
  state.playbackRaf=requestAnimationFrame(tick);
 };
 state.playbackRaf=requestAnimationFrame(tick);
}
function stepTimelineFrame(direction:number){
 if(!state.timeline)return;
 stopTimelinePlayback();
 syncPreviewAtFrame(state.playheadFrame+Math.sign(direction));
}
function timelinePlaybackPanel(){
 if(!state.timeline)return "";
 const duration=clampTimelineFrame(timelineDurationSeconds(state.timeline)*fps(),state.timeline);
 const elements=state.previewLoaded?state.timeline.tracks.flatMap((track,trackIndex)=>track.enabled&&track.kind!=="caption"?track.clips.filter(clip=>clip.enabled).map(clip=>{
  const source=state.assets.find(item=>item.id===clip.assetId),asset=source?previewAssetForClip(clip,source):undefined,src=asset?state.previewAssetUrls[asset.id]:"";
  if(!asset||!src||track.kind==="overlay"&&!asset.mediaType.startsWith("image/")&&!asset.mediaType.startsWith("video/"))return "";
  const base='data-preview-media="true" data-preview-clip="'+esc(clip.id)+'" data-preview-kind="'+(asset.mediaType.startsWith("audio/")||track.kind==="audio"?"audio":asset.mediaType.startsWith("image/")?"image":"video")+'" data-preview-proxy="'+(source&&asset.id!==source.id?'true':'false')+'" data-preview-asset="'+esc(asset.id)+'" data-preview-track-index="'+trackIndex+'"';
  if(asset.mediaType.startsWith("audio/")||track.kind==="audio")return '<audio '+base+' preload="metadata" src="'+esc(src)+'"></audio>';
  if(asset.mediaType.startsWith("image/")){
   const metadata=clip.metadata||{},isOverlay=track.kind==="overlay",w=isOverlay?Math.max(16,Math.min(state.timeline!.width,Number(metadata.width)||state.timeline!.width*0.24)):state.timeline!.width,h=isOverlay?Math.max(16,Math.min(state.timeline!.height,Number(metadata.height)||state.timeline!.height*0.24)):state.timeline!.height,x=isOverlay?(metadata.x===undefined?state.timeline!.width-w-24:Number(metadata.x)):0,y=isOverlay?(metadata.y===undefined?24:Number(metadata.y)):0,opacity=isOverlay?Math.max(0,Math.min(1,Number(metadata.opacity??1))):1;
   return '<img '+base+' alt="'+esc(clip.name)+'" src="'+esc(src)+'" style="display:none;z-index:'+trackIndex+';left:'+(x/state.timeline!.width*100)+'%;top:'+(y/state.timeline!.height*100)+'%;width:'+(w/state.timeline!.width*100)+'%;height:'+(h/state.timeline!.height*100)+'%;opacity:'+opacity+'">';
  }
  const metadata=clip.metadata||{},isOverlay=track.kind==="overlay",w=isOverlay?Math.max(16,Math.min(state.timeline!.width,Number(metadata.width)||state.timeline!.width*0.24)):state.timeline!.width,h=isOverlay?Math.max(16,Math.min(state.timeline!.height,Number(metadata.height)||state.timeline!.height*0.24)):state.timeline!.height,x=isOverlay?(metadata.x===undefined?state.timeline!.width-w-24:Number(metadata.x)):0,y=isOverlay?(metadata.y===undefined?24:Number(metadata.y)):0,opacity=isOverlay?Math.max(0,Math.min(1,Number(metadata.opacity??1))):1;
  return '<video '+base+' playsinline '+(isOverlay?'muted ':'')+'preload="metadata" src="'+esc(src)+'" style="display:none;z-index:'+trackIndex+(isOverlay?';position:absolute;left:'+(x/state.timeline!.width*100)+'%;top:'+(y/state.timeline!.height*100)+'%;width:'+(w/state.timeline!.width*100)+'%;height:'+(h/state.timeline!.height*100)+'%;object-fit:contain;opacity:'+opacity:'')+'"></video>';
 }).join(""):"").join(""):"";
 const safeGuide=resolveCaptionSafeAreaGuide(state.timeline.width,state.timeline.height);
 const safeAreaOverlay=state.previewSafeAreaVisible?'<div class="timeline-safe-area-overlay" aria-label="Preview-only safe-area guides"><div class="timeline-safe-area-title-guide" style="inset:'+safeGuide.titleInsetPercent+'%"><span>Title safe · 10% inset</span></div><div class="timeline-safe-area-subtitle-guide" style="left:'+safeGuide.subtitleLeftPercent+'%;right:'+safeGuide.subtitleRightPercent+'%;bottom:'+safeGuide.subtitleBottomPercent+'%;height:'+safeGuide.subtitleHeightPercent+'%"><span>Subtitle guide</span></div></div>':"";
 return '<section class="panel timeline-playback" id="timeline-playback"><div class="timeline-panel-heading"><div><div class="eyebrow">PROGRAM MONITOR · MULTI-TRACK TRANSPORT</div><h3>Sequence playback</h3></div><span class="muted">'+(state.mode==="local"?"LOCAL MEDIA":"PRIVATE CLOUD MEDIA")+'</span></div>'+'<div class="timeline-preview-stage" style="aspect-ratio:'+state.timeline.width+'/'+state.timeline.height+'"><svg class="timeline-preview-filters" width="0" height="0" aria-hidden="true" focusable="false"><defs><filter id="ev-timeline-clip-effects" color-interpolation-filters="sRGB"><feComponentTransfer><feFuncR id="ev-preview-red" type="linear" slope="1" intercept="0"/><feFuncG id="ev-preview-green" type="linear" slope="1" intercept="0"/><feFuncB id="ev-preview-blue" type="linear" slope="1" intercept="0"/></feComponentTransfer><feColorMatrix id="ev-preview-saturation" type="saturate" values="1"/></filter></defs></svg><div class="timeline-preview-placeholder">'+(state.previewLoaded?"No active picture at this playhead position." :"Load preview media to synchronize picture and sound tracks.")+'</div>'+elements+safeAreaOverlay+'</div><div class="timeline-preview-transport"><button class="secondary" data-tl-action="preview-load" '+(state.previewLoading?'disabled':'')+'>'+(state.previewLoading?"Loading media…":state.previewLoaded?"Refresh media":"Load preview media")+'</button><button class="secondary" data-tl-action="toggle-safe-area" aria-pressed="'+state.previewSafeAreaVisible+'">'+(state.previewSafeAreaVisible?"Hide safe-area guides":"Show safe-area guides")+'</button><button class="secondary" data-tl-action="preview-step-back" '+(!state.previewLoaded?'disabled':'')+'>−1 frame</button><button class="primary" data-tl-action="preview-play" '+(state.isPlaying||!state.previewLoaded?'disabled':'')+'>▶ Play</button><button class="secondary" data-tl-action="preview-pause" '+(!state.isPlaying?'disabled':'')+'>Pause</button><button class="secondary" data-tl-action="preview-step-forward" '+(!state.previewLoaded?'disabled':'')+'>+1 frame</button><output id="tl-preview-time">'+formatPlaybackTime(state.playheadFrame)+'</output></div><div class="audio-preview-mixer"><label for="tl-audio-master-volume">Master</label><input id="tl-audio-master-volume" type="range" min="0" max="1" step="0.01" value="'+state.audioMasterVolume+'"><button type="button" class="secondary" data-tl-audio-master-mute aria-pressed="'+state.audioMasterMuted+'">'+(state.audioMasterMuted?"Unmute":"Mute master")+'</button><span>Audio preview mixer · M mute · S solo</span></div><input id="tl-preview-seek" class="timeline-preview-seek" type="range" min="0" max="'+duration+'" step="1" value="'+Math.min(duration,Math.round(state.playheadFrame))+'" '+(!state.previewLoaded?'disabled':'')+'><div class="timeline-preview-meta"><span>00:00:00:00</span><span>'+formatPlaybackTime(duration)+'</span><span>'+fps().toFixed(3)+' fps</span></div><div class="timeline-preview-diagnostics" id="tl-preview-diagnostics">Sources 0 · proxies 0 · proxy fallbacks 0 · dropped frames 0/0 · stalls 0 · media errors 0</div><p class="muted">Active video, image overlays and dedicated audio clips follow one sequence clock. Verified source-linked proxies are preferred for playback; final renders continue using canonical originals. Browser seeking remains best-effort.</p></section>';
}
function variantComparisonPanel(){
 if(!state.timeline?.metadata?.variantOf)return "";
 if(!state.variantReport)return '<section class="panel timeline-quality"><div class="eyebrow">VARIANT COMPARISON</div><p class="muted">The original sequence could not be loaded for comparison. The variant remains independent and unchanged.</p></section>';
 const report=state.variantReport;
 return '<section class="panel timeline-quality"><div class="timeline-panel-heading"><div><div class="eyebrow">NON-DESTRUCTIVE VARIANT COMPARISON</div><h3>'+esc(state.variantBaseName)+' → '+esc(state.timeline.name)+'</h3></div><span class="job-status '+(report.changes.length?'running':'completed')+'">'+(report.changes.length?'Changes detected':'No differences')+'</span></div><p class="muted">'+esc(report.summary)+'</p><div class="creative-plan-meta"><span>'+report.addedClips+' added · '+report.removedClips+' removed · '+report.changedClips+' changed clips</span><span>'+report.addedMarkers+' added · '+report.removedMarkers+' removed · '+report.changedMarkers+' changed markers</span><span>Track delta '+(report.trackCountDelta>0?'+':'')+report.trackCountDelta+'</span></div>'+(report.changes.length?'<div class="timeline-quality-list">'+report.changes.map(item=>'<article class="timeline-quality-item '+(item.kind==='removed'?'warning':item.kind==='added'?'success':'info')+'"><b>'+esc(item.kind.toUpperCase())+' · '+esc(item.clipName)+'</b><p>'+esc(item.fields.join(' · '))+'</p></article>').join('')+'</div>':'<p class="muted">The variant currently matches its original in clip and marker structure.</p>')+'<small class="muted">This comparison is structural and deterministic. It does not score visual quality, infer scene meaning or overwrite the original sequence.</small></section>';
}
function campaignDeliveryPanel(){
 const delivery=state.timeline?.metadata?.campaignDelivery as {
  label?:string;formatId?:string;aspectRatio?:string;width?:number;height?:number;
  safeAreaPercent?:{left?:number;right?:number;top?:number;bottom?:number};
  reframe?:{status?:string;reason?:string};review?:{required?:boolean;status?:string;approvedAt?:string};
  export?:{renderReady?:boolean;status?:string}
 }|undefined;
 if(!delivery||!state.timeline)return "";
 const report=assessCampaignDeliveryPreflight(state.timeline);
 const safe=delivery.safeAreaPercent||{};
 const safeText=["left","right","top","bottom"].map(side=>side+" "+Number(safe[side as keyof typeof safe]||0)+"%").join(" · ");
 const findings=report.findings.map(item=>'<li class="timeline-quality-item '+(item.severity==="error"?"warning":"info")+'"><b>'+esc(item.severity.toUpperCase())+' · '+esc(item.code)+'</b><p>'+esc(item.message)+'</p></li>').join("");
 const approval=report.canApprove
  ?'<button type="button" class="primary wide" data-tl-action="approve-campaign-framing">Approve framing for render</button>'
  :report.canRender
   ?'<p class="muted">Framing approved · render remains a separate operation.</p>'
   :'<p class="muted">Resolve delivery errors before framing approval.</p>';
 return '<section class="panel timeline-quality"><div class="timeline-panel-heading"><div><div class="eyebrow">CAMPAIGN FORMAT REVIEW</div><h3>'+esc(delivery.label||delivery.formatId||"Campaign variant")+'</h3></div><span class="job-status '+(report.passed?"running":"failed")+'">'+(report.passed?"PREFLIGHT PASSED":"PREFLIGHT BLOCKED")+'</span></div><div class="creative-plan-meta"><span>'+esc(delivery.width||state.timeline.width)+' × '+esc(delivery.height||state.timeline.height)+'</span><span>'+esc(delivery.aspectRatio||"Custom format")+'</span><span>'+report.videoClipCount+' video · '+report.audioClipCount+' audio · '+report.captionClipCount+' caption clips</span></div><p class="muted">'+esc(delivery.reframe?.reason||"Review subject framing, captions and overlays before export.")+'</p><small class="muted">Safe-area guide · '+esc(safeText)+'</small><p class="muted">Editorial review: '+esc(delivery.review?.status||"pending")+' · Export ready: No (render not yet verified)</p>'+(findings?'<ul class="timeline-quality-list">'+findings+'</ul>':'<p class="muted">No structural delivery blockers detected.</p>')+approval+'</section>';
}
async function loadVariantComparison(){
 state.variantBase=null;state.variantReport=null;state.variantBaseName="";
 const baseId=state.timeline?.metadata?.variantOf;
 if(typeof baseId!=="string"||!baseId)return;
 try{
  let base:EditorialTimeline|null=null;
  if(state.mode==="cloud"){
   const saved=state.cloudTimelines.find(item=>item.id===baseId);
   base=saved?.timeline||null;
   if(saved)state.variantBaseName=saved.name;
  }else{
   const saved=await apiRequest<{timeline:SavedTimeline}>("/api/timelines/"+encodeURIComponent(baseId));
   base=saved.timeline.document||null;
   state.variantBaseName=saved.timeline.name;
  }
  if(base&&state.timeline){state.variantBase=base;state.variantReport=compareTimelineVariants(base,state.timeline);}
 }catch{state.variantBase=null;state.variantReport=null;}
}
async function duplicateTimelineVariant(){
 if(!state.timeline)throw new Error("Load a timeline before creating a variant.");
 const name=(state.timeline.name+" — Variant").slice(0,160);
 const variant=createTimelineVariant(state.timeline,crypto.randomUUID(),name,new Date().toISOString());
 if(state.mode==="cloud"){
  if(!state.cloudProjectId)throw new Error("Select a cloud project before creating a variant.");
  const result=await apiRequest<{timeline:CloudSavedTimeline}>("/api/cloud/timelines",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({projectId:state.cloudProjectId,name:variant.name,timeline:variant,otio:toOpenTimelineIo(variant)})});
  state.timeline=result.timeline.timeline;state.serverRevision=result.timeline.revision;
 }else{
  const result=await apiRequest<{timeline:SavedTimeline}>("/api/timelines",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({name:variant.name,timeline:variant})});
  state.timeline=result.timeline.document||variant;state.serverRevision=result.timeline.revision;resetTimelineHistory(state.timeline.id);
 }
 resetTimelineHistory(state.timeline.id);state.selectedClipId="";state.selectedTrack=state.timeline.tracks[0]?.id||"";
 await refresh();await loadVariantComparison();
 state.message="Created an independent variant. The original sequence was not changed.";state.status="ready";
}

let campaignFormatCompileBusy=false;
async function createCampaignFormatSet(){
 const currentTimeline=state.timeline;
 if(!currentTimeline)throw new Error("Load a timeline before compiling campaign formats.");
 if(campaignFormatCompileBusy)throw new Error("Campaign format compilation is already running.");
 if(state.mode==="cloud"&&(!state.cloudProjectId||currentTimeline.projectId!==state.cloudProjectId))throw new Error("Select the cloud project that owns this timeline before compiling campaign formats.");
 campaignFormatCompileBusy=true;paint();
 const saved:string[]=[];
 let total=4;
 try{
  const sourceTimeline=structuredClone(currentTimeline);
  const compiled=compileCampaignFormatVariants({sourceTimeline,createdAt:new Date().toISOString()});
  total=compiled.variants.length;
  for(const variant of compiled.variants){
   if(state.mode==="cloud"){
    const result=await apiRequest<{timeline:CloudSavedTimeline}>("/api/cloud/timelines",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({projectId:state.cloudProjectId,name:variant.timeline.name,timeline:variant.timeline,otio:toOpenTimelineIo(variant.timeline)})});
    state.cloudTimelines=[result.timeline,...state.cloudTimelines.filter(item=>item.id!==result.timeline.id)];
   }else{
    const result=await apiRequest<{timeline:SavedTimeline}>("/api/timelines",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({name:variant.timeline.name,timeline:variant.timeline})});
    state.timelines=[result.timeline,...state.timelines.filter(item=>item.id!==result.timeline.id)];
   }
   saved.push(variant.label);
  }
  state.message="Created "+saved.length+" independent campaign timelines: "+saved.join(", ")+". Each requires manual reframing and review before export; no automatic crop or render was performed.";
  state.status="ready";
 }catch(error){
  throw new Error("Saved "+saved.length+" of "+total+" campaign variants. "+(error instanceof Error?error.message:"A later variant could not be saved.")+" The original timeline remains unchanged.");
 }finally{campaignFormatCompileBusy=false;}
}
function creativeTraceabilityPanel(){
 const report=analyzeCreativeTraceability(state.timeline);
 const tone=report.readyForDirectorReview?"completed":report.findings.some(item=>item.severity==="review")?"running":"completed";
 return '<section class="panel timeline-quality"><div class="timeline-panel-heading"><div><div class="eyebrow">CREATIVE INTENT TRACEABILITY</div><h3>Why does each shot exist?</h3></div><span class="job-status '+tone+'">'+report.coveragePercent+'% anchored</span></div><div class="creative-plan-meta"><span>'+report.anchoredClips+'/'+report.totalClips+' clips linked to a story beat and purpose</span><span>'+report.linkedClips+' with intent notes</span></div>'+(report.totalClips?report.findings.length?'<div class="timeline-quality-list">'+report.findings.map(item=>'<article class="timeline-quality-item '+(item.severity==="review"?"warning":"info")+'"><b>'+esc(item.clipName)+' · '+esc(item.code.replaceAll("_"," ").toLowerCase())+'</b><p>'+esc(item.detail)+'</p></article>').join("")+'</div>':'<p class="muted">Every active clip has a story beat and a stated purpose. This is traceability evidence, not an automated judgement of creative quality.</p>':'<p class="muted">Add clips to the timeline, then record each clip’s story beat and purpose in the clip inspector.</p>')+'<small class="muted">Links are explicit editorial annotations stored with each clip. No story meaning is inferred from media, and this panel does not claim model-based scene understanding.</small></section>';
}
export function timelineQualityPanel(){
 const findings=analyzeTimelineQuality(state.timeline,state.assets);
 const hasTimeline=!!state.timeline;
 const missingPrimary=findings.some(item=>item.code==="NO_PRIMARY_VIDEO");
 const pictureGap=findings.some(item=>item.code==="PICTURE_GAP");
 const sourceEvidence=assessSourceMediaEvidence(state.timeline,state.assets);
 const rightsEvidence=assessRightsEvidence(state.timeline,state.assets);
 const audioEvidence=assessAudioEvidence(state.timeline,state.assets);
 const captionEvidence=assessCaptionEvidence(state.timeline,state.assets);
 const deliveryEvidence=assessDeliveryEvidence(state.timeline,state.assets);
 const report=buildProductionReadinessReport({checks:{
  sequence:{status:!hasTimeline?"not_run":missingPrimary?"blocked":pictureGap?"review":"passed",summary:!hasTimeline?"No sequence is loaded.":missingPrimary?"The sequence has no primary picture track.":pictureGap?"Primary picture contains a gap that needs review.":"A primary picture sequence is present with no detected gap."},
  source_media:{status:sourceEvidence.status,summary:sourceEvidence.summary,evidenceRef:sourceEvidence.evidenceRef,findings:sourceEvidence.findings.map(item=>({code:item.code,detail:item.detail}))},
  rights:{status:rightsEvidence.status,summary:rightsEvidence.summary,evidenceRef:rightsEvidence.evidenceRef,findings:rightsEvidence.findings.map(item=>({code:item.code,detail:item.detail}))},
  captions:{status:!hasTimeline?"not_run":captionEvidence.status,summary:!hasTimeline?"No sequence is loaded.":captionEvidence.summary,evidenceRef:captionEvidence.evidenceRef,findings:captionEvidence.findings.map(item=>({code:item.code,detail:item.detail}))},
  audio:{status:audioEvidence.status,summary:audioEvidence.summary,evidenceRef:audioEvidence.evidenceRef,findings:audioEvidence.findings.map(item=>({code:item.code,detail:item.detail}))},
  delivery:{status:deliveryEvidence.status,summary:deliveryEvidence.summary,evidenceRef:deliveryEvidence.evidenceRef,findings:deliveryEvidence.findings.map(item=>({code:item.code,detail:item.detail}))}
 }});
 const decisionLabel=report.decision==="blocked"?"Production blocked":report.decision==="ready_for_human_approval"?"Ready for human approval":"Review required";
 const decisionClass=report.decision==="blocked"?"failed":report.decision==="ready_for_human_approval"?"completed":"running";
 const checks=report.checks.map(item=>'<article class="timeline-quality-item '+(item.status==="blocked"?"error":item.status==="review"?"warning":item.status==="passed"?"success":"info")+'"><b>'+esc(item.label)+' · '+esc(item.status.replace("_"," "))+'</b><p>'+esc(item.summary)+'</p></article>').join("");
 const errorCount=findings.filter(item=>item.severity==="error").length;
 const warningCount=findings.filter(item=>item.severity==="warning").length;
 return '<section class="panel timeline-quality"><div class="timeline-panel-heading"><div><div class="eyebrow">EVIDENCE-BASED PRODUCTION GATE</div><h3>Production readiness</h3></div><span class="job-status '+decisionClass+'">'+decisionLabel+'</span></div>'+
 '<div class="creative-plan-meta"><span>'+report.counts.passed+'/'+report.counts.total+' required checks passed</span><span>'+report.counts.blocked+' blocked · '+report.counts.review+' review · '+report.counts.notRun+' not run</span></div>'+
 '<div class="timeline-quality-list">'+checks+'</div>'+
 (findings.length?'<div class="eyebrow" style="margin-top:16px">SEQUENCE FINDINGS · '+errorCount+' errors · '+warningCount+' warnings</div><div class="timeline-quality-list">'+findings.map(item=>'<article class="timeline-quality-item '+item.severity+'"><b>'+esc(item.title)+'</b><p>'+esc(item.detail)+'</p></article>').join("")+'</div>':'')+
 '<small class="muted">Sequence structure and source-media checks use the current timeline and saved FFprobe metadata. A source passes only when its probe contains readable streams, the required track stream exists and every used source range stays within probed duration. Full decode integrity, shot-engine compatibility, continuity, delivery conformance requires a current-revision master with a successful output probe; the gate compares container, codec, resolution, frame rate, duration and required audio against the sequence or explicit delivery profile. Caption readiness requires saved cue-level WebVTT validation for timing, overlaps, reading speed, line length and media-duration bounds. Audio readiness requires saved probe and FFmpeg signal-analysis evidence; clipping and near-full-scale peaks require review. Rights status is based only on explicit asset metadata attestations and supporting references; this is not independent legal verification. This report does not grant approval, submit a provider request or render media.</small></section>';
}
function cloudReviewPanel(){
 if(state.mode!=="cloud")return "";
 const clips=(state.timeline?.tracks||[]).flatMap(track=>track.clips.map(clip=>({clip,asset:state.assets.find(asset=>asset.id===clip.assetId)}))).filter(item=>item.asset);
 const uniqueAssets=[...new Map(clips.map(item=>[item.asset!.id,item.asset!])).values()];
 const options=uniqueAssets.map(asset=>'<option value="'+esc(asset.id)+'">'+esc(asset.name)+'</option>').join("");
 const rows=state.reviews.map(review=>{const current=review.assetId?state.assets.find(asset=>asset.id===review.assetId):null;const versionStatus=!review.assetSha256?"unbound":!current?"unavailable":String(current.sha256||"").toLowerCase()===review.assetSha256.toLowerCase()?"current":"changed";const versionLabel=versionStatus==="current"?"Asset version verified":versionStatus==="changed"?"Source changed · review old version":versionStatus==="unbound"?"Legacy review · version not recorded":"Source unavailable";return '<article class="timeline-history-row"><div><b>'+esc(review.decision.replaceAll("_"," "))+' · '+(review.frameNumber===null?"Project note":"Frame "+review.frameNumber)+'</b><small>'+esc(review.status)+' · '+esc(new Date(review.createdAt).toLocaleString())+' · '+esc(review.authorId.slice(0,8))+'</small><small class="review-version-state '+versionStatus+'">'+esc(versionLabel)+(review.assetSha256?' · SHA-256 '+esc(review.assetSha256.slice(0,12))+'…':'')+'</small><p>'+esc(review.body)+'</p></div><div class="timeline-history-actions">'+(review.status==="open"?'<button type="button" class="secondary" data-tl-review-resolve="'+esc(review.id)+'">Resolve</button>':'')+'</div></article>';}).join("");
 return '<section class="panel timeline-history"><div class="timeline-panel-heading"><div><div class="eyebrow">COLLABORATION · FRAME-ACCURATE REVIEW</div><h3>Review notes & decisions</h3></div><span class="muted">'+state.reviews.length+' comments</span></div><p class="muted">Comments are stored against the private project, exact timeline revision, source asset and frame. Reviewers can request changes; editors and authors can resolve their notes.</p>'+(state.reviewMessage?'<p class="notice">'+esc(state.reviewMessage)+'</p>':'')+(state.reviewLoading?'<p class="muted">Loading project reviews…</p>':'')+(rows||'<p class="muted">No review comments yet. Add the first frame-anchored note below.</p>')+(state.timeline&&uniqueAssets.length?'<form id="tl-review-create" class="form-grid"><label>Source asset<select name="assetId" required>'+options+'</select></label><label>Frame number<input name="frameNumber" type="number" min="0" max="100000000" value="'+Math.max(0,Math.round(state.playheadFrame))+'" required></label><label>Decision<select name="decision"><option value="comment">Comment</option><option value="request_changes">Request changes</option><option value="approve">Approve</option></select></label><label class="full">Review note<textarea name="body" rows="2" maxlength="10000" required placeholder="Describe the issue, requested change or approval…"></textarea></label><button class="primary">＋ Add frame-anchored review</button></form>':'<p class="muted">Add a source clip to the timeline before creating a frame-anchored review.</p>')+'</section>';
}
function renderCloudRenderOutput(){
 if(state.mode!=="cloud"||!state.cloudRenderOutputAssetId)return "";
 const asset=state.assets.find(item=>item.id===state.cloudRenderOutputAssetId);
 const sha=typeof asset?.metadata?.sha256==="string"?String(asset.metadata.sha256):"";
 return "<section id='cloud-render-output' class='panel timeline-quality'><div class='eyebrow'>VERIFIED CLOUD MASTER</div><h3>"+esc(state.cloudRenderOutputName||asset?.name||"Rendered master")+"</h3>"+(sha?"<code>SHA-256 · "+esc(sha)+"</code>":"")+(state.cloudRenderOutputUrl?"<video controls preload='metadata' style='width:100%;max-height:420px' src='"+esc(state.cloudRenderOutputUrl)+"'></video><p><a href='"+esc(state.cloudRenderOutputUrl)+"' target='_blank' rel='noopener noreferrer'>Open / download verified master</a></p>":"<button class='primary' data-tl-action='cloud-output-link'>Create private preview link</button><small class='muted'>A short-lived signed link is requested only when you choose to preview the output.</small>")+"</section>";
}
function renderCloudRenderHistory(){
 if(state.mode!=="cloud"||!state.cloudRenderJobs.length)return "";
 const queued=state.cloudRenderJobs.filter(job=>["queued","processing"].includes(job.status)).length,failed=state.cloudRenderJobs.filter(job=>["failed","blocked","cancelled"].includes(job.status)).length;
 return "<section id='cloud-render-history' class='panel timeline-quality'><div class='eyebrow'>DURABLE CLOUD RENDER HISTORY</div><h3>Recent master renders</h3><p id='cloud-render-refresh-status' class='muted' aria-live='polite'>"+esc(cloudRenderPollingStatus)+"</p><p class='creative-plan-meta'><span>"+queued+" active or queued</span><span>"+failed+" failed / blocked / cancelled</span><span>Refresh every 5 seconds while open</span></p>"+state.cloudRenderJobs.slice(0,10).map(job=>{
  const revision=Number(job.input?.timelineRevision)||0,created=job.created_at?new Date(job.created_at).toLocaleString():"",status=job.cancel_requested_at?"cancellation requested":String(job.status||"unknown");
  const ageMs=job.created_at?Date.now()-Date.parse(job.created_at):0,needsInspection=["queued","processing"].includes(job.status)&&Number.isFinite(ageMs)&&ageMs>10*60*1000;
  const mastering=job.output?.render?.audioMastering,measurement=mastering?.measurement,qc=mastering?.qualityControl;
  const masteringSummary=mastering?.applied?"<div class='timeline-quality-item info'><b>Audio mastering · "+esc(mastering.profile||"custom")+"</b><p>Measured "+esc(measurement?.integratedLoudness??"—")+" LUFS · LRA "+esc(measurement?.loudnessRange??"—")+" LU · true peak "+esc(measurement?.truePeak??"—")+" dBTP</p><span class='job-status'>"+(qc?.passed===true?"QC PASSED":qc?.passed===false?"QC NEEDS REVIEW":"QC UNKNOWN")+"</span></div>":"";
  const cancelButton=["queued","processing"].includes(job.status)&&!job.cancel_requested_at?"<button class='secondary' data-tl-cancel-job='"+esc(job.id)+"'>Cancel render</button>":"";
  return "<article class='timeline-quality-item info'><b>Revision "+revision+"</b><span class='job-status'>"+esc(status)+"</span><p>"+esc(created)+(job.progress!==undefined?" · "+Math.round(Number(job.progress)||0)+"%":"")+"</p>"+(needsInspection?"<small>Long-running job · inspect queue and worker health before submitting another render. This is an age warning, not proof of a stuck worker.</small>":"")+masteringSummary+(job.error?.message?"<small>"+esc(job.error.code||"RENDER_FAILED")+" · "+esc(job.error.message)+"</small>":"")+"<button class='secondary' data-tl-load-job='"+esc(job.id)+"'>Inspect render</button>"+cancelButton+"</article>";
 }).join("")+"</section>";
}
function currentStoryboardTimelinePlan():StoryboardTimelinePlan|null{
 const value=state.timeline?.metadata?.storyboardPlan;
 if(!value||typeof value!=="object")return null;
 try{return reflowStoryboardTimelinePlan(value as StoryboardTimelinePlan);}catch{return null;}
}
function storyboardTimelinePlanPanel(){
 const plan=currentStoryboardTimelinePlan();
 if(!plan||!state.timeline)return "";
 const authorizedAssetIds=state.assets.filter(asset=>asset.mediaType.startsWith("video/")).map(asset=>asset.id);
 const attachments=getStoryboardShotAssetAttachments(state.timeline,plan,authorizedAssetIds);
 const shots=plan.scenes.flatMap(scene=>scene.shots),attachedCount=shots.filter(shot=>attachments.get(shot.id)?.status==="attached").length;
 const reviewCount=shots.filter(shot=>["unavailable","ambiguous"].includes(attachments.get(shot.id)?.status||"")).length;
 const totalShots=shots.length;
 const status=reviewCount?"REVIEW ATTACHMENTS · "+reviewCount:attachedCount?"MEDIA ATTACHED · "+attachedCount+"/"+totalShots:"PLANNED · NO MEDIA ATTACHED";
 const attachmentSummary=attachedCount+" of "+totalShots+" shots have accessible video assets"+(reviewCount?" · "+reviewCount+" need attachment review":"")+".";
 return '<section class="panel storyboard-timeline-plan"><div class="timeline-panel-heading"><div><div class="eyebrow">STORYBOARD-TO-TIMELINE</div><h3>'+esc(plan.title)+'</h3><p class="muted">'+esc(plan.logline)+'</p></div><span class="status">'+esc(status)+'</span></div><div class="creative-plan-meta"><span>'+plan.scenes.length+' scenes</span><span>'+totalShots+' planned shots</span><span>'+attachedCount+' assets attached</span><span>'+plan.durationSeconds.toFixed(2)+' sec</span><span>'+plan.totalFrames+' frames @ '+plan.frameRate+' fps</span><span>'+esc(plan.aspectRatio)+'</span></div><p class="muted">'+esc(attachmentSummary)+' Attachment status is derived from exact storyboard shot IDs, the picture track and accessible private project assets; unrelated clips are never counted.</p>'+plan.scenes.map(scene=>'<article class="project"><div class="creative-plan-meta"><b>SCENE '+String(scene.number).padStart(2,"0")+' · '+esc(scene.title)+'</b><span>Starts at '+scene.startFrame+'f · '+scene.durationFrames+'f</span></div><p>'+esc(scene.purpose)+'</p>'+scene.shots.map(shot=>{const attachment=attachments.get(shot.id)||{status:"pending"},label=attachment.status==="attached"?"Asset attached · "+(attachment.clipName||attachment.assetId||"linked video"):attachment.status==="unavailable"?"Linked clip asset unavailable in this project":attachment.status==="ambiguous"?"Multiple clips reference this shot · review":"Asset pending";
 const shotDurationSeconds=shot.durationFrames/plan.frameRate;
 const attachableAssets=state.assets.filter(asset=>asset.mediaType.startsWith("video/")&&(state.mode!=="cloud"||asset.projectId===state.cloudProjectId)&&(!asset.projectId||state.mode==="cloud"||asset.projectId===state.timeline?.projectId)).filter(asset=>{const probe=asset.metadata?.probe as {format?:{duration?:unknown}}|undefined;const duration=Number(asset.metadata?.durationSeconds??probe?.format?.duration);return Number.isFinite(duration)&&duration>=shotDurationSeconds;});
 const attachmentControls=attachment.status==="pending"?
  '<form class="form-grid full storyboard-asset-attach" data-tl-attach-storyboard-shot="'+esc(shot.id)+'"><label>Attach existing project video<select name="assetId" required '+(attachableAssets.length?'':'disabled')+'><option value="">'+(attachableAssets.length?'Choose a verified video asset':'No sufficiently long, probed project videos available')+'</option>'+attachableAssets.map(asset=>'<option value="'+esc(asset.id)+'">'+esc(asset.name)+' · '+(Number(asset.metadata?.durationSeconds??((asset.metadata?.probe as {format?:{duration?:unknown}}|undefined)?.format?.duration)).toFixed(1))+'s</option>').join('')+'</select></label><button class="secondary" type="submit" '+(attachableAssets.length?'':'disabled')+'>Attach to planned shot</button>'+(attachableAssets.length?'':'<small class="muted">Import and probe a video at least '+shotDurationSeconds.toFixed(2)+' seconds long into this project first.</small>')+'</form>':'';
 return '<form class="timeline-quality-item info form-grid" data-tl-storyboard-shot="'+esc(shot.id)+'"><div class="creative-plan-meta full"><b>SHOT '+String(shot.number).padStart(2,"0")+' · '+esc(shot.shotType)+'</b><span>'+shot.startFrame+'f → '+(shot.startFrame+shot.durationFrames)+'f</span><span>'+esc(label)+'</span></div><label>Action<textarea name="action" rows="2" maxlength="600">'+esc(shot.action)+'</textarea></label><label>Shot type<input name="shotType" maxlength="100" value="'+esc(shot.shotType)+'"></label><label>Framing<input name="framing" maxlength="120" value="'+esc(shot.framing)+'"></label><label>Camera angle<input name="angle" maxlength="120" value="'+esc(shot.angle)+'"></label><label>Camera movement<input name="movement" maxlength="160" value="'+esc(shot.movement)+'"></label><label>Lens<input name="lens" maxlength="100" value="'+esc(shot.lens)+'"></label><label>Lighting<input name="lighting" maxlength="300" value="'+esc(shot.lighting)+'"></label><label>Duration (frames)<input name="durationFrames" type="number" min="1" max="'+(plan.frameRate*60)+'" value="'+shot.durationFrames+'"></label><label>Transition<select name="transitionOut">'+["cut","match_cut","dissolve","fade","sound_bridge","whip_pan","none"].map(value=>'<option value="'+value+'" '+(shot.transitionOut===value?'selected':'')+'>'+value.replaceAll("_"," ")+'</option>').join("")+'</select></label><label class="full">Visual prompt<textarea name="visualPrompt" rows="2" maxlength="1600">'+esc(shot.visualPrompt)+'</textarea></label><label class="full">Motion prompt<textarea name="motionPrompt" rows="2" maxlength="1000">'+esc(shot.motionPrompt)+'</textarea></label><label class="full">Negative prompt<textarea name="negativePrompt" rows="2" maxlength="600">'+esc(shot.negativePrompt)+'</textarea></label><label>Sound cue<input name="soundCue" maxlength="300" value="'+esc(shot.soundCue)+'"></label><label>Dialogue<textarea name="dialogue" rows="2" maxlength="500">'+esc(shot.dialogue)+'</textarea></label><label>Narration<textarea name="narration" rows="2" maxlength="500">'+esc(shot.narration)+'</textarea></label><label>Continuity in<input name="continuityIn" maxlength="300" value="'+esc(shot.continuityIn)+'"></label><label>Continuity out<input name="continuityOut" maxlength="300" value="'+esc(shot.continuityOut)+'"></label><label class="full">Proof / evidence reference<input name="proofReference" maxlength="300" value="'+esc(shot.proofReference)+'"></label><button class="secondary">Save planned shot</button></form>'+attachmentControls;}).join('')+'</article>').join('')+'</section>';
}
async function updateStoryboardTimelineShot(form:HTMLFormElement){
 const timeline=state.timeline,plan=currentStoryboardTimelinePlan(),shotId=form.dataset.tlStoryboardShot;
 if(!timeline||!plan||!shotId)return;
 const data=new FormData(form),durationFrames=Number(data.get("durationFrames"));
 if(!Number.isInteger(durationFrames)||durationFrames<1||durationFrames>plan.frameRate*60){state.message="Planned shot duration must be between one frame and sixty seconds.";paint();return;}
 const scenes=plan.scenes.map(scene=>({...scene,shots:scene.shots.map(shot=>shot.id!==shotId?shot:{
  ...shot,shotType:String(data.get("shotType")||"").slice(0,100),framing:String(data.get("framing")||"").slice(0,120),angle:String(data.get("angle")||"").slice(0,120),movement:String(data.get("movement")||"").slice(0,160),lens:String(data.get("lens")||"").slice(0,100),lighting:String(data.get("lighting")||"").slice(0,300),transitionOut:String(data.get("transitionOut")||"cut"),proofReference:String(data.get("proofReference")||"").slice(0,300),durationFrames,action:String(data.get("action")||"").slice(0,600),visualPrompt:String(data.get("visualPrompt")||"").slice(0,1600),
  motionPrompt:String(data.get("motionPrompt")||"").slice(0,1000),negativePrompt:String(data.get("negativePrompt")||"").slice(0,600),
  soundCue:String(data.get("soundCue")||"").slice(0,300),dialogue:String(data.get("dialogue")||"").slice(0,500),
  narration:String(data.get("narration")||"").slice(0,500),continuityIn:String(data.get("continuityIn")||"").slice(0,300),
  continuityOut:String(data.get("continuityOut")||"").slice(0,300)
 })}));
 let nextPlan:StoryboardTimelinePlan;
 try{nextPlan=reflowStoryboardTimelinePlan({...plan,scenes});}
 catch(error){state.message=error instanceof Error?error.message:"Storyboard timeline edit failed validation.";paint();return;}
 const sceneMarkers=nextPlan.scenes.map(scene=>({id:"storyboard-scene-"+scene.id,name:"Scene "+String(scene.number).padStart(2,"0")+" · "+scene.title,start:rational(scene.startFrame,plan.frameRate),note:scene.purpose}));
 const otherMarkers=timeline.markers.filter(marker=>!marker.id.startsWith("storyboard-scene-"));
 const after={...timeline,metadata:{...(timeline.metadata||{}),storyboardPlan:nextPlan},markers:[...otherMarkers,...sceneMarkers].sort((a,b)=>a.start.value/a.start.rate-b.start.value/b.start.rate)};
 const operation=createTimelineHistoryOperation(timeline,after,{label:"Edit planned storyboard shot",origin:"local"});
 if(!operation)return;
 state.timeline=applyTimelineHistoryOperation(timeline,operation,"forward");
 state.timelineHistory=recordTimelineHistory(state.timelineHistory,operation);
 state.message="Planned shot saved. Timeline reflowed to "+nextPlan.durationSeconds.toFixed(2)+" seconds; no media clip was created.";
 try{await persist();}catch(error){state.message=error instanceof Error?error.message:"Planned shot save failed.";}
 paint();
}
async function attachStoryboardAssetToShot(form:HTMLFormElement){
 const timeline=state.timeline,plan=currentStoryboardTimelinePlan(),shotId=form.dataset.tlAttachStoryboardShot;
 if(!timeline||!plan||!shotId)return;
 const assetId=String(new FormData(form).get("assetId")||"");
 const asset=state.assets.find(item=>item.id===assetId);
 if(!asset){state.message="Choose a video asset that is still available in this project.";paint();return;}
 try{
  if(state.mode==="cloud"&&(!state.cloudProjectId||asset.projectId!==state.cloudProjectId||timeline.projectId!==state.cloudProjectId))throw new Error("Only an asset and timeline from the currently selected cloud project can be linked.");
  if(state.mode==="local"&&asset.projectId&&asset.projectId!==timeline.projectId)throw new Error("The selected video belongs to a different project.");
  const probe=asset.metadata?.probe as {format?:{duration?:unknown}}|undefined;
  const sourceDurationSeconds=Number(asset.metadata?.durationSeconds??probe?.format?.duration);
  const after=attachStoryboardShotAsset(timeline,plan,shotId,{
   clipId:crypto.randomUUID(),assetId:asset.id,name:asset.name,mediaType:asset.mediaType,sourceDurationSeconds
  });
  const shot=plan.scenes.flatMap(scene=>scene.shots).find(item=>item.id===shotId);
  const operation=createTimelineHistoryOperation(timeline,after,{label:"Attach project video to storyboard shot",origin:"local"});
  if(!operation)throw new Error("The storyboard attachment produced no timeline change.");
  state.timeline=applyTimelineHistoryOperation(timeline,operation,"forward");
  state.timelineHistory=recordTimelineHistory(state.timelineHistory,operation);
  state.selectedTrack=plan.trackIds.picture;
  state.selectedClipId=state.timeline.tracks.find(track=>track.id===plan.trackIds.picture)?.clips.find(clip=>clip.metadata?.storyboardShotId===shotId)?.id||"";
  state.playheadFrame=shot?.startFrame||0;
  state.message="Video attached to storyboard shot. It is now a real editable timeline clip; save and render remain separate actions.";
  paint();
  try{await persist();state.message="Storyboard video attachment saved to the project timeline.";}
  catch(error){state.message=error instanceof Error?error.message:"Storyboard video attachment could not be saved.";}
 }catch(error){state.message=error instanceof Error?error.message:"Storyboard video attachment failed validation.";}
 paint();
}
async function addMediaSearchAssetToTimeline(assetId:string,startSeconds=0){
 if(!state.timeline)throw new Error("Create or open a timeline before placing media.");
 const asset=state.assets.find(item=>item.id===assetId);
 if(!asset)throw new Error("The selected search result is no longer in the accessible asset library.");
 if(state.mode==="cloud"&&asset.projectId!==state.cloudProjectId)throw new Error("Only assets from the selected private cloud project can be placed on this timeline.");
 const kind=asset.mediaType.startsWith("audio/")?"audio":asset.mediaType.startsWith("video/")||asset.mediaType.startsWith("image/")?"video":null;
 if(!kind)throw new Error("This asset type cannot be placed on an audio or video track.");
 const previous=structuredClone(state.timeline),previousHistory=state.timelineHistory;
 try{
  recordUndo();
  let track=state.timeline.tracks.find(item=>item.kind===kind&&!item.locked);
  if(!track){const nextTrack:TimelineTrack={id:crypto.randomUUID(),name:(kind==="video"?"Video ":"Audio ")+(state.timeline.tracks.filter(item=>item.kind===kind).length+1),kind,enabled:true,locked:false,clips:[]};state.timeline=addTrack(state.timeline,nextTrack);track=nextTrack;}
  const sourceFps=sourceRate(asset,kind);
  const probe=asset.metadata?.probe as {format?:{duration?:string}}|undefined;
  const declaredDuration=Number(asset.metadata?.durationSeconds??probe?.format?.duration),frameRate=fps();
  if(!Number.isFinite(startSeconds)||startSeconds<0)throw new Error("The transcript match timecode is invalid.");
  if(Number.isFinite(declaredDuration)&&declaredDuration>0&&startSeconds>=declaredDuration)throw new Error("The transcript match is outside the source asset duration.");
  const availableDuration=Number.isFinite(declaredDuration)&&declaredDuration>0?Math.max(1/frameRate,declaredDuration-startSeconds):5;
  const durationSeconds=Math.min(1800,availableDuration),durationFrames=Math.max(1,Math.round(durationSeconds*frameRate));
  const endFrame=Math.max(0,...state.timeline.tracks.flatMap(item=>item.clips.map(clip=>Math.ceil(clip.timelineStart.value/clip.timelineStart.rate*frameRate+clip.duration.value/clip.duration.rate*frameRate))));
  const clipId=crypto.randomUUID();
  state.timeline=addClip(state.timeline,track.id,{id:clipId,assetId:asset.id,name:asset.name,sourceRange:{start:rational(Math.round(startSeconds*sourceFps),sourceFps),duration:rational(durationFrames/frameRate*sourceFps,sourceFps)},timelineStart:rational(endFrame,frameRate),duration:rational(durationFrames,frameRate),enabled:true,metadata:{mediaSearchPlacement:true,searchQuery:state.mediaSearchQuery.slice(0,200)}});
  commitUndo("Add media search result");
  state.selectedTrack=track.id;state.selectedClipId=clipId;
  await persist();
  state.message="Added "+asset.name+" to "+track.name+" at "+(endFrame/frameRate).toFixed(2)+"s. The source asset remains unchanged.";
  paint();
 }catch(error){state.timeline=previous;state.timelineHistory=previousHistory;cancelPendingTimelineEdit();throw error;}
}
function renderMediaSearchPanel(){
 return '<section class="timeline-media-intelligence" style="margin-top:18px;padding:14px;border:1px solid var(--border);border-radius:12px"><div class="eyebrow">MEDIA INTELLIGENCE</div><h3>Find footage, dialogue & assets</h3><form id="tl-media-search"><label for="tl-media-search-query">Search accessible media</label><div class="row" style="gap:8px"><input id="tl-media-search-query" name="query" type="search" maxlength="200" value="'+esc(state.mediaSearchQuery)+'" placeholder="e.g. solar panels, customer interview, Kampala" required style="flex:1"><button class="secondary" type="submit">Search</button></div><small>Searches available filenames, tags, descriptions and transcript timestamps. Results stay within assets already accessible to this workspace; no external AI or paid indexing is called.</small></form><div id="tl-media-search-status" class="muted" aria-live="polite" style="margin:8px 0">'+esc(state.mediaSearchStatus)+'</div>'+(state.mediaSearchResults.length?'<div class="timeline-media-search-results">'+state.mediaSearchResults.map(hit=>'<article style="padding:10px 0;border-top:1px solid var(--border)"><div class="row" style="justify-content:space-between;gap:8px"><b>'+esc(hit.asset.name)+'</b><small>'+esc(hit.asset.mediaType)+'</small></div><p class="muted" style="margin:5px 0">'+esc(hit.snippet)+'</p><small>'+esc(hit.field==='transcript'?'Transcript match':hit.field==='name'?'Filename match':'Metadata match')+(hit.timeSeconds!==undefined?' · '+hit.timeSeconds.toFixed(2)+'s':'')+' · '+hit.matchedTerms.length+' matched terms</small>'+(hit.asset.mediaType.startsWith('video/')||hit.asset.mediaType.startsWith('audio/')||hit.asset.mediaType.startsWith('image/')?'<button type="button" class="secondary" data-tl-media-search-add="'+esc(hit.asset.id)+'" data-tl-media-search-time="'+(hit.timeSeconds!==undefined?String(hit.timeSeconds):"0")+'" style="margin-top:6px">＋ Add to timeline</button>':'<small class="muted">Not a playable timeline source</small>')+'</article>').join('')+'</div>':(state.mediaSearchQuery?'<small class="muted">No matching assets. Try fewer or different terms.</small>':''))+'</section>';
}
function renderCreativeDirectorPanel(){
 const plan=state.creativePlan,storyboard=state.storyboard;
 return '<section class="timeline-creative-director" style="margin-top:18px;padding:14px;border:1px solid var(--border);border-radius:12px"><div class="eyebrow">AI CREATIVE DIRECTOR</div><h3>Brief → direction → storyboard</h3><form id="tl-creative-director"><label>Project title</label><input name="title" maxlength="120" required value="'+esc(state.creativeBrief.title)+'" placeholder="Campaign or film title"><label>Creative brief</label><textarea name="brief" maxlength="5000" rows="4" required placeholder="Audience, problem, story, intended result and evidence available…">'+esc(state.creativeBrief.brief)+'</textarea><div class="form-grid"><div><label>Audience</label><input name="audience" maxlength="240" value="'+esc(state.creativeBrief.audience)+'" placeholder="Who is this for?"></div><div><label>Channel</label><input name="channel" maxlength="120" value="'+esc(state.creativeBrief.channel)+'" placeholder="YouTube, TikTok, broadcast…"></div><div><label>Visual style</label><input name="style" maxlength="160" value="'+esc(state.creativeBrief.style)+'" placeholder="Documentary, cinematic…"></div><div><label>Target runtime (seconds)</label><input name="targetDurationSeconds" type="number" min="15" max="1800" step="1" value="'+state.creativeBrief.targetDurationSeconds+'" required></div><div><label>Aspect ratio</label><select name="aspectRatio">'+["9:16","16:9","1:1","4:3","3:4","21:9"].map(ratio=>'<option '+(state.creativeBrief.aspectRatio===ratio?'selected':'')+'>'+ratio+'</option>').join('')+'</select></div><div><label>Frame rate</label><select name="frameRate">'+[24,25,30,50,60].map(rate=>'<option '+(state.creativeBrief.frameRate===rate?'selected':'')+'>'+rate+'</option>').join('')+'</select></div></div><button class="secondary wide" type="submit">Generate creative direction</button><small>Uses the configured server-side text gateway only after you approve the request. Token charges may apply. No media is generated or changed.</small></form><p class="muted" aria-live="polite">'+esc(state.creativeStatus)+'</p>'+(plan?'<div class="creative-direction-result"><h4>'+esc(plan.title)+'</h4><p><b>Creative promise</b> · '+esc(plan.creativePromise)+'</p><p><b>Strategic thesis</b> · '+esc(plan.strategicThesis)+'</p><h4>Story beats</h4><ol>'+((Array.isArray(plan.storyBeats)?plan.storyBeats:[]) as unknown[]).map(item=>'<li>'+esc(item)+'</li>').join('')+'</ol><h4>Creative routes</h4>'+((Array.isArray(plan.creativeRoutes)?plan.creativeRoutes:[]) as Array<Record<string,unknown>>).map(route=>'<p><b>'+esc(route.name)+'</b> · '+esc(route.angle)+'<br><small>'+esc(route.tradeoff)+'</small></p>').join('')+'<button type="button" class="secondary wide" data-tl-storyboard-compile>Compile editable storyboard</button></div>':'')+'<p class="muted" aria-live="polite">'+esc(state.storyboardStatus)+'</p>'+(storyboard?'<div class="creative-direction-result"><b>Storyboard ready</b><p>'+esc(Array.isArray(storyboard.scenes)?storyboard.scenes.length:0)+' scenes · '+esc(storyboard.durationSeconds)+' seconds · '+esc(storyboard.aspectRatio)+'</p>'+(state.mode==="cloud"&&state.cloudProjectId?'<button type="button" class="primary wide" data-tl-storyboard-create-timeline>Create planned cloud timeline</button>':'<small>Switch to a cloud project to save this storyboard as an editable planned timeline.</small>')+'</div>':'')+'</section>';
}
export function renderTimelineWorkspace(){
 return '<div id="timeline-workspace"><div class="timeline-toolbar"><label>Workspace <select id="tl-mode"><option value="local" '+(state.mode==="local"?"selected":"")+' >Local</option><option value="cloud" '+(state.mode==="cloud"?"selected":"")+' >Cloud project</option></select></label><label>Cloud project <select id="tl-cloud-project"><option value="">Select project</option>'+state.cloudProjects.map(p=>'<option value="'+esc(p.id)+'" '+(p.id===state.cloudProjectId?'selected':'')+'>'+esc(p.name)+'</option>').join("")+'</select></label><label>Saved sequence <select id="tl-saved-sequence"><option value="">Current sequence</option>'+(state.mode==="cloud"?state.cloudTimelines.map(t=>'<option value="'+esc(t.id)+'" '+(state.timeline?.id===t.id?'selected':'')+'>'+esc(t.name)+' · r'+t.revision+'</option>').join(""):state.timelines.map(t=>'<option value="'+esc(t.id)+'" '+(state.timeline?.id===t.id?'selected':'')+'>'+esc(t.name)+' · r'+t.revision+'</option>').join(""))+'</select></label><button class="secondary" data-tl-create-cloud>＋ New cloud timeline</button><button class="secondary" data-tl-action="undo" title="Undo · Ctrl/Cmd+Z" aria-keyshortcuts="Control+Z Meta+Z" '+(state.timelineHistory.undo.length?'':'disabled')+'>↶ Undo</button><button class="secondary" data-tl-action="redo" title="Redo · Ctrl/Cmd+Shift+Z" aria-keyshortcuts="Control+Shift+Z Meta+Shift+Z" '+(state.timelineHistory.redo.length?'':'disabled')+'>↷ Redo</button>'+(state.mode==="cloud"&&state.timeline?'<button class="secondary" data-tl-action="revision-history">Revision history</button>':'')+'<button class="secondary" data-tl-action="duplicate-variant">Duplicate as variant</button><button class="secondary" data-tl-action="compile-campaign-formats" '+(!state.timeline?'disabled':'')+'>'+(campaignFormatCompileBusy?'Creating formats…':'Create 4 campaign formats')+'</button><span class="runtime-status '+state.status+'"><i></i>'+esc(state.status==="ready"?"TIMELINE SAVED":state.status==="auth"?"SIGN IN REQUIRED":state.status==="offline"?"API OFFLINE":"LOADING")+'</span><button class="secondary" data-tl-action="refresh">↻ Refresh</button><button class="secondary" data-tl-action="export">Export OTIO JSON</button>'+(state.mediaJobId?'<button class="secondary" data-tl-action="media-job-check">Check media job</button>':'')+(state.mode==="cloud"?'<button class="secondary" data-tl-action="cloud-job-refresh">↻ Refresh render queue</button>':'')+(state.mode==="cloud"&&state.cloudRenderJobId?'<button class="secondary" data-tl-action="cloud-job">Check cloud render · '+esc(state.cloudRenderJobStatus||"queued")+'</button>':'')+''+(state.ffmpeg?'<button class="primary" data-tl-action="render">Render master MP4</button>':'<span class="muted">FFmpeg required for master render</span>')+'</div>'+
 (state.message?'<div class="notice">'+esc(state.message)+'</div>':'')+renderCloudRenderOutput()+renderCloudRenderHistory()+campaignDeliveryPanel()+videoFinishingPlannerPanel()+intelligentEditSessionPanel()+revisionImpactPanel()+(state.recoveredDraft?'<section class="panel timeline-quality"><div class="eyebrow">BROWSER RECOVERY · '+(state.recoveryStatus==="conflict"?"REVISION CONFLICT":"UNSAVED DRAFT")+'</div><p>'+esc(state.recoveryStatus==="conflict"?"Recovered edits are based on server revision "+state.recoveredDraft.baseRevision+", while the current server revision is "+state.serverRevision+". The server timeline has not been replaced.":"Recovered unsaved edits from browser storage. Review them before continuing.")+'</p>'+(state.recoveryComparison?'<div class="timeline-quality-item info"><b>Change summary · server revision '+state.serverRevision+' → recovered draft</b><p>'+esc(state.recoveryComparison.summary)+'</p><small>'+state.recoveryComparison.addedMarkers+' markers added · '+state.recoveryComparison.removedMarkers+' removed · '+state.recoveryComparison.changedMarkers+' changed · track count '+(state.recoveryComparison.trackCountDelta>0?"+":"")+state.recoveryComparison.trackCountDelta+'</small></div>'+(state.recoveryComparison.changes.length?'<ul class="timeline-quality-list">'+state.recoveryComparison.changes.slice(0,32).map(change=>'<li><b>'+esc(change.kind.toUpperCase())+' · '+esc(change.clipName)+'</b><span> — '+esc(change.fields.join(", "))+'</span></li>').join("")+'</ul>':'<p class="muted">No clip-level differences were detected.</p>'):'')+'<div class="toolbar">'+(state.recoveryStatus==="conflict"?'<button class="primary" data-tl-action="restore-recovered-variant">Save recovered edits as a new variant</button>':'<button class="primary" data-tl-action="save-recovered-draft">Save recovered edits</button>')+'<button class="secondary" data-tl-action="discard-recovered-draft">Discard recovered draft</button></div></section>':"")+
 storyboardTimelinePlanPanel()+ '<div class="timeline-editor-grid"><section class="panel"><div class="eyebrow">SEQUENCE SETTINGS</div><h3>'+(state.timeline?esc(state.timeline.name):"No sequence loaded")+'</h3>'+
 '<form id="tl-create-template" class="timeline-template-form"><label>Start a sequence from a template</label><select name="templateId">'+TIMELINE_TEMPLATES.map(template=>'<option value="'+esc(template.id)+'">'+esc(template.name)+' · '+template.width+'×'+template.height+' · '+template.frameRate+' fps</option>').join("")+'</select><small>Creates an editable sequence with a suitable frame size, frame rate and track layout. No media or provider jobs are created.</small><button class="secondary wide">＋ Create from template</button></form><div class="eyebrow" style="margin-top:18px">CUSTOM TRACKS</div><form id="tl-add-track"><label>Track name</label><input name="name" required placeholder="Video 2 / Music / Captions"><label>Track type</label><select name="kind"><option value="video">Video</option><option value="audio">Audio</option><option value="overlay">Overlay</option><option value="caption">Captions</option></select><button class="secondary">＋ Add track</button></form>'+
 '<div class="eyebrow" style="margin-top:18px">WORKFLOW CAPTION HANDOFF</div><form id="tl-insert-workflow-caption"><label>Generated WebVTT caption asset</label><select name="assetId" required>'+state.assets.filter(asset=>asset.mediaType==="text/vtt"&&asset.name.toLowerCase().endsWith(".vtt")&&Number(asset.metadata?.durationSeconds)>0).map(asset=>'<option value="'+esc(asset.id)+'">'+esc(asset.name)+' · '+Number(asset.metadata?.durationSeconds).toFixed(1)+'s</option>').join("")+'</select><label>Insert at timeline time (seconds)</label><input name="startSeconds" type="number" min="0" max="604800" step="0.01" value="'+(state.playheadFrame/fps()).toFixed(2)+'"><small>Choose a WebVTT asset produced by the review-first caption workflow. The editor creates or reuses an unlocked caption lane; your source video and caption sidecar remain unchanged.</small><button class="secondary wide" type="submit" '+(state.assets.some(asset=>asset.mediaType==="text/vtt"&&asset.name.toLowerCase().endsWith(".vtt")&&Number(asset.metadata?.durationSeconds)>0)?"":"disabled")+'>＋ Insert captions into timeline</button></form>'+
 '<div class="eyebrow" style="margin-top:18px">CLOUD AUDIO MASTERING</div>'+(state.mode==="cloud"?'<form id="tl-audio-mastering" class="timeline-mastering-form"><label class="inline-check"><input name="enabled" type="checkbox" '+(state.timeline?.audioMastering?.enabled===true?'checked':'')+'> Enable loudness mastering</label><label class="inline-check"><input name="dualMono" type="checkbox" '+(state.timeline?.audioMastering?.dualMono===true?'checked':'')+'> Treat mono sources as dual-mono</label><label>Mastering profile</label><select name="profile"><option value="web-podcast" '+(state.timeline?.audioMastering?.profile!=="ebu-r128"&&state.timeline?.audioMastering?.profile!=="custom"?"selected":"")+ '>Web / Podcast (-16 LUFS)</option><option value="ebu-r128" '+(state.timeline?.audioMastering?.profile==="ebu-r128"?"selected":"")+ '>EBU R128 broadcast (-23 LUFS)</option><option value="custom" '+(state.timeline?.audioMastering?.profile==="custom"?"selected":"")+ '>Custom target</option></select><div class="form-grid"><div><label>Integrated loudness (LUFS)</label><input name="integratedLoudness" type="number" min="-70" max="-5" step="0.1" value="'+Number(state.timeline?.audioMastering?.integratedLoudness??-16)+'" '+(state.timeline?.audioMastering?.profile==="custom"?"":"disabled")+' aria-describedby="tl-mastering-profile-help"></div><div><label>Loudness range (LU)</label><input name="loudnessRange" type="number" min="1" max="50" step="0.1" value="'+Number(state.timeline?.audioMastering?.loudnessRange??11)+'"></div><div><label>True peak (dBTP)</label><input name="truePeak" type="number" min="-9" max="0" step="0.1" value="'+Number(state.timeline?.audioMastering?.truePeak??-1.5)+'"></div></div><button class="secondary" type="submit">Save mastering settings</button><small id="tl-mastering-profile-help" class="muted">Applied by cloud rendering only. Web / Podcast targets -16 LUFS; EBU R128 targets -23 LUFS and enforces a maximum -1 dBTP ceiling. The integrated loudness target is editable only for Custom. LRA and true peak remain editable for every profile. After encoding, the renderer measures actual LUFS, LRA and true peak and reports delivery QC in the cloud render status.</small></form>':'<p class="muted">Switch to a cloud project to configure EBU R128 mastering. Local rendering is unchanged.</p>')+
 renderMediaSearchPanel()+renderCreativeDirectorPanel()+'<div class="eyebrow" style="margin-top:18px">ADD SOURCE CLIP</div><form id="tl-add-clip"><label>Source asset</label><select id="tl-asset-select" name="assetId" required>'+assetOptions()+'</select><label>Destination track</label><select name="trackId">'+(state.timeline?.tracks.map(t=>'<option value="'+esc(t.id)+'">'+esc(t.name)+'</option>').join("")||"")+'</select><div class="form-grid"><div><label>Timeline start (frames)</label><input name="start" type="number" min="0" value="'+maxEnd()+'"></div><div><label>Source in (source frames)</label><input name="sourceIn" type="number" min="0" value="0"></div><div><label>Duration (timeline frames)</label><input name="duration" type="number" min="1" value="'+(fps()*5)+'"></div></div><button class="primary wide">＋ Place clip on timeline</button></form>'+
 '<form id="tl-detect-scenes"><div class="eyebrow" style="margin-top:18px">AI-ASSISTED SCENE DETECTION</div><label>Video clip to analyze</label><select name="clipId" required>'+(state.timeline?.tracks.filter(track=>track.kind==="video").flatMap(track=>track.clips.filter(clip=>state.assets.some(asset=>asset.id===clip.assetId&&asset.mediaType.startsWith("video/"))).map(clip=>'<option value="'+esc(clip.id)+'">'+esc(clip.name)+'</option>')).join("")||"")+'</select><small>Runs FFmpeg scene-change detection on the selected source, then adds review markers at detected cuts. It never splits, trims or deletes footage automatically.</small><button class="secondary wide" type="submit" '+(state.timeline?.tracks.some(track=>track.kind==="video"&&track.clips.some(clip=>state.assets.some(asset=>asset.id===clip.assetId&&asset.mediaType.startsWith("video/"))))?"":"disabled")+'>⌁ Detect scene changes and add markers</button></form>'+
 '<form id="tl-paper-edit" style="margin-top:18px"><div class="eyebrow">TRANSCRIPT PAPER EDIT</div><label>Source video clip</label><select name="clipId" required>'+(state.timeline?.tracks.filter(track=>track.kind==="video").flatMap(track=>track.clips.filter(clip=>state.assets.some(asset=>asset.id===clip.assetId&&asset.mediaType.startsWith("video/"))).map(clip=>'<option value="'+esc(clip.id)+'">'+esc(clip.name)+'</option>')).join("")||"")+'</select><label>Import SRT or WebVTT file</label><input id="tl-paper-edit-file" type="file" accept=".srt,.vtt,application/x-subrip,text/vtt"><small id="tl-paper-edit-file-status">Choose a .srt or .vtt file, or paste its contents below. Maximum 2 MiB and 5,000 cues.</small><label>Transcript (SRT or WebVTT)</label><textarea id="tl-paper-edit-transcript" name="transcript" rows="7" required maxlength="2097152" placeholder="WEBVTT&#10;&#10;00:00:00.000 --> 00:00:03.000&#10;Keep this moment in the edit."></textarea><label for="tl-paper-edit-search">Find moments in transcript</label><input id="tl-paper-edit-search" type="search" maxlength="120" placeholder="Search words or phrases…"><label for="tl-paper-edit-speaker">Filter by speaker</label><select id="tl-paper-edit-speaker"><option value="">All speakers</option></select><label for="tl-paper-edit-pause-threshold">Flag pauses longer than (seconds)</label><input id="tl-paper-edit-pause-threshold" type="number" min="0.1" max="30" step="0.1" value="0.75"><div id="tl-paper-edit-pauses" aria-live="polite" style="margin:8px 0;padding:10px;border:1px solid var(--border);border-radius:8px"></div><div id="tl-paper-edit-text-flags" aria-live="polite" style="margin:8px 0;padding:10px;border:1px solid var(--border);border-radius:8px"></div><div style="margin:8px 0;padding:10px;border:1px solid var(--border);border-radius:8px"><div class="row" style="align-items:center;justify-content:space-between;gap:8px"><strong>SHORT-FORM HIGHLIGHT FINDER</strong><select id="tl-paper-edit-target-duration" aria-label="Short-form target duration" style="max-width:110px"><option value="15">15 seconds</option><option value="30" selected>30 seconds</option><option value="45">45 seconds</option><option value="60">60 seconds</option></select><button type="button" class="secondary" data-tl-paper-highlights>Find highlights</button></div><small>Ranks dialogue moments using transcript structure and any existing scene-change markers. Suggestions are editorial starting points, not predictions of virality; audio energy is not measured by this pass.</small><div id="tl-paper-edit-highlights" aria-live="polite" style="margin-top:8px">Load a transcript to discover candidate short-form moments.</div></div><div class="row" style="gap:8px;margin-top:8px"><button type="button" class="secondary" data-tl-paper-select-all>Select all cues</button><button type="button" class="secondary" data-tl-paper-select-none>Clear selection</button><small id="tl-paper-edit-selection-status">Import or paste a transcript to review individual cues.</small></div><div id="tl-paper-edit-cues" role="group" aria-label="Transcript cue selection" style="max-height:240px;overflow:auto;border:1px solid var(--border);border-radius:8px;padding:8px"></div><small>Choose the dialogue moments to keep. Selected cues become separate editable clips on a new track. Source footage stays untouched. Constant-speed clips only.</small><button class="secondary wide" type="submit" '+(state.timeline?.tracks.some(track=>track.kind==="video"&&track.clips.some(clip=>state.assets.some(asset=>asset.id===clip.assetId&&asset.mediaType.startsWith("video/"))))?"":"disabled")+' >＋ Build paper edit from transcript</button></form>'+
 '<form id="tl-add-marker"><div class="eyebrow" style="margin-top:18px">REVIEW MARKER</div><label>Marker title</label><input name="name" required placeholder="Hook / transition / review note"><label>Position (frames)</label><input name="frame" type="number" min="0" value="0"><button class="secondary">＋ Add marker</button></form></section>'+
 '<section class="panel"><div class="timeline-panel-heading"><div><div class="eyebrow">MULTI-TRACK EDITOR</div><h3>Sequence timeline</h3></div><small>'+(state.timeline?.frameRate.numerator+"/"+state.timeline?.frameRate.denominator+" fps")+'</small></div>'+
 (state.timeline?timelineCanvas():'<div class="empty">Sign in and create a sequence to begin.</div>')+
 timelinePlaybackPanel()+clipInspector()+variantComparisonPanel()+timelineRevisionPanel()+cloudReviewPanel()+creativeTraceabilityPanel()+timelineQualityPanel()+
  '<div class="timeline-marker-list">'+(state.timeline?.markers.map(m=>'<span>◆ '+esc(m.name)+' · '+Math.round(m.start.value)+'f</span>').join("")||"No review markers yet.")+'</div></section></div>'+
 '<div class="notice">Master rendering supports synchronized audio, frame-accurate audio crossfades, video crossfades, directional wipes and slides, dip-to-black transitions, image/video overlays and SRT/VTT captions. Directional transition preview currently uses a dissolve approximation; final FFmpeg renders apply the selected transition exactly.</div></div>';
}
async function loadCloudReviews(){
 if(state.mode!=="cloud"||!state.cloudProjectId){state.reviews=[];return;}
 state.reviewLoading=true;
 try{
  const result=await apiRequest<{reviews:CloudReview[]}>("/api/cloud/reviews?projectId="+encodeURIComponent(state.cloudProjectId));
  state.reviews=result.reviews||[];state.reviewMessage="";
 }catch(error){
  state.reviewMessage=error instanceof Error?error.message:"Cloud review comments could not be loaded.";
 }finally{state.reviewLoading=false;}
}
async function refresh(){
 if(state.mode==="cloud"){
  const projects=await apiRequest<{projects:CloudProject[]}>("/api/cloud/projects");
  state.cloudProjects=projects.projects||[];
  if(!state.cloudProjectId||!state.cloudProjects.some(p=>p.id===state.cloudProjectId))state.cloudProjectId=state.cloudProjects[0]?.id||"";
  if(!state.cloudProjectId){state.assets=[];state.cloudTimelines=[];state.cloudRenderJobs=[];state.cloudRenderJobId="";state.cloudRenderJobStatus="";state.cloudRenderOutputAssetId="";state.cloudRenderOutputName="";state.cloudRenderOutputUrl="";state.timeline=null;state.reviews=[];state.message="Create a cloud project first, then select it here.";state.status="ready";return;}
  const query="?projectId="+encodeURIComponent(state.cloudProjectId);
  const [assets,timelines,jobs]=await Promise.all([
   apiRequest<{assets:Asset[]}>("/api/cloud/assets"+query),
   apiRequest<{timelines:CloudSavedTimeline[]}>("/api/cloud/timelines"+query),
   apiRequest<{jobs:CloudRenderJob[]}>("/api/cloud/jobs"+query+"&limit=20")
  ]);
  state.assets=assets.assets||[];state.cloudTimelines=timelines.timelines||[];state.cloudRenderJobs=jobs.jobs||[];state.timelines=[];
  if(state.timeline&&state.cloudTimelines.some(t=>t.id===state.timeline?.id)){
   const saved=state.cloudTimelines.find(t=>t.id===state.timeline?.id)!;state.timeline=saved.timeline;state.serverRevision=saved.revision;
  }else if(state.cloudTimelines.length){const saved=state.cloudTimelines[0];state.timeline=saved.timeline;state.serverRevision=saved.revision;}
  else state.timeline=null;
  const renderSelection=resolveCloudRenderSelection({
   timelineId:state.timeline?.id,
   timelineRevision:state.serverRevision,
   jobs:state.cloudRenderJobs,
   assets:state.assets
  });
  state.cloudRenderJobId=renderSelection.jobId;
  state.cloudRenderJobStatus=renderSelection.jobStatus;
  state.cloudRenderOutputAssetId=renderSelection.outputAssetId;
  state.cloudRenderOutputName=renderSelection.outputName;
  state.cloudRenderOutputUrl=renderSelection.outputUrl;
  if(state.timeline)ensureTimelineHistory();else resetTimelineHistory();state.ffmpeg=true;state.status="ready";state.message=state.timeline?"Cloud timeline loaded. Changes save to the selected private project.":"No saved cloud timeline yet. Create one to begin.";await loadVariantComparison();await loadCloudReviews();return;
 }
 const health=await apiRequest<{media:{ffmpeg:boolean}}>("/api/health");state.ffmpeg=health.media.ffmpeg;
 const [assetResponse,timelineResponse]=await Promise.all([apiRequest<{assets:Asset[]}>("/api/assets"),apiRequest<{timelines:SavedTimeline[]}>("/api/timelines")]);
 state.assets=assetResponse.assets;state.timelines=timelineResponse.timelines;
 if(state.timeline&&state.timelines.some(t=>t.id===state.timeline?.id)){
  const saved=await apiRequest<{timeline:SavedTimeline}>("/api/timelines/"+state.timeline.id);state.timeline=saved.timeline.document||state.timeline;state.serverRevision=saved.timeline.revision;
 }else if(state.timelines.length){
  const saved=await apiRequest<{timeline:SavedTimeline}>("/api/timelines/"+state.timelines[0].id);state.timeline=saved.timeline.document||null;state.serverRevision=saved.timeline.revision;
 }else{
  let timeline=createTimeline("","local-sequence","Untitled sequence",{numerator:24,denominator:1});
  timeline=addTrack(timeline,{id:crypto.randomUUID(),name:"Video 1",kind:"video",enabled:true,locked:false,clips:[]});
  timeline=addTrack(timeline,{id:crypto.randomUUID(),name:"Audio 1",kind:"audio",enabled:true,locked:false,clips:[]});
  const created=await apiRequest<{timeline:SavedTimeline}>("/api/timelines",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({name:timeline.name,timeline})});
  state.timeline=created.timeline.document||null;state.serverRevision=created.timeline.revision;
 }
 state.selectedTrack=state.timeline?.tracks[0]?.id||"";
 if(!state.timeline?.tracks.some(track=>track.clips.some(clip=>clip.id===state.selectedClipId)))state.selectedClipId="";
 if(state.timeline)ensureTimelineHistory();else resetTimelineHistory();state.status="ready";state.message="";await loadVariantComparison();
}
async function persist(){
 if(!state.timeline)return;
 const snapshot=structuredClone(state.timeline),mode=state.mode,expectedRevision=state.serverRevision;
 const timelineId=snapshot.id;
 const recoveryDraft=await saveRecoveryDraft("timeline-edit",snapshot,mode,expectedRevision);
 const otio=toOpenTimelineIo(snapshot);
 if(mode==="cloud"){
  const result=await retryTimelineSave<{timeline:CloudSavedTimeline}>({
   save:()=>apiRequest<{timeline:CloudSavedTimeline}>("/api/cloud/timelines/"+timelineId,{method:"PUT",headers:{"content-type":"application/json"},body:JSON.stringify({expectedRevision,timeline:snapshot,otio})}),
   reconcile:async()=>{
    const current=await apiRequest<{timeline:CloudSavedTimeline}>("/api/cloud/timelines/"+timelineId);
    if(current.timeline.revision===expectedRevision)return {kind:"retry"} as const;
    if(current.timeline.revision>expectedRevision&&await timelineContentMatches(snapshot,current.timeline.timeline,expectedRevision))
     return {kind:"committed",value:{timeline:current.timeline}} as const;
    return {kind:"conflict"} as const;
   },
   onRetry:attempt=>{state.message="The cloud save response was interrupted. The server revision was checked; retrying save ("+(attempt+1)+"/3)…";}
  });
  state.serverRevision=Math.max(state.serverRevision,result.timeline.revision);
  if(state.timeline?.id===timelineId)state.timeline={...state.timeline,revision:Math.max(state.timeline.revision,result.timeline.revision)};
  state.status="ready";state.message="Saved cloud revision "+result.timeline.revision+".";await completeRecoveryCheckpoint(recoveryDraft,result.timeline.revision);return;
 }
 const result=await retryTimelineSave<{revision:number}>({
  save:()=>apiRequest<{revision:number}>("/api/timelines/"+timelineId,{method:"PUT",headers:{"content-type":"application/json"},body:JSON.stringify({revision:expectedRevision,name:snapshot.name,timeline:snapshot,otio})}),
  reconcile:async()=>{
   const current=await apiRequest<{timeline:SavedTimeline}>("/api/timelines/"+timelineId);
   if(current.timeline.revision===expectedRevision)return {kind:"retry"} as const;
   if(current.timeline.revision>expectedRevision&&current.timeline.document&&await timelineContentMatches(snapshot,current.timeline.document,expectedRevision))
    return {kind:"committed",value:{revision:current.timeline.revision}} as const;
   return {kind:"conflict"} as const;
  },
  onRetry:attempt=>{state.message="The save response was interrupted. The server revision was checked; retrying save ("+(attempt+1)+"/3)…";}
 });
 state.serverRevision=Math.max(state.serverRevision,result.revision);
 if(state.timeline?.id===timelineId)state.timeline={...state.timeline,revision:Math.max(state.timeline.revision,result.revision)};
 state.status="ready";state.message="Saved revision "+result.revision+".";await completeRecoveryCheckpoint(recoveryDraft,result.revision);
}
export async function createCloudTimelineFromDocument(projectId:string,timeline:EditorialTimeline){
 if(!projectId.trim()||timeline.projectId!==projectId)throw new Error("The storyboard timeline must belong to the selected cloud project.");
 const validation=validateTimeline(timeline);
 if(!validation.valid)throw new Error("Storyboard timeline failed validation: "+validation.issues.map(issue=>issue.message).join(" "));
 if(!timeline.tracks.length)throw new Error("Storyboard timeline must include its planned picture, audio and caption tracks.");
 releaseTimelinePreview();
 state.mode="cloud";state.cloudProjectId=projectId;state.timeline=null;state.serverRevision=0;
 state.recoveredDraft=null;state.recoveryStatus="idle";state.playheadFrame=0;state.selectedClipId="";
 resetTimelineHistory(timeline.id);
 await refresh();
 if(state.cloudProjectId!==projectId||!state.cloudProjects.some(project=>project.id===projectId))throw new Error("The selected cloud project is not available to this account.");
 const result=await apiRequest<{timeline:CloudSavedTimeline}>("/api/cloud/timelines",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({projectId,name:timeline.name,timeline,otio:toOpenTimelineIo(timeline)})});
 state.timeline=result.timeline.timeline;state.serverRevision=result.timeline.revision;resetTimelineHistory(state.timeline.id);
  state.cloudTimelines=[result.timeline,...state.cloudTimelines.filter(item=>item.id!==result.timeline.id)];
 state.selectedTrack=timeline.tracks[0]?.id||"";state.selectedClipId="";state.status="ready";
 const generatedClipCount=timeline.tracks.reduce((count,track)=>count+track.clips.length,0);state.message=generatedClipCount>0?"Created a cloud timeline with "+generatedClipCount+" generated storyboard shot clip(s), scene/shot markers and source-asset lineage. Review the sequence before rendering.":"Created a new cloud timeline from the reviewed storyboard. Scene and shot markers are ready for editing; no media clips or provider jobs were created.";
 await loadVariantComparison();paint();
}

export async function addWorkflowVideoToCloudTimeline(input:{projectId:string;cloudAssetId:string;durationSeconds:number;workflowRunId?:string;provider?:string;model?:string}){
 const projectId=String(input.projectId||"").trim(),cloudAssetId=String(input.cloudAssetId||"").trim();
 if(!projectId||!cloudAssetId)throw new Error("A saved cloud project and generated cloud asset are required.");
 const durationSeconds=Number(input.durationSeconds);
 if(!Number.isFinite(durationSeconds)||durationSeconds<=0||durationSeconds>3600)throw new Error("The generated video duration is invalid.");
 releaseTimelinePreview();
 state.mode="cloud";state.cloudProjectId=projectId;
 await refresh();
 if(!state.cloudProjects.some(project=>project.id===projectId))throw new Error("The workflow project is not available in the cloud timeline workspace.");
 const asset=state.assets.find(item=>item.id===cloudAssetId);
 if(!asset||asset.projectId!==projectId||!asset.mediaType.startsWith("video/"))throw new Error("The generated video is not present in this project's private cloud asset library.");
 let timeline=state.timeline;
 if(!timeline){
  let created=createTimeline(projectId,crypto.randomUUID(),"AI generated sequence",{numerator:24,denominator:1});
  created=addTrack(created,{id:crypto.randomUUID(),name:"Video 1",kind:"video",enabled:true,locked:false,clips:[]});
  created=addTrack(created,{id:crypto.randomUUID(),name:"Audio 1",kind:"audio",enabled:true,locked:false,clips:[]});
  const saved=await apiRequest<{timeline:CloudSavedTimeline}>("/api/cloud/timelines",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({projectId,name:created.name,timeline:created,otio:toOpenTimelineIo(created)})});
  timeline=saved.timeline.timeline;state.timeline=timeline;state.serverRevision=saved.timeline.revision;
  state.cloudTimelines=[saved.timeline,...state.cloudTimelines.filter(item=>item.id!==saved.timeline.id)];
 }
 if(timeline.projectId!==projectId)throw new Error("The open timeline belongs to a different cloud project.");
 const existing=timeline.tracks.flatMap(track=>track.clips.map(clip=>({trackId:track.id,clip}))).find(item=>item.clip.assetId===cloudAssetId);
 if(existing){state.selectedTrack=existing.trackId;state.selectedClipId=existing.clip.id;state.message="This generated video is already on the open timeline.";paint();return {timelineId:timeline.id,clipId:existing.clip.id,alreadyPresent:true};}
 let videoTrack=timeline.tracks.find(track=>track.kind==="video"&&!track.locked);
 if(!videoTrack){
  const track:TimelineTrack={id:crypto.randomUUID(),name:"Video "+(timeline.tracks.filter(item=>item.kind==="video").length+1),kind:"video",enabled:true,locked:false,clips:[]};
  timeline=addTrack(timeline,track);videoTrack=track;
 }
 const fps=timeline.frameRate.numerator/timeline.frameRate.denominator;
 const endFrame=timeline.tracks.flatMap(track=>track.clips).reduce((end,clip)=>Math.max(end,
  Math.round(clip.timelineStart.value/clip.timelineStart.rate*fps)+Math.round(clip.duration.value/clip.duration.rate*fps)),0);
 const clipId=crypto.randomUUID();
 const clip=createGeneratedVideoClip({
  id:clipId,assetId:asset.id,name:asset.name,durationSeconds,frameRate:timeline.frameRate,startFrame:endFrame,
  metadata:{workflowRunId:String(input.workflowRunId||""),provider:String(input.provider||"runway"),model:String(input.model||"model-router"),cloudAssetId,cloudSha256:String(asset.sha256||"")}
 });
 const previous=state.timeline?structuredClone(state.timeline):null,previousHistory=state.timelineHistory;
  recordUndo();
 try{
  state.timeline=addClip(timeline,videoTrack.id,clip);commitUndo("Add generated video");
   state.selectedTrack=videoTrack.id;state.selectedClipId=clipId;
  await persist();
  state.message="Generated video added to the private cloud timeline at "+(endFrame/fps).toFixed(2)+" seconds. Load Preview to review the clip, then edit or render the sequence.";
  paint();
  return {timelineId:timeline.id,clipId,alreadyPresent:false};
 }catch(error){
  if(previous)state.timeline=previous;state.timelineHistory=previousHistory;cancelPendingTimelineEdit();
   throw error;
 }
}
async function createCloudTimeline(){
 if(state.mode!=="cloud"||!state.cloudProjectId)throw new Error("Select a cloud project before creating a timeline.");
 let timeline=createTimeline(state.cloudProjectId,crypto.randomUUID(),"Untitled cloud sequence",{numerator:24,denominator:1});
 timeline=addTrack(timeline,{id:crypto.randomUUID(),name:"Video 1",kind:"video",enabled:true,locked:false,clips:[]});
 timeline=addTrack(timeline,{id:crypto.randomUUID(),name:"Audio 1",kind:"audio",enabled:true,locked:false,clips:[]});
 const result=await apiRequest<{timeline:CloudSavedTimeline}>("/api/cloud/timelines",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({projectId:state.cloudProjectId,name:timeline.name,timeline,otio:toOpenTimelineIo(timeline)})});
 state.timeline=result.timeline.timeline;state.serverRevision=result.timeline.revision;resetTimelineHistory(state.timeline.id);state.selectedTrack=timeline.tracks[0].id;state.message="Cloud timeline created.";state.status="ready";await refresh();paint();
}
async function createFromTemplate(templateId:string){
 const template=TIMELINE_TEMPLATES.find(item=>item.id===templateId);
 if(!template)throw new Error("Choose a valid sequence template.");
 if(state.mode==="cloud"){
  if(!state.cloudProjectId)throw new Error("Select a cloud project before creating a sequence.");
  const timeline=createTimelineFromTemplate(templateId,state.cloudProjectId,crypto.randomUUID());
  const result=await apiRequest<{timeline:CloudSavedTimeline}>("/api/cloud/timelines",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({projectId:state.cloudProjectId,name:timeline.name,timeline,otio:toOpenTimelineIo(timeline)})});
  state.timeline=result.timeline.timeline;state.serverRevision=result.timeline.revision;
 }else{
  const timeline=createTimelineFromTemplate(templateId,"local-sequence",crypto.randomUUID());
  const result=await apiRequest<{timeline:SavedTimeline}>("/api/timelines",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({name:timeline.name,timeline})});
  state.timeline=result.timeline.document||timeline;state.serverRevision=result.timeline.revision;
 }
 resetTimelineHistory(state.timeline.id);state.selectedClipId="";state.selectedTrack=state.timeline.tracks[0]?.id||"";
 await refresh();
 state.message=template.name+" sequence created with "+template.tracks.length+" ready-to-use tracks. Add your source media to begin.";
 state.status="ready";paint();
}
async function refreshCloudRenderJobs(manual=false){
 if(cloudRenderPollingBusy||state.mode!=="cloud"||!state.cloudProjectId)return;
 if(!manual&&(document.visibilityState!=="visible"||!document.querySelector("#timeline-workspace")))return;
 cloudRenderPollingBusy=true;
 try{
  const query="?projectId="+encodeURIComponent(state.cloudProjectId)+"&limit=20";
  const response=await apiRequest<{jobs:CloudRenderJob[]}>("/api/cloud/jobs"+query);
  const next=Array.isArray(response.jobs)?response.jobs:[];
  const finished=hasCloudRenderJobFinished(state.cloudRenderJobs,next);
  state.cloudRenderJobs=next;
  if(finished){
   const assets=await apiRequest<{assets:Asset[]}>("/api/cloud/assets?projectId="+encodeURIComponent(state.cloudProjectId));
   state.assets=Array.isArray(assets.assets)?assets.assets:[];
   const selection=resolveCloudRenderSelection({timelineId:state.timeline?.id,timelineRevision:state.serverRevision,jobs:state.cloudRenderJobs,assets:state.assets});
   state.cloudRenderJobId=selection.jobId;
   state.cloudRenderJobStatus=selection.jobStatus;
   state.cloudRenderOutputAssetId=selection.outputAssetId;
   state.cloudRenderOutputName=selection.outputName;
   state.cloudRenderOutputUrl="";
   cloudRenderPollingStatus="Render job "+(selection.jobStatus||"updated")+" · asset metadata and master selection refreshed at "+new Date().toLocaleTimeString();
   const output=document.querySelector<HTMLElement>("#cloud-render-output");
   if(output)output.outerHTML=renderCloudRenderOutput();
   else if(state.cloudRenderOutputAssetId)document.querySelector("#cloud-render-history")?.insertAdjacentHTML("beforebegin",renderCloudRenderOutput());
  }else{
   cloudRenderPollingStatus="Live · updated "+new Date().toLocaleTimeString();
  }
  const history=document.querySelector<HTMLElement>("#cloud-render-history");
  if(history)history.outerHTML=renderCloudRenderHistory();
  else if(state.cloudRenderJobs.length){
   const editor=document.querySelector("#timeline-workspace .timeline-editor-grid");
   if(editor)editor.insertAdjacentHTML("beforebegin",renderCloudRenderHistory());
  }
  const action=document.querySelector<HTMLElement>('[data-tl-action="cloud-job"]');
  if(action&&state.cloudRenderJobId)action.textContent="Check cloud render · "+state.cloudRenderJobStatus;
 }catch(error){
  cloudRenderPollingStatus="Refresh unavailable · showing last known render status";
  const status=document.querySelector<HTMLElement>("#cloud-render-refresh-status");
  if(status)status.textContent=cloudRenderPollingStatus;
  if(manual){state.message=error instanceof Error?error.message:"Cloud render history could not be refreshed.";const notice=document.querySelector<HTMLElement>("#timeline-workspace .notice");if(notice)notice.textContent=state.message;}
 }finally{
  cloudRenderPollingBusy=false;
 }
}
function startCloudRenderPolling(){
 if(!cloudRenderPollingTimer)cloudRenderPollingTimer=setInterval(()=>{void refreshCloudRenderJobs();},5000);
 void refreshCloudRenderJobs();
}
export async function initTimelineWorkspace(){
 try{await requestPersistentBrowserStorage();await refresh();await restoreTimelineRecovery();}catch(error){state.status=error instanceof Error&&error.message.includes("Sign in")?"auth":"offline";state.message=error instanceof Error?error.message:"Timeline service unavailable.";}
 paint();
 startCloudRenderPolling();
}
function paint(){const root=document.querySelector<HTMLElement>("#timeline-workspace");if(root)root.outerHTML=renderTimelineWorkspace();if(state.previewLoaded){syncPreviewAtFrame(state.playheadFrame);updatePreviewDiagnostics();}}
async function applyHistoryAction(direction:"undo"|"redo"):Promise<void>{
 if(!state.timeline)return;
 const previous=structuredClone(state.timeline),previousHistory=state.timelineHistory;
 let result;
 try{result=direction==="undo"?undoTimelineHistory(state.timelineHistory,state.timeline):redoTimelineHistory(state.timelineHistory,state.timeline);}
 catch(error){state.message=error instanceof Error?error.message:"Timeline history operation was rejected.";paint();return;}
 if(!result){state.message=direction==="undo"?"There are no more local edits to undo.":"There are no local edits to redo.";paint();return;}
 state.timeline=result.timeline;state.timelineHistory=result.history;state.message=(direction==="undo"?"Undid ":"Redid ")+result.operation.label+"…";paint();
 try{await persist();state.message=(direction==="undo"?"Undo":"Redo")+" saved as a new timeline revision.";}
 catch(error){state.timeline=previous;state.timelineHistory=previousHistory;state.message=(error instanceof Error?error.message:"Timeline history change could not be saved.")+" The prior timeline and history remain intact.";state.status="offline";}
 paint();
}
async function runAction(action:HTMLElement){
 const type=action.dataset.tlAction||"";
 if(type==="send-to-luma-edit"){
  const assetId=String(action.dataset.tlAssetId||"");
  const durationSeconds=Number(action.dataset.tlSourceDuration);
  const asset=state.assets.find(item=>item.id===assetId);
  if(state.mode!=="cloud"||!state.cloudProjectId||!asset||asset.projectId!==state.cloudProjectId||!asset.mediaType.startsWith("video/")||![5,10].includes(durationSeconds)){
   state.message="Choose a verified private cloud video asset in this project with a source duration that rounds up to the published 5- or 10-second edit tier.";paint();return;
  }
  window.dispatchEvent(new CustomEvent("ev:timeline-luma-edit-requested",{detail:{projectId:state.cloudProjectId,sourceVideoAssetId:asset.id,durationSeconds,assetName:asset.name}}));
  state.message="Connecting the selected source to a Luma Edit workflow…";paint();return;
 }
 if(type==="send-to-luma-reframe"){
  const assetId=String(action.dataset.tlAssetId||"");
  const durationSeconds=Number(action.dataset.tlSourceDuration);
  const asset=state.assets.find(item=>item.id===assetId);
  if(state.mode!=="cloud"||!state.cloudProjectId||!asset||asset.projectId!==state.cloudProjectId||!asset.mediaType.startsWith("video/")||!Number.isSafeInteger(durationSeconds)||durationSeconds<2||durationSeconds>10){
   state.message="Choose a verified private cloud video asset in this project with a 2–10 second source duration.";paint();return;
  }
  window.dispatchEvent(new CustomEvent("ev:timeline-luma-reframe-requested",{detail:{projectId:state.cloudProjectId,sourceVideoAssetId:asset.id,durationSeconds,assetName:asset.name}}));
  state.message="Connecting the selected source to a Luma Reframe workflow…";paint();return;
 }
 if(type==="toggle-safe-area"){state.previewSafeAreaVisible=!state.previewSafeAreaVisible;paint();return;}
 if(type==="apply-caption-preset-track"){
  const form=document.querySelector<HTMLFormElement>("#tl-clip-inspector");
  const trackId=form?.dataset.track||"";
  const presetId=form?.querySelector<HTMLSelectElement>("#tl-caption-preset")?.value||"";
  const track=state.timeline?.tracks.find(item=>item.id===trackId);
  const preset=CAPTION_PRESETS.find(item=>item.id===presetId);
  if(!state.timeline||!track||track.kind!=="caption"||!preset){
   state.message="Select a caption clip and a valid style preset before applying it to the track.";paint();return;
  }
  if(track.locked){state.message="Unlock this caption track before applying a style preset.";paint();return;}
  if(track.clips.length===0){state.message="This caption track has no clips to style.";paint();return;}
  const previous=structuredClone(state.timeline),previousHistory=state.timelineHistory;
  const count=track.clips.length;
  try{
   recordUndo();
   track.clips=applyCaptionPresetToClips(track.clips,presetId);
   const validation=validateTimeline(state.timeline);
   if(!validation.valid)throw new Error(validation.issues[0]?.message||"The caption style would make this timeline invalid.");
   commitUndo("Apply "+preset.label+" to caption track");
   state.message="Applying "+preset.label+" to "+count+" caption clips…";paint();
   await persist();
   state.message="Applied "+preset.label+" to all "+count+" clips on "+track.name+". Undo restores the previous styles.";
  }catch(error){
   state.timeline=previous;state.timelineHistory=previousHistory;cancelPendingTimelineEdit();
   state.message=error instanceof Error?error.message:"Caption track preset could not be saved.";
  }
  paint();return;
 }
 if(type==="cloud-job-refresh"){void refreshCloudRenderJobs(true);return;}
 if(type==="save-recovered-draft"){
  try{await persist();state.recoveredDraft=null;state.recoveryServerSnapshot=null;state.recoveryComparison=null;state.message="Recovered edits saved as a new server revision.";}
  catch(error){state.message=error instanceof Error?error.message:"Recovered draft could not be saved.";}
  paint();return;
 }
 if(type==="discard-recovered-draft"){
  try{
   if(state.recoveredDraft)await recoveryStore().clearDraft(state.recoveredDraft.key);
   if(state.recoveryServerSnapshot)state.timeline=structuredClone(state.recoveryServerSnapshot);
   state.recoveredDraft=null;state.recoveryServerSnapshot=null;state.recoveryComparison=null;state.recoveryStatus="idle";
   state.message="Recovered browser draft discarded. The confirmed server timeline was restored unchanged.";
  }catch(error){state.message=error instanceof Error?error.message:"Could not discard recovered draft.";}
  paint();return;
 }
 if(type==="restore-recovered-variant"){
  if(!state.recoveredDraft){state.message="There is no recovered draft to restore.";paint();return;}
  const recovered=state.recoveredDraft,serverSnapshot=state.recoveryServerSnapshot;
  try{
   state.timeline=structuredClone(recovered.snapshot);await duplicateTimelineVariant();await recoveryStore().clearDraft(recovered.key);
   state.recoveredDraft=null;state.recoveryServerSnapshot=null;state.recoveryComparison=null;state.recoveryStatus="saved";
   state.message="Recovered edits saved as an independent timeline variant. The newer server revision was preserved.";
  }catch(error){
   if(serverSnapshot)state.timeline=structuredClone(serverSnapshot);
   state.message=error instanceof Error?error.message:"Recovered edits could not be saved as a variant.";
  }
  paint();return;
 }
 if(type==="preview-load"){releaseTimelinePreview();state.previewLoading=true;paint();try{await loadTimelinePreview();}catch(error){state.message=error instanceof Error?error.message:"Preview media could not be loaded.";}paint();return;}
 if(type==="preview-play"){try{await startTimelinePlayback();}catch(error){state.message=error instanceof Error?error.message:"Playback could not start.";}paint();return;}
 if(type==="preview-pause"){stopTimelinePlayback();syncPreviewAtFrame(state.playheadFrame);paint();return;}
 if(type==="preview-step-back"){stepTimelineFrame(-1);paint();return;}
 if(type==="preview-step-forward"){stepTimelineFrame(1);paint();return;}
 if(type==="refresh"){await refresh();paint();return;}
 if(type==="undo"||type==="redo"){await applyHistoryAction(type);return;}
 if(type==="revision-history"){try{await loadRevisionHistory();}catch(error){state.message=error instanceof Error?error.message:"Could not load revision history.";}paint();return;}
 if(type==="close-revision-history"){state.revisionHistoryOpen=false;state.historyCompareTimeline=null;state.historyComparison=null;paint();return;}
 if(type==="compare-revision"||type==="restore-revision"){
  if(state.mode!=="cloud"||!state.timeline){state.message="Open a cloud timeline to use revision history.";paint();return;}
  const revision=Number(action.dataset.revision);
  if(!Number.isSafeInteger(revision)||revision<1){state.message="Invalid timeline revision.";paint();return;}
  try{
   const result=await apiRequest<{revision:TimelineRevisionSnapshot}>("/api/cloud/timelines/"+encodeURIComponent(state.timeline.id)+"/revisions/"+revision);
   const snapshot=result.revision;
   if(type==="compare-revision"){
    state.historyCompareTimeline=snapshot.timeline;
    state.historyComparison=compareTimelineVariants(snapshot.timeline,state.timeline);
    state.selectedHistoryRevision=revision;
    state.message="Compared saved revision "+revision+" with current revision "+state.serverRevision+".";
   }else{
    if(revision===state.serverRevision){state.message="This is already the current revision.";paint();return;}
    if(!window.confirm("Restore revision "+revision+"? This creates a new revision and preserves the current version in history."))return;
    const current=state.timeline;
    state.timeline={...structuredClone(snapshot.timeline),id:current.id,projectId:current.projectId,name:current.name,revision:state.serverRevision,createdAt:current.createdAt,updatedAt:new Date().toISOString(),metadata:{...snapshot.timeline.metadata,restoredFromRevision:revision,restoredAt:new Date().toISOString()}};
    await persist();
    await refresh();
    await loadRevisionHistory();
    state.message="Restored revision "+revision+" as new revision "+state.serverRevision+". Previous revisions remain available.";
   }
  }catch(error){state.message=error instanceof Error?error.message:"Revision history action failed.";}
  paint();return;
 }

 if(type==="cloud-output-link"&&state.cloudRenderOutputAssetId){try{const result=await apiRequest<{url:string}>("/api/cloud/assets/"+state.cloudRenderOutputAssetId);state.cloudRenderOutputUrl=result.url;state.message="A short-lived private preview link is ready.";}catch(error){state.message=error instanceof Error?error.message:"Could not create a private master preview link.";}paint();return;}
 if(type==="cloud-job"&&state.cloudRenderJobId){try{const result=await apiRequest<{job:{id:string;status:string;progress?:number;output?:CloudTimelineJobOutput}}>("/api/cloud/jobs/"+state.cloudRenderJobId);state.cloudRenderJobStatus=result.job.status;const mastering=result.job.output?.render?.audioMastering,measurement=mastering?.measurement,qc=mastering?.qualityControl;const audioQc=mastering?.applied===true&&measurement?" · Audio QC "+(qc?.passed===true?"PASS":"REVIEW")+(Number.isFinite(measurement.integratedLoudness)?" · "+Number(measurement.integratedLoudness).toFixed(1)+" LUFS":"")+(Number.isFinite(measurement.loudnessRange)?" · LRA "+Number(measurement.loudnessRange).toFixed(1)+" LU":"")+(Number.isFinite(measurement.truePeak)?" · "+Number(measurement.truePeak).toFixed(1)+" dBTP":""):"";state.message="Cloud render "+result.job.status+" · "+Number(result.job.progress||0)+"%"+(result.job.output?.outputAsset?.id?" · output asset "+result.job.output.outputAsset.id:"")+audioQc;if(result.job.status==="succeeded")await refresh();}catch(error){state.message=error instanceof Error?error.message:"Could not refresh cloud render status.";}paint();return;}
 if(type==="render"){
  if(!state.timeline||!state.ffmpeg){state.message="FFmpeg is required to render a master file.";paint();return;}
  try{
   await persist();
   if(state.mode==="cloud"){const queued=await apiRequest<{job:{id:string;status:string}}>("/api/cloud/timelines/"+state.timeline.id+"/render",{method:"POST",headers:{"content-type":"application/json","idempotency-key":crypto.randomUUID()},body:JSON.stringify({})});state.cloudRenderJobId=queued.job.id;state.cloudRenderJobStatus=queued.job.status;}else await apiRequest("/api/jobs",{method:"POST",headers:{"content-type":"application/json","idempotency-key":crypto.randomUUID()},body:JSON.stringify({jobType:"timeline.render",timelineId:state.timeline.id,projectId:state.timeline.projectId||undefined})});
   state.message=state.mode==="cloud"?"Cloud master render queued. Check Cloud Projects for durable job status.":"Master render queued. Check Production Operations for progress and the finished MP4.";
   window.dispatchEvent(new Event("ev:jobs-updated"));
  }catch(error){state.message=error instanceof Error?error.message:"Render could not be queued.";}
  paint();return;
 }
 if(type==="duplicate-variant"){try{await duplicateTimelineVariant();}catch(error){state.message=error instanceof Error?error.message:"Could not create timeline variant.";}paint();return;} if(type==="approve-campaign-framing"){
  if(!state.timeline){state.message="Open a campaign timeline before approving framing.";paint();return;}
  const report=assessCampaignDeliveryPreflight(state.timeline);
  if(!report.canApprove){state.message=report.findings.find(item=>item.severity==="error")?.message||"Campaign framing is not ready for approval.";paint();return;}
  const previous=structuredClone(state.timeline),previousHistory=state.timelineHistory;
  recordUndo();
  const current=state.timeline.metadata?.campaignDelivery as Record<string,unknown>;
  const currentReview=(current.review&&typeof current.review==="object"?current.review:{}) as Record<string,unknown>;
  const currentExport=(current.export&&typeof current.export==="object"?current.export:{}) as Record<string,unknown>;
  state.timeline.metadata={
   ...(state.timeline.metadata||{}),
   campaignDelivery:{
    ...current,
    review:{...currentReview,required:true,status:"approved",approvedAt:new Date().toISOString()},
    export:{...currentExport,renderReady:false,status:"ready_to_render"}
   }
  };
  commitUndo("Approve campaign framing");
  try{await persist();state.message="Framing approval saved. The timeline is eligible for rendering, but no export has been rendered or certified yet.";}
  catch(error){state.timeline=previous;state.timelineHistory=previousHistory;cancelPendingTimelineEdit();state.message=error instanceof Error?error.message:"Framing approval could not be saved.";}
  paint();return;
 }
 if(type==="compile-campaign-formats"){try{await createCampaignFormatSet();}catch(error){state.message=error instanceof Error?error.message:"Campaign formats could not be created.";}paint();return;} 
 if(type==="media-job-check"&&state.mediaJobId){
  try{
   const result=await apiRequest<{job:{status:string;progress?:number;output?:{outputAsset?:{id:string;name?:string;sha256?:string};metadata?:{signalAnalysis?:{sceneChanges?:number[];unavailable?:{check?:string;reason?:string}[]}}};error?:{message?:string}}}>((state.mode==="cloud"?"/api/cloud/jobs/":"/api/jobs/")+state.mediaJobId);
   state.message="Media job "+result.job.status+" · "+Number(result.job.progress||0)+"%";
   if(result.job.status==="succeeded"){
    const kind=state.mediaJobType,clipId=state.mediaClipId;
    if(kind==="media.probe"){
     await refresh();
     const clip=state.timeline?.tracks.flatMap(track=>track.clips).find(item=>item.id===clipId);
     const asset=clip?state.assets.find(item=>item.id===clip.assetId):null;
     const jobMetadata=result.job.output?.metadata;
     const storedProbe=asset?.metadata?.probe as {signalAnalysis?:{sceneChanges?:number[];unavailable?:{check?:string;reason?:string}[]}}|undefined;
     const analysis=jobMetadata?.signalAnalysis||storedProbe?.signalAnalysis;
     const cuts=Array.isArray(analysis?.sceneChanges)?analysis.sceneChanges:[];
     if(!clip||!asset){state.message="Scene analysis completed, but the source clip is no longer on this timeline. No markers were inserted.";state.mediaJobId="";state.mediaJobType="";paint();return;}
     if(!Array.isArray(analysis?.sceneChanges)){
      const unavailable=analysis?.unavailable?.map(item=>item.check||item.reason).filter(Boolean).join(", ");
      state.message=unavailable?"Scene analysis unavailable: "+unavailable+". No markers were inserted.":"The worker returned no scene-analysis evidence. No markers were inserted.";
     }else{
      if(clip.speedCurve?.length){state.message="Scene markers are not auto-mapped for variable-speed clips yet. Analyze a constant-speed source clip to avoid inaccurate timecodes.";state.mediaJobId="";state.mediaJobType="";state.mediaClipId="";paint();return;}
      const sourceRate=Number(clip.sourceRange.start.rate);
      const sourceStartSeconds=Number(clip.sourceRange.start.value)/sourceRate;
      const sourceDurationSeconds=Number(clip.sourceRange.duration.value)/Number(clip.sourceRange.duration.rate);
      const frames=mapSceneChangesToTimelineFrames({
       sceneChanges:cuts,sourceStartSeconds,sourceDurationSeconds,
       timelineStartFrame:clip.timelineStart.value,timelineDurationFrames:clip.duration.value,
       timelineFps:fps(),playbackSpeed:Number(clip.speed||1),existingMarkerFrames:state.timeline?.markers.map(marker=>marker.start.value)||[]
      });
      if(frames.length){
       recordUndo();
       frames.forEach((frame,index)=>{state.timeline=addMarker(state.timeline!,{id:crypto.randomUUID(),name:"Scene cut "+String(index+1).padStart(2,"0")+" · "+clip.name,start:rational(frame,fps()),color:"YELLOW"});});
       commitUndo("Add detected scene markers");
       await persist();
       state.message=frames.length+" scene-change review markers added. Inspect each cut before splitting or changing the edit; source footage was not modified.";
      }else state.message="No new scene cuts were found inside the selected clip range. Existing markers and footage were left unchanged.";
     }
     state.mediaJobId="";state.mediaJobType="";state.mediaClipId="";
     paint();return;
    }
    const output=result.job.output?.outputAsset;if(!output?.id)throw new Error("The completed media job did not return an output asset.");
    await refresh();
    if(kind==="media.proxy"){
     const track=state.timeline?.tracks.find(item=>item.clips.some(clip=>clip.id===clipId)),clip=track?.clips.find(item=>item.id===clipId);
     if(!clip)throw new Error("The source clip is no longer in the selected timeline. The proxy remains in your asset library.");
     clip.metadata={...clip.metadata,proxyAssetId:output.id,proxyAssetName:output.name||"Editing proxy",proxyAssetSha256:output.sha256||"",proxyProfile:"timeline-preview-960p"};
     await persist();
     if(state.mode==="cloud"){
      const proxyAsset=state.assets.find(item=>item.id===output.id);
      if(!proxyAsset)throw new Error("The completed cloud proxy is not visible in the private asset library yet.");
      state.proxyPreviewUrl=await previewUrlForAsset(proxyAsset);
      state.message="Private cloud proxy generated, linked to this clip and verified for preview. Master renders still use the original source.";
     }else{
      const blob=await apiRequestBlob("/api/assets/"+encodeURIComponent(output.id)+"/file");
      if(state.proxyPreviewUrl)URL.revokeObjectURL(state.proxyPreviewUrl);
      state.proxyPreviewUrl=URL.createObjectURL(blob);
      state.message="Proxy generated, linked to this clip and loaded for preview. Master renders still use the original source.";
     }
    }else{
     if(state.mode==="cloud"){
      const thumbnailAsset=state.assets.find(item=>item.id===output.id);
      if(!thumbnailAsset)throw new Error("The completed private thumbnail is not visible in the asset library yet.");
      state.previewFrameUrl=await previewUrlForAsset(thumbnailAsset);
     }else{
      const blob=await apiRequestBlob("/api/assets/"+encodeURIComponent(output.id)+"/file");
      if(state.previewFrameUrl.startsWith("blob:"))URL.revokeObjectURL(state.previewFrameUrl);
      state.previewFrameUrl=URL.createObjectURL(blob);
     }
     state.message="Private source-frame thumbnail extracted and loaded into the clip preview.";
    }
    state.mediaJobId="";state.mediaJobType="";
   }else if(result.job.status==="failed"||result.job.status==="cancelled"){
    state.message=result.job.error?.message||("Media job "+result.job.status+".");state.mediaJobId="";state.mediaJobType="";
   }
  }catch(error){state.message=error instanceof Error?error.message:"Could not check media job.";}
  paint();return;
 }
 if(type==="preview-proxy"){
  const clip=state.timeline?.tracks.flatMap(track=>track.clips).find(item=>item.id===action.dataset.clip);
  const proxyId=typeof clip?.metadata?.proxyAssetId==="string"?clip.metadata.proxyAssetId:"";
  if(!proxyId){state.message="Generate a proxy before previewing this clip.";paint();return;}
  try{if(state.mode==="cloud"){const asset=state.assets.find(item=>item.id===proxyId);if(!asset)throw new Error("The private proxy asset is not available in this project.");state.proxyPreviewUrl=await previewUrlForAsset(asset);}else{const blob=await apiRequestBlob("/api/assets/"+encodeURIComponent(proxyId)+"/file");if(state.proxyPreviewUrl)URL.revokeObjectURL(state.proxyPreviewUrl);state.proxyPreviewUrl=URL.createObjectURL(blob);}state.mediaClipId=clip!.id;state.message="Proxy preview loaded. Original media remains the master-render source.";}catch(error){state.message=error instanceof Error?error.message:"Proxy preview could not be loaded."; }
  paint();return;
 }
 if(type==="generate-proxy"||type==="generate-frame-preview"){
  const timeline=state.timeline;
  if(state.mode==="cloud"){
   if(!timeline){state.message="Open a timeline before creating a proxy or frame preview.";paint();return;}
   const clipId=action.dataset.clip||"",clip=timeline.tracks.flatMap(track=>track.clips).find(item=>item.id===clipId),asset=clip?state.assets.find(item=>item.id===clip.assetId):null;
   if(!clip||!asset||!asset.mediaType.startsWith("video/")){state.message="Select a cloud video clip with an accessible source asset.";paint();return;}
   try{
    const frameInput=document.querySelector<HTMLInputElement>("#tl-preview-source-frame");
    const sourceFrame=Math.max(0,Math.min(100000000,Number(frameInput?.value??clip.sourceRange.start.value)||0));
    const seconds=Math.min(3600,sourceFrame/sourceRate(asset,"video"));
    const operation=type==="generate-proxy"?"proxy":"thumbnail";
    const queued=await apiRequest<{job:{id:string;status:string}}>("/api/cloud/assets/"+encodeURIComponent(asset.id)+"/media-jobs",{method:"POST",headers:{"content-type":"application/json","idempotency-key":crypto.randomUUID()},body:JSON.stringify(operation==="proxy"?{operation}:{operation,seconds})});
    state.mediaJobId=queued.job.id;state.mediaJobType=operation==="proxy"?"media.proxy":"media.thumbnail";state.mediaClipId=clipId;state.message=operation==="proxy"?"Private cloud editing proxy queued. Original source remains unchanged.":"Private cloud frame thumbnail queued.";
    window.dispatchEvent(new Event("ev:jobs-updated"));
   }catch(error){state.message=error instanceof Error?error.message:"Cloud preview job could not be queued.";}
   paint();return;
  }
  if(!timeline){state.message="Open a timeline before creating a proxy or frame preview.";paint();return;}
  const clipId=action.dataset.clip||"",clip=timeline.tracks.flatMap(track=>track.clips).find(item=>item.id===clipId),asset=clip?state.assets.find(item=>item.id===clip.assetId):null;
  if(!clip||!asset||!asset.mediaType.startsWith("video/")){state.message="Select a video clip with an accessible source asset.";paint();return;}
  try{
   const jobType=type==="generate-proxy"?"media.proxy":"media.thumbnail";
   const frameInput=document.querySelector<HTMLInputElement>("#tl-preview-source-frame");
   const sourceFrame=Math.max(0,Math.min(100000000,Number(frameInput?.value??clip.sourceRange.start.value)||0));
   const seconds=sourceFrame/sourceRate(asset,"video");
   const body=jobType==="media.proxy"?{jobType,sourceAssetId:asset.id,projectId:timeline.projectId||undefined,container:"mp4",videoCodec:"libx264",audioCodec:"aac",preset:"veryfast",proxyWidth:960,proxyCrf:28,proxyProfile:"timeline-preview-960p"}:{jobType,sourceAssetId:asset.id,projectId:timeline.projectId||undefined,seconds};
   const queued=await apiRequest<{job:{id:string;status:string}}>("/api/jobs",{method:"POST",headers:{"content-type":"application/json","idempotency-key":crypto.randomUUID()},body:JSON.stringify(body)});
   state.mediaJobId=queued.job.id;state.mediaJobType=jobType;state.mediaClipId=clipId;state.message=(jobType==="media.proxy"?"960p editing proxy":"Frame preview")+" queued. Use Check media job to attach or load the output.";
   window.dispatchEvent(new Event("ev:jobs-updated"));
  }catch(error){state.message=error instanceof Error?error.message:"Media job could not be queued.";}
  paint();return;
 }

 if(!state.timeline)return;
 const trackId=action.dataset.track||"",clipId=action.dataset.clip||"";
 if(type==="split"){
  recordUndo();const track=state.timeline.tracks.find(t=>t.id===trackId),clip=track?.clips.find(c=>c.id===clipId);if(!track||!clip){cancelPendingTimelineEdit();return;}
  const splitAt=Math.round(clip.timelineStart.value+clip.duration.value/2);
  state.timeline=splitClip(state.timeline,trackId,clipId,splitAt,crypto.randomUUID());commitUndo("Split clip");
 }else if(type==="trim"){recordUndo();state.timeline=trimClip(state.timeline,trackId,clipId,12,12);commitUndo("Trim clip");}
 else if(type==="move"){
  recordUndo();const from=state.timeline.tracks.findIndex(t=>t.id===trackId);const target=state.timeline.tracks[(from+1)%state.timeline.tracks.length];if(!target){cancelPendingTimelineEdit();return;}
  const clip=state.timeline.tracks[from].clips.find(c=>c.id===clipId);if(!clip){cancelPendingTimelineEdit();return;}
  const start=maxEnd()+12;state.timeline=moveClip(state.timeline,trackId,clipId,target.id,start);commitUndo("Move clip");
 }else if(type==="remove"){
  const track=state.timeline.tracks.find(item=>item.id===trackId),clip=track?.clips.find(item=>item.id===clipId);
  if(!track||!clip){state.message="The selected clip is no longer in this timeline.";paint();return;}
  if(!window.confirm("Delete “"+clip.name+"”? Other tracks and clip positions will stay unchanged. You can undo this edit."))return;
  try{recordUndo();state.timeline=removeClip(state.timeline,trackId,clipId);commitUndo("Delete clip");if(state.selectedClipId===clipId)state.selectedClipId="";}
  catch(error){cancelPendingTimelineEdit();state.message=error instanceof Error?error.message:"Clip deletion was rejected.";paint();return;}
 }else if(type==="move-track"){
  const direction=action.dataset.direction;
  if(direction!=="up"&&direction!=="down"){state.message="Choose a valid track direction.";paint();return;}
  try{recordUndo();state.timeline=moveTrack(state.timeline,trackId,direction);commitUndo("Move track");state.selectedTrack=trackId;}
  catch(error){cancelPendingTimelineEdit();state.message=error instanceof Error?error.message:"Track could not be reordered.";paint();return;}
 }else if(type==="remove-track"){
  const track=state.timeline.tracks.find(item=>item.id===trackId);
  if(!track){state.message="The selected track is no longer in this timeline.";paint();return;}
  if(!window.confirm("Remove track “"+track.name+"” and its clips from this timeline? Source assets remain in the asset library. You can undo this edit."))return;
  try{
   recordUndo();state.timeline=removeTrack(state.timeline,trackId);commitUndo("Remove track");
   if(state.selectedTrack===trackId||track.clips.some(clip=>clip.id===state.selectedClipId)){state.selectedTrack="";state.selectedClipId="";}
  }catch(error){cancelPendingTimelineEdit();state.message=error instanceof Error?error.message:"Track removal was rejected.";paint();return;}
 }else if(type==="export"){
  const content=JSON.stringify(toOpenTimelineIo(state.timeline),null,2);
  const blob=new Blob([content],{type:"application/json"}),url=URL.createObjectURL(blob),a=document.createElement("a");
  a.href=url;a.download=(state.timeline.name||"timeline").replace(/[^a-z0-9-_]/gi,"-")+".otio.json";a.click();URL.revokeObjectURL(url);return;
 }
 state.message="Saving timeline revision…";paint();
 try{await persist();if(type==="remove")state.message="Clip deleted. Other tracks and clip positions were left unchanged; Undo can restore it.";else if(type==="remove-track")state.message="Track removed from the timeline. Source assets remain in the asset library; Undo restores the track and clips.";else if(type==="move-track")state.message="Track order updated. Undo restores the previous lane order.";}catch(error){state.message=error instanceof Error?error.message:"Save failed.";state.status="offline";}paint();
}
document.addEventListener("submit",async event=>{
 const form=event.target as HTMLFormElement;
 if(form.id==="tl-video-finishing-form"){
  event.preventDefault();
  if(state.mode!=="cloud"||!state.timeline||!state.cloudProjectId){state.finishingPlanStatus="Select an authorized cloud project and saved timeline first.";paint();return;}
  const data=new FormData(form),assetId=String(data.get("assetId")||""),steps=data.getAll("steps").map(value=>String(value)),resolution=String(data.get("resolution")||""),targetFrameRate=Number(data.get("targetFrameRate")),maxEstimatedUsd=Number(data.get("maxEstimatedUsd"));
  const asset=state.assets.find(item=>item.id===assetId&&item.projectId===state.cloudProjectId&&item.mediaType.startsWith("video/"));
  if(!asset||steps.length<1||steps.length>3||!Number.isFinite(maxEstimatedUsd)||maxEstimatedUsd<0.01||maxEstimatedUsd>100000){state.finishingPlan=null;state.finishingPlanStatus="Choose a probed project video, at least one finishing operation and a valid maximum budget.";paint();return;}
  if(steps.includes("upscale")&&!["720p","1k","2k","4k"].includes(resolution)){state.finishingPlanStatus="Choose a supported upscale resolution.";paint();return;}
  const timelineId=state.timeline.id,revision=state.serverRevision,projectId=state.cloudProjectId;
  state.finishingPlan=null;state.finishingPlanTimelineId=timelineId;state.finishingPlanRevision=revision;state.finishingPlanStatus="Reading the authorized asset's saved FFprobe evidence and calculating stage-by-stage costs…";paint();
  try{
   const result=await apiRequest<{plan:VideoFinishingPlan}>("/api/cloud/assets/"+encodeURIComponent(assetId)+"/finishing-plan",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({projectId,steps,resolution:steps.includes("upscale")?resolution:undefined,targetFrameRate:steps.includes("frame_rate")?targetFrameRate:undefined,maxEstimatedUsd})});
   if(state.timeline?.id!==timelineId||state.serverRevision!==revision||state.cloudProjectId!==projectId){state.finishingPlanStatus="The project or timeline changed while planning. Refresh and calculate again.";state.finishingPlan=null;}
   else{state.finishingPlan=result.plan;state.finishingPlanTimelineId=timelineId;state.finishingPlanRevision=revision;state.finishingPlanStatus="Verified finishing estimate ready. Review source evidence, each stage and the total budget.";}
  }catch(error){state.finishingPlan=null;state.finishingPlanStatus=error instanceof Error?error.message:"Verified finishing planning failed.";}
  paint();return;
 }
 if(form.id==="tl-edit-session-form"){
  event.preventDefault();
  if(state.mode!=="cloud"||!state.timeline||!state.cloudProjectId){state.editSessionStatus="Select an authorized cloud project and saved timeline first.";paint();return;}
  const data=new FormData(form),clipIds=data.getAll("clipIds").map(value=>String(value)),startSeconds=Number(data.get("startSeconds")),endSeconds=Number(data.get("endSeconds")),tool=String(data.get("tool")||""),prompt=String(data.get("prompt")||"").trim(),resolution=String(data.get("resolution")||"720p"),maxEstimatedUsd=Number(data.get("maxEstimatedUsd"));
  const selected=state.timeline.tracks.filter(track=>track.kind==="video").flatMap(track=>track.clips).filter(clip=>clipIds.includes(clip.id));
  const durations=selected.map(clip=>{const duration=clip.sourceRange?.duration||clip.duration;return Number(duration?.value)/Number(duration?.rate||1);});
  if(selected.length!==clipIds.length||selected.length<1||selected.length>100||durations.some(value=>!Number.isFinite(value)||value<2)||!Number.isFinite(startSeconds)||!Number.isFinite(endSeconds)||startSeconds<0||endSeconds<=startSeconds||endSeconds-startSeconds<2||endSeconds-startSeconds>30||durations.some(value=>endSeconds>value)||!prompt||prompt.length>1000||!Number.isFinite(maxEstimatedUsd)||maxEstimatedUsd<0.01||maxEstimatedUsd>100000){
   state.editSessionStatus="Check the selected shots, available source durations, 2–30 second edit range, prompt and estimate budget.";state.editSessionPlan=null;paint();return;
  }
  const timelineId=state.timeline.id,revision=state.serverRevision,sourceDurationSeconds=Math.min(...durations);
  state.editSessionPlan=null;state.editSessionTimelineId=timelineId;state.editSessionRevision=revision;state.editSessionStatus="Comparing verified editing routes and provider estimates for "+selected.length+" shot(s)…";paint();
  try{
   const result=await apiRequest<VideoEditSessionPlan>("/api/video-edit-session-plan",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({sourceDurationSeconds,resolution,maxEstimatedUsd,edits:selected.map(clip=>({id:crypto.randomUUID(),shotId:clip.id,tool,startSeconds,endSeconds,prompt}))})});
   if(state.timeline?.id!==timelineId||state.serverRevision!==revision){state.editSessionStatus="The timeline changed while planning. Refresh the timeline and preview again.";state.editSessionPlan=null;}
   else{state.editSessionPlan=result;state.editSessionTimelineId=timelineId;state.editSessionRevision=revision;state.editSessionStatus="Editing plan ready for "+selected.length+" shot(s). Review every route and cost before any separate execution approval.";}
  }catch(error){state.editSessionPlan=null;state.editSessionStatus=error instanceof Error?error.message:"Editing session planning failed.";}
  paint();return;
 }
 if(form.id==="tl-revision-impact-form"){
  event.preventDefault();
  if(state.mode!=="cloud"||!state.timeline||!state.cloudProjectId){state.revisionImpactStatus="Select an authorized cloud project and saved timeline first.";paint();return;}
  const data=new FormData(form),clipId=String(data.get("clipId")||""),changeRequest=String(data.get("changeRequest")||"").trim(),operation=String(data.get("operation")||"local-edit") as RevisionOperation;
  const clip=state.timeline.tracks.find(track=>track.kind==="video"&&track.clips.some(item=>item.id===clipId))?.clips.find(item=>item.id===clipId);
  if(!clip||!changeRequest){state.revisionImpactStatus="Choose a video shot and describe the requested change.";paint();return;}
  if(!["local-edit","replace-shot","structural-replan"].includes(operation)){state.revisionImpactStatus="Choose a supported revision operation.";paint();return;}
  const timelineId=state.timeline.id,revision=state.serverRevision;
  state.revisionImpactGraph=null;state.revisionImpactTimelineId=timelineId;state.revisionImpactStatus="Tracing authorized project assets and downstream production dependencies…";paint();
  try{
   const result=await apiRequest<{graph:RevisionImpactGraph;timelineId:string;timelineRevision:number}>("/api/cloud/timelines/"+encodeURIComponent(timelineId)+"/revision-impact",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({expectedRevision:revision,requestId:crypto.randomUUID(),changeRequest,changedArtifactIds:["shot:"+clipId],operation})});
   if(result.timelineId!==timelineId||result.timelineRevision!==state.serverRevision){state.revisionImpactStatus="The timeline changed while this preview was running. Refresh and preview again.";state.revisionImpactGraph=null;}
   else{state.revisionImpactGraph=result.graph;state.revisionImpactTimelineId=timelineId;state.revisionImpactStatus="Impact preview ready for saved revision r"+result.timelineRevision+" · no timeline changes made.";}
  }catch(error){
   state.revisionImpactGraph=null;
   state.revisionImpactStatus=error instanceof Error?error.message:"Revision impact preview failed.";
  }
  paint();return;
 }
 if(form.id==="tl-create-template"){event.preventDefault();const data=new FormData(form);void createFromTemplate(String(data.get("templateId")||"")).catch(error=>{state.message=error instanceof Error?error.message:"Template sequence creation failed.";paint();});return;}
 if(form.dataset.tlAttachStoryboardShot){event.preventDefault();void attachStoryboardAssetToShot(form);return;}
 if(form.dataset.tlStoryboardShot){event.preventDefault();void updateStoryboardTimelineShot(form);return;}
 if(form.id==="tl-media-search"){event.preventDefault();const query=String(new FormData(form).get("query")||"").trim();state.mediaSearchQuery=query;if(state.mode==="cloud"&&!state.cloudProjectId){state.mediaSearchResults=[];state.mediaSearchStatus="Select an authorized cloud project before searching private media.";paint();return;}if(query.length<2){state.mediaSearchResults=[];state.mediaSearchStatus="Enter at least two characters to search.";paint();return;}state.mediaSearchResults=rankMediaAssets(state.assets,query,{projectId:state.mode==="cloud"?state.cloudProjectId:undefined,limit:20});state.mediaSearchStatus=state.mediaSearchResults.length+" matching accessible asset(s) · "+(state.mode==="cloud"?"selected cloud project":"current local library");paint();return;}
 if(form.id==="tl-creative-director"){event.preventDefault();const data=new FormData(form);state.creativeBrief={title:String(data.get("title")||""),brief:String(data.get("brief")||""),audience:String(data.get("audience")||""),channel:String(data.get("channel")||""),style:String(data.get("style")||""),targetDurationSeconds:Number(data.get("targetDurationSeconds")||60),aspectRatio:String(data.get("aspectRatio")||"9:16"),frameRate:Number(data.get("frameRate")||30)};const input={title:state.creativeBrief.title,brief:state.creativeBrief.brief,audience:state.creativeBrief.audience,channel:state.creativeBrief.channel,style:state.creativeBrief.style,duration:state.creativeBrief.targetDurationSeconds+" seconds"};if(!window.confirm("Send this brief to the configured text model? Remote model usage may incur charges. No media will be generated."))return;state.creativeStatus="Generating structured creative direction…";paint();void apiRequest<{plan:Record<string,unknown>;model:string;usage?:{totalTokens?:number}|null}>("/api/creative/director",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({projectId:state.mode==="cloud"?state.cloudProjectId||undefined:state.timeline?.projectId||undefined,input})}).then(result=>{state.creativePlan=result.plan;state.storyboard=null;state.creativeStatus="Direction validated · "+result.model+(result.usage?.totalTokens?" · "+result.usage.totalTokens+" tokens":"");state.storyboardStatus="Review the direction, then compile a storyboard.";paint();}).catch(error=>{state.creativeStatus=error instanceof Error?error.message:"Creative direction is unavailable.";paint();});return;}
 if(!state.timeline)return;
 if(form.id==="tl-review-create"){
  event.preventDefault();
  if(state.mode!=="cloud"||!state.timeline||!state.cloudProjectId){state.reviewMessage="Select a saved cloud project timeline first.";paint();return;}
   const data=new FormData(form),assetId=String(data.get("assetId")||""),asset=state.assets.find(item=>item.id===assetId),assetSha256=String(asset?.sha256||"").toLowerCase(),frameNumber=Number(data.get("frameNumber")),body=String(data.get("body")||"").trim(),decision=String(data.get("decision")||"comment");
   if(!asset||!/^[a-f0-9]{64}$/.test(assetSha256)||!Number.isSafeInteger(frameNumber)||frameNumber<0||frameNumber>100000000||!body||body.length>10000||!["comment","approve","request_changes"].includes(decision)){state.reviewMessage="Choose a project source asset with a verified SHA-256, a valid frame and a review note.";paint();return;}
   state.reviewMessage="Saving review against timeline revision "+state.serverRevision+" and source fingerprint "+assetSha256.slice(0,12)+"…";paint();
   void apiRequest<{review:CloudReview}>("/api/cloud/reviews",{method:"POST",headers:{"content-type":"application/json","idempotency-key":"review-"+crypto.randomUUID()},body:JSON.stringify({projectId:state.cloudProjectId,assetId,assetSha256,timelineId:state.timeline.id,timelineRevision:state.serverRevision,frameNumber,body,decision})}).then(async()=>{await loadCloudReviews();state.reviewMessage="Frame-accurate review saved and bound to the exact source media version.";form.reset();paint();}).catch(error=>{state.reviewMessage=error instanceof Error?error.message:"Review could not be saved.";paint();});
  return;
 }
 if(form.id==="tl-audio-mastering"){
  event.preventDefault();
  if(state.mode!=="cloud"){state.message="Audio mastering controls are available for cloud rendering only.";paint();return;}
  const data=new FormData(form);
  let mastering;
  try{mastering=normalizeAudioMasteringSettings({enabled:data.get("enabled")==="on",profile:data.get("profile"),integratedLoudness:data.get("integratedLoudness"),loudnessRange:data.get("loudnessRange"),truePeak:data.get("truePeak"),dualMono:data.get("dualMono")==="on"});}
  catch(error){state.message=error instanceof Error?error.message:"Mastering settings are invalid.";paint();return;}
  recordUndo();state.timeline.audioMastering=mastering;commitUndo("Change audio mastering");
  state.message="Saving cloud audio mastering settings…";
  void persist().then(()=>{state.message="Cloud audio mastering settings saved to this timeline revision.";paint();}).catch(error=>{state.message=error instanceof Error?error.message:"Mastering settings could not be saved.";paint();});
  return;
 }
 if(form.id==="tl-detect-scenes"){
  event.preventDefault();
  const data=new FormData(form),clipId=String(data.get("clipId")||"");
  const clip=state.timeline.tracks.flatMap(track=>track.kind==="video"?track.clips:[]).find(item=>item.id===clipId);
  const asset=clip?state.assets.find(item=>item.id===clip.assetId):null;
  if(!clip||!asset||!asset.mediaType.startsWith("video/")){state.message="Choose an accessible video clip on the current timeline.";paint();return;}
  void (async()=>{
   try{
    const queued=state.mode==="cloud"
     ?await apiRequest<{job:{id:string;status:string}}>("/api/cloud/assets/"+encodeURIComponent(asset.id)+"/media-jobs",{method:"POST",headers:{"content-type":"application/json","idempotency-key":crypto.randomUUID()},body:JSON.stringify({jobType:"media.probe"})})
     :await apiRequest<{job:{id:string;status:string}}>("/api/jobs",{method:"POST",headers:{"content-type":"application/json","idempotency-key":crypto.randomUUID()},body:JSON.stringify({jobType:"media.probe",sourceAssetId:asset.id,projectId:state.timeline?.projectId||undefined})});
    state.mediaJobId=queued.job.id;state.mediaJobType="media.probe";state.mediaClipId=clip.id;
    state.message="Scene analysis queued. Check media job when FFmpeg finishes; detected cuts will become editable review markers.";
    window.dispatchEvent(new Event("ev:jobs-updated"));
   }catch(error){state.message=error instanceof Error?error.message:"Scene analysis could not be queued.";}
   paint();
  })();
  return;
 }
 if(form.id==="tl-paper-edit"){
  event.preventDefault();
  const selectedCueIndices=Array.from(form.querySelectorAll<HTMLInputElement>("[data-tl-paper-cue]:checked")).map(input=>Number(input.dataset.tlPaperCue));
  const data=new FormData(form),clipId=String(data.get("clipId")||""),transcript=String(data.get("transcript")||"");
  const sourceTrack=state.timeline.tracks.find(track=>track.kind==="video"&&track.clips.some(clip=>clip.id===clipId));
  const sourceClip=sourceTrack?.clips.find(clip=>clip.id===clipId);
  const asset=sourceClip?state.assets.find(item=>item.id===sourceClip.assetId):null;
  if(!sourceTrack||!sourceClip||!asset||!asset.mediaType.startsWith("video/")){state.message="Choose an accessible source video clip.";paint();return;}
  try{
   const cues=parseTranscriptInput(transcript);
   const next=createTranscriptPaperEditTrack(state.timeline,{
    sourceTrackId:sourceTrack.id,sourceClipId:sourceClip.id,newTrackId:crypto.randomUUID(),
    clipIdPrefix:crypto.randomUUID(),startFrame:Math.ceil(maxEnd()),selectedCueIndices,cues
   });
   recordUndo();state.timeline=next;commitUndo("Build transcript paper edit");
   state.message="Paper Edit created from "+selectedCueIndices.length+" selected transcript cues on a new track. The original source clip is unchanged.";
   void persist().then(paint).catch(error=>{state.message=error instanceof Error?error.message:"Paper Edit save failed.";paint();});
  }catch(error){state.message=error instanceof Error?error.message:"Paper Edit could not be built.";paint();}
  return;
 }
 if(form.id==="tl-insert-workflow-caption"){
  event.preventDefault();
  const data=new FormData(form),assetId=String(data.get("assetId")||"");
  const asset=state.assets.find(item=>item.id===assetId);
  const durationSeconds=Number(asset?.metadata?.durationSeconds);
  if(!asset||asset.mediaType!=="text/vtt"||!asset.name.toLowerCase().endsWith(".vtt")||!Number.isFinite(durationSeconds)||durationSeconds<=0){
   state.message="Choose a generated WebVTT caption asset with verified duration metadata.";paint();return;
  }
  const startSeconds=Number(data.get("startSeconds"));
  try{
   const next=insertWorkflowCaptionAsset(state.timeline,{id:crypto.randomUUID(),assetId:asset.id,name:asset.name,mediaType:asset.mediaType,durationSeconds,startSeconds,newTrackId:crypto.randomUUID()});
   recordUndo();state.timeline=next;commitUndo("Insert workflow captions");
   state.message="Caption sidecar inserted as an editable timeline caption clip. Choose a style preset, preview, then render to burn captions into the master.";
   void persist().then(paint).catch(error=>{state.message=error instanceof Error?error.message:"Caption timeline save failed.";paint();});
  }catch(error){state.message=error instanceof Error?error.message:"Caption insertion failed.";paint();}
  return;
 }
 if(form.id==="tl-add-track"){
  event.preventDefault();const data=new FormData(form),name=String(data.get("name")||"").trim(),kind=String(data.get("kind")||"video") as TimelineTrack["kind"];
  if(!name)return;
  recordUndo();state.timeline=addTrack(state.timeline,{id:crypto.randomUUID(),name,kind,enabled:true,locked:false,clips:[]});commitUndo("Add track");
  void persist().then(paint).catch(error=>{state.message=error.message;paint();});
 }
 if(form.id==="tl-add-clip"){
  event.preventDefault();const data=new FormData(form),assetId=String(data.get("assetId")||""),trackId=String(data.get("trackId")||"");
  const start=Math.max(0,Number(data.get("start"))||0),sourceIn=Math.max(0,Number(data.get("sourceIn"))||0),duration=Math.max(1,Number(data.get("duration"))||1);
  const asset=state.assets.find(a=>a.id===assetId);if(!asset)return;
  const destination=state.timeline.tracks.find(t=>t.id===trackId);
  if(destination?.kind==="audio"&&!asset.mediaType.startsWith("audio/")){alert("Audio tracks require audio assets.");return;}
  if(destination?.kind==="video"&&!asset.mediaType.startsWith("video/")&&!asset.mediaType.startsWith("image/")){alert("Video tracks require image or video assets.");return;}
  if(destination?.kind==="overlay"&&!asset.mediaType.startsWith("image/")){alert("Overlay tracks currently require still-image assets.");return;}
  if(destination?.kind==="caption"&&(!["text/plain","text/vtt"].includes(asset.mediaType)||!["srt","vtt"].includes(asset.name.toLowerCase().split(".").pop()||""))){alert("Caption tracks require an SRT or VTT text file.");return;}
  recordUndo();const sourceFps=sourceRate(asset,destination?.kind||"video");
  const sourceDuration=duration/fps()*sourceFps;
  try{state.timeline=addClip(state.timeline,trackId,{id:crypto.randomUUID(),assetId,name:asset.name,sourceRange:{start:rational(sourceIn,sourceFps),duration:rational(sourceDuration,sourceFps)},timelineStart:rational(start,fps()),duration:rational(duration,fps()),enabled:true});}
  catch(error){cancelPendingTimelineEdit();alert(error instanceof Error?error.message:String(error));return;}
   commitUndo("Add clip");void persist().then(paint).catch(error=>{state.message=error.message;paint();});
 }
 if(form.id==="tl-clip-inspector"){
  event.preventDefault();const data=new FormData(form),trackId=form.dataset.track||"",clipId=form.dataset.clip||"";
  const track=state.timeline.tracks.find(item=>item.id===trackId),clip=track?.clips.find(item=>item.id===clipId);if(!track||!clip)return;
  const asset=state.assets.find(item=>item.id===clip.assetId);if(!asset)return;
  const speedEditable=(track.kind==="video"&&asset.mediaType.startsWith("video/"))||(track.kind==="audio"&&asset.mediaType.startsWith("audio/"));
  const speedInput=data.get("speed"),speed=speedInput===null?Number(clip.speed??1):Math.max(0.25,Math.min(4,Number(speedInput)||1));
  if(speed!==1&&!(track.kind==="audio"&&asset.mediaType.startsWith("audio/")||track.kind==="video"&&asset.mediaType.startsWith("video/"))){alert("Speed changes require a video or audio source asset.");return;}
  let speedCurve:SpeedKeyframe[]|undefined;
  if(track.kind==="video"||track.kind==="audio"){
   if(!speedEditable)speedCurve=clip.speedCurve;
   else{
    const pointTimes=data.getAll("speedPointTime").map(value=>Number(value)),pointSpeeds=data.getAll("speedPointSpeed").map(value=>Number(value));
    if(pointTimes.length!==pointSpeeds.length){alert("Each speed keyframe needs both a time and speed.");return;}
    speedCurve=pointTimes.length?pointTimes.map((timeSeconds,index)=>({timeSeconds,speed:pointSpeeds[index]})):undefined;
   }
   if(speedCurve&&(speedCurve.length<2||speedCurve.length>64||speedCurve[0]?.timeSeconds!==0||speedCurve.some((point,index)=>!point||!Number.isFinite(point.timeSeconds)||!Number.isFinite(point.speed)||point.speed<0.25||point.speed>4||point.timeSeconds<0||(index>0&&point.timeSeconds<=speedCurve![index-1].timeSeconds)))){
    alert("Speed curves require 2–64 ordered keyframes, starting at zero, with speeds from 0.25× to 4×.");return;
   }
  }
  const originalTimeline=structuredClone(state.timeline);recordUndo();
  const start=Math.max(0,Number(data.get("start"))||0),duration=Math.max(1,Number(data.get("duration"))||1),sourceIn=Math.max(0,Number(data.get("sourceIn"))||0),sourceFps=sourceRate(asset,track.kind);
  const sourceDurationSeconds=integrateSpeedCurve(speedCurve,duration/fps(),speed);
  clip.name=String(data.get("name")||clip.name).trim()||clip.name;
  clip.timelineStart=rational(start,fps());clip.duration=rational(duration,fps());clip.speed=speed;
  if(track.kind==="video"||track.kind==="audio")clip.speedCurve=speedCurve;
  if(track.kind==="video"&&data.get("motionInterpolation")==="optical-flow"&&!(speed<1||(speedCurve||[]).some(point=>point.speed<1))){state.timeline=originalTimeline;cancelPendingTimelineEdit();alert("Optical-flow interpolation requires at least one slow-motion section below 1×.");return;}
  clip.sourceRange={start:rational(sourceIn,sourceFps),duration:rational(sourceDurationSeconds*sourceFps,sourceFps)};
  if(track.kind==="video"){
   if(["dip-to-black","crossfade","wipeleft","wiperight","wipeup","wipedown","slideleft","slideright","slideup","slidedown"].includes(String(data.get("transitionType")))&&data.get("transitionType")!=="")clip.transitionToNext={type:data.get("transitionType") as "dip-to-black"|"crossfade"|"wipeleft"|"wiperight"|"wipeup"|"wipedown"|"slideleft"|"slideright"|"slideup"|"slidedown",fadeFrames:Math.max(1,Math.min(240,Math.floor(Number(data.get("transitionFadeFrames"))||12)))};
   else delete clip.transitionToNext;
  }
  if(track.kind==="audio"){
   if(data.get("transitionType")==="crossfade")clip.transitionToNext={type:"crossfade",fadeFrames:Math.max(1,Math.min(240,Math.floor(Number(data.get("transitionFadeFrames"))||12)))};
   else delete clip.transitionToNext;
  }
  if(track.kind==="video"){const metadata:Record<string,unknown>={...clip.metadata,x:Math.max(-16384,Math.min(16384,Number(data.get("x"))||0)),y:Math.max(-16384,Math.min(16384,Number(data.get("y"))||0)),width:Math.max(16,Math.min(16384,Number(data.get("width"))||state.timeline!.width)),height:Math.max(16,Math.min(16384,Number(data.get("height"))||state.timeline!.height)),opacity:Math.max(0,Math.min(1,Number(data.get("opacity")??1))),rotation:Math.max(-3600,Math.min(3600,Number(data.get("rotation"))||0)),motionPlaybackMode:(data.get("motionPlaybackMode")==="loop"||data.get("motionPlaybackMode")==="ping-pong"?data.get("motionPlaybackMode"):"none"),motionKeyframes:clip.metadata?.motionKeyframes,timelineEffects:{brightness:Math.max(-0.5,Math.min(0.5,Number(data.get("effectBrightness"))||0)),contrast:Math.max(0.5,Math.min(2,Number(data.get("effectContrast"))||1)),saturation:Math.max(0,Math.min(2,Number(data.get("effectSaturation"))||1)),denoise:Math.max(0,Math.min(10,Number(data.get("effectDenoise"))||0)),sharpen:Math.max(0,Math.min(1,Number(data.get("effectSharpen"))||0))}};if(data.get("motionInterpolation")==="optical-flow")metadata.motionInterpolation="optical-flow";else delete metadata.motionInterpolation;clip.metadata=metadata;}
  if(track.kind==="audio"){clip.gainDb=Math.max(-60,Math.min(24,Number(data.get("gainDb"))||0));clip.pan=Math.max(-1,Math.min(1,Number(data.get("pan"))||0));}
   if(track.kind==="video"||track.kind==="audio"){
    const clipDurationSeconds=duration/fps();
    const fadeInSeconds=Math.max(0,Math.min(clipDurationSeconds,Number(data.get("fadeInSeconds"))||0));
    const fadeOutSeconds=Math.max(0,Math.min(clipDurationSeconds,Number(data.get("fadeOutSeconds"))||0));
    clip.metadata={...clip.metadata,fadeInSeconds,fadeOutSeconds};
   }
  if(track.kind==="overlay")clip.metadata={...clip.metadata,x:Math.max(-16384,Math.min(16384,Number(data.get("x"))||0)),y:Math.max(-16384,Math.min(16384,Number(data.get("y"))||0)),width:Math.max(16,Math.min(16384,Number(data.get("width"))||16)),height:Math.max(16,Math.min(16384,Number(data.get("height"))||16)),opacity:Math.max(0,Math.min(1,Number(data.get("opacity")??1))),rotation:Math.max(-3600,Math.min(3600,Number(data.get("rotation"))||0)),motionPlaybackMode:(data.get("motionPlaybackMode")==="loop"||data.get("motionPlaybackMode")==="ping-pong"?data.get("motionPlaybackMode"):"none"),motionKeyframes:clip.metadata?.motionKeyframes};
  if(track.kind==="caption")clip.metadata={...clip.metadata,presetId:String(data.get("captionPreset")||"")||undefined,fontName:String(data.get("fontName")||"DejaVu Sans").slice(0,48),fontSize:Math.max(12,Math.min(96,Number(data.get("fontSize"))||32)),primaryColor:/^#[0-9a-f]{6}$/i.test(String(data.get("primaryColor")||""))?String(data.get("primaryColor")):"#FFFFFF",alignment:Math.max(1,Math.min(9,Number(data.get("alignment"))||2)),backgroundMode:data.get("backgroundMode")==="none"?"none":"box",backgroundColor:/^#[0-9a-f]{6}$/i.test(String(data.get("backgroundColor")||""))?String(data.get("backgroundColor")):"#000000",backgroundOpacity:Math.max(0,Math.min(1,Number(data.get("backgroundOpacity")??0.68))),outline:Math.max(0,Math.min(8,Number(data.get("outline")??2))),shadow:Math.max(0,Math.min(8,Number(data.get("shadow")??1))),marginV:Math.max(0,Math.min(240,Number(data.get("marginV"))||42))};
  const previousTrace=readCreativeTrace(clip),creativeTrace={storyBeat:String(data.get("storyBeat")||"").trim().slice(0,120),purpose:String(data.get("purpose")||"").trim().slice(0,500),audiencePromise:String(data.get("audiencePromise")||"").trim().slice(0,300),proofReference:String(data.get("proofReference")||"").trim().slice(0,300),decisionNote:String(data.get("decisionNote")||"").trim().slice(0,500)},nextTrace=Object.values(creativeTrace).some(Boolean)?creativeTrace:null;
  const decisionHistory=appendCreativeDecision(readCreativeDecisionHistory(clip),previousTrace,nextTrace,crypto.randomUUID(),new Date().toISOString());
  const nextMetadata:Record<string,unknown>={...clip.metadata,creativeTraceHistory:decisionHistory};
  if(nextTrace)nextMetadata.creativeTrace=nextTrace;else delete nextMetadata.creativeTrace;
  clip.metadata=nextMetadata;
  const timelineValidation=validateTimeline(state.timeline);
  if(!timelineValidation.valid){
   state.timeline=originalTimeline;cancelPendingTimelineEdit();
    alert(timelineValidation.issues[0].message);
   return;
  }
  commitUndo("Edit clip properties");state.message="Saving clip properties…";void persist().then(paint).catch(error=>{state.message=error.message;paint();});
 }
 if(form.id==="tl-add-marker"){
  event.preventDefault();const data=new FormData(form);recordUndo();
   state.timeline=addMarker(state.timeline,{id:crypto.randomUUID(),name:String(data.get("name")),start:rational(Math.max(0,Number(data.get("frame"))||0),fps()),color:"YELLOW"});commitUndo("Add marker");
  void persist().then(paint).catch(error=>{state.message=error.message;paint();});
 }
});
document.addEventListener("keydown",event=>{
 if(!(event.ctrlKey||event.metaKey)||event.altKey)return;
 const target=event.target as HTMLElement|null;
 if(target?.closest("input,textarea,select,[contenteditable='true'],[contenteditable='']"))return;
 const key=event.key.toLowerCase();
 if(key==="z"){
  event.preventDefault();
  void applyHistoryAction(event.shiftKey?"redo":"undo");
 }else if(key==="y"){
  event.preventDefault();
  void applyHistoryAction("redo");
 }
});
document.addEventListener("visibilitychange",()=>{if(document.visibilityState==="visible")void refreshCloudRenderJobs();});
window.addEventListener("beforeunload",()=>{if(cloudRenderPollingTimer)clearInterval(cloudRenderPollingTimer);cloudRenderPollingTimer=null;});
function filterPaperEditCueSelection(){
 const query=(document.getElementById("tl-paper-edit-search") as HTMLInputElement|null)?.value.trim().toLocaleLowerCase()||"";
 const speaker=(document.getElementById("tl-paper-edit-speaker") as HTMLSelectElement|null)?.value||"";
 const rows=Array.from(document.querySelectorAll<HTMLElement>("[data-tl-paper-cue-row]"));
 let visible=0;
 rows.forEach(row=>{
  const textMatch=!query||row.textContent?.toLocaleLowerCase().includes(query)===true;
  const speakerMatch=!speaker||row.dataset.tlPaperSpeaker===speaker;
  const match=textMatch&&speakerMatch;
  row.hidden=!match;
  if(match)visible++;
 });
 const status=document.getElementById("tl-paper-edit-selection-status");
 if(status){
  const boxes=Array.from(document.querySelectorAll<HTMLInputElement>("[data-tl-paper-cue]"));
  const selected=boxes.filter(box=>box.checked).length;
  status.textContent=boxes.length+" cues · "+selected+" selected · "+visible+" shown";
 }
}
function renderTranscriptPauseAnalysis(){
 const transcript=document.getElementById("tl-paper-edit-transcript") as HTMLTextAreaElement|null;
 const pausePanel=document.getElementById("tl-paper-edit-pauses");
 if(!transcript||!pausePanel||!transcript.value.trim())return;
 try{
  const cues=parseTranscriptInput(transcript.value);
  const input=document.getElementById("tl-paper-edit-pause-threshold") as HTMLInputElement|null;
  const threshold=Number(input?.value||0.75);
  if(!Number.isFinite(threshold)||threshold<0.1||threshold>30){
   pausePanel.textContent="Enter a pause threshold between 0.1 and 30 seconds.";
   return;
  }
  const pauses=analyzeTranscriptPauses(cues,threshold);
  pausePanel.innerHTML=pauses.length
   ?'<strong>'+pauses.length+' pauses of '+threshold.toFixed(1)+'s or longer detected</strong><small style="display:block">These gaps between transcript cues are omitted when selected dialogue is assembled into the contiguous Paper Edit track.</small><ul style="margin:6px 0 0;padding-left:20px">'+pauses.slice(0,8).map(pause=>'<li>'+pause.start.toFixed(2)+'–'+pause.end.toFixed(2)+'s · '+pause.duration.toFixed(2)+'s</li>').join("")+(pauses.length>8?'<li>+'+(pauses.length-8)+' more pauses</li>':'')+'</ul>'
   :'<strong>No long gaps detected</strong><small style="display:block">No gaps of '+threshold.toFixed(1)+'s or longer were found between transcript cues.</small>';
 }catch{pausePanel.textContent="Pause analysis unavailable until the transcript is valid.";}
}
function renderTranscriptTextFlags(cues:ReturnType<typeof parseTranscriptInput>){
 const panel=document.getElementById("tl-paper-edit-text-flags");
 if(!panel)return;
 const flags=analyzeTranscriptText(cues);
 if(!flags.length){panel.innerHTML="<strong>No obvious filler words or repeated words detected.</strong><small style=\"display:block\">This is a text-only review; read the surrounding dialogue before deciding to omit anything.</small>";return;}
 panel.innerHTML="<strong>"+flags.length+" text-review flags</strong><small style=\"display:block\">Potential fillers and adjacent repeated words. These are suggestions, not automatic audio cuts.</small><ul style=\"margin:6px 0 0;padding-left:20px\">"+flags.slice(0,30).map(flag=>"<li><button type=\"button\" class=\"secondary\" data-tl-paper-flag-cue=\""+flag.cueIndex+"\">Cue "+(flag.cueIndex+1)+": "+esc(flag.kind==="filler"?"Filler · "+flag.token:"Repeated · "+flag.token)+"</button>"+(flag.occurrences>1?" ×"+flag.occurrences:"")+"</li>").join("")+(flags.length>30?"<li>+"+(flags.length-30)+" more flags</li>":"")+"</ul>";
}
function renderPaperEditCueSelection(){
 const transcript=document.getElementById("tl-paper-edit-transcript") as HTMLTextAreaElement|null;
 const list=document.getElementById("tl-paper-edit-cues");
 const status=document.getElementById("tl-paper-edit-selection-status");
 if(!transcript||!list||!status)return;
 if(!transcript.value.trim()){list.innerHTML="";const pausePanel=document.getElementById("tl-paper-edit-pauses");if(pausePanel)pausePanel.textContent="Pause analysis appears after a transcript is loaded.";const flagsPanel=document.getElementById("tl-paper-edit-text-flags");if(flagsPanel)flagsPanel.textContent="Filler-word and repetition review appears after a transcript is loaded.";status.textContent="Import or paste a transcript to review individual cues.";return;}
 try{
  const cues=parseTranscriptInput(transcript.value);
  renderTranscriptPauseAnalysis();
  renderTranscriptTextFlags(cues);
  const speakerSelect=document.getElementById("tl-paper-edit-speaker") as HTMLSelectElement|null;
  if(speakerSelect){
   const selectedSpeaker=speakerSelect.value;
   const speakers=Array.from(new Set(cues.map(cue=>cue.speaker).filter((value):value is string=>Boolean(value)))).sort((a,b)=>a.localeCompare(b));
   speakerSelect.innerHTML='<option value="">All speakers</option>'+speakers.map(name=>'<option value="'+esc(name)+'">'+esc(name)+'</option>').join("");
   if(speakers.includes(selectedSpeaker))speakerSelect.value=selectedSpeaker;
  }
  list.innerHTML=cues.map(cue=>'<label data-tl-paper-cue-row data-tl-paper-speaker="'+esc(cue.speaker||"")+'" style="display:flex;gap:8px;align-items:flex-start;padding:6px 2px;border-bottom:1px solid var(--border)"><input type="checkbox" data-tl-paper-cue="'+cue.index+'" checked style="margin-top:3px"><span><strong>'+String(cue.index+1)+'</strong> · '+cue.start.toFixed(2)+'–'+cue.end.toFixed(2)+'s'+(cue.speaker?'<br><small>'+esc(cue.speaker)+'</small>':'')+'<br>'+esc(cue.text)+'</span></label>').join("");
  status.textContent=cues.length+" cues · "+cues.length+" selected";
  filterPaperEditCueSelection();
 }catch(error){
  list.innerHTML="";
  const pausePanel=document.getElementById("tl-paper-edit-pauses");if(pausePanel)pausePanel.textContent="Pause analysis unavailable until the transcript is valid.";const flagsPanel=document.getElementById("tl-paper-edit-text-flags");if(flagsPanel)flagsPanel.textContent="Text review unavailable until the transcript is valid.";
  status.textContent=error instanceof Error?error.message:"Transcript preview unavailable.";
 }
}
document.addEventListener("input",event=>{
 const target=event.target as HTMLInputElement;
 if(target.id==="tl-paper-edit-transcript"){renderPaperEditCueSelection();return;}
 if(target.id==="tl-paper-edit-search"){filterPaperEditCueSelection();return;}
 if(target.id==="tl-paper-edit-pause-threshold"){renderTranscriptPauseAnalysis();return;}
 if(target.id==="tl-paper-edit-speaker"){filterPaperEditCueSelection();return;}
 if(target.id==="tl-audio-master-volume"){
  state.audioMasterVolume=Math.max(0,Math.min(1,Number(target.value)||0));
  state.audioPreviewEngine?.setMasterVolume(state.audioMasterVolume);
 }
});
document.addEventListener("change",async event=>{
 const target=event.target as HTMLInputElement|HTMLSelectElement;
 if(target.id==="tl-paper-edit-speaker"){filterPaperEditCueSelection();return;}
 if(target instanceof HTMLInputElement&&target.hasAttribute("data-tl-paper-cue")){
  const form=target.closest<HTMLFormElement>("#tl-paper-edit");
  if(form)filterPaperEditCueSelection();
  return;
 }
 if(target.id==="tl-paper-edit-file"){
  const file=(target as HTMLInputElement).files?.[0];
  if(!file)return;
  const status=document.getElementById("tl-paper-edit-file-status");
  const transcript=document.getElementById("tl-paper-edit-transcript") as HTMLTextAreaElement|null;
  try{
   if(!/\.(?:srt|vtt)$/i.test(file.name))throw new Error("Choose a .srt SubRip or .vtt WebVTT file.");
   if(file.size>2*1024*1024)throw new Error("Transcript exceeds the 2 MiB limit.");
   const content=await file.text();
   const cues=parseTranscriptInput(content);
   if(!transcript)throw new Error("Transcript editor is unavailable. Reopen the Timeline Editor and try again.");
   transcript.value=content;
   renderPaperEditCueSelection();
   if(status)status.textContent="Loaded "+file.name+" · "+cues.length+" validated cues. Choose the moments to keep, then build the paper edit.";
  }catch(error){
   if(status)status.textContent=error instanceof Error?error.message:"SRT or WebVTT file could not be imported.";
   (target as HTMLInputElement).value="";
  }
  return;
 }
 if(target.id==="tl-caption-preset"){
  const form=target.closest<HTMLFormElement>("#tl-clip-inspector");
  if(form&&target.value){const preset=applyCaptionPreset(target.value);for(const [key,value] of Object.entries(preset)){const field=form.elements.namedItem(key) as HTMLInputElement|HTMLSelectElement|null;if(field)field.value=String(value);}}
  return;
 }
 const captionForm=target.closest<HTMLFormElement>("#tl-clip-inspector");
 if(captionForm&&target.name&&["fontName","fontSize","primaryColor","alignment","backgroundMode","backgroundColor","backgroundOpacity","outline","shadow","marginV"].includes(target.name)){const preset=captionForm.querySelector<HTMLSelectElement>("#tl-caption-preset");if(preset)preset.value="";}
 if(target.name==="profile"&&target.form?.id==="tl-audio-mastering"){
  const loudness=target.form.querySelector<HTMLInputElement>('input[name="integratedLoudness"]');
  if(loudness){loudness.disabled=target.value!=="custom";loudness.setAttribute("aria-disabled",String(loudness.disabled));}
 }
 if(target.id==="tl-mode"){resetTimelineHistory();releaseTimelinePreview();state.mode=target.value==="cloud"?"cloud":"local";state.timeline=null;state.selectedClipId="";state.revisionHistoryOpen=false;state.revisionHistory=[];state.historyComparison=null;state.historyCompareTimeline=null;void refresh().then(paint).catch(error=>{state.status="offline";state.message=error instanceof Error?error.message:"Workspace unavailable.";paint();});}
 if(target.id==="tl-cloud-project"){resetTimelineHistory();releaseTimelinePreview();state.cloudProjectId=target.value;state.timeline=null;state.selectedClipId="";state.revisionHistoryOpen=false;state.revisionHistory=[];state.historyComparison=null;state.historyCompareTimeline=null;void refresh().then(paint).catch(error=>{state.status="offline";state.message=error instanceof Error?error.message:"Cloud project unavailable.";paint();});}
 if(target.id==="tl-saved-sequence"&&target.value){
  const saved=state.mode==="cloud"?state.cloudTimelines.find(t=>t.id===target.value):state.timelines.find(t=>t.id===target.value);
  if(saved){resetTimelineHistory(saved.id);releaseTimelinePreview();state.revisionHistoryOpen=false;state.revisionHistory=[];state.historyComparison=null;state.historyCompareTimeline=null;if(state.mode==="cloud"){const cloud=saved as CloudSavedTimeline;state.timeline=cloud.timeline;state.serverRevision=cloud.revision;void loadVariantComparison().then(paint);}
   else void apiRequest<{timeline:SavedTimeline}>("/api/timelines/"+saved.id).then(result=>{state.timeline=result.timeline.document||null;state.serverRevision=result.timeline.revision;void loadVariantComparison().then(paint);}).catch(error=>{state.message=error.message;paint();});}
 }
});
document.addEventListener("change",event=>{
 const target=event.target as HTMLSelectElement;
 if(target.id==="tl-asset-select"){
  const asset=state.assets.find(a=>a.id===target.value);
  const probe=asset?.metadata?.probe as {format?:{duration?:string}}|undefined;
  const duration=asset?.mediaType==="text/vtt"?Number(asset.metadata?.durationSeconds):Number(probe?.format?.duration);
  const input=document.querySelector<HTMLInputElement>('#tl-add-clip input[name="duration"]');
  if(input&&Number.isFinite(duration))input.value=String(Math.max(1,Math.floor(duration*fps())));
 }
});
function isTimelinePreviewMediaEvent(event:Event){
 const target=event.target;
 return (target instanceof HTMLMediaElement||target instanceof HTMLImageElement)&&Boolean(target.closest("#timeline-playback"));
}
document.addEventListener("waiting",event=>{
 if(!isTimelinePreviewMediaEvent(event))return;
 state.previewDiagnostics.stalls++;updatePreviewDiagnostics();
},true);
document.addEventListener("error",event=>{
 if(!isTimelinePreviewMediaEvent(event))return;
 const media=event.target as HTMLMediaElement,assetId=media.dataset.previewAsset||"";
 state.previewDiagnostics.errors++;
 const failedAsset=state.assets.find(asset=>asset.id===assetId);
 if(failedAsset&&shouldRetryTimelinePreviewUrl(state.mode,assetId,state.previewRefreshAttemptedAssetIds)){
  state.previewRefreshAttemptedAssetIds.push(assetId);
  delete state.previewAssetUrls[assetId];delete state.previewAssetUrlExpiresAt[assetId];
  void previewUrlForAsset(failedAsset).then(()=>paint()).catch(()=>fallbackToOriginalPreview(media));
  updatePreviewDiagnostics();return;
 }
 fallbackToOriginalPreview(media);
 updatePreviewDiagnostics();
},true);
function fallbackToOriginalPreview(media:HTMLMediaElement){
 if(media.dataset.previewProxy!=="true"){state.message="The original source preview could not be loaded after one signed-URL refresh. Check private asset access and media availability.";paint();return;}
 const clipId=media.dataset.previewClip||"",clip=state.timeline?.tracks.flatMap(track=>track.clips).find(item=>item.id===clipId);
 const source=clip?state.assets.find(asset=>asset.id===clip.assetId):undefined;
 const proxy=clip&&source?selectTimelinePreviewAsset(clip,source,state.assets):undefined;
 if(!source||!proxy||!shouldFallbackToTimelineSourcePreview(media.dataset.previewProxy==="true",source.id,proxy.id,state.previewUnavailableAssetIds))return;
 state.previewUnavailableAssetIds.push(proxy.id);state.previewDiagnostics.proxyFallbacks++;
 void previewUrlForAsset(source).then(()=>{state.message="Editing proxy unavailable; playback has fallen back to the original private source.";paint();}).catch(()=>{state.message="Both the linked proxy and original source could not be loaded. Check private asset access.";paint();});
}
document.addEventListener("input",event=>{
 const target=event.target as HTMLInputElement;
 if(target.name?.startsWith("bezier")){const form=target.closest<HTMLFormElement>("#tl-clip-inspector"),svg=form?.querySelector<SVGSVGElement>(".motion-bezier-graph");if(form&&svg){const read=(name:string,fallback:number)=>Number((form.elements.namedItem(name) as HTMLInputElement|null)?.value??fallback);updateMotionBezierGraph(svg,{x1:read("bezierX1",0.25),y1:read("bezierY1",0.1),x2:read("bezierX2",0.25),y2:read("bezierY2",1)});}}
 if(target.id==="tl-preview-seek"&&state.timeline&&state.previewLoaded){
  stopTimelinePlayback();syncPreviewAtFrame(Number(target.value));
  const output=document.querySelector<HTMLElement>("#tl-preview-time");if(output)output.textContent=formatPlaybackTime(state.playheadFrame);
 }
});
type MotionBezierDrag={pointerId:number;svg:SVGSVGElement;form:HTMLFormElement;index:1|2};
let motionBezierDrag:MotionBezierDrag|null=null;
function updateMotionBezierGraph(svg:SVGSVGElement,curve:{x1:number;y1:number;x2:number;y2:number}){
 const px=(x:number)=>18+264*x,py=(y:number)=>50-20*y;
 const line1=svg.querySelector<SVGLineElement>('[data-motion-bezier-line="1"]'),line2=svg.querySelector<SVGLineElement>('[data-motion-bezier-line="2"]'),path=svg.querySelector<SVGPathElement>("[data-motion-bezier-path]"),h1=svg.querySelector<SVGCircleElement>('[data-tl-bezier-handle="1"]'),h2=svg.querySelector<SVGCircleElement>('[data-tl-bezier-handle="2"]');
 if(line1){line1.setAttribute("x2",px(curve.x1).toFixed(1));line1.setAttribute("y2",py(curve.y1).toFixed(1));}
 if(line2){line2.setAttribute("x1","282");line2.setAttribute("y1","10");line2.setAttribute("x2",px(curve.x2).toFixed(1));line2.setAttribute("y2",py(curve.y2).toFixed(1));}
 if(path)path.setAttribute("d","M18 90 C"+px(curve.x1).toFixed(1)+" "+py(curve.y1).toFixed(1)+" "+px(curve.x2).toFixed(1)+" "+py(curve.y2).toFixed(1)+" 282 10");
 if(h1){h1.setAttribute("cx",px(curve.x1).toFixed(1));h1.setAttribute("cy",py(curve.y1).toFixed(1));}
 if(h2){h2.setAttribute("cx",px(curve.x2).toFixed(1));h2.setAttribute("cy",py(curve.y2).toFixed(1));}
}
document.addEventListener("pointerdown",event=>{
 const target=event.target as Element|null,handle=target?.closest<SVGCircleElement>("[data-tl-bezier-handle]"),svg=handle?.closest<SVGSVGElement>(".motion-bezier-graph"),form=svg?.closest<HTMLFormElement>("#tl-clip-inspector");
 if(!handle||!svg||!form)return;
 const index=Number(handle.dataset.tlBezierHandle);if(index!==1&&index!==2)return;
 motionBezierDrag={pointerId:event.pointerId,svg,form,index};svg.setPointerCapture(event.pointerId);event.preventDefault();
});
window.addEventListener("pointermove",event=>{
 const drag=motionBezierDrag;if(!drag||event.pointerId!==drag.pointerId)return;
 const rect=drag.svg.getBoundingClientRect();if(!rect.width||!rect.height)return;
 const x=Math.max(0,Math.min(1,((event.clientX-rect.left)/rect.width*300-18)/264)),y=Math.max(-2,Math.min(2,(50-(event.clientY-rect.top)/rect.height*110)/20));
 const read=(name:string,fallback:number)=>Number((drag.form.elements.namedItem(name) as HTMLInputElement|null)?.value??fallback);
 let x1=read("bezierX1",0.25),y1=read("bezierY1",0.1),x2=read("bezierX2",0.25),y2=read("bezierY2",1);
 if(drag.index===1){x1=Math.min(x,x2);y1=y;}else{x2=Math.max(x,x1);y2=y;}
 const values={bezierX1:x1,bezierY1:y1,bezierX2:x2,bezierY2:y2};
 for(const [name,value] of Object.entries(values)){const input=drag.form.elements.namedItem(name) as HTMLInputElement|null;if(input)input.value=value.toFixed(2);}
 updateMotionBezierGraph(drag.svg,{x1,y1,x2,y2});event.preventDefault();
});
const finishMotionBezierDrag=(event:PointerEvent)=>{if(motionBezierDrag&&event.pointerId===motionBezierDrag.pointerId)motionBezierDrag=null;};
window.addEventListener("pointerup",finishMotionBezierDrag);
window.addEventListener("pointercancel",finishMotionBezierDrag);
document.addEventListener("keydown",event=>{
 const key=event as KeyboardEvent,handle=(key.target as Element|null)?.closest<SVGCircleElement>("[data-tl-bezier-handle]"),svg=handle?.closest<SVGSVGElement>(".motion-bezier-graph"),form=svg?.closest<HTMLFormElement>("#tl-clip-inspector");
 if(!handle||!svg||!form||!["ArrowUp","ArrowDown","ArrowLeft","ArrowRight"].includes(key.key))return;
 const index=Number(handle.dataset.tlBezierHandle);if(index!==1&&index!==2)return;
 const read=(name:string,fallback:number)=>Number((form.elements.namedItem(name) as HTMLInputElement|null)?.value??fallback);
 let x1=read("bezierX1",0.25),y1=read("bezierY1",0.1),x2=read("bezierX2",0.25),y2=read("bezierY2",1);
 const delta=key.shiftKey?0.05:0.01;
 if(index===1){if(key.key==="ArrowLeft")x1=Math.max(0,x1-delta);if(key.key==="ArrowRight")x1=Math.min(x2,x1+delta);if(key.key==="ArrowUp")y1=Math.min(2,y1+delta);if(key.key==="ArrowDown")y1=Math.max(-2,y1-delta);}
 else{if(key.key==="ArrowLeft")x2=Math.max(x1,x2-delta);if(key.key==="ArrowRight")x2=Math.min(1,x2+delta);if(key.key==="ArrowUp")y2=Math.min(2,y2+delta);if(key.key==="ArrowDown")y2=Math.max(-2,y2-delta);}
 for(const [name,value] of Object.entries({bezierX1:x1,bezierY1:y1,bezierX2:x2,bezierY2:y2})){const input=form.elements.namedItem(name) as HTMLInputElement|null;if(input)input.value=value.toFixed(2);}
 updateMotionBezierGraph(svg,{x1,y1,x2,y2});key.preventDefault();
});
type SpeedCurveDrag={pointerId:number;svg:SVGSVGElement;trackId:string;clipId:string;index:number;duration:number;curve:SpeedKeyframe[];changed:boolean};
let speedCurveDrag:SpeedCurveDrag|null=null;
document.addEventListener("pointerdown",event=>{
 const target=event.target as Element|null,handle=target?.closest<SVGCircleElement>("[data-speed-curve-point]"),svg=handle?.closest<SVGSVGElement>("[data-speed-curve-graph]"),form=svg?.closest<HTMLFormElement>("#tl-clip-inspector");
 if(!handle||!svg||!form||!state.timeline)return;
 const track=state.timeline.tracks.find(item=>item.id===form.dataset.track),clip=track?.clips.find(item=>item.id===form.dataset.clip),index=Number(handle.dataset.speedCurvePoint);
 if(track?.kind!=="video"||!clip||!Number.isSafeInteger(index))return;
 const duration=clip.duration.value/clip.duration.rate,fallback=Number(clip.speed??1),curve=clip.speedCurve?.map(point=>({...point}))||[{timeSeconds:0,speed:fallback},{timeSeconds:duration,speed:fallback}];
 if(index<0||index>=curve.length)return;
 speedCurveDrag={pointerId:event.pointerId,svg,trackId:track.id,clipId:clip.id,index,duration,curve,changed:false};svg.setPointerCapture(event.pointerId);event.preventDefault();
});
window.addEventListener("pointermove",event=>{
 const drag=speedCurveDrag;if(!drag||event.pointerId!==drag.pointerId)return;const rect=drag.svg.getBoundingClientRect();if(!rect.width||!rect.height)return;
 const px=Math.max(12,Math.min(288,12+(event.clientX-rect.left)/rect.width*276)),py=Math.max(8,Math.min(68,8+(event.clientY-rect.top)/rect.height*60)),previous=drag.curve[drag.index];if(!previous)return;
 const time=(px-12)/276*drag.duration,speed=0.25+(68-py)/60*3.75,next=moveSpeedKeyframe(drag.curve,drag.index,time,speed,drag.duration),moved=next[drag.index];
 drag.curve=next;drag.changed=drag.changed||Math.abs(previous.timeSeconds-moved.timeSeconds)>0.00005||Math.abs(previous.speed-moved.speed)>0.005;
 const x=(value:number)=>12+Math.max(0,Math.min(1,value/Math.max(drag.duration,0.000001)))*276,y=(value:number)=>68-(Math.max(0.25,Math.min(4,value))-0.25)/3.75*60,line=drag.svg.querySelector<SVGPolylineElement>("[data-speed-curve-line]");
 if(line)line.setAttribute("points",drag.curve.map(point=>x(point.timeSeconds).toFixed(1)+","+y(point.speed).toFixed(1)).join(" "));
 drag.curve.forEach((point,index)=>{const circle=drag.svg.querySelector<SVGCircleElement>('[data-speed-curve-point="'+index+'"]');if(circle){circle.setAttribute("cx",x(point.timeSeconds).toFixed(1));circle.setAttribute("cy",y(point.speed).toFixed(1));circle.setAttribute("aria-valuenow",point.speed.toFixed(2));}});event.preventDefault();
});
const finishSpeedCurveDrag=(event:PointerEvent,commit:boolean)=>{
 const drag=speedCurveDrag;if(!drag||event.pointerId!==drag.pointerId)return;speedCurveDrag=null;
 if(commit&&drag.changed&&state.timeline){const track=state.timeline.tracks.find(item=>item.id===drag.trackId),clip=track?.clips.find(item=>item.id===drag.clipId);if(track&&clip)applySpeedCurveEdit(track,clip,drag.curve);}else if(!commit)paint();
};
window.addEventListener("pointerup",event=>finishSpeedCurveDrag(event,true));
window.addEventListener("pointercancel",event=>finishSpeedCurveDrag(event,false));
document.addEventListener("keydown",event=>{
 const keyEvent=event as KeyboardEvent;if(!["ArrowUp","ArrowDown","ArrowLeft","ArrowRight"].includes(keyEvent.key))return;
 const target=keyEvent.target as Element|null,handle=target?.closest<SVGCircleElement>("[data-speed-curve-point]"),svg=handle?.closest<SVGSVGElement>("[data-speed-curve-graph]"),form=svg?.closest<HTMLFormElement>("#tl-clip-inspector");
 if(!handle||!svg||!form||!state.timeline)return;
 const track=state.timeline.tracks.find(item=>item.id===form.dataset.track),clip=track?.clips.find(item=>item.id===form.dataset.clip),index=Number(handle.dataset.speedCurvePoint);if(track?.kind!=="video"||!clip||!Number.isSafeInteger(index))return;
 const duration=clip.duration.value/clip.duration.rate,fallback=Number(clip.speed??1),curve=clip.speedCurve?.map(point=>({...point}))||[{timeSeconds:0,speed:fallback},{timeSeconds:duration,speed:fallback}],point=curve[index];if(!point)return;
 const nextTime=point.timeSeconds+(keyEvent.key==="ArrowRight"?1/fps():keyEvent.key==="ArrowLeft"?-1/fps():0),nextSpeed=point.speed+(keyEvent.key==="ArrowUp"?0.05:keyEvent.key==="ArrowDown"?-0.05:0);
 const moved=moveSpeedKeyframe(curve,index,nextTime,nextSpeed,duration);keyEvent.preventDefault();applySpeedCurveEdit(track,clip,moved);
});
document.addEventListener("click",event=>{
 const flaggedCue=(event.target as HTMLElement).closest<HTMLElement>("[data-tl-paper-flag-cue]");
 if(flaggedCue){
  const cueIndex=flaggedCue.dataset.tlPaperFlagCue;
  const row=Array.from(document.querySelectorAll<HTMLElement>("[data-tl-paper-cue-row]")).find(item=>item.querySelector<HTMLInputElement>("[data-tl-paper-cue]")?.dataset.tlPaperCue===cueIndex);
  if(row){
   row.hidden=false;
   const checkbox=row.querySelector<HTMLInputElement>("[data-tl-paper-cue]");
   if(checkbox){checkbox.checked=true;checkbox.focus();}
   row.scrollIntoView({behavior:"smooth",block:"center"});
   const status=document.getElementById("tl-paper-edit-selection-status");
   if(status)status.textContent="Cue "+(Number(cueIndex)+1)+" selected for review. Confirm whether to keep or omit the complete cue.";
  }
  return;
 }
 const highlightAction=(event.target as HTMLElement).closest<HTMLElement>("[data-tl-paper-highlights]");
 if(highlightAction){
  const form=highlightAction.closest<HTMLFormElement>("#tl-paper-edit");
  const transcript=form?.querySelector<HTMLTextAreaElement>("#tl-paper-edit-transcript");
  const panel=form?.querySelector<HTMLElement>("#tl-paper-edit-highlights");
  if(!form||!transcript||!panel)return;
  try{
   const cues=parseTranscriptInput(transcript.value);
   const clipId=String(new FormData(form).get("clipId")||"");
   const sourceTrack=state.timeline?.tracks.find(track=>track.kind==="video"&&track.clips.some(clip=>clip.id===clipId));
   const sourceClip=sourceTrack?.clips.find(clip=>clip.id===clipId);
   const fpsValue=state.timeline?state.timeline.frameRate.numerator/state.timeline.frameRate.denominator:0;
   const sourceStart=sourceClip?sourceClip.sourceRange.start.value/sourceClip.sourceRange.start.rate:0;
   const timelineStart=sourceClip?sourceClip.timelineStart.value/sourceClip.timelineStart.rate:0;
   const speed=Number(sourceClip?.speed??1);
   const sceneChangeSeconds=state.timeline&&sourceClip&&fpsValue>0
    ?state.timeline.markers.filter(marker=>marker.name.startsWith("Scene cut ")&&marker.name.endsWith(" · "+sourceClip.name)).map(marker=>sourceStart+(marker.start.value/marker.start.rate-timelineStart)*speed).filter(value=>value>=sourceStart&&value<=sourceStart+sourceClip.sourceRange.duration.value/sourceClip.sourceRange.duration.rate)
    :[];
   const sourceAsset=sourceClip?state.assets.find(asset=>asset.id===sourceClip.assetId):undefined;
   const signalAnalysis=sourceAsset?.metadata?.signalAnalysis as {audioEnergySamples?:Array<{timeSeconds:number;rmsDbfs:number;peakDbfs?:number}>}|undefined;
   const audioEnergySamples=Array.isArray(signalAnalysis?.audioEnergySamples)?signalAnalysis.audioEnergySamples:[];
   const targetDurationSeconds=Number(form.querySelector<HTMLSelectElement>("#tl-paper-edit-target-duration")?.value||30);
   const candidates=suggestShortFormHighlights(cues,{targetDurationSeconds,maxCandidates:5,sceneChangeSeconds,audioEnergySamples});
   if(!candidates.length){panel.textContent="No suitable candidate windows were found. Try a longer transcript or adjust the transcript timestamps.";return;}
   panel.innerHTML='<strong>'+candidates.length+' ranked editorial suggestions</strong><div style="display:grid;gap:8px;margin-top:8px">'+candidates.map((candidate,index)=>
    '<article style="padding:8px;border:1px solid var(--border);border-radius:8px"><div><strong>Option '+(index+1)+' · '+candidate.score+'/100 editorial fit</strong><small> · '+candidate.durationSeconds.toFixed(1)+'s · source '+candidate.sourceStartSeconds.toFixed(1)+'–'+candidate.sourceEndSeconds.toFixed(1)+'s</small></div><p>'+esc(candidate.excerpt)+'</p>'+(candidate.audioEnergy?'<small>Measured audio · RMS '+candidate.audioEnergy.meanRmsDbfs+' dBFS · '+(candidate.audioEnergy.relativeToMedianDb>=0?'+':'')+candidate.audioEnergy.relativeToMedianDb+' dB vs source median · '+candidate.audioEnergy.sampleCount+' samples</small><br>':'')+'<small>'+candidate.reasons.map(esc).join(' · ')+'</small><div style="margin-top:6px"><button type="button" class="secondary" data-tl-paper-highlight-cues="'+candidate.cueIndices.join(',')+'">Select these '+candidate.cueIndices.length+' cues</button></div></article>'
   ).join('')+'</div><small style="display:block;margin-top:8px">Suggestions use transcript wording, cue timing, filler/repetition flags, detected scene markers and measured one-second RMS audio energy when available. Audio energy is a waveform measurement, not an engagement or virality prediction. '+(audioEnergySamples.length?audioEnergySamples.length+" measured audio samples were loaded.":"No measured audio-energy samples found; probe this source media to enable signal evidence.")+' Selecting a suggestion only checks cues; review them before building the new edit track.</small>';
  }catch(error){panel.textContent=error instanceof Error?error.message:"Short-form suggestions could not be generated.";}
  return;
 }
 const selectedHighlight=(event.target as HTMLElement).closest<HTMLElement>("[data-tl-paper-highlight-cues]");
 if(selectedHighlight){
  const form=selectedHighlight.closest<HTMLFormElement>("#tl-paper-edit");
  const indices=new Set((selectedHighlight.dataset.tlPaperHighlightCues||"").split(",").map(Number).filter(Number.isSafeInteger));
  if(form){
   const boxes=Array.from(form.querySelectorAll<HTMLInputElement>("[data-tl-paper-cue]"));
   boxes.forEach(box=>box.checked=indices.has(Number(box.dataset.tlPaperCue)));
   const status=form.querySelector<HTMLElement>("#tl-paper-edit-selection-status");
   if(status)status.textContent=boxes.length+" cues · "+indices.size+" selected from short-form suggestion · review before building";
   filterPaperEditCueSelection();
  }
  return;
 }
 const paperAction=(event.target as HTMLElement).closest<HTMLElement>("[data-tl-paper-select-all],[data-tl-paper-select-none]");
 if(paperAction){
  const form=paperAction.closest<HTMLFormElement>("#tl-paper-edit");
  if(form){
   const checked=paperAction.hasAttribute("data-tl-paper-select-all");
   const boxes=Array.from(form.querySelectorAll<HTMLInputElement>("[data-tl-paper-cue]"));
   boxes.forEach(box=>box.checked=checked);
   const status=form.querySelector<HTMLElement>("#tl-paper-edit-selection-status");
   if(status)status.textContent=boxes.length+" cues · "+boxes.filter(box=>box.checked).length+" selected";
  }
  return;
 }
 const loadJob=(event.target as HTMLElement).closest<HTMLElement>("[data-tl-load-job]");
 if(loadJob){const job=state.cloudRenderJobs.find(item=>item.id===loadJob.dataset.tlLoadJob);if(job){state.cloudRenderJobId=job.id;state.cloudRenderJobStatus=job.status;const outputAsset=job.output?.outputAsset;if(job.status==="succeeded"&&outputAsset?.id){state.cloudRenderOutputAssetId=outputAsset.id;state.cloudRenderOutputName=outputAsset.name||"Verified cloud master";state.cloudRenderOutputUrl="";state.message="Selected verified render from revision "+Number(job.input?.timelineRevision||0)+".";}else{state.cloudRenderOutputAssetId="";state.cloudRenderOutputName="";state.cloudRenderOutputUrl="";state.message="Selected render job · "+job.status+(job.error?.message?": "+job.error.message:"");}paint();}return;}
 
 const cancelRender=(event.target as HTMLElement).closest<HTMLElement>("[data-tl-cancel-job]");
 if(cancelRender){
  const id=cancelRender.dataset.tlCancelJob||"";cancelRender.setAttribute("disabled","true");
  void apiRequest<{job:{status:string};cancellationRequested:boolean}>("/api/cloud/jobs/"+encodeURIComponent(id)+"/cancel",{method:"POST"})
   .then(async result=>{state.message=result.cancellationRequested?(result.job?.status==="queued"?"Cancellation queued. The render worker will cancel the job before rendering.":"Cancellation requested. The active render worker will stop at its next cancellation check."):"Cloud render cancelled.";await refreshCloudRenderJobs(true);paint();})
   .catch(error=>{cancelRender.removeAttribute("disabled");state.message=error instanceof Error?error.message:"Cloud render cancellation could not be recorded.";paint();});
  return;
 }
 const create=(event.target as HTMLElement).closest<HTMLElement>("[data-tl-create-cloud]");if(create){void createCloudTimeline().catch(error=>{state.message=error instanceof Error?error.message:"Cloud timeline creation failed.";paint();});return;}
 const target=event.target as HTMLElement;
 const speedAdd=target.closest<HTMLElement>("[data-tl-speed-add]");
 if(speedAdd&&state.timeline){
  const track=state.timeline.tracks.find(item=>item.clips.some(clip=>clip.id===speedAdd.dataset.clip)),clip=track?.clips.find(item=>item.id===speedAdd.dataset.clip);
  if(track?.kind==="video"&&clip){
   const duration=clip.duration.value/clip.duration.rate,localTime=Math.max(0,Math.min(duration,state.playheadFrame/fps()-clip.timelineStart.value/clip.timelineStart.rate)),fallback=Number(clip.speed??1);
   const curve=clip.speedCurve?.map(point=>({...point}))||[{timeSeconds:0,speed:fallback},{timeSeconds:duration,speed:fallback}];
   const existing=curve.findIndex(point=>Math.abs(point.timeSeconds-localTime)<0.0005);
   if(existing>=0)curve[existing]={timeSeconds:curve[existing].timeSeconds,speed:evaluateSpeedCurve(curve,localTime,fallback)};
   else curve.push({timeSeconds:Number(localTime.toFixed(4)),speed:evaluateSpeedCurve(curve,localTime,fallback)});
   curve.sort((a,b)=>a.timeSeconds-b.timeSeconds);
   applySpeedCurveEdit(track,clip,curve);
  }
  return;
 }
 const speedRemove=target.closest<HTMLElement>("[data-tl-speed-remove]");
 if(speedRemove&&state.timeline){
  const form=document.querySelector<HTMLFormElement>("#tl-clip-inspector"),trackId=form?.dataset.track||"",clipId=form?.dataset.clip||"",track=state.timeline.tracks.find(item=>item.id===trackId),clip=track?.clips.find(item=>item.id===clipId),index=Number(speedRemove.dataset.tlSpeedRemove);
  if(track?.kind==="video"&&clip?.speedCurve&&clip.speedCurve.length>2&&Number.isSafeInteger(index)&&index>=0&&index<clip.speedCurve.length){
   const curve=clip.speedCurve.filter((_,pointIndex)=>pointIndex!==index);
   applySpeedCurveEdit(track,clip,curve);
  }
  return;
 }
 const generateDucking=target.closest<HTMLElement>("[data-tl-generate-ducking]");
 if(generateDucking&&state.timeline){
  const form=document.querySelector<HTMLFormElement>("#tl-clip-inspector"),track=state.timeline.tracks.find(item=>item.id===form?.dataset.track),clip=track?.clips.find(item=>item.id===form?.dataset.clip);
  if(track?.kind==="audio"&&clip&&form){
   const data=new FormData(form),voiceTrack=state.timeline.tracks.find(item=>item.id===String(data.get("duckingVoiceTrackId")||"")&&item.kind==="audio"&&item.enabled);
   if(!voiceTrack){state.message="Choose a dialogue audio track before generating ducking.";paint();return;}
   const intervals=voiceTrack.clips.filter(item=>item.enabled).map(item=>({startSeconds:item.timelineStart.value/item.timelineStart.rate,endSeconds:item.timelineStart.value/item.timelineStart.rate+item.duration.value/item.duration.rate}));
   const previous=structuredClone(state.timeline),previousHistory=state.timelineHistory;
   try{
    const next=createAudioDuckingAutomation(clip.audioAutomation,clip.timelineStart.value/clip.timelineStart.rate,clip.duration.value/clip.duration.rate,intervals,Number(clip.gainDb??0),{
     attenuationDb:Number(data.get("duckingAttenuationDb")??12),attackSeconds:Number(data.get("duckingAttackSeconds")??0.12),releaseSeconds:Number(data.get("duckingReleaseSeconds")??0.3)
    });
    recordUndo();clip.audioAutomation=next;commitUndo("Generate dialogue-aware music ducking");
    state.message="Generated "+next.filter(point=>point.gainDb!==undefined).length+" editable ducking gain keyframes. Saving…";paint();
    void persist().then(()=>{state.message="Music ducking saved. Adjust individual gain keyframes or undo the complete operation.";paint();}).catch(error=>{
     state.timeline=previous;state.timelineHistory=previousHistory;cancelPendingTimelineEdit();
     state.message=error instanceof Error?error.message:"Audio ducking could not be saved.";paint();
    });
   }catch(error){
    state.timeline=previous;state.timelineHistory=previousHistory;cancelPendingTimelineEdit();
    state.message=error instanceof Error?error.message:"Audio ducking could not be generated.";
   }
   paint();
  }
  return;
 }
 const motionCopy=target.closest<HTMLElement>("[data-tl-motion-copy]");
 if(motionCopy&&state.timeline){
  const form=document.querySelector<HTMLFormElement>("#tl-clip-inspector"),track=state.timeline.tracks.find(item=>item.id===form?.dataset.track),clip=track?.clips.find(item=>item.id===form?.dataset.clip);
  if(track&&clip)copyMotionAnimation(track,clip);
  return;
 }
 const motionPaste=target.closest<HTMLElement>("[data-tl-motion-paste]");
 if(motionPaste&&state.timeline){
  const form=document.querySelector<HTMLFormElement>("#tl-clip-inspector"),track=state.timeline.tracks.find(item=>item.id===form?.dataset.track),clip=track?.clips.find(item=>item.id===form?.dataset.clip);
  if(track&&clip)void pasteMotionAnimation(track,clip);
  return;
 }
 const motionPreset=target.closest<HTMLElement>("[data-tl-motion-preset]");
 if(motionPreset&&state.timeline){
  const form=document.querySelector<HTMLFormElement>("#tl-clip-inspector"),track=state.timeline.tracks.find(item=>item.id===form?.dataset.track),clip=track?.clips.find(item=>item.id===form?.dataset.clip);
  if(track&&clip)void applyMotionPreset(track,clip,motionPreset.dataset.tlMotionPreset||"");
  return;
 }
 const motionSelect=target.closest<HTMLElement>("[data-tl-motion-select]");
 if(motionSelect&&state.timeline){
  const form=document.querySelector<HTMLFormElement>("#tl-clip-inspector"),track=state.timeline.tracks.find(item=>item.id===form?.dataset.track),clip=track?.clips.find(item=>item.id===form?.dataset.clip),index=Number(motionSelect.dataset.tlMotionSelect),keys=clip?.metadata?.motionKeyframes as MotionKeyframe[]|undefined,point=keys?.[index];
  if((track?.kind==="overlay"||track?.kind==="video")&&clip&&point&&form){
   for(const [name,value] of Object.entries({x:point.x,y:point.y,width:point.width,height:point.height,opacity:point.opacity,rotation:point.rotation}))if(value!==undefined){const field=form.elements.namedItem(name) as HTMLInputElement|null;if(field)field.value=String(value);}
   const easing=form.elements.namedItem(track.kind==="video"?"transformInterpolation":"motionInterpolation") as HTMLSelectElement|null;if(easing)easing.value=point.interpolation||"linear";for(const [name,value] of Object.entries({bezierX1:point.bezier?.x1??0.25,bezierY1:point.bezier?.y1??0.1,bezierX2:point.bezier?.x2??0.25,bezierY2:point.bezier?.y2??1})){const field=form.elements.namedItem(name) as HTMLInputElement|null;if(field)field.value=String(value);}
   const bezierSvg=form.querySelector<SVGSVGElement>(".motion-bezier-graph");if(bezierSvg)updateMotionBezierGraph(bezierSvg,{x1:point.bezier?.x1??0.25,y1:point.bezier?.y1??0.1,x2:point.bezier?.x2??0.25,y2:point.bezier?.y2??1});
   state.playheadFrame=clampTimelineFrame((clip.timelineStart.value/clip.timelineStart.rate+point.timeSeconds)*fps(),state.timeline);syncPreviewAtFrame(state.playheadFrame);state.message="Selected transform keyframe "+(index+1)+". Adjust its values and save at this playhead time.";
  }
  return;
 }
 const motionRemove=target.closest<HTMLElement>("[data-tl-motion-remove]");
 if(motionRemove&&state.timeline){
  const form=document.querySelector<HTMLFormElement>("#tl-clip-inspector"),track=state.timeline.tracks.find(item=>item.id===form?.dataset.track),clip=track?.clips.find(item=>item.id===form?.dataset.clip),index=Number(motionRemove.dataset.tlMotionRemove);
  if((track?.kind==="overlay"||track?.kind==="video")&&clip&&Number.isSafeInteger(index)){
   const duration=clip.duration.value/clip.duration.rate,keys=normalizeMotionKeyframes(clip.metadata?.motionKeyframes as MotionKeyframe[]|undefined,duration);
   if(index>=0&&index<keys.length){recordUndo();clip.metadata={...clip.metadata,motionKeyframes:keys.filter((_,keyIndex)=>keyIndex!==index)};commitUndo("Remove transform keyframe");state.message="Saving transform keyframe removal…";void persist().then(()=>{state.message="Transform keyframe removed.";paint();}).catch(error=>{state.message=error instanceof Error?error.message:"Could not remove transform keyframe.";paint();});}
  }
  return;
 }
 const motionKeyframe=target.closest<HTMLElement>("[data-tl-motion-keyframe]");
 if(motionKeyframe&&state.timeline){
  const track=state.timeline.tracks.find(item=>item.id===motionKeyframe.dataset.track),clip=track?.clips.find(item=>item.id===motionKeyframe.dataset.clip),form=document.querySelector<HTMLFormElement>("#tl-clip-inspector");
  if((track?.kind==="overlay"||track?.kind==="video")&&clip&&form){
   const localTime=state.playheadFrame/fps()-clip.timelineStart.value/clip.timelineStart.rate,duration=clip.duration.value/clip.duration.rate;
   if(localTime<0||localTime>duration){alert("Move the playhead inside the selected overlay clip before adding a transform keyframe.");return;}
   const values=new FormData(form),point:MotionKeyframe={timeSeconds:Number(localTime.toFixed(4)),x:Number(values.get("x"))||0,y:Number(values.get("y"))||0,width:Math.max(16,Number(values.get("width"))||(track.kind==="video"?state.timeline.width:16)),height:Math.max(16,Number(values.get("height"))||(track.kind==="video"?state.timeline.height:16)),opacity:Math.max(0,Math.min(1,Number(values.get("opacity")??1))),rotation:Number(values.get("rotation"))||0,interpolation:(String(track.kind==="video"?(values.get("transformInterpolation")||"linear"):(values.get("motionInterpolation")||"linear")) as MotionKeyframe["interpolation"]),bezier:{x1:Number(values.get("bezierX1")??0.25),y1:Number(values.get("bezierY1")??0.1),x2:Number(values.get("bezierX2")??0.25),y2:Number(values.get("bezierY2")??1)}};
   try{
    const previous=normalizeMotionKeyframes((clip.metadata?.motionKeyframes as MotionKeyframe[]|undefined),duration),existing=previous.findIndex(item=>Math.abs(item.timeSeconds-point.timeSeconds)<0.0005);
    if(existing>=0)previous[existing]=point;else previous.push(point);
    const next=normalizeMotionKeyframes(previous,duration);
    recordUndo();clip.metadata={...clip.metadata,x:point.x,y:point.y,width:point.width,height:point.height,opacity:point.opacity,rotation:point.rotation,motionPlaybackMode:(values.get("motionPlaybackMode")==="loop"||values.get("motionPlaybackMode")==="ping-pong"?String(values.get("motionPlaybackMode")):"none"),motionKeyframes:next};commitUndo("Add transform keyframe");state.selectedTrack=track.id;state.selectedClipId=clip.id;state.message="Saving transform keyframe…";
    void persist().then(()=>{state.message="Transform keyframe saved. Preview and local/cloud renders use the selected interpolation mode.";paint();}).catch(error=>{state.message=error instanceof Error?error.message:"Could not save transform keyframe.";paint();});
   }catch(error){alert(error instanceof Error?error.message:"Transform keyframe is invalid.");}
  }
  return;
 }
 const keyframe=target.closest<HTMLElement>("[data-tl-audio-keyframe]");
 if(keyframe&&state.timeline){
  const track=state.timeline.tracks.find(item=>item.id===keyframe.dataset.track),clip=track?.clips.find(item=>item.id===keyframe.dataset.clip),form=document.querySelector<HTMLFormElement>("#tl-clip-inspector");
  if(track&&track.kind==="audio"&&clip&&form){
   const localTime=state.playheadFrame/fps()-clip.timelineStart.value/clip.timelineStart.rate,duration=clip.duration.value/clip.duration.rate;
   if(localTime<0||localTime>duration){alert("Move the playhead inside the selected audio clip before adding a keyframe.");return;}
   const values=new FormData(form),gainDb=Math.max(-60,Math.min(24,Number(values.get("gainDb"))||0)),pan=Math.max(-1,Math.min(1,Number(values.get("pan"))||0));
   const points=[...(clip.audioAutomation||[])],index=points.findIndex(point=>Math.abs(point.timeSeconds-localTime)<0.0005),point={timeSeconds:Number(localTime.toFixed(4)),gainDb,pan,interpolation:"linear" as const};
   if(index>=0)points[index]=point;else points.push(point);
   recordUndo();clip.audioAutomation=points.sort((a,b)=>a.timeSeconds-b.timeSeconds);commitUndo("Edit audio automation");state.selectedTrack=track.id;state.selectedClipId=clip.id;state.message="Saving audio automation keyframe…";
   void persist().then(()=>{state.message="Audio automation keyframe saved.";paint();}).catch(error=>{state.message=error instanceof Error?error.message:"Could not save audio keyframe.";paint();});
  }
  return;
 }
 const audioState=target.closest<HTMLElement>("[data-tl-audio-state]");
 if(audioState){
  const id=audioState.dataset.track||"",kind=audioState.dataset.tlAudioState||"";
  if(id&&(kind==="mute"||kind==="solo")){
   const current=state.audioTrackStates[id]||{muted:false,solo:false};
   const property=kind==="mute"?"muted":"solo";
   state.audioTrackStates={...state.audioTrackStates,[id]:{...current,[property]:!current[property]}};
   if(state.timeline)syncPreviewAtFrame(state.playheadFrame);
   paint();
  }
  return;
 }
 const masterMute=target.closest<HTMLElement>("[data-tl-audio-master-mute]");
 if(masterMute){
  state.audioMasterMuted=!state.audioMasterMuted;
  state.audioPreviewEngine?.setMasterMuted(state.audioMasterMuted);
  paint();return;
 }
 const resolveReview=target.closest<HTMLElement>("[data-tl-review-resolve]");
 if(resolveReview){
  const id=resolveReview.dataset.tlReviewResolve||"";
  void apiRequest<{review:CloudReview}>("/api/cloud/reviews/"+encodeURIComponent(id),{method:"PATCH",headers:{"content-type":"application/json"},body:JSON.stringify({status:"resolved"})}).then(async()=>{await loadCloudReviews();state.reviewMessage="Review resolved.";paint();}).catch(error=>{state.reviewMessage=error instanceof Error?error.message:"Review could not be resolved.";paint();});
  return;
 }
 const storyboardCompile=target.closest<HTMLElement>("[data-tl-storyboard-compile]");
 if(storyboardCompile){
  if(!state.creativePlan){state.storyboardStatus="Generate and review creative direction first.";paint();return;}
  const targetDurationSeconds=state.creativeBrief.targetDurationSeconds,aspectRatio=state.creativeBrief.aspectRatio,frameRate=state.creativeBrief.frameRate;
  if(!window.confirm("Send the reviewed creative direction to the configured text model to compile an editable storyboard? Model usage may incur charges."))return;
  storyboardCompile.setAttribute("disabled","true");state.storyboardStatus="Compiling scenes, shots and continuity…";paint();
  void apiRequest<{storyboard:Record<string,unknown>;model:string;usage?:{totalTokens?:number}|null}>("/api/creative/storyboard",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({projectId:state.mode==="cloud"?state.cloudProjectId||undefined:state.timeline?.projectId||undefined,input:{creativeDirection:state.creativePlan,targetDurationSeconds,aspectRatio,frameRate}})})
   .then(result=>{state.storyboard=result.storyboard;state.storyboardStatus="Storyboard validated · "+result.model;paint();})
   .catch(error=>{state.storyboardStatus=error instanceof Error?error.message:"Storyboard compilation failed.";paint();});
  return;
 }
 const storyboardTimeline=target.closest<HTMLElement>("[data-tl-storyboard-create-timeline]");
 if(storyboardTimeline){
  if(state.mode!=="cloud"||!state.cloudProjectId||!state.storyboard){state.storyboardStatus="Select a cloud project and compile a storyboard first.";paint();return;}
  storyboardTimeline.setAttribute("disabled","true");
  void (async()=>{
   const timeline=createStoryboardTimeline(state.cloudProjectId,crypto.randomUUID(),state.storyboard as unknown as Parameters<typeof createStoryboardTimeline>[2]);
   const saved=await apiRequest<{timeline:CloudSavedTimeline}>("/api/cloud/timelines",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({projectId:state.cloudProjectId,name:timeline.name,timeline,otio:toOpenTimelineIo(timeline)})});
   state.timeline=saved.timeline.timeline;state.serverRevision=saved.timeline.revision;
   state.cloudTimelines=[saved.timeline,...state.cloudTimelines.filter(item=>item.id!==saved.timeline.id)];
   resetTimelineHistory(state.timeline.id);state.selectedTrack=state.timeline.tracks[0]?.id||"";
   state.storyboardStatus="Saved as a new cloud timeline · planned shots only · no provider jobs submitted.";
   state.message="Storyboard converted into an editable planned timeline. Assign approved media to each shot before rendering.";
   await refresh();paint();
  })().catch(error=>{state.storyboardStatus=error instanceof Error?error.message:"Storyboard timeline could not be saved.";paint();});
  return;
 }
 const mediaSearchAdd=target.closest<HTMLElement>("[data-tl-media-search-add]");
 if(mediaSearchAdd){const id=mediaSearchAdd.dataset.tlMediaSearchAdd||"",time=Number(mediaSearchAdd.dataset.tlMediaSearchTime||0);mediaSearchAdd.setAttribute("disabled","true");void addMediaSearchAssetToTimeline(id,time).catch(error=>{state.message=error instanceof Error?error.message:"Media could not be placed on the timeline.";paint();});return;}
 const select=target.closest<HTMLElement>("[data-tl-select]");
 if(select&&state.timeline){state.selectedTrack=select.dataset.track||"";state.selectedClipId=select.dataset.clip||"";paint();}
 const action=target.closest<HTMLElement>("[data-tl-action]");
 if(action)void runAction(action);
});
window.addEventListener("ev:authenticated",()=>void initTimelineWorkspace());
window.addEventListener("beforeunload",()=>releaseTimelinePreview());
window.addEventListener("ev:assets-updated",()=>{releaseTimelinePreview();void refresh().then(paint).catch(error=>{state.message=error.message;paint();});});

window.addEventListener("ev:workflow-video-ready",event=>{
 const detail=(event as CustomEvent<{projectId:string;cloudAssetId:string;durationSeconds:number;workflowRunId?:string;provider?:string;model?:string}>).detail;
 if(!detail)return;
 void addWorkflowVideoToCloudTimeline(detail).catch(error=>{
  state.message=error instanceof Error?error.message:"Generated video could not be added to the cloud timeline.";
  paint();
 });
});
+step.providerEstimate.estimatedUsd.toFixed(4)+'</strong></article>').join(""):"";
 const summary=current?'<div class="timeline-quality-grid"><div class="timeline-quality-item info"><b>'+current.sourceEvidence.width+'×'+current.sourceEvidence.height+'</b><small>Probed source</small></div><div class="timeline-quality-item info"><b>'+esc(String(current.sourceEvidence.frameRate))+' FPS</b><small>Source frame rate</small></div><div class="timeline-quality-item info"><b>'+esc(current.sourceEvidence.dynamicRange.toUpperCase())+'</b><small>Color range</small></div><div class="timeline-quality-item '+(current.withinBudget?"info":"warning")+'"><b>
 if(state.mode!=="cloud"||!state.timeline)return "";
 const videoClips=state.timeline.tracks.filter(track=>track.kind==="video").flatMap(track=>track.clips.map(clip=>({clip,track})));
 const graph=state.revisionImpactGraph&&state.revisionImpactTimelineId===state.timeline.id&&state.revisionImpactGraph.sourceRevision===state.serverRevision?state.revisionImpactGraph:null;
 const impactStatus=state.revisionImpactGraph&&!graph?"The saved timeline changed after this preview. Generate a fresh preview before relying on these results.":state.revisionImpactStatus;
 const rows=graph?graph.nodes.filter(node=>node.impact!=="unaffected").slice(0,80).map(node=>'<article class="timeline-history-row"><div><b>'+esc(node.kind.toUpperCase())+' · '+esc(node.id)+'</b><small>'+esc(node.impact.replace(/_/g," "))+' · '+esc(node.strategy.replace(/_/g," "))+(node.distance===null?"":" · distance "+node.distance)+'</small></div></article>').join(""):"";
 const summary=graph?'<div class="timeline-quality-grid"><div class="timeline-quality-item info"><b>'+graph.directlyChangedIds.length+'</b><small>Direct changes</small></div><div class="timeline-quality-item info"><b>'+graph.dependentIds.length+'</b><small>Downstream artifacts</small></div><div class="timeline-quality-item info"><b>'+graph.unaffectedIds.length+'</b><small>Preserved artifacts</small></div><div class="timeline-quality-item '+(graph.requiresHumanReview?"warning":"info")+'"><b>'+(graph.requiresHumanReview?"Required":"Not flagged")+'</b><small>Human review</small></div></div><p class="muted">'+(graph.invalidatedApprovalIds.length?graph.invalidatedApprovalIds.length+" approval(s) require re-review. ":"No approval nodes were affected. ")+'Only impacted work is listed below; unaffected artifacts remain preserved.</p><div class="timeline-history-list">'+(rows||'<p class="muted">No downstream dependencies were found.</p>')+'</div><div class="notice">Planning only · Provider not submitted · Pricing not quoted · Execution disabled. Fresh preflight and explicit approval are required before any execution.</div>':"";
 return '<section class="panel timeline-history" style="margin-top:16px"><div class="timeline-panel-heading"><div><div class="eyebrow">REVISION INTELLIGENCE · READ-ONLY</div><h3>Preview the impact of a change</h3></div><span class="muted">Saved cloud revision r'+state.serverRevision+'</span></div><p class="muted">Select the shot you intend to change. We will trace its source asset through dependent timeline clips, render segments and delivery outputs before you spend credits.</p><form id="tl-revision-impact-form"><label>Video shot</label><select name="clipId" required>'+(videoClips.map(({clip})=>'<option value="'+esc(clip.id)+'" '+(clip.id===state.selectedClipId?'selected':'')+'>'+esc(clip.name)+'</option>').join("")||'<option value="">No video clips available</option>')+'</select><label>Requested change</label><textarea name="changeRequest" maxlength="2000" rows="3" required placeholder="e.g. Replace the product label with the approved blue packaging; preserve the actor, camera move and background."></textarea><label>Revision operation</label><select name="operation"><option value="local-edit">Localized edit · preserve the shot</option><option value="replace-shot">Replace the selected shot</option><option value="structural-replan">Structural re-plan</option></select><small>Localized edits remain blocked until the selected provider exposes a verified capability contract. This preview never calls a provider, reserves credits or changes your timeline.</small><button class="primary wide" type="submit" '+(videoClips.length?"":"disabled")+'>Preview downstream impact</button></form><p class="muted" aria-live="polite">'+esc(impactStatus)+'</p>'+summary+'</section>';
}
function previewAssetForClip(clip:TimelineTrack["clips"][number],source:Asset){
 const selected=selectTimelinePreviewAsset(clip,source,state.assets);return state.previewUnavailableAssetIds.includes(selected.id)?source:selected;
}
function updatePreviewDiagnostics(){
 const output=document.querySelector<HTMLElement>("#tl-preview-diagnostics");
 if(output)output.textContent="Sources "+state.previewDiagnostics.sourceCount+" · proxies "+state.previewDiagnostics.proxyCount+" · proxy fallbacks "+state.previewDiagnostics.proxyFallbacks+" · dropped frames "+state.previewDiagnostics.droppedFrames+"/"+state.previewDiagnostics.totalFrames+" · stalls "+state.previewDiagnostics.stalls+" · media errors "+state.previewDiagnostics.errors;
}
function releaseTimelinePreview(){
 stopTimelinePlayback();
 state.audioPreviewEngine?.dispose();state.audioPreviewEngine=null;
 for(const url of Object.values(state.previewAssetUrls))if(url.startsWith("blob:"))URL.revokeObjectURL(url);
 state.previewAssetUrls={};state.previewAssetUrlExpiresAt={};state.previewUnavailableAssetIds=[];state.previewRefreshAttemptedAssetIds=[];state.previewLoaded=false;state.previewLoading=false;state.playheadFrame=0;state.previewDiagnostics={droppedFrames:0,totalFrames:0,stalls:0,errors:0,sourceCount:0,proxyCount:0,proxyFallbacks:0};
}
async function signedCloudPreviewUrl(asset:Asset):Promise<string>{
 const signed=await apiRequest<{asset:Asset;url:string;expiresIn:number}>("/api/cloud/assets/"+encodeURIComponent(asset.id));
 let mediaUrl:URL;try{mediaUrl=new URL(signed.url);}catch{throw new Error("Cloud storage returned an invalid preview URL.");}
 if(signed.asset?.id!==asset.id||signed.asset.mediaType!==asset.mediaType||mediaUrl.protocol!=="https:"||mediaUrl.username||mediaUrl.password||mediaUrl.hash||!mediaUrl.pathname.includes("/storage/v1/object/sign/")||!Number.isInteger(signed.expiresIn)||signed.expiresIn<30||signed.expiresIn>3600)throw new Error("Cloud storage returned an unsafe or mismatched preview asset.");
 state.previewAssetUrlExpiresAt[asset.id]=Date.now()+signed.expiresIn*1000;
 return mediaUrl.href;
}
async function previewUrlForAsset(asset:Asset):Promise<string>{
 const cached=state.previewAssetUrls[asset.id];
 if(state.mode==="cloud"){
  if(cached&&isTimelinePreviewUrlFresh(state.previewAssetUrlExpiresAt[asset.id]||0))return cached;
  try{
   const renewed=await signedCloudPreviewUrl(asset);
   state.previewAssetUrls[asset.id]=renewed;
   return renewed;
  }catch(error){
   delete state.previewAssetUrls[asset.id];
   delete state.previewAssetUrlExpiresAt[asset.id];
   throw error;
  }
 }
 if(cached)return cached;
 const blob=await apiRequestBlob("/api/assets/"+encodeURIComponent(asset.id)+"/file");
 const url=URL.createObjectURL(blob);
 state.previewAssetUrls[asset.id]=url;
 return url;
}
function updateCloudWaveformElement(assetId:string){
 const imageUrl=state.cloudWaveformPreviews[assetId],message=state.cloudWaveformStatus[assetId]||"Waveform appears after preview loads.";
 document.querySelectorAll<HTMLElement>('[data-cloud-waveform="'+CSS.escape(assetId)+'"]').forEach(container=>{
  if(imageUrl){const image=document.createElement("img");image.src=imageUrl;image.alt="Audio waveform";image.loading="lazy";container.replaceChildren(image);}
  else container.textContent=message;
 });
}
let cloudWaveformLoadInFlight:Promise<void>|null=null;
function loadCloudAudioWaveforms():Promise<void>{
 if(state.mode!=="cloud"||!state.timeline||!state.previewLoaded)return Promise.resolve();
 if(cloudWaveformLoadInFlight)return cloudWaveformLoadInFlight;
 cloudWaveformLoadInFlight=(async()=>{
  const timeline=state.timeline!;
  const ids=[...new Set(timeline.tracks.filter(track=>track.enabled&&track.kind==="audio").flatMap(track=>track.clips.filter(clip=>clip.enabled).map(clip=>clip.assetId)))];
  const pending=ids.filter(id=>!state.cloudWaveformPreviews[id]);
  if(!pending.length)return;
  const Context=window.AudioContext;
  if(typeof Context!=="function"){
   for(const id of pending){state.cloudWaveformStatus[id]="Unavailable · browser audio decoding is not supported.";updateCloudWaveformElement(id);}
   return;
  }
  const context=new Context();
  try{
   for(const id of pending){
    const source=state.assets.find(asset=>asset.id===id);
    if(!source||!source.mediaType.startsWith("audio/"))continue;
    const clip=timeline.tracks.flatMap(track=>track.clips).find(item=>item.assetId===id);
    if(!clip)continue;
    const selected=previewAssetForClip(clip,source);
    const url=state.previewAssetUrls[selected.id]||state.previewAssetUrls[id];
    if(!url){state.cloudWaveformStatus[id]="Unavailable · load preview media first.";updateCloudWaveformElement(id);continue;}
    state.cloudWaveformStatus[id]="Generating waveform…";updateCloudWaveformElement(id);
    try{
     const svg=await createAudioWaveformPreview(url,{decodeAudioData:data=>context.decodeAudioData(data.slice(0)),bucketCount:180,width:540,height:42,maxBytes:24*1024*1024});
     state.cloudWaveformPreviews[id]="data:image/svg+xml;charset=utf-8,"+encodeURIComponent(svg);
     delete state.cloudWaveformStatus[id];
    }catch(error){
     const message=error instanceof Error?error.message:"waveform decode failed";
     state.cloudWaveformStatus[id]=message.includes("size limit")?"Unavailable · audio exceeds the 24 MB preview limit.":"Unavailable · "+message;
    }
    updateCloudWaveformElement(id);
   }
  }finally{
   await context.close().catch(()=>{});
  }
 })().finally(()=>{cloudWaveformLoadInFlight=null;});
 return cloudWaveformLoadInFlight;
}
async function loadTimelinePreview(){
 if(!state.timeline)throw new Error("Open a timeline before loading playback media.");
 state.previewLoading=true;state.previewUnavailableAssetIds=[];
 const required=new Map<string,{asset:Asset;source:Asset}>();let proxyCount=0;
 for(const track of state.timeline.tracks){
  if(!track.enabled||track.kind==="caption")continue;
  for(const clip of track.clips){
   if(!clip.enabled)continue;
   const source=state.assets.find(item=>item.id===clip.assetId);
   if(!source||!(source.mediaType.startsWith("video/")||source.mediaType.startsWith("audio/")||source.mediaType.startsWith("image/")))continue;
   const selected=previewAssetForClip(clip,source);if(selected.id!==source.id)proxyCount++;
   if(track.kind==="overlay"&&!selected.mediaType.startsWith("image/")&&!selected.mediaType.startsWith("video/"))continue;required.set(selected.id,{asset:selected,source});
  }
 }
 if(!required.size){state.previewLoading=false;throw new Error("No enabled accessible video, audio or image clips are available for preview.");}
 try{
  let fallbacks=0;
  for(const {asset,source} of required.values()){
   try{await previewUrlForAsset(asset);}
   catch(error){
    if(asset.id===source.id)throw error;
    state.previewUnavailableAssetIds.push(asset.id);fallbacks++;
    await previewUrlForAsset(source);
   }
  }
  state.previewDiagnostics={...state.previewDiagnostics,droppedFrames:0,totalFrames:0,stalls:0,errors:0,sourceCount:required.size,proxyCount,proxyFallbacks:fallbacks};
  state.previewLoaded=true;state.previewLoading=false;state.message="Preview media loaded for "+required.size+" accessible source(s)"+(proxyCount?" · "+proxyCount+" verified proxy selection(s)":"")+(fallbacks?" · "+fallbacks+" proxy fallback(s) to originals":"")+".";
  if(state.mode==="cloud")void loadCloudAudioWaveforms();
 }catch(error){releaseTimelinePreview();throw error;}
}
function stopTimelinePlayback(){
 state.isPlaying=false;
 if(state.playbackRaf)cancelAnimationFrame(state.playbackRaf);
 state.playbackRaf=0;state.playbackLastTimestamp=0;
 document.querySelectorAll<HTMLMediaElement>("#timeline-playback video[data-preview-media], #timeline-playback audio[data-preview-media]").forEach(media=>media.pause());
}
function syncPreviewAtFrame(frame:number){
 if(!state.timeline)return;
 const maxFrame=Math.ceil(timelineDurationSeconds(state.timeline)*fps());state.playheadFrame=Math.min(maxFrame,Math.max(0,Number.isFinite(frame)?frame:0));
 const seconds=frameToTimelineSeconds(Math.round(state.playheadFrame),state.timeline);
 const playback=getTimelinePlaybackFrame(state.timeline,seconds);
 const active=new Map(playback.active.map(item=>[item.clipId,item]));
 const topVideo=playback.activeVideo[playback.activeVideo.length-1];
 const activeVideoClip=topVideo?state.timeline.tracks.flatMap(track=>track.clips).find(clip=>clip.id===topVideo.clipId):null;
 const effectValues=activeVideoClip?timelineClipPreviewEffectValues(activeVideoClip):{brightness:0,contrast:1,saturation:1,intercept:0};
 for(const id of ["ev-preview-red","ev-preview-green","ev-preview-blue"]){
  const component=document.getElementById(id);
  component?.setAttribute("slope",String(effectValues.contrast));
  component?.setAttribute("intercept",String(effectValues.intercept));
 }
 document.getElementById("ev-preview-saturation")?.setAttribute("values",String(effectValues.saturation));
 const audioActive=playback.activeAudio.length>0;
 if(state.audioPreviewEngine){
  const audioTracks=playback.activeAudio.flatMap(item=>{
   const track=state.timeline!.tracks.find(candidate=>candidate.clips.some(clip=>clip.id===item.clipId));
   const clip=track?.clips.find(candidate=>candidate.id===item.clipId);
   const media=document.querySelector<HTMLMediaElement>('#timeline-playback audio[data-preview-clip="'+CSS.escape(item.clipId)+'"]');
   if(!track||!clip||!media)return [];
   const trackState=state.audioTrackStates[track.id]||{muted:false,solo:false};
   return [{id:item.clipId,media,gainDb:item.gainDb,pan:clip.pan??0,automation:clip.audioAutomation??[],automationTime:Math.max(0,seconds-clip.timelineStart.value/clip.timelineStart.rate),transitionGain:item.transitionGain,muted:trackState.muted,solo:trackState.solo}];
  });
  try{state.audioPreviewEngine.sync(audioTracks);state.audioPreviewEngine.setMasterVolume(state.audioMasterVolume);state.audioPreviewEngine.setMasterMuted(state.audioMasterMuted);state.audioPreviewEngine.setSoloMode(Object.values(state.audioTrackStates).some(track=>track.solo));}catch(error){state.message=error instanceof Error?"Audio preview: "+error.message:"Audio preview could not synchronize.";}
 }
 const hasPicture=playback.active.some(item=>state.assets.some(asset=>asset.id===item.assetId&&((item.trackKind==="video"&&(asset.mediaType.startsWith("video/")||asset.mediaType.startsWith("image/")))||(item.trackKind==="overlay"&&asset.mediaType.startsWith("image/")))));
 const placeholder=document.querySelector<HTMLElement>("#timeline-playback .timeline-preview-placeholder");if(placeholder)placeholder.style.display=hasPicture?"none":"grid";
 document.querySelectorAll<HTMLElement>("#timeline-playback [data-preview-media]").forEach(element=>{
  const clipId=element.dataset.previewClip||"",item=active.get(clipId),kind=element.dataset.previewKind||"";
  const isAudio=kind==="audio",isImage=kind==="image";
  const previewTrack=state.timeline!.tracks.find(track=>track.clips.some(clip=>clip.id===clipId));
  const previewClip=previewTrack?.clips.find(clip=>clip.id===clipId);
  const pictureClip=previewTrack?.kind==="video"&&previewClip?previewClip:null;
  let directionalTransform="none";
  element.style.clipPath="none";
  if(pictureClip&&item&&previewTrack){
   const ordered=previewTrack.clips.filter(clip=>clip.enabled).slice().sort((a,b)=>a.timelineStart.value/a.timelineStart.rate-b.timelineStart.value/b.timelineStart.rate);
   const index=ordered.findIndex(clip=>clip.id===pictureClip.id),previous=ordered[index-1];
   const incoming=previous?.transitionToNext;
   const outgoing=pictureClip.transitionToNext;
   const frameRate=state.timeline!.frameRate.numerator/state.timeline!.frameRate.denominator;
   let transition:NonNullable<typeof incoming>|null=null,role:"incoming"|"outgoing"="incoming",transitionStart=0;
   if(incoming&&["wipeleft","wiperight","wipeup","wipedown","slideleft","slideright","slideup","slidedown"].includes(incoming.type)){
    transition=incoming;role="incoming";transitionStart=pictureClip.timelineStart.value/pictureClip.timelineStart.rate;
   }else if(outgoing&&["wipeleft","wiperight","wipeup","wipedown","slideleft","slideright","slideup","slidedown"].includes(outgoing.type)){
    transition=outgoing;role="outgoing";transitionStart=pictureClip.timelineStart.value/pictureClip.timelineStart.rate+pictureClip.duration.value/pictureClip.duration.rate-outgoing.fadeFrames/frameRate;
   }
   if(transition){
    const transitionDuration=transition.fadeFrames/frameRate;
    const progress=transitionDuration>0?(seconds-transitionStart)/transitionDuration:1;
    const style=directionalVideoTransitionPreviewStyle(transition.type,progress,role);
    element.style.clipPath=style.clipPath;directionalTransform=style.transform;
   }
   element.style.zIndex=String(item.trackIndex*100000+Math.round(item.timelineStartSeconds*1000));
  }else if(item){
   element.style.zIndex=String(item.trackIndex*100000);
  }
  element.style.filter=pictureClip?timelineClipPreviewFilter(pictureClip):"none";
  element.style.opacity=isAudio?"1":String(item?.opacity??1);
  if(isImage){
   element.style.display=item?"block":"none";
   if(pictureClip)element.style.transform=directionalTransform;
   if(previewTrack?.kind==="overlay"&&previewClip&&item){
    const metadata=previewClip.metadata||{},duration=previewClip.duration.value/previewClip.duration.rate,localTime=Math.max(0,seconds-previewClip.timelineStart.value/previewClip.timelineStart.rate),base={x:Number(metadata.x)||0,y:Number(metadata.y)||0,width:Math.max(16,Number(metadata.width)||state.timeline!.width*.24),height:Math.max(16,Number(metadata.height)||state.timeline!.height*.24),opacity:Math.max(0,Math.min(1,Number(metadata.opacity??1))),rotation:Number(metadata.rotation)||0};
    const motion=evaluateMotionKeyframes(metadata.motionKeyframes as MotionKeyframe[]|undefined,localTime,base,duration,(metadata.motionPlaybackMode==="loop"||metadata.motionPlaybackMode==="ping-pong"?metadata.motionPlaybackMode:"none") as MotionPlaybackMode);
    element.style.left=(motion.x/state.timeline!.width*100)+"%";element.style.top=(motion.y/state.timeline!.height*100)+"%";element.style.width=(motion.width/state.timeline!.width*100)+"%";element.style.height=(motion.height/state.timeline!.height*100)+"%";element.style.opacity=String(motion.opacity);element.style.transform="rotate("+motion.rotation+"deg)";element.style.transformOrigin="center center";
   }
   return;
  }
  const media=element as HTMLMediaElement;
  if(!item){media.pause();media.style.display="none";return;}
  media.style.display=isAudio?"none":"block";
  const drift=Math.abs(media.currentTime-item.mediaTimeSeconds);
  if(Number.isFinite(item.mediaTimeSeconds)&&drift>(state.isPlaying?(isAudio?0.08:0.12):0.025)){
   try{media.currentTime=Math.max(0,item.mediaTimeSeconds);}catch{/* wait for media metadata */}
  }
  media.playbackRate=Math.max(0.25,Math.min(4,item.speed||1));
  if(isAudio){
   media.volume=state.audioPreviewEngine?1:Math.max(0,Math.min(1,Math.pow(10,item.gainDb/20)));
  }else{
   media.muted=audioActive||item.clipId!==topVideo?.clipId;
   media.volume=Math.max(0,Math.min(1,Math.pow(10,item.gainDb/20)));
   if(pictureClip){
    const metadata=pictureClip.metadata||{},duration=pictureClip.duration.value/pictureClip.duration.rate,localTime=Math.max(0,seconds-pictureClip.timelineStart.value/pictureClip.timelineStart.rate),base={x:Number(metadata.x)||0,y:Number(metadata.y)||0,width:Math.max(16,Number(metadata.width)||state.timeline!.width),height:Math.max(16,Number(metadata.height)||state.timeline!.height),opacity:Math.max(0,Math.min(1,Number(metadata.opacity??1))),rotation:Number(metadata.rotation)||0},motion=evaluateMotionKeyframes(metadata.motionKeyframes as MotionKeyframe[]|undefined,localTime,base,duration,(metadata.motionPlaybackMode==="loop"||metadata.motionPlaybackMode==="ping-pong"?metadata.motionPlaybackMode:"none") as MotionPlaybackMode);
    media.style.left=(motion.x/state.timeline!.width*100)+"%";media.style.top=(motion.y/state.timeline!.height*100)+"%";media.style.right="auto";media.style.bottom="auto";media.style.width=(motion.width/state.timeline!.width*100)+"%";media.style.height=(motion.height/state.timeline!.height*100)+"%";media.style.opacity=String(motion.opacity);media.style.transform=(directionalTransform!=="none"?directionalTransform+" ":"")+"rotate("+motion.rotation+"deg)";media.style.transformOrigin="center center";
   }else{
    media.style.left="0";media.style.top="0";media.style.right="0";media.style.bottom="0";media.style.width="100%";media.style.height="100%";media.style.opacity="1";media.style.transform="none";
   }
  }
  if(state.isPlaying&&media.paused)void media.play().catch(()=>{state.message="Browser playback was blocked. Press Play again after interacting with the preview.";stopTimelinePlayback();paint();});
  if(!state.isPlaying&&!media.paused)media.pause();
 });
 const output=document.querySelector<HTMLElement>("#tl-preview-time");
 if(output)output.textContent=formatPlaybackTime(state.playheadFrame);
 const slider=document.querySelector<HTMLInputElement>("#tl-preview-seek");
 if(slider&&document.activeElement!==slider)slider.value=String(Math.round(state.playheadFrame));
 let dropped=0,total=0;
 document.querySelectorAll<HTMLVideoElement>("#timeline-playback video[data-preview-media]").forEach(video=>{
  const quality=video.getVideoPlaybackQuality?.();
  if(quality){dropped+=quality.droppedVideoFrames;total+=quality.totalVideoFrames;}
  else{const legacy=video as HTMLVideoElement&{webkitDroppedFrameCount?:number;webkitDecodedFrameCount?:number};dropped+=Number(legacy.webkitDroppedFrameCount||0);total+=Number(legacy.webkitDecodedFrameCount||0);}
 });
 state.previewDiagnostics.droppedFrames=dropped;state.previewDiagnostics.totalFrames=total;updatePreviewDiagnostics();
}
function formatPlaybackTime(frame:number){
 const rate=fps(),seconds=Math.floor(Math.max(0,frame)/rate),ff=Math.floor(Math.max(0,frame)%rate);
 const hh=Math.floor(seconds/3600),mm=Math.floor(seconds%3600/60),ss=seconds%60;
 return [hh,mm,ss,ff].map(value=>String(value).padStart(2,"0")).join(":");
}
async function startTimelinePlayback(){
 if(!state.audioPreviewEngine&&typeof AudioContext!=="undefined"){
  try{state.audioPreviewEngine=new AudioPreviewEngine(new AudioContext());await state.audioPreviewEngine.resume();}
  catch(error){state.audioPreviewEngine?.dispose();state.audioPreviewEngine=null;throw new Error("Audio preview could not initialize: "+(error instanceof Error?error.message:"browser audio is unavailable."));}
 }
 if(!state.previewLoaded)await loadTimelinePreview();
 if(!state.timeline)return;
 const endFrame=clampTimelineFrame(timelineDurationSeconds(state.timeline)*fps(),state.timeline);
 if(state.playheadFrame>=endFrame)state.playheadFrame=0;
 state.isPlaying=true;state.playbackLastTimestamp=performance.now();
 syncPreviewAtFrame(state.playheadFrame);
 const tick=(now:number)=>{
  if(!state.isPlaying||!state.timeline)return;
  const delta=Math.max(0,Math.min(0.1,(now-state.playbackLastTimestamp)/1000));
  state.playbackLastTimestamp=now;
  const next=state.playheadFrame+delta*fps();
  if(next>=endFrame){state.playheadFrame=endFrame;stopTimelinePlayback();syncPreviewAtFrame(endFrame);return;}
  state.playheadFrame=next;syncPreviewAtFrame(next);
  state.playbackRaf=requestAnimationFrame(tick);
 };
 state.playbackRaf=requestAnimationFrame(tick);
}
function stepTimelineFrame(direction:number){
 if(!state.timeline)return;
 stopTimelinePlayback();
 syncPreviewAtFrame(state.playheadFrame+Math.sign(direction));
}
function timelinePlaybackPanel(){
 if(!state.timeline)return "";
 const duration=clampTimelineFrame(timelineDurationSeconds(state.timeline)*fps(),state.timeline);
 const elements=state.previewLoaded?state.timeline.tracks.flatMap((track,trackIndex)=>track.enabled&&track.kind!=="caption"?track.clips.filter(clip=>clip.enabled).map(clip=>{
  const source=state.assets.find(item=>item.id===clip.assetId),asset=source?previewAssetForClip(clip,source):undefined,src=asset?state.previewAssetUrls[asset.id]:"";
  if(!asset||!src||track.kind==="overlay"&&!asset.mediaType.startsWith("image/")&&!asset.mediaType.startsWith("video/"))return "";
  const base='data-preview-media="true" data-preview-clip="'+esc(clip.id)+'" data-preview-kind="'+(asset.mediaType.startsWith("audio/")||track.kind==="audio"?"audio":asset.mediaType.startsWith("image/")?"image":"video")+'" data-preview-proxy="'+(source&&asset.id!==source.id?'true':'false')+'" data-preview-asset="'+esc(asset.id)+'" data-preview-track-index="'+trackIndex+'"';
  if(asset.mediaType.startsWith("audio/")||track.kind==="audio")return '<audio '+base+' preload="metadata" src="'+esc(src)+'"></audio>';
  if(asset.mediaType.startsWith("image/")){
   const metadata=clip.metadata||{},isOverlay=track.kind==="overlay",w=isOverlay?Math.max(16,Math.min(state.timeline!.width,Number(metadata.width)||state.timeline!.width*0.24)):state.timeline!.width,h=isOverlay?Math.max(16,Math.min(state.timeline!.height,Number(metadata.height)||state.timeline!.height*0.24)):state.timeline!.height,x=isOverlay?(metadata.x===undefined?state.timeline!.width-w-24:Number(metadata.x)):0,y=isOverlay?(metadata.y===undefined?24:Number(metadata.y)):0,opacity=isOverlay?Math.max(0,Math.min(1,Number(metadata.opacity??1))):1;
   return '<img '+base+' alt="'+esc(clip.name)+'" src="'+esc(src)+'" style="display:none;z-index:'+trackIndex+';left:'+(x/state.timeline!.width*100)+'%;top:'+(y/state.timeline!.height*100)+'%;width:'+(w/state.timeline!.width*100)+'%;height:'+(h/state.timeline!.height*100)+'%;opacity:'+opacity+'">';
  }
  const metadata=clip.metadata||{},isOverlay=track.kind==="overlay",w=isOverlay?Math.max(16,Math.min(state.timeline!.width,Number(metadata.width)||state.timeline!.width*0.24)):state.timeline!.width,h=isOverlay?Math.max(16,Math.min(state.timeline!.height,Number(metadata.height)||state.timeline!.height*0.24)):state.timeline!.height,x=isOverlay?(metadata.x===undefined?state.timeline!.width-w-24:Number(metadata.x)):0,y=isOverlay?(metadata.y===undefined?24:Number(metadata.y)):0,opacity=isOverlay?Math.max(0,Math.min(1,Number(metadata.opacity??1))):1;
  return '<video '+base+' playsinline '+(isOverlay?'muted ':'')+'preload="metadata" src="'+esc(src)+'" style="display:none;z-index:'+trackIndex+(isOverlay?';position:absolute;left:'+(x/state.timeline!.width*100)+'%;top:'+(y/state.timeline!.height*100)+'%;width:'+(w/state.timeline!.width*100)+'%;height:'+(h/state.timeline!.height*100)+'%;object-fit:contain;opacity:'+opacity:'')+'"></video>';
 }).join(""):"").join(""):"";
 const safeGuide=resolveCaptionSafeAreaGuide(state.timeline.width,state.timeline.height);
 const safeAreaOverlay=state.previewSafeAreaVisible?'<div class="timeline-safe-area-overlay" aria-label="Preview-only safe-area guides"><div class="timeline-safe-area-title-guide" style="inset:'+safeGuide.titleInsetPercent+'%"><span>Title safe · 10% inset</span></div><div class="timeline-safe-area-subtitle-guide" style="left:'+safeGuide.subtitleLeftPercent+'%;right:'+safeGuide.subtitleRightPercent+'%;bottom:'+safeGuide.subtitleBottomPercent+'%;height:'+safeGuide.subtitleHeightPercent+'%"><span>Subtitle guide</span></div></div>':"";
 return '<section class="panel timeline-playback" id="timeline-playback"><div class="timeline-panel-heading"><div><div class="eyebrow">PROGRAM MONITOR · MULTI-TRACK TRANSPORT</div><h3>Sequence playback</h3></div><span class="muted">'+(state.mode==="local"?"LOCAL MEDIA":"PRIVATE CLOUD MEDIA")+'</span></div>'+'<div class="timeline-preview-stage" style="aspect-ratio:'+state.timeline.width+'/'+state.timeline.height+'"><svg class="timeline-preview-filters" width="0" height="0" aria-hidden="true" focusable="false"><defs><filter id="ev-timeline-clip-effects" color-interpolation-filters="sRGB"><feComponentTransfer><feFuncR id="ev-preview-red" type="linear" slope="1" intercept="0"/><feFuncG id="ev-preview-green" type="linear" slope="1" intercept="0"/><feFuncB id="ev-preview-blue" type="linear" slope="1" intercept="0"/></feComponentTransfer><feColorMatrix id="ev-preview-saturation" type="saturate" values="1"/></filter></defs></svg><div class="timeline-preview-placeholder">'+(state.previewLoaded?"No active picture at this playhead position." :"Load preview media to synchronize picture and sound tracks.")+'</div>'+elements+safeAreaOverlay+'</div><div class="timeline-preview-transport"><button class="secondary" data-tl-action="preview-load" '+(state.previewLoading?'disabled':'')+'>'+(state.previewLoading?"Loading media…":state.previewLoaded?"Refresh media":"Load preview media")+'</button><button class="secondary" data-tl-action="toggle-safe-area" aria-pressed="'+state.previewSafeAreaVisible+'">'+(state.previewSafeAreaVisible?"Hide safe-area guides":"Show safe-area guides")+'</button><button class="secondary" data-tl-action="preview-step-back" '+(!state.previewLoaded?'disabled':'')+'>−1 frame</button><button class="primary" data-tl-action="preview-play" '+(state.isPlaying||!state.previewLoaded?'disabled':'')+'>▶ Play</button><button class="secondary" data-tl-action="preview-pause" '+(!state.isPlaying?'disabled':'')+'>Pause</button><button class="secondary" data-tl-action="preview-step-forward" '+(!state.previewLoaded?'disabled':'')+'>+1 frame</button><output id="tl-preview-time">'+formatPlaybackTime(state.playheadFrame)+'</output></div><div class="audio-preview-mixer"><label for="tl-audio-master-volume">Master</label><input id="tl-audio-master-volume" type="range" min="0" max="1" step="0.01" value="'+state.audioMasterVolume+'"><button type="button" class="secondary" data-tl-audio-master-mute aria-pressed="'+state.audioMasterMuted+'">'+(state.audioMasterMuted?"Unmute":"Mute master")+'</button><span>Audio preview mixer · M mute · S solo</span></div><input id="tl-preview-seek" class="timeline-preview-seek" type="range" min="0" max="'+duration+'" step="1" value="'+Math.min(duration,Math.round(state.playheadFrame))+'" '+(!state.previewLoaded?'disabled':'')+'><div class="timeline-preview-meta"><span>00:00:00:00</span><span>'+formatPlaybackTime(duration)+'</span><span>'+fps().toFixed(3)+' fps</span></div><div class="timeline-preview-diagnostics" id="tl-preview-diagnostics">Sources 0 · proxies 0 · proxy fallbacks 0 · dropped frames 0/0 · stalls 0 · media errors 0</div><p class="muted">Active video, image overlays and dedicated audio clips follow one sequence clock. Verified source-linked proxies are preferred for playback; final renders continue using canonical originals. Browser seeking remains best-effort.</p></section>';
}
function variantComparisonPanel(){
 if(!state.timeline?.metadata?.variantOf)return "";
 if(!state.variantReport)return '<section class="panel timeline-quality"><div class="eyebrow">VARIANT COMPARISON</div><p class="muted">The original sequence could not be loaded for comparison. The variant remains independent and unchanged.</p></section>';
 const report=state.variantReport;
 return '<section class="panel timeline-quality"><div class="timeline-panel-heading"><div><div class="eyebrow">NON-DESTRUCTIVE VARIANT COMPARISON</div><h3>'+esc(state.variantBaseName)+' → '+esc(state.timeline.name)+'</h3></div><span class="job-status '+(report.changes.length?'running':'completed')+'">'+(report.changes.length?'Changes detected':'No differences')+'</span></div><p class="muted">'+esc(report.summary)+'</p><div class="creative-plan-meta"><span>'+report.addedClips+' added · '+report.removedClips+' removed · '+report.changedClips+' changed clips</span><span>'+report.addedMarkers+' added · '+report.removedMarkers+' removed · '+report.changedMarkers+' changed markers</span><span>Track delta '+(report.trackCountDelta>0?'+':'')+report.trackCountDelta+'</span></div>'+(report.changes.length?'<div class="timeline-quality-list">'+report.changes.map(item=>'<article class="timeline-quality-item '+(item.kind==='removed'?'warning':item.kind==='added'?'success':'info')+'"><b>'+esc(item.kind.toUpperCase())+' · '+esc(item.clipName)+'</b><p>'+esc(item.fields.join(' · '))+'</p></article>').join('')+'</div>':'<p class="muted">The variant currently matches its original in clip and marker structure.</p>')+'<small class="muted">This comparison is structural and deterministic. It does not score visual quality, infer scene meaning or overwrite the original sequence.</small></section>';
}
function campaignDeliveryPanel(){
 const delivery=state.timeline?.metadata?.campaignDelivery as {
  label?:string;formatId?:string;aspectRatio?:string;width?:number;height?:number;
  safeAreaPercent?:{left?:number;right?:number;top?:number;bottom?:number};
  reframe?:{status?:string;reason?:string};review?:{required?:boolean;status?:string;approvedAt?:string};
  export?:{renderReady?:boolean;status?:string}
 }|undefined;
 if(!delivery||!state.timeline)return "";
 const report=assessCampaignDeliveryPreflight(state.timeline);
 const safe=delivery.safeAreaPercent||{};
 const safeText=["left","right","top","bottom"].map(side=>side+" "+Number(safe[side as keyof typeof safe]||0)+"%").join(" · ");
 const findings=report.findings.map(item=>'<li class="timeline-quality-item '+(item.severity==="error"?"warning":"info")+'"><b>'+esc(item.severity.toUpperCase())+' · '+esc(item.code)+'</b><p>'+esc(item.message)+'</p></li>').join("");
 const approval=report.canApprove
  ?'<button type="button" class="primary wide" data-tl-action="approve-campaign-framing">Approve framing for render</button>'
  :report.canRender
   ?'<p class="muted">Framing approved · render remains a separate operation.</p>'
   :'<p class="muted">Resolve delivery errors before framing approval.</p>';
 return '<section class="panel timeline-quality"><div class="timeline-panel-heading"><div><div class="eyebrow">CAMPAIGN FORMAT REVIEW</div><h3>'+esc(delivery.label||delivery.formatId||"Campaign variant")+'</h3></div><span class="job-status '+(report.passed?"running":"failed")+'">'+(report.passed?"PREFLIGHT PASSED":"PREFLIGHT BLOCKED")+'</span></div><div class="creative-plan-meta"><span>'+esc(delivery.width||state.timeline.width)+' × '+esc(delivery.height||state.timeline.height)+'</span><span>'+esc(delivery.aspectRatio||"Custom format")+'</span><span>'+report.videoClipCount+' video · '+report.audioClipCount+' audio · '+report.captionClipCount+' caption clips</span></div><p class="muted">'+esc(delivery.reframe?.reason||"Review subject framing, captions and overlays before export.")+'</p><small class="muted">Safe-area guide · '+esc(safeText)+'</small><p class="muted">Editorial review: '+esc(delivery.review?.status||"pending")+' · Export ready: No (render not yet verified)</p>'+(findings?'<ul class="timeline-quality-list">'+findings+'</ul>':'<p class="muted">No structural delivery blockers detected.</p>')+approval+'</section>';
}
async function loadVariantComparison(){
 state.variantBase=null;state.variantReport=null;state.variantBaseName="";
 const baseId=state.timeline?.metadata?.variantOf;
 if(typeof baseId!=="string"||!baseId)return;
 try{
  let base:EditorialTimeline|null=null;
  if(state.mode==="cloud"){
   const saved=state.cloudTimelines.find(item=>item.id===baseId);
   base=saved?.timeline||null;
   if(saved)state.variantBaseName=saved.name;
  }else{
   const saved=await apiRequest<{timeline:SavedTimeline}>("/api/timelines/"+encodeURIComponent(baseId));
   base=saved.timeline.document||null;
   state.variantBaseName=saved.timeline.name;
  }
  if(base&&state.timeline){state.variantBase=base;state.variantReport=compareTimelineVariants(base,state.timeline);}
 }catch{state.variantBase=null;state.variantReport=null;}
}
async function duplicateTimelineVariant(){
 if(!state.timeline)throw new Error("Load a timeline before creating a variant.");
 const name=(state.timeline.name+" — Variant").slice(0,160);
 const variant=createTimelineVariant(state.timeline,crypto.randomUUID(),name,new Date().toISOString());
 if(state.mode==="cloud"){
  if(!state.cloudProjectId)throw new Error("Select a cloud project before creating a variant.");
  const result=await apiRequest<{timeline:CloudSavedTimeline}>("/api/cloud/timelines",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({projectId:state.cloudProjectId,name:variant.name,timeline:variant,otio:toOpenTimelineIo(variant)})});
  state.timeline=result.timeline.timeline;state.serverRevision=result.timeline.revision;
 }else{
  const result=await apiRequest<{timeline:SavedTimeline}>("/api/timelines",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({name:variant.name,timeline:variant})});
  state.timeline=result.timeline.document||variant;state.serverRevision=result.timeline.revision;resetTimelineHistory(state.timeline.id);
 }
 resetTimelineHistory(state.timeline.id);state.selectedClipId="";state.selectedTrack=state.timeline.tracks[0]?.id||"";
 await refresh();await loadVariantComparison();
 state.message="Created an independent variant. The original sequence was not changed.";state.status="ready";
}

let campaignFormatCompileBusy=false;
async function createCampaignFormatSet(){
 const currentTimeline=state.timeline;
 if(!currentTimeline)throw new Error("Load a timeline before compiling campaign formats.");
 if(campaignFormatCompileBusy)throw new Error("Campaign format compilation is already running.");
 if(state.mode==="cloud"&&(!state.cloudProjectId||currentTimeline.projectId!==state.cloudProjectId))throw new Error("Select the cloud project that owns this timeline before compiling campaign formats.");
 campaignFormatCompileBusy=true;paint();
 const saved:string[]=[];
 let total=4;
 try{
  const sourceTimeline=structuredClone(currentTimeline);
  const compiled=compileCampaignFormatVariants({sourceTimeline,createdAt:new Date().toISOString()});
  total=compiled.variants.length;
  for(const variant of compiled.variants){
   if(state.mode==="cloud"){
    const result=await apiRequest<{timeline:CloudSavedTimeline}>("/api/cloud/timelines",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({projectId:state.cloudProjectId,name:variant.timeline.name,timeline:variant.timeline,otio:toOpenTimelineIo(variant.timeline)})});
    state.cloudTimelines=[result.timeline,...state.cloudTimelines.filter(item=>item.id!==result.timeline.id)];
   }else{
    const result=await apiRequest<{timeline:SavedTimeline}>("/api/timelines",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({name:variant.timeline.name,timeline:variant.timeline})});
    state.timelines=[result.timeline,...state.timelines.filter(item=>item.id!==result.timeline.id)];
   }
   saved.push(variant.label);
  }
  state.message="Created "+saved.length+" independent campaign timelines: "+saved.join(", ")+". Each requires manual reframing and review before export; no automatic crop or render was performed.";
  state.status="ready";
 }catch(error){
  throw new Error("Saved "+saved.length+" of "+total+" campaign variants. "+(error instanceof Error?error.message:"A later variant could not be saved.")+" The original timeline remains unchanged.");
 }finally{campaignFormatCompileBusy=false;}
}
function creativeTraceabilityPanel(){
 const report=analyzeCreativeTraceability(state.timeline);
 const tone=report.readyForDirectorReview?"completed":report.findings.some(item=>item.severity==="review")?"running":"completed";
 return '<section class="panel timeline-quality"><div class="timeline-panel-heading"><div><div class="eyebrow">CREATIVE INTENT TRACEABILITY</div><h3>Why does each shot exist?</h3></div><span class="job-status '+tone+'">'+report.coveragePercent+'% anchored</span></div><div class="creative-plan-meta"><span>'+report.anchoredClips+'/'+report.totalClips+' clips linked to a story beat and purpose</span><span>'+report.linkedClips+' with intent notes</span></div>'+(report.totalClips?report.findings.length?'<div class="timeline-quality-list">'+report.findings.map(item=>'<article class="timeline-quality-item '+(item.severity==="review"?"warning":"info")+'"><b>'+esc(item.clipName)+' · '+esc(item.code.replaceAll("_"," ").toLowerCase())+'</b><p>'+esc(item.detail)+'</p></article>').join("")+'</div>':'<p class="muted">Every active clip has a story beat and a stated purpose. This is traceability evidence, not an automated judgement of creative quality.</p>':'<p class="muted">Add clips to the timeline, then record each clip’s story beat and purpose in the clip inspector.</p>')+'<small class="muted">Links are explicit editorial annotations stored with each clip. No story meaning is inferred from media, and this panel does not claim model-based scene understanding.</small></section>';
}
export function timelineQualityPanel(){
 const findings=analyzeTimelineQuality(state.timeline,state.assets);
 const hasTimeline=!!state.timeline;
 const missingPrimary=findings.some(item=>item.code==="NO_PRIMARY_VIDEO");
 const pictureGap=findings.some(item=>item.code==="PICTURE_GAP");
 const sourceEvidence=assessSourceMediaEvidence(state.timeline,state.assets);
 const rightsEvidence=assessRightsEvidence(state.timeline,state.assets);
 const audioEvidence=assessAudioEvidence(state.timeline,state.assets);
 const captionEvidence=assessCaptionEvidence(state.timeline,state.assets);
 const deliveryEvidence=assessDeliveryEvidence(state.timeline,state.assets);
 const report=buildProductionReadinessReport({checks:{
  sequence:{status:!hasTimeline?"not_run":missingPrimary?"blocked":pictureGap?"review":"passed",summary:!hasTimeline?"No sequence is loaded.":missingPrimary?"The sequence has no primary picture track.":pictureGap?"Primary picture contains a gap that needs review.":"A primary picture sequence is present with no detected gap."},
  source_media:{status:sourceEvidence.status,summary:sourceEvidence.summary,evidenceRef:sourceEvidence.evidenceRef,findings:sourceEvidence.findings.map(item=>({code:item.code,detail:item.detail}))},
  rights:{status:rightsEvidence.status,summary:rightsEvidence.summary,evidenceRef:rightsEvidence.evidenceRef,findings:rightsEvidence.findings.map(item=>({code:item.code,detail:item.detail}))},
  captions:{status:!hasTimeline?"not_run":captionEvidence.status,summary:!hasTimeline?"No sequence is loaded.":captionEvidence.summary,evidenceRef:captionEvidence.evidenceRef,findings:captionEvidence.findings.map(item=>({code:item.code,detail:item.detail}))},
  audio:{status:audioEvidence.status,summary:audioEvidence.summary,evidenceRef:audioEvidence.evidenceRef,findings:audioEvidence.findings.map(item=>({code:item.code,detail:item.detail}))},
  delivery:{status:deliveryEvidence.status,summary:deliveryEvidence.summary,evidenceRef:deliveryEvidence.evidenceRef,findings:deliveryEvidence.findings.map(item=>({code:item.code,detail:item.detail}))}
 }});
 const decisionLabel=report.decision==="blocked"?"Production blocked":report.decision==="ready_for_human_approval"?"Ready for human approval":"Review required";
 const decisionClass=report.decision==="blocked"?"failed":report.decision==="ready_for_human_approval"?"completed":"running";
 const checks=report.checks.map(item=>'<article class="timeline-quality-item '+(item.status==="blocked"?"error":item.status==="review"?"warning":item.status==="passed"?"success":"info")+'"><b>'+esc(item.label)+' · '+esc(item.status.replace("_"," "))+'</b><p>'+esc(item.summary)+'</p></article>').join("");
 const errorCount=findings.filter(item=>item.severity==="error").length;
 const warningCount=findings.filter(item=>item.severity==="warning").length;
 return '<section class="panel timeline-quality"><div class="timeline-panel-heading"><div><div class="eyebrow">EVIDENCE-BASED PRODUCTION GATE</div><h3>Production readiness</h3></div><span class="job-status '+decisionClass+'">'+decisionLabel+'</span></div>'+
 '<div class="creative-plan-meta"><span>'+report.counts.passed+'/'+report.counts.total+' required checks passed</span><span>'+report.counts.blocked+' blocked · '+report.counts.review+' review · '+report.counts.notRun+' not run</span></div>'+
 '<div class="timeline-quality-list">'+checks+'</div>'+
 (findings.length?'<div class="eyebrow" style="margin-top:16px">SEQUENCE FINDINGS · '+errorCount+' errors · '+warningCount+' warnings</div><div class="timeline-quality-list">'+findings.map(item=>'<article class="timeline-quality-item '+item.severity+'"><b>'+esc(item.title)+'</b><p>'+esc(item.detail)+'</p></article>').join("")+'</div>':'')+
 '<small class="muted">Sequence structure and source-media checks use the current timeline and saved FFprobe metadata. A source passes only when its probe contains readable streams, the required track stream exists and every used source range stays within probed duration. Full decode integrity, shot-engine compatibility, continuity, delivery conformance requires a current-revision master with a successful output probe; the gate compares container, codec, resolution, frame rate, duration and required audio against the sequence or explicit delivery profile. Caption readiness requires saved cue-level WebVTT validation for timing, overlaps, reading speed, line length and media-duration bounds. Audio readiness requires saved probe and FFmpeg signal-analysis evidence; clipping and near-full-scale peaks require review. Rights status is based only on explicit asset metadata attestations and supporting references; this is not independent legal verification. This report does not grant approval, submit a provider request or render media.</small></section>';
}
function cloudReviewPanel(){
 if(state.mode!=="cloud")return "";
 const clips=(state.timeline?.tracks||[]).flatMap(track=>track.clips.map(clip=>({clip,asset:state.assets.find(asset=>asset.id===clip.assetId)}))).filter(item=>item.asset);
 const uniqueAssets=[...new Map(clips.map(item=>[item.asset!.id,item.asset!])).values()];
 const options=uniqueAssets.map(asset=>'<option value="'+esc(asset.id)+'">'+esc(asset.name)+'</option>').join("");
 const rows=state.reviews.map(review=>{const current=review.assetId?state.assets.find(asset=>asset.id===review.assetId):null;const versionStatus=!review.assetSha256?"unbound":!current?"unavailable":String(current.sha256||"").toLowerCase()===review.assetSha256.toLowerCase()?"current":"changed";const versionLabel=versionStatus==="current"?"Asset version verified":versionStatus==="changed"?"Source changed · review old version":versionStatus==="unbound"?"Legacy review · version not recorded":"Source unavailable";return '<article class="timeline-history-row"><div><b>'+esc(review.decision.replaceAll("_"," "))+' · '+(review.frameNumber===null?"Project note":"Frame "+review.frameNumber)+'</b><small>'+esc(review.status)+' · '+esc(new Date(review.createdAt).toLocaleString())+' · '+esc(review.authorId.slice(0,8))+'</small><small class="review-version-state '+versionStatus+'">'+esc(versionLabel)+(review.assetSha256?' · SHA-256 '+esc(review.assetSha256.slice(0,12))+'…':'')+'</small><p>'+esc(review.body)+'</p></div><div class="timeline-history-actions">'+(review.status==="open"?'<button type="button" class="secondary" data-tl-review-resolve="'+esc(review.id)+'">Resolve</button>':'')+'</div></article>';}).join("");
 return '<section class="panel timeline-history"><div class="timeline-panel-heading"><div><div class="eyebrow">COLLABORATION · FRAME-ACCURATE REVIEW</div><h3>Review notes & decisions</h3></div><span class="muted">'+state.reviews.length+' comments</span></div><p class="muted">Comments are stored against the private project, exact timeline revision, source asset and frame. Reviewers can request changes; editors and authors can resolve their notes.</p>'+(state.reviewMessage?'<p class="notice">'+esc(state.reviewMessage)+'</p>':'')+(state.reviewLoading?'<p class="muted">Loading project reviews…</p>':'')+(rows||'<p class="muted">No review comments yet. Add the first frame-anchored note below.</p>')+(state.timeline&&uniqueAssets.length?'<form id="tl-review-create" class="form-grid"><label>Source asset<select name="assetId" required>'+options+'</select></label><label>Frame number<input name="frameNumber" type="number" min="0" max="100000000" value="'+Math.max(0,Math.round(state.playheadFrame))+'" required></label><label>Decision<select name="decision"><option value="comment">Comment</option><option value="request_changes">Request changes</option><option value="approve">Approve</option></select></label><label class="full">Review note<textarea name="body" rows="2" maxlength="10000" required placeholder="Describe the issue, requested change or approval…"></textarea></label><button class="primary">＋ Add frame-anchored review</button></form>':'<p class="muted">Add a source clip to the timeline before creating a frame-anchored review.</p>')+'</section>';
}
function renderCloudRenderOutput(){
 if(state.mode!=="cloud"||!state.cloudRenderOutputAssetId)return "";
 const asset=state.assets.find(item=>item.id===state.cloudRenderOutputAssetId);
 const sha=typeof asset?.metadata?.sha256==="string"?String(asset.metadata.sha256):"";
 return "<section id='cloud-render-output' class='panel timeline-quality'><div class='eyebrow'>VERIFIED CLOUD MASTER</div><h3>"+esc(state.cloudRenderOutputName||asset?.name||"Rendered master")+"</h3>"+(sha?"<code>SHA-256 · "+esc(sha)+"</code>":"")+(state.cloudRenderOutputUrl?"<video controls preload='metadata' style='width:100%;max-height:420px' src='"+esc(state.cloudRenderOutputUrl)+"'></video><p><a href='"+esc(state.cloudRenderOutputUrl)+"' target='_blank' rel='noopener noreferrer'>Open / download verified master</a></p>":"<button class='primary' data-tl-action='cloud-output-link'>Create private preview link</button><small class='muted'>A short-lived signed link is requested only when you choose to preview the output.</small>")+"</section>";
}
function renderCloudRenderHistory(){
 if(state.mode!=="cloud"||!state.cloudRenderJobs.length)return "";
 const queued=state.cloudRenderJobs.filter(job=>["queued","processing"].includes(job.status)).length,failed=state.cloudRenderJobs.filter(job=>["failed","blocked","cancelled"].includes(job.status)).length;
 return "<section id='cloud-render-history' class='panel timeline-quality'><div class='eyebrow'>DURABLE CLOUD RENDER HISTORY</div><h3>Recent master renders</h3><p id='cloud-render-refresh-status' class='muted' aria-live='polite'>"+esc(cloudRenderPollingStatus)+"</p><p class='creative-plan-meta'><span>"+queued+" active or queued</span><span>"+failed+" failed / blocked / cancelled</span><span>Refresh every 5 seconds while open</span></p>"+state.cloudRenderJobs.slice(0,10).map(job=>{
  const revision=Number(job.input?.timelineRevision)||0,created=job.created_at?new Date(job.created_at).toLocaleString():"",status=job.cancel_requested_at?"cancellation requested":String(job.status||"unknown");
  const ageMs=job.created_at?Date.now()-Date.parse(job.created_at):0,needsInspection=["queued","processing"].includes(job.status)&&Number.isFinite(ageMs)&&ageMs>10*60*1000;
  const mastering=job.output?.render?.audioMastering,measurement=mastering?.measurement,qc=mastering?.qualityControl;
  const masteringSummary=mastering?.applied?"<div class='timeline-quality-item info'><b>Audio mastering · "+esc(mastering.profile||"custom")+"</b><p>Measured "+esc(measurement?.integratedLoudness??"—")+" LUFS · LRA "+esc(measurement?.loudnessRange??"—")+" LU · true peak "+esc(measurement?.truePeak??"—")+" dBTP</p><span class='job-status'>"+(qc?.passed===true?"QC PASSED":qc?.passed===false?"QC NEEDS REVIEW":"QC UNKNOWN")+"</span></div>":"";
  const cancelButton=["queued","processing"].includes(job.status)&&!job.cancel_requested_at?"<button class='secondary' data-tl-cancel-job='"+esc(job.id)+"'>Cancel render</button>":"";
  return "<article class='timeline-quality-item info'><b>Revision "+revision+"</b><span class='job-status'>"+esc(status)+"</span><p>"+esc(created)+(job.progress!==undefined?" · "+Math.round(Number(job.progress)||0)+"%":"")+"</p>"+(needsInspection?"<small>Long-running job · inspect queue and worker health before submitting another render. This is an age warning, not proof of a stuck worker.</small>":"")+masteringSummary+(job.error?.message?"<small>"+esc(job.error.code||"RENDER_FAILED")+" · "+esc(job.error.message)+"</small>":"")+"<button class='secondary' data-tl-load-job='"+esc(job.id)+"'>Inspect render</button>"+cancelButton+"</article>";
 }).join("")+"</section>";
}
function currentStoryboardTimelinePlan():StoryboardTimelinePlan|null{
 const value=state.timeline?.metadata?.storyboardPlan;
 if(!value||typeof value!=="object")return null;
 try{return reflowStoryboardTimelinePlan(value as StoryboardTimelinePlan);}catch{return null;}
}
function storyboardTimelinePlanPanel(){
 const plan=currentStoryboardTimelinePlan();
 if(!plan||!state.timeline)return "";
 const authorizedAssetIds=state.assets.filter(asset=>asset.mediaType.startsWith("video/")).map(asset=>asset.id);
 const attachments=getStoryboardShotAssetAttachments(state.timeline,plan,authorizedAssetIds);
 const shots=plan.scenes.flatMap(scene=>scene.shots),attachedCount=shots.filter(shot=>attachments.get(shot.id)?.status==="attached").length;
 const reviewCount=shots.filter(shot=>["unavailable","ambiguous"].includes(attachments.get(shot.id)?.status||"")).length;
 const totalShots=shots.length;
 const status=reviewCount?"REVIEW ATTACHMENTS · "+reviewCount:attachedCount?"MEDIA ATTACHED · "+attachedCount+"/"+totalShots:"PLANNED · NO MEDIA ATTACHED";
 const attachmentSummary=attachedCount+" of "+totalShots+" shots have accessible video assets"+(reviewCount?" · "+reviewCount+" need attachment review":"")+".";
 return '<section class="panel storyboard-timeline-plan"><div class="timeline-panel-heading"><div><div class="eyebrow">STORYBOARD-TO-TIMELINE</div><h3>'+esc(plan.title)+'</h3><p class="muted">'+esc(plan.logline)+'</p></div><span class="status">'+esc(status)+'</span></div><div class="creative-plan-meta"><span>'+plan.scenes.length+' scenes</span><span>'+totalShots+' planned shots</span><span>'+attachedCount+' assets attached</span><span>'+plan.durationSeconds.toFixed(2)+' sec</span><span>'+plan.totalFrames+' frames @ '+plan.frameRate+' fps</span><span>'+esc(plan.aspectRatio)+'</span></div><p class="muted">'+esc(attachmentSummary)+' Attachment status is derived from exact storyboard shot IDs, the picture track and accessible private project assets; unrelated clips are never counted.</p>'+plan.scenes.map(scene=>'<article class="project"><div class="creative-plan-meta"><b>SCENE '+String(scene.number).padStart(2,"0")+' · '+esc(scene.title)+'</b><span>Starts at '+scene.startFrame+'f · '+scene.durationFrames+'f</span></div><p>'+esc(scene.purpose)+'</p>'+scene.shots.map(shot=>{const attachment=attachments.get(shot.id)||{status:"pending"},label=attachment.status==="attached"?"Asset attached · "+(attachment.clipName||attachment.assetId||"linked video"):attachment.status==="unavailable"?"Linked clip asset unavailable in this project":attachment.status==="ambiguous"?"Multiple clips reference this shot · review":"Asset pending";
 const shotDurationSeconds=shot.durationFrames/plan.frameRate;
 const attachableAssets=state.assets.filter(asset=>asset.mediaType.startsWith("video/")&&(state.mode!=="cloud"||asset.projectId===state.cloudProjectId)&&(!asset.projectId||state.mode==="cloud"||asset.projectId===state.timeline?.projectId)).filter(asset=>{const probe=asset.metadata?.probe as {format?:{duration?:unknown}}|undefined;const duration=Number(asset.metadata?.durationSeconds??probe?.format?.duration);return Number.isFinite(duration)&&duration>=shotDurationSeconds;});
 const attachmentControls=attachment.status==="pending"?
  '<form class="form-grid full storyboard-asset-attach" data-tl-attach-storyboard-shot="'+esc(shot.id)+'"><label>Attach existing project video<select name="assetId" required '+(attachableAssets.length?'':'disabled')+'><option value="">'+(attachableAssets.length?'Choose a verified video asset':'No sufficiently long, probed project videos available')+'</option>'+attachableAssets.map(asset=>'<option value="'+esc(asset.id)+'">'+esc(asset.name)+' · '+(Number(asset.metadata?.durationSeconds??((asset.metadata?.probe as {format?:{duration?:unknown}}|undefined)?.format?.duration)).toFixed(1))+'s</option>').join('')+'</select></label><button class="secondary" type="submit" '+(attachableAssets.length?'':'disabled')+'>Attach to planned shot</button>'+(attachableAssets.length?'':'<small class="muted">Import and probe a video at least '+shotDurationSeconds.toFixed(2)+' seconds long into this project first.</small>')+'</form>':'';
 return '<form class="timeline-quality-item info form-grid" data-tl-storyboard-shot="'+esc(shot.id)+'"><div class="creative-plan-meta full"><b>SHOT '+String(shot.number).padStart(2,"0")+' · '+esc(shot.shotType)+'</b><span>'+shot.startFrame+'f → '+(shot.startFrame+shot.durationFrames)+'f</span><span>'+esc(label)+'</span></div><label>Action<textarea name="action" rows="2" maxlength="600">'+esc(shot.action)+'</textarea></label><label>Shot type<input name="shotType" maxlength="100" value="'+esc(shot.shotType)+'"></label><label>Framing<input name="framing" maxlength="120" value="'+esc(shot.framing)+'"></label><label>Camera angle<input name="angle" maxlength="120" value="'+esc(shot.angle)+'"></label><label>Camera movement<input name="movement" maxlength="160" value="'+esc(shot.movement)+'"></label><label>Lens<input name="lens" maxlength="100" value="'+esc(shot.lens)+'"></label><label>Lighting<input name="lighting" maxlength="300" value="'+esc(shot.lighting)+'"></label><label>Duration (frames)<input name="durationFrames" type="number" min="1" max="'+(plan.frameRate*60)+'" value="'+shot.durationFrames+'"></label><label>Transition<select name="transitionOut">'+["cut","match_cut","dissolve","fade","sound_bridge","whip_pan","none"].map(value=>'<option value="'+value+'" '+(shot.transitionOut===value?'selected':'')+'>'+value.replaceAll("_"," ")+'</option>').join("")+'</select></label><label class="full">Visual prompt<textarea name="visualPrompt" rows="2" maxlength="1600">'+esc(shot.visualPrompt)+'</textarea></label><label class="full">Motion prompt<textarea name="motionPrompt" rows="2" maxlength="1000">'+esc(shot.motionPrompt)+'</textarea></label><label class="full">Negative prompt<textarea name="negativePrompt" rows="2" maxlength="600">'+esc(shot.negativePrompt)+'</textarea></label><label>Sound cue<input name="soundCue" maxlength="300" value="'+esc(shot.soundCue)+'"></label><label>Dialogue<textarea name="dialogue" rows="2" maxlength="500">'+esc(shot.dialogue)+'</textarea></label><label>Narration<textarea name="narration" rows="2" maxlength="500">'+esc(shot.narration)+'</textarea></label><label>Continuity in<input name="continuityIn" maxlength="300" value="'+esc(shot.continuityIn)+'"></label><label>Continuity out<input name="continuityOut" maxlength="300" value="'+esc(shot.continuityOut)+'"></label><label class="full">Proof / evidence reference<input name="proofReference" maxlength="300" value="'+esc(shot.proofReference)+'"></label><button class="secondary">Save planned shot</button></form>'+attachmentControls;}).join('')+'</article>').join('')+'</section>';
}
async function updateStoryboardTimelineShot(form:HTMLFormElement){
 const timeline=state.timeline,plan=currentStoryboardTimelinePlan(),shotId=form.dataset.tlStoryboardShot;
 if(!timeline||!plan||!shotId)return;
 const data=new FormData(form),durationFrames=Number(data.get("durationFrames"));
 if(!Number.isInteger(durationFrames)||durationFrames<1||durationFrames>plan.frameRate*60){state.message="Planned shot duration must be between one frame and sixty seconds.";paint();return;}
 const scenes=plan.scenes.map(scene=>({...scene,shots:scene.shots.map(shot=>shot.id!==shotId?shot:{
  ...shot,shotType:String(data.get("shotType")||"").slice(0,100),framing:String(data.get("framing")||"").slice(0,120),angle:String(data.get("angle")||"").slice(0,120),movement:String(data.get("movement")||"").slice(0,160),lens:String(data.get("lens")||"").slice(0,100),lighting:String(data.get("lighting")||"").slice(0,300),transitionOut:String(data.get("transitionOut")||"cut"),proofReference:String(data.get("proofReference")||"").slice(0,300),durationFrames,action:String(data.get("action")||"").slice(0,600),visualPrompt:String(data.get("visualPrompt")||"").slice(0,1600),
  motionPrompt:String(data.get("motionPrompt")||"").slice(0,1000),negativePrompt:String(data.get("negativePrompt")||"").slice(0,600),
  soundCue:String(data.get("soundCue")||"").slice(0,300),dialogue:String(data.get("dialogue")||"").slice(0,500),
  narration:String(data.get("narration")||"").slice(0,500),continuityIn:String(data.get("continuityIn")||"").slice(0,300),
  continuityOut:String(data.get("continuityOut")||"").slice(0,300)
 })}));
 let nextPlan:StoryboardTimelinePlan;
 try{nextPlan=reflowStoryboardTimelinePlan({...plan,scenes});}
 catch(error){state.message=error instanceof Error?error.message:"Storyboard timeline edit failed validation.";paint();return;}
 const sceneMarkers=nextPlan.scenes.map(scene=>({id:"storyboard-scene-"+scene.id,name:"Scene "+String(scene.number).padStart(2,"0")+" · "+scene.title,start:rational(scene.startFrame,plan.frameRate),note:scene.purpose}));
 const otherMarkers=timeline.markers.filter(marker=>!marker.id.startsWith("storyboard-scene-"));
 const after={...timeline,metadata:{...(timeline.metadata||{}),storyboardPlan:nextPlan},markers:[...otherMarkers,...sceneMarkers].sort((a,b)=>a.start.value/a.start.rate-b.start.value/b.start.rate)};
 const operation=createTimelineHistoryOperation(timeline,after,{label:"Edit planned storyboard shot",origin:"local"});
 if(!operation)return;
 state.timeline=applyTimelineHistoryOperation(timeline,operation,"forward");
 state.timelineHistory=recordTimelineHistory(state.timelineHistory,operation);
 state.message="Planned shot saved. Timeline reflowed to "+nextPlan.durationSeconds.toFixed(2)+" seconds; no media clip was created.";
 try{await persist();}catch(error){state.message=error instanceof Error?error.message:"Planned shot save failed.";}
 paint();
}
async function attachStoryboardAssetToShot(form:HTMLFormElement){
 const timeline=state.timeline,plan=currentStoryboardTimelinePlan(),shotId=form.dataset.tlAttachStoryboardShot;
 if(!timeline||!plan||!shotId)return;
 const assetId=String(new FormData(form).get("assetId")||"");
 const asset=state.assets.find(item=>item.id===assetId);
 if(!asset){state.message="Choose a video asset that is still available in this project.";paint();return;}
 try{
  if(state.mode==="cloud"&&(!state.cloudProjectId||asset.projectId!==state.cloudProjectId||timeline.projectId!==state.cloudProjectId))throw new Error("Only an asset and timeline from the currently selected cloud project can be linked.");
  if(state.mode==="local"&&asset.projectId&&asset.projectId!==timeline.projectId)throw new Error("The selected video belongs to a different project.");
  const probe=asset.metadata?.probe as {format?:{duration?:unknown}}|undefined;
  const sourceDurationSeconds=Number(asset.metadata?.durationSeconds??probe?.format?.duration);
  const after=attachStoryboardShotAsset(timeline,plan,shotId,{
   clipId:crypto.randomUUID(),assetId:asset.id,name:asset.name,mediaType:asset.mediaType,sourceDurationSeconds
  });
  const shot=plan.scenes.flatMap(scene=>scene.shots).find(item=>item.id===shotId);
  const operation=createTimelineHistoryOperation(timeline,after,{label:"Attach project video to storyboard shot",origin:"local"});
  if(!operation)throw new Error("The storyboard attachment produced no timeline change.");
  state.timeline=applyTimelineHistoryOperation(timeline,operation,"forward");
  state.timelineHistory=recordTimelineHistory(state.timelineHistory,operation);
  state.selectedTrack=plan.trackIds.picture;
  state.selectedClipId=state.timeline.tracks.find(track=>track.id===plan.trackIds.picture)?.clips.find(clip=>clip.metadata?.storyboardShotId===shotId)?.id||"";
  state.playheadFrame=shot?.startFrame||0;
  state.message="Video attached to storyboard shot. It is now a real editable timeline clip; save and render remain separate actions.";
  paint();
  try{await persist();state.message="Storyboard video attachment saved to the project timeline.";}
  catch(error){state.message=error instanceof Error?error.message:"Storyboard video attachment could not be saved.";}
 }catch(error){state.message=error instanceof Error?error.message:"Storyboard video attachment failed validation.";}
 paint();
}
async function addMediaSearchAssetToTimeline(assetId:string,startSeconds=0){
 if(!state.timeline)throw new Error("Create or open a timeline before placing media.");
 const asset=state.assets.find(item=>item.id===assetId);
 if(!asset)throw new Error("The selected search result is no longer in the accessible asset library.");
 if(state.mode==="cloud"&&asset.projectId!==state.cloudProjectId)throw new Error("Only assets from the selected private cloud project can be placed on this timeline.");
 const kind=asset.mediaType.startsWith("audio/")?"audio":asset.mediaType.startsWith("video/")||asset.mediaType.startsWith("image/")?"video":null;
 if(!kind)throw new Error("This asset type cannot be placed on an audio or video track.");
 const previous=structuredClone(state.timeline),previousHistory=state.timelineHistory;
 try{
  recordUndo();
  let track=state.timeline.tracks.find(item=>item.kind===kind&&!item.locked);
  if(!track){const nextTrack:TimelineTrack={id:crypto.randomUUID(),name:(kind==="video"?"Video ":"Audio ")+(state.timeline.tracks.filter(item=>item.kind===kind).length+1),kind,enabled:true,locked:false,clips:[]};state.timeline=addTrack(state.timeline,nextTrack);track=nextTrack;}
  const sourceFps=sourceRate(asset,kind);
  const probe=asset.metadata?.probe as {format?:{duration?:string}}|undefined;
  const declaredDuration=Number(asset.metadata?.durationSeconds??probe?.format?.duration),frameRate=fps();
  if(!Number.isFinite(startSeconds)||startSeconds<0)throw new Error("The transcript match timecode is invalid.");
  if(Number.isFinite(declaredDuration)&&declaredDuration>0&&startSeconds>=declaredDuration)throw new Error("The transcript match is outside the source asset duration.");
  const availableDuration=Number.isFinite(declaredDuration)&&declaredDuration>0?Math.max(1/frameRate,declaredDuration-startSeconds):5;
  const durationSeconds=Math.min(1800,availableDuration),durationFrames=Math.max(1,Math.round(durationSeconds*frameRate));
  const endFrame=Math.max(0,...state.timeline.tracks.flatMap(item=>item.clips.map(clip=>Math.ceil(clip.timelineStart.value/clip.timelineStart.rate*frameRate+clip.duration.value/clip.duration.rate*frameRate))));
  const clipId=crypto.randomUUID();
  state.timeline=addClip(state.timeline,track.id,{id:clipId,assetId:asset.id,name:asset.name,sourceRange:{start:rational(Math.round(startSeconds*sourceFps),sourceFps),duration:rational(durationFrames/frameRate*sourceFps,sourceFps)},timelineStart:rational(endFrame,frameRate),duration:rational(durationFrames,frameRate),enabled:true,metadata:{mediaSearchPlacement:true,searchQuery:state.mediaSearchQuery.slice(0,200)}});
  commitUndo("Add media search result");
  state.selectedTrack=track.id;state.selectedClipId=clipId;
  await persist();
  state.message="Added "+asset.name+" to "+track.name+" at "+(endFrame/frameRate).toFixed(2)+"s. The source asset remains unchanged.";
  paint();
 }catch(error){state.timeline=previous;state.timelineHistory=previousHistory;cancelPendingTimelineEdit();throw error;}
}
function renderMediaSearchPanel(){
 return '<section class="timeline-media-intelligence" style="margin-top:18px;padding:14px;border:1px solid var(--border);border-radius:12px"><div class="eyebrow">MEDIA INTELLIGENCE</div><h3>Find footage, dialogue & assets</h3><form id="tl-media-search"><label for="tl-media-search-query">Search accessible media</label><div class="row" style="gap:8px"><input id="tl-media-search-query" name="query" type="search" maxlength="200" value="'+esc(state.mediaSearchQuery)+'" placeholder="e.g. solar panels, customer interview, Kampala" required style="flex:1"><button class="secondary" type="submit">Search</button></div><small>Searches available filenames, tags, descriptions and transcript timestamps. Results stay within assets already accessible to this workspace; no external AI or paid indexing is called.</small></form><div id="tl-media-search-status" class="muted" aria-live="polite" style="margin:8px 0">'+esc(state.mediaSearchStatus)+'</div>'+(state.mediaSearchResults.length?'<div class="timeline-media-search-results">'+state.mediaSearchResults.map(hit=>'<article style="padding:10px 0;border-top:1px solid var(--border)"><div class="row" style="justify-content:space-between;gap:8px"><b>'+esc(hit.asset.name)+'</b><small>'+esc(hit.asset.mediaType)+'</small></div><p class="muted" style="margin:5px 0">'+esc(hit.snippet)+'</p><small>'+esc(hit.field==='transcript'?'Transcript match':hit.field==='name'?'Filename match':'Metadata match')+(hit.timeSeconds!==undefined?' · '+hit.timeSeconds.toFixed(2)+'s':'')+' · '+hit.matchedTerms.length+' matched terms</small>'+(hit.asset.mediaType.startsWith('video/')||hit.asset.mediaType.startsWith('audio/')||hit.asset.mediaType.startsWith('image/')?'<button type="button" class="secondary" data-tl-media-search-add="'+esc(hit.asset.id)+'" data-tl-media-search-time="'+(hit.timeSeconds!==undefined?String(hit.timeSeconds):"0")+'" style="margin-top:6px">＋ Add to timeline</button>':'<small class="muted">Not a playable timeline source</small>')+'</article>').join('')+'</div>':(state.mediaSearchQuery?'<small class="muted">No matching assets. Try fewer or different terms.</small>':''))+'</section>';
}
function renderCreativeDirectorPanel(){
 const plan=state.creativePlan,storyboard=state.storyboard;
 return '<section class="timeline-creative-director" style="margin-top:18px;padding:14px;border:1px solid var(--border);border-radius:12px"><div class="eyebrow">AI CREATIVE DIRECTOR</div><h3>Brief → direction → storyboard</h3><form id="tl-creative-director"><label>Project title</label><input name="title" maxlength="120" required value="'+esc(state.creativeBrief.title)+'" placeholder="Campaign or film title"><label>Creative brief</label><textarea name="brief" maxlength="5000" rows="4" required placeholder="Audience, problem, story, intended result and evidence available…">'+esc(state.creativeBrief.brief)+'</textarea><div class="form-grid"><div><label>Audience</label><input name="audience" maxlength="240" value="'+esc(state.creativeBrief.audience)+'" placeholder="Who is this for?"></div><div><label>Channel</label><input name="channel" maxlength="120" value="'+esc(state.creativeBrief.channel)+'" placeholder="YouTube, TikTok, broadcast…"></div><div><label>Visual style</label><input name="style" maxlength="160" value="'+esc(state.creativeBrief.style)+'" placeholder="Documentary, cinematic…"></div><div><label>Target runtime (seconds)</label><input name="targetDurationSeconds" type="number" min="15" max="1800" step="1" value="'+state.creativeBrief.targetDurationSeconds+'" required></div><div><label>Aspect ratio</label><select name="aspectRatio">'+["9:16","16:9","1:1","4:3","3:4","21:9"].map(ratio=>'<option '+(state.creativeBrief.aspectRatio===ratio?'selected':'')+'>'+ratio+'</option>').join('')+'</select></div><div><label>Frame rate</label><select name="frameRate">'+[24,25,30,50,60].map(rate=>'<option '+(state.creativeBrief.frameRate===rate?'selected':'')+'>'+rate+'</option>').join('')+'</select></div></div><button class="secondary wide" type="submit">Generate creative direction</button><small>Uses the configured server-side text gateway only after you approve the request. Token charges may apply. No media is generated or changed.</small></form><p class="muted" aria-live="polite">'+esc(state.creativeStatus)+'</p>'+(plan?'<div class="creative-direction-result"><h4>'+esc(plan.title)+'</h4><p><b>Creative promise</b> · '+esc(plan.creativePromise)+'</p><p><b>Strategic thesis</b> · '+esc(plan.strategicThesis)+'</p><h4>Story beats</h4><ol>'+((Array.isArray(plan.storyBeats)?plan.storyBeats:[]) as unknown[]).map(item=>'<li>'+esc(item)+'</li>').join('')+'</ol><h4>Creative routes</h4>'+((Array.isArray(plan.creativeRoutes)?plan.creativeRoutes:[]) as Array<Record<string,unknown>>).map(route=>'<p><b>'+esc(route.name)+'</b> · '+esc(route.angle)+'<br><small>'+esc(route.tradeoff)+'</small></p>').join('')+'<button type="button" class="secondary wide" data-tl-storyboard-compile>Compile editable storyboard</button></div>':'')+'<p class="muted" aria-live="polite">'+esc(state.storyboardStatus)+'</p>'+(storyboard?'<div class="creative-direction-result"><b>Storyboard ready</b><p>'+esc(Array.isArray(storyboard.scenes)?storyboard.scenes.length:0)+' scenes · '+esc(storyboard.durationSeconds)+' seconds · '+esc(storyboard.aspectRatio)+'</p>'+(state.mode==="cloud"&&state.cloudProjectId?'<button type="button" class="primary wide" data-tl-storyboard-create-timeline>Create planned cloud timeline</button>':'<small>Switch to a cloud project to save this storyboard as an editable planned timeline.</small>')+'</div>':'')+'</section>';
}
export function renderTimelineWorkspace(){
 return '<div id="timeline-workspace"><div class="timeline-toolbar"><label>Workspace <select id="tl-mode"><option value="local" '+(state.mode==="local"?"selected":"")+' >Local</option><option value="cloud" '+(state.mode==="cloud"?"selected":"")+' >Cloud project</option></select></label><label>Cloud project <select id="tl-cloud-project"><option value="">Select project</option>'+state.cloudProjects.map(p=>'<option value="'+esc(p.id)+'" '+(p.id===state.cloudProjectId?'selected':'')+'>'+esc(p.name)+'</option>').join("")+'</select></label><label>Saved sequence <select id="tl-saved-sequence"><option value="">Current sequence</option>'+(state.mode==="cloud"?state.cloudTimelines.map(t=>'<option value="'+esc(t.id)+'" '+(state.timeline?.id===t.id?'selected':'')+'>'+esc(t.name)+' · r'+t.revision+'</option>').join(""):state.timelines.map(t=>'<option value="'+esc(t.id)+'" '+(state.timeline?.id===t.id?'selected':'')+'>'+esc(t.name)+' · r'+t.revision+'</option>').join(""))+'</select></label><button class="secondary" data-tl-create-cloud>＋ New cloud timeline</button><button class="secondary" data-tl-action="undo" title="Undo · Ctrl/Cmd+Z" aria-keyshortcuts="Control+Z Meta+Z" '+(state.timelineHistory.undo.length?'':'disabled')+'>↶ Undo</button><button class="secondary" data-tl-action="redo" title="Redo · Ctrl/Cmd+Shift+Z" aria-keyshortcuts="Control+Shift+Z Meta+Shift+Z" '+(state.timelineHistory.redo.length?'':'disabled')+'>↷ Redo</button>'+(state.mode==="cloud"&&state.timeline?'<button class="secondary" data-tl-action="revision-history">Revision history</button>':'')+'<button class="secondary" data-tl-action="duplicate-variant">Duplicate as variant</button><button class="secondary" data-tl-action="compile-campaign-formats" '+(!state.timeline?'disabled':'')+'>'+(campaignFormatCompileBusy?'Creating formats…':'Create 4 campaign formats')+'</button><span class="runtime-status '+state.status+'"><i></i>'+esc(state.status==="ready"?"TIMELINE SAVED":state.status==="auth"?"SIGN IN REQUIRED":state.status==="offline"?"API OFFLINE":"LOADING")+'</span><button class="secondary" data-tl-action="refresh">↻ Refresh</button><button class="secondary" data-tl-action="export">Export OTIO JSON</button>'+(state.mediaJobId?'<button class="secondary" data-tl-action="media-job-check">Check media job</button>':'')+(state.mode==="cloud"?'<button class="secondary" data-tl-action="cloud-job-refresh">↻ Refresh render queue</button>':'')+(state.mode==="cloud"&&state.cloudRenderJobId?'<button class="secondary" data-tl-action="cloud-job">Check cloud render · '+esc(state.cloudRenderJobStatus||"queued")+'</button>':'')+''+(state.ffmpeg?'<button class="primary" data-tl-action="render">Render master MP4</button>':'<span class="muted">FFmpeg required for master render</span>')+'</div>'+
 (state.message?'<div class="notice">'+esc(state.message)+'</div>':'')+renderCloudRenderOutput()+renderCloudRenderHistory()+campaignDeliveryPanel()+intelligentEditSessionPanel()+revisionImpactPanel()+(state.recoveredDraft?'<section class="panel timeline-quality"><div class="eyebrow">BROWSER RECOVERY · '+(state.recoveryStatus==="conflict"?"REVISION CONFLICT":"UNSAVED DRAFT")+'</div><p>'+esc(state.recoveryStatus==="conflict"?"Recovered edits are based on server revision "+state.recoveredDraft.baseRevision+", while the current server revision is "+state.serverRevision+". The server timeline has not been replaced.":"Recovered unsaved edits from browser storage. Review them before continuing.")+'</p>'+(state.recoveryComparison?'<div class="timeline-quality-item info"><b>Change summary · server revision '+state.serverRevision+' → recovered draft</b><p>'+esc(state.recoveryComparison.summary)+'</p><small>'+state.recoveryComparison.addedMarkers+' markers added · '+state.recoveryComparison.removedMarkers+' removed · '+state.recoveryComparison.changedMarkers+' changed · track count '+(state.recoveryComparison.trackCountDelta>0?"+":"")+state.recoveryComparison.trackCountDelta+'</small></div>'+(state.recoveryComparison.changes.length?'<ul class="timeline-quality-list">'+state.recoveryComparison.changes.slice(0,32).map(change=>'<li><b>'+esc(change.kind.toUpperCase())+' · '+esc(change.clipName)+'</b><span> — '+esc(change.fields.join(", "))+'</span></li>').join("")+'</ul>':'<p class="muted">No clip-level differences were detected.</p>'):'')+'<div class="toolbar">'+(state.recoveryStatus==="conflict"?'<button class="primary" data-tl-action="restore-recovered-variant">Save recovered edits as a new variant</button>':'<button class="primary" data-tl-action="save-recovered-draft">Save recovered edits</button>')+'<button class="secondary" data-tl-action="discard-recovered-draft">Discard recovered draft</button></div></section>':"")+
 storyboardTimelinePlanPanel()+ '<div class="timeline-editor-grid"><section class="panel"><div class="eyebrow">SEQUENCE SETTINGS</div><h3>'+(state.timeline?esc(state.timeline.name):"No sequence loaded")+'</h3>'+
 '<form id="tl-create-template" class="timeline-template-form"><label>Start a sequence from a template</label><select name="templateId">'+TIMELINE_TEMPLATES.map(template=>'<option value="'+esc(template.id)+'">'+esc(template.name)+' · '+template.width+'×'+template.height+' · '+template.frameRate+' fps</option>').join("")+'</select><small>Creates an editable sequence with a suitable frame size, frame rate and track layout. No media or provider jobs are created.</small><button class="secondary wide">＋ Create from template</button></form><div class="eyebrow" style="margin-top:18px">CUSTOM TRACKS</div><form id="tl-add-track"><label>Track name</label><input name="name" required placeholder="Video 2 / Music / Captions"><label>Track type</label><select name="kind"><option value="video">Video</option><option value="audio">Audio</option><option value="overlay">Overlay</option><option value="caption">Captions</option></select><button class="secondary">＋ Add track</button></form>'+
 '<div class="eyebrow" style="margin-top:18px">WORKFLOW CAPTION HANDOFF</div><form id="tl-insert-workflow-caption"><label>Generated WebVTT caption asset</label><select name="assetId" required>'+state.assets.filter(asset=>asset.mediaType==="text/vtt"&&asset.name.toLowerCase().endsWith(".vtt")&&Number(asset.metadata?.durationSeconds)>0).map(asset=>'<option value="'+esc(asset.id)+'">'+esc(asset.name)+' · '+Number(asset.metadata?.durationSeconds).toFixed(1)+'s</option>').join("")+'</select><label>Insert at timeline time (seconds)</label><input name="startSeconds" type="number" min="0" max="604800" step="0.01" value="'+(state.playheadFrame/fps()).toFixed(2)+'"><small>Choose a WebVTT asset produced by the review-first caption workflow. The editor creates or reuses an unlocked caption lane; your source video and caption sidecar remain unchanged.</small><button class="secondary wide" type="submit" '+(state.assets.some(asset=>asset.mediaType==="text/vtt"&&asset.name.toLowerCase().endsWith(".vtt")&&Number(asset.metadata?.durationSeconds)>0)?"":"disabled")+'>＋ Insert captions into timeline</button></form>'+
 '<div class="eyebrow" style="margin-top:18px">CLOUD AUDIO MASTERING</div>'+(state.mode==="cloud"?'<form id="tl-audio-mastering" class="timeline-mastering-form"><label class="inline-check"><input name="enabled" type="checkbox" '+(state.timeline?.audioMastering?.enabled===true?'checked':'')+'> Enable loudness mastering</label><label class="inline-check"><input name="dualMono" type="checkbox" '+(state.timeline?.audioMastering?.dualMono===true?'checked':'')+'> Treat mono sources as dual-mono</label><label>Mastering profile</label><select name="profile"><option value="web-podcast" '+(state.timeline?.audioMastering?.profile!=="ebu-r128"&&state.timeline?.audioMastering?.profile!=="custom"?"selected":"")+ '>Web / Podcast (-16 LUFS)</option><option value="ebu-r128" '+(state.timeline?.audioMastering?.profile==="ebu-r128"?"selected":"")+ '>EBU R128 broadcast (-23 LUFS)</option><option value="custom" '+(state.timeline?.audioMastering?.profile==="custom"?"selected":"")+ '>Custom target</option></select><div class="form-grid"><div><label>Integrated loudness (LUFS)</label><input name="integratedLoudness" type="number" min="-70" max="-5" step="0.1" value="'+Number(state.timeline?.audioMastering?.integratedLoudness??-16)+'" '+(state.timeline?.audioMastering?.profile==="custom"?"":"disabled")+' aria-describedby="tl-mastering-profile-help"></div><div><label>Loudness range (LU)</label><input name="loudnessRange" type="number" min="1" max="50" step="0.1" value="'+Number(state.timeline?.audioMastering?.loudnessRange??11)+'"></div><div><label>True peak (dBTP)</label><input name="truePeak" type="number" min="-9" max="0" step="0.1" value="'+Number(state.timeline?.audioMastering?.truePeak??-1.5)+'"></div></div><button class="secondary" type="submit">Save mastering settings</button><small id="tl-mastering-profile-help" class="muted">Applied by cloud rendering only. Web / Podcast targets -16 LUFS; EBU R128 targets -23 LUFS and enforces a maximum -1 dBTP ceiling. The integrated loudness target is editable only for Custom. LRA and true peak remain editable for every profile. After encoding, the renderer measures actual LUFS, LRA and true peak and reports delivery QC in the cloud render status.</small></form>':'<p class="muted">Switch to a cloud project to configure EBU R128 mastering. Local rendering is unchanged.</p>')+
 renderMediaSearchPanel()+renderCreativeDirectorPanel()+'<div class="eyebrow" style="margin-top:18px">ADD SOURCE CLIP</div><form id="tl-add-clip"><label>Source asset</label><select id="tl-asset-select" name="assetId" required>'+assetOptions()+'</select><label>Destination track</label><select name="trackId">'+(state.timeline?.tracks.map(t=>'<option value="'+esc(t.id)+'">'+esc(t.name)+'</option>').join("")||"")+'</select><div class="form-grid"><div><label>Timeline start (frames)</label><input name="start" type="number" min="0" value="'+maxEnd()+'"></div><div><label>Source in (source frames)</label><input name="sourceIn" type="number" min="0" value="0"></div><div><label>Duration (timeline frames)</label><input name="duration" type="number" min="1" value="'+(fps()*5)+'"></div></div><button class="primary wide">＋ Place clip on timeline</button></form>'+
 '<form id="tl-detect-scenes"><div class="eyebrow" style="margin-top:18px">AI-ASSISTED SCENE DETECTION</div><label>Video clip to analyze</label><select name="clipId" required>'+(state.timeline?.tracks.filter(track=>track.kind==="video").flatMap(track=>track.clips.filter(clip=>state.assets.some(asset=>asset.id===clip.assetId&&asset.mediaType.startsWith("video/"))).map(clip=>'<option value="'+esc(clip.id)+'">'+esc(clip.name)+'</option>')).join("")||"")+'</select><small>Runs FFmpeg scene-change detection on the selected source, then adds review markers at detected cuts. It never splits, trims or deletes footage automatically.</small><button class="secondary wide" type="submit" '+(state.timeline?.tracks.some(track=>track.kind==="video"&&track.clips.some(clip=>state.assets.some(asset=>asset.id===clip.assetId&&asset.mediaType.startsWith("video/"))))?"":"disabled")+'>⌁ Detect scene changes and add markers</button></form>'+
 '<form id="tl-paper-edit" style="margin-top:18px"><div class="eyebrow">TRANSCRIPT PAPER EDIT</div><label>Source video clip</label><select name="clipId" required>'+(state.timeline?.tracks.filter(track=>track.kind==="video").flatMap(track=>track.clips.filter(clip=>state.assets.some(asset=>asset.id===clip.assetId&&asset.mediaType.startsWith("video/"))).map(clip=>'<option value="'+esc(clip.id)+'">'+esc(clip.name)+'</option>')).join("")||"")+'</select><label>Import SRT or WebVTT file</label><input id="tl-paper-edit-file" type="file" accept=".srt,.vtt,application/x-subrip,text/vtt"><small id="tl-paper-edit-file-status">Choose a .srt or .vtt file, or paste its contents below. Maximum 2 MiB and 5,000 cues.</small><label>Transcript (SRT or WebVTT)</label><textarea id="tl-paper-edit-transcript" name="transcript" rows="7" required maxlength="2097152" placeholder="WEBVTT&#10;&#10;00:00:00.000 --> 00:00:03.000&#10;Keep this moment in the edit."></textarea><label for="tl-paper-edit-search">Find moments in transcript</label><input id="tl-paper-edit-search" type="search" maxlength="120" placeholder="Search words or phrases…"><label for="tl-paper-edit-speaker">Filter by speaker</label><select id="tl-paper-edit-speaker"><option value="">All speakers</option></select><label for="tl-paper-edit-pause-threshold">Flag pauses longer than (seconds)</label><input id="tl-paper-edit-pause-threshold" type="number" min="0.1" max="30" step="0.1" value="0.75"><div id="tl-paper-edit-pauses" aria-live="polite" style="margin:8px 0;padding:10px;border:1px solid var(--border);border-radius:8px"></div><div id="tl-paper-edit-text-flags" aria-live="polite" style="margin:8px 0;padding:10px;border:1px solid var(--border);border-radius:8px"></div><div style="margin:8px 0;padding:10px;border:1px solid var(--border);border-radius:8px"><div class="row" style="align-items:center;justify-content:space-between;gap:8px"><strong>SHORT-FORM HIGHLIGHT FINDER</strong><select id="tl-paper-edit-target-duration" aria-label="Short-form target duration" style="max-width:110px"><option value="15">15 seconds</option><option value="30" selected>30 seconds</option><option value="45">45 seconds</option><option value="60">60 seconds</option></select><button type="button" class="secondary" data-tl-paper-highlights>Find highlights</button></div><small>Ranks dialogue moments using transcript structure and any existing scene-change markers. Suggestions are editorial starting points, not predictions of virality; audio energy is not measured by this pass.</small><div id="tl-paper-edit-highlights" aria-live="polite" style="margin-top:8px">Load a transcript to discover candidate short-form moments.</div></div><div class="row" style="gap:8px;margin-top:8px"><button type="button" class="secondary" data-tl-paper-select-all>Select all cues</button><button type="button" class="secondary" data-tl-paper-select-none>Clear selection</button><small id="tl-paper-edit-selection-status">Import or paste a transcript to review individual cues.</small></div><div id="tl-paper-edit-cues" role="group" aria-label="Transcript cue selection" style="max-height:240px;overflow:auto;border:1px solid var(--border);border-radius:8px;padding:8px"></div><small>Choose the dialogue moments to keep. Selected cues become separate editable clips on a new track. Source footage stays untouched. Constant-speed clips only.</small><button class="secondary wide" type="submit" '+(state.timeline?.tracks.some(track=>track.kind==="video"&&track.clips.some(clip=>state.assets.some(asset=>asset.id===clip.assetId&&asset.mediaType.startsWith("video/"))))?"":"disabled")+' >＋ Build paper edit from transcript</button></form>'+
 '<form id="tl-add-marker"><div class="eyebrow" style="margin-top:18px">REVIEW MARKER</div><label>Marker title</label><input name="name" required placeholder="Hook / transition / review note"><label>Position (frames)</label><input name="frame" type="number" min="0" value="0"><button class="secondary">＋ Add marker</button></form></section>'+
 '<section class="panel"><div class="timeline-panel-heading"><div><div class="eyebrow">MULTI-TRACK EDITOR</div><h3>Sequence timeline</h3></div><small>'+(state.timeline?.frameRate.numerator+"/"+state.timeline?.frameRate.denominator+" fps")+'</small></div>'+
 (state.timeline?timelineCanvas():'<div class="empty">Sign in and create a sequence to begin.</div>')+
 timelinePlaybackPanel()+clipInspector()+variantComparisonPanel()+timelineRevisionPanel()+cloudReviewPanel()+creativeTraceabilityPanel()+timelineQualityPanel()+
  '<div class="timeline-marker-list">'+(state.timeline?.markers.map(m=>'<span>◆ '+esc(m.name)+' · '+Math.round(m.start.value)+'f</span>').join("")||"No review markers yet.")+'</div></section></div>'+
 '<div class="notice">Master rendering supports synchronized audio, frame-accurate audio crossfades, video crossfades, directional wipes and slides, dip-to-black transitions, image/video overlays and SRT/VTT captions. Directional transition preview currently uses a dissolve approximation; final FFmpeg renders apply the selected transition exactly.</div></div>';
}
async function loadCloudReviews(){
 if(state.mode!=="cloud"||!state.cloudProjectId){state.reviews=[];return;}
 state.reviewLoading=true;
 try{
  const result=await apiRequest<{reviews:CloudReview[]}>("/api/cloud/reviews?projectId="+encodeURIComponent(state.cloudProjectId));
  state.reviews=result.reviews||[];state.reviewMessage="";
 }catch(error){
  state.reviewMessage=error instanceof Error?error.message:"Cloud review comments could not be loaded.";
 }finally{state.reviewLoading=false;}
}
async function refresh(){
 if(state.mode==="cloud"){
  const projects=await apiRequest<{projects:CloudProject[]}>("/api/cloud/projects");
  state.cloudProjects=projects.projects||[];
  if(!state.cloudProjectId||!state.cloudProjects.some(p=>p.id===state.cloudProjectId))state.cloudProjectId=state.cloudProjects[0]?.id||"";
  if(!state.cloudProjectId){state.assets=[];state.cloudTimelines=[];state.cloudRenderJobs=[];state.cloudRenderJobId="";state.cloudRenderJobStatus="";state.cloudRenderOutputAssetId="";state.cloudRenderOutputName="";state.cloudRenderOutputUrl="";state.timeline=null;state.reviews=[];state.message="Create a cloud project first, then select it here.";state.status="ready";return;}
  const query="?projectId="+encodeURIComponent(state.cloudProjectId);
  const [assets,timelines,jobs]=await Promise.all([
   apiRequest<{assets:Asset[]}>("/api/cloud/assets"+query),
   apiRequest<{timelines:CloudSavedTimeline[]}>("/api/cloud/timelines"+query),
   apiRequest<{jobs:CloudRenderJob[]}>("/api/cloud/jobs"+query+"&limit=20")
  ]);
  state.assets=assets.assets||[];state.cloudTimelines=timelines.timelines||[];state.cloudRenderJobs=jobs.jobs||[];state.timelines=[];
  if(state.timeline&&state.cloudTimelines.some(t=>t.id===state.timeline?.id)){
   const saved=state.cloudTimelines.find(t=>t.id===state.timeline?.id)!;state.timeline=saved.timeline;state.serverRevision=saved.revision;
  }else if(state.cloudTimelines.length){const saved=state.cloudTimelines[0];state.timeline=saved.timeline;state.serverRevision=saved.revision;}
  else state.timeline=null;
  const renderSelection=resolveCloudRenderSelection({
   timelineId:state.timeline?.id,
   timelineRevision:state.serverRevision,
   jobs:state.cloudRenderJobs,
   assets:state.assets
  });
  state.cloudRenderJobId=renderSelection.jobId;
  state.cloudRenderJobStatus=renderSelection.jobStatus;
  state.cloudRenderOutputAssetId=renderSelection.outputAssetId;
  state.cloudRenderOutputName=renderSelection.outputName;
  state.cloudRenderOutputUrl=renderSelection.outputUrl;
  if(state.timeline)ensureTimelineHistory();else resetTimelineHistory();state.ffmpeg=true;state.status="ready";state.message=state.timeline?"Cloud timeline loaded. Changes save to the selected private project.":"No saved cloud timeline yet. Create one to begin.";await loadVariantComparison();await loadCloudReviews();return;
 }
 const health=await apiRequest<{media:{ffmpeg:boolean}}>("/api/health");state.ffmpeg=health.media.ffmpeg;
 const [assetResponse,timelineResponse]=await Promise.all([apiRequest<{assets:Asset[]}>("/api/assets"),apiRequest<{timelines:SavedTimeline[]}>("/api/timelines")]);
 state.assets=assetResponse.assets;state.timelines=timelineResponse.timelines;
 if(state.timeline&&state.timelines.some(t=>t.id===state.timeline?.id)){
  const saved=await apiRequest<{timeline:SavedTimeline}>("/api/timelines/"+state.timeline.id);state.timeline=saved.timeline.document||state.timeline;state.serverRevision=saved.timeline.revision;
 }else if(state.timelines.length){
  const saved=await apiRequest<{timeline:SavedTimeline}>("/api/timelines/"+state.timelines[0].id);state.timeline=saved.timeline.document||null;state.serverRevision=saved.timeline.revision;
 }else{
  let timeline=createTimeline("","local-sequence","Untitled sequence",{numerator:24,denominator:1});
  timeline=addTrack(timeline,{id:crypto.randomUUID(),name:"Video 1",kind:"video",enabled:true,locked:false,clips:[]});
  timeline=addTrack(timeline,{id:crypto.randomUUID(),name:"Audio 1",kind:"audio",enabled:true,locked:false,clips:[]});
  const created=await apiRequest<{timeline:SavedTimeline}>("/api/timelines",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({name:timeline.name,timeline})});
  state.timeline=created.timeline.document||null;state.serverRevision=created.timeline.revision;
 }
 state.selectedTrack=state.timeline?.tracks[0]?.id||"";
 if(!state.timeline?.tracks.some(track=>track.clips.some(clip=>clip.id===state.selectedClipId)))state.selectedClipId="";
 if(state.timeline)ensureTimelineHistory();else resetTimelineHistory();state.status="ready";state.message="";await loadVariantComparison();
}
async function persist(){
 if(!state.timeline)return;
 const snapshot=structuredClone(state.timeline),mode=state.mode,expectedRevision=state.serverRevision;
 const timelineId=snapshot.id;
 const recoveryDraft=await saveRecoveryDraft("timeline-edit",snapshot,mode,expectedRevision);
 const otio=toOpenTimelineIo(snapshot);
 if(mode==="cloud"){
  const result=await retryTimelineSave<{timeline:CloudSavedTimeline}>({
   save:()=>apiRequest<{timeline:CloudSavedTimeline}>("/api/cloud/timelines/"+timelineId,{method:"PUT",headers:{"content-type":"application/json"},body:JSON.stringify({expectedRevision,timeline:snapshot,otio})}),
   reconcile:async()=>{
    const current=await apiRequest<{timeline:CloudSavedTimeline}>("/api/cloud/timelines/"+timelineId);
    if(current.timeline.revision===expectedRevision)return {kind:"retry"} as const;
    if(current.timeline.revision>expectedRevision&&await timelineContentMatches(snapshot,current.timeline.timeline,expectedRevision))
     return {kind:"committed",value:{timeline:current.timeline}} as const;
    return {kind:"conflict"} as const;
   },
   onRetry:attempt=>{state.message="The cloud save response was interrupted. The server revision was checked; retrying save ("+(attempt+1)+"/3)…";}
  });
  state.serverRevision=Math.max(state.serverRevision,result.timeline.revision);
  if(state.timeline?.id===timelineId)state.timeline={...state.timeline,revision:Math.max(state.timeline.revision,result.timeline.revision)};
  state.status="ready";state.message="Saved cloud revision "+result.timeline.revision+".";await completeRecoveryCheckpoint(recoveryDraft,result.timeline.revision);return;
 }
 const result=await retryTimelineSave<{revision:number}>({
  save:()=>apiRequest<{revision:number}>("/api/timelines/"+timelineId,{method:"PUT",headers:{"content-type":"application/json"},body:JSON.stringify({revision:expectedRevision,name:snapshot.name,timeline:snapshot,otio})}),
  reconcile:async()=>{
   const current=await apiRequest<{timeline:SavedTimeline}>("/api/timelines/"+timelineId);
   if(current.timeline.revision===expectedRevision)return {kind:"retry"} as const;
   if(current.timeline.revision>expectedRevision&&current.timeline.document&&await timelineContentMatches(snapshot,current.timeline.document,expectedRevision))
    return {kind:"committed",value:{revision:current.timeline.revision}} as const;
   return {kind:"conflict"} as const;
  },
  onRetry:attempt=>{state.message="The save response was interrupted. The server revision was checked; retrying save ("+(attempt+1)+"/3)…";}
 });
 state.serverRevision=Math.max(state.serverRevision,result.revision);
 if(state.timeline?.id===timelineId)state.timeline={...state.timeline,revision:Math.max(state.timeline.revision,result.revision)};
 state.status="ready";state.message="Saved revision "+result.revision+".";await completeRecoveryCheckpoint(recoveryDraft,result.revision);
}
export async function createCloudTimelineFromDocument(projectId:string,timeline:EditorialTimeline){
 if(!projectId.trim()||timeline.projectId!==projectId)throw new Error("The storyboard timeline must belong to the selected cloud project.");
 const validation=validateTimeline(timeline);
 if(!validation.valid)throw new Error("Storyboard timeline failed validation: "+validation.issues.map(issue=>issue.message).join(" "));
 if(!timeline.tracks.length)throw new Error("Storyboard timeline must include its planned picture, audio and caption tracks.");
 releaseTimelinePreview();
 state.mode="cloud";state.cloudProjectId=projectId;state.timeline=null;state.serverRevision=0;
 state.recoveredDraft=null;state.recoveryStatus="idle";state.playheadFrame=0;state.selectedClipId="";
 resetTimelineHistory(timeline.id);
 await refresh();
 if(state.cloudProjectId!==projectId||!state.cloudProjects.some(project=>project.id===projectId))throw new Error("The selected cloud project is not available to this account.");
 const result=await apiRequest<{timeline:CloudSavedTimeline}>("/api/cloud/timelines",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({projectId,name:timeline.name,timeline,otio:toOpenTimelineIo(timeline)})});
 state.timeline=result.timeline.timeline;state.serverRevision=result.timeline.revision;resetTimelineHistory(state.timeline.id);
  state.cloudTimelines=[result.timeline,...state.cloudTimelines.filter(item=>item.id!==result.timeline.id)];
 state.selectedTrack=timeline.tracks[0]?.id||"";state.selectedClipId="";state.status="ready";
 const generatedClipCount=timeline.tracks.reduce((count,track)=>count+track.clips.length,0);state.message=generatedClipCount>0?"Created a cloud timeline with "+generatedClipCount+" generated storyboard shot clip(s), scene/shot markers and source-asset lineage. Review the sequence before rendering.":"Created a new cloud timeline from the reviewed storyboard. Scene and shot markers are ready for editing; no media clips or provider jobs were created.";
 await loadVariantComparison();paint();
}

export async function addWorkflowVideoToCloudTimeline(input:{projectId:string;cloudAssetId:string;durationSeconds:number;workflowRunId?:string;provider?:string;model?:string}){
 const projectId=String(input.projectId||"").trim(),cloudAssetId=String(input.cloudAssetId||"").trim();
 if(!projectId||!cloudAssetId)throw new Error("A saved cloud project and generated cloud asset are required.");
 const durationSeconds=Number(input.durationSeconds);
 if(!Number.isFinite(durationSeconds)||durationSeconds<=0||durationSeconds>3600)throw new Error("The generated video duration is invalid.");
 releaseTimelinePreview();
 state.mode="cloud";state.cloudProjectId=projectId;
 await refresh();
 if(!state.cloudProjects.some(project=>project.id===projectId))throw new Error("The workflow project is not available in the cloud timeline workspace.");
 const asset=state.assets.find(item=>item.id===cloudAssetId);
 if(!asset||asset.projectId!==projectId||!asset.mediaType.startsWith("video/"))throw new Error("The generated video is not present in this project's private cloud asset library.");
 let timeline=state.timeline;
 if(!timeline){
  let created=createTimeline(projectId,crypto.randomUUID(),"AI generated sequence",{numerator:24,denominator:1});
  created=addTrack(created,{id:crypto.randomUUID(),name:"Video 1",kind:"video",enabled:true,locked:false,clips:[]});
  created=addTrack(created,{id:crypto.randomUUID(),name:"Audio 1",kind:"audio",enabled:true,locked:false,clips:[]});
  const saved=await apiRequest<{timeline:CloudSavedTimeline}>("/api/cloud/timelines",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({projectId,name:created.name,timeline:created,otio:toOpenTimelineIo(created)})});
  timeline=saved.timeline.timeline;state.timeline=timeline;state.serverRevision=saved.timeline.revision;
  state.cloudTimelines=[saved.timeline,...state.cloudTimelines.filter(item=>item.id!==saved.timeline.id)];
 }
 if(timeline.projectId!==projectId)throw new Error("The open timeline belongs to a different cloud project.");
 const existing=timeline.tracks.flatMap(track=>track.clips.map(clip=>({trackId:track.id,clip}))).find(item=>item.clip.assetId===cloudAssetId);
 if(existing){state.selectedTrack=existing.trackId;state.selectedClipId=existing.clip.id;state.message="This generated video is already on the open timeline.";paint();return {timelineId:timeline.id,clipId:existing.clip.id,alreadyPresent:true};}
 let videoTrack=timeline.tracks.find(track=>track.kind==="video"&&!track.locked);
 if(!videoTrack){
  const track:TimelineTrack={id:crypto.randomUUID(),name:"Video "+(timeline.tracks.filter(item=>item.kind==="video").length+1),kind:"video",enabled:true,locked:false,clips:[]};
  timeline=addTrack(timeline,track);videoTrack=track;
 }
 const fps=timeline.frameRate.numerator/timeline.frameRate.denominator;
 const endFrame=timeline.tracks.flatMap(track=>track.clips).reduce((end,clip)=>Math.max(end,
  Math.round(clip.timelineStart.value/clip.timelineStart.rate*fps)+Math.round(clip.duration.value/clip.duration.rate*fps)),0);
 const clipId=crypto.randomUUID();
 const clip=createGeneratedVideoClip({
  id:clipId,assetId:asset.id,name:asset.name,durationSeconds,frameRate:timeline.frameRate,startFrame:endFrame,
  metadata:{workflowRunId:String(input.workflowRunId||""),provider:String(input.provider||"runway"),model:String(input.model||"model-router"),cloudAssetId,cloudSha256:String(asset.sha256||"")}
 });
 const previous=state.timeline?structuredClone(state.timeline):null,previousHistory=state.timelineHistory;
  recordUndo();
 try{
  state.timeline=addClip(timeline,videoTrack.id,clip);commitUndo("Add generated video");
   state.selectedTrack=videoTrack.id;state.selectedClipId=clipId;
  await persist();
  state.message="Generated video added to the private cloud timeline at "+(endFrame/fps).toFixed(2)+" seconds. Load Preview to review the clip, then edit or render the sequence.";
  paint();
  return {timelineId:timeline.id,clipId,alreadyPresent:false};
 }catch(error){
  if(previous)state.timeline=previous;state.timelineHistory=previousHistory;cancelPendingTimelineEdit();
   throw error;
 }
}
async function createCloudTimeline(){
 if(state.mode!=="cloud"||!state.cloudProjectId)throw new Error("Select a cloud project before creating a timeline.");
 let timeline=createTimeline(state.cloudProjectId,crypto.randomUUID(),"Untitled cloud sequence",{numerator:24,denominator:1});
 timeline=addTrack(timeline,{id:crypto.randomUUID(),name:"Video 1",kind:"video",enabled:true,locked:false,clips:[]});
 timeline=addTrack(timeline,{id:crypto.randomUUID(),name:"Audio 1",kind:"audio",enabled:true,locked:false,clips:[]});
 const result=await apiRequest<{timeline:CloudSavedTimeline}>("/api/cloud/timelines",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({projectId:state.cloudProjectId,name:timeline.name,timeline,otio:toOpenTimelineIo(timeline)})});
 state.timeline=result.timeline.timeline;state.serverRevision=result.timeline.revision;resetTimelineHistory(state.timeline.id);state.selectedTrack=timeline.tracks[0].id;state.message="Cloud timeline created.";state.status="ready";await refresh();paint();
}
async function createFromTemplate(templateId:string){
 const template=TIMELINE_TEMPLATES.find(item=>item.id===templateId);
 if(!template)throw new Error("Choose a valid sequence template.");
 if(state.mode==="cloud"){
  if(!state.cloudProjectId)throw new Error("Select a cloud project before creating a sequence.");
  const timeline=createTimelineFromTemplate(templateId,state.cloudProjectId,crypto.randomUUID());
  const result=await apiRequest<{timeline:CloudSavedTimeline}>("/api/cloud/timelines",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({projectId:state.cloudProjectId,name:timeline.name,timeline,otio:toOpenTimelineIo(timeline)})});
  state.timeline=result.timeline.timeline;state.serverRevision=result.timeline.revision;
 }else{
  const timeline=createTimelineFromTemplate(templateId,"local-sequence",crypto.randomUUID());
  const result=await apiRequest<{timeline:SavedTimeline}>("/api/timelines",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({name:timeline.name,timeline})});
  state.timeline=result.timeline.document||timeline;state.serverRevision=result.timeline.revision;
 }
 resetTimelineHistory(state.timeline.id);state.selectedClipId="";state.selectedTrack=state.timeline.tracks[0]?.id||"";
 await refresh();
 state.message=template.name+" sequence created with "+template.tracks.length+" ready-to-use tracks. Add your source media to begin.";
 state.status="ready";paint();
}
async function refreshCloudRenderJobs(manual=false){
 if(cloudRenderPollingBusy||state.mode!=="cloud"||!state.cloudProjectId)return;
 if(!manual&&(document.visibilityState!=="visible"||!document.querySelector("#timeline-workspace")))return;
 cloudRenderPollingBusy=true;
 try{
  const query="?projectId="+encodeURIComponent(state.cloudProjectId)+"&limit=20";
  const response=await apiRequest<{jobs:CloudRenderJob[]}>("/api/cloud/jobs"+query);
  const next=Array.isArray(response.jobs)?response.jobs:[];
  const finished=hasCloudRenderJobFinished(state.cloudRenderJobs,next);
  state.cloudRenderJobs=next;
  if(finished){
   const assets=await apiRequest<{assets:Asset[]}>("/api/cloud/assets?projectId="+encodeURIComponent(state.cloudProjectId));
   state.assets=Array.isArray(assets.assets)?assets.assets:[];
   const selection=resolveCloudRenderSelection({timelineId:state.timeline?.id,timelineRevision:state.serverRevision,jobs:state.cloudRenderJobs,assets:state.assets});
   state.cloudRenderJobId=selection.jobId;
   state.cloudRenderJobStatus=selection.jobStatus;
   state.cloudRenderOutputAssetId=selection.outputAssetId;
   state.cloudRenderOutputName=selection.outputName;
   state.cloudRenderOutputUrl="";
   cloudRenderPollingStatus="Render job "+(selection.jobStatus||"updated")+" · asset metadata and master selection refreshed at "+new Date().toLocaleTimeString();
   const output=document.querySelector<HTMLElement>("#cloud-render-output");
   if(output)output.outerHTML=renderCloudRenderOutput();
   else if(state.cloudRenderOutputAssetId)document.querySelector("#cloud-render-history")?.insertAdjacentHTML("beforebegin",renderCloudRenderOutput());
  }else{
   cloudRenderPollingStatus="Live · updated "+new Date().toLocaleTimeString();
  }
  const history=document.querySelector<HTMLElement>("#cloud-render-history");
  if(history)history.outerHTML=renderCloudRenderHistory();
  else if(state.cloudRenderJobs.length){
   const editor=document.querySelector("#timeline-workspace .timeline-editor-grid");
   if(editor)editor.insertAdjacentHTML("beforebegin",renderCloudRenderHistory());
  }
  const action=document.querySelector<HTMLElement>('[data-tl-action="cloud-job"]');
  if(action&&state.cloudRenderJobId)action.textContent="Check cloud render · "+state.cloudRenderJobStatus;
 }catch(error){
  cloudRenderPollingStatus="Refresh unavailable · showing last known render status";
  const status=document.querySelector<HTMLElement>("#cloud-render-refresh-status");
  if(status)status.textContent=cloudRenderPollingStatus;
  if(manual){state.message=error instanceof Error?error.message:"Cloud render history could not be refreshed.";const notice=document.querySelector<HTMLElement>("#timeline-workspace .notice");if(notice)notice.textContent=state.message;}
 }finally{
  cloudRenderPollingBusy=false;
 }
}
function startCloudRenderPolling(){
 if(!cloudRenderPollingTimer)cloudRenderPollingTimer=setInterval(()=>{void refreshCloudRenderJobs();},5000);
 void refreshCloudRenderJobs();
}
export async function initTimelineWorkspace(){
 try{await requestPersistentBrowserStorage();await refresh();await restoreTimelineRecovery();}catch(error){state.status=error instanceof Error&&error.message.includes("Sign in")?"auth":"offline";state.message=error instanceof Error?error.message:"Timeline service unavailable.";}
 paint();
 startCloudRenderPolling();
}
function paint(){const root=document.querySelector<HTMLElement>("#timeline-workspace");if(root)root.outerHTML=renderTimelineWorkspace();if(state.previewLoaded){syncPreviewAtFrame(state.playheadFrame);updatePreviewDiagnostics();}}
async function applyHistoryAction(direction:"undo"|"redo"):Promise<void>{
 if(!state.timeline)return;
 const previous=structuredClone(state.timeline),previousHistory=state.timelineHistory;
 let result;
 try{result=direction==="undo"?undoTimelineHistory(state.timelineHistory,state.timeline):redoTimelineHistory(state.timelineHistory,state.timeline);}
 catch(error){state.message=error instanceof Error?error.message:"Timeline history operation was rejected.";paint();return;}
 if(!result){state.message=direction==="undo"?"There are no more local edits to undo.":"There are no local edits to redo.";paint();return;}
 state.timeline=result.timeline;state.timelineHistory=result.history;state.message=(direction==="undo"?"Undid ":"Redid ")+result.operation.label+"…";paint();
 try{await persist();state.message=(direction==="undo"?"Undo":"Redo")+" saved as a new timeline revision.";}
 catch(error){state.timeline=previous;state.timelineHistory=previousHistory;state.message=(error instanceof Error?error.message:"Timeline history change could not be saved.")+" The prior timeline and history remain intact.";state.status="offline";}
 paint();
}
async function runAction(action:HTMLElement){
 const type=action.dataset.tlAction||"";
 if(type==="send-to-luma-edit"){
  const assetId=String(action.dataset.tlAssetId||"");
  const durationSeconds=Number(action.dataset.tlSourceDuration);
  const asset=state.assets.find(item=>item.id===assetId);
  if(state.mode!=="cloud"||!state.cloudProjectId||!asset||asset.projectId!==state.cloudProjectId||!asset.mediaType.startsWith("video/")||![5,10].includes(durationSeconds)){
   state.message="Choose a verified private cloud video asset in this project with a source duration that rounds up to the published 5- or 10-second edit tier.";paint();return;
  }
  window.dispatchEvent(new CustomEvent("ev:timeline-luma-edit-requested",{detail:{projectId:state.cloudProjectId,sourceVideoAssetId:asset.id,durationSeconds,assetName:asset.name}}));
  state.message="Connecting the selected source to a Luma Edit workflow…";paint();return;
 }
 if(type==="send-to-luma-reframe"){
  const assetId=String(action.dataset.tlAssetId||"");
  const durationSeconds=Number(action.dataset.tlSourceDuration);
  const asset=state.assets.find(item=>item.id===assetId);
  if(state.mode!=="cloud"||!state.cloudProjectId||!asset||asset.projectId!==state.cloudProjectId||!asset.mediaType.startsWith("video/")||!Number.isSafeInteger(durationSeconds)||durationSeconds<2||durationSeconds>10){
   state.message="Choose a verified private cloud video asset in this project with a 2–10 second source duration.";paint();return;
  }
  window.dispatchEvent(new CustomEvent("ev:timeline-luma-reframe-requested",{detail:{projectId:state.cloudProjectId,sourceVideoAssetId:asset.id,durationSeconds,assetName:asset.name}}));
  state.message="Connecting the selected source to a Luma Reframe workflow…";paint();return;
 }
 if(type==="toggle-safe-area"){state.previewSafeAreaVisible=!state.previewSafeAreaVisible;paint();return;}
 if(type==="apply-caption-preset-track"){
  const form=document.querySelector<HTMLFormElement>("#tl-clip-inspector");
  const trackId=form?.dataset.track||"";
  const presetId=form?.querySelector<HTMLSelectElement>("#tl-caption-preset")?.value||"";
  const track=state.timeline?.tracks.find(item=>item.id===trackId);
  const preset=CAPTION_PRESETS.find(item=>item.id===presetId);
  if(!state.timeline||!track||track.kind!=="caption"||!preset){
   state.message="Select a caption clip and a valid style preset before applying it to the track.";paint();return;
  }
  if(track.locked){state.message="Unlock this caption track before applying a style preset.";paint();return;}
  if(track.clips.length===0){state.message="This caption track has no clips to style.";paint();return;}
  const previous=structuredClone(state.timeline),previousHistory=state.timelineHistory;
  const count=track.clips.length;
  try{
   recordUndo();
   track.clips=applyCaptionPresetToClips(track.clips,presetId);
   const validation=validateTimeline(state.timeline);
   if(!validation.valid)throw new Error(validation.issues[0]?.message||"The caption style would make this timeline invalid.");
   commitUndo("Apply "+preset.label+" to caption track");
   state.message="Applying "+preset.label+" to "+count+" caption clips…";paint();
   await persist();
   state.message="Applied "+preset.label+" to all "+count+" clips on "+track.name+". Undo restores the previous styles.";
  }catch(error){
   state.timeline=previous;state.timelineHistory=previousHistory;cancelPendingTimelineEdit();
   state.message=error instanceof Error?error.message:"Caption track preset could not be saved.";
  }
  paint();return;
 }
 if(type==="cloud-job-refresh"){void refreshCloudRenderJobs(true);return;}
 if(type==="save-recovered-draft"){
  try{await persist();state.recoveredDraft=null;state.recoveryServerSnapshot=null;state.recoveryComparison=null;state.message="Recovered edits saved as a new server revision.";}
  catch(error){state.message=error instanceof Error?error.message:"Recovered draft could not be saved.";}
  paint();return;
 }
 if(type==="discard-recovered-draft"){
  try{
   if(state.recoveredDraft)await recoveryStore().clearDraft(state.recoveredDraft.key);
   if(state.recoveryServerSnapshot)state.timeline=structuredClone(state.recoveryServerSnapshot);
   state.recoveredDraft=null;state.recoveryServerSnapshot=null;state.recoveryComparison=null;state.recoveryStatus="idle";
   state.message="Recovered browser draft discarded. The confirmed server timeline was restored unchanged.";
  }catch(error){state.message=error instanceof Error?error.message:"Could not discard recovered draft.";}
  paint();return;
 }
 if(type==="restore-recovered-variant"){
  if(!state.recoveredDraft){state.message="There is no recovered draft to restore.";paint();return;}
  const recovered=state.recoveredDraft,serverSnapshot=state.recoveryServerSnapshot;
  try{
   state.timeline=structuredClone(recovered.snapshot);await duplicateTimelineVariant();await recoveryStore().clearDraft(recovered.key);
   state.recoveredDraft=null;state.recoveryServerSnapshot=null;state.recoveryComparison=null;state.recoveryStatus="saved";
   state.message="Recovered edits saved as an independent timeline variant. The newer server revision was preserved.";
  }catch(error){
   if(serverSnapshot)state.timeline=structuredClone(serverSnapshot);
   state.message=error instanceof Error?error.message:"Recovered edits could not be saved as a variant.";
  }
  paint();return;
 }
 if(type==="preview-load"){releaseTimelinePreview();state.previewLoading=true;paint();try{await loadTimelinePreview();}catch(error){state.message=error instanceof Error?error.message:"Preview media could not be loaded.";}paint();return;}
 if(type==="preview-play"){try{await startTimelinePlayback();}catch(error){state.message=error instanceof Error?error.message:"Playback could not start.";}paint();return;}
 if(type==="preview-pause"){stopTimelinePlayback();syncPreviewAtFrame(state.playheadFrame);paint();return;}
 if(type==="preview-step-back"){stepTimelineFrame(-1);paint();return;}
 if(type==="preview-step-forward"){stepTimelineFrame(1);paint();return;}
 if(type==="refresh"){await refresh();paint();return;}
 if(type==="undo"||type==="redo"){await applyHistoryAction(type);return;}
 if(type==="revision-history"){try{await loadRevisionHistory();}catch(error){state.message=error instanceof Error?error.message:"Could not load revision history.";}paint();return;}
 if(type==="close-revision-history"){state.revisionHistoryOpen=false;state.historyCompareTimeline=null;state.historyComparison=null;paint();return;}
 if(type==="compare-revision"||type==="restore-revision"){
  if(state.mode!=="cloud"||!state.timeline){state.message="Open a cloud timeline to use revision history.";paint();return;}
  const revision=Number(action.dataset.revision);
  if(!Number.isSafeInteger(revision)||revision<1){state.message="Invalid timeline revision.";paint();return;}
  try{
   const result=await apiRequest<{revision:TimelineRevisionSnapshot}>("/api/cloud/timelines/"+encodeURIComponent(state.timeline.id)+"/revisions/"+revision);
   const snapshot=result.revision;
   if(type==="compare-revision"){
    state.historyCompareTimeline=snapshot.timeline;
    state.historyComparison=compareTimelineVariants(snapshot.timeline,state.timeline);
    state.selectedHistoryRevision=revision;
    state.message="Compared saved revision "+revision+" with current revision "+state.serverRevision+".";
   }else{
    if(revision===state.serverRevision){state.message="This is already the current revision.";paint();return;}
    if(!window.confirm("Restore revision "+revision+"? This creates a new revision and preserves the current version in history."))return;
    const current=state.timeline;
    state.timeline={...structuredClone(snapshot.timeline),id:current.id,projectId:current.projectId,name:current.name,revision:state.serverRevision,createdAt:current.createdAt,updatedAt:new Date().toISOString(),metadata:{...snapshot.timeline.metadata,restoredFromRevision:revision,restoredAt:new Date().toISOString()}};
    await persist();
    await refresh();
    await loadRevisionHistory();
    state.message="Restored revision "+revision+" as new revision "+state.serverRevision+". Previous revisions remain available.";
   }
  }catch(error){state.message=error instanceof Error?error.message:"Revision history action failed.";}
  paint();return;
 }

 if(type==="cloud-output-link"&&state.cloudRenderOutputAssetId){try{const result=await apiRequest<{url:string}>("/api/cloud/assets/"+state.cloudRenderOutputAssetId);state.cloudRenderOutputUrl=result.url;state.message="A short-lived private preview link is ready.";}catch(error){state.message=error instanceof Error?error.message:"Could not create a private master preview link.";}paint();return;}
 if(type==="cloud-job"&&state.cloudRenderJobId){try{const result=await apiRequest<{job:{id:string;status:string;progress?:number;output?:CloudTimelineJobOutput}}>("/api/cloud/jobs/"+state.cloudRenderJobId);state.cloudRenderJobStatus=result.job.status;const mastering=result.job.output?.render?.audioMastering,measurement=mastering?.measurement,qc=mastering?.qualityControl;const audioQc=mastering?.applied===true&&measurement?" · Audio QC "+(qc?.passed===true?"PASS":"REVIEW")+(Number.isFinite(measurement.integratedLoudness)?" · "+Number(measurement.integratedLoudness).toFixed(1)+" LUFS":"")+(Number.isFinite(measurement.loudnessRange)?" · LRA "+Number(measurement.loudnessRange).toFixed(1)+" LU":"")+(Number.isFinite(measurement.truePeak)?" · "+Number(measurement.truePeak).toFixed(1)+" dBTP":""):"";state.message="Cloud render "+result.job.status+" · "+Number(result.job.progress||0)+"%"+(result.job.output?.outputAsset?.id?" · output asset "+result.job.output.outputAsset.id:"")+audioQc;if(result.job.status==="succeeded")await refresh();}catch(error){state.message=error instanceof Error?error.message:"Could not refresh cloud render status.";}paint();return;}
 if(type==="render"){
  if(!state.timeline||!state.ffmpeg){state.message="FFmpeg is required to render a master file.";paint();return;}
  try{
   await persist();
   if(state.mode==="cloud"){const queued=await apiRequest<{job:{id:string;status:string}}>("/api/cloud/timelines/"+state.timeline.id+"/render",{method:"POST",headers:{"content-type":"application/json","idempotency-key":crypto.randomUUID()},body:JSON.stringify({})});state.cloudRenderJobId=queued.job.id;state.cloudRenderJobStatus=queued.job.status;}else await apiRequest("/api/jobs",{method:"POST",headers:{"content-type":"application/json","idempotency-key":crypto.randomUUID()},body:JSON.stringify({jobType:"timeline.render",timelineId:state.timeline.id,projectId:state.timeline.projectId||undefined})});
   state.message=state.mode==="cloud"?"Cloud master render queued. Check Cloud Projects for durable job status.":"Master render queued. Check Production Operations for progress and the finished MP4.";
   window.dispatchEvent(new Event("ev:jobs-updated"));
  }catch(error){state.message=error instanceof Error?error.message:"Render could not be queued.";}
  paint();return;
 }
 if(type==="duplicate-variant"){try{await duplicateTimelineVariant();}catch(error){state.message=error instanceof Error?error.message:"Could not create timeline variant.";}paint();return;} if(type==="approve-campaign-framing"){
  if(!state.timeline){state.message="Open a campaign timeline before approving framing.";paint();return;}
  const report=assessCampaignDeliveryPreflight(state.timeline);
  if(!report.canApprove){state.message=report.findings.find(item=>item.severity==="error")?.message||"Campaign framing is not ready for approval.";paint();return;}
  const previous=structuredClone(state.timeline),previousHistory=state.timelineHistory;
  recordUndo();
  const current=state.timeline.metadata?.campaignDelivery as Record<string,unknown>;
  const currentReview=(current.review&&typeof current.review==="object"?current.review:{}) as Record<string,unknown>;
  const currentExport=(current.export&&typeof current.export==="object"?current.export:{}) as Record<string,unknown>;
  state.timeline.metadata={
   ...(state.timeline.metadata||{}),
   campaignDelivery:{
    ...current,
    review:{...currentReview,required:true,status:"approved",approvedAt:new Date().toISOString()},
    export:{...currentExport,renderReady:false,status:"ready_to_render"}
   }
  };
  commitUndo("Approve campaign framing");
  try{await persist();state.message="Framing approval saved. The timeline is eligible for rendering, but no export has been rendered or certified yet.";}
  catch(error){state.timeline=previous;state.timelineHistory=previousHistory;cancelPendingTimelineEdit();state.message=error instanceof Error?error.message:"Framing approval could not be saved.";}
  paint();return;
 }
 if(type==="compile-campaign-formats"){try{await createCampaignFormatSet();}catch(error){state.message=error instanceof Error?error.message:"Campaign formats could not be created.";}paint();return;} 
 if(type==="media-job-check"&&state.mediaJobId){
  try{
   const result=await apiRequest<{job:{status:string;progress?:number;output?:{outputAsset?:{id:string;name?:string;sha256?:string};metadata?:{signalAnalysis?:{sceneChanges?:number[];unavailable?:{check?:string;reason?:string}[]}}};error?:{message?:string}}}>((state.mode==="cloud"?"/api/cloud/jobs/":"/api/jobs/")+state.mediaJobId);
   state.message="Media job "+result.job.status+" · "+Number(result.job.progress||0)+"%";
   if(result.job.status==="succeeded"){
    const kind=state.mediaJobType,clipId=state.mediaClipId;
    if(kind==="media.probe"){
     await refresh();
     const clip=state.timeline?.tracks.flatMap(track=>track.clips).find(item=>item.id===clipId);
     const asset=clip?state.assets.find(item=>item.id===clip.assetId):null;
     const jobMetadata=result.job.output?.metadata;
     const storedProbe=asset?.metadata?.probe as {signalAnalysis?:{sceneChanges?:number[];unavailable?:{check?:string;reason?:string}[]}}|undefined;
     const analysis=jobMetadata?.signalAnalysis||storedProbe?.signalAnalysis;
     const cuts=Array.isArray(analysis?.sceneChanges)?analysis.sceneChanges:[];
     if(!clip||!asset){state.message="Scene analysis completed, but the source clip is no longer on this timeline. No markers were inserted.";state.mediaJobId="";state.mediaJobType="";paint();return;}
     if(!Array.isArray(analysis?.sceneChanges)){
      const unavailable=analysis?.unavailable?.map(item=>item.check||item.reason).filter(Boolean).join(", ");
      state.message=unavailable?"Scene analysis unavailable: "+unavailable+". No markers were inserted.":"The worker returned no scene-analysis evidence. No markers were inserted.";
     }else{
      if(clip.speedCurve?.length){state.message="Scene markers are not auto-mapped for variable-speed clips yet. Analyze a constant-speed source clip to avoid inaccurate timecodes.";state.mediaJobId="";state.mediaJobType="";state.mediaClipId="";paint();return;}
      const sourceRate=Number(clip.sourceRange.start.rate);
      const sourceStartSeconds=Number(clip.sourceRange.start.value)/sourceRate;
      const sourceDurationSeconds=Number(clip.sourceRange.duration.value)/Number(clip.sourceRange.duration.rate);
      const frames=mapSceneChangesToTimelineFrames({
       sceneChanges:cuts,sourceStartSeconds,sourceDurationSeconds,
       timelineStartFrame:clip.timelineStart.value,timelineDurationFrames:clip.duration.value,
       timelineFps:fps(),playbackSpeed:Number(clip.speed||1),existingMarkerFrames:state.timeline?.markers.map(marker=>marker.start.value)||[]
      });
      if(frames.length){
       recordUndo();
       frames.forEach((frame,index)=>{state.timeline=addMarker(state.timeline!,{id:crypto.randomUUID(),name:"Scene cut "+String(index+1).padStart(2,"0")+" · "+clip.name,start:rational(frame,fps()),color:"YELLOW"});});
       commitUndo("Add detected scene markers");
       await persist();
       state.message=frames.length+" scene-change review markers added. Inspect each cut before splitting or changing the edit; source footage was not modified.";
      }else state.message="No new scene cuts were found inside the selected clip range. Existing markers and footage were left unchanged.";
     }
     state.mediaJobId="";state.mediaJobType="";state.mediaClipId="";
     paint();return;
    }
    const output=result.job.output?.outputAsset;if(!output?.id)throw new Error("The completed media job did not return an output asset.");
    await refresh();
    if(kind==="media.proxy"){
     const track=state.timeline?.tracks.find(item=>item.clips.some(clip=>clip.id===clipId)),clip=track?.clips.find(item=>item.id===clipId);
     if(!clip)throw new Error("The source clip is no longer in the selected timeline. The proxy remains in your asset library.");
     clip.metadata={...clip.metadata,proxyAssetId:output.id,proxyAssetName:output.name||"Editing proxy",proxyAssetSha256:output.sha256||"",proxyProfile:"timeline-preview-960p"};
     await persist();
     if(state.mode==="cloud"){
      const proxyAsset=state.assets.find(item=>item.id===output.id);
      if(!proxyAsset)throw new Error("The completed cloud proxy is not visible in the private asset library yet.");
      state.proxyPreviewUrl=await previewUrlForAsset(proxyAsset);
      state.message="Private cloud proxy generated, linked to this clip and verified for preview. Master renders still use the original source.";
     }else{
      const blob=await apiRequestBlob("/api/assets/"+encodeURIComponent(output.id)+"/file");
      if(state.proxyPreviewUrl)URL.revokeObjectURL(state.proxyPreviewUrl);
      state.proxyPreviewUrl=URL.createObjectURL(blob);
      state.message="Proxy generated, linked to this clip and loaded for preview. Master renders still use the original source.";
     }
    }else{
     if(state.mode==="cloud"){
      const thumbnailAsset=state.assets.find(item=>item.id===output.id);
      if(!thumbnailAsset)throw new Error("The completed private thumbnail is not visible in the asset library yet.");
      state.previewFrameUrl=await previewUrlForAsset(thumbnailAsset);
     }else{
      const blob=await apiRequestBlob("/api/assets/"+encodeURIComponent(output.id)+"/file");
      if(state.previewFrameUrl.startsWith("blob:"))URL.revokeObjectURL(state.previewFrameUrl);
      state.previewFrameUrl=URL.createObjectURL(blob);
     }
     state.message="Private source-frame thumbnail extracted and loaded into the clip preview.";
    }
    state.mediaJobId="";state.mediaJobType="";
   }else if(result.job.status==="failed"||result.job.status==="cancelled"){
    state.message=result.job.error?.message||("Media job "+result.job.status+".");state.mediaJobId="";state.mediaJobType="";
   }
  }catch(error){state.message=error instanceof Error?error.message:"Could not check media job.";}
  paint();return;
 }
 if(type==="preview-proxy"){
  const clip=state.timeline?.tracks.flatMap(track=>track.clips).find(item=>item.id===action.dataset.clip);
  const proxyId=typeof clip?.metadata?.proxyAssetId==="string"?clip.metadata.proxyAssetId:"";
  if(!proxyId){state.message="Generate a proxy before previewing this clip.";paint();return;}
  try{if(state.mode==="cloud"){const asset=state.assets.find(item=>item.id===proxyId);if(!asset)throw new Error("The private proxy asset is not available in this project.");state.proxyPreviewUrl=await previewUrlForAsset(asset);}else{const blob=await apiRequestBlob("/api/assets/"+encodeURIComponent(proxyId)+"/file");if(state.proxyPreviewUrl)URL.revokeObjectURL(state.proxyPreviewUrl);state.proxyPreviewUrl=URL.createObjectURL(blob);}state.mediaClipId=clip!.id;state.message="Proxy preview loaded. Original media remains the master-render source.";}catch(error){state.message=error instanceof Error?error.message:"Proxy preview could not be loaded."; }
  paint();return;
 }
 if(type==="generate-proxy"||type==="generate-frame-preview"){
  const timeline=state.timeline;
  if(state.mode==="cloud"){
   if(!timeline){state.message="Open a timeline before creating a proxy or frame preview.";paint();return;}
   const clipId=action.dataset.clip||"",clip=timeline.tracks.flatMap(track=>track.clips).find(item=>item.id===clipId),asset=clip?state.assets.find(item=>item.id===clip.assetId):null;
   if(!clip||!asset||!asset.mediaType.startsWith("video/")){state.message="Select a cloud video clip with an accessible source asset.";paint();return;}
   try{
    const frameInput=document.querySelector<HTMLInputElement>("#tl-preview-source-frame");
    const sourceFrame=Math.max(0,Math.min(100000000,Number(frameInput?.value??clip.sourceRange.start.value)||0));
    const seconds=Math.min(3600,sourceFrame/sourceRate(asset,"video"));
    const operation=type==="generate-proxy"?"proxy":"thumbnail";
    const queued=await apiRequest<{job:{id:string;status:string}}>("/api/cloud/assets/"+encodeURIComponent(asset.id)+"/media-jobs",{method:"POST",headers:{"content-type":"application/json","idempotency-key":crypto.randomUUID()},body:JSON.stringify(operation==="proxy"?{operation}:{operation,seconds})});
    state.mediaJobId=queued.job.id;state.mediaJobType=operation==="proxy"?"media.proxy":"media.thumbnail";state.mediaClipId=clipId;state.message=operation==="proxy"?"Private cloud editing proxy queued. Original source remains unchanged.":"Private cloud frame thumbnail queued.";
    window.dispatchEvent(new Event("ev:jobs-updated"));
   }catch(error){state.message=error instanceof Error?error.message:"Cloud preview job could not be queued.";}
   paint();return;
  }
  if(!timeline){state.message="Open a timeline before creating a proxy or frame preview.";paint();return;}
  const clipId=action.dataset.clip||"",clip=timeline.tracks.flatMap(track=>track.clips).find(item=>item.id===clipId),asset=clip?state.assets.find(item=>item.id===clip.assetId):null;
  if(!clip||!asset||!asset.mediaType.startsWith("video/")){state.message="Select a video clip with an accessible source asset.";paint();return;}
  try{
   const jobType=type==="generate-proxy"?"media.proxy":"media.thumbnail";
   const frameInput=document.querySelector<HTMLInputElement>("#tl-preview-source-frame");
   const sourceFrame=Math.max(0,Math.min(100000000,Number(frameInput?.value??clip.sourceRange.start.value)||0));
   const seconds=sourceFrame/sourceRate(asset,"video");
   const body=jobType==="media.proxy"?{jobType,sourceAssetId:asset.id,projectId:timeline.projectId||undefined,container:"mp4",videoCodec:"libx264",audioCodec:"aac",preset:"veryfast",proxyWidth:960,proxyCrf:28,proxyProfile:"timeline-preview-960p"}:{jobType,sourceAssetId:asset.id,projectId:timeline.projectId||undefined,seconds};
   const queued=await apiRequest<{job:{id:string;status:string}}>("/api/jobs",{method:"POST",headers:{"content-type":"application/json","idempotency-key":crypto.randomUUID()},body:JSON.stringify(body)});
   state.mediaJobId=queued.job.id;state.mediaJobType=jobType;state.mediaClipId=clipId;state.message=(jobType==="media.proxy"?"960p editing proxy":"Frame preview")+" queued. Use Check media job to attach or load the output.";
   window.dispatchEvent(new Event("ev:jobs-updated"));
  }catch(error){state.message=error instanceof Error?error.message:"Media job could not be queued.";}
  paint();return;
 }

 if(!state.timeline)return;
 const trackId=action.dataset.track||"",clipId=action.dataset.clip||"";
 if(type==="split"){
  recordUndo();const track=state.timeline.tracks.find(t=>t.id===trackId),clip=track?.clips.find(c=>c.id===clipId);if(!track||!clip){cancelPendingTimelineEdit();return;}
  const splitAt=Math.round(clip.timelineStart.value+clip.duration.value/2);
  state.timeline=splitClip(state.timeline,trackId,clipId,splitAt,crypto.randomUUID());commitUndo("Split clip");
 }else if(type==="trim"){recordUndo();state.timeline=trimClip(state.timeline,trackId,clipId,12,12);commitUndo("Trim clip");}
 else if(type==="move"){
  recordUndo();const from=state.timeline.tracks.findIndex(t=>t.id===trackId);const target=state.timeline.tracks[(from+1)%state.timeline.tracks.length];if(!target){cancelPendingTimelineEdit();return;}
  const clip=state.timeline.tracks[from].clips.find(c=>c.id===clipId);if(!clip){cancelPendingTimelineEdit();return;}
  const start=maxEnd()+12;state.timeline=moveClip(state.timeline,trackId,clipId,target.id,start);commitUndo("Move clip");
 }else if(type==="remove"){
  const track=state.timeline.tracks.find(item=>item.id===trackId),clip=track?.clips.find(item=>item.id===clipId);
  if(!track||!clip){state.message="The selected clip is no longer in this timeline.";paint();return;}
  if(!window.confirm("Delete “"+clip.name+"”? Other tracks and clip positions will stay unchanged. You can undo this edit."))return;
  try{recordUndo();state.timeline=removeClip(state.timeline,trackId,clipId);commitUndo("Delete clip");if(state.selectedClipId===clipId)state.selectedClipId="";}
  catch(error){cancelPendingTimelineEdit();state.message=error instanceof Error?error.message:"Clip deletion was rejected.";paint();return;}
 }else if(type==="move-track"){
  const direction=action.dataset.direction;
  if(direction!=="up"&&direction!=="down"){state.message="Choose a valid track direction.";paint();return;}
  try{recordUndo();state.timeline=moveTrack(state.timeline,trackId,direction);commitUndo("Move track");state.selectedTrack=trackId;}
  catch(error){cancelPendingTimelineEdit();state.message=error instanceof Error?error.message:"Track could not be reordered.";paint();return;}
 }else if(type==="remove-track"){
  const track=state.timeline.tracks.find(item=>item.id===trackId);
  if(!track){state.message="The selected track is no longer in this timeline.";paint();return;}
  if(!window.confirm("Remove track “"+track.name+"” and its clips from this timeline? Source assets remain in the asset library. You can undo this edit."))return;
  try{
   recordUndo();state.timeline=removeTrack(state.timeline,trackId);commitUndo("Remove track");
   if(state.selectedTrack===trackId||track.clips.some(clip=>clip.id===state.selectedClipId)){state.selectedTrack="";state.selectedClipId="";}
  }catch(error){cancelPendingTimelineEdit();state.message=error instanceof Error?error.message:"Track removal was rejected.";paint();return;}
 }else if(type==="export"){
  const content=JSON.stringify(toOpenTimelineIo(state.timeline),null,2);
  const blob=new Blob([content],{type:"application/json"}),url=URL.createObjectURL(blob),a=document.createElement("a");
  a.href=url;a.download=(state.timeline.name||"timeline").replace(/[^a-z0-9-_]/gi,"-")+".otio.json";a.click();URL.revokeObjectURL(url);return;
 }
 state.message="Saving timeline revision…";paint();
 try{await persist();if(type==="remove")state.message="Clip deleted. Other tracks and clip positions were left unchanged; Undo can restore it.";else if(type==="remove-track")state.message="Track removed from the timeline. Source assets remain in the asset library; Undo restores the track and clips.";else if(type==="move-track")state.message="Track order updated. Undo restores the previous lane order.";}catch(error){state.message=error instanceof Error?error.message:"Save failed.";state.status="offline";}paint();
}
document.addEventListener("submit",async event=>{
 const form=event.target as HTMLFormElement;
 if(form.id==="tl-edit-session-form"){
  event.preventDefault();
  if(state.mode!=="cloud"||!state.timeline||!state.cloudProjectId){state.editSessionStatus="Select an authorized cloud project and saved timeline first.";paint();return;}
  const data=new FormData(form),clipIds=data.getAll("clipIds").map(value=>String(value)),startSeconds=Number(data.get("startSeconds")),endSeconds=Number(data.get("endSeconds")),tool=String(data.get("tool")||""),prompt=String(data.get("prompt")||"").trim(),resolution=String(data.get("resolution")||"720p"),maxEstimatedUsd=Number(data.get("maxEstimatedUsd"));
  const selected=state.timeline.tracks.filter(track=>track.kind==="video").flatMap(track=>track.clips).filter(clip=>clipIds.includes(clip.id));
  const durations=selected.map(clip=>{const duration=clip.sourceRange?.duration||clip.duration;return Number(duration?.value)/Number(duration?.rate||1);});
  if(selected.length!==clipIds.length||selected.length<1||selected.length>100||durations.some(value=>!Number.isFinite(value)||value<2)||!Number.isFinite(startSeconds)||!Number.isFinite(endSeconds)||startSeconds<0||endSeconds<=startSeconds||endSeconds-startSeconds<2||endSeconds-startSeconds>30||durations.some(value=>endSeconds>value)||!prompt||prompt.length>1000||!Number.isFinite(maxEstimatedUsd)||maxEstimatedUsd<0.01||maxEstimatedUsd>100000){
   state.editSessionStatus="Check the selected shots, available source durations, 2–30 second edit range, prompt and estimate budget.";state.editSessionPlan=null;paint();return;
  }
  const timelineId=state.timeline.id,revision=state.serverRevision,sourceDurationSeconds=Math.min(...durations);
  state.editSessionPlan=null;state.editSessionTimelineId=timelineId;state.editSessionRevision=revision;state.editSessionStatus="Comparing verified editing routes and provider estimates for "+selected.length+" shot(s)…";paint();
  try{
   const result=await apiRequest<VideoEditSessionPlan>("/api/video-edit-session-plan",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({sourceDurationSeconds,resolution,maxEstimatedUsd,edits:selected.map(clip=>({id:crypto.randomUUID(),shotId:clip.id,tool,startSeconds,endSeconds,prompt}))})});
   if(state.timeline?.id!==timelineId||state.serverRevision!==revision){state.editSessionStatus="The timeline changed while planning. Refresh the timeline and preview again.";state.editSessionPlan=null;}
   else{state.editSessionPlan=result;state.editSessionTimelineId=timelineId;state.editSessionRevision=revision;state.editSessionStatus="Editing plan ready for "+selected.length+" shot(s). Review every route and cost before any separate execution approval.";}
  }catch(error){state.editSessionPlan=null;state.editSessionStatus=error instanceof Error?error.message:"Editing session planning failed.";}
  paint();return;
 }
 if(form.id==="tl-revision-impact-form"){
  event.preventDefault();
  if(state.mode!=="cloud"||!state.timeline||!state.cloudProjectId){state.revisionImpactStatus="Select an authorized cloud project and saved timeline first.";paint();return;}
  const data=new FormData(form),clipId=String(data.get("clipId")||""),changeRequest=String(data.get("changeRequest")||"").trim(),operation=String(data.get("operation")||"local-edit") as RevisionOperation;
  const clip=state.timeline.tracks.find(track=>track.kind==="video"&&track.clips.some(item=>item.id===clipId))?.clips.find(item=>item.id===clipId);
  if(!clip||!changeRequest){state.revisionImpactStatus="Choose a video shot and describe the requested change.";paint();return;}
  if(!["local-edit","replace-shot","structural-replan"].includes(operation)){state.revisionImpactStatus="Choose a supported revision operation.";paint();return;}
  const timelineId=state.timeline.id,revision=state.serverRevision;
  state.revisionImpactGraph=null;state.revisionImpactTimelineId=timelineId;state.revisionImpactStatus="Tracing authorized project assets and downstream production dependencies…";paint();
  try{
   const result=await apiRequest<{graph:RevisionImpactGraph;timelineId:string;timelineRevision:number}>("/api/cloud/timelines/"+encodeURIComponent(timelineId)+"/revision-impact",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({expectedRevision:revision,requestId:crypto.randomUUID(),changeRequest,changedArtifactIds:["shot:"+clipId],operation})});
   if(result.timelineId!==timelineId||result.timelineRevision!==state.serverRevision){state.revisionImpactStatus="The timeline changed while this preview was running. Refresh and preview again.";state.revisionImpactGraph=null;}
   else{state.revisionImpactGraph=result.graph;state.revisionImpactTimelineId=timelineId;state.revisionImpactStatus="Impact preview ready for saved revision r"+result.timelineRevision+" · no timeline changes made.";}
  }catch(error){
   state.revisionImpactGraph=null;
   state.revisionImpactStatus=error instanceof Error?error.message:"Revision impact preview failed.";
  }
  paint();return;
 }
 if(form.id==="tl-create-template"){event.preventDefault();const data=new FormData(form);void createFromTemplate(String(data.get("templateId")||"")).catch(error=>{state.message=error instanceof Error?error.message:"Template sequence creation failed.";paint();});return;}
 if(form.dataset.tlAttachStoryboardShot){event.preventDefault();void attachStoryboardAssetToShot(form);return;}
 if(form.dataset.tlStoryboardShot){event.preventDefault();void updateStoryboardTimelineShot(form);return;}
 if(form.id==="tl-media-search"){event.preventDefault();const query=String(new FormData(form).get("query")||"").trim();state.mediaSearchQuery=query;if(state.mode==="cloud"&&!state.cloudProjectId){state.mediaSearchResults=[];state.mediaSearchStatus="Select an authorized cloud project before searching private media.";paint();return;}if(query.length<2){state.mediaSearchResults=[];state.mediaSearchStatus="Enter at least two characters to search.";paint();return;}state.mediaSearchResults=rankMediaAssets(state.assets,query,{projectId:state.mode==="cloud"?state.cloudProjectId:undefined,limit:20});state.mediaSearchStatus=state.mediaSearchResults.length+" matching accessible asset(s) · "+(state.mode==="cloud"?"selected cloud project":"current local library");paint();return;}
 if(form.id==="tl-creative-director"){event.preventDefault();const data=new FormData(form);state.creativeBrief={title:String(data.get("title")||""),brief:String(data.get("brief")||""),audience:String(data.get("audience")||""),channel:String(data.get("channel")||""),style:String(data.get("style")||""),targetDurationSeconds:Number(data.get("targetDurationSeconds")||60),aspectRatio:String(data.get("aspectRatio")||"9:16"),frameRate:Number(data.get("frameRate")||30)};const input={title:state.creativeBrief.title,brief:state.creativeBrief.brief,audience:state.creativeBrief.audience,channel:state.creativeBrief.channel,style:state.creativeBrief.style,duration:state.creativeBrief.targetDurationSeconds+" seconds"};if(!window.confirm("Send this brief to the configured text model? Remote model usage may incur charges. No media will be generated."))return;state.creativeStatus="Generating structured creative direction…";paint();void apiRequest<{plan:Record<string,unknown>;model:string;usage?:{totalTokens?:number}|null}>("/api/creative/director",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({projectId:state.mode==="cloud"?state.cloudProjectId||undefined:state.timeline?.projectId||undefined,input})}).then(result=>{state.creativePlan=result.plan;state.storyboard=null;state.creativeStatus="Direction validated · "+result.model+(result.usage?.totalTokens?" · "+result.usage.totalTokens+" tokens":"");state.storyboardStatus="Review the direction, then compile a storyboard.";paint();}).catch(error=>{state.creativeStatus=error instanceof Error?error.message:"Creative direction is unavailable.";paint();});return;}
 if(!state.timeline)return;
 if(form.id==="tl-review-create"){
  event.preventDefault();
  if(state.mode!=="cloud"||!state.timeline||!state.cloudProjectId){state.reviewMessage="Select a saved cloud project timeline first.";paint();return;}
   const data=new FormData(form),assetId=String(data.get("assetId")||""),asset=state.assets.find(item=>item.id===assetId),assetSha256=String(asset?.sha256||"").toLowerCase(),frameNumber=Number(data.get("frameNumber")),body=String(data.get("body")||"").trim(),decision=String(data.get("decision")||"comment");
   if(!asset||!/^[a-f0-9]{64}$/.test(assetSha256)||!Number.isSafeInteger(frameNumber)||frameNumber<0||frameNumber>100000000||!body||body.length>10000||!["comment","approve","request_changes"].includes(decision)){state.reviewMessage="Choose a project source asset with a verified SHA-256, a valid frame and a review note.";paint();return;}
   state.reviewMessage="Saving review against timeline revision "+state.serverRevision+" and source fingerprint "+assetSha256.slice(0,12)+"…";paint();
   void apiRequest<{review:CloudReview}>("/api/cloud/reviews",{method:"POST",headers:{"content-type":"application/json","idempotency-key":"review-"+crypto.randomUUID()},body:JSON.stringify({projectId:state.cloudProjectId,assetId,assetSha256,timelineId:state.timeline.id,timelineRevision:state.serverRevision,frameNumber,body,decision})}).then(async()=>{await loadCloudReviews();state.reviewMessage="Frame-accurate review saved and bound to the exact source media version.";form.reset();paint();}).catch(error=>{state.reviewMessage=error instanceof Error?error.message:"Review could not be saved.";paint();});
  return;
 }
 if(form.id==="tl-audio-mastering"){
  event.preventDefault();
  if(state.mode!=="cloud"){state.message="Audio mastering controls are available for cloud rendering only.";paint();return;}
  const data=new FormData(form);
  let mastering;
  try{mastering=normalizeAudioMasteringSettings({enabled:data.get("enabled")==="on",profile:data.get("profile"),integratedLoudness:data.get("integratedLoudness"),loudnessRange:data.get("loudnessRange"),truePeak:data.get("truePeak"),dualMono:data.get("dualMono")==="on"});}
  catch(error){state.message=error instanceof Error?error.message:"Mastering settings are invalid.";paint();return;}
  recordUndo();state.timeline.audioMastering=mastering;commitUndo("Change audio mastering");
  state.message="Saving cloud audio mastering settings…";
  void persist().then(()=>{state.message="Cloud audio mastering settings saved to this timeline revision.";paint();}).catch(error=>{state.message=error instanceof Error?error.message:"Mastering settings could not be saved.";paint();});
  return;
 }
 if(form.id==="tl-detect-scenes"){
  event.preventDefault();
  const data=new FormData(form),clipId=String(data.get("clipId")||"");
  const clip=state.timeline.tracks.flatMap(track=>track.kind==="video"?track.clips:[]).find(item=>item.id===clipId);
  const asset=clip?state.assets.find(item=>item.id===clip.assetId):null;
  if(!clip||!asset||!asset.mediaType.startsWith("video/")){state.message="Choose an accessible video clip on the current timeline.";paint();return;}
  void (async()=>{
   try{
    const queued=state.mode==="cloud"
     ?await apiRequest<{job:{id:string;status:string}}>("/api/cloud/assets/"+encodeURIComponent(asset.id)+"/media-jobs",{method:"POST",headers:{"content-type":"application/json","idempotency-key":crypto.randomUUID()},body:JSON.stringify({jobType:"media.probe"})})
     :await apiRequest<{job:{id:string;status:string}}>("/api/jobs",{method:"POST",headers:{"content-type":"application/json","idempotency-key":crypto.randomUUID()},body:JSON.stringify({jobType:"media.probe",sourceAssetId:asset.id,projectId:state.timeline?.projectId||undefined})});
    state.mediaJobId=queued.job.id;state.mediaJobType="media.probe";state.mediaClipId=clip.id;
    state.message="Scene analysis queued. Check media job when FFmpeg finishes; detected cuts will become editable review markers.";
    window.dispatchEvent(new Event("ev:jobs-updated"));
   }catch(error){state.message=error instanceof Error?error.message:"Scene analysis could not be queued.";}
   paint();
  })();
  return;
 }
 if(form.id==="tl-paper-edit"){
  event.preventDefault();
  const selectedCueIndices=Array.from(form.querySelectorAll<HTMLInputElement>("[data-tl-paper-cue]:checked")).map(input=>Number(input.dataset.tlPaperCue));
  const data=new FormData(form),clipId=String(data.get("clipId")||""),transcript=String(data.get("transcript")||"");
  const sourceTrack=state.timeline.tracks.find(track=>track.kind==="video"&&track.clips.some(clip=>clip.id===clipId));
  const sourceClip=sourceTrack?.clips.find(clip=>clip.id===clipId);
  const asset=sourceClip?state.assets.find(item=>item.id===sourceClip.assetId):null;
  if(!sourceTrack||!sourceClip||!asset||!asset.mediaType.startsWith("video/")){state.message="Choose an accessible source video clip.";paint();return;}
  try{
   const cues=parseTranscriptInput(transcript);
   const next=createTranscriptPaperEditTrack(state.timeline,{
    sourceTrackId:sourceTrack.id,sourceClipId:sourceClip.id,newTrackId:crypto.randomUUID(),
    clipIdPrefix:crypto.randomUUID(),startFrame:Math.ceil(maxEnd()),selectedCueIndices,cues
   });
   recordUndo();state.timeline=next;commitUndo("Build transcript paper edit");
   state.message="Paper Edit created from "+selectedCueIndices.length+" selected transcript cues on a new track. The original source clip is unchanged.";
   void persist().then(paint).catch(error=>{state.message=error instanceof Error?error.message:"Paper Edit save failed.";paint();});
  }catch(error){state.message=error instanceof Error?error.message:"Paper Edit could not be built.";paint();}
  return;
 }
 if(form.id==="tl-insert-workflow-caption"){
  event.preventDefault();
  const data=new FormData(form),assetId=String(data.get("assetId")||"");
  const asset=state.assets.find(item=>item.id===assetId);
  const durationSeconds=Number(asset?.metadata?.durationSeconds);
  if(!asset||asset.mediaType!=="text/vtt"||!asset.name.toLowerCase().endsWith(".vtt")||!Number.isFinite(durationSeconds)||durationSeconds<=0){
   state.message="Choose a generated WebVTT caption asset with verified duration metadata.";paint();return;
  }
  const startSeconds=Number(data.get("startSeconds"));
  try{
   const next=insertWorkflowCaptionAsset(state.timeline,{id:crypto.randomUUID(),assetId:asset.id,name:asset.name,mediaType:asset.mediaType,durationSeconds,startSeconds,newTrackId:crypto.randomUUID()});
   recordUndo();state.timeline=next;commitUndo("Insert workflow captions");
   state.message="Caption sidecar inserted as an editable timeline caption clip. Choose a style preset, preview, then render to burn captions into the master.";
   void persist().then(paint).catch(error=>{state.message=error instanceof Error?error.message:"Caption timeline save failed.";paint();});
  }catch(error){state.message=error instanceof Error?error.message:"Caption insertion failed.";paint();}
  return;
 }
 if(form.id==="tl-add-track"){
  event.preventDefault();const data=new FormData(form),name=String(data.get("name")||"").trim(),kind=String(data.get("kind")||"video") as TimelineTrack["kind"];
  if(!name)return;
  recordUndo();state.timeline=addTrack(state.timeline,{id:crypto.randomUUID(),name,kind,enabled:true,locked:false,clips:[]});commitUndo("Add track");
  void persist().then(paint).catch(error=>{state.message=error.message;paint();});
 }
 if(form.id==="tl-add-clip"){
  event.preventDefault();const data=new FormData(form),assetId=String(data.get("assetId")||""),trackId=String(data.get("trackId")||"");
  const start=Math.max(0,Number(data.get("start"))||0),sourceIn=Math.max(0,Number(data.get("sourceIn"))||0),duration=Math.max(1,Number(data.get("duration"))||1);
  const asset=state.assets.find(a=>a.id===assetId);if(!asset)return;
  const destination=state.timeline.tracks.find(t=>t.id===trackId);
  if(destination?.kind==="audio"&&!asset.mediaType.startsWith("audio/")){alert("Audio tracks require audio assets.");return;}
  if(destination?.kind==="video"&&!asset.mediaType.startsWith("video/")&&!asset.mediaType.startsWith("image/")){alert("Video tracks require image or video assets.");return;}
  if(destination?.kind==="overlay"&&!asset.mediaType.startsWith("image/")){alert("Overlay tracks currently require still-image assets.");return;}
  if(destination?.kind==="caption"&&(!["text/plain","text/vtt"].includes(asset.mediaType)||!["srt","vtt"].includes(asset.name.toLowerCase().split(".").pop()||""))){alert("Caption tracks require an SRT or VTT text file.");return;}
  recordUndo();const sourceFps=sourceRate(asset,destination?.kind||"video");
  const sourceDuration=duration/fps()*sourceFps;
  try{state.timeline=addClip(state.timeline,trackId,{id:crypto.randomUUID(),assetId,name:asset.name,sourceRange:{start:rational(sourceIn,sourceFps),duration:rational(sourceDuration,sourceFps)},timelineStart:rational(start,fps()),duration:rational(duration,fps()),enabled:true});}
  catch(error){cancelPendingTimelineEdit();alert(error instanceof Error?error.message:String(error));return;}
   commitUndo("Add clip");void persist().then(paint).catch(error=>{state.message=error.message;paint();});
 }
 if(form.id==="tl-clip-inspector"){
  event.preventDefault();const data=new FormData(form),trackId=form.dataset.track||"",clipId=form.dataset.clip||"";
  const track=state.timeline.tracks.find(item=>item.id===trackId),clip=track?.clips.find(item=>item.id===clipId);if(!track||!clip)return;
  const asset=state.assets.find(item=>item.id===clip.assetId);if(!asset)return;
  const speedEditable=(track.kind==="video"&&asset.mediaType.startsWith("video/"))||(track.kind==="audio"&&asset.mediaType.startsWith("audio/"));
  const speedInput=data.get("speed"),speed=speedInput===null?Number(clip.speed??1):Math.max(0.25,Math.min(4,Number(speedInput)||1));
  if(speed!==1&&!(track.kind==="audio"&&asset.mediaType.startsWith("audio/")||track.kind==="video"&&asset.mediaType.startsWith("video/"))){alert("Speed changes require a video or audio source asset.");return;}
  let speedCurve:SpeedKeyframe[]|undefined;
  if(track.kind==="video"||track.kind==="audio"){
   if(!speedEditable)speedCurve=clip.speedCurve;
   else{
    const pointTimes=data.getAll("speedPointTime").map(value=>Number(value)),pointSpeeds=data.getAll("speedPointSpeed").map(value=>Number(value));
    if(pointTimes.length!==pointSpeeds.length){alert("Each speed keyframe needs both a time and speed.");return;}
    speedCurve=pointTimes.length?pointTimes.map((timeSeconds,index)=>({timeSeconds,speed:pointSpeeds[index]})):undefined;
   }
   if(speedCurve&&(speedCurve.length<2||speedCurve.length>64||speedCurve[0]?.timeSeconds!==0||speedCurve.some((point,index)=>!point||!Number.isFinite(point.timeSeconds)||!Number.isFinite(point.speed)||point.speed<0.25||point.speed>4||point.timeSeconds<0||(index>0&&point.timeSeconds<=speedCurve![index-1].timeSeconds)))){
    alert("Speed curves require 2–64 ordered keyframes, starting at zero, with speeds from 0.25× to 4×.");return;
   }
  }
  const originalTimeline=structuredClone(state.timeline);recordUndo();
  const start=Math.max(0,Number(data.get("start"))||0),duration=Math.max(1,Number(data.get("duration"))||1),sourceIn=Math.max(0,Number(data.get("sourceIn"))||0),sourceFps=sourceRate(asset,track.kind);
  const sourceDurationSeconds=integrateSpeedCurve(speedCurve,duration/fps(),speed);
  clip.name=String(data.get("name")||clip.name).trim()||clip.name;
  clip.timelineStart=rational(start,fps());clip.duration=rational(duration,fps());clip.speed=speed;
  if(track.kind==="video"||track.kind==="audio")clip.speedCurve=speedCurve;
  if(track.kind==="video"&&data.get("motionInterpolation")==="optical-flow"&&!(speed<1||(speedCurve||[]).some(point=>point.speed<1))){state.timeline=originalTimeline;cancelPendingTimelineEdit();alert("Optical-flow interpolation requires at least one slow-motion section below 1×.");return;}
  clip.sourceRange={start:rational(sourceIn,sourceFps),duration:rational(sourceDurationSeconds*sourceFps,sourceFps)};
  if(track.kind==="video"){
   if(["dip-to-black","crossfade","wipeleft","wiperight","wipeup","wipedown","slideleft","slideright","slideup","slidedown"].includes(String(data.get("transitionType")))&&data.get("transitionType")!=="")clip.transitionToNext={type:data.get("transitionType") as "dip-to-black"|"crossfade"|"wipeleft"|"wiperight"|"wipeup"|"wipedown"|"slideleft"|"slideright"|"slideup"|"slidedown",fadeFrames:Math.max(1,Math.min(240,Math.floor(Number(data.get("transitionFadeFrames"))||12)))};
   else delete clip.transitionToNext;
  }
  if(track.kind==="audio"){
   if(data.get("transitionType")==="crossfade")clip.transitionToNext={type:"crossfade",fadeFrames:Math.max(1,Math.min(240,Math.floor(Number(data.get("transitionFadeFrames"))||12)))};
   else delete clip.transitionToNext;
  }
  if(track.kind==="video"){const metadata:Record<string,unknown>={...clip.metadata,x:Math.max(-16384,Math.min(16384,Number(data.get("x"))||0)),y:Math.max(-16384,Math.min(16384,Number(data.get("y"))||0)),width:Math.max(16,Math.min(16384,Number(data.get("width"))||state.timeline!.width)),height:Math.max(16,Math.min(16384,Number(data.get("height"))||state.timeline!.height)),opacity:Math.max(0,Math.min(1,Number(data.get("opacity")??1))),rotation:Math.max(-3600,Math.min(3600,Number(data.get("rotation"))||0)),motionPlaybackMode:(data.get("motionPlaybackMode")==="loop"||data.get("motionPlaybackMode")==="ping-pong"?data.get("motionPlaybackMode"):"none"),motionKeyframes:clip.metadata?.motionKeyframes,timelineEffects:{brightness:Math.max(-0.5,Math.min(0.5,Number(data.get("effectBrightness"))||0)),contrast:Math.max(0.5,Math.min(2,Number(data.get("effectContrast"))||1)),saturation:Math.max(0,Math.min(2,Number(data.get("effectSaturation"))||1)),denoise:Math.max(0,Math.min(10,Number(data.get("effectDenoise"))||0)),sharpen:Math.max(0,Math.min(1,Number(data.get("effectSharpen"))||0))}};if(data.get("motionInterpolation")==="optical-flow")metadata.motionInterpolation="optical-flow";else delete metadata.motionInterpolation;clip.metadata=metadata;}
  if(track.kind==="audio"){clip.gainDb=Math.max(-60,Math.min(24,Number(data.get("gainDb"))||0));clip.pan=Math.max(-1,Math.min(1,Number(data.get("pan"))||0));}
   if(track.kind==="video"||track.kind==="audio"){
    const clipDurationSeconds=duration/fps();
    const fadeInSeconds=Math.max(0,Math.min(clipDurationSeconds,Number(data.get("fadeInSeconds"))||0));
    const fadeOutSeconds=Math.max(0,Math.min(clipDurationSeconds,Number(data.get("fadeOutSeconds"))||0));
    clip.metadata={...clip.metadata,fadeInSeconds,fadeOutSeconds};
   }
  if(track.kind==="overlay")clip.metadata={...clip.metadata,x:Math.max(-16384,Math.min(16384,Number(data.get("x"))||0)),y:Math.max(-16384,Math.min(16384,Number(data.get("y"))||0)),width:Math.max(16,Math.min(16384,Number(data.get("width"))||16)),height:Math.max(16,Math.min(16384,Number(data.get("height"))||16)),opacity:Math.max(0,Math.min(1,Number(data.get("opacity")??1))),rotation:Math.max(-3600,Math.min(3600,Number(data.get("rotation"))||0)),motionPlaybackMode:(data.get("motionPlaybackMode")==="loop"||data.get("motionPlaybackMode")==="ping-pong"?data.get("motionPlaybackMode"):"none"),motionKeyframes:clip.metadata?.motionKeyframes};
  if(track.kind==="caption")clip.metadata={...clip.metadata,presetId:String(data.get("captionPreset")||"")||undefined,fontName:String(data.get("fontName")||"DejaVu Sans").slice(0,48),fontSize:Math.max(12,Math.min(96,Number(data.get("fontSize"))||32)),primaryColor:/^#[0-9a-f]{6}$/i.test(String(data.get("primaryColor")||""))?String(data.get("primaryColor")):"#FFFFFF",alignment:Math.max(1,Math.min(9,Number(data.get("alignment"))||2)),backgroundMode:data.get("backgroundMode")==="none"?"none":"box",backgroundColor:/^#[0-9a-f]{6}$/i.test(String(data.get("backgroundColor")||""))?String(data.get("backgroundColor")):"#000000",backgroundOpacity:Math.max(0,Math.min(1,Number(data.get("backgroundOpacity")??0.68))),outline:Math.max(0,Math.min(8,Number(data.get("outline")??2))),shadow:Math.max(0,Math.min(8,Number(data.get("shadow")??1))),marginV:Math.max(0,Math.min(240,Number(data.get("marginV"))||42))};
  const previousTrace=readCreativeTrace(clip),creativeTrace={storyBeat:String(data.get("storyBeat")||"").trim().slice(0,120),purpose:String(data.get("purpose")||"").trim().slice(0,500),audiencePromise:String(data.get("audiencePromise")||"").trim().slice(0,300),proofReference:String(data.get("proofReference")||"").trim().slice(0,300),decisionNote:String(data.get("decisionNote")||"").trim().slice(0,500)},nextTrace=Object.values(creativeTrace).some(Boolean)?creativeTrace:null;
  const decisionHistory=appendCreativeDecision(readCreativeDecisionHistory(clip),previousTrace,nextTrace,crypto.randomUUID(),new Date().toISOString());
  const nextMetadata:Record<string,unknown>={...clip.metadata,creativeTraceHistory:decisionHistory};
  if(nextTrace)nextMetadata.creativeTrace=nextTrace;else delete nextMetadata.creativeTrace;
  clip.metadata=nextMetadata;
  const timelineValidation=validateTimeline(state.timeline);
  if(!timelineValidation.valid){
   state.timeline=originalTimeline;cancelPendingTimelineEdit();
    alert(timelineValidation.issues[0].message);
   return;
  }
  commitUndo("Edit clip properties");state.message="Saving clip properties…";void persist().then(paint).catch(error=>{state.message=error.message;paint();});
 }
 if(form.id==="tl-add-marker"){
  event.preventDefault();const data=new FormData(form);recordUndo();
   state.timeline=addMarker(state.timeline,{id:crypto.randomUUID(),name:String(data.get("name")),start:rational(Math.max(0,Number(data.get("frame"))||0),fps()),color:"YELLOW"});commitUndo("Add marker");
  void persist().then(paint).catch(error=>{state.message=error.message;paint();});
 }
});
document.addEventListener("keydown",event=>{
 if(!(event.ctrlKey||event.metaKey)||event.altKey)return;
 const target=event.target as HTMLElement|null;
 if(target?.closest("input,textarea,select,[contenteditable='true'],[contenteditable='']"))return;
 const key=event.key.toLowerCase();
 if(key==="z"){
  event.preventDefault();
  void applyHistoryAction(event.shiftKey?"redo":"undo");
 }else if(key==="y"){
  event.preventDefault();
  void applyHistoryAction("redo");
 }
});
document.addEventListener("visibilitychange",()=>{if(document.visibilityState==="visible")void refreshCloudRenderJobs();});
window.addEventListener("beforeunload",()=>{if(cloudRenderPollingTimer)clearInterval(cloudRenderPollingTimer);cloudRenderPollingTimer=null;});
function filterPaperEditCueSelection(){
 const query=(document.getElementById("tl-paper-edit-search") as HTMLInputElement|null)?.value.trim().toLocaleLowerCase()||"";
 const speaker=(document.getElementById("tl-paper-edit-speaker") as HTMLSelectElement|null)?.value||"";
 const rows=Array.from(document.querySelectorAll<HTMLElement>("[data-tl-paper-cue-row]"));
 let visible=0;
 rows.forEach(row=>{
  const textMatch=!query||row.textContent?.toLocaleLowerCase().includes(query)===true;
  const speakerMatch=!speaker||row.dataset.tlPaperSpeaker===speaker;
  const match=textMatch&&speakerMatch;
  row.hidden=!match;
  if(match)visible++;
 });
 const status=document.getElementById("tl-paper-edit-selection-status");
 if(status){
  const boxes=Array.from(document.querySelectorAll<HTMLInputElement>("[data-tl-paper-cue]"));
  const selected=boxes.filter(box=>box.checked).length;
  status.textContent=boxes.length+" cues · "+selected+" selected · "+visible+" shown";
 }
}
function renderTranscriptPauseAnalysis(){
 const transcript=document.getElementById("tl-paper-edit-transcript") as HTMLTextAreaElement|null;
 const pausePanel=document.getElementById("tl-paper-edit-pauses");
 if(!transcript||!pausePanel||!transcript.value.trim())return;
 try{
  const cues=parseTranscriptInput(transcript.value);
  const input=document.getElementById("tl-paper-edit-pause-threshold") as HTMLInputElement|null;
  const threshold=Number(input?.value||0.75);
  if(!Number.isFinite(threshold)||threshold<0.1||threshold>30){
   pausePanel.textContent="Enter a pause threshold between 0.1 and 30 seconds.";
   return;
  }
  const pauses=analyzeTranscriptPauses(cues,threshold);
  pausePanel.innerHTML=pauses.length
   ?'<strong>'+pauses.length+' pauses of '+threshold.toFixed(1)+'s or longer detected</strong><small style="display:block">These gaps between transcript cues are omitted when selected dialogue is assembled into the contiguous Paper Edit track.</small><ul style="margin:6px 0 0;padding-left:20px">'+pauses.slice(0,8).map(pause=>'<li>'+pause.start.toFixed(2)+'–'+pause.end.toFixed(2)+'s · '+pause.duration.toFixed(2)+'s</li>').join("")+(pauses.length>8?'<li>+'+(pauses.length-8)+' more pauses</li>':'')+'</ul>'
   :'<strong>No long gaps detected</strong><small style="display:block">No gaps of '+threshold.toFixed(1)+'s or longer were found between transcript cues.</small>';
 }catch{pausePanel.textContent="Pause analysis unavailable until the transcript is valid.";}
}
function renderTranscriptTextFlags(cues:ReturnType<typeof parseTranscriptInput>){
 const panel=document.getElementById("tl-paper-edit-text-flags");
 if(!panel)return;
 const flags=analyzeTranscriptText(cues);
 if(!flags.length){panel.innerHTML="<strong>No obvious filler words or repeated words detected.</strong><small style=\"display:block\">This is a text-only review; read the surrounding dialogue before deciding to omit anything.</small>";return;}
 panel.innerHTML="<strong>"+flags.length+" text-review flags</strong><small style=\"display:block\">Potential fillers and adjacent repeated words. These are suggestions, not automatic audio cuts.</small><ul style=\"margin:6px 0 0;padding-left:20px\">"+flags.slice(0,30).map(flag=>"<li><button type=\"button\" class=\"secondary\" data-tl-paper-flag-cue=\""+flag.cueIndex+"\">Cue "+(flag.cueIndex+1)+": "+esc(flag.kind==="filler"?"Filler · "+flag.token:"Repeated · "+flag.token)+"</button>"+(flag.occurrences>1?" ×"+flag.occurrences:"")+"</li>").join("")+(flags.length>30?"<li>+"+(flags.length-30)+" more flags</li>":"")+"</ul>";
}
function renderPaperEditCueSelection(){
 const transcript=document.getElementById("tl-paper-edit-transcript") as HTMLTextAreaElement|null;
 const list=document.getElementById("tl-paper-edit-cues");
 const status=document.getElementById("tl-paper-edit-selection-status");
 if(!transcript||!list||!status)return;
 if(!transcript.value.trim()){list.innerHTML="";const pausePanel=document.getElementById("tl-paper-edit-pauses");if(pausePanel)pausePanel.textContent="Pause analysis appears after a transcript is loaded.";const flagsPanel=document.getElementById("tl-paper-edit-text-flags");if(flagsPanel)flagsPanel.textContent="Filler-word and repetition review appears after a transcript is loaded.";status.textContent="Import or paste a transcript to review individual cues.";return;}
 try{
  const cues=parseTranscriptInput(transcript.value);
  renderTranscriptPauseAnalysis();
  renderTranscriptTextFlags(cues);
  const speakerSelect=document.getElementById("tl-paper-edit-speaker") as HTMLSelectElement|null;
  if(speakerSelect){
   const selectedSpeaker=speakerSelect.value;
   const speakers=Array.from(new Set(cues.map(cue=>cue.speaker).filter((value):value is string=>Boolean(value)))).sort((a,b)=>a.localeCompare(b));
   speakerSelect.innerHTML='<option value="">All speakers</option>'+speakers.map(name=>'<option value="'+esc(name)+'">'+esc(name)+'</option>').join("");
   if(speakers.includes(selectedSpeaker))speakerSelect.value=selectedSpeaker;
  }
  list.innerHTML=cues.map(cue=>'<label data-tl-paper-cue-row data-tl-paper-speaker="'+esc(cue.speaker||"")+'" style="display:flex;gap:8px;align-items:flex-start;padding:6px 2px;border-bottom:1px solid var(--border)"><input type="checkbox" data-tl-paper-cue="'+cue.index+'" checked style="margin-top:3px"><span><strong>'+String(cue.index+1)+'</strong> · '+cue.start.toFixed(2)+'–'+cue.end.toFixed(2)+'s'+(cue.speaker?'<br><small>'+esc(cue.speaker)+'</small>':'')+'<br>'+esc(cue.text)+'</span></label>').join("");
  status.textContent=cues.length+" cues · "+cues.length+" selected";
  filterPaperEditCueSelection();
 }catch(error){
  list.innerHTML="";
  const pausePanel=document.getElementById("tl-paper-edit-pauses");if(pausePanel)pausePanel.textContent="Pause analysis unavailable until the transcript is valid.";const flagsPanel=document.getElementById("tl-paper-edit-text-flags");if(flagsPanel)flagsPanel.textContent="Text review unavailable until the transcript is valid.";
  status.textContent=error instanceof Error?error.message:"Transcript preview unavailable.";
 }
}
document.addEventListener("input",event=>{
 const target=event.target as HTMLInputElement;
 if(target.id==="tl-paper-edit-transcript"){renderPaperEditCueSelection();return;}
 if(target.id==="tl-paper-edit-search"){filterPaperEditCueSelection();return;}
 if(target.id==="tl-paper-edit-pause-threshold"){renderTranscriptPauseAnalysis();return;}
 if(target.id==="tl-paper-edit-speaker"){filterPaperEditCueSelection();return;}
 if(target.id==="tl-audio-master-volume"){
  state.audioMasterVolume=Math.max(0,Math.min(1,Number(target.value)||0));
  state.audioPreviewEngine?.setMasterVolume(state.audioMasterVolume);
 }
});
document.addEventListener("change",async event=>{
 const target=event.target as HTMLInputElement|HTMLSelectElement;
 if(target.id==="tl-paper-edit-speaker"){filterPaperEditCueSelection();return;}
 if(target instanceof HTMLInputElement&&target.hasAttribute("data-tl-paper-cue")){
  const form=target.closest<HTMLFormElement>("#tl-paper-edit");
  if(form)filterPaperEditCueSelection();
  return;
 }
 if(target.id==="tl-paper-edit-file"){
  const file=(target as HTMLInputElement).files?.[0];
  if(!file)return;
  const status=document.getElementById("tl-paper-edit-file-status");
  const transcript=document.getElementById("tl-paper-edit-transcript") as HTMLTextAreaElement|null;
  try{
   if(!/\.(?:srt|vtt)$/i.test(file.name))throw new Error("Choose a .srt SubRip or .vtt WebVTT file.");
   if(file.size>2*1024*1024)throw new Error("Transcript exceeds the 2 MiB limit.");
   const content=await file.text();
   const cues=parseTranscriptInput(content);
   if(!transcript)throw new Error("Transcript editor is unavailable. Reopen the Timeline Editor and try again.");
   transcript.value=content;
   renderPaperEditCueSelection();
   if(status)status.textContent="Loaded "+file.name+" · "+cues.length+" validated cues. Choose the moments to keep, then build the paper edit.";
  }catch(error){
   if(status)status.textContent=error instanceof Error?error.message:"SRT or WebVTT file could not be imported.";
   (target as HTMLInputElement).value="";
  }
  return;
 }
 if(target.id==="tl-caption-preset"){
  const form=target.closest<HTMLFormElement>("#tl-clip-inspector");
  if(form&&target.value){const preset=applyCaptionPreset(target.value);for(const [key,value] of Object.entries(preset)){const field=form.elements.namedItem(key) as HTMLInputElement|HTMLSelectElement|null;if(field)field.value=String(value);}}
  return;
 }
 const captionForm=target.closest<HTMLFormElement>("#tl-clip-inspector");
 if(captionForm&&target.name&&["fontName","fontSize","primaryColor","alignment","backgroundMode","backgroundColor","backgroundOpacity","outline","shadow","marginV"].includes(target.name)){const preset=captionForm.querySelector<HTMLSelectElement>("#tl-caption-preset");if(preset)preset.value="";}
 if(target.name==="profile"&&target.form?.id==="tl-audio-mastering"){
  const loudness=target.form.querySelector<HTMLInputElement>('input[name="integratedLoudness"]');
  if(loudness){loudness.disabled=target.value!=="custom";loudness.setAttribute("aria-disabled",String(loudness.disabled));}
 }
 if(target.id==="tl-mode"){resetTimelineHistory();releaseTimelinePreview();state.mode=target.value==="cloud"?"cloud":"local";state.timeline=null;state.selectedClipId="";state.revisionHistoryOpen=false;state.revisionHistory=[];state.historyComparison=null;state.historyCompareTimeline=null;void refresh().then(paint).catch(error=>{state.status="offline";state.message=error instanceof Error?error.message:"Workspace unavailable.";paint();});}
 if(target.id==="tl-cloud-project"){resetTimelineHistory();releaseTimelinePreview();state.cloudProjectId=target.value;state.timeline=null;state.selectedClipId="";state.revisionHistoryOpen=false;state.revisionHistory=[];state.historyComparison=null;state.historyCompareTimeline=null;void refresh().then(paint).catch(error=>{state.status="offline";state.message=error instanceof Error?error.message:"Cloud project unavailable.";paint();});}
 if(target.id==="tl-saved-sequence"&&target.value){
  const saved=state.mode==="cloud"?state.cloudTimelines.find(t=>t.id===target.value):state.timelines.find(t=>t.id===target.value);
  if(saved){resetTimelineHistory(saved.id);releaseTimelinePreview();state.revisionHistoryOpen=false;state.revisionHistory=[];state.historyComparison=null;state.historyCompareTimeline=null;if(state.mode==="cloud"){const cloud=saved as CloudSavedTimeline;state.timeline=cloud.timeline;state.serverRevision=cloud.revision;void loadVariantComparison().then(paint);}
   else void apiRequest<{timeline:SavedTimeline}>("/api/timelines/"+saved.id).then(result=>{state.timeline=result.timeline.document||null;state.serverRevision=result.timeline.revision;void loadVariantComparison().then(paint);}).catch(error=>{state.message=error.message;paint();});}
 }
});
document.addEventListener("change",event=>{
 const target=event.target as HTMLSelectElement;
 if(target.id==="tl-asset-select"){
  const asset=state.assets.find(a=>a.id===target.value);
  const probe=asset?.metadata?.probe as {format?:{duration?:string}}|undefined;
  const duration=asset?.mediaType==="text/vtt"?Number(asset.metadata?.durationSeconds):Number(probe?.format?.duration);
  const input=document.querySelector<HTMLInputElement>('#tl-add-clip input[name="duration"]');
  if(input&&Number.isFinite(duration))input.value=String(Math.max(1,Math.floor(duration*fps())));
 }
});
function isTimelinePreviewMediaEvent(event:Event){
 const target=event.target;
 return (target instanceof HTMLMediaElement||target instanceof HTMLImageElement)&&Boolean(target.closest("#timeline-playback"));
}
document.addEventListener("waiting",event=>{
 if(!isTimelinePreviewMediaEvent(event))return;
 state.previewDiagnostics.stalls++;updatePreviewDiagnostics();
},true);
document.addEventListener("error",event=>{
 if(!isTimelinePreviewMediaEvent(event))return;
 const media=event.target as HTMLMediaElement,assetId=media.dataset.previewAsset||"";
 state.previewDiagnostics.errors++;
 const failedAsset=state.assets.find(asset=>asset.id===assetId);
 if(failedAsset&&shouldRetryTimelinePreviewUrl(state.mode,assetId,state.previewRefreshAttemptedAssetIds)){
  state.previewRefreshAttemptedAssetIds.push(assetId);
  delete state.previewAssetUrls[assetId];delete state.previewAssetUrlExpiresAt[assetId];
  void previewUrlForAsset(failedAsset).then(()=>paint()).catch(()=>fallbackToOriginalPreview(media));
  updatePreviewDiagnostics();return;
 }
 fallbackToOriginalPreview(media);
 updatePreviewDiagnostics();
},true);
function fallbackToOriginalPreview(media:HTMLMediaElement){
 if(media.dataset.previewProxy!=="true"){state.message="The original source preview could not be loaded after one signed-URL refresh. Check private asset access and media availability.";paint();return;}
 const clipId=media.dataset.previewClip||"",clip=state.timeline?.tracks.flatMap(track=>track.clips).find(item=>item.id===clipId);
 const source=clip?state.assets.find(asset=>asset.id===clip.assetId):undefined;
 const proxy=clip&&source?selectTimelinePreviewAsset(clip,source,state.assets):undefined;
 if(!source||!proxy||!shouldFallbackToTimelineSourcePreview(media.dataset.previewProxy==="true",source.id,proxy.id,state.previewUnavailableAssetIds))return;
 state.previewUnavailableAssetIds.push(proxy.id);state.previewDiagnostics.proxyFallbacks++;
 void previewUrlForAsset(source).then(()=>{state.message="Editing proxy unavailable; playback has fallen back to the original private source.";paint();}).catch(()=>{state.message="Both the linked proxy and original source could not be loaded. Check private asset access.";paint();});
}
document.addEventListener("input",event=>{
 const target=event.target as HTMLInputElement;
 if(target.name?.startsWith("bezier")){const form=target.closest<HTMLFormElement>("#tl-clip-inspector"),svg=form?.querySelector<SVGSVGElement>(".motion-bezier-graph");if(form&&svg){const read=(name:string,fallback:number)=>Number((form.elements.namedItem(name) as HTMLInputElement|null)?.value??fallback);updateMotionBezierGraph(svg,{x1:read("bezierX1",0.25),y1:read("bezierY1",0.1),x2:read("bezierX2",0.25),y2:read("bezierY2",1)});}}
 if(target.id==="tl-preview-seek"&&state.timeline&&state.previewLoaded){
  stopTimelinePlayback();syncPreviewAtFrame(Number(target.value));
  const output=document.querySelector<HTMLElement>("#tl-preview-time");if(output)output.textContent=formatPlaybackTime(state.playheadFrame);
 }
});
type MotionBezierDrag={pointerId:number;svg:SVGSVGElement;form:HTMLFormElement;index:1|2};
let motionBezierDrag:MotionBezierDrag|null=null;
function updateMotionBezierGraph(svg:SVGSVGElement,curve:{x1:number;y1:number;x2:number;y2:number}){
 const px=(x:number)=>18+264*x,py=(y:number)=>50-20*y;
 const line1=svg.querySelector<SVGLineElement>('[data-motion-bezier-line="1"]'),line2=svg.querySelector<SVGLineElement>('[data-motion-bezier-line="2"]'),path=svg.querySelector<SVGPathElement>("[data-motion-bezier-path]"),h1=svg.querySelector<SVGCircleElement>('[data-tl-bezier-handle="1"]'),h2=svg.querySelector<SVGCircleElement>('[data-tl-bezier-handle="2"]');
 if(line1){line1.setAttribute("x2",px(curve.x1).toFixed(1));line1.setAttribute("y2",py(curve.y1).toFixed(1));}
 if(line2){line2.setAttribute("x1","282");line2.setAttribute("y1","10");line2.setAttribute("x2",px(curve.x2).toFixed(1));line2.setAttribute("y2",py(curve.y2).toFixed(1));}
 if(path)path.setAttribute("d","M18 90 C"+px(curve.x1).toFixed(1)+" "+py(curve.y1).toFixed(1)+" "+px(curve.x2).toFixed(1)+" "+py(curve.y2).toFixed(1)+" 282 10");
 if(h1){h1.setAttribute("cx",px(curve.x1).toFixed(1));h1.setAttribute("cy",py(curve.y1).toFixed(1));}
 if(h2){h2.setAttribute("cx",px(curve.x2).toFixed(1));h2.setAttribute("cy",py(curve.y2).toFixed(1));}
}
document.addEventListener("pointerdown",event=>{
 const target=event.target as Element|null,handle=target?.closest<SVGCircleElement>("[data-tl-bezier-handle]"),svg=handle?.closest<SVGSVGElement>(".motion-bezier-graph"),form=svg?.closest<HTMLFormElement>("#tl-clip-inspector");
 if(!handle||!svg||!form)return;
 const index=Number(handle.dataset.tlBezierHandle);if(index!==1&&index!==2)return;
 motionBezierDrag={pointerId:event.pointerId,svg,form,index};svg.setPointerCapture(event.pointerId);event.preventDefault();
});
window.addEventListener("pointermove",event=>{
 const drag=motionBezierDrag;if(!drag||event.pointerId!==drag.pointerId)return;
 const rect=drag.svg.getBoundingClientRect();if(!rect.width||!rect.height)return;
 const x=Math.max(0,Math.min(1,((event.clientX-rect.left)/rect.width*300-18)/264)),y=Math.max(-2,Math.min(2,(50-(event.clientY-rect.top)/rect.height*110)/20));
 const read=(name:string,fallback:number)=>Number((drag.form.elements.namedItem(name) as HTMLInputElement|null)?.value??fallback);
 let x1=read("bezierX1",0.25),y1=read("bezierY1",0.1),x2=read("bezierX2",0.25),y2=read("bezierY2",1);
 if(drag.index===1){x1=Math.min(x,x2);y1=y;}else{x2=Math.max(x,x1);y2=y;}
 const values={bezierX1:x1,bezierY1:y1,bezierX2:x2,bezierY2:y2};
 for(const [name,value] of Object.entries(values)){const input=drag.form.elements.namedItem(name) as HTMLInputElement|null;if(input)input.value=value.toFixed(2);}
 updateMotionBezierGraph(drag.svg,{x1,y1,x2,y2});event.preventDefault();
});
const finishMotionBezierDrag=(event:PointerEvent)=>{if(motionBezierDrag&&event.pointerId===motionBezierDrag.pointerId)motionBezierDrag=null;};
window.addEventListener("pointerup",finishMotionBezierDrag);
window.addEventListener("pointercancel",finishMotionBezierDrag);
document.addEventListener("keydown",event=>{
 const key=event as KeyboardEvent,handle=(key.target as Element|null)?.closest<SVGCircleElement>("[data-tl-bezier-handle]"),svg=handle?.closest<SVGSVGElement>(".motion-bezier-graph"),form=svg?.closest<HTMLFormElement>("#tl-clip-inspector");
 if(!handle||!svg||!form||!["ArrowUp","ArrowDown","ArrowLeft","ArrowRight"].includes(key.key))return;
 const index=Number(handle.dataset.tlBezierHandle);if(index!==1&&index!==2)return;
 const read=(name:string,fallback:number)=>Number((form.elements.namedItem(name) as HTMLInputElement|null)?.value??fallback);
 let x1=read("bezierX1",0.25),y1=read("bezierY1",0.1),x2=read("bezierX2",0.25),y2=read("bezierY2",1);
 const delta=key.shiftKey?0.05:0.01;
 if(index===1){if(key.key==="ArrowLeft")x1=Math.max(0,x1-delta);if(key.key==="ArrowRight")x1=Math.min(x2,x1+delta);if(key.key==="ArrowUp")y1=Math.min(2,y1+delta);if(key.key==="ArrowDown")y1=Math.max(-2,y1-delta);}
 else{if(key.key==="ArrowLeft")x2=Math.max(x1,x2-delta);if(key.key==="ArrowRight")x2=Math.min(1,x2+delta);if(key.key==="ArrowUp")y2=Math.min(2,y2+delta);if(key.key==="ArrowDown")y2=Math.max(-2,y2-delta);}
 for(const [name,value] of Object.entries({bezierX1:x1,bezierY1:y1,bezierX2:x2,bezierY2:y2})){const input=form.elements.namedItem(name) as HTMLInputElement|null;if(input)input.value=value.toFixed(2);}
 updateMotionBezierGraph(svg,{x1,y1,x2,y2});key.preventDefault();
});
type SpeedCurveDrag={pointerId:number;svg:SVGSVGElement;trackId:string;clipId:string;index:number;duration:number;curve:SpeedKeyframe[];changed:boolean};
let speedCurveDrag:SpeedCurveDrag|null=null;
document.addEventListener("pointerdown",event=>{
 const target=event.target as Element|null,handle=target?.closest<SVGCircleElement>("[data-speed-curve-point]"),svg=handle?.closest<SVGSVGElement>("[data-speed-curve-graph]"),form=svg?.closest<HTMLFormElement>("#tl-clip-inspector");
 if(!handle||!svg||!form||!state.timeline)return;
 const track=state.timeline.tracks.find(item=>item.id===form.dataset.track),clip=track?.clips.find(item=>item.id===form.dataset.clip),index=Number(handle.dataset.speedCurvePoint);
 if(track?.kind!=="video"||!clip||!Number.isSafeInteger(index))return;
 const duration=clip.duration.value/clip.duration.rate,fallback=Number(clip.speed??1),curve=clip.speedCurve?.map(point=>({...point}))||[{timeSeconds:0,speed:fallback},{timeSeconds:duration,speed:fallback}];
 if(index<0||index>=curve.length)return;
 speedCurveDrag={pointerId:event.pointerId,svg,trackId:track.id,clipId:clip.id,index,duration,curve,changed:false};svg.setPointerCapture(event.pointerId);event.preventDefault();
});
window.addEventListener("pointermove",event=>{
 const drag=speedCurveDrag;if(!drag||event.pointerId!==drag.pointerId)return;const rect=drag.svg.getBoundingClientRect();if(!rect.width||!rect.height)return;
 const px=Math.max(12,Math.min(288,12+(event.clientX-rect.left)/rect.width*276)),py=Math.max(8,Math.min(68,8+(event.clientY-rect.top)/rect.height*60)),previous=drag.curve[drag.index];if(!previous)return;
 const time=(px-12)/276*drag.duration,speed=0.25+(68-py)/60*3.75,next=moveSpeedKeyframe(drag.curve,drag.index,time,speed,drag.duration),moved=next[drag.index];
 drag.curve=next;drag.changed=drag.changed||Math.abs(previous.timeSeconds-moved.timeSeconds)>0.00005||Math.abs(previous.speed-moved.speed)>0.005;
 const x=(value:number)=>12+Math.max(0,Math.min(1,value/Math.max(drag.duration,0.000001)))*276,y=(value:number)=>68-(Math.max(0.25,Math.min(4,value))-0.25)/3.75*60,line=drag.svg.querySelector<SVGPolylineElement>("[data-speed-curve-line]");
 if(line)line.setAttribute("points",drag.curve.map(point=>x(point.timeSeconds).toFixed(1)+","+y(point.speed).toFixed(1)).join(" "));
 drag.curve.forEach((point,index)=>{const circle=drag.svg.querySelector<SVGCircleElement>('[data-speed-curve-point="'+index+'"]');if(circle){circle.setAttribute("cx",x(point.timeSeconds).toFixed(1));circle.setAttribute("cy",y(point.speed).toFixed(1));circle.setAttribute("aria-valuenow",point.speed.toFixed(2));}});event.preventDefault();
});
const finishSpeedCurveDrag=(event:PointerEvent,commit:boolean)=>{
 const drag=speedCurveDrag;if(!drag||event.pointerId!==drag.pointerId)return;speedCurveDrag=null;
 if(commit&&drag.changed&&state.timeline){const track=state.timeline.tracks.find(item=>item.id===drag.trackId),clip=track?.clips.find(item=>item.id===drag.clipId);if(track&&clip)applySpeedCurveEdit(track,clip,drag.curve);}else if(!commit)paint();
};
window.addEventListener("pointerup",event=>finishSpeedCurveDrag(event,true));
window.addEventListener("pointercancel",event=>finishSpeedCurveDrag(event,false));
document.addEventListener("keydown",event=>{
 const keyEvent=event as KeyboardEvent;if(!["ArrowUp","ArrowDown","ArrowLeft","ArrowRight"].includes(keyEvent.key))return;
 const target=keyEvent.target as Element|null,handle=target?.closest<SVGCircleElement>("[data-speed-curve-point]"),svg=handle?.closest<SVGSVGElement>("[data-speed-curve-graph]"),form=svg?.closest<HTMLFormElement>("#tl-clip-inspector");
 if(!handle||!svg||!form||!state.timeline)return;
 const track=state.timeline.tracks.find(item=>item.id===form.dataset.track),clip=track?.clips.find(item=>item.id===form.dataset.clip),index=Number(handle.dataset.speedCurvePoint);if(track?.kind!=="video"||!clip||!Number.isSafeInteger(index))return;
 const duration=clip.duration.value/clip.duration.rate,fallback=Number(clip.speed??1),curve=clip.speedCurve?.map(point=>({...point}))||[{timeSeconds:0,speed:fallback},{timeSeconds:duration,speed:fallback}],point=curve[index];if(!point)return;
 const nextTime=point.timeSeconds+(keyEvent.key==="ArrowRight"?1/fps():keyEvent.key==="ArrowLeft"?-1/fps():0),nextSpeed=point.speed+(keyEvent.key==="ArrowUp"?0.05:keyEvent.key==="ArrowDown"?-0.05:0);
 const moved=moveSpeedKeyframe(curve,index,nextTime,nextSpeed,duration);keyEvent.preventDefault();applySpeedCurveEdit(track,clip,moved);
});
document.addEventListener("click",event=>{
 const flaggedCue=(event.target as HTMLElement).closest<HTMLElement>("[data-tl-paper-flag-cue]");
 if(flaggedCue){
  const cueIndex=flaggedCue.dataset.tlPaperFlagCue;
  const row=Array.from(document.querySelectorAll<HTMLElement>("[data-tl-paper-cue-row]")).find(item=>item.querySelector<HTMLInputElement>("[data-tl-paper-cue]")?.dataset.tlPaperCue===cueIndex);
  if(row){
   row.hidden=false;
   const checkbox=row.querySelector<HTMLInputElement>("[data-tl-paper-cue]");
   if(checkbox){checkbox.checked=true;checkbox.focus();}
   row.scrollIntoView({behavior:"smooth",block:"center"});
   const status=document.getElementById("tl-paper-edit-selection-status");
   if(status)status.textContent="Cue "+(Number(cueIndex)+1)+" selected for review. Confirm whether to keep or omit the complete cue.";
  }
  return;
 }
 const highlightAction=(event.target as HTMLElement).closest<HTMLElement>("[data-tl-paper-highlights]");
 if(highlightAction){
  const form=highlightAction.closest<HTMLFormElement>("#tl-paper-edit");
  const transcript=form?.querySelector<HTMLTextAreaElement>("#tl-paper-edit-transcript");
  const panel=form?.querySelector<HTMLElement>("#tl-paper-edit-highlights");
  if(!form||!transcript||!panel)return;
  try{
   const cues=parseTranscriptInput(transcript.value);
   const clipId=String(new FormData(form).get("clipId")||"");
   const sourceTrack=state.timeline?.tracks.find(track=>track.kind==="video"&&track.clips.some(clip=>clip.id===clipId));
   const sourceClip=sourceTrack?.clips.find(clip=>clip.id===clipId);
   const fpsValue=state.timeline?state.timeline.frameRate.numerator/state.timeline.frameRate.denominator:0;
   const sourceStart=sourceClip?sourceClip.sourceRange.start.value/sourceClip.sourceRange.start.rate:0;
   const timelineStart=sourceClip?sourceClip.timelineStart.value/sourceClip.timelineStart.rate:0;
   const speed=Number(sourceClip?.speed??1);
   const sceneChangeSeconds=state.timeline&&sourceClip&&fpsValue>0
    ?state.timeline.markers.filter(marker=>marker.name.startsWith("Scene cut ")&&marker.name.endsWith(" · "+sourceClip.name)).map(marker=>sourceStart+(marker.start.value/marker.start.rate-timelineStart)*speed).filter(value=>value>=sourceStart&&value<=sourceStart+sourceClip.sourceRange.duration.value/sourceClip.sourceRange.duration.rate)
    :[];
   const sourceAsset=sourceClip?state.assets.find(asset=>asset.id===sourceClip.assetId):undefined;
   const signalAnalysis=sourceAsset?.metadata?.signalAnalysis as {audioEnergySamples?:Array<{timeSeconds:number;rmsDbfs:number;peakDbfs?:number}>}|undefined;
   const audioEnergySamples=Array.isArray(signalAnalysis?.audioEnergySamples)?signalAnalysis.audioEnergySamples:[];
   const targetDurationSeconds=Number(form.querySelector<HTMLSelectElement>("#tl-paper-edit-target-duration")?.value||30);
   const candidates=suggestShortFormHighlights(cues,{targetDurationSeconds,maxCandidates:5,sceneChangeSeconds,audioEnergySamples});
   if(!candidates.length){panel.textContent="No suitable candidate windows were found. Try a longer transcript or adjust the transcript timestamps.";return;}
   panel.innerHTML='<strong>'+candidates.length+' ranked editorial suggestions</strong><div style="display:grid;gap:8px;margin-top:8px">'+candidates.map((candidate,index)=>
    '<article style="padding:8px;border:1px solid var(--border);border-radius:8px"><div><strong>Option '+(index+1)+' · '+candidate.score+'/100 editorial fit</strong><small> · '+candidate.durationSeconds.toFixed(1)+'s · source '+candidate.sourceStartSeconds.toFixed(1)+'–'+candidate.sourceEndSeconds.toFixed(1)+'s</small></div><p>'+esc(candidate.excerpt)+'</p>'+(candidate.audioEnergy?'<small>Measured audio · RMS '+candidate.audioEnergy.meanRmsDbfs+' dBFS · '+(candidate.audioEnergy.relativeToMedianDb>=0?'+':'')+candidate.audioEnergy.relativeToMedianDb+' dB vs source median · '+candidate.audioEnergy.sampleCount+' samples</small><br>':'')+'<small>'+candidate.reasons.map(esc).join(' · ')+'</small><div style="margin-top:6px"><button type="button" class="secondary" data-tl-paper-highlight-cues="'+candidate.cueIndices.join(',')+'">Select these '+candidate.cueIndices.length+' cues</button></div></article>'
   ).join('')+'</div><small style="display:block;margin-top:8px">Suggestions use transcript wording, cue timing, filler/repetition flags, detected scene markers and measured one-second RMS audio energy when available. Audio energy is a waveform measurement, not an engagement or virality prediction. '+(audioEnergySamples.length?audioEnergySamples.length+" measured audio samples were loaded.":"No measured audio-energy samples found; probe this source media to enable signal evidence.")+' Selecting a suggestion only checks cues; review them before building the new edit track.</small>';
  }catch(error){panel.textContent=error instanceof Error?error.message:"Short-form suggestions could not be generated.";}
  return;
 }
 const selectedHighlight=(event.target as HTMLElement).closest<HTMLElement>("[data-tl-paper-highlight-cues]");
 if(selectedHighlight){
  const form=selectedHighlight.closest<HTMLFormElement>("#tl-paper-edit");
  const indices=new Set((selectedHighlight.dataset.tlPaperHighlightCues||"").split(",").map(Number).filter(Number.isSafeInteger));
  if(form){
   const boxes=Array.from(form.querySelectorAll<HTMLInputElement>("[data-tl-paper-cue]"));
   boxes.forEach(box=>box.checked=indices.has(Number(box.dataset.tlPaperCue)));
   const status=form.querySelector<HTMLElement>("#tl-paper-edit-selection-status");
   if(status)status.textContent=boxes.length+" cues · "+indices.size+" selected from short-form suggestion · review before building";
   filterPaperEditCueSelection();
  }
  return;
 }
 const paperAction=(event.target as HTMLElement).closest<HTMLElement>("[data-tl-paper-select-all],[data-tl-paper-select-none]");
 if(paperAction){
  const form=paperAction.closest<HTMLFormElement>("#tl-paper-edit");
  if(form){
   const checked=paperAction.hasAttribute("data-tl-paper-select-all");
   const boxes=Array.from(form.querySelectorAll<HTMLInputElement>("[data-tl-paper-cue]"));
   boxes.forEach(box=>box.checked=checked);
   const status=form.querySelector<HTMLElement>("#tl-paper-edit-selection-status");
   if(status)status.textContent=boxes.length+" cues · "+boxes.filter(box=>box.checked).length+" selected";
  }
  return;
 }
 const loadJob=(event.target as HTMLElement).closest<HTMLElement>("[data-tl-load-job]");
 if(loadJob){const job=state.cloudRenderJobs.find(item=>item.id===loadJob.dataset.tlLoadJob);if(job){state.cloudRenderJobId=job.id;state.cloudRenderJobStatus=job.status;const outputAsset=job.output?.outputAsset;if(job.status==="succeeded"&&outputAsset?.id){state.cloudRenderOutputAssetId=outputAsset.id;state.cloudRenderOutputName=outputAsset.name||"Verified cloud master";state.cloudRenderOutputUrl="";state.message="Selected verified render from revision "+Number(job.input?.timelineRevision||0)+".";}else{state.cloudRenderOutputAssetId="";state.cloudRenderOutputName="";state.cloudRenderOutputUrl="";state.message="Selected render job · "+job.status+(job.error?.message?": "+job.error.message:"");}paint();}return;}
 
 const cancelRender=(event.target as HTMLElement).closest<HTMLElement>("[data-tl-cancel-job]");
 if(cancelRender){
  const id=cancelRender.dataset.tlCancelJob||"";cancelRender.setAttribute("disabled","true");
  void apiRequest<{job:{status:string};cancellationRequested:boolean}>("/api/cloud/jobs/"+encodeURIComponent(id)+"/cancel",{method:"POST"})
   .then(async result=>{state.message=result.cancellationRequested?(result.job?.status==="queued"?"Cancellation queued. The render worker will cancel the job before rendering.":"Cancellation requested. The active render worker will stop at its next cancellation check."):"Cloud render cancelled.";await refreshCloudRenderJobs(true);paint();})
   .catch(error=>{cancelRender.removeAttribute("disabled");state.message=error instanceof Error?error.message:"Cloud render cancellation could not be recorded.";paint();});
  return;
 }
 const create=(event.target as HTMLElement).closest<HTMLElement>("[data-tl-create-cloud]");if(create){void createCloudTimeline().catch(error=>{state.message=error instanceof Error?error.message:"Cloud timeline creation failed.";paint();});return;}
 const target=event.target as HTMLElement;
 const speedAdd=target.closest<HTMLElement>("[data-tl-speed-add]");
 if(speedAdd&&state.timeline){
  const track=state.timeline.tracks.find(item=>item.clips.some(clip=>clip.id===speedAdd.dataset.clip)),clip=track?.clips.find(item=>item.id===speedAdd.dataset.clip);
  if(track?.kind==="video"&&clip){
   const duration=clip.duration.value/clip.duration.rate,localTime=Math.max(0,Math.min(duration,state.playheadFrame/fps()-clip.timelineStart.value/clip.timelineStart.rate)),fallback=Number(clip.speed??1);
   const curve=clip.speedCurve?.map(point=>({...point}))||[{timeSeconds:0,speed:fallback},{timeSeconds:duration,speed:fallback}];
   const existing=curve.findIndex(point=>Math.abs(point.timeSeconds-localTime)<0.0005);
   if(existing>=0)curve[existing]={timeSeconds:curve[existing].timeSeconds,speed:evaluateSpeedCurve(curve,localTime,fallback)};
   else curve.push({timeSeconds:Number(localTime.toFixed(4)),speed:evaluateSpeedCurve(curve,localTime,fallback)});
   curve.sort((a,b)=>a.timeSeconds-b.timeSeconds);
   applySpeedCurveEdit(track,clip,curve);
  }
  return;
 }
 const speedRemove=target.closest<HTMLElement>("[data-tl-speed-remove]");
 if(speedRemove&&state.timeline){
  const form=document.querySelector<HTMLFormElement>("#tl-clip-inspector"),trackId=form?.dataset.track||"",clipId=form?.dataset.clip||"",track=state.timeline.tracks.find(item=>item.id===trackId),clip=track?.clips.find(item=>item.id===clipId),index=Number(speedRemove.dataset.tlSpeedRemove);
  if(track?.kind==="video"&&clip?.speedCurve&&clip.speedCurve.length>2&&Number.isSafeInteger(index)&&index>=0&&index<clip.speedCurve.length){
   const curve=clip.speedCurve.filter((_,pointIndex)=>pointIndex!==index);
   applySpeedCurveEdit(track,clip,curve);
  }
  return;
 }
 const generateDucking=target.closest<HTMLElement>("[data-tl-generate-ducking]");
 if(generateDucking&&state.timeline){
  const form=document.querySelector<HTMLFormElement>("#tl-clip-inspector"),track=state.timeline.tracks.find(item=>item.id===form?.dataset.track),clip=track?.clips.find(item=>item.id===form?.dataset.clip);
  if(track?.kind==="audio"&&clip&&form){
   const data=new FormData(form),voiceTrack=state.timeline.tracks.find(item=>item.id===String(data.get("duckingVoiceTrackId")||"")&&item.kind==="audio"&&item.enabled);
   if(!voiceTrack){state.message="Choose a dialogue audio track before generating ducking.";paint();return;}
   const intervals=voiceTrack.clips.filter(item=>item.enabled).map(item=>({startSeconds:item.timelineStart.value/item.timelineStart.rate,endSeconds:item.timelineStart.value/item.timelineStart.rate+item.duration.value/item.duration.rate}));
   const previous=structuredClone(state.timeline),previousHistory=state.timelineHistory;
   try{
    const next=createAudioDuckingAutomation(clip.audioAutomation,clip.timelineStart.value/clip.timelineStart.rate,clip.duration.value/clip.duration.rate,intervals,Number(clip.gainDb??0),{
     attenuationDb:Number(data.get("duckingAttenuationDb")??12),attackSeconds:Number(data.get("duckingAttackSeconds")??0.12),releaseSeconds:Number(data.get("duckingReleaseSeconds")??0.3)
    });
    recordUndo();clip.audioAutomation=next;commitUndo("Generate dialogue-aware music ducking");
    state.message="Generated "+next.filter(point=>point.gainDb!==undefined).length+" editable ducking gain keyframes. Saving…";paint();
    void persist().then(()=>{state.message="Music ducking saved. Adjust individual gain keyframes or undo the complete operation.";paint();}).catch(error=>{
     state.timeline=previous;state.timelineHistory=previousHistory;cancelPendingTimelineEdit();
     state.message=error instanceof Error?error.message:"Audio ducking could not be saved.";paint();
    });
   }catch(error){
    state.timeline=previous;state.timelineHistory=previousHistory;cancelPendingTimelineEdit();
    state.message=error instanceof Error?error.message:"Audio ducking could not be generated.";
   }
   paint();
  }
  return;
 }
 const motionCopy=target.closest<HTMLElement>("[data-tl-motion-copy]");
 if(motionCopy&&state.timeline){
  const form=document.querySelector<HTMLFormElement>("#tl-clip-inspector"),track=state.timeline.tracks.find(item=>item.id===form?.dataset.track),clip=track?.clips.find(item=>item.id===form?.dataset.clip);
  if(track&&clip)copyMotionAnimation(track,clip);
  return;
 }
 const motionPaste=target.closest<HTMLElement>("[data-tl-motion-paste]");
 if(motionPaste&&state.timeline){
  const form=document.querySelector<HTMLFormElement>("#tl-clip-inspector"),track=state.timeline.tracks.find(item=>item.id===form?.dataset.track),clip=track?.clips.find(item=>item.id===form?.dataset.clip);
  if(track&&clip)void pasteMotionAnimation(track,clip);
  return;
 }
 const motionPreset=target.closest<HTMLElement>("[data-tl-motion-preset]");
 if(motionPreset&&state.timeline){
  const form=document.querySelector<HTMLFormElement>("#tl-clip-inspector"),track=state.timeline.tracks.find(item=>item.id===form?.dataset.track),clip=track?.clips.find(item=>item.id===form?.dataset.clip);
  if(track&&clip)void applyMotionPreset(track,clip,motionPreset.dataset.tlMotionPreset||"");
  return;
 }
 const motionSelect=target.closest<HTMLElement>("[data-tl-motion-select]");
 if(motionSelect&&state.timeline){
  const form=document.querySelector<HTMLFormElement>("#tl-clip-inspector"),track=state.timeline.tracks.find(item=>item.id===form?.dataset.track),clip=track?.clips.find(item=>item.id===form?.dataset.clip),index=Number(motionSelect.dataset.tlMotionSelect),keys=clip?.metadata?.motionKeyframes as MotionKeyframe[]|undefined,point=keys?.[index];
  if((track?.kind==="overlay"||track?.kind==="video")&&clip&&point&&form){
   for(const [name,value] of Object.entries({x:point.x,y:point.y,width:point.width,height:point.height,opacity:point.opacity,rotation:point.rotation}))if(value!==undefined){const field=form.elements.namedItem(name) as HTMLInputElement|null;if(field)field.value=String(value);}
   const easing=form.elements.namedItem(track.kind==="video"?"transformInterpolation":"motionInterpolation") as HTMLSelectElement|null;if(easing)easing.value=point.interpolation||"linear";for(const [name,value] of Object.entries({bezierX1:point.bezier?.x1??0.25,bezierY1:point.bezier?.y1??0.1,bezierX2:point.bezier?.x2??0.25,bezierY2:point.bezier?.y2??1})){const field=form.elements.namedItem(name) as HTMLInputElement|null;if(field)field.value=String(value);}
   const bezierSvg=form.querySelector<SVGSVGElement>(".motion-bezier-graph");if(bezierSvg)updateMotionBezierGraph(bezierSvg,{x1:point.bezier?.x1??0.25,y1:point.bezier?.y1??0.1,x2:point.bezier?.x2??0.25,y2:point.bezier?.y2??1});
   state.playheadFrame=clampTimelineFrame((clip.timelineStart.value/clip.timelineStart.rate+point.timeSeconds)*fps(),state.timeline);syncPreviewAtFrame(state.playheadFrame);state.message="Selected transform keyframe "+(index+1)+". Adjust its values and save at this playhead time.";
  }
  return;
 }
 const motionRemove=target.closest<HTMLElement>("[data-tl-motion-remove]");
 if(motionRemove&&state.timeline){
  const form=document.querySelector<HTMLFormElement>("#tl-clip-inspector"),track=state.timeline.tracks.find(item=>item.id===form?.dataset.track),clip=track?.clips.find(item=>item.id===form?.dataset.clip),index=Number(motionRemove.dataset.tlMotionRemove);
  if((track?.kind==="overlay"||track?.kind==="video")&&clip&&Number.isSafeInteger(index)){
   const duration=clip.duration.value/clip.duration.rate,keys=normalizeMotionKeyframes(clip.metadata?.motionKeyframes as MotionKeyframe[]|undefined,duration);
   if(index>=0&&index<keys.length){recordUndo();clip.metadata={...clip.metadata,motionKeyframes:keys.filter((_,keyIndex)=>keyIndex!==index)};commitUndo("Remove transform keyframe");state.message="Saving transform keyframe removal…";void persist().then(()=>{state.message="Transform keyframe removed.";paint();}).catch(error=>{state.message=error instanceof Error?error.message:"Could not remove transform keyframe.";paint();});}
  }
  return;
 }
 const motionKeyframe=target.closest<HTMLElement>("[data-tl-motion-keyframe]");
 if(motionKeyframe&&state.timeline){
  const track=state.timeline.tracks.find(item=>item.id===motionKeyframe.dataset.track),clip=track?.clips.find(item=>item.id===motionKeyframe.dataset.clip),form=document.querySelector<HTMLFormElement>("#tl-clip-inspector");
  if((track?.kind==="overlay"||track?.kind==="video")&&clip&&form){
   const localTime=state.playheadFrame/fps()-clip.timelineStart.value/clip.timelineStart.rate,duration=clip.duration.value/clip.duration.rate;
   if(localTime<0||localTime>duration){alert("Move the playhead inside the selected overlay clip before adding a transform keyframe.");return;}
   const values=new FormData(form),point:MotionKeyframe={timeSeconds:Number(localTime.toFixed(4)),x:Number(values.get("x"))||0,y:Number(values.get("y"))||0,width:Math.max(16,Number(values.get("width"))||(track.kind==="video"?state.timeline.width:16)),height:Math.max(16,Number(values.get("height"))||(track.kind==="video"?state.timeline.height:16)),opacity:Math.max(0,Math.min(1,Number(values.get("opacity")??1))),rotation:Number(values.get("rotation"))||0,interpolation:(String(track.kind==="video"?(values.get("transformInterpolation")||"linear"):(values.get("motionInterpolation")||"linear")) as MotionKeyframe["interpolation"]),bezier:{x1:Number(values.get("bezierX1")??0.25),y1:Number(values.get("bezierY1")??0.1),x2:Number(values.get("bezierX2")??0.25),y2:Number(values.get("bezierY2")??1)}};
   try{
    const previous=normalizeMotionKeyframes((clip.metadata?.motionKeyframes as MotionKeyframe[]|undefined),duration),existing=previous.findIndex(item=>Math.abs(item.timeSeconds-point.timeSeconds)<0.0005);
    if(existing>=0)previous[existing]=point;else previous.push(point);
    const next=normalizeMotionKeyframes(previous,duration);
    recordUndo();clip.metadata={...clip.metadata,x:point.x,y:point.y,width:point.width,height:point.height,opacity:point.opacity,rotation:point.rotation,motionPlaybackMode:(values.get("motionPlaybackMode")==="loop"||values.get("motionPlaybackMode")==="ping-pong"?String(values.get("motionPlaybackMode")):"none"),motionKeyframes:next};commitUndo("Add transform keyframe");state.selectedTrack=track.id;state.selectedClipId=clip.id;state.message="Saving transform keyframe…";
    void persist().then(()=>{state.message="Transform keyframe saved. Preview and local/cloud renders use the selected interpolation mode.";paint();}).catch(error=>{state.message=error instanceof Error?error.message:"Could not save transform keyframe.";paint();});
   }catch(error){alert(error instanceof Error?error.message:"Transform keyframe is invalid.");}
  }
  return;
 }
 const keyframe=target.closest<HTMLElement>("[data-tl-audio-keyframe]");
 if(keyframe&&state.timeline){
  const track=state.timeline.tracks.find(item=>item.id===keyframe.dataset.track),clip=track?.clips.find(item=>item.id===keyframe.dataset.clip),form=document.querySelector<HTMLFormElement>("#tl-clip-inspector");
  if(track&&track.kind==="audio"&&clip&&form){
   const localTime=state.playheadFrame/fps()-clip.timelineStart.value/clip.timelineStart.rate,duration=clip.duration.value/clip.duration.rate;
   if(localTime<0||localTime>duration){alert("Move the playhead inside the selected audio clip before adding a keyframe.");return;}
   const values=new FormData(form),gainDb=Math.max(-60,Math.min(24,Number(values.get("gainDb"))||0)),pan=Math.max(-1,Math.min(1,Number(values.get("pan"))||0));
   const points=[...(clip.audioAutomation||[])],index=points.findIndex(point=>Math.abs(point.timeSeconds-localTime)<0.0005),point={timeSeconds:Number(localTime.toFixed(4)),gainDb,pan,interpolation:"linear" as const};
   if(index>=0)points[index]=point;else points.push(point);
   recordUndo();clip.audioAutomation=points.sort((a,b)=>a.timeSeconds-b.timeSeconds);commitUndo("Edit audio automation");state.selectedTrack=track.id;state.selectedClipId=clip.id;state.message="Saving audio automation keyframe…";
   void persist().then(()=>{state.message="Audio automation keyframe saved.";paint();}).catch(error=>{state.message=error instanceof Error?error.message:"Could not save audio keyframe.";paint();});
  }
  return;
 }
 const audioState=target.closest<HTMLElement>("[data-tl-audio-state]");
 if(audioState){
  const id=audioState.dataset.track||"",kind=audioState.dataset.tlAudioState||"";
  if(id&&(kind==="mute"||kind==="solo")){
   const current=state.audioTrackStates[id]||{muted:false,solo:false};
   const property=kind==="mute"?"muted":"solo";
   state.audioTrackStates={...state.audioTrackStates,[id]:{...current,[property]:!current[property]}};
   if(state.timeline)syncPreviewAtFrame(state.playheadFrame);
   paint();
  }
  return;
 }
 const masterMute=target.closest<HTMLElement>("[data-tl-audio-master-mute]");
 if(masterMute){
  state.audioMasterMuted=!state.audioMasterMuted;
  state.audioPreviewEngine?.setMasterMuted(state.audioMasterMuted);
  paint();return;
 }
 const resolveReview=target.closest<HTMLElement>("[data-tl-review-resolve]");
 if(resolveReview){
  const id=resolveReview.dataset.tlReviewResolve||"";
  void apiRequest<{review:CloudReview}>("/api/cloud/reviews/"+encodeURIComponent(id),{method:"PATCH",headers:{"content-type":"application/json"},body:JSON.stringify({status:"resolved"})}).then(async()=>{await loadCloudReviews();state.reviewMessage="Review resolved.";paint();}).catch(error=>{state.reviewMessage=error instanceof Error?error.message:"Review could not be resolved.";paint();});
  return;
 }
 const storyboardCompile=target.closest<HTMLElement>("[data-tl-storyboard-compile]");
 if(storyboardCompile){
  if(!state.creativePlan){state.storyboardStatus="Generate and review creative direction first.";paint();return;}
  const targetDurationSeconds=state.creativeBrief.targetDurationSeconds,aspectRatio=state.creativeBrief.aspectRatio,frameRate=state.creativeBrief.frameRate;
  if(!window.confirm("Send the reviewed creative direction to the configured text model to compile an editable storyboard? Model usage may incur charges."))return;
  storyboardCompile.setAttribute("disabled","true");state.storyboardStatus="Compiling scenes, shots and continuity…";paint();
  void apiRequest<{storyboard:Record<string,unknown>;model:string;usage?:{totalTokens?:number}|null}>("/api/creative/storyboard",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({projectId:state.mode==="cloud"?state.cloudProjectId||undefined:state.timeline?.projectId||undefined,input:{creativeDirection:state.creativePlan,targetDurationSeconds,aspectRatio,frameRate}})})
   .then(result=>{state.storyboard=result.storyboard;state.storyboardStatus="Storyboard validated · "+result.model;paint();})
   .catch(error=>{state.storyboardStatus=error instanceof Error?error.message:"Storyboard compilation failed.";paint();});
  return;
 }
 const storyboardTimeline=target.closest<HTMLElement>("[data-tl-storyboard-create-timeline]");
 if(storyboardTimeline){
  if(state.mode!=="cloud"||!state.cloudProjectId||!state.storyboard){state.storyboardStatus="Select a cloud project and compile a storyboard first.";paint();return;}
  storyboardTimeline.setAttribute("disabled","true");
  void (async()=>{
   const timeline=createStoryboardTimeline(state.cloudProjectId,crypto.randomUUID(),state.storyboard as unknown as Parameters<typeof createStoryboardTimeline>[2]);
   const saved=await apiRequest<{timeline:CloudSavedTimeline}>("/api/cloud/timelines",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({projectId:state.cloudProjectId,name:timeline.name,timeline,otio:toOpenTimelineIo(timeline)})});
   state.timeline=saved.timeline.timeline;state.serverRevision=saved.timeline.revision;
   state.cloudTimelines=[saved.timeline,...state.cloudTimelines.filter(item=>item.id!==saved.timeline.id)];
   resetTimelineHistory(state.timeline.id);state.selectedTrack=state.timeline.tracks[0]?.id||"";
   state.storyboardStatus="Saved as a new cloud timeline · planned shots only · no provider jobs submitted.";
   state.message="Storyboard converted into an editable planned timeline. Assign approved media to each shot before rendering.";
   await refresh();paint();
  })().catch(error=>{state.storyboardStatus=error instanceof Error?error.message:"Storyboard timeline could not be saved.";paint();});
  return;
 }
 const mediaSearchAdd=target.closest<HTMLElement>("[data-tl-media-search-add]");
 if(mediaSearchAdd){const id=mediaSearchAdd.dataset.tlMediaSearchAdd||"",time=Number(mediaSearchAdd.dataset.tlMediaSearchTime||0);mediaSearchAdd.setAttribute("disabled","true");void addMediaSearchAssetToTimeline(id,time).catch(error=>{state.message=error instanceof Error?error.message:"Media could not be placed on the timeline.";paint();});return;}
 const select=target.closest<HTMLElement>("[data-tl-select]");
 if(select&&state.timeline){state.selectedTrack=select.dataset.track||"";state.selectedClipId=select.dataset.clip||"";paint();}
 const action=target.closest<HTMLElement>("[data-tl-action]");
 if(action)void runAction(action);
});
window.addEventListener("ev:authenticated",()=>void initTimelineWorkspace());
window.addEventListener("beforeunload",()=>releaseTimelinePreview());
window.addEventListener("ev:assets-updated",()=>{releaseTimelinePreview();void refresh().then(paint).catch(error=>{state.message=error.message;paint();});});

window.addEventListener("ev:workflow-video-ready",event=>{
 const detail=(event as CustomEvent<{projectId:string;cloudAssetId:string;durationSeconds:number;workflowRunId?:string;provider?:string;model?:string}>).detail;
 if(!detail)return;
 void addWorkflowVideoToCloudTimeline(detail).catch(error=>{
  state.message=error instanceof Error?error.message:"Generated video could not be added to the cloud timeline.";
  paint();
 });
});
+current.totalEstimatedUsd.toFixed(4)+'</b><small>'+(current.withinBudget?"Within estimate budget":"Budget exceeded")+'</small></div></div><div class="timeline-history-list">'+rows+'</div><p class="muted">Source SHA-256 · <code>'+esc(current.sourceEvidence.sha256.slice(0,20))+'…</code></p><div class="notice">Planning only · source metadata came from the private cloud FFprobe record · no provider request, credit reservation, approval or source mutation. Re-probe every derivative and recalculate downstream prices before execution.</div>':"";
 const options=probedAssets.map(asset=>{const probe=asset.metadata?.probe as {format?:{duration?:unknown}}|undefined;return '<option value="'+esc(asset.id)+'">'+esc(asset.name)+' · '+Number(probe?.format?.duration).toFixed(1)+'s · probed</option>';}).join("");
 return '<section class="panel timeline-history" style="margin-top:16px"><div class="timeline-panel-heading"><div><div class="eyebrow">PRODUCTION FINISHING · BATCH 308</div><h3>Plan finishing from verified footage</h3></div><span class="muted">Project-scoped source evidence</span></div><p class="muted">Select a private cloud video asset that has completed FFprobe analysis. Resolution, frame rate and SDR/HDR status are derived server-side from the saved probe; browser-supplied media metadata is not trusted.</p><form id="tl-video-finishing-form"><label>Verified source video</label><select name="assetId" required '+(probedAssets.length?"":"disabled")+'><option value="">'+(probedAssets.length?"Choose a probed video":"No probed video assets in this project")+'</option>'+options+'</select>'+(videoAssets.length&&!probedAssets.length?'<small>Open a video clip on the timeline and run its existing Probe / Analyze action first. The finishing planner will use the saved cloud probe.</small>':"")+'<label>Finishing operations</label><div class="timeline-quality-grid"><label class="inline-check"><input type="checkbox" name="steps" value="upscale" checked> Upscale</label><label class="inline-check"><input type="checkbox" name="steps" value="frame_rate"> Enhance frame rate</label><label class="inline-check"><input type="checkbox" name="steps" value="hdr"> Convert SDR to HDR10</label></div><div class="timeline-quality-grid"><div><label>Upscale resolution</label><select name="resolution"><option value="720p">720p</option><option value="1k">1K</option><option value="2k">2K</option><option value="4k" selected>4K</option></select></div><div><label>Target frame rate</label><select name="targetFrameRate"><option value="24">24 FPS</option><option value="25">25 FPS</option><option value="30">30 FPS</option><option value="48">48 FPS</option><option value="50">50 FPS</option><option value="60" selected>60 FPS</option><option value="120">120 FPS</option></select></div><div><label>Maximum provider estimate (USD)</label><input name="maxEstimatedUsd" type="number" min="0.01" max="100000" step="0.01" value="20" required></div></div><button class="primary wide" type="submit" '+(probedAssets.length?"":"disabled")+'>'+(current?"Refresh verified finishing estimate":"Calculate finishing estimate")+'</button></form><p class="muted" aria-live="polite">'+esc(stale?"The timeline revision changed after this estimate. Refresh the plan before relying on it.":state.finishingPlanStatus)+'</p>'+summary+'</section>';
}

function revisionImpactPanel(){
 if(state.mode!=="cloud"||!state.timeline)return "";
 const videoClips=state.timeline.tracks.filter(track=>track.kind==="video").flatMap(track=>track.clips.map(clip=>({clip,track})));
 const graph=state.revisionImpactGraph&&state.revisionImpactTimelineId===state.timeline.id&&state.revisionImpactGraph.sourceRevision===state.serverRevision?state.revisionImpactGraph:null;
 const impactStatus=state.revisionImpactGraph&&!graph?"The saved timeline changed after this preview. Generate a fresh preview before relying on these results.":state.revisionImpactStatus;
 const rows=graph?graph.nodes.filter(node=>node.impact!=="unaffected").slice(0,80).map(node=>'<article class="timeline-history-row"><div><b>'+esc(node.kind.toUpperCase())+' · '+esc(node.id)+'</b><small>'+esc(node.impact.replace(/_/g," "))+' · '+esc(node.strategy.replace(/_/g," "))+(node.distance===null?"":" · distance "+node.distance)+'</small></div></article>').join(""):"";
 const summary=graph?'<div class="timeline-quality-grid"><div class="timeline-quality-item info"><b>'+graph.directlyChangedIds.length+'</b><small>Direct changes</small></div><div class="timeline-quality-item info"><b>'+graph.dependentIds.length+'</b><small>Downstream artifacts</small></div><div class="timeline-quality-item info"><b>'+graph.unaffectedIds.length+'</b><small>Preserved artifacts</small></div><div class="timeline-quality-item '+(graph.requiresHumanReview?"warning":"info")+'"><b>'+(graph.requiresHumanReview?"Required":"Not flagged")+'</b><small>Human review</small></div></div><p class="muted">'+(graph.invalidatedApprovalIds.length?graph.invalidatedApprovalIds.length+" approval(s) require re-review. ":"No approval nodes were affected. ")+'Only impacted work is listed below; unaffected artifacts remain preserved.</p><div class="timeline-history-list">'+(rows||'<p class="muted">No downstream dependencies were found.</p>')+'</div><div class="notice">Planning only · Provider not submitted · Pricing not quoted · Execution disabled. Fresh preflight and explicit approval are required before any execution.</div>':"";
 return '<section class="panel timeline-history" style="margin-top:16px"><div class="timeline-panel-heading"><div><div class="eyebrow">REVISION INTELLIGENCE · READ-ONLY</div><h3>Preview the impact of a change</h3></div><span class="muted">Saved cloud revision r'+state.serverRevision+'</span></div><p class="muted">Select the shot you intend to change. We will trace its source asset through dependent timeline clips, render segments and delivery outputs before you spend credits.</p><form id="tl-revision-impact-form"><label>Video shot</label><select name="clipId" required>'+(videoClips.map(({clip})=>'<option value="'+esc(clip.id)+'" '+(clip.id===state.selectedClipId?'selected':'')+'>'+esc(clip.name)+'</option>').join("")||'<option value="">No video clips available</option>')+'</select><label>Requested change</label><textarea name="changeRequest" maxlength="2000" rows="3" required placeholder="e.g. Replace the product label with the approved blue packaging; preserve the actor, camera move and background."></textarea><label>Revision operation</label><select name="operation"><option value="local-edit">Localized edit · preserve the shot</option><option value="replace-shot">Replace the selected shot</option><option value="structural-replan">Structural re-plan</option></select><small>Localized edits remain blocked until the selected provider exposes a verified capability contract. This preview never calls a provider, reserves credits or changes your timeline.</small><button class="primary wide" type="submit" '+(videoClips.length?"":"disabled")+'>Preview downstream impact</button></form><p class="muted" aria-live="polite">'+esc(impactStatus)+'</p>'+summary+'</section>';
}
function previewAssetForClip(clip:TimelineTrack["clips"][number],source:Asset){
 const selected=selectTimelinePreviewAsset(clip,source,state.assets);return state.previewUnavailableAssetIds.includes(selected.id)?source:selected;
}
function updatePreviewDiagnostics(){
 const output=document.querySelector<HTMLElement>("#tl-preview-diagnostics");
 if(output)output.textContent="Sources "+state.previewDiagnostics.sourceCount+" · proxies "+state.previewDiagnostics.proxyCount+" · proxy fallbacks "+state.previewDiagnostics.proxyFallbacks+" · dropped frames "+state.previewDiagnostics.droppedFrames+"/"+state.previewDiagnostics.totalFrames+" · stalls "+state.previewDiagnostics.stalls+" · media errors "+state.previewDiagnostics.errors;
}
function releaseTimelinePreview(){
 stopTimelinePlayback();
 state.audioPreviewEngine?.dispose();state.audioPreviewEngine=null;
 for(const url of Object.values(state.previewAssetUrls))if(url.startsWith("blob:"))URL.revokeObjectURL(url);
 state.previewAssetUrls={};state.previewAssetUrlExpiresAt={};state.previewUnavailableAssetIds=[];state.previewRefreshAttemptedAssetIds=[];state.previewLoaded=false;state.previewLoading=false;state.playheadFrame=0;state.previewDiagnostics={droppedFrames:0,totalFrames:0,stalls:0,errors:0,sourceCount:0,proxyCount:0,proxyFallbacks:0};
}
async function signedCloudPreviewUrl(asset:Asset):Promise<string>{
 const signed=await apiRequest<{asset:Asset;url:string;expiresIn:number}>("/api/cloud/assets/"+encodeURIComponent(asset.id));
 let mediaUrl:URL;try{mediaUrl=new URL(signed.url);}catch{throw new Error("Cloud storage returned an invalid preview URL.");}
 if(signed.asset?.id!==asset.id||signed.asset.mediaType!==asset.mediaType||mediaUrl.protocol!=="https:"||mediaUrl.username||mediaUrl.password||mediaUrl.hash||!mediaUrl.pathname.includes("/storage/v1/object/sign/")||!Number.isInteger(signed.expiresIn)||signed.expiresIn<30||signed.expiresIn>3600)throw new Error("Cloud storage returned an unsafe or mismatched preview asset.");
 state.previewAssetUrlExpiresAt[asset.id]=Date.now()+signed.expiresIn*1000;
 return mediaUrl.href;
}
async function previewUrlForAsset(asset:Asset):Promise<string>{
 const cached=state.previewAssetUrls[asset.id];
 if(state.mode==="cloud"){
  if(cached&&isTimelinePreviewUrlFresh(state.previewAssetUrlExpiresAt[asset.id]||0))return cached;
  try{
   const renewed=await signedCloudPreviewUrl(asset);
   state.previewAssetUrls[asset.id]=renewed;
   return renewed;
  }catch(error){
   delete state.previewAssetUrls[asset.id];
   delete state.previewAssetUrlExpiresAt[asset.id];
   throw error;
  }
 }
 if(cached)return cached;
 const blob=await apiRequestBlob("/api/assets/"+encodeURIComponent(asset.id)+"/file");
 const url=URL.createObjectURL(blob);
 state.previewAssetUrls[asset.id]=url;
 return url;
}
function updateCloudWaveformElement(assetId:string){
 const imageUrl=state.cloudWaveformPreviews[assetId],message=state.cloudWaveformStatus[assetId]||"Waveform appears after preview loads.";
 document.querySelectorAll<HTMLElement>('[data-cloud-waveform="'+CSS.escape(assetId)+'"]').forEach(container=>{
  if(imageUrl){const image=document.createElement("img");image.src=imageUrl;image.alt="Audio waveform";image.loading="lazy";container.replaceChildren(image);}
  else container.textContent=message;
 });
}
let cloudWaveformLoadInFlight:Promise<void>|null=null;
function loadCloudAudioWaveforms():Promise<void>{
 if(state.mode!=="cloud"||!state.timeline||!state.previewLoaded)return Promise.resolve();
 if(cloudWaveformLoadInFlight)return cloudWaveformLoadInFlight;
 cloudWaveformLoadInFlight=(async()=>{
  const timeline=state.timeline!;
  const ids=[...new Set(timeline.tracks.filter(track=>track.enabled&&track.kind==="audio").flatMap(track=>track.clips.filter(clip=>clip.enabled).map(clip=>clip.assetId)))];
  const pending=ids.filter(id=>!state.cloudWaveformPreviews[id]);
  if(!pending.length)return;
  const Context=window.AudioContext;
  if(typeof Context!=="function"){
   for(const id of pending){state.cloudWaveformStatus[id]="Unavailable · browser audio decoding is not supported.";updateCloudWaveformElement(id);}
   return;
  }
  const context=new Context();
  try{
   for(const id of pending){
    const source=state.assets.find(asset=>asset.id===id);
    if(!source||!source.mediaType.startsWith("audio/"))continue;
    const clip=timeline.tracks.flatMap(track=>track.clips).find(item=>item.assetId===id);
    if(!clip)continue;
    const selected=previewAssetForClip(clip,source);
    const url=state.previewAssetUrls[selected.id]||state.previewAssetUrls[id];
    if(!url){state.cloudWaveformStatus[id]="Unavailable · load preview media first.";updateCloudWaveformElement(id);continue;}
    state.cloudWaveformStatus[id]="Generating waveform…";updateCloudWaveformElement(id);
    try{
     const svg=await createAudioWaveformPreview(url,{decodeAudioData:data=>context.decodeAudioData(data.slice(0)),bucketCount:180,width:540,height:42,maxBytes:24*1024*1024});
     state.cloudWaveformPreviews[id]="data:image/svg+xml;charset=utf-8,"+encodeURIComponent(svg);
     delete state.cloudWaveformStatus[id];
    }catch(error){
     const message=error instanceof Error?error.message:"waveform decode failed";
     state.cloudWaveformStatus[id]=message.includes("size limit")?"Unavailable · audio exceeds the 24 MB preview limit.":"Unavailable · "+message;
    }
    updateCloudWaveformElement(id);
   }
  }finally{
   await context.close().catch(()=>{});
  }
 })().finally(()=>{cloudWaveformLoadInFlight=null;});
 return cloudWaveformLoadInFlight;
}
async function loadTimelinePreview(){
 if(!state.timeline)throw new Error("Open a timeline before loading playback media.");
 state.previewLoading=true;state.previewUnavailableAssetIds=[];
 const required=new Map<string,{asset:Asset;source:Asset}>();let proxyCount=0;
 for(const track of state.timeline.tracks){
  if(!track.enabled||track.kind==="caption")continue;
  for(const clip of track.clips){
   if(!clip.enabled)continue;
   const source=state.assets.find(item=>item.id===clip.assetId);
   if(!source||!(source.mediaType.startsWith("video/")||source.mediaType.startsWith("audio/")||source.mediaType.startsWith("image/")))continue;
   const selected=previewAssetForClip(clip,source);if(selected.id!==source.id)proxyCount++;
   if(track.kind==="overlay"&&!selected.mediaType.startsWith("image/")&&!selected.mediaType.startsWith("video/"))continue;required.set(selected.id,{asset:selected,source});
  }
 }
 if(!required.size){state.previewLoading=false;throw new Error("No enabled accessible video, audio or image clips are available for preview.");}
 try{
  let fallbacks=0;
  for(const {asset,source} of required.values()){
   try{await previewUrlForAsset(asset);}
   catch(error){
    if(asset.id===source.id)throw error;
    state.previewUnavailableAssetIds.push(asset.id);fallbacks++;
    await previewUrlForAsset(source);
   }
  }
  state.previewDiagnostics={...state.previewDiagnostics,droppedFrames:0,totalFrames:0,stalls:0,errors:0,sourceCount:required.size,proxyCount,proxyFallbacks:fallbacks};
  state.previewLoaded=true;state.previewLoading=false;state.message="Preview media loaded for "+required.size+" accessible source(s)"+(proxyCount?" · "+proxyCount+" verified proxy selection(s)":"")+(fallbacks?" · "+fallbacks+" proxy fallback(s) to originals":"")+".";
  if(state.mode==="cloud")void loadCloudAudioWaveforms();
 }catch(error){releaseTimelinePreview();throw error;}
}
function stopTimelinePlayback(){
 state.isPlaying=false;
 if(state.playbackRaf)cancelAnimationFrame(state.playbackRaf);
 state.playbackRaf=0;state.playbackLastTimestamp=0;
 document.querySelectorAll<HTMLMediaElement>("#timeline-playback video[data-preview-media], #timeline-playback audio[data-preview-media]").forEach(media=>media.pause());
}
function syncPreviewAtFrame(frame:number){
 if(!state.timeline)return;
 const maxFrame=Math.ceil(timelineDurationSeconds(state.timeline)*fps());state.playheadFrame=Math.min(maxFrame,Math.max(0,Number.isFinite(frame)?frame:0));
 const seconds=frameToTimelineSeconds(Math.round(state.playheadFrame),state.timeline);
 const playback=getTimelinePlaybackFrame(state.timeline,seconds);
 const active=new Map(playback.active.map(item=>[item.clipId,item]));
 const topVideo=playback.activeVideo[playback.activeVideo.length-1];
 const activeVideoClip=topVideo?state.timeline.tracks.flatMap(track=>track.clips).find(clip=>clip.id===topVideo.clipId):null;
 const effectValues=activeVideoClip?timelineClipPreviewEffectValues(activeVideoClip):{brightness:0,contrast:1,saturation:1,intercept:0};
 for(const id of ["ev-preview-red","ev-preview-green","ev-preview-blue"]){
  const component=document.getElementById(id);
  component?.setAttribute("slope",String(effectValues.contrast));
  component?.setAttribute("intercept",String(effectValues.intercept));
 }
 document.getElementById("ev-preview-saturation")?.setAttribute("values",String(effectValues.saturation));
 const audioActive=playback.activeAudio.length>0;
 if(state.audioPreviewEngine){
  const audioTracks=playback.activeAudio.flatMap(item=>{
   const track=state.timeline!.tracks.find(candidate=>candidate.clips.some(clip=>clip.id===item.clipId));
   const clip=track?.clips.find(candidate=>candidate.id===item.clipId);
   const media=document.querySelector<HTMLMediaElement>('#timeline-playback audio[data-preview-clip="'+CSS.escape(item.clipId)+'"]');
   if(!track||!clip||!media)return [];
   const trackState=state.audioTrackStates[track.id]||{muted:false,solo:false};
   return [{id:item.clipId,media,gainDb:item.gainDb,pan:clip.pan??0,automation:clip.audioAutomation??[],automationTime:Math.max(0,seconds-clip.timelineStart.value/clip.timelineStart.rate),transitionGain:item.transitionGain,muted:trackState.muted,solo:trackState.solo}];
  });
  try{state.audioPreviewEngine.sync(audioTracks);state.audioPreviewEngine.setMasterVolume(state.audioMasterVolume);state.audioPreviewEngine.setMasterMuted(state.audioMasterMuted);state.audioPreviewEngine.setSoloMode(Object.values(state.audioTrackStates).some(track=>track.solo));}catch(error){state.message=error instanceof Error?"Audio preview: "+error.message:"Audio preview could not synchronize.";}
 }
 const hasPicture=playback.active.some(item=>state.assets.some(asset=>asset.id===item.assetId&&((item.trackKind==="video"&&(asset.mediaType.startsWith("video/")||asset.mediaType.startsWith("image/")))||(item.trackKind==="overlay"&&asset.mediaType.startsWith("image/")))));
 const placeholder=document.querySelector<HTMLElement>("#timeline-playback .timeline-preview-placeholder");if(placeholder)placeholder.style.display=hasPicture?"none":"grid";
 document.querySelectorAll<HTMLElement>("#timeline-playback [data-preview-media]").forEach(element=>{
  const clipId=element.dataset.previewClip||"",item=active.get(clipId),kind=element.dataset.previewKind||"";
  const isAudio=kind==="audio",isImage=kind==="image";
  const previewTrack=state.timeline!.tracks.find(track=>track.clips.some(clip=>clip.id===clipId));
  const previewClip=previewTrack?.clips.find(clip=>clip.id===clipId);
  const pictureClip=previewTrack?.kind==="video"&&previewClip?previewClip:null;
  let directionalTransform="none";
  element.style.clipPath="none";
  if(pictureClip&&item&&previewTrack){
   const ordered=previewTrack.clips.filter(clip=>clip.enabled).slice().sort((a,b)=>a.timelineStart.value/a.timelineStart.rate-b.timelineStart.value/b.timelineStart.rate);
   const index=ordered.findIndex(clip=>clip.id===pictureClip.id),previous=ordered[index-1];
   const incoming=previous?.transitionToNext;
   const outgoing=pictureClip.transitionToNext;
   const frameRate=state.timeline!.frameRate.numerator/state.timeline!.frameRate.denominator;
   let transition:NonNullable<typeof incoming>|null=null,role:"incoming"|"outgoing"="incoming",transitionStart=0;
   if(incoming&&["wipeleft","wiperight","wipeup","wipedown","slideleft","slideright","slideup","slidedown"].includes(incoming.type)){
    transition=incoming;role="incoming";transitionStart=pictureClip.timelineStart.value/pictureClip.timelineStart.rate;
   }else if(outgoing&&["wipeleft","wiperight","wipeup","wipedown","slideleft","slideright","slideup","slidedown"].includes(outgoing.type)){
    transition=outgoing;role="outgoing";transitionStart=pictureClip.timelineStart.value/pictureClip.timelineStart.rate+pictureClip.duration.value/pictureClip.duration.rate-outgoing.fadeFrames/frameRate;
   }
   if(transition){
    const transitionDuration=transition.fadeFrames/frameRate;
    const progress=transitionDuration>0?(seconds-transitionStart)/transitionDuration:1;
    const style=directionalVideoTransitionPreviewStyle(transition.type,progress,role);
    element.style.clipPath=style.clipPath;directionalTransform=style.transform;
   }
   element.style.zIndex=String(item.trackIndex*100000+Math.round(item.timelineStartSeconds*1000));
  }else if(item){
   element.style.zIndex=String(item.trackIndex*100000);
  }
  element.style.filter=pictureClip?timelineClipPreviewFilter(pictureClip):"none";
  element.style.opacity=isAudio?"1":String(item?.opacity??1);
  if(isImage){
   element.style.display=item?"block":"none";
   if(pictureClip)element.style.transform=directionalTransform;
   if(previewTrack?.kind==="overlay"&&previewClip&&item){
    const metadata=previewClip.metadata||{},duration=previewClip.duration.value/previewClip.duration.rate,localTime=Math.max(0,seconds-previewClip.timelineStart.value/previewClip.timelineStart.rate),base={x:Number(metadata.x)||0,y:Number(metadata.y)||0,width:Math.max(16,Number(metadata.width)||state.timeline!.width*.24),height:Math.max(16,Number(metadata.height)||state.timeline!.height*.24),opacity:Math.max(0,Math.min(1,Number(metadata.opacity??1))),rotation:Number(metadata.rotation)||0};
    const motion=evaluateMotionKeyframes(metadata.motionKeyframes as MotionKeyframe[]|undefined,localTime,base,duration,(metadata.motionPlaybackMode==="loop"||metadata.motionPlaybackMode==="ping-pong"?metadata.motionPlaybackMode:"none") as MotionPlaybackMode);
    element.style.left=(motion.x/state.timeline!.width*100)+"%";element.style.top=(motion.y/state.timeline!.height*100)+"%";element.style.width=(motion.width/state.timeline!.width*100)+"%";element.style.height=(motion.height/state.timeline!.height*100)+"%";element.style.opacity=String(motion.opacity);element.style.transform="rotate("+motion.rotation+"deg)";element.style.transformOrigin="center center";
   }
   return;
  }
  const media=element as HTMLMediaElement;
  if(!item){media.pause();media.style.display="none";return;}
  media.style.display=isAudio?"none":"block";
  const drift=Math.abs(media.currentTime-item.mediaTimeSeconds);
  if(Number.isFinite(item.mediaTimeSeconds)&&drift>(state.isPlaying?(isAudio?0.08:0.12):0.025)){
   try{media.currentTime=Math.max(0,item.mediaTimeSeconds);}catch{/* wait for media metadata */}
  }
  media.playbackRate=Math.max(0.25,Math.min(4,item.speed||1));
  if(isAudio){
   media.volume=state.audioPreviewEngine?1:Math.max(0,Math.min(1,Math.pow(10,item.gainDb/20)));
  }else{
   media.muted=audioActive||item.clipId!==topVideo?.clipId;
   media.volume=Math.max(0,Math.min(1,Math.pow(10,item.gainDb/20)));
   if(pictureClip){
    const metadata=pictureClip.metadata||{},duration=pictureClip.duration.value/pictureClip.duration.rate,localTime=Math.max(0,seconds-pictureClip.timelineStart.value/pictureClip.timelineStart.rate),base={x:Number(metadata.x)||0,y:Number(metadata.y)||0,width:Math.max(16,Number(metadata.width)||state.timeline!.width),height:Math.max(16,Number(metadata.height)||state.timeline!.height),opacity:Math.max(0,Math.min(1,Number(metadata.opacity??1))),rotation:Number(metadata.rotation)||0},motion=evaluateMotionKeyframes(metadata.motionKeyframes as MotionKeyframe[]|undefined,localTime,base,duration,(metadata.motionPlaybackMode==="loop"||metadata.motionPlaybackMode==="ping-pong"?metadata.motionPlaybackMode:"none") as MotionPlaybackMode);
    media.style.left=(motion.x/state.timeline!.width*100)+"%";media.style.top=(motion.y/state.timeline!.height*100)+"%";media.style.right="auto";media.style.bottom="auto";media.style.width=(motion.width/state.timeline!.width*100)+"%";media.style.height=(motion.height/state.timeline!.height*100)+"%";media.style.opacity=String(motion.opacity);media.style.transform=(directionalTransform!=="none"?directionalTransform+" ":"")+"rotate("+motion.rotation+"deg)";media.style.transformOrigin="center center";
   }else{
    media.style.left="0";media.style.top="0";media.style.right="0";media.style.bottom="0";media.style.width="100%";media.style.height="100%";media.style.opacity="1";media.style.transform="none";
   }
  }
  if(state.isPlaying&&media.paused)void media.play().catch(()=>{state.message="Browser playback was blocked. Press Play again after interacting with the preview.";stopTimelinePlayback();paint();});
  if(!state.isPlaying&&!media.paused)media.pause();
 });
 const output=document.querySelector<HTMLElement>("#tl-preview-time");
 if(output)output.textContent=formatPlaybackTime(state.playheadFrame);
 const slider=document.querySelector<HTMLInputElement>("#tl-preview-seek");
 if(slider&&document.activeElement!==slider)slider.value=String(Math.round(state.playheadFrame));
 let dropped=0,total=0;
 document.querySelectorAll<HTMLVideoElement>("#timeline-playback video[data-preview-media]").forEach(video=>{
  const quality=video.getVideoPlaybackQuality?.();
  if(quality){dropped+=quality.droppedVideoFrames;total+=quality.totalVideoFrames;}
  else{const legacy=video as HTMLVideoElement&{webkitDroppedFrameCount?:number;webkitDecodedFrameCount?:number};dropped+=Number(legacy.webkitDroppedFrameCount||0);total+=Number(legacy.webkitDecodedFrameCount||0);}
 });
 state.previewDiagnostics.droppedFrames=dropped;state.previewDiagnostics.totalFrames=total;updatePreviewDiagnostics();
}
function formatPlaybackTime(frame:number){
 const rate=fps(),seconds=Math.floor(Math.max(0,frame)/rate),ff=Math.floor(Math.max(0,frame)%rate);
 const hh=Math.floor(seconds/3600),mm=Math.floor(seconds%3600/60),ss=seconds%60;
 return [hh,mm,ss,ff].map(value=>String(value).padStart(2,"0")).join(":");
}
async function startTimelinePlayback(){
 if(!state.audioPreviewEngine&&typeof AudioContext!=="undefined"){
  try{state.audioPreviewEngine=new AudioPreviewEngine(new AudioContext());await state.audioPreviewEngine.resume();}
  catch(error){state.audioPreviewEngine?.dispose();state.audioPreviewEngine=null;throw new Error("Audio preview could not initialize: "+(error instanceof Error?error.message:"browser audio is unavailable."));}
 }
 if(!state.previewLoaded)await loadTimelinePreview();
 if(!state.timeline)return;
 const endFrame=clampTimelineFrame(timelineDurationSeconds(state.timeline)*fps(),state.timeline);
 if(state.playheadFrame>=endFrame)state.playheadFrame=0;
 state.isPlaying=true;state.playbackLastTimestamp=performance.now();
 syncPreviewAtFrame(state.playheadFrame);
 const tick=(now:number)=>{
  if(!state.isPlaying||!state.timeline)return;
  const delta=Math.max(0,Math.min(0.1,(now-state.playbackLastTimestamp)/1000));
  state.playbackLastTimestamp=now;
  const next=state.playheadFrame+delta*fps();
  if(next>=endFrame){state.playheadFrame=endFrame;stopTimelinePlayback();syncPreviewAtFrame(endFrame);return;}
  state.playheadFrame=next;syncPreviewAtFrame(next);
  state.playbackRaf=requestAnimationFrame(tick);
 };
 state.playbackRaf=requestAnimationFrame(tick);
}
function stepTimelineFrame(direction:number){
 if(!state.timeline)return;
 stopTimelinePlayback();
 syncPreviewAtFrame(state.playheadFrame+Math.sign(direction));
}
function timelinePlaybackPanel(){
 if(!state.timeline)return "";
 const duration=clampTimelineFrame(timelineDurationSeconds(state.timeline)*fps(),state.timeline);
 const elements=state.previewLoaded?state.timeline.tracks.flatMap((track,trackIndex)=>track.enabled&&track.kind!=="caption"?track.clips.filter(clip=>clip.enabled).map(clip=>{
  const source=state.assets.find(item=>item.id===clip.assetId),asset=source?previewAssetForClip(clip,source):undefined,src=asset?state.previewAssetUrls[asset.id]:"";
  if(!asset||!src||track.kind==="overlay"&&!asset.mediaType.startsWith("image/")&&!asset.mediaType.startsWith("video/"))return "";
  const base='data-preview-media="true" data-preview-clip="'+esc(clip.id)+'" data-preview-kind="'+(asset.mediaType.startsWith("audio/")||track.kind==="audio"?"audio":asset.mediaType.startsWith("image/")?"image":"video")+'" data-preview-proxy="'+(source&&asset.id!==source.id?'true':'false')+'" data-preview-asset="'+esc(asset.id)+'" data-preview-track-index="'+trackIndex+'"';
  if(asset.mediaType.startsWith("audio/")||track.kind==="audio")return '<audio '+base+' preload="metadata" src="'+esc(src)+'"></audio>';
  if(asset.mediaType.startsWith("image/")){
   const metadata=clip.metadata||{},isOverlay=track.kind==="overlay",w=isOverlay?Math.max(16,Math.min(state.timeline!.width,Number(metadata.width)||state.timeline!.width*0.24)):state.timeline!.width,h=isOverlay?Math.max(16,Math.min(state.timeline!.height,Number(metadata.height)||state.timeline!.height*0.24)):state.timeline!.height,x=isOverlay?(metadata.x===undefined?state.timeline!.width-w-24:Number(metadata.x)):0,y=isOverlay?(metadata.y===undefined?24:Number(metadata.y)):0,opacity=isOverlay?Math.max(0,Math.min(1,Number(metadata.opacity??1))):1;
   return '<img '+base+' alt="'+esc(clip.name)+'" src="'+esc(src)+'" style="display:none;z-index:'+trackIndex+';left:'+(x/state.timeline!.width*100)+'%;top:'+(y/state.timeline!.height*100)+'%;width:'+(w/state.timeline!.width*100)+'%;height:'+(h/state.timeline!.height*100)+'%;opacity:'+opacity+'">';
  }
  const metadata=clip.metadata||{},isOverlay=track.kind==="overlay",w=isOverlay?Math.max(16,Math.min(state.timeline!.width,Number(metadata.width)||state.timeline!.width*0.24)):state.timeline!.width,h=isOverlay?Math.max(16,Math.min(state.timeline!.height,Number(metadata.height)||state.timeline!.height*0.24)):state.timeline!.height,x=isOverlay?(metadata.x===undefined?state.timeline!.width-w-24:Number(metadata.x)):0,y=isOverlay?(metadata.y===undefined?24:Number(metadata.y)):0,opacity=isOverlay?Math.max(0,Math.min(1,Number(metadata.opacity??1))):1;
  return '<video '+base+' playsinline '+(isOverlay?'muted ':'')+'preload="metadata" src="'+esc(src)+'" style="display:none;z-index:'+trackIndex+(isOverlay?';position:absolute;left:'+(x/state.timeline!.width*100)+'%;top:'+(y/state.timeline!.height*100)+'%;width:'+(w/state.timeline!.width*100)+'%;height:'+(h/state.timeline!.height*100)+'%;object-fit:contain;opacity:'+opacity:'')+'"></video>';
 }).join(""):"").join(""):"";
 const safeGuide=resolveCaptionSafeAreaGuide(state.timeline.width,state.timeline.height);
 const safeAreaOverlay=state.previewSafeAreaVisible?'<div class="timeline-safe-area-overlay" aria-label="Preview-only safe-area guides"><div class="timeline-safe-area-title-guide" style="inset:'+safeGuide.titleInsetPercent+'%"><span>Title safe · 10% inset</span></div><div class="timeline-safe-area-subtitle-guide" style="left:'+safeGuide.subtitleLeftPercent+'%;right:'+safeGuide.subtitleRightPercent+'%;bottom:'+safeGuide.subtitleBottomPercent+'%;height:'+safeGuide.subtitleHeightPercent+'%"><span>Subtitle guide</span></div></div>':"";
 return '<section class="panel timeline-playback" id="timeline-playback"><div class="timeline-panel-heading"><div><div class="eyebrow">PROGRAM MONITOR · MULTI-TRACK TRANSPORT</div><h3>Sequence playback</h3></div><span class="muted">'+(state.mode==="local"?"LOCAL MEDIA":"PRIVATE CLOUD MEDIA")+'</span></div>'+'<div class="timeline-preview-stage" style="aspect-ratio:'+state.timeline.width+'/'+state.timeline.height+'"><svg class="timeline-preview-filters" width="0" height="0" aria-hidden="true" focusable="false"><defs><filter id="ev-timeline-clip-effects" color-interpolation-filters="sRGB"><feComponentTransfer><feFuncR id="ev-preview-red" type="linear" slope="1" intercept="0"/><feFuncG id="ev-preview-green" type="linear" slope="1" intercept="0"/><feFuncB id="ev-preview-blue" type="linear" slope="1" intercept="0"/></feComponentTransfer><feColorMatrix id="ev-preview-saturation" type="saturate" values="1"/></filter></defs></svg><div class="timeline-preview-placeholder">'+(state.previewLoaded?"No active picture at this playhead position." :"Load preview media to synchronize picture and sound tracks.")+'</div>'+elements+safeAreaOverlay+'</div><div class="timeline-preview-transport"><button class="secondary" data-tl-action="preview-load" '+(state.previewLoading?'disabled':'')+'>'+(state.previewLoading?"Loading media…":state.previewLoaded?"Refresh media":"Load preview media")+'</button><button class="secondary" data-tl-action="toggle-safe-area" aria-pressed="'+state.previewSafeAreaVisible+'">'+(state.previewSafeAreaVisible?"Hide safe-area guides":"Show safe-area guides")+'</button><button class="secondary" data-tl-action="preview-step-back" '+(!state.previewLoaded?'disabled':'')+'>−1 frame</button><button class="primary" data-tl-action="preview-play" '+(state.isPlaying||!state.previewLoaded?'disabled':'')+'>▶ Play</button><button class="secondary" data-tl-action="preview-pause" '+(!state.isPlaying?'disabled':'')+'>Pause</button><button class="secondary" data-tl-action="preview-step-forward" '+(!state.previewLoaded?'disabled':'')+'>+1 frame</button><output id="tl-preview-time">'+formatPlaybackTime(state.playheadFrame)+'</output></div><div class="audio-preview-mixer"><label for="tl-audio-master-volume">Master</label><input id="tl-audio-master-volume" type="range" min="0" max="1" step="0.01" value="'+state.audioMasterVolume+'"><button type="button" class="secondary" data-tl-audio-master-mute aria-pressed="'+state.audioMasterMuted+'">'+(state.audioMasterMuted?"Unmute":"Mute master")+'</button><span>Audio preview mixer · M mute · S solo</span></div><input id="tl-preview-seek" class="timeline-preview-seek" type="range" min="0" max="'+duration+'" step="1" value="'+Math.min(duration,Math.round(state.playheadFrame))+'" '+(!state.previewLoaded?'disabled':'')+'><div class="timeline-preview-meta"><span>00:00:00:00</span><span>'+formatPlaybackTime(duration)+'</span><span>'+fps().toFixed(3)+' fps</span></div><div class="timeline-preview-diagnostics" id="tl-preview-diagnostics">Sources 0 · proxies 0 · proxy fallbacks 0 · dropped frames 0/0 · stalls 0 · media errors 0</div><p class="muted">Active video, image overlays and dedicated audio clips follow one sequence clock. Verified source-linked proxies are preferred for playback; final renders continue using canonical originals. Browser seeking remains best-effort.</p></section>';
}
function variantComparisonPanel(){
 if(!state.timeline?.metadata?.variantOf)return "";
 if(!state.variantReport)return '<section class="panel timeline-quality"><div class="eyebrow">VARIANT COMPARISON</div><p class="muted">The original sequence could not be loaded for comparison. The variant remains independent and unchanged.</p></section>';
 const report=state.variantReport;
 return '<section class="panel timeline-quality"><div class="timeline-panel-heading"><div><div class="eyebrow">NON-DESTRUCTIVE VARIANT COMPARISON</div><h3>'+esc(state.variantBaseName)+' → '+esc(state.timeline.name)+'</h3></div><span class="job-status '+(report.changes.length?'running':'completed')+'">'+(report.changes.length?'Changes detected':'No differences')+'</span></div><p class="muted">'+esc(report.summary)+'</p><div class="creative-plan-meta"><span>'+report.addedClips+' added · '+report.removedClips+' removed · '+report.changedClips+' changed clips</span><span>'+report.addedMarkers+' added · '+report.removedMarkers+' removed · '+report.changedMarkers+' changed markers</span><span>Track delta '+(report.trackCountDelta>0?'+':'')+report.trackCountDelta+'</span></div>'+(report.changes.length?'<div class="timeline-quality-list">'+report.changes.map(item=>'<article class="timeline-quality-item '+(item.kind==='removed'?'warning':item.kind==='added'?'success':'info')+'"><b>'+esc(item.kind.toUpperCase())+' · '+esc(item.clipName)+'</b><p>'+esc(item.fields.join(' · '))+'</p></article>').join('')+'</div>':'<p class="muted">The variant currently matches its original in clip and marker structure.</p>')+'<small class="muted">This comparison is structural and deterministic. It does not score visual quality, infer scene meaning or overwrite the original sequence.</small></section>';
}
function campaignDeliveryPanel(){
 const delivery=state.timeline?.metadata?.campaignDelivery as {
  label?:string;formatId?:string;aspectRatio?:string;width?:number;height?:number;
  safeAreaPercent?:{left?:number;right?:number;top?:number;bottom?:number};
  reframe?:{status?:string;reason?:string};review?:{required?:boolean;status?:string;approvedAt?:string};
  export?:{renderReady?:boolean;status?:string}
 }|undefined;
 if(!delivery||!state.timeline)return "";
 const report=assessCampaignDeliveryPreflight(state.timeline);
 const safe=delivery.safeAreaPercent||{};
 const safeText=["left","right","top","bottom"].map(side=>side+" "+Number(safe[side as keyof typeof safe]||0)+"%").join(" · ");
 const findings=report.findings.map(item=>'<li class="timeline-quality-item '+(item.severity==="error"?"warning":"info")+'"><b>'+esc(item.severity.toUpperCase())+' · '+esc(item.code)+'</b><p>'+esc(item.message)+'</p></li>').join("");
 const approval=report.canApprove
  ?'<button type="button" class="primary wide" data-tl-action="approve-campaign-framing">Approve framing for render</button>'
  :report.canRender
   ?'<p class="muted">Framing approved · render remains a separate operation.</p>'
   :'<p class="muted">Resolve delivery errors before framing approval.</p>';
 return '<section class="panel timeline-quality"><div class="timeline-panel-heading"><div><div class="eyebrow">CAMPAIGN FORMAT REVIEW</div><h3>'+esc(delivery.label||delivery.formatId||"Campaign variant")+'</h3></div><span class="job-status '+(report.passed?"running":"failed")+'">'+(report.passed?"PREFLIGHT PASSED":"PREFLIGHT BLOCKED")+'</span></div><div class="creative-plan-meta"><span>'+esc(delivery.width||state.timeline.width)+' × '+esc(delivery.height||state.timeline.height)+'</span><span>'+esc(delivery.aspectRatio||"Custom format")+'</span><span>'+report.videoClipCount+' video · '+report.audioClipCount+' audio · '+report.captionClipCount+' caption clips</span></div><p class="muted">'+esc(delivery.reframe?.reason||"Review subject framing, captions and overlays before export.")+'</p><small class="muted">Safe-area guide · '+esc(safeText)+'</small><p class="muted">Editorial review: '+esc(delivery.review?.status||"pending")+' · Export ready: No (render not yet verified)</p>'+(findings?'<ul class="timeline-quality-list">'+findings+'</ul>':'<p class="muted">No structural delivery blockers detected.</p>')+approval+'</section>';
}
async function loadVariantComparison(){
 state.variantBase=null;state.variantReport=null;state.variantBaseName="";
 const baseId=state.timeline?.metadata?.variantOf;
 if(typeof baseId!=="string"||!baseId)return;
 try{
  let base:EditorialTimeline|null=null;
  if(state.mode==="cloud"){
   const saved=state.cloudTimelines.find(item=>item.id===baseId);
   base=saved?.timeline||null;
   if(saved)state.variantBaseName=saved.name;
  }else{
   const saved=await apiRequest<{timeline:SavedTimeline}>("/api/timelines/"+encodeURIComponent(baseId));
   base=saved.timeline.document||null;
   state.variantBaseName=saved.timeline.name;
  }
  if(base&&state.timeline){state.variantBase=base;state.variantReport=compareTimelineVariants(base,state.timeline);}
 }catch{state.variantBase=null;state.variantReport=null;}
}
async function duplicateTimelineVariant(){
 if(!state.timeline)throw new Error("Load a timeline before creating a variant.");
 const name=(state.timeline.name+" — Variant").slice(0,160);
 const variant=createTimelineVariant(state.timeline,crypto.randomUUID(),name,new Date().toISOString());
 if(state.mode==="cloud"){
  if(!state.cloudProjectId)throw new Error("Select a cloud project before creating a variant.");
  const result=await apiRequest<{timeline:CloudSavedTimeline}>("/api/cloud/timelines",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({projectId:state.cloudProjectId,name:variant.name,timeline:variant,otio:toOpenTimelineIo(variant)})});
  state.timeline=result.timeline.timeline;state.serverRevision=result.timeline.revision;
 }else{
  const result=await apiRequest<{timeline:SavedTimeline}>("/api/timelines",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({name:variant.name,timeline:variant})});
  state.timeline=result.timeline.document||variant;state.serverRevision=result.timeline.revision;resetTimelineHistory(state.timeline.id);
 }
 resetTimelineHistory(state.timeline.id);state.selectedClipId="";state.selectedTrack=state.timeline.tracks[0]?.id||"";
 await refresh();await loadVariantComparison();
 state.message="Created an independent variant. The original sequence was not changed.";state.status="ready";
}

let campaignFormatCompileBusy=false;
async function createCampaignFormatSet(){
 const currentTimeline=state.timeline;
 if(!currentTimeline)throw new Error("Load a timeline before compiling campaign formats.");
 if(campaignFormatCompileBusy)throw new Error("Campaign format compilation is already running.");
 if(state.mode==="cloud"&&(!state.cloudProjectId||currentTimeline.projectId!==state.cloudProjectId))throw new Error("Select the cloud project that owns this timeline before compiling campaign formats.");
 campaignFormatCompileBusy=true;paint();
 const saved:string[]=[];
 let total=4;
 try{
  const sourceTimeline=structuredClone(currentTimeline);
  const compiled=compileCampaignFormatVariants({sourceTimeline,createdAt:new Date().toISOString()});
  total=compiled.variants.length;
  for(const variant of compiled.variants){
   if(state.mode==="cloud"){
    const result=await apiRequest<{timeline:CloudSavedTimeline}>("/api/cloud/timelines",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({projectId:state.cloudProjectId,name:variant.timeline.name,timeline:variant.timeline,otio:toOpenTimelineIo(variant.timeline)})});
    state.cloudTimelines=[result.timeline,...state.cloudTimelines.filter(item=>item.id!==result.timeline.id)];
   }else{
    const result=await apiRequest<{timeline:SavedTimeline}>("/api/timelines",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({name:variant.timeline.name,timeline:variant.timeline})});
    state.timelines=[result.timeline,...state.timelines.filter(item=>item.id!==result.timeline.id)];
   }
   saved.push(variant.label);
  }
  state.message="Created "+saved.length+" independent campaign timelines: "+saved.join(", ")+". Each requires manual reframing and review before export; no automatic crop or render was performed.";
  state.status="ready";
 }catch(error){
  throw new Error("Saved "+saved.length+" of "+total+" campaign variants. "+(error instanceof Error?error.message:"A later variant could not be saved.")+" The original timeline remains unchanged.");
 }finally{campaignFormatCompileBusy=false;}
}
function creativeTraceabilityPanel(){
 const report=analyzeCreativeTraceability(state.timeline);
 const tone=report.readyForDirectorReview?"completed":report.findings.some(item=>item.severity==="review")?"running":"completed";
 return '<section class="panel timeline-quality"><div class="timeline-panel-heading"><div><div class="eyebrow">CREATIVE INTENT TRACEABILITY</div><h3>Why does each shot exist?</h3></div><span class="job-status '+tone+'">'+report.coveragePercent+'% anchored</span></div><div class="creative-plan-meta"><span>'+report.anchoredClips+'/'+report.totalClips+' clips linked to a story beat and purpose</span><span>'+report.linkedClips+' with intent notes</span></div>'+(report.totalClips?report.findings.length?'<div class="timeline-quality-list">'+report.findings.map(item=>'<article class="timeline-quality-item '+(item.severity==="review"?"warning":"info")+'"><b>'+esc(item.clipName)+' · '+esc(item.code.replaceAll("_"," ").toLowerCase())+'</b><p>'+esc(item.detail)+'</p></article>').join("")+'</div>':'<p class="muted">Every active clip has a story beat and a stated purpose. This is traceability evidence, not an automated judgement of creative quality.</p>':'<p class="muted">Add clips to the timeline, then record each clip’s story beat and purpose in the clip inspector.</p>')+'<small class="muted">Links are explicit editorial annotations stored with each clip. No story meaning is inferred from media, and this panel does not claim model-based scene understanding.</small></section>';
}
export function timelineQualityPanel(){
 const findings=analyzeTimelineQuality(state.timeline,state.assets);
 const hasTimeline=!!state.timeline;
 const missingPrimary=findings.some(item=>item.code==="NO_PRIMARY_VIDEO");
 const pictureGap=findings.some(item=>item.code==="PICTURE_GAP");
 const sourceEvidence=assessSourceMediaEvidence(state.timeline,state.assets);
 const rightsEvidence=assessRightsEvidence(state.timeline,state.assets);
 const audioEvidence=assessAudioEvidence(state.timeline,state.assets);
 const captionEvidence=assessCaptionEvidence(state.timeline,state.assets);
 const deliveryEvidence=assessDeliveryEvidence(state.timeline,state.assets);
 const report=buildProductionReadinessReport({checks:{
  sequence:{status:!hasTimeline?"not_run":missingPrimary?"blocked":pictureGap?"review":"passed",summary:!hasTimeline?"No sequence is loaded.":missingPrimary?"The sequence has no primary picture track.":pictureGap?"Primary picture contains a gap that needs review.":"A primary picture sequence is present with no detected gap."},
  source_media:{status:sourceEvidence.status,summary:sourceEvidence.summary,evidenceRef:sourceEvidence.evidenceRef,findings:sourceEvidence.findings.map(item=>({code:item.code,detail:item.detail}))},
  rights:{status:rightsEvidence.status,summary:rightsEvidence.summary,evidenceRef:rightsEvidence.evidenceRef,findings:rightsEvidence.findings.map(item=>({code:item.code,detail:item.detail}))},
  captions:{status:!hasTimeline?"not_run":captionEvidence.status,summary:!hasTimeline?"No sequence is loaded.":captionEvidence.summary,evidenceRef:captionEvidence.evidenceRef,findings:captionEvidence.findings.map(item=>({code:item.code,detail:item.detail}))},
  audio:{status:audioEvidence.status,summary:audioEvidence.summary,evidenceRef:audioEvidence.evidenceRef,findings:audioEvidence.findings.map(item=>({code:item.code,detail:item.detail}))},
  delivery:{status:deliveryEvidence.status,summary:deliveryEvidence.summary,evidenceRef:deliveryEvidence.evidenceRef,findings:deliveryEvidence.findings.map(item=>({code:item.code,detail:item.detail}))}
 }});
 const decisionLabel=report.decision==="blocked"?"Production blocked":report.decision==="ready_for_human_approval"?"Ready for human approval":"Review required";
 const decisionClass=report.decision==="blocked"?"failed":report.decision==="ready_for_human_approval"?"completed":"running";
 const checks=report.checks.map(item=>'<article class="timeline-quality-item '+(item.status==="blocked"?"error":item.status==="review"?"warning":item.status==="passed"?"success":"info")+'"><b>'+esc(item.label)+' · '+esc(item.status.replace("_"," "))+'</b><p>'+esc(item.summary)+'</p></article>').join("");
 const errorCount=findings.filter(item=>item.severity==="error").length;
 const warningCount=findings.filter(item=>item.severity==="warning").length;
 return '<section class="panel timeline-quality"><div class="timeline-panel-heading"><div><div class="eyebrow">EVIDENCE-BASED PRODUCTION GATE</div><h3>Production readiness</h3></div><span class="job-status '+decisionClass+'">'+decisionLabel+'</span></div>'+
 '<div class="creative-plan-meta"><span>'+report.counts.passed+'/'+report.counts.total+' required checks passed</span><span>'+report.counts.blocked+' blocked · '+report.counts.review+' review · '+report.counts.notRun+' not run</span></div>'+
 '<div class="timeline-quality-list">'+checks+'</div>'+
 (findings.length?'<div class="eyebrow" style="margin-top:16px">SEQUENCE FINDINGS · '+errorCount+' errors · '+warningCount+' warnings</div><div class="timeline-quality-list">'+findings.map(item=>'<article class="timeline-quality-item '+item.severity+'"><b>'+esc(item.title)+'</b><p>'+esc(item.detail)+'</p></article>').join("")+'</div>':'')+
 '<small class="muted">Sequence structure and source-media checks use the current timeline and saved FFprobe metadata. A source passes only when its probe contains readable streams, the required track stream exists and every used source range stays within probed duration. Full decode integrity, shot-engine compatibility, continuity, delivery conformance requires a current-revision master with a successful output probe; the gate compares container, codec, resolution, frame rate, duration and required audio against the sequence or explicit delivery profile. Caption readiness requires saved cue-level WebVTT validation for timing, overlaps, reading speed, line length and media-duration bounds. Audio readiness requires saved probe and FFmpeg signal-analysis evidence; clipping and near-full-scale peaks require review. Rights status is based only on explicit asset metadata attestations and supporting references; this is not independent legal verification. This report does not grant approval, submit a provider request or render media.</small></section>';
}
function cloudReviewPanel(){
 if(state.mode!=="cloud")return "";
 const clips=(state.timeline?.tracks||[]).flatMap(track=>track.clips.map(clip=>({clip,asset:state.assets.find(asset=>asset.id===clip.assetId)}))).filter(item=>item.asset);
 const uniqueAssets=[...new Map(clips.map(item=>[item.asset!.id,item.asset!])).values()];
 const options=uniqueAssets.map(asset=>'<option value="'+esc(asset.id)+'">'+esc(asset.name)+'</option>').join("");
 const rows=state.reviews.map(review=>{const current=review.assetId?state.assets.find(asset=>asset.id===review.assetId):null;const versionStatus=!review.assetSha256?"unbound":!current?"unavailable":String(current.sha256||"").toLowerCase()===review.assetSha256.toLowerCase()?"current":"changed";const versionLabel=versionStatus==="current"?"Asset version verified":versionStatus==="changed"?"Source changed · review old version":versionStatus==="unbound"?"Legacy review · version not recorded":"Source unavailable";return '<article class="timeline-history-row"><div><b>'+esc(review.decision.replaceAll("_"," "))+' · '+(review.frameNumber===null?"Project note":"Frame "+review.frameNumber)+'</b><small>'+esc(review.status)+' · '+esc(new Date(review.createdAt).toLocaleString())+' · '+esc(review.authorId.slice(0,8))+'</small><small class="review-version-state '+versionStatus+'">'+esc(versionLabel)+(review.assetSha256?' · SHA-256 '+esc(review.assetSha256.slice(0,12))+'…':'')+'</small><p>'+esc(review.body)+'</p></div><div class="timeline-history-actions">'+(review.status==="open"?'<button type="button" class="secondary" data-tl-review-resolve="'+esc(review.id)+'">Resolve</button>':'')+'</div></article>';}).join("");
 return '<section class="panel timeline-history"><div class="timeline-panel-heading"><div><div class="eyebrow">COLLABORATION · FRAME-ACCURATE REVIEW</div><h3>Review notes & decisions</h3></div><span class="muted">'+state.reviews.length+' comments</span></div><p class="muted">Comments are stored against the private project, exact timeline revision, source asset and frame. Reviewers can request changes; editors and authors can resolve their notes.</p>'+(state.reviewMessage?'<p class="notice">'+esc(state.reviewMessage)+'</p>':'')+(state.reviewLoading?'<p class="muted">Loading project reviews…</p>':'')+(rows||'<p class="muted">No review comments yet. Add the first frame-anchored note below.</p>')+(state.timeline&&uniqueAssets.length?'<form id="tl-review-create" class="form-grid"><label>Source asset<select name="assetId" required>'+options+'</select></label><label>Frame number<input name="frameNumber" type="number" min="0" max="100000000" value="'+Math.max(0,Math.round(state.playheadFrame))+'" required></label><label>Decision<select name="decision"><option value="comment">Comment</option><option value="request_changes">Request changes</option><option value="approve">Approve</option></select></label><label class="full">Review note<textarea name="body" rows="2" maxlength="10000" required placeholder="Describe the issue, requested change or approval…"></textarea></label><button class="primary">＋ Add frame-anchored review</button></form>':'<p class="muted">Add a source clip to the timeline before creating a frame-anchored review.</p>')+'</section>';
}
function renderCloudRenderOutput(){
 if(state.mode!=="cloud"||!state.cloudRenderOutputAssetId)return "";
 const asset=state.assets.find(item=>item.id===state.cloudRenderOutputAssetId);
 const sha=typeof asset?.metadata?.sha256==="string"?String(asset.metadata.sha256):"";
 return "<section id='cloud-render-output' class='panel timeline-quality'><div class='eyebrow'>VERIFIED CLOUD MASTER</div><h3>"+esc(state.cloudRenderOutputName||asset?.name||"Rendered master")+"</h3>"+(sha?"<code>SHA-256 · "+esc(sha)+"</code>":"")+(state.cloudRenderOutputUrl?"<video controls preload='metadata' style='width:100%;max-height:420px' src='"+esc(state.cloudRenderOutputUrl)+"'></video><p><a href='"+esc(state.cloudRenderOutputUrl)+"' target='_blank' rel='noopener noreferrer'>Open / download verified master</a></p>":"<button class='primary' data-tl-action='cloud-output-link'>Create private preview link</button><small class='muted'>A short-lived signed link is requested only when you choose to preview the output.</small>")+"</section>";
}
function renderCloudRenderHistory(){
 if(state.mode!=="cloud"||!state.cloudRenderJobs.length)return "";
 const queued=state.cloudRenderJobs.filter(job=>["queued","processing"].includes(job.status)).length,failed=state.cloudRenderJobs.filter(job=>["failed","blocked","cancelled"].includes(job.status)).length;
 return "<section id='cloud-render-history' class='panel timeline-quality'><div class='eyebrow'>DURABLE CLOUD RENDER HISTORY</div><h3>Recent master renders</h3><p id='cloud-render-refresh-status' class='muted' aria-live='polite'>"+esc(cloudRenderPollingStatus)+"</p><p class='creative-plan-meta'><span>"+queued+" active or queued</span><span>"+failed+" failed / blocked / cancelled</span><span>Refresh every 5 seconds while open</span></p>"+state.cloudRenderJobs.slice(0,10).map(job=>{
  const revision=Number(job.input?.timelineRevision)||0,created=job.created_at?new Date(job.created_at).toLocaleString():"",status=job.cancel_requested_at?"cancellation requested":String(job.status||"unknown");
  const ageMs=job.created_at?Date.now()-Date.parse(job.created_at):0,needsInspection=["queued","processing"].includes(job.status)&&Number.isFinite(ageMs)&&ageMs>10*60*1000;
  const mastering=job.output?.render?.audioMastering,measurement=mastering?.measurement,qc=mastering?.qualityControl;
  const masteringSummary=mastering?.applied?"<div class='timeline-quality-item info'><b>Audio mastering · "+esc(mastering.profile||"custom")+"</b><p>Measured "+esc(measurement?.integratedLoudness??"—")+" LUFS · LRA "+esc(measurement?.loudnessRange??"—")+" LU · true peak "+esc(measurement?.truePeak??"—")+" dBTP</p><span class='job-status'>"+(qc?.passed===true?"QC PASSED":qc?.passed===false?"QC NEEDS REVIEW":"QC UNKNOWN")+"</span></div>":"";
  const cancelButton=["queued","processing"].includes(job.status)&&!job.cancel_requested_at?"<button class='secondary' data-tl-cancel-job='"+esc(job.id)+"'>Cancel render</button>":"";
  return "<article class='timeline-quality-item info'><b>Revision "+revision+"</b><span class='job-status'>"+esc(status)+"</span><p>"+esc(created)+(job.progress!==undefined?" · "+Math.round(Number(job.progress)||0)+"%":"")+"</p>"+(needsInspection?"<small>Long-running job · inspect queue and worker health before submitting another render. This is an age warning, not proof of a stuck worker.</small>":"")+masteringSummary+(job.error?.message?"<small>"+esc(job.error.code||"RENDER_FAILED")+" · "+esc(job.error.message)+"</small>":"")+"<button class='secondary' data-tl-load-job='"+esc(job.id)+"'>Inspect render</button>"+cancelButton+"</article>";
 }).join("")+"</section>";
}
function currentStoryboardTimelinePlan():StoryboardTimelinePlan|null{
 const value=state.timeline?.metadata?.storyboardPlan;
 if(!value||typeof value!=="object")return null;
 try{return reflowStoryboardTimelinePlan(value as StoryboardTimelinePlan);}catch{return null;}
}
function storyboardTimelinePlanPanel(){
 const plan=currentStoryboardTimelinePlan();
 if(!plan||!state.timeline)return "";
 const authorizedAssetIds=state.assets.filter(asset=>asset.mediaType.startsWith("video/")).map(asset=>asset.id);
 const attachments=getStoryboardShotAssetAttachments(state.timeline,plan,authorizedAssetIds);
 const shots=plan.scenes.flatMap(scene=>scene.shots),attachedCount=shots.filter(shot=>attachments.get(shot.id)?.status==="attached").length;
 const reviewCount=shots.filter(shot=>["unavailable","ambiguous"].includes(attachments.get(shot.id)?.status||"")).length;
 const totalShots=shots.length;
 const status=reviewCount?"REVIEW ATTACHMENTS · "+reviewCount:attachedCount?"MEDIA ATTACHED · "+attachedCount+"/"+totalShots:"PLANNED · NO MEDIA ATTACHED";
 const attachmentSummary=attachedCount+" of "+totalShots+" shots have accessible video assets"+(reviewCount?" · "+reviewCount+" need attachment review":"")+".";
 return '<section class="panel storyboard-timeline-plan"><div class="timeline-panel-heading"><div><div class="eyebrow">STORYBOARD-TO-TIMELINE</div><h3>'+esc(plan.title)+'</h3><p class="muted">'+esc(plan.logline)+'</p></div><span class="status">'+esc(status)+'</span></div><div class="creative-plan-meta"><span>'+plan.scenes.length+' scenes</span><span>'+totalShots+' planned shots</span><span>'+attachedCount+' assets attached</span><span>'+plan.durationSeconds.toFixed(2)+' sec</span><span>'+plan.totalFrames+' frames @ '+plan.frameRate+' fps</span><span>'+esc(plan.aspectRatio)+'</span></div><p class="muted">'+esc(attachmentSummary)+' Attachment status is derived from exact storyboard shot IDs, the picture track and accessible private project assets; unrelated clips are never counted.</p>'+plan.scenes.map(scene=>'<article class="project"><div class="creative-plan-meta"><b>SCENE '+String(scene.number).padStart(2,"0")+' · '+esc(scene.title)+'</b><span>Starts at '+scene.startFrame+'f · '+scene.durationFrames+'f</span></div><p>'+esc(scene.purpose)+'</p>'+scene.shots.map(shot=>{const attachment=attachments.get(shot.id)||{status:"pending"},label=attachment.status==="attached"?"Asset attached · "+(attachment.clipName||attachment.assetId||"linked video"):attachment.status==="unavailable"?"Linked clip asset unavailable in this project":attachment.status==="ambiguous"?"Multiple clips reference this shot · review":"Asset pending";
 const shotDurationSeconds=shot.durationFrames/plan.frameRate;
 const attachableAssets=state.assets.filter(asset=>asset.mediaType.startsWith("video/")&&(state.mode!=="cloud"||asset.projectId===state.cloudProjectId)&&(!asset.projectId||state.mode==="cloud"||asset.projectId===state.timeline?.projectId)).filter(asset=>{const probe=asset.metadata?.probe as {format?:{duration?:unknown}}|undefined;const duration=Number(asset.metadata?.durationSeconds??probe?.format?.duration);return Number.isFinite(duration)&&duration>=shotDurationSeconds;});
 const attachmentControls=attachment.status==="pending"?
  '<form class="form-grid full storyboard-asset-attach" data-tl-attach-storyboard-shot="'+esc(shot.id)+'"><label>Attach existing project video<select name="assetId" required '+(attachableAssets.length?'':'disabled')+'><option value="">'+(attachableAssets.length?'Choose a verified video asset':'No sufficiently long, probed project videos available')+'</option>'+attachableAssets.map(asset=>'<option value="'+esc(asset.id)+'">'+esc(asset.name)+' · '+(Number(asset.metadata?.durationSeconds??((asset.metadata?.probe as {format?:{duration?:unknown}}|undefined)?.format?.duration)).toFixed(1))+'s</option>').join('')+'</select></label><button class="secondary" type="submit" '+(attachableAssets.length?'':'disabled')+'>Attach to planned shot</button>'+(attachableAssets.length?'':'<small class="muted">Import and probe a video at least '+shotDurationSeconds.toFixed(2)+' seconds long into this project first.</small>')+'</form>':'';
 return '<form class="timeline-quality-item info form-grid" data-tl-storyboard-shot="'+esc(shot.id)+'"><div class="creative-plan-meta full"><b>SHOT '+String(shot.number).padStart(2,"0")+' · '+esc(shot.shotType)+'</b><span>'+shot.startFrame+'f → '+(shot.startFrame+shot.durationFrames)+'f</span><span>'+esc(label)+'</span></div><label>Action<textarea name="action" rows="2" maxlength="600">'+esc(shot.action)+'</textarea></label><label>Shot type<input name="shotType" maxlength="100" value="'+esc(shot.shotType)+'"></label><label>Framing<input name="framing" maxlength="120" value="'+esc(shot.framing)+'"></label><label>Camera angle<input name="angle" maxlength="120" value="'+esc(shot.angle)+'"></label><label>Camera movement<input name="movement" maxlength="160" value="'+esc(shot.movement)+'"></label><label>Lens<input name="lens" maxlength="100" value="'+esc(shot.lens)+'"></label><label>Lighting<input name="lighting" maxlength="300" value="'+esc(shot.lighting)+'"></label><label>Duration (frames)<input name="durationFrames" type="number" min="1" max="'+(plan.frameRate*60)+'" value="'+shot.durationFrames+'"></label><label>Transition<select name="transitionOut">'+["cut","match_cut","dissolve","fade","sound_bridge","whip_pan","none"].map(value=>'<option value="'+value+'" '+(shot.transitionOut===value?'selected':'')+'>'+value.replaceAll("_"," ")+'</option>').join("")+'</select></label><label class="full">Visual prompt<textarea name="visualPrompt" rows="2" maxlength="1600">'+esc(shot.visualPrompt)+'</textarea></label><label class="full">Motion prompt<textarea name="motionPrompt" rows="2" maxlength="1000">'+esc(shot.motionPrompt)+'</textarea></label><label class="full">Negative prompt<textarea name="negativePrompt" rows="2" maxlength="600">'+esc(shot.negativePrompt)+'</textarea></label><label>Sound cue<input name="soundCue" maxlength="300" value="'+esc(shot.soundCue)+'"></label><label>Dialogue<textarea name="dialogue" rows="2" maxlength="500">'+esc(shot.dialogue)+'</textarea></label><label>Narration<textarea name="narration" rows="2" maxlength="500">'+esc(shot.narration)+'</textarea></label><label>Continuity in<input name="continuityIn" maxlength="300" value="'+esc(shot.continuityIn)+'"></label><label>Continuity out<input name="continuityOut" maxlength="300" value="'+esc(shot.continuityOut)+'"></label><label class="full">Proof / evidence reference<input name="proofReference" maxlength="300" value="'+esc(shot.proofReference)+'"></label><button class="secondary">Save planned shot</button></form>'+attachmentControls;}).join('')+'</article>').join('')+'</section>';
}
async function updateStoryboardTimelineShot(form:HTMLFormElement){
 const timeline=state.timeline,plan=currentStoryboardTimelinePlan(),shotId=form.dataset.tlStoryboardShot;
 if(!timeline||!plan||!shotId)return;
 const data=new FormData(form),durationFrames=Number(data.get("durationFrames"));
 if(!Number.isInteger(durationFrames)||durationFrames<1||durationFrames>plan.frameRate*60){state.message="Planned shot duration must be between one frame and sixty seconds.";paint();return;}
 const scenes=plan.scenes.map(scene=>({...scene,shots:scene.shots.map(shot=>shot.id!==shotId?shot:{
  ...shot,shotType:String(data.get("shotType")||"").slice(0,100),framing:String(data.get("framing")||"").slice(0,120),angle:String(data.get("angle")||"").slice(0,120),movement:String(data.get("movement")||"").slice(0,160),lens:String(data.get("lens")||"").slice(0,100),lighting:String(data.get("lighting")||"").slice(0,300),transitionOut:String(data.get("transitionOut")||"cut"),proofReference:String(data.get("proofReference")||"").slice(0,300),durationFrames,action:String(data.get("action")||"").slice(0,600),visualPrompt:String(data.get("visualPrompt")||"").slice(0,1600),
  motionPrompt:String(data.get("motionPrompt")||"").slice(0,1000),negativePrompt:String(data.get("negativePrompt")||"").slice(0,600),
  soundCue:String(data.get("soundCue")||"").slice(0,300),dialogue:String(data.get("dialogue")||"").slice(0,500),
  narration:String(data.get("narration")||"").slice(0,500),continuityIn:String(data.get("continuityIn")||"").slice(0,300),
  continuityOut:String(data.get("continuityOut")||"").slice(0,300)
 })}));
 let nextPlan:StoryboardTimelinePlan;
 try{nextPlan=reflowStoryboardTimelinePlan({...plan,scenes});}
 catch(error){state.message=error instanceof Error?error.message:"Storyboard timeline edit failed validation.";paint();return;}
 const sceneMarkers=nextPlan.scenes.map(scene=>({id:"storyboard-scene-"+scene.id,name:"Scene "+String(scene.number).padStart(2,"0")+" · "+scene.title,start:rational(scene.startFrame,plan.frameRate),note:scene.purpose}));
 const otherMarkers=timeline.markers.filter(marker=>!marker.id.startsWith("storyboard-scene-"));
 const after={...timeline,metadata:{...(timeline.metadata||{}),storyboardPlan:nextPlan},markers:[...otherMarkers,...sceneMarkers].sort((a,b)=>a.start.value/a.start.rate-b.start.value/b.start.rate)};
 const operation=createTimelineHistoryOperation(timeline,after,{label:"Edit planned storyboard shot",origin:"local"});
 if(!operation)return;
 state.timeline=applyTimelineHistoryOperation(timeline,operation,"forward");
 state.timelineHistory=recordTimelineHistory(state.timelineHistory,operation);
 state.message="Planned shot saved. Timeline reflowed to "+nextPlan.durationSeconds.toFixed(2)+" seconds; no media clip was created.";
 try{await persist();}catch(error){state.message=error instanceof Error?error.message:"Planned shot save failed.";}
 paint();
}
async function attachStoryboardAssetToShot(form:HTMLFormElement){
 const timeline=state.timeline,plan=currentStoryboardTimelinePlan(),shotId=form.dataset.tlAttachStoryboardShot;
 if(!timeline||!plan||!shotId)return;
 const assetId=String(new FormData(form).get("assetId")||"");
 const asset=state.assets.find(item=>item.id===assetId);
 if(!asset){state.message="Choose a video asset that is still available in this project.";paint();return;}
 try{
  if(state.mode==="cloud"&&(!state.cloudProjectId||asset.projectId!==state.cloudProjectId||timeline.projectId!==state.cloudProjectId))throw new Error("Only an asset and timeline from the currently selected cloud project can be linked.");
  if(state.mode==="local"&&asset.projectId&&asset.projectId!==timeline.projectId)throw new Error("The selected video belongs to a different project.");
  const probe=asset.metadata?.probe as {format?:{duration?:unknown}}|undefined;
  const sourceDurationSeconds=Number(asset.metadata?.durationSeconds??probe?.format?.duration);
  const after=attachStoryboardShotAsset(timeline,plan,shotId,{
   clipId:crypto.randomUUID(),assetId:asset.id,name:asset.name,mediaType:asset.mediaType,sourceDurationSeconds
  });
  const shot=plan.scenes.flatMap(scene=>scene.shots).find(item=>item.id===shotId);
  const operation=createTimelineHistoryOperation(timeline,after,{label:"Attach project video to storyboard shot",origin:"local"});
  if(!operation)throw new Error("The storyboard attachment produced no timeline change.");
  state.timeline=applyTimelineHistoryOperation(timeline,operation,"forward");
  state.timelineHistory=recordTimelineHistory(state.timelineHistory,operation);
  state.selectedTrack=plan.trackIds.picture;
  state.selectedClipId=state.timeline.tracks.find(track=>track.id===plan.trackIds.picture)?.clips.find(clip=>clip.metadata?.storyboardShotId===shotId)?.id||"";
  state.playheadFrame=shot?.startFrame||0;
  state.message="Video attached to storyboard shot. It is now a real editable timeline clip; save and render remain separate actions.";
  paint();
  try{await persist();state.message="Storyboard video attachment saved to the project timeline.";}
  catch(error){state.message=error instanceof Error?error.message:"Storyboard video attachment could not be saved.";}
 }catch(error){state.message=error instanceof Error?error.message:"Storyboard video attachment failed validation.";}
 paint();
}
async function addMediaSearchAssetToTimeline(assetId:string,startSeconds=0){
 if(!state.timeline)throw new Error("Create or open a timeline before placing media.");
 const asset=state.assets.find(item=>item.id===assetId);
 if(!asset)throw new Error("The selected search result is no longer in the accessible asset library.");
 if(state.mode==="cloud"&&asset.projectId!==state.cloudProjectId)throw new Error("Only assets from the selected private cloud project can be placed on this timeline.");
 const kind=asset.mediaType.startsWith("audio/")?"audio":asset.mediaType.startsWith("video/")||asset.mediaType.startsWith("image/")?"video":null;
 if(!kind)throw new Error("This asset type cannot be placed on an audio or video track.");
 const previous=structuredClone(state.timeline),previousHistory=state.timelineHistory;
 try{
  recordUndo();
  let track=state.timeline.tracks.find(item=>item.kind===kind&&!item.locked);
  if(!track){const nextTrack:TimelineTrack={id:crypto.randomUUID(),name:(kind==="video"?"Video ":"Audio ")+(state.timeline.tracks.filter(item=>item.kind===kind).length+1),kind,enabled:true,locked:false,clips:[]};state.timeline=addTrack(state.timeline,nextTrack);track=nextTrack;}
  const sourceFps=sourceRate(asset,kind);
  const probe=asset.metadata?.probe as {format?:{duration?:string}}|undefined;
  const declaredDuration=Number(asset.metadata?.durationSeconds??probe?.format?.duration),frameRate=fps();
  if(!Number.isFinite(startSeconds)||startSeconds<0)throw new Error("The transcript match timecode is invalid.");
  if(Number.isFinite(declaredDuration)&&declaredDuration>0&&startSeconds>=declaredDuration)throw new Error("The transcript match is outside the source asset duration.");
  const availableDuration=Number.isFinite(declaredDuration)&&declaredDuration>0?Math.max(1/frameRate,declaredDuration-startSeconds):5;
  const durationSeconds=Math.min(1800,availableDuration),durationFrames=Math.max(1,Math.round(durationSeconds*frameRate));
  const endFrame=Math.max(0,...state.timeline.tracks.flatMap(item=>item.clips.map(clip=>Math.ceil(clip.timelineStart.value/clip.timelineStart.rate*frameRate+clip.duration.value/clip.duration.rate*frameRate))));
  const clipId=crypto.randomUUID();
  state.timeline=addClip(state.timeline,track.id,{id:clipId,assetId:asset.id,name:asset.name,sourceRange:{start:rational(Math.round(startSeconds*sourceFps),sourceFps),duration:rational(durationFrames/frameRate*sourceFps,sourceFps)},timelineStart:rational(endFrame,frameRate),duration:rational(durationFrames,frameRate),enabled:true,metadata:{mediaSearchPlacement:true,searchQuery:state.mediaSearchQuery.slice(0,200)}});
  commitUndo("Add media search result");
  state.selectedTrack=track.id;state.selectedClipId=clipId;
  await persist();
  state.message="Added "+asset.name+" to "+track.name+" at "+(endFrame/frameRate).toFixed(2)+"s. The source asset remains unchanged.";
  paint();
 }catch(error){state.timeline=previous;state.timelineHistory=previousHistory;cancelPendingTimelineEdit();throw error;}
}
function renderMediaSearchPanel(){
 return '<section class="timeline-media-intelligence" style="margin-top:18px;padding:14px;border:1px solid var(--border);border-radius:12px"><div class="eyebrow">MEDIA INTELLIGENCE</div><h3>Find footage, dialogue & assets</h3><form id="tl-media-search"><label for="tl-media-search-query">Search accessible media</label><div class="row" style="gap:8px"><input id="tl-media-search-query" name="query" type="search" maxlength="200" value="'+esc(state.mediaSearchQuery)+'" placeholder="e.g. solar panels, customer interview, Kampala" required style="flex:1"><button class="secondary" type="submit">Search</button></div><small>Searches available filenames, tags, descriptions and transcript timestamps. Results stay within assets already accessible to this workspace; no external AI or paid indexing is called.</small></form><div id="tl-media-search-status" class="muted" aria-live="polite" style="margin:8px 0">'+esc(state.mediaSearchStatus)+'</div>'+(state.mediaSearchResults.length?'<div class="timeline-media-search-results">'+state.mediaSearchResults.map(hit=>'<article style="padding:10px 0;border-top:1px solid var(--border)"><div class="row" style="justify-content:space-between;gap:8px"><b>'+esc(hit.asset.name)+'</b><small>'+esc(hit.asset.mediaType)+'</small></div><p class="muted" style="margin:5px 0">'+esc(hit.snippet)+'</p><small>'+esc(hit.field==='transcript'?'Transcript match':hit.field==='name'?'Filename match':'Metadata match')+(hit.timeSeconds!==undefined?' · '+hit.timeSeconds.toFixed(2)+'s':'')+' · '+hit.matchedTerms.length+' matched terms</small>'+(hit.asset.mediaType.startsWith('video/')||hit.asset.mediaType.startsWith('audio/')||hit.asset.mediaType.startsWith('image/')?'<button type="button" class="secondary" data-tl-media-search-add="'+esc(hit.asset.id)+'" data-tl-media-search-time="'+(hit.timeSeconds!==undefined?String(hit.timeSeconds):"0")+'" style="margin-top:6px">＋ Add to timeline</button>':'<small class="muted">Not a playable timeline source</small>')+'</article>').join('')+'</div>':(state.mediaSearchQuery?'<small class="muted">No matching assets. Try fewer or different terms.</small>':''))+'</section>';
}
function renderCreativeDirectorPanel(){
 const plan=state.creativePlan,storyboard=state.storyboard;
 return '<section class="timeline-creative-director" style="margin-top:18px;padding:14px;border:1px solid var(--border);border-radius:12px"><div class="eyebrow">AI CREATIVE DIRECTOR</div><h3>Brief → direction → storyboard</h3><form id="tl-creative-director"><label>Project title</label><input name="title" maxlength="120" required value="'+esc(state.creativeBrief.title)+'" placeholder="Campaign or film title"><label>Creative brief</label><textarea name="brief" maxlength="5000" rows="4" required placeholder="Audience, problem, story, intended result and evidence available…">'+esc(state.creativeBrief.brief)+'</textarea><div class="form-grid"><div><label>Audience</label><input name="audience" maxlength="240" value="'+esc(state.creativeBrief.audience)+'" placeholder="Who is this for?"></div><div><label>Channel</label><input name="channel" maxlength="120" value="'+esc(state.creativeBrief.channel)+'" placeholder="YouTube, TikTok, broadcast…"></div><div><label>Visual style</label><input name="style" maxlength="160" value="'+esc(state.creativeBrief.style)+'" placeholder="Documentary, cinematic…"></div><div><label>Target runtime (seconds)</label><input name="targetDurationSeconds" type="number" min="15" max="1800" step="1" value="'+state.creativeBrief.targetDurationSeconds+'" required></div><div><label>Aspect ratio</label><select name="aspectRatio">'+["9:16","16:9","1:1","4:3","3:4","21:9"].map(ratio=>'<option '+(state.creativeBrief.aspectRatio===ratio?'selected':'')+'>'+ratio+'</option>').join('')+'</select></div><div><label>Frame rate</label><select name="frameRate">'+[24,25,30,50,60].map(rate=>'<option '+(state.creativeBrief.frameRate===rate?'selected':'')+'>'+rate+'</option>').join('')+'</select></div></div><button class="secondary wide" type="submit">Generate creative direction</button><small>Uses the configured server-side text gateway only after you approve the request. Token charges may apply. No media is generated or changed.</small></form><p class="muted" aria-live="polite">'+esc(state.creativeStatus)+'</p>'+(plan?'<div class="creative-direction-result"><h4>'+esc(plan.title)+'</h4><p><b>Creative promise</b> · '+esc(plan.creativePromise)+'</p><p><b>Strategic thesis</b> · '+esc(plan.strategicThesis)+'</p><h4>Story beats</h4><ol>'+((Array.isArray(plan.storyBeats)?plan.storyBeats:[]) as unknown[]).map(item=>'<li>'+esc(item)+'</li>').join('')+'</ol><h4>Creative routes</h4>'+((Array.isArray(plan.creativeRoutes)?plan.creativeRoutes:[]) as Array<Record<string,unknown>>).map(route=>'<p><b>'+esc(route.name)+'</b> · '+esc(route.angle)+'<br><small>'+esc(route.tradeoff)+'</small></p>').join('')+'<button type="button" class="secondary wide" data-tl-storyboard-compile>Compile editable storyboard</button></div>':'')+'<p class="muted" aria-live="polite">'+esc(state.storyboardStatus)+'</p>'+(storyboard?'<div class="creative-direction-result"><b>Storyboard ready</b><p>'+esc(Array.isArray(storyboard.scenes)?storyboard.scenes.length:0)+' scenes · '+esc(storyboard.durationSeconds)+' seconds · '+esc(storyboard.aspectRatio)+'</p>'+(state.mode==="cloud"&&state.cloudProjectId?'<button type="button" class="primary wide" data-tl-storyboard-create-timeline>Create planned cloud timeline</button>':'<small>Switch to a cloud project to save this storyboard as an editable planned timeline.</small>')+'</div>':'')+'</section>';
}
export function renderTimelineWorkspace(){
 return '<div id="timeline-workspace"><div class="timeline-toolbar"><label>Workspace <select id="tl-mode"><option value="local" '+(state.mode==="local"?"selected":"")+' >Local</option><option value="cloud" '+(state.mode==="cloud"?"selected":"")+' >Cloud project</option></select></label><label>Cloud project <select id="tl-cloud-project"><option value="">Select project</option>'+state.cloudProjects.map(p=>'<option value="'+esc(p.id)+'" '+(p.id===state.cloudProjectId?'selected':'')+'>'+esc(p.name)+'</option>').join("")+'</select></label><label>Saved sequence <select id="tl-saved-sequence"><option value="">Current sequence</option>'+(state.mode==="cloud"?state.cloudTimelines.map(t=>'<option value="'+esc(t.id)+'" '+(state.timeline?.id===t.id?'selected':'')+'>'+esc(t.name)+' · r'+t.revision+'</option>').join(""):state.timelines.map(t=>'<option value="'+esc(t.id)+'" '+(state.timeline?.id===t.id?'selected':'')+'>'+esc(t.name)+' · r'+t.revision+'</option>').join(""))+'</select></label><button class="secondary" data-tl-create-cloud>＋ New cloud timeline</button><button class="secondary" data-tl-action="undo" title="Undo · Ctrl/Cmd+Z" aria-keyshortcuts="Control+Z Meta+Z" '+(state.timelineHistory.undo.length?'':'disabled')+'>↶ Undo</button><button class="secondary" data-tl-action="redo" title="Redo · Ctrl/Cmd+Shift+Z" aria-keyshortcuts="Control+Shift+Z Meta+Shift+Z" '+(state.timelineHistory.redo.length?'':'disabled')+'>↷ Redo</button>'+(state.mode==="cloud"&&state.timeline?'<button class="secondary" data-tl-action="revision-history">Revision history</button>':'')+'<button class="secondary" data-tl-action="duplicate-variant">Duplicate as variant</button><button class="secondary" data-tl-action="compile-campaign-formats" '+(!state.timeline?'disabled':'')+'>'+(campaignFormatCompileBusy?'Creating formats…':'Create 4 campaign formats')+'</button><span class="runtime-status '+state.status+'"><i></i>'+esc(state.status==="ready"?"TIMELINE SAVED":state.status==="auth"?"SIGN IN REQUIRED":state.status==="offline"?"API OFFLINE":"LOADING")+'</span><button class="secondary" data-tl-action="refresh">↻ Refresh</button><button class="secondary" data-tl-action="export">Export OTIO JSON</button>'+(state.mediaJobId?'<button class="secondary" data-tl-action="media-job-check">Check media job</button>':'')+(state.mode==="cloud"?'<button class="secondary" data-tl-action="cloud-job-refresh">↻ Refresh render queue</button>':'')+(state.mode==="cloud"&&state.cloudRenderJobId?'<button class="secondary" data-tl-action="cloud-job">Check cloud render · '+esc(state.cloudRenderJobStatus||"queued")+'</button>':'')+''+(state.ffmpeg?'<button class="primary" data-tl-action="render">Render master MP4</button>':'<span class="muted">FFmpeg required for master render</span>')+'</div>'+
 (state.message?'<div class="notice">'+esc(state.message)+'</div>':'')+renderCloudRenderOutput()+renderCloudRenderHistory()+campaignDeliveryPanel()+intelligentEditSessionPanel()+revisionImpactPanel()+(state.recoveredDraft?'<section class="panel timeline-quality"><div class="eyebrow">BROWSER RECOVERY · '+(state.recoveryStatus==="conflict"?"REVISION CONFLICT":"UNSAVED DRAFT")+'</div><p>'+esc(state.recoveryStatus==="conflict"?"Recovered edits are based on server revision "+state.recoveredDraft.baseRevision+", while the current server revision is "+state.serverRevision+". The server timeline has not been replaced.":"Recovered unsaved edits from browser storage. Review them before continuing.")+'</p>'+(state.recoveryComparison?'<div class="timeline-quality-item info"><b>Change summary · server revision '+state.serverRevision+' → recovered draft</b><p>'+esc(state.recoveryComparison.summary)+'</p><small>'+state.recoveryComparison.addedMarkers+' markers added · '+state.recoveryComparison.removedMarkers+' removed · '+state.recoveryComparison.changedMarkers+' changed · track count '+(state.recoveryComparison.trackCountDelta>0?"+":"")+state.recoveryComparison.trackCountDelta+'</small></div>'+(state.recoveryComparison.changes.length?'<ul class="timeline-quality-list">'+state.recoveryComparison.changes.slice(0,32).map(change=>'<li><b>'+esc(change.kind.toUpperCase())+' · '+esc(change.clipName)+'</b><span> — '+esc(change.fields.join(", "))+'</span></li>').join("")+'</ul>':'<p class="muted">No clip-level differences were detected.</p>'):'')+'<div class="toolbar">'+(state.recoveryStatus==="conflict"?'<button class="primary" data-tl-action="restore-recovered-variant">Save recovered edits as a new variant</button>':'<button class="primary" data-tl-action="save-recovered-draft">Save recovered edits</button>')+'<button class="secondary" data-tl-action="discard-recovered-draft">Discard recovered draft</button></div></section>':"")+
 storyboardTimelinePlanPanel()+ '<div class="timeline-editor-grid"><section class="panel"><div class="eyebrow">SEQUENCE SETTINGS</div><h3>'+(state.timeline?esc(state.timeline.name):"No sequence loaded")+'</h3>'+
 '<form id="tl-create-template" class="timeline-template-form"><label>Start a sequence from a template</label><select name="templateId">'+TIMELINE_TEMPLATES.map(template=>'<option value="'+esc(template.id)+'">'+esc(template.name)+' · '+template.width+'×'+template.height+' · '+template.frameRate+' fps</option>').join("")+'</select><small>Creates an editable sequence with a suitable frame size, frame rate and track layout. No media or provider jobs are created.</small><button class="secondary wide">＋ Create from template</button></form><div class="eyebrow" style="margin-top:18px">CUSTOM TRACKS</div><form id="tl-add-track"><label>Track name</label><input name="name" required placeholder="Video 2 / Music / Captions"><label>Track type</label><select name="kind"><option value="video">Video</option><option value="audio">Audio</option><option value="overlay">Overlay</option><option value="caption">Captions</option></select><button class="secondary">＋ Add track</button></form>'+
 '<div class="eyebrow" style="margin-top:18px">WORKFLOW CAPTION HANDOFF</div><form id="tl-insert-workflow-caption"><label>Generated WebVTT caption asset</label><select name="assetId" required>'+state.assets.filter(asset=>asset.mediaType==="text/vtt"&&asset.name.toLowerCase().endsWith(".vtt")&&Number(asset.metadata?.durationSeconds)>0).map(asset=>'<option value="'+esc(asset.id)+'">'+esc(asset.name)+' · '+Number(asset.metadata?.durationSeconds).toFixed(1)+'s</option>').join("")+'</select><label>Insert at timeline time (seconds)</label><input name="startSeconds" type="number" min="0" max="604800" step="0.01" value="'+(state.playheadFrame/fps()).toFixed(2)+'"><small>Choose a WebVTT asset produced by the review-first caption workflow. The editor creates or reuses an unlocked caption lane; your source video and caption sidecar remain unchanged.</small><button class="secondary wide" type="submit" '+(state.assets.some(asset=>asset.mediaType==="text/vtt"&&asset.name.toLowerCase().endsWith(".vtt")&&Number(asset.metadata?.durationSeconds)>0)?"":"disabled")+'>＋ Insert captions into timeline</button></form>'+
 '<div class="eyebrow" style="margin-top:18px">CLOUD AUDIO MASTERING</div>'+(state.mode==="cloud"?'<form id="tl-audio-mastering" class="timeline-mastering-form"><label class="inline-check"><input name="enabled" type="checkbox" '+(state.timeline?.audioMastering?.enabled===true?'checked':'')+'> Enable loudness mastering</label><label class="inline-check"><input name="dualMono" type="checkbox" '+(state.timeline?.audioMastering?.dualMono===true?'checked':'')+'> Treat mono sources as dual-mono</label><label>Mastering profile</label><select name="profile"><option value="web-podcast" '+(state.timeline?.audioMastering?.profile!=="ebu-r128"&&state.timeline?.audioMastering?.profile!=="custom"?"selected":"")+ '>Web / Podcast (-16 LUFS)</option><option value="ebu-r128" '+(state.timeline?.audioMastering?.profile==="ebu-r128"?"selected":"")+ '>EBU R128 broadcast (-23 LUFS)</option><option value="custom" '+(state.timeline?.audioMastering?.profile==="custom"?"selected":"")+ '>Custom target</option></select><div class="form-grid"><div><label>Integrated loudness (LUFS)</label><input name="integratedLoudness" type="number" min="-70" max="-5" step="0.1" value="'+Number(state.timeline?.audioMastering?.integratedLoudness??-16)+'" '+(state.timeline?.audioMastering?.profile==="custom"?"":"disabled")+' aria-describedby="tl-mastering-profile-help"></div><div><label>Loudness range (LU)</label><input name="loudnessRange" type="number" min="1" max="50" step="0.1" value="'+Number(state.timeline?.audioMastering?.loudnessRange??11)+'"></div><div><label>True peak (dBTP)</label><input name="truePeak" type="number" min="-9" max="0" step="0.1" value="'+Number(state.timeline?.audioMastering?.truePeak??-1.5)+'"></div></div><button class="secondary" type="submit">Save mastering settings</button><small id="tl-mastering-profile-help" class="muted">Applied by cloud rendering only. Web / Podcast targets -16 LUFS; EBU R128 targets -23 LUFS and enforces a maximum -1 dBTP ceiling. The integrated loudness target is editable only for Custom. LRA and true peak remain editable for every profile. After encoding, the renderer measures actual LUFS, LRA and true peak and reports delivery QC in the cloud render status.</small></form>':'<p class="muted">Switch to a cloud project to configure EBU R128 mastering. Local rendering is unchanged.</p>')+
 renderMediaSearchPanel()+renderCreativeDirectorPanel()+'<div class="eyebrow" style="margin-top:18px">ADD SOURCE CLIP</div><form id="tl-add-clip"><label>Source asset</label><select id="tl-asset-select" name="assetId" required>'+assetOptions()+'</select><label>Destination track</label><select name="trackId">'+(state.timeline?.tracks.map(t=>'<option value="'+esc(t.id)+'">'+esc(t.name)+'</option>').join("")||"")+'</select><div class="form-grid"><div><label>Timeline start (frames)</label><input name="start" type="number" min="0" value="'+maxEnd()+'"></div><div><label>Source in (source frames)</label><input name="sourceIn" type="number" min="0" value="0"></div><div><label>Duration (timeline frames)</label><input name="duration" type="number" min="1" value="'+(fps()*5)+'"></div></div><button class="primary wide">＋ Place clip on timeline</button></form>'+
 '<form id="tl-detect-scenes"><div class="eyebrow" style="margin-top:18px">AI-ASSISTED SCENE DETECTION</div><label>Video clip to analyze</label><select name="clipId" required>'+(state.timeline?.tracks.filter(track=>track.kind==="video").flatMap(track=>track.clips.filter(clip=>state.assets.some(asset=>asset.id===clip.assetId&&asset.mediaType.startsWith("video/"))).map(clip=>'<option value="'+esc(clip.id)+'">'+esc(clip.name)+'</option>')).join("")||"")+'</select><small>Runs FFmpeg scene-change detection on the selected source, then adds review markers at detected cuts. It never splits, trims or deletes footage automatically.</small><button class="secondary wide" type="submit" '+(state.timeline?.tracks.some(track=>track.kind==="video"&&track.clips.some(clip=>state.assets.some(asset=>asset.id===clip.assetId&&asset.mediaType.startsWith("video/"))))?"":"disabled")+'>⌁ Detect scene changes and add markers</button></form>'+
 '<form id="tl-paper-edit" style="margin-top:18px"><div class="eyebrow">TRANSCRIPT PAPER EDIT</div><label>Source video clip</label><select name="clipId" required>'+(state.timeline?.tracks.filter(track=>track.kind==="video").flatMap(track=>track.clips.filter(clip=>state.assets.some(asset=>asset.id===clip.assetId&&asset.mediaType.startsWith("video/"))).map(clip=>'<option value="'+esc(clip.id)+'">'+esc(clip.name)+'</option>')).join("")||"")+'</select><label>Import SRT or WebVTT file</label><input id="tl-paper-edit-file" type="file" accept=".srt,.vtt,application/x-subrip,text/vtt"><small id="tl-paper-edit-file-status">Choose a .srt or .vtt file, or paste its contents below. Maximum 2 MiB and 5,000 cues.</small><label>Transcript (SRT or WebVTT)</label><textarea id="tl-paper-edit-transcript" name="transcript" rows="7" required maxlength="2097152" placeholder="WEBVTT&#10;&#10;00:00:00.000 --> 00:00:03.000&#10;Keep this moment in the edit."></textarea><label for="tl-paper-edit-search">Find moments in transcript</label><input id="tl-paper-edit-search" type="search" maxlength="120" placeholder="Search words or phrases…"><label for="tl-paper-edit-speaker">Filter by speaker</label><select id="tl-paper-edit-speaker"><option value="">All speakers</option></select><label for="tl-paper-edit-pause-threshold">Flag pauses longer than (seconds)</label><input id="tl-paper-edit-pause-threshold" type="number" min="0.1" max="30" step="0.1" value="0.75"><div id="tl-paper-edit-pauses" aria-live="polite" style="margin:8px 0;padding:10px;border:1px solid var(--border);border-radius:8px"></div><div id="tl-paper-edit-text-flags" aria-live="polite" style="margin:8px 0;padding:10px;border:1px solid var(--border);border-radius:8px"></div><div style="margin:8px 0;padding:10px;border:1px solid var(--border);border-radius:8px"><div class="row" style="align-items:center;justify-content:space-between;gap:8px"><strong>SHORT-FORM HIGHLIGHT FINDER</strong><select id="tl-paper-edit-target-duration" aria-label="Short-form target duration" style="max-width:110px"><option value="15">15 seconds</option><option value="30" selected>30 seconds</option><option value="45">45 seconds</option><option value="60">60 seconds</option></select><button type="button" class="secondary" data-tl-paper-highlights>Find highlights</button></div><small>Ranks dialogue moments using transcript structure and any existing scene-change markers. Suggestions are editorial starting points, not predictions of virality; audio energy is not measured by this pass.</small><div id="tl-paper-edit-highlights" aria-live="polite" style="margin-top:8px">Load a transcript to discover candidate short-form moments.</div></div><div class="row" style="gap:8px;margin-top:8px"><button type="button" class="secondary" data-tl-paper-select-all>Select all cues</button><button type="button" class="secondary" data-tl-paper-select-none>Clear selection</button><small id="tl-paper-edit-selection-status">Import or paste a transcript to review individual cues.</small></div><div id="tl-paper-edit-cues" role="group" aria-label="Transcript cue selection" style="max-height:240px;overflow:auto;border:1px solid var(--border);border-radius:8px;padding:8px"></div><small>Choose the dialogue moments to keep. Selected cues become separate editable clips on a new track. Source footage stays untouched. Constant-speed clips only.</small><button class="secondary wide" type="submit" '+(state.timeline?.tracks.some(track=>track.kind==="video"&&track.clips.some(clip=>state.assets.some(asset=>asset.id===clip.assetId&&asset.mediaType.startsWith("video/"))))?"":"disabled")+' >＋ Build paper edit from transcript</button></form>'+
 '<form id="tl-add-marker"><div class="eyebrow" style="margin-top:18px">REVIEW MARKER</div><label>Marker title</label><input name="name" required placeholder="Hook / transition / review note"><label>Position (frames)</label><input name="frame" type="number" min="0" value="0"><button class="secondary">＋ Add marker</button></form></section>'+
 '<section class="panel"><div class="timeline-panel-heading"><div><div class="eyebrow">MULTI-TRACK EDITOR</div><h3>Sequence timeline</h3></div><small>'+(state.timeline?.frameRate.numerator+"/"+state.timeline?.frameRate.denominator+" fps")+'</small></div>'+
 (state.timeline?timelineCanvas():'<div class="empty">Sign in and create a sequence to begin.</div>')+
 timelinePlaybackPanel()+clipInspector()+variantComparisonPanel()+timelineRevisionPanel()+cloudReviewPanel()+creativeTraceabilityPanel()+timelineQualityPanel()+
  '<div class="timeline-marker-list">'+(state.timeline?.markers.map(m=>'<span>◆ '+esc(m.name)+' · '+Math.round(m.start.value)+'f</span>').join("")||"No review markers yet.")+'</div></section></div>'+
 '<div class="notice">Master rendering supports synchronized audio, frame-accurate audio crossfades, video crossfades, directional wipes and slides, dip-to-black transitions, image/video overlays and SRT/VTT captions. Directional transition preview currently uses a dissolve approximation; final FFmpeg renders apply the selected transition exactly.</div></div>';
}
async function loadCloudReviews(){
 if(state.mode!=="cloud"||!state.cloudProjectId){state.reviews=[];return;}
 state.reviewLoading=true;
 try{
  const result=await apiRequest<{reviews:CloudReview[]}>("/api/cloud/reviews?projectId="+encodeURIComponent(state.cloudProjectId));
  state.reviews=result.reviews||[];state.reviewMessage="";
 }catch(error){
  state.reviewMessage=error instanceof Error?error.message:"Cloud review comments could not be loaded.";
 }finally{state.reviewLoading=false;}
}
async function refresh(){
 if(state.mode==="cloud"){
  const projects=await apiRequest<{projects:CloudProject[]}>("/api/cloud/projects");
  state.cloudProjects=projects.projects||[];
  if(!state.cloudProjectId||!state.cloudProjects.some(p=>p.id===state.cloudProjectId))state.cloudProjectId=state.cloudProjects[0]?.id||"";
  if(!state.cloudProjectId){state.assets=[];state.cloudTimelines=[];state.cloudRenderJobs=[];state.cloudRenderJobId="";state.cloudRenderJobStatus="";state.cloudRenderOutputAssetId="";state.cloudRenderOutputName="";state.cloudRenderOutputUrl="";state.timeline=null;state.reviews=[];state.message="Create a cloud project first, then select it here.";state.status="ready";return;}
  const query="?projectId="+encodeURIComponent(state.cloudProjectId);
  const [assets,timelines,jobs]=await Promise.all([
   apiRequest<{assets:Asset[]}>("/api/cloud/assets"+query),
   apiRequest<{timelines:CloudSavedTimeline[]}>("/api/cloud/timelines"+query),
   apiRequest<{jobs:CloudRenderJob[]}>("/api/cloud/jobs"+query+"&limit=20")
  ]);
  state.assets=assets.assets||[];state.cloudTimelines=timelines.timelines||[];state.cloudRenderJobs=jobs.jobs||[];state.timelines=[];
  if(state.timeline&&state.cloudTimelines.some(t=>t.id===state.timeline?.id)){
   const saved=state.cloudTimelines.find(t=>t.id===state.timeline?.id)!;state.timeline=saved.timeline;state.serverRevision=saved.revision;
  }else if(state.cloudTimelines.length){const saved=state.cloudTimelines[0];state.timeline=saved.timeline;state.serverRevision=saved.revision;}
  else state.timeline=null;
  const renderSelection=resolveCloudRenderSelection({
   timelineId:state.timeline?.id,
   timelineRevision:state.serverRevision,
   jobs:state.cloudRenderJobs,
   assets:state.assets
  });
  state.cloudRenderJobId=renderSelection.jobId;
  state.cloudRenderJobStatus=renderSelection.jobStatus;
  state.cloudRenderOutputAssetId=renderSelection.outputAssetId;
  state.cloudRenderOutputName=renderSelection.outputName;
  state.cloudRenderOutputUrl=renderSelection.outputUrl;
  if(state.timeline)ensureTimelineHistory();else resetTimelineHistory();state.ffmpeg=true;state.status="ready";state.message=state.timeline?"Cloud timeline loaded. Changes save to the selected private project.":"No saved cloud timeline yet. Create one to begin.";await loadVariantComparison();await loadCloudReviews();return;
 }
 const health=await apiRequest<{media:{ffmpeg:boolean}}>("/api/health");state.ffmpeg=health.media.ffmpeg;
 const [assetResponse,timelineResponse]=await Promise.all([apiRequest<{assets:Asset[]}>("/api/assets"),apiRequest<{timelines:SavedTimeline[]}>("/api/timelines")]);
 state.assets=assetResponse.assets;state.timelines=timelineResponse.timelines;
 if(state.timeline&&state.timelines.some(t=>t.id===state.timeline?.id)){
  const saved=await apiRequest<{timeline:SavedTimeline}>("/api/timelines/"+state.timeline.id);state.timeline=saved.timeline.document||state.timeline;state.serverRevision=saved.timeline.revision;
 }else if(state.timelines.length){
  const saved=await apiRequest<{timeline:SavedTimeline}>("/api/timelines/"+state.timelines[0].id);state.timeline=saved.timeline.document||null;state.serverRevision=saved.timeline.revision;
 }else{
  let timeline=createTimeline("","local-sequence","Untitled sequence",{numerator:24,denominator:1});
  timeline=addTrack(timeline,{id:crypto.randomUUID(),name:"Video 1",kind:"video",enabled:true,locked:false,clips:[]});
  timeline=addTrack(timeline,{id:crypto.randomUUID(),name:"Audio 1",kind:"audio",enabled:true,locked:false,clips:[]});
  const created=await apiRequest<{timeline:SavedTimeline}>("/api/timelines",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({name:timeline.name,timeline})});
  state.timeline=created.timeline.document||null;state.serverRevision=created.timeline.revision;
 }
 state.selectedTrack=state.timeline?.tracks[0]?.id||"";
 if(!state.timeline?.tracks.some(track=>track.clips.some(clip=>clip.id===state.selectedClipId)))state.selectedClipId="";
 if(state.timeline)ensureTimelineHistory();else resetTimelineHistory();state.status="ready";state.message="";await loadVariantComparison();
}
async function persist(){
 if(!state.timeline)return;
 const snapshot=structuredClone(state.timeline),mode=state.mode,expectedRevision=state.serverRevision;
 const timelineId=snapshot.id;
 const recoveryDraft=await saveRecoveryDraft("timeline-edit",snapshot,mode,expectedRevision);
 const otio=toOpenTimelineIo(snapshot);
 if(mode==="cloud"){
  const result=await retryTimelineSave<{timeline:CloudSavedTimeline}>({
   save:()=>apiRequest<{timeline:CloudSavedTimeline}>("/api/cloud/timelines/"+timelineId,{method:"PUT",headers:{"content-type":"application/json"},body:JSON.stringify({expectedRevision,timeline:snapshot,otio})}),
   reconcile:async()=>{
    const current=await apiRequest<{timeline:CloudSavedTimeline}>("/api/cloud/timelines/"+timelineId);
    if(current.timeline.revision===expectedRevision)return {kind:"retry"} as const;
    if(current.timeline.revision>expectedRevision&&await timelineContentMatches(snapshot,current.timeline.timeline,expectedRevision))
     return {kind:"committed",value:{timeline:current.timeline}} as const;
    return {kind:"conflict"} as const;
   },
   onRetry:attempt=>{state.message="The cloud save response was interrupted. The server revision was checked; retrying save ("+(attempt+1)+"/3)…";}
  });
  state.serverRevision=Math.max(state.serverRevision,result.timeline.revision);
  if(state.timeline?.id===timelineId)state.timeline={...state.timeline,revision:Math.max(state.timeline.revision,result.timeline.revision)};
  state.status="ready";state.message="Saved cloud revision "+result.timeline.revision+".";await completeRecoveryCheckpoint(recoveryDraft,result.timeline.revision);return;
 }
 const result=await retryTimelineSave<{revision:number}>({
  save:()=>apiRequest<{revision:number}>("/api/timelines/"+timelineId,{method:"PUT",headers:{"content-type":"application/json"},body:JSON.stringify({revision:expectedRevision,name:snapshot.name,timeline:snapshot,otio})}),
  reconcile:async()=>{
   const current=await apiRequest<{timeline:SavedTimeline}>("/api/timelines/"+timelineId);
   if(current.timeline.revision===expectedRevision)return {kind:"retry"} as const;
   if(current.timeline.revision>expectedRevision&&current.timeline.document&&await timelineContentMatches(snapshot,current.timeline.document,expectedRevision))
    return {kind:"committed",value:{revision:current.timeline.revision}} as const;
   return {kind:"conflict"} as const;
  },
  onRetry:attempt=>{state.message="The save response was interrupted. The server revision was checked; retrying save ("+(attempt+1)+"/3)…";}
 });
 state.serverRevision=Math.max(state.serverRevision,result.revision);
 if(state.timeline?.id===timelineId)state.timeline={...state.timeline,revision:Math.max(state.timeline.revision,result.revision)};
 state.status="ready";state.message="Saved revision "+result.revision+".";await completeRecoveryCheckpoint(recoveryDraft,result.revision);
}
export async function createCloudTimelineFromDocument(projectId:string,timeline:EditorialTimeline){
 if(!projectId.trim()||timeline.projectId!==projectId)throw new Error("The storyboard timeline must belong to the selected cloud project.");
 const validation=validateTimeline(timeline);
 if(!validation.valid)throw new Error("Storyboard timeline failed validation: "+validation.issues.map(issue=>issue.message).join(" "));
 if(!timeline.tracks.length)throw new Error("Storyboard timeline must include its planned picture, audio and caption tracks.");
 releaseTimelinePreview();
 state.mode="cloud";state.cloudProjectId=projectId;state.timeline=null;state.serverRevision=0;
 state.recoveredDraft=null;state.recoveryStatus="idle";state.playheadFrame=0;state.selectedClipId="";
 resetTimelineHistory(timeline.id);
 await refresh();
 if(state.cloudProjectId!==projectId||!state.cloudProjects.some(project=>project.id===projectId))throw new Error("The selected cloud project is not available to this account.");
 const result=await apiRequest<{timeline:CloudSavedTimeline}>("/api/cloud/timelines",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({projectId,name:timeline.name,timeline,otio:toOpenTimelineIo(timeline)})});
 state.timeline=result.timeline.timeline;state.serverRevision=result.timeline.revision;resetTimelineHistory(state.timeline.id);
  state.cloudTimelines=[result.timeline,...state.cloudTimelines.filter(item=>item.id!==result.timeline.id)];
 state.selectedTrack=timeline.tracks[0]?.id||"";state.selectedClipId="";state.status="ready";
 const generatedClipCount=timeline.tracks.reduce((count,track)=>count+track.clips.length,0);state.message=generatedClipCount>0?"Created a cloud timeline with "+generatedClipCount+" generated storyboard shot clip(s), scene/shot markers and source-asset lineage. Review the sequence before rendering.":"Created a new cloud timeline from the reviewed storyboard. Scene and shot markers are ready for editing; no media clips or provider jobs were created.";
 await loadVariantComparison();paint();
}

export async function addWorkflowVideoToCloudTimeline(input:{projectId:string;cloudAssetId:string;durationSeconds:number;workflowRunId?:string;provider?:string;model?:string}){
 const projectId=String(input.projectId||"").trim(),cloudAssetId=String(input.cloudAssetId||"").trim();
 if(!projectId||!cloudAssetId)throw new Error("A saved cloud project and generated cloud asset are required.");
 const durationSeconds=Number(input.durationSeconds);
 if(!Number.isFinite(durationSeconds)||durationSeconds<=0||durationSeconds>3600)throw new Error("The generated video duration is invalid.");
 releaseTimelinePreview();
 state.mode="cloud";state.cloudProjectId=projectId;
 await refresh();
 if(!state.cloudProjects.some(project=>project.id===projectId))throw new Error("The workflow project is not available in the cloud timeline workspace.");
 const asset=state.assets.find(item=>item.id===cloudAssetId);
 if(!asset||asset.projectId!==projectId||!asset.mediaType.startsWith("video/"))throw new Error("The generated video is not present in this project's private cloud asset library.");
 let timeline=state.timeline;
 if(!timeline){
  let created=createTimeline(projectId,crypto.randomUUID(),"AI generated sequence",{numerator:24,denominator:1});
  created=addTrack(created,{id:crypto.randomUUID(),name:"Video 1",kind:"video",enabled:true,locked:false,clips:[]});
  created=addTrack(created,{id:crypto.randomUUID(),name:"Audio 1",kind:"audio",enabled:true,locked:false,clips:[]});
  const saved=await apiRequest<{timeline:CloudSavedTimeline}>("/api/cloud/timelines",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({projectId,name:created.name,timeline:created,otio:toOpenTimelineIo(created)})});
  timeline=saved.timeline.timeline;state.timeline=timeline;state.serverRevision=saved.timeline.revision;
  state.cloudTimelines=[saved.timeline,...state.cloudTimelines.filter(item=>item.id!==saved.timeline.id)];
 }
 if(timeline.projectId!==projectId)throw new Error("The open timeline belongs to a different cloud project.");
 const existing=timeline.tracks.flatMap(track=>track.clips.map(clip=>({trackId:track.id,clip}))).find(item=>item.clip.assetId===cloudAssetId);
 if(existing){state.selectedTrack=existing.trackId;state.selectedClipId=existing.clip.id;state.message="This generated video is already on the open timeline.";paint();return {timelineId:timeline.id,clipId:existing.clip.id,alreadyPresent:true};}
 let videoTrack=timeline.tracks.find(track=>track.kind==="video"&&!track.locked);
 if(!videoTrack){
  const track:TimelineTrack={id:crypto.randomUUID(),name:"Video "+(timeline.tracks.filter(item=>item.kind==="video").length+1),kind:"video",enabled:true,locked:false,clips:[]};
  timeline=addTrack(timeline,track);videoTrack=track;
 }
 const fps=timeline.frameRate.numerator/timeline.frameRate.denominator;
 const endFrame=timeline.tracks.flatMap(track=>track.clips).reduce((end,clip)=>Math.max(end,
  Math.round(clip.timelineStart.value/clip.timelineStart.rate*fps)+Math.round(clip.duration.value/clip.duration.rate*fps)),0);
 const clipId=crypto.randomUUID();
 const clip=createGeneratedVideoClip({
  id:clipId,assetId:asset.id,name:asset.name,durationSeconds,frameRate:timeline.frameRate,startFrame:endFrame,
  metadata:{workflowRunId:String(input.workflowRunId||""),provider:String(input.provider||"runway"),model:String(input.model||"model-router"),cloudAssetId,cloudSha256:String(asset.sha256||"")}
 });
 const previous=state.timeline?structuredClone(state.timeline):null,previousHistory=state.timelineHistory;
  recordUndo();
 try{
  state.timeline=addClip(timeline,videoTrack.id,clip);commitUndo("Add generated video");
   state.selectedTrack=videoTrack.id;state.selectedClipId=clipId;
  await persist();
  state.message="Generated video added to the private cloud timeline at "+(endFrame/fps).toFixed(2)+" seconds. Load Preview to review the clip, then edit or render the sequence.";
  paint();
  return {timelineId:timeline.id,clipId,alreadyPresent:false};
 }catch(error){
  if(previous)state.timeline=previous;state.timelineHistory=previousHistory;cancelPendingTimelineEdit();
   throw error;
 }
}
async function createCloudTimeline(){
 if(state.mode!=="cloud"||!state.cloudProjectId)throw new Error("Select a cloud project before creating a timeline.");
 let timeline=createTimeline(state.cloudProjectId,crypto.randomUUID(),"Untitled cloud sequence",{numerator:24,denominator:1});
 timeline=addTrack(timeline,{id:crypto.randomUUID(),name:"Video 1",kind:"video",enabled:true,locked:false,clips:[]});
 timeline=addTrack(timeline,{id:crypto.randomUUID(),name:"Audio 1",kind:"audio",enabled:true,locked:false,clips:[]});
 const result=await apiRequest<{timeline:CloudSavedTimeline}>("/api/cloud/timelines",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({projectId:state.cloudProjectId,name:timeline.name,timeline,otio:toOpenTimelineIo(timeline)})});
 state.timeline=result.timeline.timeline;state.serverRevision=result.timeline.revision;resetTimelineHistory(state.timeline.id);state.selectedTrack=timeline.tracks[0].id;state.message="Cloud timeline created.";state.status="ready";await refresh();paint();
}
async function createFromTemplate(templateId:string){
 const template=TIMELINE_TEMPLATES.find(item=>item.id===templateId);
 if(!template)throw new Error("Choose a valid sequence template.");
 if(state.mode==="cloud"){
  if(!state.cloudProjectId)throw new Error("Select a cloud project before creating a sequence.");
  const timeline=createTimelineFromTemplate(templateId,state.cloudProjectId,crypto.randomUUID());
  const result=await apiRequest<{timeline:CloudSavedTimeline}>("/api/cloud/timelines",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({projectId:state.cloudProjectId,name:timeline.name,timeline,otio:toOpenTimelineIo(timeline)})});
  state.timeline=result.timeline.timeline;state.serverRevision=result.timeline.revision;
 }else{
  const timeline=createTimelineFromTemplate(templateId,"local-sequence",crypto.randomUUID());
  const result=await apiRequest<{timeline:SavedTimeline}>("/api/timelines",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({name:timeline.name,timeline})});
  state.timeline=result.timeline.document||timeline;state.serverRevision=result.timeline.revision;
 }
 resetTimelineHistory(state.timeline.id);state.selectedClipId="";state.selectedTrack=state.timeline.tracks[0]?.id||"";
 await refresh();
 state.message=template.name+" sequence created with "+template.tracks.length+" ready-to-use tracks. Add your source media to begin.";
 state.status="ready";paint();
}
async function refreshCloudRenderJobs(manual=false){
 if(cloudRenderPollingBusy||state.mode!=="cloud"||!state.cloudProjectId)return;
 if(!manual&&(document.visibilityState!=="visible"||!document.querySelector("#timeline-workspace")))return;
 cloudRenderPollingBusy=true;
 try{
  const query="?projectId="+encodeURIComponent(state.cloudProjectId)+"&limit=20";
  const response=await apiRequest<{jobs:CloudRenderJob[]}>("/api/cloud/jobs"+query);
  const next=Array.isArray(response.jobs)?response.jobs:[];
  const finished=hasCloudRenderJobFinished(state.cloudRenderJobs,next);
  state.cloudRenderJobs=next;
  if(finished){
   const assets=await apiRequest<{assets:Asset[]}>("/api/cloud/assets?projectId="+encodeURIComponent(state.cloudProjectId));
   state.assets=Array.isArray(assets.assets)?assets.assets:[];
   const selection=resolveCloudRenderSelection({timelineId:state.timeline?.id,timelineRevision:state.serverRevision,jobs:state.cloudRenderJobs,assets:state.assets});
   state.cloudRenderJobId=selection.jobId;
   state.cloudRenderJobStatus=selection.jobStatus;
   state.cloudRenderOutputAssetId=selection.outputAssetId;
   state.cloudRenderOutputName=selection.outputName;
   state.cloudRenderOutputUrl="";
   cloudRenderPollingStatus="Render job "+(selection.jobStatus||"updated")+" · asset metadata and master selection refreshed at "+new Date().toLocaleTimeString();
   const output=document.querySelector<HTMLElement>("#cloud-render-output");
   if(output)output.outerHTML=renderCloudRenderOutput();
   else if(state.cloudRenderOutputAssetId)document.querySelector("#cloud-render-history")?.insertAdjacentHTML("beforebegin",renderCloudRenderOutput());
  }else{
   cloudRenderPollingStatus="Live · updated "+new Date().toLocaleTimeString();
  }
  const history=document.querySelector<HTMLElement>("#cloud-render-history");
  if(history)history.outerHTML=renderCloudRenderHistory();
  else if(state.cloudRenderJobs.length){
   const editor=document.querySelector("#timeline-workspace .timeline-editor-grid");
   if(editor)editor.insertAdjacentHTML("beforebegin",renderCloudRenderHistory());
  }
  const action=document.querySelector<HTMLElement>('[data-tl-action="cloud-job"]');
  if(action&&state.cloudRenderJobId)action.textContent="Check cloud render · "+state.cloudRenderJobStatus;
 }catch(error){
  cloudRenderPollingStatus="Refresh unavailable · showing last known render status";
  const status=document.querySelector<HTMLElement>("#cloud-render-refresh-status");
  if(status)status.textContent=cloudRenderPollingStatus;
  if(manual){state.message=error instanceof Error?error.message:"Cloud render history could not be refreshed.";const notice=document.querySelector<HTMLElement>("#timeline-workspace .notice");if(notice)notice.textContent=state.message;}
 }finally{
  cloudRenderPollingBusy=false;
 }
}
function startCloudRenderPolling(){
 if(!cloudRenderPollingTimer)cloudRenderPollingTimer=setInterval(()=>{void refreshCloudRenderJobs();},5000);
 void refreshCloudRenderJobs();
}
export async function initTimelineWorkspace(){
 try{await requestPersistentBrowserStorage();await refresh();await restoreTimelineRecovery();}catch(error){state.status=error instanceof Error&&error.message.includes("Sign in")?"auth":"offline";state.message=error instanceof Error?error.message:"Timeline service unavailable.";}
 paint();
 startCloudRenderPolling();
}
function paint(){const root=document.querySelector<HTMLElement>("#timeline-workspace");if(root)root.outerHTML=renderTimelineWorkspace();if(state.previewLoaded){syncPreviewAtFrame(state.playheadFrame);updatePreviewDiagnostics();}}
async function applyHistoryAction(direction:"undo"|"redo"):Promise<void>{
 if(!state.timeline)return;
 const previous=structuredClone(state.timeline),previousHistory=state.timelineHistory;
 let result;
 try{result=direction==="undo"?undoTimelineHistory(state.timelineHistory,state.timeline):redoTimelineHistory(state.timelineHistory,state.timeline);}
 catch(error){state.message=error instanceof Error?error.message:"Timeline history operation was rejected.";paint();return;}
 if(!result){state.message=direction==="undo"?"There are no more local edits to undo.":"There are no local edits to redo.";paint();return;}
 state.timeline=result.timeline;state.timelineHistory=result.history;state.message=(direction==="undo"?"Undid ":"Redid ")+result.operation.label+"…";paint();
 try{await persist();state.message=(direction==="undo"?"Undo":"Redo")+" saved as a new timeline revision.";}
 catch(error){state.timeline=previous;state.timelineHistory=previousHistory;state.message=(error instanceof Error?error.message:"Timeline history change could not be saved.")+" The prior timeline and history remain intact.";state.status="offline";}
 paint();
}
async function runAction(action:HTMLElement){
 const type=action.dataset.tlAction||"";
 if(type==="send-to-luma-edit"){
  const assetId=String(action.dataset.tlAssetId||"");
  const durationSeconds=Number(action.dataset.tlSourceDuration);
  const asset=state.assets.find(item=>item.id===assetId);
  if(state.mode!=="cloud"||!state.cloudProjectId||!asset||asset.projectId!==state.cloudProjectId||!asset.mediaType.startsWith("video/")||![5,10].includes(durationSeconds)){
   state.message="Choose a verified private cloud video asset in this project with a source duration that rounds up to the published 5- or 10-second edit tier.";paint();return;
  }
  window.dispatchEvent(new CustomEvent("ev:timeline-luma-edit-requested",{detail:{projectId:state.cloudProjectId,sourceVideoAssetId:asset.id,durationSeconds,assetName:asset.name}}));
  state.message="Connecting the selected source to a Luma Edit workflow…";paint();return;
 }
 if(type==="send-to-luma-reframe"){
  const assetId=String(action.dataset.tlAssetId||"");
  const durationSeconds=Number(action.dataset.tlSourceDuration);
  const asset=state.assets.find(item=>item.id===assetId);
  if(state.mode!=="cloud"||!state.cloudProjectId||!asset||asset.projectId!==state.cloudProjectId||!asset.mediaType.startsWith("video/")||!Number.isSafeInteger(durationSeconds)||durationSeconds<2||durationSeconds>10){
   state.message="Choose a verified private cloud video asset in this project with a 2–10 second source duration.";paint();return;
  }
  window.dispatchEvent(new CustomEvent("ev:timeline-luma-reframe-requested",{detail:{projectId:state.cloudProjectId,sourceVideoAssetId:asset.id,durationSeconds,assetName:asset.name}}));
  state.message="Connecting the selected source to a Luma Reframe workflow…";paint();return;
 }
 if(type==="toggle-safe-area"){state.previewSafeAreaVisible=!state.previewSafeAreaVisible;paint();return;}
 if(type==="apply-caption-preset-track"){
  const form=document.querySelector<HTMLFormElement>("#tl-clip-inspector");
  const trackId=form?.dataset.track||"";
  const presetId=form?.querySelector<HTMLSelectElement>("#tl-caption-preset")?.value||"";
  const track=state.timeline?.tracks.find(item=>item.id===trackId);
  const preset=CAPTION_PRESETS.find(item=>item.id===presetId);
  if(!state.timeline||!track||track.kind!=="caption"||!preset){
   state.message="Select a caption clip and a valid style preset before applying it to the track.";paint();return;
  }
  if(track.locked){state.message="Unlock this caption track before applying a style preset.";paint();return;}
  if(track.clips.length===0){state.message="This caption track has no clips to style.";paint();return;}
  const previous=structuredClone(state.timeline),previousHistory=state.timelineHistory;
  const count=track.clips.length;
  try{
   recordUndo();
   track.clips=applyCaptionPresetToClips(track.clips,presetId);
   const validation=validateTimeline(state.timeline);
   if(!validation.valid)throw new Error(validation.issues[0]?.message||"The caption style would make this timeline invalid.");
   commitUndo("Apply "+preset.label+" to caption track");
   state.message="Applying "+preset.label+" to "+count+" caption clips…";paint();
   await persist();
   state.message="Applied "+preset.label+" to all "+count+" clips on "+track.name+". Undo restores the previous styles.";
  }catch(error){
   state.timeline=previous;state.timelineHistory=previousHistory;cancelPendingTimelineEdit();
   state.message=error instanceof Error?error.message:"Caption track preset could not be saved.";
  }
  paint();return;
 }
 if(type==="cloud-job-refresh"){void refreshCloudRenderJobs(true);return;}
 if(type==="save-recovered-draft"){
  try{await persist();state.recoveredDraft=null;state.recoveryServerSnapshot=null;state.recoveryComparison=null;state.message="Recovered edits saved as a new server revision.";}
  catch(error){state.message=error instanceof Error?error.message:"Recovered draft could not be saved.";}
  paint();return;
 }
 if(type==="discard-recovered-draft"){
  try{
   if(state.recoveredDraft)await recoveryStore().clearDraft(state.recoveredDraft.key);
   if(state.recoveryServerSnapshot)state.timeline=structuredClone(state.recoveryServerSnapshot);
   state.recoveredDraft=null;state.recoveryServerSnapshot=null;state.recoveryComparison=null;state.recoveryStatus="idle";
   state.message="Recovered browser draft discarded. The confirmed server timeline was restored unchanged.";
  }catch(error){state.message=error instanceof Error?error.message:"Could not discard recovered draft.";}
  paint();return;
 }
 if(type==="restore-recovered-variant"){
  if(!state.recoveredDraft){state.message="There is no recovered draft to restore.";paint();return;}
  const recovered=state.recoveredDraft,serverSnapshot=state.recoveryServerSnapshot;
  try{
   state.timeline=structuredClone(recovered.snapshot);await duplicateTimelineVariant();await recoveryStore().clearDraft(recovered.key);
   state.recoveredDraft=null;state.recoveryServerSnapshot=null;state.recoveryComparison=null;state.recoveryStatus="saved";
   state.message="Recovered edits saved as an independent timeline variant. The newer server revision was preserved.";
  }catch(error){
   if(serverSnapshot)state.timeline=structuredClone(serverSnapshot);
   state.message=error instanceof Error?error.message:"Recovered edits could not be saved as a variant.";
  }
  paint();return;
 }
 if(type==="preview-load"){releaseTimelinePreview();state.previewLoading=true;paint();try{await loadTimelinePreview();}catch(error){state.message=error instanceof Error?error.message:"Preview media could not be loaded.";}paint();return;}
 if(type==="preview-play"){try{await startTimelinePlayback();}catch(error){state.message=error instanceof Error?error.message:"Playback could not start.";}paint();return;}
 if(type==="preview-pause"){stopTimelinePlayback();syncPreviewAtFrame(state.playheadFrame);paint();return;}
 if(type==="preview-step-back"){stepTimelineFrame(-1);paint();return;}
 if(type==="preview-step-forward"){stepTimelineFrame(1);paint();return;}
 if(type==="refresh"){await refresh();paint();return;}
 if(type==="undo"||type==="redo"){await applyHistoryAction(type);return;}
 if(type==="revision-history"){try{await loadRevisionHistory();}catch(error){state.message=error instanceof Error?error.message:"Could not load revision history.";}paint();return;}
 if(type==="close-revision-history"){state.revisionHistoryOpen=false;state.historyCompareTimeline=null;state.historyComparison=null;paint();return;}
 if(type==="compare-revision"||type==="restore-revision"){
  if(state.mode!=="cloud"||!state.timeline){state.message="Open a cloud timeline to use revision history.";paint();return;}
  const revision=Number(action.dataset.revision);
  if(!Number.isSafeInteger(revision)||revision<1){state.message="Invalid timeline revision.";paint();return;}
  try{
   const result=await apiRequest<{revision:TimelineRevisionSnapshot}>("/api/cloud/timelines/"+encodeURIComponent(state.timeline.id)+"/revisions/"+revision);
   const snapshot=result.revision;
   if(type==="compare-revision"){
    state.historyCompareTimeline=snapshot.timeline;
    state.historyComparison=compareTimelineVariants(snapshot.timeline,state.timeline);
    state.selectedHistoryRevision=revision;
    state.message="Compared saved revision "+revision+" with current revision "+state.serverRevision+".";
   }else{
    if(revision===state.serverRevision){state.message="This is already the current revision.";paint();return;}
    if(!window.confirm("Restore revision "+revision+"? This creates a new revision and preserves the current version in history."))return;
    const current=state.timeline;
    state.timeline={...structuredClone(snapshot.timeline),id:current.id,projectId:current.projectId,name:current.name,revision:state.serverRevision,createdAt:current.createdAt,updatedAt:new Date().toISOString(),metadata:{...snapshot.timeline.metadata,restoredFromRevision:revision,restoredAt:new Date().toISOString()}};
    await persist();
    await refresh();
    await loadRevisionHistory();
    state.message="Restored revision "+revision+" as new revision "+state.serverRevision+". Previous revisions remain available.";
   }
  }catch(error){state.message=error instanceof Error?error.message:"Revision history action failed.";}
  paint();return;
 }

 if(type==="cloud-output-link"&&state.cloudRenderOutputAssetId){try{const result=await apiRequest<{url:string}>("/api/cloud/assets/"+state.cloudRenderOutputAssetId);state.cloudRenderOutputUrl=result.url;state.message="A short-lived private preview link is ready.";}catch(error){state.message=error instanceof Error?error.message:"Could not create a private master preview link.";}paint();return;}
 if(type==="cloud-job"&&state.cloudRenderJobId){try{const result=await apiRequest<{job:{id:string;status:string;progress?:number;output?:CloudTimelineJobOutput}}>("/api/cloud/jobs/"+state.cloudRenderJobId);state.cloudRenderJobStatus=result.job.status;const mastering=result.job.output?.render?.audioMastering,measurement=mastering?.measurement,qc=mastering?.qualityControl;const audioQc=mastering?.applied===true&&measurement?" · Audio QC "+(qc?.passed===true?"PASS":"REVIEW")+(Number.isFinite(measurement.integratedLoudness)?" · "+Number(measurement.integratedLoudness).toFixed(1)+" LUFS":"")+(Number.isFinite(measurement.loudnessRange)?" · LRA "+Number(measurement.loudnessRange).toFixed(1)+" LU":"")+(Number.isFinite(measurement.truePeak)?" · "+Number(measurement.truePeak).toFixed(1)+" dBTP":""):"";state.message="Cloud render "+result.job.status+" · "+Number(result.job.progress||0)+"%"+(result.job.output?.outputAsset?.id?" · output asset "+result.job.output.outputAsset.id:"")+audioQc;if(result.job.status==="succeeded")await refresh();}catch(error){state.message=error instanceof Error?error.message:"Could not refresh cloud render status.";}paint();return;}
 if(type==="render"){
  if(!state.timeline||!state.ffmpeg){state.message="FFmpeg is required to render a master file.";paint();return;}
  try{
   await persist();
   if(state.mode==="cloud"){const queued=await apiRequest<{job:{id:string;status:string}}>("/api/cloud/timelines/"+state.timeline.id+"/render",{method:"POST",headers:{"content-type":"application/json","idempotency-key":crypto.randomUUID()},body:JSON.stringify({})});state.cloudRenderJobId=queued.job.id;state.cloudRenderJobStatus=queued.job.status;}else await apiRequest("/api/jobs",{method:"POST",headers:{"content-type":"application/json","idempotency-key":crypto.randomUUID()},body:JSON.stringify({jobType:"timeline.render",timelineId:state.timeline.id,projectId:state.timeline.projectId||undefined})});
   state.message=state.mode==="cloud"?"Cloud master render queued. Check Cloud Projects for durable job status.":"Master render queued. Check Production Operations for progress and the finished MP4.";
   window.dispatchEvent(new Event("ev:jobs-updated"));
  }catch(error){state.message=error instanceof Error?error.message:"Render could not be queued.";}
  paint();return;
 }
 if(type==="duplicate-variant"){try{await duplicateTimelineVariant();}catch(error){state.message=error instanceof Error?error.message:"Could not create timeline variant.";}paint();return;} if(type==="approve-campaign-framing"){
  if(!state.timeline){state.message="Open a campaign timeline before approving framing.";paint();return;}
  const report=assessCampaignDeliveryPreflight(state.timeline);
  if(!report.canApprove){state.message=report.findings.find(item=>item.severity==="error")?.message||"Campaign framing is not ready for approval.";paint();return;}
  const previous=structuredClone(state.timeline),previousHistory=state.timelineHistory;
  recordUndo();
  const current=state.timeline.metadata?.campaignDelivery as Record<string,unknown>;
  const currentReview=(current.review&&typeof current.review==="object"?current.review:{}) as Record<string,unknown>;
  const currentExport=(current.export&&typeof current.export==="object"?current.export:{}) as Record<string,unknown>;
  state.timeline.metadata={
   ...(state.timeline.metadata||{}),
   campaignDelivery:{
    ...current,
    review:{...currentReview,required:true,status:"approved",approvedAt:new Date().toISOString()},
    export:{...currentExport,renderReady:false,status:"ready_to_render"}
   }
  };
  commitUndo("Approve campaign framing");
  try{await persist();state.message="Framing approval saved. The timeline is eligible for rendering, but no export has been rendered or certified yet.";}
  catch(error){state.timeline=previous;state.timelineHistory=previousHistory;cancelPendingTimelineEdit();state.message=error instanceof Error?error.message:"Framing approval could not be saved.";}
  paint();return;
 }
 if(type==="compile-campaign-formats"){try{await createCampaignFormatSet();}catch(error){state.message=error instanceof Error?error.message:"Campaign formats could not be created.";}paint();return;} 
 if(type==="media-job-check"&&state.mediaJobId){
  try{
   const result=await apiRequest<{job:{status:string;progress?:number;output?:{outputAsset?:{id:string;name?:string;sha256?:string};metadata?:{signalAnalysis?:{sceneChanges?:number[];unavailable?:{check?:string;reason?:string}[]}}};error?:{message?:string}}}>((state.mode==="cloud"?"/api/cloud/jobs/":"/api/jobs/")+state.mediaJobId);
   state.message="Media job "+result.job.status+" · "+Number(result.job.progress||0)+"%";
   if(result.job.status==="succeeded"){
    const kind=state.mediaJobType,clipId=state.mediaClipId;
    if(kind==="media.probe"){
     await refresh();
     const clip=state.timeline?.tracks.flatMap(track=>track.clips).find(item=>item.id===clipId);
     const asset=clip?state.assets.find(item=>item.id===clip.assetId):null;
     const jobMetadata=result.job.output?.metadata;
     const storedProbe=asset?.metadata?.probe as {signalAnalysis?:{sceneChanges?:number[];unavailable?:{check?:string;reason?:string}[]}}|undefined;
     const analysis=jobMetadata?.signalAnalysis||storedProbe?.signalAnalysis;
     const cuts=Array.isArray(analysis?.sceneChanges)?analysis.sceneChanges:[];
     if(!clip||!asset){state.message="Scene analysis completed, but the source clip is no longer on this timeline. No markers were inserted.";state.mediaJobId="";state.mediaJobType="";paint();return;}
     if(!Array.isArray(analysis?.sceneChanges)){
      const unavailable=analysis?.unavailable?.map(item=>item.check||item.reason).filter(Boolean).join(", ");
      state.message=unavailable?"Scene analysis unavailable: "+unavailable+". No markers were inserted.":"The worker returned no scene-analysis evidence. No markers were inserted.";
     }else{
      if(clip.speedCurve?.length){state.message="Scene markers are not auto-mapped for variable-speed clips yet. Analyze a constant-speed source clip to avoid inaccurate timecodes.";state.mediaJobId="";state.mediaJobType="";state.mediaClipId="";paint();return;}
      const sourceRate=Number(clip.sourceRange.start.rate);
      const sourceStartSeconds=Number(clip.sourceRange.start.value)/sourceRate;
      const sourceDurationSeconds=Number(clip.sourceRange.duration.value)/Number(clip.sourceRange.duration.rate);
      const frames=mapSceneChangesToTimelineFrames({
       sceneChanges:cuts,sourceStartSeconds,sourceDurationSeconds,
       timelineStartFrame:clip.timelineStart.value,timelineDurationFrames:clip.duration.value,
       timelineFps:fps(),playbackSpeed:Number(clip.speed||1),existingMarkerFrames:state.timeline?.markers.map(marker=>marker.start.value)||[]
      });
      if(frames.length){
       recordUndo();
       frames.forEach((frame,index)=>{state.timeline=addMarker(state.timeline!,{id:crypto.randomUUID(),name:"Scene cut "+String(index+1).padStart(2,"0")+" · "+clip.name,start:rational(frame,fps()),color:"YELLOW"});});
       commitUndo("Add detected scene markers");
       await persist();
       state.message=frames.length+" scene-change review markers added. Inspect each cut before splitting or changing the edit; source footage was not modified.";
      }else state.message="No new scene cuts were found inside the selected clip range. Existing markers and footage were left unchanged.";
     }
     state.mediaJobId="";state.mediaJobType="";state.mediaClipId="";
     paint();return;
    }
    const output=result.job.output?.outputAsset;if(!output?.id)throw new Error("The completed media job did not return an output asset.");
    await refresh();
    if(kind==="media.proxy"){
     const track=state.timeline?.tracks.find(item=>item.clips.some(clip=>clip.id===clipId)),clip=track?.clips.find(item=>item.id===clipId);
     if(!clip)throw new Error("The source clip is no longer in the selected timeline. The proxy remains in your asset library.");
     clip.metadata={...clip.metadata,proxyAssetId:output.id,proxyAssetName:output.name||"Editing proxy",proxyAssetSha256:output.sha256||"",proxyProfile:"timeline-preview-960p"};
     await persist();
     if(state.mode==="cloud"){
      const proxyAsset=state.assets.find(item=>item.id===output.id);
      if(!proxyAsset)throw new Error("The completed cloud proxy is not visible in the private asset library yet.");
      state.proxyPreviewUrl=await previewUrlForAsset(proxyAsset);
      state.message="Private cloud proxy generated, linked to this clip and verified for preview. Master renders still use the original source.";
     }else{
      const blob=await apiRequestBlob("/api/assets/"+encodeURIComponent(output.id)+"/file");
      if(state.proxyPreviewUrl)URL.revokeObjectURL(state.proxyPreviewUrl);
      state.proxyPreviewUrl=URL.createObjectURL(blob);
      state.message="Proxy generated, linked to this clip and loaded for preview. Master renders still use the original source.";
     }
    }else{
     if(state.mode==="cloud"){
      const thumbnailAsset=state.assets.find(item=>item.id===output.id);
      if(!thumbnailAsset)throw new Error("The completed private thumbnail is not visible in the asset library yet.");
      state.previewFrameUrl=await previewUrlForAsset(thumbnailAsset);
     }else{
      const blob=await apiRequestBlob("/api/assets/"+encodeURIComponent(output.id)+"/file");
      if(state.previewFrameUrl.startsWith("blob:"))URL.revokeObjectURL(state.previewFrameUrl);
      state.previewFrameUrl=URL.createObjectURL(blob);
     }
     state.message="Private source-frame thumbnail extracted and loaded into the clip preview.";
    }
    state.mediaJobId="";state.mediaJobType="";
   }else if(result.job.status==="failed"||result.job.status==="cancelled"){
    state.message=result.job.error?.message||("Media job "+result.job.status+".");state.mediaJobId="";state.mediaJobType="";
   }
  }catch(error){state.message=error instanceof Error?error.message:"Could not check media job.";}
  paint();return;
 }
 if(type==="preview-proxy"){
  const clip=state.timeline?.tracks.flatMap(track=>track.clips).find(item=>item.id===action.dataset.clip);
  const proxyId=typeof clip?.metadata?.proxyAssetId==="string"?clip.metadata.proxyAssetId:"";
  if(!proxyId){state.message="Generate a proxy before previewing this clip.";paint();return;}
  try{if(state.mode==="cloud"){const asset=state.assets.find(item=>item.id===proxyId);if(!asset)throw new Error("The private proxy asset is not available in this project.");state.proxyPreviewUrl=await previewUrlForAsset(asset);}else{const blob=await apiRequestBlob("/api/assets/"+encodeURIComponent(proxyId)+"/file");if(state.proxyPreviewUrl)URL.revokeObjectURL(state.proxyPreviewUrl);state.proxyPreviewUrl=URL.createObjectURL(blob);}state.mediaClipId=clip!.id;state.message="Proxy preview loaded. Original media remains the master-render source.";}catch(error){state.message=error instanceof Error?error.message:"Proxy preview could not be loaded."; }
  paint();return;
 }
 if(type==="generate-proxy"||type==="generate-frame-preview"){
  const timeline=state.timeline;
  if(state.mode==="cloud"){
   if(!timeline){state.message="Open a timeline before creating a proxy or frame preview.";paint();return;}
   const clipId=action.dataset.clip||"",clip=timeline.tracks.flatMap(track=>track.clips).find(item=>item.id===clipId),asset=clip?state.assets.find(item=>item.id===clip.assetId):null;
   if(!clip||!asset||!asset.mediaType.startsWith("video/")){state.message="Select a cloud video clip with an accessible source asset.";paint();return;}
   try{
    const frameInput=document.querySelector<HTMLInputElement>("#tl-preview-source-frame");
    const sourceFrame=Math.max(0,Math.min(100000000,Number(frameInput?.value??clip.sourceRange.start.value)||0));
    const seconds=Math.min(3600,sourceFrame/sourceRate(asset,"video"));
    const operation=type==="generate-proxy"?"proxy":"thumbnail";
    const queued=await apiRequest<{job:{id:string;status:string}}>("/api/cloud/assets/"+encodeURIComponent(asset.id)+"/media-jobs",{method:"POST",headers:{"content-type":"application/json","idempotency-key":crypto.randomUUID()},body:JSON.stringify(operation==="proxy"?{operation}:{operation,seconds})});
    state.mediaJobId=queued.job.id;state.mediaJobType=operation==="proxy"?"media.proxy":"media.thumbnail";state.mediaClipId=clipId;state.message=operation==="proxy"?"Private cloud editing proxy queued. Original source remains unchanged.":"Private cloud frame thumbnail queued.";
    window.dispatchEvent(new Event("ev:jobs-updated"));
   }catch(error){state.message=error instanceof Error?error.message:"Cloud preview job could not be queued.";}
   paint();return;
  }
  if(!timeline){state.message="Open a timeline before creating a proxy or frame preview.";paint();return;}
  const clipId=action.dataset.clip||"",clip=timeline.tracks.flatMap(track=>track.clips).find(item=>item.id===clipId),asset=clip?state.assets.find(item=>item.id===clip.assetId):null;
  if(!clip||!asset||!asset.mediaType.startsWith("video/")){state.message="Select a video clip with an accessible source asset.";paint();return;}
  try{
   const jobType=type==="generate-proxy"?"media.proxy":"media.thumbnail";
   const frameInput=document.querySelector<HTMLInputElement>("#tl-preview-source-frame");
   const sourceFrame=Math.max(0,Math.min(100000000,Number(frameInput?.value??clip.sourceRange.start.value)||0));
   const seconds=sourceFrame/sourceRate(asset,"video");
   const body=jobType==="media.proxy"?{jobType,sourceAssetId:asset.id,projectId:timeline.projectId||undefined,container:"mp4",videoCodec:"libx264",audioCodec:"aac",preset:"veryfast",proxyWidth:960,proxyCrf:28,proxyProfile:"timeline-preview-960p"}:{jobType,sourceAssetId:asset.id,projectId:timeline.projectId||undefined,seconds};
   const queued=await apiRequest<{job:{id:string;status:string}}>("/api/jobs",{method:"POST",headers:{"content-type":"application/json","idempotency-key":crypto.randomUUID()},body:JSON.stringify(body)});
   state.mediaJobId=queued.job.id;state.mediaJobType=jobType;state.mediaClipId=clipId;state.message=(jobType==="media.proxy"?"960p editing proxy":"Frame preview")+" queued. Use Check media job to attach or load the output.";
   window.dispatchEvent(new Event("ev:jobs-updated"));
  }catch(error){state.message=error instanceof Error?error.message:"Media job could not be queued.";}
  paint();return;
 }

 if(!state.timeline)return;
 const trackId=action.dataset.track||"",clipId=action.dataset.clip||"";
 if(type==="split"){
  recordUndo();const track=state.timeline.tracks.find(t=>t.id===trackId),clip=track?.clips.find(c=>c.id===clipId);if(!track||!clip){cancelPendingTimelineEdit();return;}
  const splitAt=Math.round(clip.timelineStart.value+clip.duration.value/2);
  state.timeline=splitClip(state.timeline,trackId,clipId,splitAt,crypto.randomUUID());commitUndo("Split clip");
 }else if(type==="trim"){recordUndo();state.timeline=trimClip(state.timeline,trackId,clipId,12,12);commitUndo("Trim clip");}
 else if(type==="move"){
  recordUndo();const from=state.timeline.tracks.findIndex(t=>t.id===trackId);const target=state.timeline.tracks[(from+1)%state.timeline.tracks.length];if(!target){cancelPendingTimelineEdit();return;}
  const clip=state.timeline.tracks[from].clips.find(c=>c.id===clipId);if(!clip){cancelPendingTimelineEdit();return;}
  const start=maxEnd()+12;state.timeline=moveClip(state.timeline,trackId,clipId,target.id,start);commitUndo("Move clip");
 }else if(type==="remove"){
  const track=state.timeline.tracks.find(item=>item.id===trackId),clip=track?.clips.find(item=>item.id===clipId);
  if(!track||!clip){state.message="The selected clip is no longer in this timeline.";paint();return;}
  if(!window.confirm("Delete “"+clip.name+"”? Other tracks and clip positions will stay unchanged. You can undo this edit."))return;
  try{recordUndo();state.timeline=removeClip(state.timeline,trackId,clipId);commitUndo("Delete clip");if(state.selectedClipId===clipId)state.selectedClipId="";}
  catch(error){cancelPendingTimelineEdit();state.message=error instanceof Error?error.message:"Clip deletion was rejected.";paint();return;}
 }else if(type==="move-track"){
  const direction=action.dataset.direction;
  if(direction!=="up"&&direction!=="down"){state.message="Choose a valid track direction.";paint();return;}
  try{recordUndo();state.timeline=moveTrack(state.timeline,trackId,direction);commitUndo("Move track");state.selectedTrack=trackId;}
  catch(error){cancelPendingTimelineEdit();state.message=error instanceof Error?error.message:"Track could not be reordered.";paint();return;}
 }else if(type==="remove-track"){
  const track=state.timeline.tracks.find(item=>item.id===trackId);
  if(!track){state.message="The selected track is no longer in this timeline.";paint();return;}
  if(!window.confirm("Remove track “"+track.name+"” and its clips from this timeline? Source assets remain in the asset library. You can undo this edit."))return;
  try{
   recordUndo();state.timeline=removeTrack(state.timeline,trackId);commitUndo("Remove track");
   if(state.selectedTrack===trackId||track.clips.some(clip=>clip.id===state.selectedClipId)){state.selectedTrack="";state.selectedClipId="";}
  }catch(error){cancelPendingTimelineEdit();state.message=error instanceof Error?error.message:"Track removal was rejected.";paint();return;}
 }else if(type==="export"){
  const content=JSON.stringify(toOpenTimelineIo(state.timeline),null,2);
  const blob=new Blob([content],{type:"application/json"}),url=URL.createObjectURL(blob),a=document.createElement("a");
  a.href=url;a.download=(state.timeline.name||"timeline").replace(/[^a-z0-9-_]/gi,"-")+".otio.json";a.click();URL.revokeObjectURL(url);return;
 }
 state.message="Saving timeline revision…";paint();
 try{await persist();if(type==="remove")state.message="Clip deleted. Other tracks and clip positions were left unchanged; Undo can restore it.";else if(type==="remove-track")state.message="Track removed from the timeline. Source assets remain in the asset library; Undo restores the track and clips.";else if(type==="move-track")state.message="Track order updated. Undo restores the previous lane order.";}catch(error){state.message=error instanceof Error?error.message:"Save failed.";state.status="offline";}paint();
}
document.addEventListener("submit",async event=>{
 const form=event.target as HTMLFormElement;
 if(form.id==="tl-edit-session-form"){
  event.preventDefault();
  if(state.mode!=="cloud"||!state.timeline||!state.cloudProjectId){state.editSessionStatus="Select an authorized cloud project and saved timeline first.";paint();return;}
  const data=new FormData(form),clipIds=data.getAll("clipIds").map(value=>String(value)),startSeconds=Number(data.get("startSeconds")),endSeconds=Number(data.get("endSeconds")),tool=String(data.get("tool")||""),prompt=String(data.get("prompt")||"").trim(),resolution=String(data.get("resolution")||"720p"),maxEstimatedUsd=Number(data.get("maxEstimatedUsd"));
  const selected=state.timeline.tracks.filter(track=>track.kind==="video").flatMap(track=>track.clips).filter(clip=>clipIds.includes(clip.id));
  const durations=selected.map(clip=>{const duration=clip.sourceRange?.duration||clip.duration;return Number(duration?.value)/Number(duration?.rate||1);});
  if(selected.length!==clipIds.length||selected.length<1||selected.length>100||durations.some(value=>!Number.isFinite(value)||value<2)||!Number.isFinite(startSeconds)||!Number.isFinite(endSeconds)||startSeconds<0||endSeconds<=startSeconds||endSeconds-startSeconds<2||endSeconds-startSeconds>30||durations.some(value=>endSeconds>value)||!prompt||prompt.length>1000||!Number.isFinite(maxEstimatedUsd)||maxEstimatedUsd<0.01||maxEstimatedUsd>100000){
   state.editSessionStatus="Check the selected shots, available source durations, 2–30 second edit range, prompt and estimate budget.";state.editSessionPlan=null;paint();return;
  }
  const timelineId=state.timeline.id,revision=state.serverRevision,sourceDurationSeconds=Math.min(...durations);
  state.editSessionPlan=null;state.editSessionTimelineId=timelineId;state.editSessionRevision=revision;state.editSessionStatus="Comparing verified editing routes and provider estimates for "+selected.length+" shot(s)…";paint();
  try{
   const result=await apiRequest<VideoEditSessionPlan>("/api/video-edit-session-plan",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({sourceDurationSeconds,resolution,maxEstimatedUsd,edits:selected.map(clip=>({id:crypto.randomUUID(),shotId:clip.id,tool,startSeconds,endSeconds,prompt}))})});
   if(state.timeline?.id!==timelineId||state.serverRevision!==revision){state.editSessionStatus="The timeline changed while planning. Refresh the timeline and preview again.";state.editSessionPlan=null;}
   else{state.editSessionPlan=result;state.editSessionTimelineId=timelineId;state.editSessionRevision=revision;state.editSessionStatus="Editing plan ready for "+selected.length+" shot(s). Review every route and cost before any separate execution approval.";}
  }catch(error){state.editSessionPlan=null;state.editSessionStatus=error instanceof Error?error.message:"Editing session planning failed.";}
  paint();return;
 }
 if(form.id==="tl-revision-impact-form"){
  event.preventDefault();
  if(state.mode!=="cloud"||!state.timeline||!state.cloudProjectId){state.revisionImpactStatus="Select an authorized cloud project and saved timeline first.";paint();return;}
  const data=new FormData(form),clipId=String(data.get("clipId")||""),changeRequest=String(data.get("changeRequest")||"").trim(),operation=String(data.get("operation")||"local-edit") as RevisionOperation;
  const clip=state.timeline.tracks.find(track=>track.kind==="video"&&track.clips.some(item=>item.id===clipId))?.clips.find(item=>item.id===clipId);
  if(!clip||!changeRequest){state.revisionImpactStatus="Choose a video shot and describe the requested change.";paint();return;}
  if(!["local-edit","replace-shot","structural-replan"].includes(operation)){state.revisionImpactStatus="Choose a supported revision operation.";paint();return;}
  const timelineId=state.timeline.id,revision=state.serverRevision;
  state.revisionImpactGraph=null;state.revisionImpactTimelineId=timelineId;state.revisionImpactStatus="Tracing authorized project assets and downstream production dependencies…";paint();
  try{
   const result=await apiRequest<{graph:RevisionImpactGraph;timelineId:string;timelineRevision:number}>("/api/cloud/timelines/"+encodeURIComponent(timelineId)+"/revision-impact",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({expectedRevision:revision,requestId:crypto.randomUUID(),changeRequest,changedArtifactIds:["shot:"+clipId],operation})});
   if(result.timelineId!==timelineId||result.timelineRevision!==state.serverRevision){state.revisionImpactStatus="The timeline changed while this preview was running. Refresh and preview again.";state.revisionImpactGraph=null;}
   else{state.revisionImpactGraph=result.graph;state.revisionImpactTimelineId=timelineId;state.revisionImpactStatus="Impact preview ready for saved revision r"+result.timelineRevision+" · no timeline changes made.";}
  }catch(error){
   state.revisionImpactGraph=null;
   state.revisionImpactStatus=error instanceof Error?error.message:"Revision impact preview failed.";
  }
  paint();return;
 }
 if(form.id==="tl-create-template"){event.preventDefault();const data=new FormData(form);void createFromTemplate(String(data.get("templateId")||"")).catch(error=>{state.message=error instanceof Error?error.message:"Template sequence creation failed.";paint();});return;}
 if(form.dataset.tlAttachStoryboardShot){event.preventDefault();void attachStoryboardAssetToShot(form);return;}
 if(form.dataset.tlStoryboardShot){event.preventDefault();void updateStoryboardTimelineShot(form);return;}
 if(form.id==="tl-media-search"){event.preventDefault();const query=String(new FormData(form).get("query")||"").trim();state.mediaSearchQuery=query;if(state.mode==="cloud"&&!state.cloudProjectId){state.mediaSearchResults=[];state.mediaSearchStatus="Select an authorized cloud project before searching private media.";paint();return;}if(query.length<2){state.mediaSearchResults=[];state.mediaSearchStatus="Enter at least two characters to search.";paint();return;}state.mediaSearchResults=rankMediaAssets(state.assets,query,{projectId:state.mode==="cloud"?state.cloudProjectId:undefined,limit:20});state.mediaSearchStatus=state.mediaSearchResults.length+" matching accessible asset(s) · "+(state.mode==="cloud"?"selected cloud project":"current local library");paint();return;}
 if(form.id==="tl-creative-director"){event.preventDefault();const data=new FormData(form);state.creativeBrief={title:String(data.get("title")||""),brief:String(data.get("brief")||""),audience:String(data.get("audience")||""),channel:String(data.get("channel")||""),style:String(data.get("style")||""),targetDurationSeconds:Number(data.get("targetDurationSeconds")||60),aspectRatio:String(data.get("aspectRatio")||"9:16"),frameRate:Number(data.get("frameRate")||30)};const input={title:state.creativeBrief.title,brief:state.creativeBrief.brief,audience:state.creativeBrief.audience,channel:state.creativeBrief.channel,style:state.creativeBrief.style,duration:state.creativeBrief.targetDurationSeconds+" seconds"};if(!window.confirm("Send this brief to the configured text model? Remote model usage may incur charges. No media will be generated."))return;state.creativeStatus="Generating structured creative direction…";paint();void apiRequest<{plan:Record<string,unknown>;model:string;usage?:{totalTokens?:number}|null}>("/api/creative/director",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({projectId:state.mode==="cloud"?state.cloudProjectId||undefined:state.timeline?.projectId||undefined,input})}).then(result=>{state.creativePlan=result.plan;state.storyboard=null;state.creativeStatus="Direction validated · "+result.model+(result.usage?.totalTokens?" · "+result.usage.totalTokens+" tokens":"");state.storyboardStatus="Review the direction, then compile a storyboard.";paint();}).catch(error=>{state.creativeStatus=error instanceof Error?error.message:"Creative direction is unavailable.";paint();});return;}
 if(!state.timeline)return;
 if(form.id==="tl-review-create"){
  event.preventDefault();
  if(state.mode!=="cloud"||!state.timeline||!state.cloudProjectId){state.reviewMessage="Select a saved cloud project timeline first.";paint();return;}
   const data=new FormData(form),assetId=String(data.get("assetId")||""),asset=state.assets.find(item=>item.id===assetId),assetSha256=String(asset?.sha256||"").toLowerCase(),frameNumber=Number(data.get("frameNumber")),body=String(data.get("body")||"").trim(),decision=String(data.get("decision")||"comment");
   if(!asset||!/^[a-f0-9]{64}$/.test(assetSha256)||!Number.isSafeInteger(frameNumber)||frameNumber<0||frameNumber>100000000||!body||body.length>10000||!["comment","approve","request_changes"].includes(decision)){state.reviewMessage="Choose a project source asset with a verified SHA-256, a valid frame and a review note.";paint();return;}
   state.reviewMessage="Saving review against timeline revision "+state.serverRevision+" and source fingerprint "+assetSha256.slice(0,12)+"…";paint();
   void apiRequest<{review:CloudReview}>("/api/cloud/reviews",{method:"POST",headers:{"content-type":"application/json","idempotency-key":"review-"+crypto.randomUUID()},body:JSON.stringify({projectId:state.cloudProjectId,assetId,assetSha256,timelineId:state.timeline.id,timelineRevision:state.serverRevision,frameNumber,body,decision})}).then(async()=>{await loadCloudReviews();state.reviewMessage="Frame-accurate review saved and bound to the exact source media version.";form.reset();paint();}).catch(error=>{state.reviewMessage=error instanceof Error?error.message:"Review could not be saved.";paint();});
  return;
 }
 if(form.id==="tl-audio-mastering"){
  event.preventDefault();
  if(state.mode!=="cloud"){state.message="Audio mastering controls are available for cloud rendering only.";paint();return;}
  const data=new FormData(form);
  let mastering;
  try{mastering=normalizeAudioMasteringSettings({enabled:data.get("enabled")==="on",profile:data.get("profile"),integratedLoudness:data.get("integratedLoudness"),loudnessRange:data.get("loudnessRange"),truePeak:data.get("truePeak"),dualMono:data.get("dualMono")==="on"});}
  catch(error){state.message=error instanceof Error?error.message:"Mastering settings are invalid.";paint();return;}
  recordUndo();state.timeline.audioMastering=mastering;commitUndo("Change audio mastering");
  state.message="Saving cloud audio mastering settings…";
  void persist().then(()=>{state.message="Cloud audio mastering settings saved to this timeline revision.";paint();}).catch(error=>{state.message=error instanceof Error?error.message:"Mastering settings could not be saved.";paint();});
  return;
 }
 if(form.id==="tl-detect-scenes"){
  event.preventDefault();
  const data=new FormData(form),clipId=String(data.get("clipId")||"");
  const clip=state.timeline.tracks.flatMap(track=>track.kind==="video"?track.clips:[]).find(item=>item.id===clipId);
  const asset=clip?state.assets.find(item=>item.id===clip.assetId):null;
  if(!clip||!asset||!asset.mediaType.startsWith("video/")){state.message="Choose an accessible video clip on the current timeline.";paint();return;}
  void (async()=>{
   try{
    const queued=state.mode==="cloud"
     ?await apiRequest<{job:{id:string;status:string}}>("/api/cloud/assets/"+encodeURIComponent(asset.id)+"/media-jobs",{method:"POST",headers:{"content-type":"application/json","idempotency-key":crypto.randomUUID()},body:JSON.stringify({jobType:"media.probe"})})
     :await apiRequest<{job:{id:string;status:string}}>("/api/jobs",{method:"POST",headers:{"content-type":"application/json","idempotency-key":crypto.randomUUID()},body:JSON.stringify({jobType:"media.probe",sourceAssetId:asset.id,projectId:state.timeline?.projectId||undefined})});
    state.mediaJobId=queued.job.id;state.mediaJobType="media.probe";state.mediaClipId=clip.id;
    state.message="Scene analysis queued. Check media job when FFmpeg finishes; detected cuts will become editable review markers.";
    window.dispatchEvent(new Event("ev:jobs-updated"));
   }catch(error){state.message=error instanceof Error?error.message:"Scene analysis could not be queued.";}
   paint();
  })();
  return;
 }
 if(form.id==="tl-paper-edit"){
  event.preventDefault();
  const selectedCueIndices=Array.from(form.querySelectorAll<HTMLInputElement>("[data-tl-paper-cue]:checked")).map(input=>Number(input.dataset.tlPaperCue));
  const data=new FormData(form),clipId=String(data.get("clipId")||""),transcript=String(data.get("transcript")||"");
  const sourceTrack=state.timeline.tracks.find(track=>track.kind==="video"&&track.clips.some(clip=>clip.id===clipId));
  const sourceClip=sourceTrack?.clips.find(clip=>clip.id===clipId);
  const asset=sourceClip?state.assets.find(item=>item.id===sourceClip.assetId):null;
  if(!sourceTrack||!sourceClip||!asset||!asset.mediaType.startsWith("video/")){state.message="Choose an accessible source video clip.";paint();return;}
  try{
   const cues=parseTranscriptInput(transcript);
   const next=createTranscriptPaperEditTrack(state.timeline,{
    sourceTrackId:sourceTrack.id,sourceClipId:sourceClip.id,newTrackId:crypto.randomUUID(),
    clipIdPrefix:crypto.randomUUID(),startFrame:Math.ceil(maxEnd()),selectedCueIndices,cues
   });
   recordUndo();state.timeline=next;commitUndo("Build transcript paper edit");
   state.message="Paper Edit created from "+selectedCueIndices.length+" selected transcript cues on a new track. The original source clip is unchanged.";
   void persist().then(paint).catch(error=>{state.message=error instanceof Error?error.message:"Paper Edit save failed.";paint();});
  }catch(error){state.message=error instanceof Error?error.message:"Paper Edit could not be built.";paint();}
  return;
 }
 if(form.id==="tl-insert-workflow-caption"){
  event.preventDefault();
  const data=new FormData(form),assetId=String(data.get("assetId")||"");
  const asset=state.assets.find(item=>item.id===assetId);
  const durationSeconds=Number(asset?.metadata?.durationSeconds);
  if(!asset||asset.mediaType!=="text/vtt"||!asset.name.toLowerCase().endsWith(".vtt")||!Number.isFinite(durationSeconds)||durationSeconds<=0){
   state.message="Choose a generated WebVTT caption asset with verified duration metadata.";paint();return;
  }
  const startSeconds=Number(data.get("startSeconds"));
  try{
   const next=insertWorkflowCaptionAsset(state.timeline,{id:crypto.randomUUID(),assetId:asset.id,name:asset.name,mediaType:asset.mediaType,durationSeconds,startSeconds,newTrackId:crypto.randomUUID()});
   recordUndo();state.timeline=next;commitUndo("Insert workflow captions");
   state.message="Caption sidecar inserted as an editable timeline caption clip. Choose a style preset, preview, then render to burn captions into the master.";
   void persist().then(paint).catch(error=>{state.message=error instanceof Error?error.message:"Caption timeline save failed.";paint();});
  }catch(error){state.message=error instanceof Error?error.message:"Caption insertion failed.";paint();}
  return;
 }
 if(form.id==="tl-add-track"){
  event.preventDefault();const data=new FormData(form),name=String(data.get("name")||"").trim(),kind=String(data.get("kind")||"video") as TimelineTrack["kind"];
  if(!name)return;
  recordUndo();state.timeline=addTrack(state.timeline,{id:crypto.randomUUID(),name,kind,enabled:true,locked:false,clips:[]});commitUndo("Add track");
  void persist().then(paint).catch(error=>{state.message=error.message;paint();});
 }
 if(form.id==="tl-add-clip"){
  event.preventDefault();const data=new FormData(form),assetId=String(data.get("assetId")||""),trackId=String(data.get("trackId")||"");
  const start=Math.max(0,Number(data.get("start"))||0),sourceIn=Math.max(0,Number(data.get("sourceIn"))||0),duration=Math.max(1,Number(data.get("duration"))||1);
  const asset=state.assets.find(a=>a.id===assetId);if(!asset)return;
  const destination=state.timeline.tracks.find(t=>t.id===trackId);
  if(destination?.kind==="audio"&&!asset.mediaType.startsWith("audio/")){alert("Audio tracks require audio assets.");return;}
  if(destination?.kind==="video"&&!asset.mediaType.startsWith("video/")&&!asset.mediaType.startsWith("image/")){alert("Video tracks require image or video assets.");return;}
  if(destination?.kind==="overlay"&&!asset.mediaType.startsWith("image/")){alert("Overlay tracks currently require still-image assets.");return;}
  if(destination?.kind==="caption"&&(!["text/plain","text/vtt"].includes(asset.mediaType)||!["srt","vtt"].includes(asset.name.toLowerCase().split(".").pop()||""))){alert("Caption tracks require an SRT or VTT text file.");return;}
  recordUndo();const sourceFps=sourceRate(asset,destination?.kind||"video");
  const sourceDuration=duration/fps()*sourceFps;
  try{state.timeline=addClip(state.timeline,trackId,{id:crypto.randomUUID(),assetId,name:asset.name,sourceRange:{start:rational(sourceIn,sourceFps),duration:rational(sourceDuration,sourceFps)},timelineStart:rational(start,fps()),duration:rational(duration,fps()),enabled:true});}
  catch(error){cancelPendingTimelineEdit();alert(error instanceof Error?error.message:String(error));return;}
   commitUndo("Add clip");void persist().then(paint).catch(error=>{state.message=error.message;paint();});
 }
 if(form.id==="tl-clip-inspector"){
  event.preventDefault();const data=new FormData(form),trackId=form.dataset.track||"",clipId=form.dataset.clip||"";
  const track=state.timeline.tracks.find(item=>item.id===trackId),clip=track?.clips.find(item=>item.id===clipId);if(!track||!clip)return;
  const asset=state.assets.find(item=>item.id===clip.assetId);if(!asset)return;
  const speedEditable=(track.kind==="video"&&asset.mediaType.startsWith("video/"))||(track.kind==="audio"&&asset.mediaType.startsWith("audio/"));
  const speedInput=data.get("speed"),speed=speedInput===null?Number(clip.speed??1):Math.max(0.25,Math.min(4,Number(speedInput)||1));
  if(speed!==1&&!(track.kind==="audio"&&asset.mediaType.startsWith("audio/")||track.kind==="video"&&asset.mediaType.startsWith("video/"))){alert("Speed changes require a video or audio source asset.");return;}
  let speedCurve:SpeedKeyframe[]|undefined;
  if(track.kind==="video"||track.kind==="audio"){
   if(!speedEditable)speedCurve=clip.speedCurve;
   else{
    const pointTimes=data.getAll("speedPointTime").map(value=>Number(value)),pointSpeeds=data.getAll("speedPointSpeed").map(value=>Number(value));
    if(pointTimes.length!==pointSpeeds.length){alert("Each speed keyframe needs both a time and speed.");return;}
    speedCurve=pointTimes.length?pointTimes.map((timeSeconds,index)=>({timeSeconds,speed:pointSpeeds[index]})):undefined;
   }
   if(speedCurve&&(speedCurve.length<2||speedCurve.length>64||speedCurve[0]?.timeSeconds!==0||speedCurve.some((point,index)=>!point||!Number.isFinite(point.timeSeconds)||!Number.isFinite(point.speed)||point.speed<0.25||point.speed>4||point.timeSeconds<0||(index>0&&point.timeSeconds<=speedCurve![index-1].timeSeconds)))){
    alert("Speed curves require 2–64 ordered keyframes, starting at zero, with speeds from 0.25× to 4×.");return;
   }
  }
  const originalTimeline=structuredClone(state.timeline);recordUndo();
  const start=Math.max(0,Number(data.get("start"))||0),duration=Math.max(1,Number(data.get("duration"))||1),sourceIn=Math.max(0,Number(data.get("sourceIn"))||0),sourceFps=sourceRate(asset,track.kind);
  const sourceDurationSeconds=integrateSpeedCurve(speedCurve,duration/fps(),speed);
  clip.name=String(data.get("name")||clip.name).trim()||clip.name;
  clip.timelineStart=rational(start,fps());clip.duration=rational(duration,fps());clip.speed=speed;
  if(track.kind==="video"||track.kind==="audio")clip.speedCurve=speedCurve;
  if(track.kind==="video"&&data.get("motionInterpolation")==="optical-flow"&&!(speed<1||(speedCurve||[]).some(point=>point.speed<1))){state.timeline=originalTimeline;cancelPendingTimelineEdit();alert("Optical-flow interpolation requires at least one slow-motion section below 1×.");return;}
  clip.sourceRange={start:rational(sourceIn,sourceFps),duration:rational(sourceDurationSeconds*sourceFps,sourceFps)};
  if(track.kind==="video"){
   if(["dip-to-black","crossfade","wipeleft","wiperight","wipeup","wipedown","slideleft","slideright","slideup","slidedown"].includes(String(data.get("transitionType")))&&data.get("transitionType")!=="")clip.transitionToNext={type:data.get("transitionType") as "dip-to-black"|"crossfade"|"wipeleft"|"wiperight"|"wipeup"|"wipedown"|"slideleft"|"slideright"|"slideup"|"slidedown",fadeFrames:Math.max(1,Math.min(240,Math.floor(Number(data.get("transitionFadeFrames"))||12)))};
   else delete clip.transitionToNext;
  }
  if(track.kind==="audio"){
   if(data.get("transitionType")==="crossfade")clip.transitionToNext={type:"crossfade",fadeFrames:Math.max(1,Math.min(240,Math.floor(Number(data.get("transitionFadeFrames"))||12)))};
   else delete clip.transitionToNext;
  }
  if(track.kind==="video"){const metadata:Record<string,unknown>={...clip.metadata,x:Math.max(-16384,Math.min(16384,Number(data.get("x"))||0)),y:Math.max(-16384,Math.min(16384,Number(data.get("y"))||0)),width:Math.max(16,Math.min(16384,Number(data.get("width"))||state.timeline!.width)),height:Math.max(16,Math.min(16384,Number(data.get("height"))||state.timeline!.height)),opacity:Math.max(0,Math.min(1,Number(data.get("opacity")??1))),rotation:Math.max(-3600,Math.min(3600,Number(data.get("rotation"))||0)),motionPlaybackMode:(data.get("motionPlaybackMode")==="loop"||data.get("motionPlaybackMode")==="ping-pong"?data.get("motionPlaybackMode"):"none"),motionKeyframes:clip.metadata?.motionKeyframes,timelineEffects:{brightness:Math.max(-0.5,Math.min(0.5,Number(data.get("effectBrightness"))||0)),contrast:Math.max(0.5,Math.min(2,Number(data.get("effectContrast"))||1)),saturation:Math.max(0,Math.min(2,Number(data.get("effectSaturation"))||1)),denoise:Math.max(0,Math.min(10,Number(data.get("effectDenoise"))||0)),sharpen:Math.max(0,Math.min(1,Number(data.get("effectSharpen"))||0))}};if(data.get("motionInterpolation")==="optical-flow")metadata.motionInterpolation="optical-flow";else delete metadata.motionInterpolation;clip.metadata=metadata;}
  if(track.kind==="audio"){clip.gainDb=Math.max(-60,Math.min(24,Number(data.get("gainDb"))||0));clip.pan=Math.max(-1,Math.min(1,Number(data.get("pan"))||0));}
   if(track.kind==="video"||track.kind==="audio"){
    const clipDurationSeconds=duration/fps();
    const fadeInSeconds=Math.max(0,Math.min(clipDurationSeconds,Number(data.get("fadeInSeconds"))||0));
    const fadeOutSeconds=Math.max(0,Math.min(clipDurationSeconds,Number(data.get("fadeOutSeconds"))||0));
    clip.metadata={...clip.metadata,fadeInSeconds,fadeOutSeconds};
   }
  if(track.kind==="overlay")clip.metadata={...clip.metadata,x:Math.max(-16384,Math.min(16384,Number(data.get("x"))||0)),y:Math.max(-16384,Math.min(16384,Number(data.get("y"))||0)),width:Math.max(16,Math.min(16384,Number(data.get("width"))||16)),height:Math.max(16,Math.min(16384,Number(data.get("height"))||16)),opacity:Math.max(0,Math.min(1,Number(data.get("opacity")??1))),rotation:Math.max(-3600,Math.min(3600,Number(data.get("rotation"))||0)),motionPlaybackMode:(data.get("motionPlaybackMode")==="loop"||data.get("motionPlaybackMode")==="ping-pong"?data.get("motionPlaybackMode"):"none"),motionKeyframes:clip.metadata?.motionKeyframes};
  if(track.kind==="caption")clip.metadata={...clip.metadata,presetId:String(data.get("captionPreset")||"")||undefined,fontName:String(data.get("fontName")||"DejaVu Sans").slice(0,48),fontSize:Math.max(12,Math.min(96,Number(data.get("fontSize"))||32)),primaryColor:/^#[0-9a-f]{6}$/i.test(String(data.get("primaryColor")||""))?String(data.get("primaryColor")):"#FFFFFF",alignment:Math.max(1,Math.min(9,Number(data.get("alignment"))||2)),backgroundMode:data.get("backgroundMode")==="none"?"none":"box",backgroundColor:/^#[0-9a-f]{6}$/i.test(String(data.get("backgroundColor")||""))?String(data.get("backgroundColor")):"#000000",backgroundOpacity:Math.max(0,Math.min(1,Number(data.get("backgroundOpacity")??0.68))),outline:Math.max(0,Math.min(8,Number(data.get("outline")??2))),shadow:Math.max(0,Math.min(8,Number(data.get("shadow")??1))),marginV:Math.max(0,Math.min(240,Number(data.get("marginV"))||42))};
  const previousTrace=readCreativeTrace(clip),creativeTrace={storyBeat:String(data.get("storyBeat")||"").trim().slice(0,120),purpose:String(data.get("purpose")||"").trim().slice(0,500),audiencePromise:String(data.get("audiencePromise")||"").trim().slice(0,300),proofReference:String(data.get("proofReference")||"").trim().slice(0,300),decisionNote:String(data.get("decisionNote")||"").trim().slice(0,500)},nextTrace=Object.values(creativeTrace).some(Boolean)?creativeTrace:null;
  const decisionHistory=appendCreativeDecision(readCreativeDecisionHistory(clip),previousTrace,nextTrace,crypto.randomUUID(),new Date().toISOString());
  const nextMetadata:Record<string,unknown>={...clip.metadata,creativeTraceHistory:decisionHistory};
  if(nextTrace)nextMetadata.creativeTrace=nextTrace;else delete nextMetadata.creativeTrace;
  clip.metadata=nextMetadata;
  const timelineValidation=validateTimeline(state.timeline);
  if(!timelineValidation.valid){
   state.timeline=originalTimeline;cancelPendingTimelineEdit();
    alert(timelineValidation.issues[0].message);
   return;
  }
  commitUndo("Edit clip properties");state.message="Saving clip properties…";void persist().then(paint).catch(error=>{state.message=error.message;paint();});
 }
 if(form.id==="tl-add-marker"){
  event.preventDefault();const data=new FormData(form);recordUndo();
   state.timeline=addMarker(state.timeline,{id:crypto.randomUUID(),name:String(data.get("name")),start:rational(Math.max(0,Number(data.get("frame"))||0),fps()),color:"YELLOW"});commitUndo("Add marker");
  void persist().then(paint).catch(error=>{state.message=error.message;paint();});
 }
});
document.addEventListener("keydown",event=>{
 if(!(event.ctrlKey||event.metaKey)||event.altKey)return;
 const target=event.target as HTMLElement|null;
 if(target?.closest("input,textarea,select,[contenteditable='true'],[contenteditable='']"))return;
 const key=event.key.toLowerCase();
 if(key==="z"){
  event.preventDefault();
  void applyHistoryAction(event.shiftKey?"redo":"undo");
 }else if(key==="y"){
  event.preventDefault();
  void applyHistoryAction("redo");
 }
});
document.addEventListener("visibilitychange",()=>{if(document.visibilityState==="visible")void refreshCloudRenderJobs();});
window.addEventListener("beforeunload",()=>{if(cloudRenderPollingTimer)clearInterval(cloudRenderPollingTimer);cloudRenderPollingTimer=null;});
function filterPaperEditCueSelection(){
 const query=(document.getElementById("tl-paper-edit-search") as HTMLInputElement|null)?.value.trim().toLocaleLowerCase()||"";
 const speaker=(document.getElementById("tl-paper-edit-speaker") as HTMLSelectElement|null)?.value||"";
 const rows=Array.from(document.querySelectorAll<HTMLElement>("[data-tl-paper-cue-row]"));
 let visible=0;
 rows.forEach(row=>{
  const textMatch=!query||row.textContent?.toLocaleLowerCase().includes(query)===true;
  const speakerMatch=!speaker||row.dataset.tlPaperSpeaker===speaker;
  const match=textMatch&&speakerMatch;
  row.hidden=!match;
  if(match)visible++;
 });
 const status=document.getElementById("tl-paper-edit-selection-status");
 if(status){
  const boxes=Array.from(document.querySelectorAll<HTMLInputElement>("[data-tl-paper-cue]"));
  const selected=boxes.filter(box=>box.checked).length;
  status.textContent=boxes.length+" cues · "+selected+" selected · "+visible+" shown";
 }
}
function renderTranscriptPauseAnalysis(){
 const transcript=document.getElementById("tl-paper-edit-transcript") as HTMLTextAreaElement|null;
 const pausePanel=document.getElementById("tl-paper-edit-pauses");
 if(!transcript||!pausePanel||!transcript.value.trim())return;
 try{
  const cues=parseTranscriptInput(transcript.value);
  const input=document.getElementById("tl-paper-edit-pause-threshold") as HTMLInputElement|null;
  const threshold=Number(input?.value||0.75);
  if(!Number.isFinite(threshold)||threshold<0.1||threshold>30){
   pausePanel.textContent="Enter a pause threshold between 0.1 and 30 seconds.";
   return;
  }
  const pauses=analyzeTranscriptPauses(cues,threshold);
  pausePanel.innerHTML=pauses.length
   ?'<strong>'+pauses.length+' pauses of '+threshold.toFixed(1)+'s or longer detected</strong><small style="display:block">These gaps between transcript cues are omitted when selected dialogue is assembled into the contiguous Paper Edit track.</small><ul style="margin:6px 0 0;padding-left:20px">'+pauses.slice(0,8).map(pause=>'<li>'+pause.start.toFixed(2)+'–'+pause.end.toFixed(2)+'s · '+pause.duration.toFixed(2)+'s</li>').join("")+(pauses.length>8?'<li>+'+(pauses.length-8)+' more pauses</li>':'')+'</ul>'
   :'<strong>No long gaps detected</strong><small style="display:block">No gaps of '+threshold.toFixed(1)+'s or longer were found between transcript cues.</small>';
 }catch{pausePanel.textContent="Pause analysis unavailable until the transcript is valid.";}
}
function renderTranscriptTextFlags(cues:ReturnType<typeof parseTranscriptInput>){
 const panel=document.getElementById("tl-paper-edit-text-flags");
 if(!panel)return;
 const flags=analyzeTranscriptText(cues);
 if(!flags.length){panel.innerHTML="<strong>No obvious filler words or repeated words detected.</strong><small style=\"display:block\">This is a text-only review; read the surrounding dialogue before deciding to omit anything.</small>";return;}
 panel.innerHTML="<strong>"+flags.length+" text-review flags</strong><small style=\"display:block\">Potential fillers and adjacent repeated words. These are suggestions, not automatic audio cuts.</small><ul style=\"margin:6px 0 0;padding-left:20px\">"+flags.slice(0,30).map(flag=>"<li><button type=\"button\" class=\"secondary\" data-tl-paper-flag-cue=\""+flag.cueIndex+"\">Cue "+(flag.cueIndex+1)+": "+esc(flag.kind==="filler"?"Filler · "+flag.token:"Repeated · "+flag.token)+"</button>"+(flag.occurrences>1?" ×"+flag.occurrences:"")+"</li>").join("")+(flags.length>30?"<li>+"+(flags.length-30)+" more flags</li>":"")+"</ul>";
}
function renderPaperEditCueSelection(){
 const transcript=document.getElementById("tl-paper-edit-transcript") as HTMLTextAreaElement|null;
 const list=document.getElementById("tl-paper-edit-cues");
 const status=document.getElementById("tl-paper-edit-selection-status");
 if(!transcript||!list||!status)return;
 if(!transcript.value.trim()){list.innerHTML="";const pausePanel=document.getElementById("tl-paper-edit-pauses");if(pausePanel)pausePanel.textContent="Pause analysis appears after a transcript is loaded.";const flagsPanel=document.getElementById("tl-paper-edit-text-flags");if(flagsPanel)flagsPanel.textContent="Filler-word and repetition review appears after a transcript is loaded.";status.textContent="Import or paste a transcript to review individual cues.";return;}
 try{
  const cues=parseTranscriptInput(transcript.value);
  renderTranscriptPauseAnalysis();
  renderTranscriptTextFlags(cues);
  const speakerSelect=document.getElementById("tl-paper-edit-speaker") as HTMLSelectElement|null;
  if(speakerSelect){
   const selectedSpeaker=speakerSelect.value;
   const speakers=Array.from(new Set(cues.map(cue=>cue.speaker).filter((value):value is string=>Boolean(value)))).sort((a,b)=>a.localeCompare(b));
   speakerSelect.innerHTML='<option value="">All speakers</option>'+speakers.map(name=>'<option value="'+esc(name)+'">'+esc(name)+'</option>').join("");
   if(speakers.includes(selectedSpeaker))speakerSelect.value=selectedSpeaker;
  }
  list.innerHTML=cues.map(cue=>'<label data-tl-paper-cue-row data-tl-paper-speaker="'+esc(cue.speaker||"")+'" style="display:flex;gap:8px;align-items:flex-start;padding:6px 2px;border-bottom:1px solid var(--border)"><input type="checkbox" data-tl-paper-cue="'+cue.index+'" checked style="margin-top:3px"><span><strong>'+String(cue.index+1)+'</strong> · '+cue.start.toFixed(2)+'–'+cue.end.toFixed(2)+'s'+(cue.speaker?'<br><small>'+esc(cue.speaker)+'</small>':'')+'<br>'+esc(cue.text)+'</span></label>').join("");
  status.textContent=cues.length+" cues · "+cues.length+" selected";
  filterPaperEditCueSelection();
 }catch(error){
  list.innerHTML="";
  const pausePanel=document.getElementById("tl-paper-edit-pauses");if(pausePanel)pausePanel.textContent="Pause analysis unavailable until the transcript is valid.";const flagsPanel=document.getElementById("tl-paper-edit-text-flags");if(flagsPanel)flagsPanel.textContent="Text review unavailable until the transcript is valid.";
  status.textContent=error instanceof Error?error.message:"Transcript preview unavailable.";
 }
}
document.addEventListener("input",event=>{
 const target=event.target as HTMLInputElement;
 if(target.id==="tl-paper-edit-transcript"){renderPaperEditCueSelection();return;}
 if(target.id==="tl-paper-edit-search"){filterPaperEditCueSelection();return;}
 if(target.id==="tl-paper-edit-pause-threshold"){renderTranscriptPauseAnalysis();return;}
 if(target.id==="tl-paper-edit-speaker"){filterPaperEditCueSelection();return;}
 if(target.id==="tl-audio-master-volume"){
  state.audioMasterVolume=Math.max(0,Math.min(1,Number(target.value)||0));
  state.audioPreviewEngine?.setMasterVolume(state.audioMasterVolume);
 }
});
document.addEventListener("change",async event=>{
 const target=event.target as HTMLInputElement|HTMLSelectElement;
 if(target.id==="tl-paper-edit-speaker"){filterPaperEditCueSelection();return;}
 if(target instanceof HTMLInputElement&&target.hasAttribute("data-tl-paper-cue")){
  const form=target.closest<HTMLFormElement>("#tl-paper-edit");
  if(form)filterPaperEditCueSelection();
  return;
 }
 if(target.id==="tl-paper-edit-file"){
  const file=(target as HTMLInputElement).files?.[0];
  if(!file)return;
  const status=document.getElementById("tl-paper-edit-file-status");
  const transcript=document.getElementById("tl-paper-edit-transcript") as HTMLTextAreaElement|null;
  try{
   if(!/\.(?:srt|vtt)$/i.test(file.name))throw new Error("Choose a .srt SubRip or .vtt WebVTT file.");
   if(file.size>2*1024*1024)throw new Error("Transcript exceeds the 2 MiB limit.");
   const content=await file.text();
   const cues=parseTranscriptInput(content);
   if(!transcript)throw new Error("Transcript editor is unavailable. Reopen the Timeline Editor and try again.");
   transcript.value=content;
   renderPaperEditCueSelection();
   if(status)status.textContent="Loaded "+file.name+" · "+cues.length+" validated cues. Choose the moments to keep, then build the paper edit.";
  }catch(error){
   if(status)status.textContent=error instanceof Error?error.message:"SRT or WebVTT file could not be imported.";
   (target as HTMLInputElement).value="";
  }
  return;
 }
 if(target.id==="tl-caption-preset"){
  const form=target.closest<HTMLFormElement>("#tl-clip-inspector");
  if(form&&target.value){const preset=applyCaptionPreset(target.value);for(const [key,value] of Object.entries(preset)){const field=form.elements.namedItem(key) as HTMLInputElement|HTMLSelectElement|null;if(field)field.value=String(value);}}
  return;
 }
 const captionForm=target.closest<HTMLFormElement>("#tl-clip-inspector");
 if(captionForm&&target.name&&["fontName","fontSize","primaryColor","alignment","backgroundMode","backgroundColor","backgroundOpacity","outline","shadow","marginV"].includes(target.name)){const preset=captionForm.querySelector<HTMLSelectElement>("#tl-caption-preset");if(preset)preset.value="";}
 if(target.name==="profile"&&target.form?.id==="tl-audio-mastering"){
  const loudness=target.form.querySelector<HTMLInputElement>('input[name="integratedLoudness"]');
  if(loudness){loudness.disabled=target.value!=="custom";loudness.setAttribute("aria-disabled",String(loudness.disabled));}
 }
 if(target.id==="tl-mode"){resetTimelineHistory();releaseTimelinePreview();state.mode=target.value==="cloud"?"cloud":"local";state.timeline=null;state.selectedClipId="";state.revisionHistoryOpen=false;state.revisionHistory=[];state.historyComparison=null;state.historyCompareTimeline=null;void refresh().then(paint).catch(error=>{state.status="offline";state.message=error instanceof Error?error.message:"Workspace unavailable.";paint();});}
 if(target.id==="tl-cloud-project"){resetTimelineHistory();releaseTimelinePreview();state.cloudProjectId=target.value;state.timeline=null;state.selectedClipId="";state.revisionHistoryOpen=false;state.revisionHistory=[];state.historyComparison=null;state.historyCompareTimeline=null;void refresh().then(paint).catch(error=>{state.status="offline";state.message=error instanceof Error?error.message:"Cloud project unavailable.";paint();});}
 if(target.id==="tl-saved-sequence"&&target.value){
  const saved=state.mode==="cloud"?state.cloudTimelines.find(t=>t.id===target.value):state.timelines.find(t=>t.id===target.value);
  if(saved){resetTimelineHistory(saved.id);releaseTimelinePreview();state.revisionHistoryOpen=false;state.revisionHistory=[];state.historyComparison=null;state.historyCompareTimeline=null;if(state.mode==="cloud"){const cloud=saved as CloudSavedTimeline;state.timeline=cloud.timeline;state.serverRevision=cloud.revision;void loadVariantComparison().then(paint);}
   else void apiRequest<{timeline:SavedTimeline}>("/api/timelines/"+saved.id).then(result=>{state.timeline=result.timeline.document||null;state.serverRevision=result.timeline.revision;void loadVariantComparison().then(paint);}).catch(error=>{state.message=error.message;paint();});}
 }
});
document.addEventListener("change",event=>{
 const target=event.target as HTMLSelectElement;
 if(target.id==="tl-asset-select"){
  const asset=state.assets.find(a=>a.id===target.value);
  const probe=asset?.metadata?.probe as {format?:{duration?:string}}|undefined;
  const duration=asset?.mediaType==="text/vtt"?Number(asset.metadata?.durationSeconds):Number(probe?.format?.duration);
  const input=document.querySelector<HTMLInputElement>('#tl-add-clip input[name="duration"]');
  if(input&&Number.isFinite(duration))input.value=String(Math.max(1,Math.floor(duration*fps())));
 }
});
function isTimelinePreviewMediaEvent(event:Event){
 const target=event.target;
 return (target instanceof HTMLMediaElement||target instanceof HTMLImageElement)&&Boolean(target.closest("#timeline-playback"));
}
document.addEventListener("waiting",event=>{
 if(!isTimelinePreviewMediaEvent(event))return;
 state.previewDiagnostics.stalls++;updatePreviewDiagnostics();
},true);
document.addEventListener("error",event=>{
 if(!isTimelinePreviewMediaEvent(event))return;
 const media=event.target as HTMLMediaElement,assetId=media.dataset.previewAsset||"";
 state.previewDiagnostics.errors++;
 const failedAsset=state.assets.find(asset=>asset.id===assetId);
 if(failedAsset&&shouldRetryTimelinePreviewUrl(state.mode,assetId,state.previewRefreshAttemptedAssetIds)){
  state.previewRefreshAttemptedAssetIds.push(assetId);
  delete state.previewAssetUrls[assetId];delete state.previewAssetUrlExpiresAt[assetId];
  void previewUrlForAsset(failedAsset).then(()=>paint()).catch(()=>fallbackToOriginalPreview(media));
  updatePreviewDiagnostics();return;
 }
 fallbackToOriginalPreview(media);
 updatePreviewDiagnostics();
},true);
function fallbackToOriginalPreview(media:HTMLMediaElement){
 if(media.dataset.previewProxy!=="true"){state.message="The original source preview could not be loaded after one signed-URL refresh. Check private asset access and media availability.";paint();return;}
 const clipId=media.dataset.previewClip||"",clip=state.timeline?.tracks.flatMap(track=>track.clips).find(item=>item.id===clipId);
 const source=clip?state.assets.find(asset=>asset.id===clip.assetId):undefined;
 const proxy=clip&&source?selectTimelinePreviewAsset(clip,source,state.assets):undefined;
 if(!source||!proxy||!shouldFallbackToTimelineSourcePreview(media.dataset.previewProxy==="true",source.id,proxy.id,state.previewUnavailableAssetIds))return;
 state.previewUnavailableAssetIds.push(proxy.id);state.previewDiagnostics.proxyFallbacks++;
 void previewUrlForAsset(source).then(()=>{state.message="Editing proxy unavailable; playback has fallen back to the original private source.";paint();}).catch(()=>{state.message="Both the linked proxy and original source could not be loaded. Check private asset access.";paint();});
}
document.addEventListener("input",event=>{
 const target=event.target as HTMLInputElement;
 if(target.name?.startsWith("bezier")){const form=target.closest<HTMLFormElement>("#tl-clip-inspector"),svg=form?.querySelector<SVGSVGElement>(".motion-bezier-graph");if(form&&svg){const read=(name:string,fallback:number)=>Number((form.elements.namedItem(name) as HTMLInputElement|null)?.value??fallback);updateMotionBezierGraph(svg,{x1:read("bezierX1",0.25),y1:read("bezierY1",0.1),x2:read("bezierX2",0.25),y2:read("bezierY2",1)});}}
 if(target.id==="tl-preview-seek"&&state.timeline&&state.previewLoaded){
  stopTimelinePlayback();syncPreviewAtFrame(Number(target.value));
  const output=document.querySelector<HTMLElement>("#tl-preview-time");if(output)output.textContent=formatPlaybackTime(state.playheadFrame);
 }
});
type MotionBezierDrag={pointerId:number;svg:SVGSVGElement;form:HTMLFormElement;index:1|2};
let motionBezierDrag:MotionBezierDrag|null=null;
function updateMotionBezierGraph(svg:SVGSVGElement,curve:{x1:number;y1:number;x2:number;y2:number}){
 const px=(x:number)=>18+264*x,py=(y:number)=>50-20*y;
 const line1=svg.querySelector<SVGLineElement>('[data-motion-bezier-line="1"]'),line2=svg.querySelector<SVGLineElement>('[data-motion-bezier-line="2"]'),path=svg.querySelector<SVGPathElement>("[data-motion-bezier-path]"),h1=svg.querySelector<SVGCircleElement>('[data-tl-bezier-handle="1"]'),h2=svg.querySelector<SVGCircleElement>('[data-tl-bezier-handle="2"]');
 if(line1){line1.setAttribute("x2",px(curve.x1).toFixed(1));line1.setAttribute("y2",py(curve.y1).toFixed(1));}
 if(line2){line2.setAttribute("x1","282");line2.setAttribute("y1","10");line2.setAttribute("x2",px(curve.x2).toFixed(1));line2.setAttribute("y2",py(curve.y2).toFixed(1));}
 if(path)path.setAttribute("d","M18 90 C"+px(curve.x1).toFixed(1)+" "+py(curve.y1).toFixed(1)+" "+px(curve.x2).toFixed(1)+" "+py(curve.y2).toFixed(1)+" 282 10");
 if(h1){h1.setAttribute("cx",px(curve.x1).toFixed(1));h1.setAttribute("cy",py(curve.y1).toFixed(1));}
 if(h2){h2.setAttribute("cx",px(curve.x2).toFixed(1));h2.setAttribute("cy",py(curve.y2).toFixed(1));}
}
document.addEventListener("pointerdown",event=>{
 const target=event.target as Element|null,handle=target?.closest<SVGCircleElement>("[data-tl-bezier-handle]"),svg=handle?.closest<SVGSVGElement>(".motion-bezier-graph"),form=svg?.closest<HTMLFormElement>("#tl-clip-inspector");
 if(!handle||!svg||!form)return;
 const index=Number(handle.dataset.tlBezierHandle);if(index!==1&&index!==2)return;
 motionBezierDrag={pointerId:event.pointerId,svg,form,index};svg.setPointerCapture(event.pointerId);event.preventDefault();
});
window.addEventListener("pointermove",event=>{
 const drag=motionBezierDrag;if(!drag||event.pointerId!==drag.pointerId)return;
 const rect=drag.svg.getBoundingClientRect();if(!rect.width||!rect.height)return;
 const x=Math.max(0,Math.min(1,((event.clientX-rect.left)/rect.width*300-18)/264)),y=Math.max(-2,Math.min(2,(50-(event.clientY-rect.top)/rect.height*110)/20));
 const read=(name:string,fallback:number)=>Number((drag.form.elements.namedItem(name) as HTMLInputElement|null)?.value??fallback);
 let x1=read("bezierX1",0.25),y1=read("bezierY1",0.1),x2=read("bezierX2",0.25),y2=read("bezierY2",1);
 if(drag.index===1){x1=Math.min(x,x2);y1=y;}else{x2=Math.max(x,x1);y2=y;}
 const values={bezierX1:x1,bezierY1:y1,bezierX2:x2,bezierY2:y2};
 for(const [name,value] of Object.entries(values)){const input=drag.form.elements.namedItem(name) as HTMLInputElement|null;if(input)input.value=value.toFixed(2);}
 updateMotionBezierGraph(drag.svg,{x1,y1,x2,y2});event.preventDefault();
});
const finishMotionBezierDrag=(event:PointerEvent)=>{if(motionBezierDrag&&event.pointerId===motionBezierDrag.pointerId)motionBezierDrag=null;};
window.addEventListener("pointerup",finishMotionBezierDrag);
window.addEventListener("pointercancel",finishMotionBezierDrag);
document.addEventListener("keydown",event=>{
 const key=event as KeyboardEvent,handle=(key.target as Element|null)?.closest<SVGCircleElement>("[data-tl-bezier-handle]"),svg=handle?.closest<SVGSVGElement>(".motion-bezier-graph"),form=svg?.closest<HTMLFormElement>("#tl-clip-inspector");
 if(!handle||!svg||!form||!["ArrowUp","ArrowDown","ArrowLeft","ArrowRight"].includes(key.key))return;
 const index=Number(handle.dataset.tlBezierHandle);if(index!==1&&index!==2)return;
 const read=(name:string,fallback:number)=>Number((form.elements.namedItem(name) as HTMLInputElement|null)?.value??fallback);
 let x1=read("bezierX1",0.25),y1=read("bezierY1",0.1),x2=read("bezierX2",0.25),y2=read("bezierY2",1);
 const delta=key.shiftKey?0.05:0.01;
 if(index===1){if(key.key==="ArrowLeft")x1=Math.max(0,x1-delta);if(key.key==="ArrowRight")x1=Math.min(x2,x1+delta);if(key.key==="ArrowUp")y1=Math.min(2,y1+delta);if(key.key==="ArrowDown")y1=Math.max(-2,y1-delta);}
 else{if(key.key==="ArrowLeft")x2=Math.max(x1,x2-delta);if(key.key==="ArrowRight")x2=Math.min(1,x2+delta);if(key.key==="ArrowUp")y2=Math.min(2,y2+delta);if(key.key==="ArrowDown")y2=Math.max(-2,y2-delta);}
 for(const [name,value] of Object.entries({bezierX1:x1,bezierY1:y1,bezierX2:x2,bezierY2:y2})){const input=form.elements.namedItem(name) as HTMLInputElement|null;if(input)input.value=value.toFixed(2);}
 updateMotionBezierGraph(svg,{x1,y1,x2,y2});key.preventDefault();
});
type SpeedCurveDrag={pointerId:number;svg:SVGSVGElement;trackId:string;clipId:string;index:number;duration:number;curve:SpeedKeyframe[];changed:boolean};
let speedCurveDrag:SpeedCurveDrag|null=null;
document.addEventListener("pointerdown",event=>{
 const target=event.target as Element|null,handle=target?.closest<SVGCircleElement>("[data-speed-curve-point]"),svg=handle?.closest<SVGSVGElement>("[data-speed-curve-graph]"),form=svg?.closest<HTMLFormElement>("#tl-clip-inspector");
 if(!handle||!svg||!form||!state.timeline)return;
 const track=state.timeline.tracks.find(item=>item.id===form.dataset.track),clip=track?.clips.find(item=>item.id===form.dataset.clip),index=Number(handle.dataset.speedCurvePoint);
 if(track?.kind!=="video"||!clip||!Number.isSafeInteger(index))return;
 const duration=clip.duration.value/clip.duration.rate,fallback=Number(clip.speed??1),curve=clip.speedCurve?.map(point=>({...point}))||[{timeSeconds:0,speed:fallback},{timeSeconds:duration,speed:fallback}];
 if(index<0||index>=curve.length)return;
 speedCurveDrag={pointerId:event.pointerId,svg,trackId:track.id,clipId:clip.id,index,duration,curve,changed:false};svg.setPointerCapture(event.pointerId);event.preventDefault();
});
window.addEventListener("pointermove",event=>{
 const drag=speedCurveDrag;if(!drag||event.pointerId!==drag.pointerId)return;const rect=drag.svg.getBoundingClientRect();if(!rect.width||!rect.height)return;
 const px=Math.max(12,Math.min(288,12+(event.clientX-rect.left)/rect.width*276)),py=Math.max(8,Math.min(68,8+(event.clientY-rect.top)/rect.height*60)),previous=drag.curve[drag.index];if(!previous)return;
 const time=(px-12)/276*drag.duration,speed=0.25+(68-py)/60*3.75,next=moveSpeedKeyframe(drag.curve,drag.index,time,speed,drag.duration),moved=next[drag.index];
 drag.curve=next;drag.changed=drag.changed||Math.abs(previous.timeSeconds-moved.timeSeconds)>0.00005||Math.abs(previous.speed-moved.speed)>0.005;
 const x=(value:number)=>12+Math.max(0,Math.min(1,value/Math.max(drag.duration,0.000001)))*276,y=(value:number)=>68-(Math.max(0.25,Math.min(4,value))-0.25)/3.75*60,line=drag.svg.querySelector<SVGPolylineElement>("[data-speed-curve-line]");
 if(line)line.setAttribute("points",drag.curve.map(point=>x(point.timeSeconds).toFixed(1)+","+y(point.speed).toFixed(1)).join(" "));
 drag.curve.forEach((point,index)=>{const circle=drag.svg.querySelector<SVGCircleElement>('[data-speed-curve-point="'+index+'"]');if(circle){circle.setAttribute("cx",x(point.timeSeconds).toFixed(1));circle.setAttribute("cy",y(point.speed).toFixed(1));circle.setAttribute("aria-valuenow",point.speed.toFixed(2));}});event.preventDefault();
});
const finishSpeedCurveDrag=(event:PointerEvent,commit:boolean)=>{
 const drag=speedCurveDrag;if(!drag||event.pointerId!==drag.pointerId)return;speedCurveDrag=null;
 if(commit&&drag.changed&&state.timeline){const track=state.timeline.tracks.find(item=>item.id===drag.trackId),clip=track?.clips.find(item=>item.id===drag.clipId);if(track&&clip)applySpeedCurveEdit(track,clip,drag.curve);}else if(!commit)paint();
};
window.addEventListener("pointerup",event=>finishSpeedCurveDrag(event,true));
window.addEventListener("pointercancel",event=>finishSpeedCurveDrag(event,false));
document.addEventListener("keydown",event=>{
 const keyEvent=event as KeyboardEvent;if(!["ArrowUp","ArrowDown","ArrowLeft","ArrowRight"].includes(keyEvent.key))return;
 const target=keyEvent.target as Element|null,handle=target?.closest<SVGCircleElement>("[data-speed-curve-point]"),svg=handle?.closest<SVGSVGElement>("[data-speed-curve-graph]"),form=svg?.closest<HTMLFormElement>("#tl-clip-inspector");
 if(!handle||!svg||!form||!state.timeline)return;
 const track=state.timeline.tracks.find(item=>item.id===form.dataset.track),clip=track?.clips.find(item=>item.id===form.dataset.clip),index=Number(handle.dataset.speedCurvePoint);if(track?.kind!=="video"||!clip||!Number.isSafeInteger(index))return;
 const duration=clip.duration.value/clip.duration.rate,fallback=Number(clip.speed??1),curve=clip.speedCurve?.map(point=>({...point}))||[{timeSeconds:0,speed:fallback},{timeSeconds:duration,speed:fallback}],point=curve[index];if(!point)return;
 const nextTime=point.timeSeconds+(keyEvent.key==="ArrowRight"?1/fps():keyEvent.key==="ArrowLeft"?-1/fps():0),nextSpeed=point.speed+(keyEvent.key==="ArrowUp"?0.05:keyEvent.key==="ArrowDown"?-0.05:0);
 const moved=moveSpeedKeyframe(curve,index,nextTime,nextSpeed,duration);keyEvent.preventDefault();applySpeedCurveEdit(track,clip,moved);
});
document.addEventListener("click",event=>{
 const flaggedCue=(event.target as HTMLElement).closest<HTMLElement>("[data-tl-paper-flag-cue]");
 if(flaggedCue){
  const cueIndex=flaggedCue.dataset.tlPaperFlagCue;
  const row=Array.from(document.querySelectorAll<HTMLElement>("[data-tl-paper-cue-row]")).find(item=>item.querySelector<HTMLInputElement>("[data-tl-paper-cue]")?.dataset.tlPaperCue===cueIndex);
  if(row){
   row.hidden=false;
   const checkbox=row.querySelector<HTMLInputElement>("[data-tl-paper-cue]");
   if(checkbox){checkbox.checked=true;checkbox.focus();}
   row.scrollIntoView({behavior:"smooth",block:"center"});
   const status=document.getElementById("tl-paper-edit-selection-status");
   if(status)status.textContent="Cue "+(Number(cueIndex)+1)+" selected for review. Confirm whether to keep or omit the complete cue.";
  }
  return;
 }
 const highlightAction=(event.target as HTMLElement).closest<HTMLElement>("[data-tl-paper-highlights]");
 if(highlightAction){
  const form=highlightAction.closest<HTMLFormElement>("#tl-paper-edit");
  const transcript=form?.querySelector<HTMLTextAreaElement>("#tl-paper-edit-transcript");
  const panel=form?.querySelector<HTMLElement>("#tl-paper-edit-highlights");
  if(!form||!transcript||!panel)return;
  try{
   const cues=parseTranscriptInput(transcript.value);
   const clipId=String(new FormData(form).get("clipId")||"");
   const sourceTrack=state.timeline?.tracks.find(track=>track.kind==="video"&&track.clips.some(clip=>clip.id===clipId));
   const sourceClip=sourceTrack?.clips.find(clip=>clip.id===clipId);
   const fpsValue=state.timeline?state.timeline.frameRate.numerator/state.timeline.frameRate.denominator:0;
   const sourceStart=sourceClip?sourceClip.sourceRange.start.value/sourceClip.sourceRange.start.rate:0;
   const timelineStart=sourceClip?sourceClip.timelineStart.value/sourceClip.timelineStart.rate:0;
   const speed=Number(sourceClip?.speed??1);
   const sceneChangeSeconds=state.timeline&&sourceClip&&fpsValue>0
    ?state.timeline.markers.filter(marker=>marker.name.startsWith("Scene cut ")&&marker.name.endsWith(" · "+sourceClip.name)).map(marker=>sourceStart+(marker.start.value/marker.start.rate-timelineStart)*speed).filter(value=>value>=sourceStart&&value<=sourceStart+sourceClip.sourceRange.duration.value/sourceClip.sourceRange.duration.rate)
    :[];
   const sourceAsset=sourceClip?state.assets.find(asset=>asset.id===sourceClip.assetId):undefined;
   const signalAnalysis=sourceAsset?.metadata?.signalAnalysis as {audioEnergySamples?:Array<{timeSeconds:number;rmsDbfs:number;peakDbfs?:number}>}|undefined;
   const audioEnergySamples=Array.isArray(signalAnalysis?.audioEnergySamples)?signalAnalysis.audioEnergySamples:[];
   const targetDurationSeconds=Number(form.querySelector<HTMLSelectElement>("#tl-paper-edit-target-duration")?.value||30);
   const candidates=suggestShortFormHighlights(cues,{targetDurationSeconds,maxCandidates:5,sceneChangeSeconds,audioEnergySamples});
   if(!candidates.length){panel.textContent="No suitable candidate windows were found. Try a longer transcript or adjust the transcript timestamps.";return;}
   panel.innerHTML='<strong>'+candidates.length+' ranked editorial suggestions</strong><div style="display:grid;gap:8px;margin-top:8px">'+candidates.map((candidate,index)=>
    '<article style="padding:8px;border:1px solid var(--border);border-radius:8px"><div><strong>Option '+(index+1)+' · '+candidate.score+'/100 editorial fit</strong><small> · '+candidate.durationSeconds.toFixed(1)+'s · source '+candidate.sourceStartSeconds.toFixed(1)+'–'+candidate.sourceEndSeconds.toFixed(1)+'s</small></div><p>'+esc(candidate.excerpt)+'</p>'+(candidate.audioEnergy?'<small>Measured audio · RMS '+candidate.audioEnergy.meanRmsDbfs+' dBFS · '+(candidate.audioEnergy.relativeToMedianDb>=0?'+':'')+candidate.audioEnergy.relativeToMedianDb+' dB vs source median · '+candidate.audioEnergy.sampleCount+' samples</small><br>':'')+'<small>'+candidate.reasons.map(esc).join(' · ')+'</small><div style="margin-top:6px"><button type="button" class="secondary" data-tl-paper-highlight-cues="'+candidate.cueIndices.join(',')+'">Select these '+candidate.cueIndices.length+' cues</button></div></article>'
   ).join('')+'</div><small style="display:block;margin-top:8px">Suggestions use transcript wording, cue timing, filler/repetition flags, detected scene markers and measured one-second RMS audio energy when available. Audio energy is a waveform measurement, not an engagement or virality prediction. '+(audioEnergySamples.length?audioEnergySamples.length+" measured audio samples were loaded.":"No measured audio-energy samples found; probe this source media to enable signal evidence.")+' Selecting a suggestion only checks cues; review them before building the new edit track.</small>';
  }catch(error){panel.textContent=error instanceof Error?error.message:"Short-form suggestions could not be generated.";}
  return;
 }
 const selectedHighlight=(event.target as HTMLElement).closest<HTMLElement>("[data-tl-paper-highlight-cues]");
 if(selectedHighlight){
  const form=selectedHighlight.closest<HTMLFormElement>("#tl-paper-edit");
  const indices=new Set((selectedHighlight.dataset.tlPaperHighlightCues||"").split(",").map(Number).filter(Number.isSafeInteger));
  if(form){
   const boxes=Array.from(form.querySelectorAll<HTMLInputElement>("[data-tl-paper-cue]"));
   boxes.forEach(box=>box.checked=indices.has(Number(box.dataset.tlPaperCue)));
   const status=form.querySelector<HTMLElement>("#tl-paper-edit-selection-status");
   if(status)status.textContent=boxes.length+" cues · "+indices.size+" selected from short-form suggestion · review before building";
   filterPaperEditCueSelection();
  }
  return;
 }
 const paperAction=(event.target as HTMLElement).closest<HTMLElement>("[data-tl-paper-select-all],[data-tl-paper-select-none]");
 if(paperAction){
  const form=paperAction.closest<HTMLFormElement>("#tl-paper-edit");
  if(form){
   const checked=paperAction.hasAttribute("data-tl-paper-select-all");
   const boxes=Array.from(form.querySelectorAll<HTMLInputElement>("[data-tl-paper-cue]"));
   boxes.forEach(box=>box.checked=checked);
   const status=form.querySelector<HTMLElement>("#tl-paper-edit-selection-status");
   if(status)status.textContent=boxes.length+" cues · "+boxes.filter(box=>box.checked).length+" selected";
  }
  return;
 }
 const loadJob=(event.target as HTMLElement).closest<HTMLElement>("[data-tl-load-job]");
 if(loadJob){const job=state.cloudRenderJobs.find(item=>item.id===loadJob.dataset.tlLoadJob);if(job){state.cloudRenderJobId=job.id;state.cloudRenderJobStatus=job.status;const outputAsset=job.output?.outputAsset;if(job.status==="succeeded"&&outputAsset?.id){state.cloudRenderOutputAssetId=outputAsset.id;state.cloudRenderOutputName=outputAsset.name||"Verified cloud master";state.cloudRenderOutputUrl="";state.message="Selected verified render from revision "+Number(job.input?.timelineRevision||0)+".";}else{state.cloudRenderOutputAssetId="";state.cloudRenderOutputName="";state.cloudRenderOutputUrl="";state.message="Selected render job · "+job.status+(job.error?.message?": "+job.error.message:"");}paint();}return;}
 
 const cancelRender=(event.target as HTMLElement).closest<HTMLElement>("[data-tl-cancel-job]");
 if(cancelRender){
  const id=cancelRender.dataset.tlCancelJob||"";cancelRender.setAttribute("disabled","true");
  void apiRequest<{job:{status:string};cancellationRequested:boolean}>("/api/cloud/jobs/"+encodeURIComponent(id)+"/cancel",{method:"POST"})
   .then(async result=>{state.message=result.cancellationRequested?(result.job?.status==="queued"?"Cancellation queued. The render worker will cancel the job before rendering.":"Cancellation requested. The active render worker will stop at its next cancellation check."):"Cloud render cancelled.";await refreshCloudRenderJobs(true);paint();})
   .catch(error=>{cancelRender.removeAttribute("disabled");state.message=error instanceof Error?error.message:"Cloud render cancellation could not be recorded.";paint();});
  return;
 }
 const create=(event.target as HTMLElement).closest<HTMLElement>("[data-tl-create-cloud]");if(create){void createCloudTimeline().catch(error=>{state.message=error instanceof Error?error.message:"Cloud timeline creation failed.";paint();});return;}
 const target=event.target as HTMLElement;
 const speedAdd=target.closest<HTMLElement>("[data-tl-speed-add]");
 if(speedAdd&&state.timeline){
  const track=state.timeline.tracks.find(item=>item.clips.some(clip=>clip.id===speedAdd.dataset.clip)),clip=track?.clips.find(item=>item.id===speedAdd.dataset.clip);
  if(track?.kind==="video"&&clip){
   const duration=clip.duration.value/clip.duration.rate,localTime=Math.max(0,Math.min(duration,state.playheadFrame/fps()-clip.timelineStart.value/clip.timelineStart.rate)),fallback=Number(clip.speed??1);
   const curve=clip.speedCurve?.map(point=>({...point}))||[{timeSeconds:0,speed:fallback},{timeSeconds:duration,speed:fallback}];
   const existing=curve.findIndex(point=>Math.abs(point.timeSeconds-localTime)<0.0005);
   if(existing>=0)curve[existing]={timeSeconds:curve[existing].timeSeconds,speed:evaluateSpeedCurve(curve,localTime,fallback)};
   else curve.push({timeSeconds:Number(localTime.toFixed(4)),speed:evaluateSpeedCurve(curve,localTime,fallback)});
   curve.sort((a,b)=>a.timeSeconds-b.timeSeconds);
   applySpeedCurveEdit(track,clip,curve);
  }
  return;
 }
 const speedRemove=target.closest<HTMLElement>("[data-tl-speed-remove]");
 if(speedRemove&&state.timeline){
  const form=document.querySelector<HTMLFormElement>("#tl-clip-inspector"),trackId=form?.dataset.track||"",clipId=form?.dataset.clip||"",track=state.timeline.tracks.find(item=>item.id===trackId),clip=track?.clips.find(item=>item.id===clipId),index=Number(speedRemove.dataset.tlSpeedRemove);
  if(track?.kind==="video"&&clip?.speedCurve&&clip.speedCurve.length>2&&Number.isSafeInteger(index)&&index>=0&&index<clip.speedCurve.length){
   const curve=clip.speedCurve.filter((_,pointIndex)=>pointIndex!==index);
   applySpeedCurveEdit(track,clip,curve);
  }
  return;
 }
 const generateDucking=target.closest<HTMLElement>("[data-tl-generate-ducking]");
 if(generateDucking&&state.timeline){
  const form=document.querySelector<HTMLFormElement>("#tl-clip-inspector"),track=state.timeline.tracks.find(item=>item.id===form?.dataset.track),clip=track?.clips.find(item=>item.id===form?.dataset.clip);
  if(track?.kind==="audio"&&clip&&form){
   const data=new FormData(form),voiceTrack=state.timeline.tracks.find(item=>item.id===String(data.get("duckingVoiceTrackId")||"")&&item.kind==="audio"&&item.enabled);
   if(!voiceTrack){state.message="Choose a dialogue audio track before generating ducking.";paint();return;}
   const intervals=voiceTrack.clips.filter(item=>item.enabled).map(item=>({startSeconds:item.timelineStart.value/item.timelineStart.rate,endSeconds:item.timelineStart.value/item.timelineStart.rate+item.duration.value/item.duration.rate}));
   const previous=structuredClone(state.timeline),previousHistory=state.timelineHistory;
   try{
    const next=createAudioDuckingAutomation(clip.audioAutomation,clip.timelineStart.value/clip.timelineStart.rate,clip.duration.value/clip.duration.rate,intervals,Number(clip.gainDb??0),{
     attenuationDb:Number(data.get("duckingAttenuationDb")??12),attackSeconds:Number(data.get("duckingAttackSeconds")??0.12),releaseSeconds:Number(data.get("duckingReleaseSeconds")??0.3)
    });
    recordUndo();clip.audioAutomation=next;commitUndo("Generate dialogue-aware music ducking");
    state.message="Generated "+next.filter(point=>point.gainDb!==undefined).length+" editable ducking gain keyframes. Saving…";paint();
    void persist().then(()=>{state.message="Music ducking saved. Adjust individual gain keyframes or undo the complete operation.";paint();}).catch(error=>{
     state.timeline=previous;state.timelineHistory=previousHistory;cancelPendingTimelineEdit();
     state.message=error instanceof Error?error.message:"Audio ducking could not be saved.";paint();
    });
   }catch(error){
    state.timeline=previous;state.timelineHistory=previousHistory;cancelPendingTimelineEdit();
    state.message=error instanceof Error?error.message:"Audio ducking could not be generated.";
   }
   paint();
  }
  return;
 }
 const motionCopy=target.closest<HTMLElement>("[data-tl-motion-copy]");
 if(motionCopy&&state.timeline){
  const form=document.querySelector<HTMLFormElement>("#tl-clip-inspector"),track=state.timeline.tracks.find(item=>item.id===form?.dataset.track),clip=track?.clips.find(item=>item.id===form?.dataset.clip);
  if(track&&clip)copyMotionAnimation(track,clip);
  return;
 }
 const motionPaste=target.closest<HTMLElement>("[data-tl-motion-paste]");
 if(motionPaste&&state.timeline){
  const form=document.querySelector<HTMLFormElement>("#tl-clip-inspector"),track=state.timeline.tracks.find(item=>item.id===form?.dataset.track),clip=track?.clips.find(item=>item.id===form?.dataset.clip);
  if(track&&clip)void pasteMotionAnimation(track,clip);
  return;
 }
 const motionPreset=target.closest<HTMLElement>("[data-tl-motion-preset]");
 if(motionPreset&&state.timeline){
  const form=document.querySelector<HTMLFormElement>("#tl-clip-inspector"),track=state.timeline.tracks.find(item=>item.id===form?.dataset.track),clip=track?.clips.find(item=>item.id===form?.dataset.clip);
  if(track&&clip)void applyMotionPreset(track,clip,motionPreset.dataset.tlMotionPreset||"");
  return;
 }
 const motionSelect=target.closest<HTMLElement>("[data-tl-motion-select]");
 if(motionSelect&&state.timeline){
  const form=document.querySelector<HTMLFormElement>("#tl-clip-inspector"),track=state.timeline.tracks.find(item=>item.id===form?.dataset.track),clip=track?.clips.find(item=>item.id===form?.dataset.clip),index=Number(motionSelect.dataset.tlMotionSelect),keys=clip?.metadata?.motionKeyframes as MotionKeyframe[]|undefined,point=keys?.[index];
  if((track?.kind==="overlay"||track?.kind==="video")&&clip&&point&&form){
   for(const [name,value] of Object.entries({x:point.x,y:point.y,width:point.width,height:point.height,opacity:point.opacity,rotation:point.rotation}))if(value!==undefined){const field=form.elements.namedItem(name) as HTMLInputElement|null;if(field)field.value=String(value);}
   const easing=form.elements.namedItem(track.kind==="video"?"transformInterpolation":"motionInterpolation") as HTMLSelectElement|null;if(easing)easing.value=point.interpolation||"linear";for(const [name,value] of Object.entries({bezierX1:point.bezier?.x1??0.25,bezierY1:point.bezier?.y1??0.1,bezierX2:point.bezier?.x2??0.25,bezierY2:point.bezier?.y2??1})){const field=form.elements.namedItem(name) as HTMLInputElement|null;if(field)field.value=String(value);}
   const bezierSvg=form.querySelector<SVGSVGElement>(".motion-bezier-graph");if(bezierSvg)updateMotionBezierGraph(bezierSvg,{x1:point.bezier?.x1??0.25,y1:point.bezier?.y1??0.1,x2:point.bezier?.x2??0.25,y2:point.bezier?.y2??1});
   state.playheadFrame=clampTimelineFrame((clip.timelineStart.value/clip.timelineStart.rate+point.timeSeconds)*fps(),state.timeline);syncPreviewAtFrame(state.playheadFrame);state.message="Selected transform keyframe "+(index+1)+". Adjust its values and save at this playhead time.";
  }
  return;
 }
 const motionRemove=target.closest<HTMLElement>("[data-tl-motion-remove]");
 if(motionRemove&&state.timeline){
  const form=document.querySelector<HTMLFormElement>("#tl-clip-inspector"),track=state.timeline.tracks.find(item=>item.id===form?.dataset.track),clip=track?.clips.find(item=>item.id===form?.dataset.clip),index=Number(motionRemove.dataset.tlMotionRemove);
  if((track?.kind==="overlay"||track?.kind==="video")&&clip&&Number.isSafeInteger(index)){
   const duration=clip.duration.value/clip.duration.rate,keys=normalizeMotionKeyframes(clip.metadata?.motionKeyframes as MotionKeyframe[]|undefined,duration);
   if(index>=0&&index<keys.length){recordUndo();clip.metadata={...clip.metadata,motionKeyframes:keys.filter((_,keyIndex)=>keyIndex!==index)};commitUndo("Remove transform keyframe");state.message="Saving transform keyframe removal…";void persist().then(()=>{state.message="Transform keyframe removed.";paint();}).catch(error=>{state.message=error instanceof Error?error.message:"Could not remove transform keyframe.";paint();});}
  }
  return;
 }
 const motionKeyframe=target.closest<HTMLElement>("[data-tl-motion-keyframe]");
 if(motionKeyframe&&state.timeline){
  const track=state.timeline.tracks.find(item=>item.id===motionKeyframe.dataset.track),clip=track?.clips.find(item=>item.id===motionKeyframe.dataset.clip),form=document.querySelector<HTMLFormElement>("#tl-clip-inspector");
  if((track?.kind==="overlay"||track?.kind==="video")&&clip&&form){
   const localTime=state.playheadFrame/fps()-clip.timelineStart.value/clip.timelineStart.rate,duration=clip.duration.value/clip.duration.rate;
   if(localTime<0||localTime>duration){alert("Move the playhead inside the selected overlay clip before adding a transform keyframe.");return;}
   const values=new FormData(form),point:MotionKeyframe={timeSeconds:Number(localTime.toFixed(4)),x:Number(values.get("x"))||0,y:Number(values.get("y"))||0,width:Math.max(16,Number(values.get("width"))||(track.kind==="video"?state.timeline.width:16)),height:Math.max(16,Number(values.get("height"))||(track.kind==="video"?state.timeline.height:16)),opacity:Math.max(0,Math.min(1,Number(values.get("opacity")??1))),rotation:Number(values.get("rotation"))||0,interpolation:(String(track.kind==="video"?(values.get("transformInterpolation")||"linear"):(values.get("motionInterpolation")||"linear")) as MotionKeyframe["interpolation"]),bezier:{x1:Number(values.get("bezierX1")??0.25),y1:Number(values.get("bezierY1")??0.1),x2:Number(values.get("bezierX2")??0.25),y2:Number(values.get("bezierY2")??1)}};
   try{
    const previous=normalizeMotionKeyframes((clip.metadata?.motionKeyframes as MotionKeyframe[]|undefined),duration),existing=previous.findIndex(item=>Math.abs(item.timeSeconds-point.timeSeconds)<0.0005);
    if(existing>=0)previous[existing]=point;else previous.push(point);
    const next=normalizeMotionKeyframes(previous,duration);
    recordUndo();clip.metadata={...clip.metadata,x:point.x,y:point.y,width:point.width,height:point.height,opacity:point.opacity,rotation:point.rotation,motionPlaybackMode:(values.get("motionPlaybackMode")==="loop"||values.get("motionPlaybackMode")==="ping-pong"?String(values.get("motionPlaybackMode")):"none"),motionKeyframes:next};commitUndo("Add transform keyframe");state.selectedTrack=track.id;state.selectedClipId=clip.id;state.message="Saving transform keyframe…";
    void persist().then(()=>{state.message="Transform keyframe saved. Preview and local/cloud renders use the selected interpolation mode.";paint();}).catch(error=>{state.message=error instanceof Error?error.message:"Could not save transform keyframe.";paint();});
   }catch(error){alert(error instanceof Error?error.message:"Transform keyframe is invalid.");}
  }
  return;
 }
 const keyframe=target.closest<HTMLElement>("[data-tl-audio-keyframe]");
 if(keyframe&&state.timeline){
  const track=state.timeline.tracks.find(item=>item.id===keyframe.dataset.track),clip=track?.clips.find(item=>item.id===keyframe.dataset.clip),form=document.querySelector<HTMLFormElement>("#tl-clip-inspector");
  if(track&&track.kind==="audio"&&clip&&form){
   const localTime=state.playheadFrame/fps()-clip.timelineStart.value/clip.timelineStart.rate,duration=clip.duration.value/clip.duration.rate;
   if(localTime<0||localTime>duration){alert("Move the playhead inside the selected audio clip before adding a keyframe.");return;}
   const values=new FormData(form),gainDb=Math.max(-60,Math.min(24,Number(values.get("gainDb"))||0)),pan=Math.max(-1,Math.min(1,Number(values.get("pan"))||0));
   const points=[...(clip.audioAutomation||[])],index=points.findIndex(point=>Math.abs(point.timeSeconds-localTime)<0.0005),point={timeSeconds:Number(localTime.toFixed(4)),gainDb,pan,interpolation:"linear" as const};
   if(index>=0)points[index]=point;else points.push(point);
   recordUndo();clip.audioAutomation=points.sort((a,b)=>a.timeSeconds-b.timeSeconds);commitUndo("Edit audio automation");state.selectedTrack=track.id;state.selectedClipId=clip.id;state.message="Saving audio automation keyframe…";
   void persist().then(()=>{state.message="Audio automation keyframe saved.";paint();}).catch(error=>{state.message=error instanceof Error?error.message:"Could not save audio keyframe.";paint();});
  }
  return;
 }
 const audioState=target.closest<HTMLElement>("[data-tl-audio-state]");
 if(audioState){
  const id=audioState.dataset.track||"",kind=audioState.dataset.tlAudioState||"";
  if(id&&(kind==="mute"||kind==="solo")){
   const current=state.audioTrackStates[id]||{muted:false,solo:false};
   const property=kind==="mute"?"muted":"solo";
   state.audioTrackStates={...state.audioTrackStates,[id]:{...current,[property]:!current[property]}};
   if(state.timeline)syncPreviewAtFrame(state.playheadFrame);
   paint();
  }
  return;
 }
 const masterMute=target.closest<HTMLElement>("[data-tl-audio-master-mute]");
 if(masterMute){
  state.audioMasterMuted=!state.audioMasterMuted;
  state.audioPreviewEngine?.setMasterMuted(state.audioMasterMuted);
  paint();return;
 }
 const resolveReview=target.closest<HTMLElement>("[data-tl-review-resolve]");
 if(resolveReview){
  const id=resolveReview.dataset.tlReviewResolve||"";
  void apiRequest<{review:CloudReview}>("/api/cloud/reviews/"+encodeURIComponent(id),{method:"PATCH",headers:{"content-type":"application/json"},body:JSON.stringify({status:"resolved"})}).then(async()=>{await loadCloudReviews();state.reviewMessage="Review resolved.";paint();}).catch(error=>{state.reviewMessage=error instanceof Error?error.message:"Review could not be resolved.";paint();});
  return;
 }
 const storyboardCompile=target.closest<HTMLElement>("[data-tl-storyboard-compile]");
 if(storyboardCompile){
  if(!state.creativePlan){state.storyboardStatus="Generate and review creative direction first.";paint();return;}
  const targetDurationSeconds=state.creativeBrief.targetDurationSeconds,aspectRatio=state.creativeBrief.aspectRatio,frameRate=state.creativeBrief.frameRate;
  if(!window.confirm("Send the reviewed creative direction to the configured text model to compile an editable storyboard? Model usage may incur charges."))return;
  storyboardCompile.setAttribute("disabled","true");state.storyboardStatus="Compiling scenes, shots and continuity…";paint();
  void apiRequest<{storyboard:Record<string,unknown>;model:string;usage?:{totalTokens?:number}|null}>("/api/creative/storyboard",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({projectId:state.mode==="cloud"?state.cloudProjectId||undefined:state.timeline?.projectId||undefined,input:{creativeDirection:state.creativePlan,targetDurationSeconds,aspectRatio,frameRate}})})
   .then(result=>{state.storyboard=result.storyboard;state.storyboardStatus="Storyboard validated · "+result.model;paint();})
   .catch(error=>{state.storyboardStatus=error instanceof Error?error.message:"Storyboard compilation failed.";paint();});
  return;
 }
 const storyboardTimeline=target.closest<HTMLElement>("[data-tl-storyboard-create-timeline]");
 if(storyboardTimeline){
  if(state.mode!=="cloud"||!state.cloudProjectId||!state.storyboard){state.storyboardStatus="Select a cloud project and compile a storyboard first.";paint();return;}
  storyboardTimeline.setAttribute("disabled","true");
  void (async()=>{
   const timeline=createStoryboardTimeline(state.cloudProjectId,crypto.randomUUID(),state.storyboard as unknown as Parameters<typeof createStoryboardTimeline>[2]);
   const saved=await apiRequest<{timeline:CloudSavedTimeline}>("/api/cloud/timelines",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({projectId:state.cloudProjectId,name:timeline.name,timeline,otio:toOpenTimelineIo(timeline)})});
   state.timeline=saved.timeline.timeline;state.serverRevision=saved.timeline.revision;
   state.cloudTimelines=[saved.timeline,...state.cloudTimelines.filter(item=>item.id!==saved.timeline.id)];
   resetTimelineHistory(state.timeline.id);state.selectedTrack=state.timeline.tracks[0]?.id||"";
   state.storyboardStatus="Saved as a new cloud timeline · planned shots only · no provider jobs submitted.";
   state.message="Storyboard converted into an editable planned timeline. Assign approved media to each shot before rendering.";
   await refresh();paint();
  })().catch(error=>{state.storyboardStatus=error instanceof Error?error.message:"Storyboard timeline could not be saved.";paint();});
  return;
 }
 const mediaSearchAdd=target.closest<HTMLElement>("[data-tl-media-search-add]");
 if(mediaSearchAdd){const id=mediaSearchAdd.dataset.tlMediaSearchAdd||"",time=Number(mediaSearchAdd.dataset.tlMediaSearchTime||0);mediaSearchAdd.setAttribute("disabled","true");void addMediaSearchAssetToTimeline(id,time).catch(error=>{state.message=error instanceof Error?error.message:"Media could not be placed on the timeline.";paint();});return;}
 const select=target.closest<HTMLElement>("[data-tl-select]");
 if(select&&state.timeline){state.selectedTrack=select.dataset.track||"";state.selectedClipId=select.dataset.clip||"";paint();}
 const action=target.closest<HTMLElement>("[data-tl-action]");
 if(action)void runAction(action);
});
window.addEventListener("ev:authenticated",()=>void initTimelineWorkspace());
window.addEventListener("beforeunload",()=>releaseTimelinePreview());
window.addEventListener("ev:assets-updated",()=>{releaseTimelinePreview();void refresh().then(paint).catch(error=>{state.message=error.message;paint();});});

window.addEventListener("ev:workflow-video-ready",event=>{
 const detail=(event as CustomEvent<{projectId:string;cloudAssetId:string;durationSeconds:number;workflowRunId?:string;provider?:string;model?:string}>).detail;
 if(!detail)return;
 void addWorkflowVideoToCloudTimeline(detail).catch(error=>{
  state.message=error instanceof Error?error.message:"Generated video could not be added to the cloud timeline.";
  paint();
 });
});
