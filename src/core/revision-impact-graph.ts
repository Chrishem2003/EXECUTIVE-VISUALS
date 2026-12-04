export type RevisionArtifactKind =
  | "brief" | "storyboard" | "shot" | "character" | "location" | "prop"
  | "reference" | "asset" | "timeline_clip" | "audio" | "caption"
  | "render" | "delivery" | "review" | "approval" | "other";

export type RevisionOperation = "local-edit" | "replace-shot" | "structural-replan";
export type RevisionCapability = "supported" | "unsupported" | "unknown";
export type RevisionImpact = "directly_changed" | "dependent" | "unaffected";
export type RevisionStrategy =
  | "local_edit_candidate" | "shot_rerender" | "structural_replan"
  | "blocked_capability_unknown" | "review_continuity"
  | "invalidate_approval" | "update_artifact" | "rebuild_dependent" | "preserve";

export interface RevisionArtifactNode {
  id: string;
  kind: RevisionArtifactKind;
  /** IDs of upstream artifacts this node consumes. */
  dependsOn?: readonly string[];
  /** Only meaningful for shot nodes; capability must come from a current provider contract. */
  localEditCapability?: RevisionCapability;
}

export interface RevisionImpactRequest {
  requestId: string;
  sourceRevision: number;
  changeRequest: string;
  changedArtifactIds: readonly string[];
  operation: RevisionOperation;
}

export interface RevisionImpactNode {
  id: string;
  kind: RevisionArtifactKind;
  impact: RevisionImpact;
  strategy: RevisionStrategy;
  distance: number | null;
  /** Shortest deterministic path from a changed artifact to this node. */
  impactPath: string[];
  dependsOn: string[];
}

export interface RevisionImpactGraph {
  schemaVersion: 1;
  requestId: string;
  sourceRevision: number;
  changeRequest: string;
  operation: RevisionOperation;
  changedArtifactIds: string[];
  nodes: RevisionImpactNode[];
  directlyChangedIds: string[];
  dependentIds: string[];
  unaffectedIds: string[];
  invalidatedApprovalIds: string[];
  requiresHumanReview: boolean;
  requiresFreshPreflight: true;
  requiresExplicitApproval: true;
  providerSubmitted: false;
  pricingStatus: "not-quoted";
  estimatedCost: null;
  executionAllowed: false;
}

const MAX_NODES = 2000;
const MAX_DEPENDENCIES_PER_NODE = 100;
const MAX_EDGES = 10000;
const MAX_TEXT = 2000;
const KINDS = new Set<RevisionArtifactKind>([
  "brief", "storyboard", "shot", "character", "location", "prop",
  "reference", "asset", "timeline_clip", "audio", "caption",
  "render", "delivery", "review", "approval", "other"
]);
const cleanId = (value: unknown): string => typeof value === "string" ? value.trim() : "";
const validId = (value: string): boolean => Boolean(value) && value.length <= 160 && !/[\u0000-\u001f\u007f]/.test(value);
const cleanText = (value: unknown): string => typeof value === "string"
  ? value.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim()
  : "";

function comparePath(a: readonly string[], b: readonly string[]): number {
  if (a.length !== b.length) return a.length - b.length;
  for (let index = 0; index < a.length; index++) {
    if (a[index] === b[index]) continue;
    return a[index] < b[index] ? -1 : 1;
  }
  return 0;
}

function assertAcyclic(nodes: Map<string, RevisionArtifactNode>): void {
  const state = new Map<string, 0 | 1 | 2>();
  const visit = (id: string): void => {
    const current = state.get(id) ?? 0;
    if (current === 1) throw Object.assign(new Error("Revision dependency graph contains a cycle."), { code: "REVISION_GRAPH_CYCLE" });
    if (current === 2) return;
    state.set(id, 1);
    for (const dependency of [...(nodes.get(id)?.dependsOn ?? [])].sort()) visit(dependency);
    state.set(id, 2);
  };
  for (const id of [...nodes.keys()].sort()) visit(id);
}

/**
 * Builds a deterministic, read-only impact graph. It never mutates a timeline,
 * invalidates persisted approvals, quotes money or submits provider work.
 * Dependency direction is upstream -> dependent: if A is in B.dependsOn,
 * changing A makes B a dependent artifact.
 */
export function buildRevisionImpactGraph(input: {
  artifacts: readonly RevisionArtifactNode[];
  request: RevisionImpactRequest;
}): RevisionImpactGraph {
  const { artifacts, request } = input ?? {};
  if (!Array.isArray(artifacts) || artifacts.length < 1 || artifacts.length > MAX_NODES) {
    throw new RangeError("Provide between 1 and 2,000 revision artifacts.");
  }
  if (!request || typeof request !== "object") throw Object.assign(new TypeError("A revision request is required."), { code: "REVISION_REQUEST_REQUIRED" });
  const requestId = cleanId(request.requestId);
  if (!validId(requestId)) throw Object.assign(new Error("A bounded stable revision request ID is required."), { code: "REVISION_REQUEST_ID_INVALID" });
  if (!Number.isSafeInteger(request.sourceRevision) || request.sourceRevision < 1) {
    throw Object.assign(new Error("A positive source revision is required."), { code: "REVISION_SOURCE_REVISION_INVALID" });
  }
  const changeRequest = cleanText(request.changeRequest);
  if (!changeRequest || changeRequest.length > MAX_TEXT || String(request.changeRequest).length > MAX_TEXT) {
    throw Object.assign(new Error("Describe the revision in 1 to 2,000 characters."), { code: "REVISION_REQUEST_TEXT_INVALID" });
  }
  if (!["local-edit", "replace-shot", "structural-replan"].includes(request.operation)) {
    throw Object.assign(new Error("Select a supported revision operation."), { code: "REVISION_OPERATION_INVALID" });
  }
  if (!Array.isArray(request.changedArtifactIds) || request.changedArtifactIds.length < 1 || request.changedArtifactIds.length > MAX_NODES) {
    throw Object.assign(new Error("Select between 1 and 2,000 changed artifacts."), { code: "REVISION_CHANGED_ARTIFACTS_REQUIRED" });
  }

  const byId = new Map<string, RevisionArtifactNode>();
  let edgeCount = 0;
  for (const artifact of artifacts) {
    if (!artifact || typeof artifact !== "object" || Array.isArray(artifact)) throw new TypeError("Every revision artifact must be an object.");
    const id = cleanId(artifact.id);
    if (!validId(id)) throw new Error("Every revision artifact needs a bounded stable ID.");
    if (byId.has(id)) throw new Error("Revision artifact IDs must be unique.");
    if (!KINDS.has(artifact.kind)) throw new Error("Unsupported revision artifact kind: " + String(artifact.kind));
    const dependencies = artifact.dependsOn ?? [];
    if (!Array.isArray(dependencies) || dependencies.length > MAX_DEPENDENCIES_PER_NODE) {
      throw new RangeError("Each artifact may have at most 100 dependencies.");
    }
    const normalizedDependencies = dependencies.map(cleanId);
    if (normalizedDependencies.some(value => !validId(value))) throw new Error("Dependency IDs must be non-empty and bounded.");
    if (new Set(normalizedDependencies).size !== normalizedDependencies.length) throw new Error("Artifact dependencies must be unique.");
    edgeCount += normalizedDependencies.length;
    byId.set(id, { ...artifact, id, dependsOn: normalizedDependencies });
  }
  if (edgeCount > MAX_EDGES) throw new RangeError("Revision dependency graph exceeds 10,000 edges.");
  for (const artifact of byId.values()) {
    for (const dependency of artifact.dependsOn ?? []) {
      if (!byId.has(dependency)) throw Object.assign(new Error("Unknown dependency: " + dependency), { code: "REVISION_DEPENDENCY_NOT_FOUND" });
    }
  }
  assertAcyclic(byId);

  const changedIds = [...new Set(request.changedArtifactIds.map(cleanId))].sort();
  if (changedIds.some(id => !validId(id) || !byId.has(id))) {
    throw Object.assign(new Error("Every changed artifact must resolve in the source revision."), { code: "REVISION_CHANGED_ARTIFACT_NOT_FOUND" });
  }

  const dependents = new Map<string, string[]>();
  for (const artifact of byId.values()) {
    for (const dependency of artifact.dependsOn ?? []) {
      const values = dependents.get(dependency) ?? [];
      values.push(artifact.id);
      dependents.set(dependency, values);
    }
  }
  for (const values of dependents.values()) values.sort();

  const impactPaths = new Map<string, string[]>();
  const queue: string[] = [];
  for (const id of changedIds) {
    impactPaths.set(id, [id]);
    queue.push(id);
  }
  while (queue.length) {
    const currentId = queue.shift()!;
    const currentPath = impactPaths.get(currentId)!;
    for (const dependentId of dependents.get(currentId) ?? []) {
      const candidate = [...currentPath, dependentId];
      const existing = impactPaths.get(dependentId);
      if (!existing || comparePath(candidate, existing) < 0) {
        impactPaths.set(dependentId, candidate);
        queue.push(dependentId);
      }
    }
  }

  const nodes: RevisionImpactNode[] = [...byId.values()].sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0).map(artifact => {
    const path = impactPaths.get(artifact.id);
    const impact: RevisionImpact = !path ? "unaffected" : changedIds.includes(artifact.id) ? "directly_changed" : "dependent";
    let strategy: RevisionStrategy = "preserve";
    if (impact === "directly_changed") {
      if (artifact.kind === "approval") strategy = "invalidate_approval";
      else if (artifact.kind === "shot") {
        if (request.operation === "structural-replan") strategy = "structural_replan";
        else if (request.operation === "replace-shot") strategy = "shot_rerender";
        else if (artifact.localEditCapability === "supported") strategy = "local_edit_candidate";
        else if (artifact.localEditCapability === "unsupported") strategy = "shot_rerender";
        else strategy = "blocked_capability_unknown";
      } else strategy = "update_artifact";
    } else if (impact === "dependent") {
      if (artifact.kind === "approval") strategy = "invalidate_approval";
      else if (artifact.kind === "shot") strategy = "review_continuity";
      else strategy = "rebuild_dependent";
    }
    return {
      id: artifact.id, kind: artifact.kind, impact, strategy,
      distance: path ? path.length - 1 : null,
      impactPath: path ? [...path] : [],
      dependsOn: [...(artifact.dependsOn ?? [])].sort()
    };
  });

  const directlyChangedIds = nodes.filter(node => node.impact === "directly_changed").map(node => node.id);
  const dependentIds = nodes.filter(node => node.impact === "dependent").map(node => node.id);
  const unaffectedIds = nodes.filter(node => node.impact === "unaffected").map(node => node.id);
  const invalidatedApprovalIds = nodes.filter(node => node.kind === "approval" && node.strategy === "invalidate_approval").map(node => node.id);
  const requiresHumanReview = nodes.some(node => node.impact !== "unaffected" && node.kind === "shot") || invalidatedApprovalIds.length > 0;

  return {
    schemaVersion: 1, requestId, sourceRevision: request.sourceRevision, changeRequest,
    operation: request.operation, changedArtifactIds: changedIds, nodes,
    directlyChangedIds, dependentIds, unaffectedIds, invalidatedApprovalIds,
    requiresHumanReview, requiresFreshPreflight: true, requiresExplicitApproval: true,
    providerSubmitted: false, pricingStatus: "not-quoted", estimatedCost: null,
    executionAllowed: false
  };
}
