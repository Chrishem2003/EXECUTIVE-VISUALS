import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const source=await readFile(new URL("../../src/platform/timeline-workspace.ts",import.meta.url),"utf8");

test("cloud timeline exposes guarded server-side correction undo controls",()=>{
 assert.match(source,/renderCreativeCorrectionRecoveryPanel/);
 assert.match(source,/data-tl-action="correction-undo"/);
 assert.match(source,/corrections\/"\+encodeURIComponent\(commandId\)\+"\/undo/);
 assert.match(source,/UNDO_APPROVED_CORRECTION/);
 assert.match(source,/CORRECTION_UNDO_STALE|later edits to that clip/i);
});

test("post-correction inspection uses the rendered cloud master and does not resolve findings automatically",()=>{
 assert.match(source,/data-tl-action="quality-reinspect"/);
 assert.match(source,/quality-reinspection/);
 assert.match(source,/jobType:"media\.probe"/);
 assert.match(source,/no creative issue was automatically resolved/i);
 assert.match(source,/No clean pass was inferred/);
});

test("master reinspection retains bounded event evidence and renders escaped, expandable details",()=>{
 assert.match(source,/blackFrameEvents:list\(signal\.blackFrames\)\.slice\(0,500\)/);
 assert.match(source,/silenceEvents:list\(signal\.silence\)\.slice\(0,500\)/);
 assert.match(source,/freezeEvents:list\(signal\.freezes\)\.slice\(0,500\)/);
 assert.match(source,/renderQualityEventGroup\("Black-frame evidence",quality\.blackFrameEvents\)/);
 assert.match(source,/renderQualityEventGroup\("Silence evidence",quality\.silenceEvents\)/);
 assert.match(source,/renderQualityEventGroup\("Freeze evidence",quality\.freezeEvents\)/);
 assert.match(source,/slice\(0,30\)/);
 assert.match(source,/esc\(qualityEventDescription\(event\)\)/);
 assert.match(source,/additional events omitted from this view/);
});

test("quality proposal cards require server approval and separate explicit execution controls",()=>{
 assert.match(source,/data-tl-action="quality-approve"/);
 assert.match(source,/\/corrections\/approve/);
 assert.match(source,/data-tl-correction-execute="true"/);
 assert.match(source,/\/corrections\/execute/);
 assert.match(source,/EXECUTE_APPROVED_CORRECTION/);
 assert.match(source,/window\.confirm\("Execute this approved correction/);
 assert.match(source,/qualityReinspection\.status==="stale"/);
 assert.match(source,/renderQualityProposalCard\(plan\)/);
});
