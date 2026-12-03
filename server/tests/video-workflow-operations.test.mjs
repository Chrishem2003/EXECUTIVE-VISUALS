import { readFileSync } from "node:fs";
import test from "node:test";
import assert from "node:assert/strict";
import { getVideoWorkflowOperationOptions, validateRunwayRouterImageSourceInput, validateRunwayRouterVideoSourceInput, validateRunwayRouterAudioReferenceInput } from "../../src/core/video-workflow-operations.mjs";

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

test("Runway Model Router video-to-video accepts bounded private image, video and audio references", () => {
  const base = { sourceVideoAssetId: "private-source-asset", rightsConfirmed: true };
  assert.equal(validateRunwayRouterVideoSourceInput(base), "private-source-asset");
  assert.equal(validateRunwayRouterVideoSourceInput({ ...base, referenceImageAssetIds: ["image-a","image-b"] }), "private-source-asset");
  assert.equal(validateRunwayRouterVideoSourceInput({ ...base, referenceVideoAssetIds: ["video-ref"] }), "private-source-asset");
  assert.equal(validateRunwayRouterVideoSourceInput({ ...base, referenceAudioAssetIds: ["audio-ref"], audioMode:"reference" }), "private-source-asset");
  assert.throws(() => validateRunwayRouterVideoSourceInput({ ...base, startFrameAssetId: "first-frame" }), /first\/last-frame/);
  assert.throws(() => validateRunwayRouterVideoSourceInput({ ...base, endFrameAssetId: "last-frame" }), /first\/last-frame/);
  assert.throws(() => validateRunwayRouterVideoSourceInput({ ...base, referenceVideoAssetIds: ["video-ref","video-ref-2"] }), /no more than 1/);
  assert.throws(() => validateRunwayRouterVideoSourceInput({ ...base, referenceAudioAssetIds: ["audio-ref"] }), /requires reference audio mode/);
  assert.throws(() => validateRunwayRouterVideoSourceInput({ ...base, rightsConfirmed:false, referenceAudioAssetIds: ["audio-ref"], audioMode:"reference" }), /Confirm rights/);
  assert.throws(() => validateRunwayRouterVideoSourceInput({ ...base, referenceImageAssetIds: ["private-source-asset"] }), /more than one source\/reference role/);
  assert.throws(() => validateRunwayRouterVideoSourceInput({ ...base, keyframeIndexes: ["12"] }), /first\/last-frame/);
});

test("Runway Model Router image-to-video accepts first-frame or bounded reference images", () => {
  assert.deepEqual(validateRunwayRouterImageSourceInput({
    startFrameAssetId:"first-frame",referenceImageAssetIds:["ref-one","ref-two"],rightsConfirmed:true
  }),{startFrameAssetId:"first-frame",referenceImageAssetIds:["ref-one","ref-two"],audioMode:"provider_default",referenceAudioAssetIds:[]});
  assert.deepEqual(validateRunwayRouterImageSourceInput({
    referenceImageAssetIds:["ref-one"],rightsConfirmed:true
  }),{startFrameAssetId:"",referenceImageAssetIds:["ref-one"],audioMode:"provider_default",referenceAudioAssetIds:[]});
  assert.throws(()=>validateRunwayRouterImageSourceInput({rightsConfirmed:true}),/first-frame image or at least one/);
  assert.throws(()=>validateRunwayRouterImageSourceInput({startFrameAssetId:"first",referenceImageAssetIds:["first"],rightsConfirmed:true}),/cannot also be/);
  assert.throws(()=>validateRunwayRouterImageSourceInput({startFrameAssetId:"first",referenceImageAssetIds:["a","b","c","d"],rightsConfirmed:true}),/limited to four/);
  assert.throws(()=>validateRunwayRouterImageSourceInput({referenceImageAssetIds:["ref"],rightsConfirmed:false}),/Confirm rights/);
});

test("Runway Router reference audio requires one asset and explicit reference mode",()=>{
  assert.deepEqual(validateRunwayRouterAudioReferenceInput({referenceAudioAssetIds:["audio"],audioMode:"reference"}),
    {audioMode:"reference",referenceAudioAssetIds:["audio"]});
  assert.deepEqual(validateRunwayRouterAudioReferenceInput(),{audioMode:"provider_default",referenceAudioAssetIds:[]});
  assert.throws(()=>validateRunwayRouterAudioReferenceInput({audioMode:"reference"}),/requires exactly one/);
  assert.throws(()=>validateRunwayRouterAudioReferenceInput({referenceAudioAssetIds:["audio"]}),/requires reference audio mode/);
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

test("Runway Router editor exposes project-scoped image, video and audio reference controls",()=>{
  const ui=readFileSync(new URL("../../src/platform/workflow-workspace.ts",import.meta.url),"utf8");
  assert.match(ui,/name="routerReferenceImagePicker"/);
  assert.match(ui,/name="routerReferenceVideoPicker"/);
  assert.match(ui,/name="routerReferenceAudioPicker"/);
  assert.match(ui,/name="routerAudioMode"/);
  assert.match(ui,/validateRunwayRouterImageSourceInput\(/);
  assert.match(ui,/validateRunwayRouterAudioReferenceInput\(/);
  assert.match(ui,/data-neon-asset="true"/);
  assert.match(ui,/referenceVideoAssetIds/);
  assert.match(ui,/referenceAudioAssetIds/);
  assert.match(ui,/delete config\.referenceImageAssetIds;delete config\.referenceVideoAssetIds;delete config\.referenceAudioAssetIds;delete config\.audioMode;/);
});
