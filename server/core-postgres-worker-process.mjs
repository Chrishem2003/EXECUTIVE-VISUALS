import { randomUUID } from "node:crypto";

/**
 * Generic at-least-once worker loop for the isolated core PostgreSQL queue.
 * Handlers must be idempotent: a process can lose a lease after an external
 * side effect and the job may be delivered again.
 */
export function createCorePostgresWorkerProcess({
 queue,workerId="core-worker-"+randomUUID(),handlers,
 leaseSeconds=90,heartbeatMs=undefined,idlePollMs=1500,
 retryDelaySeconds=5,recoveryIntervalMs=60000,recoveryLimit=100,logger={info(){},warn(){},error(){}}
}={}){
 if(!queue||!["claim","renew","assertLease","cancellationRequested","pauseForApproval","settle","recoverExpired"].every(name=>typeof queue[name]==="function"))throw new TypeError("Core PostgreSQL worker requires the complete fenced queue contract.");
 if(!handlers||typeof handlers!=="object"||Array.isArray(handlers))throw new TypeError("Worker handlers must be a job-type map.");
 const jobTypes=Object.keys(handlers);
 if(jobTypes.length<1||jobTypes.length>100||jobTypes.some(type=>!type.trim()||typeof handlers[type]!=="function"))throw new TypeError("Worker requires 1 to 100 named job handlers.");
 if(!Number.isInteger(leaseSeconds)||leaseSeconds<15||leaseSeconds>900)throw new TypeError("leaseSeconds must be between 15 and 900.");
 const heartbeatIntervalMs=heartbeatMs===undefined?Math.min(30000,Math.floor(leaseSeconds*1000/3)):heartbeatMs;
 if(!Number.isInteger(heartbeatIntervalMs)||heartbeatIntervalMs<1000||heartbeatIntervalMs>=leaseSeconds*1000/2)throw new TypeError("heartbeatMs must be at least 1 second and less than half the lease.");
 if(!Number.isInteger(idlePollMs)||idlePollMs<10||idlePollMs>60000)throw new TypeError("idlePollMs must be between 10 and 60000.");
 if(!Number.isInteger(retryDelaySeconds)||retryDelaySeconds<0||retryDelaySeconds>3600)throw new TypeError("retryDelaySeconds must be between 0 and 3600.");
 if(!Number.isInteger(recoveryIntervalMs)||recoveryIntervalMs<1000||recoveryIntervalMs>86400000)throw new TypeError("recoveryIntervalMs must be between 1000 and 86400000.");
 if(!Number.isInteger(recoveryLimit)||recoveryLimit<1||recoveryLimit>1000)throw new TypeError("recoveryLimit must be between 1 and 1000.");
 const worker=String(workerId).trim();
 if(!worker||worker.length>128)throw new TypeError("workerId must be a non-empty string of at most 128 characters.");
 let stopping=false,activeCycle=null,loopPromise=null,lastRecoveryAt=0,activeController=null,wakeIdleWait=null;
 const wait=ms=>new Promise(resolve=>{
  const timer=setTimeout(()=>{wakeIdleWait=null;resolve();},ms);
  wakeIdleWait=()=>{clearTimeout(timer);wakeIdleWait=null;resolve();};
 });
 async function runOnce(){
  if(stopping)return {claimed:false,reason:"stopping"};
  let recovered=0;
  if(Date.now()-lastRecoveryAt>=recoveryIntervalMs){recovered=await queue.recoverExpired({limit:recoveryLimit});lastRecoveryAt=Date.now();}
  const job=await queue.claim(worker,{leaseSeconds,jobTypes});
  if(!job)return {claimed:false,recovered};
  const handler=handlers[job.jobType];
  if(typeof handler!=="function"){
   await queue.settle(job.id,worker,job.leaseToken,{status:"failed",error:{code:"WORKER_HANDLER_MISSING",message:"No handler is registered for this job type."}});
   return {claimed:true,jobId:job.id,status:"failed",recovered};
  }
  const controller=new AbortController();
  activeController=controller;
  let leaseLost=false,cancelled=false,heartbeatPromise=null;
  const heartbeat=async()=>{
   if(heartbeatPromise)return heartbeatPromise;
   heartbeatPromise=(async()=>{
    const renewed=await queue.renew(job.id,worker,job.leaseToken,{leaseSeconds});
    if(!renewed){leaseLost=true;controller.abort(Object.assign(new Error("Worker lease was lost."),{code:"WORKER_LEASE_LOST"}));return;}
    const requested=await queue.cancellationRequested(job.id,worker,job.leaseToken);
    if(requested){cancelled=true;controller.abort(Object.assign(new Error("Job cancellation was requested."),{code:"JOB_CANCEL_REQUESTED"}));}
   })().finally(()=>{heartbeatPromise=null;});
   return heartbeatPromise;
  };
  const timer=setInterval(()=>{heartbeat().catch(error=>{leaseLost=true;controller.abort(error);logger.error("worker heartbeat failed",{jobId:job.id,error:String(error?.message||error)});});},heartbeatMs);
  try{
   const output=await handler({job,signal:controller.signal,workerId:worker,assertLease:()=>queue.assertLease(job.id,worker,job.leaseToken),heartbeat});
   clearInterval(timer);
   if(heartbeatPromise)await heartbeatPromise;
   if(leaseLost||!await queue.assertLease(job.id,worker,job.leaseToken))return {claimed:true,jobId:job.id,status:"lease_lost",recovered};
   if(controller.signal.reason?.code==="WORKER_SHUTDOWN"){
    const settled=await queue.settle(job.id,worker,job.leaseToken,{
     status:"retry",
     error:{code:"WORKER_SHUTDOWN",message:"Worker is shutting down; the job was returned to the queue."},
     retryDelaySeconds
    });
    return {claimed:true,jobId:job.id,status:settled?"retry":"lease_lost",recovered};
   }
   if(cancelled||await queue.cancellationRequested(job.id,worker,job.leaseToken)){
    const settled=await queue.settle(job.id,worker,job.leaseToken,{status:"cancelled",error:{code:"JOB_CANCELLED",message:"Cancellation was requested before the handler completed."}});
    return {claimed:true,jobId:job.id,status:settled?"cancelled":"lease_lost",recovered};
   }
   const status=output&&typeof output==="object"&&["succeeded","partial","blocked","needs_input","cancelled","awaiting_approval"].includes(output.status)?output.status:"succeeded";
   const payload=output&&typeof output==="object"&&Object.hasOwn(output,"output")?output.output:output??{};
   if(status==="awaiting_approval"){
    const paused=await queue.pauseForApproval(job.id,worker,job.leaseToken,{details:payload});
    return {claimed:true,jobId:job.id,status:paused==="reviewing"?"awaiting_approval":paused==="cancelled"?"cancelled":"lease_lost",recovered};
   }
   const settled=await queue.settle(job.id,worker,job.leaseToken,{status,output:payload});
   return {claimed:true,jobId:job.id,status:settled?status:"lease_lost",recovered};
  }catch(error){
   clearInterval(timer);
   if(heartbeatPromise)await heartbeatPromise.catch(()=>{});
   if(leaseLost)return {claimed:true,jobId:job.id,status:"lease_lost"};
   if(controller.signal.reason?.code==="WORKER_SHUTDOWN"||error?.code==="WORKER_SHUTDOWN"){
    const settled=await queue.settle(job.id,worker,job.leaseToken,{
     status:"retry",
     error:{code:"WORKER_SHUTDOWN",message:"Worker is shutting down; the job was returned to the queue."},
     retryDelaySeconds
    });
    return {claimed:true,jobId:job.id,status:settled?"retry":"lease_lost"};
   }
   if(cancelled||error?.code==="JOB_CANCEL_REQUESTED"||await queue.cancellationRequested(job.id,worker,job.leaseToken)){
    const settled=await queue.settle(job.id,worker,job.leaseToken,{status:"cancelled",error:{code:"JOB_CANCELLED",message:"Cancellation was requested before the handler completed."}});
    return {claimed:true,jobId:job.id,status:settled?"cancelled":"lease_lost"};
   }
   const retryable=error?.retryable!==false;
   const settled=await queue.settle(job.id,worker,job.leaseToken,{
    status:retryable?"retry":"failed",
    error:{code:String(error?.code||"WORKER_HANDLER_FAILED").slice(0,100),message:String(error?.message||error).slice(0,2000)},
    retryDelaySeconds:Math.min(3600,retryDelaySeconds*Math.pow(2,Math.max(0,Number(job.attemptCount||1)-1)))
   });
   return {claimed:true,jobId:job.id,status:settled?(retryable?"retry":"failed"):"lease_lost",recovered};
  }
 }
 async function run(){
  if(loopPromise)return loopPromise;
  stopping=false;
  loopPromise=(async()=>{
   while(!stopping){
    let result;
    try{result=await runCycle();}
    catch(error){logger.error("core PostgreSQL worker cycle failed",{error:String(error?.message||error)});result={claimed:false,error};}
    if(!result?.claimed&&!stopping)await wait(idlePollMs);
   }
  })().finally(()=>{loopPromise=null;});
  return loopPromise;
 }
 async function stop({abortActive=false}={}){
  if(!abortActive&&typeof abortActive!=="boolean")throw new TypeError("abortActive must be a boolean.");
  stopping=true;
  wakeIdleWait?.();
  if(abortActive&&activeController&&!activeController.signal.aborted){
   activeController.abort(Object.assign(new Error("Worker shutdown requested."),{code:"WORKER_SHUTDOWN"}));
  }
  if(activeCycle)await activeCycle;
  if(loopPromise)await loopPromise;
 }
 function runCycle(){
  if(activeCycle)return activeCycle;
  activeCycle=runOnce().finally(()=>{activeCycle=null;});
  return activeCycle;
 }
 return Object.freeze({workerId:worker,jobTypes:Object.freeze([...jobTypes]),runOnce:runCycle,run,stop,isStopping:()=>stopping});
}
