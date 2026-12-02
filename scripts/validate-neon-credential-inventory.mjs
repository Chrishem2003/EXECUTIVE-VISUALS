#!/usr/bin/env node
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const APPROVED = Object.freeze({
  staging: Object.freeze({ projectId: "hidden-boat-85273783", branchId: "br-rapid-cherry-bemy096c" }),
  production: Object.freeze({ projectId: "dawn-credit-96457353", branchId: "br-mute-thunder-befc5kjf" })
});
const fail = (message) => { throw new Error(`Credential inventory rejected: ${message}`); };
const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const nonEmpty = (value) => typeof value === "string" && value.trim().length > 0;
const validDate = (value) => value === null || (nonEmpty(value) && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(value) && !Number.isNaN(Date.parse(value)));
const allowedScopes = new Set(["storage:read", "storage:write", "ai_gateway:invoke", "functions:invoke"]);

function rejectSecrets(value, path = "inventory") {
  if (Array.isArray(value)) {
    value.forEach((item, index) => rejectSecrets(item, `${path}[${index}]`));
    return;
  }
  if (!isObject(value)) return;
  for (const [key, child] of Object.entries(value)) {
    if (/(?:secret|password|api[_-]?token|token[_-]?id|access[_-]?key|secret[_-]?key|connection[_-]?string|authorization|bearer|signed[_-]?url)/i.test(key)) {
      fail(`sensitive field is prohibited at ${path}.`);
    }
    if (typeof child === "string" && /(?:nak_live_|nsk_live_|postgres(?:ql)?:\/\/|x-amz-signature=|x-amz-credential=|bearer\s+[a-z0-9._-]{12,})/i.test(child)) {
      fail("secret-like value is prohibited at " + path + "." + key + ".");
    }
    rejectSecrets(child, `${path}.${key}`);
  }
}

export function validateNeonCredentialInventory(inventory) {
  if (!isObject(inventory) || inventory.schemaVersion !== 1) fail("schemaVersion 1 object is required.");
  rejectSecrets(inventory);
  if (!nonEmpty(inventory.capturedAt) || Number.isNaN(Date.parse(inventory.capturedAt))) fail("capturedAt must be a valid timestamp.");
  if (!Array.isArray(inventory.branches) || inventory.branches.length !== 2) fail("exact staging and production branch inventories are required.");
  const seenBranches = new Set();
  const findings = [];
  let activeCount = 0;
  let revokedCount = 0;
  let expiredButNotRevokedCount = 0;
  let activeWithoutExpiryCount = 0;
  let activeNeverUsedCount = 0;
  let activeStorageWriteCount = 0;
  let overlappingActiveScopeGroups = 0;
  const capturedAt = Date.parse(inventory.capturedAt);

  for (const branch of inventory.branches) {
    if (!isObject(branch)) fail("each branch inventory must be an object.");
    const expected = Object.values(APPROVED).find((item) => item.projectId === branch.projectId && item.branchId === branch.branchId);
    if (!expected) fail("only the exact approved staging and production identities may be inventoried.");\n    if (branch.name !== (branch.branchId === APPROVED.staging.branchId ? "staging" : "production")) fail("branch label does not match its approved identity.");
    const identity = `${branch.projectId}/${branch.branchId}`;
    if (seenBranches.has(identity)) fail("duplicate branch inventory.");
    seenBranches.add(identity);
    if (!Array.isArray(branch.credentials)) fail("credentials must be an array for each branch.");
    const activeScopeGroups = new Map();

    for (const credential of branch.credentials) {
      if (!isObject(credential) || !nonEmpty(credential.name)) fail("credential name is required.");
      if (!Array.isArray(credential.scopes) || credential.scopes.length < 1 ||
          credential.scopes.some((scope) => !allowedScopes.has(scope)) ||
          new Set(credential.scopes).size !== credential.scopes.length) fail("credential scopes are invalid.");
      if (!nonEmpty(credential.createdAt) || Number.isNaN(Date.parse(credential.createdAt))) fail("credential createdAt must be valid.");
      for (const field of ["expiresAt", "lastUsedAt", "revokedAt"]) {
        if (!(field in credential) || !validDate(credential[field])) fail(`credential ${field} must be an ISO timestamp or null.`);
      }
      const revoked = credential.revokedAt !== null;
      const expired = credential.expiresAt !== null && Date.parse(credential.expiresAt) <= capturedAt;
      if (revoked) {
        revokedCount += 1;
        continue;
      }
      activeCount += 1;
      if (expired) {
        expiredButNotRevokedCount += 1;
        findings.push({ branch: branch.name, code: "EXPIRED_NOT_REVOKED" });
      }
      if (credential.expiresAt === null) {
        activeWithoutExpiryCount += 1;
        findings.push({ branch: branch.name, code: "ACTIVE_WITHOUT_EXPIRY" });
      }
      if (credential.lastUsedAt === null) {
        activeNeverUsedCount += 1;
        findings.push({ branch: branch.name, code: "ACTIVE_NEVER_USED" });
      }
      if (credential.scopes.includes("storage:write")) activeStorageWriteCount += 1;
      const scopeKey = [...credential.scopes].sort().join(",");
      activeScopeGroups.set(scopeKey, (activeScopeGroups.get(scopeKey) ?? 0) + 1);
    }
    for (const count of activeScopeGroups.values()) {
      if (count > 1) overlappingActiveScopeGroups += 1;
    }
  }

  if (seenBranches.size !== 2 || !seenBranches.has(`${APPROVED.staging.projectId}/${APPROVED.staging.branchId}`) ||
      !seenBranches.has(`${APPROVED.production.projectId}/${APPROVED.production.branchId}`)) {
    fail("both exact approved branch inventories must be present.");
  }
  if (expiredButNotRevokedCount > 0) findings.push({ branch: "all", code: "ROTATION_OR_REVOCATION_REQUIRED" });
  if (activeWithoutExpiryCount > 0) findings.push({ branch: "all", code: "EXPIRATION_POLICY_REVIEW_REQUIRED" });
  if (overlappingActiveScopeGroups > 0) findings.push({ branch: "all", code: "OVERLAPPING_SCOPE_REVIEW_REQUIRED" });

  return Object.freeze({
    accepted: true,
    readOnly: true,
    activeCount,
    revokedCount,
    expiredButNotRevokedCount,
    activeWithoutExpiryCount,
    activeNeverUsedCount,
    activeStorageWriteCount,
    overlappingActiveScopeGroups,
    requiresOperatorReview: findings.length > 0,
    findings: Object.freeze(findings.map((item) => Object.freeze(item)))
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const file = process.argv[2];
  if (!file) {
    console.error("Usage: node scripts/validate-neon-credential-inventory.mjs <sanitized-inventory.json>");
    process.exitCode = 2;
  } else {
    try {
      const inventory = JSON.parse(await readFile(file, "utf8"));
      console.log(JSON.stringify(validateNeonCredentialInventory(inventory), null, 2));
    } catch (error) {
      console.error(error instanceof Error ? error.message : "Credential inventory validation failed.");
      process.exitCode = 1;
    }
  }
}
