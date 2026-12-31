import test from "node:test";
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {createCorePostgresCampaignIntelligenceApi} from "../core-postgres-campaign-intelligence-api.mjs";
import {WorkspaceRevisionConflictError} from "../core-postgres-project-repository.mjs";

const stableJson=value=>Array.isArray(value)?"["+value.map(stableJson).join(",")+"]":value&&typeof value==="object"?"{"+Object.keys(value).sort().map(key=>JSON.stringify(key)+":"+stableJson(value[key])).join(",")+"}":JSON.stringify(value);
const fingerprint=value=>createHash("sha256").update(stableJson(value)).digest("hex");
const owner="owner-1",project="project-1",base="/api/core-postgres/projects/"+project+"/campaigns";
const profile={brandName:"Northstar",voice:{tone:"clear"},colors:[{name:"Ink",hex:"#101820"}],assetReferences:[{assetId:"asset-1",kind:"logo",label:"Approved logo"}]};
const dna={versions:[{id:"brand-v1",version:1,status:"approved",digest:"a".repeat(64),profile}],activeVersion:1};
let ids=0;
function harness({role="owner",actor=owner,exists=true,revision=4,document={creativeDNA:dna,projectNotes:{keep:true}},resolveProductionAdmissionReadiness=null}={}){
 let doc=structuredClone(document),rev=revision,saves=0;
 const repository={
  async getProject(userId,projectId){assert.equal(userId,actor);assert.equal(projectId,project);return exists?{id:project}:null;},
  async getProjectAccessRole(userId,projectId){assert.equal(userId,actor);assert.equal(projectId,project);return role;},
  async readWorkspaceDocument(userId,projectId){assert.equal(userId,actor);assert.equal(projectId,project);return {projectId,revision:rev,document:structuredClone(doc)};},
  async saveWorkspaceDocument(userId,projectId,next,expected){if(expected!==rev)throw new WorkspaceRevisionConflictError(expected,rev);doc=structuredClone(next);rev++;saves++;return{projectId,revision:rev,document:structuredClone(doc)};}
 };
 return {api:createCorePostgresCampaignIntelligenceApi({repository,idFactory:()=> "id-"+(++ids),clock:()=>new Date("2026-12-22T00:00:00.000Z"),resolveProductionAdmissionReadiness}),get doc(){return doc;},get rev(){return rev;},get saves(){return saves;}};
}
const req=(method,path,body,actor=owner)=>({method,path,user:{id:actor},readJson:async()=>body});
const createBody=(expectedWorkspaceRevision=4)=>({expectedWorkspaceRevision,title:"Holiday launch",objective:"sales",brandVersion:1,audience:"Small business owners",productOrService:"Video production",offer:"Launch package",primaryCta:"Get started"});

async function seeded(){
 const h=harness();
 const created=await h.api.handle(req("POST",base,createBody()));
 assert.equal(created.status,201);
 return {h,campaign:created.body.campaign,revision:created.body.workspaceRevision};
}

async function approvedVariants(h,campaign,revision){
 const matrix=await h.api.handle(req("POST",base+"/"+campaign.id+"/variants",{expectedWorkspaceRevision:revision,axes:{hooks:["Hook A","Hook B"]}}));
 assert.equal(matrix.status,201);
 let current=matrix.body.workspaceRevision;
 for(const variant of matrix.body.variants){
  const review=await h.api.handle(req("POST",base+"/"+campaign.id+"/reviews",{expectedWorkspaceRevision:current,variantId:variant.id,decision:"approved_for_production"}));
  assert.equal(review.status,200);
  current=review.body.workspaceRevision;
 }
 return {variants:matrix.body.variants,revision:current};
}
const axes={hooks:["Save time","Launch faster"],offers:["Starter","Studio"],ctas:["Start now"],locales:["en-UG"],durationsSec:[15,30],aspectRatios:["9:16","1:1"]};
const csvFor=(campaignId,variantId)=>[
 "platform,campaign_id,variant_id,report_start,report_end,attribution_window_days,impressions,clicks,spend_usd,conversions,revenue_usd",
 `meta,${campaignId},${variantId},2026-12-01,2026-12-07,7,1000,50,25.00,12,300.00`
].join("\n");
function csvForPeriod(campaignId,variantId,start,end,impressions,clicks,spend,conversions,revenue){
 return ["platform,campaign_id,variant_id,report_start,report_end,attribution_window_days,impressions,clicks,spend_usd,conversions,revenue_usd",`meta,${campaignId},${variantId},${start},${end},7,${impressions},${clicks},${spend},${conversions},${revenue}`].join("\n");
}


test("campaign creation requires an approved pinned Creative DNA version and preserves workspace data",async()=>{
 const h=harness();
 const denied=await h.api.handle(req("POST",base, {...createBody(),brandVersion:2}));
 assert.equal(denied.status,409);
 assert.equal(denied.body.error.code,"CAMPAIGN_BRAND_VERSION_NOT_APPROVED");
 const ok=await h.api.handle(req("POST",base,createBody()));
 assert.equal(ok.status,201);
 assert.equal(ok.body.campaign.brandVersion,1);
 assert.equal(ok.body.campaign.brandDigest,dna.versions[0].digest);
 assert.equal(ok.body.campaign.brandProfileAssessment.assessmentVersion,1);
 assert.equal(ok.body.campaign.brandProfileAssessment.scorePercent,57);
 assert.equal(ok.body.campaign.brandProfileAssessment.status,"needs_attention");
 assert.deepEqual(ok.body.campaign.brandProfileAssessment.missingFields,["typography","messaging","restrictions"]);
 assert.equal(ok.body.campaign.brandProfileAssessment.profileDigest.length,64);
 assert.deepEqual(h.doc.projectNotes,{keep:true});
 assert.equal(h.saves,1);
});

test("Creative DNA completeness assessment recognizes a fully specified brand profile without claiming semantic compliance",async()=>{
 const complete={brandName:"Northstar",voice:{tone:"clear"},colors:[{name:"Ink",hex:"#101820"}],assetReferences:[{assetId:"asset-1",kind:"logo",label:"Approved logo"}],typography:[{family:"Inter",role:"display"}],messaging:["Make production easier"],restrictions:["Do not alter logo proportions"]};
 const h=harness({document:{creativeDNA:{versions:[{id:"brand-v1",version:1,status:"approved",digest:"b".repeat(64),profile:complete}],activeVersion:1}}});
 const result=await h.api.handle(req("POST",base,createBody()));
 assert.equal(result.status,201);
 assert.equal(result.body.campaign.brandProfileAssessment.scorePercent,100);
 assert.equal(result.body.campaign.brandProfileAssessment.status,"complete");
 assert.deepEqual(result.body.campaign.brandProfileAssessment.missingFields,[]);
 assert.equal(result.body.campaign.brandProfileAssessment.profileDigest.length,64);
 assert.equal(result.body.campaign.brandDigest,"b".repeat(64));
 assert.ok(result.body.campaign.brandProfileAssessment.limitations.some(item=>item.includes("does not establish legal rights")));
});
test("campaign creation rejects stale workspace revisions and unknown projects",async()=>{
 const h=harness({revision:8});
 const stale=await h.api.handle(req("POST",base,createBody(7)));
 assert.equal(stale.status,409);
 assert.equal(h.saves,0);
 const missing=harness({exists:false});
 assert.equal((await missing.api.handle(req("POST",base,createBody()))).status,404);
});

test("variant matrix is bounded, deterministic, brand-pinned and never calls providers or charges credits",async()=>{
 const {h,campaign,revision}=await seeded();
 const result=await h.api.handle(req("POST",base+"/"+campaign.id+"/variants",{expectedWorkspaceRevision:revision,axes,sourceAssetIds:["asset-1"]}));
 assert.equal(result.status,201);
 assert.equal(result.body.variants.length,16);
 const unapproved=await h.api.handle(req("POST",base+"/"+campaign.id+"/variants",{expectedWorkspaceRevision:result.body.workspaceRevision,axes:{hooks:["External asset test"]},sourceAssetIds:["asset-not-in-brand-kit"]}));
 assert.equal(unapproved.status,400);
 assert.equal(unapproved.body.error.code,"CAMPAIGN_SOURCE_ASSET_NOT_BRAND_APPROVED");
 assert.equal(result.body.variants[0].spec.brandVersion,1);
 assert.equal(result.body.variants[0].lineage.parentCampaignId,campaign.id);
 assert.equal(result.body.variants[0].status,"draft");
 assert.equal(result.body.providerCalls,0);
 assert.equal(result.body.creditsCharged,0);
 assert.equal(result.body.published,false);
 assert.equal(h.doc.campaignIntelligence.campaigns[0].variants.length,16);
});

test("variant matrix persists typed provider source roles alongside the approved asset identities",async()=>{
 const {h,campaign,revision}=await seeded();
 const result=await h.api.handle(req("POST",base+"/"+campaign.id+"/variants",{
  expectedWorkspaceRevision:revision,axes:{hooks:["Product close-up"]},
  sourceAssetRoles:[{assetId:"asset-1",role:"start_frame"}]
 }));
 assert.equal(result.status,201);
 assert.deepEqual(result.body.variants[0].spec.sourceAssetIds,["asset-1"]);
 assert.deepEqual(result.body.variants[0].spec.sourceAssetRoles,[{assetId:"asset-1",role:"start_frame"}]);
 const approved=await h.api.handle(req("POST",base+"/"+campaign.id+"/reviews",{
  expectedWorkspaceRevision:result.body.workspaceRevision,variantId:result.body.variants[0].id,decision:"approved_for_production"
 }));
 const readiness=await h.api.handle(req("GET",base+"/"+campaign.id+"/readiness"));
 const readinessItem=readiness.body.readiness.variants.find(item=>item.variantId===result.body.variants[0].id);
 assert.equal(readinessItem.blockers.some(item=>item.code==="CAMPAIGN_SOURCE_ASSET_ROLE_REQUIRED"),false);
 assert.ok(readinessItem.blockers.some(item=>item.code==="CAMPAIGN_ASSET_RIGHTS_PASSPORT_REQUIRED"));
 const malformed=await h.api.handle(req("POST",base+"/"+campaign.id+"/variants",{
  expectedWorkspaceRevision:approved.body.workspaceRevision,axes:{hooks:["Invalid role"]},
  sourceAssetIds:["asset-1"],sourceAssetRoles:[{assetId:"asset-1",role:"unknown"}]
 }));
 assert.equal(malformed.status,400);
 assert.equal(malformed.body.error.code,"CAMPAIGN_SOURCE_ASSET_ROLES_INVALID");
});

test("variant matrix rejects unsafe sizes, invalid aspect ratios and empty axes",async()=>{
 const {h,campaign,revision}=await seeded();
 const tooLarge=await h.api.handle(req("POST",base+"/"+campaign.id+"/variants",{expectedWorkspaceRevision:revision,axes:{hooks:Array.from({length:10},(_,i)=>"h"+i),offers:Array.from({length:10},(_,i)=>"o"+i),locales:["en","fr"]}}));
 assert.equal(tooLarge.status,400);
 const huge=await h.api.handle(req("POST",base+"/"+campaign.id+"/variants",{expectedWorkspaceRevision:revision,axes:{
  hooks:Array.from({length:10},(_,i)=>"h"+i),offers:Array.from({length:10},(_,i)=>"o"+i),
  ctas:Array.from({length:10},(_,i)=>"c"+i),locales:Array.from({length:10},(_,i)=>"l"+i),
  durationsSec:Array.from({length:10},(_,i)=>i+3),aspectRatios:["9:16","1:1","16:9"]
 }}));
 assert.equal(huge.status,400);
 assert.equal(huge.body.error.code,"CAMPAIGN_VARIANT_MATRIX_TOO_LARGE");
 const bad=await h.api.handle(req("POST",base+"/"+campaign.id+"/variants",{expectedWorkspaceRevision:revision,axes:{aspectRatios:["4:3"]}}));
 assert.equal(bad.status,400);
 assert.equal(h.saves,1);
});

test("review decisions are append-only, actor-attributed and do not trigger generation",async()=>{
 const {h,campaign,revision}=await seeded();
 const variants=await h.api.handle(req("POST",base+"/"+campaign.id+"/variants",{expectedWorkspaceRevision:revision,axes:{hooks:["A"]}}));
 const variant=variants.body.variants[0];
 const review=await h.api.handle(req("POST",base+"/"+campaign.id+"/reviews",{expectedWorkspaceRevision:variants.body.workspaceRevision,variantId:variant.id,decision:"approved_for_production",notes:"Brand-safe."}));
 assert.equal(review.status,200);
 assert.equal(review.body.variant.status,"approved_for_production");
 assert.equal(review.body.reviewEvent.reviewedBy,owner);
 assert.equal(review.body.providerCalls,0);
 assert.equal(review.body.published,false);
});

test("CSV performance import validates schema and identities, calculates denominator-aware metrics and records confidence",async()=>{
 const {h,campaign,revision}=await seeded();
 const matrix=await h.api.handle(req("POST",base+"/"+campaign.id+"/variants",{expectedWorkspaceRevision:revision,axes:{hooks:["Hook A"]}}));
 const variant=matrix.body.variants[0];
 const imported=await h.api.handle(req("POST",base+"/"+campaign.id+"/performance/import",{expectedWorkspaceRevision:matrix.body.workspaceRevision,sourceName:"Meta export",csv:csvFor(campaign.id,variant.id)}));
 assert.equal(imported.status,201);
 assert.equal(imported.body.report.rowCount,1);
 assert.equal(imported.body.report.metrics.ctr,0.05);
 assert.equal(imported.body.report.metrics.cpc,0.5);
 assert.equal(imported.body.report.metrics.cpm,25);
 assert.equal(imported.body.report.metrics.conversionRate,0.24);
 assert.equal(imported.body.report.metrics.cpa,25/12);
 assert.equal(imported.body.report.metrics.roas,12);
 assert.equal(imported.body.report.metrics.revenueAfterMediaSpendUsd,275);
 assert.equal(imported.body.report.metrics.revenueAfterMediaSpendMarginBps,9166);
 assert.equal(imported.body.report.economicsScope.isNetProfit,false);
 assert.ok(imported.body.report.economicsScope.excludes.includes("creative_generation_cost"));
 assert.equal(imported.body.insights[0].confidence,"medium");
 assert.equal(imported.body.insights[0].status,"pending_approval"); 
 assert.equal(imported.body.insights[0].creativeElements.hooks,"Hook A");
 assert.match(imported.body.insights[0].caveat,/not proof of causality/);
 const duplicate=await h.api.handle(req("POST",base+"/"+campaign.id+"/performance/import",{expectedWorkspaceRevision:imported.body.workspaceRevision,sourceName:"Repeated import",csv:csvFor(campaign.id,variant.id)}));
 assert.equal(duplicate.status,200);
 assert.equal(duplicate.body.unchanged,true);
 assert.equal(h.saves,3);
});

test("campaign learnings never pool metrics across platforms, attribution windows or reporting periods",async()=>{
 const {h,campaign,revision}=await seeded();
 const matrix=await h.api.handle(req("POST",base+"/"+campaign.id+"/variants",{expectedWorkspaceRevision:revision,axes:{hooks:["Cohort-safe hook"]}}));
 const variant=matrix.body.variants[0];
 const csv=[
  "platform,campaign_id,variant_id,report_start,report_end,attribution_window_days,impressions,clicks,spend_usd,conversions,revenue_usd",
  `meta,${campaign.id},${variant.id},2026-12-01,2026-12-07,7,1000,50,25,12,300`,
  `google,${campaign.id},${variant.id},2026-12-01,2026-12-07,7,100,1,80,0,0`,
  `meta,${campaign.id},${variant.id},2026-12-01,2026-12-07,1,2000,100,50,20,500`,
  `meta,${campaign.id},${variant.id},2026-12-08,2026-12-14,7,1500,60,30,10,250`
 ].join("\n");
 const imported=await h.api.handle(req("POST",base+"/"+campaign.id+"/performance/import",{
  expectedWorkspaceRevision:matrix.body.workspaceRevision,csv
 }));
 assert.equal(imported.status,201);
 assert.equal(imported.body.insights.length,4);
 const metaSeven=imported.body.insights.find(item=>item.cohort.platform==="meta"&&item.cohort.attributionWindowDays===7&&item.cohort.reportingPeriod.start==="2026-12-01");
 const googleSeven=imported.body.insights.find(item=>item.cohort.platform==="google");
 const metaOne=imported.body.insights.find(item=>item.cohort.platform==="meta"&&item.cohort.attributionWindowDays===1);
 const metaNext=imported.body.insights.find(item=>item.cohort.platform==="meta"&&item.cohort.reportingPeriod.start==="2026-12-08");
 assert.equal(metaSeven.metrics.impressions,1000);
 assert.equal(metaSeven.metrics.conversions,12);
 assert.equal(googleSeven.metrics.impressions,100);
 assert.equal(googleSeven.confidence,"low");
 assert.equal(googleSeven.status,"insufficient_evidence");
 assert.equal(metaOne.metrics.impressions,2000);
 assert.equal(metaNext.metrics.impressions,1500);
 assert.equal(metaSeven.cohort.attributionWindowDays,7);
});

test("performance import rejects wrong campaign IDs, unknown variants, impossible counts and duplicate rows",async()=>{
 const {h,campaign,revision}=await seeded();
 const matrix=await h.api.handle(req("POST",base+"/"+campaign.id+"/variants",{expectedWorkspaceRevision:revision,axes:{hooks:["Hook A"]}}));
 const variant=matrix.body.variants[0],valid=csvFor(campaign.id,variant.id);
 const wrong=valid.replace(campaign.id,"other-campaign");
 const invalid=await h.api.handle(req("POST",base+"/"+campaign.id+"/performance/import",{expectedWorkspaceRevision:matrix.body.workspaceRevision,csv:wrong}));
 assert.equal(invalid.status,400);
 const badCount=valid.replace(",1000,50,",",10,50,");
 assert.equal((await h.api.handle(req("POST",base+"/"+campaign.id+"/performance/import",{expectedWorkspaceRevision:matrix.body.workspaceRevision,csv:badCount}))).status,400);
 const duplicate=valid+"\n"+valid.split("\n")[1];
 assert.equal((await h.api.handle(req("POST",base+"/"+campaign.id+"/performance/import",{expectedWorkspaceRevision:matrix.body.workspaceRevision,csv:duplicate}))).status,409);
});

test("only owners can approve reusable learnings and approved evidence is carried into future campaign briefs",async()=>{
 const {h,campaign,revision}=await seeded();
 const matrix=await h.api.handle(req("POST",base+"/"+campaign.id+"/variants",{expectedWorkspaceRevision:revision,axes:{hooks:["Hook A"]}}));
 const variant=matrix.body.variants[0];
 const imported=await h.api.handle(req("POST",base+"/"+campaign.id+"/performance/import",{expectedWorkspaceRevision:matrix.body.workspaceRevision,csv:csvFor(campaign.id,variant.id)}));
 const insight=imported.body.insights[0];
 const editor=harness({role:"editor",actor:"editor-1",document:h.doc,revision:imported.body.workspaceRevision});
 const denied=await editor.api.handle(req("POST",base+"/"+campaign.id+"/insights/"+insight.id+"/approve",{expectedWorkspaceRevision:editor.rev}, "editor-1"));
 assert.equal(denied.status,403);
 const approved=await h.api.handle(req("POST",base+"/"+campaign.id+"/insights/"+insight.id+"/approve",{expectedWorkspaceRevision:imported.body.workspaceRevision}));
 assert.equal(approved.status,200);
 assert.equal(h.doc.campaignIntelligence.campaigns[0].approvedLearningIds.length,1);
 const next=await h.api.handle(req("POST",base,{expectedWorkspaceRevision:approved.body.workspaceRevision,title:"Next campaign",objective:"sales",brandVersion:1}));
 assert.equal(next.body.campaign.inheritedLearningIds.length,1); 
 assert.equal(next.body.campaign.inheritedLearnings[0].creativeElements.hooks,"Hook A");
});

test("export pack includes pinned brand snapshot, review lineage and evidence without publishing",async()=>{
 const {h,campaign,revision}=await seeded();
 const matrix=await h.api.handle(req("POST",base+"/"+campaign.id+"/variants",{expectedWorkspaceRevision:revision,axes:{hooks:["Hook A"]}}));
 const variant=matrix.body.variants[0];
 const imported=await h.api.handle(req("POST",base+"/"+campaign.id+"/performance/import",{expectedWorkspaceRevision:matrix.body.workspaceRevision,csv:csvFor(campaign.id,variant.id)}));
 const result=await h.api.handle(req("GET",base+"/"+campaign.id+"/export"));
 assert.equal(result.status,200);
 assert.equal(result.body.exportPack.brand.digest,dna.versions[0].digest);
 assert.equal(result.body.exportPack.variants.length,1);
 assert.equal(result.body.exportPack.performanceReports[0].rows.length,1);
 assert.equal(result.body.exportPack.publication,"not_published");
});

test("project campaign reads are actor-scoped and expose approved reusable learnings",async()=>{
 const {h}=await seeded();
 const result=await h.api.handle(req("GET",base));
 assert.equal(result.status,200);
 assert.equal(result.body.campaigns.length,1);
 assert.deepEqual(result.body.approvedLearnings,[]);
});

test("creative fatigue radar detects directional deterioration from four comparable non-overlapping periods",async()=>{
 const {h,campaign,revision}=await seeded();
 const matrix=await h.api.handle(req("POST",base+"/"+campaign.id+"/variants",{expectedWorkspaceRevision:revision,axes:{hooks:["Hook A"]}}));
 const variant=matrix.body.variants[0];
 const periods=[
  ["2026-11-01","2026-11-07",1000,100,20,10,200],
  ["2026-11-08","2026-11-14",1000,100,20,10,200],
  ["2026-11-15","2026-11-21",1000,40,20,3,60],
  ["2026-11-22","2026-11-28",1000,40,20,3,60]
 ];
 let revisionNow=matrix.body.workspaceRevision;
 for(const [start,end,impressions,clicks,spend,conversions,revenue] of periods){
  const imported=await h.api.handle(req("POST",base+"/"+campaign.id+"/performance/import",{expectedWorkspaceRevision:revisionNow,csv:csvForPeriod(campaign.id,variant.id,start,end,impressions,clicks,spend,conversions,revenue)}));
  assert.equal(imported.status,201);
  revisionNow=imported.body.workspaceRevision;
 }
 const analysis=await h.api.handle(req("GET",base+"/"+campaign.id+"/fatigue"));
 assert.equal(analysis.status,200);
 assert.equal(analysis.body.analysis.summary.high,1);
 assert.equal(analysis.body.analysis.signals[0].status,"high");
 assert.ok(analysis.body.analysis.signals[0].changes.some(item=>item.metric==="cpa"&&item.triggered));
 assert.ok(analysis.body.analysis.signals[0].changes.some(item=>item.metric==="roas"&&item.triggered));
 assert.equal(h.saves,6);
});
test("creative fatigue radar excludes insufficient, duplicate and incomparable reporting windows",async()=>{
 const {h,campaign,revision}=await seeded();
 const matrix=await h.api.handle(req("POST",base+"/"+campaign.id+"/variants",{expectedWorkspaceRevision:revision,axes:{hooks:["Hook A"]}}));
 const variant=matrix.body.variants[0];
 const imported=await h.api.handle(req("POST",base+"/"+campaign.id+"/performance/import",{expectedWorkspaceRevision:matrix.body.workspaceRevision,csv:csvForPeriod(campaign.id,variant.id,"2026-11-01","2026-11-07",1000,50,25,12,300)}));
 const analysis=await h.api.handle(req("GET",base+"/"+campaign.id+"/fatigue"));
 assert.equal(analysis.status,200);
 assert.equal(analysis.body.analysis.signals.length,0);
 assert.equal(analysis.body.analysis.summary.excluded,1);
 assert.equal(analysis.body.analysis.excluded[0].reason,"four_comparable_periods_required");
 const duplicateImport=await h.api.handle(req("POST",base+"/"+campaign.id+"/performance/import",{expectedWorkspaceRevision:imported.body.workspaceRevision,csv:csvForPeriod(campaign.id,variant.id,"2026-11-01","2026-11-07",1000,40,30,5,100)}));
 assert.equal(duplicateImport.status,201);
 const duplicateAnalysis=await h.api.handle(req("GET",base+"/"+campaign.id+"/fatigue"));
 assert.equal(duplicateAnalysis.body.analysis.excluded[0].reason,"duplicate_period");
 const viewer=harness({role:"viewer",actor:"viewer-1",document:h.doc,revision:imported.body.workspaceRevision});
 const readOnly=await viewer.api.handle(req("GET",base+"/"+campaign.id+"/fatigue",undefined,"viewer-1"));
 assert.equal(readOnly.status,200);
});

test("governed experiment planner requires approved variants and persists an idempotent, margin-capped plan",async()=>{
 const {h,campaign,revision}=await seeded();
 const matrix=await h.api.handle(req("POST",base+"/"+campaign.id+"/variants",{expectedWorkspaceRevision:revision,axes:{hooks:["Hook A","Hook B","Hook C"]}}));
 const variantIds=matrix.body.variants.map(item=>item.id);
 const draft=await h.api.handle(req("POST",base+"/"+campaign.id+"/experiments",{expectedWorkspaceRevision:matrix.body.workspaceRevision,hypothesis:"A clearer value proposition will improve qualified purchase efficiency.",variantIds,primaryMetric:"roas",guardrailMetric:"cpa"}));
 assert.equal(draft.status,409);
 assert.equal(draft.body.error.code,"CAMPAIGN_EXPERIMENT_APPROVAL_REQUIRED");
 let current=matrix.body.workspaceRevision;
 for(const variantId of variantIds){
  const review=await h.api.handle(req("POST",base+"/"+campaign.id+"/reviews",{expectedWorkspaceRevision:current,variantId,decision:"approved_for_production"}));
  assert.equal(review.status,200);current=review.body.workspaceRevision;
 }
 const payload={expectedWorkspaceRevision:current,hypothesis:"A clearer value proposition will improve qualified purchase efficiency.",variantIds,primaryMetric:"roas",guardrailMetric:"cpa",minimumImpressionsPerVariant:2500,minimumClicksPerVariant:45,durationDays:14,budgetCapUsd:125};
 const created=await h.api.handle(req("POST",base+"/"+campaign.id+"/experiments",payload));
 assert.equal(created.status,201);
 assert.equal(created.body.experiment.status,"draft");
 assert.equal(created.body.experiment.executionStatus,"not_started");
 assert.equal(created.body.experiment.publication,"not_published");
 assert.equal(created.body.experiment.brandDigest,campaign.brandDigest);
 assert.deepEqual(created.body.experiment.allocation.map(item=>item.allocationPercent),[34,33,33]);
 assert.equal(created.body.experiment.allocation.reduce((sum,item)=>sum+item.allocationPercent,0),100);
 assert.equal(created.body.experiment.budgetCapUsd,125);
 assert.equal(created.body.providerCalls,0);assert.equal(created.body.creditsCharged,0);
 const repeated=await h.api.handle(req("POST",base+"/"+campaign.id+"/experiments",payload));
 assert.equal(repeated.status,200);assert.equal(repeated.body.unchanged,true);assert.equal(h.saves,6);
 const viewer=harness({role:"viewer",actor:"viewer-1",document:h.doc,revision:h.rev});
 const read=await viewer.api.handle(req("GET",base+"/"+campaign.id+"/experiments",undefined,"viewer-1"));
 assert.equal(read.status,200);assert.equal(read.body.experiments.length,1);
 const denied=await viewer.api.handle(req("POST",base+"/"+campaign.id+"/experiments",{...payload,expectedWorkspaceRevision:h.rev},"viewer-1"));
 assert.equal(denied.status,403);
});
test("governed experiment planner rejects confounded variants that change multiple creative dimensions",async()=>{
 const {h,campaign,revision}=await seeded();
 const matrix=await h.api.handle(req("POST",base+"/"+campaign.id+"/variants",{expectedWorkspaceRevision:revision,axes:{hooks:["Hook A","Hook B"],offers:["Offer A","Offer B"]}}));
 const ids=matrix.body.variants.map(item=>item.id);
 let current=matrix.body.workspaceRevision;
 for(const variantId of ids){
  const review=await h.api.handle(req("POST",base+"/"+campaign.id+"/reviews",{expectedWorkspaceRevision:current,variantId,decision:"approved_for_production"}));
  assert.equal(review.status,200);current=review.body.workspaceRevision;
 }
 const result=await h.api.handle(req("POST",base+"/"+campaign.id+"/experiments",{
  expectedWorkspaceRevision:current,
  hypothesis:"Changing the hook and offer together improves purchase efficiency.",
  variantIds:ids,primaryMetric:"roas",guardrailMetric:"cpa"
 }));
 assert.equal(result.status,400);
 assert.equal(result.body.error.code,"CAMPAIGN_EXPERIMENT_SINGLE_VARIABLE_REQUIRED");
 assert.deepEqual(result.body.error.changedDimensions,["hooks","offers"]);
 assert.equal(h.saves,6,"a rejected confounded experiment must not mutate the workspace");
});
test("governed experiment planner rejects unsupported metrics, weak samples, invalid budgets and stale revisions",async()=>{
 const {h,campaign,revision}=await seeded();
 const approved=await approvedVariants(h,campaign,revision);
 const basePayload={expectedWorkspaceRevision:approved.revision,hypothesis:"A more direct offer will improve purchase efficiency for this audience.",variantIds:approved.variants.map(item=>item.id),primaryMetric:"roas",guardrailMetric:"cpa"};
 const wrongMetric=await h.api.handle(req("POST",base+"/"+campaign.id+"/experiments",{...basePayload,primaryMetric:"ctr"}));
 assert.equal(wrongMetric.status,400);assert.equal(wrongMetric.body.error.code,"CAMPAIGN_EXPERIMENT_METRIC_INVALID");
 const weakSample=await h.api.handle(req("POST",base+"/"+campaign.id+"/experiments",{...basePayload,minimumImpressionsPerVariant:999}));
 assert.equal(weakSample.status,400);assert.equal(weakSample.body.error.code,"CAMPAIGN_EXPERIMENT_GUARDRAIL_INVALID");
 const badBudget=await h.api.handle(req("POST",base+"/"+campaign.id+"/experiments",{...basePayload,budgetCapUsd:-5}));
 assert.equal(badBudget.status,400);
 const stale=await h.api.handle(req("POST",base+"/"+campaign.id+"/experiments",{...basePayload,expectedWorkspaceRevision:approved.revision-1}));
 assert.equal(stale.status,409);assert.equal(h.saves,4);
});

test("creative assurance blocks missing or unapproved required brand assets and fingerprints supplied asset identifiers",async()=>{
 const profile={...dna.versions[0].profile,assetReferences:[{assetId:"asset-1",kind:"logo"},{assetId:"asset-2",kind:"product"}],rules:{requiredAssetIds:["asset-1","asset-2"]}};
 const h=harness({document:{creativeDNA:{versions:[{...dna.versions[0],profile}],activeVersion:1}}});
 const created=await h.api.handle(req("POST",base,createBody()));assert.equal(created.status,201);
 const path=base+"/"+created.body.campaign.id+"/assurance";
 const common={expectedWorkspaceRevision:created.body.workspaceRevision,rightsConfirmed:true,channel:"meta",territory:"UG",headline:"Northstar launch",bodyCopy:"Create with Northstar.",cta:"Get started",aspectRatio:"9:16",durationSec:15,width:1080,height:1920};
 const missing=await h.api.handle(req("POST",path,{...common,brandAssetIds:["asset-1"]}));
 assert.equal(missing.status,201);
 const missingCheck=missing.body.report.checks.find(item=>item.code==="BRAND_ASSET_COVERAGE");
 assert.equal(missingCheck.severity,"block");assert.match(missingCheck.evidence,/asset-2/);
 const unapproved=await h.api.handle(req("POST",path,{...common,expectedWorkspaceRevision:missing.body.workspaceRevision,brandAssetIds:["asset-1","asset-2","asset-evil"]}));
 assert.equal(unapproved.status,201);
 const unapprovedCheck=unapproved.body.report.checks.find(item=>item.code==="BRAND_ASSET_COVERAGE");
 assert.equal(unapprovedCheck.severity,"block");assert.match(unapprovedCheck.evidence,/asset-evil/);
 const complete=await h.api.handle(req("POST",path,{...common,expectedWorkspaceRevision:unapproved.body.workspaceRevision,brandAssetIds:["asset-1","asset-2"]}));
 assert.equal(complete.status,201);
 assert.equal(complete.body.report.checks.find(item=>item.code==="BRAND_ASSET_COVERAGE").severity,"pass");
 assert.deepEqual(complete.body.report.brandAssetIds,["asset-1","asset-2"]);
 assert.equal(complete.body.report.inputDigest.length,64);
 const duplicate=await h.api.handle(req("POST",path,{...common,expectedWorkspaceRevision:complete.body.workspaceRevision,brandAssetIds:["asset-1","asset-1"]}));
 assert.equal(duplicate.status,400);assert.equal(duplicate.body.error.code,"CREATIVE_ASSURANCE_BRAND_ASSETS_INVALID");
});
test("asset rights passports require independent review and constrain channel and territory in assurance",async()=>{
 const {h,campaign,revision}=await seeded();
 const payload={expectedWorkspaceRevision:revision,assetId:"asset-1",rightsHolder:"Northstar Media",licenseType:"licensed",evidenceReference:"contract:media-license-2026-17",channels:["meta","youtube"],territories:["UG","KE"],expiresAt:"2027-12-31T23:59:59.000Z",modelReleaseStatus:"verified",restrictions:"Paid social and owned web only."};
 const created=await h.api.handle(req("POST",base+"/"+campaign.id+"/rights",payload));
 assert.equal(created.status,201);assert.equal(created.body.passport.status,"pending_review");
 assert.equal(created.body.passport.brandVersion,campaign.brandVersion);assert.equal(created.body.passport.brandDigest,campaign.brandDigest);
 const retry=await h.api.handle(req("POST",base+"/"+campaign.id+"/rights",{...payload,expectedWorkspaceRevision:revision}));
 assert.equal(retry.status,200);assert.equal(retry.body.unchanged,true);assert.equal(retry.body.passport.id,created.body.passport.id);
 const selfReview=await h.api.handle(req("POST",base+"/"+campaign.id+"/rights/"+created.body.passport.id+"/review",{expectedWorkspaceRevision:created.body.workspaceRevision,decision:"approved"}));
 assert.equal(selfReview.status,409);assert.equal(selfReview.body.error.code,"ASSET_RIGHTS_SELF_REVIEW_BLOCKED");
 const reviewer=harness({role:"reviewer",actor:"reviewer-1",document:h.doc,revision:h.rev});
 const reviewed=await reviewer.api.handle(req("POST",base+"/"+campaign.id+"/rights/"+created.body.passport.id+"/review",{expectedWorkspaceRevision:reviewer.rev,decision:"approved",note:"Reviewed licence evidence and release scope."},"reviewer-1"));
 assert.equal(reviewed.status,200);assert.equal(reviewed.body.passport.status,"approved");
 const editor=harness({role:"editor",actor:"editor-1",document:reviewer.doc,revision:reviewer.rev});
 const assurance=await editor.api.handle(req("POST",base+"/"+campaign.id+"/assurance",{expectedWorkspaceRevision:editor.rev,assetId:"asset-1",rightsConfirmed:true,channel:"meta",territory:"UG",headline:"A better way to create.",bodyCopy:"Create and publish faster with Northstar.",cta:"Get started",claims:["Save 20% on production costs"],claimsVerified:true,aspectRatio:"9:16",durationSec:15,width:1080,height:1920},"editor-1"));
 assert.equal(assurance.status,201);assert.equal(assurance.body.report.status,"ready_for_human_approval");
 assert.equal(assurance.body.report.rightsPassportId,created.body.passport.id);
 assert.equal(assurance.body.report.checks.find(item=>item.code==="ASSET_RIGHTS_PASSPORT").severity,"pass");
 const outside=await editor.api.handle(req("POST",base+"/"+campaign.id+"/assurance",{expectedWorkspaceRevision:assurance.body.workspaceRevision,assetId:"asset-1",rightsConfirmed:true,channel:"tiktok",territory:"UG",headline:"A better way to create.",bodyCopy:"Create and publish faster with Northstar.",cta:"Get started",claims:["Save 20% on production costs"],claimsVerified:true,aspectRatio:"9:16",durationSec:15,width:1080,height:1920},"editor-1"));
 assert.equal(outside.status,201);assert.equal(outside.body.report.status,"blocked");
 assert.equal(outside.body.report.checks.find(item=>item.code==="ASSET_RIGHTS_CHANNEL_SCOPE").severity,"block");
 assert.equal(outside.body.report.checks.find(item=>item.code==="ASSET_RIGHTS_TERRITORY_SCOPE").severity,"pass");
 const pack=await editor.api.handle(req("GET",base+"/"+campaign.id+"/export",undefined,"editor-1"));
 assert.equal(pack.status,200);assert.equal(pack.body.exportPack.rightsPassports.length,1);assert.equal(pack.body.exportPack.rightsPassports[0].review.decision,"approved");
});
test("asset rights passports validate scope, evidence, expiry and reviewer separation",async()=>{
 const {h,campaign,revision}=await seeded();
 const basePayload={expectedWorkspaceRevision:revision,assetId:"asset-1",rightsHolder:"Northstar Media",licenseType:"licensed",evidenceReference:"contract:media-license-2026-17",channels:["meta"],territories:["UG"]};
 const invalid=await h.api.handle(req("POST",base+"/"+campaign.id+"/rights",{...basePayload,channels:["meta","meta"]}));
 assert.equal(invalid.status,400);assert.equal(invalid.body.error.code,"ASSET_RIGHTS_CHANNEL_SCOPE_INVALID");
 const expired=await h.api.handle(req("POST",base+"/"+campaign.id+"/rights",{...basePayload,expiresAt:"2026-12-01T00:00:00.000Z"}));
 assert.equal(expired.status,400);assert.equal(expired.body.error.code,"ASSET_RIGHTS_ALREADY_EXPIRED");
 const pendingRelease=await h.api.handle(req("POST",base+"/"+campaign.id+"/rights",{...basePayload,modelReleaseStatus:"pending"}));
 assert.equal(pendingRelease.status,201);
 const reviewer=harness({role:"reviewer",actor:"reviewer-2",document:h.doc,revision:h.rev});
 const denied=await reviewer.api.handle(req("POST",base+"/"+campaign.id+"/rights/"+pendingRelease.body.passport.id+"/review",{expectedWorkspaceRevision:reviewer.rev,decision:"approved",note:"Reviewed the talent release record."},"reviewer-2"));
 assert.equal(denied.status,409);assert.equal(denied.body.error.code,"ASSET_RIGHTS_RELEASE_PENDING");
 const noNote=await reviewer.api.handle(req("POST",base+"/"+campaign.id+"/rights/"+pendingRelease.body.passport.id+"/review",{expectedWorkspaceRevision:reviewer.rev,decision:"rejected"},"reviewer-2"));
 assert.equal(noNote.status,400);assert.equal(noNote.body.error.code,"ASSET_RIGHTS_REVIEW_NOTE_REQUIRED");
 const viewer=harness({role:"viewer",actor:"viewer-1",document:h.doc,revision:h.rev});
 const writeDenied=await viewer.api.handle(req("POST",base+"/"+campaign.id+"/rights",basePayload,"viewer-1"));
 assert.equal(writeDenied.status,403);
 const read=await viewer.api.handle(req("GET",base+"/"+campaign.id+"/rights",undefined,"viewer-1"));
 assert.equal(read.status,200);assert.equal(read.body.passports.length,1);
});

test("a newer pending rights passport supersedes an older approved passport",async()=>{
 const {h,campaign,revision}=await seeded();
 const approved=await h.api.handle(req("POST",base+"/"+campaign.id+"/rights",{expectedWorkspaceRevision:revision,assetId:"asset-1",rightsHolder:"Northstar Media",licenseType:"licensed",evidenceReference:"contract:original-license-2026",channels:["meta"],territories:["UG"],modelReleaseStatus:"verified"}));
 assert.equal(approved.status,201);
 const reviewer=harness({role:"reviewer",actor:"reviewer-latest",document:h.doc,revision:h.rev});
 const reviewed=await reviewer.api.handle(req("POST",base+"/"+campaign.id+"/rights/"+approved.body.passport.id+"/review",{expectedWorkspaceRevision:reviewer.rev,decision:"approved",note:"Original licence evidence reviewed."},"reviewer-latest"));
 assert.equal(reviewed.status,200);
 const editor=harness({role:"editor",actor:"editor-latest",document:reviewer.doc,revision:reviewer.rev});
 const pending=await editor.api.handle(req("POST",base+"/"+campaign.id+"/rights",{expectedWorkspaceRevision:editor.rev,assetId:"asset-1",rightsHolder:"Northstar Media",licenseType:"licensed",evidenceReference:"contract:renewal-pending-2027",channels:["meta"],territories:["UG"],modelReleaseStatus:"verified"},"editor-latest"));
 assert.equal(pending.status,201);assert.equal(pending.body.passport.status,"pending_review");
 const assurance=await editor.api.handle(req("POST",base+"/"+campaign.id+"/assurance",{expectedWorkspaceRevision:pending.body.workspaceRevision,assetId:"asset-1",rightsConfirmed:true,channel:"meta",territory:"UG"},"editor-latest"));
 assert.equal(assurance.status,201);assert.equal(assurance.body.report.status,"blocked");
 assert.equal(assurance.body.report.rightsPassportId,pending.body.passport.id);
 assert.equal(assurance.body.report.checks.find(item=>item.code==="ASSET_RIGHTS_PASSPORT").severity,"block");
});


test("campaign production readiness is a read-only preflight and reports exact blockers without spending or publishing",async()=>{
 const {h,campaign,revision}=await seeded();
 const matrix=await h.api.handle(req("POST",base+"/"+campaign.id+"/variants",{expectedWorkspaceRevision:revision,axes:{hooks:["Hook A"]}}));
 const variant=matrix.body.variants[0];
 const approved=await h.api.handle(req("POST",base+"/"+campaign.id+"/reviews",{expectedWorkspaceRevision:matrix.body.workspaceRevision,variantId:variant.id,decision:"approved_for_production"}));
 const beforeSaves=h.saves;
 const result=await h.api.handle(req("GET",base+"/"+campaign.id+"/readiness"));
 assert.equal(result.status,200);
 assert.equal(result.body.readiness.variantCount,1);
 assert.equal(result.body.readiness.readyForQuoteCount,0);
 const readiness=result.body.readiness.variants[0];
 assert.equal(readiness.readyForQuote,false);
 assert.equal(readiness.status,"blocked");
 assert.ok(readiness.blockers.some(item=>item.code==="CAMPAIGN_ROUTING_RECOMMENDATION_REQUIRED"));
 assert.ok(readiness.blockers.some(item=>item.code==="CAMPAIGN_CREATIVE_ASSURANCE_REQUIRED"));
 assert.equal(result.body.providerCalls,0);
 assert.equal(result.body.creditsReserved,0);
 assert.equal(result.body.creditsDeducted,0);
 assert.equal(result.body.published,false);
 assert.deepEqual(result.body.sideEffects,[]);
 assert.equal(h.saves,beforeSaves);
 assert.equal(h.rev,approved.body.workspaceRevision);
});

test("campaign source assets block quote readiness before customer acceptance until private input resolution is connected",async()=>{
 const {h,campaign,revision}=await seeded();
 const matrix=await h.api.handle(req("POST",base+"/"+campaign.id+"/variants",{expectedWorkspaceRevision:revision,axes:{hooks:["Source asset campaign"]},sourceAssetIds:["asset-1"]}));
 assert.equal(matrix.status,201);
 const variant=matrix.body.variants[0];
 const approved=await h.api.handle(req("POST",base+"/"+campaign.id+"/reviews",{expectedWorkspaceRevision:matrix.body.workspaceRevision,variantId:variant.id,decision:"approved_for_production"}));
 assert.equal(approved.status,200);
 const beforeSaves=h.saves;
 const readiness=await h.api.handle(req("GET",base+"/"+campaign.id+"/readiness"));
 assert.equal(readiness.status,200);
 const item=readiness.body.readiness.variants.find(value=>value.variantId===variant.id);
 assert.equal(item.readyForQuote,false);
 assert.ok(item.blockers.some(value=>value.code==="CAMPAIGN_SOURCE_ASSET_ROLE_REQUIRED"));
 assert.equal(readiness.body.providerCalls,0);
 assert.equal(readiness.body.creditsReserved,0);
 assert.equal(readiness.body.creditsDeducted,0);
 assert.equal(readiness.body.published,false);
 assert.equal(h.saves,beforeSaves);
 assert.equal(h.rev,approved.body.workspaceRevision);
});

test("campaign production readiness is project-scoped and unknown campaigns are not exposed",async()=>{
 const {h,campaign}=await seeded();
 const before=structuredClone(h.doc);
 const viewer=harness({role:"viewer",actor:"viewer-1",document:h.doc,revision:h.rev});
 const result=await viewer.api.handle(req("GET",base+"/"+campaign.id+"/readiness",undefined,"viewer-1"));
 assert.equal(result.status,200);
 assert.equal(viewer.saves,0);
 assert.deepEqual(viewer.doc,before);
 const missing=await h.api.handle(req("GET",base+"/missing-campaign/readiness"));
 assert.equal(missing.status,404);
});


test("campaign quote issuance refuses incomplete readiness and never reserves credits",async()=>{
 const {h,campaign,revision}=await seeded();
 const matrix=await h.api.handle(req("POST",base+"/"+campaign.id+"/variants",{expectedWorkspaceRevision:revision,axes:{hooks:["Quote test"]}}));
 const variant=matrix.body.variants[0];
 const before=h.saves;
 const blocked=await h.api.handle(req("POST",base+"/"+campaign.id+"/quotes",{expectedWorkspaceRevision:matrix.body.workspaceRevision,variantId:variant.id,idempotencyKey:"quote-test-key-0001"}));
 assert.equal(blocked.status,409);
 assert.equal(blocked.body.error.code,"CAMPAIGN_QUOTE_PREFLIGHT_BLOCKED");
 assert.ok(blocked.body.error?.blockers?.length>0);
 assert.equal(h.saves,before);
});

test("campaign quote history is readable but quote creation requires a stable idempotency key",async()=>{
 const {h,campaign,revision}=await seeded();
 const missing=await h.api.handle(req("POST",base+"/"+campaign.id+"/quotes",{expectedWorkspaceRevision:revision,variantId:"variant-1"}));
 assert.equal(missing.status,400);
 assert.equal(missing.body.error.code,"CAMPAIGN_QUOTE_INPUT_INVALID");
 const history=await h.api.handle(req("GET",base+"/"+campaign.id+"/quotes"));
 assert.equal(history.status,200);
 assert.deepEqual(history.body.quotes,[]);
 assert.equal(h.saves,1);
});


test("campaign quote acceptance binds the exact quote and records the atomic admission receipt",async()=>{
 const campaignId="campaign-accept-1",variantId="variant-accept-1",quoteId="quote-accept-1";
 const productionSnapshot={schemaVersion:1,scope:{projectId:project,campaignId,variantId,brandVersion:1,brandDigest:dna.versions[0].digest},generatedAt:"2026-12-22T00:00:00.000Z",campaign:{title:"Test campaign"},creativeDNA:{version:1,digest:dna.versions[0].digest,profile:{}},variant:{id:variantId,status:"approved_for_production",spec:{}},routing:{recommendationId:"routing-1",requirements:{},optimizeFor:"cost",selected:{quoteId:"provider-quote-1"}},assurance:{id:"assurance-1",status:"ready_for_human_approval"},rightsPassports:[]};
 const productionSnapshotHash=fingerprint(productionSnapshot);
 const quoteCore={id:quoteId,campaignId,variantId,projectId:project,customerId:owner,brandVersion:1,brandDigest:dna.versions[0].digest,productionSnapshot,productionSnapshotHash,
  routingRecommendationId:"routing-1",providerQuoteId:"provider-quote-1",provider:"runway",model:"gen4.5",
  customerPriceUsd:10,customerCredits:100,estimatedProviderCostUsd:3,paymentFeeUsd:0.3,supportReserveUsd:0.2,otherVariableCostUsd:0.4,
  estimatedContributionUsd:6.1,contributionMarginBps:6100,pricingPolicyVersion:"policy-v1",
  createdAt:"2026-12-22T00:00:00.000Z",expiresAt:"2026-12-22T00:30:00.000Z",
  status:"awaiting_customer_acceptance",idempotencyKey:"quote-issuance-key"};
 const quoteHash=fingerprint(quoteCore);
 const quote={...quoteCore,quoteHash};
 const document={creativeDNA:dna,projectNotes:{keep:true},campaignIntelligence:{
  campaigns:[{id:campaignId,brandVersion:1,brandDigest:dna.versions[0].digest,variants:[{id:variantId,status:"approved_for_production",spec:{}}]}],
  commercialQuotes:[quote],commercialQuoteAcceptances:[]
 }};
 let admissionCalls=0,stored=structuredClone(document),revision=4,saves=0;
 const repository={async getProject(){return{id:project};},async getProjectAccessRole(){return"owner";},
  async readWorkspaceDocument(){return{revision,document:structuredClone(stored)};},
  async saveWorkspaceDocument(userId,projectId,next,expected){if(expected!==revision)throw new WorkspaceRevisionConflictError(expected,revision);stored=structuredClone(next);revision++;saves++;return{revision};}};
 const api=createCorePostgresCampaignIntelligenceApi({repository,idFactory:()=>"new-id",clock:()=>new Date("2026-12-22T00:05:00.000Z"),
  admitCampaignQuote:async input=>{admissionCalls++;assert.equal(input.quoteHash,quoteHash);assert.equal(input.expectedCredits,100);assert.equal(input.productionSnapshotHash,productionSnapshotHash);assert.deepEqual(input.productionSnapshot,productionSnapshot);return{accepted:true,quoteHash,workflowRunId:"123e4567-e89b-42d3-a456-426614174001",jobId:"123e4567-e89b-42d3-a456-426614174002",creditReservationId:"123e4567-e89b-42d3-a456-426614174003",creditReservationKind:"campaign_customer_price",reservedCredits:100,availableCredits:900,providerReservationCount:1};}});
 const key="123e4567-e89b-42d3-a456-426614174099";
 const path=base+"/"+campaignId+"/quotes/"+quoteId+"/accept";
 const accepted=await api.handle(req("POST",path,{expectedWorkspaceRevision:4,quoteHash,idempotencyKey:key}));
 assert.equal(accepted.status,202);
 assert.equal(accepted.body.acceptance.status,"accepted_and_reserved");
 assert.equal(accepted.body.acceptance.reservedCredits,100);
 assert.equal(accepted.body.acceptance.creditReservationKind,"campaign_customer_price");
 assert.equal(saves,1);
 assert.equal(stored.campaignIntelligence.commercialQuotes[0].acceptance.idempotencyKey,key);
 assert.equal(stored.campaignIntelligence.commercialQuoteAcceptances.length,1);
 assert.equal(admissionCalls,1);
 const replay=await api.handle(req("POST",path,{expectedWorkspaceRevision:5,quoteHash,idempotencyKey:key}));
 assert.equal(replay.status,200,JSON.stringify(replay.body));
 assert.equal(replay.body.idempotentReplay,true);
 assert.equal(admissionCalls,1);
});

test("campaign quote acceptance rejects a fingerprint-consistent quote with unreconciled unit economics before reserving credits",async()=>{
 const campaignId="campaign-economics-invalid",variantId="variant-economics-invalid",quoteId="quote-economics-invalid";
 const productionSnapshot={schemaVersion:1,scope:{projectId:project,campaignId,variantId,brandVersion:1,brandDigest:dna.versions[0].digest},generatedAt:"2026-12-22T00:00:00.000Z",campaign:{title:"Test campaign"},creativeDNA:{version:1,digest:dna.versions[0].digest,profile:{}},variant:{id:variantId,status:"approved_for_production",spec:{}},routing:{recommendationId:"route",requirements:{},optimizeFor:"cost",selected:{quoteId:"provider-q"}},assurance:{id:"assurance-1",status:"ready_for_human_approval"},rightsPassports:[]};
 const productionSnapshotHash=fingerprint(productionSnapshot);
 const quoteCore={id:quoteId,campaignId,variantId,projectId:project,customerId:owner,brandVersion:1,brandDigest:dna.versions[0].digest,productionSnapshot,productionSnapshotHash,
  routingRecommendationId:"route",providerQuoteId:"provider-q",provider:"runway",model:"gen4.5",
  customerPriceUsd:10,customerCredits:100,estimatedProviderCostUsd:3,paymentFeeUsd:0.3,supportReserveUsd:0.2,otherVariableCostUsd:0.4,
  estimatedContributionUsd:6.5,contributionMarginBps:6500,pricingPolicyVersion:"policy-v1",
  createdAt:"2026-12-22T00:00:00.000Z",expiresAt:"2026-12-22T00:30:00.000Z",
  status:"awaiting_customer_acceptance",idempotencyKey:"quote-issuance-key"};
 const quoteHash=fingerprint(quoteCore),quote={...quoteCore,quoteHash};
 const document={creativeDNA:dna,projectNotes:{},campaignIntelligence:{campaigns:[{id:campaignId,brandVersion:1,brandDigest:dna.versions[0].digest,variants:[{id:variantId,status:"approved_for_production",spec:{}}]}],commercialQuotes:[quote],commercialQuoteAcceptances:[]}};
 let stored=structuredClone(document),revision=4,saves=0,admissionCalls=0;
 const repository={async getProject(){return{id:project};},async getProjectAccessRole(){return"owner";},async readWorkspaceDocument(){return{revision,document:structuredClone(stored)};},async saveWorkspaceDocument(userId,projectId,next,expected){if(expected!==revision)throw new WorkspaceRevisionConflictError(expected,revision);stored=structuredClone(next);revision++;saves++;return{revision};}};
 const api=createCorePostgresCampaignIntelligenceApi({repository,clock:()=>new Date("2026-12-22T00:05:00.000Z"),admitCampaignQuote:async()=>{admissionCalls++;throw new Error("Admission must not run for invalid quote economics.");}});
 const key="123e4567-e89b-42d3-a456-426614174099";
 const result=await api.handle(req("POST",base+"/"+campaignId+"/quotes/"+quoteId+"/accept",{expectedWorkspaceRevision:4,quoteHash,idempotencyKey:key}));
 assert.equal(result.status,409);
 assert.equal(result.body.error.code,"CAMPAIGN_QUOTE_ECONOMICS_INVALID");
 assert.equal(admissionCalls,0);
 assert.equal(saves,0);
 assert.equal(revision,4);
});

test("campaign quote acceptance rejects a provider-cost receipt even when its credit amount matches the retail quote",async()=>{
 const campaignId="campaign-credit-kind",variantId="variant-credit-kind",quoteId="quote-credit-kind";
 const productionSnapshot={schemaVersion:1,scope:{projectId:project,campaignId,variantId,brandVersion:1,brandDigest:dna.versions[0].digest},generatedAt:"2026-12-22T00:00:00.000Z",campaign:{title:"Test campaign"},creativeDNA:{version:1,digest:dna.versions[0].digest,profile:{}},variant:{id:variantId,status:"approved_for_production",spec:{}},routing:{recommendationId:"route",requirements:{},optimizeFor:"cost",selected:{quoteId:"provider-q"}},assurance:{id:"assurance-1",status:"ready_for_human_approval"},rightsPassports:[]};
 const productionSnapshotHash=fingerprint(productionSnapshot);
 const core={id:quoteId,campaignId,variantId,projectId:project,customerId:owner,brandVersion:1,brandDigest:dna.versions[0].digest,productionSnapshot,productionSnapshotHash,
  routingRecommendationId:"route",providerQuoteId:"provider-q",provider:"runway",model:"gen4.5",customerPriceUsd:5,customerCredits:50,
  estimatedProviderCostUsd:1,paymentFeeUsd:0,supportReserveUsd:0,estimatedContributionUsd:4,contributionMarginBps:8000,
  pricingPolicyVersion:"v1",createdAt:"2026-12-22T00:00:00.000Z",expiresAt:"2026-12-22T00:30:00.000Z",status:"awaiting_customer_acceptance",idempotencyKey:"quote-key"};
 const quoteHash=fingerprint(core),document={creativeDNA:dna,campaignIntelligence:{campaigns:[{id:campaignId,brandVersion:1,brandDigest:dna.versions[0].digest,variants:[{id:variantId,status:"approved_for_production",spec:{}}]}],commercialQuotes:[{...core,quoteHash}]}};
 let stored=structuredClone(document),revision=4,saves=0;
 const repository={async getProject(){return{id:project};},async getProjectAccessRole(){return"owner";},
  async readWorkspaceDocument(){return{revision,document:structuredClone(stored)};},
  async saveWorkspaceDocument(userId,projectId,next,expected){if(expected!==revision)throw new WorkspaceRevisionConflictError(expected,revision);stored=structuredClone(next);revision++;saves++;return{revision};}};
 const api=createCorePostgresCampaignIntelligenceApi({repository,clock:()=>new Date("2026-12-22T00:05:00.000Z"),
  admitCampaignQuote:async()=>({accepted:true,quoteHash,workflowRunId:"123e4567-e89b-42d3-a456-426614174001",jobId:"123e4567-e89b-42d3-a456-426614174002",creditReservationId:"123e4567-e89b-42d3-a456-426614174003",creditReservationKind:"provider_cost",reservedCredits:50,availableCredits:900,providerReservationCount:1})});
 const result=await api.handle(req("POST",base+"/"+campaignId+"/quotes/"+quoteId+"/accept",{expectedWorkspaceRevision:4,quoteHash,idempotencyKey:"123e4567-e89b-42d3-a456-426614174098"}));
 assert.equal(result.status,503);
 assert.equal(result.body.error.code,"CAMPAIGN_QUOTE_ADMISSION_RECEIPT_INVALID");
 assert.equal(saves,0,"an incorrectly classified reservation must never be recorded as accepted");
});

test("campaign quote acceptance fails closed without atomic admission and rejects changed quote fingerprints",async()=>{
 const campaignId="campaign-accept-2",variantId="variant-accept-2",quoteId="quote-accept-2";
 const productionSnapshot={schemaVersion:1,scope:{projectId:project,campaignId,variantId,brandVersion:1,brandDigest:dna.versions[0].digest},generatedAt:"2026-12-22T00:00:00.000Z",campaign:{title:"Test campaign"},creativeDNA:{version:1,digest:dna.versions[0].digest,profile:{}},variant:{id:variantId,status:"approved_for_production",spec:{}},routing:{recommendationId:"route",requirements:{},optimizeFor:"cost",selected:{quoteId:"provider-q"}},assurance:{id:"assurance-1",status:"ready_for_human_approval"},rightsPassports:[]};
 const productionSnapshotHash=fingerprint(productionSnapshot);
 const core={id:quoteId,campaignId,variantId,projectId:project,customerId:owner,brandVersion:1,brandDigest:dna.versions[0].digest,productionSnapshot,productionSnapshotHash,
  routingRecommendationId:"route",providerQuoteId:"provider-q",provider:"runway",model:"gen4.5",customerPriceUsd:5,customerCredits:50,
  estimatedProviderCostUsd:1,paymentFeeUsd:0,supportReserveUsd:0,estimatedContributionUsd:4,contributionMarginBps:8000,
  pricingPolicyVersion:"v1",createdAt:"2026-12-22T00:00:00.000Z",expiresAt:"2026-12-22T00:30:00.000Z",status:"awaiting_customer_acceptance",idempotencyKey:"quote-key"};
 const hash=fingerprint(core);
 const document={creativeDNA:dna,campaignIntelligence:{campaigns:[{id:campaignId,brandVersion:1,brandDigest:dna.versions[0].digest,variants:[{id:variantId,status:"approved_for_production",spec:{}}]}],commercialQuotes:[{...core,quoteHash:hash}]}};
 let stored=structuredClone(document),revision=4,saves=0;
 const repository={async getProject(){return{id:project};},async getProjectAccessRole(){return"owner";},
  async readWorkspaceDocument(){return{revision,document:structuredClone(stored)};},
  async saveWorkspaceDocument(userId,projectId,next,expected){if(expected!==revision)throw new WorkspaceRevisionConflictError(expected,revision);stored=structuredClone(next);revision++;saves++;return{revision};}};
 const api=createCorePostgresCampaignIntelligenceApi({repository,clock:()=>new Date("2026-12-22T00:05:00.000Z")});
 const path=base+"/"+campaignId+"/quotes/"+quoteId+"/accept";
 const key="123e4567-e89b-42d3-a456-426614174098";
 const blocked=await api.handle(req("POST",path,{expectedWorkspaceRevision:4,quoteHash:hash,idempotencyKey:key}));
 assert.equal(blocked.status,503);
 assert.equal(blocked.body.error.code,"CAMPAIGN_QUOTE_ADMISSION_NOT_CONFIGURED");
 assert.equal(saves,0);
 stored={...document,campaignIntelligence:{...document.campaignIntelligence,commercialQuotes:[{...core,customerPriceUsd:99,quoteHash:hash}]}};
 const invalid=await api.handle(req("POST",path,{expectedWorkspaceRevision:4,quoteHash:hash,idempotencyKey:key}));
 assert.equal(invalid.status,409);
 assert.equal(invalid.body.error.code,"CAMPAIGN_QUOTE_FINGERPRINT_INVALID");
 assert.equal(saves,0);
});


test("campaign readiness distinguishes quote eligibility from actual workflow admission readiness",async()=>{
 const {h,campaign,revision}=await seeded();
 const blocked=harness({document:h.doc,revision:h.rev});
 const unavailable=await blocked.api.handle(req("GET",base+"/"+campaign.id+"/readiness"));
 assert.equal(unavailable.status,200);
 assert.equal(unavailable.body.readiness.productionAdmission.ready,false);
 assert.equal(unavailable.body.readiness.productionAdmission.status,"blocked");
 assert.ok(unavailable.body.readiness.productionAdmission.blockers.some(item=>item.code==="CAMPAIGN_WORKFLOW_ADMISSION_NOT_CONFIGURED"));
 assert.equal(unavailable.body.readiness.readyForProductionAdmissionCount,0);
 assert.equal(unavailable.body.providerCalls,0);
 assert.equal(unavailable.body.creditsReserved,0);
 assert.equal(unavailable.body.published,false);
 const ready=harness({document:h.doc,revision:h.rev,resolveProductionAdmissionReadiness:async()=>({ready:true,blockers:[]})});
 const verified=await ready.api.handle(req("GET",base+"/"+campaign.id+"/readiness"));
 assert.equal(verified.status,200);
 assert.equal(verified.body.readiness.productionAdmission.ready,true);
 assert.equal(verified.body.readiness.productionAdmission.status,"ready");
 assert.deepEqual(verified.body.readiness.productionAdmission.blockers,[]);
 assert.equal(ready.saves,0);
});


test("customer quote freezes the exact approved campaign, brand, variant, assurance and routing evidence",async()=>{
 const campaignId="campaign-snapshot-1",variantId="variant-snapshot-1";
 const selected={quoteId:"provider-quote-snapshot-1",quoteExpiresAt:"2026-12-22T00:30:00.000Z",providerId:"runway",modelId:"gen4.5",
  customerPriceUsd:10,customerCredits:100,estimatedProviderCostUsd:3,paymentFeeUsd:0.3,supportReserveUsd:0.2,otherVariableCostUsd:0.4,
  estimatedContributionUsd:6.1,contributionMarginBps:6100,pricingPolicyVersion:"policy-v1"};
 const campaign={id:campaignId,title:"Holiday launch",objective:"sales",audience:"SMBs",productOrService:"Creative production",offer:"Launch package",primaryCta:"Start now",
  brandVersion:1,brandDigest:dna.versions[0].digest,variants:[{id:variantId,sequence:1,status:"approved_for_production",spec:{hooks:["Save time"],sourceAssetIds:[]}}]};
 const routing={id:"routing-snapshot-1",campaignId,variantId,brandVersion:1,brandDigest:dna.versions[0].digest,status:"recommendation_only",decisionStatus:"selected",
  optimizeFor:"cost",requirements:{durationSeconds:15,resolution:"720p",aspectRatio:"9:16"},selected};
 const assurance={id:"assurance-snapshot-1",campaignId,variantId,brandVersion:1,brandDigest:dna.versions[0].digest,
  status:"ready_for_human_approval",counts:{blocked:0},checks:[],createdAt:"2026-12-22T00:00:00.000Z"};
 const document={creativeDNA:dna,campaignIntelligence:{campaigns:[campaign],routingRecommendations:[routing],assuranceReports:[assurance],rightsPassports:[],commercialQuotes:[],commercialQuoteAcceptances:[]}};
 const h=harness({document});
 const result=await h.api.handle(req("POST",base+"/"+campaignId+"/quotes",{expectedWorkspaceRevision:4,variantId,idempotencyKey:"quote-snapshot-key-0001"}));
 assert.equal(result.status,201,JSON.stringify(result.body));
 const quote=result.body.quote;
 assert.equal(quote.productionSnapshotHash,fingerprint(quote.productionSnapshot));
 assert.equal(quote.productionSnapshot.schemaVersion,1);
 assert.equal(quote.productionSnapshot.scope.projectId,project);
 assert.equal(quote.productionSnapshot.scope.campaignId,campaignId);
 assert.equal(quote.productionSnapshot.scope.variantId,variantId);
 assert.equal(quote.productionSnapshot.creativeDNA.digest,dna.versions[0].digest);
 assert.deepEqual(quote.productionSnapshot.variant.spec,campaign.variants[0].spec);
 assert.equal(quote.productionSnapshot.routing.selected.quoteId,selected.quoteId);
 assert.equal(quote.productionSnapshot.assurance.id,assurance.id);
 assert.equal(quote.customerCredits,100);
 assert.equal(quote.estimatedProviderCostUsd,3);
 assert.equal(quote.paymentFeeUsd,0.3);
 assert.equal(quote.supportReserveUsd,0.2);
 assert.equal(quote.otherVariableCostUsd,0.4);
 assert.equal(quote.estimatedContributionUsd,6.1);
 assert.equal(quote.contributionMarginBps,6100);
});

test("campaign performance economics never labels media contribution as net profit",async()=>{
 const {h,campaign,revision}=await seeded();
 const matrix=await h.api.handle(req("POST",base+"/"+campaign.id+"/variants",{expectedWorkspaceRevision:revision,axes:{hooks:["No-spend case"]}}));
 const variant=matrix.body.variants[0];
 const csv=["platform,campaign_id,variant_id,report_start,report_end,attribution_window_days,impressions,clicks,spend_usd,conversions,revenue_usd",
  `meta,${campaign.id},${variant.id},2026-12-01,2026-12-07,7,100,5,0,2,10`].join("\n");
 const imported=await h.api.handle(req("POST",base+"/"+campaign.id+"/performance/import",{expectedWorkspaceRevision:matrix.body.workspaceRevision,csv}));
 assert.equal(imported.status,201);
 assert.equal(imported.body.report.metrics.revenueAfterMediaSpendUsd,10);
 assert.equal(imported.body.report.metrics.revenueAfterMediaSpendMarginBps,10000);
 assert.equal(imported.body.report.metrics.roas,null);
 assert.equal(imported.body.report.economicsScope.isNetProfit,false);
 assert.ok(imported.body.insights[0].caveat.includes("not net profit"));
});

test("campaign creation compiles inherited project memory into a reviewable creative strategy",async()=>{
 const approvedLearning={
  id:"learning-brief-1",status:"approved",approvedBy:owner,
  approvedAt:"2026-12-10T00:00:00.000Z",expiresAt:"2027-06-08T00:00:00.000Z",
  campaignId:"prior-campaign",insightId:"insight-1",sourceReportId:"report-1",sourcePlatform:"meta",
  sourcePeriod:{start:"2026-12-01",end:"2026-12-07"},metric:"conversionRate",value:2.4,
  confidence:"high",creativeElements:{hook:["Problem first"]}
 };
 const h=harness({document:{creativeDNA:dna,projectNotes:{keep:true},campaignIntelligence:{approvedLearnings:[approvedLearning]}}});
 const result=await h.api.handle(req("POST",base,createBody()));
 assert.equal(result.status,201);
 const strategy=result.body.campaign.creativeStrategy;
 assert.equal(strategy.status,"ready_for_human_review");
 assert.equal(strategy.measurement.primaryFocus,"purchases_or_purchase_value");
 assert.equal(strategy.learningHypotheses.length,1);
 assert.equal(strategy.learningHypotheses[0].sourceReportId,"report-1");
 assert.equal(strategy.experimentDesign.importedObservationalDataIsDirectionalOnly,true);
 assert.equal(strategy.humanReview.requiredBeforeProduction,true);
 assert.equal(result.body.campaign.inheritedLearningIds.includes("learning-brief-1"),true);
 assert.equal(result.body.campaign.status,"draft");
});


test("campaign production blueprint is persisted, replay-safe and never submits paid work",async()=>{
 const {h,campaign,revision}=await seeded();
 const path=base+"/"+campaign.id+"/production-blueprint";
 const result=await h.api.handle(req("POST",path,{expectedWorkspaceRevision:revision}));
 assert.equal(result.status,201,JSON.stringify(result.body));
 assert.equal(result.body.productionBlueprint.source.campaignId,campaign.id);
 assert.equal(result.body.productionBlueprint.storyboard.sceneCount,6);
 assert.equal(result.body.productionBlueprint.productionReadiness.providerSubmitted,false);
 assert.equal(result.body.providerCalls,0);
 assert.equal(result.body.creditsReserved,0);
 assert.equal(result.body.creditsDeducted,0);
 assert.equal(result.body.published,false);
 assert.equal(h.doc.campaignIntelligence.campaigns[0].productionBlueprint.id,result.body.productionBlueprint.id);
 const replay=await h.api.handle(req("POST",path,{expectedWorkspaceRevision:result.body.workspaceRevision}));
 assert.equal(replay.status,200);
 assert.equal(replay.body.unchanged,true);
 assert.equal(replay.body.productionBlueprint.id,result.body.productionBlueprint.id);
 assert.equal(h.saves,2);
 const read=await h.api.handle(req("GET",path));
 assert.equal(read.status,200);
 assert.equal(read.body.productionBlueprint.id,result.body.productionBlueprint.id);
});

test("campaign production blueprint requires the exact pinned brand and workspace revision",async()=>{
 const {h,campaign,revision}=await seeded();
 const stale=await h.api.handle(req("POST",base+"/"+campaign.id+"/production-blueprint",{expectedWorkspaceRevision:revision-1}));
 assert.equal(stale.status,409);
 const changed=harness({document:{creativeDNA:{versions:[]},campaignIntelligence:{campaigns:[campaign]}}});
 const denied=await changed.api.handle(req("POST",base+"/"+campaign.id+"/production-blueprint",{expectedWorkspaceRevision:4}));
 assert.equal(denied.status,409);
 assert.equal(denied.body.error.code,"CAMPAIGN_BRAND_SNAPSHOT_STALE");
 assert.equal(changed.saves,0);
});


test("campaign production timeline is persisted without replacing existing timelines and replays idempotently",async()=>{
 const {h,campaign,revision}=await seeded();
 const blueprint=await h.api.handle(req("POST",base+"/"+campaign.id+"/production-blueprint",{expectedWorkspaceRevision:revision}));
 assert.equal(blueprint.status,201);
 const priorTimeline={id:"existing-timeline",projectId:project,name:"Keep this edit",revision:2,tracks:[],markers:[],metadata:{keep:true}};
 h.doc.timelineDocuments={"existing-timeline":priorTimeline};
 const path=base+"/"+campaign.id+"/production-timeline";
 const created=await h.api.handle(req("POST",path,{expectedWorkspaceRevision:h.rev}));
 assert.equal(created.status,201,JSON.stringify(created.body));
 assert.equal(created.body.productionTimeline.timeline.projectId,project);
 assert.equal(created.body.productionTimeline.timeline.metadata.campaignProduction.campaignId,campaign.id);
 assert.equal(created.body.productionTimeline.timeline.metadata.storyboardPlan.scenes.length,6);
 assert.equal(created.body.productionTimeline.timeline.markers.length,6);
 assert.deepEqual(h.doc.timelineDocuments["existing-timeline"],priorTimeline);
 const timelineId=created.body.productionTimeline.timelineId;
 assert.ok(h.doc.timelineDocuments[timelineId]);
 const replay=await h.api.handle(req("POST",path,{expectedWorkspaceRevision:h.rev}));
 assert.equal(replay.status,200);
 assert.equal(replay.body.unchanged,true);
 assert.equal(replay.body.productionTimeline.timelineId,timelineId);
 assert.equal(Object.keys(h.doc.timelineDocuments).length,2);
 const read=await h.api.handle(req("GET",path));
 assert.equal(read.status,200);
 assert.equal(read.body.productionTimeline.timelineId,timelineId);
});

test("campaign production timeline requires a saved blueprint, current workspace revision and editable project role",async()=>{
 const {h,campaign,revision}=await seeded();
 const missing=await h.api.handle(req("POST",base+"/"+campaign.id+"/production-timeline",{expectedWorkspaceRevision:revision}));
 assert.equal(missing.status,409);
 assert.equal(missing.body.error.code,"CAMPAIGN_PRODUCTION_BLUEPRINT_REQUIRED");
 const blueprint=await h.api.handle(req("POST",base+"/"+campaign.id+"/production-blueprint",{expectedWorkspaceRevision:revision}));
 const stale=await h.api.handle(req("POST",base+"/"+campaign.id+"/production-timeline",{expectedWorkspaceRevision:blueprint.body.workspaceRevision-1}));
 assert.equal(stale.status,409);
 const viewer=harness({role:"viewer",document:{...h.doc}});
 const denied=await viewer.api.handle(req("POST",base+"/"+campaign.id+"/production-timeline",{expectedWorkspaceRevision:viewer.rev}));
 assert.equal(denied.status,403);
});


test("campaign production timeline rejects a stale brief or changed pinned brand lineage",async()=>{
 const {h,campaign,revision}=await seeded();
 const blueprint=await h.api.handle(req("POST",base+"/"+campaign.id+"/production-blueprint",{expectedWorkspaceRevision:revision}));
 assert.equal(blueprint.status,201);
 h.doc.campaignIntelligence.campaigns[0].audience="A changed audience after blueprint approval";
 const stale=await h.api.handle(req("POST",base+"/"+campaign.id+"/production-timeline",{expectedWorkspaceRevision:h.rev}));
 assert.equal(stale.status,409);
 assert.equal(stale.body.error.code,"CAMPAIGN_PRODUCTION_BLUEPRINT_STALE");
 assert.equal(h.saves,2);
 assert.equal(Object.keys(h.doc.timelineDocuments||{}).length,0);
});


test("campaign timeline binds the actual cloud timeline receipt and safely reopens it on replay",async()=>{
 const {h,campaign,revision}=await seeded();
 const blueprint=await h.api.handle(req("POST",base+"/"+campaign.id+"/production-blueprint",{expectedWorkspaceRevision:revision}));
 const path=base+"/"+campaign.id+"/production-timeline";
 const created=await h.api.handle(req("POST",path,{expectedWorkspaceRevision:blueprint.body.workspaceRevision}));
 assert.equal(created.status,201);
 const cloudTimelineId="00000000-0000-4000-8000-000000000123";
 const bound=await h.api.handle(req("POST",path,{expectedWorkspaceRevision:created.body.workspaceRevision,cloudTimelineId}));
 assert.equal(bound.status,200);
 assert.equal(bound.body.productionTimeline.cloudTimelineId,cloudTimelineId);
 const replay=await h.api.handle(req("POST",path,{expectedWorkspaceRevision:bound.body.workspaceRevision}));
 assert.equal(replay.status,200);
 assert.equal(replay.body.productionTimeline.cloudTimelineId,cloudTimelineId);
 const read=await h.api.handle(req("GET",path));
 assert.equal(read.body.productionTimeline.cloudTimelineId,cloudTimelineId);
 const invalid=await h.api.handle(req("POST",path,{expectedWorkspaceRevision:bound.body.workspaceRevision,cloudTimelineId:"not-a-uuid"}));
 assert.equal(invalid.status,400);
 assert.equal(invalid.body.error.code,"CLOUD_TIMELINE_ID_INVALID");
});
