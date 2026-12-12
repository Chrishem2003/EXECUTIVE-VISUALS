import test from "node:test";
import assert from "node:assert/strict";
import { normalizeWorkflowCapabilities } from "../../src/core/workflow-capability-contract.mjs";

test("normalizes a complete capability envelope and drops unrecognized fields", () => {
  const result = normalizeWorkflowCapabilities({
    capabilities: {
      nodes: {
        "video.generate": { ready: true, requirement: "provider adapter", reasonCode: null, internal: "ignored" },
        "audio.speech.generate": { ready: false, reasonCode: "WORKFLOW_AUDIO_ADAPTER_NOT_READY" }
      },
      generatedAt: "2026-12-12T00:00:00.000Z"
    },
    ignored: true
  });
  assert.deepEqual(result, {
    "video.generate": { ready: true, requirement: "provider adapter", reasonCode: null },
    "audio.speech.generate": { ready: false, reasonCode: "WORKFLOW_AUDIO_ADAPTER_NOT_READY" }
  });
});

test("rejects missing or malformed capability envelopes", () => {
  for (const value of [
    null,
    {},
    { capabilities: null },
    { capabilities: {} },
    { capabilities: { nodes: null } },
    { capabilities: { nodes: [] } },
    { capabilities: { nodes: {} } },
    { capabilities: { nodes: { "video.generate": {} } } },
    { capabilities: { nodes: { "video.generate": { ready: "true" } } } },
    { capabilities: { nodes: { "video.generate": { ready: true, reasonCode: 42 } } } },
    { capabilities: { nodes: { "video.generate": { ready: true, requirement: "x".repeat(301) } } } },
    { capabilities: { nodes: { "video.generate": { ready: true, reasonCode: "x".repeat(101) } } } }
  ]) assert.equal(normalizeWorkflowCapabilities(value), null);
});

test("rejects unsafe and oversized node-kind maps", () => {
  assert.equal(normalizeWorkflowCapabilities(JSON.parse('{"capabilities":{"nodes":{"__proto__":{"ready":true}}}}')), null);
  assert.equal(normalizeWorkflowCapabilities({ capabilities: { nodes: { ["x".repeat(129)]: { ready: true } } } }), null);
  const oversized = Object.fromEntries(Array.from({ length: 257 }, (_, index) => ["node." + index, { ready: true }]));
  assert.equal(normalizeWorkflowCapabilities({ capabilities: { nodes: oversized } }), null);
});

test("preserves an explicit unavailable capability without promoting it to ready", () => {
  const result = normalizeWorkflowCapabilities({
    capabilities: { nodes: { "image.generate": { ready: false, reasonCode: "WORKFLOW_IMAGE_ADAPTER_NOT_REGISTERED" } } }
  });
  assert.equal(result["image.generate"].ready, false);
  assert.equal(result["image.generate"].reasonCode, "WORKFLOW_IMAGE_ADAPTER_NOT_REGISTERED");
});
