/**
 * Explicit supervisor for the ElevenLabs Dubbing v2 event and reconciliation
 * worker. Importing this module never starts timers or contacts a provider.
 */
export function startElevenLabsDubbingWorker({
 worker,pollIntervalMs=5000,reconcileIntervalMs=60000,maxEventsPerCycle=20,onError=()=>{}
}={}){
 if(typeof worker?.runEventCycle!=="function"||typeof worker?.runReconciliationCycle!=="function")throw new TypeError("Dubbing supervisor requires a configured event and reconciliation worker.");
 if(!Number.isInteger(pollIntervalMs)||pollIntervalMs<1000||pollIntervalMs>60000)throw new TypeError("Dubbing worker poll interval must be between 1 and 60 seconds.");
 if(!Number.isInteger(reconcileIntervalMs)||reconcileIntervalMs<10000||reconcileIntervalMs>3600000)throw new TypeError("Dubbing reconciliation interval must be between 10 seconds and one hour.");
 if(!Number.isInteger(maxEventsPerCycle)||maxEventsPerCycle<1||maxEventsPerCycle>100)throw new TypeError("Dubbing event drain limit must be between 1 and 100.");
 let stopped=false,busy=false,timer=null,lastReconcileAt=0;
 async function runOnce(){
  if(stopped)return Object.freeze({status:"stopped",events:0,reconciliation:null});
  if(busy)return Object.freeze({status:"busy",events:0,reconciliation:null});
  busy=true;
  let events=0,reconciliation=null;
  try{
   for(;events<maxEventsPerCycle;events++){
    const result=await worker.runEventCycle();
    if(!result?.claimed)break;
   }
   const now=Date.now();
   if(now-lastReconcileAt>=reconcileIntervalMs){
    reconciliation=await worker.runReconciliationCycle();
    lastReconcileAt=now;
   }
   return Object.freeze({status:"ok",events,reconciliation});
  }catch(error){
   try{onError(error);}catch{}
   return Object.freeze({status:"error",events,reconciliation,errorCode:String(error?.code||"DUBBING_WORKER_CYCLE_FAILED")});
  }finally{busy=false;}
 }
 const schedule=()=>{if(stopped)return;void runOnce();};
 timer=setInterval(schedule,pollIntervalMs);
 timer.unref?.();
 return Object.freeze({
  runOnce,
  stop(){if(stopped)return;stopped=true;if(timer)clearInterval(timer);timer=null;},
  get stopped(){return stopped;}
 });
}
