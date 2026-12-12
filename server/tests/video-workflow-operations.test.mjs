import { readFileSync } from "node:fs";
import test from "node:test";
import assert from "node:assert/strict";
import { getVideoWorkflowOperationOptions, validateRunwayRouterVideoSourceInput, validateHappyWanReferenceSelection } from "../../src/core/video-workflow-operations.mjs";

test("Seedance 2.5 exposes generation, video transformation and draft enhancement", () => {
  assert.deepEqual(getVideoWorkflowOperationOptions("runway", "seedance2_5").map(option => option.id), [
    "generate", "video-to-video", "draft-enhancement"
  ]);
});

test("Seedance enhancement is a stable operation option with a clear 1080p label", () => {
  const option = getVideoWorkflowOperationOptions("runway", "seedance2_5").find(value => value.id === "draft-enhancement");
  assert.deepEqual(option, { id: "draft-enhancement", label: "Enhance completed draft to 1080p" });
});

test("supported video-to-video models expose only operations they support", () => {
  for (const model of ["kling_4", "kling_4_flash", "gemini_omni_flash_1.2"]) {
    assert.deepEqual(getVideoWorkflowOperationOptions("runway", model).map(option => option.id), ["generate", "video-to-video"]);
  }
  assert.deepEqual(getVideoWorkflowOperationOptions("runway", "gen4.5").map(option => option.id), ["generate"]);
});

test("Luma operations and unknown providers remain separate from Runway draft enhancement", () => {
  assert.deepEqual(getVideoWorkflowOperationOptions("luma", "ray-3.2").map(option => option.id), ["generate", "edit", "reframe"]);
  assert.deepEqual(getVideoWorkflowOperationOptions("other", "seedance2_5").map(option => option.id), ["generate"]);
});

test("operation option objects are fresh so UI mutation cannot alter future menus", () => {
  const first = getVideoWorkflowOperationOptions("runway", "seedance2_5");
  first[2].label = "mutated";
  const second = getVideoWorkflowOperationOptions("runway", "seedance2_5");
  assert.equal(second[2].label, "Enhance completed draft to 1080p");
});

test("workflow editor uses the shared operation policy and reveals the draft source field dynamically", () => {
  const ui = readFileSync(new URL("../../src/platform/workflow-workspace.ts", import.meta.url), "utf8");
  assert.match(ui, /getVideoWorkflowOperationOptions\(provider,model\)/);
  assert.match(ui, /getVideoWorkflowOperationOptions\(provider,modelValue\)/);
  assert.match(ui, /data-wf-draft-enhancement/);
  assert.match(ui, /draftPanel\.hidden=activeOperation!=="draft-enhancement"/);
  assert.match(ui, /draftInput\.disabled=activeOperation!=="draft-enhancement"/);
});


test("Runway Model Router exposes text, first-frame and source-video operations",()=>{
  assert.deepEqual(getVideoWorkflowOperationOptions("runway","model-router").map(option=>option.id),[
    "text-to-video","image-to-video","video-to-video"
  ]);
});


test("workflow editor enables first-frame and source-video input for Runway Model Router",()=>{
  const ui=readFileSync(new URL("../../src/platform/workflow-workspace.ts",import.meta.url),"utf8");
  assert.match(ui,/routerRunway&&operation==="image-to-video"/);
  assert.match(ui,/routerRunway&&activeOperation==="image-to-video"/);
  assert.match(ui,/Choose a private first-frame image from this project/);
  assert.match(ui,/routerRunway&&activeOperation==="video-to-video"/);
  assert.match(ui,/routerRunway&&operation==="video-to-video"/);
  assert.match(ui,/routerRunway\?\["text-to-video","image-to-video","video-to-video"\]\.includes\(operation\)/);
});


test("Runway Model Router video-to-video requires a private source and explicit rights", () => {
  assert.equal(validateRunwayRouterVideoSourceInput({
    sourceVideoAssetId: " private-source-asset ",
    rightsConfirmed: true
  }), "private-source-asset");
  assert.throws(() => validateRunwayRouterVideoSourceInput({ rightsConfirmed: true }), /private source-video asset/);
  assert.throws(() => validateRunwayRouterVideoSourceInput({
    sourceVideoAssetId: "private-source-asset", rightsConfirmed: false
  }), /Confirm rights/);
});

test("Runway Model Router video-to-video rejects incompatible image and keyframe references", () => {
  const base = { sourceVideoAssetId: "private-source-asset", rightsConfirmed: true };
  assert.throws(() => validateRunwayRouterVideoSourceInput({ ...base, startFrameAssetId: "first-frame" }), /cannot be combined/);
  assert.throws(() => validateRunwayRouterVideoSourceInput({ ...base, endFrameAssetId: "last-frame" }), /cannot be combined/);
  assert.throws(() => validateRunwayRouterVideoSourceInput({ ...base, referenceImageAssetIds: ["image-ref"] }), /cannot be combined/);
  assert.throws(() => validateRunwayRouterVideoSourceInput({ ...base, keyframeIndexes: ["12"] }), /cannot be combined/);
});

test("workflow editor delegates Runway Router source-video validation to the tested core contract", () => {
  const ui = readFileSync(new URL("../../src/platform/workflow-workspace.ts", import.meta.url), "utf8");
  assert.match(ui, /validateRunwayRouterVideoSourceInput\(/);
});


test("main Video Studio uses the shared operation policy for source-video edits", () => {
  const app = readFileSync(new URL("../../src/platform/app.ts", import.meta.url), "utf8");
  assert.match(app, /getVideoWorkflowOperationOptions\("runway",selected\.model\.id\)\.some\(value=>value\.id==="video-to-video"\)/);
  assert.match(app, /getVideoWorkflowOperationOptions\("runway",requestedModel\)\.some\(value=>value\.id==="video-to-video"\)/);
  assert.match(app, /getVideoWorkflowOperationOptions\("runway",id\)\.some\(value=>value\.id==="video-to-video"\)/);
  assert.match(app, /if\(runwayVideoEdit&&!sourceVideoAssetId\)throw new Error\("Choose a private project source video for this edit operation\."\)/);
});

test("HappyWan models expose generate and all source-video transformation modes",()=>{
 for(const model of ["happywan","happywan_prime"]){
  assert.deepEqual(getVideoWorkflowOperationOptions("runway",model).map(option=>option.id),["generate","video-to-video"]);
 }
});

test("HappyWan Studio accepts bounded, distinct typed references for reference mode", () => {
  const result = validateHappyWanReferenceSelection({
    operation: "video-to-video", mode: "reference", sourceVideoAssetId: "source",
    referenceAssetIds: Array.from({length: 50}, (_, index) => "image-" + index),
    referenceVideoAssetIds: Array.from({length: 9}, (_, index) => "video-" + index),
    referenceAudioAssetIds: Array.from({length: 10}, (_, index) => "audio-" + index)
  });
  assert.equal(result.referenceAssetIds.length, 50);
  assert.equal(result.referenceVideoAssetIds.length, 9);
  assert.equal(result.referenceAudioAssetIds.length, 10);
});

test("HappyWan Studio rejects over-limit, duplicate and empty reference IDs", () => {
  assert.throws(() => validateHappyWanReferenceSelection({operation:"generate",referenceAssetIds:Array(51).fill("image")}), /limit of 50/);
  assert.throws(() => validateHappyWanReferenceSelection({operation:"video-to-video",sourceVideoAssetId:"source",referenceVideoAssetIds:Array(10).fill(0).map((_,i)=>"video-"+i)}), /limit of 9/);
  assert.throws(() => validateHappyWanReferenceSelection({operation:"generate",referenceAudioAssetIds:["audio","audio"]}), /unique/);
  assert.throws(() => validateHappyWanReferenceSelection({operation:"generate",referenceAssetIds:[" "]}), /unique/);
});

test("HappyWan edit mode rejects video references and extend mode rejects all references", () => {
  assert.throws(() => validateHappyWanReferenceSelection({
    operation:"video-to-video",mode:"edit",sourceVideoAssetId:"source",referenceVideoAssetIds:["video"]
  }), /edit mode/);
  assert.throws(() => validateHappyWanReferenceSelection({
    operation:"video-to-video",mode:"extend",sourceVideoAssetId:"source",referenceAssetIds:["image"]
  }), /extend mode/);
  assert.doesNotThrow(() => validateHappyWanReferenceSelection({
    operation:"video-to-video",mode:"edit",sourceVideoAssetId:"source",referenceAssetIds:["image"],referenceAudioAssetIds:["audio"]
  }));
});

test("HappyWan Studio rejects conflicting source, first-frame and typed-reference identities", () => {
  assert.throws(() => validateHappyWanReferenceSelection({operation:"generate",firstFrameAssetId:"image",referenceAssetIds:["image"]}), /either a single first-frame/);
  assert.throws(() => validateHappyWanReferenceSelection({operation:"video-to-video",sourceVideoAssetId:"source",referenceAssetIds:["source"]}), /more than one input role/);
  assert.throws(() => validateHappyWanReferenceSelection({operation:"video-to-video",sourceVideoAssetId:"source"}), /private source video/);
  assert.throws(() => validateHappyWanReferenceSelection({operation:"generate",sourceVideoAssetId:"source"}), /requires the video-to-video operation/);
});

test("main Video Studio runs the shared HappyWan reference validator before queueing", () => {
  const app = readFileSync(new URL("../../src/platform/app.ts", import.meta.url), "utf8");
  assert.match(app, /validateHappyWanReferenceSelection\(\{operation,mode,sourceVideoAssetId:/);
  assert.match(app, /if\(happyWan\)\{try\{validateHappyWanReferenceSelection/);
});
