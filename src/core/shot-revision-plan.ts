export type RevisionShot = {
  id: string;
  scene: string;
  action: string;
  camera?: string;
  lens?: string;
  movement?: string;
  lighting?: string;
  duration?: number;
};

export type ShotRevisionPlan = {
  schemaVersion: 1;
  scope: "single-shot";
  targetShotId: string;
  targetScene: string;
  target: {
    action: string;
    camera: string;
    lens: string;
    movement: string;
    lighting: string;
    durationSeconds: number | null;
  };
  changeRequest: string;
  preserve: string[];
  context: Array<{
    shotId: string;
    relation: "previous" | "next";
    sameScene: boolean;
    scene: string;
    action: string;
    camera: string;
    lens: string;
    movement: string;
    lighting: string;
    durationSeconds: number | null;
  }>;
  contextShotIds: string[];
  unchangedShotIds: string[];
  prompt: string;
  providerSubmitted: false;
  pricingStatus: "not-quoted";
  estimatedCost: null;
  requiresFreshPreflight: true;
};

const MAX_SHOTS = 500;
const MAX_REQUEST = 2000;
const PRESERVABLE_FIELDS = new Set([
  "subject_identity",
  "wardrobe",
  "location",
  "props",
  "lighting",
  "color_grade",
  "camera_language",
  "scene_pacing",
  "aspect_ratio",
  "duration"
]);
const DEFAULT_PRESERVE = [
  "subject_identity",
  "wardrobe",
  "location",
  "props",
  "lighting",
  "color_grade",
  "scene_pacing",
  "aspect_ratio"
];

function clean(value: unknown, max: number): string {
  return String(value ?? "").replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
}

function shotContext(shot: RevisionShot, relation: "previous" | "next", sameScene: boolean) {
  const duration = Number(shot.duration);
  return {
    shotId: clean(shot.id, 120),
    relation,
    sameScene,
    scene: clean(shot.scene, 160),
    action: clean(shot.action, 700),
    camera: clean(shot.camera, 160),
    lens: clean(shot.lens, 100),
    movement: clean(shot.movement, 160),
    lighting: clean(shot.lighting, 160),
    durationSeconds: Number.isFinite(duration) && duration > 0 && duration <= 3600 ? duration : null
  };
}

/**
 * Creates a non-billable, single-shot revision brief.
 * Adjacent shots are supplied only as continuity context; they are never
 * included in the revision target set. This function does not call a provider.
 */
export function buildShotRevisionPlan({
  shots,
  shotId,
  changeRequest,
  preserve = DEFAULT_PRESERVE,
  neighborCount = 1
}: {
  shots: readonly RevisionShot[];
  shotId: string;
  changeRequest: string;
  preserve?: readonly string[];
  neighborCount?: number;
}): ShotRevisionPlan {
  if (!Array.isArray(shots) || shots.length < 1 || shots.length > MAX_SHOTS) {
    throw new RangeError("Provide between 1 and 500 ordered shots.");
  }
  if (!Number.isInteger(neighborCount) || neighborCount < 0 || neighborCount > 2) {
    throw new RangeError("neighborCount must be an integer from 0 to 2.");
  }
  const ids = new Set<string>();
  for (const shot of shots) {
    if (!shot || typeof shot !== "object" || Array.isArray(shot)) {
      throw new TypeError("Every shot must be an object.");
    }
    const id = clean(shot.id, 120);
    if (!id) throw new Error("Every shot needs a stable ID.");
    if (ids.has(id)) throw new Error("Shot IDs must be unique before planning a revision.");
    ids.add(id);
  }
  const targetId = clean(shotId, 120);
  const targetIndexes = shots.map((shot, index) => clean(shot.id, 120) === targetId ? index : -1).filter(index => index >= 0);
  if (!targetId || targetIndexes.length !== 1) {
    throw Object.assign(new Error("The selected shot is missing or ambiguous."), { code: "REVISION_SHOT_NOT_FOUND" });
  }
  const request = clean(changeRequest, MAX_REQUEST);
  if (!request) throw Object.assign(new Error("Describe the change required for this shot."), { code: "REVISION_REQUEST_REQUIRED" });
  if (String(changeRequest).length > MAX_REQUEST) {
    throw Object.assign(new Error("The revision request must be 2,000 characters or fewer."), { code: "REVISION_REQUEST_TOO_LONG" });
  }
  if (!Array.isArray(preserve)) throw new TypeError("preserve must be an array.");
  const preserved = [...new Set(preserve.map(value => clean(value, 48)))];
  const unsupported = preserved.filter(value => !PRESERVABLE_FIELDS.has(value));
  if (unsupported.length) throw new Error("Unsupported continuity fields: " + unsupported.join(", "));
  const targetIndex = targetIndexes[0];
  const target = shots[targetIndex];
  const context: ShotRevisionPlan["context"] = [];
  for (let distance = neighborCount; distance >= 1; distance--) {
    const index = targetIndex - distance;
    if (index >= 0) context.push(shotContext(shots[index], "previous", clean(shots[index].scene, 160) === clean(target.scene, 160)));
  }
  for (let distance = 1; distance <= neighborCount; distance++) {
    const index = targetIndex + distance;
    if (index < shots.length) context.push(shotContext(shots[index], "next", clean(shots[index].scene, 160) === clean(target.scene, 160)));
  }
  const targetScene = clean(target.scene, 160);
  const contextLines = context.length
    ? context.map(item => [
        item.relation.toUpperCase() + " SHOT " + item.shotId + (item.sameScene ? " (same scene)" : " (scene boundary)"),
        item.scene ? "Scene: " + item.scene : "",
        item.action ? "Action: " + item.action : "",
        item.camera ? "Camera: " + item.camera : "",
        item.lens ? "Lens: " + item.lens : "",
        item.movement ? "Movement: " + item.movement : "",
        item.lighting ? "Lighting: " + item.lighting : "",
        item.durationSeconds === null ? "" : "Duration: " + item.durationSeconds + "s"
      ].filter(Boolean).join("\n")).join("\n\n")
    : "No adjacent context shots are available.";
  const preserveLines = preserved.length ? preserved.map(value => "- " + value.replaceAll("_", " ")).join("\n") : "- No fields were explicitly locked.";
  const prompt = [
    "FOCUSED SHOT REVISION — SINGLE TARGET ONLY",
    "Target shot: " + targetId,
    targetScene ? "Scene: " + targetScene : "",
    "",
    "TARGET SHOT CURRENT DIRECTION",
    clean(target.action, 700) ? "Action: " + clean(target.action, 700) : "",
    clean(target.camera, 160) ? "Camera: " + clean(target.camera, 160) : "",
    clean(target.lens, 100) ? "Lens: " + clean(target.lens, 100) : "",
    clean(target.movement, 160) ? "Movement: " + clean(target.movement, 160) : "",
    clean(target.lighting, 160) ? "Lighting: " + clean(target.lighting, 160) : "",
    Number.isFinite(Number(target.duration)) && Number(target.duration) > 0 ? "Duration: " + Number(target.duration) + "s" : "",
    "",
    "REQUESTED CHANGE",
    request,
    "",
    "REVISION BOUNDARY",
    "Revise only the target shot. Do not rewrite, regenerate, reorder, retime or otherwise modify any other shot in the sequence.",
    "Use adjacent shots only as continuity context. They are not revision targets.",
    "",
    "PRESERVE",
    preserveLines,
    "",
    "ADJACENT CONTINUITY CONTEXT",
    contextLines,
    "",
    "DELIVERABLE",
    "Return the revised target-shot prompt, a concise change summary, fields intentionally preserved, and any continuity risks requiring human review.",
    "Do not claim that media has been generated. Obtain a fresh provider/model capability and price preflight plus explicit budget approval before any paid generation."
  ].filter(Boolean).join("\n");
  const contextShotIds = context.map(item => item.shotId);
  return {
    schemaVersion: 1,
    scope: "single-shot",
    targetShotId: targetId,
    targetScene,
    target: {
      action: clean(target.action, 700),
      camera: clean(target.camera, 160),
      lens: clean(target.lens, 100),
      movement: clean(target.movement, 160),
      lighting: clean(target.lighting, 160),
      durationSeconds: Number.isFinite(Number(target.duration)) && Number(target.duration) > 0 && Number(target.duration) <= 3600 ? Number(target.duration) : null
    },
    changeRequest: request,
    preserve: preserved,
    context,
    contextShotIds,
    unchangedShotIds: shots.filter((_, index) => index !== targetIndex).map(shot => clean(shot.id, 120)),
    prompt,
    providerSubmitted: false,
    pricingStatus: "not-quoted",
    estimatedCost: null,
    requiresFreshPreflight: true
  };
}
