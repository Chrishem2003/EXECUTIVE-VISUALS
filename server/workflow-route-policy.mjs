import { shouldBlockLegacyWorkflowLifecycle } from "./core-postgres-workflow-cutover-gate.mjs";

/**
 * The SQLite lifecycle gate applies only while the legacy workflow API is
 * authoritative. Canonical Supabase definitions must reach the Supabase/Neon
 * router regardless of the independent Core PostgreSQL projects flag.
 */
export function shouldBlockWorkflowLifecycleRequest(path, {
  supabaseWorkflowDefinitionsEnabled = false,
  corePostgresProjectsEnabled = false
} = {}) {
  if (supabaseWorkflowDefinitionsEnabled === true) return false;
  return shouldBlockLegacyWorkflowLifecycle(path, { corePostgresProjectsEnabled });
}

/**
 * The legacy SQLite collection handlers are available only when Supabase
 * workflow definitions are disabled. Keep method/path matching exact so
 * unrelated endpoints never inherit this compatibility policy.
 */
export function shouldHandleLegacyWorkflowCollectionRequest(path, method, {
  supabaseWorkflowDefinitionsEnabled = false
} = {}) {
  return supabaseWorkflowDefinitionsEnabled !== true &&
    path === "/api/workflows" &&
    (method === "GET" || method === "POST");
}
