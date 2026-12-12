import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const source=await readFile(new URL("../../src/platform/timeline-workspace.ts",import.meta.url),"utf8");

test("timeline editor exposes a product page intelligence panel beside campaign planning",()=>{
 assert.ok(source.includes("function renderCampaignProductSourcePanel()"));
 assert.ok(source.includes('id="tl-campaign-product-source"'));
 assert.ok(source.includes("renderCampaignProductSourcePanel()+renderCampaignVariantPlannerPanel()"));
 assert.ok(source.includes("productSource?.name"));
});
test("product source import uses the authenticated project preview API and persists with undo and revision history",()=>{
 assert.ok(source.includes('"/api/projects/"+encodeURIComponent(projectId)+"/campaign-product/preview"'));
 assert.ok(source.includes("importCampaignProductSourceFromForm"));
 assert.ok(source.includes('if(form.id==="tl-campaign-product-source")'));
 assert.ok(source.includes("recordUndo()"));
 assert.ok(source.includes('commitUndo("Import campaign product source facts")'));
 assert.ok(source.includes("await persist()"));
});
test("imported product facts remain unapproved and external images are references only",()=>{
 assert.ok(source.includes("The source remains unverified for advertising claims"));
 assert.ok(source.includes("No images were downloaded"));
 assert.ok(source.includes("Verify product facts, claims, image rights and current pricing"));
});
