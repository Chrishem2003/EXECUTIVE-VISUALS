/**
 * Prevent the API and Neon worker from publishing to different object stores.
 * Neon workers write generated outputs to the Neon bucket; when the cloud
 * timeline API is active it must resolve those same assets through Neon.
 */
export function assertNeonStagingStorageCompatibility(env = {}) {
  const neonExecutionEnabled = env.NEON_STAGING_RUNTIME_ENABLED === "true" && (
    env.NEON_STAGING_APPLICATION_DISPATCH_ENABLED === "true" ||
    env.NEON_STAGING_WORKER_PROCESS_ENABLED === "true" ||
    env.NEON_STAGING_WORKFLOW_NODE_DISPATCH_ENABLED === "true"
  );
  const timelineApiEnabled = env.CLOUD_TIMELINE_API_ENABLED === "true";
  const storageProvider = String(env.CLOUD_MEDIA_STORAGE_PROVIDER || "supabase").trim().toLowerCase();
  if (neonExecutionEnabled && timelineApiEnabled && storageProvider !== "neon") {
    throw new Error(
      "Neon staging execution and the cloud timeline API must use CLOUD_MEDIA_STORAGE_PROVIDER=neon so generated outputs share one private object store."
    );
  }
  return Object.freeze({
    compatible: true,
    requiredProvider: neonExecutionEnabled && timelineApiEnabled ? "neon" : null,
    storageProvider
  });
}
