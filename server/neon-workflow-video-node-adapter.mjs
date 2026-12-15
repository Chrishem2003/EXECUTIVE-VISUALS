import { createHash } from "node:crypto";
import { createVideoWorkflowCloudRequest } from "./video-workflow-cloud-contract.mjs";

const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const HASH=/^[a-f0-9]{64}$/i;
const object=value=>value!==null&&typeof value==="object"&&!Array.isArray(value);
const fail=(message,code,blocked=true)=>Object.assign(new Error(message),{code,blocked});
const stableJson=value=>Array.isArray(value)?"["+value.map(stableJson).join(",")+"]":value&&typeof value==="object"?"{"+Object.keys(value).sort().map(key=>JSON.stringify(key)+":"+stableJson(value[key])).join(",")+"}":JSON.stringify(value);
const digest=value=>createHash("sha256").update(stableJson(value)).digest("hex");
function safeMetadata(value){
 if(value===undefined||value===null)return {};
 if(!object(value)||Buffer.byteLength(JSON.stringify(value),"utf8")>7000)throw fail("Provider submission metadata is invalid or too large.","WORKFLOW_VIDEO_SUBMISSION_METADATA_INVALID");
 return JSON.parse(JSON.stringify(value));
}

/**
 * Executes registered governed video providers inside a durable Neon workflow node. The
 * running node checkpoint is the submission journal: "submitting" is written
 * before the non-idempotent provider POST and the task ID is written before
 * polling. Reclaimed workflows poll an accepted task instead of resubmitting.
 */
export function createNeonWorkflowVideoNodeAdapter({adapters=[],authorizeJob,pollIntervalMs=5000,workerId="neon-workflow-worker"}={}){
 if(!Array.isArray(adapters)||adapters.length<1||adapters.length>100)throw new TypeError("Workflow video execution requires registered provider adapters.");
 if(typeof authorizeJob!=="function")throw new TypeError("Workflow video execution requires owner/project authorization.");
 if(!Number.isInteger(pollIntervalMs)||pollIntervalMs<5000||pollIntervalMs>900000)throw new TypeError("Workflow video polling interval must be between 5 seconds and 15 minutes.");
 if(typeof workerId!=="string"||!workerId.trim()||workerId.length>128)throw new TypeError("Workflow video execution worker identity is invalid.");
 const registry=new Map();
 for(const adapter of adapters){
  if(!object(adapter)||typeof adapter.provider!=="string"||typeof adapter.model!=="string"||
    typeof adapter.submit!=="function"||typeof adapter.getStatus!=="function"||
    typeof adapter.ingestOutputs!=="function"||typeof adapter.resolveActualCost!=="function"){
   throw new TypeError("Workflow video adapters require exact provider/model, preflight, submit, poll, private ingestion and actual-cost reconciliation.");
  }
  const key=adapter.provider.toLowerCase()+":"+adapter.model;
  if(registry.has(key))throw new TypeError("Workflow video provider/model adapters must be unique.");
  registry.set(key,adapter);
 }
 const workflowProviders=Array.from(registry.entries()).filter(entry=>typeof entry[1].preflight==="function").map(entry=>entry[0]);
 const supported=workflowProviders.length>0;
 async function authorize({job,operation,provider,model}){
  let allowed=false;
  try{allowed=await authorizeJob({ownerId:job.owner_id,projectId:job.project_id,jobId:job.id,provider,model,operation})===true;}catch{}
  if(!allowed)throw fail("Owner/project authorization failed for workflow video "+operation+".","VIDEO_TENANT_AUTHORIZATION_DENIED");
 }
 return Object.freeze({
  provider:"multi-provider",model:"registered",providers:Object.freeze(workflowProviders),supported,
  async execute({node,values={},job,run,financialContext,idempotencyKey,checkpointOutput=null,persistCheckpoint,signal,assertLease}={}){
   if(!supported)throw fail("No governed video provider adapters are registered in this staging worker.","WORKFLOW_VIDEO_ADAPTER_NOT_REGISTERED");
   if(idempotencyKey!=="workflow:"+String(run?.id||"")+":"+String(node?.id||""))throw fail("Workflow video idempotency scope does not match the immutable run and node.","WORKFLOW_VIDEO_IDEMPOTENCY_SCOPE_INVALID");
   if(!object(node)||node.kind!=="video.generate"||!UUID.test(String(job?.owner_id||""))||
     !UUID.test(String(job?.project_id||""))||!UUID.test(String(run?.id||""))||
     run.ownerId!==job.owner_id||run.projectId!==job.project_id){
    throw fail("Workflow video execution requires a valid owner, project, immutable run and video node scope.","WORKFLOW_VIDEO_SCOPE_INVALID");
   }
   if(!object(financialContext)||financialContext.state!=="reserved"||financialContext.runId!==run.id||
     financialContext.ownerId!==job.owner_id||financialContext.projectId!==job.project_id||
     !Array.isArray(financialContext.providerReservations)||!Array.isArray(financialContext.quoteSnapshot?.providerLines)){
    throw fail("Video execution requires the exact active workflow financial reservation context.","WORKFLOW_VIDEO_FINANCIAL_CONTEXT_REQUIRED");
   }
   if(typeof persistCheckpoint!=="function"||typeof assertLease!=="function"){
    throw fail("Workflow video execution requires lease-fenced durable node checkpoint callbacks.","WORKFLOW_VIDEO_CHECKPOINT_REQUIRED");
   }
   const provider=String(node.config?.provider||"").toLowerCase(),model=String(node.config?.model||"");
   if(!registry.has(provider+":"+model)){
    throw fail("The requested video provider/model is not registered in this staging worker.","WORKFLOW_VIDEO_MODEL_UNSUPPORTED");
   }
   const reservation=financialContext.providerReservations.find(line=>line?.nodeId===node.id);
   const budgetReservation=financialContext.providerBudgetReservations.find(line=>line?.nodeId===node.id);
   const quoteLine=financialContext.quoteSnapshot.providerLines.find(line=>line?.nodeId===node.id);
   if(!object(reservation)||!object(budgetReservation)||!object(quoteLine)||
     reservation.provider!==provider||reservation.model!==model||budgetReservation.provider!==provider||
     budgetReservation.model!==model||budgetReservation.state!=="reserved"||
     quoteLine.provider!==provider||quoteLine.model!==model||reservation.requestHash!==quoteLine.requestHash||
     reservation.approvalId!==quoteLine.approvalId||budgetReservation.approvalId!==reservation.approvalId||
     reservation.currency!=="USD"||budgetReservation.currency!=="USD"||quoteLine.currency!=="USD"||
     Number(budgetReservation.reservedAmount)!==Number(reservation.reservedAmount)||
     !HASH.test(String(reservation.requestHash||""))||!UUID.test(String(reservation.approvalId||""))){
    throw fail("The video node does not match one immutable, approved provider reservation.","WORKFLOW_VIDEO_QUOTE_MISMATCH");
   }
   const reservedAmount=Number(reservation.reservedAmount);
   if(!Number.isFinite(reservedAmount)||reservedAmount<=0||reservedAmount>1000000){
    throw fail("The approved workflow video spending ceiling is invalid.","WORKFLOW_VIDEO_BUDGET_INVALID");
   }
   const requestId="workflow-"+createHash("sha256").update(run.id+":"+node.id).digest("hex").slice(0,48);
   const request=createVideoWorkflowCloudRequest({node,values,projectId:job.project_id,requestId});
   const expectedRequestHash=digest({provider,model,nodeId:node.id,request:request.input});
   if(expectedRequestHash!==reservation.requestHash){
    throw fail("The current video node request differs from the exact immutable request used for financial approval.","WORKFLOW_VIDEO_QUOTE_REQUEST_MISMATCH");
   }
   const adapter=registry.get(provider+":"+model);
   if(!adapter||typeof adapter.preflight!=="function"){
    throw fail("The requested provider/model has no immutable workflow quote preflight and is not enabled for durable workflow execution.","WORKFLOW_VIDEO_MODEL_UNSUPPORTED");
   }
   const providerJob={...job,job_type:"video.generate",input:{
    ...request.input,provider,model,requestHash:request.requestHash,
    estimated_cost:{amount:reservedAmount,currency:"USD"},workflowRunId:run.id,workflowNodeId:node.id
   }};
   let receipt=object(checkpointOutput)?checkpointOutput:{};
   if(receipt.requestHash!==undefined&&receipt.requestHash!==reservation.requestHash){
    throw fail("Persisted workflow provider receipt does not match the immutable quote.","WORKFLOW_VIDEO_RECEIPT_MISMATCH");
   }
   if(receipt.submissionState==="completed"){
    if(receipt.provider!==provider||receipt.model!==model||typeof receipt.providerTaskId!=="string"||
      !Array.isArray(receipt.assetIds)||receipt.assetIds.length<1||receipt.assetIds.some(id=>!UUID.test(String(id)))||
      !Array.isArray(receipt.usageTags)||receipt.usageTags.length>10||
      receipt.usageTags.some(tag=>typeof tag!=="string"||tag.length>64||!/^[a-zA-Z0-9_.\-/:]{3,64}$/.test(tag))||
      !Number.isFinite(receipt.priceCeilingUsd)||receipt.priceCeilingUsd<=0||receipt.priceCeilingUsd>reservedAmount+0.000001||
      (!(Number.isSafeInteger(receipt.priceCeilingCredits)&&receipt.priceCeilingCredits>0&&Math.abs(receipt.priceCeilingUsd-receipt.priceCeilingCredits*0.01)<=0.000001)&&
       !(Number.isFinite(receipt.maximumProviderCostUsd)&&receipt.maximumProviderCostUsd>0&&Math.abs(receipt.priceCeilingUsd-receipt.maximumProviderCostUsd)<=0.000001))||
      !Number.isFinite(receipt.actualAmount)||receipt.actualAmount<0||receipt.actualAmount>reservedAmount+0.000001||
      receipt.currency!=="USD"||typeof receipt.evidenceReference!=="string"||!receipt.evidenceReference.trim()){
     throw fail("Completed workflow video checkpoint does not contain a valid provider receipt and private asset set.","WORKFLOW_VIDEO_RECEIPT_MISMATCH");
    }
    return Object.freeze({...receipt,assetIds:Object.freeze([...receipt.assetIds])});
   }
   if(receipt.submissionState==="submitting"&&!receipt.providerTaskId){
    throw fail("A previous worker may have submitted this provider request but did not persist its task ID. Automatic resubmission is disabled; reconcile the provider request first.","WORKFLOW_VIDEO_SUBMISSION_REQUIRES_RECONCILIATION");
   }
   let submissionMetadata=object(receipt.submissionMetadata)?receipt.submissionMetadata:{};
   let providerTaskId=typeof receipt.providerTaskId==="string"?receipt.providerTaskId:null;
   if(!providerTaskId){
    await authorize({job:providerJob,operation:"prepare",provider,model});
    const providerInput=typeof adapter.prepareInput==="function"?await adapter.prepareInput(request.input,{job:providerJob}):request.input;
    await assertLease();
    const preflightQuote=await adapter.preflight(providerInput,{job:providerJob,quoteLine});
    if(!object(preflightQuote)||preflightQuote.billable!==false||preflightQuote.currency!=="USD"||
      !Number.isFinite(preflightQuote.estimatedUsd)||preflightQuote.estimatedUsd<=0||
      preflightQuote.estimatedUsd>reservedAmount+0.000001||
      !Number.isFinite(preflightQuote.priceCeilingUsd)||preflightQuote.priceCeilingUsd<=0||
      preflightQuote.priceCeilingUsd>reservedAmount+0.000001||
      (!(Number.isSafeInteger(preflightQuote.priceCeilingCredits)&&preflightQuote.priceCeilingCredits>0&&Math.abs(preflightQuote.priceCeilingUsd-preflightQuote.priceCeilingCredits*0.01)<=0.000001)&&
       !(Number.isFinite(preflightQuote.maximumProviderCostUsd)&&preflightQuote.maximumProviderCostUsd>0&&Math.abs(preflightQuote.priceCeilingUsd-preflightQuote.maximumProviderCostUsd)<=0.000001))||
      preflightQuote.provider!==provider||preflightQuote.model!==model||
      (["google-veo","heygen"].includes(provider)&&(!object(preflightQuote.rateCardSnapshot)||
       preflightQuote.pricingVersion!==preflightQuote.rateCardSnapshot.version))){
     throw fail("Provider preflight quote is invalid or exceeds the approved workflow spending ceiling; no paid request was submitted.","WORKFLOW_VIDEO_PREFLIGHT_REJECTED");
    }
    await authorize({job:providerJob,operation:"submit",provider,model});
    await assertLease();
    await persistCheckpoint({submissionState:"submitting",requestHash:reservation.requestHash,provider,model,requestId,
     approvedMaxAmount:reservedAmount,preflightQuote:{model:preflightQuote.model,provider:preflightQuote.provider,
      estimatedUsd:preflightQuote.estimatedUsd,priceCeilingCredits:preflightQuote.priceCeilingCredits,
      priceCeilingUsd:preflightQuote.priceCeilingUsd,...(Number.isFinite(preflightQuote.maximumProviderCostUsd)?{maximumProviderCostUsd:preflightQuote.maximumProviderCostUsd}:{}),currency:preflightQuote.currency,configId:preflightQuote.configId,
      ...(typeof preflightQuote.pricingVersion==="string"?{pricingVersion:preflightQuote.pricingVersion}:{}),
      ...(object(preflightQuote.commercialPolicySnapshot)?{commercialPolicySnapshot:preflightQuote.commercialPolicySnapshot}:{}),
      ...(object(preflightQuote.rateCardSnapshot)?{rateCardSnapshot:preflightQuote.rateCardSnapshot}:{})}});
    await assertLease({ignoreCancellation:true});
    let submitted;
    try{
     submitted=await adapter.submit(providerInput,{job:providerJob,preflightQuote,signal});
    }catch{
     // Provider submission outcomes must be reconciled before retry. Preserve "submitting" for
     // every ambiguous outcome and never automatically repeat the POST.
     throw fail("Provider submission outcome could not be safely confirmed. The workflow is held for reconciliation rather than risking a duplicate generation.","WORKFLOW_VIDEO_SUBMISSION_REQUIRES_RECONCILIATION");
    }
    if(!object(submitted)||typeof submitted.taskId!=="string"||!submitted.taskId.trim()){
     throw fail("Provider did not return a durable task ID. The submission is held for reconciliation.","WORKFLOW_VIDEO_SUBMISSION_REQUIRES_RECONCILIATION");
    }
    submissionMetadata=safeMetadata(submitted.metadata);
    providerTaskId=submitted.taskId;
    await assertLease();
    await persistCheckpoint({submissionState:"submitted",requestHash:reservation.requestHash,provider,model,requestId,
     providerTaskId,submissionMetadata,approvedMaxAmount:reservedAmount,
     preflightQuote:{model:preflightQuote.model,provider:preflightQuote.provider,estimatedUsd:preflightQuote.estimatedUsd,
      priceCeilingCredits:preflightQuote.priceCeilingCredits,priceCeilingUsd:preflightQuote.priceCeilingUsd,
      ...(Number.isFinite(preflightQuote.maximumProviderCostUsd)?{maximumProviderCostUsd:preflightQuote.maximumProviderCostUsd}:{}),currency:preflightQuote.currency,configId:preflightQuote.configId,
      ...(typeof preflightQuote.pricingVersion==="string"?{pricingVersion:preflightQuote.pricingVersion}:{}),
      ...(object(preflightQuote.commercialPolicySnapshot)?{commercialPolicySnapshot:preflightQuote.commercialPolicySnapshot}:{}),
      ...(object(preflightQuote.rateCardSnapshot)?{rateCardSnapshot:preflightQuote.rateCardSnapshot}:{})}});
    receipt={submissionState:"submitted",requestHash:reservation.requestHash,provider,model,requestId,
     providerTaskId,submissionMetadata,approvedMaxAmount:reservedAmount,
     preflightQuote:{model:preflightQuote.model,provider:preflightQuote.provider,estimatedUsd:preflightQuote.estimatedUsd,
      priceCeilingCredits:preflightQuote.priceCeilingCredits,priceCeilingUsd:preflightQuote.priceCeilingUsd,
      ...(Number.isFinite(preflightQuote.maximumProviderCostUsd)?{maximumProviderCostUsd:preflightQuote.maximumProviderCostUsd}:{}),currency:preflightQuote.currency,configId:preflightQuote.configId,
      ...(typeof preflightQuote.pricingVersion==="string"?{pricingVersion:preflightQuote.pricingVersion}:{}),
      ...(object(preflightQuote.commercialPolicySnapshot)?{commercialPolicySnapshot:preflightQuote.commercialPolicySnapshot}:{}),
      ...(object(preflightQuote.rateCardSnapshot)?{rateCardSnapshot:preflightQuote.rateCardSnapshot}:{})}};
   }else if(receipt.submissionState!=="submitted"){
    throw fail("Workflow video checkpoint has no safely recoverable provider task receipt.","WORKFLOW_VIDEO_SUBMISSION_REQUIRES_RECONCILIATION");
   }
   await authorize({job:providerJob,operation:"poll",provider,model});
   await assertLease();
   let task;
   try{task=await adapter.getStatus(providerTaskId,{job:providerJob,workerId});}
   catch{
    const deferred=fail("Provider task status is temporarily unavailable. The existing provider task is preserved for a later poll.","WORKFLOW_NODE_DEFERRED",false);
    deferred.retryAfterSeconds=Math.ceil(pollIntervalMs/1000);
    throw deferred;
   }
   if(!object(task)||task.taskId!==providerTaskId)throw fail("Provider task status did not match the persisted provider task receipt.","WORKFLOW_VIDEO_TASK_RECEIPT_MISMATCH");
   if(task.status==="queued"||task.status==="running"){
    const deferred=fail("Video generation is still processing. The workflow will resume polling without resubmitting the generation.","WORKFLOW_NODE_DEFERRED",false);
    deferred.retryAfterSeconds=Math.max(Math.ceil(pollIntervalMs/1000),Number(adapter.minimumPollIntervalMs)/1000||0,Number(task.retryAfterSeconds)||0);
    throw deferred;
   }
   if(task.status!=="succeeded"){
    throw fail("Provider task did not complete successfully. Provider cost reconciliation is required before releasing the workflow reservation.","WORKFLOW_VIDEO_COST_RECONCILIATION_REQUIRED");
   }
   if(!Array.isArray(task.outputUrls)||task.outputUrls.length<1||task.outputUrls.length>10){
    throw fail("Provider completed without a bounded output collection.","WORKFLOW_VIDEO_OUTPUT_INVALID");
   }
   await authorize({job:providerJob,operation:"reconcile_cost",provider,model});
   await assertLease();
   const cost=await adapter.resolveActualCost({job:providerJob,input:request.input,task,providerTaskId,submissionMetadata,preflightQuote:receipt.preflightQuote||null});
   if(!object(cost)||!Number.isFinite(cost.amount)||cost.amount<0||cost.amount>reservedAmount+0.000001||
     cost.currency!=="USD"||typeof cost.evidenceReference!=="string"||!cost.evidenceReference.trim()||cost.evidenceReference.length>1000){
    throw fail("Provider actual cost is missing or exceeds the approved workflow provider reservation.","WORKFLOW_VIDEO_COST_UNRESOLVED");
   }
   await authorize({job:providerJob,operation:"publish",provider,model});
   await assertLease();
   const ingested=await adapter.ingestOutputs({job:providerJob,input:request.input,task,providerTaskId});
   if(!object(ingested)||!Array.isArray(ingested.assetIds)||ingested.assetIds.length!==task.outputUrls.length||
     ingested.assetIds.some(id=>!UUID.test(String(id)))){
    throw fail("Provider output ingestion did not verify and publish every private output asset.","WORKFLOW_VIDEO_OUTPUT_INGESTION_FAILED");
   }
   const completed=Object.freeze({submissionState:"completed",requestHash:reservation.requestHash,provider,model,providerTaskId,
    assetIds:Object.freeze([...ingested.assetIds]),usageTags:Object.freeze(Array.isArray(submissionMetadata.usageTags)?[...submissionMetadata.usageTags]:[]),
    priceCeilingCredits:submissionMetadata.priceCeilingCredits??receipt.preflightQuote?.priceCeilingCredits,priceCeilingUsd:submissionMetadata.priceCeilingUsd??receipt.preflightQuote?.priceCeilingUsd,
    ...(Number.isFinite(receipt.preflightQuote?.maximumProviderCostUsd)?{maximumProviderCostUsd:receipt.preflightQuote.maximumProviderCostUsd}:{}),
    ...(typeof receipt.preflightQuote?.pricingVersion==="string"?{pricingVersion:receipt.preflightQuote.pricingVersion}:{}),
    ...(object(receipt.preflightQuote?.rateCardSnapshot)?{rateCardSnapshot:receipt.preflightQuote.rateCardSnapshot}:{}),actualAmount:Number(cost.amount.toFixed(6)),currency:"USD",evidenceType:"provider_task_receipt",
    evidenceId:providerTaskId,evidenceReference:cost.evidenceReference,usage:ingested.usage||null,
    routedModel:task.model||submissionMetadata.routing?.model||null});
   await assertLease();
   await persistCheckpoint(completed);
   return completed;
  }
 });
}
