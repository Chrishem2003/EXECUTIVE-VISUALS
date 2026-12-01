import { createNeonWorkflowExecutionApplication } from "./neon-workflow-execution-application.mjs";
import { createHash, randomUUID } from "node:crypto";
import { normalizeVideoTransformationRequest, createTransformationProvenance } from "./transformation-contract.mjs";
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const HASH=/^[a-f0-9]{64}$/i;
const fail=(message,code)=>Object.assign(new Error(message),{code});

function parseSnapshot(value){
  let snapshot=value;
  if(typeof snapshot==="string"){
    try{snapshot=JSON.parse(snapshot);}
    catch{throw fail("Saved production approval is invalid JSON.","VIDEO_APPROVAL_SNAPSHOT_INVALID");}
  }
  if(!snapshot||typeof snapshot!=="object"||Array.isArray(snapshot)||
     !Array.isArray(snapshot.shots)||snapshot.shots.length<1||snapshot.shots.length>12){
    throw fail("Saved production approval must contain between 1 and 12 shots.","VIDEO_APPROVAL_SNAPSHOT_INVALID");
  }
  return snapshot;
}

function safeError(error){
  const code=String(error?.code||"NEON_STAGING_DISPATCH_FAILED").slice(0,80);
  const known=new Set([
    "VIDEO_APPROVAL_IDEMPOTENCY_CONFLICT","VIDEO_APPROVAL_PROJECT_SCOPE_INVALID",
    "VIDEO_APPROVAL_INVALID","VIDEO_APPROVAL_SNAPSHOT_INVALID",
    "VIDEO_APPROVAL_SNAPSHOT_MISMATCH","VIDEO_APPROVAL_NOT_EXECUTABLE",
    "VIDEO_CUSTOMER_CREDIT_QUOTE_INVALID","VIDEO_APPROVAL_NOT_FOUND",
    "VIDEO_APPROVAL_PERSISTENCE_FAILED","VIDEO_QUEUE_RECEIPT_INVALID",
    "VIDEO_REPOSITORY_TIMEOUT","VIDEO_TASK_RESERVATION_FAILED",
    "VIDEO_WORKFLOW_APPROVAL_INVALID","VIDEO_WORKFLOW_MODEL_UNSUPPORTED","VIDEO_WORKFLOW_INPUT_INVALID",
    "VIDEO_WORKFLOW_QUOTE_EXPIRED","VIDEO_WORKFLOW_APPROVED_AMOUNT_INVALID",
    "VIDEO_WORKFLOW_APPROVAL_RECEIPT_INVALID","VIDEO_WORKFLOW_JOB_RECEIPT_INVALID","NEON_VIDEO_TRANSFORMATION_DATABASE_ERROR",
    "NEON_VIDEO_TRANSFORMATION_INVALID_RECEIPT","VIDEO_TRANSFORMATION_PLAN_INPUT_INVALID",
    "VIDEO_TRANSFORMATION_IDEMPOTENCY_CONFLICT","VIDEO_TRANSFORMATION_SOURCE_SCOPE_INVALID",
    "VIDEO_TRANSFORMATION_REFERENCE_SCOPE_INVALID","VIDEO_TRANSFORMATION_KEYFRAME_SCOPE_INVALID",
    "VIDEO_TRANSFORMATION_KEYFRAME_INVALID","VIDEO_TRANSFORMATION_KEYFRAME_ORDER_INVALID",
    "VIDEO_TRANSFORMATION_PLAN_NOT_APPROVABLE","VIDEO_TRANSFORMATION_APPROVAL_INVALID",
    "VIDEO_TENANT_AUTHORIZATION_DENIED","TRANSFORMATION_WORKER_NOT_READY"
  ]);
  return {
    code:known.has(code)?code:"NEON_STAGING_DISPATCH_FAILED",
    message:known.has(code)?String(error?.message||"Neon staging dispatch failed.").slice(0,300):
      "Neon staging dispatch could not be confirmed. Retry using the same approval."
  };
}

/**
 * Application boundary for moving a locally approved production into the
 * isolated Neon staging ledger. It never calls a provider. The host supplies
 * authenticated identity/project authorization and a runtime whose customer
 * credit quote policy was configured server-side.
 */
export function createNeonStagingApplicationDispatch({
  db,runtime,canWriteProject,authorizeProjectWrite=null,authorizeProjectRead=null,authorizeProjectApproval=null,audit=()=>{}
}={}){
  if(typeof db?.prepare!=="function")throw new Error("Neon staging dispatch requires the application's approval database.");
  if(runtime?.backend!=="neon-postgres"||!["staging","executive-visuals-staging"].includes(runtime?.branch)||
     typeof runtime?.videoApprovals?.approvals?.register!=="function"||
     typeof runtime?.videoApprovals?.approvals?.enqueue!=="function"){
    throw new Error("Neon staging dispatch requires a ready, approval-enabled executive-visuals-staging runtime.");
  }
  if(typeof canWriteProject!=="function"&&typeof authorizeProjectWrite!=="function")throw new Error("Neon staging dispatch requires the authenticated project authorization boundary.");
  async function canActorWriteProject(ownerId,projectId){
    if(typeof authorizeProjectWrite==="function")return await authorizeProjectWrite({ownerId,projectId})===true;
    return await canWriteProject(ownerId,projectId)===true;
  }

  async function canActorReadProject(ownerId,projectId){
    if(typeof authorizeProjectRead==="function")return await authorizeProjectRead({actorId:ownerId,projectId})===true;
    return await canActorWriteProject(ownerId,projectId);
  }
  async function canActorApproveProject(ownerId,projectId){
    if(typeof authorizeProjectApproval==="function")return await authorizeProjectApproval({actorId:ownerId,projectId})===true;
    return await canActorWriteProject(ownerId,projectId);
  }
  function transformationError(error){
    const code=String(error?.code||"NEON_STAGING_TRANSFORMATION_FAILED").slice(0,100);
    const known=new Set(["VIDEO_TRANSFORM_INVALID_REQUEST","VIDEO_TRANSFORM_FIELD_UNSUPPORTED","VIDEO_TRANSFORM_SOURCE_INVALID",
      "VIDEO_TRANSFORM_OPERATION_UNSUPPORTED","VIDEO_TRANSFORM_RIGHTS_REQUIRED","VIDEO_TRANSFORM_SUBJECT_CONSENT_REQUIRED",
      "VIDEO_TRANSFORM_KEYFRAME_INVALID","VIDEO_TRANSFORM_UNSUPPORTED_CAPABILITY","VIDEO_TRANSFORM_UNSUPPORTED_PRESERVATION",
      "VIDEO_TRANSFORMATION_IDEMPOTENCY_KEY_REQUIRED","NEON_VIDEO_TRANSFORMATION_DATABASE_ERROR","NEON_VIDEO_TRANSFORMATION_INVALID_RECEIPT",
      "VIDEO_TRANSFORMATION_PLAN_INPUT_INVALID","VIDEO_TRANSFORMATION_IDEMPOTENCY_CONFLICT","VIDEO_TRANSFORMATION_SOURCE_SCOPE_INVALID",
      "VIDEO_TRANSFORMATION_REFERENCE_SCOPE_INVALID","VIDEO_TRANSFORMATION_KEYFRAME_SCOPE_INVALID",
      "VIDEO_TRANSFORMATION_KEYFRAME_INVALID","VIDEO_TRANSFORMATION_KEYFRAME_ORDER_INVALID",
      "VIDEO_TRANSFORMATION_PLAN_NOT_APPROVABLE","VIDEO_TRANSFORMATION_APPROVAL_INVALID","VIDEO_TENANT_AUTHORIZATION_DENIED","NEON_VIDEO_TRANSFORMATION_SCHEMA_NOT_READY","VIDEO_TRANSFORM_PREFLIGHT_REJECTED",
      "TRANSFORMATION_WORKER_NOT_READY","TRANSFORMATION_ADAPTER_UNAVAILABLE","VIDEO_TRANSFORMATION_PLAN_NOT_APPROVED"]);
    const status=code.includes("SCOPE")||code.includes("NOT_FOUND")?404:
      code.includes("CONFLICT")||code.includes("NOT_APPROVABLE")||code==="VIDEO_TRANSFORM_PREFLIGHT_REJECTED"||code==="VIDEO_TRANSFORMATION_PLAN_NOT_APPROVED"||code==="TRANSFORMATION_ADAPTER_UNAVAILABLE"?409:
      code==="TRANSFORMATION_WORKER_NOT_READY"||code==="NEON_VIDEO_TRANSFORMATION_SCHEMA_NOT_READY"?503:
      code.includes("DATABASE")?503:known.has(code)?422:400;
    return {status,body:{error:{code:known.has(code)?code:"NEON_STAGING_TRANSFORMATION_FAILED",
      message:known.has(code)?String(error?.message||"Transformation request failed.").slice(0,300):
       "Transformation request could not be confirmed. Verify the plan state before retrying."}}};
  }
  async function transformationRepositoryReady(){
    try{return (await runtime.videoTransformations.checkReadiness())?.ready===true;}
    catch{return false;}
  }
  async function createTransformationDraft({ownerId,body,idempotencyKey}={}){
    if(!UUID.test(String(ownerId||""))||!body||typeof body!=="object"||Array.isArray(body))
      return {status:400,body:{error:{code:"VIDEO_TRANSFORMATION_PLAN_INPUT_INVALID",message:"Authenticated account and a transformation object are required."}}};
    const allowed=new Set(["projectId","sourceAssetId","operation","targetDescription","prompt","durationSeconds",
      "referenceAssetIds","keyframes","preservation","rightsConfirmed","subjectConsentConfirmed"]);
    if(Object.keys(body).some(key=>!allowed.has(key)))
      return {status:400,body:{error:{code:"VIDEO_TRANSFORM_FIELD_UNSUPPORTED",message:"Transformation contains unsupported fields."}}};
    const projectId=String(body.projectId||"");
    if(!UUID.test(projectId))return {status:400,body:{error:{code:"VIDEO_TRANSFORMATION_PLAN_INPUT_INVALID",message:"A valid project ID is required."}}};
    let allowedWrite=false;try{allowedWrite=await canActorWriteProject(ownerId,projectId);}catch{}
    if(!allowedWrite)return {status:404,body:{error:{code:"PROJECT_NOT_FOUND",message:"Project not found or editor access required."}}};
    if(typeof idempotencyKey!=="string"||idempotencyKey.trim().length<8||idempotencyKey.trim().length>180)
      return {status:400,body:{error:{code:"VIDEO_TRANSFORMATION_IDEMPOTENCY_KEY_REQUIRED",message:"Provide an idempotency key of 8 to 180 characters."}}};
    if(!await transformationRepositoryReady())return {status:503,body:{error:{code:"NEON_VIDEO_TRANSFORMATION_SCHEMA_NOT_READY",message:"The Neon transformation schema and required RPCs have not passed staging readiness."}}};
    try{
      const prompt=String(body.prompt||"");
      const normalized=normalizeVideoTransformationRequest({
        requestId:createHash("sha256").update(idempotencyKey.trim()).digest("hex"),
        projectId,sourceAsset:{id:body.sourceAssetId,media_type:"video/unknown"},
        operation:body.operation,targetDescription:body.targetDescription||prompt.slice(0,500),prompt,
        referenceAssetIds:body.referenceAssetIds||[],keyframes:body.keyframes||[],
        durationSeconds:body.durationSeconds,preserve:body.preservation,
        consent:{rightsConfirmed:body.rightsConfirmed===true,subjectConsentConfirmed:body.subjectConsentConfirmed===true}
      });
      const provenance=createTransformationProvenance(normalized,{provider:"unselected",model:"unselected"});
      const receipt=await runtime.videoTransformations.createPlan({
        id:randomUUID(),ownerId,projectId,sourceAssetId:normalized.sourceAsset.id,operation:normalized.operation,
        prompt:normalized.prompt,durationSeconds:normalized.durationSeconds,referenceAssetIds:normalized.referenceAssetIds,
        keyframes:normalized.keyframes,preservation:normalized.preserve,rightsConfirmed:true,
        subjectConsentConfirmed:normalized.consent.subjectConsentConfirmed,requestHash:provenance.requestHash,idempotencyKey:idempotencyKey.trim()
      });
      const plan=await runtime.videoTransformations.get(receipt.planId,{ownerId,projectId});
      if(!plan)throw fail("Created Neon transformation plan could not be read back under the same tenant scope.","NEON_VIDEO_TRANSFORMATION_INVALID_RECEIPT");
      audit(ownerId,"video_transformation.draft_created","video_transformation",plan.id,{requestHash:plan.requestHash,keyframeCount:plan.keyframes?.length||0},projectId);
      return {status:receipt.replayed?200:201,body:{plan,idempotentReplay:receipt.replayed}};
    }catch(error){return transformationError(error);}
  }
  async function listTransformations({ownerId,projectId}={}){
    if(!UUID.test(String(ownerId||""))||!UUID.test(String(projectId||"")))
      return {status:400,body:{error:{code:"VIDEO_TRANSFORMATION_PLAN_INPUT_INVALID",message:"A valid authenticated account and project are required."}}};
    let allowed=false;try{allowed=await canActorReadProject(ownerId,projectId);}catch{}
    if(!allowed)return {status:404,body:{error:{code:"PROJECT_NOT_FOUND",message:"Project not found."}}};
    if(!await transformationRepositoryReady())return {status:503,body:{error:{code:"NEON_VIDEO_TRANSFORMATION_SCHEMA_NOT_READY",message:"The Neon transformation schema and required RPCs have not passed staging readiness."}}};
    try{return {status:200,body:{plans:await runtime.videoTransformations.list({ownerId,projectId})}};}
    catch(error){return transformationError(error);}
  }
  async function getTransformation({ownerId,projectId,planId}={}){
    if(!UUID.test(String(ownerId||""))||!UUID.test(String(projectId||""))||!UUID.test(String(planId||"")))
      return {status:400,body:{error:{code:"VIDEO_TRANSFORMATION_PLAN_INPUT_INVALID",message:"Valid account, project and plan IDs are required."}}};
    let allowed=false;try{allowed=await canActorReadProject(ownerId,projectId);}catch{}
    if(!allowed)return {status:404,body:{error:{code:"PROJECT_NOT_FOUND",message:"Project not found."}}};
    if(!await transformationRepositoryReady())return {status:503,body:{error:{code:"NEON_VIDEO_TRANSFORMATION_SCHEMA_NOT_READY",message:"The Neon transformation schema and required RPCs have not passed staging readiness."}}};
    try{
      const plan=await runtime.videoTransformations.get(planId,{ownerId,projectId});
      return plan?{status:200,body:{plan}}:{status:404,body:{error:{code:"VIDEO_TRANSFORMATION_NOT_FOUND",message:"Transformation plan not found."}}};
    }catch(error){return transformationError(error);}
  }
  async function approveTransformation({ownerId,projectId,planId,body}={}){
    if(!UUID.test(String(ownerId||""))||!UUID.test(String(projectId||""))||!UUID.test(String(planId||""))||!body||typeof body!=="object"||Array.isArray(body))
      return {status:400,body:{error:{code:"VIDEO_TRANSFORMATION_APPROVAL_INVALID",message:"Valid account, project, plan and approval details are required."}}};
    const allowed=new Set(["estimatedCostMicros","approvedBudgetMicros","currency","adapterId","capability"]);
    if(Object.keys(body).some(key=>!allowed.has(key)))
      return {status:400,body:{error:{code:"VIDEO_TRANSFORMATION_APPROVAL_INVALID",message:"Approval contains unsupported fields."}}};
    let allowedApproval=false;try{allowedApproval=await canActorApproveProject(ownerId,projectId);}catch{}
    if(!allowedApproval)return {status:404,body:{error:{code:"PROJECT_NOT_FOUND",message:"Project not found or approval permission required."}}};
    if(!await transformationRepositoryReady())return {status:503,body:{error:{code:"NEON_VIDEO_TRANSFORMATION_SCHEMA_NOT_READY",message:"The Neon transformation schema and required RPCs have not passed staging readiness."}}};
    try{
      const plan=await runtime.videoTransformations.get(planId,{ownerId,projectId});
      if(!plan)return {status:404,body:{error:{code:"VIDEO_TRANSFORMATION_NOT_FOUND",message:"Transformation plan not found."}}};
      const approved=await runtime.videoTransformations.approvePlan({planId,ownerId,...body});
      audit(ownerId,"video_transformation.approved","video_transformation",planId,{approvalId:approved.approval.id,
        estimatedCostMicros:approved.approval.estimatedCostMicros,approvedBudgetMicros:approved.approval.approvedBudgetMicros},projectId);
      return {status:200,body:{plan:approved}};
    }catch(error){return transformationError(error);}
  }
  async function submitTransformation({ownerId,projectId,planId}={}){
    if(!UUID.test(String(ownerId||""))||!UUID.test(String(projectId||""))||!UUID.test(String(planId||"")))
      return {status:400,body:{error:{code:"VIDEO_TRANSFORMATION_PLAN_INPUT_INVALID",message:"Valid account, project and plan IDs are required."}}};
    let allowed=false;try{allowed=await canActorWriteProject(ownerId,projectId);}catch{}
    if(!allowed)return {status:404,body:{error:{code:"PROJECT_NOT_FOUND",message:"Project not found or editor access required."}}};
    try{
      const receipt=await runtime.submitApprovedTransformation({planId,ownerId,projectId});
      audit(ownerId,"video_transformation.queued","video_transformation",planId,{jobId:receipt.jobId,replayed:receipt.replayed===true},projectId);
      return {status:receipt.replayed?200:202,body:{job:receipt,providerRequestsSubmitted:false,queuedForWorker:true}};
    }catch(error){return transformationError(error);}
  }

  async function submit({approvalId,ownerId}={}){
    if(!UUID.test(String(approvalId||""))||!UUID.test(String(ownerId||""))){
      return {status:400,body:{error:{code:"VIDEO_APPROVAL_ID_INVALID",message:"A valid approval and authenticated account are required."}}};
    }
    const local=db.prepare("SELECT * FROM video_generation_approvals WHERE id=? AND owner_id=?").get(approvalId,ownerId);
    if(!local)return {status:404,body:{error:{code:"VIDEO_APPROVAL_NOT_FOUND",message:"Production approval not found."}}};
    if(!local.project_id)return {status:422,body:{error:{code:"VIDEO_APPROVAL_PROJECT_REQUIRED",message:"Neon staging generation requires an approved production attached to a project."}}};
    let allowed=false;
    try{allowed=await canActorWriteProject(ownerId,local.project_id);}catch{}
    if(!allowed)return {status:404,body:{error:{code:"PROJECT_NOT_FOUND",message:"Project not found or editor access required."}}};
    const replay=local.status==="consumed";
    if(!replay&&local.status!=="approved_pending_submission"){
      return {status:409,body:{error:{code:"VIDEO_APPROVAL_NOT_EXECUTABLE",message:"Only a pending, budget-approved production can be submitted."}}};
    }
    if(typeof local.idempotency_key!=="string"||local.idempotency_key.length<8||local.idempotency_key.length>200||
       !HASH.test(String(local.request_hash||""))||
       !/^[A-Z]{3}$/.test(String(local.currency||""))||
       !Number.isSafeInteger(Number(local.quoted_amount_micros))||
       !Number.isSafeInteger(Number(local.budget_ceiling_micros))){
      return {status:409,body:{error:{code:"VIDEO_APPROVAL_SNAPSHOT_INVALID",message:"The saved approval is missing its verified price or durable idempotency fields."}}};
    }
    let snapshot;
    try{
      snapshot=parseSnapshot(local.snapshot_json);
      const total=snapshot.shots.reduce((sum,shot)=>sum+Number(shot?.estimatedCostMicros||0),0);
      if(snapshot.shots.some(shot=>!shot||typeof shot.provider!=="string"||typeof shot.model!=="string"||
         !Number.isSafeInteger(shot.estimatedCostMicros)||shot.estimatedCostMicros<1)||
         total!==Number(local.quoted_amount_micros)){
        throw fail("Saved shot prices do not match the approved production quote.","VIDEO_APPROVAL_SNAPSHOT_MISMATCH");
      }
    }catch(error){return {status:409,body:{error:safeError(error)}};}
    try{
      const cloud=await runtime.videoApprovals.approvals.register({
        id:local.id,ownerId,projectId:local.project_id,idempotencyKey:local.idempotency_key,
        requestHash:local.request_hash,snapshotJson:snapshot,currency:local.currency,
        quotedAmountMicros:Number(local.quoted_amount_micros),
        budgetCeilingMicros:Number(local.budget_ceiling_micros)
      });
      if(!cloud||cloud.id!==local.id||cloud.ownerId!==ownerId||cloud.projectId!==local.project_id||
         cloud.requestHash!==local.request_hash||cloud.currency!==local.currency||
         cloud.quotedAmountMicros!==Number(local.quoted_amount_micros)||
         cloud.budgetCeilingMicros!==Number(local.budget_ceiling_micros)||
         !["approved_pending_submission","processing"].includes(cloud.status)){
        throw fail("Neon approval receipt does not match the immutable application approval.","VIDEO_APPROVAL_SNAPSHOT_MISMATCH");
      }
      const jobs=await runtime.videoApprovals.approvals.enqueue(local.id,ownerId);
      if(!Array.isArray(jobs)||jobs.length!==snapshot.shots.length||
         jobs.some((job,index)=>!job||job.shotIndex!==index||!UUID.test(String(job.jobId||"")))){
        throw fail("Neon did not confirm every approved shot in the durable queue.","VIDEO_QUEUE_RECEIPT_INVALID");
      }
      const changed=db.prepare("UPDATE video_generation_approvals SET status='consumed',updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id=? AND owner_id=? AND status='approved_pending_submission'").run(local.id,ownerId);
      if(changed.changes===1){
        await audit(ownerId,"video_generation.neon_staging_jobs_enqueued","video_generation_approval",local.id,
          {jobCount:jobs.length,jobIds:jobs.map(job=>job.jobId),requestHash:local.request_hash},local.project_id);
      }
      return {status:replay?200:202,body:{
        approval:{id:local.id,status:"processing",requestHash:local.request_hash,shotCount:snapshot.shots.length},
        jobs,idempotentReplay:replay||changed.changes===0,providerRequestsSubmitted:false,
        queuedForWorker:true,providerCallMadeByApi:false,
        backend:"neon-postgres",message:"Approved shots are durably queued in isolated Neon staging. Provider execution remains controlled by the separately gated staging worker."
      }};
    }catch(error){
      const detail=safeError(error);
      const status=detail.code==="VIDEO_APPROVAL_IDEMPOTENCY_CONFLICT"||detail.code==="VIDEO_APPROVAL_SNAPSHOT_MISMATCH"?409:
        detail.code==="VIDEO_REPOSITORY_TIMEOUT"?503:502;
      return {status,body:{error:detail,providerRequestsSubmitted:false,backend:"neon-postgres"}};
    }
  }

  async function cancelJob({jobId,ownerId}={}){
    if(!UUID.test(String(jobId||""))||!UUID.test(String(ownerId||""))){
      return {status:400,body:{error:{code:"VIDEO_JOB_ID_INVALID",message:"A valid job and authenticated account are required."}}};
    }
    if(typeof runtime?.queue?.getOwnedJob!=="function"||typeof runtime?.queue?.cancelQueuedVideoJob!=="function"){
      return {status:503,body:{error:{code:"VIDEO_JOB_CANCELLATION_UNAVAILABLE",message:"Safe queued cancellation is not available in this Neon runtime."}}};
    }
    let job;
    try{job=await runtime.queue.getOwnedJob(jobId,ownerId);}
    catch{return {status:503,body:{error:{code:"VIDEO_JOB_LOOKUP_FAILED",message:"The owned job could not be verified. No cancellation was attempted."}}};}
    if(!job)return {status:404,body:{error:{code:"VIDEO_JOB_NOT_FOUND",message:"Video job not found."}}};
    if(job.jobType!=="video.generate"||!job.projectId){
      return {status:409,body:{error:{code:"VIDEO_JOB_NOT_CANCELLABLE",message:"Only project-scoped video generation jobs can be cancelled here."}}};
    }
    let allowed=false;
    try{allowed=await canActorWriteProject(ownerId,job.projectId);}catch{}
    if(!allowed)return {status:404,body:{error:{code:"PROJECT_NOT_FOUND",message:"Project not found or editor access required."}}};
    let receipt;
    try{receipt=await runtime.queue.cancelQueuedVideoJob(jobId,ownerId);}
    catch{return {status:503,body:{error:{code:"VIDEO_JOB_CANCELLATION_UNCONFIRMED",message:"Cancellation could not be confirmed. Refresh the job before retrying."}}};}
    if(!receipt.cancelled){
      const conflicts=new Set(["provider_submission_possible","submission_record_exists","financial_reservation_not_active","terminal_job"]);
      const status=receipt.reason==="not_found"?404:409;
      const messages={
        provider_submission_possible:"This job is no longer queued. Provider submission or execution may have started, so no refund or cancellation is being claimed.",
        submission_record_exists:"A provider submission record exists. The job is held for provider reconciliation; credits will not be released automatically.",
        financial_reservation_not_active:"The financial reservation is not in an active state. No cancellation or refund was applied.",
        terminal_job:"This job is already terminal and cannot be cancelled again."
      };
      return {status,body:{error:{code:conflicts.has(receipt.reason)?"VIDEO_JOB_CANCELLATION_CONFLICT":"VIDEO_JOB_NOT_FOUND",message:messages[receipt.reason]||"The job could not be safely cancelled."},job:{id:jobId,status:receipt.status||job.status}}};
    }
    if(!receipt.replayed){
      audit(ownerId,"video_generation.neon_job_cancelled_before_submission","video_generation_job",jobId,
        {creditAdjustment:receipt.creditAdjustment,balance:receipt.balance,evidenceType:"verified_no_submission"},job.projectId);
    }
    return {status:200,body:{
      job:{id:jobId,status:"cancelled"},
      cancellation:{creditAdjustment:receipt.creditAdjustment,balance:receipt.balance,replayed:receipt.replayed},
      providerCancellation:"not_required_no_submission"
    }};
  }

  async function submitWorkflowNode(input={}){
    const {quoteId,ownerId,projectId}=input;
    if(!UUID.test(String(quoteId||""))||!UUID.test(String(ownerId||""))||!UUID.test(String(projectId||""))){
      return {status:400,body:{error:{code:"VIDEO_WORKFLOW_APPROVAL_INVALID",message:"A valid quote, authenticated account and project are required."},providerRequestsSubmitted:false}};
    }
    let allowed=false;
    try{allowed=await canWriteProject(ownerId,projectId)===true;}catch{}
    if(!allowed)return {status:404,body:{error:{code:"PROJECT_NOT_FOUND",message:"Project not found or editor access required."},providerRequestsSubmitted:false}};
    if(typeof runtime?.videoApprovals?.approvals?.enqueueWorkflowNode!=="function"){
      return {status:503,body:{error:{code:"VIDEO_WORKFLOW_DISPATCH_UNAVAILABLE",message:"The Neon workflow-node adapter is not configured."},providerRequestsSubmitted:false}};
    }
    let queueState="not-queued";
    try{
      const receipt=await runtime.videoApprovals.approvals.enqueueWorkflowNode(input);
      queueState="queued";
      if(!receipt||receipt.backend!=="neon-postgres"||receipt.approvalId!==quoteId||!UUID.test(String(receipt.jobId||""))){
        throw fail("Neon workflow dispatch returned an invalid durable job receipt.","VIDEO_WORKFLOW_JOB_RECEIPT_INVALID");
      }
      audit(ownerId,"workflow.video_generation.neon_job_enqueued","workflow_video_quote",quoteId,
        {projectId,jobId:receipt.jobId,requestHash:input.requestHash,providerRequestsSubmitted:false},projectId);
      return {status:receipt.idempotentReplay?200:202,body:{
        job:{id:receipt.jobId,status:receipt.status},approval:{id:quoteId,approvedMaxAmount:input.approvedMaxAmount,currency:"USD"},
        backend:"neon-postgres",idempotentReplay:receipt.idempotentReplay,queuedForWorker:true,providerCallMadeByApi:false,providerRequestsSubmitted:false
      }};
    }catch(error){
      const detail=safeError(error);
      const status=detail.code==="VIDEO_WORKFLOW_APPROVAL_INVALID"?400:
        detail.code==="VIDEO_APPROVAL_IDEMPOTENCY_CONFLICT"?409:
        detail.code==="VIDEO_WORKFLOW_APPROVED_AMOUNT_INVALID"||detail.code==="VIDEO_WORKFLOW_MODEL_UNSUPPORTED"||
        detail.code==="VIDEO_WORKFLOW_INPUT_INVALID"||detail.code==="VIDEO_WORKFLOW_QUOTE_EXPIRED"?422:
        detail.code==="VIDEO_REPOSITORY_TIMEOUT"?503:502;
      return {status,body:{error:detail,backend:"neon-postgres",queueState,providerCallMadeByApi:false}};
    }
  }

  const workflowExecutions=runtime.workflowExecutions
    ?createNeonWorkflowExecutionApplication({
      repository:runtime.workflowExecutions,
      authorizeProjectWrite:({actorId,projectId})=>canActorWriteProject(actorId,projectId),
      authorizeProjectRead:authorizeProjectRead||(({actorId,projectId})=>canActorWriteProject(actorId,projectId)),
      authorizeProjectApproval:authorizeProjectApproval||(({actorId,projectId})=>canActorWriteProject(actorId,projectId)),
      audit,
      isDispatchReady:async()=> (await runtime.checkReadiness())?.workflowExecution?.dispatchReady===true
    })
    :null;

  return Object.freeze({submit,submitWorkflowNode,cancelJob,workflowExecutions,createTransformationDraft,listTransformations,getTransformation,approveTransformation,submitTransformation});
}
