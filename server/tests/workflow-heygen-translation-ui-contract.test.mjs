import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";

const source=await readFile(new URL("../../src/platform/workflow-workspace.ts",import.meta.url),"utf8");

test("workflow canvas exposes HeyGen translation as a capability-gated typed node",()=>{
 assert.match(source,/videoTranslate:\{kind:"video\.translate"/);
 assert.match(source,/inputs:\[port\("sourceAssetId","video",true\),port\("approval","any",true\)\]/);
 assert.match(source,/outputs:\[port\("video","video",false,true\),port\("subtitle","subtitle-file",false,true\),port\("asset","asset",false,true\)\]/);
 assert.ok(source.includes('if(state.capabilityStatus!=="ready")'));
 assert.ok(source.includes('if(capability?.ready!==true)'));
});

test("translation inspector selects only project video assets and explains server-side verification",()=>{
 assert.match(source,/function renderVideoTranslationConfig/);
 assert.ok(source.includes('const heygenVideoAssets=state.workflowAssets.filter(asset=>asset.mediaType.toLowerCase().startsWith("video/"))'));
 assert.ok(source.includes('heygenVideoAssets.map(asset=>'));
 assert.match(source,/filter\(asset=>asset\.mediaType\.toLowerCase\(\)\.startsWith\("video\/"\)\)/);
 assert.match(source,/name="translationSourceAssetId"/);
 assert.match(source,/server rechecks the source duration and project ownership/i);
});

test("translation configuration validates measured duration, BCP-47 locales and immutable provider identity",()=>{
 assert.match(source,/sourceDurationSeconds<2\|\|sourceDurationSeconds>18000/);
 assert.match(source,/targetLanguages\.length<1\|\|targetLanguages\.length>12/);
 assert.match(source,/A-Za-z\]\{2,3\}\(\?:-\[A-Za-z0-9\]\{2,8\}\)\*/);
 assert.match(source,/config\.provider="heygen";config\.model="video-translation"/);
 assert.match(source,/config\.targetLanguages=targetLanguages/);
 assert.match(source,/localizedAssets=n.output\?\.provider==="heygen"/);
 assert.match(source,/localizedSubtitles\.some\(id=>typeof id==="string"\)/);
 assert.match(source,/localized videos:/);
 assert.match(source,/q\?\.operation==="video\.translate"\?"Approve quote and queue translations"/);
});
