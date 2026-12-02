import { createHash, randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { createNeonObjectStorage } from "../server/neon-object-storage.mjs";

export const APPROVED_OBJECT_RECOVERY_TARGET = Object.freeze({
  projectId: "hidden-boat-85273783",
  parentBranchId: "br-rapid-cherry-bemy096c",
  parentBranchName: "staging",
  regionId: "aws-us-east-2",
  storageRegion: "us-east-2",
  bucket: "executive-visuals-media",
  maxBranches: 10
});
const API_ORIGIN = "https://console.neon.tech/api/v2";
const CONFIRMATION = "CREATE_AND_DELETE_TWO_DISPOSABLE_OBJECT_STORAGE_BRANCHES";
const MAX_WAIT_MS = 5 * 60 * 1000;
const POLL_INTERVAL_MS = 2500;

export function validateNeonObjectRecoveryEnvironment(env = process.env) {
  const target = APPROVED_OBJECT_RECOVERY_TARGET;
  if (env.NEON_OBJECT_RECOVERY_DRILL_ENABLED !== "true" ||
      env.NEON_OBJECT_RECOVERY_DRILL_CONFIRMATION !== CONFIRMATION) {
    throw new Error("Object Storage recovery drill requires explicit approval to create and delete exactly two disposable staging branches.");
  }
  if (env.NEON_PROJECT_ID !== target.projectId ||
      env.NEON_PARENT_BRANCH_ID !== target.parentBranchId ||
      env.NEON_STORAGE_REGION !== target.storageRegion ||
      env.NEON_STORAGE_BUCKET !== target.bucket) {
    throw new Error("Object Storage recovery drill target does not match the exact approved staging project, parent, region and bucket.");
  }
  if (typeof env.NEON_API_KEY !== "string" || env.NEON_API_KEY.trim().length < 16) {
    throw new Error("Neon management API key is required.");
  }
  if (typeof env.NEON_STORAGE_ACCESS_KEY_ID !== "string" ||
      !/^[A-Za-z0-9_-]{8,256}$/.test(env.NEON_STORAGE_ACCESS_KEY_ID) ||
      typeof env.NEON_STORAGE_SECRET_ACCESS_KEY !== "string" ||
      env.NEON_STORAGE_SECRET_ACCESS_KEY.length < 16) {
    throw new Error("A parent-scoped Neon Object Storage credential with storage:write access is required.");
  }
  return true;
}

function safeCode(error, fallback = "NEON_OBJECT_RECOVERY_DRILL_FAILED") {
  return typeof error?.code === "string" && /^[A-Z0-9_]{1,100}$/.test(error.code) ? error.code : fallback;
}
function parseCollection(payload, key, label) {
  const values = Array.isArray(payload) ? payload : payload?.[key];
  if (!Array.isArray(values)) throw new Error("Neon " + label + " response is invalid.");
  return values;
}
function assertPrivateBucket(payload, bucketName) {
  const buckets = parseCollection(payload, "buckets", "bucket inventory");
  const matches = buckets.filter(item => item?.name === bucketName);
  if (matches.length !== 1 || matches[0].access_level !== "private") {
    throw new Error("The exact inherited staging bucket is missing, duplicated, or not private.");
  }
}
function digest(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}
async function expectObject(storage, path, bytes) {
  const sha256 = digest(bytes);
  const receipt = await storage.verifyObject(path, {
    expectedSize: bytes.byteLength, expectedSha256: sha256, contentType: "text/plain"
  });
  if (receipt.size !== bytes.byteLength || receipt.sha256 !== sha256 || receipt.contentType !== "text/plain") {
    throw new Error("Neon returned a mismatched synthetic-object verification receipt.");
  }
  return { path, size: bytes.byteLength, sha256 };
}
async function expectMissing(storage, path, bytes) {
  try {
    await storage.verifyObject(path, {
      expectedSize: bytes.byteLength, expectedSha256: digest(bytes), contentType: "text/plain"
    });
  } catch (error) {
    if (error?.status === 404 || error?.code === "NEON_STORAGE_HTTP_404") return true;
    throw error;
  }
  throw new Error("A synthetic object was visible on a branch where it must be absent.");
}

export async function runNeonObjectStorageBranchRecoveryDrill({
  env = process.env,
  fetchImpl = globalThis.fetch,
  storageFactory = options => createNeonObjectStorage(options),
  now = () => new Date(),
  sleep = ms => new Promise(resolveSleep => setTimeout(resolveSleep, ms)),
  maxWaitMs = MAX_WAIT_MS,
  pollIntervalMs = POLL_INTERVAL_MS
} = {}) {
  validateNeonObjectRecoveryEnvironment(env);
  const target = APPROVED_OBJECT_RECOVERY_TARGET;
  if (typeof fetchImpl !== "function" || typeof storageFactory !== "function") throw new Error("Object Storage recovery drill requires fetch and a storage adapter factory.");
  if (!Number.isInteger(maxWaitMs) || maxWaitMs < 1 || !Number.isInteger(pollIntervalMs) || pollIntervalMs < 1) throw new Error("Object Storage recovery polling configuration is invalid.");
  const startedAt = now();
  if (!(startedAt instanceof Date) || !Number.isFinite(startedAt.getTime())) throw new Error("Object Storage recovery clock is invalid.");

  const runId = randomUUID();
  const compactTime = startedAt.toISOString().replace(/[-:.TZ]/g, "").slice(0, 14);
  const seedName = "ev-os-recovery-seed-" + compactTime + "-" + runId.slice(0, 8);
  const childName = "ev-os-recovery-child-" + compactTime + "-" + runId.slice(0, 8);
  const projectPath = "/projects/" + encodeURIComponent(target.projectId);
  const parentPath = projectPath + "/branches/" + encodeURIComponent(target.parentBranchId);
  const branches = [];
  const pendingBranchSpecs = [];
  const cleanupErrors = [];
  let operationErrorCode = null;
  let failureStage = "initialization";
  const report = {
    schemaVersion: 1,
    drillType: "neon-branchable-object-storage-isolation-and-recovery",
    runId,
    target: { projectId: target.projectId, parentBranchId: target.parentBranchId, parentBranchName: target.parentBranchName, bucket: target.bucket, region: target.storageRegion },
    branchCountBefore: null,
    branchCountAfterCleanup: null,
    unexpectedComputeEndpointsDetected: false,
    inheritedBucketVerified: false,
    inheritedObjectVerified: false,
    childTombstoneIsolated: false,
    childWriteIsolated: false,
    parentObjectPreserved: false,
    parentBranchUnchanged: false,
    cleanup: [],
    unresolvedBranchNames: [],
    errors: [],
    status: "started"
  };

  async function request(method, path, body = null, label = "request") {
    let response;
    try {
      response = await fetchImpl(API_ORIGIN + path, {
        method,
        headers: { accept: "application/json", authorization: "Bearer " + env.NEON_API_KEY, ...(body ? { "content-type": "application/json" } : {}) },
        ...(body ? { body: JSON.stringify(body) } : {}),
        redirect: "error",
        signal: AbortSignal.timeout(20000)
      });
    } catch (error) {
      error.code = error.code || "NEON_" + label.toUpperCase().replaceAll(" ", "_") + "_NETWORK_ERROR";
      throw error;
    }
    if (!response.ok) {
      const error = new Error("Neon " + label + " failed (HTTP " + response.status + ").");
      error.code = "NEON_" + label.toUpperCase().replaceAll(" ", "_") + "_HTTP_" + response.status;
      error.status = response.status;
      throw error;
    }
    if (response.status === 204) return {};
    return response.json();
  }
  async function listBranches() {
    const payload = await request("GET", projectPath + "/branches?limit=100", null, "branch inventory");
    return parseCollection(payload, "branches", "branch inventory");
  }
  async function getBranch(id) {
    try {
      const payload = await request("GET", projectPath + "/branches/" + encodeURIComponent(id), null, "branch identity");
      return payload?.branch || null;
    } catch (error) {
      if (error?.status === 404) return null;
      throw error;
    }
  }
  async function waitForBranch(id, name, parentId) {
    const deadline = Date.now() + maxWaitMs;
    while (true) {
      const item = await getBranch(id);
      if (!item || item.id !== id || item.name !== name || item.parent_id !== parentId) throw new Error("Neon disposable branch identity or lineage changed.");
      if (item.current_state === "ready") return item;
      if (["failed", "deleted"].includes(item.current_state)) throw new Error("Neon disposable branch entered terminal state " + item.current_state + ".");
      if (Date.now() >= deadline) throw new Error("Neon disposable branch readiness timed out.");
      await sleep(Math.min(pollIntervalMs, Math.max(1, deadline - Date.now())));
    }
  }
  async function createBranch(name, parentId) {
    const pending = { name, parentId };
    pendingBranchSpecs.push(pending);
    let payload = null;
    let creationError = null;
    try {
      // Omitting endpoints prevents PostgreSQL compute provisioning.
      const expiresAt = new Date(startedAt.getTime() + 60 * 60 * 1000).toISOString();
      payload = await request("POST", projectPath + "/branches", {
        branch: { name, parent_id: parentId, init_source: "parent-data", expires_at: expiresAt }
      }, "disposable branch creation");
    } catch (error) {
      creationError = error;
    }
    let item = payload?.branch;
    if (!item?.id || item.name !== name || item.parent_id !== parentId) {
      // Reconcile a non-idempotent POST by its unique name; never retry creation.
      const matches = (await listBranches()).filter(candidate => candidate?.name === name && candidate?.parent_id === parentId);
      if (matches.length === 1) item = matches[0];
      else {
        pendingBranchSpecs.splice(pendingBranchSpecs.indexOf(pending), 1);
        if (creationError) throw creationError;
        throw new Error("Neon did not confirm the exact disposable branch identity.");
      }
    }
    pendingBranchSpecs.splice(pendingBranchSpecs.indexOf(pending), 1);
    const record = { id: item.id, name, parentId };
    branches.push(record);
    await waitForBranch(record.id, record.name, record.parentId);
    const endpointPayload = await request("GET", projectPath + "/branches/" + encodeURIComponent(record.id) + "/endpoints", null, "compute endpoint inspection");
    const endpoints = parseCollection(endpointPayload, "endpoints", "compute endpoint inventory");
    if (endpoints.length !== 0) {
      report.unexpectedComputeEndpointsDetected = true;
      throw new Error("Neon unexpectedly created compute for a no-compute Object Storage rehearsal branch.");
    }
    const storageDeadline = Date.now() + maxWaitMs;
    let storagePayload = null;
    while (true) {
      try {
        storagePayload = await request("GET", projectPath + "/branches/" + encodeURIComponent(record.id) + "/storage", null, "branch storage inspection");
        break;
      } catch (error) {
        if (error?.status !== 404 || Date.now() >= storageDeadline) throw error;
        await sleep(Math.min(pollIntervalMs, Math.max(1, storageDeadline - Date.now())));
      }
    }
    if (storagePayload?.enabled !== true || storagePayload.region !== target.storageRegion || typeof storagePayload.s3_endpoint !== "string") {
      throw new Error("Neon Object Storage is not enabled on the disposable branch.");
    }
    const endpoint = new URL(storagePayload.s3_endpoint);
    if (endpoint.protocol !== "https:" || !endpoint.hostname.startsWith(record.id + ".storage.")) {
      throw new Error("Neon returned an unexpected branch-scoped Object Storage endpoint.");
    }
    const bucketsPayload = await request("GET", projectPath + "/branches/" + encodeURIComponent(record.id) + "/buckets", null, "inherited bucket inspection");
    assertPrivateBucket(bucketsPayload, target.bucket);
    const storage = storageFactory({
      endpoint: storagePayload.s3_endpoint, region: target.storageRegion,
      accessKeyId: env.NEON_STORAGE_ACCESS_KEY_ID,
      secretAccessKey: env.NEON_STORAGE_SECRET_ACCESS_KEY,
      bucket: target.bucket
    });
    const ready = await storage.checkReadiness();
    if (ready?.ready !== true || ready.storage !== "private" || ready.provider !== "neon-object-storage" || ready.bucket !== target.bucket) {
      throw new Error("Neon branch storage adapter did not confirm the exact private bucket.");
    }
    return { ...record, storage };
  }
  async function cleanupBranch(record) {
    try {
      const current = await getBranch(record.id);
      if (!current) {
        report.cleanup.push({ branchId: record.id, branchName: record.name, deleted: true, confirmed: true, reason: "already_absent" });
        return;
      }
      if (current.id !== record.id || current.name !== record.name || current.parent_id !== record.parentId || current.default === true) {
        throw new Error("Refusing to delete a branch whose exact run-scoped identity and parent cannot be verified.");
      }
      let deleteError = null;
      try { await request("DELETE", projectPath + "/branches/" + encodeURIComponent(record.id), null, "disposable branch deletion"); }
      catch (error) { deleteError = error; }
      const deadline = Date.now() + maxWaitMs;
      while (true) {
        const inventory = await listBranches();
        if (!inventory.some(item => item?.id === record.id)) {
          report.cleanup.push({ branchId: record.id, branchName: record.name, deleted: true, confirmed: true });
          return;
        }
        if (deleteError) throw deleteError;
        if (Date.now() >= deadline) throw new Error("Neon disposable branch deletion remains pending after timeout.");
        await sleep(Math.min(pollIntervalMs, Math.max(1, deadline - Date.now())));
      }
    } catch (error) {
      const code = safeCode(error, "NEON_OBJECT_RECOVERY_CLEANUP_FAILED");
      cleanupErrors.push(code);
      report.cleanup.push({ branchId: record.id, branchName: record.name, deleted: false, confirmed: false, errorCode: code });
    }
  }

  try {
    failureStage = "project_preflight";
    const projectPayload = await request("GET", projectPath, null, "project preflight");
    const project = projectPayload?.project;
    if (!project || project.id !== target.projectId || project.region_id !== target.regionId) throw new Error("Neon project identity or region does not match the approved staging target.");
    failureStage = "parent_branch_preflight";
    const parentPayload = await request("GET", parentPath, null, "parent branch preflight");
    const parent = parentPayload?.branch;
    if (!parent || parent.id !== target.parentBranchId || parent.name !== target.parentBranchName || parent.default !== true || parent.current_state !== "ready") {
      throw new Error("Neon parent is not the exact ready default staging branch.");
    }
    failureStage = "parent_storage_preflight";
    const parentStoragePayload = await request("GET", parentPath + "/storage", null, "parent storage preflight");
    if (parentStoragePayload?.enabled !== true || parentStoragePayload.region !== target.storageRegion || typeof parentStoragePayload.s3_endpoint !== "string") {
      throw new Error("Neon Object Storage is not enabled on the approved staging parent.");
    }
    const parentEndpoint = new URL(parentStoragePayload.s3_endpoint);
    if (parentEndpoint.protocol !== "https:" || !parentEndpoint.hostname.startsWith(target.parentBranchId + ".storage.")) {
      throw new Error("Neon returned an unexpected parent-scoped Object Storage endpoint.");
    }
    failureStage = "parent_bucket_preflight";
    const parentBucketsPayload = await request("GET", parentPath + "/buckets", null, "parent bucket preflight");
    assertPrivateBucket(parentBucketsPayload, target.bucket);

    failureStage = "branch_inventory_preflight";
    const inventory = await listBranches();
    report.branchCountBefore = inventory.length;
    if (inventory.some(item => item?.name === seedName || item?.name === childName)) throw new Error("A unique disposable branch name unexpectedly already exists.");
    if (inventory.length + 2 > target.maxBranches) {
      throw Object.assign(new Error("Two disposable branches would exceed the conservative ten-branch rehearsal ceiling."), { code: "NEON_OBJECT_RECOVERY_BRANCH_BUDGET_EXCEEDED" });
    }

    const parentStorage = storageFactory({
      endpoint: parentStoragePayload.s3_endpoint, region: target.storageRegion,
      accessKeyId: env.NEON_STORAGE_ACCESS_KEY_ID,
      secretAccessKey: env.NEON_STORAGE_SECRET_ACCESS_KEY,
      bucket: target.bucket
    });
    failureStage = "parent_storage_adapter_readiness";
    const parentReady = await parentStorage.checkReadiness();
    if (parentReady?.ready !== true || parentReady.storage !== "private" || parentReady.bucket !== target.bucket) throw new Error("Staging parent storage did not pass private-bucket readiness.");

    const ownerId = randomUUID();
    const parentAssetId = randomUUID();
    const childAssetId = randomUUID();
    const parentObjectKey = ownerId + "/" + parentAssetId + "/parent-sentinel.txt";
    const childPath = ownerId + "/" + childAssetId + "/child-sentinel.txt";
    const parentBytes = Buffer.from("EXECUTIVE_VISUALS_NEON_BRANCH_RECOVERY_PARENT " + runId + "\n", "utf8");
    const childBytes = Buffer.from("EXECUTIVE_VISUALS_NEON_BRANCH_RECOVERY_CHILD " + runId + "\n", "utf8");
    failureStage = "parent_synthetic_absence_check";
    await expectMissing(parentStorage, parentObjectKey, parentBytes);

    failureStage = "seed_branch_create";
    const seed = await createBranch(seedName, target.parentBranchId);
    report.seedBranchId = seed.id;
    report.inheritedBucketVerified = true;
    failureStage = "seed_object_upload_and_verify";
    await expectMissing(seed.storage, parentObjectKey, parentBytes);
    await seed.storage.upload(parentObjectKey, parentBytes, "text/plain");
    report.seedObject = await expectObject(seed.storage, parentObjectKey, parentBytes);

    failureStage = "child_branch_create";
    const child = await createBranch(childName, seed.id);
    report.childBranchId = child.id;
    failureStage = "child_inherited_object_check";
    await expectObject(child.storage, parentObjectKey, parentBytes);
    report.inheritedObjectVerified = true;

    failureStage = "child_tombstone_check";
    await child.storage.remove(parentObjectKey);
    await expectMissing(child.storage, parentObjectKey, parentBytes);
    report.childTombstoneIsolated = true;

    failureStage = "child_only_object_write";
    await expectMissing(child.storage, childPath, childBytes);
    await child.storage.upload(childPath, childBytes, "text/plain");
    report.childObject = await expectObject(child.storage, childPath, childBytes);

    failureStage = "parent_isolation_check";
    await expectObject(seed.storage, parentObjectKey, parentBytes);
    await expectMissing(seed.storage, childPath, childBytes);
    report.parentObjectPreserved = true;
    await expectMissing(parentStorage, parentObjectKey, parentBytes);
    await expectMissing(parentStorage, childPath, childBytes);
    report.parentBranchUnchanged = true;
    report.childWriteIsolated = true;
    report.status = "branchable_object_storage_recovery_passed";
  } catch (error) {
    operationErrorCode = safeCode(error);
    report.failureStage = failureStage;
    report.errors.push(operationErrorCode);
  } finally {
    if (pendingBranchSpecs.length) {
      try {
        const inventory = await listBranches();
        for (const pending of [...pendingBranchSpecs]) {
          const matches = inventory.filter(item => item?.name === pending.name && item?.parent_id === pending.parentId);
          if (matches.length === 1) {
            branches.push({ id: matches[0].id, name: pending.name, parentId: pending.parentId });
            pendingBranchSpecs.splice(pendingBranchSpecs.indexOf(pending), 1);
          } else if (matches.length === 0) {
            pendingBranchSpecs.splice(pendingBranchSpecs.indexOf(pending), 1);
          } else {
            cleanupErrors.push("NEON_OBJECT_RECOVERY_BRANCH_NAME_AMBIGUOUS");
          }
        }
      } catch {
        cleanupErrors.push("NEON_OBJECT_RECOVERY_BRANCH_RECONCILIATION_FAILED");
      }
      report.unresolvedBranchNames = pendingBranchSpecs.map(item => item.name);
    }
    for (const record of [...branches].reverse()) await cleanupBranch(record);
    if (branches.length === 0) {
      report.branchCountAfterCleanup = report.branchCountBefore;
      report.orphanedBranches = [];
    } else {
      try {
        const inventory = await listBranches();
        report.branchCountAfterCleanup = inventory.length;
        report.orphanedBranches = branches.filter(record => inventory.some(item => item?.id === record.id)).map(record => ({ id: record.id, name: record.name }));
      } catch (error) {
        cleanupErrors.push(safeCode(error, "NEON_OBJECT_RECOVERY_INVENTORY_FAILED"));
        report.errors.push("NEON_OBJECT_RECOVERY_FINAL_INVENTORY_FAILED");
      }
    }
  }

  const completedAt = now();
  report.completedAt = completedAt.toISOString();
  report.elapsedSeconds = Math.max(0, Number(((completedAt.getTime() - startedAt.getTime()) / 1000).toFixed(3)));
  report.cleanupConfirmed = cleanupErrors.length === 0 && pendingBranchSpecs.length === 0 && branches.every(record => report.cleanup.some(item => item.branchId === record.id && item.confirmed === true));
  if (operationErrorCode || cleanupErrors.length || pendingBranchSpecs.length || report.orphanedBranches?.length || report.status !== "branchable_object_storage_recovery_passed") {
    report.status = cleanupErrors.length || pendingBranchSpecs.length || report.orphanedBranches?.length ? "failed_cleanup_unconfirmed" : "failed";
    const diagnostic = { failureStage, operationErrorCode, cleanupErrorCount: cleanupErrors.length, reportErrors: report.errors, reportStatus: report.status, createdBranchCount: branches.length, orphanedBranchCount: report.orphanedBranches?.length || 0 };
    const error = new Error("Neon branchable Object Storage recovery drill did not pass all isolation and cleanup checks: " + JSON.stringify(diagnostic));
    error.code = cleanupErrors[0] || operationErrorCode || "NEON_OBJECT_RECOVERY_DRILL_INCOMPLETE";
    error.report = report;
    throw error;
  }
  return Object.freeze(report);
}

async function main() {
  const report = await runNeonObjectStorageBranchRecoveryDrill();
  const outputPath = resolve(process.env.NEON_OBJECT_RECOVERY_OUTPUT || "reports/neon-object-storage-recovery.json");
  await mkdir(dirname(outputPath), { recursive: true });
  await writeFile(outputPath, JSON.stringify(report, null, 2) + "\n", { encoding: "utf8", flag: "wx" });
  process.stdout.write(JSON.stringify(report) + "\n");
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(async error => {
    process.stderr.write("NEON_OBJECT_RECOVERY_DRILL_FAILED " + safeCode(error) + "\n");
    if (error.report) {
      const outputPath = resolve(process.env.NEON_OBJECT_RECOVERY_OUTPUT || "reports/neon-object-storage-recovery.json");
      try {
        await mkdir(dirname(outputPath), { recursive: true });
        await writeFile(outputPath, JSON.stringify(error.report, null, 2) + "\n", { encoding: "utf8", flag: "wx" });
      } catch (writeError) {
        process.stderr.write("NEON_OBJECT_RECOVERY_EVIDENCE_WRITE_FAILED " + safeCode(writeError) + "\n");
      }
    }
    process.exitCode = 1;
  });
}
