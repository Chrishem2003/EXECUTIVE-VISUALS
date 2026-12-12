import { assertTransformationCapabilities, normalizeVideoTransformationRequest } from "./transformation-contract.mjs";

const fail=(message,code)=>Object.assign(new Error(message),{code});
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const TERMINAL=new Set(["SUCCEEDED","FAILED","CANCELLED","CANCELED"]);
const sleep=(ms,signal)=>new Promise((resolve,reject)=>{
 if(signal?.aborted)return reject(fail("Transformation was cancelled.","JOB_CANCELLED"));
 const timer=setTimeout(done,ms);
 function done(){signal?.removeEventListener("abort",abort);resolve();}
 function abort(){clearTimeout(timer);signal?.removeEventListener("abort",abort);reject(fail("Transformation was cancelled.","JOB_CANCELLED"));}
 signal?.addEventListener("abort",abort,{once:true});
});

/**
 * Execute one approved video transformation under the existing cloud queue lease.
 *
 * Required repository guarantees:
 * - reserveSubmission atomically enforces owner/project scope, plan approval,
 *   idempotency, active lease and aggregate approved-budget reservations.
 * - Every task mutation validates the supplied leaseContext.
 * - markSucceeded atomically records the published private asset and exact cost.
 * - markSubmissionUnknown prevents a second provider POST until reconciliation.
 *
 * prepareInput must resolve private, owner/project-scoped source and reference
 * assets. publish must ingest output into private storage; it must never expose
 * provider URLs as durable asset URLs.
 */
export function createCloudVideoTransformationExecutor({
 plans,tasks,mediaIO,visualQa,resolveActualCost,reserveCustomerCredits,releaseCustomerCredits,adapters,
 assertLease,requirePreflight=false,sleepImpl=sleep,pollIntervalMs=5000,maxPolls=120
}={}){
 const required=[
  [plans,"get"],[tasks,"reserveSubmission"],[tasks,"markSubmitting"],
  [tasks,"markSubmitted"],[tasks,"markSubmissionUnknown"],[tasks,"markSubmissionRetryable"],[tasks,"markProcessing"],
  [tasks,"markFailed"],[tasks,"markSucceeded"],[mediaIO,"prepareInput"],
  [mediaIO,"publish"],[visualQa,"inspect"]
 ];
 for(const [target,method] of required)if(typeof target?.[method]!=="function")
  throw new Error("Transformation executor is missing required "+method+" dependency.");
 if(typeof resolveActualCost!=="function"||typeof reserveCustomerCredits!=="function"||typeof releaseCustomerCredits!=="function"||
    typeof assertLease!=="function"||!adapters||typeof adapters!=="object")
  throw new Error("Transformation executor requires exact cost, customer-credit reserve/release, lease and adapter resolvers.");
 if(!Number.isInteger(pollIntervalMs)||pollIntervalMs<1000||pollIntervalMs>60000||
    !Number.isInteger(maxPolls)||maxPolls<1||maxPolls>720)
  throw new Error("Transformation polling limits are invalid.");

 const ensureLease=async(context,signal)=>{
  if(signal?.aborted)throw fail("Transformation was cancelled.","JOB_CANCELLED");
  if(await assertLease(context)!==true)throw fail("Transformation worker lease was lost.","CLOUD_WORKER_LEASE_LOST");
 };
 return async function execute({job,signal,onProgress=()=>{}}={}){
  if(!job||!UUID.test(String(job.id||""))||!UUID.test(String(job.owner_id||""))||
     !UUID.test(String(job.project_id||""))||!UUID.test(String(job.lease_token||""))||
     typeof job.lease_owner!=="string"||!job.lease_owner)
   throw fail("Transformation job is missing its authenticated scope or worker fencing lease.","TRANSFORMATION_JOB_SCOPE_INVALID");
  const lease=Object.freeze({jobId:job.id,workerId:job.lease_owner,leaseToken:job.lease_token});
  await ensureLease(lease,signal);
  let input=job.input??job.input_json;
  if(typeof input==="string"){try{input=JSON.parse(input);}catch{throw fail("Transformation job input is invalid JSON.","TRANSFORMATION_JOB_INPUT_INVALID");}}
  if(!input||typeof input!=="object"||Array.isArray(input)||!UUID.test(String(input.planId||"")))
   throw fail("Transformation job must reference a valid approved plan.","TRANSFORMATION_JOB_INPUT_INVALID");
  const plan=await plans.get(input.planId,{ownerId:job.owner_id,projectId:job.project_id});
  if(!plan||plan.id!==input.planId||plan.ownerId!==job.owner_id||plan.projectId!==job.project_id)
   throw fail("Transformation plan is not accessible to this owner and project.","TRANSFORMATION_PLAN_SCOPE_INVALID");
  const approval=plan.approval||{};
  if(!["approved","awaiting_execution","queued","running"].includes(plan.status)||!approval.approvedAt||
     approval.adapterId!==input.adapterId||!Number.isSafeInteger(approval.estimatedCostMicros)||
     !Number.isSafeInteger(approval.approvedBudgetMicros)||approval.approvedBudgetMicros<approval.estimatedCostMicros||
     !Number.isSafeInteger(approval.approvedCustomerCredits)||approval.approvedCustomerCredits<1||
     !Number.isSafeInteger(approval.customerCreditsPerUsd)||approval.customerCreditsPerUsd<1||
     typeof approval.customerCreditPolicyVersion!=="string"||!approval.customerCreditPolicyVersion.trim()||
     !/^[A-Z]{3}$/.test(String(approval.currency||"")))
   throw fail("Transformation requires a matching, approved adapter and bounded budget.","TRANSFORMATION_APPROVAL_INVALID");
  const adapter=adapters[approval.adapterId];
  if(!adapter||typeof adapter.submit!=="function"||typeof adapter.poll!=="function"||typeof adapter.download!=="function")
   throw fail("The approved transformation adapter is not registered.","VIDEO_TRANSFORM_ADAPTER_UNAVAILABLE");
  const prepared=await mediaIO.prepareInput({ownerId:job.owner_id,projectId:job.project_id,sourceAssetId:plan.sourceAssetId,referenceAssetIds:plan.referenceAssetIds||[],keyframes:plan.keyframes||[]});
  if(!prepared?.sourceAsset||prepared.sourceAsset.id!==plan.sourceAssetId||
     prepared.sourceAsset.ownerId!==job.owner_id||prepared.sourceAsset.projectId!==job.project_id||!String(prepared.sourceAsset.media_type||prepared.sourceAsset.mediaType||"").startsWith("video/"))
   throw fail("Private source-media authorization or validation failed.","VIDEO_TRANSFORM_SOURCE_INVALID");
  const normalizedRequest=normalizeVideoTransformationRequest({
   requestId:plan.id,projectId:plan.projectId,
   sourceAsset:{id:prepared.sourceAsset.id,media_type:prepared.sourceAsset.media_type||prepared.sourceAsset.mediaType,sha256:prepared.sourceAsset.sha256},
   operation:plan.operation,targetDescription:plan.targetDescription||plan.prompt,prompt:plan.prompt,
   referenceAssetIds:plan.referenceAssetIds||[],keyframes:plan.keyframes||[],durationSeconds:plan.durationSeconds,
   preserve:plan.preservation||[],consent:{rightsConfirmed:plan.rightsConfirmed===true,subjectConsentConfirmed:plan.subjectConsentConfirmed===true}
  });
  if(normalizedRequest.keyframes.length){
   const preparedFrames=prepared.keyframes;
   if(!Array.isArray(preparedFrames)||preparedFrames.length!==normalizedRequest.keyframes.length||
      preparedFrames.some((frame,index)=>frame?.assetId!==normalizedRequest.keyframes[index].assetId||
       frame.ownerId!==job.owner_id||frame.projectId!==job.project_id||
       !String(frame.mediaType||frame.media_type||"").startsWith("image/")||
       !(frame.buffer instanceof Uint8Array)))
    throw fail("Private keyframe assets failed owner/project/media-type verification.","VIDEO_TRANSFORM_KEYFRAME_SCOPE_INVALID");
  }
  const sourceDurationSeconds=Number(prepared.sourceMetadata?.durationSeconds??prepared.sourceAsset.durationSeconds);
  if(normalizedRequest.keyframes.length&&(!Number.isFinite(sourceDurationSeconds)||sourceDurationSeconds<=0||sourceDurationSeconds>3600))
   throw fail("Private source probing did not provide a valid duration for timestamped keyframes.","VIDEO_TRANSFORM_SOURCE_DURATION_UNAVAILABLE");
  const request=Object.freeze({...normalizedRequest,keyframes:Object.freeze(normalizedRequest.keyframes.map(frame=>Object.freeze({
   assetId:frame.assetId,at:Number((frame.at*sourceDurationSeconds).toFixed(3))
  })))});
  assertTransformationCapabilities(request,adapter.capabilities||{});
  const requestHash=String(plan.requestHash||"");
  if(!/^[a-f0-9]{64}$/i.test(requestHash))throw fail("Approved transformation is missing its immutable request hash.","TRANSFORMATION_REQUEST_HASH_INVALID");
  let task=await tasks.reserveSubmission({planId:plan.id,ownerId:job.owner_id,projectId:job.project_id,requestHash,
   currency:approval.currency,estimatedCostMicros:approval.estimatedCostMicros,approvedBudgetMicros:approval.approvedBudgetMicros,lease});
  if(!task?.id)throw fail("Durable transformation task reservation was not confirmed.","TRANSFORMATION_TASK_RESERVATION_FAILED");
  if(task.state==="succeeded"){
   if(!task.outputAssetId||!Number.isSafeInteger(task.actualCostMicros)||task.actualCostMicros<0||
      task.currency!==approval.currency||typeof task.costEvidenceId!=="string"||!task.costEvidenceId.trim()||
      typeof task.qaEvidenceId!=="string"||!task.qaEvidenceId.trim())
    throw fail("Completed transformation task is missing its private output, cost or QA evidence.","TRANSFORMATION_TASK_LEDGER_CORRUPT");
   return {planId:plan.id,taskId:task.id,providerTaskId:task.providerTaskId||null,
    outputAsset:{id:task.outputAssetId},actualCostMicros:task.actualCostMicros,currency:task.currency,
    costEvidenceId:task.costEvidenceId,qaEvidenceId:task.qaEvidenceId,
    provider:task.provider||adapter.provider||String(approval.adapterId).split(":")[0],
    model:task.model||adapter.model||approval.capability,costEvidenceType:adapter.costEvidenceType||"provider_task_receipt",replayed:true};
  }
  if(task.state==="failed"&&typeof task.errorCode==="string"&&task.errorCode.startsWith("VIDEO_TRANSFORM_PROVIDER_REJECTED:")&&!task.providerTaskId){
   const providerRejectionCode=task.errorCode.slice("VIDEO_TRANSFORM_PROVIDER_REJECTED:".length)||"PROVIDER_REJECTED";
   const evidence={evidenceType:"verified_no_submission",evidenceId:"provider-rejection:"+task.id,
    evidenceReference:"provider-rejection:"+task.id,providerRejectionCode};
   const released=await releaseCustomerCredits({ownerId:job.owner_id,projectId:job.project_id,jobId:job.id,
    taskId:task.id,provider:adapter.provider||String(approval.adapterId).split(":")[0],
    model:adapter.model||approval.capability,evidence,lease});
   if(!released||released.released!==true||typeof released.ledgerEntryId!=="string"||!released.ledgerEntryId.trim())
    throw fail("Verified provider rejection is recorded, but customer-credit release has no durable ledger receipt.","TRANSFORMATION_CUSTOMER_RELEASE_UNRESOLVED");
   throw fail("Provider definitively rejected the transformation before creating a task; reserved customer credits were released.","VIDEO_TRANSFORM_PROVIDER_REJECTED");
  }
  if(["failed","cancelled"].includes(task.state))throw fail("This transformation attempt is terminal; create a newly approved attempt.","TRANSFORMATION_TASK_TERMINAL");
  let providerTaskId=task.providerTaskId||null;
  let submissionMetadata=null;
  if(["submitting","submission_unknown"].includes(task.state)&&!providerTaskId)
   throw fail("Provider submission outcome is uncertain; reconcile it before another provider request.","VIDEO_GATEWAY_SUBMISSION_UNKNOWN");
  if(!providerTaskId){
   if(task.state!=="reserved")throw fail("Transformation task is not in a safe submission state.","TRANSFORMATION_TASK_STATE_CONFLICT");
   const quote=input.preflightQuote||{};
   const quoteExpiry=Date.parse(String(quote.expiresAt||""));
   const expectedModel=adapter.model||approval.capability;
   if(requirePreflight&&(quote.verified!==true||quote.adapterId!==approval.adapterId||quote.model!==expectedModel||
      !Number.isSafeInteger(quote.estimatedCostMicros)||quote.estimatedCostMicros!==approval.estimatedCostMicros||
      quote.currency!==approval.currency||quote.requestHash!==requestHash||
      typeof quote.evidenceId!=="string"||!quote.evidenceId.trim()||!Number.isFinite(quoteExpiry)||quoteExpiry<=Date.now())){
    await ensureLease(lease,signal);
    await tasks.markFailed(task.id,{code:"VIDEO_TRANSFORM_PREFLIGHT_STALE"},lease);
    throw fail("A fresh non-billable quote matching the approved model, request, estimate and currency is required before paid provider submission.","VIDEO_TRANSFORM_PREFLIGHT_STALE");
   }
   await ensureLease(lease,signal);
   let customerReservation;
   try{
    customerReservation=await reserveCustomerCredits({
     ownerId:job.owner_id,projectId:job.project_id,jobId:job.id,taskId:task.id,
     provider:adapter.provider||String(approval.adapterId).split(":")[0],
     model:adapter.model||approval.capability,
     reservedAmountMicros:approval.approvedBudgetMicros,
     reservedCredits:approval.approvedCustomerCredits,
     currency:approval.currency,
     policyVersion:approval.customerCreditPolicyVersion,
     creditsPerUsd:approval.customerCreditsPerUsd,
     idempotencyKey:"video-transformation:"+task.id,lease
    });
   }catch(error){
    if(error?.code==="BILLING_INSUFFICIENT_CREDITS"||String(error?.message||"").includes("BILLING_INSUFFICIENT_CREDITS")){
     await ensureLease(lease,signal);
     if(await tasks.markFailed(task.id,{code:"VIDEO_TRANSFORM_CUSTOMER_CREDITS_INSUFFICIENT"},lease)!==true)
      throw fail("Insufficient customer credits could not be recorded under the active lease.","CLOUD_WORKER_LEASE_LOST");
     throw fail("Insufficient customer credits: no provider submission was made.","VIDEO_TRANSFORM_CUSTOMER_CREDITS_INSUFFICIENT");
    }
    throw error;
   }
   if(!customerReservation||customerReservation.reserved!==true||
      typeof customerReservation.reservationId!=="string"||!customerReservation.reservationId.trim()||
      typeof customerReservation.ledgerEntryId!=="string"||!customerReservation.ledgerEntryId.trim()){
    throw fail("Customer-credit reservation did not return a durable idempotent ledger receipt.","TRANSFORMATION_CUSTOMER_RESERVATION_UNRESOLVED");
   }
   await ensureLease(lease,signal);
   if(await tasks.markSubmitting(task.id,lease)!==true)throw fail("Transformation reservation could not be advanced under the active lease.","CLOUD_WORKER_LEASE_LOST");
   onProgress(5);
   let submitted;
   try{
    await ensureLease(lease,signal);
    submitted=await adapter.submit({request,prepared,signal,idempotencyKey:task.id});
   }catch(error){
    await ensureLease(lease,signal);
    if(error?.code==="VIDEO_GATEWAY_SUBMISSION_UNKNOWN"||["VIDEO_GATEWAY_TIMEOUT","VIDEO_GATEWAY_UNAVAILABLE","VIDEO_GATEWAY_SERVER_ERROR","RUNWAY_SUBMISSION_UNKNOWN"].includes(error?.code)){
     if(await tasks.markSubmissionUnknown(task.id,{code:"VIDEO_GATEWAY_SUBMISSION_UNKNOWN"},lease)!==true)throw fail("Could not persist ambiguous provider submission under the active lease.","CLOUD_WORKER_LEASE_LOST");
     throw fail("Provider submission may have been accepted. The task is held for reconciliation.","VIDEO_GATEWAY_SUBMISSION_UNKNOWN");
    }
    if(error?.definitiveNoSubmission===true&&error?.retryable===true&&
       ["RUNWAY_RATE_LIMITED","RUNWAY_SERVER_ERROR"].includes(error?.code)){
     if(await tasks.markSubmissionRetryable(task.id,{code:error.code},lease)!==true)
      throw fail("Retryable provider rejection could not safely reset the transformation submission state.","CLOUD_WORKER_LEASE_LOST");
     throw error;
    }
    if(error?.definitiveNoSubmission===true){
     const providerRejectionCode=String(error?.code||"PROVIDER_REJECTED").slice(0,60);
     if(await tasks.markFailed(task.id,{code:"VIDEO_TRANSFORM_PROVIDER_REJECTED:"+providerRejectionCode},lease)!==true)
      throw fail("Definitive provider rejection could not be persisted under the active lease.","CLOUD_WORKER_LEASE_LOST");
     const evidence={evidenceType:"verified_no_submission",evidenceId:"provider-rejection:"+task.id,
      evidenceReference:"provider-rejection:"+task.id,providerRejectionCode};
     const released=await releaseCustomerCredits({ownerId:job.owner_id,projectId:job.project_id,jobId:job.id,
      taskId:task.id,provider:adapter.provider||String(approval.adapterId).split(":")[0],
      model:adapter.model||approval.capability,evidence,lease});
     if(!released||released.released!==true||typeof released.ledgerEntryId!=="string"||!released.ledgerEntryId.trim())
      throw fail("Provider rejected the request before task creation, but customer-credit release is unresolved.","TRANSFORMATION_CUSTOMER_RELEASE_UNRESOLVED");
     throw fail("Provider definitively rejected the transformation before creating a task; reserved customer credits were released.","VIDEO_TRANSFORM_PROVIDER_REJECTED");
    }
    if(await tasks.markFailed(task.id,{code:"VIDEO_TRANSFORM_PROVIDER_FAILURE_UNRECONCILED"},lease)!==true)
     throw fail("Unreconciled provider failure could not be persisted under the active lease.","CLOUD_WORKER_LEASE_LOST");
    throw fail("Provider failed without authoritative proof that no billable task was created; customer credits remain reserved for reconciliation.","VIDEO_TRANSFORM_PROVIDER_FAILURE_UNRECONCILED");
   }
   submissionMetadata={submittedAt:submitted?.metadata?.submittedAt||task.createdAt||job.created_at||job.createdAt};
   providerTaskId=String(submitted?.taskId||"");
   if(!providerTaskId){await ensureLease(lease,signal);if(await tasks.markSubmissionUnknown(task.id,{code:"VIDEO_PROVIDER_TASK_ID_MISSING"},lease)!==true)throw fail("Missing provider task ID could not be persisted under the active lease.","CLOUD_WORKER_LEASE_LOST");throw fail("Provider response omitted its task ID; reconciliation is required.","VIDEO_GATEWAY_SUBMISSION_UNKNOWN");}
   await ensureLease(lease,signal);if(await tasks.markSubmitted(task.id,{providerTaskId,provider:adapter.provider||approval.adapterId,model:adapter.model||approval.capability},lease)!==true)throw fail("Provider submission receipt could not be persisted under the active lease.","CLOUD_WORKER_LEASE_LOST");
  }
  let providerState=task.providerStatus||"PENDING",result=null;
  for(let attempt=0;attempt<maxPolls;attempt++){
   await ensureLease(lease,signal);
   result=await adapter.poll({taskId:providerTaskId,signal});
   providerState=String(result?.status||"").toUpperCase();
   if(providerState==="SUCCEEDED")break;
   if(["FAILED","CANCELLED","CANCELED"].includes(providerState)){
    await ensureLease(lease,signal);if(await tasks.markFailed(task.id,{code:"VIDEO_TRANSFORM_PROVIDER_"+providerState},lease)!==true)throw fail("Provider failure could not be persisted under the active lease.","CLOUD_WORKER_LEASE_LOST");
    throw fail("Transformation provider ended with "+providerState+".","VIDEO_TRANSFORM_PROVIDER_FAILED");
   }
   if(!["PENDING","QUEUED","RUNNING","PROCESSING","THROTTLED"].includes(providerState))
    throw fail("Transformation provider returned an unknown task state.","VIDEO_TRANSFORM_PROVIDER_STATE_INVALID");
   await ensureLease(lease,signal);if(await tasks.markProcessing(task.id,{providerStatus:providerState},lease)!==true)throw fail("Provider progress could not be persisted under the active lease.","CLOUD_WORKER_LEASE_LOST");
   onProgress(Math.min(85,10+Math.floor((attempt+1)/maxPolls*75)));
   await sleepImpl(pollIntervalMs,signal);
  }
  if(providerState!=="SUCCEEDED")throw fail("Transformation provider polling limit was reached; the task remains recoverable.","VIDEO_TRANSFORM_POLL_LIMIT");
  await ensureLease(lease,signal);
  const output=await adapter.download({taskId:providerTaskId,result,signal});
  if(!output)throw fail("Transformation provider output could not be retrieved.","VIDEO_TRANSFORM_OUTPUT_MISSING");
  const qa=await visualQa.inspect({request,source:prepared.sourceAsset,output,ownerId:job.owner_id,projectId:job.project_id});
  if(qa?.passed!==true||typeof qa.evidenceId!=="string"||!qa.evidenceId.trim())
   throw fail("Visual QA did not produce an explicit passing evidence record; output was not published.","VIDEO_TRANSFORM_VISUAL_QA_FAILED");
  const cost=await resolveActualCost({adapterId:approval.adapterId,model:adapter.model||approval.capability,
   providerTaskId,result,request,submissionMetadata});
  if(!cost||!Number.isSafeInteger(cost.actualCostMicros)||cost.actualCostMicros<0||
     cost.currency!==approval.currency||typeof cost.evidenceId!=="string"||!cost.evidenceId.trim())
   throw fail("Exact provider actual-cost evidence is unavailable; output was not published.","VIDEO_TRANSFORM_COST_UNVERIFIED");
  if(cost.actualCostMicros>approval.approvedBudgetMicros){
   await ensureLease(lease,signal);
   if(await tasks.markFailed(task.id,{code:"VIDEO_TRANSFORM_BUDGET_EXCEEDED",actualCostMicros:cost.actualCostMicros,costEvidenceId:cost.evidenceId},lease)!==true)throw fail("Budget overrun could not be persisted under the active lease.","CLOUD_WORKER_LEASE_LOST");
   throw fail("Actual provider cost exceeded the approved budget; output was not published.","VIDEO_TRANSFORM_BUDGET_EXCEEDED");
  }
  await ensureLease(lease,signal);
  const published=await mediaIO.publish({ownerId:job.owner_id,projectId:job.project_id,sourceAssetId:plan.sourceAssetId,
   idempotencyKey:task.id,output,metadata:{transformationPlanId:plan.id,taskId:task.id,requestHash,providerTaskId,qaEvidenceId:qa.evidenceId,costEvidenceId:cost.evidenceId}});
  if(!published||typeof published.id!=="string"||published.ownerId!==job.owner_id||published.projectId!==job.project_id||published.private!==true)
   throw fail("Private transformation output publication returned an invalid owner-scoped receipt.","VIDEO_TRANSFORM_PUBLICATION_INVALID");
  await ensureLease(lease,signal);
  if(await tasks.markSucceeded(task.id,{providerTaskId,outputAssetId:published.id,actualCostMicros:cost.actualCostMicros,
   currency:cost.currency,costEvidenceId:cost.evidenceId,qaEvidenceId:qa.evidenceId,requestHash},lease)!==true)throw fail("Private output was published but durable task settlement lost its worker lease; reconciliation is required.","CLOUD_WORKER_LEASE_LOST");
  onProgress(100);
  return {planId:plan.id,taskId:task.id,providerTaskId,provider:adapter.provider||String(approval.adapterId).split(":")[0],
   model:adapter.model||approval.capability,outputAsset:{id:published.id},actualCostMicros:cost.actualCostMicros,
   currency:cost.currency,costEvidenceId:cost.evidenceId,costEvidenceType:cost.evidenceType||"provider_task_receipt",
   qaEvidenceId:qa.evidenceId,replayed:false};
 };
}
