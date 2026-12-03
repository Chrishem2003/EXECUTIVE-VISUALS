import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {parseBlackFrameEvents,parseSilenceEvents,buildMediaSignalFindings,parseAudioMetrics,parseAudioEnergySamples,buildAudioMetricFindings,parseFreezeEvents,parseSceneChangeTimes,parseTemporalLumaSamples,buildTemporalLumaFindings,buildTemporalColorFindings,runOptionalSignalCheck,buildSceneSegments,buildSceneIntelligence,buildShotVisualSignatures} from "../media-signal-analysis.mjs";

test("parses FFmpeg blackdetect intervals",()=>{
 const events=parseBlackFrameEvents("[blackdetect @ 0x1] black_start:0.500 black_end:2.000 black_duration:1.500");
 assert.deepEqual(events,[{startSeconds:0.5,endSeconds:2,durationSeconds:1.5}]);
});
test("parses FFmpeg silencedetect intervals",()=>{
 const events=parseSilenceEvents("[silencedetect @ 0x1] silence_start:4.000\n[silencedetect @ 0x1] silence_end:7.250 | silence_duration:3.250");
 assert.deepEqual(events,[{startSeconds:4,endSeconds:7.25,durationSeconds:3.25}]);
});
test("only flags intervals above configured thresholds",()=>{
 const findings=buildMediaSignalFindings({
  blackFrames:[{startSeconds:0,endSeconds:0.4,durationSeconds:0.4},{startSeconds:8,endSeconds:10,durationSeconds:2}],
  silence:[{startSeconds:2,endSeconds:5,durationSeconds:3}],durationSeconds:10
 });
 assert.equal(findings.filter(item=>item.code==="SUSTAINED_BLACK_FRAME").length,1);
 assert.equal(findings.filter(item=>item.code==="SUSTAINED_SILENCE").length,1);
 assert.ok(findings.some(item=>item.code==="BLACK_AT_END"));
});

test("closes trailing silence against the known media duration",()=>{
 const events=parseSilenceEvents("[silencedetect @ 0x1] silence_start:8.000",12);
 assert.deepEqual(events,[{startSeconds:8,endSeconds:12,durationSeconds:4,trailing:true}]);
});

test("parses audio clipping, peak, RMS and integrated loudness",()=>{
 const metrics=parseAudioMetrics("Peak level dB: -0.4\nRMS level dB: -18.2\nNumber of samples clipped: 12\n I: -16.7 LUFS");
 assert.deepEqual(metrics,{clippedSamples:12,peakDbfs:-0.4,rmsDbfs:-18.2,integratedLufs:-16.7,truePeakDbfs:null});
});
test("flags clipped samples and near-full-scale peaks without imposing a loudness target",()=>{
 const findings=buildAudioMetricFindings({clippedSamples:4,peakDbfs:-0.5,rmsDbfs:-18,integratedLufs:-16});
 assert.ok(findings.some(item=>item.code==="AUDIO_CLIPPING"));
 assert.ok(findings.some(item=>item.code==="AUDIO_PEAK_NEAR_FULL_SCALE"));
 assert.equal(findings.length,2);
});

test("records unsupported optional filters without disguising them as clean results",async()=>{
 const result=await runOptionalSignalCheck(async()=>{throw Object.assign(new Error("missing filter"),{code:"MEDIA_PROCESS_FAILED"});});
 assert.deepEqual(result,{status:"unavailable",reason:"MEDIA_PROCESS_FAILED"});
});
test("does not swallow cancellation during optional signal analysis",async()=>{
 const cancelled=Object.assign(new Error("cancelled"),{code:"MEDIA_CANCELLED"});
 await assert.rejects(()=>runOptionalSignalCheck(async()=>{throw cancelled;},{isCancelled:()=>true}),error=>error===cancelled);
});

test("parses freeze intervals and scene-change timestamps from FFmpeg diagnostics",()=>{
 const stderr="[freezedetect] freeze_start: 1.000\n[freezedetect] freeze_end: 4.500 | freeze_duration: 3.500\n[Parsed_showinfo] n: 1 pts: 90000 pts_time: 1.000\n[Parsed_showinfo] n: 2 pts: 270000 pts_time: 3.000";
 assert.deepEqual(parseFreezeEvents(stderr),[{startSeconds:1,endSeconds:4.5,durationSeconds:3.5}]);
 assert.deepEqual(parseSceneChangeTimes(stderr),[1,3]);
});
test("flags sustained freeze intervals for human review",()=>{
 const findings=buildMediaSignalFindings({freezes:[{startSeconds:2,endSeconds:5,durationSeconds:3}]});
 assert.ok(findings.some(item=>item.code==="FROZEN_VIDEO_INTERVAL"&&item.severity==="warning"));
});


test("parses frame-average luma samples from FFmpeg signalstats metadata",()=>{
 const stderr="[Parsed_metadata_2] frame:0 pts:0 pts_time:0.000\\n[Parsed_metadata_2] lavfi.signalstats.YAVG=48.5\\n[Parsed_metadata_2] frame:1 pts:45000 pts_time:0.500\\n[Parsed_metadata_2] lavfi.signalstats.YAVG=52.0";
 assert.deepEqual(parseTemporalLumaSamples(stderr),[
  {frame:0,pts:0,timeSeconds:0,meanLuma:48.5},
  {frame:1,pts:45000,timeSeconds:0.5,meanLuma:52}
 ]);
});

test("flags repeated alternating brightness changes but not stable scenes",()=>{
 const samples=[40,95,42,98,41].map((meanLuma,index)=>({frame:index,timeSeconds:index*0.5,meanLuma}));
 const findings=buildTemporalLumaFindings({samples});
 assert.equal(findings.length,1);
 assert.equal(findings[0].code,"ALTERNATING_LUMINANCE_INSTABILITY");
 assert.equal(findings[0].transitions,4);
 assert.equal(buildTemporalLumaFindings({samples:[40,43,41,44,42].map((meanLuma,index)=>({frame:index,timeSeconds:index*0.5,meanLuma}))}).length,0);
});

test("excludes brightness jumps adjacent to detected scene cuts",()=>{
 const samples=[40,45,140,145].map((meanLuma,index)=>({frame:index,timeSeconds:index*0.5,meanLuma}));
 assert.equal(buildTemporalLumaFindings({samples,sceneChanges:[0.75]}).length,0);
});

test("flags a single abrupt brightness change for human review",()=>{
 const samples=[30,35,120,125].map((meanLuma,index)=>({frame:index,timeSeconds:index*0.5,meanLuma}));
 const findings=buildTemporalLumaFindings({samples});
 assert.ok(findings.some(item=>item.code==="ABRUPT_LUMINANCE_CHANGE"));
});


test("parses frame-average luma, saturation and chroma metadata from FFmpeg",()=>{
 const stderr="[Parsed_metadata] frame:0 pts:0 pts_time:0.000\\n[Parsed_metadata] lavfi.signalstats.YAVG=40\\n[Parsed_metadata] lavfi.signalstats.SATAVG=50\\n[Parsed_metadata] lavfi.signalstats.UAVG=128\\n[Parsed_metadata] lavfi.signalstats.VAVG=129\\n[Parsed_metadata] frame:1 pts:11250 pts_time:0.125\\n[Parsed_metadata] lavfi.signalstats.YAVG=42\\n[Parsed_metadata] lavfi.signalstats.SATAVG=52\\n[Parsed_metadata] lavfi.signalstats.UAVG=130\\n[Parsed_metadata] lavfi.signalstats.VAVG=131";
 const samples=parseTemporalLumaSamples(stderr);
 assert.equal(samples.length,2);
 assert.deepEqual({luma:samples[0].meanLuma,saturation:samples[0].meanSaturation,u:samples[0].meanU,v:samples[0].meanV},{luma:40,saturation:50,u:128,v:129});
 assert.equal(samples[1].meanSaturation,52);
});

test("flags repeated alternating global saturation changes for review",()=>{
 const samples=[40,70,41,72,42].map((meanSaturation,index)=>({timeSeconds:index*0.125,meanLuma:80,meanSaturation,meanU:128,meanV:128}));
 const findings=buildTemporalColorFindings({samples});
 assert.equal(findings.length,1);
 assert.equal(findings[0].code,"ALTERNATING_SATURATION_INSTABILITY");
 assert.equal(findings[0].transitions,4);
});

test("flags alternating chroma-vector reversals but excludes scene-cut neighborhoods",()=>{
 const samples=[128,158,128,158,128].map((meanU,index)=>({timeSeconds:index*0.125,meanLuma:80,meanSaturation:60,meanU,meanV:128}));
 const findings=buildTemporalColorFindings({samples});
 assert.ok(findings.some(item=>item.code==="ALTERNATING_CHROMA_INSTABILITY"));
 assert.equal(buildTemporalColorFindings({samples,sceneChanges:[0.25]}).length,0);
});


test("parses FFmpeg ebur128 TPK channel measurements and keeps them separate from SPK",()=>{
 const stderr="[Parsed_ebur128] t: 0.100 TARGET:-23 LUFS M:-20.0 S:-20.0 I:-20.0 LUFS LRA:0.0 LU SPK: -0.8 -0.7 dBFS FTPK: -0.5 -0.6 dBFS TPK: -0.4 -0.3 dBFS\n[Parsed_ebur128] t: 0.200 TARGET:-23 LUFS M:-20.0 S:-20.0 I:-20.0 LUFS LRA:0.0 LU SPK: -0.8 -0.7 dBFS FTPK: -0.2 -0.3 dBFS TPK: -0.2 -0.3 dBFS";
 const metrics=parseAudioMetrics(stderr);
 assert.equal(metrics.truePeakDbfs,-0.2);
 assert.equal(metrics.peakDbfs,null);
 assert.equal(parseAudioMetrics("Peak level dB: -2.0\nSPK: -0.1 -0.2 dBFS").truePeakDbfs,null);
});

test("retains compatibility with legacy true-peak summary output",()=>{
 const metrics=parseAudioMetrics("Sample peak:\n Peak: -0.8 dBFS\n\n True peak:\n Peak: -0.4 dBFS\n");
 assert.equal(metrics.truePeakDbfs,-0.4);
});

test("flags measured true peak near full scale without imposing a delivery target",()=>{
 const findings=buildAudioMetricFindings({truePeakDbfs:-0.5});
 assert.equal(findings.length,1);
 assert.equal(findings[0].code,"AUDIO_TRUE_PEAK_NEAR_CEILING");
 assert.equal(buildAudioMetricFindings({truePeakDbfs:-1.2}).length,0);
});


test("parses timestamped one-second RMS and peak measurements from FFmpeg astats metadata",()=>{
 const stderr=[
  "[Parsed_ametadata_3 @ 0x1] frame:0 pts:0 pts_time:0.000",
  "[Parsed_ametadata_3 @ 0x1] lavfi.astats.Overall.RMS_level=-24.5",
  "[Parsed_ametadata_3 @ 0x1] lavfi.astats.Overall.Peak_level=-6.0",
  "[Parsed_ametadata_3 @ 0x1] frame:1 pts:48000 pts_time:1.000",
  "[Parsed_ametadata_3 @ 0x1] lavfi.astats.Overall.RMS_level=-18.0",
  "[Parsed_ametadata_3 @ 0x1] lavfi.astats.Overall.Peak_level=-2.5"
 ].join("\n");
 assert.deepEqual(parseAudioEnergySamples(stderr),[
  {frame:0,pts:0,timeSeconds:0,rmsDbfs:-24.5,peakDbfs:-6},
  {frame:1,pts:48000,timeSeconds:1,rmsDbfs:-18,peakDbfs:-2.5}
 ]);
});
test("maps negative-infinity RMS to a silence floor and ignores out-of-range measurements",()=>{
 const stderr=[
  "frame:0 pts:0 pts_time:0.000","lavfi.astats.Overall.RMS_level=-inf",
  "frame:1 pts:48000 pts_time:1.000","lavfi.astats.Overall.RMS_level=2.0",
  "frame:2 pts:96000 pts_time:2.000","lavfi.astats.Overall.RMS_level=-120.0"
 ].join("\n");
 assert.deepEqual(parseAudioEnergySamples(stderr),[
  {frame:0,pts:0,timeSeconds:0,rmsDbfs:-120},
  {frame:2,pts:96000,timeSeconds:2,rmsDbfs:-120}
 ]);
});


test("FFmpeg extracts real one-second RMS samples from generated audio media",async()=>{
 const ffmpeg=process.env.FFMPEG_PATH||"ffmpeg";
 const available=spawnSync(ffmpeg,["-version"],{encoding:"utf8",timeout:10000});
 if(available.error?.code==="ENOENT")return;
 assert.equal(available.status,0,available.stderr||"FFmpeg is unavailable.");
 const root=await mkdtemp(join(tmpdir(),"ev-audio-energy-"));
 try{
  const source=join(root,"tone.wav");
  const generated=spawnSync(ffmpeg,["-hide_banner","-loglevel","error","-f","lavfi","-i","sine=frequency=440:duration=2","-c:a","pcm_s16le","-y",source],{encoding:"utf8",timeout:15000});
  assert.equal(generated.status,0,generated.stderr||"Could not create audio fixture.");
  const analyzed=spawnSync(ffmpeg,["-hide_banner","-i",source,"-map","0:a:0","-af","aresample=48000,asetnsamples=n=48000:p=1,astats=metadata=1:reset=1,ametadata=print","-vn","-f","null","-"],{encoding:"utf8",timeout:15000,maxBuffer:2*1024*1024});
  assert.equal(analyzed.status,0,analyzed.stderr||"FFmpeg audio-energy analysis failed.");
  const samples=parseAudioEnergySamples(analyzed.stderr);
  assert.equal(samples.length,2);
  assert.deepEqual(samples.map(sample=>sample.timeSeconds),[0,1]);
  assert.ok(samples.every(sample=>sample.rmsDbfs<0&&sample.rmsDbfs>-120&&sample.peakDbfs<0));
 }finally{await rm(root,{recursive:true,force:true});}
});


test("builds stable source-relative scene intervals from unordered duplicate cut timestamps",()=>{
 const segments=buildSceneSegments({sceneChanges:[4,2,2,0,10,12],durationSeconds:10});
 assert.deepEqual(segments.map(item=>[item.startSeconds,item.endSeconds]),[[0,2],[2,4],[4,10]]);
 assert.equal(segments[0].representativeFrameSeconds,1);
 assert.equal(segments[0].shortShot,false);
});
test("drops near-zero cut intervals and caps scene output",()=>{
 const segments=buildSceneSegments({sceneChanges:[1,1.02,2,3,4],durationSeconds:5,minSceneDurationSeconds:0.1,maxScenes:3});
 assert.deepEqual(segments.map(item=>[item.startSeconds,item.endSeconds]),[[0,1],[1,2],[2,3]]);
 assert.throws(()=>buildSceneSegments({durationSeconds:10,minSceneDurationSeconds:-1}),RangeError);
 assert.deepEqual(buildSceneSegments({durationSeconds:0,sceneChanges:[1]}),[]);
});
test("summarizes shot rhythm and identifies rapid-cut sequences without judging creative intent",()=>{
 const report=buildSceneIntelligence({sceneChanges:[0.5,1,1.5,8],durationSeconds:10});
 assert.equal(report.semanticUnderstanding,false);
 assert.equal(report.sceneCount,5);
 assert.equal(report.shortShotCount,3);
 assert.equal(report.rapidCutSequences.length,1);
 assert.equal(report.rapidCutSequences[0].shotCount,3);
 assert.deepEqual(report.representativeFrameTimes.length,5);
});
test("limits representative frame suggestions independently from scene segmentation",()=>{
 const report=buildSceneIntelligence({sceneChanges:Array.from({length:150},(_,i)=>i+1),durationSeconds:160,representativeFrameLimit:12});
 assert.equal(report.sceneCount,151);
 assert.equal(report.representativeFrameTimes.length,12);
});


test("builds per-shot frame-average visual signatures and flags large adjacent-shot shifts for review",()=>{
 const segments=[{index:1,startSeconds:0,endSeconds:2,durationSeconds:2},{index:2,startSeconds:2,endSeconds:4,durationSeconds:2}];
 const samples=[
  {timeSeconds:0.5,meanLuma:80,meanSaturation:60,meanU:110,meanV:130,minLuma:10,maxLuma:180},
  {timeSeconds:1,meanLuma:82,meanSaturation:62,meanU:111,meanV:129,minLuma:12,maxLuma:182},
  {timeSeconds:2.5,meanLuma:145,meanSaturation:90,meanU:150,meanV:165,minLuma:60,maxLuma:230},
  {timeSeconds:3,meanLuma:147,meanSaturation:92,meanU:151,meanV:166,minLuma:62,maxLuma:232}
 ];
 const report=buildShotVisualSignatures({segments,samples});
 assert.equal(report.signatureCount,2);
 assert.equal(report.transitions.length,1);
 assert.ok(report.transitions[0].reviewSignals.includes("large-frame-average-luma-shift"));
 assert.ok(report.transitions[0].reviewSignals.includes("large-frame-average-chroma-shift"));
 assert.equal(report.semanticUnderstanding,false);
});
test("does not invent a visual signature when a shot has no usable samples",()=>{
 const report=buildShotVisualSignatures({segments:[{index:1,startSeconds:0,endSeconds:1,durationSeconds:1}],samples:[]});
 assert.equal(report.signatureCount,0);
 assert.equal(report.unavailableShotCount,1);
 assert.equal(report.shots[0].visualSignature,null);
});
