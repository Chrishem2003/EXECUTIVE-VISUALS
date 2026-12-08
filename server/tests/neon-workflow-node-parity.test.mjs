import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { getNeonWorkflowNodeCapabilities } from "../neon-workflow-node-executor.mjs";

const legacyExecutor = readFileSync(new URL("../workflow-executor.mjs", import.meta.url), "utf8");
const capabilities = getNeonWorkflowNodeCapabilities();
const legacyKinds = [
  "text","prompt","upload","reference","merge","batch","branch","knowledge.search",
  "voice.generate","voice.transcribe","voice.translate","voice.caption","voice.isolate","voice.dub",
  "image.generate","video.generate","llm.prompt","llm.analyze","approval","export",
  "video.replace-audio","utility.frame-extract","video.extract-frame","utility.audio-extract","video.extract-audio",
  "utility.convert","utility.compress","media.convert","media.compress","media.audio-clean","media.audio-master",
  "media.denoise","media.color","media.resize","media.interpolate","media.upscale","video.resize",
  "quality-check","timeline"
];

test("every legacy workflow node family has an explicit durable Neon capability or fail-closed reason",()=>{
  const directKinds=[...legacyExecutor.matchAll(/node\.kind===["']([^"']+)["']/g)].map(match=>match[1]);
  for(const kind of directKinds)assert.ok(legacyKinds.includes(kind),"add newly discovered legacy node kind to the parity contract: "+kind);
  for(const kind of legacyKinds){
    assert.ok(Object.hasOwn(capabilities.nodes,kind),"Neon capability map is missing legacy node kind: "+kind);
    const capability=capabilities.nodes[kind];
    if(!capability.ready)assert.ok(typeof capability.reasonCode==="string"&&capability.reasonCode.length>0,
      "unsupported legacy node kind must fail closed with a reason: "+kind);
  }
});

test("deterministic branch nodes are enabled and private exports require verified asset storage",()=>{
  assert.equal(capabilities.nodes.branch.ready,true);
  assert.equal(capabilities.nodes.export.ready,false);
  const withStorage=getNeonWorkflowNodeCapabilities({assetRegistryReady:true,privateStorageReady:true});
  assert.equal(withStorage.nodes.export.ready,true);
});

test("provider and media node families remain explicitly gated until their governed adapters exist",()=>{
  for(const kind of ["llm.prompt","llm.analyze","voice.transcribe","voice.translate","voice.caption","voice.isolate","voice.dub",
    "video.replace-audio","utility.frame-extract","video.extract-frame","utility.audio-extract","video.extract-audio",
    "utility.convert","utility.compress","media.convert","media.compress","media.audio-clean","media.audio-master",
    "media.denoise","media.color","media.resize","media.interpolate","media.upscale","video.resize","quality-check","timeline"]){
    assert.equal(capabilities.nodes[kind].ready,false,kind+" must not fall back to the SQLite executor");
    assert.match(capabilities.nodes[kind].reasonCode,/WORKFLOW_/);
  }
});
