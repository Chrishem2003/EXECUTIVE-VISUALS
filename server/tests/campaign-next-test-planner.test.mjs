import test from "node:test";
import assert from "node:assert/strict";
import {buildCampaignNextTestPlan} from "../campaign-next-test-planner.mjs";

const campaign={id:"campaign-1",objective:"sales"};
const cohort=(overrides={})=>({
 reportId:"report-1",sourceName:"Meta weekly report",platform:"meta",reportStart:"2026-11-01",reportEnd:"2026-11-07",
 attributionWindowDays:7,objective:"sales",primaryMetric:{key:"roas",label:"Return on ad spend",direction:"higher"},
 status:"ranked",variants:[
  {variantId:"v1",variantName:"Hook A",rank:1,eligible:true,evidenceLevel:"directional",creativeElements:{hooks:["Fast setup"],ctas:["Buy now"]},metrics:{roas:5,impressions:12000,clicks:600,conversions:40}},
  {variantId:"v2",variantName:"Hook B",rank:2,eligible:true,evidenceLevel:"directional",creativeElements:{hooks:["Save time"],ctas:["Learn more"]},metrics:{roas:4,impressions:12000,clicks:600,conversions:40}}
 ],...overrides
});

test("creates one-dimension human-review hypotheses from comparable ranked variants",()=>{
 const result=buildCampaignNextTestPlan(campaign,[cohort()]);
 assert.equal(result.status,"recommendations_available");
 assert.equal(result.recommendations.length,2);
 assert.deepEqual(result.recommendations.map(item=>item.dimension),["ctas","hooks"]);
 assert.ok(result.recommendations.every(item=>item.decision==="human_review_required"&&item.execution==="not_created"));
 assert.equal(result.recommendations.find(item=>item.dimension==="hooks").observedMetricDifferencePercent,25);
 assert.equal(result.providerCalls,0);
 assert.equal(result.creditsReserved,0);
 assert.equal(result.creditsDeducted,0);
 assert.equal(result.published,false);
});

test("withholds plans for insufficient, tied or single-variant evidence",()=>{
 const insufficient=cohort({status:"insufficient_evidence"});
 const tied=cohort({variants:cohort().variants.map(item=>({...item,rank:1}))});
 const single=cohort({variants:[cohort().variants[0]]});
 const result=buildCampaignNextTestPlan(campaign,[insufficient,tied,single]);
 assert.equal(result.recommendations.length,0);
 assert.equal(result.withheld.length,3);
 assert.ok(result.withheld.some(item=>item.reason==="insufficient_evidence"));
 assert.ok(result.withheld.some(item=>item.reason==="unique_observed_leader_required"));
 assert.ok(result.withheld.some(item=>item.reason==="ranked_comparator_required"));
});

test("does not infer a test when supported creative elements do not differ",()=>{
 const same=cohort({variants:cohort().variants.map(item=>({...item,creativeElements:{hooks:["Same"],ctas:["Same"]}}))});
 const result=buildCampaignNextTestPlan(campaign,[same]);
 assert.equal(result.status,"no_actionable_hypotheses");
 assert.equal(result.withheld[0].reason,"no_supported_creative_element_difference");
});

test("ignores malformed, foreign-objective and unsupported creative fields",()=>{
 const foreign=cohort({objective:"awareness"});
 const unsupported=cohort({variants:cohort().variants.map(item=>({...item,creativeElements:{secretPrompt:"different"}}))});
 const result=buildCampaignNextTestPlan(campaign,[foreign,unsupported,null]);
 assert.equal(result.recommendations.length,0);
 assert.equal(result.withheld.length,1);
});


test("withholds recommendations when the second-place cohort is tied",()=>{
 const tiedComparators=cohort({variants:[
  ...cohort().variants,
  {...cohort().variants[1],variantId:"v3",variantName:"Hook C",creativeElements:{hooks:["Different third hook"],ctas:["Shop now"]}}
 ]});
 const result=buildCampaignNextTestPlan(campaign,[tiedComparators]);
 assert.equal(result.recommendations.length,0);
 assert.equal(result.withheld.length,1);
 assert.equal(result.withheld[0].reason,"unique_ranked_comparator_required");
});




test("reports positive improvement for lower-is-better metrics",()=>{
 const lowerIsBetter=cohort({
  primaryMetric:{key:"cpa",label:"Cost per acquisition",direction:"lower"},
  variants:cohort().variants.map((item,index)=>({...item,metrics:{...item.metrics,cpa:index===0?2:4}}))
 });
 const result=buildCampaignNextTestPlan(campaign,[lowerIsBetter]);
 assert.equal(result.recommendations.length,2);
 assert.ok(result.recommendations.every(item=>item.observedMetricDifferencePercent===50));
});

test("withholds hypotheses when the primary metric is missing or invalid",()=>{
 const missing=cohort({variants:cohort().variants.map(item=>({...item,metrics:{...item.metrics,roas:undefined}}))});
 const invalid=cohort({variants:cohort().variants.map((item,index)=>({...item,metrics:{...item.metrics,roas:index===0?5:Infinity}}))});
 const unsupported=cohort({primaryMetric:{key:"roas",label:"Return on ad spend",direction:"unknown"}});
 const result=buildCampaignNextTestPlan(campaign,[missing,invalid,unsupported]);
 assert.equal(result.recommendations.length,0);
 assert.equal(result.withheld.length,3);
 assert.equal(result.withheld.filter(item=>item.reason==="primary_metric_unavailable").length,2);
 assert.equal(result.withheld.filter(item=>item.reason==="primary_metric_direction_unsupported").length,1);
});

test("omits percentage improvement when the comparator baseline is zero",()=>{
 const zeroBaseline=cohort({variants:cohort().variants.map((item,index)=>({...item,metrics:{...item.metrics,roas:index===0?1:0}}))});
 const result=buildCampaignNextTestPlan(campaign,[zeroBaseline]);
 assert.equal(result.recommendations.length,2);
 assert.ok(result.recommendations.every(item=>item.observedMetricDifferencePercent===null));
});

test("bounds inputs and rejects missing campaign identity",()=>{
 assert.throws(()=>buildCampaignNextTestPlan({},[]),/identity/);
 assert.throws(()=>buildCampaignNextTestPlan(campaign,new Array(1001)),/1,000/);
});
