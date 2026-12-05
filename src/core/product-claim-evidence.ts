export type ProductClaimEvidenceStatus = "mentioned_in_source" | "not_located" | "source_unavailable";
export type ProductClaimEvidenceReport = {
  status: "no_claims" | "source_unavailable" | "matched" | "partial" | "not_found";
  sourceUrl: string;
  claimCount: number;
  mentionedCount: number;
  notLocatedCount: number;
  items: Array<{ claim: string; status: ProductClaimEvidenceStatus }>;
  limitation: string;
};

const clean = (value: unknown, max: number) =>
  typeof value === "string"
    ? value.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "").trim().slice(0, max)
    : "";

const normalize = (value: string) =>
  value.toLocaleLowerCase().normalize("NFKC")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()
    .replace(/\s+/g, " ");

const LIMITATION =
  "A text match only shows that similar wording appears in the imported page. It does not verify truth, independent substantiation, current availability, legal compliance, product performance or usage rights.";

export function auditProductClaimEvidence(input: {
  claims: unknown;
  sourceText?: unknown;
  sourceUrl?: unknown;
}): ProductClaimEvidenceReport {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw new TypeError("Product claim evidence input must be an object.");
  }
  if (!Array.isArray(input.claims) || input.claims.length > 12) {
    throw new TypeError("Provide no more than 12 product claims.");
  }

  const claims = input.claims
    .map((claim) => clean(claim, 500))
    .filter((claim) => claim.length >= 8);
  const sourceText = clean(input.sourceText, 12000);
  const sourceUrl = clean(input.sourceUrl, 2048);
  if (sourceUrl) {
    let parsed: URL;
    try { parsed = new URL(sourceUrl); }
    catch { throw new TypeError("The source URL must be a valid HTTPS URL."); }
    if (parsed.protocol !== "https:" || parsed.username || parsed.password) {
      throw new TypeError("The source URL must be a public HTTPS URL without credentials.");
    }
  }

  if (!claims.length) {
    return {
      status: "no_claims",
      sourceUrl,
      claimCount: 0,
      mentionedCount: 0,
      notLocatedCount: 0,
      items: [],
      limitation: LIMITATION
    };
  }

  if (!sourceText) {
    return {
      status: "source_unavailable",
      sourceUrl,
      claimCount: claims.length,
      mentionedCount: 0,
      notLocatedCount: claims.length,
      items: claims.map((claim) => ({ claim, status: "source_unavailable" })),
      limitation: LIMITATION
    };
  }

  const normalizedSource = normalize(sourceText);
  const items = claims.map((claim) => ({
    claim,
    status: normalizedSource.includes(normalize(claim))
      ? "mentioned_in_source" as const
      : "not_located" as const
  }));
  const mentionedCount = items.filter((item) => item.status === "mentioned_in_source").length;
  const notLocatedCount = items.length - mentionedCount;

  return {
    status: mentionedCount === items.length ? "matched" : mentionedCount ? "partial" : "not_found",
    sourceUrl,
    claimCount: items.length,
    mentionedCount,
    notLocatedCount,
    items,
    limitation: LIMITATION
  };
}
