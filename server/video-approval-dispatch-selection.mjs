/**
 * Keep the Neon approval API from accepting paid generation work until the
 * operator has explicitly verified and released its staging worker.
 *
 * When Neon staging is enabled but its worker is not released, fail closed:
 * never silently fall back to a different provider queue.
 */
export function selectVideoApprovalDispatch({
  neonStagingApprovalRuntime,
  cloudVideoGenerationDispatch,
  neonWorkerReleaseReady = false
} = {}) {
  if (neonStagingApprovalRuntime?.enabled === true) {
    if (neonWorkerReleaseReady !== true) return null;
    const dispatch = neonStagingApprovalRuntime.dispatch;
    return dispatch && typeof dispatch.submit === "function" ? dispatch : null;
  }
  return cloudVideoGenerationDispatch && typeof cloudVideoGenerationDispatch.submit === "function"
    ? cloudVideoGenerationDispatch
    : null;
}
