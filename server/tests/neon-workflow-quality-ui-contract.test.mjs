import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";

const workspace=readFileSync(new URL("../../src/platform/workflow-workspace.ts",import.meta.url),"utf8");
const workflowTypes=readFileSync(new URL("../../src/core/workflow.ts",import.meta.url),"utf8");
const styles=readFileSync(new URL("../../src/platform/style.css",import.meta.url),"utf8");

test("quality gate is a typed first-class workflow node with a dedicated inspector",()=>{
  assert.match(workflowTypes,/"quality-check"/);
  assert.match(workspace,/quality:{kind:"quality-check",label:"Quality Gate"/);
  assert.match(workspace,/function renderQualityGateConfig\(selected:WorkflowNode\)/);
  assert.match(workspace,/selected\.kind==="quality-check"\?renderQualityGateConfig\(selected\)/);
  assert.match(workspace,/definition==="quality"\?\{minimumWidth:0,minimumHeight:0,minimumDurationSeconds:0,maximumDurationSeconds:0,minimumFrameRate:0,minimumAudioChannels:0,requireVideo:false,requireAudio:false\}/);
});

test("quality inspector exposes bounded minimum dimensions and persists validated settings",()=>{
  assert.match(workspace,/name="minimumWidth" type="number" min="0" max="16384" step="1"/);
  assert.match(workspace,/name="minimumHeight" type="number" min="0" max="16384" step="1"/);
  assert.match(workspace,/config\.minimumWidth=minimumWidth;config\.minimumHeight=minimumHeight/);
  assert.match(workspace,/minimumWidth<0\|\|minimumWidth>16384/);
  assert.match(workspace,/minimumHeight<0\|\|minimumHeight>16384/);
  assert.match(workspace,/Set numeric constraints to 0 to disable them/);
  assert.match(workspace,/Only audio\/video assets are supported/);
  assert.match(workspace,/image assets are rejected by FFprobe delivery inspection/);
});

test("quality inspector exposes stream, duration, frame-rate and audio-channel delivery policies",()=>{
  assert.match(workspace,/name="requireVideo"/);
  assert.match(workspace,/name="requireAudio"/);
  assert.match(workspace,/name="minimumDurationSeconds" type="number" min="0" max="21600"/);
  assert.match(workspace,/name="maximumDurationSeconds" type="number" min="0" max="21600"/);
  assert.match(workspace,/name="minimumFrameRate" type="number" min="0" max="120"/);
  assert.match(workspace,/name="minimumAudioChannels" type="number" min="0" max="16"/);
  assert.match(workspace,/config\.requireVideo=data\.get\("requireVideo"\)==="on"/);
  assert.match(workspace,/config\.requireAudio=data\.get\("requireAudio"\)==="on"/);
  assert.match(workspace,/maximumDurationSeconds<minimumDurationSeconds/);
});

test("quality inspector explains technical-QC limits and has dedicated styling",()=>{
  assert.match(workspace,/does not certify perceptual quality, rights, colour accuracy or editorial approval/);
  assert.match(styles,/\.wf-quality-policy\{/);
  assert.match(styles,/\.wf-quality-policy legend\{/);
});

test("quality run history renders the measured report, stream details and actionable findings",()=>{
  assert.match(workspace,/qualityReport\?:\{schemaVersion\?:number/);
  assert.match(workspace,/function renderQualityRunResult\(node:WorkflowRunNode\)/);
  assert.match(workspace,/renderQualityRunResult\(n\)/);
  assert.match(workspace,/TECHNICAL CHECKS PASSED/);
  assert.match(workspace,/REVIEW REQUIRED/);
  assert.match(workspace,/DELIVERY CONSTRAINTS FAILED/);
  assert.match(workspace,/report\.video\.slice\(0,4\)/);
  assert.match(workspace,/report\.audio\.slice\(0,4\)/);
  assert.match(workspace,/report\.findings\.slice\(0,30\)/);
  assert.match(workspace,/Measured inspection cost settled/);
  assert.match(workspace,/node\.output\?\.evidenceId/);
  assert.match(workspace,/does not certify perceptual quality, rights, colour accuracy or editorial approval/);
});

test("quality result styling distinguishes pass, review, failure and settlement evidence",()=>{
  assert.match(styles,/\.wf-quality-result\[data-status="passed"\]/);
  assert.match(styles,/\.wf-quality-result\[data-status="review"\]/);
  assert.match(styles,/\.wf-quality-result\[data-status="needs-attention"\]/);
  assert.match(styles,/\.wf-quality-result \.wf-quality-settlement/);
});

test("quality gate lets users choose a private project asset or use a connected media input",()=>{
  assert.match(workspace,/name="qualitySourceAssetId"/);
  assert.match(workspace,/state\.assets\.filter\(asset=>asset\.projectId===projectId/);
  assert.match(workspace,/asset\.mediaType\.startsWith\("video\/"\)\|\|asset\.mediaType\.startsWith\("audio\/"\)/);
  assert.match(workspace,/Use connected media input/);
  assert.match(workspace,/connect an upstream node to the Media input/);
  assert.match(workspace,/state\.assets\.find\(asset=>asset\.id===qualitySourceAssetId&&asset\.projectId===state\.graph\?\.projectId/);
  assert.match(workspace,/Select a private project media asset or connect an upstream node to the Media input/);
  assert.match(workspace,/config\.sourceAssetId=qualitySourceAssetId;else delete config\.sourceAssetId/);
});

test("governed FFmpeg media run history exposes a bounded processing and settlement receipt",()=>{
  assert.match(workspace,/operation\?:string;timelineId\?:string;timelineRevision\?:number;processingMs\?:number;providerTaskId\?:string;c2paPreservation/);
  assert.match(workspace,/sourceAssetId\?:string;mediaType\?:string;sha256\?:string;byteSize\?:number;evidenceReference\?:string/);
  assert.match(workspace,/function renderMediaRunResult\(node:WorkflowRunNode\)/);
  assert.match(workspace,/output\?\.provider!=="ffmpeg"/);
  assert.match(workspace,/!output\.operation\.startsWith\("media\."\)/);
  assert.match(workspace,/output\.settled===true&&Boolean\(output\.evidenceId\)&&Boolean\(output\.evidenceReference\)/);
  assert.match(workspace,/OUTPUT AND COMPUTE RECEIPT VERIFIED/);
  assert.match(workspace,/RECEIPT INCOMPLETE/);
  assert.match(workspace,/Output SHA-256/);
  assert.match(workspace,/Durable settlement evidence is not present in this result/);
  assert.match(workspace,/renderMediaRunResult\(n\)/);
  assert.match(workspace,/esc\(output\.operation\.slice\(0,80\)\)/);
  assert.match(workspace,/esc\(String\(output\.evidenceReference\)\.slice\(0,200\)\)/);
});

test("media receipt styling distinguishes verified and incomplete evidence",()=>{
  assert.match(styles,/\.wf-media-result\[data-status="verified"\]/);
  assert.match(styles,/\.wf-media-result\[data-status="incomplete"\]/);
  assert.match(styles,/\.wf-media-result \.wf-media-evidence/);
});

test("timeline render history exposes the measured compute receipt and durable task identity",()=>{
  assert.match(workspace,/providerTaskId\?:string/);
  assert.match(workspace,/function renderTimelineRunResult\(node:WorkflowRunNode\)/);
  assert.match(workspace,/output\?\.operation!=="timeline\.render"/);
  assert.match(workspace,/Timeline Render Receipt/);
  assert.match(workspace,/OUTPUT AND COMPUTE VERIFIED/);
  assert.match(workspace,/Worker processing time/);
  assert.match(workspace,/output\.processingMs\/1000/);
  assert.match(workspace,/Compute task receipt/);
  assert.match(workspace,/output\.providerTaskId/);
  assert.match(workspace,/Boolean\(output\.providerTaskId\)&&typeof output\.processingMs==="number"/);
  assert.match(workspace,/renderTimelineRunResult\(n\)/);
});

test("timeline render node lets users select and pin a saved project timeline revision",()=>{
  assert.match(workspace,/timeline:{kind:"timeline",label:"Render Saved Timeline"/);
  assert.match(workspace,/type WorkflowTimeline=\{id:string;projectId:string;name:string;revision:number/);
  assert.match(workspace,/function renderTimelineNodeConfig\(selected:WorkflowNode\)/);
  assert.match(workspace,/\/api\/core-postgres\/projects\//);
  assert.match(workspace,/name="timelineId" required/);
  assert.match(workspace,/config\.timelineId=timeline\.id;config\.timelineRevision=timeline\.revision/);
  assert.match(workspace,/name="timelineEstimatedRenderSeconds" type="number" min="1" max="21600" step="1"/);
  assert.match(workspace,/Estimated worker processing time \(seconds\)/);
  assert.match(workspace,/config\.estimatedRenderSeconds=estimatedRenderSeconds/);
  assert.match(workspace,/Enter a render-time budget estimate between 1 and 21600 seconds/);
  assert.match(workspace,/Actual worker processing time is measured and reconciled against the immutable rate-card snapshot/);
  assert.match(workspace,/definition==="timeline"\?\{timelineId:"",timelineRevision:0,estimatedRenderSeconds:0\}/);
  assert.match(workspace,/selected\.kind==="timeline"\?renderTimelineNodeConfig\(selected\)/);
});

test("timeline run history shows a bounded receipt only when private output and compute evidence are present",()=>{
  assert.match(workspace,/function renderTimelineRunResult\(node:WorkflowRunNode\)/);
  assert.match(workspace,/output\?\.operation!=="timeline\.render"/);
  assert.match(workspace,/output\.settled===true&&Boolean\(output\.evidenceId\)&&Boolean\(output\.evidenceReference\)/);
  assert.match(workspace,/OUTPUT AND COMPUTE VERIFIED/);
  assert.match(workspace,/RECEIPT INCOMPLETE/);
  assert.match(workspace,/Output SHA-256/);
  assert.match(workspace,/C2PA preservation/);
  assert.match(workspace,/renderTimelineRunResult\(n\)/);
});
