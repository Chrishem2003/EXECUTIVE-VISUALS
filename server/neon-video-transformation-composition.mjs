import { createCloudVideoWorkerProcess } from "./cloud-video-worker-process.mjs";
import { createNeonVideoTransformationRepository } from "./neon-video-transformation-repository.mjs";
import { createNeonVideoTransformationWorker, createTransformationActualCostResolver, createTransformationPreflightResolver } from "./neon-video-transformation-worker.mjs";
import { createNeonAleph2TransformationDependencies } from "./neon-aleph2-transformation-dependencies.mjs";

function assertDependencies(value) {
  const methods = [
    ["mediaIO", "prepareInput"], ["mediaIO", "publish"], ["visualQa", "inspect"]
  ];
  if (!value || typeof value !== "object" || Array.isArray(value) ||
      !Array.isArray(value.adapters) || value.adapters.length < 1 ||
      value.adapters.some(adapter => !adapter || typeof adapter.id !== "string" ||
        typeof adapter.submit !== "function" || typeof adapter.poll !== "function" ||
        typeof adapter.download !== "function" || typeof adapter.preflight !== "function") ||
      new Set(value.adapters.map(adapter => adapter.id)).size !== value.adapters.length ||
      methods.some(([group, method]) => typeof value[group]?.[method] !== "function") ||
      typeof value.resolveActualCost !== "function" ||
      typeof value.settleCustomerCredits !== "function" ||
      typeof value.authorizeJob !== "function" ||
      typeof value.authorizeSubmit !== "function") {
    throw new Error("Aleph 2.0 transformation dependency factory returned an incomplete or duplicate runtime contract.");
  }
}

/**
 * Adds the specialized durable transformation queue to the canonical Neon
 * worker runtime. It reuses the existing queue, pool, storage, workflow asset
 * registry and customer-credit policy; it never creates a second database
 * connection or a second asset repository.
 */
export async function createNeonVideoTransformationComposition({
  env = process.env, pool, storage, queue, workflowAssets, financials,
  quoteCustomerCredits, provider, workerId, fetchImpl = globalThis.fetch,
  createDependencies = createNeonAleph2TransformationDependencies,
  processOptions = {}
} = {}) {
  const plans = createNeonVideoTransformationRepository({ pool });
  if (env.NEON_VIDEO_TRANSFORMATION_WORKER_ENABLED !== "true") {
    return Object.freeze({
      configured: false, plans, worker: null,
      async checkReadiness() {
        const repository = await plans.checkReadiness();
        return Object.freeze({ configured: false, ready: false, repository, workerReady: false,
          blocker: "NEON_VIDEO_TRANSFORMATION_WORKER_DISABLED" });
      },
      async submitApprovedTransformation() {
        throw Object.assign(new Error("Video transformation is disabled; no job was created."), { code: "TRANSFORMATION_WORKER_NOT_READY" });
      },
      async start() { return Object.freeze({ started: false, reason: "disabled" }); },
      async stop() { return Object.freeze({ stopped: true, configured: false }); }
    });
  }
  if (!pool || typeof pool.query !== "function" || !storage ||
      typeof storage.checkReadiness !== "function" || !queue ||
      typeof queue.enqueue !== "function" || !workflowAssets ||
      !financials || typeof quoteCustomerCredits !== "function" ||
      typeof createDependencies !== "function" || typeof workerId !== "string" || !workerId.trim()) {
    throw new Error("Enabled video transformations require the canonical Neon pool, queue, private storage, workflow assets, credit policy and worker identity.");
  }
  const transformationWorkerId = workerId.endsWith("-transform") ? workerId : workerId + "-transform";
  const dependencies = await createDependencies({
    env, pool, storage, queue, plans, tasks: plans.tasks, workflowAssets,
    financials, customerCredits: financials, provider, quoteCustomerCredits,
    workerId: transformationWorkerId, fetchImpl
  });
  assertDependencies(dependencies);
  const adapters = Object.freeze(Object.fromEntries(dependencies.adapters.map(adapter => [adapter.id, adapter])));
  const resolveActualCost = dependencies.resolveActualCost || createTransformationActualCostResolver(adapters);
  const preflight = dependencies.preflight || createTransformationPreflightResolver(adapters);
  const worker = createNeonVideoTransformationWorker({
    queue, plans, tasks: plans.tasks,
    mediaIO: dependencies.mediaIO, visualQa: dependencies.visualQa,
    adapters, resolveActualCost,
    settleCustomerCredits: dependencies.settleCustomerCredits,
    authorizeJob: async context => {
      if (context?.operation === "submit" && await dependencies.authorizeSubmit(context) !== true) return false;
      return await dependencies.authorizeJob(context) === true;
    },
    workerId: transformationWorkerId, env
  });
  const process = createCloudVideoWorkerProcess({ ...processOptions, worker });
  const checkReadiness = async () => {
    const [repository, queueStatus, storageStatus] = await Promise.all([
      plans.checkReadiness(), queue.checkReadiness(), storage.checkReadiness()
    ]);
    const ready = repository?.ready === true && queueStatus?.ready === true && storageStatus?.ready === true;
    return Object.freeze({
      configured: true, ready, repository, queue: queueStatus, storage: storageStatus,
      workerReady: ready && Boolean(worker && process),
      supportedAdapters: worker.listSupported(),
      process: process.status(),
      blocker: !repository?.ready ? "VIDEO_TRANSFORMATION_MIGRATION_NOT_READY"
        : !queueStatus?.ready ? "NEON_QUEUE_NOT_READY"
        : !storageStatus?.ready ? "NEON_PRIVATE_STORAGE_NOT_READY" : null
    });
  };
  async function submitApprovedTransformation({ planId, ownerId, projectId } = {}) {
    if (await dependencies.authorizeSubmit({ ownerId, projectId, planId, operation: "submit" }) !== true) {
      throw Object.assign(new Error("Owner/project authorization failed; transformation submission is blocked."), { code: "VIDEO_TRANSFORM_SUBMIT_FORBIDDEN" });
    }
    const plan = await plans.get(planId, { ownerId, projectId });
    if (!plan || plan.status !== "approved" || !plan.approval?.approvedAt) {
      throw Object.assign(new Error("Only an approved, owner/project-scoped transformation plan can be queued."), { code: "VIDEO_TRANSFORMATION_PLAN_NOT_APPROVED" });
    }
    if (!worker.listSupported().includes(plan.approval.adapterId)) {
      throw Object.assign(new Error("The approved transformation adapter is not registered in the dedicated worker."), { code: "TRANSFORMATION_ADAPTER_UNAVAILABLE" });
    }
    const readiness = await checkReadiness();
    if (readiness.workerReady !== true) {
      throw Object.assign(new Error("Transformation schema, queue, billing and private storage must pass readiness before dispatch."), { code: "TRANSFORMATION_WORKER_NOT_READY" });
    }
    let quote;
    try { quote = await preflight({ ownerId, projectId, plan, adapterId: plan.approval.adapterId, requestHash: plan.requestHash }); }
    catch {
      throw Object.assign(new Error("A fresh non-billable provider quote could not be verified. No provider request or credit charge was made."), { code: "VIDEO_TRANSFORM_PREFLIGHT_REJECTED" });
    }
    const expiry = Date.parse(String(quote?.expiresAt || ""));
    if (!quote || quote.verified !== true || quote.adapterId !== plan.approval.adapterId ||
        typeof quote.model !== "string" || !quote.model.trim() ||
        !Number.isSafeInteger(quote.estimatedCostMicros) ||
        quote.estimatedCostMicros !== plan.approval.estimatedCostMicros ||
        quote.currency !== plan.approval.currency || quote.requestHash !== plan.requestHash ||
        typeof quote.evidenceId !== "string" || !quote.evidenceId.trim() ||
        !Number.isFinite(expiry) || expiry <= Date.now()) {
      throw Object.assign(new Error("The current provider quote does not exactly match the approved model, request, estimate and currency, or has expired."), { code: "VIDEO_TRANSFORM_PREFLIGHT_REJECTED" });
    }
    const preflightQuote = {
      verified: true, adapterId: quote.adapterId, model: quote.model,
      estimatedCostMicros: quote.estimatedCostMicros, currency: quote.currency,
      requestHash: quote.requestHash, expiresAt: new Date(expiry).toISOString(),
      evidenceId: quote.evidenceId
    };
    return queue.enqueue({
      ownerId, projectId, jobType: "video.transform",
      input: { planId, adapterId: plan.approval.adapterId, preflightQuote },
      idempotencyKey: "video-transformation:" + planId, maxAttempts: 5
    });
  }
  return Object.freeze({
    configured: true, plans, worker, checkReadiness, submitApprovedTransformation,
    async start() {
      const readiness = await checkReadiness();
      if (readiness.workerReady !== true) throw new Error("Video transformation worker cannot start before schema, queue and private-storage readiness pass.");
      return process.start();
    },
    async stop() { return process.stop(); },
    status: () => process.status()
  });
}
