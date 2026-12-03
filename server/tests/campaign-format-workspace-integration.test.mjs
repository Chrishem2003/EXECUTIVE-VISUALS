import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const source = await readFile(new URL("../../src/platform/timeline-workspace.ts", import.meta.url), "utf8");

test("timeline workspace exposes the campaign format compiler action", () => {
  assert.ok(source.includes('import { compileCampaignFormatVariants } from "../core/campaign-format-compiler";'));
  assert.ok(source.includes('data-tl-action="compile-campaign-formats"'));
  assert.ok(source.includes('if(type==="compile-campaign-formats")'));
});

test("campaign format action persists independent variants in both local and cloud workspaces", () => {
  const start = source.indexOf("async function createCampaignFormatSet()");
  const end = source.indexOf("function creativeTraceabilityPanel()", start);
  const action = source.slice(start, end);
  assert.ok(start >= 0 && end > start);
  assert.ok(action.includes("compileCampaignFormatVariants({sourceTimeline"));
  assert.ok(action.includes('"/api/cloud/timelines"'));
  assert.ok(action.includes('"/api/timelines"'));
  assert.ok(action.includes("state.cloudTimelines=[result.timeline"));
  assert.ok(action.includes("state.timelines=[result.timeline"));
  assert.ok(action.includes("const currentTimeline=state.timeline"));
  assert.ok(action.includes("structuredClone(currentTimeline)"));
});

test("campaign delivery clearly keeps reframe review and export approval with the editor", () => {
  assert.ok(source.includes("Each requires manual reframing and review before export"));
  assert.ok(source.includes("no automatic crop or render was performed"));
  assert.ok(source.includes("The original timeline remains unchanged."));
  assert.ok(source.includes("function campaignDeliveryPanel()"));
  assert.ok(source.includes("CAMPAIGN FORMAT REVIEW"));
  assert.ok(source.includes("Export ready:"));
});

test("campaign delivery preflight gates framing approval and persists an undoable review decision", () => {
  assert.ok(source.includes('import { assessCampaignDeliveryPreflight } from "../core/campaign-delivery-preflight";'));
  assert.ok(source.includes("assessCampaignDeliveryPreflight(state.timeline)"));
  assert.ok(source.includes('data-tl-action="approve-campaign-framing"'));
  assert.ok(source.includes('if(type==="approve-campaign-framing")'));
  assert.ok(source.includes('commitUndo("Approve campaign framing")'));
  assert.ok(source.includes('status:"approved",approvedAt:new Date().toISOString()'));
  assert.ok(source.includes('renderReady:false,status:"ready_to_render"'));
  assert.ok(source.includes("Framing approval saved."));
});
