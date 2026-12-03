import test from "node:test";
import assert from "node:assert/strict";
import {appendCampaignPerformanceSnapshot,currencyMinorUnitDigits,parseCampaignMoneyToMinor,readCampaignPerformanceLedger,summarizeCampaignPerformance} from "./campaign-performance-ledger.ts";
const row={campaignName:"Summer launch",variantId:"variant-reels-a",channel:"instagram_reels",source:"meta",sourceRecordId:"meta-row-001",periodStart:"2026-11-01",periodEnd:"2026-11-07",currency:"USD",impressions:10000,clicks:450,conversions:30,adSpendMinor:50000,productionCostMinor:15000,grossRevenueMinor:240000,refundsMinor:10000,attributionModel:"platform_reported",attributionWindow:"7d_click"};
test("parses monetary amounts into integer minor units including zero-decimal UGX",()=>{
 assert.equal(parseCampaignMoneyToMinor("125.75","USD"),12575);assert.equal(parseCampaignMoneyToMinor("125000","UGX"),125000);assert.equal(currencyMinorUnitDigits("JPY"),0);
 assert.throws(()=>parseCampaignMoneyToMinor("125.5","UGX"),/decimal place/);assert.throws(()=>parseCampaignMoneyToMinor("1.234","USD"),/decimal place/);
});
test("appends a bounded, validated and deduplicated performance snapshot",()=>{
 const metadata=appendCampaignPerformanceSnapshot({},row,{createdAt:"2026-12-04T10:00:00.000Z",idFactory:()=>"snapshot-1"});
 assert.equal(readCampaignPerformanceLedger(metadata).length,1);assert.equal(readCampaignPerformanceLedger(metadata)[0].id,"snapshot-1");
 assert.throws(()=>appendCampaignPerformanceSnapshot(metadata,row,{idFactory:()=>"snapshot-2"}),/already been imported/);
});
test("rejects invalid reporting periods and currency codes while preserving source-reported counts and refunds",()=>{
 assert.throws(()=>appendCampaignPerformanceSnapshot({}, {...row,periodEnd:"2026-10-31"},{idFactory:()=>"a"}),/reporting period/);
 assert.equal(readCampaignPerformanceLedger(appendCampaignPerformanceSnapshot({}, {...row,clicks:10001},{idFactory:()=>"b"}))[0].clicks,10001);
 assert.throws(()=>appendCampaignPerformanceSnapshot({}, {...row,currency:"US"},{idFactory:()=>"c"}),/ISO currency/);
 assert.equal(readCampaignPerformanceLedger(appendCampaignPerformanceSnapshot({}, {...row,grossRevenueMinor:1000,refundsMinor:2500},{idFactory:()=>"d"}))[0].refundsMinor,2500);
});
test("calculates campaign economics without mixing attribution models or currencies",()=>{
 const first=appendCampaignPerformanceSnapshot({},row,{createdAt:"2026-12-04T10:00:00.000Z",idFactory:()=>"a"});
 const second=appendCampaignPerformanceSnapshot(first,{...row,sourceRecordId:"meta-row-002",variantId:"variant-tiktok-b",adSpendMinor:25000,productionCostMinor:5000,grossRevenueMinor:120000,refundsMinor:0},{createdAt:"2026-12-04T10:01:00.000Z",idFactory:()=>"b"});
 const third=appendCampaignPerformanceSnapshot(second,{...row,sourceRecordId:"tt-row-001",source:"tiktok",currency:"USD",adSpendMinor:100000,grossRevenueMinor:500000,refundsMinor:0,attributionModel:"last_click"},{createdAt:"2026-12-04T10:02:00.000Z",idFactory:()=>"c"});
 const fourth=appendCampaignPerformanceSnapshot(third,{...row,sourceRecordId:"meta-row-ugx",currency:"UGX",adSpendMinor:100000,grossRevenueMinor:500000,refundsMinor:0},{createdAt:"2026-12-04T10:03:00.000Z",idFactory:()=>"d"});
 const groups=summarizeCampaignPerformance(readCampaignPerformanceLedger(fourth));
 assert.equal(groups.length,3);
 const usd=groups.find(g=>g.currency==="USD"&&g.source==="meta");
 assert.equal(groups.some(g=>g.currency==="USD"&&g.source==="tiktok"),true);assert.equal(groups.some(g=>g.currency==="UGX"&&g.source==="meta"),true);
 assert.equal(usd.snapshotCount,2);assert.equal(usd.impressions,20000);assert.equal(usd.clicks,900);assert.equal(usd.conversions,60);
 assert.equal(usd.netRevenueMinor,350000);assert.equal(usd.totalCostMinor,95000);assert.equal(usd.contributionProfitMinor,255000);
 assert.equal(usd.returnOnAdSpend,350000/75000);assert.equal(usd.clickThroughRatePercent,4.5);
});
test("returns null for undefined ratios instead of misleading zeroes",()=>{
 const metadata=appendCampaignPerformanceSnapshot({}, {...row,impressions:0,clicks:0,conversions:0,adSpendMinor:0,grossRevenueMinor:0,refundsMinor:0},{idFactory:()=>"zero"});
 const summary=summarizeCampaignPerformance(readCampaignPerformanceLedger(metadata))[0];
 assert.equal(summary.clickThroughRatePercent,null);assert.equal(summary.costPerClickMinor,null);assert.equal(summary.returnOnAdSpend,null);
});
