import test from "node:test";
import assert from "node:assert/strict";
import { evaluateWorkflowRuntimeReadiness } from "../workflow-runtime-readiness.mjs";

test("workflow readiness is non-blocking while durable workflow features are disabled", () => {
  assert.deepEqual(evaluateWorkflowRuntimeReadiness(), {
    ready: true, status: "disabled", reason: null
  });
});

test("definitions-only mode is ready without claiming execution dispatch is active", () => {
  assert.deepEqual(evaluateWorkflowRuntimeReadiness({
    definitionsEnabled: true
  }), {
    ready: true, status: "definitions_only", reason: null
  });
});

test("dispatch request without definitions is explicitly blocked", () => {
  assert.deepEqual(evaluateWorkflowRuntimeReadiness({
    dispatchRequested: true
  }), {
    ready: false, status: "blocked", reason: "workflow_definitions_required"
  });
});

test("dispatch request with definitions but a disabled gate is explicitly blocked", () => {
  assert.deepEqual(evaluateWorkflowRuntimeReadiness({
    definitionsEnabled: true,
    dispatchRequested: true,
    dispatchEnabled: false
  }), {
    ready: false, status: "blocked", reason: "workflow_dispatch_not_enabled"
  });
});

test("enabled dispatch remains blocked until Neon application dispatch readiness passes", () => {
  assert.deepEqual(evaluateWorkflowRuntimeReadiness({
    definitionsEnabled: true,
    dispatchRequested: true,
    dispatchEnabled: true,
    runtimeReadiness: { applicationDispatchReady: false }
  }), {
    ready: false, status: "blocked",
    reason: "neon_staging_application_dispatch_not_ready"
  });
});

test("enabled dispatch reports ready only after the Neon application dispatch readiness check passes", () => {
  assert.deepEqual(evaluateWorkflowRuntimeReadiness({
    definitionsEnabled: true,
    dispatchRequested: true,
    dispatchEnabled: true,
    runtimeReadiness: { applicationDispatchReady: true }
  }), {
    ready: true, status: "ready", reason: null
  });
});

test("readiness output never reflects secrets or detailed provider configuration", () => {
  const result = evaluateWorkflowRuntimeReadiness({
    definitionsEnabled: true,
    dispatchRequested: true,
    dispatchEnabled: true,
    runtimeReadiness: {
      applicationDispatchReady: false,
      connectionString: "postgres://secret",
      apiKey: "private-key"
    }
  });
  assert.equal(JSON.stringify(result).includes("secret"), false);
  assert.equal(JSON.stringify(result).includes("private-key"), false);
});
