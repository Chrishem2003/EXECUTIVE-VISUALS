const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const object=value=>value!==null&&typeof value==="object"&&!Array.isArray(value);
const fail=(message,code)=>Object.assign(new Error(message),{code,blocked:true});

export function createNeonWorkflowHeyGenTranslationLifecycle({
 gateway,repository,ingestVideoOutput,publishTranslationSubtitle,resolveActualCost,settleOperation
}={}){
 const required={gateway,repository,ingestVideoOutput,resolveActualCost,settleOperation};
 for(const [name,value] of Object.entries(required))if(!value||typeof value!=="object"&&typeof value!=="function")throw new TypeError("HeyGen translation lifecycle requires "+name+".");
 if(typeof gateway.getTranslation!=="function")throw new TypeError("HeyGen translation lifecycle gateway is missing getTranslation.");
 for(const name of ["getTask","getTasksByNode","checkpointOutput","finishCompletion","finishNodeSettlement"])if(typeof repository[name]!=="function")throw new TypeError("HeyGen translation lifecycle repository is missing "+name+".");
 if(publishTranslationSubtitle!==null&&publishTranslationSubtitle!==undefined&&typeof publishTranslationSubtitle!=="function")throw new TypeError("publishTranslationSubtitle must be a function when configured.");
 if(typeof gateway.downloadTranslationCaption!=="function"&&typeof gateway.downloadProofreadSrt!=="function")throw new TypeError("HeyGen translation lifecycle gateway requires bounded subtitle download.");

 async function completeClaimedTranslation({lease,workerId,leaseSeconds=90,signal,onLease=()=>{}}={}){
  if(!object(lease)||!UUID.test(String(lease.taskId||""))||!UUID.test(String(lease.ownerId||""))||
   !UUID.test(String(lease.projectScopeId||""))||!UUID.test(String(lease.claimToken||""))||
   typeof lease.providerTranslationId!=="string"||!lease.providerTranslationId.trim()||
   typeof workerId!=="string"||!workerId.trim()||workerId.length>128)
   throw fail("HeyGen translation completion requires a valid tenant-scoped task lease.","HEYGEN_TRANSLATION_LEASE_INVALID");
  if(signal?.aborted)throw fail("HeyGen translation completion was cancelled before reconciliation.","HEYGEN_TRANSLATION_CANCELLED");
  const task=await repository.getTask({providerTranslationId:lease.providerTranslationId,ownerId:lease.ownerId,projectId:lease.projectScopeId});
  if(!object(task)||task.provider!=="heygen"||task.ownerId!==lease.ownerId||task.projectScopeId!==lease.projectScopeId||
   task.providerTranslationId!==lease.providerTranslationId||!task.reservationId||!Number.isFinite(Number(task.maximumUsd)))
   throw fail("HeyGen translation task is unauthorized or lacks its original financial reservation.","HEYGEN_TRANSLATION_TASK_FORBIDDEN");
  const releaseLease=()=>{try{onLease(null);}catch{}};
  const replayResult=current=>Object.freeze({status:"completed",provider:"heygen",model:"video-translation",
   translationId:current.providerTranslationId,targetLanguage:current.targetLanguage,assetId:current.outputAssetId,
   subtitleAssetId:current.subtitleAssetId||null,settled:true,replayed:true,actualAmount:current.actualAmount,
   currency:current.currency,evidenceId:current.evidenceId,evidenceReference:current.evidenceReference,
   settlementId:current.nodeSettlementId,settlementReference:current.nodeSettlementReference,nodeActualAmount:current.nodeActualAmount});
  if(task.state==="completed"&&task.outputAssetId&&task.nodeSettlementId)return replayResult(task);
  try{onLease(Object.freeze({...lease,workerId,leaseSeconds}));}
  catch{throw fail("HeyGen translation worker could not register its completion heartbeat.","HEYGEN_TRANSLATION_LEASE_INVALID");}
  const ensureLease=()=>{if(signal?.aborted)throw fail("HeyGen translation completion lease was lost or cancelled.","HEYGEN_TRANSLATION_LEASE_LOST");};
  let assetId=UUID.test(String(task.outputAssetId||""))?task.outputAssetId:null;
  let subtitleAssetId=UUID.test(String(task.subtitleAssetId||""))?task.subtitleAssetId:null;
  let evidence=assetId&&typeof task.evidenceId==="string"&&typeof task.evidenceReference==="string"&&
   task.currency==="USD"&&Number.isFinite(Number(task.actualAmount))
   ?{amount:Number(task.actualAmount),currency:"USD",evidenceId:task.evidenceId,evidenceReference:task.evidenceReference}:null;
  let outputIngested=Boolean(evidence);
  try{
   if(!outputIngested){
    ensureLease();
    const providerTask=await gateway.getTranslation({translationId:task.providerTranslationId});
    ensureLease();
    if(providerTask.status==="failed"){
     await repository.finishCompletion({...lease,workerId,state:"reconciliation_required",errorCode:providerTask.failureCode||"HEYGEN_TRANSLATION_PROVIDER_FAILED"});
     releaseLease();
     return Object.freeze({status:"failed",provider:"heygen",translationId:task.providerTranslationId,settled:false,financialState:"reconciliation_required"});
    }
    if(providerTask.status!=="completed"){
     await repository.finishCompletion({...lease,workerId,state:"processing"});
     releaseLease();
     return Object.freeze({status:"processing",provider:"heygen",translationId:task.providerTranslationId});
    }
    if(!providerTask.videoUrl){
     await repository.finishCompletion({...lease,workerId,state:"reconciliation_required",errorCode:"HEYGEN_TRANSLATION_OUTPUT_URL_MISSING"});
     releaseLease();
     return Object.freeze({status:"reconciliation_required",provider:"heygen",translationId:task.providerTranslationId,financialState:"reconciliation_required"});
    }
    if(!assetId){
     const ingested=await ingestVideoOutput({url:providerTask.videoUrl,ownerId:task.ownerId,projectId:task.projectScopeId,
      jobId:task.jobId,runId:task.runId,nodeId:task.nodeId,sourceAssetId:task.sourceAssetId,
      provider:"heygen",model:"video-translation",providerTaskId:task.providerTranslationId,targetLanguage:task.targetLanguage,
      requestHash:task.requestHash,idempotencyKey:"heygen:translation:video:"+task.providerTranslationId});
     ensureLease();
     if(!object(ingested)||!UUID.test(String(ingested.assetId||"")))throw fail("Translated video was not ingested as a private tenant-scoped asset.","HEYGEN_TRANSLATION_PRIVATE_ASSET_REQUIRED");
     assetId=ingested.assetId;
    }
    if(providerTask.captionUrl&&!subtitleAssetId){
     if(typeof publishTranslationSubtitle!=="function")throw fail("HeyGen returned captions but private caption ingestion is not configured.","HEYGEN_TRANSLATION_CAPTION_INGESTION_REQUIRED");
     const subtitles=await (gateway.downloadTranslationCaption||gateway.downloadProofreadSrt).call(gateway,{url:providerTask.captionUrl});
     ensureLease();
     const published=await publishTranslationSubtitle({ownerId:task.ownerId,projectId:task.projectScopeId,jobId:task.jobId,
      runId:task.runId,nodeId:task.nodeId,sourceAssetId:task.sourceAssetId,providerTranslationId:task.providerTranslationId,
      targetLanguage:task.targetLanguage,buffer:subtitles.buffer,mediaType:subtitles.mediaType||"application/x-subrip",
      extension:"srt",idempotencyKey:"heygen:translation:subtitle:"+task.providerTranslationId,
      metadata:{provider:"heygen",operation:"video.translate.subtitles",targetLanguage:task.targetLanguage,requestHash:task.requestHash}});
     if(!object(published)||!UUID.test(String(published.assetId||"")))throw fail("Translated captions were not ingested as a private tenant-scoped asset.","HEYGEN_TRANSLATION_CAPTION_ASSET_REQUIRED");
     subtitleAssetId=published.assetId;
    }
    ensureLease();
    await repository.checkpointOutput({...lease,workerId,assetId,subtitleAssetId});
    evidence=await resolveActualCost({ownerId:task.ownerId,projectId:task.projectScopeId,
     job:{id:task.jobId},run:{id:task.runId},node:{id:task.nodeId},provider:"heygen",model:"video-translation",
     operation:"video.translate",providerReceipt:{translationId:task.providerTranslationId,status:"completed",
      targetLanguage:task.targetLanguage,assetId,subtitleAssetId},
     usage:{referenceVideoSeconds:Number(task.sourceVideoSeconds),targetLanguage:task.targetLanguage},
     reservationId:task.reservationId,maximumUsd:Number(task.maximumUsd)});
    if(!object(evidence)||evidence.currency!=="USD"||!Number.isFinite(evidence.amount)||evidence.amount<0||
     evidence.amount>Number(task.maximumUsd)+0.000001||typeof evidence.evidenceId!=="string"||!evidence.evidenceId.trim()||
     typeof evidence.evidenceReference!=="string"||!evidence.evidenceReference.trim())
     throw fail("HeyGen translation lacks authoritative actual-cost evidence within its approved ceiling.","HEYGEN_TRANSLATION_COST_EVIDENCE_INVALID");
   }
   ensureLease();
   await repository.finishCompletion({...lease,workerId,state:"output_ingested",actualAmount:evidence.amount,currency:"USD",
    evidenceType:"provider_task_receipt",evidenceId:evidence.evidenceId,evidenceReference:evidence.evidenceReference,
    providerTaskId:task.providerTranslationId});
   outputIngested=true;
   releaseLease();

   const tasks=await repository.getTasksByNode({runId:task.runId,nodeId:task.nodeId,ownerId:task.ownerId,projectId:task.projectScopeId});
   const expected=Number(task.targetLanguageCount||tasks[0]?.targetLanguageCount);
   if(!Number.isInteger(expected)||expected<1||expected>12||tasks.length>expected||
    tasks.some(row=>row.ownerId!==task.ownerId||row.projectScopeId!==task.projectScopeId||row.runId!==task.runId||
     row.nodeId!==task.nodeId||row.reservationId!==task.reservationId||Number(row.targetLanguageCount)!==expected))
    throw fail("HeyGen translation node tasks do not match their immutable language request or approved reservation.","HEYGEN_TRANSLATION_TASK_SET_INVALID");
   if(tasks.some(row=>row.state==="reconciliation_required")){
    await repository.finishCompletion({...lease,workerId,state:"reconciliation_required",errorCode:"HEYGEN_TRANSLATION_NODE_RECONCILIATION_REQUIRED"});
    releaseLease();
    return Object.freeze({status:"reconciliation_required",provider:"heygen",translationId:task.providerTranslationId,
     targetLanguage:task.targetLanguage,assetId,subtitleAssetId,settled:false,financialState:"reconciliation_required"});
   }
   if(tasks.length<expected||tasks.some(row=>!["output_ingested","completed"].includes(row.state)||
    !UUID.test(String(row.outputAssetId||""))||row.currency!=="USD"||!Number.isFinite(Number(row.actualAmount))||
    typeof row.evidenceId!=="string"||typeof row.evidenceReference!=="string"))
    return Object.freeze({status:"output_ingested",provider:"heygen",translationId:task.providerTranslationId,
     targetLanguage:task.targetLanguage,assetId,subtitleAssetId,settled:false,financialState:"reserved"});
   if(tasks.every(row=>row.state==="completed")){
    const current=tasks.find(row=>row.providerTranslationId===task.providerTranslationId)||task;
    return replayResult(current);
   }
   const nodeActualAmount=tasks.reduce((sum,row)=>sum+Number(row.actualAmount),0);
   if(!Number.isFinite(nodeActualAmount)||nodeActualAmount<0||nodeActualAmount>Number(task.maximumUsd)+0.000001)
    throw fail("Aggregate HeyGen translation cost exceeds the single approved multilingual workflow reservation.","HEYGEN_TRANSLATION_NODE_COST_EXCEEDS_RESERVATION");
   const nodeEvidenceIds=tasks.map(row=>row.evidenceId).sort();
   const nodeEvidenceReferences=tasks.map(row=>row.evidenceReference).sort();
   const settlement=await settleOperation({ownerId:task.ownerId,projectId:task.projectScopeId,job:{id:task.jobId},run:{id:task.runId},
    node:{id:task.nodeId},idempotencyKey:"workflow:"+task.runId+":"+task.nodeId,
    provider:"heygen",model:"video-translation",operation:"video.translate",reservationId:task.reservationId,
    providerTaskIds:tasks.map(row=>row.providerTaskId),outputAssetIds:tasks.map(row=>row.outputAssetId),
    subtitleAssetIds:tasks.map(row=>row.subtitleAssetId).filter(Boolean),actualAmount:nodeActualAmount,currency:"USD",
    evidenceIds:nodeEvidenceIds,evidenceReferences:nodeEvidenceReferences});
   const settlementId=settlement?.settlementId||settlement?.id||settlement?.evidenceId||null;
   const settlementReference=settlement?.settlementReference||settlement?.reference||settlement?.evidenceReference||null;
   if(!object(settlement)||settlement.settled!==true||typeof settlementId!=="string"||!settlementId.trim()||
    typeof settlementReference!=="string"||!settlementReference.trim())
    throw fail("HeyGen translations are privately ingested but aggregate node settlement is not durably confirmed.","HEYGEN_TRANSLATION_SETTLEMENT_REQUIRED");
   const finalized=await repository.finishNodeSettlement({runId:task.runId,nodeId:task.nodeId,ownerId:task.ownerId,
    projectId:task.projectScopeId,settlementId,settlementReference,actualAmount:nodeActualAmount,currency:"USD"});
   if(finalized!==true)throw fail("Aggregate HeyGen settlement was reported but the tenant-scoped node journal did not finalize.","HEYGEN_TRANSLATION_NODE_SETTLEMENT_JOURNAL_FAILED");
   return Object.freeze({status:"completed",provider:"heygen",model:"video-translation",translationId:task.providerTranslationId,
    targetLanguage:task.targetLanguage,assetId,subtitleAssetId,settled:true,settlementId,settlementReference,
    nodeActualAmount,currency:"USD",evidenceIds:Object.freeze(nodeEvidenceIds)});
  }catch(error){
   if(!signal?.aborted&&error?.code!=="HEYGEN_TRANSLATION_LEASE_LOST"&&!outputIngested){
    try{await repository.finishCompletion({...lease,workerId,state:"reconciliation_required",errorCode:error?.code||"HEYGEN_TRANSLATION_COMPLETION_FAILED"});releaseLease();}catch{}
   }
   throw error;
  }
 }
 async function renewTranslationCompletion(lease){return repository.renewCompletion(lease);}
 return Object.freeze({provider:"heygen",completeClaimedTranslation,renewTranslationCompletion});
}
