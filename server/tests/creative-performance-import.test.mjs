import test from "node:test";
import assert from "node:assert/strict";
import { parseCampaignPerformanceCsv } from "../../src/core/campaign-performance-import.ts";

test("imports ad-level creative metrics, computes frequency and weights watch time by plays",()=>{
 const csv=[
  "Campaign ID,Campaign Name,Ad ID,Ad Name,Date Start,Date Stop,Impressions,Reach,Link Clicks,Amount Spent,Website Purchases,Purchase Conversion Value,3-second video plays,Video plays at 25%,Video plays at 50%,Video plays at 100%,Average watch time seconds,Currency",
  "c1,Spring launch,a1,Hook A,2026-11-08,2026-11-10,10000,5000,250,125,10,600,4000,1600,800,400,3.5,USD",
  "c1,Spring launch,a1,Hook A,2026-11-11,2026-11-14,5000,3000,100,75,5,250,2000,600,250,100,2.5,USD",
  "c1,Spring launch,a2,Hook B,2026-11-08,2026-11-14,1000,900,20,20,1,50,100,20,10,2,1.2,USD"
 ].join("\n");
 const result=parseCampaignPerformanceCsv(csv,"2026-11-15T10:00:00.000Z");
 assert.equal(result.creatives.length,2);
 const first=result.creatives.find(item=>item.creativeId==="a1");
 assert.equal(first?.impressions,15000);
 assert.equal(first?.reach,null);
 assert.equal(first?.frequency,null);
 assert.equal(result.creatives.find(item=>item.creativeId==="a2")?.frequency,1000/900);
 assert.ok(result.warnings.some(item=>/reach and frequency are withheld/i.test(item)));
 assert.equal(first?.videoViews3Seconds,6000);
 assert.equal(first?.videoViews25Percent,2200);
 assert.ok(Math.abs((first?.averageWatchTimeSeconds||0)-(3.5*4000+2.5*2000)/6000)<1e-9);
 assert.equal(first?.costPerAcquisition,200/15);
 assert.equal(first?.returnOnAdSpend,850/200);
});
test("creative import clearly marks absent video and identifier dimensions",()=>{
 const result=parseCampaignPerformanceCsv("Impressions,Clicks,Spend,Conversions\n100,10,20,2\n");
 assert.deepEqual(result.creatives,[]);
 assert.ok(result.warnings.some(item=>/creative name\/ID/i.test(item)));
 const withCreative=parseCampaignPerformanceCsv("Ad ID,Impressions,Clicks,Spend,Conversions\na1,100,10,20,2");
 assert.ok(withCreative.warnings.some(item=>/hook and retention diagnostics/i.test(item)));
});
test("keeps blank optional engagement and reach fields unavailable instead of converting them to zero",()=>{
 const result=parseCampaignPerformanceCsv("Ad ID,Impressions,Clicks,Spend,Conversions,Reach,3-second video plays,Average watch time seconds\\na1,100,10,20,2,,,");
 assert.equal(result.creatives[0].reach,null);
 assert.equal(result.creatives[0].frequency,null);
 assert.equal(result.creatives[0].videoViews3Seconds,null);
 assert.equal(result.creatives[0].averageWatchTimeSeconds,null);
});
test("rejects negative video engagement and reach metrics",()=>{
 assert.throws(()=>parseCampaignPerformanceCsv("Ad ID,Impressions,Clicks,Spend,Conversions,Reach,3-second video plays\na1,100,10,2,1,-1,20"),/reach/i);
 assert.throws(()=>parseCampaignPerformanceCsv("Ad ID,Impressions,Clicks,Spend,Conversions,Reach,3-second video plays\na1,100,10,2,1,80,-20"),/videoViews3Seconds/i);
});
