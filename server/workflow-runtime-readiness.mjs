/**
 * Safe, secret-free status for the durable workflow-definition and dispatch
 * path. This is intentionally separate from process liveness: an API can be
 * alive while durable workflow execution is deliberately disabled.
 */
export function evaluateWorkflowRuntimeReadiness({
  definitionsEnabled = false,
  dispatchRequested = false,
  dispatchEnabled = false,
  runtimeReadiness = null
} = {}) {
  if (!definitionsEnabled && !dispatchRequested) {
    return Object.freeze({ ready: true, status: "disabled", reason: null });
  }

  if (!definitionsEnabled) {
    return Object.freeze({
      ready: false,
      status: "blocked",
      reason: "workflow_definitions_required"
    });
  }

  if (!dispatchRequested) {
    return Object.freeze({ ready: true, status: "definitions_only", reason: null });
  }

  if (!dispatchEnabled) {
    return Object.freeze({
      ready: false,
      status: "blocked",
      reason: "workflow_dispatch_not_enabled"
    });
  }

  if (runtimeReadiness?.applicationDispatchReady !== true) {
    return Object.freeze({
      ready: false,
      status: "blocked",
      reason: "neon_staging_application_dispatch_not_ready"
    });
  }

  return Object.freeze({ ready: true, status: "ready", reason: null });
}
