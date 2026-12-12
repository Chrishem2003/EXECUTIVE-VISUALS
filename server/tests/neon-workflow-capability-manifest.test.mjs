import test from "node:test";
import assert from "node:assert/strict";
import { buildNeonWorkflowCapabilityManifest } from "../neon-workflow-capability-manifest.mjs";

test("propagates every governed media readiness domain into workflow capabilities", () => {
  const manifest = buildNeonWorkflowCapabilityManifest({
    workflowExecution: {
      assetRegistryReady: true,
      privateStorageReady: true,
      audioExecutionReady: true,
      videoExecutionReady: true,
      videoExecutionBlocker: null,
      videoTranslationExecutionReady: true,
      videoTranslationExecutionBlocker: null,
      imageExecutionReady: true,
      imageExecutionBlocker: null,
      blockers: []
    }
  });
  for (const kind of ["upload", "reference", "voice.generate", "audio.speech.generate",
    "audio.sound_effect.generate", "audio.dubbing.create", "video.generate",
    "video.translate", "image.generate"]) {
    assert.equal(manifest.nodes[kind].ready, true, kind + " should reflect its ready runtime adapter");
  }
});

test("preserves precise image and translation blockers when adapters are not ready", () => {
  const manifest = buildNeonWorkflowCapabilityManifest({
    workflowExecution: {
      imageExecutionReady: false,
      imageExecutionBlocker: "WORKFLOW_IMAGE_QUOTE_SERVICE_NOT_CONFIGURED",
      videoTranslationExecutionReady: false,
      videoTranslationExecutionBlocker: "NEON_WORKFLOW_TRANSLATION_MIGRATION_NOT_READY",
      blockers: []
    }
  });
  assert.equal(manifest.nodes["image.generate"].ready, false);
  assert.equal(manifest.nodes["image.generate"].reasonCode, "WORKFLOW_IMAGE_QUOTE_SERVICE_NOT_CONFIGURED");
  assert.equal(manifest.nodes["video.translate"].ready, false);
  assert.equal(manifest.nodes["video.translate"].reasonCode, "NEON_WORKFLOW_TRANSLATION_MIGRATION_NOT_READY");
});

test("fails closed when the canonical runtime readiness receipt is absent", () => {
  const manifest = buildNeonWorkflowCapabilityManifest(null);
  assert.equal(manifest.nodes["image.generate"].ready, false);
  assert.equal(manifest.nodes["video.translate"].ready, false);
  assert.equal(manifest.nodes["video.generate"].ready, false);
  assert.equal(manifest.nodes["voice.generate"].ready, false);
});
