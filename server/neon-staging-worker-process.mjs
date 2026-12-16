import { randomUUID } from "node:crypto";
import { resolveNeonStagingIdentity } from "./neon-staging-identity.mjs";
import { createNeonAleph2TransformationDependencies } from "./neon-aleph2-transformation-dependencies.mjs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createNeonStagingRuntime } from "./neon-staging-runtime.mjs";
import { createNeonPostgresPool } from "./neon-postgres-pool.mjs";
import { createCorePostgresProjectRepository } from "./core-postgres-project-repository.mjs";
import { createNeonWorkflowTimelineWorkspaceContext } from "./neon-workflow-timeline-workspace-context.mjs";
import { createNeonWorkflowTimelineAdapter } from "./neon-workflow-timeline-adapter.mjs";
import { createNeonWorkflowTimelineComputeSettlement } from "./neon-workflow-timeline-compute-settlement.mjs";
import { createNeonPostgresPool } from "./neon-postgres-pool.mjs";
import { createCorePostgresProjectRepository } from "./core-postgres-project-repository.mjs";
import { createNeonWorkflowTimelineWorkspaceContext } from "./neon-workflow-timeline-workspace-context.mjs";
import { createNeonWorkflowTimelineAdapter } from "./neon-workflow-timeline-adapter.mjs";
import { createNeonWorkflowTimelineComputeSettlement } from "./neon-workflow-timeline-compute-settlement.mjs";
import { createNeonWorkflowElevenLabsRuntimeOptionsFactory } from "./neon-workflow-elevenlabs-runtime-options.mjs";
import { createNeonCustomerCreditQuotePolicy } from "./neon-customer-credit-policy.mjs";
import { createNeonStagingProviderAdapters } from "./neon-staging-provider-adapters.mjs";
import { resolveSupabaseServerKey } from "./supabase-server-credentials.mjs";
import { createSupabaseProjectAccessRepository } from "./supabase-project-access.mjs";

export function createSafeWorkerEventLogger(writeLine) {
  if (typeof writeLine !== "function") throw new TypeError("Worker event logger requires a line writer.");
  return event => {
    if (!event || typeof event !== "object" || Array.isArray(event) ||
        typeof event.type !== "string" || event.type.length > 128 ||
        !/^[a-z][a-z0-9]*(?:[._-][a-z0-9]+)*$/.test(event.type)) return;
    const record = { type: event.type };
    if (typeof event.at === "string" && Number.isFinite(Date.parse(event.at))) {
      record.at = new Date(event.at).toISOString();
    }
    for (const key of ["code", "status"]) {
      if (key === "code" && typeof event[key] === "string" && /^[A-Z0-9_.-]{1,80}$/.test(event[key])) record[key] = event[key];
      if (key === "status" && typeof event[key] === "string" && /^[a-z0-9_-]{1,80}$/.test(event[key])) record[key] = event[key];
    }
    for (const key of ["recovered", "failures", "cycles"]) {
      if (Number.isSafeInteger(event[key]) && event[key] >= 0) record[key] = event[key];
    }
    for (const key of ["claimed", "finished", "stopRequested"]) {
      if (typeof event[key] === "boolean") record[key] = event[key];
    }
    try { writeLine(JSON.stringify(record)); } catch {}
  };
}

export function createSafeWorkerEventLogger(writeLine) {
  if (typeof writeLine !== "function") throw new TypeError("Worker event logger requires a line writer.");
  return event => {
    if (!event || typeof event !== "object" || Array.isArray(event) ||
        typeof event.type !== "string" || event.type.length > 128 ||
        !/^[a-z][a-z0-9]*(?:[._-][a-z0-9]+)*$/.test(event.type)) return;
    const record = { type: event.type };
    if (typeof event.at === "string" && Number.isFinite(Date.parse(event.at))) {
      record.at = new Date(event.at).toISOString();
    }
    for (const key of ["code", "status"]) {
      if (key === "code" && typeof event[key] === "string" && /^[A-Z0-9_.-]{1,80}$/.test(event[key])) record[key] = event[key];
      if (key === "status" && typeof event[key] === "string" && /^[a-z0-9_-]{1,80}$/.test(event[key])) record[key] = event[key];
    }
    for (const key of ["recovered", "failures", "cycles"]) {
      if (Number.isSafeInteger(event[key]) && event[key] >= 0) record[key] = event[key];
    }
    for (const key of ["claimed", "finished", "stopRequested"]) {
      if (typeof event[key] === "boolean") record[key] = event[key];
    }
    try { writeLine(JSON.stringify(record)); } catch {}
  };
}

function boundedInteger(value, fallback, min, max, label) {
  const parsed = value === undefined || value === "" ? fallback : Number(value);
  if (!Number.isInteger(parsed) || parsed < min || parsed > max) {
    throw new Error(label + " must be an integer between " + min + " and " + max + ".");
  }
  return parsed;
}

/**
 * Dedicated Render background-worker entrypoint for isolated Neon staging.
 * It never creates resources or applies migrations. The selected Neon branch,
 * private bucket, credentials, provider and remote-execution gates must
 * already exist and pass readiness before the worker loop starts.
 */
export async function startNeonStagingWorkerProcess({
  env = process.env,
  fetchImpl = globalThis.fetch,
  Pool,
  processRef = process,
  workerId = "neon-staging-" + randomUUID(),
  createProviderAdapters = createNeonStagingProviderAdapters,
  createRuntime = createNeonStagingRuntime,
  authorizeAvatar = null,
  getGoogleAccessToken = null,
  resolveGcsOutputUrl = null,
  createWorkflowTimelineAdapter = null,
  workflowTimelineWorkspaceContext = null
} = {}) {
  if (env.NEON_STAGING_WORKER_PROCESS_ENABLED !== "true") {
    throw new Error("Neon staging background worker is disabled; set NEON_STAGING_WORKER_PROCESS_ENABLED=true only on the isolated staging worker service.");
  }
  if (env.NEON_STAGING_RUNTIME_ENABLED !== "true") {
    throw new Error("Neon staging worker requires the explicitly enabled staging runtime.");
  }
  resolveNeonStagingIdentity({env});

  const workerEnv = Object.freeze({
    ...env,
    NEON_DATABASE_URL: env.NEON_WORKER_DATABASE_URL,
    NEON_STORAGE_ENDPOINT: env.NEON_WORKER_STORAGE_ENDPOINT,
    NEON_STORAGE_REGION: env.NEON_WORKER_STORAGE_REGION,
    NEON_STORAGE_ACCESS_KEY_ID: env.NEON_WORKER_STORAGE_ACCESS_KEY_ID,
    NEON_STORAGE_SECRET_ACCESS_KEY: env.NEON_WORKER_STORAGE_SECRET_ACCESS_KEY,
    NEON_STORAGE_BUCKET: env.NEON_WORKER_STORAGE_BUCKET
  });
  resolveNeonStagingIdentity({env:workerEnv,requireEndpointBinding:true,expectedRole:"executive_visuals_worker_login"});

  const videoWorkerRequested=env.CLOUD_VIDEO_WORKER_ENABLED==="true"&&
    env.VIDEO_GATEWAY_ENABLED==="true"&&env.VIDEO_GATEWAY_ALLOW_REMOTE==="true";
  const workflowWorkerRequested=env.NEON_WORKFLOW_WORKER_ENABLED==="true";
  const transformationWorkerRequested=workerEnv.NEON_VIDEO_TRANSFORMATION_WORKER_ENABLED==="true";
  const workflowVideoProviderRequested=workflowWorkerRequested&&
    env.VIDEO_GATEWAY_ENABLED==="true"&&env.VIDEO_GATEWAY_ALLOW_REMOTE==="true"&&
    (env.GOOGLE_VEO_VIDEO_ENABLED==="true"||env.HEYGEN_VIDEO_ENABLED==="true"||
     Boolean(String(env.FAL_VIDEO_MODEL||"").trim()||env.FAL_KEY||env.FAL_BILLING_KEY)||
     env.RUNWAY_MODEL_ROUTER_ENABLED==="true");
  const workflowAudioAdapterOptions=workflowWorkerRequested&&env.ELEVENLABS_ENABLED==="true"&&
    env.ELEVENLABS_ALLOW_REMOTE==="true"&&Boolean(String(env.ELEVENLABS_API_KEY||"").trim())
    ?createNeonWorkflowElevenLabsRuntimeOptionsFactory({env:workerEnv,fetchImpl}):null;
  const elevenLabsWebhookIds=String(env.ELEVENLABS_DUBBING_WEBHOOK_IDS||"").split(",").map(value=>value.trim()).filter(Boolean);
  const workflowDubbingWebhookWorkerRequested=workflowWorkerRequested&&env.ELEVENLABS_ENABLED==="true"&&
    env.ELEVENLABS_ALLOW_REMOTE==="true"&&Boolean(String(env.ELEVENLABS_API_KEY||"").trim())&&
    String(env.ELEVENLABS_DUBBING_WEBHOOK_SECRET||"").length>=16&&
    elevenLabsWebhookIds.length>=1&&elevenLabsWebhookIds.length<=3&&
    elevenLabsWebhookIds.every(value=>/^[A-Za-z0-9_-]{1,120}$/.test(value));
  if(!videoWorkerRequested&&!workflowWorkerRequested){
    throw new Error("Neon staging worker has no enabled video or durable workflow worker.");
  }
  const supabaseServerKey=resolveSupabaseServerKey(workerEnv);
  if(workflowWorkerRequested&&(env.AUTH_MODE!=="supabase"||!env.SUPABASE_URL||!supabaseServerKey||env.CLOUD_WORKFLOWS_POSTGRES_ENABLED!=="true")){
    throw new Error("Neon workflow worker requires Supabase authentication, canonical workflow definitions and server-side project access credentials.");
  }
  const projectAccess=workflowWorkerRequested?createSupabaseProjectAccessRepository({
    url:workerEnv.SUPABASE_URL,serviceRoleKey:supabaseServerKey,fetchImpl
  }):null;
  const providerRequested=videoWorkerRequested||workflowVideoProviderRequested||transformationWorkerRequested;
  const provider=providerRequested?createProviderAdapters({
    env:workerEnv,fetchImpl,authorizeAvatar,getGoogleAccessToken,resolveGcsOutputUrl,
    workflowOnly:!videoWorkerRequested
  }):null;
  if(providerRequested&&(!provider||!Array.isArray(provider.adapters)||(provider.adapters.length<1&&!provider.transformation)||
    !provider.storage||typeof provider.authorizeJob!=="function")){
    throw new Error("Neon staging provider registry returned an incomplete adapter, storage or authorization contract.");
  }
  const authorizeProjectWrite=projectAccess
    ?async({ownerId,projectId})=>projectAccess.authorize({actorId:ownerId,projectId,action:"write"})
    :null;
  const authorizeProjectRead=projectAccess
    ?async({actorId,projectId})=>projectAccess.authorize({actorId,projectId,action:"read"})
    :null;
  const authorizeProjectApproval=projectAccess
    ?async({actorId,projectId})=>projectAccess.authorize({actorId,projectId,action:"approval"})
    :null;
  const workerAuthorizeJob=projectAccess
    ?async({ownerId,projectId})=>projectAccess.authorize({actorId:ownerId,projectId,action:"write"})
    :provider?.authorizeJob;
  const resolvedCreateWorkflowTimelineAdapter=createWorkflowTimelineAdapter || (
    workflowWorkerRequested && env.NEON_WORKFLOW_TIMELINE_RENDER_ENABLED==="true"
      ?async({assets,storage,executions,providerOperations,workerId:activeWorkerId,timelineWorkspaceContext})=>{
        const settlement=createNeonWorkflowTimelineComputeSettlement({executions,providerOperations,workerId:activeWorkerId});
        return createNeonWorkflowTimelineAdapter({assets,storage,timelineWorkspaceContext,...settlement,fetchImpl});
      }
      :null
  );
  const videoWorkerEnabled=videoWorkerRequested&&(provider?.adapters?.length||0)>0;
  const resolvedCreateWorkflowTimelineAdapter=createWorkflowTimelineAdapter || (
    workflowWorkerRequested && env.NEON_WORKFLOW_TIMELINE_RENDER_ENABLED==="true"
      ?async({assets,storage,executions,providerOperations,workerId:activeWorkerId,timelineWorkspaceContext})=>{
        const settlement=createNeonWorkflowTimelineComputeSettlement({executions,providerOperations,workerId:activeWorkerId});
        return createNeonWorkflowTimelineAdapter({assets,storage,timelineWorkspaceContext,...settlement,fetchImpl});
      }
      :null
  );
  let runtime = null;
  let timelinePool = null;
  let resolvedTimelineWorkspaceContext = workflowTimelineWorkspaceContext;
  let timelinePool = null;
  let resolvedTimelineWorkspaceContext = workflowTimelineWorkspaceContext;
  let closed = false;
  let shutdownPromise = null;
  const listeners = [];
  try {
    if(resolvedCreateWorkflowTimelineAdapter&&!resolvedTimelineWorkspaceContext){
      if(env.CORE_POSTGRES_PROJECTS_ENABLED!=="true"){
        throw new Error("Neon timeline rendering requires CORE_POSTGRES_PROJECTS_ENABLED=true on the worker and an authorized Core PostgreSQL workspace resolver.");
      }
      timelinePool=await createNeonPostgresPool({connectionString:env.NEON_DATABASE_URL,Pool,max:1,applicationName:"executive-visuals-neon-timeline-worker"});
      const timelineRepository=createCorePostgresProjectRepository(timelinePool);
      resolvedTimelineWorkspaceContext=createNeonWorkflowTimelineWorkspaceContext({repository:timelineRepository});
    }
    if(resolvedCreateWorkflowTimelineAdapter&&!resolvedTimelineWorkspaceContext){
      if(env.CORE_POSTGRES_PROJECTS_ENABLED!=="true"){
        throw new Error("Neon timeline rendering requires CORE_POSTGRES_PROJECTS_ENABLED=true on the worker and an authorized Core PostgreSQL workspace resolver.");
      }
      timelinePool=await createNeonPostgresPool({connectionString:workerEnv.NEON_DATABASE_URL,Pool,max:1,applicationName:"executive-visuals-neon-timeline-worker"});
      const timelineRepository=createCorePostgresProjectRepository(timelinePool);
      resolvedTimelineWorkspaceContext=createNeonWorkflowTimelineWorkspaceContext({repository:timelineRepository});
    }
    runtime = await createRuntime({
      env:workerEnv, fetchImpl, Pool, storage: provider?.storage||null, includeStorage: true,
      workflowAudioAdapterOptions,
      createWorkflowTimelineAdapter:resolvedCreateWorkflowTimelineAdapter,
      workflowTimelineWorkspaceContext:resolvedTimelineWorkspaceContext,
      createWorkflowTimelineAdapter:resolvedCreateWorkflowTimelineAdapter,
      workflowTimelineWorkspaceContext:resolvedTimelineWorkspaceContext,
      workflowDubbingWebhookWorkerEnabled:workflowDubbingWebhookWorkerRequested,
      workflowDubbingWebhookWorkerId:workflowDubbingWebhookWorkerRequested?workerId+"-elevenlabs-dubbing":null,
      transformationProvider:provider,
      createTransformationDependencies:provider?.transformation
        ?args=>createNeonAleph2TransformationDependencies({...args,provider,env:workerEnv,fetchImpl})
        :null,
      transformationWorkerId:workerId+"-transformation",
      transformationWorkerProcessOptions:{
        idlePollMs:boundedInteger(env.NEON_TRANSFORMATION_WORKER_IDLE_POLL_MS,1500,10,60000,"NEON_TRANSFORMATION_WORKER_IDLE_POLL_MS"),
        activePollMs:boundedInteger(env.NEON_TRANSFORMATION_WORKER_ACTIVE_POLL_MS,100,10,10000,"NEON_TRANSFORMATION_WORKER_ACTIVE_POLL_MS"),
        recoveryIntervalMs:boundedInteger(env.NEON_TRANSFORMATION_WORKER_RECOVERY_INTERVAL_MS,60000,1000,86400000,"NEON_TRANSFORMATION_WORKER_RECOVERY_INTERVAL_MS"),
        recoveryLimit:boundedInteger(env.NEON_TRANSFORMATION_WORKER_RECOVERY_LIMIT,100,1,1000,"NEON_TRANSFORMATION_WORKER_RECOVERY_LIMIT")
      },
      quoteCustomerCredits: createNeonCustomerCreditQuotePolicy({ env:workerEnv }),
      workerAdapters: videoWorkerEnabled ? provider?.adapters||null : null,
      workflowVideoAdapters: workflowWorkerRequested ? provider?.adapters||null : null,
      workflowVideoAuthorizeJob: workflowWorkerRequested && projectAccess
        ? async({ownerId,projectId})=>projectAccess.authorize({actorId:ownerId,projectId,action:"write"})
        : null,
      workerAuthorizeJob,
      workerId,
      workflowAuthorizeProjectWrite:authorizeProjectWrite,
      workflowAuthorizeProjectRead:authorizeProjectRead,
      workflowAuthorizeProjectApproval:authorizeProjectApproval,
      workflowWorkspaceContext:projectAccess
        ?async({ownerId,projectId})=>projectAccess.getWorkspaceDocument({actorId:ownerId,projectId})
        :null,
      workerProcessOptions: {
        idlePollMs: boundedInteger(env.NEON_WORKER_IDLE_POLL_MS, 1500, 10, 60000, "NEON_WORKER_IDLE_POLL_MS"),
        activePollMs: boundedInteger(env.NEON_WORKER_ACTIVE_POLL_MS, 100, 10, 10000, "NEON_WORKER_ACTIVE_POLL_MS"),
        recoveryIntervalMs: boundedInteger(env.NEON_WORKER_RECOVERY_INTERVAL_MS, 60000, 1000, 86400000, "NEON_WORKER_RECOVERY_INTERVAL_MS"),
        recoveryLimit: boundedInteger(env.NEON_WORKER_RECOVERY_LIMIT, 100, 1, 1000, "NEON_WORKER_RECOVERY_LIMIT"),
        onEvent: createSafeWorkerEventLogger(line => {
          try { processRef?.stdout?.write?.("Neon staging worker event: " + line + "\n"); } catch {}
        })
      }
    });
    const readiness = await runtime.checkReadiness();
    if(transformationWorkerRequested&&readiness?.transformationWorkerReady!==true){
      throw new Error("Neon transformation worker startup blocked: transformation queue, private storage and financial settlement readiness must pass.");
    }
    if(videoWorkerEnabled&&(readiness?.workerReady!==true||readiness?.storage?.ready!==true)){
      throw new Error("Neon video worker startup blocked: PostgreSQL, financial ledger, queue and private storage must all be ready.");
    }
    if(workflowWorkerRequested&&(readiness?.workflowExecution?.runtimeReady!==true||
      readiness?.workflowExecution?.storageReady!==true||readiness?.workflowExecution?.assetRegistryReady!==true||
      readiness?.workflowExecution?.privateStorageReady!==true||readiness?.workflowExecution?.dispatchReady!==true||
      (env.NEON_WORKFLOW_TIMELINE_RENDER_ENABLED==="true"&&readiness?.workflowExecution?.timelineExecutionReady!==true))){
      throw new Error("Neon workflow worker startup blocked: canonical Supabase definitions, project authorization, private asset registry and object storage, quote admission and financial settlement must all be ready.");
    }
    const starts=[];
    if(videoWorkerEnabled)starts.push(["video",await runtime.startVideoWorker()]);
    if(transformationWorkerRequested)starts.push(["transformation",await runtime.startTransformationWorker()]);
    if(workflowWorkerRequested)starts.push(["workflow",await runtime.startWorkflowWorker()]);
    if(workflowDubbingWebhookWorkerRequested){
      if(readiness?.workflowExecution?.dubbingLifecycleReady!==true||readiness?.workflowExecution?.dubbingWebhookWorkerEnabled!==true)
        throw new Error("ElevenLabs dubbing webhook worker startup blocked: dubbing journal, quote evidence, private assets, storage and webhook configuration must all be ready.");
      starts.push(["elevenlabs-dubbing-webhook",await runtime.startDubbingWebhookWorker()]);
    }
    for(const [kind,result] of starts){
      if(result?.started!==true&&result?.reason!=="already_running"){
        throw new Error("Neon staging "+kind+" worker process did not confirm startup.");
      }
    }

    const close = () => {
      if (shutdownPromise) return shutdownPromise;
      closed = true;
      shutdownPromise = (async () => {
        for (const [event, handler] of listeners) processRef?.removeListener?.(event, handler);
        await runtime.close();
        if(timelinePool)await timelinePool.end();
        if(timelinePool)await timelinePool.end();
      })();
      return shutdownPromise;
    };
    if (processRef?.once) {
      for (const event of ["SIGINT", "SIGTERM"]) {
        const handler = () => {
          close().catch(error => {
            processRef.stderr?.write?.("Neon staging worker shutdown failed: " + String(error?.message || error) + "\n");
            processRef.exitCode = 1;
          });
        };
        listeners.push([event, handler]);
        processRef.once(event, handler);
      }
    }
    processRef?.stdout?.write?.("Neon staging worker started: " + JSON.stringify({
      workerId, branch: readiness.branch, videoWorkerStarted:videoWorkerEnabled, workflowWorkerStarted:workflowWorkerRequested, transformationWorker:transformationWorkerRequested?"started":"disabled", adapters: provider?.adapters?.map(adapter => adapter.provider + ":" + adapter.model)||[]
    }) + "\n");
    return Object.freeze({ runtime, readiness, workerId, close, isClosed: () => closed });
  } catch (error) {
    if (runtime && typeof runtime.close === "function") {
      try { await runtime.close(); } catch {}
    }
    if(timelinePool){try{await timelinePool.end();}catch{}}
    if(timelinePool){try{await timelinePool.end();}catch{}}
    throw error;
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  startNeonStagingWorkerProcess().catch(error => {
    process.stderr.write("Neon staging worker failed to start: " + String(error?.message || error) + "\n");
    process.exitCode = 1;
  });
}
