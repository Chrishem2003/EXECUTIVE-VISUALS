import {createHash,randomUUID} from "node:crypto";

const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const HASH=/^[a-f0-9]{64}$/i;
const object=value=>value!==null&&typeof value==="object"&&!Array.isArray(value);
const fail=(message,code)=>Object.assign(new Error(message),{code,blocked:true});
const stable=value=>Array.isArray(value)?"["+value.map(stable).join(",")+"]":value&&typeof value==="object"?"{"+Object.keys(value).sort().map(k=>JSON.stringify(k)+":"+stable(value[k])).join(",")+"}":JSON.stringify(value);
const digest=value=>createHash("sha256").update(stable(value)).digest("hex");
const EXTENSIONS=Object.freeze({"image/png":"png","image/jpeg":"jpg","image/webp":"webp"});
const MAX_BYTES=50*1024*1024;

/** Canonical hash shared by image quote-node estimators and the execution adapter. */
export function createNeonWorkflowImageRequestHash({provider,model,node,values={}}={}){
 if(!object(node)||node.kind!=="image.generate"||typeof provider!=="string"||typeof model!=="string")throw fail("Image quote requires an exact provider, model and immutable image node.","WORKFLOW_IMAGE_QUOTE_INPUT_INVALID");
 return digest({provider:provider.toLowerCase(),model,nodeId:node.id,request:{config:object(node.config)?node.config:{},values:object(values)?values:{}}});
}

/**
 * Executes a previously approved image quote, publishes bytes to private Neon
 * object storage, verifies the object, and registers the tenant-scoped asset.
 * Provider calls are never retried automatically after an ambiguous submission.
 */
export function createNeonWorkflowImageNodeAdapter({adapters=[],assets,storage,authorizeJob}={}){
 if(!Array.isArray(adapters)||adapters.length<1||adapters.length>100)throw new TypeError("Workflow image execution requires registered provider adapters.");
 if(typeof assets?.reserveUpload!=="function"||typeof assets?.completeUpload!=="function"||typeof assets?.cancelUpload!=="function"||
    typeof storage?.upload!=="function"||typeof storage?.verifyObject!=="function"||typeof storage?.remove!=="function")throw new TypeError("Workflow image execution requires the Neon private asset registry and object storage.");
 if(typeof authorizeJob!=="function")throw new TypeError("Workflow image execution requires owner/project authorization.");
 const registry=new Map();
 for(const adapter of adapters){
  if(!object(adapter)||typeof adapter.provider!=="string"||typeof adapter.model!=="string"||
    typeof adapter.preflight!=="function"||typeof adapter.generate!=="function"||typeof adapter.resolveActualCost!=="function"){
   throw new TypeError("Workflow image adapters require exact provider/model, non-billable preflight, generation and authoritative cost reconciliation.");
  }
  const key=adapter.provider.toLowerCase()+":"+adapter.model;
  if(registry.has(key))throw new TypeError("Workflow image provider/model adapters must be unique.");
  registry.set(key,adapter);
 }
 async function authorize({job,provider,model,operation}){
  let allowed=false;
  try{allowed=await authorizeJob({ownerId:job.owner_id,projectId:job.project_id,jobId:job.id,provider,model,operation})===true;}catch{}
  if(!allowed)throw fail("Owner/project authorization failed for workflow image "+operation+".","IMAGE_TENANT_AUTHORIZATION_DENIED");
 }
 return Object.freeze({
  supported:true,
  async execute({node,values={},job,run,financialContext,idempotencyKey,checkpointOutput=null,persistCheckpoint,signal,assertLease}={}){
   if(signal?.aborted)throw fail("Image execution was cancelled before provider submission.","WORKFLOW_CANCELLED");
   if(idempotencyKey!=="workflow:"+String(run?.id||"")+":"+String(node?.id||""))throw fail("Image idempotency scope does not match the immutable run and node.","WORKFLOW_IMAGE_IDEMPOTENCY_SCOPE_INVALID");
   if(!object(node)||node.kind!=="image.generate"||!UUID.test(String(job?.owner_id||""))||!UUID.test(String(job?.project_id||""))||
      !UUID.test(String(run?.id||""))||run.ownerId!==job.owner_id||run.projectId!==job.project_id)throw fail("Image execution requires a valid owner, project, immutable run and image node scope.","WORKFLOW_IMAGE_SCOPE_INVALID");
   if(!object(financialContext)||financialContext.state!=="reserved"||financialContext.runId!==run.id||
      financialContext.ownerId!==job.owner_id||financialContext.projectId!==job.project_id||
      !Array.isArray(financialContext.providerReservations)||!Array.isArray(financialContext.providerBudgetReservations)||
      !Array.isArray(financialContext.quoteSnapshot?.providerLines))throw fail("Image execution requires the exact active workflow financial reservation context.","WORKFLOW_IMAGE_FINANCIAL_CONTEXT_REQUIRED");
   if(typeof persistCheckpoint!=="function"||typeof assertLease!=="function")throw fail("Image execution requires lease-fenced durable checkpoints.","WORKFLOW_IMAGE_CHECKPOINT_REQUIRED");
   const provider=String(node.config?.provider||"").toLowerCase(),model=String(node.config?.model||"");
   const adapter=registry.get(provider+":"+model);
   if(!adapter)throw fail("The exact image provider/model is not registered in this staging worker.","WORKFLOW_IMAGE_MODEL_UNSUPPORTED");
   const reservation=financialContext.providerReservations.find(line=>line?.nodeId===node.id);
   const budget=financialContext.providerBudgetReservations.find(line=>line?.nodeId===node.id);
   const quote=financialContext.quoteSnapshot.providerLines.find(line=>line?.nodeId===node.id);
   if(!object(reservation)||!object(budget)||!object(quote)||reservation.provider!==provider||reservation.model!==model||
      budget.provider!==provider||budget.model!==model||budget.state!=="reserved"||
      quote.provider!==provider||quote.model!==model||quote.currency!=="USD"||reservation.currency!=="USD"||
      budget.currency!=="USD"||reservation.requestHash!==quote.requestHash||!HASH.test(String(reservation.requestHash||""))||
      reservation.approvalId!==quote.approvalId||budget.approvalId!==reservation.approvalId||
      Number(budget.reservedAmount)!==Number(reservation.reservedAmount))throw fail("Image node does not match one immutable, approved provider reservation.","WORKFLOW_IMAGE_QUOTE_MISMATCH");
   const reserved=Number(reservation.reservedAmount);
   if(!Number.isFinite(reserved)||reserved<=0||reserved>1000000)throw fail("Approved image spending ceiling is invalid.","WORKFLOW_IMAGE_BUDGET_INVALID");
   const expectedHash=createNeonWorkflowImageRequestHash({provider,model,node,values});
   if(expectedHash!==reservation.requestHash)throw fail("Image request differs from the exact immutable request used for financial approval.","WORKFLOW_IMAGE_QUOTE_REQUEST_MISMATCH");
   const receipt=object(checkpointOutput)?checkpointOutput:{};
   if(receipt.requestHash!==undefined&&receipt.requestHash!==reservation.requestHash)throw fail("Persisted image checkpoint does not match its immutable quote.","WORKFLOW_IMAGE_RECEIPT_MISMATCH");
   if(receipt.submissionState==="completed"){
    if(receipt.provider!==provider||receipt.model!==model||!Array.isArray(receipt.assetIds)||receipt.assetIds.length<1||
       receipt.assetIds.length>10||receipt.assetIds.some(id=>!UUID.test(String(id)))||
       !Number.isFinite(receipt.actualAmount)||receipt.actualAmount<0||receipt.actualAmount>reserved+0.000001||
       receipt.currency!=="USD"||typeof receipt.evidenceReference!=="string"||!receipt.evidenceReference.trim()||
       typeof receipt.evidenceId!=="string"||!receipt.evidenceId.trim())throw fail("Completed image checkpoint has no valid private asset and provider-cost receipt.","WORKFLOW_IMAGE_RECEIPT_MISMATCH");
    return Object.freeze({...receipt,assetIds:Object.freeze([...receipt.assetIds])});
   }
   const recovering=receipt.submissionState==="submitting";
   if(recovering&&(!receipt.providerTaskId||typeof adapter.recover!=="function"))
    throw fail("A previous worker may have submitted image generation but this provider cannot safely recover the exact request. Automatic resubmission is disabled; reconcile provider usage first.","WORKFLOW_IMAGE_SUBMISSION_REQUIRES_RECONCILIATION");
   if(!recovering)await authorize({job,provider,model,operation:"preflight"});
   await assertLease();
   const preflight=await adapter.preflight({node,values,job,run,reservation,quote});
   if(!object(preflight)||preflight.billable!==false||preflight.currency!=="USD"||
      !Number.isFinite(preflight.estimatedUsd)||preflight.estimatedUsd<=0||preflight.estimatedUsd>reserved+0.000001||
      preflight.provider!==provider||preflight.model!==model||typeof preflight.rateCardVersion!=="string"||!preflight.rateCardVersion.trim()){
    throw fail("Image non-billable preflight is invalid or exceeds the approved spending ceiling; no provider request was submitted.","WORKFLOW_IMAGE_PREFLIGHT_REJECTED");
   }
   let generated;
   if(recovering){
    await authorize({job,provider,model,operation:"recover"});
    await assertLease({ignoreCancellation:true});
    try{generated=await adapter.recover({node,values,job,run,signal,checkpointOutput:receipt});}
    catch{throw fail("The previously submitted image request could not be recovered safely. The workflow remains held for reconciliation; it will not submit a duplicate request.","WORKFLOW_IMAGE_SUBMISSION_REQUIRES_RECONCILIATION");}
   }else{
    await authorize({job,provider,model,operation:"generate"});
    await assertLease();
    await persistCheckpoint({submissionState:"submitting",requestHash:reservation.requestHash,provider,model,
     requestId:"workflow-"+digest({runId:run.id,nodeId:node.id}).slice(0,48),approvedMaxAmount:reserved,
     preflight:{estimatedUsd:preflight.estimatedUsd,currency:preflight.currency,rateCardVersion:preflight.rateCardVersion}});
    await assertLease({ignoreCancellation:true});
    try{
     generated=await adapter.generate({node,values,job,run,signal,onProviderSubmitted:async details=>{
      if(!object(details)||typeof details.providerTaskId!=="string"||!details.providerTaskId.trim())throw fail("Provider submission receipt is invalid.","WORKFLOW_IMAGE_PROVIDER_RECEIPT_MISSING");
      await assertLease({ignoreCancellation:true});
      await persistCheckpoint({submissionState:"submitting",requestHash:reservation.requestHash,provider,model,
       requestId:"workflow-"+digest({runId:run.id,nodeId:node.id}).slice(0,48),providerTaskId:details.providerTaskId,
       providerSubmittedAt:details.submittedAt||new Date().toISOString(),approvedMaxAmount:reserved,
       preflight:{estimatedUsd:preflight.estimatedUsd,currency:preflight.currency,rateCardVersion:preflight.rateCardVersion}});
     }});}
    catch{throw fail("Image generation outcome could not be safely confirmed. The workflow is held for reconciliation rather than risking duplicate billed generation.","WORKFLOW_IMAGE_SUBMISSION_REQUIRES_RECONCILIATION");}
   }
   if(!object(generated)||!(generated.buffer instanceof Uint8Array)||generated.buffer.byteLength<1||
      generated.buffer.byteLength>MAX_BYTES||!EXTENSIONS[generated.mediaType])throw fail("Image provider returned unsupported or oversized media bytes.","WORKFLOW_IMAGE_OUTPUT_INVALID");
   await authorize({job,provider,model,operation:"reconcile_cost"});
   await assertLease();
   const cost=await adapter.resolveActualCost({job,run,node,generated,preflight,reservation});
   if(!object(cost)||!Number.isFinite(cost.amount)||cost.amount<0||cost.amount>reserved+0.000001||
      cost.currency!=="USD"||typeof cost.evidenceReference!=="string"||!cost.evidenceReference.trim()||
      typeof cost.evidenceId!=="string"||!cost.evidenceId.trim())throw fail("Image actual cost is missing or exceeds its approved reservation.","WORKFLOW_IMAGE_COST_UNRESOLVED");
   await authorize({job,provider,model,operation:"publish"});
   await assertLease();
   const assetId=randomUUID(),ownerId=job.owner_id,projectId=job.project_id;
   const objectPath=ownerId+"/"+projectId+"/"+assetId+"/original."+EXTENSIONS[generated.mediaType];
   const bytes=Buffer.from(generated.buffer);
   const sha256=createHash("sha256").update(bytes).digest("hex");
   const originalName="workflow-"+node.id.slice(0,80)+"."+EXTENSIONS[generated.mediaType];
   let uploaded=false;
   try{
    await assets.reserveUpload({assetId,ownerId,projectId,objectPath,mediaType:generated.mediaType,byteSize:bytes.byteLength,
     originalName,metadata:{source:"workflow.image.generate",provider,model,runId:run.id,nodeId:node.id,sha256}});
    await assertLease();
    const upload=await storage.upload(objectPath,bytes,generated.mediaType);
    if(upload?.path!==objectPath||upload?.size!==bytes.byteLength)throw fail("Private image storage upload receipt did not match the expected object.","WORKFLOW_IMAGE_OUTPUT_INGESTION_FAILED");
    uploaded=true;
    await assertLease();
    await assets.completeUpload({assetId,ownerId,projectId,objectPath,mediaType:generated.mediaType,byteSize:bytes.byteLength,sha256,originalName});
   }catch(error){
    if(uploaded){try{await storage.remove(objectPath);}catch{}}
    try{await assets.cancelUpload({assetId,ownerId,projectId});}catch{}
    throw error;
   }
   const completed=Object.freeze({submissionState:"completed",requestHash:reservation.requestHash,provider,model,
    assetIds:Object.freeze([assetId]),actualAmount:Number(cost.amount.toFixed(6)),currency:"USD",
    evidenceType:"provider_usage_reconciliation",evidenceId:cost.evidenceId,evidenceReference:cost.evidenceReference,
    usage:generated.usage||null,rateCardVersion:preflight.rateCardVersion});
   await assertLease();
   await persistCheckpoint(completed);
   return completed;
  }
 });
}
