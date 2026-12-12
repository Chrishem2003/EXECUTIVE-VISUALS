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
 plans,tasks,mediaIO,visualQa,resolveActualCost,recordTerminalCost=null,adapters,
 assertLease,reserveCustomerCredits=null,requirePreflight=false,sleepImpl=sleep,pollIntervalMs=5000,maxPolls=120
}={}){
 const required=[
  [plans,"get"],[tasks,"reserveSubmission"],[tasks,"beginSubmission"],[tasks,"recordProviderReceipt"],[tasks,"markSubmissionReceiptUnknown"],[tasks,"markSubmissionReceiptRejected"],[tasks,"markSubmitting"],
  [tasks,"markSubmitted"],[tasks,"markSubmissionUnknown"],[tasks,"markProcessing"],
  [tasks,"markFailed"],[tasks,"markSucceeded"],[mediaIO,"prepareInput"],
  [mediaIO,"publish"],[visualQa,"inspect"]
 ];
 for(const [target,method] of required)if(typeof target?.[method]!=="function")
  throw new Error("Transformation executor is missing required "+method+" dependency.");
 if(typeof resolveActualCost!=="function"||typeof assertLease!=="function"||!adapters||typeof adapters!=="object"||
    requirePreflight&&(typeof reserveCustomerCredits!=="function"||typeof recordTerminalCost!=="function"))
  throw new Error("Transformation executor requires exact cost, lease, adapter and customer-credit reservation contracts.");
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
    costEvidenceId:task.costEvidenceId,qaEvidenceId:task.qaEvidenceId,provider:task.provider,model:task.model,replayed:true};
  }
  if(["failed","cancelled"].includes(task.state))throw fail("This transformation attempt is terminal; create a newly approved attempt.","TRANSFORMATION_TASK_TERMINAL");
  const customerCreditQuote=input.customerCreditQuote||{};
  if(requirePreflight&&(!Number.isSafeInteger(customerCreditQuote.credits)||customerCreditQuote.credits<1||
     !Number.isSafeInteger(customerCreditQuote.creditsPerUsd)||customerCreditQuote.creditsPerUsd<1||
     typeof customerCreditQuote.policyVersion!=="string"||!customerCreditQuote.policyVersion.trim()))
   throw fail("A server-calculated customer-credit reservation quote is required before transformation execution.","VIDEO_CUSTOMER_CREDIT_QUOTE_INVALID");
  if(requirePreflight){
   await ensureLease(lease,signal);
   await reserveCustomerCredits({job,plan,task,adapter,approval,customerCreditQuote,lease});
   await ensureLease(lease,signal);
  }
  let providerTaskId=task.providerTaskId||null;
  const recordAndFail=async({providerResult,cost,code,message}={})=>{
   if(requirePreflight){
    await ensureLease(lease,signal);
    await recordTerminalCost({
     taskId:task.id,providerTaskId,provider:adapter.provider||approval.adapterId,model:adapter.model||approval.capability,
     providerStatus:String(providerResult?.status||"").toLowerCase(),actualCostMicros:cost.actualCostMicros,currency:cost.currency,
     evidenceReference:cost.evidenceReference||cost.evidenceId,evidenceId:cost.evidenceId
    });
   }
   await ensureLease(lease,signal);
   if(await tasks.markFailed(task.id,{code,providerStatus:String(providerResult?.status||"").toUpperCase(),
    actualCostMicros:cost.actualCostMicros,currency:cost.currency,costEvidenceId:cost.evidenceId},lease)!==true)
    throw fail("Terminal provider cost was recorded but task failure could not be persisted under the active lease.","CLOUD_WORKER_LEASE_LOST");
   throw fail(message,code);
  };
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
   await ensureLease(lease,signal);if(await tasks.markSubmitting(task.id,lease)!==true)throw fail("Transformation reservation could not be advanced under the active lease.","CLOUD_WORKER_LEASE_LOST");
   const submission=await tasks.beginSubmission(task.id,{provider:adapter.provider||approval.adapterId.split(":")[0],
    model:adapter.model||approval.capability,idempotencyKey:task.id,lease});
   if(!submission||submission.state!=="dispatching"||submission.replayed===true)
    throw fail("A prior provider submission intent exists; never resubmit without reconciling its provider task receipt.","VIDEO_GATEWAY_SUBMISSION_UNKNOWN");
   onProgress(5);
   let submitted;
   try{
    await ensureLease(lease,signal);
    submitted=await adapter.submit({request,prepared,signal,idempotencyKey:task.id,usageTag:submission.usageTag});
   }catch(error){
    await ensureLease(lease,signal);
    if(error?.code==="VIDEO_GATEWAY_SUBMISSION_UNKNOWN"||["VIDEO_GATEWAY_TIMEOUT","VIDEO_GATEWAY_UNAVAILABLE","VIDEO_GATEWAY_SERVER_ERROR","RUNWAY_SUBMISSION_UNKNOWN","RUNWAY_SERVER_ERROR"].includes(error?.code)){
     if(await tasks.markSubmissionReceiptUnknown(task.id,{provider:adapter.provider||approval.adapterId.split(":")[0],lease})!==true)
      throw fail("Could not persist ambiguous provider submission receipt under the active lease.","CLOUD_WORKER_LEASE_LOST");
     if(await tasks.markSubmissionUnknown(task.id,{code:"VIDEO_GATEWAY_SUBMISSION_UNKNOWN"},lease)!==true)throw fail("Could not persist ambiguous provider submission under the active lease.","CLOUD_WORKER_LEASE_LOST");
     throw fail("Provider submission may have been accepted. The task is held for reconciliation.","VIDEO_GATEWAY_SUBMISSION_UNKNOWN");
    }
    if(await tasks.markSubmissionReceiptRejected(task.id,{provider:adapter.provider||approval.adapterId.split(":")[0],lease})!==true)
     throw fail("Definitive provider rejection could not be recorded against its submission identity.","CLOUD_WORKER_LEASE_LOST");
    if(await tasks.markFailed(task.id,{code:String(error?.code||"VIDEO_TRANSFORM_PROVIDER_REJECTED").slice(0,80)},lease)!==true)throw fail("Provider rejection could not be persisted under the active lease.","CLOUD_WORKER_LEASE_LOST");
    throw error;
   }
   providerTaskId=String(submitted?.taskId||"");
   if(!providerTaskId){
    await ensureLease(lease,signal);
    if(await tasks.markSubmissionReceiptUnknown(task.id,{provider:adapter.provider||approval.adapterId.split(":")[0],lease})!==true)
     throw fail("Missing provider task ID could not be recorded as ambiguous.","CLOUD_WORKER_LEASE_LOST");
    if(await tasks.markSubmissionUnknown(task.id,{code:"VIDEO_PROVIDER_TASK_ID_MISSING"},lease)!==true)throw fail("Missing provider task ID could not be persisted under the active lease.","CLOUD_WORKER_LEASE_LOST");
    throw fail("Provider response omitted its task ID; reconciliation is required.","VIDEO_GATEWAY_SUBMISSION_UNKNOWN");
   }
   await ensureLease(lease,signal);
   let durableReceipt;
   try{
    durableReceipt=await tasks.recordProviderReceipt(task.id,{provider:adapter.provider||approval.adapterId.split(":")[0],providerTaskId,lease});
   }catch{
    try{await tasks.markSubmissionReceiptUnknown(task.id,{provider:adapter.provider||approval.adapterId.split(":")[0],lease});}catch{}
    try{await tasks.markSubmissionUnknown(task.id,{code:"VIDEO_PROVIDER_RECEIPT_PERSISTENCE_UNKNOWN"},lease);}catch{}
    throw fail("Provider accepted a task but its immutable receipt could not be persisted; reconciliation is required.","VIDEO_GATEWAY_SUBMISSION_UNKNOWN");
   }
   if(!durableReceipt||durableReceipt.conflict===true||durableReceipt.usageTag!==submission.usageTag){
    try{await tasks.markSubmissionUnknown(task.id,{code:"VIDEO_PROVIDER_RECEIPT_CONFLICT"},lease);}catch{}
    throw fail("Provider task ID did not match its immutable usage-tag submission identity; the conflict is quarantined for review.","VIDEO_GATEWAY_SUBMISSION_UNKNOWN");
   }
   if(await tasks.markSubmitted(task.id,{providerTaskId,provider:adapter.provider||approval.adapterId,model:adapter.model||approval.capability},lease)!==true)throw fail("Provider submission receipt could not be persisted under the active lease.","CLOUD_WORKER_LEASE_LOST");
  }
  let providerState=task.providerStatus||"PENDING",result=null;
  for(let attempt=0;attempt<maxPolls;attempt++){
   await ensureLease(lease,signal);
   result=await adapter.poll({taskId:providerTaskId,signal});
   providerState=String(result?.status||"").toUpperCase();
   if(providerState==="SUCCEEDED")break;
   if(["FAILED","CANCELLED","CANCELED"].includes(providerState)){
    const failureCost=await resolveActualCost({adapterId:approval.adapterId,model:adapter.model||approval.capability,
     providerTaskId,result,request,task:result});
    if(!failureCost||!Number.isSafeInteger(failureCost.actualCostMicros)||failureCost.actualCostMicros<0||
       failureCost.currency!=="USD"||typeof failureCost.evidenceId!=="string"||!failureCost.evidenceId.trim())
     throw fail("Exact terminal provider cost evidence is unavailable; customer credits remain reserved.","VIDEO_TRANSFORM_COST_UNVERIFIED");
    await recordAndFail({providerResult:result,cost:failureCost,code:"VIDEO_TRANSFORM_PROVIDER_FAILED",
     message:"Transformation provider ended with "+providerState+"; final provider cost was recorded."});
   }
   if(!["PENDING","QUEUED","RUNNING","PROCESSING","THROTTLED"].includes(providerState))
    throw fail("Transformation provider returned an unknown task state.","VIDEO_TRANSFORM_PROVIDER_STATE_INVALID");
   await ensureLease(lease,signal);if(await tasks.markProcessing(task.id,{providerStatus:providerState},lease)!==true)throw fail("Provider progress could not be persisted under the active lease.","CLOUD_WORKER_LEASE_LOST");
   onProgress(Math.min(85,10+Math.floor((attempt+1)/maxPolls*75)));
   await sleepImpl(pollIntervalMs,signal);
  }
  if(providerState!=="SUCCEEDED")throw fail("Transformation provider polling limit was reached; the task remains recoverable.","VIDEO_TRANSFORM_POLL_LIMIT");
  const cost=await resolveActualCost({adapterId:approval.adapterId,model:adapter.model||approval.capability,
   providerTaskId,result,request,task:result});
  if(!cost||!Number.isSafeInteger(cost.actualCostMicros)||cost.actualCostMicros<0||
     cost.currency!=="USD"||typeof cost.evidenceId!=="string"||!cost.evidenceId.trim())
   throw fail("Exact provider actual-cost evidence is unavailable; output was not published.","VIDEO_TRANSFORM_COST_UNVERIFIED");
  if(cost.actualCostMicros>approval.approvedBudgetMicros){
   await recordAndFail({providerResult:result,cost,code:"VIDEO_TRANSFORM_BUDGET_EXCEEDED",
    message:"Actual provider cost exceeded the approved budget; final cost was recorded and output was not published."});
  }
  await ensureLease(lease,signal);
  const output=await adapter.download({taskId:providerTaskId,result,signal});
  if(!output)throw fail("Transformation provider output could not be retrieved.","VIDEO_TRANSFORM_OUTPUT_MISSING");
  const discardUnpublished=async reason=>{
   if(typeof mediaIO.discardUnpublished!=="function")return {supported:false,cleanupFailed:true,cleanupErrorCode:"VIDEO_TRANSFORM_OUTPUT_CLEANUP_UNAVAILABLE"};
   try {
    await ensureLease(lease,signal);
    const receipt=await mediaIO.discardUnpublished({ownerId:job.owner_id,projectId:job.project_id,output,providerTaskId,reason});
    await ensureLease(lease,signal);
    const deleted=receipt?.deleted===true&&receipt?.storageRemoved===true;
    const queued=receipt?.cleanupPending===true;
    if(!deleted&&!queued)return {supported:true,cleanupFailed:true,
     cleanupErrorCode:"VIDEO_TRANSFORM_OUTPUT_CLEANUP_FAILED"};
    return {supported:true,...receipt};
   } catch(error) {
    if(error?.code==="CLOUD_WORKER_LEASE_LOST"||error?.code==="JOB_CANCELLED")throw error;
     return {supported:true,cleanupFailed:true,cleanupErrorCode:String(error?.code||"VIDEO_TRANSFORM_OUTPUT_CLEANUP_FAILED")};
   }
  };
  let qa;
  try {
   qa=await visualQa.inspect({request,source:prepared.sourceAsset,output,ownerId:job.owner_id,projectId:job.project_id});
  } catch(error) {
   const cleanup=await discardUnpublished("qa_error");
   await recordAndFail({providerResult:result,cost,
    code:cleanup.cleanupFailed?"VIDEO_TRANSFORM_OUTPUT_CLEANUP_FAILED":"VIDEO_TRANSFORM_VISUAL_QA_ERROR",
    message:cleanup.cleanupFailed
     ?"Visual QA errored and unpublished output cleanup could not be confirmed; final provider cost was recorded."
     :"Visual QA errored; final provider cost was recorded and unpublished output cleanup was requested."});
  }
  if(qa?.passed!==true||typeof qa.evidenceId!=="string"||!qa.evidenceId.trim()){
   const cleanup=await discardUnpublished("qa_failed");
   await recordAndFail({providerResult:result,cost,
    code:cleanup.cleanupFailed?"VIDEO_TRANSFORM_OUTPUT_CLEANUP_FAILED":"VIDEO_TRANSFORM_VISUAL_QA_FAILED",
    message:cleanup.cleanupFailed
     ?"Visual QA failed and unpublished output cleanup could not be confirmed; final provider cost was recorded."
     :cleanup.cleanupPending
      ?"Visual QA failed; final provider cost was recorded and private storage cleanup was queued."
      :"Visual QA failed; final provider cost was recorded and unpublished output was removed."});
  }
  await ensureLease(lease,signal);
  let published;
  try {
   published=await mediaIO.publish({ownerId:job.owner_id,projectId:job.project_id,sourceAssetId:plan.sourceAssetId,
    idempotencyKey:task.id,output,metadata:{transformationPlanId:plan.id,taskId:task.id,requestHash,providerTaskId,qaEvidenceId:qa.evidenceId,costEvidenceId:cost.evidenceId}});
  } catch(error) {
   const cleanup=await discardUnpublished("publication_failed");
   if(cleanup.cleanupFailed)throw fail("Private publication failed and unpublished output cleanup could not be confirmed.","VIDEO_TRANSFORM_OUTPUT_CLEANUP_FAILED");
   throw error;
  }
  if(!published||typeof published.id!=="string"||published.ownerId!==job.owner_id||published.projectId!==job.project_id||published.private!==true){
   const cleanup=await discardUnpublished("invalid_publication_receipt");
   throw fail(cleanup.cleanupFailed
    ?"Private publication returned an invalid receipt and unpublished output cleanup could not be confirmed."
    :"Private transformation output publication returned an invalid owner-scoped receipt.",
    cleanup.cleanupFailed?"VIDEO_TRANSFORM_OUTPUT_CLEANUP_FAILED":"VIDEO_TRANSFORM_PUBLICATION_INVALID");
  }
  await ensureLease(lease,signal);
  if(await tasks.markSucceeded(task.id,{providerTaskId,outputAssetId:published.id,actualCostMicros:cost.actualCostMicros,
   currency:cost.currency,costEvidenceId:cost.evidenceId,qaEvidenceId:qa.evidenceId,requestHash},lease)!==true)throw fail("Private output was published but durable task settlement lost its worker lease; reconciliation is required.","CLOUD_WORKER_LEASE_LOST");
  onProgress(100);
  return {planId:plan.id,taskId:task.id,providerTaskId,provider:adapter.provider||approval.adapterId.split(":")[0],
   model:adapter.model||approval.capability,outputAsset:{id:published.id},actualCostMicros:cost.actualCostMicros,
   currency:cost.currency,costEvidenceId:cost.evidenceId,qaEvidenceId:qa.evidenceId,replayed:false};
 };
}
