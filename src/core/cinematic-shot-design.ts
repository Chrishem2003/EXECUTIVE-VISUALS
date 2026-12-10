export const CINEMATIC_SHOT_FIELDS = Object.freeze([
  { key: "cameraBody", label: "Camera body" },
  { key: "lens", label: "Lens / focal length" },
  { key: "aperture", label: "Aperture" },
  { key: "cameraHeight", label: "Camera height" },
  { key: "focusTarget", label: "Focus target" },
  { key: "depthOfField", label: "Depth of field" },
  { key: "composition", label: "Composition" },
  { key: "movementPath", label: "Movement path" },
  { key: "lighting", label: "Lighting setup" },
  { key: "colorGrade", label: "Color grade" }
 ] as const);
type CinematicShot = { number?: number; [key: string]: unknown };
const clean = (value: unknown): string => typeof value === "string" ? value.trim() : "";
/** Deterministic camera metadata coverage only; no pixel inspection or model calls. */
export function auditCinematicShotDesign(shots: CinematicShot[] = []) {
  if (!Array.isArray(shots)) throw new TypeError("shots must be an array");
  if (shots.length > 60) throw new RangeError("cinematic shot design audit is limited to 60 shots");
  if (shots.some(shot => !shot || typeof shot !== "object" || Array.isArray(shot))) throw new TypeError("each cinematic shot must be an object");
  const totalFields = CINEMATIC_SHOT_FIELDS.length;
  const fieldCoverage = CINEMATIC_SHOT_FIELDS.map(field => {
    const complete = shots.filter(shot => clean(shot[field.key])).length;
    return { key: field.key, label: field.label, complete, total: shots.length, coverage: shots.length ? Math.round(complete / shots.length * 100) : 0 };
  });
  const findings = shots.flatMap((shot, index) => {
    const missing = CINEMATIC_SHOT_FIELDS.filter(field => !clean(shot[field.key])).map(field => field.label);
    return missing.length ? [{ shotNumber: typeof shot.number === "number" && Number.isInteger(shot.number) && shot.number > 0 ? shot.number : index + 1, missing }] : [];
  });
  const declared = fieldCoverage.reduce((sum, field) => sum + field.complete, 0);
  const overallScore = shots.length ? Math.round(declared / (shots.length * totalFields) * 100) : 0;
  return {
    schemaVersion: 1, method: "declared-camera-metadata-coverage", shotCount: shots.length,
    fieldCount: totalFields, overallScore,
    status: shots.length === 0 || overallScore < 70 ? "incomplete" : overallScore < 100 ? "review" : "complete",
    fieldCoverage, findings,
    limitations: [
      "Metadata completeness only; generated image or video pixels are not inspected.",
      "The score does not measure artistic quality or guarantee provider adherence.",
      "Camera choices should be reviewed by a human director before paid generation."
    ]
  };
}
