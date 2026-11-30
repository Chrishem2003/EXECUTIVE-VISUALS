import test from "node:test";
import assert from "node:assert/strict";
import {
  CANONICAL_STAGING_RENDER_SERVICE_ID,
  evaluateStagingSqliteInspectionAccess
} from "../staging-sqlite-inspection-policy.mjs";

const now = Date.parse("2026-11-30T18:00:00.000Z");
const owner = {
  id: "owner-1",
  email: "owner@example.test",
  emailVerified: true,
  assuranceLevel: "aal2",
  authTime: now / 1000
};
const env = { PLATFORM_OWNER_EMAIL: "owner@example.test" };

test("SQLite source inspection is enabled only on the canonical staging service", () => {
  const result = evaluateStagingSqliteInspectionAccess({
    serviceId: CANONICAL_STAGING_RENDER_SERVICE_ID,
    enabled: true,
    user: owner,
    now,
    env
  });
  assert.deepEqual(result, { allowed: true, reason: "authorized" });
  assert.equal(evaluateStagingSqliteInspectionAccess({
    serviceId: "srv-production",
    enabled: true,
    user: owner,
    now,
    env
  }).allowed, false);
});

test("SQLite source inspection fails closed when the feature flag is absent", () => {
  const result = evaluateStagingSqliteInspectionAccess({
    serviceId: CANONICAL_STAGING_RENDER_SERVICE_ID,
    enabled: false,
    user: owner,
    now,
    env
  });
  assert.deepEqual(result, { allowed: false, reason: "feature_disabled" });
});

test("SQLite source inspection requires the verified platform owner and fresh AAL2", () => {
  const common = {
    serviceId: CANONICAL_STAGING_RENDER_SERVICE_ID,
    enabled: true,
    now,
    env
  };
  assert.equal(evaluateStagingSqliteInspectionAccess({
    ...common,
    user: { ...owner, emailVerified: false }
  }).allowed, false);
  assert.equal(evaluateStagingSqliteInspectionAccess({
    ...common,
    user: { ...owner, email: "attacker@example.test" }
  }).allowed, false);
  assert.equal(evaluateStagingSqliteInspectionAccess({
    ...common,
    user: { ...owner, assuranceLevel: "aal1" }
  }).allowed, false);
  assert.equal(evaluateStagingSqliteInspectionAccess({
    ...common,
    user: { ...owner, authTime: now / 1000 - 601 }
  }).allowed, false);
});

test("SQLite source inspection rejects future-dated authentication outside clock skew", () => {
  const result = evaluateStagingSqliteInspectionAccess({
    serviceId: CANONICAL_STAGING_RENDER_SERVICE_ID,
    enabled: true,
    user: { ...owner, authTime: now / 1000 + 31 },
    now,
    env
  });
  assert.deepEqual(result, { allowed: false, reason: "recent_owner_mfa_required" });
});
