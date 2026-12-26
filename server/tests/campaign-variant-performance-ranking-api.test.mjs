import test from "node:test";
import assert from "node:assert/strict";
import {createCorePostgresCampaignIntelligenceApi} from "../core-postgres-campaign-intelligence-api.mjs";

const owner="owner-1",project="project-1",base="/api/core-postgres/projects/"+project+"/campaigns";
const profile={brandName:"Northstar",voice:{tone:"clear"},assetReferences:[]};
const document={creativeDNA:{versions:[{id:"brand-v1",version:1,status:"approved",digest:"a".repeat(64),profile}]}};
function harness({role="owner",actor=owner}={}){
 let doc=structuredClone(document),revision=4;
 const repository={
  async getProject(){return{id:project};},
  async getProjectAccessRole(){return role;},
  async readWorkspaceDocument(){return{projectId:project,revision,document:structuredClone(doc)};},
  async saveWorkspaceDocument(userId,projectId,next,expected){assert.equal(expected,revision);doc=structuredClone(next);revision++;return{projectId,revision,document:structuredClone(doc)};}
 };
 const api=createCorePostgresCampaignIntelligenceApi({repository,idFactory:(()=>{let n=0;return()=>"id-"+(++n)})(),clock:()=>new Date("2026-12-26T12:00:00.000Z")});
 return{api,get revision(){return revision;},get doc(){return doc;}};
}
const req=(method,path,body,actor=owner)=>({method,path,user:{id:actor},readJson:async()=>body});

test("ranking endpoint exposes comparable campaign variants from the persisted tenant report",async()=>{
 const h=harness();
 const created=await h.api.handle(req("POST",base,{expectedWorkspaceRevision:h.revision,title:"Holiday launch",objective:"sales",brandVersion:1}));
 assert.equal(created.status,201);
 const campaignId=created.body.campaign.id;
 const matrix=await h.api.handle(req("POST",base+"/"+campaignId+"/variants",{expectedWorkspaceRevision:created.body.workspaceRevision,axes:{hooks:["Fast setup","Save time"]}}));
 assert.equal(matrix.status,201);
 const [a,b]=matrix.body.variants;
 const csv=[
  "platform,campaign_id,variant_id,report_start,report_end,attribution_window_days,impressions,clicks,spend_usd,conversions,revenue_usd",
  `meta,${campaignId},${a.id},2026-11-01,2026-11-07,7,12000,600,100,40,400`,
  `meta,${campaignId},${b.id},2026-11-01,2026-11-07,7,12000,600,100,40,600`
 ].join("\n");
 const imported=await h.api.handle(req("POST",base+"/"+campaignId+"/performance/import",{expectedWorkspaceRevision:matrix.body.workspaceRevision,sourceName:"Meta weekly report",csv}));
 assert.equal(imported.status,201);
 const ranked=await h.api.handle(req("GET",base+"/"+campaignId+"/ranking"));
 assert.equal(ranked.status,200);
 assert.equal(ranked.body.execution,"read_only");
 assert.equal(ranked.body.rankings.length,1);
 assert.equal(ranked.body.rankings[0].status,"ranked");
 assert.equal(ranked.body.rankings[0].variants.find(x=>x.rank===1).variantId,b.id);
 const insights=await h.api.handle(req("GET",base+"/"+campaignId+"/insights"));
 assert.equal(insights.status,200);
 assert.equal(insights.body.rankings[0].status,"ranked");
 assert.equal(h.doc.campaignIntelligence.reports.length,1);
});

test("ranking is read-only and does not create reports, change revisions or trigger execution",async()=>{
 const h=harness();
 const created=await h.api.handle(req("POST",base,{expectedWorkspaceRevision:h.revision,title:"Awareness",objective:"awareness",brandVersion:1}));
 const campaignId=created.body.campaign.id,revision=created.body.workspaceRevision;
 const result=await h.api.handle(req("GET",base+"/"+campaignId+"/ranking"));
 assert.equal(result.status,200);
 assert.deepEqual(result.body.rankings,[]);
 assert.equal(h.revision,revision);
 assert.equal(h.doc.campaignIntelligence.reports.length,0);
});


test("next-tests endpoint derives bounded hypotheses from comparable campaign evidence without writes",async()=>{
 const h=harness();
 const created=await h.api.handle(req("POST",base,{expectedWorkspaceRevision:h.revision,title:"Holiday launch",objective:"sales",brandVersion:1}));
 const campaignId=created.body.campaign.id;
 const matrix=await h.api.handle(req("POST",base+"/"+campaignId+"/variants",{expectedWorkspaceRevision:created.body.workspaceRevision,axes:{hooks:["Fast setup","Save time"],ctas:["Buy now","Learn more"]}}));
 const variants=matrix.body.variants;
 const csv=[
  "platform,campaign_id,variant_id,report_start,report_end,attribution_window_days,impressions,clicks,spend_usd,conversions,revenue_usd",
  "meta,"+campaignId+","+variants[0].id+",2026-11-01,2026-11-07,7,12000,600,100,40,600",
  "meta,"+campaignId+","+variants[1].id+",2026-11-01,2026-11-07,7,12000,600,100,40,400"
 ].join("\\n");
 const imported=await h.api.handle(req("POST",base+"/"+campaignId+"/performance/import",{expectedWorkspaceRevision:matrix.body.workspaceRevision,sourceName:"Meta report",csv}));
 assert.equal(imported.status,201);
 const revision=h.revision;
 const plan=await h.api.handle(req("GET",base+"/"+campaignId+"/next-tests"));
 assert.equal(plan.status,200);
 assert.equal(plan.body.plan.status,"recommendations_available");
 assert.ok(plan.body.plan.recommendations.length>0);
 assert.ok(plan.body.plan.recommendations.every(item=>item.decision==="human_review_required"&&item.execution==="not_created"));
 assert.equal(plan.body.plan.providerCalls,0);
 assert.equal(plan.body.plan.creditsReserved,0);
 assert.equal(plan.body.plan.published,false);
 assert.equal(h.revision,revision,"read-only recommendations must not change the workspace revision");
});
