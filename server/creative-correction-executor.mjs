import { createHash } from "node:crypto";
import { prepareCreativeCorrectionApproval } from "./creative-correction-approval.mjs";
import { verifyCreativeCorrectionApprovalToken } from "./creative-correction-approval-token.mjs";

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
 * Applies one allow-listed, human-directed clip correction. The command,
 * idempotency index and entity-level undo operation share one revision-CAS write.
 */
export function createCreativeCorrectionExecutor({timelines,authorize,approvalSecret,now=()=>Date.now()}={}){
 if(!timelines||typeof timelines.get!=="function"||typeof timelines.update!=="function")throw new TypeError("A revision-checked timeline repository is required.");
 if(typeof authorize!=="function")throw new TypeError("A project authorization function is required.");
 return Object.freeze({
  async execute({ownerId,timelineId,plan,approvalToken,receiptFingerprint,executionAuthorization,command}={}){
   if(typeof ownerId!=="string"||!UUID.test(ownerId))throw fail("AUTH_REQUIRED","A verified editor identity is required.",401);
   if(typeof timelineId!=="string"||!UUID.test(timelineId))throw fail("CORRECTION_TIMELINE_ID_INVALID","A valid timeline ID is required.",400);
   if(!command||!["trim_clip_tail","set_clip_gain_db"].includes(command.type)||typeof command.commandId!=="string"||!UUID.test(command.commandId))throw fail("CORRECTION_COMMAND_INVALID","A uniquely identified allow-listed correction command is required.");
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
   const verifiedApproval=verifyCreativeCorrectionApprovalToken({token:approvalToken,secret:approvalSecret,ownerId,timeline:envelope,plan,receiptFingerprint,now});
   if(!verifiedApproval.valid)throw fail(verifiedApproval.code,verifiedApproval.message,verifiedApproval.code==="CORRECTION_APPROVAL_TOKEN_EXPIRED"?409:403);
   const approval=verifiedApproval.approval;
   const preflight=prepareCreativeCorrectionApproval({plan,timeline:envelope,approval});
   if(preflight.status!=="approval_preflight_passed")throw fail(preflight.code||"CORRECTION_APPROVAL_REJECTED",preflight.message||"The approval could not be verified.",409);
   if(typeof receiptFingerprint!=="string"||receiptFingerprint!==preflight.receiptFingerprint)throw fail("CORRECTION_RECEIPT_MISMATCH","The approval receipt does not match the current proposal and timeline.",409);
   if(!executionAuthorization||executionAuthorization.actorId!==ownerId||executionAuthorization.confirmation!=="EXECUTE_APPROVED_CORRECTION")throw fail("CORRECTION_EXECUTION_AUTHORIZATION_REQUIRED","A separate explicit execution confirmation from the authenticated editor is required.",403);
   const authorizedAt=now();
   if(!Number.isFinite(authorizedAt))throw fail("CORRECTION_EXECUTION_AUTHORIZATION_STALE","The server could not timestamp the execution authorization.");
   const isTrim=command.type==="trim_clip_tail",isGain=command.type==="set_clip_gain_db";
   if(isTrim&&![ "BLACK_AT_END","SUSTAINED_BLACK_FRAME" ].includes(plan?.evidence?.code))throw fail("CORRECTION_COMMAND_NOT_ALLOWED","Tail trimming is only available for reviewed black-frame findings.");
   if(isGain&&plan?.evidence?.code!=="AUDIO_CLIPPING")throw fail("CORRECTION_COMMAND_NOT_ALLOWED","Clip gain reduction is only available for reviewed audio-clipping findings.");
   if(command.clipId!==preflight.receipt.clipId||command.assetId!==preflight.receipt.sourceAssetId)throw fail("CORRECTION_COMMAND_TARGET_MISMATCH","The typed command must target the exact approved clip and source asset.");
   const track=doc.tracks.find(item=>item.id===preflight.receipt.trackId);
   const clip=track?.clips?.find(item=>item.id===preflight.receipt.clipId);
   if(!track||!clip||track.enabled===false||track.locked===true||clip.enabled===false)throw fail("CORRECTION_TARGET_NOT_EDITABLE","The approved clip must remain enabled on an unlocked track.");
   let afterClip,label;
   if(isTrim){
    if(track.kind!=="video")throw fail("CORRECTION_TRIM_TRACK_INVALID","Black-frame tail trimming requires a video track.");
    if((clip.speed!==undefined&&clip.speed!==1)||(Array.isArray(clip.speedCurve)&&clip.speedCurve.length))throw fail("CORRECTION_TRIM_SPEED_UNSUPPORTED","Tail trimming is currently limited to constant-speed clips; retimed clips require a separately reviewed mapping.");
    const fpsNum=Number(doc.frameRate?.numerator),fpsDen=Number(doc.frameRate?.denominator);
    if(!Number.isSafeInteger(fpsNum)||!Number.isSafeInteger(fpsDen)||fpsNum<1||fpsDen<1)throw fail("CORRECTION_FRAME_RATE_INVALID","The timeline frame rate is invalid.");
    const sourceRate=Number(clip.sourceRange?.duration?.rate),sourceStartRate=Number(clip.sourceRange?.start?.rate);
    if(!Number.isFinite(sourceRate)||sourceRate<=0||!Number.isFinite(sourceStartRate)||sourceStartRate<=0)throw fail("CORRECTION_SOURCE_FRAME_RATE_INVALID","The source frame rate is invalid.");
    if(!Number.isSafeInteger(command.newDurationFrames)||command.newDurationFrames<1)throw fail("CORRECTION_DURATION_INVALID","The new clip duration must be a positive whole number of timeline frames.");
    const start=seconds(clip.timelineStart),oldDuration=seconds(clip.duration),newDuration=command.newDurationFrames*fpsDen/fpsNum;
    const oldSourceDuration=seconds(clip.sourceRange.duration),newSourceFrames=Math.round(newDuration*sourceRate),newSourceDuration=newSourceFrames/sourceRate;
    const safeLimit=Number(plan.evidence.timelineRange.startSeconds),blackEnd=Number(plan.evidence.timelineRange.endSeconds),clipEnd=start+oldDuration,halfFrame=0.5*fpsDen/fpsNum;\n    if(!Number.isFinite(blackEnd)||Math.abs(clipEnd-blackEnd)>halfFrame)throw fail("CORRECTION_TRIM_NOT_AT_TAIL","Tail trimming is allowed only when the approved black interval reaches the end of the current clip.");
    if(![start,oldDuration,newDuration,oldSourceDuration,newSourceDuration,safeLimit].every(Number.isFinite)||newDuration>=oldDuration||newSourceFrames<1||newSourceDuration>=oldSourceDuration||Math.abs(newSourceDuration-newDuration)>0.5/sourceRate||start+newDuration>safeLimit+0.5*fpsDen/fpsNum)throw fail("CORRECTION_TRIM_RANGE_INVALID","The trim must shorten the constant-speed clip, preserve source-frame timing and end no later than the approved black interval.");
    afterClip={...structuredClone(clip),duration:{value:command.newDurationFrames*fpsDen,rate:fpsNum},sourceRange:{...structuredClone(clip.sourceRange),duration:{value:newSourceFrames,rate:sourceRate}}};
    label="Trim reviewed black-frame tail";
   }else if(isGain){
    if(track.kind!=="audio"||plan?.evidence?.trackKind!=="audio")throw fail("CORRECTION_GAIN_TRACK_INVALID","Clip gain reduction requires a quality finding mapped to an audio track.");
    const currentGain=Number(clip.gainDb??0),nextGain=Number(command.newGainDb);
    if(!Number.isFinite(currentGain)||!Number.isFinite(nextGain)||nextGain< -60||nextGain>24||nextGain>=currentGain)throw fail("CORRECTION_GAIN_INVALID","The approved gain adjustment must reduce the current clip gain and remain between -60 and 24 dB.");
    afterClip={...structuredClone(clip),gainDb:nextGain};
    label="Reduce reviewed audio clip gain";
   }else throw fail("CORRECTION_COMMAND_NOT_ALLOWED","The requested correction operation is not supported.");
   const beforeClip=structuredClone(clip),createdAt=new Date(authorizedAt).toISOString();
   const historyOperation={schemaVersion:1,id:commandId,label,origin:"remote",createdAt,baseRevision:current.revision,changes:[{entity:"clip",id:clip.id,before:{trackId:track.id,clip:beforeClip},after:{trackId:track.id,clip:structuredClone(afterClip)}}]};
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
  },
  async undo({ownerId,timelineId,commandId,undoId,executionAuthorization}={}){
   if(typeof ownerId!=="string"||!UUID.test(ownerId))throw fail("AUTH_REQUIRED","A verified editor identity is required.",401);
   if(typeof timelineId!=="string"||!UUID.test(timelineId)||typeof commandId!=="string"||!UUID.test(commandId)||typeof undoId!=="string"||!UUID.test(undoId))throw fail("CORRECTION_UNDO_ID_INVALID","Valid timeline, correction and undo IDs are required.",400);
   if(!executionAuthorization||executionAuthorization.actorId!==ownerId||executionAuthorization.confirmation!=="UNDO_APPROVED_CORRECTION")throw fail("CORRECTION_UNDO_AUTHORIZATION_REQUIRED","A separate explicit undo confirmation from the authenticated editor is required.",403);
   let current=await timelines.get({ownerId,timelineId});
   if(!current)throw fail("CLOUD_TIMELINE_NOT_FOUND","Timeline not found.",404);
   if(typeof current.projectId!=="string"||!current.projectId)throw fail("CORRECTION_PROJECT_REQUIRED","Undo currently requires a project-scoped timeline.",409);
   if(await authorize({ownerId,projectId:current.projectId,action:"write"})!==true)throw fail("CLOUD_TIMELINE_ACCESS_DENIED","Editor access is required.",404);
   const doc=current.timeline;
   if(!doc||typeof doc!=="object"||Array.isArray(doc)||!Array.isArray(doc.tracks))throw fail("CORRECTION_TIMELINE_INVALID","The saved timeline document is invalid.");
   const metadata=doc.metadata||{};
   if(!metadata||typeof metadata!=="object"||Array.isArray(metadata))throw fail("CORRECTION_TIMELINE_METADATA_INVALID","Timeline metadata must be an object.");
   if(!Array.isArray(metadata.creativeCorrectionHistory||[])||!Array.isArray(metadata.creativeCorrectionCommands||[])||!Array.isArray(metadata.creativeCorrectionUndos||[]))throw fail("CORRECTION_HISTORY_INVALID","Correction history and idempotency indexes must be arrays.");
   const priorUndo=(metadata.creativeCorrectionUndos||[]).find(item=>item?.undoId===undoId);
   const undoFingerprint=digest({ownerId,timelineId,commandId,undoId});
   if(priorUndo){
    if(priorUndo.undoFingerprint!==undoFingerprint)throw fail("CORRECTION_UNDO_IDEMPOTENCY_CONFLICT","This undo ID was already used for another correction.",409);
    return {status:"replayed",idempotentReplay:true,timelineId,revision:current.revision,commandId,undoId,historyOperation:(metadata.creativeCorrectionHistory||[]).find(item=>item?.id===undoId)||null};
   }
   const command=(metadata.creativeCorrectionCommands||[]).find(item=>item?.commandId===commandId);
   const operation=(metadata.creativeCorrectionHistory||[]).find(item=>item?.id===commandId);
   if(!command||!operation||!Array.isArray(operation.changes)||operation.changes.length!==1||operation.changes[0].entity!=="clip")throw fail("CORRECTION_UNDO_NOT_FOUND","The original correction has no supported undo record.",404);
   if((metadata.creativeCorrectionUndos||[]).some(item=>item?.commandId===commandId))throw fail("CORRECTION_ALREADY_UNDONE","This correction has already been undone.",409);
   const change=operation.changes[0],track=doc.tracks.find(item=>item.id===change.after.trackId),clip=track?.clips?.find(item=>item.id===change.after.clip.id);
   if(!track||!clip||track.locked===true||track.enabled===false||clip.enabled===false)throw fail("CORRECTION_UNDO_TARGET_NOT_EDITABLE","The corrected clip must remain enabled on an unlocked track.");
   if(stableJson(clip)!==stableJson(change.after.clip))throw fail("CORRECTION_UNDO_STALE","The clip changed after the correction. Undo was refused to avoid overwriting newer edits.",409);
   const restored=structuredClone(change.before.clip),createdAt=new Date(now()).toISOString();
   const historyOperation={schemaVersion:1,id:undoId,label:"Undo reviewed creative correction",origin:"remote",createdAt,baseRevision:current.revision,undoOf:commandId,changes:[{entity:"clip",id:clip.id,before:{trackId:track.id,clip:structuredClone(clip)},after:{trackId:track.id,clip:restored}}]};
   const history=[...(metadata.creativeCorrectionHistory||[]),historyOperation].slice(-200);
   const undos=[...(metadata.creativeCorrectionUndos||[]),{undoId,undoFingerprint,commandId,actorId:ownerId,createdAt,baseRevision:current.revision,resultRevision:current.revision+1}].slice(-1000);
   const tracks=doc.tracks.map(item=>item.id===track.id?{...item,clips:item.clips.map(value=>value.id===clip.id?restored:value)}:item);
   const next={...doc,revision:current.revision+1,updatedAt:createdAt,tracks,metadata:{...metadata,creativeCorrectionHistory:history,creativeCorrectionUndos:undos}};
   try{
    const saved=await timelines.update({ownerId,timelineId,expectedRevision:current.revision,timeline:next});
    return {status:"undone",idempotentReplay:false,timelineId,revision:saved.revision,commandId,undoId,historyOperation,clip:restored};
   }catch(error){
    if(error?.code!=="CLOUD_TIMELINE_REVISION_CONFLICT")throw error;
    current=await timelines.get({ownerId,timelineId});
    const concurrentUndo=current?.timeline?.metadata?.creativeCorrectionUndos?.find(item=>item?.undoId===undoId);
    if(concurrentUndo&&concurrentUndo.undoFingerprint===undoFingerprint)return {status:"replayed",idempotentReplay:true,timelineId,revision:current.revision,commandId,undoId,historyOperation:(current.timeline.metadata.creativeCorrectionHistory||[]).find(item=>item?.id===undoId)||null};
    throw fail("CLOUD_TIMELINE_REVISION_CONFLICT","The timeline changed while undo was being saved. Reload and review again.",409);
   }
  }
 });
}
