import test from "node:test";
import assert from "node:assert/strict";
import {buildCreativeQualityTimelineMap} from "../creative-quality-timeline-map.mjs";
import {buildMediaQualityReport} from "../media-quality.mjs";

const time=value=>({value,rate:1});
const timeline={frameRate:{numerator:24,denominator:1},tracks:[
 {id:"video-main",kind:"video",clips:[
  {id:"clip-a",assetId:"asset-a",timelineStart:time(0),duration:time(10),sourceRange:{start:time(5),duration:time(10)}},
  {id:"clip-b",assetId:"asset-a",timelineStart:time(20),duration:time(10),sourceRange:{start:time(15),duration:time(10)}},
  {id:"clip-disabled",assetId:"asset-a",enabled:false,timelineStart:time(40),duration:time(10),sourceRange:{start:time(25),duration:time(10)}}
 ]}
]};
const report={findings:[{code:"SUSTAINED_BLACK_FRAME",severity:"warning",startSeconds:7,endSeconds:9,message:"Black frames detected."}],qualityGate:{recommendations:[{code:"SUSTAINED_BLACK_FRAME",action:"Inspect and repair unintended black frames."}]}};

test("maps source-time quality findings to the exact timeline clip and frame interval",()=>{
 const result=buildCreativeQualityTimelineMap({report,timeline});
 assert.equal(result.status,"mapped");
 assert.deepEqual(result.mappings.map(item=>({clipId:item.clipId,start:item.timelineRange.startFrame,end:item.timelineRange.endFrame})),[{clipId:"clip-a",start:48,end:96}]);
 assert.equal(result.mappings[0].suggestedAction,"Inspect and repair unintended black frames.");
 assert.equal(result.mappings[0].sourceRange.startSeconds,7);
});

test("maps reused source intervals to every matching timeline occurrence",()=>{
 const result=buildCreativeQualityTimelineMap({report:{findings:[{code:"SUSTAINED_SILENCE",startSeconds:16,endSeconds:18}]},timeline});
 assert.deepEqual(result.mappings.map(item=>item.clipId),["clip-b"]);
 assert.deepEqual(result.mappings[0].timelineRange,{startSeconds:21,endSeconds:23,startFrame:504,endFrame:552});
});

test("findings without timestamps and findings outside clip source ranges remain explicitly unmapped",()=>{
 const result=buildCreativeQualityTimelineMap({report:{findings:[
  {code:"INVALID_DURATION",severity:"error",message:"Invalid duration."},
  {code:"FROZEN_VIDEO_INTERVAL",startSeconds:50,endSeconds:52}
 ]},timeline});
 assert.equal(result.mappings.length,0);
 assert.equal(result.unmapped.length,2);
 assert.equal(result.unmapped[0].reason,"finding_has_no_source_time_range");
 assert.equal(result.unmapped[1].reason,"finding_outside_timeline_source_ranges");
 assert.equal(result.status,"mapped_with_unmapped_findings");
});

test("invalid timeline timing and mapping overflow fail closed without partial results",()=>{
 const invalid=buildCreativeQualityTimelineMap({report,timeline:{...timeline,frameRate:{numerator:0,denominator:1}}});
 assert.equal(invalid.status,"timeline_invalid");
 const overflow=buildCreativeQualityTimelineMap({report:{findings:[{code:"X",startSeconds:0,endSeconds:2}]},timeline,maxMappings:1});
 assert.equal(overflow.status,"mapping_limit_exceeded");
 assert.equal(overflow.mappings.length,0);
});

test("media quality report exposes timeline correction map only when timeline context is supplied",()=>{
 const metadata={format:{duration:"12"},streams:[{codec_type:"video",width:1920,height:1080,avg_frame_rate:"24/1"}],signalAnalysis:{performed:["black-frame","freeze-detect","scene-change","temporal-signalstats-8fps"],blackFrames:[{startSeconds:7,endSeconds:9,durationSeconds:2}]}};
 const withoutTimeline=buildMediaQualityReport(metadata,{requireVideo:true});
 assert.equal(withoutTimeline.timelineCorrectionMap,undefined);
 const withTimeline=buildMediaQualityReport(metadata,{requireVideo:true,timeline});
 assert.equal(withTimeline.timelineCorrectionMap.mappings[0].clipId,"clip-a");
 assert.equal(withTimeline.timelineCorrectionMap.mappings[0].timelineRange.startFrame,48);
});
