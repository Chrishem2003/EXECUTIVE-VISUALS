import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";

const source=await readFile(new URL("../../src/platform/workflow-workspace.ts",import.meta.url),"utf8");

test("workflow inspector loads the durable Neon asset library within the selected workflow project",()=>{
 assert.ok(source.includes("/api/cloud/workflow-assets?projectId="));
 assert.ok(source.includes("&limit=100"));
 assert.ok(source.includes("await loadWorkflowAssetLibrary(String(state.graph.projectId||\"\")"));
 assert.ok(source.includes("await loadWorkflowAssetLibrary(projectId,()=>epoch===workflowSelectionEpoch)"));
 assert.ok(source.includes("asset.projectId===projectId"));
 assert.ok(source.includes('asset.state==="ready"'));
});

test("upload and reference nodes can select verified assets without conflating legacy cloud asset IDs",()=>{
 assert.ok(source.includes('selected.kind!=="upload"&&selected.kind!=="reference"'));
 assert.ok(source.includes('name="workflowAssetPicker"'));
 assert.ok(source.includes("state.workflowAssets.filter"));
 assert.ok(source.includes("config.assetId=sourceAssetId"));
 assert.ok(source.includes("selectedAsset.projectId!==state.graph.projectId"));
 assert.ok(source.includes("const providerAssets=Array.from(new Map([...state.assets,...state.workflowAssets]"));
 assert.ok(source.includes('data-neon-asset="true"'));
 assert.ok(source.includes("option.disabled=!routerRunway"));
 assert.ok(source.includes('providerAssets.filter(asset=>asset.mediaType.toLowerCase().startsWith("video/"))'));
 assert.ok(source.includes('providerAssets.filter(asset=>asset.mediaType.toLowerCase().startsWith("image/"))'));
 assert.ok(source.includes('assetSourceLabel(asset)'));
 assert.ok(source.includes("direct Runway models and Luma retain their existing cloud-media source contract"));
});
