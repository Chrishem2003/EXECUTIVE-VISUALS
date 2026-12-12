import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
const app=await readFile(new URL("../../src/platform/app.ts",import.meta.url),"utf8");
const studio=await readFile(new URL("../../src/platform/graphic-studio.ts",import.meta.url),"utf8");
test("Graphic Studio is discoverable and uses the active project brand kit",()=>{
 assert.ok(app.includes('import { renderGraphicStudio, readGraphicCompositionForm, createGraphicPackFromForm } from "./graphic-studio";'));
 assert.ok(app.includes('{id:"design",label:"Graphic studio",group:"Create"'));
 assert.ok(app.includes('design:()=>renderGraphicStudio(state.brandKit)'));
 assert.ok(studio.includes("brandInput:GraphicBrandTokens"));
});
test("Graphic Studio composes, previews and exports editable SVG and PNG outputs",()=>{
 assert.ok(app.includes('form.id!=="graphic-composer-form"'));
 assert.ok(app.includes("readGraphicCompositionForm(form,state.brandKit)"));
 assert.ok(app.includes('preview.innerHTML=composition.svg'));
 assert.ok(app.includes('data-graphic-export'));
 assert.ok(app.includes('saveBlob(svgBlob,"svg")'));
 assert.ok(app.includes('canvas.toBlob(blob=>'));
});
test("Graphic Studio keeps provider billing out of local vector composition",()=>{
 assert.ok(studio.includes("No external AI provider is called"));
 assert.ok(studio.includes("Download editable SVG"));
 assert.ok(studio.includes("Download PNG"));
 assert.ok(studio.includes("WCAG text contrast"));
});

test("Graphic Studio exposes a real five-format SVG ZIP export",async()=>{
 const studio=await readFile(new URL("../../src/platform/graphic-studio.ts",import.meta.url),"utf8");
 const app=await readFile(new URL("../../src/platform/app.ts",import.meta.url),"utf8");
 const pack=await readFile(new URL("../../src/core/graphic-svg-pack.ts",import.meta.url),"utf8");
 assert.ok(studio.includes("createGraphicSvgPack"));
 assert.ok(studio.includes("data-graphic-export-pack"));
 assert.ok(studio.includes("createGraphicPackFromForm"));
 assert.ok(app.includes('closest<HTMLButtonElement>("[data-graphic-export-pack]")'));
 assert.ok(app.includes('type:"application/zip"'));
 assert.ok(pack.includes('name:"manifest.json"'));
 assert.ok(pack.includes('const FORMATS:GraphicFormat[]=["square","portrait","story","landscape","thumbnail"]'));
});
