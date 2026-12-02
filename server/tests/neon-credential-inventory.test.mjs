import test from "node:test";
import assert from "node:assert/strict";
import { validateNeonCredentialInventory } from "../../scripts/validate-neon-credential-inventory.mjs";

const inventory = () => ({
  schemaVersion: 1,
  capturedAt: "2026-12-02T12:00:00.000Z",
  branches: [
    {
      name: "staging",
      projectId: "hidden-boat-85273783",
      branchId: "br-rapid-cherry-bemy096c",
      credentials: [
        { name: "staging API", scopes: ["storage:read", "storage:write"], createdAt: "2026-11-30T08:00:00Z", expiresAt: "2027-02-28T00:00:00Z", lastUsedAt: "2026-12-02T05:32:59Z", revokedAt: null },
        { name: "staging probe", scopes: ["storage:read", "storage:write"], createdAt: "2026-11-30T08:00:00Z", expiresAt: "2027-02-28T00:00:00Z", lastUsedAt: null, revokedAt: null },
        { name: "retired staging key", scopes: ["storage:read"], createdAt: "2026-11-29T08:00:00Z", expiresAt: "2027-02-27T00:00:00Z", lastUsedAt: null, revokedAt: "2026-12-01T00:00:00Z" }
      ]
    },
    {
      name: "production",
      projectId: "dawn-credit-96457353",
      branchId: "br-mute-thunder-befc5kjf",
      credentials: [
        { name: "production object storage", scopes: ["storage:read", "storage:write"], createdAt: "2026-11-19T14:00:00Z", expiresAt: null, lastUsedAt: null, revokedAt: null }
      ]
    }
  ]
});

test("accepts an exact staging and production metadata inventory without returning credential identities", () => {
  const result = validateNeonCredentialInventory(inventory());
  assert.equal(result.accepted, true);
  assert.equal(result.readOnly, true);
  assert.equal(result.activeCount, 3);
  assert.equal(result.revokedCount, 1);
  assert.equal(result.activeWithoutExpiryCount, 1);
  assert.equal(result.activeNeverUsedCount, 2);
  assert.equal(result.activeStorageWriteCount, 3);
  assert.equal(result.requiresOperatorReview, true);
  assert.equal(JSON.stringify(result).includes("production object storage"), false);
});

test("rejects missing or unexpected branch identities and duplicate branch records", () => {
  const missing = inventory();
  missing.branches.pop();
  assert.throws(() => validateNeonCredentialInventory(missing), /exact staging and production/i);
  const wrong = inventory();
  wrong.branches[0].branchId = "br-production";
  assert.throws(() => validateNeonCredentialInventory(wrong), /exact approved/i);
  const duplicate = inventory();
  duplicate.branches[1] = { ...duplicate.branches[0] };
  assert.throws(() => validateNeonCredentialInventory(duplicate), /duplicate branch/i);
});

test("flags expired-but-not-revoked, non-expiring and never-used active credentials", () => {
  const data = inventory();
  data.branches[0].credentials.push({
    name: "expired staging key",
    scopes: ["storage:read"],
    createdAt: "2026-10-01T00:00:00Z",
    expiresAt: "2026-11-01T00:00:00Z",
    lastUsedAt: null,
    revokedAt: null
  });
  const result = validateNeonCredentialInventory(data);
  assert.equal(result.expiredButNotRevokedCount, 1);
  assert.ok(result.findings.some((item) => item.code === "EXPIRED_NOT_REVOKED"));
  assert.ok(result.findings.some((item) => item.code === "ROTATION_OR_REVOCATION_REQUIRED"));
});

test("flags overlapping active permission sets for operator review, without assuming they are safe to revoke", () => {
  const result = validateNeonCredentialInventory(inventory());
  assert.equal(result.overlappingActiveScopeGroups, 1);
  assert.ok(result.findings.some((item) => item.code === "OVERLAPPING_SCOPE_REVIEW_REQUIRED"));
});

test("rejects secret material and connection details anywhere in the inventory", () => {
  for (const key of ["api_token", "token_id", "secret_access_key", "authorization", "connection_string", "signed_url"]) {
    const data = inventory();
    data.branches[0].credentials[0][key] = "must-not-be-exported";
    assert.throws(() => validateNeonCredentialInventory(data), /sensitive field is prohibited/i);
  }
});

test("rejects secret-like values even when placed in an otherwise ordinary metadata field", () => {\n  const data = inventory();\n  data.branches[0].credentials[0].name = "nak_live_example-token-value";\n  assert.throws(() => validateNeonCredentialInventory(data), /secret-like value is prohibited/i);\n});\n\ntest("rejects unknown scopes, malformed timestamps and duplicate scope entries", () => {
  const invalidScope = inventory();
  invalidScope.branches[0].credentials[0].scopes = ["storage:admin"];
  assert.throws(() => validateNeonCredentialInventory(invalidScope), /scopes are invalid/i);
  const invalidDate = inventory();
  invalidDate.branches[0].credentials[0].lastUsedAt = "yesterday";
  assert.throws(() => validateNeonCredentialInventory(invalidDate), /lastUsedAt/i);
  const duplicateScope = inventory();
  duplicateScope.branches[0].credentials[0].scopes = ["storage:read", "storage:read"];
  assert.throws(() => validateNeonCredentialInventory(duplicateScope), /scopes are invalid/i);
});
