import { randomUUID } from "node:crypto";
import { preflightVideoProduction } from "./video-shot-preflight.mjs";
import { buildVideoGenerationApproval } from "./video-generation-approval.mjs";

const fail=(message,code="TRANSFORMATION_EXECUTION_BLOCKED",status=409)=>Object.assign(new Error(message),{code,status});
const OPERATIONS=Object.freeze({
 vehicle_replace:"Replace the specified vehicle",
 wardrobe_replace:"Replace the specified wardrobe or clothing",
 wardrobe_transform:"Transform the specified wardrobe or clothing",
 object_replace:"Replace the specified object",
 background_replace:"Replace the background or location",
 person_replace:"Replace the specified person",
 style_transfer:"Apply the requested visual style transfer",
 visual_restyle:"Restyle the source video",
 object_remove:"Remove the specified object",
 relight:"Relight the scene"
});
const PRESERVATION=Object.freeze({
 camera_motion:"preserve the original camera motion",
 camera_movement:"preserve the original camera movement",
 timing:"preserve the original action timing",
 composition:"preserve the original composition",
 source_audio:"preserve the source audio",
 subject_identity:"preserve the identity of all subjects except the explicitly replaced subject",
 pose:"preserve the subject poses",
 pose_movement:"preserve subject movement",
 lighting:"preserve the original lighting except for the requested relighting",
 background:"preserve the original background except for the requested background replacement"
});
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function aspectRatio(width,height,supported){
 const ratio=width/height;
 return supported.map(value=>{
  const [w,h]=value.split(":").map(Number);
  return {value,error:Math.abs(Math.log((w/h)/ratio))};
 }).filter(item=>Number.isFinite(item.error)).sort((a,b)=>a.error-b.error)[0]?.value||null;
}

/** Compile a project-scoped, server-probed source into the exact Aleph 2.0 worker contract. */
export function buildAleph2TransformationShots({plan,sourceMetadata,providerCatalog}={}){
 if(!plan||typeof plan!=="object"||plan.status!=="approved"||!plan.approval?.id)
  throw fail("Only a budget-approved cloud transformation can be compiled.");
 if(plan.approval.adapterId!=="runway:aleph2"||plan.approval.capability!=="video-to-video")
  throw fail("The approval must explicitly name the verified Runway Aleph 2.0 video-to-video adapter.","TRANSFORMATION_ADAPTER_MISMATCH");
 const input=plan.input||plan;
 const sourceId=String(input.sourceAssetId||plan.sourceAssetId||"");
 if(!UUID.test(sourceId)||sourceMetadata?.assetId!==sourceId||sourceMetadata?.projectId!==plan.projectId||
    sourceMetadata?.ownerId!==plan.ownerId||!String(sourceMetadata?.mediaType||"").startsWith("video/"))
  throw fail("The source video probe does not match the approved owner, project and asset.","TRANSFORMATION_SOURCE_SCOPE_INVALID");
 const duration=Number(sourceMetadata.durationSeconds),width=Number(sourceMetadata.sourceWidth),height=Number(sourceMetadata.sourceHeight);
 if(!Number.isFinite(duration)||duration<2||duration>30||!Number.isFinite(width)||!Number.isFinite(height)||width<1||height<1)
  throw fail("Aleph 2.0 requires a probed source video from 2 to 30 seconds with valid dimensions.","TRANSFORMATION_SOURCE_PROBE_INVALID");
 const billableDuration=Math.ceil(duration);
 if(!Number.isInteger(input.durationSeconds)||input.durationSeconds!==billableDuration)
  throw fail("The approved duration must match the server-probed source duration rounded up to whole seconds. Recreate and reapprove the plan.","TRANSFORMATION_SOURCE_DURATION_MISMATCH");
 const video=providerCatalog?.providers?.find(item=>item.provider==="runway"&&item.capabilities?.includes("video.generate"));
 const model=video?.availableModels?.find(item=>item.id==="aleph2"&&item.available===true&&item.executionVerified===true);
 if(!video||video.status!=="ready"||!model)
  throw fail("Runway Aleph 2.0 is not allowlisted, remotely enabled and ready in the server provider catalog.","TRANSFORMATION_PROVIDER_NOT_READY",503);
 const ratio=aspectRatio(width,height,model.aspectRatios||[]);
 if(!ratio)throw fail("The source aspect ratio cannot be mapped to a supported Aleph 2.0 output ratio.");
 const operation=String(input.operation||"");
 const directive=OPERATIONS[operation];
 if(!directive)throw fail("The approved transformation operation is not supported by the Aleph 2.0 adapter.","TRANSFORMATION_OPERATION_UNSUPPORTED");
 const refs=Array.isArray(input.referenceAssetIds)?input.referenceAssetIds:[];
 let keyframes=Array.isArray(input.keyframes)?input.keyframes:[];
 if(input.keyframes!==undefined&&!Array.isArray(input.keyframes))throw fail("Aleph 2.0 keyframes must be an array.","TRANSFORMATION_KEYFRAME_INVALID");
 if(keyframes.length&&refs.length)throw fail("Use timestamped keyframes or legacy reference images, not both.","TRANSFORMATION_KEYFRAME_INVALID");
 if(!keyframes.length&&refs.length){
  if(refs.length>1)throw fail("Multiple reference images require explicit timestamps in the keyframes field.","TRANSFORMATION_KEYFRAME_TIMESTAMPS_REQUIRED");
  keyframes=[{assetId:refs[0],at:0}];
 }
 if(keyframes.length>5)throw fail("Aleph 2.0 accepts at most five timestamped keyframes.","TRANSFORMATION_KEYFRAME_LIMIT");
 let previousAt=-1;
 keyframes=keyframes.map((item,index)=>{
  if(!item||typeof item!=="object"||Array.isArray(item)||Object.keys(item).some(key=>!["assetId","at"].includes(key))||
     !UUID.test(String(item.assetId||""))||typeof item.at!=="number"||!Number.isFinite(item.at)||item.at<0||item.at>1||item.at<=previousAt)
   throw fail("Keyframe "+(index+1)+" requires a private image asset and a strictly increasing normalized timestamp from 0 to 1.","TRANSFORMATION_KEYFRAME_INVALID");
  previousAt=item.at;
  return {assetId:item.assetId,at:item.at};
 });
 const preserve=Array.isArray(input.preservation)?input.preservation:[];
 if(preserve.some(value=>!PRESERVATION[value]))throw fail("A requested preservation constraint is not supported by the transformation adapter.","TRANSFORMATION_PRESERVATION_UNSUPPORTED");
 const prompt=[directive+".",String(input.prompt||"").trim(),preserve.length?"Preserve "+preserve.map(value=>PRESERVATION[value]).join("; ")+".":""].filter(Boolean).join(" ");
 if(!prompt||prompt.length>1000)throw fail("The compiled Aleph 2.0 prompt must contain 1–1,000 characters.","TRANSFORMATION_PROMPT_LIMIT");
 const providerKeyframes=keyframes.map(item=>({assetId:item.assetId,at:Number((item.at*duration).toFixed(3))}));
 const common={
  id:plan.id,provider:"runway",model:"aleph2",prompt,durationSeconds:billableDuration,
  aspectRatio:ratio,resolution:"provider_default",audioMode:"provider_default",
  rightsConfirmed:input.rightsConfirmed===true,referenceImageCount:0
 };
 if(!common.rightsConfirmed)throw fail("Explicit source and reference media rights confirmation is required.","TRANSFORMATION_RIGHTS_REQUIRED",403);
 if(operation==="person_replace"&&input.subjectConsentConfirmed!==true)
  throw fail("Person replacement requires explicit subject consent.","TRANSFORMATION_SUBJECT_CONSENT_REQUIRED",403);
 const preflightShot=Object.freeze({...common,operation:"edit",sourceVideoAssetId:sourceId});
 const dispatchShot=Object.freeze({
  ...common,operation:"video-to-video",sourceVideoAssetId:sourceId,
  ...(providerKeyframes.length?{keyframes:providerKeyframes}:{}),
  transformationPlanId:plan.id,transformationOperation:operation,
  preservation:preserve
 });
 return Object.freeze({preflightShots:Object.freeze([preflightShot]),dispatchShots:Object.freeze([dispatchShot])});
}

/**
 * Convert an approved transformation into the existing immutable production
 * approval, then submit only through the selected durable video queue.
 * The queue submission does not call a provider; the separately gated worker
 * performs the remote request.
 */
export function createTransformationVideoDispatch({db,getSubmitDispatch,getProviderCatalog,getPricingCatalog,audit=()=>{},now=()=>new Date()}={}){
 if(typeof db?.prepare!=="function"||typeof getSubmitDispatch!=="function"||typeof getProviderCatalog!=="function"||typeof getPricingCatalog!=="function")
  throw new Error("Transformation video dispatch requires the durable approval database, provider catalog, pricing catalog and selected queue.");
 return Object.freeze({
  async submit({ownerId,projectId,plan,sourceMetadata}={}){
   try{
    if(!UUID.test(String(ownerId||""))||!UUID.test(String(projectId||""))||plan?.projectId!==projectId||plan?.ownerId!==ownerId)
     throw fail("Transformation owner and project scope do not match the authenticated request.","TRANSFORMATION_SCOPE_INVALID",404);
    const providerCatalog=getProviderCatalog(),pricingCatalog=getPricingCatalog();
    const compiled=buildAleph2TransformationShots({plan,sourceMetadata,providerCatalog});
    const preflight=preflightVideoProduction({shots:compiled.preflightShots,providerCatalog,pricingCatalog,now});
    if(preflight?.readyForApproval!==true||preflight?.status!=="ready_for_approval")
     throw fail(preflight?.reason||"Provider, worker or pricing preflight is not ready for approval.","TRANSFORMATION_PREFLIGHT_BLOCKED",409);
    const approved=buildVideoGenerationApproval({
     shots:compiled.dispatchShots,preflight,
     budget:{currency:plan.approval.currency,amount:Number(plan.approval.approvedBudgetMicros)/1_000_000},
     confirmed:true
    });
    if(approved.quotedAmountMicros!==Number(plan.approval.estimatedCostMicros))
     throw fail("The current verified quote differs from the estimate the user approved. Requote and approve the new amount before submission.","TRANSFORMATION_QUOTE_STALE",409);
    const dispatch=getSubmitDispatch();
    if(!dispatch||typeof dispatch.submit!=="function")
     throw fail("The durable video-generation queue is not released. No provider request or charge was made.","VIDEO_GENERATION_DISPATCH_DISABLED",503);
    const idempotencyKey="transformation-"+plan.id;
    const existing=db.prepare("SELECT * FROM video_generation_approvals WHERE owner_id=? AND idempotency_key=?").get(ownerId,idempotencyKey);
    let approvalId=existing?.id||null;
    if(existing){
     if(existing.request_hash!==approved.requestHash||existing.project_id!==projectId||existing.currency!==approved.currency||
        existing.quoted_amount_micros!==approved.quotedAmountMicros||existing.budget_ceiling_micros!==approved.budgetCeilingMicros)
      throw fail("A previous transformation submission used a different immutable quote or snapshot.","TRANSFORMATION_IDEMPOTENCY_CONFLICT",409);
    }else{
     approvalId=randomUUID();
     db.prepare("INSERT INTO video_generation_approvals(id,owner_id,project_id,idempotency_key,request_hash,snapshot_json,currency,quoted_amount_micros,budget_ceiling_micros,status) VALUES(?,?,?,?,?,?,?,?,?,'approved_pending_submission')")
      .run(approvalId,ownerId,projectId,idempotencyKey,approved.requestHash,approved.snapshotJson,approved.currency,approved.quotedAmountMicros,approved.budgetCeilingMicros);
     audit(ownerId,"transformation.video_approval_created","video_generation_approval",approvalId,{transformationPlanId:plan.id,requestHash:approved.requestHash,quotedAmountMicros:approved.quotedAmountMicros},projectId);
    }
    const result=await dispatch.submit({approvalId,ownerId});
    if(!result||!Number.isInteger(result.status)||result.status<200||result.status>=300)
     return result||{status:503,body:{error:{code:"TRANSFORMATION_DISPATCH_UNCONFIRMED",message:"Transformation queue submission could not be confirmed."},providerRequestsSubmitted:false}};
    return {status:result.status,body:{...result.body,videoApprovalId:approvalId,provider:"runway",model:"aleph2",transformationPlanId:plan.id,providerRequestsSubmitted:false}};
   }catch(error){
    return {status:error.status||409,body:{error:{code:error.code||"TRANSFORMATION_DISPATCH_FAILED",message:String(error.message||"Transformation dispatch failed.").slice(0,500)},providerRequestsSubmitted:false}};
   }
  }
 });
}
