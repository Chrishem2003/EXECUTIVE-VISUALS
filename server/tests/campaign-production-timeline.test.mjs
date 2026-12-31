import test from "node:test";
import assert from "node:assert/strict";
import {createCampaignProductionTimeline} from "../../src/core/campaign-production-timeline.ts";

const blueprint={
 schemaVersion:1,id:"blueprint-1",status:"draft_for_human_review",inputDigest:"b".repeat(64),
 source:{campaignId:"campaign-1",campaignTitle:"Launch film",generatedAt:"2027-01-01T12:00:00.000Z"},
 creativeIntent:{creativePromise:"Show a clear product transformation.",audienceContract:"Small business owners",visualGrammar:["Warm daylight"],soundIdentity:["Clear dialogue"],proofAndTrustChecks:["No unsupported claims"]},
 continuity:{brandName:"Northstar",brandVersion:3,brandVoice:"Clear",approvedPalette:["Ink #101820"],restrictions:["No unsupported claims"],lockAcrossScenes:["Product identity remains stable","Preserve camera screen direction","Keep approved brand palette"]},
 storyboard:{durationSeconds:30,sceneCount:6,shotCount:6,scenes:Array.from({length:6},(_,index)=>({
  id:"scene-"+String(index+1).padStart(2,"0"),sequence:index+1,title:"Scene "+(index+1),beat:["OPEN","ORIENT","ESCALATE","PROVE","PAY OFF","INVITE"][index],
  purpose:"Advance the campaign story beat.",durationSeconds:5,proofNote:"No proof supplied. Do not state unverified claims.",
  shots:[{id:"scene-"+String(index+1).padStart(2,"0")+"-shot-01",sequence:1,durationSeconds:5,prompt:"A deliberate cinematic scene advancing the product story.",camera:"Controlled push-in",framing:"Medium close-up",movement:"Slow motivated push-in",soundDirection:"Clear dialogue",negativePrompt:"No invented claims or text."}]
 }))
 },
 productionReadiness:{status:"ready_for_human_review",missingInputs:[]}
};

test("campaign blueprint converts into a valid frame-accurate editable timeline with scene markers and planned shots",()=>{
 const timeline=createCampaignProductionTimeline("project-1","timeline-1",blueprint);
 assert.equal(timeline.id,"timeline-1");
 assert.equal(timeline.projectId,"project-1");
 assert.equal(timeline.frameRate.numerator,24);
 assert.equal(timeline.width,1920);
 assert.equal(timeline.height,1080);
 assert.equal(timeline.tracks.length,3);
 assert.equal(timeline.markers.length,6);
 const plan=timeline.metadata.storyboardPlan;
 assert.equal(plan.sourceStoryboardId,"campaign-storyboard-timeline-1");
 assert.equal(plan.scenes.length,6);
 assert.equal(plan.scenes.flatMap(scene=>scene.shots).length,6);
 assert.ok(plan.scenes.flatMap(scene=>scene.shots).every(shot=>shot.assetId===null&&shot.status==="planned"));
 assert.equal(plan.totalFrames,720);
});

test("campaign timeline refuses incomplete critical brief fields and malformed shot counts",()=>{
 assert.throws(()=>createCampaignProductionTimeline("project-1","timeline-2",{...blueprint,productionReadiness:{status:"needs_brief_detail",missingInputs:["audience"]}}),/Complete the audience/);
 assert.throws(()=>createCampaignProductionTimeline("project-1","timeline-2",{...blueprint,storyboard:{...blueprint.storyboard,shotCount:5}}),/shot count/);
});

test("campaign timeline rejects unsupported durations and invalid storyboard lineage",()=>{
 assert.throws(()=>createCampaignProductionTimeline("project-1","timeline-3",{...blueprint,storyboard:{...blueprint.storyboard,durationSeconds:10}}),/supported storyboard/);
 assert.throws(()=>createCampaignProductionTimeline("project-1","timeline-4",{...blueprint,storyboard:{...blueprint.storyboard,scenes:[]}}),/supported storyboard/);
});
