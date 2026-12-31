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
