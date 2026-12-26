import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";

const app=readFileSync(new URL("../../src/platform/app.ts",import.meta.url),"utf8");

test("Campaign Factory exposes read-only evidence-ranked variant analysis",()=>{
 assert.match(app,/data-core-campaign-ranking/);
 assert.match(app,/loadCoreCampaignRankings/);
 assert.match(app,/\/campaigns\/\"\+encodeURIComponent\(campaignId\)\+\"\/ranking/);
 assert.match(app,/Observed variant rankings/);
 assert.match(app,/These observations do not prove causal lift/);
 assert.match(app,/Not ranked/);
 assert.match(app,/>Sample</);
});


test("Campaign Factory exposes evidence-guided next-test hypotheses with human approval boundaries",()=>{
 assert.match(app,/loadCoreCampaignNextTests/);
 assert.match(app,/renderCoreCampaignNextTests/);
 assert.match(app,/data-core-campaign-next-tests/);
 assert.match(app,/Evidence-guided next tests/);
 assert.match(app,/Human review required/);
 assert.match(app,/no experiment created/);
});
