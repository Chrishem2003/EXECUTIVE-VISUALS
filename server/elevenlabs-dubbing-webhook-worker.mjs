export function createElevenLabsDubbingWebhookWorker({
 workerId,repository,audioAdapter,maxAttempts=6,leaseSeconds=90,heartbeatIntervalMs=Math.max(1000,Math.floor(leaseSeconds*1000/3))
}={}){
 if(typeof workerId!=="string"||!workerId.trim()||workerId.length>128)throw new TypeError("Dubbing webhook worker requires a bounded worker identity.");
 if(typeof repository?.claim!=="function"||typeof repository?.renew!=="function"||typeof repository?.finish!=="function")throw new TypeError("Dubbing webhook worker requires a durable, renewable inbox repository.");
 if(audioAdapter?.provider!=="elevenlabs"||typeof audioAdapter.completeDubbing!=="function"||typeof audioAdapter.renewDubbingCompletion!=="function")throw new TypeError("Dubbing webhook worker requires the governed ElevenLabs completion adapter.");
 if(!Number.isInteger(maxAttempts)||maxAttempts<1||maxAttempts>10)throw new TypeError("Dubbing webhook retry limit must be between one and ten.");
 if(!Number.isInteger(leaseSeconds)||leaseSeconds<15||leaseSeconds>900)throw new TypeError("Dubbing webhook lease must be between 15 and 900 seconds.");
 if(!Number.isInteger(heartbeatIntervalMs)||heartbeatIntervalMs<1000||heartbeatIntervalMs>=leaseSeconds*1000)throw new TypeError("Dubbing webhook heartbeat must be shorter than its lease.");

 async function runCycle(){
  const event=await repository.claim(workerId,leaseSeconds);
  if(!event)return Object.freeze({claimed:false,finished:false,status:"idle"});
  let state="processed",errorCode=null,retrySeconds=0,result=null,leaseLost=false,heartbeatWork=Promise.resolve(),taskLease=null;
  const controller=new AbortController();
  const heartbeat=setInterval(()=>{
   heartbeatWork=heartbeatWork.then(async()=>{
    if(leaseLost)return;
    if(await repository.renew({eventId:event.id,workerId,claimToken:event.claimToken,leaseSeconds})!==true){
     leaseLost=true;controller.abort();return;
    }
    if(taskLease&&await audioAdapter.renewDubbingCompletion(taskLease)!==true){
     leaseLost=true;controller.abort();
    }
   }).catch(()=>{leaseLost=true;controller.abort();});
  },heartbeatIntervalMs);
  heartbeat.unref?.();
  try{
   try{
    if(event.eventType==="dubbing_project_ready"){
     // Record readiness only; this event never starts an unapproved generation.
     result={status:"project_ready"};
    }else if(event.eventType==="dubbing_project_failed"){
     // A project failure can affect multiple language reservations; do not guess refunds.
     state="reconciliation_required";errorCode="ELEVENLABS_PROJECT_FAILURE_REQUIRES_RECONCILIATION";
    }else if(event.eventType==="dubbing_language_completed"||event.eventType==="dubbing_language_failed"){
     result=await audioAdapter.completeDubbing({
      projectId:event.providerProjectId,languageId:event.providerLanguageId,
      ownerId:event.ownerId,projectScopeId:event.projectScopeId,workerId,leaseSeconds,
      signal:controller.signal,onLease:lease=>{taskLease=lease;}
     });
     if(result?.status==="completed"||result?.status==="failed"){
      state="processed";
     }else{
      state=event.attemptCount>=maxAttempts?"reconciliation_required":"queued";
      errorCode="ELEVENLABS_DUBBING_NOT_TERMINAL";
      retrySeconds=Math.min(900,30*2**Math.max(0,event.attemptCount-1));
     }
    }else{
     state="reconciliation_required";errorCode="ELEVENLABS_WEBHOOK_EVENT_UNSUPPORTED";
    }
   }catch(error){
    if(leaseLost||controller.signal.aborted)return Object.freeze({claimed:true,finished:false,status:"lease_lost",eventId:event.id});
    errorCode=String(error?.code||"ELEVENLABS_DUBBING_WEBHOOK_PROCESSING_FAILED").slice(0,100);
    state=event.attemptCount>=maxAttempts?"reconciliation_required":"queued";
    retrySeconds=Math.min(900,30*2**Math.max(0,event.attemptCount-1));
   }
   await heartbeatWork;
   if(leaseLost)return Object.freeze({claimed:true,finished:false,status:"lease_lost",eventId:event.id});
   await repository.finish({eventId:event.id,workerId,claimToken:event.claimToken,state,errorCode,retrySeconds});
   return Object.freeze({claimed:true,finished:state==="processed"||state==="reconciliation_required",status:state,eventId:event.id,errorCode,result});
  }finally{
   clearInterval(heartbeat);
   await heartbeatWork;
  }
 }
 return Object.freeze({runCycle,async recoverExpired(){return 0;}});
}
