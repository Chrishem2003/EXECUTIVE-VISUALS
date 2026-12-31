import test from "node:test";
import assert from "node:assert/strict";
import {createCorePostgresCampaignIntelligenceApi} from "../core-postgres-campaign-intelligence-api.mjs";
import {WorkspaceRevisionConflictError} from "../core-postgres-project-repository.mjs";

const owner="owner-1",project="project-1",base="/api/core-postgres/projects/"+project+"/campaigns";
const dna={versions:[{id:"brand-v1",version:1,status:"approved",digest:"a".repeat(64),profile:{brandName:"Northstar",voice:{tone:"clear"},colors:[{hex:"#101820"}],assetReferences:[{assetId:"asset-1"}],typography:[{name:"Sans"}],messaging:["clear"],restrictions:["No false claims"]}}],activeVersion:1};
let id=0;
function harness({role="owner",actor=owner,revision=4,exists=true,document={creativeDNA:dna}}={}){
 let doc=structuredClone(document),rev=revision,saves=0;
 const repository={
  async getProject(userId,projectId){assert.equal(userId,actor);assert.equal(projectId,project);return exists?{id:project}:null;},
  async getProjectAccessRole(userId,projectId){assert.equal(userId,actor);assert.equal(projectId,project);return role;},
  async readWorkspaceDocument(userId,projectId){assert.equal(userId,actor);assert.equal(projectId,project);return{projectId,revision:rev,document:structuredClone(doc)};},
  async saveWorkspaceDocument(userId,projectId,next,expected){if(expected!==rev)throw new WorkspaceRevisionConflictError(expected,rev);doc=structuredClone(next);rev++;saves++;return{projectId,revision:rev,document:structuredClone(doc)};}
 };
 return{api:createCorePostgresCampaignIntelligenceApi({repository,idFactory:()=>"creative-"+(++id),clock:()=>new Date("2026-12-31T10:00:00.000Z")}),get doc(){return doc;},get revision(){return rev;},get saves(){return saves;}};
}
const req=(method,path,body,actor=owner)=>({method,path,user:{id:actor},readJson:async()=>body});
async function campaignFor(h){
 const created=await h.api.handle(req("POST",base,{expectedWorkspaceRevision:4,title:"Holiday launch",objective:"sales",brandVersion:1,audience:"SMBs",productOrService:"Video production",offer:"Launch",primaryCta:"Start"}));
 assert.equal(created.status,201);
 return{campaign:created.body.campaign,revision:created.body.workspaceRevision};
}
function creativeCsv(start,end,{impressions=10000,reach=5000,clicks=300,spend=100,conversions=20,revenue=600,views=4000,quarter=2000,complete=800}={}){
 return [
  "Ad ID,Ad Name,Date Start,Date Stop,Impressions,Reach,Link Clicks,Amount Spent,Website Purchases,Purchase Conversion Value,3-second video plays,Video plays at 25%,Video plays at 100%,Currency",
  `ad-1,Launch hook,${start},${end},${impressions},${reach},${clicks},${spend},${conversions},${revenue},${views},${quarter},${complete},USD`
 ].join("\n");
}
test("persists a project-authorized creative report and exposes it through the campaign read endpoint",async()=>{
 const h=harness(),{campaign,revision}=await campaignFor(h);
 const path=base+"/"+campaign.id+"/creative-performance";
 const imported=await h.api.handle(req("POST",path,{expectedWorkspaceRevision:revision,sourceName:"Meta export",csv:creativeCsv("2026-11-08","2026-11-14")}));
 assert.equal(imported.status,201);
 assert.equal(imported.body.report.campaignId,campaign.id);
 assert.equal(imported.body.report.snapshot.creatives[0].creativeId,"ad-1");
 assert.equal(imported.body.report.analysis.status,"ready");
 assert.equal(imported.body.providerCalls,0);
 assert.equal(imported.body.creditsCharged,0);
 assert.equal(imported.body.budgetChanges,0);
 assert.equal(h.saves,2);
 const read=await h.api.handle(req("GET",path));
 assert.equal(read.status,200);
 assert.equal(read.body.reports.length,1);
 assert.equal(read.body.latestAnalysis.currentRevision,1);
 assert.equal(read.body.reports[0].sourceName,"Meta export");
});
test("compares non-overlapping same-currency reports and flags fatigue and video drop-off with evidence",async()=>{
 const h=harness(),{campaign,revision}=await campaignFor(h),path=base+"/"+campaign.id+"/creative-performance";
 const previous=await h.api.handle(req("POST",path,{expectedWorkspaceRevision:revision,csv:creativeCsv("2026-11-01","2026-11-07",{impressions:10000,reach:6000,clicks:300,spend:100,conversions:10,revenue:300,views:4000,quarter:2000,complete:1000})}));
 const current=await h.api.handle(req("POST",path,{expectedWorkspaceRevision:previous.body.workspaceRevision,csv:creativeCsv("2026-11-08","2026-11-14",{impressions:12000,reach:3000,clicks:120,spend:120,conversions:5,revenue:240,views:1200,quarter:300,complete:80})}));
 assert.equal(current.status,201);
 assert.equal(current.body.report.analysis.status,"ready");
 const signals=current.body.report.analysis.insights.find(item=>item.creativeId==="ad-1")?.signals||[];
 assert.ok(signals.includes("creative_fatigue"));
 assert.ok(signals.includes("hook_drop_off"));
 assert.ok(signals.includes("mid_video_drop_off"));
 assert.ok(signals.includes("low_completion"));
 assert.equal(current.body.report.analysis.previousRevision,1);
});
test("is idempotent for identical CSV and does not append a duplicate workspace snapshot",async()=>{
 const h=harness(),{campaign,revision}=await campaignFor(h),path=base+"/"+campaign.id+"/creative-performance";
 const csv=creativeCsv("2026-11-08","2026-11-14");
 const first=await h.api.handle(req("POST",path,{expectedWorkspaceRevision:revision,csv}));
 const second=await h.api.handle(req("POST",path,{expectedWorkspaceRevision:first.body.workspaceRevision,csv}));
 assert.equal(first.status,201);
 assert.equal(second.status,200);
 assert.equal(second.body.unchanged,true);
 assert.equal(h.saves,2);
 assert.equal(h.doc.campaignIntelligence.creativePerformanceReports.length,1);
});
test("rejects missing creative identifiers, missing CSV and invalid metric rows without writes",async()=>{
 const h=harness(),{campaign,revision}=await campaignFor(h),path=base+"/"+campaign.id+"/creative-performance";
 const missing=await h.api.handle(req("POST",path,{expectedWorkspaceRevision:revision}));
 assert.equal(missing.status,400);
 assert.equal(missing.body.error.code,"CREATIVE_PERFORMANCE_CSV_REQUIRED");
 const noCreative=await h.api.handle(req("POST",path,{expectedWorkspaceRevision:revision,csv:"Impressions,Clicks,Spend,Conversions\n100,10,20,2"}));
 assert.equal(noCreative.status,400);
 assert.equal(noCreative.body.error.code,"CREATIVE_PERFORMANCE_IDENTIFIERS_REQUIRED");
 const invalid=await h.api.handle(req("POST",path,{expectedWorkspaceRevision:revision,csv:"Ad ID,Impressions,Clicks,Spend,Conversions\nad-1,100,-2,20,2"}));
 assert.equal(invalid.status,400);
 assert.equal(h.saves,1);
});
test("enforces editor permissions, project isolation and workspace revision compare-and-swap",async()=>{
 const ownerHarness=harness(),ownerCampaign=await campaignFor(ownerHarness);
 const viewer=harness({role:"viewer",document:ownerHarness.doc,revision:ownerHarness.revision});
 const viewerPath=base+"/"+ownerCampaign.campaign.id+"/creative-performance";
 const denied=await viewer.api.handle(req("POST",viewerPath,{expectedWorkspaceRevision:ownerHarness.revision,csv:creativeCsv("2026-11-08","2026-11-14")}));
 assert.equal(denied.status,403);
 const h=harness(),{campaign,revision}=await campaignFor(h),path=base+"/"+campaign.id+"/creative-performance";
 const stale=await h.api.handle(req("POST",path,{expectedWorkspaceRevision:revision-1,csv:creativeCsv("2026-11-08","2026-11-14")}));
 assert.equal(stale.status,409);
 assert.equal(stale.body.error.code,"WORKSPACE_REVISION_CONFLICT");
 const missing=await h.api.handle(req("POST",base+"/unknown-campaign/creative-performance",{expectedWorkspaceRevision:revision,csv:creativeCsv("2026-11-08","2026-11-14")}));
 assert.equal(missing.status,404);
 assert.equal(h.saves,1);
});
test("keeps imported snapshots isolated per campaign and reports unavailable comparisons across currencies",async()=>{
 const h=harness(),first=await campaignFor(h);
 const secondCreated=await h.api.handle(req("POST",base,{expectedWorkspaceRevision:first.revision,title:"Second campaign",objective:"sales",brandVersion:1}));
 assert.equal(secondCreated.status,201);
 const pathA=base+"/"+first.campaign.id+"/creative-performance",pathB=base+"/"+secondCreated.body.campaign.id+"/creative-performance";
 const a=await h.api.handle(req("POST",pathA,{expectedWorkspaceRevision:secondCreated.body.workspaceRevision,csv:creativeCsv("2026-11-01","2026-11-07")}));
 const b=await h.api.handle(req("POST",pathA,{expectedWorkspaceRevision:a.body.workspaceRevision,csv:creativeCsv("2026-11-08","2026-11-14").replaceAll(",USD",",UGX")}));
 const readA=await h.api.handle(req("GET",pathA)),readB=await h.api.handle(req("GET",pathB));
 assert.equal(b.body.report.analysis.status,"currency_mismatch");
 assert.equal(readA.body.reports.length,2);
 assert.equal(readB.body.reports.length,0);
});
