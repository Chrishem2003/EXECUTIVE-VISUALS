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
 assert.match(source,/state\.capabilityStatus==="ready"&&capability\?\.ready!==true/);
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
 assert.match(source,/durationSeconds<0\.5\|\|durationSeconds>30/);
 assert.match(source,/promptInfluence<0\|\|promptInfluence>1/);
});

test("dubbing configuration is scoped to private project media and validates locale and duration",()=>{
 assert.match(source,/function renderElevenLabsDubbingConfig/);
 assert.match(source,/state\.assets\.filter\(asset=>\/\^\(audio\|video\)\\\//i\.test\(asset\.mediaType\)\)/);
 assert.match(source,/name="dubbingSourceAssetId"/);
 assert.match(source,/languagePattern=\/\^\[A-Za-z\]/);
 assert.match(source,/sourceDurationSeconds<2\|\|sourceDurationSeconds>18000/);
});
