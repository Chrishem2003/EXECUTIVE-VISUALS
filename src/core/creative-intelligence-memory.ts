export type CreativeIntelligenceMemoryEntry = {
  id: string;
  projectScope: "project";
  source: { campaignId: string; insightId: string; reportId: string; platform: string | null; periodStart: string | null; periodEnd: string | null };
  learning: { metric: string; value: number; confidence: "medium" | "high"; creativeElements: Record<string, unknown> };
  guidance: string;
  approvedAt: string;
  expiresAt: string;
};
export type CreativeIntelligenceMemory = {
  status: "ready" | "empty";
  scope: "current_project_only";
  generatedAt: string;
  entries: CreativeIntelligenceMemoryEntry[];
  excluded: Array<{ id: string; reason: "not_approved" | "missing_lineage" | "low_confidence" | "expired" | "invalid" }>;
  safeguards: string[];
};
const record = (value: unknown): value is Record<string, unknown> => Boolean(value && typeof value === "object" && !Array.isArray(value));
const iso = (value: unknown): value is string => typeof value === "string" && Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value;
const clean = (value: unknown, max: number) => typeof value === "string" && value.trim().length > 0 && value.length <= max ? value.trim() : null;
const DAY = 86_400_000;
const MAX_AGE_DAYS = 180;

/** Builds explainable, project-isolated creative guidance from explicitly owner-approved evidence only. */
export function buildCreativeIntelligenceMemory(input: {
  approvedLearnings: unknown[];
  now?: string;
  limit?: number;
}): CreativeIntelligenceMemory {
  const now = input.now ?? new Date().toISOString();
  if (!iso(now)) throw new TypeError("Memory generation time must be a valid ISO timestamp.");
  if (!Array.isArray(input.approvedLearnings) || input.approvedLearnings.length > 1000) throw new RangeError("Creative memory accepts at most 1,000 source learnings.");
  const limit = input.limit ?? 100;
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 200) throw new RangeError("Creative memory limit must be between 1 and 200.");
  const at = Date.parse(now);
  const entries: CreativeIntelligenceMemoryEntry[] = [];
  const excluded: CreativeIntelligenceMemory["excluded"] = [];
  for (const raw of input.approvedLearnings) {
    const id = record(raw) ? clean(raw.id, 256) : null;
    const reject = (reason: CreativeIntelligenceMemory["excluded"][number]["reason"]) => excluded.push({ id: id ?? "unknown", reason });
    if (!record(raw) || !id || typeof raw.status !== "string" || !Number.isFinite(raw.value) || typeof raw.value !== "number" ||
        !clean(raw.metric, 80) || !record(raw.creativeElements)) { reject("invalid"); continue; }
    if (raw.status !== "approved" || !clean(raw.approvedBy, 256) || !iso(raw.approvedAt as string)) { reject("not_approved"); continue; }
    const sourceReportId = clean(raw.sourceReportId, 256);
    const campaignId = clean(raw.campaignId, 256);
    const insightId = clean(raw.insightId, 256);
    if (!sourceReportId || !campaignId || !insightId) { reject("missing_lineage"); continue; }
    if (raw.confidence !== "medium" && raw.confidence !== "high") { reject("low_confidence"); continue; }
    const approvedAt = raw.approvedAt as string;
    const expiresAt = iso(raw.expiresAt as string) ? raw.expiresAt as string : new Date(Date.parse(approvedAt) + MAX_AGE_DAYS * DAY).toISOString();
    if (Date.parse(expiresAt) <= at || Date.parse(approvedAt) > at || at - Date.parse(approvedAt) > MAX_AGE_DAYS * DAY) { reject("expired"); continue; }
    const period = record(raw.sourcePeriod) ? raw.sourcePeriod : {};
    const periodStart = typeof period.start === "string" && /^\\d{4}-\\d{2}-\\d{2}$/.test(period.start) ? period.start : null;
    const periodEnd = typeof period.end === "string" && /^\\d{4}-\\d{2}-\\d{2}$/.test(period.end) ? period.end : null;
    const platform = clean(raw.sourcePlatform, 40);
    const elements = JSON.parse(JSON.stringify(raw.creativeElements)) as Record<string, unknown>;
    entries.push({
      id, projectScope: "project",
      source: { campaignId, insightId, reportId: sourceReportId, platform, periodStart, periodEnd },
      learning: { metric: raw.metric as string, value: raw.value, confidence: raw.confidence, creativeElements: elements },
      guidance: "Consider this pattern as a hypothesis for the next brief. Re-check current brand rules, rights, audience, offer and fresh performance evidence; this learning is not a guaranteed outcome.",
      approvedAt, expiresAt
    });
  }
  entries.sort((a, b) => b.approvedAt.localeCompare(a.approvedAt) || a.id.localeCompare(b.id));
  const selected = entries.slice(0, limit);
  return {
    status: selected.length ? "ready" : "empty",
    scope: "current_project_only",
    generatedAt: now,
    entries: selected,
    excluded,
    safeguards: [
      "Only owner-approved learnings with explicit source lineage are eligible.",
      "Memory is confined to the current project workspace; no cross-project or cross-client retrieval occurs.",
      "Entries expire after 180 days and must be revalidated against current evidence and brand rules.",
      "Memory informs human-reviewed briefs only; it never authorizes generation, provider spend, budget changes or publication.",
      "Observational metrics remain directional and are not represented as causal lift or guaranteed performance."
    ]
  };
}
