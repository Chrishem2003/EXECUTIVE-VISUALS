import { composeGraphic, type GraphicCompositionInput, type GraphicFormat } from "./graphic-composer.ts";

export interface GraphicArchiveEntry { name:string; content:string }
export interface GraphicSvgPackManifest {
 schemaVersion:1; createdAt:string; brandName:string; layout:GraphicCompositionInput["layout"];
 totalFormats:number;
 files:Array<{name:string;format:GraphicFormat;width:number;height:number;warnings:string[]}>;
}
const encoder=new TextEncoder();
const MAX_ENTRIES=20,MAX_TOTAL_BYTES=12*1024*1024;
export function crc32(bytes:Uint8Array):number{
 let crc=0xffffffff;
 for(const byte of bytes){crc^=byte;for(let bit=0;bit<8;bit++)crc=(crc>>>1)^((crc&1)?0xedb88320:0);}
 return (crc^0xffffffff)>>>0;
}
function put16(view:DataView,offset:number,value:number){view.setUint16(offset,value,true);}
function put32(view:DataView,offset:number,value:number){view.setUint32(offset,value>>>0,true);}
export function buildStoredZip(entries:GraphicArchiveEntry[]):Uint8Array{
 if(!Array.isArray(entries)||entries.length<1||entries.length>MAX_ENTRIES)throw new Error("Graphic archive must contain between 1 and 20 files.");
 const names=new Set<string>(),prepared=entries.map(entry=>{
  if(!entry||typeof entry.name!=="string"||!entry.name||entry.name.startsWith("/")||entry.name.split("/").some(part=>!part||part==="."||part==="..")||!/^[A-Za-z0-9._/-]+$/.test(entry.name))throw new Error("Graphic archive contains an unsafe file path.");
  if(names.has(entry.name))throw new Error("Graphic archive file names must be unique.");
  names.add(entry.name);
  if(typeof entry.content!=="string")throw new Error("Graphic archive file content must be text.");
  const name=encoder.encode(entry.name),data=encoder.encode(entry.content);
  if(name.length>240||data.length>4*1024*1024)throw new Error("Graphic archive file exceeds its supported size.");
  return{name,data,crc:crc32(data)};
 });
 const total=prepared.reduce((sum,item)=>sum+item.name.length+item.data.length,0);
 if(total>MAX_TOTAL_BYTES)throw new Error("Graphic archive exceeds the 12 MiB uncompressed size limit.");
 const localParts:Uint8Array[]=[],centralParts:Uint8Array[]=[];let offset=0;
 for(const item of prepared){
  const local=new Uint8Array(30+item.name.length+item.data.length),lv=new DataView(local.buffer);
  put32(lv,0,0x04034b50);put16(lv,4,20);put16(lv,6,0x0800);put16(lv,8,0);
  put16(lv,10,0);put16(lv,12,0x21);put32(lv,14,item.crc);put32(lv,18,item.data.length);put32(lv,22,item.data.length);
  put16(lv,26,item.name.length);put16(lv,28,0);local.set(item.name,30);local.set(item.data,30+item.name.length);
  localParts.push(local);
  const central=new Uint8Array(46+item.name.length),cv=new DataView(central.buffer);
  put32(cv,0,0x02014b50);put16(cv,4,20);put16(cv,6,20);put16(cv,8,0x0800);put16(cv,10,0);
  put16(cv,12,0);put16(cv,14,0x21);put32(cv,16,item.crc);put32(cv,20,item.data.length);put32(cv,24,item.data.length);
  put16(cv,28,item.name.length);put16(cv,30,0);put16(cv,32,0);put16(cv,34,0);put16(cv,36,0);put32(cv,38,0);put32(cv,42,offset);
  central.set(item.name,46);centralParts.push(central);offset+=local.length;
 }
 const centralSize=centralParts.reduce((sum,item)=>sum+item.length,0),end=new Uint8Array(22),ev=new DataView(end.buffer);
 put32(ev,0,0x06054b50);put16(ev,4,0);put16(ev,6,0);put16(ev,8,prepared.length);put16(ev,10,prepared.length);
 put32(ev,12,centralSize);put32(ev,16,offset);put16(ev,20,0);
 const totalLength=offset+centralSize+end.length;
 if(totalLength>MAX_TOTAL_BYTES+MAX_ENTRIES*300+22)throw new Error("Graphic archive exceeds its supported size.");
 const archive=new Uint8Array(totalLength);let cursor=0;
 for(const part of localParts){archive.set(part,cursor);cursor+=part.length;}
 for(const part of centralParts){archive.set(part,cursor);cursor+=part.length;}
 archive.set(end,cursor);
 return archive;
}
const FORMATS:GraphicFormat[]=["square","portrait","story","landscape","thumbnail"];
const slug=(value:string)=>value.toLowerCase().replace(/[^a-z0-9]+/g,"-").replace(/^-|-$/g,"").slice(0,48)||"campaign-graphic";
export function createGraphicSvgPack(input:GraphicCompositionInput,createdAt=new Date().toISOString()):{archive:Uint8Array;manifest:GraphicSvgPackManifest}{
 if(!Number.isFinite(Date.parse(createdAt)))throw new Error("Graphic pack creation time must be a valid timestamp.");
 const base=slug(input.title),files:GraphicSvgPackManifest["files"]=[],entries:GraphicArchiveEntry[]=[];
 for(const format of FORMATS){
  const composition=composeGraphic({...input,format});
  const name="graphics/"+base+"-"+format+"-"+composition.width+"x"+composition.height+".svg";
  entries.push({name,content:composition.svg});
  files.push({name,format,width:composition.width,height:composition.height,warnings:composition.warnings});
 }
 const manifest:GraphicSvgPackManifest={
  schemaVersion:1,createdAt:new Date(createdAt).toISOString(),brandName:String(input.brand?.name||"YOUR BRAND").slice(0,120),
  layout:input.layout,totalFormats:files.length,files
 };
 entries.push({name:"manifest.json",content:JSON.stringify(manifest,null,2)+"\n"});
 return{archive:buildStoredZip(entries),manifest};
}
