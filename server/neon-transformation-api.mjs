import { createHash, randomUUID } from "node:crypto";

const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const OPERATIONS=new Set(["vehicle_replace","wardrobe_replace","wardrobe_transform","object_replace","background_replace","person_replace","style_transfer","visual_restyle","object_remove","relight"]);
const PRESERVATION=new Set(["camera_movement","camera_motion","timing","composition","source_audio","subject_identity","pose_movement","pose","lighting","background"]);
const fail=(message,code,status=400)=>Object.assign(new Error(message),{code,status});
const object=value=>value!==null&&typeof value==="object"&&!Array.isArray(value);
const canonical=value=>Array.isArray(value)?"["+value.map(canonical).join(",")+"]":object(value)?"{"+Object.keys(value).sort().map(key=>JSON.stringify(key)+":"+canonical(value[key])).join(",")+"}":JSON.stringify(value);

export function createNeonTransformationApi({repository,authorizeProjectWrite,authorizeProjectRead,resolveAsset}={}){
 if(!repository||typeof repository.createPlan!=="function"||typeof repository.approvePlan!=="function"||
    typeof repository.get!=="function"||typeof repository.list!=="function"||
    typeof authorizeProjectWrite!=="function"||typeof authorizeProjectRead!=="function"||typeof resolveAsset!=="function")
  throw new Error("Neon transformation API requires durable repository, project authorization and private asset resolvers.");

 async function access(ownerId,projectId,write){
  const allowed=await (write?authorizeProjectWrite:authorizeProjectRead)({ownerId,projectId});
  if(allowed!==true)throw fail("Project not found or required project access is missing.","TRANSFORMATION_NOT_FOUND",404);
 }
 async function owned(ownerId,planId){
  if(!UUID.test(String(ownerId||""))||!UUID.test(String(planId||"")))throw fail("Transformation identity is invalid.","TRANSFORMATION_ID_INVALID");
  const plan=await repository.get(planId,{ownerId});
  if(!plan)throw fail("Transformation plan not found.","TRANSFORMATION_NOT_FOUND",404);
  await access(ownerId,plan.projectId,false);
  return plan;
 }
 return Object.freeze({
  async list({ownerId,projectId}={}){
   if(!UUID.test(String(ownerId||""))||!UUID.test(String(projectId||"")))throw fail("Project identity is invalid.","TRANSFORMATION_INPUT_INVALID");
   await access(ownerId,projectId,false);
   return repository.list({ownerId,projectId,limit:100});
  },
  async create({ownerId,body,idempotencyKey}={}){
   if(!UUID.test(String(ownerId||"")))throw fail("Authentication is required.","AUTH_REQUIRED",401);
   if(!object(body))throw fail("Transformation request must be a JSON object.","TRANSFORMATION_BODY_INVALID");
   const allowed=new Set(["projectId","sourceAssetId","operation","prompt","durationSeconds","referenceAssetIds","keyframes","preservation","rightsConfirmed","subjectConsentConfirmed","idempotencyKey"]);
   if(Object.keys(body).some(key=>!allowed.has(key)))throw fail("Transformation request contains an unsupported field.","TRANSFORMATION_FIELD_UNSUPPORTED");
   const {projectId,sourceAssetId,operation}=body;
   if(!UUID.test(String(projectId||""))||!UUID.test(String(sourceAssetId||"")))throw fail("Project and source asset IDs must be UUIDs.","TRANSFORMATION_INPUT_INVALID");
   await access(ownerId,projectId,true);
   if(typeof operation!=="string"||!OPERATIONS.has(operation))throw fail("Choose a supported transformation operation.","TRANSFORMATION_OPERATION_INVALID");
   const prompt=typeof body.prompt==="string"?body.prompt.trim():"";
   if(prompt.length<8||prompt.length>8000)throw fail("Describe the requested visual change in 8–8,000 characters.","TRANSFORMATION_PROMPT_INVALID");
   if(!Number.isInteger(body.durationSeconds)||body.durationSeconds<1||body.durationSeconds>30)throw fail("Transformation duration must be between 1 and 30 seconds.","TRANSFORMATION_DURATION_INVALID");
   if(body.rightsConfirmed!==true)throw fail("Confirm rights to use the source and reference media.","MEDIA_RIGHTS_REQUIRED",403);
   if(operation==="person_replace"&&body.subjectConsentConfirmed!==true)throw fail("Explicit subject consent is required for person replacement.","SUBJECT_CONSENT_REQUIRED",403);
   const refs=body.referenceAssetIds===undefined?[]:body.referenceAssetIds;
   if(!Array.isArray(refs)||refs.length>4||refs.some(id=>!UUID.test(String(id)))||new Set(refs).size!==refs.length)throw fail("Use at most four unique UUID reference assets.","REFERENCE_ASSET_INVALID");
   const keyframes=body.keyframes===undefined?[]:body.keyframes;
   if(!Array.isArray(keyframes)||keyframes.length>5||
      keyframes.some((frame,index)=>!object(frame)||Object.keys(frame).some(key=>!["assetId","at"].includes(key))||
       !UUID.test(String(frame.assetId||""))||typeof frame.at!=="number"||!Number.isFinite(frame.at)||
       frame.at<0||frame.at>=body.durationSeconds||(index>0&&frame.at<=keyframes[index-1].at))||
      new Set(keyframes.map(frame=>frame.assetId)).size!==keyframes.length) {
    throw fail("Use at most five unique image keyframes with strictly increasing timestamps in seconds inside the source duration.","TRANSFORMATION_KEYFRAME_INVALID");
   }
   if(keyframes.length&&refs.length)throw fail("Keyframes cannot be combined with reference images for this transformation.","TRANSFORMATION_KEYFRAME_REFERENCE_CONFLICT");
   const preservation=body.preservation===undefined?[]:body.preservation;
   if(!Array.isArray(preservation)||preservation.length>10||preservation.some(value=>!PRESERVATION.has(value))||new Set(preservation).size!==preservation.length)throw fail("One or more preservation constraints are unsupported or duplicated.","TRANSFORMATION_PRESERVATION_INVALID");
   const key=String(idempotencyKey??body.idempotencyKey??"").trim();
   if(key.length<8||key.length>180)throw fail("An idempotency key of 8 to 180 characters is required.","IDEMPOTENCY_KEY_REQUIRED");
   const source=await resolveAsset({ownerId,projectId,assetId:sourceAssetId});
   if(!source||source.projectId!==projectId||!String(source.mediaType||"").startsWith("video/"))throw fail("Source video must be an authorized video asset in this project.","SOURCE_VIDEO_INVALID",422);
   for(const referenceId of refs){
    const reference=await resolveAsset({ownerId,projectId,assetId:referenceId});
    if(!reference||reference.projectId!==projectId||!String(reference.mediaType||"").startsWith("image/"))throw fail("Every reference must be an authorized image asset in this project.","REFERENCE_ASSET_INVALID",422);
   }
   for(const frame of keyframes){
    const image=await resolveAsset({ownerId,projectId,assetId:frame.assetId});
    if(!image||image.projectId!==projectId||!String(image.mediaType||"").startsWith("image/"))
     throw fail("Every keyframe must be an authorized image asset in this project.","TRANSFORMATION_KEYFRAME_INVALID",422);
   }
   const payload={projectId,sourceAssetId,operation,prompt,durationSeconds:body.durationSeconds,referenceAssetIds:refs,keyframes,preservation,rightsConfirmed:true,subjectConsentConfirmed:body.subjectConsentConfirmed===true};
   const requestHash=createHash("sha256").update(canonical(payload)).digest("hex");
   const created=await repository.createPlan({id:randomUUID(),ownerId,projectId,sourceAssetId,operation,prompt,
    durationSeconds:body.durationSeconds,referenceAssetIds:refs,keyframes,preservation,rightsConfirmed:true,
    subjectConsentConfirmed:body.subjectConsentConfirmed===true,requestHash,idempotencyKey:key});
   const plan=await repository.get(created.planId,{ownerId});
   if(!plan)throw fail("Durable transformation plan creation was not confirmed by read-after-write.","NEON_VIDEO_TRANSFORMATION_INVALID_RECEIPT",503);
   return Object.freeze({plan,idempotentReplay:created.replayed===true});
  },
  async get({ownerId,planId}={}){return owned(ownerId,planId);},
  async approve({ownerId,planId,body}={}){
   const plan=await owned(ownerId,planId);
   await access(ownerId,plan.projectId,true);
   if(plan.status!=="draft")throw fail("Only an unapproved draft can be approved.","TRANSFORMATION_STATE_CONFLICT",409);
   const estimate=body?.estimatedCostMicros,budget=body?.approvedBudgetMicros;
   const currency=typeof body?.currency==="string"?body.currency.trim().toUpperCase():"";
   const adapterId=typeof body?.adapterId==="string"?body.adapterId.trim():"";
   const capability=typeof body?.capability==="string"?body.capability.trim():"";
   if(!Number.isSafeInteger(estimate)||estimate<0||!Number.isSafeInteger(budget)||budget<estimate||!/^[A-Z]{3}$/.test(currency))
    throw fail("Provide a non-negative estimate, a covering approved budget and a valid currency.","TRANSFORMATION_BUDGET_INVALID");
   if(!adapterId||adapterId.length>80||!capability||capability.length>120)throw fail("A declared adapter and capability are required.","TRANSFORMATION_ADAPTER_REQUIRED");
   await repository.approvePlan({planId,ownerId,estimatedCostMicros:estimate,approvedBudgetMicros:budget,currency,adapterId,capability});
   const approved=await repository.get(planId,{ownerId});
   if(!approved||approved.status!=="approved"||!approved.approval?.id)throw fail("Durable transformation approval was not confirmed by read-after-write.","NEON_VIDEO_TRANSFORMATION_INVALID_RECEIPT",503);
   return approved;
  }
 });
}
