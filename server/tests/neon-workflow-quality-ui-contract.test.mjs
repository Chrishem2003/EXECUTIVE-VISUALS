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
  assert.match(workspace,/definition==="quality"\?\{minimumWidth:0,minimumHeight:0\}/);
});

test("quality inspector exposes bounded minimum dimensions and persists validated settings",()=>{
  assert.match(workspace,/name="minimumWidth" type="number" min="0" max="16384" step="1"/);
  assert.match(workspace,/name="minimumHeight" type="number" min="0" max="16384" step="1"/);
  assert.match(workspace,/config\.minimumWidth=minimumWidth;config\.minimumHeight=minimumHeight/);
  assert.match(workspace,/minimumWidth<0\|\|minimumWidth>16384/);
  assert.match(workspace,/minimumHeight<0\|\|minimumHeight>16384/);
  assert.match(workspace,/Set either value to 0 to disable that constraint/);
  assert.match(workspace,/ready private audio or video project asset/);
  assert.match(workspace,/Image assets are not supported by FFprobe delivery inspection/);
});

test("quality inspector explains technical-QC limits and has dedicated styling",()=>{
  assert.match(workspace,/does not certify perceptual quality, rights, colour accuracy or editorial approval/);
  assert.match(styles,/\.wf-quality-policy\{/);
  assert.match(styles,/\.wf-quality-policy legend\{/);
});
