import test from "node:test";
import assert from "node:assert/strict";
import { normalizeSeedanceFlashReferenceSelection } from "../../src/core/seedance-flash-reference-policy.mjs";

test("accepts Flash multimodal reference counts at documented limits",()=>{
 const result=normalizeSeedanceFlashReferenceSelection({
  referenceImageAssetIds:Array.from({length:10},(_,i)=>"image-"+i),
  referenceVideoAssetIds:Array.from({length:5},(_,i)=>"video-"+i),
  referenceAudioAssetIds:Array.from({length:5},(_,i)=>"audio-"+i)
 });
 assert.equal(result.referenceImageAssetIds.length,10);
 assert.equal(result.referenceVideoAssetIds.length,5);
 assert.equal(result.referenceAudioAssetIds.length,5);
});

test("first frame shares the ten-image reference budget and disallows video references",()=>{
 assert.throws(()=>normalizeSeedanceFlashReferenceSelection({
  startFrameAssetId:"first-frame",referenceImageAssetIds:Array.from({length:10},(_,i)=>"image-"+i)
 }),/uses one of the 10/);
 assert.throws(()=>normalizeSeedanceFlashReferenceSelection({
  startFrameAssetId:"first-frame",referenceVideoAssetIds:["video-1"]
 }),/only for Flash text-to-video/);
});

test("Flash video-to-video rejects extra reference collections until worker support is implemented",()=>{
 for(const key of ["referenceImageAssetIds","referenceVideoAssetIds","referenceAudioAssetIds"]){
  assert.throws(()=>normalizeSeedanceFlashReferenceSelection({operation:"video-to-video",[key]:["asset-1"]}),/not enabled for video-to-video/);
 }
});

test("rejects duplicate, blank and excessive reference IDs",()=>{
 assert.throws(()=>normalizeSeedanceFlashReferenceSelection({referenceImageAssetIds:["same","same"]}),/duplicate/);
 assert.throws(()=>normalizeSeedanceFlashReferenceSelection({referenceAudioAssetIds:[" "]}),/non-empty/);
 assert.throws(()=>normalizeSeedanceFlashReferenceSelection({referenceVideoAssetIds:Array.from({length:6},(_,i)=>"v-"+i)}),/at most 5/);
});

test("a single asset cannot be assigned to multiple reference roles",()=>{
 assert.throws(()=>normalizeSeedanceFlashReferenceSelection({
  startFrameAssetId:"same",referenceImageAssetIds:["same"]
 }),/more than one reference role/);
});
