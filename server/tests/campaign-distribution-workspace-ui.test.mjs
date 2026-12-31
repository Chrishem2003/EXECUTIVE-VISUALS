import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";

test("Campaign Factory exposes saved channel distribution planning",async()=>{
 const source=await readFile(new URL("../../src/platform/app.ts",import.meta.url),"utf8");
 assert.match(source,/data-core-campaign-distribution=/);
 assert.match(source,/data-core-campaign-distribution-load=/);
 assert.match(source,/data-distribution-channel="tiktok"/);
 assert.match(source,/data-distribution-channel="instagram_reels"/);
 assert.match(source,/\/distribution-plan/);
 assert.match(source,/expectedWorkspaceRevision:coreCampaignPanel\.revision,channels/);
 assert.match(source,/renderCoreCampaignDistributionPlan\(item\.id\)/);
});

test("distribution workspace keeps provider execution and publication separate",async()=>{
 const source=await readFile(new URL("../../src/platform/app.ts",import.meta.url),"utf8");
 const panel=source.slice(source.indexOf("function renderCoreCampaignDistributionPlan"),source.indexOf("function renderCoreCreativePerformanceImportForm"));
 assert.match(panel,/Provider calls:/);
 assert.match(panel,/credits reserved:/);
 assert.match(source,/Human review is still required; no provider or credit activity occurred/);
});
