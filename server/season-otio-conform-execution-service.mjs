import { createHash } from "node:crypto";
import { buildSeasonEditAssembly } from "../src/core/season-edit-assembly.ts";
import { buildSeasonOpenTimelineIO } from "../src/core/season-open-timeline-io.ts";
import { reconcileSeasonOpenTimelineIO } from "../src/core/season-open-timeline-reconciliation.ts";
import { buildSeasonOtioConformPlan } from "../src/core/season-otio-conform-plan.ts";
import { applyApprovedSeasonOtioConformInMemory } from "../src/core/season-otio-conform-apply.ts";

const fail=(message,code)=>Object.assign(new Error(message),{code});
const text=(value,label,max=256)=>{
 if(typeof value!=="string"||!value.trim()||value.length>max)throw new TypeError(label+" must be a non-empty string of at most "+max+" characters.");
 return value.trim();
};
const stableJson=value=>{
 if(value===null||typeof value!=="object"){
  const encoded=JSON.stringify(value);
  if(typeof encoded!=="string")throw new TypeError("The conform plan must contain only JSON values.");
  return encoded;
 }
 if(Array.isArray(value))return "["+value.map(stableJson).join(",")+"]";
 return "{"+Object.keys(value).sort().map(key=>JSON.stringify(key)+":"+stableJson(value[key])).join(",")+"}";
};
const fingerprint=plan=>createHash("sha256").update(stableJson(plan),"utf8").digest("hex");

/**
 * Server-only orchestration for an explicitly approved season conform.
 * The authoritative source loader and project authorization are injected by
 * the trusted server composition; imported OTIO is treated as untrusted input.
 */
export function createSeasonOtioConformExecutionService({
 approvalStore,revisionStore,loadAuthoritativeSeason,authorizeProject,now=()=>new Date()
}={}){
 if(!approvalStore||typeof approvalStore.get!=="function")throw new TypeError("A durable season conform approval store is required.");
 if(!revisionStore||typeof revisionStore.persistApprovedConform!=="function")throw new TypeError("A durable season conform revision store is required.");
 if(typeof loadAuthoritativeSeason!=="function"||typeof authorizeProject!=="function")throw new TypeError("Trusted season loading and project authorization callbacks are required.");
 if(typeof now!=="function")throw new TypeError("A clock function is required.");

 return Object.freeze({
  async apply({actorId,projectId,seriesId,seasonId,approvalId,importedTimeline,expectedParentRevisionId=null,idempotencyKey}={}){
   const actor=text(actorId,"actorId"),project=text(projectId,"projectId"),seriesIdValue=text(seriesId,"seriesId"),season=text(seasonId,"seasonId");
   const approvalKey=text(approvalId,"approvalId"),key=text(idempotencyKey,"idempotencyKey",128);
   if(!importedTimeline||typeof importedTimeline!=="object"||Array.isArray(importedTimeline)){
    throw new TypeError("An imported OpenTimelineIO document is required.");
   }
   const authorized=await authorizeProject({actorId:actor,projectId:project,seriesId:seriesIdValue,seasonId:season});
   if(authorized!==true)throw fail("The actor cannot edit this project's season.","OTIO_PROJECT_FORBIDDEN");

   const approval=await approvalStore.get({actorId:actor,projectId:project,approvalId:approvalKey});
   if(!approval)throw fail("The conform approval is not visible in this project.","OTIO_APPROVAL_NOT_FOUND");
   if(approval.approvedBy!==actor)throw fail("Only the original approver may apply this conform.","OTIO_APPROVAL_ACTOR_MISMATCH");
   if(approval.status!=="approved"&&approval.status!=="consumed"){
    throw fail("The conform approval is revoked or otherwise unavailable.","OTIO_APPROVAL_NOT_CONSUMABLE");
   }
   if(approval.seriesId!==seriesIdValue||approval.seasonId!==season){
    throw fail("The approval belongs to a different series or season.","OTIO_APPROVAL_SCOPE_MISMATCH");
   }

   const authoritative=await loadAuthoritativeSeason({actorId:actor,projectId:project,seriesId:seriesIdValue,seasonId:season});
   if(!authoritative||authoritative.projectId!==project||authoritative.series?.id!==seriesIdValue
     ||!Array.isArray(authoritative.series.seasons)||!authoritative.series.seasons.some(item=>item.id===season)){
    throw fail("The authoritative series or season could not be loaded for this project.","OTIO_AUTHORITATIVE_SEASON_NOT_FOUND");
   }
   const assembly=buildSeasonEditAssembly(authoritative.series,season,project,now);
   if(assembly.sourceRevisionToken!==approval.sourceRevisionToken){
    throw fail("The approved source revision is stale. Rebuild the season plan and obtain fresh approval.","OTIO_APPROVAL_STALE");
   }

   const report=reconcileSeasonOpenTimelineIO(assembly,importedTimeline);
   if(report.sourceRevisionMatches!==true){
    throw fail("The imported OTIO timeline does not match the approved source revision.","OTIO_SOURCE_REVISION_MISMATCH");
   }
   const plan=buildSeasonOtioConformPlan(report);
   if(!plan.eligibleForApproval||plan.blockers.length){
    throw fail("The current OTIO conform plan is blocked and cannot be applied.","OTIO_CONFORM_PLAN_BLOCKED");
   }
   const currentFingerprint=fingerprint(plan);
   if(currentFingerprint!==approval.planFingerprint){
    throw fail("The conform plan changed after approval. Obtain a new approval before applying.","OTIO_APPROVAL_PLAN_MISMATCH");
   }
   const actionIds=plan.actions.map(action=>action.id);
   if(!Array.isArray(approval.approvedActionIds)||approval.approvedActionIds.length!==actionIds.length
     ||approval.approvedActionIds.some((id,index)=>id!==actionIds[index])){
    throw fail("The approval does not authorize the exact current action set.","OTIO_APPROVED_ACTION_SET_MISMATCH");
   }

   const applied=applyApprovedSeasonOtioConformInMemory(assembly,importedTimeline,plan,{
    approvalId:approval.id,approvedBy:approval.approvedBy,approvedAt:approval.createdAt,
    sourceRevisionToken:approval.sourceRevisionToken,approvedActionIds:approval.approvedActionIds
   });
   const persisted=await revisionStore.persistApprovedConform({
    actorId:actor,projectId:project,approvalId:approval.id,
    sourceRevisionToken:assembly.sourceRevisionToken,planFingerprint:currentFingerprint,
    timeline:applied.timeline,expectedParentRevisionId,idempotencyKey:key
   });
   return Object.freeze({
    revision:persisted.revision,duplicate:persisted.duplicate,
    appliedActionIds:applied.appliedActionIds,sourceRevisionToken:assembly.sourceRevisionToken,
    planFingerprint:currentFingerprint,sourceMutated:false,persisted:true,
    mediaImported:false,providerSubmitted:false,creditsReserved:false,publicationApproved:false
   });
  }
 });
}
