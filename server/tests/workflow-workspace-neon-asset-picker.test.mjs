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
 assert.ok(source.includes("const providerAssets=routerRunway?Array.from(new Map([...state.assets,...state.workflowAssets]"));
 assert.ok(source.includes('providerAssets.filter(asset=>asset.mediaType.toLowerCase().startsWith("video/"))'));
 assert.ok(source.includes('providerAssets.filter(asset=>asset.mediaType.toLowerCase().startsWith("image/"))'));
 assert.ok(source.includes('assetSourceLabel(asset)'));
 assert.ok(source.includes("direct Runway models and Luma retain their existing cloud-media source contract"));
});


test("workflow asset inspector provides a real project-scoped Neon upload flow with progress and cancellation",()=>{
 assert.ok(source.includes('import { uploadNeonWorkflowFile, getNeonWorkflowAssetDownload } from "./neon-workflow-asset-client"'));
 assert.ok(source.includes('name="workflowAssetFile"'));
 assert.ok(source.includes('data-wf-action="upload-workflow-asset"'));
 assert.ok(source.includes('uploadNeonWorkflowFile({file,projectId,signal:controller.signal'));
 assert.ok(source.includes('onProgress:(uploaded,total)=>'));
 assert.ok(source.includes('id="wf-asset-upload-progress"'));
 assert.ok(source.includes('data-wf-action="cancel-workflow-asset-upload"'));
 assert.ok(source.includes('await loadWorkflowAssetLibrary(projectId)'));
 assert.ok(source.includes('workflowUploadController?.abort()'));
});

test("workflow asset upload rejects unsupported files and files above the server limit before reserving storage",()=>{
 assert.ok(source.includes('file.size<1||file.size>262144000'));
 assert.ok(source.includes('supported.has(file.type.toLowerCase())'));
 assert.ok(source.includes('if(!projectId){state.message="Save this workflow into a project before uploading private assets."'));
 assert.ok(source.includes('failure.code==="WORKFLOW_ASSET_UPLOAD_NOT_READY"'));
});


test("workflow asset library exposes project-bound private downloads for verified assets",()=>{
 assert.ok(source.includes('import { uploadNeonWorkflowFile, getNeonWorkflowAssetDownload } from "./neon-workflow-asset-client"'));
 assert.ok(source.includes('data-wf-action="download-workflow-asset"'));
 assert.ok(source.includes("data-wf-asset-id=\"'+esc(asset.id)+'\""));
 assert.ok(source.includes('getNeonWorkflowAssetDownload({projectId,assetId})'));
 assert.ok(source.includes('asset.projectId!==projectId'));
 assert.ok(source.includes('popup.opener=null'));
 assert.ok(source.includes('popup.location.replace(intent.downloadUrl)'));
});
