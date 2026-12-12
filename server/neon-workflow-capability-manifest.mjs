import { getNeonWorkflowNodeCapabilities } from "./neon-workflow-node-executor.mjs";

/**
 * Maps the canonical runtime readiness receipt to the workflow canvas
 * capability manifest. Keep every optional provider domain wired here so
 * the API cannot silently advertise a supported adapter as unavailable.
 */
export function buildNeonWorkflowCapabilityManifest(readiness) {
  const workflow = readiness?.workflowExecution || {};
  const blockers = Array.isArray(workflow.blockers) ? workflow.blockers : [];
  return getNeonWorkflowNodeCapabilities({
    assetRegistryReady: workflow.assetRegistryReady === true,
    privateStorageReady: workflow.privateStorageReady === true,
    workspaceContextReady: Boolean(readiness) && !blockers.includes("SUPABASE_WORKSPACE_CONTEXT_NOT_CONFIGURED"),
    audioExecutionReady: workflow.audioExecutionReady === true,
    audioExecutionBlocker: workflow.audioExecutionBlocker,
    videoExecutionReady: workflow.videoExecutionReady === true,
    videoExecutionBlocker: workflow.videoExecutionBlocker,
    videoTranslationExecutionReady: workflow.videoTranslationExecutionReady === true,
    videoTranslationExecutionBlocker: workflow.videoTranslationExecutionBlocker,
    imageExecutionReady: workflow.imageExecutionReady === true,
    imageExecutionBlocker: workflow.imageExecutionBlocker
  });
}
