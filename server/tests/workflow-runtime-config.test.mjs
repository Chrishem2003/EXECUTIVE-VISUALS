import test from "node:test";
import assert from "node:assert/strict";
import { resolveWorkflowRuntimeConfig } from "../workflow-runtime-config.mjs";

const readyEnv = {
  SUPABASE_WORKFLOW_DEFINITIONS_ENABLED: "true",
  NEON_WORKFLOW_EXECUTION_DISPATCH_ENABLED: "true",
  NEON_STAGING_RUNTIME_ENABLED: "true",
  NEON_STAGING_BRANCH_NAME: "staging"
};

test("workflow runtime defaults to disabled when no explicit opt-in is present", () => {
  const result = resolveWorkflowRuntimeConfig({}, { authMode: "local", projectAccessAvailable: false });
  assert.equal(result.definitionsEnabled, false);
  assert.equal(result.dispatchEnabled, false);
  assert.equal(result.runtimePrerequisitesReady, false);
});

test("workflow definitions and dispatch enable only with all isolated staging prerequisites", () => {
  const result = resolveWorkflowRuntimeConfig(readyEnv, {
    authMode: "supabase",
    projectAccessAvailable: true
  });
  assert.equal(result.definitionsEnabled, true);
  assert.equal(result.dispatchEnabled, true);
  assert.equal(result.runtimePrerequisitesReady, true);
  assert.deepEqual(result.missingPrerequisites, []);
});

test("explicit workflow definitions opt-in fails when Supabase auth is not active", () => {
  assert.throws(
    () => resolveWorkflowRuntimeConfig(readyEnv, { authMode: "local", projectAccessAvailable: true }),
    error => error.code === "WORKFLOW_DEFINITIONS_RUNTIME_NOT_READY" &&
      error.details.missing.includes("AUTH_MODE=supabase")
  );
});

test("explicit workflow definitions opt-in fails outside the named staging branch", () => {
  assert.throws(
    () => resolveWorkflowRuntimeConfig({ ...readyEnv, NEON_STAGING_BRANCH_NAME: "production" }, {
      authMode: "supabase",
      projectAccessAvailable: true
    }),
    error => error.code === "WORKFLOW_DEFINITIONS_RUNTIME_NOT_READY" &&
      error.details.missing.includes("NEON_STAGING_BRANCH_NAME=staging")
  );
});

test("explicit workflow definitions opt-in fails when tenant project access is unavailable", () => {
  assert.throws(
    () => resolveWorkflowRuntimeConfig(readyEnv, { authMode: "supabase", projectAccessAvailable: false }),
    error => error.code === "WORKFLOW_DEFINITIONS_RUNTIME_NOT_READY" &&
      error.details.missing.includes("tenant-scoped Supabase project access")
  );
});

test("dispatch remains closed without definitions while the API can serve its explicit 503 contract", () => {
  const result = resolveWorkflowRuntimeConfig({
    NEON_WORKFLOW_EXECUTION_DISPATCH_ENABLED: "true",
    NEON_STAGING_RUNTIME_ENABLED: "false",
    NEON_STAGING_BRANCH_NAME: "staging"
  }, { authMode: "local", projectAccessAvailable: false });
  assert.equal(result.definitionsEnabled, false);
  assert.equal(result.dispatchEnabled, false);
  assert.equal(result.dispatchBlockedReason, "WORKFLOW_DEFINITIONS_REQUIRED");
});

test("non-literal truthy values do not enable either workflow gate", () => {
  const result = resolveWorkflowRuntimeConfig({
    SUPABASE_WORKFLOW_DEFINITIONS_ENABLED: "1",
    NEON_WORKFLOW_EXECUTION_DISPATCH_ENABLED: "yes",
    NEON_STAGING_RUNTIME_ENABLED: "true",
    NEON_STAGING_BRANCH_NAME: "staging"
  }, { authMode: "supabase", projectAccessAvailable: true });
  assert.equal(result.definitionsEnabled, false);
  assert.equal(result.dispatchEnabled, false);
});
