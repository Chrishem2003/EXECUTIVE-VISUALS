import test from "node:test";
import assert from "node:assert/strict";
import { composeGraphic } from "../../src/core/graphic-composer.ts";
const brand={name:"Northstar",tagline:"Ideas into impact",colors:{primary:"#202124",secondary:"#5F6368",accent:"#7C5CFC",background:"#FFFFFF",text:"#202124"},typography:{heading:"Manrope",body:"DM Sans"}};
test("composes editable brand-aware SVG graphics for social and video canvases",()=>{
 for(const format of ["square","portrait","story","landscape","thumbnail"]){
  const result=composeGraphic({brand,layout:"product-ad",format,title:"Build something remarkable",subtitle:"A connected creative studio for ambitious teams",cta:"Start creating",eyebrow:"Introducing Northstar"});
  assert.equal(result.format,format);
  assert.ok(result.svg.startsWith('<?xml version="1.0"'));
  assert.ok(result.svg.includes("#7C5CFC"));
  assert.ok(result.svg.includes("Build something remarkable"));
  assert.ok(result.svg.includes('role="img"'));
  assert.ok(result.width>0&&result.height>0);
 }
});
test("escapes untrusted graphic copy before embedding it in SVG",()=>{
 const result=composeGraphic({brand,layout:"quote-card",format:"square",title:'<script>alert("x")</script>',quoteAttribution:"A & B"});
 assert.ok(!result.svg.includes("<script>"));
 assert.ok(result.svg.includes("&lt;script&gt;"));
 assert.ok(result.svg.includes("A &amp; B"));
});
test("reports WCAG contrast issues and rejects invalid colors or excessive copy",()=>{
 const lowContrast={...brand,colors:{...brand.colors,background:"#FFFFFF",text:"#EEEEEE"}};
 const result=composeGraphic({brand:lowContrast,layout:"announcement",format:"portrait",title:"A readable title"});
 assert.equal(result.contrast.passesAa,false);
 assert.ok(result.warnings.some(item=>item.includes("WCAG AA")));
 assert.throws(()=>composeGraphic({brand:{...brand,colors:{...brand.colors,accent:"red"}},layout:"product-ad",format:"square",title:"Test"}),/hexadecimal color/);
 assert.throws(()=>composeGraphic({brand,layout:"product-ad",format:"square",title:""}),/title between/);
});
test("limits unsupported layout and text payload sizes",()=>{
 assert.throws(()=>composeGraphic({brand,layout:"unknown",format:"square",title:"Test"}),/supported graphic layout/);
 assert.throws(()=>composeGraphic({brand,layout:"product-ad",format:"square",title:"A".repeat(181)}),/title between/);
 assert.throws(()=>composeGraphic({brand,layout:"product-ad",format:"square",title:"Valid",subtitle:"A".repeat(321)}),/copy exceeds/);
});
