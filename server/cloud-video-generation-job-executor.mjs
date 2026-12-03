const fail = (message, code) => Object.assign(new Error(message), { code });
const RETRYABLE_SUBMISSION_CODES = new Set(["RUNWAY_RATE_LIMITED", "RUNWAY_SERVER_ERROR"]);
const COMMERCIAL_CREDIT_PROVIDERS = new Set(["fal", "luma", "replicate", "google-veo", "heygen"]);
function jobInput(job) {
  const value = job?.input;
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw fail("Cloud video job input must be a JSON object.", "VIDEO_JOB_INPUT_INVALID");
  }
  return value;
}

/**
 * Hosted executor using only the Postgres submission ledger. Provider POSTs
 * are one-shot; ambiguous outcomes are returned as reconciliation work.
 */
export async function executeCloudVideoGenerationJob({
  job,
  workerId,
  ledger,
  adapter,
  resolveAdapter,
  ingestOutputs,
  resolveActualCost,
  customerCredits,
  signal,
  assertLease = async () => true
} = {}) {
  if (!job?.id || !job?.owner_id || job.job_type !== "video.generate" ||
      typeof workerId !== "string" || !workerId.trim() || workerId.length > 128) {
    throw fail("Cloud video executor requires an owned leased video.generate job.", "VIDEO_JOB_INVALID");
  }
  if (!ledger || typeof ledger.prepare !== "function" || typeof ledger.begin !== "function" ||
      typeof ledger.record !== "function" || typeof ledger.markUnknown !== "function") {
    throw new Error("Cloud video executor requires the Postgres submission ledger.");
  }
  if (adapter !== undefined && typeof resolveAdapter === "function") {
    throw fail("Provide either a fixed adapter or an adapter resolver, not both.", "VIDEO_ADAPTER_CONFIGURATION_INVALID");
  }

  if (typeof job.lease_token !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(job.lease_token)) {
    throw fail("Cloud video job is missing its per-attempt fencing token.", "VIDEO_WORKER_LEASE_LOST");
  }
  const ensureLease = async () => {
    if (signal?.aborted || await assertLease() !== true) throw fail("Cloud video worker lease was lost.", "VIDEO_WORKER_LEASE_LOST");
  };
  const input = jobInput(job);
  let selectedAdapter = adapter;
  if (typeof resolveAdapter === "function") {
    try { selectedAdapter = await resolveAdapter({ provider: input.provider, model: input.model, job }); }
    catch { throw fail("No authorized execution adapter is registered for this provider/model.", "VIDEO_ADAPTER_UNAVAILABLE"); }
  }
  if (!selectedAdapter || typeof selectedAdapter.provider !== "string" || !selectedAdapter.provider.trim() ||
      typeof selectedAdapter.model !== "string" || !selectedAdapter.model.trim() ||
      typeof selectedAdapter.submit !== "function" || typeof selectedAdapter.getStatus !== "function") {
    throw fail("A supported, model-bound remote video adapter is required.", "VIDEO_ADAPTER_UNAVAILABLE");
  }
  const minimumPollIntervalMs = selectedAdapter.minimumPollIntervalMs === undefined
    ? 5000 : selectedAdapter.minimumPollIntervalMs;
  if (!Number.isSafeInteger(minimumPollIntervalMs) || minimumPollIntervalMs < 5000 || minimumPollIntervalMs > 900000) {
    throw fail("Provider polling interval must be an integer between 5 seconds and 15 minutes.", "VIDEO_ADAPTER_CONFIGURATION_INVALID");
  }
  const minimumPollSeconds = Math.ceil(minimumPollIntervalMs / 1000);
  if (input.provider !== selectedAdapter.provider || input.model !== selectedAdapter.model ||
      typeof input.requestHash !== "string" || !/^[a-f0-9]{64}$/.test(input.requestHash)) {
    throw fail("Cloud video job provider, model or request hash is inconsistent.", "VIDEO_JOB_INPUT_MISMATCH");
  }
  const selectedIngestOutputs = typeof ingestOutputs === "function" ? ingestOutputs : selectedAdapter.ingestOutputs;
  const selectedResolveActualCost = typeof resolveActualCost === "function" ? resolveActualCost : selectedAdapter.resolveActualCost;
  if (typeof selectedIngestOutputs !== "function" || typeof selectedResolveActualCost !== "function") {
    throw fail("Provider-specific private output ingestion and authoritative cost resolution are mandatory.", "VIDEO_EXECUTION_GATES_MISSING");
  }
  const commercialCreditProvider = COMMERCIAL_CREDIT_PROVIDERS.has(input.provider);
  if (commercialCreditProvider &&
      (typeof customerCredits?.reserveJob !== "function" || typeof customerCredits?.settleJob !== "function")) {
    throw fail("This provider requires atomic customer-credit reservation and settlement services before any paid submission.", "VIDEO_CUSTOMER_CREDIT_RESERVATION_REQUIRED");
  }
  await ensureLease();

  const prepared = await ledger.prepare({
    jobId: job.id, ownerId: job.owner_id, workerId, leaseToken: job.lease_token, provider: input.provider,
    model: input.model, requestHash: input.requestHash
  });
  let state = prepared.state;
  let providerTaskId = prepared.provider_task_id || null;
  let submissionMetadata = prepared.metadata && typeof prepared.metadata === "object" && !Array.isArray(prepared.metadata)
    ? prepared.metadata : {};
  if (state === "unknown" || state === "submitting") {
    throw fail("Provider submission outcome is ambiguous and requires reconciliation.", "VIDEO_SUBMISSION_REQUIRES_RECONCILIATION");
  }
  if (state !== "prepared" && state !== "submitted") {
    throw fail("Cloud video submission ledger is already terminal.", "VIDEO_SUBMISSION_TERMINAL");
  }
  if (state === "submitted" && input.provider === "runway" && !input.workflowQuoteId) {
    throw fail("Submitted Runway jobs without their approved workflow credit quote require reconciliation.", "VIDEO_WORKFLOW_CREDIT_QUOTE_REQUIRED");
  }

  if (state === "prepared") {
    if (commercialCreditProvider && typeof selectedAdapter.preflight !== "function") {
      throw fail("This provider requires an exact-model commercial preflight quote before customer credits can be reserved.", "VIDEO_PREFLIGHT_REQUIRED");
    }
    if (input.provider === "runway" && !input.workflowQuoteId) {
      throw fail("Runway jobs require a consumed, approved workflow quote with a linked customer-credit reservation before provider submission.", "VIDEO_WORKFLOW_CREDIT_QUOTE_REQUIRED");
    }
    const providerInput = typeof selectedAdapter.prepareInput === "function"
      ? await selectedAdapter.prepareInput(input, { job })
      : input;
    let preflightQuote = null;
    if (typeof selectedAdapter.preflight === "function") {
      try {
        preflightQuote = await selectedAdapter.preflight(providerInput, { job });
      } catch {
        throw fail("Provider preflight could not establish a safe generation quote; no paid task was submitted.", "VIDEO_PREFLIGHT_REJECTED");
      }
      const reservedAmount = Number(job.estimated_cost?.amount);
      const commercialPricingRequired = COMMERCIAL_CREDIT_PROVIDERS.has(input.provider);
      if (!preflightQuote || preflightQuote.billable !== false ||
          typeof preflightQuote.estimatedUsd !== "number" || !Number.isFinite(preflightQuote.estimatedUsd) ||
          preflightQuote.estimatedUsd < 0 || preflightQuote.currency !== job.estimated_cost?.currency ||
          !Number.isFinite(reservedAmount) || preflightQuote.estimatedUsd > reservedAmount ||
          typeof preflightQuote.model !== "string" || !preflightQuote.model.trim() ||
          (commercialPricingRequired && (!Number.isSafeInteger(preflightQuote.estimatedCredits) || preflightQuote.estimatedCredits < 1 ||
            !Number.isSafeInteger(preflightQuote.maximumCustomerCredits) || preflightQuote.maximumCustomerCredits < preflightQuote.estimatedCredits ||
            !Number.isFinite(preflightQuote.maximumProviderCostUsd) || preflightQuote.maximumProviderCostUsd !== reservedAmount ||
            !Number.isFinite(preflightQuote.maximumCustomerAmountUsd) || preflightQuote.maximumCustomerAmountUsd <= reservedAmount ||
            !Number.isFinite(preflightQuote.customerAmountUsd) || preflightQuote.customerAmountUsd <= preflightQuote.estimatedUsd ||
            !Number.isFinite(preflightQuote.grossMargin) || preflightQuote.grossMargin <= 0 ||
            !Number.isFinite(preflightQuote.maximumGrossMargin) || preflightQuote.maximumGrossMargin <= 0 ||
            !preflightQuote.commercialPolicySnapshot || preflightQuote.commercialPolicySnapshot.provider !== input.provider ||
            preflightQuote.commercialPolicySnapshot.model !== input.model || preflightQuote.commercialPolicySnapshot.operation !== "video.generate" ||
            !Number.isSafeInteger(preflightQuote.commercialPolicySnapshot.creditsPerUsd) ||
            typeof preflightQuote.pricingVersion !== "string" || !preflightQuote.pricingVersion.trim()))) {
        throw fail("Provider preflight quote is invalid, lacks a profitable customer-credit estimate or exceeds the approved provider-cost reservation; no paid task was submitted.", "VIDEO_PREFLIGHT_REJECTED");
      }
    }
    if (commercialCreditProvider) {
      // Reserve the customer's selling-price credits before the provider can
      // incur a charge. The job-scoped idempotency key makes worker retries safe.
      try {
        await ensureLease();
        await customerCredits.reserveJob({
          jobId: job.id,
          ownerId: job.owner_id,
          credits: preflightQuote.maximumCustomerCredits,
          idempotencyKey: "video-generation:" + job.id
        });
      } catch {
        throw fail("Customer credits could not be atomically reserved; no paid provider task was submitted.", "VIDEO_CUSTOMER_CREDIT_RESERVATION_FAILED");
      }
    }
    await ensureLease();
    const began = await ledger.begin(job.id, workerId, job.lease_token);
    if (!began) throw fail("Another worker owns the provider submission transition.", "VIDEO_SUBMISSION_IN_PROGRESS");
    let submitted;
    try {
      await ensureLease();
      submitted = await selectedAdapter.submit(providerInput, { job, preflightQuote, signal });
    } catch (error) {
      // Only explicit provider responses documented as safe to retry may reset
      // the Neon ledger from submitting to prepared. A timeout, malformed
      // success, missing task ID, or undocumented response stays quarantined.
      if (error?.retryable === true && RETRYABLE_SUBMISSION_CODES.has(error?.code) &&
          typeof ledger.retry === "function") {
        await ensureLease();
        let reset = false;
        try { reset = await ledger.retry(job.id, workerId, job.lease_token, error.code); } catch {}
        if (reset === true) {
          const deferred = fail("Provider explicitly rejected the submission as retryable; the durable submission has been reset for a bounded retry.", "VIDEO_PROVIDER_SUBMISSION_RETRYABLE");
          deferred.retryAfterSeconds = Number.isSafeInteger(error.retryAfterSeconds) && error.retryAfterSeconds >= 5 && error.retryAfterSeconds <= 900
            ? error.retryAfterSeconds : 30;
          throw deferred;
        }
      }
      try { await ledger.markUnknown(job.id, workerId, error?.code || "PROVIDER_SUBMISSION_OUTCOME_UNKNOWN", job.lease_token); } catch {}
      throw fail("Provider submission outcome is unknown and has been quarantined.", "VIDEO_SUBMISSION_REQUIRES_RECONCILIATION");
    }
    if (!submitted || typeof submitted.taskId !== "string" || !submitted.taskId.trim()) {
      try { await ledger.markUnknown(job.id, workerId, "PROVIDER_TASK_ID_MISSING", job.lease_token); } catch {}
      throw fail("Provider did not return a durable task ID; reconciliation is required.", "VIDEO_SUBMISSION_REQUIRES_RECONCILIATION");
    }
    let recordMetadata;
    try {
      if (submitted.metadata !== undefined &&
          (!submitted.metadata || typeof submitted.metadata !== "object" || Array.isArray(submitted.metadata))) {
        throw fail("Provider submission metadata must be a JSON object.", "VIDEO_SUBMISSION_METADATA_INVALID");
      }
      const submittedMetadata = submitted.metadata || {};
      const metadataText = JSON.stringify(submittedMetadata);
      if (Buffer.byteLength(metadataText) > 7000) {
        throw fail("Provider submission metadata exceeded the durable ledger limit.", "VIDEO_SUBMISSION_METADATA_INVALID");
      }
      recordMetadata = { acceptedStatus: submitted.status || "queued", ...(preflightQuote ? { preflightQuote: { configId: preflightQuote.configId, model: preflightQuote.model, provider: preflightQuote.provider, estimatedCredits: preflightQuote.estimatedCredits, maximumCustomerCredits: preflightQuote.maximumCustomerCredits, maximumCustomerAmountUsd: preflightQuote.maximumCustomerAmountUsd, maximumProviderCostUsd: preflightQuote.maximumProviderCostUsd, maximumGrossMargin: preflightQuote.maximumGrossMargin, commercialPolicySnapshot: preflightQuote.commercialPolicySnapshot, pricingVersion: preflightQuote.pricingVersion, customerAmountUsd: preflightQuote.customerAmountUsd, grossMargin: preflightQuote.grossMargin, estimatedUsd: preflightQuote.estimatedUsd, currency: preflightQuote.currency } } : {}), ...submittedMetadata };
      if (Buffer.byteLength(JSON.stringify(recordMetadata)) > 7000) throw fail("Durable provider submission metadata exceeded the ledger limit.", "VIDEO_SUBMISSION_METADATA_INVALID");
      await ensureLease();
      const recorded = await ledger.record(job.id, workerId, submitted.taskId, recordMetadata, job.lease_token);
      if (!recorded) throw new Error("Provider task ID was not recorded.");
    } catch {
      // The RPC may have committed despite a lost response. The job is held
      // for reconciliation instead of risking a second paid POST.
      throw fail("Provider task ID persistence is uncertain; reconciliation is required.", "VIDEO_SUBMISSION_REQUIRES_RECONCILIATION");
    }
    providerTaskId = submitted.taskId;
    submissionMetadata = recordMetadata;
    state = "submitted";
  }

  if (state !== "submitted" || !providerTaskId) {
    throw fail("Cloud video submission has no pollable provider task ID.", "VIDEO_SUBMISSION_REQUIRES_RECONCILIATION");
  }

  if (signal?.aborted) throw fail("Cloud video worker lease was lost.", "VIDEO_WORKER_LEASE_LOST");
  let task;
  try {
    task = await selectedAdapter.getStatus(providerTaskId, { job, workerId });
  } catch {
    const deferred = fail("Provider status is temporarily unavailable; polling will resume on a later lease.", "VIDEO_PROVIDER_POLL_DEFERRED");
    deferred.retryAfterSeconds = minimumPollSeconds;
    throw deferred;
  }
  if (signal?.aborted) throw fail("Cloud video worker lease was lost.", "VIDEO_WORKER_LEASE_LOST");
  if (task.status === "canceled") {
    // Provider cancellation is not proof of a refund. Runway may still charge
    // when cancellation races with a transition to RUNNING, so retain the
    // reservation and require provider billing evidence before settlement.
    throw fail("Provider task is canceled, but its final billable amount is not yet verified; retain the reservation for reconciliation.", "VIDEO_PROVIDER_CANCELLATION_COST_UNRESOLVED");
  }
  if (task.status === "failed") {
    if (input.provider === "runway" && ["veo3.1", "veo3.1_fast"].includes(input.model)) {
      // Veo moderation failures may still incur provider charges. Do not
      // release the approved reservation until linked-workspace usage has
      // been reconciled by the operator.
      throw fail(
        "Runway Veo task failed; provider usage may still be billable. Keep the reservation for billing reconciliation.",
        "VIDEO_PROVIDER_FAILURE_COST_UNRESOLVED"
      );
    }
    throw fail(task.failure || "Video provider task failed.", task.failureCode || "VIDEO_PROVIDER_FAILED");
  }
  if (task.status !== "succeeded") {
    if (task.status !== "queued" && task.status !== "running") {
      throw fail("Provider returned an unsupported task state.", "VIDEO_PROVIDER_STATUS_INVALID");
    }
    const deferred = fail("Video generation is still running; polling will resume on a later lease.", "VIDEO_PROVIDER_POLL_DEFERRED");
    const providerRetrySeconds = Number.isSafeInteger(task.retryAfterSeconds) && task.retryAfterSeconds >= 5 && task.retryAfterSeconds <= 900
      ? task.retryAfterSeconds : 0;
    deferred.retryAfterSeconds = Math.max(minimumPollSeconds, providerRetrySeconds);
    throw deferred;
  }
  if (!Array.isArray(task.outputUrls) || task.outputUrls.length < 1 || task.outputUrls.length > 10) {
    throw fail("Provider completed without a bounded output collection.", "VIDEO_OUTPUT_COLLECTION_INVALID");
  }
  let cost;
  try { await ensureLease(); cost = await selectedResolveActualCost({ job, input, task, providerTaskId, submissionMetadata, commercialPolicySnapshot: submissionMetadata.preflightQuote?.commercialPolicySnapshot, pricingVersionSnapshot: submissionMetadata.preflightQuote?.pricingVersion }); }
  catch { throw fail("Actual provider cost could not be verified; budget remains reserved for review.", "VIDEO_BUDGET_COST_UNRESOLVED"); }
  if (signal?.aborted) throw fail("Cloud video worker lease was lost.", "VIDEO_WORKER_LEASE_LOST");
  const approved = job.estimated_cost;
  const reservedAmount = Number(approved?.amount);
  if (!cost || typeof cost.amount !== "number" || !Number.isFinite(cost.amount) || cost.amount < 0 ||
      typeof cost.currency !== "string" || cost.currency !== approved?.currency ||
      !Number.isFinite(reservedAmount) || cost.amount > reservedAmount ||
      typeof cost.evidenceReference !== "string" || !cost.evidenceReference.trim() || cost.evidenceReference.length > 1000) {
    throw fail("Actual provider cost does not match the approved reservation or lacks evidence.", "VIDEO_BUDGET_COST_UNRESOLVED");
  }
  let customerCreditSettlement = null;
  if (input.workflowQuoteId || commercialCreditProvider) {
    if (!customerCredits || typeof customerCredits.settleJob !== "function") {
      throw fail("Workflow generation completed without a customer-credit settlement service.", "VIDEO_CUSTOMER_CREDIT_SETTLEMENT_UNAVAILABLE");
    }
    if (!Number.isSafeInteger(cost.actualCredits) || cost.actualCredits < 0 || cost.actualCredits > 1000000000) {
      throw fail("Provider cost evidence did not include an authoritative integer customer-credit amount.", "VIDEO_CUSTOMER_CREDIT_SETTLEMENT_UNRESOLVED");
    }
    try {
      customerCreditSettlement = await customerCredits.settleJob({
        jobId: job.id,
        ownerId: job.owner_id,
        provider: input.provider,
        actualCredits: cost.actualCredits,
        evidence: {
          provider: input.provider,
          evidenceType: "provider_task_receipt",
          evidenceId: providerTaskId,
          evidenceReference: cost.evidenceReference
        }
      });
    } catch {
      throw fail("Provider cost is known but customer-credit settlement could not be durably confirmed; job requires reconciliation.", "VIDEO_CUSTOMER_CREDIT_SETTLEMENT_UNRESOLVED");
    }
  }
  let ingested;
  try { ingested = await selectedIngestOutputs({ job, input, task, providerTaskId }); }
  catch (error) {
    const cleanupPending = error?.cleanupPending === true;
    const held = fail(
      cleanupPending
        ? "Private output ingestion failed and compensating asset cleanup is pending."
        : "Private output ingestion failed; the completed provider task is held for review.",
      cleanupPending ? "VIDEO_OUTPUT_INGESTION_CLEANUP_PENDING" : "VIDEO_OUTPUT_INGESTION_REQUIRES_REVIEW"
    );
    if (cleanupPending) held.cleanupPending = true;
    throw held;
  }
  if (signal?.aborted) throw fail("Cloud video worker lease was lost.", "VIDEO_WORKER_LEASE_LOST");
  if (!ingested || !Array.isArray(ingested.assetIds) || ingested.assetIds.length !== task.outputUrls.length ||
      ingested.assetIds.some(id => typeof id !== "string" || !id.trim())) {
    throw fail("Private output ingestion did not register every output asset.", "VIDEO_OUTPUT_INGESTION_REQUIRES_REVIEW");
  }
  return Object.freeze({
    provider: input.provider,
    model: typeof cost.model === "string" && cost.model.trim() ? cost.model : input.model,
    providerTaskId,
    assetIds: Object.freeze([...ingested.assetIds]),
    usage: ingested.usage || null,
    actualAmount: cost.amount,
    actualCredits: Number.isSafeInteger(cost.actualCredits) ? cost.actualCredits : null,
    currency: cost.currency,
    costEvidenceReference: cost.evidenceReference,
    customerCreditSettlement
  });
}
