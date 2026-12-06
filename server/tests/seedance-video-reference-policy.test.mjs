import test from "node:test";
import assert from "node:assert/strict";
import { normalizeSeedanceVideoReferenceSelection } from "../../src/core/seedance-video-reference-policy.mjs";

test("Seedance 2.5 allows 30 images, 10 videos and 10 audio references for text-to-video",()=>{
 const result=normalizeSeedanceVideoReferenceSelection({
  model:"seedance2_5",operation:"text-to-video",
  referenceImageAssetIds:Array.from({length:30},(_,i)=>"image-"+i),
  referenceVideoAssetIds:Array.from({length:10},(_,i)=>"video-"+i),
  referenceAudioAssetIds:Array.from({length:10},(_,i)=>"audio-"+i)
 });
 assert.equal(result.referenceImageAssetIds.length,30);
 assert.equal(result.referenceVideoAssetIds.length,10);
 assert.equal(result.referenceAudioAssetIds.length,10);
});

test("Seedance 2.5 video-to-video reserves one video slot for the source",()=>{
 const result=normalizeSeedanceVideoReferenceSelection({
  model:"seedance2_5",operation:"video-to-video",
  referenceImageAssetIds:Array.from({length:30},(_,i)=>"image-"+i),
  referenceVideoAssetIds:Array.from({length:9},(_,i)=>"video-"+i),
  referenceAudioAssetIds:Array.from({length:10},(_,i)=>"audio-"+i)
 });
 assert.equal(result.referenceVideoAssetIds.length,9);
 assert.throws(()=>normalizeSeedanceVideoReferenceSelection({
  model:"seedance2_5",operation:"video-to-video",referenceVideoAssetIds:Array.from({length:10},(_,i)=>"video-"+i)
 }),/at most 9/);
});

test("Seedance Flash video-to-video enforces 10 image, 4 extra video and 5 audio limits",()=>{
 const result=normalizeSeedanceVideoReferenceSelection({
  model:"seedance2_5_flash",operation:"video-to-video",
  referenceImageAssetIds:Array.from({length:10},(_,i)=>"image-"+i),
  referenceVideoAssetIds:Array.from({length:4},(_,i)=>"video-"+i),
  referenceAudioAssetIds:Array.from({length:5},(_,i)=>"audio-"+i)
 });
 assert.equal(result.referenceImageAssetIds.length,10);
 assert.equal(result.referenceVideoAssetIds.length,4);
 assert.equal(result.referenceAudioAssetIds.length,5);
 assert.throws(()=>normalizeSeedanceVideoReferenceSelection({
  model:"seedance2_5_flash",operation:"video-to-video",referenceVideoAssetIds:Array.from({length:5},(_,i)=>"video-"+i)
 }),/at most 4/);
});

test("image-to-video reference mode accepts image limits while keyframe mode stays separate",()=>{
 assert.doesNotThrow(()=>normalizeSeedanceVideoReferenceSelection({
  model:"seedance2_5_flash",operation:"image-to-video",
  referenceImageAssetIds:Array.from({length:10},(_,i)=>"image-"+i)
 }));
 assert.throws(()=>normalizeSeedanceVideoReferenceSelection({
  model:"seedance2_5_flash",operation:"image-to-video",startFrameAssetId:"first",
  referenceImageAssetIds:["image"]
 }),/cannot be mixed/);
 assert.throws(()=>normalizeSeedanceVideoReferenceSelection({
  model:"seedance2_5_flash",operation:"image-to-video",startFrameAssetId:"first",
  referenceAudioAssetIds:["audio"]
 }),/cannot be mixed/);
});

test("image-to-video rejects video references and source edits reject first-frame roles",()=>{
 assert.throws(()=>normalizeSeedanceVideoReferenceSelection({
  model:"seedance2_5",operation:"image-to-video",referenceVideoAssetIds:["video"]
 }),/does not accept reference videos/);
 assert.throws(()=>normalizeSeedanceVideoReferenceSelection({
  model:"seedance2_5",operation:"video-to-video",startFrameAssetId:"frame"
 }),/cannot also select a first-frame/);
});

test("Seedance references reject duplicate asset roles and unsupported models",()=>{
 assert.throws(()=>normalizeSeedanceVideoReferenceSelection({
  model:"seedance2_5",operation:"video-to-video",
  referenceImageAssetIds:["same"],referenceAudioAssetIds:["same"]
 }),/more than one/);
 assert.throws(()=>normalizeSeedanceVideoReferenceSelection({model:"gen4.5"}),/verified Seedance/);
});
