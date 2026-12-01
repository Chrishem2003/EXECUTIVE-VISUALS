import test from "node:test";
import assert from "node:assert/strict";
import { createGeneratedVideoClip, validateTimeline, createTimeline, addTrack, addClip, insertWorkflowCaptionAsset, insertWorkflowDubbingAsset } from "../../src/core/timeline.ts";

test("workflow-generated video clip preserves source duration, frame rate and provenance",()=>{
 const timeline=createTimeline("project-1","timeline-1","Generated sequence",{numerator:24,denominator:1});
 const withTrack=addTrack(timeline,{id:"video-track",name:"Video 1",kind:"video",enabled:true,locked:false,clips:[]});
 const clip=createGeneratedVideoClip({
  id:"clip-1",assetId:"cloud-asset-1",name:"Generated scene.mp4",durationSeconds:5,
  frameRate:withTrack.frameRate,startFrame:48,
  metadata:{workflowRunId:"run-1",provider:"runway",model:"model-router",cloudAssetId:"cloud-asset-1"}
 });
 const next=addClip(withTrack,"video-track",clip);
 assert.equal(next.tracks[0].clips[0].timelineStart.value,48);
 assert.equal(next.tracks[0].clips[0].duration.value,120);
 assert.equal(next.tracks[0].clips[0].sourceRange.duration.value,120);
 assert.equal(next.tracks[0].clips[0].metadata.workflowRunId,"run-1");
 assert.equal(validateTimeline(next).valid,true);
});

test("workflow-generated video clip rejects invalid identity, duration and frame rate",()=>{
 const base={id:"clip",assetId:"asset",name:"clip.mp4",durationSeconds:5,frameRate:{numerator:24,denominator:1}};
 assert.throws(()=>createGeneratedVideoClip({...base,id:""}),/requires an ID/);
 assert.throws(()=>createGeneratedVideoClip({...base,durationSeconds:0}),/duration must be/);
 assert.throws(()=>createGeneratedVideoClip({...base,durationSeconds:3601}),/duration must be/);
 assert.throws(()=>createGeneratedVideoClip({...base,frameRate:{numerator:0,denominator:1}}),/valid timeline frame rate/);
});

test("workflow-generated video clip clamps its insertion frame to zero",()=>{
 const clip=createGeneratedVideoClip({id:"clip",assetId:"asset",name:"clip.mp4",durationSeconds:5,frameRate:{numerator:30,denominator:1},startFrame:-10});
 assert.equal(clip.timelineStart.value,0);
 assert.equal(clip.duration.value,150);
});

test("workflow WebVTT caption asset inserts into an available caption lane at the requested playhead",()=>{
 const base=createTimeline("project-1","timeline-1","Caption edit",{numerator:24,denominator:1});
 const withVideo=addTrack(base,{id:"video",name:"Video 1",kind:"video",enabled:true,locked:false,clips:[]});
 const withCaptions=addTrack(withVideo,{id:"captions",name:"Captions",kind:"caption",enabled:true,locked:false,clips:[]});
 const next=insertWorkflowCaptionAsset(withCaptions,{id:"caption-clip",assetId:"vtt-asset",name:"captions-en.vtt",mediaType:"text/vtt",durationSeconds:12.1,startSeconds:4,newTrackId:"unused"});
 const track=next.tracks.find(item=>item.id==="captions");
 assert.equal(track.clips.length,1);
 assert.equal(track.clips[0].timelineStart.value,96);
 assert.equal(track.clips[0].duration.value,291);
 assert.equal(track.clips[0].assetId,"vtt-asset");
 assert.equal(track.clips[0].metadata.captionFormat,"webvtt");
 assert.equal(validateTimeline(next).valid,true);
});

test("workflow WebVTT caption insertion creates a separate lane when existing caption lanes are locked or overlap",()=>{
 const base=createTimeline("project-1","timeline-1","Caption edit",{numerator:30,denominator:1});
 const withVideo=addTrack(base,{id:"video",name:"Video 1",kind:"video",enabled:true,locked:false,clips:[]});
 const withTrack=addTrack(withVideo,{id:"locked-captions",name:"Captions",kind:"caption",enabled:true,locked:true,clips:[]});
 const occupied=addTrack(withTrack,{id:"occupied",name:"Captions 2",kind:"caption",enabled:true,locked:false,clips:[]});
 const first=addClip(occupied,"occupied",{id:"existing",assetId:"existing-vtt",name:"existing.vtt",sourceRange:{start:{value:0,rate:30},duration:{value:300,rate:30}},timelineStart:{value:0,rate:30},duration:{value:300,rate:30},enabled:true});
 const next=insertWorkflowCaptionAsset(first,{id:"new-caption",assetId:"new-vtt",name:"new.vtt",mediaType:"text/vtt",durationSeconds:10,startSeconds:0,newTrackId:"new-track"});
 assert.equal(next.tracks.length,4);
 assert.equal(next.tracks[3].name,"Captions 3");
 assert.equal(next.tracks[3].clips[0].assetId,"new-vtt");
 assert.equal(validateTimeline(next).valid,true);
});

test("workflow WebVTT caption insertion rejects unsafe formats, missing identity and invalid duration",()=>{
 const base=createTimeline("project-1","timeline-1","Caption edit");
 const common={id:"clip",trackId:"",assetId:"asset",name:"captions.vtt",mediaType:"text/vtt",durationSeconds:5,newTrackId:"track"};
 assert.throws(()=>insertWorkflowCaptionAsset(base,{...common,mediaType:"text/plain"}),/WebVTT/i);
 assert.throws(()=>insertWorkflowCaptionAsset(base,{...common,name:"captions.mp4"}),/WebVTT/i);
 assert.throws(()=>insertWorkflowCaptionAsset(base,{...common,id:""}),/clip ID/i);
 assert.throws(()=>insertWorkflowCaptionAsset(base,{...common,durationSeconds:0}),/duration/i);
 assert.throws(()=>insertWorkflowCaptionAsset(base,{...common,startSeconds:-1}),/timeline start/i);
});


const dubbingInput=(overrides={})=>({
 id:"dub-fr-clip-1",assetId:"private-dub-fr",name:"localized-fr.wav",mediaType:"audio/wav",
 durationSeconds:4.25,locale:"fr-FR",localizationProjectId:"localization-project-1",
 languageId:"elevenlabs-language-1",sourceAssetId:"private-source-video",
 startSeconds:12,newTrackId:"dub-fr-track",...overrides
});

test("workflow dubbing insertion adds a private localized dialogue lane without replacing the source mix",()=>{
 const base=createTimeline("project-1","timeline-1","Localized master",{numerator:24,denominator:1});
 const source=addTrack(base,{id:"original-audio",name:"Original Dialogue",kind:"audio",enabled:true,locked:false,clips:[]});
 const sourceClip={id:"source-audio-clip",assetId:"private-source-audio",name:"Original audio.wav",
  sourceRange:{start:{value:0,rate:24},duration:{value:240,rate:24}},
  timelineStart:{value:0,rate:24},duration:{value:240,rate:24},enabled:true};
 const withSource=addClip(source,"original-audio",sourceClip);
 const next=insertWorkflowDubbingAsset(withSource,dubbingInput());
 assert.equal(next.tracks.length,2);
 assert.equal(next.tracks[0].clips[0].assetId,"private-source-audio");
 const dubbed=next.tracks[1];
 assert.equal(dubbed.name,"Dubbed Audio · fr-FR");
 assert.equal(dubbed.kind,"audio");
 assert.equal(dubbed.clips[0].assetId,"private-dub-fr");
 assert.equal(dubbed.clips[0].timelineStart.value,288);
 assert.equal(dubbed.clips[0].duration.value,102);
 assert.deepEqual(dubbed.clips[0].metadata,{
  generated:true,source:"workflow-dubbing-localization",role:"localized-dialogue",provider:"elevenlabs",
  locale:"fr-FR",localizationProjectId:"localization-project-1",languageId:"elevenlabs-language-1",
  sourceAssetId:"private-source-video",mediaType:"audio/wav"
 });
 assert.equal(validateTimeline(next).valid,true);
});

test("workflow dubbing insertion reuses a free locale lane and creates another lane for overlaps",()=>{
 const base=createTimeline("project-1","timeline-1","Localized master");
 const first=insertWorkflowDubbingAsset(base,dubbingInput({id:"dub-1",startSeconds:0,durationSeconds:3,newTrackId:"dub-track-1"}));
 const second=insertWorkflowDubbingAsset(first,dubbingInput({id:"dub-2",startSeconds:4,durationSeconds:3,newTrackId:"unused-track"}));
 assert.equal(second.tracks.length,1);
 assert.equal(second.tracks[0].clips.length,2);
 const overlapping=insertWorkflowDubbingAsset(second,dubbingInput({id:"dub-3",startSeconds:2,durationSeconds:3,newTrackId:"dub-track-2"}));
 assert.equal(overlapping.tracks.length,2);
 assert.equal(overlapping.tracks[1].name,"Dubbed Audio · fr-FR (2)");
 assert.equal(overlapping.tracks[1].clips[0].id,"dub-3");
 assert.equal(validateTimeline(overlapping).valid,true);
});

test("workflow dubbing insertion validates media, locale, source references and bounded timing",()=>{
 const base=createTimeline("project-1","timeline-1","Localized master");
 const input=dubbingInput();
 assert.throws(()=>insertWorkflowDubbingAsset(base,{...input,mediaType:"video/mp4"}),/audio assets/i);
 assert.throws(()=>insertWorkflowDubbingAsset(base,{...input,mediaType:"audio/mpeg"}),/matching filename extension/i);
 assert.throws(()=>insertWorkflowDubbingAsset(base,{...input,name:"localized-fr.mp4"}),/audio assets/i);
 assert.throws(()=>insertWorkflowDubbingAsset(base,{...input,locale:"not a locale"}),/BCP-47/i);
 assert.throws(()=>insertWorkflowDubbingAsset(base,{...input,sourceAssetId:""}),/source asset/i);
 assert.throws(()=>insertWorkflowDubbingAsset(base,{...input,durationSeconds:0}),/duration/i);
 assert.throws(()=>insertWorkflowDubbingAsset(base,{...input,startSeconds:-1}),/timeline start/i);
 assert.throws(()=>insertWorkflowDubbingAsset(base,{...input,mediaType:undefined}),/audio assets/i);
});


test("workflow dubbing insertion keeps similar locale tags on separate audio lanes",()=>{
 const base=createTimeline("project-1","timeline-1","Localized master");
 const regional=insertWorkflowDubbingAsset(base,dubbingInput({id:"dub-regional",locale:"fr-FR",newTrackId:"track-regional"}));
 const language=insertWorkflowDubbingAsset(regional,dubbingInput({id:"dub-language",locale:"fr",newTrackId:"track-language"}));
 assert.equal(language.tracks.length,2);
 assert.equal(language.tracks[0].name,"Dubbed Audio · fr-FR");
 assert.equal(language.tracks[1].name,"Dubbed Audio · fr");
});
