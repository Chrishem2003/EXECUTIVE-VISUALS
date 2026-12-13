import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";

const source=await readFile(new URL("../../src/platform/workflow-workspace.ts",import.meta.url),"utf8");
const core=await readFile(new URL("../../src/core/workflow.ts",import.meta.url),"utf8");

test("workflow canvas exposes typed, capability-gated ElevenLabs speech, effects and dubbing nodes",()=>{
 for(const kind of ["audio.speech.generate","audio.sound_effect.generate","audio.dubbing.create"]){
  assert.ok(core.includes('"'+kind+'"'),"missing workflow kind "+kind);
  assert.ok(source.includes('kind:"'+kind+'"'),"missing canvas node "+kind);
 }
 assert.ok(source.includes('if(state.capabilityStatus!=="ready")'));
 assert.ok(source.includes('if(capability?.ready!==true)'));
});

test("speech configuration validates text, voice, model, format and bounded voice settings",()=>{
 assert.match(source,/function renderElevenLabsSpeechConfig/);
 assert.match(source,/name="speechText"/);
 assert.match(source,/name="speechVoiceId"/);
 assert.match(source,/eleven_multilingual_v2/);
 assert.match(source,/text\.length>10000/);
 assert.match(source,/Voice settings must be between 0 and 1/);
});

test("sound-effect configuration requires explicit duration and bounded prompt influence",()=>{
 assert.match(source,/function renderElevenLabsSoundEffectConfig/);
 assert.match(source,/name="sfxDuration"/);
 assert.match(source,/name="sfxLoop"/);
 assert.match(source,/name="sfxOutputFormat"/);
 assert.match(source,/config\.outputFormat=outputFormat/);
 assert.match(source,/mp3_22050_32/);
 assert.match(source,/mp3_44100_128/);
 assert.match(source,/config\.loop=loop/);
 assert.match(source,/durationSeconds<0\.5\|\|durationSeconds>30/);
 assert.match(source,/promptInfluence<0\|\|promptInfluence>1/);
});

test("new sound-effect nodes default to SFX v3 while retaining legacy approval labels",()=>{
 assert.match(source,/definition==="audioSfx"\?\{modelId:"eleven_text_to_sound_v3"/);
 assert.match(source,/config\.modelId="eleven_text_to_sound_v3"/);
 assert.match(source,/definition==="audioSfx"\?\{modelId:"eleven_text_to_sound_v3",durationSeconds:5,promptInfluence:0\.3,loop:false,outputFormat:"mp3_44100_128"\}/);
 assert.match(source,/Model: ElevenLabs Sound Effects v3/);
 assert.match(source,/eleven_text_to_sound_v2"\|\|q\?\.model==="eleven_text_to_sound_v3/);
});

test("dubbing configuration is scoped to private project media and validates locale and duration",()=>{
 assert.match(source,/function renderElevenLabsDubbingConfig/);
 assert.ok(source.includes('const mediaAssets=Array.from(new Map([...state.assets,...state.workflowAssets].map'));
 assert.ok(source.includes('filter(asset=>/^(audio|video)\\//i.test(asset.mediaType))'));
 assert.match(source,/name="dubbingSourceAssetId"/);
 assert.match(source,/languagePattern=\/\^\[A-Za-z\]/);
 assert.match(source,/sourceDurationSeconds<0\.5\|\|sourceDurationSeconds>10800/);
 assert.match(source,/q\?\.model==="dubbing_v2"\?"Approve quote and start dubbing"/);
 assert.match(source,/\(q\?\.model==="eleven_text_to_sound_v2"\|\|q\?\.model==="eleven_text_to_sound_v3"\)\?"Approve quote and generate sound effect"/);
});

test("selected saved nodes show precise fail-closed runtime capability blockers",()=>{
 assert.match(source,/function renderSelectedNodeCapability\(selected:WorkflowNode\|undefined\)/);
 assert.match(source,/'<aside class="panel wf-inspector"><div class="eyebrow">NODE INSPECTOR<\/div><h3>Configuration<\/h3>'\+renderSelectedNodeCapability\(selected\)\+/);
 assert.match(source,/WORKFLOW_NODE_CAPABILITY_NOT_REGISTERED/);
 assert.match(source,/Execution blocked/);
 assert.match(source,/NEON_WORKFLOW_PROVIDER_OPERATION_JOURNAL_NOT_READY/);
 assert.match(source,/NEON_WORKFLOW_ASSET_REGISTRY_NOT_READY/);
 assert.match(source,/NEON_WORKFLOW_PRIVATE_STORAGE_NOT_READY/);
 assert.match(source,/state\.capabilityStatus==="unavailable"/);
});

test("workflow node creation fails closed until runtime capabilities are verified",()=>{
 assert.match(source,/if\(state\.capabilityStatus!=="ready"\)/);
 assert.match(source,/Runtime capability status is still loading/);
 assert.match(source,/Runtime capability status is unavailable/);
 assert.match(source,/disabled=!ready/);
 assert.match(source,/aria-describedby=/);
 assert.match(source,/WORKFLOW_CAPABILITY_STATUS_PENDING/);
 assert.match(source,/WORKFLOW_CAPABILITY_STATUS_UNAVAILABLE/);
});
test("workflow palette explains unavailable durable adapters across media domains",()=>{
 for(const code of [
  "WORKFLOW_AUDIO_ADAPTER_NOT_REGISTERED",
  "WORKFLOW_VIDEO_ADAPTER_NOT_REGISTERED",
  "WORKFLOW_VIDEO_TRANSLATION_ADAPTER_NOT_REGISTERED",
  "WORKFLOW_IMAGE_ADAPTER_NOT_REGISTERED",
  "WORKFLOW_TRANSCRIPTION_ADAPTER_NOT_REGISTERED",
  "WORKFLOW_TIMELINE_RENDER_ADAPTER_NOT_REGISTERED",
  "WORKFLOW_EXPORT_ADAPTER_NOT_REGISTERED",
  "NEON_WORKFLOW_PRIVATE_STORAGE_NOT_READY"
 ]) assert.ok(source.includes(code),code+" should have actionable guidance");
 assert.match(source,/function workflowCapabilityExplanation\(reasonCode:string\)/);
});
