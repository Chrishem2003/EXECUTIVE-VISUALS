import test from "node:test";
import assert from "node:assert/strict";
import {webcrypto,createHash} from "node:crypto";
import {
 addVectorShape,alignVectorShapeToArtboard,alignVectorShapesToArtboard,parseVectorSvg,createVectorDocument,createVectorShape,downloadVectorDocumentAsset,duplicateVectorShape,duplicateVectorShapes,moveVectorShape,moveVectorShapes,snapVectorShapeToGrid,
 removeVectorShape,serializeVectorSvg,updateVectorShape,uploadVectorDocumentAsset,validateVectorDocument
} from "../../src/core/vector-document.mjs";

const assetId="123e4567-e89b-42d3-a456-426614174000",projectId="223e4567-e89b-42d3-a456-426614174000";
const doc=()=>createVectorDocument({title:"Launch artwork",width:1080,height:1080});

test("vector document model supports validated layers, exact edits, ordering and deletion",()=>{
 let value=doc();
 const rect=createVectorShape("rect","rect-1");
 const text=createVectorShape("text","text-1",{text:"Launch"});
 value=addVectorShape(value,rect);value=addVectorShape(value,text);
 assert.equal(value.shapes.length,2);
 value=updateVectorShape(value,"rect-1",{x:240,fill:"#123abc"});
 assert.equal(value.shapes[0].x,240);assert.equal(value.shapes[0].fill,"#123abc");
 value=moveVectorShape(value,"rect-1","front");assert.equal(value.shapes.at(-1).id,"rect-1");
 value=removeVectorShape(value,"text-1");assert.deepEqual(value.shapes.map(x=>x.id),["rect-1"]);
});

test("duplicates the selected vector layer with a new identity and non-destructive offset",()=>{
 const original=addVectorShape(doc(),createVectorShape("text","headline",{text:"Campaign",x:120,y:80,fill:"#123456"}));
 const duplicated=duplicateVectorShape(original,"headline","headline-copy");
 assert.equal(duplicated.shapes.length,2);
 assert.equal(duplicated.shapes[1].id,"headline-copy");
 assert.equal(duplicated.shapes[1].text,"Campaign");
 assert.equal(duplicated.shapes[1].fill,"#123456");
 assert.equal(duplicated.shapes[1].x,136);
 assert.equal(duplicated.shapes[1].y,96);
 assert.equal(original.shapes.length,1,"source document must remain immutable");
 assert.throws(()=>duplicateVectorShape(original,"headline","headline"),{code:"VECTOR_LAYER_DUPLICATE"});
 assert.throws(()=>duplicateVectorShape(original,"missing","copy"),{code:"VECTOR_LAYER_NOT_FOUND"});
});

test("duplicates a selected group with new identities and preserves relative geometry and styling",()=>{
 const original=addVectorShape(addVectorShape(doc(),createVectorShape("rect","a",{x:100,y:120,width:80,height:60,fill:"#123456"})),createVectorShape("text","b",{x:260,y:300,text:"Launch",fill:"#abcdef"}));
 const duplicated=duplicateVectorShapes(original,["a","b"],["a-copy","b-copy"]);
 assert.deepEqual(duplicated.shapes.map(shape=>shape.id),["a","b","a-copy","b-copy"]);
 assert.equal(duplicated.shapes[2].x,116);assert.equal(duplicated.shapes[2].y,136);
 assert.equal(duplicated.shapes[3].x,276);assert.equal(duplicated.shapes[3].y,316);
 assert.equal(duplicated.shapes[2].fill,"#123456");assert.equal(duplicated.shapes[3].text,"Launch");
 assert.equal(duplicated.shapes[2].x-duplicated.shapes[3].x,-160);
 assert.equal(original.shapes.length,2);
 const reversed=duplicateVectorShapes(original,["b","a"],["b-reverse","a-reverse"]);
 assert.equal(reversed.shapes[2].id,"b-reverse");assert.equal(reversed.shapes[2].text,"Launch");
 assert.equal(reversed.shapes[3].id,"a-reverse");assert.equal(reversed.shapes[3].fill,"#123456");
 assert.throws(()=>duplicateVectorShapes(original,["a","missing"],["a2","b2"]),{code:"VECTOR_LAYER_NOT_FOUND"});
 assert.throws(()=>duplicateVectorShapes(original,["a","b"],["same","same"]),{code:"VECTOR_LAYER_DUPLICATE"});
 assert.throws(()=>duplicateVectorShapes(original,["a","b"],["a","new-b"]),{code:"VECTOR_LAYER_DUPLICATE"});
 assert.throws(()=>duplicateVectorShapes(original,["a","b"],["only-one"]),{code:"VECTOR_LAYER_DUPLICATE"});
});

test("imports a safe editable SVG subset with geometry, style, text and background",()=>{
 const imported=parseVectorSvg("<?xml version=\"1.0\"?><svg xmlns=\"http://www.w3.org/2000/svg\" width=\"640\" height=\"480\" viewBox=\"0 0 640 480\" aria-label=\"Imported mark\"><rect width=\"100%\" height=\"100%\" fill=\"#ffffff\"/><rect id=\"panel\" x=\"10\" y=\"20\" width=\"200\" height=\"100\" fill=\"#123456\" stroke=\"#000000\" stroke-width=\"2\"/><ellipse id=\"dot\" cx=\"300\" cy=\"120\" rx=\"40\" ry=\"30\" fill=\"#abcdef\" stroke=\"none\"/><line id=\"rule\" x1=\"20\" y1=\"200\" x2=\"220\" y2=\"240\" stroke=\"#20242d\" stroke-width=\"4\"/><text id=\"headline\" x=\"30\" y=\"300\" font-size=\"32\" font-family=\"Arial\" font-weight=\"700\" fill=\"#20242d\">Hello &amp; welcome</text></svg>");
 assert.equal(imported.width,640);assert.equal(imported.height,480);assert.equal(imported.title,"Imported mark");
 assert.equal(imported.background,"#ffffff");assert.deepEqual(imported.shapes.map(shape=>shape.id),["panel","dot","rule","headline"]);
 assert.equal(imported.shapes[0].x,10);assert.equal(imported.shapes[0].fill,"#123456");
 assert.equal(imported.shapes[1].x,260);assert.equal(imported.shapes[1].width,80);
 assert.equal(imported.shapes[2].width,200);assert.equal(imported.shapes[2].height,40);
 assert.equal(imported.shapes[3].text,"Hello & welcome");assert.equal(imported.shapes[3].y,268);
});
test("serializes and reimports editable artwork without losing supported layer properties",()=>{
 const original=validateVectorDocument({schemaVersion:1,title:"Round trip",width:640,height:480,background:"#ffffff",shapes:[
  createVectorShape("rect","box",{x:10,y:20,width:100,height:80,fill:"#123456",stroke:"#abcdef",strokeWidth:3,opacity:.8}),
  createVectorShape("ellipse","circle",{x:200,y:100,width:80,height:60,fill:"#fedcba"}),
  createVectorShape("line","line",{x:20,y:200,width:120,height:30,stroke:"#20242d",strokeWidth:4}),
  createVectorShape("text","label",{x:30,y:300,text:"Hello & welcome",fontSize:32,fontFamily:"Arial",fontWeight:"700",fill:"#20242d"})
 ]});
 const imported=parseVectorSvg(serializeVectorSvg(original));
 assert.equal(imported.width,original.width);assert.equal(imported.height,original.height);assert.equal(imported.background,original.background);assert.equal(imported.title,original.title);
 assert.deepEqual(imported.shapes,original.shapes);
});

test("imports SVG circles as editable ellipse layers with preserved geometry and paint",()=>{
 const imported=parseVectorSvg('<svg width="100" height="100" viewBox="0 0 100 100"><circle id="orb" cx="42" cy="38" r="12" fill="#fedcba" stroke="#123456" stroke-width="3" opacity="0.5"/></svg>');
 assert.equal(imported.shapes.length,1);assert.equal(imported.shapes[0].type,"ellipse");assert.equal(imported.shapes[0].id,"orb");
 assert.deepEqual({x:imported.shapes[0].x,y:imported.shapes[0].y,width:imported.shapes[0].width,height:imported.shapes[0].height},{x:30,y:26,width:24,height:24});
 assert.equal(imported.shapes[0].fill,"#fedcba");assert.equal(imported.shapes[0].stroke,"#123456");assert.equal(imported.shapes[0].strokeWidth,3);assert.equal(imported.shapes[0].opacity,.5);
});

test("rejects active SVG content, unsupported elements and oversized input",()=>{
 assert.throws(()=>parseVectorSvg('<svg width="100" height="100"><script>alert(1)</script></svg>'),{code:"VECTOR_SVG_UNSAFE"});
 assert.throws(()=>parseVectorSvg('<svg width="100" height="100"><path d="M0 0"/></svg>'),{code:"VECTOR_SVG_IMPORT"});
 assert.throws(()=>parseVectorSvg('<svg width="100" height="100"><rect x="0" y="0" width="10" height="10" transform="rotate(2)"/></svg>'),{code:"VECTOR_SVG_IMPORT"});
 assert.throws(()=>parseVectorSvg('<!DOCTYPE svg><svg width="100" height="100"></svg>'),{code:"VECTOR_SVG_UNSAFE"});
 assert.throws(()=>parseVectorSvg("x".repeat(1024*1024+1)),{code:"VECTOR_SVG_IMPORT"});
 assert.throws(()=>parseVectorSvg('<svg width="100" height="100" viewBox="0 0 50 50"></svg>'),{code:"VECTOR_SVG_IMPORT"});
});

test("aligns a selected layer to each artboard edge and center without mutating the source",()=>{
 const original=addVectorShape(doc(),createVectorShape("rect","box",{x:120,y:140,width:200,height:100}));
 const left=alignVectorShapeToArtboard(original,"box","left");assert.equal(left.shapes[0].x,0);
 const centerX=alignVectorShapeToArtboard(original,"box","center-horizontal");assert.equal(centerX.shapes[0].x,440);
 const right=alignVectorShapeToArtboard(original,"box","right");assert.equal(right.shapes[0].x,880);
 const top=alignVectorShapeToArtboard(original,"box","top");assert.equal(top.shapes[0].y,0);
 const centerY=alignVectorShapeToArtboard(original,"box","center-vertical");assert.equal(centerY.shapes[0].y,490);
 const bottom=alignVectorShapeToArtboard(original,"box","bottom");assert.equal(bottom.shapes[0].y,980);
 assert.equal(original.shapes[0].x,120);assert.equal(original.shapes[0].y,140);
 assert.throws(()=>alignVectorShapeToArtboard(original,"box","stretch"),{code:"VECTOR_DOCUMENT_INVALID"});
 assert.throws(()=>alignVectorShapeToArtboard(original,"missing","left"),{code:"VECTOR_LAYER_NOT_FOUND"});
});

test("aligns multiple selected layers as one bounding group while preserving relative spacing",()=>{
 const original=addVectorShape(addVectorShape(doc(),createVectorShape("rect","a",{x:100,y:120,width:100,height:80})),createVectorShape("ellipse","b",{x:300,y:320,width:200,height:100}));
 const left=alignVectorShapesToArtboard(original,["a","b"],"left");assert.equal(left.shapes[0].x,0);assert.equal(left.shapes[1].x,200);
 const center=alignVectorShapesToArtboard(original,["a","b"],"center-horizontal");assert.equal(center.shapes[0].x,340);assert.equal(center.shapes[1].x,540);
 const bottom=alignVectorShapesToArtboard(original,["a","b"],"bottom");assert.equal(bottom.shapes[0].y,780);assert.equal(bottom.shapes[1].y,980);
 assert.equal(original.shapes[0].x,100);assert.equal(original.shapes[1].x,300);
 assert.throws(()=>alignVectorShapesToArtboard(original,["a","missing"],"left"),{code:"VECTOR_LAYER_NOT_FOUND"});
 assert.throws(()=>alignVectorShapesToArtboard(original,["a","a"],"left"),{code:"VECTOR_DOCUMENT_INVALID"});
});

test("moves multiple selected layers by one validated offset while preserving relative spacing",()=>{
 const original=addVectorShape(addVectorShape(doc(),createVectorShape("rect","a",{x:100,y:120,width:100,height:80})),createVectorShape("ellipse","b",{x:300,y:320,width:200,height:100}));
 const moved=moveVectorShapes(original,["a","b"],24,-16);
 assert.equal(moved.shapes[0].x,124);assert.equal(moved.shapes[0].y,104);
 assert.equal(moved.shapes[1].x,324);assert.equal(moved.shapes[1].y,304);
 assert.equal(moved.shapes[0].x-moved.shapes[1].x,-200);assert.equal(moved.shapes[0].y-moved.shapes[1].y,-200);
 assert.equal(original.shapes[0].x,100);assert.equal(original.shapes[1].x,300);
 assert.throws(()=>moveVectorShapes(original,["a","missing"],1,1),{code:"VECTOR_LAYER_NOT_FOUND"});
 assert.throws(()=>moveVectorShapes(original,["a","a"],1,1),{code:"VECTOR_DOCUMENT_INVALID"});
});

test("snaps a selected layer position to a validated grid without changing dimensions or the source",()=>{
 const original=addVectorShape(doc(),createVectorShape("rect","box",{x:13,y:19,width:207,height:103}));
 const snapped=snapVectorShapeToGrid(original,"box",8);
 assert.equal(snapped.shapes[0].x,16);assert.equal(snapped.shapes[0].y,16);
 assert.equal(snapped.shapes[0].width,207);assert.equal(snapped.shapes[0].height,103);
 assert.equal(original.shapes[0].x,13);assert.equal(original.shapes[0].y,19);
 assert.throws(()=>snapVectorShapeToGrid(original,"box",0),{code:"VECTOR_DOCUMENT_INVALID"});
 assert.throws(()=>snapVectorShapeToGrid(original,"missing",8),{code:"VECTOR_LAYER_NOT_FOUND"});
});

test("vector schema rejects unsafe shapes, duplicate IDs, unsupported properties and out-of-range geometry",()=>{
 assert.throws(()=>validateVectorDocument({...doc(),shapes:[createVectorShape("rect","dup"),createVectorShape("ellipse","dup")]}),{code:"VECTOR_DOCUMENT_INVALID"});
 assert.throws(()=>createVectorShape("rect","bad",{fill:"url(https://evil.invalid)"}),{code:"VECTOR_DOCUMENT_INVALID"});
 assert.throws(()=>createVectorShape("rect","bad",{x:9000}),{code:"VECTOR_DOCUMENT_INVALID"});
 assert.throws(()=>updateVectorShape(doc(),"missing",{onload:"alert(1)"}),{code:"VECTOR_DOCUMENT_INVALID"});
 assert.throws(()=>validateVectorDocument({...doc(),shapes:Array.from({length:101},(_,i)=>createVectorShape("rect","r"+i))}),{code:"VECTOR_DOCUMENT_INVALID"});
});

test("SVG export escapes text and emits only the supported vector primitives",()=>{
 const value=addVectorShape(doc(),createVectorShape("text","headline",{text:'<script>alert("x")</script>',fill:"#111111"}));
 const svg=serializeVectorSvg(value);
 assert.match(svg,/xmlns="http:\/\/www\.w3\.org\/2000\/svg"/);
 assert.match(svg,/&lt;script&gt;/);
 assert.doesNotMatch(svg,/<script|onload=|javascript:/i);
 assert.match(svg,/<text id="headline"/);
});

test("private vector document upload reserves, uploads and completes an immutable project asset",async()=>{
 const value=addVectorShape(doc(),createVectorShape("rect","rect-1"));
 const calls=[],uploads=[];
 const apiRequest=async(path,options={})=>{
  calls.push({path,options});
  if(path==="/api/workflow-assets/uploads")return {assetId,uploadUrl:"https://storage.neon.example/signed-upload",headers:{"content-type":"application/json","if-none-match":"*"}};
  if(path.endsWith("/complete"))return {assetId,state:"ready"};
  throw new Error("unexpected API route");
 };
 const fetchImpl=async(url,options)=>{uploads.push(new Uint8Array(options.body));return new Response(null,{status:200});};
 const asset=await uploadVectorDocumentAsset({document:value,projectId,apiRequest,fetchImpl,cryptoImpl:webcrypto});
 assert.equal(asset.id,assetId);assert.equal(asset.projectId,projectId);
 assert.equal(calls.length,2);assert.equal(calls[0].options.method,"POST");assert.equal(calls[1].options.method,"POST");
 assert.equal(uploads.length,1);
 const saved=JSON.parse(new TextDecoder().decode(uploads[0]));
 assert.equal(saved.shapes[0].id,"rect-1");
 assert.equal(calls[1].options.body.includes('"sha256"'),true);
});

test("private vector upload aborts its reservation when signed upload fails",async()=>{
 const calls=[];
 const apiRequest=async(path)=>{calls.push(path);if(path==="/api/workflow-assets/uploads")return {assetId,uploadUrl:"https://storage.neon.example/upload",headers:{}};return {aborted:true};};
 await assert.rejects(()=>uploadVectorDocumentAsset({document:doc(),projectId,apiRequest,
  fetchImpl:async()=>new Response(null,{status:403}),cryptoImpl:webcrypto}),{code:"VECTOR_SAVE_UPLOAD_FAILED"});
 assert.ok(calls.some(path=>path.endsWith("/abort")));
});

test("private vector document download rejects a checksum mismatch",async()=>{
 const bytes=new TextEncoder().encode(JSON.stringify(doc()));
 const apiRequest=async()=>({downloadUrl:"https://storage.neon.example/signed-read",assetId,mediaType:"application/json",byteSize:bytes.length,sha256:"f".repeat(64)});
 await assert.rejects(()=>downloadVectorDocumentAsset({assetId,projectId,apiRequest,fetchImpl:async()=>new Response(bytes),cryptoImpl:webcrypto}),
  {code:"VECTOR_LOAD_INTEGRITY_FAILED"});
});

test("private vector document download verifies project scope, byte size and schema",async()=>{
 const value=addVectorShape(doc(),createVectorShape("text","headline",{text:"Saved"}));
 const bytes=new TextEncoder().encode(JSON.stringify(value)),sha256=createHash("sha256").update(bytes).digest("hex");
 const apiRequest=async path=>{if(!path.includes("projectId="+encodeURIComponent(projectId)))throw new Error("project access denied");return {downloadUrl:"https://storage.neon.example/signed-read",assetId,mediaType:"application/json",byteSize:bytes.length,sha256};};
 const loaded=await downloadVectorDocumentAsset({assetId,projectId,apiRequest,fetchImpl:async()=>new Response(bytes),cryptoImpl:webcrypto});
 assert.deepEqual(loaded,value);
 await assert.rejects(()=>downloadVectorDocumentAsset({assetId,projectId:"323e4567-e89b-42d3-a456-426614174000",apiRequest,fetchImpl:async()=>new Response(bytes),cryptoImpl:webcrypto}),/project access denied/);
});
