import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { openDatabase } from "../db.mjs";
import { saveCampaignDeliveryPack, listCampaignDeliveryPacks, getCampaignDeliveryPack } from "../campaign-delivery-persistence.mjs";

async function fixture(t){
 const directory=await mkdtemp(join(tmpdir(),"ev-campaign-packs-"));
 const db=openDatabase(join(directory,"test.sqlite"));
 db.prepare("INSERT INTO users(id,email) VALUES(?,?)").run("owner","owner@example.test");
 db.prepare("INSERT INTO users(id,email) VALUES(?,?)").run("editor","editor@example.test");
 db.prepare("INSERT INTO projects(id,owner_id,name) VALUES(?,?,?)").run("project-1","owner","Campaign project");
 t.after(async()=>{db.close();await rm(directory,{recursive:true,force:true});});
 return db;
}
const pack=(overrides={})=>({
 schemaVersion:1,packType:"executive_visuals_campaign_delivery",createdAt:"2026-12-04T10:00:00.000Z",
 status:"planning_only_requires_human_review",
 campaign:{product:"Solar workshop service",promise:"Clearer maintenance decisions",audience:"Small businesses",...overrides.campaign},
 brand:{name:"Northstar",voice:"Direct and helpful",...overrides.brand},
 claimReview:[{claim:"Clearer maintenance decisions",status:"requires_substantiation",note:"Evidence must be independently reviewed."}],
 complianceChecks:["Verify product claims","Confirm media rights"],
 outputs:[{template:{name:"Vertical short",channel:"TikTok",aspectRatio:"9:16",width:1080,height:1920},targetDurationSeconds:30,
 hooks:[{label:"Problem",copy:"A real question"},{label:"Proof",copy:"Show evidence"},{label:"Promise",copy:"Clear promise"}],captionDraft:"A clear draft caption",
 scriptBeats:[{beat:"Hook",seconds:5,direction:"Open with the problem"}],productionNotes:["Keep captions in safe area"]}],
 ...overrides
});

test("campaign delivery packs append immutable, project-scoped revisions with content hashes",async t=>{
 const db=await fixture(t);
 const first=saveCampaignDeliveryPack(db,{projectId:"project-1",createdBy:"owner",pack:pack()});
 const second=saveCampaignDeliveryPack(db,{projectId:"project-1",createdBy:"editor",pack:pack({campaign:{product:"Solar workshop service",promise:"A more useful maintenance plan",audience:"Small businesses"}})});
 assert.equal(first.revision,1);assert.equal(second.revision,2);
 assert.match(first.inputHash,/^[a-f0-9]{64}$/);assert.match(first.contentHash,/^[a-f0-9]{64}$/);
 assert.notEqual(first.contentHash,second.contentHash);
 assert.equal(getCampaignDeliveryPack(db,{projectId:"project-1",packId:first.id}).pack.campaign.promise,"Clearer maintenance decisions");
 assert.deepEqual(listCampaignDeliveryPacks(db,{projectId:"project-1"}).map(x=>x.revision),[2,1]);
});
test("campaign pack rows cannot be rewritten or deleted",async t=>{
 const db=await fixture(t),saved=saveCampaignDeliveryPack(db,{projectId:"project-1",createdBy:"owner",pack:pack()});
 assert.throws(()=>db.prepare("UPDATE campaign_delivery_packs SET content_json='{}' WHERE id=?").run(saved.id),/CAMPAIGN_DELIVERY_PACKS_IMMUTABLE/);
 assert.throws(()=>db.prepare("DELETE FROM campaign_delivery_packs WHERE id=?").run(saved.id),/CAMPAIGN_DELIVERY_PACKS_IMMUTABLE/);
});
test("campaign pack reads are scoped to the requested project",async t=>{
 const db=await fixture(t),saved=saveCampaignDeliveryPack(db,{projectId:"project-1",createdBy:"owner",pack:pack()});
 assert.equal(getCampaignDeliveryPack(db,{projectId:"another-project",packId:saved.id}),null);
});
test("campaign pack writes reject invalid, incomplete, or oversized packs",async t=>{
 const db=await fixture(t);
 assert.throws(()=>saveCampaignDeliveryPack(db,{projectId:"project-1",createdBy:"owner",pack:{...pack(),status:"approved"}}),error=>error.code==="CAMPAIGN_PACK_INVALID");
 assert.throws(()=>saveCampaignDeliveryPack(db,{projectId:"project-1",createdBy:"owner",pack:pack({outputs:[]})}),error=>error.code==="CAMPAIGN_PACK_INVALID");
 assert.throws(()=>saveCampaignDeliveryPack(db,{projectId:"project-1",createdBy:"owner",pack:pack({campaign:{product:"",promise:"x"}})}),error=>error.code==="CAMPAIGN_PACK_INVALID");
 assert.throws(()=>saveCampaignDeliveryPack(db,{projectId:"missing",createdBy:"owner",pack:pack()}),error=>error.code==="PROJECT_NOT_FOUND");
 assert.throws(()=>saveCampaignDeliveryPack(db,{projectId:"project-1",createdBy:"owner",pack:pack({researchSource:{url:"javascript:alert(1)",title:"Unsafe",excerpt:""}})}),error=>error.code==="CAMPAIGN_PACK_INVALID");
 const malformed=pack();malformed.outputs[0].hooks[0]=null;
 assert.throws(()=>saveCampaignDeliveryPack(db,{projectId:"project-1",createdBy:"owner",pack:malformed}),error=>error.code==="CAMPAIGN_PACK_INVALID");
});
test("campaign pack revision sequence is isolated per project",async t=>{
 const db=await fixture(t);
 db.prepare("INSERT INTO projects(id,owner_id,name) VALUES(?,?,?)").run("project-2","owner","Second project");
 const one=saveCampaignDeliveryPack(db,{projectId:"project-1",createdBy:"owner",pack:pack()});
 const two=saveCampaignDeliveryPack(db,{projectId:"project-2",createdBy:"owner",pack:pack()});
 assert.equal(one.revision,1);assert.equal(two.revision,1);
});


const performanceSnapshot = (overrides={}) => ({
 schemaVersion:1,
 capturedAt:"2026-12-05T12:00:00.000Z",
 report:{
  source:"csv",importedAt:"2026-12-05T11:00:00.000Z",periodStart:"2026-12-01",periodEnd:"2026-12-04",
  totals:{rows:2,impressions:12000,clicks:240,spend:120,conversions:12,revenue:360,currency:"USD",
   clickThroughRatePercent:2,costPerClick:0.5,costPerThousandImpressions:10,costPerAcquisition:10,
   returnOnAdSpend:3,revenueAfterMediaSpend:240,conversionRatePercent:5},
  campaigns:[{campaignId:"cmp-1",campaignName:"Launch creative",rows:2,impressions:12000,clicks:240,spend:120,
   conversions:12,revenue:360,clickThroughRatePercent:2,costPerClick:0.5,costPerAcquisition:10,returnOnAdSpend:3}],
  warnings:["Platform-reported attribution; verify the reporting window.","ROAS is not contribution profit."]
 },
 experimentThresholds:{targetClickThroughRatePercent:1,targetReturnOnAdSpend:2,minimumImpressions:1000,minimumClicks:30},
 ...overrides
});

test("campaign performance snapshots are saved inside immutable project revisions",async t=>{
 const db=await fixture(t);
 const first=saveCampaignDeliveryPack(db,{projectId:"project-1",createdBy:"owner",pack:{...pack(),performanceSnapshot:performanceSnapshot()}});
 assert.equal(first.pack.performanceSnapshot.report.totals.returnOnAdSpend,3);
 assert.equal(first.pack.performanceSnapshot.experimentThresholds.minimumClicks,30);
 assert.match(first.contentHash,/^[a-f0-9]{64}$/);
 const second=saveCampaignDeliveryPack(db,{projectId:"project-1",createdBy:"editor",pack:{...pack(),performanceSnapshot:performanceSnapshot({capturedAt:"2026-12-05T13:00:00.000Z"})}});
 assert.equal(second.revision,2);
 assert.equal(getCampaignDeliveryPack(db,{projectId:"project-1",packId:first.id}).pack.performanceSnapshot.capturedAt,"2026-12-05T12:00:00.000Z");
 assert.deepEqual(listCampaignDeliveryPacks(db,{projectId:"project-1"}).map(item=>item.revision),[2,1]);
});

test("campaign performance snapshots reject forged, incomplete and oversized report data",async t=>{
 const db=await fixture(t);
 const malformed=performanceSnapshot();
 malformed.report.totals.spend=-1;
 assert.throws(()=>saveCampaignDeliveryPack(db,{projectId:"project-1",createdBy:"owner",pack:{...pack(),performanceSnapshot:malformed}}),error=>error.code==="CAMPAIGN_PACK_INVALID");
 const invalidThresholds=performanceSnapshot({experimentThresholds:{targetClickThroughRatePercent:0,targetReturnOnAdSpend:2,minimumImpressions:1,minimumClicks:1}});
 assert.throws(()=>saveCampaignDeliveryPack(db,{projectId:"project-1",createdBy:"owner",pack:{...pack(),performanceSnapshot:invalidThresholds}}),error=>error.code==="CAMPAIGN_PACK_INVALID");
 const rawCsv=performanceSnapshot();rawCsv.report.rawCsv="Campaign,Spend\\nSensitive raw export,100";
 assert.throws(()=>saveCampaignDeliveryPack(db,{projectId:"project-1",createdBy:"owner",pack:{...pack(),performanceSnapshot:rawCsv}}),error=>error.code==="CAMPAIGN_PACK_INVALID");
 const tooLarge=performanceSnapshot();
 tooLarge.report.campaigns=Array.from({length:10000},(_,i)=>({campaignId:"c"+i,campaignName:"Campaign "+i,rows:1,impressions:1,clicks:1,spend:1,conversions:1,revenue:1,clickThroughRatePercent:100,costPerClick:1,costPerAcquisition:1,returnOnAdSpend:1}));
 assert.throws(()=>saveCampaignDeliveryPack(db,{projectId:"project-1",createdBy:"owner",pack:{...pack(),performanceSnapshot:tooLarge}}),error=>error.code==="CAMPAIGN_PACK_TOO_LARGE"||error.code==="CAMPAIGN_PACK_INVALID");
});

test("campaign performance snapshots reject inverted reporting periods",async t=>{
 const db=await fixture(t);
 const malformed=performanceSnapshot();
 malformed.report.periodStart="2026-12-05";
 malformed.report.periodEnd="2026-12-04";
 assert.throws(()=>saveCampaignDeliveryPack(db,{projectId:"project-1",createdBy:"owner",pack:{...pack(),performanceSnapshot:malformed}}),
  error=>error.code==="CAMPAIGN_PACK_INVALID");
});
