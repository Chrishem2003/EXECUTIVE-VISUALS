import test from "node:test";
import assert from "node:assert/strict";
import { createCorePostgresCampaignIntelligenceApi } from "../core-postgres-campaign-intelligence-api.mjs";
const owner = "owner-1";
const approved = {
  id: "learning-1", status: "approved", approvedBy: owner,
  approvedAt: "2026-12-01T12:00:00.000Z", expiresAt: "2027-05-30T12:00:00.000Z",
  campaignId: "campaign-a", insightId: "insight-a", sourceReportId: "report-a",
  sourcePlatform: "meta", sourcePeriod: { start: "2026-11-01", end: "2026-11-07" },
  metric: "conversionRate", value: 2.4, confidence: "high", creativeElements: { hooks: ["Problem-first"] }
};
function harness() {
  const documents = new Map([
    ["project-a", { campaignIntelligence: { campaigns: [], approvedLearnings: [approved] } }],
    ["project-b", { campaignIntelligence: { campaigns: [], approvedLearnings: [] } }]
  ]);
  const repository = {
    async getProject(_user, projectId) { return documents.has(projectId) ? { id: projectId } : null; },
    async getProjectAccessRole() { return "owner"; },
    async readWorkspaceDocument(_user, projectId) { return { projectId, revision: 4, document: structuredClone(documents.get(projectId)) }; }
  };
  return createCorePostgresCampaignIntelligenceApi({ repository, clock: () => new Date("2026-12-31T12:00:00.000Z") });
}
const get = projectId => ({ method: "GET", path: "/api/core-postgres/projects/" + projectId + "/campaigns", user: { id: owner } });
test("campaign workspace exposes eligible creative memory from its own project only", async () => {
  const api = harness();
  const a = await api.handle(get("project-a"));
  const b = await api.handle(get("project-b"));
  assert.equal(a.status, 200);
  assert.equal(a.body.creativeMemory.entries.length, 1);
  assert.equal(a.body.creativeMemory.entries[0].source.reportId, "report-a");
  assert.equal(b.body.creativeMemory.status, "empty");
  assert.equal(b.body.creativeMemory.entries.length, 0);
});
