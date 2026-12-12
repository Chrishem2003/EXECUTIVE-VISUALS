import { executeCloudVideoGenerationJob } from "./cloud-video-generation-job-executor.mjs";

const QUARANTINE_CODES = new Set([
  "VIDEO_SUBMISSION_REQUIRES_RECONCILIATION",
  "VIDEO_PREFLIGHT_REJECTED",
  "VIDEO_SUBMISSION_IN_PROGRESS",
  "VIDEO_SUBMISSION_TERMINAL",
  "VIDEO_BUDGET_COST_UNRESOLVED",
  "VIDEO_CUSTOMER_CREDIT_SETTLEMENT_UNAVAILABLE",
  "VIDEO_CUSTOMER_CREDIT_SETTLEMENT_UNRESOLVED",
  "VIDEO_CUSTOMER_CREDIT_POLICY_UNCONFIGURED",
  "VIDEO_OUTPUT_INGESTION_REQUIRES_REVIEW",
  "VIDEO_OUTPUT_INGESTION_CLEANUP_PENDING",
  "VIDEO_OUTPUT_COLLECTION_INVALID",
  "VIDEO_OUTPUT_MEDIA_INVALID",
  "VIDEO_OUTPUT_URL_REJECTED",
  "VIDEO_OUTPUT_DOWNLOAD_INVALID",
  "VIDEO_OUTPUT_ASSET_REGISTRATION_INVALID",
  "VIDEO_PROVIDER_STATUS_INVALID",
  "LUMA_FILE_RECOVERY_QUARANTINED",
  "LUMA_FILE_MAPPING_STALE",
  "LUMA_FILE_UNSCOPED_REFERENCE",
  "LUMA_FILE_REFERENCE_MODE_UNSUPPORTED",
  "VIDEO_PROVIDER_CANCELLATION_COST_UNRESOLVED",
  "VIDEO_PROVIDER_FAILURE_COST_UNRESOLVED",
  "SUBSCRIPTION_ENTITLEMENT_REQUIRED",
  "SUBSCRIPTION_RECORD_AMBIGUOUS"
]);

export async function runCloudVideoWorkerCycle({
  queue,
  enqueue,
  workerId,
  execute,
  leaseSeconds = 90,
  heartbeatIntervalMs = 15000,
  deferSeconds = 30,
  onEvent = () => {},
  random = Math.random
} = {}) {
  if (!queue || typeof queue.claim !== "function" || typeof queue.renew !== "function" || typeof queue.assertLease !== "function") {
    throw new Error("Cloud video worker requires a lease-aware cloud queue.");
  }
  if (!enqueue || typeof enqueue.finish !== "function" || typeof enqueue.defer !== "function" ||
      typeof enqueue.quarantine !== "function" || typeof enqueue.recoverExpiredVideo !== "function") {
    throw new Error("Cloud video worker requires atomic enqueue/finalization and recovery RPCs.");
  }
  if (typeof execute !== "function") throw new Error("Cloud video worker requires an execution function.");
  if (typeof workerId !== "string" || !workerId.trim() || workerId.length > 128) throw new Error("Cloud video worker ID is invalid.");
  if (!Number.isInteger(leaseSeconds) || leaseSeconds < 15 || leaseSeconds > 900 ||
      !Number.isInteger(heartbeatIntervalMs) || heartbeatIntervalMs < 1000 || heartbeatIntervalMs >= leaseSeconds * 1000) {
    throw new Error("Cloud video worker lease and heartbeat settings are invalid.");
  }
  if (!Number.isInteger(deferSeconds) || deferSeconds < 5 || deferSeconds > 900) throw new Error("Cloud video worker defer interval is invalid.");
  if (typeof random !== "function") throw new Error("Cloud video worker retry jitter source is invalid.");

  const job = await queue.claim(workerId, leaseSeconds, ["video.generate"]);
  if (!job) return { claimed: false };
  if (typeof job.lease_token !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(job.lease_token)) throw new Error("Cloud video claim is missing a valid per-attempt fencing token.");
  const controller = new AbortController();
  let leaseLost = false;
  let heartbeatPending = false;
  let heartbeatError = null;
  let ownerCancellationRequested = job.cancel_requested_at !== null && job.cancel_requested_at !== undefined;
  const assertLease = async () => {
    if (leaseLost || controller.signal.aborted) throw Object.assign(new Error("Cloud video worker lease was lost."), { code: "VIDEO_WORKER_LEASE_LOST" });
    let valid = false;
    try { valid = await queue.assertLease(job.id, workerId, job.lease_token); } catch {}
    if (!valid) { leaseLost = true; controller.abort(new Error("Cloud video worker lease was lost.")); onEvent({ type: "video.job.lease_lost", jobId: job.id, workerId }); throw Object.assign(new Error("Cloud video worker lease verification failed."), { code: "VIDEO_WORKER_LEASE_LOST" }); }
    return true;
  };
  const isCancellationRequested = async () => {
    if (ownerCancellationRequested || typeof queue.cancellationRequested !== "function") return ownerCancellationRequested;
    await assertLease();
    const requested = await queue.cancellationRequested(job.id, workerId, job.lease_token);
    if (requested && !ownerCancellationRequested) {
      ownerCancellationRequested = true;
      onEvent({ type: "video.job.cancellation_requested", jobId: job.id, workerId });
    }
    return ownerCancellationRequested;
  };
  onEvent({ type: "video.job.started", jobId: job.id, workerId });

  const heartbeat = setInterval(async () => {
    if (heartbeatPending || leaseLost || controller.signal.aborted) return;
    heartbeatPending = true;
    try {
      if (!await queue.renew(job.id, workerId, leaseSeconds, job.lease_token)) {
        leaseLost = true;
        controller.abort(new Error("Cloud video worker lease was lost."));
        onEvent({ type: "video.job.lease_lost", jobId: job.id, workerId });
      } else {
        await isCancellationRequested();
      }
    } catch (error) {
      heartbeatError = error;
      leaseLost = true;
      controller.abort(new Error("Cloud video worker could not renew its lease."));
      onEvent({ type: "video.job.lease_lost", jobId: job.id, workerId });
    } finally {
      heartbeatPending = false;
    }
  }, heartbeatIntervalMs);
  heartbeat.unref?.();

  try {
    await assertLease();
    await isCancellationRequested();
    const output = await execute({ job, workerId, signal: controller.signal, assertLease, isCancellationRequested });
    if (leaseLost || controller.signal.aborted) return { claimed: true, finished: false, reason: "lease_lost", jobId: job.id };
    if (!output || !Array.isArray(output.assetIds) || typeof output.actualAmount !== "number" ||
        !Number.isFinite(output.actualAmount) || typeof output.currency !== "string") {
      throw Object.assign(new Error("Cloud video executor returned an invalid final result."), { code: "VIDEO_EXECUTOR_RESULT_INVALID" });
    }
    const persistedOutput = {
      provider: output.provider, model: output.model, providerTaskId: output.providerTaskId,
      assetIds: output.assetIds, usage: output.usage || null,
      actualAmount: output.actualAmount, actualCredits: output.actualCredits, ...(Number.isSafeInteger(output.providerCredits) ? { providerCredits: output.providerCredits } : {}), currency: output.currency,
      costEvidenceReference: output.costEvidenceReference,
      customerCreditSettlement: output.customerCreditSettlement || null
    };
    await assertLease();
    const finished = await enqueue.finish({
      jobId: job.id, workerId, leaseToken: job.lease_token, status: "succeeded",
      output: persistedOutput, actualAmount: output.actualAmount
    });
    if (!finished) return { claimed: true, finished: false, reason: "lease_lost", jobId: job.id };
    onEvent({ type: "video.job.succeeded", jobId: job.id, workerId, assetCount: output.assetIds.length });
    return { claimed: true, finished: true, status: "succeeded", jobId: job.id, output: persistedOutput };
  } catch (error) {
    if (leaseLost || controller.signal.aborted) return { claimed: true, finished: false, reason: "lease_lost", jobId: job.id };
    const code = typeof error?.code === "string" ? error.code.slice(0, 100) : "CLOUD_VIDEO_JOB_FAILED";
    const message = String(error?.message || "Cloud video generation failed.").slice(0, 500);
    if (code === "VIDEO_JOB_CANCELLED_BEFORE_SUBMISSION") {
      await assertLease();
      const outcome = await enqueue.finish({
        jobId: job.id, workerId, leaseToken: job.lease_token, status: "cancelled", error: { code, message }
      });
      const finished = outcome === true || outcome?.finished === true;
      if (!finished) return { claimed: true, finished: false, reason: "lease_lost", jobId: job.id };
      onEvent({ type: "video.job.cancelled", jobId: job.id, workerId, beforeSubmission: true });
      return { claimed: true, finished: true, status: outcome?.status || "cancelled", jobId: job.id, reason: code };
    }
    if (code === "VIDEO_PROVIDER_POLL_DEFERRED" || code === "VIDEO_PROVIDER_SUBMISSION_RETRYABLE" || code === "VIDEO_SUBSCRIPTION_CHECK_RETRYABLE") {
      const retryBaseSeconds = Number.isSafeInteger(error?.retryAfterSeconds) && error.retryAfterSeconds >= 5 && error.retryAfterSeconds <= 900
        ? error.retryAfterSeconds : deferSeconds;
      let delaySeconds = retryBaseSeconds;
      if (code === "VIDEO_PROVIDER_SUBMISSION_RETRYABLE") {
        const attempt = Number.isSafeInteger(job.attempt_count) && job.attempt_count > 0 ? job.attempt_count : 1;
        const jitter = random();
        if (!Number.isFinite(jitter) || jitter < 0 || jitter >= 1) throw new Error("Cloud video worker retry jitter source returned an invalid value.");
        const exponential = retryBaseSeconds * (2 ** Math.min(4, attempt - 1));
        delaySeconds = Math.min(900, Math.ceil(exponential * (1 + jitter * 0.5)));
      }
      const deferred = await enqueue.defer({ jobId: job.id, workerId, leaseToken: job.lease_token, delaySeconds, reasonCode: code });
      if (!deferred) return { claimed: true, finished: false, reason: "lease_lost", jobId: job.id };
      onEvent({ type: "video.job.deferred", jobId: job.id, workerId, reasonCode: code });
      return { claimed: true, finished: true, status: "queued", jobId: job.id, reason: code };
    }
    if (QUARANTINE_CODES.has(code)) {
      const quarantineOutcome = await enqueue.quarantine({ jobId: job.id, workerId, leaseToken: job.lease_token, reasonCode: code });
      const quarantined = quarantineOutcome === true || quarantineOutcome?.finished === true;
      if (!quarantined) return { claimed: true, finished: false, reason: "lease_lost", jobId: job.id };
      const persistedStatus = quarantineOutcome?.status || "needs_input";
      onEvent({ type: persistedStatus === "blocked" ? "video.job.blocked" : "video.job.needs_input", jobId: job.id, workerId, reasonCode: code });
      return { claimed: true, finished: true, status: persistedStatus, jobId: job.id, reason: code };
    }
    await assertLease();
    const failureOutcome = await enqueue.finish({
      jobId: job.id, workerId, leaseToken: job.lease_token, status: "failed",
      error: { code, message }
    });
    const failed = failureOutcome === true || failureOutcome?.finished === true;
    if (!failed) return { claimed: true, finished: false, reason: "lease_lost", jobId: job.id };
    const persistedStatus = failureOutcome?.status || "failed";
    onEvent({ type: persistedStatus === "blocked" ? "video.job.blocked" : "video.job.failed", jobId: job.id, workerId, error: { code, message } });
    return { claimed: true, finished: true, status: persistedStatus, jobId: job.id, error: { code, message } };
  } finally {
    clearInterval(heartbeat);
    if (heartbeatError) onEvent({ type: "video.job.heartbeat_error", jobId: job.id, workerId });
  }
}

export function createCloudVideoWorker({
  workerId,
  queue,
  enqueue,
  ledger,
  adapter,
  resolveAdapter,
  ingestOutputs,
  resolveActualCost,
  customerCredits,
  quoteCustomerCredits,
  authorizeSubscription,
  requireSubscription = false,
  deferSeconds = 30
} = {}) {
  if (!ledger || (!adapter && typeof resolveAdapter !== "function") ||
      (adapter && typeof resolveAdapter === "function")) {
    throw new Error("Cloud video worker requires a Postgres ledger, provider adapter, private ingestion and cost resolver.");
  }
  if (requireSubscription && typeof authorizeSubscription !== "function") {
    throw new Error("Cloud video worker subscription enforcement requires a trusted entitlement reader.");
  }
  return Object.freeze({
    async runCycle({ leaseSeconds = 90, heartbeatIntervalMs = 15000, onEvent = () => {} } = {}) {
      return runCloudVideoWorkerCycle({
        queue, enqueue, workerId, leaseSeconds, heartbeatIntervalMs, deferSeconds, onEvent,
        execute: ({ job, workerId: activeWorker, signal, assertLease, isCancellationRequested }) => executeCloudVideoGenerationJob({
          job, workerId: activeWorker, ledger, adapter, resolveAdapter, ingestOutputs, resolveActualCost,
          customerCredits, quoteCustomerCredits, authorizeSubscription, requireSubscription, signal, assertLease, isCancellationRequested
        })
      });
    },
    async recoverExpired(limit = 100) { return enqueue.recoverExpiredVideo(limit); }
  });
}
