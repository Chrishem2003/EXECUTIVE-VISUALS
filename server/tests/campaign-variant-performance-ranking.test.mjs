import test from "node:test";
import assert from "node:assert/strict";
import {rankCampaignVariantPerformance} from "../campaign-variant-performance-ranking.mjs";

const campaign={id:"campaign-1",objective:"sales",variants:[
 {id:"v1",title:"Hook A",spec:{hooks:["Fast setup"]}},
 {id:"v2",title:"Hook B",spec:{hooks:["Save time"]}},
 {id:"v3",title:"Hook C",spec:{hooks:["Better quality"]}}
]};
const row=(variantId,overrides={})=>({platform:"meta",variantId,reportStart:"2026-11-01",reportEnd:"2026-11-07",attributionWindowDays:7,
 impressions:12000,clicks:600,spendUsd:100,conversions:40,revenueUsd:500,...overrides});
const report=(id,rows,extra={})=>({id,campaignId:campaign.id,sourceName:"Meta report",rows,...extra});

test("ranks only adequately sampled variants in the same report cohort using objective-aligned ROAS",()=>{
 const result=rankCampaignVariantPerformance(campaign,[report("r1",[
  row("v1",{spendUsd:100,revenueUsd:400}),row("v2",{spendUsd:100,revenueUsd:600}),
  row("v3",{spendUsd:100,revenueUsd:300})
 ])]);
 assert.equal(result.length,1);
 assert.equal(result[0].status,"ranked");
 assert.equal(result[0].primaryMetric.key,"roas");
 assert.deepEqual(result[0].variants.filter(x=>x.eligible).map(x=>[x.variantId,x.rank,x.observation]),[
  ["v2",1,"observed_leader"],["v1",2,"observed_comparator"],["v3",3,"observed_comparator"]
 ]);
 assert.match(result[0].caveats.join(" "),/not proof of causal lift/);
});

test("never compares variants from different reports, platforms, periods or attribution windows",()=>{
 const result=rankCampaignVariantPerformance(campaign,[
  report("r1",[row("v1")]),
  report("r2",[row("v2")]),
  report("r3",[row("v1",{platform:"tiktok"}),row("v2",{platform:"tiktok",reportStart:"2026-11-08",reportEnd:"2026-11-14"})]),
  report("r4",[row("v1",{attributionWindowDays:1}),row("v2",{attributionWindowDays:7})])
 ]);
 assert.ok(result.every(item=>item.status==="single_variant"));
});

test("withholds ranking when sample thresholds are not met",()=>{
 const result=rankCampaignVariantPerformance(campaign,[report("r1",[
  row("v1",{impressions:900,clicks:20,conversions:3}),row("v2",{impressions:850,clicks:18,conversions:2})
 ])]);
 assert.equal(result[0].status,"insufficient_evidence");
 assert.ok(result[0].variants.every(item=>item.rank===null&&item.exclusionReason==="minimum_sample_threshold_not_met"));
});

test("requires two eligible variants and does not promote a single eligible candidate",()=>{
 const result=rankCampaignVariantPerformance(campaign,[report("r1",[
  row("v1"),row("v2",{impressions:100,clicks:2,conversions:0})
 ])]);
 assert.equal(result[0].status,"insufficient_comparable_variants");
 assert.equal(result[0].variants.find(item=>item.variantId==="v1").rank,null);
});

test("uses CTR for awareness, CPC for traffic and CPA for lead acquisition",()=>{
 const rows=[row("v1",{impressions:10000,clicks:300,spendUsd:60,conversions:20,revenueUsd:0}),
  row("v2",{impressions:10000,clicks:500,spendUsd:60,conversions:20,revenueUsd:0})];
 const awareness=rankCampaignVariantPerformance({...campaign,objective:"awareness"},[report("a",rows)]);
 assert.equal(awareness[0].primaryMetric.key,"ctr");
 assert.equal(awareness[0].variants[0].variantId,"v2");
 const traffic=rankCampaignVariantPerformance({...campaign,objective:"traffic"},[report("t",rows)]);
 assert.equal(traffic[0].primaryMetric.key,"cpc");
 assert.equal(traffic[0].variants[0].variantId,"v2");
 const leads=rankCampaignVariantPerformance({...campaign,objective:"leads"},[report("l",rows)]);
 assert.equal(leads[0].primaryMetric.key,"cpa");
 assert.equal(leads[0].variants[0].variantId,"v1");
});

test("flags duplicate variant rows and keeps tied leaders at the same rank",()=>{
 const duplicate=rankCampaignVariantPerformance(campaign,[report("dup",[row("v1"),row("v1"),row("v2")])]);
 assert.equal(duplicate[0].status,"duplicate_variant_rows");
 assert.ok(duplicate[0].variants.every(item=>item.rank===null));
 const tied=rankCampaignVariantPerformance(campaign,[report("tie",[row("v1"),row("v2"),row("v3",{revenueUsd:100})])]);
 assert.equal(tied[0].variants.find(item=>item.variantId==="v1").rank,1);
 assert.equal(tied[0].variants.find(item=>item.variantId==="v2").rank,1);
});

test("ignores corrupt, unknown-variant and cross-campaign rows and bounds report input",()=>{
 const result=rankCampaignVariantPerformance(campaign,[
  report("r1",[row("unknown"),row("v1",{clicks:99999}),row("v2"),row("v3",{platform:"untrusted-platform"})]),
  {...report("foreign",[row("v1"),row("v2")]),campaignId:"other"}
 ]);
 assert.equal(result.length,1);
 assert.equal(result[0].status,"single_variant");
 assert.throws(()=>rankCampaignVariantPerformance(campaign,new Array(1001).fill({})),/1,000/);
 assert.throws(()=>rankCampaignVariantPerformance({...campaign,objective:"unknown"},[]),/objective/);
});
