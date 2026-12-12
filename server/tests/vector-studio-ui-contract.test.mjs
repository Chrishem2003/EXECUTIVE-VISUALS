import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";

const app=await readFile(new URL("../../src/platform/app.ts",import.meta.url),"utf8");
const workspace=await readFile(new URL("../../src/platform/vector-workspace.ts",import.meta.url),"utf8");
const core=await readFile(new URL("../../src/core/vector-document.mjs",import.meta.url),"utf8");

test("Vector Studio is a lazy-loaded first-class Create workspace",()=>{
 assert.match(app,/id:"vector",label:"Vector Studio",group:"Create"/);
 assert.match(app,/vector:renderVectorWorkspacePanel/);
 assert.match(app,/ensureVectorWorkspace/);
});

test("Vector Studio exposes layers, artboard, shape tools, undo and safe exports",()=>{
 for(const marker of ["Vector Studio","data-vector-action=\"add-rect\"","data-vector-action=\"add-ellipse\"",
  "data-vector-action=\"add-line\"","data-vector-action=\"add-text\"","data-vector-action=\"undo\"",
  "data-vector-action=\"redo\"","data-vector-action=\"export-svg\"","data-vector-action=\"export-png\"",
  "data-vector-select","data-vector-field","data-vector-artboard"])assert.ok(workspace.includes(marker),marker);
});

test("Vector Studio supports duplicate and keyboard layer editing with a bounded raster export",()=>{
 assert.match(core,/duplicateVectorShape/);
 assert.match(workspace,/data-vector-action="duplicate"/);
 assert.match(workspace,/event\.metaKey\|\|event\.ctrlKey/);
 assert.match(workspace,/key==="z"/);
 assert.match(workspace,/key==="d"/);
 assert.match(core,/duplicateVectorShapes/);
 assert.match(workspace,/sourceIds\.map\(\(\)=>id\(\)\)/);
 assert.match(workspace,/Selected layers duplicated/);
 assert.match(workspace,/event\.key==="Delete"/);
 assert.match(workspace,/ArrowLeft/);
 assert.match(workspace,/event\.shiftKey\?10:1/);
 assert.match(workspace,/moveVectorShapes\(vectorDoc,ids,delta\.x\*step,delta\.y\*step\)/);
 assert.match(workspace,/event\.key==="Escape"/);
 assert.match(workspace,/Selection cleared/);
 assert.match(workspace,/16_777_216/);
});

test("Vector Studio imports editable SVG files through the bounded safe parser",()=>{
 assert.match(core,/parseVectorSvg/);
 assert.match(core,/name==="circle"/);
 assert.match(workspace,/accept="image\/svg\+xml,\.svg,application\/json,\.json"/);
 assert.match(workspace,/parseVectorSvg\(text\)/);
 assert.match(workspace,/file\.size>1024\*1024/);
});

test("Vector Studio exposes precise artboard alignment actions backed by immutable document operations",()=>{
 assert.match(core,/alignVectorShapeToArtboard/);
 for(const action of ["align-left","align-center-horizontal","align-right","align-top","align-center-vertical","align-bottom"])
  assert.ok(workspace.includes('data-vector-action="'+action+'"'),action);
 assert.match(workspace,/Layer aligned to artboard/);
});

test("Vector Studio exposes select-all controls and Ctrl/Command+A selection",()=>{
 assert.match(workspace,/data-vector-action="select-all"/);
 assert.match(workspace,/data-vector-action="select-none"/);
 assert.match(workspace,/modifier&&key==="a"/);
 assert.match(workspace,/selectedIds=vectorDoc\.shapes\.map\(shape=>shape\.id\)/);
});

test("Vector Studio supports modifier-based multi-selection and group alignment",()=>{
 assert.match(core,/alignVectorShapesToArtboard/);
 assert.match(workspace,/event\.shiftKey\|\|event\.ctrlKey\|\|event\.metaKey/);
 assert.match(workspace,/Selected layers aligned as a group/);
 assert.match(workspace,/preserves their relative spacing/);
});

test("Vector Studio drags a multi-selection as one group",()=>{
 assert.match(core,/moveVectorShapes/);
 assert.match(workspace,/Selected layers repositioned/);
 assert.match(workspace,/for\(const member of drag\.members\)/);
});

test("Vector Studio exposes a deterministic 8 px grid snap action",()=>{
 assert.match(core,/snapVectorShapeToGrid/);
 assert.ok(workspace.includes('data-vector-action="snap-grid-8"'));
 assert.match(workspace,/Layer snapped to the 8 px grid/);
});

test("Vector Studio saves and loads editable documents through authenticated private project asset routes",()=>{
 assert.match(workspace,/uploadVectorDocumentAsset/);
 assert.match(workspace,/downloadVectorDocumentAsset/);
 assert.match(workspace,/getCurrentProjectId()/);
 assert.match(workspace,/canEditCurrentProject()/);
 assert.ok(core.includes("/api/workflow-assets/"),"vector save and load must use authenticated workflow asset routes");
 assert.match(workspace,/private Neon asset storage/);
});


test("Vector Studio exposes print-ready PDF export without replacing SVG or PNG source exports",()=>{
 assert.match(workspace,/data-vector-action="export-svg"/);
 assert.match(workspace,/data-vector-action="export-png"/);
 assert.match(workspace,/data-vector-action="export-pdf"/);
 assert.match(workspace,/function exportPdf\(\)/);
 assert.match(workspace,/window\.print\(\)/);
 assert.match(workspace,/data-vector-pdf-export/);
 assert.match(workspace,/@media print/);
 assert.match(workspace,/Choose Save as PDF in the browser print dialog/);
 assert.match(workspace,/afterprint/);
});
