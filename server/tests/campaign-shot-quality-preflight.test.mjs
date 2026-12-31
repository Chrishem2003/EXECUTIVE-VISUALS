import test from "node:test";
import assert from "node:assert/strict";
import {resolveCampaignShotQualityPreflight} from "../../src/core/campaign-shot-quality-preflight.ts";
const campaign={id:"campaign-1",productionBlueprint:{id:"blueprint-1",inputDigest:"a".repeat(64)}};
const report={id:"audit-1",campaignId:"campaign-1",blueprintId:"blueprint-1",blueprintDigest:"a".repeat(64),status:"ready_for_human_approval",averageScore:92,blockerCount:0,warningCount:2};
test("legacy campaigns without a production blueprint retain existing quote behavior",()=>{
 const result=resolveCampaignShotQualityPreflight({campaign:{id:"legacy"},state:{shotQualityAudits:[]}});
 assert.equal(result.ready,true);assert.equal(result.status,"not_applicable");
});
test("a blueprint requires an audit bound to its exact campaign, blueprint and input digest",()=>{
 for(const state of [{shotQualityAudits:[]},{shotQualityAudits:[{...report,campaignId:"other"}]},{shotQualityAudits:[{...report,blueprintId:"old"}]},{shotQualityAudits:[{...report,blueprintDigest:"b".repeat(64)}]}]){
  const result=resolveCampaignShotQualityPreflight({campaign,state});assert.equal(result.ready,false);assert.equal(result.status,"missing");assert.equal(result.blocker.code,"CAMPAIGN_SHOT_QUALITY_AUDIT_REQUIRED");
 }
});
test("blocking findings stop quote preflight even when the score is high",()=>{
 const result=resolveCampaignShotQualityPreflight({campaign,state:{shotQualityAudits:[{...report,status:"blocked",blockerCount:1}]}});
 assert.equal(result.ready,false);assert.equal(result.status,"blocked");assert.equal(result.blocker.code,"CAMPAIGN_SHOT_QUALITY_AUDIT_BLOCKED");
});
test("warning-only and human-review reports remain eligible for the separate approval gates",()=>{
 const result=resolveCampaignShotQualityPreflight({campaign,state:{shotQualityAudits:[report]}});
 assert.equal(result.ready,true);assert.equal(result.status,"ready_for_human_approval");assert.equal(result.warningCount,2);assert.equal(result.score,92);
});
test("an unsupported audit status fails closed",()=>{
 const result=resolveCampaignShotQualityPreflight({campaign,state:{shotQualityAudits:[{...report,status:"published"}]}});
 assert.equal(result.ready,false);assert.equal(result.status,"invalid");
});
test("malformed blueprint identity fails closed",()=>{
 const result=resolveCampaignShotQualityPreflight({campaign:{id:"campaign-1",productionBlueprint:{id:"",inputDigest:"bad"}},state:{shotQualityAudits:[report]}});
 assert.equal(result.ready,false);assert.equal(result.status,"invalid");
});
