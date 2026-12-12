import test from "node:test";
import assert from "node:assert/strict";
import {assessCampaignBrandGuardrails,normalizeCampaignBrandKit,readCampaignBrandKit,saveCampaignBrandKit} from "../../src/core/campaign-brand-guardrails.ts";
const input={brandName:"Northstar",primaryColor:"#123ABC",accentColor:"#F0A020",typography:"Inter; bold headlines",voice:"Confident, helpful, never exaggerated",logoAssetId:"asset-logo",requiredDisclosures:["Terms apply"],prohibitedClaims:["Guaranteed results"],approvedClaims:[{claim:"Made with recycled materials",evidence:"Supplier certification dated 2026-10-02"}]};
test("normalizes a bounded brand kit and canonicalizes colors",()=>{
 const kit=normalizeCampaignBrandKit(input,"2026-12-04T10:00:00.000Z");
 assert.equal(kit.primaryColor,"#123abc");assert.equal(kit.brandName,"Northstar");assert.equal(kit.approvedClaims.length,1);
});
test("rejects missing brand identity and malformed colors",()=>{
 assert.throws(()=>normalizeCampaignBrandKit({...input,brandName:""}),/brand name/);
 assert.throws(()=>normalizeCampaignBrandKit({...input,primaryColor:"red"}),/hexadecimal/);
});
test("requires evidence notes for every approved advertising claim",()=>{
 assert.throws(()=>normalizeCampaignBrandKit({...input,approvedClaims:[{claim:"Best in the world",evidence:""}]}),/supporting evidence/);
 assert.throws(()=>normalizeCampaignBrandKit({...input,approvedClaims:[{claim:"Same",evidence:"Proof"},{claim:"same",evidence:"Proof"}]}),/unique/);
});
test("persists brand kit and invalidates prior review approval",()=>{
 const metadata=saveCampaignBrandKit({campaign:"Winter"},input,"2026-12-04T10:00:00.000Z");
 assert.equal(metadata.campaign,"Winter");assert.equal(metadata.campaignBrandReview.status,"needs_review");
 assert.equal(readCampaignBrandKit(metadata).brandName,"Northstar");
});
test("reports human review obligations without claiming automatic compliance",()=>{
 const report=assessCampaignBrandGuardrails({campaignBrandKit:normalizeCampaignBrandKit(input,"2026-12-04T10:00:00.000Z")});
 assert.equal(report.configured,true);assert.equal(report.approvedClaimCount,1);assert.equal(report.disclosureCount,1);
 assert.equal(report.findings.some(item=>item.code==="brand_disclosures_require_review"),true);
});
test("returns an explicit unconfigured state",()=>{
 const report=assessCampaignBrandGuardrails({});
 assert.equal(report.configured,false);assert.equal(report.readyForHumanReview,false);
});
