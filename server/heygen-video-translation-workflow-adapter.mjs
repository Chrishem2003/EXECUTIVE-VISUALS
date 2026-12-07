import {createHash} from "node:crypto";

const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const object=value=>value!==null&&typeof value==="object"&&!Array.isArray(value);
const fail=(message,code)=>Object.assign(new Error(message),{code,blocked:true});
const hash=value=>createHash("sha256").update(JSON.stringify(value)).digest("hex");
const bounded=(value,label,max)=>{if(typeof value!=="string"||!value.trim()||value.length>max)throw fail(label+" is invalid.","HEYGEN_TRANSLATION_INPUT_INVALID");return value.trim();};

/**
 * Governed asynchronous HeyGen localization workflow adapter.
 * Financial approval and durable task persistence are injected and mandatory.
 * It never exposes the short-lived source URL or submits a second job after an
 * ambiguous prior submission.
 */
export function createHeyGenVideoTranslationWorkflowAdapter({
 gateway,authorizeJob,verifyEstimate,beginOperation,markSubmitting,recordSubmission,
 recordTranslationTasks=null,getExistingTranslationTasks=null,repository=null,resolveSourceAsset,markTranslationReconciliation,completionLifecycle=null
}={}){
 const resolvedRecordTranslationTasks=recordTranslationTasks||(
  repository&&typeof repository.registerTask==="function"
   ?async input=>{
     const rows=await Promise.all(input.translationIds.map((providerTranslationId,index)=>repository.registerTask({
      runId:input.run.id,jobId:input.job.id,nodeId:input.node.id,ownerId:input.ownerId,projectId:input.projectId,
      sourceAssetId:input.sourceAssetId,providerTranslationId,targetLanguage:input.targetLanguages[index],
      sourceVideoSeconds:input.sourceDurationSeconds,targetLanguageCount:input.targetLanguages.length,requestHash:input.requestHash,maximumUsd:input.maximumUsd
     })));
     return{recorded:rows.length===input.translationIds.length&&rows.every(row=>row?.recorded===true),
      translationIds:input.translationIds,reservationId:input.reservationId||null};
    }:null);
 const resolvedGetExistingTranslationTasks=getExistingTranslationTasks||(
  repository&&typeof repository.getTasksByNode==="function"
   ?input=>repository.getTasksByNode(input):null);
 const required={gateway,authorizeJob,verifyEstimate,beginOperation,markSubmitting,recordSubmission,
  recordTranslationTasks:resolvedRecordTranslationTasks,getExistingTranslationTasks:resolvedGetExistingTranslationTasks,
  resolveSourceAsset,markTranslationReconciliation};
 for(const [name,value] of Object.entries(required))if(!value||typeof value!=="object"&&typeof value!=="function")throw new TypeError("HeyGen translation workflow adapter requires "+name+".");
 for(const name of ["createTranslation","createProofread","getTranslation","getProofread","getProofreadSrt","updateProofreadSrt","generateFromProofread"])if(typeof gateway[name]!=="function")throw new TypeError("HeyGen translation gateway is missing "+name+".");
 for(const name of Object.keys(required))if(name!=="gateway"&&typeof required[name]!=="function")throw new TypeError("HeyGen translation workflow adapter requires "+name+" callback.");
 if(completionLifecycle!==null&&(!object(completionLifecycle)||typeof completionLifecycle.completeClaimedTranslation!=="function"||typeof completionLifecycle.renewTranslationCompletion!=="function"))
  throw new TypeError("HeyGen translation completion lifecycle must provide lease-fenced completion and renewal.");
 async function createTranslation({ownerId,projectId,job,run,node,sourceAssetId,targetLanguages,inputLanguage,mode="speed",sourceDurationSeconds,estimate,financialContext,signal,idempotencyKey,onSubmitting}={}){
  if(!UUID.test(String(ownerId||""))||!UUID.test(String(projectId||""))||!object(job)||!object(run)||!object(node)||
   job.owner_id!==ownerId||job.project_id!==projectId||run.ownerId!==ownerId||run.projectId!==projectId||
   idempotencyKey!=="workflow:"+run.id+":"+node.id)
   throw fail("HeyGen translation requires matching canonical tenant and immutable workflow identity.","HEYGEN_TRANSLATION_SCOPE_INVALID");
  if(signal?.aborted)throw fail("HeyGen translation was cancelled before submission.","HEYGEN_TRANSLATION_CANCELLED");
  const languages=Array.isArray(targetLanguages)?targetLanguages.map(value=>typeof value==="string"?value.trim():value):[];
  const config=object(node.config)?node.config:{};
  const normalizedInputLanguage=typeof inputLanguage==="string"?inputLanguage.trim()||null:null;
  const normalizedBrandGlossaryId=typeof config.brandGlossaryId==="string"?config.brandGlossaryId.trim()||null:null;
  const normalizedTitle=typeof config.title==="string"?config.title.trim()||null:null;
  const request={sourceAssetId:bounded(sourceAssetId,"Private source asset ID",160),targetLanguages:languages,
   inputLanguage:normalizedInputLanguage,mode,translateAudioOnly:config.translateAudioOnly===true,
   speakerCount:config.speakerCount??null,brandGlossaryId:normalizedBrandGlossaryId,title:normalizedTitle,
   enableDynamicDuration:config.enableDynamicDuration!==false,removeBackgroundMusic:config.removeBackgroundMusic===true,
   enhanceSpeech:config.enhanceSpeech===true,keepSameFormat:config.keepSameFormat===true,
   startTime:config.startTime??null,endTime:config.endTime??null,sourceDurationSeconds:Number(sourceDurationSeconds??config.sourceDurationSeconds)};
  if(!Number.isFinite(request.sourceDurationSeconds)||request.sourceDurationSeconds<2||request.sourceDurationSeconds>18000)
   throw fail("HeyGen translation quote requires a verified source duration between 2 seconds and 5 hours.","HEYGEN_TRANSLATION_SOURCE_DURATION_REQUIRED");
  const requestHash=hash(request);
  const approved=await verifyEstimate({estimate,financialContext,ownerId,projectId,job,run,node,provider:"heygen",model:"video-translation",operation:"video.translate",requestHash,usage:{referenceVideoSeconds:request.sourceDurationSeconds*languages.length}});
  if(!object(approved)||approved.verified!==true||approved.currency!=="USD"||!Number.isFinite(approved.maximumUsd)||approved.maximumUsd<=0||
   typeof approved.requestHash!=="string"||!/^[a-f0-9]{64}$/.test(approved.requestHash)||approved.requestHash!==requestHash)
   throw fail("HeyGen translation requires a verified USD quote and approved maximum before provider submission.","HEYGEN_TRANSLATION_QUOTE_UNVERIFIED");
  if(await authorizeJob({ownerId,projectId,jobId:job.id,run,node,financialContext,provider:"heygen",model:"video-translation",operation:"video.translate"})!==true)
   throw fail("Owner/project authorization denied HeyGen translation.","HEYGEN_TRANSLATION_AUTHORIZATION_DENIED");
  const existingResult=await resolvedGetExistingTranslationTasks({runId:run.id,nodeId:node.id,ownerId,projectId});
  let existing=existingResult;
  if(Array.isArray(existingResult)){
   if(existingResult.length===0)existing=null;
   else{
    const byLanguage=new Map(existingResult.map(row=>[row.targetLanguage,row]));
    if(existingResult.length!==languages.length||languages.some(language=>!byLanguage.has(language)))
     throw fail("Existing HeyGen translation task set does not match the requested target languages.","HEYGEN_TRANSLATION_IDEMPOTENCY_CONFLICT");
    const rows=languages.map(language=>byLanguage.get(language));
    if(rows.some(row=>row.provider!=="heygen"||row.ownerId!==ownerId||row.projectScopeId!==projectId||
      row.requestHash!==approved.requestHash||row.sourceAssetId!==sourceAssetId))
     throw fail("Existing HeyGen translation tasks conflict with this immutable workflow node.","HEYGEN_TRANSLATION_IDEMPOTENCY_CONFLICT");
    if(rows.some(row=>row.state==="reconciliation_required"))
     throw fail("An earlier HeyGen translation task requires financial reconciliation before retrying.","HEYGEN_TRANSLATION_RECONCILIATION_REQUIRED");
    existing={provider:"heygen",ownerId,projectScopeId:projectId,requestHash:approved.requestHash,sourceAssetId,
     targetLanguages:languages,translationIds:rows.map(row=>row.providerTranslationId),rows,
     state:rows.every(row=>row.state==="completed")?"completed":"submitted"};
   }
  }
  if(existing){
   if(!object(existing)||existing.provider!=="heygen"||existing.ownerId!==ownerId||existing.projectScopeId!==projectId||
    existing.requestHash!==approved.requestHash||existing.sourceAssetId!==sourceAssetId||
    JSON.stringify(existing.targetLanguages)!==JSON.stringify(languages))
    throw fail("Existing HeyGen translation tasks conflict with this immutable workflow node.","HEYGEN_TRANSLATION_IDEMPOTENCY_CONFLICT");
   if(existing.state==="reconciliation_required"||existing.state==="submitting")
    throw fail("An earlier HeyGen translation submission is ambiguous; reconcile it before retrying.","HEYGEN_TRANSLATION_RECONCILIATION_REQUIRED");
   if(existing.state==="completed"&&Array.isArray(existing.rows)&&existing.rows.every(row=>row.outputAssetId&&row.evidenceId&&row.evidenceReference&&row.nodeSettlementId&&row.nodeSettlementReference&&Number.isFinite(Number(row.nodeActualAmount)))){
    return Object.freeze({provider:"heygen",status:"completed",model:"video-translation",operation:"video.translate",
     translationIds:Object.freeze(existing.translationIds),targetLanguages:Object.freeze(existing.targetLanguages),
     assetIds:Object.freeze(existing.rows.map(row=>row.outputAssetId)),subtitleAssetIds:Object.freeze(existing.rows.map(row=>row.subtitleAssetId||null)),
     actualAmounts:Object.freeze(existing.rows.map(row=>Number(row.actualAmount))),evidenceIds:Object.freeze(existing.rows.map(row=>row.evidenceId)),
     evidenceReferences:Object.freeze(existing.rows.map(row=>row.evidenceReference)),
     settlementId:existing.rows[0].nodeSettlementId,settlementReference:existing.rows[0].nodeSettlementReference,
     actualAmount:Number(existing.rows[0].nodeActualAmount),currency:"USD",
     settled:true,submissionState:"completed",financialState:"settled",replayed:true});
   }
   return Object.freeze({provider:"heygen",status:"queued",model:"video-translation",operation:"video.translate",
    translationIds:Object.freeze(existing.translationIds||[]),targetLanguages:Object.freeze(existing.targetLanguages||languages),
    submissionState:"submitted",financialState:"reserved",replayed:true});
  }
  const prior=await beginOperation({ownerId,projectId,jobId:job.id,runId:run.id,nodeId:node.id,financialContext,idempotencyKey,
   requestHash:approved.requestHash,maximumUsd:approved.maximumUsd,provider:"heygen",model:"video-translation",operation:"video.translate"});
  if(object(prior)&&prior.state==="completed"&&object(prior.result))return prior.result;
  if(!object(prior)||prior.state!=="new")throw fail("HeyGen translation request requires a newly reserved, immutable provider budget reservation before submission.","HEYGEN_TRANSLATION_RECONCILIATION_REQUIRED");
  const source=await resolveSourceAsset({assetId:sourceAssetId,ownerId,projectId,requireShortLivedUrl:true});
  const expiresAt=Date.parse(source?.expiresAt||"");
  if(!object(source)||source.verified!==true||typeof source.url!=="string"||!Number.isFinite(source.durationSeconds)||
   source.durationSeconds<2||source.durationSeconds>18000||Math.abs(source.durationSeconds-request.sourceDurationSeconds)>0.05||
   !Number.isFinite(expiresAt)||expiresAt<=Date.now()||expiresAt>Date.now()+15*60*1000)
   throw fail("HeyGen translation requires a verified private source asset and duration metadata.","HEYGEN_TRANSLATION_SOURCE_INVALID");
  if(signal?.aborted)throw fail("HeyGen translation was cancelled before provider submission.","HEYGEN_TRANSLATION_CANCELLED");
  const marked=await markSubmitting({ownerId,projectId,jobId:job.id,runId:run.id,nodeId:node.id,financialContext,idempotencyKey,
   requestHash:approved.requestHash,provider:"heygen",model:"video-translation",operation:"video.translate"});
  if(!object(marked)||marked.recorded!==true)throw fail("Durable pre-submission journal could not be confirmed; HeyGen translation is blocked.","HEYGEN_TRANSLATION_JOURNAL_REQUIRED");
  if(typeof onSubmitting==="function")await onSubmitting({provider:"heygen",model:"video-translation",operation:"video.translate",requestHash:approved.requestHash});
  let submitted;
  try{
   submitted=await gateway.createTranslation({videoUrl:source.url,targetLanguages:languages,inputLanguage:request.inputLanguage||undefined,mode,
    translateAudioOnly:request.translateAudioOnly,speakerCount:request.speakerCount||undefined,
    title:request.title||undefined,brandGlossaryId:request.brandGlossaryId||undefined,
    enableDynamicDuration:request.enableDynamicDuration,removeBackgroundMusic:request.removeBackgroundMusic,enhanceSpeech:request.enhanceSpeech,
    keepSameFormat:request.keepSameFormat,startTime:request.startTime??undefined,endTime:request.endTime??undefined,idempotencyKey});
  }catch(error){
   if(["HEYGEN_TRANSLATION_TIMEOUT","HEYGEN_TRANSLATION_UNAVAILABLE","HEYGEN_TRANSLATION_SERVER_ERROR","HEYGEN_TRANSLATION_REQUEST_IN_PROGRESS",
    "HEYGEN_TRANSLATION_RESPONSE_INVALID","HEYGEN_TRANSLATION_RESPONSE_TOO_LARGE","HEYGEN_TRANSLATION_RECEIPT_INVALID"].includes(error?.code)){
    await markTranslationReconciliation({ownerId,projectId,job,run,node,provider:"heygen",model:"video-translation",operation:"video.translate",
     requestHash:approved.requestHash,errorCode:error.code});
   }
   throw error;
  }
  let receipt;
  try{
   receipt=await recordSubmission({ownerId,projectId,job,run,node,financialContext,idempotencyKey,provider:"heygen",model:"video-translation",
    operation:"video.translate",requestHash:approved.requestHash,providerTranslationIds:submitted.translationIds,targetLanguages:languages});
  }catch(error){
   await markTranslationReconciliation({ownerId,projectId,job,run,node,provider:"heygen",model:"video-translation",operation:"video.translate",
    requestHash:approved.requestHash,translationIds:submitted.translationIds,errorCode:"HEYGEN_TRANSLATION_RECEIPT_WRITE_FAILED"});
   throw fail("HeyGen created translation tasks but the provider receipt journal write failed; reconcile before retrying.","HEYGEN_TRANSLATION_RECEIPT_REQUIRED");
  }
  if(!object(receipt)||receipt.recorded!==true){
   await markTranslationReconciliation({ownerId,projectId,job,run,node,provider:"heygen",model:"video-translation",operation:"video.translate",
    requestHash:approved.requestHash,translationIds:submitted.translationIds,errorCode:"HEYGEN_TRANSLATION_RECEIPT_REQUIRED"});
   throw fail("HeyGen created translation tasks but the provider receipt journal was not confirmed; reconcile before retrying.","HEYGEN_TRANSLATION_RECEIPT_REQUIRED");
  }
  let journal;
  try{
   journal=await resolvedRecordTranslationTasks({ownerId,projectId,job,run,node,financialContext,sourceAssetId,sourceDurationSeconds:source.durationSeconds,
    requestHash:approved.requestHash,maximumUsd:approved.maximumUsd,reservationId:receipt.reservationId||prior.reservationId||null,
    translationIds:submitted.translationIds,targetLanguages:languages,provider:"heygen",model:"video-translation",operation:"video.translate"});
  }catch(error){
   await markTranslationReconciliation({ownerId,projectId,job,run,node,provider:"heygen",model:"video-translation",operation:"video.translate",
    requestHash:approved.requestHash,translationIds:submitted.translationIds,errorCode:"HEYGEN_TRANSLATION_TASK_JOURNAL_WRITE_FAILED"});
   throw fail("HeyGen tasks were submitted but the per-language task journal write failed; reconcile before retrying.","HEYGEN_TRANSLATION_TASK_JOURNAL_REQUIRED");
  }
  if(!object(journal)||journal.recorded!==true||!Array.isArray(journal.translationIds)||
   JSON.stringify([...journal.translationIds].sort())!==JSON.stringify([...submitted.translationIds].sort())){
   await markTranslationReconciliation({ownerId,projectId,job,run,node,provider:"heygen",model:"video-translation",operation:"video.translate",
    requestHash:approved.requestHash,translationIds:submitted.translationIds,errorCode:"HEYGEN_TRANSLATION_TASK_JOURNAL_REQUIRED"});
   throw fail("HeyGen translation jobs were submitted but their per-language durable task journal is incomplete; reconcile before retrying.","HEYGEN_TRANSLATION_TASK_JOURNAL_REQUIRED");
  }
  return Object.freeze({provider:"heygen",status:"queued",model:"video-translation",operation:"video.translate",
   translationIds:Object.freeze(submitted.translationIds),targetLanguages:Object.freeze(languages),sourceAssetId,
   submissionState:"submitted",financialState:"reserved",reservationId:journal.reservationId||receipt.reservationId||null});
 }
 return Object.freeze({
  provider:"heygen",supported:true,createTranslation,
  ...(completionLifecycle?{completeTranslation:completionLifecycle.completeClaimedTranslation,completeClaimedTranslation:completionLifecycle.completeClaimedTranslation,renewTranslationCompletion:completionLifecycle.renewTranslationCompletion}:{}),
  getTranslation:input=>gateway.getTranslation(input.translationId),
  createProofread:input=>gateway.createProofread(input),
  getProofread:input=>gateway.getProofread(input.proofreadId),
  getProofreadSrt:input=>gateway.getProofreadSrt(input.proofreadId),
  updateProofreadSrt:input=>gateway.updateProofreadSrt(input),
  generateFromProofread:input=>gateway.generateFromProofread(input)
 });
}
