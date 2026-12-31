import { createHash } from "node:crypto";

const RECIPES=Object.freeze({
 SUSTAINED_BLACK_FRAME:{kind:"inspect_black_interval",title:"Review black-frame interval",action:"Inspect the mapped interval and decide whether to trim, replace or retain it.",risk:"medium",reason:"Black frames can be intentional transitions, fades or stylistic holds."},
 BLACK_AT_END:{kind:"inspect_black_tail",title:"Review ending black interval",action:"Inspect the final frames and delivery brief before deciding whether the ending should be shortened or retained.",risk:"medium",reason:"A black ending may be an intentional fade or a required end card gap."},
 SUSTAINED_SILENCE:{kind:"inspect_audio_interval",title:"Review silent audio interval",action:"Listen to the mapped interval and decide whether the pause is intentional, dialogue is missing or ambience should be restored.",risk:"medium",reason:"Silence may be intentional pacing; automatic filling could alter dialogue and meaning."},
 FROZEN_VIDEO_INTERVAL:{kind:"inspect_motion_interval",title:"Review low-motion interval",action:"Compare the interval with adjacent shots and decide whether the hold is intentional or needs a replacement shot.",risk:"medium",reason:"A static shot can be a deliberate editorial choice."},
 AUDIO_CLIPPING:{kind:"inspect_audio_headroom",title:"Review audio clipping",action:"Inspect the clip's gain and audio chain; choose a limiter or gain adjustment only after listening to the result.",risk:"high",reason:"The measured clipping count does not determine the correct gain reduction or delivery target."},
 AUDIO_PEAK_NEAR_FULL_SCALE:{kind:"inspect_audio_headroom",title:"Review audio peak headroom",action:"Check the delivery specification and true-peak measurement before adjusting gain or limiting.",risk:"medium",reason:"Peak proximity alone does not prove a delivery violation."},
 AUDIO_TRUE_PEAK_NEAR_CEILING:{kind:"inspect_audio_headroom",title:"Review true-peak headroom",action:"Compare measured true peak with the selected delivery profile before changing gain or limiting.",risk:"medium",reason:"No universal true-peak target is assumed."},
 ALTERNATING_LUMINANCE_INSTABILITY:{kind:"inspect_exposure_consistency",title:"Review exposure consistency",action:"Inspect the mapped interval and adjacent cuts for unintended exposure pumping before adjusting the grade.",risk:"medium",reason:"Global frame-average luma changes are heuristic and may reflect intentional lighting or motion."},
 ABRUPT_LUMINANCE_CHANGE:{kind:"inspect_exposure_transition",title:"Review brightness transition",action:"Compare the interval with the intended lighting and scene transition before changing exposure.",risk:"low",reason:"A brightness change may be an intentional cut or lighting event."},
 ALTERNATING_CHROMA_INSTABILITY:{kind:"inspect_color_consistency",title:"Review color consistency",action:"Inspect the mapped interval and neighboring shots before applying a color correction.",risk:"medium",reason:"Global chroma statistics do not establish local or perceptual color error."}
});
const stableJson=value=>{
 if(Array.isArray(value))return "["+value.map(stableJson).join(",")+"]";
 if(value&&typeof value==="object")return "{"+Object.keys(value).sort().map(key=>JSON.stringify(key)+":"+stableJson(value[key])).join(",")+"}";
 return JSON.stringify(value);
};
const digest=value=>createHash("sha256").update(stableJson(value)).digest("hex");
export function buildCreativeCorrectionPlans({timelineMap={},timeline={}}={}){
 if(!Array.isArray(timelineMap.mappings)||!timelineMap.mappings.length||!Number.isSafeInteger(timeline.revision)||timeline.revision<0){
  return {schemaVersion:1,status:"unavailable",timelineRevision:Number.isSafeInteger(timeline.revision)?timeline.revision:null,plans:[],limitations:["A mapped quality finding and a concrete timeline revision are required to prepare correction proposals."]};
 }
 const plans=[];
 for(const mapping of timelineMap.mappings.slice(0,1000)){
  const recipe=RECIPES[mapping.code]||{kind:"manual_quality_review",title:"Review creative quality finding",action:"Inspect the evidence and determine an appropriate correction.",risk:"unknown",reason:"No deterministic correction recipe is defined for this finding."};
  const evidence={
   code:String(mapping.code||"UNKNOWN").slice(0,100),severity:String(mapping.severity||"warning").slice(0,20),
   assetId:String(mapping.assetId||"").slice(0,256),clipId:String(mapping.clipId||"").slice(0,256),
   trackId:String(mapping.trackId||"").slice(0,256),trackKind:String(mapping.trackKind||"").slice(0,32),trackKind:String(mapping.trackKind||"").slice(0,32),
   sourceRange:{startSeconds:mapping.sourceRange?.startSeconds,endSeconds:mapping.sourceRange?.endSeconds},
   timelineRange:{startSeconds:mapping.timelineRange?.startSeconds,endSeconds:mapping.timelineRange?.endSeconds,startFrame:mapping.timelineRange?.startFrame,endFrame:mapping.timelineRange?.endFrame}
  };
  if(!evidence.assetId||!evidence.clipId||!Number.isFinite(evidence.timelineRange.startSeconds)||!Number.isFinite(evidence.timelineRange.endSeconds)||evidence.timelineRange.endSeconds<=evidence.timelineRange.startSeconds)continue;
  const proposal={
   schemaVersion:1,timelineRevision:timeline.revision,sourceAssetId:timelineMap.sourceAssetId||evidence.assetId,
   kind:recipe.kind,title:recipe.title,action:recipe.action,risk:recipe.risk,reason:recipe.reason,
   evidence,executionMode:"proposal_only",mutations:[],requiresHumanApproval:true,reinspectionRequired:true
  };
  plans.push({...proposal,planFingerprint:digest(proposal)});
 }
 return {
  schemaVersion:1,status:plans.length?"ready_for_review":"unavailable",
  timelineRevision:timeline.revision,sourceAssetId:timelineMap.sourceAssetId||null,
  counts:{proposals:plans.length,automaticMutations:0,humanApprovalsRequired:plans.length},
  plans,
  limitations:[
   "These are evidence-linked review proposals, not executable edit commands.",
   "No clip, track, effect, gain, media file or timeline revision is changed.",
   "A human editor must decide the correction, save a new revision and rerun quality analysis before the issue can be considered resolved.",
   "The fingerprint identifies the proposal inputs; it is not an approval token or proof that the underlying media has not changed."
  ]
 };
}
