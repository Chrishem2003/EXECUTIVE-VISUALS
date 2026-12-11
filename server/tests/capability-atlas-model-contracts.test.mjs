import test from "node:test";
import assert from "node:assert/strict";
import { getCapability, validateCapabilityAtlas } from "../../src/core/capability-atlas.ts";

test("the capability atlas remains internally valid after model contract expansion", () => {
  const result = validateCapabilityAtlas();
  assert.equal(result.valid, true, result.issues.join("\n"));
});

test("existing-footage edits require source lineage and typed mixed-media references", () => {
  const capability = getCapability("video.edit-existing");
  assert.ok(capability);
  assert.equal(capability.readiness, "adapter-required");
  assert.ok(capability.approvals?.includes("paid-execution"));
  assert.ok(capability.approvals?.includes("source-rights"));
  const input = new Map(capability.inputs.map(port => [port.id, port]));
  assert.equal(input.get("source-video")?.role, "video");
  assert.equal(input.get("source-video")?.required, true);
  assert.equal(input.get("instruction")?.role, "prompt");
  for (const [id, role] of [["image-references", "image"], ["video-references", "video"], ["audio-references", "audio"]]) {
    assert.equal(input.get(id)?.role, role);
    assert.equal(input.get(id)?.multiple, true);
  }
  assert.ok(capability.outputs.some(port => port.id === "edit-receipt" && port.role === "structured-data"));
});

test("image output controls remain model-specific and report actual output metadata", () => {
  const capability = getCapability("image.output-controls");
  assert.ok(capability);
  assert.equal(capability.readiness, "adapter-required");
  assert.ok(capability.approvals?.includes("paid-execution"));
  assert.ok(capability.inputs.some(port => port.id === "output-profile" && port.role === "structured-data"));
  assert.ok(capability.outputs.some(port => port.id === "output-receipt" && port.role === "structured-data"));
  assert.match(capability.notes ?? "", /model-version-specific/);
  assert.match(capability.notes ?? "", /never assume SVG or transparency support is universal/);
});
