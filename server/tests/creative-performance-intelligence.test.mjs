import test from "node:test";
import assert from "node:assert/strict";
import { analyzeCreativePerformance, createCreativePerformanceSnapshot } from "../../src/core/creative-performance-intelligence.ts";
import { parseCampaignPerformanceCsv } from "../../src/core/campaign-performance-import.ts";
const creative=(overrides={})=>({
 creativeId:"ad-a",creativeName:"Hook A",campaignId:"c1",campaignName:"Spring launch",currency:"USD",
 impressions:12000,reach:3000,frequency:4,clicks:240,spend:120,conversions:8,revenue:360,
 videoViews3Seconds:1200,videoViews25Percent:300,videoViews50Percent:180,videoViews100Percent:100,
 averageWatchTimeSeconds:2.1,clickThroughRatePercent:2,costPerAcquisition:15,returnOnAdSpend:3,...overrides
});
const snapshot=(revision,start,end,creatives,overrides={})=>({
 revision,importedAt:end+"T23:00:00.000Z",periodStart:start,periodEnd:end,currency:"USD",creatives,...overrides
});
test("detects fatigue only when high frequency and falling CTR are supported by prior-period evidence",()=>{
 const previous=snapshot(1,"2026-11-01","2026-11-07",[creative({impressions:10000,reach:5000,frequency:2,clickThroughRatePercent:3,costPerAcquisition:10,spend:100,conversions:10,returnOnAdSpend:2,videoViews3Seconds:null,videoViews25Percent:null,videoViews100Percent:null})]);
 const current=snapshot(2,"2026-11-08","2026-11-14",[creative()]);
 const result=analyzeCreativePerformance(current,[previous]);
 const insight=result.insights.find(item=>item.creativeId==="ad-a");
 assert.equal(result.status,"ready");
 assert.ok(insight?.signals.includes("creative_fatigue"));
 assert.ok(insight?.signals.includes("hook_drop_off"));
 assert.ok(insight?.signals.includes("mid_video_drop_off"));
 assert.ok(insight?.signals.includes("low_completion"));
 assert.ok(insight?.recommendations.some(item=>/controlled refresh/i.test(item)));
 assert.equal(result.summary.fatigueSignals,1);
 assert.match(result.caveat,/not causal attribution/i);
});
test("does not infer fatigue from a single period or high frequency alone",()=>{
 const current=snapshot(2,"2026-11-08","2026-11-14",[creative({videoViews3Seconds:null,videoViews25Percent:null,videoViews100Percent:null})]);
 const result=analyzeCreativePerformance(current);
 const insight=result.insights[0];
 assert.ok(insight.signals.includes("frequency_watch"));
 assert.equal(insight.signals.includes("creative_fatigue"),false);
});
test("matches creative history by stable id and refuses currency mismatch or overlapping periods",()=>{
 const current=snapshot(2,"2026-11-08","2026-11-14",[creative()]);
 const prior=snapshot(1,"2026-11-01","2026-11-07",[creative({creativeName:"Renamed hook"})]);
 assert.equal(analyzeCreativePerformance(current,[prior]).previousRevision,1);
 assert.equal(analyzeCreativePerformance(current,[{...prior,currency:"UGX"}]).status,"currency_mismatch");
 assert.equal(analyzeCreativePerformance(current,[{...prior,periodStart:"2026-11-07",periodEnd:"2026-11-10"}]).status,"period_overlap");
});
test("withholds low-sample creative recommendations and reports the threshold",()=>{
 const current=snapshot(3,"2026-11-08","2026-11-14",[creative({impressions:999})]);
 const result=analyzeCreativePerformance(current,[],{minimumImpressions:1000});
 assert.equal(result.status,"insufficient_data");
 assert.equal(result.summary.insufficientSample,1);
 assert.equal(result.insights.length,0);
});
test("does not treat generic video views as three-second hook retention",()=>{
 const current=snapshot(3,"2026-11-08","2026-11-14",[creative({videoViews3Seconds:null,videoViews:500,videoViews25Percent:100})]);
 const result=analyzeCreativePerformance(current);
 assert.equal(result.insights[0].signals.includes("hook_drop_off"),false);
 assert.equal(result.insights[0].signals.includes("mid_video_drop_off"),false);
});
test("validates snapshot metrics and bounded thresholds",()=>{
 const current=snapshot(3,"2026-11-08","2026-11-14",[creative()]);
 assert.throws(()=>analyzeCreativePerformance({...current,creatives:[creative({spend:-1})]}),/invalid/i);
 assert.throws(()=>analyzeCreativePerformance(current,[],{minimumImpressions:0}),/thresholds/i);
 assert.throws(()=>analyzeCreativePerformance(current,Array.from({length:501},(_,i)=>snapshot(i,"2026-11-01","2026-11-07",[]))),/500 valid snapshots/i);
});

test("connects the existing CSV import output directly to the creative diagnostics engine",()=>{
 const imported=parseCampaignPerformanceCsv([
  "Campaign ID,Campaign Name,Ad ID,Ad Name,Date Start,Date Stop,Impressions,Reach,Clicks,Spend,Conversions,Revenue,3-second video plays,Video plays at 25%,Video plays at 100%,Currency",
  "c1,Spring,a1,First-frame hook,2026-11-08,2026-11-14,10000,3000,120,80,4,240,1200,300,80,USD"
 ].join("\n"),"2026-11-15T10:00:00.000Z");
 const report=analyzeCreativePerformance(createCreativePerformanceSnapshot(imported,4));
 assert.equal(report.status,"ready");
 assert.equal(report.summary.analyzed,1);
 assert.ok(report.insights[0].signals.includes("hook_drop_off"));
 assert.ok(report.insights[0].signals.includes("frequency_watch"));
});
