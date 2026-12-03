export interface CampaignBrandGuardrailFinding { code: string; severity: "error" | "warning"; message: string; }
export interface CampaignBrandGuardrailReport { configured: boolean; readyForHumanReview: boolean; findings: CampaignBrandGuardrailFinding[]; approvedClaimCount: number; disclosureCount: number; prohibitedClaimCount: number; }
export interface CampaignBrandKit {
  schemaVersion: 1;
  brandName: string;
  primaryColor: string;
  accentColor: string;
  typography: string;
  voice: string;
  logoAssetId: string;
  requiredDisclosures: string[];
  prohibitedClaims: string[];
  approvedClaims: Array<{ claim: string; evidence: string }>;
  updatedAt: string;
}
type RecordValue = Record<string, unknown>;
const isRecord = (value: unknown): value is RecordValue => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const clean = (value: unknown, max: number) => typeof value === "string" ? value.replace(/[\u0000-\u001f\u007f]/g, " ").trim().replace(/\s+/g, " ").slice(0, max) : "";
function cleanList(value: unknown, maxItems: number, maxLength: number): string[] {
  if (!Array.isArray(value)) return [];
  return [...new Set(value.map(item => clean(item, maxLength)).filter(Boolean))].slice(0, maxItems);
}
export function normalizeCampaignBrandKit(input: unknown, updatedAt = new Date().toISOString()): CampaignBrandKit {
  if (!isRecord(input)) throw new Error("Campaign brand kit must be an object.");
  if (!Number.isFinite(Date.parse(updatedAt))) throw new Error("Brand kit update time must be a valid timestamp.");
  const brandName = clean(input.brandName, 120);
  const primaryColor = clean(input.primaryColor, 7).toLowerCase();
  const accentColor = clean(input.accentColor, 7).toLowerCase();
  const typography = clean(input.typography, 240);
  const voice = clean(input.voice, 500);
  const logoAssetId = clean(input.logoAssetId, 160);
  if (!brandName) throw new Error("Enter a brand name before saving the brand kit.");
  if (!/^#[0-9a-f]{6}$/.test(primaryColor) || !/^#[0-9a-f]{6}$/.test(accentColor)) throw new Error("Brand primary and accent colors must be six-digit hexadecimal colors.");
  const rawClaims = Array.isArray(input.approvedClaims) ? input.approvedClaims : [];
  if (rawClaims.length > 30) throw new Error("A brand kit can contain at most 30 approved claims.");
  const approvedClaims = rawClaims.map(item => {
    if (!isRecord(item)) throw new Error("An approved claim entry is malformed.");
    return { claim: clean(item.claim, 320), evidence: clean(item.evidence, 1000) };
  }).filter(item => item.claim);
  if (approvedClaims.some(item => !item.evidence)) throw new Error("Every approved advertising claim must include its supporting evidence note.");
  if (new Set(approvedClaims.map(item => item.claim.toLowerCase())).size !== approvedClaims.length) throw new Error("Approved advertising claims must be unique.");
  return Object.freeze({
    schemaVersion: 1, brandName, primaryColor, accentColor, typography, voice, logoAssetId,
    requiredDisclosures: cleanList(input.requiredDisclosures, 20, 320),
    prohibitedClaims: cleanList(input.prohibitedClaims, 30, 320),
    approvedClaims,
    updatedAt: new Date(updatedAt).toISOString()
  });
}
export function readCampaignBrandKit(metadata: unknown): CampaignBrandKit | null {
  if (!isRecord(metadata) || !isRecord(metadata.campaignBrandKit)) return null;
  try { return normalizeCampaignBrandKit(metadata.campaignBrandKit, clean(metadata.campaignBrandKit.updatedAt, 40)); }
  catch { return null; }
}
export function saveCampaignBrandKit(metadata: RecordValue, input: unknown, updatedAt?: string): RecordValue {
  if (!isRecord(metadata)) throw new Error("Timeline metadata must be an object.");
  const kit = normalizeCampaignBrandKit(input, updatedAt);
  return { ...metadata, campaignBrandKit: kit, campaignBrandReview: { status: "needs_review", reviewedAt: null, reviewedBy: null } };
}
export function assessCampaignBrandGuardrails(metadata: unknown): CampaignBrandGuardrailReport {
  const kit = readCampaignBrandKit(metadata);
  if (!kit) return Object.freeze({ configured: false, readyForHumanReview: false, findings: [{ code: "brand_kit_missing", severity: "error" as const, message: "No valid campaign brand kit has been saved." }], approvedClaimCount: 0, disclosureCount: 0, prohibitedClaimCount: 0 });
  const findings: Array<{ code: string; severity: "error" | "warning"; message: string }> = [];
  if (!kit.typography) findings.push({ code: "brand_typography_missing", severity: "warning", message: "Typography guidance has not been documented." });
  if (!kit.voice) findings.push({ code: "brand_voice_missing", severity: "warning", message: "Brand voice guidance has not been documented." });
  if (!kit.logoAssetId) findings.push({ code: "brand_logo_missing", severity: "warning", message: "No approved logo asset is linked to this kit." });
  if (kit.approvedClaims.length === 0) findings.push({ code: "brand_claims_missing", severity: "warning", message: "No evidence-backed advertising claims have been approved in this kit." });
  if (kit.requiredDisclosures.length) findings.push({ code: "brand_disclosures_require_review", severity: "warning", message: kit.requiredDisclosures.length + " required disclosure(s) must be checked against each final placement by a human reviewer." });
  if (kit.prohibitedClaims.length) findings.push({ code: "brand_prohibited_claims_require_review", severity: "warning", message: kit.prohibitedClaims.length + " prohibited claim rule(s) are documented; final copy still requires human review." });
  return Object.freeze({
    configured: true, readyForHumanReview: !findings.some(item => item.severity === "error"),
    findings, approvedClaimCount: kit.approvedClaims.length,
    disclosureCount: kit.requiredDisclosures.length, prohibitedClaimCount: kit.prohibitedClaims.length
  });
}
