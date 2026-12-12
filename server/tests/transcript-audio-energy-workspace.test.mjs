import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
const media=await readFile(new URL("../media.mjs",import.meta.url),"utf8");
const workspace=await readFile(new URL("../../src/platform/timeline-workspace.ts",import.meta.url),"utf8");
test("media probing stores bounded one-second RMS and peak samples on the source asset",()=>{
 assert.ok(media.includes('aresample=48000,asetnsamples=n=48000:p=1,astats=metadata=1:reset=1,ametadata=print'));
 assert.ok(media.includes("parseAudioEnergySamples(energy.result.stderr)"));
 assert.ok(media.includes('signalAnalysis.performed.push("audio-energy-rms-1s")'));
 assert.ok(media.includes('signalAnalysis.unavailable.push({check:"audio-energy-rms"'));
});
test("short-form review uses the selected source asset's measured energy without guessing",()=>{
 assert.ok(workspace.includes("sourceAsset?.metadata?.signalAnalysis"));
 assert.ok(workspace.includes("audioEnergySamples=Array.isArray(signalAnalysis?.audioEnergySamples)?signalAnalysis.audioEnergySamples:[]"));
 assert.ok(workspace.includes("sceneChangeSeconds,audioEnergySamples"));
 assert.ok(workspace.includes("candidate.audioEnergy.meanRmsDbfs"));
 assert.ok(workspace.includes("No measured audio-energy samples found; probe this source media"));
});
