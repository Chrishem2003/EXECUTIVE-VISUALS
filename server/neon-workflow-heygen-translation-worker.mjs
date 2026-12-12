export function createNeonWorkflowHeyGenTranslationWorker({
 workerId,repository,lifecycle,maxAttempts=24,leaseSeconds=90,
 heartbeatIntervalMs=Math.max(1000,Math.floor(leaseSeconds*1000/3))
}={}){
 if(typeof workerId!=="string"||!workerId.trim()||workerId.length>128)throw new TypeError("HeyGen translation worker requires a bounded worker identity.");
 if(typeof repository?.claimNextCompletion!=="function"||typeof repository?.finishCompletion!=="function")throw new TypeError("HeyGen translation worker requires a durable task repository.");
 if(typeof lifecycle?.completeClaimedTranslation!=="function"||typeof lifecycle?.renewTranslationCompletion!=="function")
  throw new TypeError("HeyGen translation worker requires the lease-fenced completion lifecycle.");
 if(!Number.isInteger(maxAttempts)||maxAttempts<1||maxAttempts>100||!Number.isInteger(leaseSeconds)||leaseSeconds<15||leaseSeconds>900||
  !Number.isInteger(heartbeatIntervalMs)||heartbeatIntervalMs<1000||heartbeatIntervalMs>=leaseSeconds*1000)
  throw new TypeError("HeyGen translation retry or lease configuration is invalid.");
 async function runCycle(){
  const event=await repository.claimNextCompletion(workerId,leaseSeconds);
  if(!event)return Object.freeze({claimed:false,finished:false,status:"idle"});
  const lease={...event,workerId,leaseSeconds};
  if(Number(event.attemptCount)>maxAttempts){
   await repository.finishCompletion({...lease,state:"reconciliation_required",errorCode:"HEYGEN_TRANSLATION_MAX_ATTEMPTS_EXCEEDED"});
   return Object.freeze({claimed:true,finished:false,status:"reconciliation_required",errorCode:"HEYGEN_TRANSLATION_MAX_ATTEMPTS_EXCEEDED"});
  }
  let leaseLost=false,leaseReleased=false,heartbeatWork=Promise.resolve(),taskLease=lease;
  const controller=new AbortController();
  const heartbeat=setInterval(()=>{
   heartbeatWork=heartbeatWork.then(async()=>{
    if(leaseLost||leaseReleased)return;
    if(await lifecycle.renewTranslationCompletion(taskLease)!==true){leaseLost=true;controller.abort();}
   }).catch(()=>{leaseLost=true;controller.abort();});
  },heartbeatIntervalMs);
  heartbeat.unref?.();
  try{
   const result=await lifecycle.completeClaimedTranslation({lease,workerId,leaseSeconds,signal:controller.signal,
    onLease:registered=>{if(registered===null)leaseReleased=true;else taskLease=registered;}});
   await heartbeatWork;
   if(leaseLost&&!leaseReleased)throw Object.assign(new Error("HeyGen translation completion lease was lost."),{code:"HEYGEN_TRANSLATION_LEASE_LOST"});
   return Object.freeze({claimed:true,finished:result?.status==="completed",status:result?.status||"processing",result});
  }catch(error){
   await heartbeatWork;
   if(leaseLost&&!leaseReleased)throw Object.assign(new Error("HeyGen translation completion lease was lost."),{code:"HEYGEN_TRANSLATION_LEASE_LOST"});
   return Object.freeze({claimed:true,finished:false,status:"reconciliation_required",errorCode:error?.code||"HEYGEN_TRANSLATION_COMPLETION_FAILED"});
  }finally{clearInterval(heartbeat);}
 }
 return Object.freeze({provider:"heygen",runCycle});
}
