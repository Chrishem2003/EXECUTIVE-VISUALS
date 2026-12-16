const enabled = value => value === "true";

function configurationError(code, message, details = {}) {
  return Object.assign(new Error(message), { code, details });
}

/**
 * Resolve the explicit customer-workflow runtime gates.
 *
 * Workflow definitions are never enabled merely because a Neon connection is
 * present. The operator must opt in, Supabase auth and the isolated staging
 * branch must be selected, and the tenant-scoped project-access repository
 * must have been composed successfully.
 */
export function resolveWorkflowRuntimeConfig(
  env = process.env,
  { authMode = "local", projectAccessAvailable = false } = {}
) {
  const definitionsRequested = enabled(env.SUPABASE_WORKFLOW_DEFINITIONS_ENABLED);
  const dispatchRequested = enabled(env.NEON_WORKFLOW_EXECUTION_DISPATCH_ENABLED);

  const missing = [];
  if (authMode !== "supabase") missing.push("AUTH_MODE=supabase");
  if (!enabled(env.NEON_STAGING_RUNTIME_ENABLED)) missing.push("NEON_STAGING_RUNTIME_ENABLED=true");
  if (env.NEON_STAGING_BRANCH_NAME !== "staging") missing.push("NEON_STAGING_BRANCH_NAME=staging");
  if (projectAccessAvailable !== true) missing.push("tenant-scoped Supabase project access");

  if (definitionsRequested && missing.length) {
    throw configurationError(
      "WORKFLOW_DEFINITIONS_RUNTIME_NOT_READY",
      "Supabase workflow definitions were explicitly enabled, but the isolated Neon runtime prerequisites are incomplete.",
      { missing }
    );
  }

  // Keep the HTTP dispatch gate closed when its durable definition API is
  // absent. The route layer returns the established 503 contract; startup
  // must remain available so operators and clients can inspect that state.
  const dispatchEnabled = dispatchRequested && definitionsRequested;

  return Object.freeze({
    definitionsEnabled: definitionsRequested,
    dispatchEnabled,
    dispatchBlockedReason: dispatchRequested && !definitionsRequested
      ? "WORKFLOW_DEFINITIONS_REQUIRED"
      : null,
    runtimePrerequisitesReady: missing.length === 0,
    missingPrerequisites: Object.freeze(missing)
  });
}
