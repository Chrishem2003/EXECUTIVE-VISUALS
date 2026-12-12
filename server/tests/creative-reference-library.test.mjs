import test from "node:test";
import assert from "node:assert/strict";
import {addCreativeReference,assignCreativeReferenceToClip,readAssignedCreativeReferenceIds,readCreativeReferences,removeCreativeReference,removeCreativeReferenceFromClip} from "../../src/core/creative-reference-library.ts";
const asset={id:"asset-image-1",mediaType:"image/png",projectId:"project-1"};
const reference={id:"ref-1",assetId:asset.id,role:"character",label:"Lead character",notes:"Blue jacket, short hair"};
test("adds a typed visual reference to timeline metadata without changing other metadata",()=>{
 const result=addCreativeReference({campaignId:"campaign-1"},reference,asset,{projectId:"project-1"});
 assert.equal(result.campaignId,"campaign-1");
 assert.deepEqual(readCreativeReferences(result.creativeReferences).map(({id,assetId,role,label,notes})=>({id,assetId,role,label,notes})),[reference]);
});
test("rejects non-visual assets and cross-project reference leakage",()=>{
 assert.throws(()=>addCreativeReference({},reference,{...asset,mediaType:"audio/mpeg"},{projectId:"project-1"}),/image or video/);
 assert.throws(()=>addCreativeReference({},reference,{...asset,projectId:"project-2"},{projectId:"project-1"}),/selected cloud project/);
});
test("rejects duplicate asset-role pairs and enforces bounded metadata",()=>{
 const existing=addCreativeReference({},reference,asset);
 assert.throws(()=>addCreativeReference(existing,{...reference,id:"ref-2"},asset),/already saved/);
 const long=addCreativeReference({}, {...reference,notes:"x".repeat(900)},asset);
 assert.equal(readCreativeReferences(long.creativeReferences)[0].notes.length,500);
});
test("assigns and removes references from a shot without mutating its original metadata",()=>{
 const refs=readCreativeReferences([ {...reference,createdAt:"2026-12-04T00:00:00.000Z"} ]);
 const clip={id:"clip-1",metadata:{source:"camera-original"}};
 const assigned=assignCreativeReferenceToClip(clip,"ref-1",refs);
 assert.deepEqual(readAssignedCreativeReferenceIds(assigned),["ref-1"]);
 assert.deepEqual(clip.metadata,{source:"camera-original"});
 const removed=removeCreativeReferenceFromClip(assigned,"ref-1");
 assert.deepEqual(readAssignedCreativeReferenceIds(removed),[]);
});
test("rejects assigning a reference not saved in the timeline",()=>{
 assert.throws(()=>assignCreativeReferenceToClip({id:"clip-1"},"missing",[]),/not in this timeline/);
});
test("removes a reference and preserves unrelated timeline metadata",()=>{
 const saved=addCreativeReference({campaignId:"campaign-1"},reference,asset);
 const removed=removeCreativeReference(saved,"ref-1");
 assert.equal(removed.campaignId,"campaign-1");
 assert.deepEqual(removed.creativeReferences,[]);
});
