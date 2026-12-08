import {createHash} from "node:crypto";
import {createNeonWorkflowProviderActualCostResolver} from "./neon-workflow-provider-cost-estimator.mjs";

const object=value=>value!==null&&typeof value==="object"&&!Array.isArray(value);
const fail=(code,message)=>Object.assign(new Error(message),{code,blocked:true});
const MODEL="cloud-timeline-renderer",PROVIDER="ffmpeg",OPERATION="timeline_render";
const id=value=>typeof value==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
const required=(value,label)=>{if(typeof value!=="string"||!value.trim())throw fail("WORKFLOW_TIMELINE_SETTLEMENT_CONTEXT_INVALID",label+" is required.");return value.trim();};

export function createNeonWorkflowTimelineComputeSettlement({
 executions,providerOperations,workerId,resolveActualCost=createNeonWorkflowProviderActualCostResolver()
}={}){
 if(typeof executions?.getFinancialSettlementContext!=="function")throw new TypeError("Timeline compute settlement requires the lease-scoped Neon financial context repository.");
 if(typeof providerOperations?.beginOperation!=="function"||typeof providerOperations?.markSubmitting!=="function"||
    typeof providerOperations?.recordSubmission!=="function"||typeof providerOperations?.completeOperation!=="function")
  throw new TypeError("Timeline compute settlement requires the durable PostgreSQL provider-operation journal.");
 if(typeof workerId!=="string"||!workerId.trim()||workerId.length>128)throw new TypeError("Timeline compute settlement requires the active worker identity.");
 if(typeof resolveActualCost!=="function")throw new TypeError("Timeline compute settlement requires the immutable rate-card actual-cost resolver.");

 async function context({job,run,node}={}){
  const jobId=job?.id,ownerId=job?.owner_id,projectId=job?.project_id,runId=run?.id;
  const leaseToken=job?.lease_token||job?.leaseToken;
  if(!id(jobId)||!id(ownerId)||!id(projectId)||!id(runId)||!id(leaseToken)||
     run?.ownerId!==ownerId||run?.projectId!==projectId||!object(node)||typeof node.id!=="string"||!node.id.trim()||node.id.length>128)
   throw fail("WORKFLOW_TIMELINE_SETTLEMENT_CONTEXT_INVALID","Timeline compute settlement requires matching run, job, project and worker lease identities.");
  const financial=await executions.getFinancialSettlementContext({jobId,ownerId,workerId,leaseToken,runId});
  if(!object(financial)||financial.state!=="reserved"||financial.runId!==runId||financial.jobId!==jobId||
     financial.ownerId!==ownerId||financial.projectId!==projectId||!Array.isArray(financial.providerReservations)||
     !object(financial.quoteSnapshot)||!Array.isArray(financial.quoteSnapshot.providerLines))
   throw fail("WORKFLOW_TIMELINE_FINANCIAL_RESERVATION_REQUIRED","Timeline rendering requires an active immutable USD reservation and source-backed rate-card quote.");
  const reservation=financial.providerReservations.find(item=>item?.nodeId===node.id&&item.provider===PROVIDER&&item.model===MODEL);
  if(!object(reservation))throw fail("WORKFLOW_TIMELINE_FINANCIAL_RESERVATION_REQUIRED","Timeline render has no owner-approved FFmpeg compute reservation.");
  const quoteLine=financial.quoteSnapshot.providerLines.find(item=>item?.nodeId===node.id&&item.provider===PROVIDER&&item.model===MODEL);
  const rateCardSnapshot=quoteLine?.pricingEvidence?.rateCardSnapshot;
  if(!object(quoteLine)||!object(rateCardSnapshot)||
     reservation.currency!=="USD"||quoteLine.currency!=="USD"||reservation.requestHash!==quoteLine.requestHash||reservation.approvalId!==quoteLine.approvalId||
     String(reservation.reservedAmount)!==String(quoteLine.reservedAmount)||
     rateCardSnapshot.provider!==PROVIDER||rateCardSnapshot.model!==MODEL||
     rateCardSnapshot.billingUnit!=="render_second"||rateCardSnapshot.currency!=="USD"||
     rateCardSnapshot.sourceType!=="admin_verified"||rateCardSnapshot.verificationStatus!=="admin_attested")
   throw fail("WORKFLOW_TIMELINE_RATE_CARD_RESERVATION_INVALID","Timeline render is missing its exact owner-approved internal FFmpeg rate-card reservation.");
  return {jobId,ownerId,projectId,runId,nodeId:node.id,leaseToken,financial,reservation,quoteLine,rateCardSnapshot};
 }

 return Object.freeze({
  async beginTimelineRender(input={}){
   const scope=await context(input);
   const taskId=scope.jobId+":"+scope.nodeId;
   const begun=await providerOperations.beginOperation({
    runId:scope.runId,jobId:scope.jobId,ownerId:scope.ownerId,projectId:scope.projectId,nodeId:scope.nodeId,
    provider:PROVIDER,model:MODEL,operation:OPERATION,idempotencyKey:"workflow:"+scope.runId+":"+scope.nodeId,
    requestHash:scope.reservation.requestHash,maximumUsd:Number(scope.reservation.reservedAmount),
    rateCardSnapshot:scope.rateCardSnapshot
   });
   if(begun.state==="completed"){
    if(!object(begun.result)||begun.result.evidenceType!=="provider_task_receipt"||
       begun.result.provider!==PROVIDER||begun.result.model!==MODEL||begun.result.operation!==OPERATION)
     throw fail("WORKFLOW_TIMELINE_COMPUTE_RECEIPT_INVALID","Previously completed FFmpeg operation has invalid durable evidence.");
    return Object.freeze({state:"completed",result:begun.result,taskId,scope});
   }
   if(begun.state!=="new"){
    await providerOperations.markReconciliationRequired({operationId:begun.operationId,ownerId:scope.ownerId,projectId:scope.projectId,errorCode:"FFMPEG_TIMELINE_RENDER_AMBIGUOUS"});
    throw fail("WORKFLOW_TIMELINE_COMPUTE_RECONCILIATION_REQUIRED","A prior FFmpeg render attempt is ambiguous; automatic rerender is blocked until its compute receipt is reconciled.");
   }
   return Object.freeze({state:"new",operationId:begun.operationId,taskId,scope});
  },
  async markTimelineRenderReconciliationRequired({operationContext,errorCode="FFMPEG_TIMELINE_RENDER_AMBIGUOUS"}={}){
   const operation=operationContext;
   if(!object(operation)||operation.state!=="new"||!object(operation.scope)||!id(operation.operationId))return Object.freeze({recorded:false});
   const safeCode=typeof errorCode==="string"&&/^[A-Z0-9_]{1,100}$/.test(errorCode)?errorCode:"FFMPEG_TIMELINE_RENDER_AMBIGUOUS";
   const result=await providerOperations.markReconciliationRequired({operationId:operation.operationId,ownerId:operation.scope.ownerId,
    projectId:operation.scope.projectId,errorCode:safeCode});
   return Object.freeze({recorded:result?.recorded===true});
  },
  async markTimelineRenderSubmitting({operationContext,assertLease=async()=>true}={}){
   const operation=operationContext;
   if(!object(operation)||operation.state!=="new"||!object(operation.scope)||!id(operation.operationId))
    throw fail("WORKFLOW_TIMELINE_COMPUTE_JOURNAL_INVALID","FFmpeg compute journal admission is invalid.");
   await assertLease();
   const marked=await providerOperations.markSubmitting({operationId:operation.operationId,ownerId:operation.scope.ownerId,
    projectId:operation.scope.projectId,requestHash:operation.scope.reservation.requestHash});
   if(marked?.recorded!==true)throw fail("WORKFLOW_TIMELINE_COMPUTE_JOURNAL_NOT_STARTED","FFmpeg compute operation could not be durably marked before rendering.");
   return Object.freeze({started:true,operationId:operation.operationId});
  },
  async settleTimelineRender({job,run,node,outputAsset,result:renderResult,processingMs,operationContext,assertLease=async()=>true}={}){
   const operation=operationContext;
   if(!object(operation)||operation.state!=="new"||!object(operation.scope)||!object(outputAsset)||!object(renderResult))
    throw fail("WORKFLOW_TIMELINE_SETTLEMENT_INPUT_INVALID","Timeline compute settlement requires a completed render, private output asset and measured processing time.");
   const scope=operation.scope;
   if(scope.jobId!==job?.id||scope.runId!==run?.id||scope.nodeId!==node?.id||scope.ownerId!==job?.owner_id||
      scope.projectId!==job?.project_id||!id(outputAsset.id??outputAsset.assetId)||
      outputAsset.ownerId!==scope.ownerId||outputAsset.projectId!==scope.projectId||
      typeof outputAsset.mediaType!=="string"||!outputAsset.mediaType.startsWith("video/")||
      typeof outputAsset.sha256!=="string"||!/^[a-f0-9]{64}$/i.test(outputAsset.sha256)||
      !Number.isSafeInteger(Number(outputAsset.byteSize??outputAsset.size))||Number(outputAsset.byteSize??outputAsset.size)<1||
      !Number.isSafeInteger(processingMs)||processingMs<1||processingMs>21_600_000||
      typeof renderResult.timelineId!=="string"||!renderResult.timelineId.trim()||
      !Number.isSafeInteger(renderResult.timelineRevision)||renderResult.timelineRevision<1)
    throw fail("WORKFLOW_TIMELINE_SETTLEMENT_INPUT_INVALID","Timeline compute receipt scope, private asset integrity or measured processing time is invalid.");
   await assertLease();
   const renderSeconds=Number((processingMs/1000).toFixed(6));
   const usage=Object.freeze({renderSeconds});
   const recorded=await providerOperations.recordSubmission({operationId:operation.operationId,ownerId:scope.ownerId,
    projectId:scope.projectId,providerRequestId:operation.taskId,usage});
   if(recorded?.recorded!==true)throw fail("WORKFLOW_TIMELINE_COMPUTE_RECEIPT_NOT_RECORDED","Measured FFmpeg render usage could not be durably recorded.");
   const actual=await resolveActualCost({
    mode:"actual",provider:PROVIDER,model:MODEL,input:{providerInput:{}},
    task:{usage,taskId:operation.taskId},providerTaskId:operation.taskId,
    maxProviderCostUsd:Number(scope.reservation.reservedAmount),rateCardSnapshot:scope.rateCardSnapshot
   });
   if(!object(actual)||actual.currency!=="USD"||!Number.isFinite(actual.amount)||actual.amount<0||typeof actual.pricingVersion!=="string"||!actual.pricingVersion.trim()||
      actual.amount>Number(scope.reservation.reservedAmount))
    throw fail("WORKFLOW_TIMELINE_COMPUTE_COST_INVALID","Measured FFmpeg compute cost is missing or exceeds the immutable approved reservation.");
   const evidenceId="ffmpeg-"+createHash("sha256").update(scope.runId+":"+scope.nodeId+":"+operation.taskId+":"+actual.pricingVersion+":"+actual.amount).digest("hex");
   const evidenceReference="internal-compute:"+actual.evidenceReference;
   const result={
    provider:PROVIDER,model:MODEL,operation:OPERATION,assetId:outputAsset.id??outputAsset.assetId,
    mediaType:outputAsset.mediaType,sha256:outputAsset.sha256||null,byteSize:Number(outputAsset.byteSize??outputAsset.size??0),
    usage,submissionState:"completed",providerTaskId:operation.taskId,evidenceType:"provider_task_receipt",
    evidenceId,evidenceReference,actualAmount:Number(actual.amount).toFixed(6),currency:"USD",
    processingMs,runId:scope.runId,nodeId:scope.nodeId,timelineId:renderResult.timelineId,timelineRevision:renderResult.timelineRevision,
    render:renderResult.render||{},probeValidation:renderResult.probeValidation||null,c2paPreservation:renderResult.c2paPreservation||null
   };
   await assertLease();
   const completed=await providerOperations.completeOperation({operationId:operation.operationId,ownerId:scope.ownerId,
    projectId:scope.projectId,result});
   if(completed?.settled!==true)throw fail("WORKFLOW_TIMELINE_COMPUTE_SETTLEMENT_UNVERIFIED","Durable FFmpeg compute receipt could not be finalized.");
   return Object.freeze({settled:true,actualAmount:Number(actual.amount),currency:"USD",evidenceId,evidenceReference,
    evidenceType:"provider_task_receipt",providerTaskId:operation.taskId,processingMs,rateCardVersion:actual.pricingVersion});
  }
 });
}
