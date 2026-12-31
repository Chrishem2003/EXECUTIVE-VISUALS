import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
const source=readFileSync(new URL("../../src/platform/app.ts",import.meta.url),"utf8");
const timelineWorkspaceSource=readFileSync(new URL("../../src/platform/timeline-workspace.ts",import.meta.url),"utf8");
test("campaign workspace exposes a connected creative-performance import and history flow",()=>{
 assert.match(source,/id="core-postgres-creative-performance"/);
 assert.match(source,/data-core-campaign-creative-performance/);
 assert.match(source,/\/creative-performance/);
 assert.match(source,/Creative Performance Intelligence · Batch 465/);
 assert.match(source,/Imported and persisted/);
});
test("creative performance UI exposes evidence, warnings and limitations instead of claiming causal lift",()=>{
 assert.match(source,/Evidence, exclusions and source warnings/);
 assert.match(source,/Signals require adequate samples and comparable reporting periods/);
 assert.match(source,/No ad spend or provider generation was started/);
});

test("campaign workspace connects evidence-bound experiment drafting and owner approval",()=>{
 assert.match(source,/data-core-campaign-create-creative-experiments/);
 assert.match(source,/data-core-campaign-approve-creative-experiment/);
 assert.match(source,/creative-experiments/);
 assert.match(source,/Evidence-bound experiment briefs/);
 assert.match(source,/Approval does not authorize generation or advertising spend/);
});
test("campaign workspace labels superseded experiment evidence as stale",()=>{
 assert.match(source,/Stale evidence · redraft from latest report/);
});
test("performance imports refresh experiment history so stale approvals are not presented as current",()=>{
 assert.match(source,/Older experiment briefs were refreshed against the new evidence/);
});

test("campaign workspace renders persisted experiment outcomes with evidence-quality boundaries",()=>{
 assert.match(source,/creativeExperimentOutcomes:CoreCreativeExperimentOutcome\[\]/);
 assert.match(source,/Measured outcome ·/);
 assert.match(source,/observational_arm_comparison/);
 assert.match(source,/randomized allocation verified:/);
 assert.match(source,/audience exclusivity verified:/);
 assert.match(source,/statistical significance assessed:/);
 assert.match(source,/causal lift claimed:/);
});

test("renders project-scoped creative intelligence memory with expiry and source lineage", () => {
  assert.match(source, /Creative Intelligence Memory/);
  assert.match(source, /creativeMemory\.entries/);
  assert.match(source, /Source report/);
  assert.match(source, /expires after 180 days/);
  assert.match(source, /No current evidence-backed creative memories are eligible/);
});

test("campaign cards display the compiled strategy, measurement focus and evidence lineage",()=>{
 assert.match(source,/Creative strategy ·/);
 assert.match(source,/Measurement focus:/);
 assert.match(source,/Evidence-backed hypotheses/);
 assert.match(source,/Source /);
 assert.match(source,/Planning guidance only\. Human review required before production/);
});

test("campaign workspace exposes the persisted production storyboard compiler",()=>{
 assert.match(source,/data-core-campaign-production-blueprint/);
 assert.match(source,/Build storyboard/);
 assert.match(source,/productionBlueprint\.storyboard\.sceneCount/);
 assert.match(source,/productionBlueprint\.storyboard\.shotCount/);
 assert.match(source,/production storyboard compilation failed/i);
});

test("campaign workspace connects saved production blueprints to the editable timeline and provider dry-run",()=>{
 assert.match(source,/data-core-campaign-production-timeline/);
 assert.match(source,/Create timeline/);
 assert.match(source,/createCloudTimelineFromDocument/);
 assert.match(timelineWorkspaceSource,/if\(state\.timeline\)await persist\(\)/);
 assert.match(source,/cloudTimelineId/);
 assert.match(source,/Open timeline/);
 assert.match(source,/data-core-campaign-preflight/);
 assert.match(source,/I confirm prompt, reference and likeness rights are cleared/);
 assert.match(source,/apiRequest<Record<string,any>>\("\/api\/video-shot-preflight/);
 assert.match(source,/No generation submitted, credits reserved or publication performed/);
});
