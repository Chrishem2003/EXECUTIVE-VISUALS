import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
const api=readFileSync(new URL("../core-postgres-campaign-intelligence-api.mjs",import.meta.url),"utf8");
const app=readFileSync(new URL("../../src/platform/app.ts",import.meta.url),"utf8");
const preflight=readFileSync(new URL("../../src/core/campaign-shot-quality-preflight.ts",import.meta.url),"utf8");
test("campaign shot audit is persisted, scoped to the current blueprint and replay-safe",()=>{
 assert.match(api,/import \{auditCampaignShotQuality\}/);
 assert.match(api,/shotQualityAudits:Array\.isArray\(raw\.shotQualityAudits\)/);
 assert.match(api,/action==="shot-quality-audit"&&method==="GET"/);
 assert.match(api,/action==="shot-quality-audit"&&method==="POST"/);
 assert.match(api,/item\.blueprintDigest===blueprint\.inputDigest/);
 assert.match(api,/save\(\{\.\.\.state,shotQualityAudits:\[\.\.\.state\.shotQualityAudits,report\]\}\)/);
 assert.match(api,/CAMPAIGN_SHOT_QUALITY_AUDIT_INVALID/);
});
test("campaign card exposes a user-triggered shot audit and displays non-billable results",()=>{
 assert.match(app,/data-core-campaign-shot-quality/);
 assert.match(app,/Audit shot quality/);
 assert.match(app,/shotQualityAudit/);
 assert.match(app,/Metadata-only audit; no provider jobs, credits, rendering or publication/);
});

test("production quote preflight requires a current campaign shot-quality audit when a production blueprint exists",()=>{
 assert.match(api,/resolveCampaignShotQualityPreflight\(\{campaign,state\}\)/);
 assert.match(preflight,/CAMPAIGN_SHOT_QUALITY_AUDIT_REQUIRED/);
 assert.match(api,/shotQualityAudit:shotQuality\.ready/);
 assert.match(api,/blueprintDigest/);
});
