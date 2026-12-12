import { planVideoEditRoutes } from "./video-edit-route-planner.mjs";

const fail=(message,code="VIDEO_EDIT_SESSION_INVALID")=>Object.assign(new Error(message),{code});
const finite=(value,min,max)=>typeof value==="number"&&Number.isFinite(value)&&value>=min&&value<=max;
const clean=(value,max)=>String(value??"").replace(/[\u0000-\u001f\u007f]/g," ").trim().slice(0,max);
const TOOLS=new Set(["object-remove","object-replace","person-replace","location-change","relight","camera-change","prompt-edit","restyle"]);
const INTENT_FIELDS=new Set(["person","identity","face","wardrobe","object","prop","location","background","camera-angle","camera-movement","lighting","color-grade","text","logo","weather","style","dialogue","voice","music","ambience","sound-effects","action","timing","shot-boundaries","aspect-ratio","frame-rate","duration","outside-selected-range"]);
const REVIEW_CHECKLIST=Object.freeze([
 "Compare the revised shot against its exact source version.",
 "Confirm every requested change is visible and correctly localized.",
 "Confirm every declared preservation target remains unchanged.",
 "Check adjacent shots for character, wardrobe, product and scene continuity.",
 "Check shot boundaries, timing, audio synchronization and unintended cuts.",
 "Obtain human approval before committing the revision to the production timeline."
]);
function normalizeIntent(input){
 const hasChanges=Object.hasOwn(input,"changeTargets"),hasPreserve=Object.hasOwn(input,"preserveElements");
 const normalize=(value,field,max,min=1)=>{
  if(!Array.isArray(value)||value.length<min||value.length>max)throw fail(field+" must contain "+min+"–"+max+" supported intent fields.");
  const items=value.map(item=>clean(item,40).toLowerCase());
  if(items.some(item=>!INTENT_FIELDS.has(item))||new Set(items).size!==items.length)throw fail(field+" contains an unsupported or duplicate intent field.");
  return items;
 };
 if(!hasChanges&&!hasPreserve)return Object.freeze({
  status:"clarification-required",changeTargets:Object.freeze([]),
  preserveElements:Object.freeze(["outside-selected-range","shot-boundaries"]),
  questions:Object.freeze(["What exact visual or audio elements should change?","Which character, product, scene, camera, lighting or audio elements must remain unchanged?"]),
  reviewChecklist:REVIEW_CHECKLIST
 });
 if(!hasChanges||!hasPreserve)throw fail("Explicit revision intent requires both changeTargets and preserveElements.","VIDEO_EDIT_INTENT_INCOMPLETE");
 const changeTargets=normalize(input.changeTargets,"changeTargets",8);
 const preserveElements=normalize(input.preserveElements,"preserveElements",12);
 const conflicts=changeTargets.filter(field=>preserveElements.includes(field));
 if(conflicts.length)throw fail("A revision cannot both change and preserve the same elements: "+conflicts.join(", ")+".","VIDEO_EDIT_INTENT_CONFLICT");
 return Object.freeze({
  status:"explicit",changeTargets:Object.freeze(changeTargets),
  preserveElements:Object.freeze(preserveElements),questions:Object.freeze([]),
  reviewChecklist:REVIEW_CHECKLIST
 });
}
const intersects=(a,b)=>a.startSeconds<b.endSeconds&&b.startSeconds<a.endSeconds;
function dependsOn(editId,targetId,byId,seen=new Set()){
 if(!editId||seen.has(editId))return false;
 seen.add(editId);
 const edit=byId.get(editId);
 if(!edit)return false;
 return edit.afterEditId===targetId||dependsOn(edit.afterEditId,targetId,byId,seen);
}

/**
 * Creates a deterministic, non-executing edit-session plan.
 * Time ranges and keyframes are relative to the trimmed source segment for
 * each edit. Edits on overlapping portions of one shot must be explicitly
 * ordered, so the editor never silently races competing revisions.
 */
export function planVideoEditSession({
 sourceDurationSeconds,edits,resolution="720p",maxEstimatedUsd=100,pricingDate
}={}){
 if(!finite(sourceDurationSeconds,2,600))throw fail("Source video duration must be between 2 and 600 seconds.");
 if(!Array.isArray(edits)||edits.length<1||edits.length>100)throw fail("Provide between 1 and 100 edit operations.");
 if(typeof resolution!=="string"||!["480p","720p","1080p","4k"].includes(resolution))throw fail("Choose a supported output resolution.");
 if(!finite(maxEstimatedUsd,0.01,100000))throw fail("Maximum estimated spend must be between $0.01 and $100,000.");
 const ids=new Set(),normalized=[];
 for(const [index,input] of edits.entries()){
  if(!input||typeof input!=="object"||Array.isArray(input))throw fail("Each edit operation must be an object.");
  const id=clean(input.id,80),shotId=clean(input.shotId,80),tool=clean(input.tool,32);
  if(!id||!shotId||!TOOLS.has(tool))throw fail("Each edit needs a stable ID, shot ID and supported editing tool.");
  if(ids.has(id))throw fail("Edit IDs must be unique.");
  ids.add(id);
  const startSeconds=input.startSeconds,endSeconds=input.endSeconds;
  if(!finite(startSeconds,0,sourceDurationSeconds)||!finite(endSeconds,0,sourceDurationSeconds)||endSeconds<=startSeconds)throw fail("Each edit needs a valid, positive source time range.");
  const segmentDuration=endSeconds-startSeconds;
  if(segmentDuration<2||segmentDuration>30)throw fail("Each selected source segment must be between 2 and 30 seconds for the currently verified editing routes.");
  const editIntent=normalizeIntent(input);
  const prompt=clean(input.prompt,1000);
  if(!prompt)throw fail("Every edit needs a non-empty prompt of at most 1,000 characters.");
  if(String(input.prompt).length>1000)throw fail("Edit prompts cannot exceed 1,000 characters.");
  const afterEditId=input.afterEditId?clean(input.afterEditId,80):null;
  if(afterEditId===id)throw fail("An edit cannot depend on itself.");
  const rawKeyframes=input.keyframes??[];
  if(!Array.isArray(rawKeyframes)||rawKeyframes.length>5)throw fail("Each edit supports at most five keyframes.");
  const keyframes=rawKeyframes.map((frame,frameIndex)=>{
   if(!frame||typeof frame!=="object"||!finite(frame.seconds,0,segmentDuration))throw fail("Keyframe "+(frameIndex+1)+" must use a timestamp inside its selected source segment.");
   const assetId=clean(frame.assetId,120);
   if(!assetId)throw fail("Every keyframe must reference an existing project asset ID.");
   return {seconds:frame.seconds,assetId,range:frame.range??null};
  });
  const rawRegions=input.editRegions??[];
  if(!Array.isArray(rawRegions)||rawRegions.length>8)throw fail("Each edit supports at most eight explicitly scoped edit regions.","VIDEO_EDIT_REGION_INVALID");
  const regionIds=new Set();
  const editRegions=rawRegions.map((region,regionIndex)=>{
   if(!region||typeof region!=="object"||Array.isArray(region))throw fail("Edit region "+(regionIndex+1)+" must be an object.");
   const regionId=clean(region.id,80),target=clean(region.target,40).toLowerCase();
   if(!regionId||regionIds.has(regionId))throw fail("Edit region IDs must be present and unique.","VIDEO_EDIT_REGION_INVALID");
   regionIds.add(regionId);
   if(!editIntent.changeTargets.includes(target))throw fail("Every edit region must target an explicitly declared change target.","VIDEO_EDIT_REGION_TARGET_MISMATCH");
   const normalizeBounds=bounds=>{
    if(!bounds||typeof bounds!=="object"||Array.isArray(bounds)||
       !finite(bounds.x,0,1)||!finite(bounds.y,0,1)||
       !finite(bounds.width,0,1)||!finite(bounds.height,0,1)||
       bounds.width<=0||bounds.height<=0||
       bounds.x+bounds.width>1||bounds.y+bounds.height>1)
     throw fail("Edit region bounds must be a positive normalized rectangle fully inside the frame.","VIDEO_EDIT_REGION_BOUNDS_INVALID");
    return Object.freeze({x:bounds.x,y:bounds.y,width:bounds.width,height:bounds.height});
   };
   const tracked=Object.hasOwn(region,"trackKeyframes");
   if(tracked&&(Object.hasOwn(region,"keyframeSeconds")||Object.hasOwn(region,"bounds")))
    throw fail("A region must use either one static keyframe or a temporal track, not both.","VIDEO_EDIT_REGION_INVALID");
   if(tracked){
    if(!Array.isArray(region.trackKeyframes)||region.trackKeyframes.length<2||region.trackKeyframes.length>5)
     throw fail("A temporal region track requires two to five keyframe samples.","VIDEO_EDIT_REGION_TRACK_INVALID");
    let previous=-1;
    const trackKeyframes=region.trackKeyframes.map(sample=>{
     if(!sample||typeof sample!=="object"||Array.isArray(sample)||
        !finite(sample.seconds,0,segmentDuration)||sample.seconds<=previous||
        !keyframes.some(frame=>frame.seconds===sample.seconds))
      throw fail("Temporal region samples must use strictly increasing timestamps from supplied keyframes.","VIDEO_EDIT_REGION_KEYFRAME_REQUIRED");
     previous=sample.seconds;
     return Object.freeze({seconds:sample.seconds,bounds:normalizeBounds(sample.bounds)});
    });
    return Object.freeze({
     id:regionId,target,coordinateSpace:"normalized-frame",
     trackingMode:"keyframe-track",interpolation:"linear-normalized",
     trackKeyframes:Object.freeze(trackKeyframes),
     outsideRegionPolicy:"preserve"
    });
   }
   if(!finite(region.keyframeSeconds,0,segmentDuration)||!keyframes.some(frame=>frame.seconds===region.keyframeSeconds))
    throw fail("Every edit region must be anchored to an existing keyframe timestamp inside the selected segment.","VIDEO_EDIT_REGION_KEYFRAME_REQUIRED");
   return Object.freeze({
    id:regionId,target,keyframeSeconds:region.keyframeSeconds,
    coordinateSpace:"normalized-frame",trackingMode:"static",
    bounds:normalizeBounds(region.bounds),outsideRegionPolicy:"preserve"
   });
  });
  const ranged=keyframes.map(frame=>frame.range!==null);
  if(ranged.some(Boolean)&&!ranged.every(Boolean))throw fail("Either every keyframe must specify an edit range or none may specify one.");
  let editRange=null;
  if(ranged.length&&ranged.every(Boolean)){
   const first=keyframes[0].range;
   if(!first||!finite(first.startSeconds,0,segmentDuration)||!finite(first.endSeconds,0,segmentDuration)||first.endSeconds<=first.startSeconds)throw fail("Keyframe edit range is invalid.");
   if(keyframes.some(frame=>frame.range.startSeconds!==first.startSeconds||frame.range.endSeconds!==first.endSeconds))throw fail("All keyframes in one ranged edit must share the same edit window.");
   if(keyframes.some(frame=>frame.seconds<first.startSeconds||frame.seconds>first.endSeconds))throw fail("Every keyframe timestamp must fall inside the edit window.");
   editRange={startSeconds:first.startSeconds,endSeconds:first.endSeconds};
  }
  normalized.push({id,shotId,tool,startSeconds,endSeconds,segmentDuration,prompt,afterEditId,keyframes,editRange,editIntent,editRegions,index});
 }
 const byId=new Map(normalized.map(edit=>[edit.id,edit]));
 for(const edit of normalized)if(edit.afterEditId&&!byId.has(edit.afterEditId))throw fail("Edit dependency "+edit.afterEditId+" does not exist.");
 // Stable topological ordering; cycles are rejected before any estimates are produced.
 const remaining=new Map(normalized.map(edit=>[edit.id,edit])),ordered=[];
 while(remaining.size){
  const ready=[...remaining.values()].filter(edit=>!edit.afterEditId||ordered.some(done=>done.id===edit.afterEditId));
  if(!ready.length)throw fail("Edit dependencies contain a cycle.");
  ready.sort((a,b)=>a.index-b.index);
  for(const edit of ready){ordered.push(edit);remaining.delete(edit.id);}
 }
 for(let i=0;i<normalized.length;i++)for(let j=i+1;j<normalized.length;j++){
  const a=normalized[i],b=normalized[j];
  if(a.shotId!==b.shotId||!intersects(a,b))continue;
  if(!dependsOn(a.id,b.id,byId)&&!dependsOn(b.id,a.id,byId))throw fail("Overlapping edits on the same shot must be explicitly stacked with afterEditId.","VIDEO_EDIT_STACK_ORDER_REQUIRED");
 }
 const planned=ordered.map(edit=>{
  const routePlan=planVideoEditRoutes({
   sourceDurationSeconds:edit.segmentDuration,resolution,operation:"localized-edit",
   referenceImageCount:edit.keyframes.length,maxEstimatedUsd,pricingDate
  });
  const route=routePlan.selectedRoute;
  return Object.freeze({
   id:edit.id,shotId:edit.shotId,tool:edit.tool,
   timelineRange:Object.freeze({startSeconds:edit.startSeconds,endSeconds:edit.endSeconds}),
   sourceSegmentDurationSeconds:edit.segmentDuration,
   prompt:edit.prompt,afterEditId:edit.afterEditId,
   editIntent:edit.editIntent,requiresHumanReview:true,
   keyframes:Object.freeze(edit.keyframes.map(frame=>Object.freeze({...frame,range:frame.range?Object.freeze({...frame.range}):null}))),
   editRegions:Object.freeze(edit.editRegions),
   editRange:edit.editRange?Object.freeze(edit.editRange):null,
   recommendedRoute:route?Object.freeze({provider:route.provider,model:route.model,estimatedProviderCostUsd:route.estimatedProviderCostUsd,currency:route.currency,pricingSource:route.pricingSource,pricingDate:route.pricingDate}):null,
   routeCandidates:routePlan.routes.length,
   status:route?"priced-planning-only":"blocked-no-verified-priced-route",
   sourceImmutable:true,preserveOutsideSelectedRange:true,executionAllowed:false
  });
 });
 const priced=planned.filter(item=>item.recommendedRoute);
 const currencies=[...new Set(priced.map(item=>item.recommendedRoute.currency))];
 const total=currencies.length===1?Number(priced.reduce((sum,item)=>sum+item.recommendedRoute.estimatedProviderCostUsd,0).toFixed(6)):null;
 const withinBudget=total!==null&&total<=maxEstimatedUsd&&priced.length===planned.length;
 return Object.freeze({
  schemaVersion:1,planningOnly:true,generatedAt:new Date().toISOString(),
  sourceDurationSeconds,resolution,maxEstimatedUsd,
  edits:Object.freeze(planned),
  summary:Object.freeze({
   editCount:planned.length,shotCount:new Set(planned.map(item=>item.shotId)).size,
   explicitIntentCount:planned.filter(item=>item.editIntent.status==="explicit").length,
   clarificationRequiredCount:planned.filter(item=>item.editIntent.status!=="explicit").length,
   scopedRegionCount:planned.reduce((count,item)=>count+item.editRegions.length,0),
   pricedEditCount:priced.length,blockedEditCount:planned.length-priced.length,
   estimatedProviderCostTotal:total,currency:currencies.length===1?currencies[0]:null,
   withinBudget,requiresApproval:true,executionAllowed:false,
   providerRequestsSubmitted:false,creditsReserved:false,sourceMutationPerformed:false
  }),
  executionBlockers:Object.freeze([
   "This plan is a preview only; no provider task or timeline mutation was submitted.",
   "Resolve every blocked edit and obtain a fresh authoritative quote before approval.",
   "Require request-bound human approval, spend reservation, verified worker readiness and private output ingestion before execution."
  ]),
  limitations:Object.freeze([
   "The planner validates edit orchestration metadata; it does not inspect video pixels or certify visual quality.",
   "Keyframe asset IDs are references only; owner/project authorization and signed media resolution must run again at execution.",
   "Provider route and price availability can change; all quotes must be refreshed before execution."
  ])
 });
}
