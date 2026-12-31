import test from "node:test";
import assert from "node:assert/strict";
import {buildCreativeQualityTimelineMap} from "../creative-quality-timeline-map.mjs";
import {buildCreativeCorrectionPlans} from "../creative-correction-plans.mjs";
import {buildMediaQualityReport} from "../media-quality.mjs";

const time=value=>({value,rate:1});
const timeline={revision:7,frameRate:{numerator:24,denominator:1},tracks:[
 {id:"video-main",kind:"video",clips:[
  {id:"clip-a",assetId:"asset-a",timelineStart:time(0),duration:time(10),sourceRange:{start:time(5),duration:time(10)}},
  {id:"clip-b",assetId:"asset-a",timelineStart:time(20),duration:time(10),sourceRange:{start:time(15),duration:time(10)}},
  {id:"clip-other-asset",assetId:"asset-b",timelineStart:time(30),duration:time(10),sourceRange:{start:time(5),duration:time(10)}},
  {id:"clip-disabled",assetId:"asset-a",enabled:false,timelineStart:time(40),duration:time(10),sourceRange:{start:time(25),duration:time(10)}}
 ]}
]};
const report={findings:[{code:"SUSTAINED_BLACK_FRAME",severity:"warning",startSeconds:7,endSeconds:9,message:"Black frames detected."}],qualityGate:{recommendations:[{code:"SUSTAINED_BLACK_FRAME",action:"Inspect and repair unintended black frames."}]}};

test("maps source findings to the exact asset, timeline clip and frame interval",()=>{
 const result=buildCreativeQualityTimelineMap({report,timeline,sourceAssetId:"asset-a"});
 assert.equal(result.status,"mapped");
 assert.deepEqual(result.mappings.map(item=>({clipId:item.clipId,start:item.timelineRange.startFrame,end:item.timelineRange.endFrame})),[{clipId:"clip-a",start:48,end:96}]);
 assert.equal(result.mappings[0].suggestedAction,"Inspect and repair unintended black frames.");
 assert.equal(result.mappings[0].sourceRange.startSeconds,7);
 assert.equal(result.sourceAssetId,"asset-a");
});

test("does not attribute a finding to another asset with an overlapping source time range",()=>{
 const result=buildCreativeQualityTimelineMap({report,timeline,sourceAssetId:"asset-a"});
 assert.ok(result.mappings.every(item=>item.assetId==="asset-a"));
 assert.ok(!result.mappings.some(item=>item.clipId==="clip-other-asset"));
});

test("maps source intervals to their actual timeline position at constant playback speed",()=>{
 const fast={revision:8,frameRate:{numerator:24,denominator:1},tracks:[{id:"v",kind:"video",clips:[
  {id:"fast-clip",assetId:"asset-a",timelineStart:time(10),duration:time(5),speed:2,sourceRange:{start:time(5),duration:time(10)}}
 ]}]};
 const result=buildCreativeQualityTimelineMap({report,timeline:fast,sourceAssetId:"asset-a"});
 assert.equal(result.mappings[0].timelineRange.startSeconds,11);
 assert.equal(result.mappings[0].timelineRange.endSeconds,12);
 assert.equal(result.mappings[0].timelineRange.startFrame,264);
});

test("maps source intervals through piecewise-linear speed curves",()=>{
 const retimed={revision:9,frameRate:{numerator:24,denominator:1},tracks:[{id:"v",kind:"video",clips:[
  {id:"retimed-clip",assetId:"asset-a",timelineStart:time(0),duration:time(10),speed:1,speedCurve:[{timeSeconds:0,speed:1},{timeSeconds:10,speed:2}],sourceRange:{start:time(5),duration:time(15)}}
 ]}]};
 const result=buildCreativeQualityTimelineMap({report:{findings:[{code:"SUSTAINED_BLACK_FRAME",severity:"warning",startSeconds:10,endSeconds:14}]},timeline:retimed,sourceAssetId:"asset-a"});
 const mapped=result.mappings[0].timelineRange;
 assert.ok(Math.abs(mapped.startSeconds-4.1421)<0.001);
 assert.ok(Math.abs(mapped.endSeconds-6.7332)<0.001);
 assert.equal(mapped.startFrame,99);
 assert.equal(mapped.endFrame,162);
});

test("reused source intervals map to each matching occurrence of the requested asset",()=>{
 const result=buildCreativeQualityTimelineMap({report:{findings:[{code:"SUSTAINED_SILENCE",startSeconds:16,endSeconds:18}]},timeline,sourceAssetId:"asset-a"});
 assert.deepEqual(result.mappings.map(item=>item.clipId),["clip-b"]);
 assert.deepEqual(result.mappings[0].timelineRange,{startSeconds:21,endSeconds:23,startFrame:504,endFrame:552});
});

test("missing asset identity, untimed findings and unmatched ranges fail closed",()=>{
 const missingAsset=buildCreativeQualityTimelineMap({report,timeline});
 assert.equal(missingAsset.status,"source_asset_required");
 const result=buildCreativeQualityTimelineMap({report:{findings:[
  {code:"INVALID_DURATION",severity:"error",message:"Invalid duration."},
  {code:"FROZEN_VIDEO_INTERVAL",startSeconds:50,endSeconds:52}
 ]},timeline,sourceAssetId:"asset-a"});
 assert.equal(result.mappings.length,0);
 assert.equal(result.unmapped.length,2);
 assert.equal(result.unmapped[0].reason,"finding_has_no_source_time_range");
 assert.equal(result.unmapped[1].reason,"no_matching_clip_for_source_asset");
 assert.equal(result.status,"mapped_with_unmapped_findings");
});

test("invalid timeline timing, malformed speed curves and mapping overflow fail closed",()=>{
 const invalid=buildCreativeQualityTimelineMap({report,timeline:{...timeline,frameRate:{numerator:0,denominator:1}},sourceAssetId:"asset-a"});
 assert.equal(invalid.status,"timeline_invalid");
 const malformed={revision:10,frameRate:{numerator:24,denominator:1},tracks:[{id:"v",clips:[
  {id:"bad-speed",assetId:"asset-a",timelineStart:time(0),duration:time(10),speedCurve:[{timeSeconds:8,speed:1},{timeSeconds:2,speed:2}],sourceRange:{start:time(5),duration:time(15)}}
 ]}]};
 const skipped=buildCreativeQualityTimelineMap({report,timeline:malformed,sourceAssetId:"asset-a"});
 assert.equal(skipped.mappings.length,0);
 const overflow=buildCreativeQualityTimelineMap({report:{findings:[{code:"X",startSeconds:7,endSeconds:9},{code:"Y",startSeconds:16,endSeconds:18}]},timeline,sourceAssetId:"asset-a",maxMappings:1});
 assert.equal(overflow.status,"mapping_limit_exceeded");
 assert.equal(overflow.mappings.length,0);
});

test("correction plans are fingerprinted, evidence-linked and require human approval",()=>{
 const map=buildCreativeQualityTimelineMap({report,timeline,sourceAssetId:"asset-a"});
 const result=buildCreativeCorrectionPlans({timelineMap:map,timeline});
 assert.equal(result.status,"ready_for_review");
 assert.equal(result.counts.proposals,1);
 assert.equal(result.counts.automaticMutations,0);
 const plan=result.plans[0];
 assert.equal(plan.kind,"inspect_black_interval");
 assert.equal(plan.executionMode,"proposal_only");
 assert.equal(plan.requiresHumanApproval,true);
 assert.equal(plan.reinspectionRequired,true);
 assert.deepEqual(plan.mutations,[]);
 assert.match(plan.planFingerprint,/^[a-f0-9]{64}$/);
 assert.equal(plan.timelineRevision,7);
 assert.equal(plan.evidence.clipId,"clip-a");
 assert.ok(plan.reason.includes("intentional"));
});

test("correction plan fingerprint changes when evidence or timeline revision changes",()=>{
 const map=buildCreativeQualityTimelineMap({report,timeline,sourceAssetId:"asset-a"});
 const first=buildCreativeCorrectionPlans({timelineMap:map,timeline}).plans[0].planFingerprint;
 const changed={...timeline,revision:8};
 const second=buildCreativeCorrectionPlans({timelineMap:map,timeline:changed}).plans[0].planFingerprint;
 assert.notEqual(first,second);
});

test("unknown findings receive a manual-review proposal and invalid maps produce no plans",()=>{
 const unknown=buildCreativeCorrectionPlans({timelineMap:{sourceAssetId:"asset-a",mappings:[{
  code:"NEW_SIGNAL",severity:"warning",assetId:"asset-a",clipId:"clip-a",
  sourceRange:{startSeconds:1,endSeconds:2},timelineRange:{startSeconds:1,endSeconds:2,startFrame:24,endFrame:48}
 } ]},timeline});
 assert.equal(unknown.plans[0].kind,"manual_quality_review");
 assert.equal(unknown.plans[0].risk,"unknown");
 assert.equal(buildCreativeCorrectionPlans({timelineMap:{status:"source_asset_required",mappings:[]},timeline}).status,"unavailable");
});

test("media quality report exposes asset-scoped timeline maps and correction proposals only with timeline context",()=>{
 const metadata={format:{duration:"12"},streams:[{codec_type:"video",width:1920,height:1080,avg_frame_rate:"24/1"}],signalAnalysis:{performed:["black-frame","freeze-detect","scene-change","temporal-signalstats-8fps"],blackFrames:[{startSeconds:7,endSeconds:9,durationSeconds:2}]}};
 const withoutTimeline=buildMediaQualityReport(metadata,{requireVideo:true});
 assert.equal(withoutTimeline.timelineCorrectionMap,undefined);
 const withTimeline=buildMediaQualityReport(metadata,{requireVideo:true,timeline,sourceAssetId:"asset-a"});
 assert.equal(withTimeline.timelineCorrectionMap.mappings[0].clipId,"clip-a");
 assert.equal(withTimeline.timelineCorrectionMap.mappings[0].timelineRange.startFrame,48);
 assert.equal(withTimeline.correctionPlans.plans.length,1);
});

test("maps asset-wide audio clipping only to matching audio-track clips and proposes reviewed gain control",()=>{
 const audioTimeline={...timeline,tracks:[...timeline.tracks,{id:"audio-main",kind:"audio",clips:[
  {id:"audio-clip",assetId:"asset-a",timelineStart:time(2),duration:time(5),sourceRange:{start:time(0),duration:time(5)}}
 ]}]};
 const audioReport={findings:[{code:"AUDIO_CLIPPING",severity:"warning",message:"Clipped samples were measured."}]};
 const mapped=buildCreativeQualityTimelineMap({report:audioReport,timeline:audioTimeline,sourceAssetId:"asset-a"});
 assert.deepEqual(mapped.mappings.map(item=>item.clipId),["audio-clip"]);
 assert.equal(mapped.mappings[0].trackKind,"audio");
 assert.deepEqual(mapped.mappings[0].timelineRange,{startSeconds:2,endSeconds:7,startFrame:48,endFrame:168});
 const plans=buildCreativeCorrectionPlans({timelineMap:mapped,timeline:audioTimeline});
 assert.equal(plans.plans[0].kind,"inspect_audio_headroom");
 assert.equal(plans.plans[0].evidence.trackKind,"audio");
});
test("asset-wide audio findings stay unmapped when no matching audio-track clip exists",()=>{
 const result=buildCreativeQualityTimelineMap({report:{findings:[{code:"AUDIO_CLIPPING",severity:"warning"}]},timeline,sourceAssetId:"asset-a"});
 assert.equal(result.mappings.length,0);
 assert.equal(result.unmapped[0].reason,"no_matching_audio_track_clip_for_source_asset");
});
