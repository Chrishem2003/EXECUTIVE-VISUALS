import test from "node:test";
import assert from "node:assert/strict";
import {buildCreativeQualityGate} from "../creative-quality-gate.mjs";
import {buildMediaQualityReport} from "../media-quality.mjs";

const completeSignals={performed:["black-frame","freeze-detect","scene-change","temporal-signalstats-8fps","silence","audio-metrics"],unavailable:[]};
const streams=[{codec_type:"video",width:1920,height:1080,avg_frame_rate:"30/1"},{codec_type:"audio",sample_rate:"48000",channels:2}];

test("requires complete relevant signal evidence before a media asset is ready for human approval",()=>{
 const gate=buildCreativeQualityGate({streams,signalAnalysis:completeSignals,findings:[]});
 assert.equal(gate.status,"ready_for_human_approval");
 assert.equal(gate.publicationAuthorized,false);
 assert.equal(gate.humanApprovalRequired,true);
 assert.deepEqual(gate.counts,{blockingFindings:0,reviewFindings:0,missingEvidence:0,completedRequiredChecks:4,totalRequiredChecks:4});
 assert.ok(gate.requiredChecks.every(item=>item.status==="performed"));
});

test("missing analysis is unknown and routes the asset to review rather than a clean pass",()=>{
 const gate=buildCreativeQualityGate({streams,signalAnalysis:{performed:["black-frame"],unavailable:[]},findings:[]});
 assert.equal(gate.status,"review_required");
 assert.equal(gate.counts.missingEvidence,3);
 assert.ok(gate.requiredChecks.filter(item=>item.status==="missing").length===3);
 assert.ok(gate.recommendations.some(item=>item.code==="QUALITY_EVIDENCE_INCOMPLETE"));
});

test("unavailable analysis is preserved as unavailable and never treated as performed",()=>{
 const gate=buildCreativeQualityGate({streams,signalAnalysis:{performed:["black-frame","silence","audio-metrics"],unavailable:[{check:"freeze-and-scene-change",reason:"MEDIA_PROCESS_FAILED"},{check:"temporal-luma",reason:"FILTER_UNAVAILABLE"}]},findings:[]});
 assert.equal(gate.status,"review_required");
 assert.equal(gate.requiredChecks.find(item=>item.check==="freeze-and-scene-change").status,"unavailable");
 assert.equal(gate.requiredChecks.find(item=>item.check==="temporal-luma").reason,"FILTER_UNAVAILABLE");
 assert.ok(gate.recommendations.some(item=>item.code==="SIGNAL_ANALYSIS_UNAVAILABLE"));
});

test("blocking structural defects outrank warnings and produce actionable remediation",()=>{
 const findings=[{code:"INVALID_DURATION",severity:"error",message:"Duration is invalid."},{code:"SUSTAINED_SILENCE",severity:"warning",message:"Silence detected."}];
 const gate=buildCreativeQualityGate({streams,signalAnalysis:completeSignals,findings});
 assert.equal(gate.status,"blocked");
 assert.equal(gate.counts.blockingFindings,1);
 assert.equal(gate.counts.reviewFindings,1);
 assert.equal(gate.recommendations.find(item=>item.code==="INVALID_DURATION").priority,"critical");
 assert.match(gate.recommendations.find(item=>item.code==="INVALID_DURATION").action,/re-export/);
});

test("audio-only assets require audio checks without inventing video-analysis requirements",()=>{
 const gate=buildCreativeQualityGate({streams:[{codec_type:"audio"}],signalAnalysis:{performed:["silence","audio-metrics"]},findings:[]});
 assert.equal(gate.status,"ready_for_human_approval");
 assert.deepEqual(gate.requiredChecks.map(item=>item.check),["audio-signal-and-metrics"]);
});

test("media quality reports include a deterministic quality gate without changing legacy status",()=>{
 const report=buildMediaQualityReport({format:{duration:"12"},streams,signalAnalysis:completeSignals},{requireVideo:true,requireAudio:true});
 assert.equal(report.status,"passed");
 assert.equal(report.qualityGate.status,"ready_for_human_approval");
 assert.equal(report.qualityGate.publicationAuthorized,false);
 assert.equal(report.qualityGate.counts.totalRequiredChecks,4);
});

test("media quality report cannot pass approval gate when a structural error exists",()=>{
 const report=buildMediaQualityReport({format:{duration:"0"},streams:[{codec_type:"video",width:1920,height:1080,avg_frame_rate:"24/1"}],signalAnalysis:{performed:["black-frame","freeze-detect","scene-change","temporal-signalstats-8fps"]}},{requireVideo:true});
 assert.equal(report.status,"needs-attention");
 assert.equal(report.qualityGate.status,"blocked");
 assert.ok(report.qualityGate.recommendations.some(item=>item.code==="INVALID_DURATION"));
});
