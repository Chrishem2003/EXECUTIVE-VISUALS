import test from "node:test";
import assert from "node:assert/strict";
import {addClip,addTrack,createGeneratedVideoClip,createTimeline} from "../../src/core/timeline.ts";
import {analyzeTranscriptPauses,analyzeTranscriptText,createTranscriptPaperEditTrack,suggestShortFormHighlights,parseTranscriptInput,parseTranscriptSrt,parseTranscriptWebVtt} from "../../src/core/transcript-paper-edit.ts";

const vtt=`WEBVTT

intro
00:00:00.000 --> 00:00:02.000
The first selected idea.

00:00:04.000 --> 00:00:06.000
The second selected idea.
`;
function sourceTimeline(){
 let timeline=createTimeline("project-1","timeline-1","Interview",{numerator:24,denominator:1});
 timeline=addTrack(timeline,{id:"video-1",name:"Video",kind:"video",enabled:true,locked:false,clips:[]});
 const clip=createGeneratedVideoClip({id:"source-clip",assetId:"video-asset",name:"Interview.mp4",durationSeconds:10,frameRate:timeline.frameRate});
 timeline=addClip(timeline,"video-1",clip);
 return timeline;
}

test("parses WebVTT cues with optional identifiers and millisecond timestamps",()=>{
 const cues=parseTranscriptWebVtt(vtt);
 assert.deepEqual(cues.map(cue=>({index:cue.index,start:cue.start,end:cue.end,text:cue.text})),[
  {index:0,start:0,end:2,text:"The first selected idea."},
  {index:1,start:4,end:6,text:"The second selected idea."}
 ]);
});

test("preserves WebVTT voice speaker labels while stripping voice markup from dialogue",()=>{
 const cues=parseTranscriptWebVtt("WEBVTT\n\n00:00:00.000 --> 00:00:02.000\n<v Alex Morgan>Hello there.</v>\n\n00:00:02.000 --> 00:00:04.000\n<v Jamie>Welcome back.</v>\n\n00:00:04.000 --> 00:00:05.000\nNo speaker label.\n");
 assert.deepEqual(cues.map(cue=>({speaker:cue.speaker,text:cue.text})),[
  {speaker:"Alex Morgan",text:"Hello there."},
  {speaker:"Jamie",text:"Welcome back."},
  {speaker:undefined,text:"No speaker label."}
 ]);
});

test("parses SubRip SRT cue numbers, comma timestamps, markup and multiline dialogue",()=>{
 const srt="1\n00:00:00,000 --> 00:00:02,500\n<i>First line</i>\nSecond line.\n\n2\n00:00:04,000 --> 00:00:06,000\nA second thought.\n";
 const cues=parseTranscriptSrt(srt);
 assert.deepEqual(cues,[
  {index:0,start:0,end:2.5,text:"First line Second line."},
  {index:1,start:4,end:6,text:"A second thought."}
 ]);
 assert.deepEqual(parseTranscriptInput(srt),cues);
 assert.deepEqual(parseTranscriptInput(vtt),parseTranscriptWebVtt(vtt));
});

test("rejects overlong WebVTT and SRT cue text instead of silently truncating dialogue",()=>{
 const long="x".repeat(1001);
 assert.throws(()=>parseTranscriptWebVtt("WEBVTT\n\n00:00:00.000 --> 00:00:01.000\n"+long),/1,000-character limit/);
 assert.throws(()=>parseTranscriptSrt("1\n00:00:00,000 --> 00:00:01,000\n"+long),/1,000-character limit/);
});

test("rejects malformed and oversized SRT inputs",()=>{
 assert.throws(()=>parseTranscriptSrt("not an SRT file"),/missing its timing line/);
 assert.throws(()=>parseTranscriptSrt("1\n00:00:03,000 --> 00:00:01,000\nInvalid order"),/invalid timing/);
 assert.throws(()=>parseTranscriptSrt("1\n00:00:00,000 --> 00:00:01,000\n"+ "x".repeat(2*1024*1024)),/2 MiB/);
});

test("flags clear filler words and adjacent repeated words for human review",()=>{
 const cues=parseTranscriptWebVtt("WEBVTT\n\n00:00:00.000 --> 00:00:04.000\nUm, I think we should, uh, go go now.\n\n00:00:04.000 --> 00:00:06.000\nThis is actually useful.\n");
 assert.deepEqual(analyzeTranscriptText(cues),[
  {cueIndex:0,kind:"filler",token:"uh",occurrences:1},
  {cueIndex:0,kind:"filler",token:"um",occurrences:1},
  {cueIndex:0,kind:"repetition",token:"go",occurrences:1}
 ]);
});

test("does not flag ordinary words that can be context-dependent fillers",()=>{
 const cues=parseTranscriptWebVtt("WEBVTT\n\n00:00:00.000 --> 00:00:03.000\nI like the sound and I know the answer.\n");
 assert.deepEqual(analyzeTranscriptText(cues),[]);
});

test("detects only gaps at or above the requested pause threshold",()=>{
 const cues=parseTranscriptWebVtt("WEBVTT\n\n00:00:00.000 --> 00:00:01.000\nFirst thought.\n\n00:00:01.500 --> 00:00:02.000\nQuick follow-up.\n\n00:00:04.000 --> 00:00:05.000\nNext topic.\n");
 assert.deepEqual(analyzeTranscriptPauses(cues,0.75),[
  {start:2,end:4,duration:2,afterCueIndex:1,beforeCueIndex:2}
 ]);
 assert.deepEqual(analyzeTranscriptPauses(cues,0.1).map(pause=>pause.duration),[0.5,2]);
});

test("pause analysis validates threshold and safely ignores overlapping cues",()=>{
 const cues=[
  {index:0,start:0,end:2,text:"First"},
  {index:1,start:1.5,end:3,text:"Overlap"},
  {index:2,start:4,end:5,text:"Last"}
 ];
 assert.deepEqual(analyzeTranscriptPauses(cues,0.75),[
  {start:3,end:4,duration:1,afterCueIndex:1,beforeCueIndex:2}
 ]);
 assert.throws(()=>analyzeTranscriptPauses(cues,0),/between 0.1 and 30/);
 assert.throws(()=>analyzeTranscriptPauses(cues,31),/between 0.1 and 30/);
});

test("rejects malformed, empty and oversized transcript inputs",()=>{
 assert.throws(()=>parseTranscriptWebVtt("not a transcript"),/valid WebVTT/);
 assert.throws(()=>parseTranscriptWebVtt("WEBVTT\n\n00:00:02.000 --> 00:00:01.000\nBad timing"),/invalid timing/);
 assert.throws(()=>parseTranscriptWebVtt("WEBVTT\n\nNOTE no cues"),/no usable cues/);
 assert.throws(()=>parseTranscriptWebVtt("WEBVTT\n"+"x".repeat(2*1024*1024+10)),/2 MiB/);
});

test("suggests explainable non-overlapping short-form highlights using transcript and detected scene evidence",()=>{
 const cues=parseTranscriptWebVtt("WEBVTT\n\n00:00:00.000 --> 00:00:04.000\nMost people make this mistake when they start a business.\n\n00:00:04.000 --> 00:00:08.000\nHere is why the first 30 days matter so much.\n\n00:00:08.000 --> 00:00:12.000\nYou need a clear plan and a way to measure progress.\n\n00:00:12.000 --> 00:00:16.000\nThat is how you turn a small idea into a real result.\n\n00:00:16.000 --> 00:00:20.000\nRemember the takeaway and keep improving every week.\n");
 const candidates=suggestShortFormHighlights(cues,{targetDurationSeconds:15,maxCandidates:3,sceneChangeSeconds:[8,16]});
 assert.ok(candidates.length>0);
 assert.ok(candidates.length<=3);
 assert.ok(candidates[0].score>=candidates[candidates.length-1].score);
 assert.ok(candidates.every(candidate=>candidate.cueIndices.length>=2&&candidate.durationSeconds>=6.75&&candidate.durationSeconds<=20.25));
 assert.ok(candidates.some(candidate=>candidate.reasons.some(reason=>reason.includes("hook"))));
 assert.ok(candidates.some(candidate=>candidate.sceneChanges>0));
 for(let i=0;i<candidates.length;i++)for(let j=i+1;j<candidates.length;j++){
  const intersection=Math.max(0,Math.min(candidates[i].sourceEndSeconds,candidates[j].sourceEndSeconds)-Math.max(candidates[i].sourceStartSeconds,candidates[j].sourceStartSeconds));
  assert.ok(intersection/Math.min(candidates[i].durationSeconds,candidates[j].durationSeconds)<=0.5);
 }
});
test("validates short-form highlight target and candidate bounds",()=>{
 assert.throws(()=>suggestShortFormHighlights([],{targetDurationSeconds:9}),/between 10 and 90/);
 assert.throws(()=>suggestShortFormHighlights([],{maxCandidates:11}),/between 1 and 10/);
 assert.deepEqual(suggestShortFormHighlights([]),[]);
});

test("builds a non-destructive paper edit track from selected transcript cues",()=>{
 const timeline=sourceTimeline(),cues=parseTranscriptWebVtt(vtt);
 const next=createTranscriptPaperEditTrack(timeline,{
  sourceTrackId:"video-1",sourceClipId:"source-clip",newTrackId:"paper-edit",
  clipIdPrefix:"paper",startFrame:240,selectedCueIndices:[0,1],cues
 });
 const original=next.tracks.find(track=>track.id==="video-1");
 const paper=next.tracks.find(track=>track.id==="paper-edit");
 assert.equal(original.clips.length,1);
 assert.equal(paper.kind,"video");
 assert.equal(paper.clips.length,2);
 assert.deepEqual(paper.clips.map(clip=>clip.timelineStart.value),[240,288]);
 assert.deepEqual(paper.clips.map(clip=>clip.sourceRange.start.value),[0,96]);
 assert.equal(paper.clips[0].assetId,"video-asset");
 assert.equal(paper.clips[1].metadata.transcriptText,"The second selected idea.");
});

test("only requested transcript cues are assembled and source-range violations are rejected",()=>{
 const timeline=sourceTimeline(),cues=parseTranscriptWebVtt(vtt);
 const next=createTranscriptPaperEditTrack(timeline,{
  sourceTrackId:"video-1",sourceClipId:"source-clip",newTrackId:"paper-only",
  clipIdPrefix:"only",startFrame:240,selectedCueIndices:[1],cues
 });
 assert.equal(next.tracks.find(track=>track.id==="paper-only").clips.length,1);
 assert.throws(()=>createTranscriptPaperEditTrack(timeline,{
  sourceTrackId:"video-1",sourceClipId:"source-clip",newTrackId:"paper-out",
  clipIdPrefix:"out",startFrame:240,cues:[{index:9,start:11,end:12,text:"Outside source"}]
 }),/outside the selected source clip/);
});

test("rejects variable-speed source clips until transcript time mapping is exact",()=>{
 const timeline=sourceTimeline();
 timeline.tracks[0].clips[0].speedCurve=[{timeSeconds:0,speed:1},{timeSeconds:10,speed:2}];
 assert.throws(()=>createTranscriptPaperEditTrack(timeline,{
  sourceTrackId:"video-1",sourceClipId:"source-clip",newTrackId:"paper-speed",
  clipIdPrefix:"speed",startFrame:240,cues:parseTranscriptWebVtt(vtt)
 }),/constant-speed/);
});


test("uses measured source-relative audio energy as a small explainable highlight-ranking signal",()=>{
 const cues=parseTranscriptWebVtt("WEBVTT\n\n00:00:00.000 --> 00:00:04.000\nMost people make this mistake when they start a business.\n\n00:00:04.000 --> 00:00:08.000\nHere is why the first 30 days matter so much.\n\n00:00:08.000 --> 00:00:12.000\nYou need a clear plan and a way to measure progress.\n\n00:00:12.000 --> 00:00:16.000\nThat is how you turn a small idea into a real result.\n\n00:00:16.000 --> 00:00:20.000\nRemember the takeaway and keep improving every week.\n");
 const audioEnergySamples=Array.from({length:20},(_,index)=>({timeSeconds:index+0.5,rmsDbfs:index>=8&&index<16?-14:-30,peakDbfs:-5}));
 const candidates=suggestShortFormHighlights(cues,{targetDurationSeconds:15,maxCandidates:5,audioEnergySamples});
 assert.ok(candidates.some(candidate=>candidate.audioEnergy));
 const measured=candidates.find(candidate=>candidate.audioEnergy);
 assert.ok(measured.audioEnergy.sampleCount>0);
 assert.ok(measured.audioEnergy.relativeToMedianDb>0);
 assert.ok(measured.reasons.some(reason=>reason.includes("Measured RMS energy")));
 assert.ok(measured.score<=100);
});
test("does not invent audio-energy evidence when samples are absent or invalid",()=>{
 const cues=parseTranscriptWebVtt("WEBVTT\n\n00:00:00.000 --> 00:00:04.000\nMost people make this mistake when they start a business.\n\n00:00:04.000 --> 00:00:08.000\nHere is why the first 30 days matter so much.\n\n00:00:08.000 --> 00:00:12.000\nYou need a clear plan and a way to measure progress.\n");
 const without=suggestShortFormHighlights(cues,{targetDurationSeconds:10});
 assert.ok(without.every(candidate=>candidate.audioEnergy===undefined));
 const invalid=suggestShortFormHighlights(cues,{targetDurationSeconds:10,audioEnergySamples:[{timeSeconds:1,rmsDbfs:5},{timeSeconds:-1,rmsDbfs:-10}]});
 assert.ok(invalid.every(candidate=>candidate.audioEnergy===undefined));
 assert.throws(()=>suggestShortFormHighlights(cues,{audioEnergySamples:Array.from({length:7201},(_,index)=>({timeSeconds:index,rmsDbfs:-20}))}),/7,200 samples/);
});
