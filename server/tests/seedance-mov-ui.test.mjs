import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const [app,adapter,gateway]=await Promise.all([
 readFile(new URL("../../src/platform/app.ts",import.meta.url),"utf8"),
 readFile(new URL("../runway-cloud-video-adapter.mjs",import.meta.url),"utf8"),
 readFile(new URL("../runway-video-gateway.mjs",import.meta.url),"utf8")
]);

test("Video Studio exposes MP4 and Seedance-only MOV with model-aware selection",()=>{
 assert.match(app,/name="outputFormat" data-seedance-output-format/);
 assert.match(app,/option value="mov"/);
 assert.match(app,/MOV · professional editing \/ grading/);
 assert.match(app,/supportsMov=provider==="runway"&&\["seedance2_5","seedance2_5_flash"\]\.includes\(model\)/);
 assert.match(app,/if\(format&&!supportsMov&&format\.value==="mov"\)format\.value="mp4"/);
});

test("governed video submission and cost preflight carry the selected output container",()=>{
 assert.match(app,/outputFormat:String\(d\.get\("outputFormat"\)\|\|"mp4"\)/);
 assert.match(app,/outputFormat:String\(data\.get\("outputFormat"\)\|\|"mp4"\)/);
});

test("provider adapter forwards MOV only for verified Seedance profiles and blocks incompatible models",()=>{
 assert.match(adapter,/const isSeedanceOutput = \["seedance2_5","seedance2_5_flash"\]\.includes\(selectedModel\)/);
 assert.match(adapter,/input\.outputFormat === "mov" && !isSeedanceOutput/);
 assert.match(adapter,/outputFormat: input\.outputFormat \|\| "mp4"/);
 assert.match(gateway,/outputFormat==="mov"&&!\["seedance2_5","seedance2_5_flash"\]\.includes\(id\)/);
});

test("draft preview cannot be requested as MOV",()=>{
 assert.match(app,/Draft previews remain MP4/);
 assert.match(gateway,/draft&&outputFormat!=="mp4"/);
});
