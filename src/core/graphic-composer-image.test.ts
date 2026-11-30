import test from "node:test";
import assert from "node:assert/strict";
import { composeGraphic } from "./graphic-composer.ts";
const brand={name:"Studio Test",colors:{primary:"#202124",secondary:"#5F6368",accent:"#7C5CFC",background:"#FFFFFF",text:"#202124"}};
const png="data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAAB";
test("embeds a validated PNG product image as a clipped editable SVG image layer",()=>{
 const result=composeGraphic({brand,layout:"product-ad",format:"portrait",title:"Launch day",productImageDataUrl:png,productImageAlt:"New product"});
 assert.match(result.svg,/<image href="data:image\/png;base64,/);
 assert.match(result.svg,/clip-path="url\(#product-image-clip\)"/);
 assert.match(result.svg,/aria-label="New product"/);
 assert.match(result.svg,/clipPath/);
});
test("rejects unsupported, malformed, oversized and MIME-mismatched product images",()=>{
 const base={brand,layout:"product-ad" as const,format:"square" as const,title:"Launch"};
 assert.throws(()=>composeGraphic({...base,productImageDataUrl:"https://example.com/image.png"}),/data URL/);
 assert.throws(()=>composeGraphic({...base,productImageDataUrl:"data:image/png;base64,/9j/"}),/does not match/);
 assert.throws(()=>composeGraphic({...base,productImageDataUrl:"data:image/svg+xml;base64,PHN2Zz4="}),/supported PNG/);
 assert.throws(()=>composeGraphic({...base,productImageDataUrl:"data:image/png;base64,"+"A".repeat(4_200_001)}),/no larger than 3 MiB/);
});
test("keeps designs without an uploaded image backward compatible",()=>{
 const result=composeGraphic({brand,layout:"announcement",format:"square",title:"No upload"});
 assert.doesNotMatch(result.svg,/<image /);
});
