import test from "node:test";
import assert from "node:assert/strict";
import { planVideoEditSession } from "../video-edit-session-planner.mjs";

const edit=(overrides={})=>({id:"edit-1",shotId:"shot-1",tool:"prompt-edit",startSeconds:0,endSeconds:8,prompt:"Change the jacket to red. Preserve the person, camera and background.",...overrides});

test("plans a multi-shot edit session with deterministic stack order and cost estimates",()=>{
 const result=planVideoEditSession({sourceDurationSeconds:60,resolution:"720p",pricingDate:"2026-12-03",maxEstimatedUsd:20,edits:[
  edit(),
  edit({id:"edit-2",shotId:"shot-1",tool:"relight",startSeconds:0,endSeconds:8,afterEditId:"edit-1",prompt:"Warm the key light; preserve all other details."}),
  edit({id:"edit-3",shotId:"shot-2",startSeconds:24,endSeconds:32,prompt:"Remove the distracting sign; preserve the street."})
 ]});
 assert.deepEqual(result.edits.map(x=>x.id),["edit-1","edit-3","edit-2"]);
 assert.ok(result.edits.findIndex(x=>x.id==="edit-1")<result.edits.findIndex(x=>x.id==="edit-2"));
 assert.equal(result.summary.editCount,3);
 assert.equal(result.summary.shotCount,2);
 assert.equal(result.summary.providerRequestsSubmitted,false);
 assert.equal(result.summary.creditsReserved,false);
 assert.equal(result.summary.sourceMutationPerformed,false);
 assert.equal(result.summary.executionAllowed,false);
 assert.ok(result.edits.every(x=>x.sourceImmutable&&x.preserveOutsideSelectedRange));
 assert.ok(result.summary.estimatedProviderCostTotal>0);
});

test("rejects overlapping same-shot edits unless they are explicitly stacked",()=>{
 assert.throws(()=>planVideoEditSession({sourceDurationSeconds:30,edits:[edit(),edit({id:"edit-2",startSeconds:4,endSeconds:10})]}),e=>e.code==="VIDEO_EDIT_STACK_ORDER_REQUIRED");
 const result=planVideoEditSession({sourceDurationSeconds:30,edits:[edit(),edit({id:"edit-2",startSeconds:4,endSeconds:10,afterEditId:"edit-1"})]});
 assert.equal(result.summary.editCount,2);
});

test("supports keyframe-guided edits with one consistent time range",()=>{
 const result=planVideoEditSession({sourceDurationSeconds:30,edits:[edit({
  keyframes:[
   {seconds:1,assetId:"asset-frame-1",range:{startSeconds:0,endSeconds:6}},
   {seconds:5,assetId:"asset-frame-2",range:{startSeconds:0,endSeconds:6}}
  ]
 })]});
 assert.equal(result.edits[0].keyframes.length,2);
 assert.deepEqual(result.edits[0].editRange,{startSeconds:0,endSeconds:6});
});

test("plans frame-anchored normalized edit regions only for explicitly requested change targets",()=>{
 const result=planVideoEditSession({sourceDurationSeconds:30,edits:[edit({
  changeTargets:["wardrobe","lighting"],
  preserveElements:["identity","face","background","camera-movement","outside-selected-range"],
  keyframes:[{seconds:1,assetId:"frame-1"},{seconds:5,assetId:"frame-2"}],
  editRegions:[
   {id:"jacket-region",target:"wardrobe",keyframeSeconds:1,bounds:{x:0.2,y:0.15,width:0.35,height:0.7}},
   {id:"key-light-region",target:"lighting",keyframeSeconds:5,bounds:{x:0.1,y:0.05,width:0.8,height:0.8}}
  ]
 })]});
 assert.equal(result.edits[0].editRegions.length,2);
 assert.equal(result.edits[0].editRegions[0].coordinateSpace,"normalized-frame");
 assert.equal(result.edits[0].editRegions[0].outsideRegionPolicy,"preserve");
 assert.equal(result.summary.scopedRegionCount,2);
 assert.equal(result.summary.executionAllowed,false);
});

test("plans temporal region tracks with ordered keyframe samples and explicit interpolation",()=>{
 const result=planVideoEditSession({sourceDurationSeconds:30,edits:[edit({
  changeTargets:["wardrobe"],preserveElements:["identity","face","outside-selected-range"],
  keyframes:[{seconds:1,assetId:"frame-1"},{seconds:3,assetId:"frame-2"},{seconds:6,assetId:"frame-3"}],
  editRegions:[{id:"moving-jacket",target:"wardrobe",trackKeyframes:[
   {seconds:1,bounds:{x:0.2,y:0.2,width:0.25,height:0.6}},
   {seconds:3,bounds:{x:0.3,y:0.2,width:0.25,height:0.6}},
   {seconds:6,bounds:{x:0.45,y:0.2,width:0.25,height:0.6}}
  ]}]
 })]});
 const track=result.edits[0].editRegions[0];
 assert.equal(track.trackingMode,"keyframe-track");
 assert.equal(track.interpolation,"linear-normalized");
 assert.deepEqual(track.trackKeyframes.map(frame=>frame.seconds),[1,3,6]);
 assert.equal(track.outsideRegionPolicy,"preserve");
});

test("rejects incomplete, unordered, unanchored and mixed static/temporal region tracks",()=>{
 const base={changeTargets:["wardrobe"],preserveElements:["identity"],keyframes:[{seconds:1,assetId:"frame-1"},{seconds:3,assetId:"frame-2"}]};
 const sampleA={seconds:1,bounds:{x:0.1,y:0.1,width:0.4,height:0.5}};
 const sampleB={seconds:3,bounds:{x:0.2,y:0.1,width:0.4,height:0.5}};
 const plan=trackKeyframes=>planVideoEditSession({sourceDurationSeconds:30,edits:[edit({...base,editRegions:[{id:"track",target:"wardrobe",trackKeyframes}]})]});
 assert.throws(()=>plan([]),e=>e.code==="VIDEO_EDIT_REGION_TRACK_INVALID");
 assert.throws(()=>plan([sampleA]),e=>e.code==="VIDEO_EDIT_REGION_TRACK_INVALID");
 assert.throws(()=>plan([sampleB,sampleA]),e=>e.code==="VIDEO_EDIT_REGION_KEYFRAME_REQUIRED");
 assert.throws(()=>plan([sampleA,{...sampleB,seconds:2}]),e=>e.code==="VIDEO_EDIT_REGION_KEYFRAME_REQUIRED");
 assert.throws(()=>plan([sampleA,sampleB].map(sample=>({...sample,bounds:{...sample.bounds,x:0.9,width:0.3}}))),e=>e.code==="VIDEO_EDIT_REGION_BOUNDS_INVALID");
 assert.throws(()=>planVideoEditSession({sourceDurationSeconds:30,edits:[edit({...base,editRegions:[{
  id:"mixed",target:"wardrobe",keyframeSeconds:1,bounds:sampleA.bounds,trackKeyframes:[sampleA,sampleB]
 }]})]}),e=>e.code==="VIDEO_EDIT_REGION_INVALID");
});

test("rejects edit regions that are not anchored to a supplied keyframe",()=>{
 assert.throws(()=>planVideoEditSession({sourceDurationSeconds:30,edits:[edit({
  changeTargets:["wardrobe"],preserveElements:["identity"],
  keyframes:[{seconds:1,assetId:"frame-1"}],
  editRegions:[{id:"jacket",target:"wardrobe",keyframeSeconds:2,bounds:{x:0.1,y:0.1,width:0.5,height:0.5}}]
 })]}),e=>e.code==="VIDEO_EDIT_REGION_KEYFRAME_REQUIRED");
});

test("rejects edit regions outside the declared change targets",()=>{
 assert.throws(()=>planVideoEditSession({sourceDurationSeconds:30,edits:[edit({
  changeTargets:["wardrobe"],preserveElements:["identity"],
  keyframes:[{seconds:1,assetId:"frame-1"}],
  editRegions:[{id:"background",target:"background",keyframeSeconds:1,bounds:{x:0,y:0,width:1,height:1}}]
 })]}),e=>e.code==="VIDEO_EDIT_REGION_TARGET_MISMATCH");
});

test("rejects zero-area, out-of-frame and duplicate edit regions",()=>{
 const base={changeTargets:["wardrobe"],preserveElements:["identity"],keyframes:[{seconds:1,assetId:"frame-1"}]};
 const region={id:"jacket",target:"wardrobe",keyframeSeconds:1,bounds:{x:0.1,y:0.1,width:0.5,height:0.5}};
 assert.throws(()=>planVideoEditSession({sourceDurationSeconds:30,edits:[edit({...base,editRegions:[{...region,bounds:{x:0.9,y:0.1,width:0.5,height:0.5}}]})]}),e=>e.code==="VIDEO_EDIT_REGION_BOUNDS_INVALID");
 assert.throws(()=>planVideoEditSession({sourceDurationSeconds:30,edits:[edit({...base,editRegions:[{...region,bounds:{x:0.1,y:0.1,width:0,height:0.5}}]})]}),e=>e.code==="VIDEO_EDIT_REGION_BOUNDS_INVALID");
 assert.throws(()=>planVideoEditSession({sourceDurationSeconds:30,edits:[edit({...base,editRegions:[region,region]})]}),e=>e.code==="VIDEO_EDIT_REGION_INVALID");
});

test("rejects keyframes outside the selected segment or inconsistent range declarations",()=>{
 assert.throws(()=>planVideoEditSession({sourceDurationSeconds:30,edits:[edit({keyframes:[{seconds:9,assetId:"frame"}]})]}));
 assert.throws(()=>planVideoEditSession({sourceDurationSeconds:30,edits:[edit({keyframes:[
  {seconds:1,assetId:"frame-1",range:{startSeconds:0,endSeconds:6}},
  {seconds:5,assetId:"frame-2"}
 ]})]}));
});

test("rejects missing dependencies, dependency cycles, and duplicate IDs",()=>{
 assert.throws(()=>planVideoEditSession({sourceDurationSeconds:30,edits:[edit({afterEditId:"missing"})]}));
 assert.throws(()=>planVideoEditSession({sourceDurationSeconds:30,edits:[edit({afterEditId:"edit-2"}),edit({id:"edit-2",afterEditId:"edit-1"})]}));
 assert.throws(()=>planVideoEditSession({sourceDurationSeconds:30,edits:[edit(),edit()]}));
});

test("blocks over-budget sessions and never silently allows execution",()=>{
 const result=planVideoEditSession({sourceDurationSeconds:30,maxEstimatedUsd:0.01,edits:[edit()]});
 assert.equal(result.summary.withinBudget,false);
 assert.equal(result.summary.executionAllowed,false);
 assert.equal(result.edits[0].executionAllowed,false);
});

test("requires explicit change and preservation intent before a revision can be considered fully specified",()=>{
 const explicit=planVideoEditSession({sourceDurationSeconds:30,edits:[edit({
  changeTargets:["wardrobe","lighting"],
  preserveElements:["identity","face","background","camera-movement","outside-selected-range"]
 })]});
 assert.equal(explicit.edits[0].editIntent.status,"explicit");
 assert.deepEqual(explicit.edits[0].editIntent.changeTargets,["wardrobe","lighting"]);
 assert.deepEqual(explicit.edits[0].editIntent.preserveElements,["identity","face","background","camera-movement","outside-selected-range"]);
 assert.equal(explicit.summary.explicitIntentCount,1);
 assert.equal(explicit.summary.clarificationRequiredCount,0);
 assert.equal(explicit.edits[0].requiresHumanReview,true);
 assert.ok(explicit.edits[0].editIntent.reviewChecklist.some(item=>item.includes("adjacent shots")));
 assert.equal(explicit.summary.executionAllowed,false);
});

test("marks underspecified natural-language edits for clarification instead of guessing preservation intent",()=>{
 const result=planVideoEditSession({sourceDurationSeconds:30,edits:[edit()]});
 assert.equal(result.edits[0].editIntent.status,"clarification-required");
 assert.equal(result.summary.explicitIntentCount,0);
 assert.equal(result.summary.clarificationRequiredCount,1);
 assert.equal(result.edits[0].requiresHumanReview,true);
 assert.ok(result.edits[0].editIntent.questions.length>=2);
});

test("rejects incomplete, contradictory, duplicate and unsupported revision intent",()=>{
 assert.throws(()=>planVideoEditSession({sourceDurationSeconds:30,edits:[edit({changeTargets:["wardrobe"]})]}),e=>e.code==="VIDEO_EDIT_INTENT_INCOMPLETE");
 assert.throws(()=>planVideoEditSession({sourceDurationSeconds:30,edits:[edit({changeTargets:["wardrobe"],preserveElements:["wardrobe"]})]}),e=>e.code==="VIDEO_EDIT_INTENT_CONFLICT");
 assert.throws(()=>planVideoEditSession({sourceDurationSeconds:30,edits:[edit({changeTargets:["wardrobe","wardrobe"],preserveElements:["identity"]})]}));
 assert.throws(()=>planVideoEditSession({sourceDurationSeconds:30,edits:[edit({changeTargets:["magic"],preserveElements:["identity"]})]}));
});

test("validates session, prompt and selected source segment bounds",()=>{
 assert.throws(()=>planVideoEditSession({sourceDurationSeconds:1,edits:[edit()]}));
 assert.throws(()=>planVideoEditSession({sourceDurationSeconds:30,edits:[edit({startSeconds:0,endSeconds:31})]}));
 assert.throws(()=>planVideoEditSession({sourceDurationSeconds:30,edits:[edit({startSeconds:0,endSeconds:1})]}));
 assert.throws(()=>planVideoEditSession({sourceDurationSeconds:30,edits:[edit({prompt:" "})]}));
});
