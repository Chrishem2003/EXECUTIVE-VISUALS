import test from "node:test";
import assert from "node:assert/strict";
import { resolveCampaignObjectivePlaybook } from "../../src/core/campaign-objective-playbook.ts";

test("provides distinct, actionable strategy for every supported campaign objective", () => {
  const objectives = ["brand_awareness", "product_launch", "consideration", "direct_response", "retargeting"];
  const results = objectives.map(resolveCampaignObjectivePlaybook);
  assert.equal(new Set(results.map(item => item.primaryKpi)).size, 5);
  assert.ok(results.every(item => item.recommendedAngles.length === 4));
  assert.ok(results.every(item => item.recommendedFormats.length >= 2));
  assert.ok(results.every(item => item.guardrails.length >= 2));
});

test("direct response prioritizes problem solving and commercial contribution", () => {
  const result = resolveCampaignObjectivePlaybook("direct_response");
  assert.equal(result.recommendedAngles[0], "problem_solution");
  assert.match(result.primaryKpi, /contribution profit/i);
  assert.match(result.hypothesis, /conversion economics/i);
});

test("retargeting playbook protects privacy and avoids unsupported attribution", () => {
  const result = resolveCampaignObjectivePlaybook("retargeting");
  assert.equal(result.recommendedAngles[0], "objection");
  assert.ok(result.guardrails.some(item => /consented/i.test(item)));
  assert.match(result.hypothesis, /incrementality/i);
});

test("unknown objective safely falls back to product launch", () => {
  assert.equal(resolveCampaignObjectivePlaybook("unknown").objective, "product_launch");
  assert.equal(resolveCampaignObjectivePlaybook(null).objective, "product_launch");
});
