import { createHash } from "node:crypto";
import { prepareCreativeCorrectionApproval } from "./creative-correction-approval.mjs";

const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const stableJson=value=>Array.isArray(value)?"["+value.map(stableJson).join(",")+"]":value&&typeof value==="object"?"{"+Object.keys(value).sort().map(key=>JSON.stringify(key)+":"+stableJson(value[key])).join(",")+"}":JSON.stringify(value);
const digest=value=>createHash("sha256").update(stableJson(value)).digest("hex");
const seconds=value=>Number(value?.value)/Number(value?.rate);
const fail=(code,message,status=422)=>Object.assign(new Error(message),{code,status});

function findCommand(timeline,commandId){
 const records=timeline?.metadata?.creativeCorrectionCommands;
 if(!Array.isArray(records))return null;
 const record=records.find(item=>item?.commandId===commandId)||null;
 if(!record)return null;
 const history=timeline?.metadata?.creativeCorrectionHistory;
 return {...record,historyOperation:Array.isArray(history)?history.find(item=>item?.id===commandId)||null:null};
}

/**
 * Applies a single, human-directed tail trim. The command, idempotency index,
 * and entity-level undo operation are committed in the same revision-CAS write.
 */
export function createCreativeCorrectionExecutor({timelines,authorize,now=()=>Date.now()}={}){
 if(!timelines||typeof timelines.get!=="function"||typeof timelines.update!=="function")throw new TypeError("A revision-checked timeline repository is required.");
 if(typeof authorize!=="function")throw new TypeError("A project authorization function is required.");
 return Object.freeze({
  async execute({ownerId,timelineId,plan,approval,receiptFingerprint,executionAuthorization,command}={}){
   if(typeof ownerId!=="string"||!UUID.test(ownerId))throw fail("AUTH_REQUIRED","A verified editor identity is required.",401);
   if(typeof timelineId!=="string"||!UUID.test(timelineId))throw fail("CORRECTION_TIMELINE_ID_INVALID","A valid timeline ID is required.",400);
   if(!command||command.type!=="trim_clip_tail"||typeof command.commandId!=="string"||!UUID.test(command.commandId))throw fail("CORRECTION_COMMAND_INVALID","Only a uniquely identified trim_clip_tail command is supported.");
   const commandId=command.commandId;
   const commandFingerprint=digest({planFingerprint:plan?.planFingerprint,receiptFingerprint,command,actorId:ownerId});
   const replay=async current=>{
    const prior=findCommand(current.timeline,commandId);
    if(!prior)return null;
    if(prior.commandFingerprint!==commandFingerprint)throw fail("CORRECTION_IDEMPOTENCY_CONFLICT","This command ID was already used for a different correction.",409);
    return {status:"replayed",idempotentReplay:true,timelineId,revision:current.revision,commandId,historyOperation:prior.historyOperation};
   };
   let current=await timelines.get({ownerId,timelineId});
   if(!current)throw fail("CLOUD_TIMELINE_NOT_FOUND","Timeline not found.",404);
   if(typeof current.projectId!=="string"||!current.projectId)throw fail("CORRECTION_PROJECT_REQUIRED","Creative correction execution currently requires a project-scoped timeline.",409);
   if(await authorize({ownerId,projectId:current.projectId||null,action:"write"})!==true)throw fail("CLOUD_TIMELINE_ACCESS_DENIED","Editor access is required.",404);
   const existing=await replay(current);if(existing)return existing;
   const doc=current.timeline;
   if(!doc||typeof doc!=="object"||Array.isArray(doc))throw fail("CORRECTION_TIMELINE_INVALID","The saved timeline document is invalid.");
   const envelope={...doc,id:current.id,projectId:current.projectId||null,revision:current.revision};
   if(!approval||approval.actorId!==ownerId)throw fail("CORRECTION_APPROVER_MISMATCH","The approval must belong to the authenticated editor.",403);
   const preflight=prepareCreativeCorrectionApproval({plan,timeline:envelope,approval});
   if(preflight.status!=="approval_preflight_passed")throw fail(preflight.code||"CORRECTION_APPROVAL_REJECTED",preflight.message||"The approval could not be verified.",409);
   if(typeof receiptFingerprint!=="string"||receiptFingerprint!==preflight.receiptFingerprint)throw fail("CORRECTION_RECEIPT_MISMATCH","The approval receipt does not match the current proposal and timeline.",409);
   if(!executionAuthorization||executionAuthorization.actorId!==ownerId||executionAuthorization.confirmation!=="EXECUTE_APPROVED_CORRECTION")throw fail("CORRECTION_EXECUTION_AUTHORIZATION_REQUIRED","A separate explicit execution confirmation from the authenticated editor is required.",403);
   const authorizedAt=now();
   if(!Number.isFinite(authorizedAt))throw fail("CORRECTION_EXECUTION_AUTHORIZATION_STALE","The server could not timestamp the execution authorization.");
   if(command.type!=="trim_clip_tail"||!["BLACK_AT_END","SUSTAINED_BLACK_FRAME"].includes(plan?.evidence?.code))throw fail("CORRECTION_COMMAND_NOT_ALLOWED","Tail trimming is only available for reviewed black-frame findings.");
   if(command.clipId!==preflight.receipt.clipId||command.assetId!==preflight.receipt.sourceAssetId)throw fail("CORRECTION_COMMAND_TARGET_MISMATCH","The typed command must target the exact approved clip and source asset.");
   const track=doc.tracks.find(item=>item.id===preflight.receipt.trackId);
   const clip=track?.clips?.find(item=>item.id===preflight.receipt.clipId);
   if(!track||!clip||track.enabled===false||track.locked===true||clip.enabled===false)throw fail("CORRECTION_TARGET_NOT_EDITABLE","The approved clip must remain enabled on an unlocked track.");
   const fpsNum=Number(doc.frameRate?.numerator),fpsDen=Number(doc.frameRate?.denominator);
   if(!Number.isSafeInteger(fpsNum)||!Number.isSafeInteger(fpsDen)||fpsNum<1||fpsDen<1)throw fail("CORRECTION_FRAME_RATE_INVALID","The timeline frame rate is invalid.");
   if(!Number.isSafeInteger(command.newDurationFrames)||command.newDurationFrames<1)throw fail("CORRECTION_DURATION_INVALID","The new clip duration must be a positive whole number of frames.");
   const start=seconds(clip.timelineStart),oldDuration=seconds(clip.duration),newDuration=command.newDurationFrames*fpsDen/fpsNum;
   const safeLimit=Number(plan.evidence.timelineRange.startSeconds);
   if(![start,oldDuration,newDuration,safeLimit].every(Number.isFinite)||newDuration>=oldDuration||start+newDuration>safeLimit+0.5*fpsDen/fpsNum)throw fail("CORRECTION_TRIM_RANGE_INVALID","The trim must shorten the clip and end no later than the start of the approved black interval.");
   const beforeClip=structuredClone(clip),afterClip={...structuredClone(clip),duration:{value:command.newDurationFrames*fpsDen,rate:fpsNum},sourceRange:{...structuredClone(clip.sourceRange),duration:{value:command.newDurationFrames*fpsDen,rate:fpsNum}}};
   const createdAt=new Date(authorizedAt).toISOString();
   const historyOperation={schemaVersion:1,id:commandId,label:"Trim reviewed black-frame tail",origin:"remote",createdAt,baseRevision:current.revision,changes:[{entity:"clip",id:clip.id,before:{trackId:track.id,clip:beforeClip},after:{trackId:track.id,clip:structuredClone(afterClip)}}]};
   if(doc.metadata!==undefined&&(!doc.metadata||typeof doc.metadata!=="object"||Array.isArray(doc.metadata)))throw fail("CORRECTION_TIMELINE_METADATA_INVALID","Timeline metadata must be an object.");
   const existingHistory=doc.metadata?.creativeCorrectionHistory??[];
   const existingCommands=doc.metadata?.creativeCorrectionCommands??[];
   if(!Array.isArray(existingHistory)||!Array.isArray(existingCommands))throw fail("CORRECTION_HISTORY_INVALID","Existing correction history is malformed.");
   const history=[...existingHistory,historyOperation].slice(-200);
   const commands=[...existingCommands,{commandId,commandFingerprint,receiptFingerprint,actorId:ownerId,createdAt,baseRevision:current.revision,resultRevision:current.revision+1}].slice(-1000);
   const tracks=doc.tracks.map(item=>item.id===track.id?{...item,clips:item.clips.map(value=>value.id===clip.id?afterClip:value)}:item);
   const next={...doc,revision:current.revision+1,updatedAt:createdAt,tracks,metadata:{...(doc.metadata||{}),creativeCorrectionHistory:history,creativeCorrectionCommands:commands}};
   try{
    const saved=await timelines.update({ownerId,timelineId,expectedRevision:current.revision,timeline:next});
    return {status:"executed",idempotentReplay:false,timelineId,revision:saved.revision,commandId,historyOperation,clip:afterClip};
   }catch(error){
    if(error?.code!=="CLOUD_TIMELINE_REVISION_CONFLICT")throw error;
    current=await timelines.get({ownerId,timelineId});
    if(!current)throw fail("CLOUD_TIMELINE_NOT_FOUND","Timeline not found after a concurrent update.",404);
    const concurrentReplay=await replay(current);if(concurrentReplay)return concurrentReplay;
    throw fail("CLOUD_TIMELINE_REVISION_CONFLICT","The timeline changed while this correction was being saved. Reload and review again.",409);
   }
  }
 });
}
