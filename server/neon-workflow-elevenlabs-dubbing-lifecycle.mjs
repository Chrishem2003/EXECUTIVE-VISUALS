const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const object=value=>value!==null&&typeof value==="object"&&!Array.isArray(value);
const fail=(message,code)=>Object.assign(new Error(message),{code,blocked:true});
const requiredId=(value,label)=>{if(typeof value!=="string"||!value.trim()||value.length>160)throw fail(label+" is invalid.","ELEVENLABS_DUBBING_SCOPE_INVALID");return value;};

/**
 * Lease-fenced completion for already-approved ElevenLabs dubbing projects.
 * It never creates or retries a provider task. Signed provider URLs are
 * downloaded immediately and only private internal asset IDs leave this module.
 */
export function createNeonWorkflowElevenLabsDubbingLifecycle({
 gateway,getDubbingTask,claimDubbingCompletion,renewDubbingLease,
 checkpointDubbingOutput,markDubbingState,publishDubbingAudio,publishDubbingSubtitles,
 resolveActualCost,settleOperation
}={}){
 const required={gateway,getDubbingTask,claimDubbingCompletion,renewDubbingLease,checkpointDubbingOutput,markDubbingState,publishDubbingAudio,resolveActualCost,settleOperation};
 for(const [name,value] of Object.entries(required))if(!value||typeof value!=="object"&&typeof value!=="function")throw new TypeError("Dubbing lifecycle requires "+name+".");
 for(const name of ["getDubbingProject","getDubbingLanguage","downloadDubbingOutput"])if(typeof gateway[name]!=="function")throw new TypeError("Dubbing lifecycle gateway is missing "+name+".");
 for(const name of ["getDubbingTask","claimDubbingCompletion","renewDubbingLease","checkpointDubbingOutput","markDubbingState","publishDubbingAudio","resolveActualCost","settleOperation"])if(typeof required[name]!=="function")throw new TypeError("Dubbing lifecycle requires "+name+" callback.");
 if(publishDubbingSubtitles!==null&&publishDubbingSubtitles!==undefined&&typeof publishDubbingSubtitles!=="function")throw new TypeError("publishDubbingSubtitles must be a function when configured.");

 async function downloadWithFreshUrl({providerProjectId,providerLanguageId,kind,initialLanguage,outputKey,expectedRevision,lease,signal}={}){
  const outputUrl=initialLanguage?.outputs?.[outputKey];
  if(typeof outputUrl!=="string"||!outputUrl)throw fail("Completed dubbing output URL is missing.","ELEVENLABS_OUTPUT_URL_REJECTED");
  try{return await gateway.downloadDubbingOutput({url:outputUrl,kind});}
  catch(error){
   if(error?.code!=="ELEVENLABS_OUTPUT_URL_EXPIRED")throw error;
   if(signal?.aborted)throw fail("Dubbing output refresh was cancelled after lease loss.","ELEVENLABS_DUBBING_LEASE_LOST");
   const refreshed=await gateway.getDubbingLanguage({projectId:providerProjectId,languageId:providerLanguageId});
   if(!object(refreshed)||refreshed.status!=="completed"||refreshed.revision!==expectedRevision||
      refreshed.outputRevision!==expectedRevision||!refreshed.outputs||typeof refreshed.outputs[outputKey]!=="string"||!refreshed.outputs[outputKey])
    throw fail("Refreshed dubbing output receipt changed revision or is no longer complete; manual reconciliation is required.","ELEVENLABS_DUBBING_OUTPUT_STALE");
   if(signal?.aborted)throw fail("Dubbing output refresh was cancelled after lease loss.","ELEVENLABS_DUBBING_LEASE_LOST");
   return gateway.downloadDubbingOutput({url:refreshed.outputs[outputKey],kind});
  }
 }
 async function completeDubbing({projectId,languageId,ownerId,projectScopeId,workerId,leaseSeconds=90,onLease=()=>{},signal}={}){
  const providerProjectId=requiredId(projectId,"Provider project ID"),providerLanguageId=requiredId(languageId,"Provider language ID");
  if(!UUID.test(String(ownerId||""))||!UUID.test(String(projectScopeId||"")))throw fail("Dubbing completion requires canonical owner and project scope.","ELEVENLABS_DUBBING_SCOPE_INVALID");
  if(typeof workerId!=="string"||!workerId.trim()||workerId.length>128||!Number.isInteger(leaseSeconds)||leaseSeconds<15||leaseSeconds>900)throw fail("Dubbing completion worker lease is invalid.","ELEVENLABS_DUBBING_LEASE_INVALID");
  if(signal?.aborted)throw fail("Dubbing completion was cancelled before claim.","ELEVENLABS_DUBBING_CANCELLED");
  const task=await getDubbingTask({providerProjectId,providerLanguageId,ownerId,projectScopeId});
  if(!object(task)||task.provider!=="elevenlabs"||task.ownerId!==ownerId||task.projectScopeId!==projectScopeId||task.providerProjectId!==providerProjectId||task.providerLanguageId!==providerLanguageId||!task.reservationId)
   throw fail("Dubbing task is not authorized or lacks its original financial reservation.","ELEVENLABS_DUBBING_TASK_FORBIDDEN");
  if(task.state==="completed"&&task.outputAssetId)return Object.freeze({status:"completed",provider:"elevenlabs",projectId:providerProjectId,languageId:providerLanguageId,assetId:task.outputAssetId,subtitleAssetId:task.subtitleAssetId||null,settled:true,replayed:true,providerTaskId:task.providerTaskId,actualAmount:task.actualAmount,currency:task.currency,evidenceId:task.evidenceId,evidenceReference:task.evidenceReference});
  if(!["submitted","processing","output_ingested","reconciliation_required"].includes(task.state))throw fail("Dubbing task is not eligible for completion reconciliation.","ELEVENLABS_DUBBING_NOT_CLAIMABLE");
  const claim=await claimDubbingCompletion({providerProjectId,providerLanguageId,ownerId,projectScopeId,workerId,leaseSeconds});
  if(!object(claim)||claim.claimed!==true)return Object.freeze({status:"processing",projectId:providerProjectId,languageId:providerLanguageId,reason:"completion_lease_active"});
  if(typeof claim.claimToken!=="string"||!UUID.test(claim.claimToken))throw fail("Dubbing completion claim did not return a valid fencing token.","ELEVENLABS_DUBBING_LEASE_INVALID");
  const lease={providerProjectId,providerLanguageId,ownerId,projectScopeId,workerId,claimToken:claim.claimToken,leaseSeconds};
  try{onLease(Object.freeze({...lease}));}catch{throw fail("Dubbing completion worker could not register its lease heartbeat.","ELEVENLABS_DUBBING_LEASE_INVALID");}
  const ensureLease=()=>{if(signal?.aborted)throw fail("Dubbing completion lease was lost or cancelled.","ELEVENLABS_DUBBING_LEASE_LOST");};
  try{
   ensureLease();
   const [project,language]=await Promise.all([
    gateway.getDubbingProject({projectId:providerProjectId}),
    gateway.getDubbingLanguage({projectId:providerProjectId,languageId:providerLanguageId})
   ]);
   if(project.status==="failed"||language.status==="failed"){
    await markDubbingState({...lease,state:"reconciliation_required",errorCode:"ELEVENLABS_DUBBING_PROVIDER_FAILED",providerError:language.error||project.error||null});
    return Object.freeze({status:"failed",projectId:providerProjectId,languageId:providerLanguageId,settled:false,financialState:"reconciliation_required"});
   }
   if(language.status==="stale"||(language.status==="completed"&&language.outputRevision!==language.revision)){
    await markDubbingState({...lease,state:"reconciliation_required",errorCode:"ELEVENLABS_DUBBING_OUTPUT_STALE",providerRevision:language.revision,outputRevision:language.outputRevision});
    return Object.freeze({status:"stale",projectId:providerProjectId,languageId:providerLanguageId,financialState:"reconciliation_required"});
   }
   if(project.status!=="ready"||language.status!=="completed"||!language.outputs?.lossless_audio){
    await markDubbingState({...lease,state:"processing",providerProjectStatus:project.status,providerLanguageStatus:language.status});
    return Object.freeze({status:"processing",projectId:providerProjectId,languageId:providerLanguageId});
   }
   ensureLease();
   let assetId=claim.outputAssetId||task.outputAssetId||null;
   let subtitleAssetId=claim.subtitleAssetId||task.subtitleAssetId||null;
   if(!assetId){
    const audio=await downloadWithFreshUrl({providerProjectId,providerLanguageId,kind:"audio",initialLanguage:language,outputKey:"lossless_audio",expectedRevision:language.revision,lease,signal});
    ensureLease();
    const published=await publishDubbingAudio({ownerId,projectScopeId,projectId:projectScopeId,jobId:task.jobId,runId:task.runId,nodeId:task.nodeId,sourceAssetId:task.sourceAssetId,providerProjectId,providerLanguageId,buffer:audio.buffer,mediaType:audio.mediaType,extension:audio.extension,idempotencyKey:"elevenlabs:dubbing:audio:"+task.requestHash,metadata:{provider:"elevenlabs",operation:"dubbing.complete",sourceAssetId:task.sourceAssetId,targetLanguage:language.targetLanguage,requestHash:task.requestHash}});
    if(!object(published)||typeof published.assetId!=="string"||!published.assetId.trim())throw fail("Dubbed audio was not ingested as a private tenant-scoped asset.","ELEVENLABS_DUBBING_PRIVATE_ASSET_REQUIRED");
    assetId=published.assetId;
    ensureLease();
    await checkpointDubbingOutput({...lease,assetId,checkpoint:"audio_ingested"});
   }
   if(!subtitleAssetId&&language.outputs.subtitles){
    if(typeof publishDubbingSubtitles!=="function")throw fail("Dubbing subtitle output exists but private subtitle ingestion is not configured.","ELEVENLABS_DUBBING_SUBTITLE_INGESTION_REQUIRED");
    const subtitles=await downloadWithFreshUrl({providerProjectId,providerLanguageId,kind:"subtitle",initialLanguage:language,outputKey:"subtitles",expectedRevision:language.revision,lease,signal});
    ensureLease();
    const published=await publishDubbingSubtitles({ownerId,projectScopeId,projectId:projectScopeId,jobId:task.jobId,runId:task.runId,nodeId:task.nodeId,sourceAssetId:task.sourceAssetId,providerProjectId,providerLanguageId,text:subtitles.text,mediaType:subtitles.mediaType,extension:subtitles.extension,idempotencyKey:"elevenlabs:dubbing:subtitles:"+task.requestHash,metadata:{provider:"elevenlabs",operation:"dubbing.subtitles",sourceAssetId:task.sourceAssetId,targetLanguage:language.targetLanguage,requestHash:task.requestHash}});
    if(!object(published)||typeof published.assetId!=="string"||!published.assetId.trim())throw fail("Dubbed subtitles were not ingested as a private tenant-scoped asset.","ELEVENLABS_DUBBING_SUBTITLE_ASSET_REQUIRED");
    subtitleAssetId=published.assetId;
    ensureLease();
    await checkpointDubbingOutput({...lease,assetId,subtitleAssetId,checkpoint:"outputs_ingested"});
   }
   ensureLease();
   const providerTaskId=task.operation==="dubbing.language.regenerate"?providerProjectId+":"+providerLanguageId+":regeneration:"+task.runId+":"+task.nodeId:providerProjectId+":"+providerLanguageId;
   const evidence=await resolveActualCost({ownerId,projectId:projectScopeId,job:{id:task.jobId},run:{id:task.runId},node:{id:task.nodeId},providerTaskId,
    workerId:lease.workerId,leaseToken:lease.claimToken,task,provider:"elevenlabs",model:"dubbing_v2",operation:task.operation||"dubbing",
    providerReceipt:{projectId:providerProjectId,languageId:providerLanguageId,providerTaskId,status:"completed",revision:language.revision,outputRevision:language.outputRevision,audioAssetId:assetId,subtitleAssetId},
    usage:task.operation==="dubbing.language.regenerate"?{sourceAudioSeconds:Number(task.sourceAudioSeconds),billableAudioSeconds:Number(task.billableAudioSeconds),targetLanguage:language.targetLanguage}:{sourceAudioSeconds:Number(task.sourceAudioSeconds),targetLanguage:language.targetLanguage}});
   if(!object(evidence)||evidence.currency!=="USD"||!Number.isFinite(evidence.amount)||evidence.amount<0||!Number.isFinite(task.maximumUsd)||evidence.amount>task.maximumUsd+0.000001||typeof evidence.evidenceId!=="string"||!evidence.evidenceId.trim()||typeof evidence.evidenceReference!=="string"||!evidence.evidenceReference.trim())
    throw fail("Dubbing completion lacks authoritative actual-cost evidence within the approved ceiling.","ELEVENLABS_DUBBING_COST_EVIDENCE_INVALID");
   const settlement=await settleOperation({ownerId,projectId:projectScopeId,job:{id:task.jobId},run:{id:task.runId},node:{id:task.nodeId},idempotencyKey:"workflow:"+task.runId+":"+task.nodeId,provider:"elevenlabs",model:"dubbing_v2",operation:task.operation||"dubbing",providerTaskId,assetId,subtitleAssetId,actualAmount:evidence.amount,currency:evidence.currency,evidenceId:evidence.evidenceId,evidenceReference:evidence.evidenceReference});
   if(!object(settlement)||settlement.settled!==true)throw fail("Dubbed outputs are private but financial settlement remains unresolved.","ELEVENLABS_DUBBING_SETTLEMENT_REQUIRED");
   ensureLease();
   await markDubbingState({...lease,state:"completed",assetId,subtitleAssetId,settled:true,actualAmount:evidence.amount,currency:evidence.currency,evidenceType:"provider_task_receipt",evidenceId:evidence.evidenceId,evidenceReference:evidence.evidenceReference,providerTaskId});
   return Object.freeze({status:"completed",provider:"elevenlabs",projectId:providerProjectId,languageId:providerLanguageId,assetId,subtitleAssetId,settled:true,providerTaskId,actualAmount:evidence.amount,currency:evidence.currency,evidenceType:"provider_task_receipt",evidenceId:evidence.evidenceId,evidenceReference:evidence.evidenceReference});
  }catch(error){
   if(error?.code!=="ELEVENLABS_DUBBING_LEASE_LOST"){
    try{await markDubbingState({...lease,state:"reconciliation_required",errorCode:String(error?.code||"ELEVENLABS_DUBBING_COMPLETION_UNRESOLVED").slice(0,100)});}catch{}
   }
   throw error;
  }
 }
 async function renewDubbingCompletion(lease){
  const result=await renewDubbingLease({providerProjectId:lease.providerProjectId,providerLanguageId:lease.providerLanguageId,ownerId:lease.ownerId,projectScopeId:lease.projectScopeId,workerId:lease.workerId,claimToken:lease.claimToken,leaseSeconds:lease.leaseSeconds});
  return result===true;
 }
 return Object.freeze({completeDubbing,renewDubbingCompletion});
}
