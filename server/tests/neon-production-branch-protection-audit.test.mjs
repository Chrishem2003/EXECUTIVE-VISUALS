import test from "node:test";
import assert from "node:assert/strict";
import {
  APPROVED_PRODUCTION_NEON_IDENTITY,
  auditNeonProductionBranchProtection
} from "../neon-production-branch-protection-audit.mjs";
import { runNeonProductionBranchProtectionAudit } from "../../scripts/audit-neon-production-branch-protection.mjs";

const protectedBranch = {
  id: APPROVED_PRODUCTION_NEON_IDENTITY.branchId,
  project_id: APPROVED_PRODUCTION_NEON_IDENTITY.projectId,
  name: "production",
  default: true,
  primary: true,
  current_state: "ready",
  protected: true
};

function response(payload, status = 200) {
  return { ok: status >= 200 && status < 300, status, json: async () => payload };
}

test("audits the exact production branch using a read-only GET and least-exposed credentials", async () => {
  let request;
  const secret = "test-neon-api-key-never-return-this";
  const result = await auditNeonProductionBranchProtection({
    apiKey: secret,
    fetchImpl: async (url, options) => {
      request = { url, options };
      return response({ branch: protectedBranch });
    }
  });

  assert.equal(request.options.method, "GET");
  assert.match(request.url, /\/projects\/dawn-credit-96457353\/branches\/br-mute-thunder-befc5kjf$/);
  assert.equal(request.options.headers.authorization, `Bearer ${secret}`);
  assert.equal(result.status, "passed");
  assert.equal(result.protected, true);
  assert.deepEqual(result.blockers, []);
  assert.equal(JSON.stringify(result).includes(secret), false);
});

test("reports an unprotected production branch as blocked without changing it", async () => {
  let method;
  const result = await auditNeonProductionBranchProtection({
    apiKey: "secret",
    fetchImpl: async (_url, options) => {
      method = options.method;
      return response({ branch: { ...protectedBranch, protected: false } });
    }
  });

  assert.equal(method, "GET");
  assert.equal(result.status, "blocked");
  assert.equal(result.protected, false);
  assert.deepEqual(result.blockers, ["production-branch-not-protected"]);
});

test("reports a non-ready production branch as blocked", async () => {
  const result = await auditNeonProductionBranchProtection({
    apiKey: "secret",
    fetchImpl: async () => response({ branch: { ...protectedBranch, current_state: "suspending" } })
  });
  assert.equal(result.status, "blocked");
  assert.deepEqual(result.blockers, ["production-branch-not-ready"]);
});

test("rejects any project or branch outside the fixed production identity before network access", async () => {
  let called = false;
  await assert.rejects(
    auditNeonProductionBranchProtection({
      apiKey: "secret",
      projectId: "hidden-boat-85273783",
      branchId: "br-rapid-cherry-bemy096c",
      fetchImpl: async () => { called = true; }
    }),
    /does not match the approved project and branch identity/
  );
  assert.equal(called, false);
});

test("rejects unexpected API branch identity instead of trusting the configured target", async () => {
  await assert.rejects(
    auditNeonProductionBranchProtection({
      apiKey: "secret",
      fetchImpl: async () => response({ branch: { ...protectedBranch, name: "executive-visuals-staging" } })
    }),
    /unexpected project or branch identity/
  );
});

test("does not expose Neon API response bodies or credentials on HTTP errors", async () => {
  const secret = "secret-never-print";
  await assert.rejects(
    auditNeonProductionBranchProtection({
      apiKey: secret,
      fetchImpl: async () => response({ error: secret }, 403)
    }),
    error => {
      assert.match(error.message, /HTTP status 403/);
      assert.equal(error.message.includes(secret), false);
      return true;
    }
  );
});

test("requires both the API key and explicit read-only confirmation", async () => {
  await assert.rejects(
    auditNeonProductionBranchProtection({ apiKey: "" }),
    /NEON_API_KEY is required/
  );
  await assert.rejects(
    runNeonProductionBranchProtectionAudit({ NEON_API_KEY: "secret" }, async () => response({ branch: protectedBranch })),
    /NEON_PRODUCTION_BRANCH_AUDIT_CONFIRMATION=READ_ONLY/
  );
});

test("manual audit runner returns a sanitized blocked result when production is not protected", async () => {
  const result = await runNeonProductionBranchProtectionAudit({
    NEON_API_KEY: "secret",
    NEON_PRODUCTION_BRANCH_AUDIT_CONFIRMATION: "READ_ONLY"
  }, async () => response({ branch: { ...protectedBranch, protected: false } }));

  assert.equal(result.status, "blocked");
  assert.equal(JSON.stringify(result).includes("secret"), false);
});
