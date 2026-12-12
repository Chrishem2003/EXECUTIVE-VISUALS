import test from "node:test";
import assert from "node:assert/strict";
import { buildRevisionImpactGraph } from "./revision-impact-graph.ts";

const artifacts = [
  { id: "brief", kind: "brief" },
  { id: "story", kind: "storyboard", dependsOn: ["brief"] },
  { id: "shot-a", kind: "shot", dependsOn: ["story"], localEditCapability: "supported" },
  { id: "shot-b", kind: "shot", dependsOn: ["story"], localEditCapability: "unknown" },
  { id: "clip-a", kind: "timeline_clip", dependsOn: ["shot-a"] },
  { id: "audio-a", kind: "audio", dependsOn: ["clip-a"] },
  { id: "approval-a", kind: "approval", dependsOn: ["clip-a", "audio-a"] },
  { id: "delivery-a", kind: "delivery", dependsOn: ["approval-a"] },
  { id: "unrelated", kind: "asset" }
];
const request = (patch = {}) => ({
  requestId: "revision-301", sourceRevision: 7, changeRequest: "Replace the product label while retaining the approved camera move.",
  changedArtifactIds: ["shot-a"], operation: "local-edit", ...patch
});

test("builds a deterministic dependency impact graph and preserves unrelated assets", () => {
  const result = buildRevisionImpactGraph({ artifacts, request: request() });
  assert.deepEqual(result.directlyChangedIds, ["shot-a"]);
  assert.deepEqual(result.dependentIds, ["approval-a", "audio-a", "clip-a", "delivery-a"]);
  assert.deepEqual(result.unaffectedIds, ["brief", "shot-b", "story", "unrelated"]);
  assert.equal(result.nodes.find(node => node.id === "shot-a").strategy, "local_edit_candidate");
  assert.equal(result.nodes.find(node => node.id === "approval-a").strategy, "invalidate_approval");
  assert.deepEqual(result.invalidatedApprovalIds, ["approval-a"]);
  assert.deepEqual(result.nodes.find(node => node.id === "delivery-a").impactPath, ["shot-a", "clip-a", "approval-a", "delivery-a"]);
  assert.equal(result.providerSubmitted, false);
  assert.equal(result.executionAllowed, false);
  assert.equal(result.pricingStatus, "not-quoted");
  assert.equal(result.estimatedCost, null);
  assert.equal(result.requiresExplicitApproval, true);
  assert.deepEqual(result, buildRevisionImpactGraph({ artifacts: [...artifacts].reverse(), request: request() }));
});

test("distinguishes unsupported local edits, unknown capabilities and structural replans", () => {
  const unsupported = buildRevisionImpactGraph({ artifacts: [{ id: "s", kind: "shot", localEditCapability: "unsupported" }], request: request({ changedArtifactIds: ["s"] }) });
  assert.equal(unsupported.nodes[0].strategy, "shot_rerender");
  const unknown = buildRevisionImpactGraph({ artifacts: [{ id: "s", kind: "shot" }], request: request({ changedArtifactIds: ["s"] }) });
  assert.equal(unknown.nodes[0].strategy, "blocked_capability_unknown");
  const structural = buildRevisionImpactGraph({ artifacts: [{ id: "s", kind: "shot", localEditCapability: "supported" }], request: request({ changedArtifactIds: ["s"], operation: "structural-replan" }) });
  assert.equal(structural.nodes[0].strategy, "structural_replan");
});

test("marks dependent shots for continuity review rather than assuming regeneration", () => {
  const result = buildRevisionImpactGraph({
    artifacts: [{ id: "character", kind: "character" }, { id: "shot-1", kind: "shot", dependsOn: ["character"] }],
    request: request({ changedArtifactIds: ["character"] })
  });
  assert.equal(result.nodes.find(node => node.id === "shot-1").strategy, "review_continuity");
  assert.equal(result.requiresHumanReview, true);
});

test("rejects missing dependencies, cycles, duplicate IDs and unknown changed artifacts", () => {
  assert.throws(() => buildRevisionImpactGraph({ artifacts: [{ id: "a", kind: "shot", dependsOn: ["missing"] }], request: request({ changedArtifactIds: ["a"] }) }), error => error.code === "REVISION_DEPENDENCY_NOT_FOUND");
  assert.throws(() => buildRevisionImpactGraph({ artifacts: [{ id: "a", kind: "shot", dependsOn: ["b"] }, { id: "b", kind: "asset", dependsOn: ["a"] }], request: request({ changedArtifactIds: ["a"] }) }), error => error.code === "REVISION_GRAPH_CYCLE");
  assert.throws(() => buildRevisionImpactGraph({ artifacts: [{ id: "a", kind: "shot" }, { id: "a", kind: "asset" }], request: request({ changedArtifactIds: ["a"] }) }), /unique/);
  assert.throws(() => buildRevisionImpactGraph({ artifacts: [{ id: "a", kind: "shot" }], request: request({ changedArtifactIds: ["missing"] }) }), error => error.code === "REVISION_CHANGED_ARTIFACT_NOT_FOUND");
});

test("enforces bounded graph, dependency and request inputs", () => {
  assert.throws(() => buildRevisionImpactGraph({ artifacts: [], request: request() }), RangeError);
  assert.throws(() => buildRevisionImpactGraph({ artifacts: [{ id: "a", kind: "shot" }], request: request({ sourceRevision: 0 }) }), /source revision/);
  assert.throws(() => buildRevisionImpactGraph({ artifacts: [{ id: "a", kind: "shot" }], request: request({ changeRequest: " " }) }), /Describe the revision/);
  assert.throws(() => buildRevisionImpactGraph({ artifacts: [{ id: "a", kind: "shot" }], request: request({ operation: "bad" }) }), /supported revision operation/);
  assert.throws(() => buildRevisionImpactGraph({ artifacts: [{ id: "a", kind: "shot", dependsOn: Array(101).fill("a") }], request: request({ changedArtifactIds: ["a"] }) }), RangeError);
});

test("does not mutate caller-owned artifacts or request data", () => {
  const source = structuredClone(artifacts);
  const originalRequest = request();
  const before = structuredClone({ source, originalRequest });
  buildRevisionImpactGraph({ artifacts: source, request: originalRequest });
  assert.deepEqual({ source, originalRequest }, before);
});
