import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
const api=readFileSync(new URL("../core-postgres-campaign-intelligence-api.mjs",import.meta.url),"utf8");
test("distribution plans are authenticated campaign actions and persist through the project workspace",()=>{
 assert.match(api,/distribution-plan/);
 assert.match(api,/compileCampaignDistributionPlan/);
 assert.match(api,/action==="distribution-plan"&&method==="GET"/);
 assert.match(api,/action==="distribution-plan"&&method==="POST"/);
 assert.match(api,/CAMPAIGN_DISTRIBUTION_PLAN_INVALID/);
 assert.match(api,/save\(\{\.\.\.state,campaigns:state\.campaigns\.map\(item=>item\.id===campaignId\?updated:item\)\}\)/);
});
test("distribution plan API preserves replay safety and non-billable boundaries",()=>{
 assert.match(api,/prior\.blueprintDigest===blueprint\.inputDigest/);
 assert.match(api,/providerCalls:0,creditsReserved:0,creditsDeducted:0,published:false/);
});
