import test from "node:test";
import assert from "node:assert/strict";
import {createCorePostgresCampaignIntelligenceApi} from "../core-postgres-campaign-intelligence-api.mjs";
import {WorkspaceRevisionConflictError} from "../core-postgres-project-repository.mjs";

const owner="owner-1",project="project-1",campaignId="campaign-1",planRecordId="plan-record-1";
const base="/api/core-postgres/projects/"+project+"/campaigns/"+campaignId+"/creative-experiments";
const plan={
 id:planRecordId,planId:"exp-stable-1",campaignId,status:"approved_for_experiment_brief",
 source:{snapshotRevision:3},sourceReportId:"report-1",
 measurement:{primaryMetric:"conversionRate",guardrails:["costPerAcquisition","returnOnAdSpend"]}
};
const arm=(overrides={})=>({
 impressions:2000,conversions:20,reportingDays:8,currency:"USD",attributionWindowDays:7,attributionModel:"last_click",
 metrics:{conversionRate:2,costPerAcquisition:10,returnOnAdSpend:2},
 economics:{revenueMinor:50000,mediaSpendMinor:10000,providerCostMinor:3000,paymentFeesMinor:500,refundsMinor:500,otherVariableCostsMinor:1000},
 ...overrides
});
const body={control:arm(),treatment:arm({
 metrics:{conversionRate:2.2,costPerAcquisition:9.5,returnOnAdSpend:2.1},
 economics:{revenueMinor:60000,mediaSpendMinor:10000,providerCostMinor:3000,paymentFeesMinor:500,refundsMinor:500,otherVariableCostsMinor:1000}
})};
function harness({role="owner",planValue=plan,latestRevision=3,revision=9}={}){
 let doc={campaignIntelligence:{
  campaigns:[{id:campaignId,objective:"sales"}],
  creativePerformanceReports:[{id:"report-1",campaignId,snapshot:{revision:latestRevision}}],
  creativeExperimentPlans:[structuredClone(planValue)],
  creativeExperimentOutcomes:[]
 }},rev=revision,saves=0;
 const repository={
  async getProject(){return{id:project};},
  async getProjectAccessRole(){return role;},
  async readWorkspaceDocument(){return{projectId:project,revision:rev,document:structuredClone(doc)};},
  async saveWorkspaceDocument(_user,_project,next,expected){
   if(expected!==rev)throw new WorkspaceRevisionConflictError(expected,rev);
   doc=structuredClone(next);rev++;saves++;return{projectId:project,revision:rev,document:structuredClone(doc)};
  }
 };
 return {api:createCorePostgresCampaignIntelligenceApi({repository,idFactory:()=>"outcome-1",clock:()=>new Date("2026-12-31T00:00:00.000Z")}),
  get doc(){return doc;},get rev(){return rev;},get saves(){return saves;}};
}
const req=(method,path,payload,actor=owner)=>({method,path,user:{id:actor},readJson:async()=>payload});
const postBody=(expectedWorkspaceRevision=9)=>({expectedWorkspaceRevision,...body});

test("persists a measured outcome against an approved, current experiment and exposes it on GET",async()=>{
 const h=harness();
 const saved=await h.api.handle(req("POST",base+"/"+planRecordId+"/outcome",postBody()));
 assert.equal(saved.status,201);
 assert.equal(saved.body.outcome.result.status,"directional_treatment_favored");
 assert.equal(saved.body.outcome.planId,plan.planId);
 assert.equal(saved.body.providerCalls,0);
 assert.equal(saved.body.creditsCharged,0);
 assert.equal(saved.body.budgetChanges,0);
 assert.equal(saved.body.published,false);
 assert.equal(h.doc.campaignIntelligence.creativeExperimentOutcomes.length,1);
 const read=await h.api.handle(req("GET",base,{}));
 assert.equal(read.status,200);
 assert.equal(read.body.outcomes.length,1);
 assert.equal(read.body.outcomes[0].result.decision.winnerDeclared,false);
});

test("replays an identical outcome request idempotently after a lost response",async()=>{
 const h=harness();
 const first=await h.api.handle(req("POST",base+"/"+planRecordId+"/outcome",postBody()));
 const replay=await h.api.handle(req("POST",base+"/"+planRecordId+"/outcome",postBody()));
 assert.equal(first.status,201);
 assert.equal(replay.status,200);
 assert.equal(replay.body.unchanged,true);
 assert.equal(h.saves,1);
 assert.equal(h.doc.campaignIntelligence.creativeExperimentOutcomes.length,1);
});

test("rejects unapproved plans and stale source evidence without saving",async()=>{
 const draft=harness({planValue:{...plan,status:"draft_for_human_review"}});
 const denied=await draft.api.handle(req("POST",base+"/"+planRecordId+"/outcome",postBody()));
 assert.equal(denied.status,409);
 assert.equal(denied.body.error.code,"CREATIVE_EXPERIMENT_PLAN_NOT_APPROVED");
 const stale=harness({latestRevision:4});
 const staleResult=await stale.api.handle(req("POST",base+"/"+planRecordId+"/outcome",postBody()));
 assert.equal(staleResult.status,409);
 assert.equal(staleResult.body.error.code,"CREATIVE_EXPERIMENT_EVIDENCE_STALE");
 assert.equal(stale.saves,0);
});

test("rejects malformed arms and viewers without persisting outcomes",async()=>{
 const h=harness();
 const invalid=await h.api.handle(req("POST",base+"/"+planRecordId+"/outcome",{expectedWorkspaceRevision:9,control:{},treatment:arm()}));
 assert.equal(invalid.status,400);
 assert.equal(invalid.body.error.code,"CREATIVE_EXPERIMENT_OUTCOME_INVALID");
 const viewer=harness({role:"viewer"});
 const forbidden=await viewer.api.handle(req("POST",base+"/"+planRecordId+"/outcome",postBody()));
 assert.equal(forbidden.status,403);
 assert.equal(viewer.saves,0);
});

test("requires workspace revision on outcome writes",async()=>{
 const h=harness();
 const invalid=await h.api.handle(req("POST",base+"/"+planRecordId+"/outcome",{...body}));
 assert.equal(invalid.status,400);
 assert.equal(invalid.body.error.code,"WORKSPACE_REVISION_REQUIRED");
});

test("rejects invalid options and oversized measurement payloads",async()=>{
 const h=harness();
 const badOptions=await h.api.handle(req("POST",base+"/"+planRecordId+"/outcome",{...postBody(),options:"fast"}));
 assert.equal(badOptions.status,400);
 assert.equal(badOptions.body.error.code,"CREATIVE_EXPERIMENT_OPTIONS_INVALID");
 const oversized=await h.api.handle(req("POST",base+"/"+planRecordId+"/outcome",{
  expectedWorkspaceRevision:9,control:{...arm(),untrustedPayload:"x".repeat(70*1024)},treatment:arm()
 }));
 assert.equal(oversized.status,413);
 assert.equal(oversized.body.error.code,"CREATIVE_EXPERIMENT_OUTCOME_PAYLOAD_TOO_LARGE");
 assert.equal(h.saves,0);
});

test("requires exact source report identity even when snapshot revision numbers match",async()=>{
 const h=harness();
 h.api= h.api;
 const altered=harness();
 const state=altered.doc.campaignIntelligence;
 state.creativePerformanceReports[0].id="replacement-report";
 const stale=await altered.api.handle(req("POST",base+"/"+planRecordId+"/outcome",postBody()));
 assert.equal(stale.status,409);
 assert.equal(stale.body.error.code,"CREATIVE_EXPERIMENT_EVIDENCE_STALE");
 assert.equal(altered.saves,0);
});
