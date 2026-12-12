import test from "node:test";
import assert from "node:assert/strict";
import { buildStoredZip, crc32, createGraphicSvgPack } from "../../src/core/graphic-svg-pack.ts";
const brand={name:"Northstar",tagline:"Ideas into impact",colors:{primary:"#202124",secondary:"#5F6368",accent:"#7C5CFC",background:"#FFFFFF",text:"#202124"}};
function readLocalEntries(bytes){
 const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength),decoder=new TextDecoder(),entries=[];
 let offset=0;
 while(offset+4<=bytes.length&&view.getUint32(offset,true)===0x04034b50){
  const crc=view.getUint32(offset+14,true),size=view.getUint32(offset+18,true),nameLength=view.getUint16(offset+26,true),extraLength=view.getUint16(offset+28,true);
  const name=decoder.decode(bytes.slice(offset+30,offset+30+nameLength));
  const start=offset+30+nameLength+extraLength,data=bytes.slice(start,start+size);
  entries.push({name,crc,data});
  assert.equal(crc32(data),crc);
  offset=start+size;
 }
 return entries;
}
test("builds a five-format brand-consistent SVG campaign pack and manifest",()=>{
 const result=createGraphicSvgPack({brand,layout:"product-ad",format:"portrait",title:"A better way to create",subtitle:"One brief. Five ready-to-edit canvases.",cta:"Explore",eyebrow:"NORTHSTAR"}, "2026-11-28T12:00:00.000Z");
 assert.equal(result.manifest.totalFormats,5);
 assert.deepEqual(result.manifest.files.map(file=>[file.format,file.width,file.height]),[
  ["square",1080,1080],["portrait",1080,1350],["story",1080,1920],["landscape",1920,1080],["thumbnail",1280,720]
 ]);
 assert.equal(result.manifest.createdAt,"2026-11-28T12:00:00.000Z");
 const entries=readLocalEntries(result.archive);
 assert.equal(entries.length,6);
 assert.ok(entries.some(entry=>entry.name==="manifest.json"));
 assert.ok(entries.every(entry=>entry.name.endsWith(".svg")||entry.name==="manifest.json"));
 for(const file of result.manifest.files){
  const entry=entries.find(item=>item.name===file.name);
  assert.ok(entry);
  const svg=new TextDecoder().decode(entry.data);
  assert.ok(svg.includes('width="'+file.width+'"'));
  assert.ok(svg.includes('height="'+file.height+'"'));
  assert.ok(svg.includes("#7C5CFC"));
  assert.ok(svg.includes("A better way to create"));
 }
});
test("writes a valid UTF-8 ZIP archive with correct CRC32 and central directory metadata",()=>{
 assert.equal(crc32(new TextEncoder().encode("123456789")),0xcbf43926);
 const archive=buildStoredZip([{name:"one.txt",content:"hello"},{name:"two.txt",content:"world"}]);
 const view=new DataView(archive.buffer,archive.byteOffset,archive.byteLength);
 assert.equal(view.getUint32(0,true),0x04034b50);
 const end=archive.length-22;
 assert.equal(view.getUint32(end,true),0x06054b50);
 assert.equal(view.getUint16(end+10,true),2);
 assert.equal(view.getUint32(end+16,true)>0,true);
});
test("rejects unsafe paths, duplicate names, too many entries and oversized archives",()=>{
 assert.throws(()=>buildStoredZip([{name:"../secret.txt",content:"x"}]),/unsafe file path/);
 assert.throws(()=>buildStoredZip([{name:"one.txt",content:"x"},{name:"one.txt",content:"y"}]),/unique/);
 assert.throws(()=>buildStoredZip(Array.from({length:21},(_,index)=>({name:index+".txt",content:"x"}))),/between 1 and 20/);
 assert.throws(()=>buildStoredZip(Array.from({length:4},(_,index)=>({name:"large-"+index+".txt",content:"x".repeat(4*1024*1024)}))),/12 MiB/);
});
test("rejects invalid campaign timestamps and unsupported graphic briefs",()=>{
 assert.throws(()=>createGraphicSvgPack({brand,layout:"product-ad",format:"portrait",title:"Valid"},"invalid"),/valid timestamp/);
 assert.throws(()=>createGraphicSvgPack({brand,layout:"product-ad",format:"portrait",title:""}),/title between/);
});
