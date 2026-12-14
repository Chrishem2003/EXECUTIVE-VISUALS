export const VIDEO_FINISHING_STAGE_ORDER = Object.freeze([
  "edit",
  "upscale",
  "frame-rate",
  "audio",
  "hdr"
] as const);

export type VideoFinishingStageKind = typeof VIDEO_FINISHING_STAGE_ORDER[number];

export interface VideoFinishingSource {
  assetId: string;
  ownerId: string;
  projectId: string;
  sha256: string;
  durationSeconds: number;
}

export interface VideoFinishingStageInput {
  id: string;
  kind: VideoFinishingStageKind;
  provider: string;
  model: string;
  estimatedCostMicros: number;
  reserveCostMicros: number;
  options?: Record<string, unknown>;
}

export interface CompiledVideoFinishingStep extends VideoFinishingStageInput {
  sequence: number;
  idempotencyKey: string;
  input: { kind: "source"; assetId: string; sha256: string } |
    { kind: "checkpoint"; stageId: string };
}

export interface CompiledVideoFinishingPlan {
  schemaVersion: 1;
  planId: string;
  revision: number;
  currency: "USD";
  source: VideoFinishingSource;
  budgetMicros: number;
  reservedMicros: number;
  planHash: string;
  steps: readonly CompiledVideoFinishingStep[];
}

export interface VideoFinishingCheckpoint {
  planHash: string;
  stepId: string;
  idempotencyKey: string;
  status: "running" | "succeeded" | "failed";
  attemptNumber: number;
  attemptIdempotencyKey: string;
  providerTaskId?: string;
  outputAssetId?: string;
  outputPrivate?: boolean;
  outputSha256?: string;
  actualCostMicros?: number;
  costEvidenceId?: string;
  usageSettled?: boolean;
  retryable?: boolean;
  failureEvidenceId?: string;
}

export type VideoFinishingResume =
  | { status: "ready"; step: CompiledVideoFinishingStep; inputAssetId: string; inputAssetSha256: string; attemptNumber: number; attemptIdempotencyKey: string; actualCostMicros: number; completedSteps: number }
  | { status: "blocked"; reason: string; completedSteps: number }
  | { status: "complete"; outputAssetId: string; outputSha256: string; actualCostMicros: number; completedSteps: number };

const ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const SHA256 = /^[a-f0-9]{64}$/i;
const MODEL = /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,191}$/;
const ORDER = new Map<string, number>(VIDEO_FINISHING_STAGE_ORDER.map((kind, index) => [kind, index]));

function fail(message: string): never {
  throw new Error("VIDEO_FINISHING_PLAN_INVALID: " + message);
}

function safeInteger(value: unknown, label: string): number {
  if (!Number.isSafeInteger(value) || (value as number) < 0) fail(label + " must be a non-negative safe integer.");
  return value as number;
}

function canonicalJson(value: unknown, path = "$", ancestors = new WeakSet<object>()): string {
  if (value === null || typeof value === "string" || typeof value === "boolean") return JSON.stringify(value);
  if (typeof value === "number") {
    if (!Number.isFinite(value)) fail(path + " contains a non-finite number.");
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    if (ancestors.has(value)) fail(path + " contains a cyclic reference.");
    ancestors.add(value);
    try {
      for (let i = 0; i < value.length; i++) {
        if (!Object.prototype.hasOwnProperty.call(value, i)) fail(path + " contains a sparse array.");
      }
      return "[" + value.map((item, index) => canonicalJson(item, path + "[" + index + "]", ancestors)).join(",") + "]";
    } finally { ancestors.delete(value); }
  }
  if (typeof value === "object") {
    if (ancestors.has(value)) fail(path + " contains a cyclic reference.");
    ancestors.add(value);
    try {
      const prototype = Object.getPrototypeOf(value);
      if (prototype !== Object.prototype && prototype !== null) fail(path + " must contain only plain JSON objects.");
      if (Reflect.ownKeys(value).some(key => typeof key !== "string")) fail(path + " contains symbol keys.");
      const record = value as Record<string, unknown>;
      const keys = Object.keys(record).sort();
      const fields = keys.map(key => {
        const descriptor = Object.getOwnPropertyDescriptor(record, key);
        if (!descriptor || !("value" in descriptor)) fail(path + "." + key + " must not be an accessor.");
        return JSON.stringify(key) + ":" + canonicalJson(descriptor.value, path + "." + key, ancestors);
      });
      return "{" + fields.join(",") + "}";
    } finally { ancestors.delete(value); }
  }
  fail(path + " contains a value that cannot be represented in canonical JSON.");
}

async function sha256Hex(value: string): Promise<string> {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) fail("Web Crypto SHA-256 is required to compile a durable plan.");
  const digest = await subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
}

function deepFreeze<T>(value: T): T {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    for (const child of Object.values(value as Record<string, unknown>)) deepFreeze(child);
    Object.freeze(value);
  }
  return value;
}

function validateSource(source: VideoFinishingSource): void {
  if (!source || !ID.test(source.assetId) || !ID.test(source.ownerId) || !ID.test(source.projectId)) {
    fail("Source asset, owner and project identities are required.");
  }
  if (!SHA256.test(source.sha256)) fail("Source asset must include its verified SHA-256 digest.");
  if (!Number.isFinite(source.durationSeconds) || source.durationSeconds <= 0 || source.durationSeconds > 3600) {
    fail("Source duration must be greater than zero and no more than one hour.");
  }
}

export async function compileVideoFinishingPlan(input: {
  planId: string;
  revision: number;
  source: VideoFinishingSource;
  steps: readonly VideoFinishingStageInput[];
  budgetMicros: number;
  currency?: string;
}): Promise<CompiledVideoFinishingPlan> {
  if (!input || !ID.test(input.planId)) fail("Plan identity is invalid.");
  if (!Number.isSafeInteger(input.revision) || input.revision < 1) fail("Plan revision must be a positive safe integer.");
  if (input.currency !== undefined && input.currency !== "USD") fail("Only explicitly quoted USD budgets are supported.");
  validateSource(input.source);
  const sourceSnapshot = {
    assetId: input.source.assetId, ownerId: input.source.ownerId,
    projectId: input.source.projectId, sha256: input.source.sha256,
    durationSeconds: input.source.durationSeconds
  };
  const budgetMicros = safeInteger(input.budgetMicros, "Budget");
  if (!Array.isArray(input.steps) || input.steps.length < 1 || input.steps.length > 12) {
    fail("A finishing plan must contain between one and twelve stages.");
  }

  const seen = new Set<string>();
  let previousOrder = -1;
  let reservedMicros = 0;
  let hdrCount = 0;
  const steps: CompiledVideoFinishingStep[] = input.steps.map((stage, sequence) => {
    if (!stage || !ID.test(stage.id) || seen.has(stage.id)) fail("Stage IDs must be unique valid identifiers.");
    seen.add(stage.id);
    if (!ORDER.has(stage.kind)) fail("Unsupported finishing stage: " + String(stage.kind));
    if (stage.kind === "hdr" && sequence !== input.steps.length - 1) fail("HDR conversion is a terminal stage and may appear only once.");
    const order = ORDER.get(stage.kind)!;
    if (order < previousOrder) fail("Finishing stages are out of order; edit and finishing stages cannot be replayed after later stages.");
    previousOrder = order;
    if (stage.kind === "hdr") hdrCount++;
    if (!ID.test(stage.provider) || !MODEL.test(stage.model)) fail("Each stage requires an explicit provider and model identifier.");
    const estimatedCostMicros = safeInteger(stage.estimatedCostMicros, "Estimated stage cost");
    const reserveCostMicros = safeInteger(stage.reserveCostMicros, "Stage reservation");
    if (reserveCostMicros < estimatedCostMicros) fail("A stage reservation cannot be lower than its estimate.");
    reservedMicros += reserveCostMicros;
    if (!Number.isSafeInteger(reservedMicros)) fail("Total stage reservations exceed safe integer precision.");
    if (stage.options !== undefined && (!stage.options || typeof stage.options !== "object" || Array.isArray(stage.options))) {
      fail("Stage options must be a plain JSON object.");
    }
    const options = stage.options === undefined ? undefined : JSON.parse(canonicalJson(stage.options));
    return {
      id: stage.id, kind: stage.kind, provider: stage.provider, model: stage.model,
      estimatedCostMicros, reserveCostMicros, ...(options === undefined ? {} : { options }),
      sequence,
      idempotencyKey: "video-finish:" + input.planId + ":" + input.revision + ":" + stage.id,
      input: sequence === 0
        ? { kind: "source" as const, assetId: input.source.assetId, sha256: input.source.sha256 }
        : { kind: "checkpoint" as const, stageId: input.steps[sequence - 1].id }
    };
  });
  if (hdrCount > 1 || (hdrCount === 1 && steps[steps.length - 1].kind !== "hdr")) {
    fail("HDR conversion is a terminal stage and may appear only once.");
  }
  if (reservedMicros > budgetMicros) fail("The complete reserved cost exceeds the approved plan budget.");

  const canonical = {
    schemaVersion: 1, planId: input.planId, revision: input.revision, currency: "USD",
    source: sourceSnapshot, budgetMicros, reservedMicros,
    steps: steps.map(({ sequence, idempotencyKey, input: stepInput, ...stage }) => ({
      ...stage, sequence, idempotencyKey, input: stepInput
    }))
  };
  const planHash = await sha256Hex(canonicalJson(canonical));
  return Object.freeze({
    schemaVersion: 1, planId: input.planId, revision: input.revision, currency: "USD",
    source: deepFreeze(sourceSnapshot), budgetMicros, reservedMicros, planHash,
    steps: deepFreeze(steps)
  });
}

export function resolveVideoFinishingResume(
  plan: CompiledVideoFinishingPlan,
  checkpoints: readonly VideoFinishingCheckpoint[]
): VideoFinishingResume {
  if (!plan || plan.schemaVersion !== 1 || !SHA256.test(plan.planHash) || !Array.isArray(plan.steps)) {
    return { status: "blocked", reason: "The compiled finishing plan is invalid.", completedSteps: 0 };
  }
  if (!Array.isArray(checkpoints)) return { status: "blocked", reason: "Checkpoint history is invalid.", completedSteps: 0 };

  const byStep = new Map<string, VideoFinishingCheckpoint[]>();
  const providerTaskIds = new Set<string>();
  const costEvidenceIds = new Set<string>();
  const failureEvidenceIds = new Set<string>();
  for (const checkpoint of checkpoints) {
    if (!checkpoint || !plan.steps.some(step => step.id === checkpoint.stepId)) {
      return { status: "blocked", reason: "Checkpoint history contains an unknown stage.", completedSteps: 0 };
    }
    if (checkpoint.planHash !== plan.planHash) {
      return { status: "blocked", reason: "Checkpoint belongs to a different immutable plan revision.", completedSteps: 0 };
    }
    const step = plan.steps.find(item => item.id === checkpoint.stepId)!;
    if (checkpoint.idempotencyKey !== step.idempotencyKey ||
        !Number.isSafeInteger(checkpoint.attemptNumber) || checkpoint.attemptNumber < 1 ||
        checkpoint.attemptIdempotencyKey !== step.idempotencyKey + ":attempt:" + checkpoint.attemptNumber) {
      return { status: "blocked", reason: "Checkpoint stage or attempt idempotency identity does not match the immutable plan.", completedSteps: 0 };
    }
    const attempts = byStep.get(checkpoint.stepId) || [];
    if (attempts.some(item => item.attemptNumber === checkpoint.attemptNumber)) {
      return { status: "blocked", reason: "Checkpoint history contains a duplicate stage attempt.", completedSteps: 0 };
    }
    if (checkpoint.providerTaskId) {
      if (providerTaskIds.has(checkpoint.providerTaskId)) {
        return { status: "blocked", reason: "Provider task identity was reused across finishing attempts.", completedSteps: 0 };
      }
      providerTaskIds.add(checkpoint.providerTaskId);
    }
    if (checkpoint.costEvidenceId) {
      if (costEvidenceIds.has(checkpoint.costEvidenceId)) {
        return { status: "blocked", reason: "Actual-cost evidence was reused across finishing attempts.", completedSteps: 0 };
      }
      costEvidenceIds.add(checkpoint.costEvidenceId);
    }
    if (checkpoint.failureEvidenceId) {
      if (failureEvidenceIds.has(checkpoint.failureEvidenceId)) {
        return { status: "blocked", reason: "Failure evidence was reused across finishing attempts.", completedSteps: 0 };
      }
      failureEvidenceIds.add(checkpoint.failureEvidenceId);
    }
    attempts.push(checkpoint);
    byStep.set(checkpoint.stepId, attempts);
  }

  let completedSteps = 0;
  let actualCostMicros = 0;
  let lastOutput: { assetId: string; sha256: string } = {
    assetId: plan.source.assetId, sha256: plan.source.sha256
  };
  for (let index = 0; index < plan.steps.length; index++) {
    const step = plan.steps[index];
    const attempts = (byStep.get(step.id) || []).sort((a, b) => a.attemptNumber - b.attemptNumber);
    if (attempts.length === 0) {
      if (plan.steps.slice(index + 1).some(later => (byStep.get(later.id) || []).length > 0)) {
        return { status: "blocked", reason: "A later stage checkpoint exists while an earlier stage is missing.", completedSteps };
      }
      const attemptNumber = 1;
      return {
        status: "ready", step, inputAssetId: lastOutput.assetId, inputAssetSha256: lastOutput.sha256,
        attemptNumber, attemptIdempotencyKey: step.idempotencyKey + ":attempt:" + attemptNumber, actualCostMicros, completedSteps
      };
    }

    let stageActualCostMicros = 0;
    let finalOutput: { assetId: string; sha256: string } | undefined;
    for (let attemptIndex = 0; attemptIndex < attempts.length; attemptIndex++) {
      const checkpoint = attempts[attemptIndex];
      if (checkpoint.attemptNumber !== attemptIndex + 1) {
        return { status: "blocked", reason: "Stage attempt history contains a gap; reconcile the missing attempt before retrying.", completedSteps };
      }
      const hasSettledCost = checkpoint.usageSettled === true &&
        Number.isSafeInteger(checkpoint.actualCostMicros) && (checkpoint.actualCostMicros as number) >= 0 &&
        ID.test(String(checkpoint.costEvidenceId || "")) &&
        ID.test(String(checkpoint.providerTaskId || ""));
      if (checkpoint.status === "running") {
        return { status: "blocked", reason: "A stage has an unresolved provider task; reconcile its task receipt before retrying.", completedSteps };
      }
      if (checkpoint.status === "failed") {
        if (checkpoint.retryable !== true || checkpoint.usageSettled !== true ||
            !ID.test(String(checkpoint.failureEvidenceId || "")) || !hasSettledCost) {
          return { status: "blocked", reason: "Failed stage requires settled usage and explicit retry evidence before it can resume.", completedSteps };
        }
      } else if (checkpoint.status === "succeeded") {
        if (attemptIndex !== attempts.length - 1) {
          return { status: "blocked", reason: "A successful stage cannot be replayed by a later attempt.", completedSteps };
        }
        if (!hasSettledCost || !ID.test(String(checkpoint.outputAssetId || "")) ||
            checkpoint.outputPrivate !== true || !SHA256.test(String(checkpoint.outputSha256 || ""))) {
          return { status: "blocked", reason: "Successful stage requires a private output digest and settled provider usage evidence.", completedSteps };
        }
        finalOutput = { assetId: checkpoint.outputAssetId!, sha256: checkpoint.outputSha256! };
      } else {
        return { status: "blocked", reason: "Checkpoint contains an unsupported attempt state.", completedSteps };
      }
      stageActualCostMicros += checkpoint.actualCostMicros as number;
      actualCostMicros += checkpoint.actualCostMicros as number;
      if (!Number.isSafeInteger(stageActualCostMicros) || stageActualCostMicros > step.reserveCostMicros) {
        return { status: "blocked", reason: "Cumulative attempts for a stage exceeded its approved reservation.", completedSteps };
      }
      if (!Number.isSafeInteger(actualCostMicros) || actualCostMicros > plan.budgetMicros) {
        return { status: "blocked", reason: "Reconciled actual provider cost exceeds the approved plan budget.", completedSteps };
      }
    }

    const latest = attempts[attempts.length - 1];
    if (latest.status === "failed") {
      const attemptNumber = latest.attemptNumber + 1;
      return {
        status: "ready", step, inputAssetId: lastOutput.assetId, inputAssetSha256: lastOutput.sha256,
        attemptNumber, attemptIdempotencyKey: step.idempotencyKey + ":attempt:" + attemptNumber, actualCostMicros, completedSteps
      };
    }
    if (!finalOutput) return { status: "blocked", reason: "Stage output checkpoint is incomplete.", completedSteps };
    lastOutput = finalOutput;
    completedSteps++;
  }
  return { status: "complete", outputAssetId: lastOutput.assetId, outputSha256: lastOutput.sha256, actualCostMicros, completedSteps };
}
