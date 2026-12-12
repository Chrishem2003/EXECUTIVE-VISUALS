import { createCloudVideoTransformationExecutor } from "./cloud-video-transformation-executor.mjs";
import { resolveNeonStagingIdentity } from "./neon-staging-identity.mjs";

const fail=(message,code)=>Object.assign(new Error(message),{code});
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const RETRYABLE=new Set([
 "NEON_VIDEO_TRANSFORMATION_DATABASE_ERROR","VIDEO_TRANSFORM_POLL_LIMIT",
 "VIDEO_GATEWAY_TIMEOUT","VIDEO_GATEWAY_UNAVAILABLE","RUNWAY_UNAVAILABLE","RUNWAY_SERVER_ERROR",
 "TRANSFORMATION_CUSTOMER_SETTLEMENT_UNRESOLVED","VIDEO_PROVIDER_POLL_DEFERRED","NEON_TRANSFORMATION_FINANCIAL_DATABASE_ERROR"
]);
const QUARANTINE=new Set([
 "VIDEO_GATEWAY_SUBMISSION_UNKNOWN","RUNWAY_SUBMISSION_UNKNOWN","TRANSFORMATION_PLAN_SCOPE_INVALID",
 "TRANSFORMATION_APPROVAL_INVALID","TRANSFORMATION_REQUEST_HASH_INVALID",
 "VIDEO_TRANSFORM_SOURCE_INVALID","VIDEO_TRANSFORM_COST_UNVERIFIED",
 "VIDEO_TRANSFORM_BUDGET_EXCEEDED","VIDEO_TRANSFORM_VISUAL_QA_FAILED",
 "VIDEO_TRANSFORM_PUBLICATION_INVALID","VIDEO_TRANSFORM_PREFLIGHT_STALE","VIDEO_TENANT_AUTHORIZATION_DENIED",
 "TRANSFORMATION_CUSTOMER_SETTLEMENT_INVALID","TRANSFORMATION_TASK_LEDGER_CORRUPT","VIDEO_TRANSFORM_OUTPUT_CLEANUP_FAILED",
 "TRANSFORMATION_TASK_TERMINAL","TRANSFORMATION_TASK_STATE_CONFLICT","VIDEO_TRANSFORM_PROVIDER_STATE_INVALID"
]);

export function createTransformationActualCostResolver(adapters){
 if(!adapters||typeof adapters!=="object"||Array.isArray(adapters))throw new Error("A transformation adapter registry is required.");
 for(const [id,adapter] of Object.entries(adapters))if(typeof adapter?.resolveActualCost!=="function")throw new Error("Transformation adapter "+id+" requires an authoritative actual-cost resolver.");
 return async function resolveActualCost({adapterId,...context}={}){
  const adapter=adapters[adapterId];
  if(typeof adapter?.resolveActualCost!=="function")throw fail("The selected transformation adapter has no authoritative actual-cost resolver.","VIDEO_TRANSFORM_COST_UNVERIFIED");
  return adapter.resolveActualCost(context);
 };
}
export function createTransformationPreflightResolver(adapters){
 if(!adapters||typeof adapters!=="object"||Array.isArray(adapters))throw new Error("A transformation adapter registry is required.");
 for(const [id,adapter] of Object.entries(adapters))if(typeof adapter?.preflight!=="function")throw new Error("Transformation adapter "+id+" requires a non-billable quote preflight.");
 return async function preflightTransformation({adapterId,...context}={}){
  const adapter=adapters[adapterId];
  if(typeof adapter?.preflight!=="function")throw fail("The selected transformation adapter has no non-billable pricing preflight.","VIDEO_TRANSFORM_PREFLIGHT_REJECTED");
  return adapter.preflight({...context,adapterId});
 };
}
function requiredFunction(value,label){if(typeof value!=="function")throw new Error("Transformation worker requires "+label+".");}
function requiredText(value,label,max=128){if(typeof value!=="string"||!value.trim()||value.length>max)throw new Error("Transformation worker "+label+" is invalid.");return value;}

export function createNeonVideoTransformationWorker({
 queue,plans,tasks,mediaIO,visualQa,adapters,resolveActualCost,recordTerminalCost,reserveCustomerCredits,settleCustomerCredits,releaseCustomerCredits,
 authorizeJob,authorizeSubmit,workerId,env=process.env,leaseSeconds=90,heartbeatIntervalMs=15000,
 deferSeconds=30,onEvent=()=>{},setIntervalImpl=setInterval,clearIntervalImpl=clearInterval
}={}){
 if(env.NEON_STAGING_RUNTIME_ENABLED!=="true"||env.NEON_VIDEO_TRANSFORMATION_WORKER_ENABLED!=="true"||
    env.CLOUD_VIDEO_WORKER_ENABLED!=="true"||env.VIDEO_GATEWAY_ENABLED!=="true"||
    env.VIDEO_GATEWAY_ALLOW_REMOTE!=="true")
  throw new Error("Neon video-transformation worker requires explicit staging, worker and remote-execution gates.");
 resolveNeonStagingIdentity({env});
 for(const [target,method,label] of [
  [queue,"claim","a durable queue"],[queue,"renew","queue lease renewal"],[queue,"assertLease","queue lease assertion"],
  [queue,"finish","atomic queue finalization"],[queue,"defer","durable retry"],[queue,"quarantine","operator quarantine"],
  [queue,"recover","expired-job recovery"],[plans,"get","a tenant-scoped plan repository"],
  [plans,"assertLease","a database-backed lease assertion"],[tasks,"reserveSubmission","durable task reservation"],[tasks,"beginSubmission","immutable provider submission intent"],
  [tasks,"recordProviderReceipt","immutable provider task receipt"],[tasks,"markSubmissionReceiptUnknown","ambiguous provider submission receipt"],
  [tasks,"markSubmissionReceiptRejected","definitive provider rejection receipt"],[tasks,"markSubmitting","task submission transition"],
  [tasks,"markSubmitted","provider receipt transition"],[tasks,"markSubmissionUnknown","submission uncertainty transition"],
  [tasks,"markProcessing","provider processing transition"],[tasks,"markFailed","task failure transition"],
  [tasks,"markSucceeded","task success settlement"],
  [mediaIO,"prepareInput","private source preparation"],[mediaIO,"publish","private output publication"],
  [mediaIO,"discardUnpublished","private output cleanup"],
  [visualQa,"inspect","visual QA"]
 ])if(typeof target?.[method]!=="function")throw new Error("Transformation worker requires "+label+".");
 requiredFunction(resolveActualCost,"authoritative actual-cost evidence");
 requiredFunction(recordTerminalCost,"durable terminal provider-cost recording");
 requiredFunction(reserveCustomerCredits,"pre-submission customer-credit reservation");
 requiredFunction(settleCustomerCredits,"idempotent customer-credit settlement");
 requiredFunction(releaseCustomerCredits,"verified no-submission customer-credit release");
 requiredFunction(authorizeJob,"owner/project authorization");
 requiredFunction(authorizeSubmit,"separate provider-submit authorization");
 if(authorizeSubmit===authorizeJob)throw new Error("Transformation worker requires distinct owner/project job and provider-submit authorization callbacks.");
 requiredText(workerId,"worker identity");
 if(!adapters||typeof adapters!=="object"||Array.isArray(adapters)||Object.keys(adapters).length<1||Object.keys(adapters).length>100)
  throw new Error("Transformation worker requires a bounded adapter registry.");
 for(const [id,adapter] of Object.entries(adapters)){
  requiredText(id,"adapter ID",80);
  for(const method of ["submit","poll","download"])requiredFunction(adapter?.[method],"adapter "+id+"."+method);
 }
 if(!Number.isInteger(leaseSeconds)||leaseSeconds<15||leaseSeconds>900||
    !Number.isInteger(heartbeatIntervalMs)||heartbeatIntervalMs<1000||heartbeatIntervalMs>=leaseSeconds*1000||
    !Number.isInteger(deferSeconds)||deferSeconds<5||deferSeconds>900)
  throw new Error("Transformation worker lease or retry settings are outside their safe bounds.");
 if(typeof onEvent!=="function"||typeof setIntervalImpl!=="function"||typeof clearIntervalImpl!=="function")
  throw new Error("Transformation worker event and timer dependencies must be functions.");

 let active=false;
 async function runCycle(){
  if(active)throw fail("Transformation worker is single-flight.","TRANSFORMATION_WORKER_BUSY");
  active=true;
  try{
   const job=await queue.claim(workerId,leaseSeconds,["video.transform"]);
   if(!job)return {claimed:false};
   if(job.job_type!=="video.transform"||!UUID.test(String(job.id||""))||
      !UUID.test(String(job.owner_id||""))||!UUID.test(String(job.project_id||""))||
      !UUID.test(String(job.lease_token||""))||job.lease_owner!==workerId){
    if(UUID.test(String(job.id||""))&&UUID.test(String(job.lease_token||"")))
     await queue.quarantine(job.id,workerId,job.lease_token,{code:"TRANSFORMATION_JOB_SCOPE_INVALID",message:"Transformation job claim did not match its fenced queue identity."});
    throw fail("Claimed transformation job has invalid identity or scope.","TRANSFORMATION_JOB_SCOPE_INVALID");
   }
   const controller=new AbortController();
   let leaseLost=false,heartbeatPending=false,heartbeatError=null;
   const assertQueueLease=async()=>{
    if(leaseLost||controller.signal.aborted)throw fail("Transformation worker lease was lost.","CLOUD_WORKER_LEASE_LOST");
    let valid=false;try{valid=await queue.assertLease(job.id,workerId,job.lease_token);}catch{}
    if(valid!==true){leaseLost=true;controller.abort();throw fail("Transformation worker lease verification failed.","CLOUD_WORKER_LEASE_LOST");}
    return true;
   };
   const heartbeat=setIntervalImpl(async()=>{
    if(heartbeatPending||leaseLost||controller.signal.aborted)return;
    heartbeatPending=true;
    try{if(await queue.renew(job.id,workerId,leaseSeconds,job.lease_token)!==true){leaseLost=true;controller.abort();}}
    catch(error){heartbeatError=error;leaseLost=true;controller.abort();}
    finally{heartbeatPending=false;}
   },heartbeatIntervalMs);
   heartbeat?.unref?.();
   onEvent({type:"video.transformation.started",jobId:job.id,workerId});
   try{
    await assertQueueLease();
    const authorized=await authorizeJob({ownerId:job.owner_id,projectId:job.project_id,jobId:job.id,jobType:job.job_type,operation:"execute"});
    if(authorized!==true)throw fail("Owner/project authorization failed; transformation execution is blocked.","VIDEO_TENANT_AUTHORIZATION_DENIED");
    const assertApprovedPlanAtDispatch=async adapterId=>{
     const planId=job.input?.planId;
     if(!UUID.test(String(planId||"")))throw fail("Transformation dispatch is missing its durable approved plan identity.","TRANSFORMATION_APPROVAL_INVALID");
     const currentPlan=await plans.get(planId,{ownerId:job.owner_id,projectId:job.project_id});
     const approval=currentPlan?.approval||{};
     const quote=job.input?.preflightQuote||{};
     const quoteExpiry=Date.parse(quote.expiresAt||"");
     const requestHash=String(currentPlan?.requestHash||"");
     if(!currentPlan||currentPlan.id!==planId||currentPlan.ownerId!==job.owner_id||currentPlan.projectId!==job.project_id||
        !["approved","awaiting_execution","queued","running"].includes(currentPlan.status)||
        !approval.approvedAt||approval.adapterId!==adapterId||
        !Number.isSafeInteger(approval.estimatedCostMicros)||approval.estimatedCostMicros<0||
        !Number.isSafeInteger(approval.approvedBudgetMicros)||approval.approvedBudgetMicros<approval.estimatedCostMicros||
        !/^[A-Z]{3}$/.test(String(approval.currency||""))||
        !/^[a-f0-9]{64}$/i.test(requestHash)||
        quote.verified!==true||quote.adapterId!==adapterId||quote.model!==(adapters[adapterId]?.model||approval.capability)||
        quote.estimatedCostMicros!==approval.estimatedCostMicros||quote.currency!==approval.currency||
        quote.requestHash!==requestHash||!Number.isFinite(quoteExpiry)||quoteExpiry<=Date.now()||
        typeof quote.evidenceId!=="string"||!quote.evidenceId.trim()){
      throw fail("The approved transformation plan or its verified quote changed or expired before provider dispatch.","TRANSFORMATION_APPROVAL_INVALID");
     }
     return {planId,requestHash};
    };
    const guardedAdapters=Object.fromEntries(Object.entries(adapters).map(([adapterId,adapter])=>[adapterId,Object.freeze({
     provider:adapter.provider,model:adapter.model,capabilities:adapter.capabilities,
     async submit(args){await assertQueueLease();const dispatchApproval=await assertApprovedPlanAtDispatch(adapterId);if(await authorizeSubmit({ownerId:job.owner_id,projectId:job.project_id,jobId:job.id,...dispatchApproval,adapterId,operation:"submit"})!==true)throw fail("Separate adapter submission authorization failed.","VIDEO_TENANT_AUTHORIZATION_DENIED");if(await authorizeJob({ownerId:job.owner_id,projectId:job.project_id,jobId:job.id,...dispatchApproval,adapterId,operation:"submit"})!==true)throw fail("Adapter submission authorization failed.","VIDEO_TENANT_AUTHORIZATION_DENIED");return adapter.submit({...args,job});},
     async poll(args){await assertQueueLease();if(await authorizeJob({ownerId:job.owner_id,projectId:job.project_id,jobId:job.id,adapterId,operation:"poll"})!==true)throw fail("Adapter polling authorization failed.","VIDEO_TENANT_AUTHORIZATION_DENIED");return adapter.poll({...args,job});},
     async download(args){await assertQueueLease();if(await authorizeJob({ownerId:job.owner_id,projectId:job.project_id,jobId:job.id,adapterId,operation:"download"})!==true)throw fail("Adapter download authorization failed.","VIDEO_TENANT_AUTHORIZATION_DENIED");return adapter.download({...args,job});}
    })]));
    const guardedMediaIO=Object.freeze({
     async prepareInput(args){
      await assertQueueLease();
      if(await authorizeJob({ownerId:job.owner_id,projectId:job.project_id,jobId:job.id,operation:"prepare_private_input"})!==true)
       throw fail("Private input authorization failed.","VIDEO_TENANT_AUTHORIZATION_DENIED");
      return mediaIO.prepareInput(args);
     },
     async publish(args){
      await assertQueueLease();
      if(await authorizeJob({ownerId:job.owner_id,projectId:job.project_id,jobId:job.id,operation:"publish_private_output"})!==true)
       throw fail("Private output publication authorization failed.","VIDEO_TENANT_AUTHORIZATION_DENIED");
      return mediaIO.publish(args);
     },
     async discardUnpublished(args){
      await assertQueueLease();
      if(await authorizeJob({ownerId:job.owner_id,projectId:job.project_id,jobId:job.id,operation:"discard_unpublished_private_output"})!==true)
       throw fail("Unpublished private output cleanup authorization failed.","VIDEO_TENANT_AUTHORIZATION_DENIED");
      const receipt=await mediaIO.discardUnpublished(args);
      await assertQueueLease();
      const expectedAssetIds=Array.isArray(args?.output?.privateObjects)
       ?args.output.privateObjects.map(object=>object?.assetId).filter(id=>UUID.test(String(id||""))):[];
      const receiptBound=expectedAssetIds.length>0&&expectedAssetIds.includes(receipt?.assetId);
      const physicallyRemoved=receipt?.deleted===true&&receipt?.storageRemoved===true;
      const durablyQueued=receipt?.deleted===true&&receipt?.cleanupPending===true;
      if(!receiptBound||(!physicallyRemoved&&!durablyQueued))
       throw fail("Private output cleanup must confirm the exact output asset is tombstoned and either physically removed or durably queued.","VIDEO_TRANSFORM_OUTPUT_CLEANUP_FAILED");
      return receipt;
     }
    });
    const guardedVisualQa=Object.freeze({
     async inspect(args){
      await assertQueueLease();
      if(await authorizeJob({ownerId:job.owner_id,projectId:job.project_id,jobId:job.id,operation:"visual_qa"})!==true)
       throw fail("Visual QA authorization failed.","VIDEO_TENANT_AUTHORIZATION_DENIED");
      return visualQa.inspect(args);
     }
    });
    const guardedCostResolver=async args=>{
     await assertQueueLease();
     if(await authorizeJob({ownerId:job.owner_id,projectId:job.project_id,jobId:job.id,operation:"reconcile_actual_cost"})!==true)
      throw fail("Actual-cost reconciliation authorization failed.","VIDEO_TENANT_AUTHORIZATION_DENIED");
     return resolveActualCost({...args,job});
    };
    const guardedCreditReservation=async args=>{
     await assertQueueLease();
     if(await authorizeJob({ownerId:job.owner_id,projectId:job.project_id,jobId:job.id,operation:"reserve_customer_credits"})!==true)
      throw fail("Customer-credit reservation authorization failed.","VIDEO_TENANT_AUTHORIZATION_DENIED");
     return reserveCustomerCredits({...args,job});
    };
    const guardedTerminalCost=async args=>{
     await assertQueueLease();
     if(await authorizeJob({ownerId:job.owner_id,projectId:job.project_id,jobId:job.id,operation:"record_terminal_provider_cost"})!==true)
      throw fail("Terminal provider-cost recording authorization failed.","VIDEO_TENANT_AUTHORIZATION_DENIED");
     return recordTerminalCost({...args,job,lease:Object.freeze({jobId:job.id,workerId,leaseToken:job.lease_token})});
    };
    const execute=createCloudVideoTransformationExecutor({
     plans,tasks,mediaIO:guardedMediaIO,visualQa:guardedVisualQa,resolveActualCost:guardedCostResolver,
     reserveCustomerCredits:guardedCreditReservation,recordTerminalCost:guardedTerminalCost,adapters:guardedAdapters,
     assertLease:context=>plans.assertLease(context),requirePreflight:true
    });
    const result=await execute({job,signal:controller.signal,onProgress:progress=>onEvent({type:"video.transformation.progress",jobId:job.id,progress})});
    if(leaseLost||controller.signal.aborted)return {claimed:true,finished:false,reason:"lease_lost",jobId:job.id};
    if(await authorizeJob({ownerId:job.owner_id,projectId:job.project_id,jobId:job.id,operation:"settle_customer_credits"})!==true)
     throw fail("Customer-credit settlement authorization failed.","VIDEO_TENANT_AUTHORIZATION_DENIED");
    let settlement;
    try{
     settlement=await settleCustomerCredits({
      ownerId:job.owner_id,projectId:job.project_id,jobId:job.id,taskId:result.taskId,
      providerTaskId:result.providerTaskId,provider:result.provider,model:result.model,
      actualCostMicros:result.actualCostMicros,currency:result.currency,
      evidenceReference:result.costEvidenceId,evidenceId:result.costEvidenceId,evidenceType:"provider_task_cost",
      idempotencyKey:"video-transformation:"+result.taskId,lease:Object.freeze({jobId:job.id,workerId,leaseToken:job.lease_token})
     });
    }catch{
     throw fail("Customer-credit settlement could not be confirmed; the completed transformation will be replayed against the same idempotency key.","TRANSFORMATION_CUSTOMER_SETTLEMENT_UNRESOLVED");
    }
    if(!settlement||settlement.settled!==true||!UUID.test(String(settlement.settlementId||""))||
       settlement.ledgerEntryId!==null&&settlement.ledgerEntryId!==undefined&&!UUID.test(String(settlement.ledgerEntryId)))
     throw fail("Customer-credit settlement did not return an idempotent financial receipt.","TRANSFORMATION_CUSTOMER_SETTLEMENT_UNRESOLVED");
    await assertQueueLease();
    const output={planId:result.planId,taskId:result.taskId,providerTaskId:result.providerTaskId||null,
     outputAssetId:result.outputAsset?.id,actualCostMicros:result.actualCostMicros,currency:result.currency,
     qaEvidenceId:result.qaEvidenceId,customerCreditSettlementId:settlement.settlementId,
     customerCreditLedgerEntryId:settlement.ledgerEntryId||null,replayed:result.replayed===true};
    if(!UUID.test(String(output.outputAssetId||"")))throw fail("Transformation output asset receipt is invalid.","VIDEO_TRANSFORM_PUBLICATION_INVALID");
    if(await queue.finish(job.id,workerId,"succeeded",output,null,job.lease_token)!==true)
     return {claimed:true,finished:false,reason:"lease_lost",jobId:job.id};
    onEvent({type:"video.transformation.succeeded",jobId:job.id,taskId:result.taskId,outputAssetId:output.outputAssetId});
    return {claimed:true,finished:true,status:"succeeded",jobId:job.id,output};
   }catch(error){
    if(leaseLost||controller.signal.aborted||error?.code==="CLOUD_WORKER_LEASE_LOST")return {claimed:true,finished:false,reason:"lease_lost",jobId:job.id};
    const code=typeof error?.code==="string"?error.code.slice(0,100):"VIDEO_TRANSFORMATION_FAILED";
    const message=String(error?.message||"Video transformation failed.").slice(0,500);
    let creditRelease={released:false};
    try{
     if(await authorizeJob({ownerId:job.owner_id,projectId:job.project_id,jobId:job.id,operation:"release_verified_customer_credits"})===true){
      creditRelease=await releaseCustomerCredits({job,lease:Object.freeze({jobId:job.id,workerId,leaseToken:job.lease_token}),code});
      if(creditRelease?.released===true)onEvent({type:"video.transformation.credits_released",jobId:job.id,releaseId:creditRelease.releaseId||null});
     }
    }catch{
     const deferred=await queue.defer(job.id,workerId,job.lease_token,deferSeconds,{code:"TRANSFORMATION_CUSTOMER_SETTLEMENT_UNRESOLVED",message:"Customer-credit release could not be confirmed; retrying safely."});
     if(deferred===true)return {claimed:true,finished:true,status:"queued",jobId:job.id,reason:"TRANSFORMATION_CUSTOMER_SETTLEMENT_UNRESOLVED"};
     return {claimed:true,finished:false,reason:"lease_lost",jobId:job.id};
    }
    if(QUARANTINE.has(code)||(code==="VIDEO_TRANSFORM_PROVIDER_FAILED"&&creditRelease?.released!==true)){
     const quarantineCode=code==="VIDEO_TRANSFORM_PROVIDER_FAILED"?"VIDEO_TRANSFORM_CUSTOMER_RESOLUTION_REQUIRED":code;
     const quarantineMessage=code==="VIDEO_TRANSFORM_PROVIDER_FAILED"&&creditRelease?.released!==true
      ?message+" Final provider cost is recorded; the non-zero customer-credit hold requires explicit review."
      :message;
     const quarantined=await queue.quarantine(job.id,workerId,job.lease_token,{code:quarantineCode,message:quarantineMessage});
     if(quarantined!==true)return {claimed:true,finished:false,reason:"lease_lost",jobId:job.id};
     onEvent({type:"video.transformation.quarantined",jobId:job.id,code:quarantineCode});
     return {claimed:true,finished:true,status:"blocked",jobId:job.id,reason:quarantineCode};
    }
    if(error?.retryable===true||RETRYABLE.has(code)){
     const delay=Number.isInteger(error?.retryAfterSeconds)&&error.retryAfterSeconds>=5&&error.retryAfterSeconds<=900?error.retryAfterSeconds:deferSeconds;
     const deferred=await queue.defer(job.id,workerId,job.lease_token,delay,{code,message});
     if(deferred!==true)return {claimed:true,finished:false,reason:"lease_lost",jobId:job.id};
     onEvent({type:"video.transformation.deferred",jobId:job.id,code,delaySeconds:delay});
     return {claimed:true,finished:true,status:"queued",jobId:job.id,reason:code};
    }
    await assertQueueLease();
    const finished=await queue.finish(job.id,workerId,"failed",null,{code,message},job.lease_token);
    if(finished!==true)return {claimed:true,finished:false,reason:"lease_lost",jobId:job.id};
    onEvent({type:"video.transformation.failed",jobId:job.id,code});
    return {claimed:true,finished:true,status:"failed",jobId:job.id,error:{code,message}};
   }finally{
    clearIntervalImpl(heartbeat);
    if(heartbeatError)onEvent({type:"video.transformation.heartbeat_error",jobId:job.id});
   }
  }finally{active=false;}
 }
 return Object.freeze({
  runCycle,
  async recoverExpired(limit=100){return queue.recover(limit);},
  listSupported:()=>Object.freeze(Object.keys(adapters))
 });
}
