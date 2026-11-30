/**
 * Prevent the API and Neon worker from publishing to different object stores.
 * Neon workers write generated outputs to the Neon bucket; the application
 * must resolve those same assets through the same endpoint and bucket.
 */
export function assertNeonStagingStorageCompatibility(env = {}) {
  const neonExecutionEnabled = env.NEON_STAGING_RUNTIME_ENABLED === "true" && (
    env.NEON_STAGING_APPLICATION_DISPATCH_ENABLED === "true" ||
    env.NEON_STAGING_WORKER_PROCESS_ENABLED === "true" ||
    env.NEON_STAGING_WORKFLOW_NODE_DISPATCH_ENABLED === "true"
  );
  const storageProvider = String(env.CLOUD_MEDIA_STORAGE_PROVIDER || "supabase").trim().toLowerCase();
  const apiEndpoint = String(env.NEON_STORAGE_ENDPOINT || "").trim();
  const workerEndpoint = String(env.NEON_WORKER_STORAGE_ENDPOINT || apiEndpoint).trim();
  const apiBucket = String(env.NEON_STORAGE_BUCKET || "executive-visuals-media").trim();
  const workerBucket = String(env.NEON_WORKER_STORAGE_BUCKET || apiBucket).trim();
  const apiRegion = String(env.NEON_STORAGE_REGION || env.AWS_REGION || "").trim().toLowerCase();
  const workerRegion = String(env.NEON_WORKER_STORAGE_REGION || apiRegion).trim().toLowerCase();

  if (neonExecutionEnabled && storageProvider !== "neon") {
    throw new Error(
      "Neon staging execution requires CLOUD_MEDIA_STORAGE_PROVIDER=neon so generated outputs use the same private object store."
    );
  }
  if (neonExecutionEnabled && (!apiEndpoint || workerEndpoint !== apiEndpoint || workerBucket !== apiBucket || workerRegion !== apiRegion)) {
    throw new Error(
      "Neon staging API and worker storage endpoint, bucket and region must match."
    );
  }
  return Object.freeze({
    compatible: true,
    requiredProvider: neonExecutionEnabled ? "neon" : null,
    storageProvider,
    bucket: neonExecutionEnabled ? apiBucket : null
  });
}
