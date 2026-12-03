import test from "node:test";
import assert from "node:assert/strict";
import {compileCampaignVariantPlan,readCampaignVariantPlan,saveCampaignVariantPlan} from "./campaign-variant-planner.ts";
const brief={campaignName:"Summer launch",product:"Northstar Bottle",audience:"commuters who want reusable drinkware",objective:"consideration",keyBenefit:"keep drinks at the preferred temperature",offer:"Launch offer available this week",callToAction:"Explore the collection",approvedClaim:"Keeps drinks cold for 12 hours",evidenceNote:"Independent product test report, revision 3",channels:["instagram_reels","tiktok","instagram_feed"]};
test("compiles distinct channel drafts with platform formats and a shared factual brief",()=>{
 const plan=compileCampaignVariantPlan(brief,{createdAt:"2026-12-04T10:00:00.000Z"});
 assert.equal(plan.variants.length,3);assert.equal(plan.variants[0].formatId,"vertical_9_16");assert.equal(plan.variants[2].formatId,"portrait_4_5");
 assert.equal(plan.status,"needs_human_review");assert.equal(plan.variants.every(v=>v.humanReviewRequired&&v.status==="draft"),true);
 assert.match(plan.variants[0].primaryCopy,/Northstar Bottle/);assert.equal(plan.variants[0].evidenceNote,brief.evidenceNote);assert.match(plan.variants[0].primaryCopy,/Keeps drinks cold for 12 hours/);
});
test("requires core brief details, channel selection and evidence for claims",()=>{
 assert.throws(()=>compileCampaignVariantPlan({...brief,product:""}),/product/);
 assert.throws(()=>compileCampaignVariantPlan({...brief,channels:[]}),/between one and five/);
 assert.throws(()=>compileCampaignVariantPlan({...brief,approvedClaim:"Guaranteed results",evidenceNote:""}),/supporting evidence/);
 assert.throws(()=>compileCampaignVariantPlan({...brief,channels:["tiktok","tiktok"]}),/unique/);
});
test("persists plans and resets review status after each update",()=>{
 const plan=compileCampaignVariantPlan(brief,{createdAt:"2026-12-04T10:00:00.000Z"});
 const withBrandRules=compileCampaignVariantPlan(brief,{createdAt:"2026-12-04T10:00:00.000Z",requiredDisclosures:["Terms apply"],prohibitedClaims:["Guaranteed results"]});
 const metadata=saveCampaignVariantPlan({projectId:"project-a"},withBrandRules);
 assert.equal(metadata.campaignVariantReview.status,"needs_review");
 assert.equal(readCampaignVariantPlan(metadata).variants.length,3);assert.deepEqual(readCampaignVariantPlan(metadata).variants[0].requiredDisclosures,["Terms apply"]);assert.deepEqual(readCampaignVariantPlan(metadata).variants[0].prohibitedClaimsToCheck,["Guaranteed results"]);
});
test("rejects duplicate and invalid variant IDs",()=>{
 assert.throws(()=>compileCampaignVariantPlan({...brief,channels:["tiktok","instagram_reels"]},{idFactory:()=>"same"}),/unique/);
});
