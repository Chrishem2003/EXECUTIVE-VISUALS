import test from "node:test";
import assert from "node:assert/strict";
import {parseCampaignPerformanceCsv} from "./campaign-performance-csv.ts";
import {appendCampaignPerformanceSnapshots,readCampaignPerformanceLedger} from "./campaign-performance-ledger.ts";
const header="campaignName,variantId,channel,source,sourceRecordId,periodStart,periodEnd,currency,impressions,clicks,conversions,adSpend,productionCost,grossRevenue,refunds,attributionModel,attributionWindow";
test("parses quoted campaign names, multiple rows and decimal currencies",()=>{
 const csv=header+'\n"Summer, launch",reels-1,instagram_reels,meta,row-1,2026-11-01,2026-11-07,USD,10000,450,30,500,150,2400,100,platform_reported,7d_click\nSummer launch,tiktok-2,tiktok,tiktok,row-2,2026-11-01,2026-11-07,UGX,8000,320,18,50000,12000,350000,0,last_click,1d_click';
 const rows=parseCampaignPerformanceCsv(csv);
 assert.equal(rows.length,2);assert.equal(rows[0].campaignName,"Summer, launch");assert.equal(rows[0].adSpendMinor,50000);assert.equal(rows[1].adSpendMinor,50000);assert.equal(rows[1].currency,"UGX");
});
test("supports escaped quotes, commas and embedded newlines inside quoted fields",()=>{
 const csv=header+'\n"Summer ""launch""\nphase 2",reels-1,instagram_reels,meta,row-1,2026-11-01,2026-11-07,USD,100,5,1,10,2,40,0,platform_reported,7d_click';
 const rows=parseCampaignPerformanceCsv(csv);assert.equal(rows[0].campaignName,'Summer "launch" phase 2');
});
test("uses explicit defaults for omitted optional source and attribution columns",()=>{
 const csv="campaignName,variantId,channel,periodStart,periodEnd,currency,impressions,clicks,conversions,adSpend,grossRevenue\nLaunch,one,tiktok,2026-11-01,2026-11-01,USD,100,4,1,5,20";
 const rows=parseCampaignPerformanceCsv(csv,{source:"tiktok",attributionModel:"last_click",attributionWindow:"7d_click"});
 assert.equal(rows[0].source,"tiktok");assert.equal(rows[0].attributionModel,"last_click");assert.equal(rows[0].productionCostMinor,0);
});
test("rejects malformed quoting, duplicate or missing headers, malformed rows and invalid money with row numbers",()=>{
 assert.throws(()=>parseCampaignPerformanceCsv(header+'\n"unfinished,row,meta,row,2026-11-01,2026-11-01,USD,1,1,1,1,1,1,0,platform_reported,7d_click'),/quoted field/);
 assert.throws(()=>parseCampaignPerformanceCsv("campaignName,campaign_name\nA,B"),/duplicate columns/);
 assert.throws(()=>parseCampaignPerformanceCsv("campaignName,variantId\nA,B"),/missing required columns/);
 assert.throws(()=>parseCampaignPerformanceCsv(header+'\nLaunch,one,tiktok,meta,row,2026-11-01,2026-11-01,USD,100,4,1,not-money,0,20,0,platform_reported,7d_click'),/Row 2: ad spend/);
});
test("imports parsed rows atomically and rejects duplicate source report IDs",()=>{
 const rows=parseCampaignPerformanceCsv(header+'\nLaunch,one,tiktok,meta,row-1,2026-11-01,2026-11-01,USD,100,4,1,5,2,20,0,platform_reported,7d_click\nLaunch,two,tiktok,meta,row-2,2026-11-01,2026-11-01,USD,200,8,2,10,3,40,0,platform_reported,7d_click');
 const metadata=appendCampaignPerformanceSnapshots({},rows,{createdAt:"2026-12-04T10:00:00.000Z",idFactory:index=>"csv-"+index});
 assert.equal(readCampaignPerformanceLedger(metadata).length,2);
 assert.throws(()=>appendCampaignPerformanceSnapshots(metadata,[rows[0]],{idFactory:()=>"duplicate"}),/already been imported/);
});

test("accepts correctly grouped numeric values and rejects malformed grouping or trailing quote content",()=>{
 const csv=header+'\nLaunch,one,tiktok,meta,row-1,2026-11-01,2026-11-01,USD,"10,000","450","30","1,234.50","150.00","2,400.00","100.00",platform_reported,7d_click';
 const row=parseCampaignPerformanceCsv(csv)[0];
 assert.equal(row.impressions,10000);assert.equal(row.adSpendMinor,123450);assert.equal(row.grossRevenueMinor,240000);
 assert.throws(()=>parseCampaignPerformanceCsv(header+'\nLaunch,one,tiktok,meta,row-1,2026-11-01,2026-11-01,USD,"10,00",450,30,5,0,20,0,platform_reported,7d_click'),/valid comma thousands separators/);
 assert.throws(()=>parseCampaignPerformanceCsv(header+'\n"Launch"x,one,tiktok,meta,row-1,2026-11-01,2026-11-01,USD,100,4,1,5,0,20,0,platform_reported,7d_click'),/characters after a closing quote/);
});
