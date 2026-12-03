import test from "node:test";
import assert from "node:assert/strict";
import {analyzeCampaignExperiment,type CampaignExperimentConfig} from "./campaign-experiment-intelligence.ts";
import type {CampaignPerformanceSnapshot} from "./campaign-performance-ledger.ts";
const config:CampaignExperimentConfig={campaignName:"Spring launch",hypothesis:"A clearer opening hook increases click-through rate.",variable:"Opening 3-second hook",controlVariantId:"control",treatmentVariantId:"treatment",source:"meta",currency:"USD",attributionModel:"platform_reported",attributionWindow:"7d_click",periodStart:"2026-11-01",periodEnd:"2026-11-07",metric:"ctr",randomizedSplitConfirmed:true,singleVariableConfirmed:true};
function row(variantId:string,impressions:number,clicks:number,conversions:number):CampaignPerformanceSnapshot{return {schemaVersion:1,id:variantId,createdAt:"2026-12-04T10:00:00.000Z",campaignName:"Spring launch",variantId,channel:"instagram_reels",source:"meta",sourceRecordId:variantId,periodStart:"2026-11-01",periodEnd:"2026-11-07",currency:"USD",impressions,clicks,conversions,adSpendMinor:10000,productionCostMinor:2000,grossRevenueMinor:50000,refundsMinor:0,attributionModel:"platform_reported",attributionWindow:"7d_click"};}
test("identifies a statistically significant treatment uplift only with isolated randomized rate tests",()=>{
 const analysis=analyzeCampaignExperiment([row("control",10000,500,40),row("treatment",10000,900,70)],config,"2026-12-04T11:00:00.000Z");
 assert.equal(analysis.status,"treatment_wins");assert.ok((analysis.pValue??1)<0.05);assert.equal(analysis.confidenceLevel,95);assert.ok(analysis.differenceInterval);
});
test("does not claim a winner without randomized non-overlapping audience confirmation",()=>{
 const analysis=analyzeCampaignExperiment([row("control",10000,500,40),row("treatment",10000,900,70)],{...config,randomizedSplitConfirmed:false});
 assert.equal(analysis.status,"not_randomized");assert.equal(analysis.pValue,null);
});
test("does not claim significance when more than one variable changed",()=>{
 const analysis=analyzeCampaignExperiment([row("control",10000,500,40),row("treatment",10000,900,70)],{...config,singleVariableConfirmed:false});
 assert.equal(analysis.status,"not_isolated");assert.equal(analysis.pValue,null);
});
test("does not declare a winner from underpowered samples",()=>{
 const analysis=analyzeCampaignExperiment([row("control",500,20,2),row("treatment",500,30,3)],config);
 assert.equal(analysis.status,"insufficient_sample");assert.equal(analysis.pValue,null);
});
test("keeps financial metric comparisons directional without false significance",()=>{
 const analysis=analyzeCampaignExperiment([row("control",10000,500,40),row("treatment",10000,900,70)],{...config,metric:"net_roas"});
 assert.equal(analysis.status,"directional_only");assert.equal(analysis.pValue,null);
});
test("rejects incomparable variants, different variant IDs and invalid periods",()=>{
 assert.equal(analyzeCampaignExperiment([row("control",10000,500,40)],config).status,"no_data");
 assert.throws(()=>analyzeCampaignExperiment([], {...config,treatmentVariantId:"control"}),/two different/);
 assert.throws(()=>analyzeCampaignExperiment([], {...config,periodStart:"bad"}),/date range/);
});
test("does not combine different source, currency or attribution windows",()=>{
 const other={...row("treatment",10000,900,70),source:"tiktok" as const};
 assert.equal(analyzeCampaignExperiment([row("control",10000,500,40),other],config).status,"no_data");
});

test("warns when the experiment reporting window is shorter than a full week",()=>{
 const analysis=analyzeCampaignExperiment([row("control",10000,500,40),row("treatment",10000,900,70)],config);
 assert.ok(analysis.warnings.some(item=>item.includes("shorter than seven days")));
});
