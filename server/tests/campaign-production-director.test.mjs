import test from "node:test";
import assert from "node:assert/strict";
import { compileCampaignProductionBlueprint } from "../../src/core/campaign-production-director.ts";

const campaign={id:"campaign-1",title:"Launch film",objective:"sales",audience:"Small business owners",productOrService:"Executive video production",offer:"Launch package",primaryCta:"Get started",brandVersion:3,brandDigest:"a".repeat(64),
 creativeStrategy:{creativeDirection:["Lead with the audience problem.","Show a real product workflow."],measurement:{primaryFocus:"purchases_or_purchase_value"}}};
const brandProfile={brandName:"Northstar",voice:{tone:"confident and clear"},colors:[{name:"Ink",hex:"#101820"},{name:"Copper",hex:"#B56A3A"}],messaging:["Clear outcomes","Craft and trust"],restrictions:["No unsupported performance guarantees"]};

test("compiles campaign intelligence into a timed multi-scene production blueprint",()=>{
 const result=compileCampaignProductionBlueprint({campaign,brandProfile,generatedAt:"2027-01-01T12:00:00.000Z",blueprintId:"blueprint-1"});
 assert.equal(result.status,"draft_for_human_review");
 assert.equal(result.source.campaignId,campaign.id);
 assert.equal(result.source.brandVersion,3);
 assert.equal(result.storyboard.durationSeconds,30);
 assert.equal(result.storyboard.sceneCount,6);
 assert.ok(result.storyboard.shotCount>=6);
 assert.equal(result.storyboard.shots.length,result.storyboard.shotCount);
 assert.equal(result.continuity.brandName,"Northstar");
 assert.deepEqual(result.continuity.approvedPalette,["Ink #101820","Copper #B56A3A"]);
 assert.equal(result.productionReadiness.generationAuthorized,false);
 assert.equal(result.productionReadiness.providerSubmitted,false);
 assert.equal(result.productionReadiness.creditsReserved,0);
 assert.equal(result.productionReadiness.published,false);
});

test("incomplete campaign briefs remain review-gated and do not invent proof",()=>{
 const result=compileCampaignProductionBlueprint({campaign:{...campaign,audience:"",offer:"",primaryCta:""},brandProfile,generatedAt:"2027-01-01T12:00:00.000Z",blueprintId:"blueprint-2"});
 assert.equal(result.productionReadiness.status,"needs_brief_detail");
 assert.ok(result.productionReadiness.missingInputs.includes("audience"));
 assert.ok(result.productionReadiness.missingInputs.includes("offer"));
 assert.ok(result.storyboard.scenes.find(scene=>scene.beat==="PROVE").proofNote.includes("No proof supplied"));
 assert.equal(result.creativeIntent.planningOnly,true);
});

test("rejects missing campaign, unpinned brand profile and invalid identifiers",()=>{
 assert.throws(()=>compileCampaignProductionBlueprint({campaign:{},brandProfile,blueprintId:"x"}),/persisted campaign/);
 assert.throws(()=>compileCampaignProductionBlueprint({campaign,brandProfile:{},blueprintId:"x"}),/pinned approved brand profile/);
 assert.throws(()=>compileCampaignProductionBlueprint({campaign,brandProfile,blueprintId:""}),/identifier/);
});
