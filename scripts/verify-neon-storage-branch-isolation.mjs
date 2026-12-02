import { createHash, randomUUID } from "node:crypto";
import { pathToFileURL } from "node:url";
import { createNeonObjectStorage } from "../server/neon-object-storage.mjs";

export const APPROVED_NEON_RECOVERY_TARGET = Object.freeze({
  projectId: "hidden-boat-85273783",
  parentBranchId: "br-rapid-cherry-bemy096c",
  region: "us-east-2",
  bucket: "executive-visuals-media"
});
const API_ORIGIN = "https://console.neon.tech/api/v2";
const MAX_BYTES = 1024 * 1024;

function safeCode(error, fallback) {
  return typeof error?.code === "string" && /^[A-Z0-9_]{1,100}$/.test(error.code) ? error.code : fallback;
}

export function validateNeonStorageRecoveryTarget(env = process.env) {
  const target = APPROVED_NEON_RECOVERY_TARGET;
  if (env.NEON_STORAGE_RECOVERY_ENABLED !== "true" ||
      env.NEON_STORAGE_RECOVERY_CONFIRMATION !== "RUN_DISPOSABLE_STAGING_BRANCH_ISOLATION") {
    throw new Error("Neon branch storage recovery requires explicit disposable-staging confirmation.");
  }
  if (env.NEON_STORAGE_PROJECT_ID !== target.projectId ||
      env.NEON_STORAGE_PARENT_BRANCH_ID !== target.parentBranchId ||
      env.NEON_STORAGE_REGION !== target.region ||
      env.NEON_STORAGE_BUCKET !== target.bucket) {
    throw new Error("Neon branch storage recovery target does not match the exact approved staging project, parent branch, region and private bucket.");
  }
  let endpoint;
  try { endpoint = new URL(String(env.NEON_STORAGE_ENDPOINT || "")); }
  catch { throw new Error("Neon parent storage endpoint is missing or invalid."); }
  const host = endpoint.hostname.toLowerCase();
  const expectedHost = new RegExp("^" + target.parentBranchId + "\\.storage\\.c-[a-z0-9-]+\\." + target.region + "\\.aws\\.neon\\.tech$");
  if (endpoint.protocol !== "https:" || endpoint.username || endpoint.password ||
      endpoint.pathname !== "/" || endpoint.search || endpoint.hash || !expectedHost.test(host)) {
    throw new Error("Neon storage endpoint is not the exact approved staging parent endpoint.");
  }
  if (!/^nak_live_[A-Za-z0-9_-]{8,}$/.test(String(env.NEON_STORAGE_ACCESS_KEY_ID || "")) ||
      !/^nsk_live_[A-Za-z0-9_-]{8,}$/.test(String(env.NEON_STORAGE_SECRET_ACCESS_KEY || ""))) {
    throw new Error("Neon branch storage recovery requires valid server-side storage credentials.");
  }
  if (typeof env.NEON_API_KEY !== "string" || env.NEON_API_KEY.trim().length < 16) {
    throw new Error("Neon API key is required for disposable branch lifecycle operations.");
  }
  return Object.freeze({
    projectId: target.projectId,
    parentBranchId: target.parentBranchId,
    region: target.region,
    bucket: target.bucket,
    endpointHost: host
  });
}

function childStorageEndpoint(parentEndpoint, childBranchId) {
  const parent = new URL(parentEndpoint);
  const match = parent.hostname.match(/^br-[^.]+(\.storage\.c-[a-z0-9-]+\.[a-z0-9-]+\.aws\.neon\.tech)$/);
  if (parent.protocol !== "https:" || !match || !/^br-[a-z0-9-]{6,60}$/.test(childBranchId)) {
    throw new Error("Cannot safely derive the disposable child storage endpoint.");
  }
  return "https://" + childBranchId + match[1];
}

export async function runNeonStorageBranchIsolation({
  env = process.env,
  fetchImpl = globalThis.fetch,
  createStorage = options => createNeonObjectStorage(options),
  uuid = randomUUID,
  delay = ms => new Promise(resolve => setTimeout(resolve, ms)),
  maxPolls = 30
} = {}) {
  const target = validateNeonStorageRecoveryTarget(env);
  if (typeof fetchImpl !== "function" || typeof createStorage !== "function") {
    throw new Error("Neon branch recovery requires fetch and a storage adapter factory.");
  }
  if (!Number.isInteger(maxPolls) || maxPolls < 1 || maxPolls > 60) {
    throw new Error("Neon branch readiness polling limit is invalid.");
  }

  const parentEndpoint = new URL(env.NEON_STORAGE_ENDPOINT).origin;
  const parentStorage = createStorage({
    endpoint: parentEndpoint,
    region: target.region,
    accessKeyId: env.NEON_STORAGE_ACCESS_KEY_ID,
    secretAccessKey: env.NEON_STORAGE_SECRET_ACCESS_KEY,
    bucket: target.bucket,
    maxBytes: MAX_BYTES
  });
  const branchName = "ev-storage-recovery-" + String(uuid()).replace(/-/g, "").slice(0, 20);
  if (!/^ev-storage-recovery-[a-f0-9]{20}$/.test(branchName)) {
    throw new Error("Neon recovery branch name generator returned an invalid identifier.");
  }
  const parentOwner = uuid();
  const parentProject = uuid();
  const childOwner = uuid();
  const childProject = uuid();
  const parentPath = parentOwner + "/" + parentProject + "/parent-sentinel.txt";
  const childPath = childOwner + "/" + childProject + "/child-sentinel.txt";
  const parentBytes = Buffer.from("Executive Visuals Neon parent sentinel " + uuid() + "\n", "utf8");
  const childBytes = Buffer.from("Executive Visuals Neon child sentinel " + uuid() + "\n", "utf8");
  const parentHash = createHash("sha256").update(parentBytes).digest("hex");
  const childHash = createHash("sha256").update(childBytes).digest("hex");
  let branchCreateAttempted = false;
  let childBranchId = null;
  let childStorage = null;
  let parentUploadAttempted = false;
  let childUploadAttempted = false;
  let primaryError = null;
  let cleanupErrors = [];

  async function api(path, method = "GET", body = undefined) {
    const response = await fetchImpl(API_ORIGIN + path, {
      method,
      headers: {
        accept: "application/json",
        authorization: "Bearer " + env.NEON_API_KEY,
        ...(body === undefined ? {} : { "content-type": "application/json" })
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      redirect: "error",
      signal: AbortSignal.timeout(15000)
    });
    if (!response.ok) {
      const error = new Error("Neon branch API request failed (HTTP " + response.status + ").");
      error.code = "NEON_BRANCH_API_HTTP_" + response.status;
      throw error;
    }
    if (response.status === 204) return {};
    return response.json();
  }

  async function findCreatedBranch() {
    const result = await api("/projects/" + encodeURIComponent(target.projectId) + "/branches");
    const matches = (result.branches || []).filter(branch =>
      branch.name === branchName && branch.parent_id === target.parentBranchId &&
      branch.project_id === target.projectId && branch.default !== true
    );
    if (matches.length > 1) throw new Error("Multiple branches match the unique Neon recovery branch name; refusing ambiguous cleanup.");
    return matches[0] || null;
  }

  async function waitUntilReady(id) {
    for (let attempt = 0; attempt < maxPolls; attempt++) {
      const result = await api("/projects/" + encodeURIComponent(target.projectId) + "/branches/" + encodeURIComponent(id));
      const branch = result.branch || result;
      if (branch.id !== id || branch.project_id !== target.projectId ||
          branch.parent_id !== target.parentBranchId || branch.name !== branchName || branch.default === true) {
        throw new Error("Neon returned a child branch outside the approved disposable staging lineage.");
      }
      if (branch.current_state === "ready") return branch;
      if (branch.current_state === "failed" || branch.current_state === "deleting") {
        throw new Error("Neon disposable child branch did not become ready.");
      }
      await delay(2000);
    }
    throw new Error("Neon disposable child branch did not become ready before the bounded timeout.");
  }

  async function verifyAbsent(storage, path) {
    try {
      await storage.verifyObject(path, {
        expectedSize: parentBytes.length,
        expectedSha256: parentHash,
        contentType: "text/plain"
      });
    } catch (error) {
      if (error?.code === "NEON_STORAGE_HTTP_404") return true;
      throw error;
    }
    return false;
  }

  try {
    const readiness = await parentStorage.checkReadiness();
    if (readiness?.ready !== true || readiness?.storage !== "private" ||
        readiness?.bucket !== target.bucket) {
      throw new Error("Neon staging parent bucket is not confirmed private and ready.");
    }

    // Set before PUT: a network failure may occur after the object was committed.
    parentUploadAttempted = true;
    await parentStorage.upload(parentPath, parentBytes, "text/plain");
    const parentReceipt = await parentStorage.verifyObject(parentPath, {
      expectedSize: parentBytes.length, expectedSha256: parentHash, contentType: "text/plain"
    });
    if (parentReceipt?.sha256 !== parentHash || parentReceipt?.size !== parentBytes.length) {
      throw new Error("Neon parent sentinel failed its SHA-256 read-back.");
    }

    branchCreateAttempted = true;
    const created = await api("/projects/" + encodeURIComponent(target.projectId) + "/branches", "POST", {
      branch: { name: branchName, parent_id: target.parentBranchId }
    });
    const returned = created.branch;
    if (returned?.id && returned.name === branchName &&
        returned.parent_id === target.parentBranchId && returned.project_id === target.projectId) {
      childBranchId = returned.id;
    } else {
      const discovered = await findCreatedBranch();
      if (!discovered) throw new Error("Neon did not return or expose the uniquely named disposable child branch.");
      childBranchId = discovered.id;
    }
    if (!/^br-[a-z0-9-]{6,60}$/.test(childBranchId)) {
      throw new Error("Neon returned an invalid disposable child branch identifier.");
    }
    await waitUntilReady(childBranchId);

    const childEndpoint = childStorageEndpoint(parentEndpoint, childBranchId);
    childStorage = createStorage({
      endpoint: childEndpoint,
      region: target.region,
      accessKeyId: env.NEON_STORAGE_ACCESS_KEY_ID,
      secretAccessKey: env.NEON_STORAGE_SECRET_ACCESS_KEY,
      bucket: target.bucket,
      maxBytes: MAX_BYTES
    });
    const childReady = await childStorage.checkReadiness();
    if (childReady?.ready !== true || childReady?.storage !== "private" ||
        childReady?.bucket !== target.bucket) {
      throw new Error("Neon child branch did not inherit the expected private storage bucket.");
    }

    const inherited = await childStorage.verifyObject(parentPath, {
      expectedSize: parentBytes.length, expectedSha256: parentHash, contentType: "text/plain"
    });
    if (inherited?.sha256 !== parentHash || inherited?.size !== parentBytes.length) {
      throw new Error("Neon child branch did not inherit the parent's exact sentinel bytes.");
    }

    childUploadAttempted = true;
    await childStorage.upload(childPath, childBytes, "text/plain");
    const childReceipt = await childStorage.verifyObject(childPath, {
      expectedSize: childBytes.length, expectedSha256: childHash, contentType: "text/plain"
    });
    if (childReceipt?.sha256 !== childHash || childReceipt?.size !== childBytes.length) {
      throw new Error("Neon child-only sentinel failed its SHA-256 read-back.");
    }

    // A child tombstone must not alter the parent object.
    await childStorage.remove(parentPath);
    if (!await verifyAbsent(childStorage, parentPath)) {
      throw new Error("Neon child deletion did not hide the inherited sentinel on the child.");
    }
    const parentStillPresent = await parentStorage.verifyObject(parentPath, {
      expectedSize: parentBytes.length, expectedSha256: parentHash, contentType: "text/plain"
    });
    if (parentStillPresent?.sha256 !== parentHash || parentStillPresent?.size !== parentBytes.length) {
      throw new Error("Neon child tombstone changed the parent sentinel.");
    }
    if (!await verifyAbsent(parentStorage, childPath)) {
      throw new Error("Neon child-only sentinel leaked into the parent branch.");
    }
  } catch (error) {
    primaryError = error;
  }

  // Clean the child branch first so its local objects and tombstones disappear together.
  if (branchCreateAttempted) {
    try {
      if (!childBranchId) {
        const discovered = await findCreatedBranch();
        childBranchId = discovered?.id || null;
      }
      if (childBranchId) {
        const listing = await api("/projects/" + encodeURIComponent(target.projectId) + "/branches");
        const branch = (listing.branches || []).find(item => item.id === childBranchId);
        if (branch && (branch.parent_id !== target.parentBranchId ||
            branch.name !== branchName || branch.default === true)) {
          throw new Error("Refusing to delete a Neon branch whose identity no longer matches this run.");
        }
        const children = (listing.branches || []).filter(item => item.parent_id === childBranchId);
        if (children.length) throw new Error("Refusing to delete the disposable Neon branch because it has child branches.");
        if (branch) {
          await api("/projects/" + encodeURIComponent(target.projectId) + "/branches/" + encodeURIComponent(childBranchId), "DELETE");
          let removed = false;
          for (let attempt = 0; attempt < maxPolls; attempt++) {
            const current = await findCreatedBranch();
            if (!current) { removed = true; break; }
            await delay(1000);
          }
          if (!removed) throw new Error("Neon disposable branch deletion could not be verified.");
        }
      }
    } catch (error) {
      cleanupErrors.push(error);
    }
  }
  if (childUploadAttempted) {
    try {
      try {
        await parentStorage.verifyObject(childPath, {
          expectedSize: childBytes.length,
          expectedSha256: childHash,
          contentType: "text/plain"
        });
        await parentStorage.remove(childPath);
      } catch (error) {
        if (error?.code === "NEON_STORAGE_HTTP_404") {
          // The child-only object is correctly absent from the parent.
        } else if (["NEON_OBJECT_SIZE_MISMATCH", "NEON_OBJECT_SHA256_MISMATCH", "NEON_OBJECT_MEDIA_TYPE_MISMATCH"].includes(error?.code)) {
          // A unique test key leaked to the parent with altered bytes; remove only this run's key.
          await parentStorage.remove(childPath);
        } else {
          throw error;
        }
      }
    } catch (error) {
      cleanupErrors.push(error);
    }
  }
  if (childUploadAttempted && childStorage && childBranchId && cleanupErrors.length) {
    try { await childStorage.remove(childPath); } catch (error) { cleanupErrors.push(error); }
  }
  if (parentUploadAttempted) {
    try {
      const removed = await parentStorage.remove(parentPath);
      if (removed !== true) throw new Error("Neon parent sentinel cleanup was not confirmed.");
    } catch (error) {
      cleanupErrors.push(error);
    }
  }

  if (primaryError && cleanupErrors.length) {
    throw new AggregateError([primaryError, ...cleanupErrors], "Neon branch isolation acceptance failed and cleanup was incomplete.");
  }
  if (primaryError) throw primaryError;
  if (cleanupErrors.length === 1) throw cleanupErrors[0];
  if (cleanupErrors.length > 1) throw new AggregateError(cleanupErrors, "Neon branch isolation cleanup was incomplete.");

  return Object.freeze({
    provider: "neon-object-storage",
    projectId: target.projectId,
    parentBranchId: target.parentBranchId,
    childBranchName: branchName,
    childBranchId,
    parentSentinelSha256: parentHash,
    childSentinelSha256: childHash,
    childBranchCreated: true,
    childBranchDeleted: true,
    inheritedObjectVerified: true,
    childOnlyObjectVerified: true,
    childTombstoneIsolated: true,
    parentObjectPreserved: true,
    childObjectAbsentFromParent: true,
    parentSentinelDeleted: true,
    cleanupVerified: true
  });
}

async function main() {
  validateNeonStorageRecoveryTarget(process.env);
  const result = await runNeonStorageBranchIsolation();
  process.stdout.write("NEON_STORAGE_BRANCH_ISOLATION_OK " + JSON.stringify(result) + "\n");
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(error => {
    process.stderr.write("NEON_STORAGE_BRANCH_ISOLATION_FAILED " + safeCode(error, "RECOVERY_ACCEPTANCE_FAILED") + "\n");
    process.exitCode = 1;
  });
}
