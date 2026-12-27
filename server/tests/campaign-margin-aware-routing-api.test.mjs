import test from "node:test";
import assert from "node:assert/strict";
import {createCorePostgresCampaignIntelligenceApi} from "../core-postgres-campaign-intelligence-api.mjs";

const owner="owner-1",project="project-1",base="/api/core-postgres/projects/"+project+"/campaigns";
const profile={brandName:"Northstar",voice:{tone:"clear"},assetReferences:[]};
const document={creativeDNA:{versions:[{id:"brand-v1",version:1,status:"approved",digest:"a".repeat(64),profile}]}};
const measured={sampleCount:10,measuredAt:"2026-12-20T12:00:00.000Z",evidenceReference:"campaign-routing-api:test"};
const candidate={
 providerId:"runway",modelId:"seedance",providerAvailability:"enabled",modelAvailability:"enabled",adapterState:"ready",
 capabilities:{textToVideo:true,imageToVideo:true,videoToVideo:false,videoEdit:false,videoExtend:false,videoReframe:false,nativeAudio:false,seed:true,resolutions:["720p"],aspectRatios:["9:16"]},
 constraints:{minDurationSeconds:4,maxDurationSeconds:15},
 estimate:{amount:4,currency:"USD",billable:false,settlementEligible:false,pricingDate:"2026-12-20",pricingSource:"https://pricing.example.com/runway"},
 customerQuote:{quoteId:"quote-api-1",expiresAt:"2026-12-26T12:20:00.000Z",customerPriceUsd:10,customerCredits:500,providerCostUsd:4,rateCardVersion:"2026-12-v1",rateCardFingerprint:"a".repeat(64),pricingPolicyVersion:"customer-pricing-v1",paymentFeeUsd:0.2,supportReserveUsd:0.1,otherVariableCostUsd:0.1,
  rateCardSnapshot:{provider:"runway",model:"seedance",currency:"USD",version:"2026-12-v1",billingUnit:"video_second",sourceType:"provider_pricing",verificationStatus:"source_linked",sourceReference:"official price list",sourceUrl:"https://pricing.example.com/runway",sourceCheckedAt:"2026-12-20T00:00:00.000Z",sourceFingerprint:"a".repeat(64),effectiveFrom:"2026-12-01T00:00:00.000Z",effectiveTo:null,verifiedAt:"2026-12-20T00:00:00.000Z",sourceFreshnessMaxDays:30,rates:{videoSecondMinor:10}}},
 qualityScore:0.9,qualityEvidence:{...measured,qualityScore:0.9},failureRate:0.05,reliabilityEvidence:{...measured,failureRate:0.05},
 observedLatencyMs:4500,latencyEvidence:{...measured,observedLatencyMs:4500}
};
function harness({resolver=async()=>({candidates:[candidate],minimumContributionMarginBps:2500})}={}){
 let doc=structuredClone(document),revision=4,sequence=0,saves=0,resolverCalls=0;
 const repository={
  async getProject(userId,projectId){assert.equal(userId,owner);assert.equal(projectId,project);return{id:project};},
  async getProjectAccessRole(userId,projectId){assert.equal(userId,owner);assert.equal(projectId,project);return"owner";},
  async readWorkspaceDocument(){return{projectId:project,revision,document:structuredClone(doc)};},
  async saveWorkspaceDocument(userId,projectId,next,expected){assert.equal(expected,revision);doc=structuredClone(next);revision++;saves++;return{projectId,revision,document:structuredClone(doc)};}
 };
 const api=createCorePostgresCampaignIntelligenceApi({
  repository,idFactory:()=> "id-"+(++sequence),clock:()=>new Date("2026-12-26T12:00:00.000Z"),
  resolveRoutingCandidates:async args=>{resolverCalls++;return resolver(args);}
 });
 return{api,get doc(){return doc;},get revision(){return revision;},get saves(){return saves;},get resolverCalls(){return resolverCalls;}};
}
const req=(method,path,body)=>({method,path,user:{id:owner},readJson:async()=>body});
async function approvedVariant(h){
 const created=await h.api.handle(req("POST",base,{expectedWorkspaceRevision:h.revision,title:"Holiday launch",objective:"sales",brandVersion:1}));
 assert.equal(created.status,201);
 const campaignId=created.body.campaign.id;
 const matrix=await h.api.handle(req("POST",base+"/"+campaignId+"/variants",{expectedWorkspaceRevision:created.body.workspaceRevision,axes:{hooks:["Save time"]}}));
 assert.equal(matrix.status,201);
 const variant=matrix.body.variants[0];
 const reviewed=await h.api.handle(req("POST",base+"/"+campaignId+"/reviews",{expectedWorkspaceRevision:matrix.body.workspaceRevision,variantId:variant.id,decision:"approved_for_production"}));
 assert.equal(reviewed.status,200);
 return{campaignId,variantId:variant.id,revision:reviewed.body.workspaceRevision};
}

test("campaign routing persists an advisory recommendation under the tenant workspace",async()=>{
 const h=harness(),{campaignId,variantId,revision}=await approvedVariant(h);
 const result=await h.api.handle(req("POST",base+"/"+campaignId+"/routing",{
  expectedWorkspaceRevision:revision,variantId,optimizeFor:"cost",requirements:{durationSeconds:10,resolution:"720p",aspectRatio:"9:16"},
  customerQuote:{customerPriceUsd:0.01,rateCardSnapshot:{provider:"attacker"}}
 }));
 assert.equal(result.status,201);
 assert.equal(result.body.recommendation.decisionStatus,"selected");
 assert.equal(result.body.recommendation.selected.modelKey,"runway:seedance");
 assert.equal(result.body.recommendation.status,"recommendation_only");
 assert.equal(result.body.providerCalls,0);
 assert.equal(result.body.creditsReserved,0);
 assert.equal(result.body.creditsDeducted,0);
 assert.equal(result.body.published,false);
 assert.equal(h.resolverCalls,1);
 assert.equal(h.doc.campaignIntelligence.routingRecommendations.length,1);
 assert.equal(h.doc.campaignIntelligence.campaigns[0].routingRecommendationIds.length,1);
 const listed=await h.api.handle(req("GET",base+"/"+campaignId+"/routing"));
 assert.equal(listed.status,200);
 assert.equal(listed.body.recommendations[0].selected.quoteId,"quote-api-1");
});

test("campaign routing requires a reviewed variant and never calls the resolver for unapproved work",async()=>{
 const h=harness();
 const created=await h.api.handle(req("POST",base,{expectedWorkspaceRevision:h.revision,title:"Holiday launch",objective:"sales",brandVersion:1}));
 const campaignId=created.body.campaign.id;
 const matrix=await h.api.handle(req("POST",base+"/"+campaignId+"/variants",{expectedWorkspaceRevision:created.body.workspaceRevision,axes:{hooks:["Draft hook"]}}));
 const result=await h.api.handle(req("POST",base+"/"+campaignId+"/routing",{expectedWorkspaceRevision:matrix.body.workspaceRevision,variantId:matrix.body.variants[0].id}));
 assert.equal(result.status,409);
 assert.equal(result.body.error.code,"CAMPAIGN_ROUTING_APPROVAL_REQUIRED");
 assert.equal(h.resolverCalls,0);
 assert.equal(h.saves,2);
});

test("campaign routing is idempotent for the same still-current quote and rejects untrusted requirements",async()=>{
 const h=harness(),{campaignId,variantId,revision}=await approvedVariant(h);
 const first=await h.api.handle(req("POST",base+"/"+campaignId+"/routing",{expectedWorkspaceRevision:revision,variantId}));
 assert.equal(first.status,201);
 const second=await h.api.handle(req("POST",base+"/"+campaignId+"/routing",{expectedWorkspaceRevision:first.body.workspaceRevision,variantId}));
 assert.equal(second.status,200);
 assert.equal(second.body.unchanged,true);
 assert.equal(h.doc.campaignIntelligence.routingRecommendations.length,1);
 const invalid=await h.api.handle(req("POST",base+"/"+campaignId+"/routing",{expectedWorkspaceRevision:second.body.workspaceRevision,variantId,requirements:{providerCostUsd:0.001}}));
 assert.equal(invalid.status,400);
 assert.equal(invalid.body.error.code,"CAMPAIGN_ROUTING_REQUIREMENTS_INVALID");
});


test("server-side quote and evidence resolver errors fail closed without persisting a recommendation",async()=>{
 const h=harness({resolver:async()=>{throw Object.assign(new Error("pricing evidence unavailable"),{code:"CAMPAIGN_ROUTING_EVIDENCE_NOT_CONFIGURED"});}});
 const {campaignId,variantId,revision}=await approvedVariant(h);
 const result=await h.api.handle(req("POST",base+"/"+campaignId+"/routing",{
  expectedWorkspaceRevision:revision,variantId,optimizeFor:"cost",requirements:{durationSeconds:10,resolution:"720p"}
 }));
 assert.equal(result.status,503);
 assert.equal(result.body.error.code,"CAMPAIGN_ROUTING_EVIDENCE_NOT_CONFIGURED");
 assert.equal(h.doc.campaignIntelligence.routingRecommendations.length,0);
 assert.equal(h.saves,3);
});
