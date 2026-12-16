import { startNeonStagingWorkerProcess } from "./neon-staging-worker-process.mjs";

const disabled=reason=>Object.freeze({enabled:false,reason,close:async()=>{}});

/**
 * Optional low-cost staging worker hosted inside the existing staging web
 * service. It is deliberately inert unless a new, explicit release approval
 * flag AND the separate in-process flag are both true. Production is never
 * eligible, and all provider, storage, identity and Neon readiness gates are
 * still enforced by the dedicated worker composition.
 */
export async function startNeonStagingInProcessWorker({
  env=process.env,
  processRef=process,
  startWorker=startNeonStagingWorkerProcess
}={}){
  if(env.NEON_STAGING_WORKER_IN_PROCESS_RELEASE_APPROVED!=="true"){
    return disabled("explicit_staging_worker_release_approval_required");
  }
  if(env.NEON_STAGING_WORKER_IN_PROCESS_ENABLED!=="true"){
    return disabled("in_process_worker_flag_disabled");
  }
  if(env.RENDER_SERVICE_ID&&env.RENDER_SERVICE_ID!=="srv-dbtajsek1f9s73bbe97g"){
    throw new Error("The in-process Neon worker is restricted to the approved staging Render service.");
  }
  if(env.RENDER_GIT_BRANCH!=="feat/agency-business-intelligence-release-batch-2026-12-05"){
    throw new Error("The in-process Neon worker is restricted to the canonical staging Render branch.");
  }
  if(env.NEON_STAGING_RUNTIME_ENABLED!=="true"||
     env.NEON_STAGING_BRANCH_NAME!=="staging"){
    throw new Error("The in-process Neon worker requires the exact isolated staging runtime identity.");
  }
  if(env.CLOUD_VIDEO_WORKER_ENABLED!=="true"||
     env.VIDEO_GATEWAY_ENABLED!=="true"||
     env.VIDEO_GATEWAY_ALLOW_REMOTE!=="true"){
    return disabled("provider_execution_gates_not_enabled");
  }
  if(typeof startWorker!=="function")throw new Error("A Neon staging worker starter is required.");
  let worker;
  try{
    worker=await startWorker({
      env:{...env,NEON_STAGING_WORKER_PROCESS_ENABLED:"true"},
      processRef
    });
  }catch(error){
    processRef?.stderr?.write?.("Neon staging in-process worker not started: "+String(error?.message||error)+"\\n");
    return disabled("worker_readiness_or_provider_configuration_failed");
  }
  if(!worker||typeof worker.close!=="function"||typeof worker.workerId!=="string"){
    try{await worker?.close?.();}catch{}
    throw new Error("Neon staging worker did not return a valid lifecycle handle.");
  }
  let closePromise=null;
  return Object.freeze({
    enabled:true,
    reason:"explicitly_approved_staging_worker_started",
    workerId:worker.workerId,
    readiness:worker.readiness,
    close:()=>{
      if(!closePromise)closePromise=Promise.resolve().then(()=>worker.close());
      return closePromise;
    }
  });
}
