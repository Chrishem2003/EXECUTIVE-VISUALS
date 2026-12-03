import {randomUUID} from "node:crypto";
import {createCloudMediaExecutor} from "./cloud-media-executor.mjs";
import {runCloudWorkerCycle} from "./cloud-worker.mjs";
import {createNeonWorkflowAssetMediaIO} from "./neon-workflow-asset-media-io.mjs";

const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/** Explicit opt-in FFmpeg worker for bounded Neon workflow asset operations. */
export function createNeonWorkflowAssetMediaWorker({
 workerId=randomUUID(),repository,storage,fetchImpl=globalThis.fetch,tempRoot,maxBytes=250*1024*1024,
 timeoutMs=30*60*1000,ffmpeg,ffprobe,c2paPreserver,c2paSigner,c2paSignerMode
}={}){
 if(!UUID.test(String(workerId||"")))throw new Error("Neon workflow media worker requires a UUID identity.");
 for(const name of ["claim","renew","assertLease","cancellationRequested","finish","recover","reservePublication","finalizePublication","getAsset","enqueueObjectCleanup"])
  if(typeof repository?.[name]!=="function")throw new Error("Neon workflow media worker requires repository."+name+".");
 const mediaIO=createNeonWorkflowAssetMediaIO({repository,storage,fetchImpl,tempRoot,maxBytes});
 const execute=createCloudMediaExecutor({mediaIO,tempRoot,ffmpeg,ffprobe,timeoutMs,c2paPreserver,c2paSigner,c2paSignerMode});
 const queue=Object.freeze({
  claim:(id,leaseSeconds)=>repository.claim(id,leaseSeconds),
  renew:(...args)=>repository.renew(...args),
  assertLease:(...args)=>repository.assertLease(...args),
  cancellationRequested:(...args)=>repository.cancellationRequested(...args),
  finish:(...args)=>repository.finish(...args)
 });
 return Object.freeze({
  workerId,mediaIO,
  async runCycle(options={}){
   return runCloudWorkerCycle({queue,workerId,execute,
    leaseSeconds:options.leaseSeconds??90,heartbeatIntervalMs:options.heartbeatIntervalMs??15000,
    signal:options.signal,onProgress:options.onProgress??(()=>{}),onEvent:options.onEvent??(()=>{})});
  },
  recoverExpired(limit=100){return repository.recover(limit);}
 });
}
