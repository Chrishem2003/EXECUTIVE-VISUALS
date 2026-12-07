const MAX_SHAPES=100;
const ID=/^[A-Za-z0-9_-]{1,64}$/;
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const COLOR=/^#[0-9a-f]{6}$/i;
const FONT_FAMILIES=new Set(["Inter","Arial","Helvetica","Georgia","Times New Roman","Verdana","monospace"]);
const fail=(message,code="VECTOR_DOCUMENT_INVALID")=>Object.assign(new Error(message),{code});
const finite=(value,label,min,max)=>{
 const number=Number(value);
 if(!Number.isFinite(number)||number<min||number>max)throw fail(label+" is outside the supported range.");
 return number;
};
const escapeXml=value=>String(value??"").replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;").replaceAll('"',"&quot;").replaceAll("'","&apos;");
function normalizeShape(shape){
 if(!shape||typeof shape!=="object"||Array.isArray(shape)||!ID.test(String(shape.id||"")))throw fail("Vector shape identity is invalid.");
 const type=String(shape.type||"");
 if(!["rect","ellipse","line","text"].includes(type))throw fail("Vector shape type is unsupported.");
 const base={id:String(shape.id),type,x:finite(shape.x??80,"X position",-8192,8192),y:finite(shape.y??80,"Y position",-8192,8192),
  width:finite(shape.width??240,"Width",0,8192),height:finite(shape.height??160,"Height",0,8192),
  fill:shape.fill??(type==="line"?"none":"#ffffff"),stroke:shape.stroke??"#20242d",
  strokeWidth:finite(shape.strokeWidth??2,"Stroke width",0,64),opacity:finite(shape.opacity??1,"Opacity",0,1)};
 if(base.fill!=="none"&&!COLOR.test(String(base.fill)))throw fail("Vector fill must be a six-digit hex color or none.");
 if(base.stroke!=="none"&&!COLOR.test(String(base.stroke)))throw fail("Vector stroke must be a six-digit hex color or none.");
 if(type==="text"){
  base.text=String(shape.text??"Text").slice(0,500);
  base.fontSize=finite(shape.fontSize??48,"Font size",6,512);
  base.fontFamily=FONT_FAMILIES.has(String(shape.fontFamily))?String(shape.fontFamily):"Inter";
  base.fontWeight=["400","500","600","700","800"].includes(String(shape.fontWeight))?String(shape.fontWeight):"600";
 }
 if(type==="ellipse"&&(!base.width||!base.height))throw fail("Ellipse dimensions must be greater than zero.");
 if(type==="rect"&&(!base.width||!base.height))throw fail("Rectangle dimensions must be greater than zero.");
 if(type==="line"&&base.width===0&&base.height===0)throw fail("A vector line must have a non-zero length.");
 return Object.freeze(base);
}
export function createVectorDocument({width=1080,height=1080,background="#ffffff",title="Untitled design"}={}){
 const w=finite(width,"Canvas width",64,8192),h=finite(height,"Canvas height",64,8192);
 if(background!=="none"&&!COLOR.test(String(background)))throw fail("Canvas background must be a six-digit hex color or none.");
 return Object.freeze({schemaVersion:1,title:String(title).slice(0,120),width:w,height:h,background,shapes:Object.freeze([])});
}
export function validateVectorDocument(value){
 if(!value||typeof value!=="object"||Array.isArray(value)||value.schemaVersion!==1||!Array.isArray(value.shapes)||value.shapes.length>MAX_SHAPES)
  throw fail("Vector document schema or layer count is invalid.");
 const width=finite(value.width,"Canvas width",64,8192),height=finite(value.height,"Canvas height",64,8192);
 const background=value.background??"#ffffff";
 if(background!=="none"&&!COLOR.test(String(background)))throw fail("Canvas background must be a six-digit hex color or none.");
 const shapes=value.shapes.map(normalizeShape);
 if(new Set(shapes.map(shape=>shape.id)).size!==shapes.length)throw fail("Vector layer IDs must be unique.");
 return Object.freeze({schemaVersion:1,title:String(value.title||"Untitled design").slice(0,120),width,height,background,shapes:Object.freeze(shapes)});
}
export function addVectorShape(document,shape){
 const doc=validateVectorDocument(document);
 if(doc.shapes.length>=MAX_SHAPES)throw fail("A vector document can contain at most 100 layers.","VECTOR_LAYER_LIMIT");
 const next=normalizeShape(shape);
 if(doc.shapes.some(item=>item.id===next.id))throw fail("Vector layer ID already exists.","VECTOR_LAYER_DUPLICATE");
 return validateVectorDocument({...doc,shapes:[...doc.shapes,next]});
}
export function duplicateVectorShape(document,id,newId){
 const doc=validateVectorDocument(document);
 if(!ID.test(String(newId||""))||doc.shapes.some(shape=>shape.id===newId))
  throw fail("Duplicated vector layer requires a new unique ID.","VECTOR_LAYER_DUPLICATE");
 const shape=doc.shapes.find(item=>item.id===id);
 if(!shape)throw fail("Vector layer was not found.","VECTOR_LAYER_NOT_FOUND");
 return addVectorShape(doc,{...shape,id:newId,x:shape.x+16,y:shape.y+16});
}
export function duplicateVectorShapes(document,ids,newIds){
 const doc=validateVectorDocument(document);
 if(!Array.isArray(ids)||ids.length<1||ids.length>100||ids.some(id=>typeof id!=="string")||new Set(ids).size!==ids.length||!Array.isArray(newIds)||newIds.length!==ids.length||newIds.some(id=>!ID.test(String(id||"")))||new Set(newIds).size!==newIds.length||newIds.some(id=>doc.shapes.some(shape=>shape.id===id)))throw fail("Duplicated vector selection requires unique layer IDs.","VECTOR_LAYER_DUPLICATE");
 const selected=ids.map(id=>{const shape=doc.shapes.find(item=>item.id===id);if(!shape)throw fail("One or more selected vector layers were not found.","VECTOR_LAYER_NOT_FOUND");return shape;});
 return selected.reduce((next,shape,index)=>addVectorShape(next,{...shape,id:newIds[index],x:shape.x+16,y:shape.y+16}),doc);
}
export function alignVectorShapeToArtboard(document,id,alignment){
 const doc=validateVectorDocument(document);
 const shape=doc.shapes.find(item=>item.id===id);
 if(!shape)throw fail("Vector layer was not found.","VECTOR_LAYER_NOT_FOUND");
 const positions={
  left:{x:0}, "center-horizontal":{x:(doc.width-shape.width)/2}, right:{x:doc.width-shape.width},
  top:{y:0}, "center-vertical":{y:(doc.height-shape.height)/2}, bottom:{y:doc.height-shape.height}
 };
 if(!Object.prototype.hasOwnProperty.call(positions,alignment))throw fail("Vector artboard alignment is invalid.");
 return updateVectorShape(doc,id,positions[alignment]);
}
export function alignVectorShapesToArtboard(document,ids,alignment){
 const doc=validateVectorDocument(document);
 if(!Array.isArray(ids)||ids.length<1||ids.length>100||ids.some(id=>typeof id!=="string")||new Set(ids).size!==ids.length)throw fail("Vector layer selection is invalid.");
 const selected=doc.shapes.filter(shape=>ids.includes(shape.id));
 if(selected.length!==ids.length)throw fail("One or more selected vector layers were not found.","VECTOR_LAYER_NOT_FOUND");
 const minX=Math.min(...selected.map(shape=>shape.x)),minY=Math.min(...selected.map(shape=>shape.y));
 const maxX=Math.max(...selected.map(shape=>shape.x+shape.width)),maxY=Math.max(...selected.map(shape=>shape.y+shape.height));
 const offsets={left:{x:-minX,y:0},"center-horizontal":{x:(doc.width-(maxX-minX))/2-minX,y:0},right:{x:doc.width-maxX,y:0},top:{x:0,y:-minY},"center-vertical":{x:0,y:(doc.height-(maxY-minY))/2-minY},bottom:{x:0,y:doc.height-maxY}};
 if(!Object.prototype.hasOwnProperty.call(offsets,alignment))throw fail("Vector artboard alignment is invalid.");
 const offset=offsets[alignment];
 return validateVectorDocument({...doc,shapes:doc.shapes.map(shape=>ids.includes(shape.id)?normalizeShape({...shape,x:shape.x+offset.x,y:shape.y+offset.y}):shape)});
}
export function moveVectorShapes(document,ids,deltaX,deltaY){
 const doc=validateVectorDocument(document);
 if(!Array.isArray(ids)||ids.length<1||ids.length>100||ids.some(id=>typeof id!=="string")||new Set(ids).size!==ids.length)throw fail("Vector layer selection is invalid.");
 const selected=doc.shapes.filter(shape=>ids.includes(shape.id));
 if(selected.length!==ids.length)throw fail("One or more selected vector layers were not found.","VECTOR_LAYER_NOT_FOUND");
 const dx=finite(deltaX,"Horizontal movement",-8192,8192),dy=finite(deltaY,"Vertical movement",-8192,8192);
 return validateVectorDocument({...doc,shapes:doc.shapes.map(shape=>ids.includes(shape.id)?normalizeShape({...shape,x:shape.x+dx,y:shape.y+dy}):shape)});
}
export function snapVectorShapeToGrid(document,id,gridSize=8){
 const doc=validateVectorDocument(document);
 const shape=doc.shapes.find(item=>item.id===id);
 if(!shape)throw fail("Vector layer was not found.","VECTOR_LAYER_NOT_FOUND");
 const grid=finite(gridSize,"Grid size",1,256);
 return updateVectorShape(doc,id,{x:Math.round(shape.x/grid)*grid,y:Math.round(shape.y/grid)*grid});
}
export function updateVectorShape(document,id,patch){
 const doc=validateVectorDocument(document);
 if(!ID.test(String(id||""))||!patch||typeof patch!=="object"||Array.isArray(patch))throw fail("Vector layer update is invalid.");
 const allowed=new Set(["x","y","width","height","fill","stroke","strokeWidth","opacity","text","fontSize","fontFamily","fontWeight"]);
 if(Object.keys(patch).some(key=>!allowed.has(key)))throw fail("Vector layer update contains an unsupported field.");
 let found=false;
 const shapes=doc.shapes.map(shape=>{if(shape.id!==id)return shape;found=true;return normalizeShape({...shape,...patch});});
 if(!found)throw fail("Vector layer was not found.","VECTOR_LAYER_NOT_FOUND");
 return validateVectorDocument({...doc,shapes});
}
export function removeVectorShape(document,id){
 const doc=validateVectorDocument(document);
 if(!doc.shapes.some(shape=>shape.id===id))return doc;
 return validateVectorDocument({...doc,shapes:doc.shapes.filter(shape=>shape.id!==id)});
}
export function moveVectorShape(document,id,direction){
 const doc=validateVectorDocument(document);
 if(!["up","down","front","back"].includes(direction))throw fail("Vector layer ordering direction is invalid.");
 const shapes=[...doc.shapes],index=shapes.findIndex(shape=>shape.id===id);
 if(index<0)throw fail("Vector layer was not found.","VECTOR_LAYER_NOT_FOUND");
 const [shape]=shapes.splice(index,1);
 const next=direction==="front"?shapes.length:direction==="back"?0:Math.max(0,Math.min(shapes.length,index+(direction==="up"?1:-1)));
 shapes.splice(next,0,shape);
 return validateVectorDocument({...doc,shapes});
}
export function parseVectorSvg(source){
 if(typeof source!=="string"||source.length>1024*1024)throw fail("SVG import is limited to 1 MiB.","VECTOR_SVG_IMPORT");
 if(/<!DOCTYPE|<!ENTITY|<\s*(script|foreignObject|image|use|iframe|style|filter|defs|metadata|audio|video)\b|\bon[a-z]+\s*=|(?:href|xlink:href)\s*=/i.test(source))throw fail("SVG contains unsupported or active content.","VECTOR_SVG_UNSAFE");
 const xml=source.replace(/^\uFEFF/,"").replace(/<\?xml[^?]*\?>/i,"").replace(/<!--[\s\S]*?-->/g,"").trim();
 const root=xml.match(/^<svg\b([^>]*)>([\s\S]*)<\/svg>\s*$/i);
 if(!root)throw fail("SVG document root is invalid.","VECTOR_SVG_IMPORT");
 const attrs=(text)=>{
  const out={};const rest=text.replace(/\/\s*$/,"").trim(),re=/([A-Za-z_:][A-Za-z0-9_.:-]*)\s*=\s*("([^"]*)"|'([^']*)')/g;let match;
  while((match=re.exec(rest))){const key=match[1];if(Object.hasOwn(out,key))throw fail("SVG contains duplicate attributes.","VECTOR_SVG_IMPORT");out[key]=match[3]??match[4]??"";}
  if(rest.replace(re,"").replace(/\s+/g,""))throw fail("SVG attributes are malformed.","VECTOR_SVG_IMPORT");
  return out;
 };
 const rootAttrs=attrs(root[1]);
 if(rootAttrs.xmlns&&rootAttrs.xmlns!=="http://www.w3.org/2000/svg")throw fail("SVG namespace is unsupported.","VECTOR_SVG_IMPORT");
 const assertAttrs=(value,allowed)=>{for(const key of Object.keys(value))if(!allowed.has(key))throw fail("SVG attribute "+key+" is not supported.","VECTOR_SVG_IMPORT");};
 assertAttrs(rootAttrs,new Set(["xmlns","width","height","viewBox","aria-label","role"]));
 const number=(value,fallback,label)=>{if(value==null)return fallback;const match=String(value).match(/^(-?(?:\d+\.?\d*|\.\d+))(?:px)?$/);if(!match)throw fail("SVG "+label+" must use plain pixel dimensions.","VECTOR_SVG_IMPORT");return Number(match[1]);};
 let width=number(rootAttrs.width,null,"width"),height=number(rootAttrs.height,null,"height");
 if((width==null||height==null)&&rootAttrs.viewBox){const v=rootAttrs.viewBox.trim().split(/[ ,]+/).map(Number);if(v.length===4&&v.every(Number.isFinite)){width=width??v[2];height=height??v[3];}}
 const view=rootAttrs.viewBox?.trim().split(/[ ,]+/).map(Number);
 if(view&&view.length===4&&(view[0]!==0||view[1]!==0||view[2]!==width||view[3]!==height))throw fail("SVG viewBox must match the artboard dimensions and begin at the origin.","VECTOR_SVG_IMPORT");
 const title=rootAttrs["aria-label"]||"Imported SVG",shapes=[];let background="none",body=root[2],index=0,open=null,lastIndex=0,plain="";
 const tagRe=/<(\/?)([A-Za-z][A-Za-z0-9]*)\b([^>]*)>/g;let tag;
 while((tag=tagRe.exec(body))){
  plain+=body.slice(lastIndex,tag.index);lastIndex=tagRe.lastIndex;
  const closing=!!tag[1],name=tag[2].toLowerCase(),raw=tag[3];
  if(!["rect","ellipse","circle","line","text"].includes(name))throw fail("SVG element "+name+" is not supported.","VECTOR_SVG_IMPORT");
  if(closing){
   if(!open||open.name!==name)throw fail("SVG element nesting is invalid.","VECTOR_SVG_IMPORT");
   if(name==="text"){const textValue=plain.replace(/^\s+|\s+$/g,"").replace(/&lt;/g,"<").replace(/&gt;/g,">").replace(/&quot;/g,'"').replace(/&apos;/g,"'").replace(/&amp;/g,"&");if(/&(?!(?:lt|gt|quot|apos|amp);)/.test(plain))throw fail("SVG text contains unsupported entities.","VECTOR_SVG_IMPORT");const a=open.attrs,fontSize=number(a["font-size"],48,"font size");shapes.push(createVectorShape("text",a.id||"layer-"+(++index),{x:number(a.x,0,"text x"),y:number(a.y,fontSize,"text y")-fontSize,width:number(a["data-vector-width"],Math.max(1,textValue.length*fontSize*.6),"text width"),height:number(a["data-vector-height"],fontSize*1.3,"text height"),text:textValue,fontSize,fontFamily:a["font-family"]||"Inter",fontWeight:a["font-weight"]||"600",fill:a.fill||"#20242d",stroke:a.stroke||"none",strokeWidth:number(a["stroke-width"],2,"stroke width"),opacity:number(a.opacity,1,"opacity")}));}
   open=null;plain="";continue;
  }
  if(open)throw fail("Nested SVG shapes are not supported.","VECTOR_SVG_IMPORT");
  const a=attrs(raw);
  assertAttrs(a,name==="text"?new Set(["id","x","y","font-size","font-family","font-weight","fill","stroke","stroke-width","opacity","data-vector-width","data-vector-height"]):name==="rect"?new Set(["id","x","y","width","height","fill","stroke","stroke-width","opacity"]):name==="ellipse"?new Set(["id","cx","cy","rx","ry","fill","stroke","stroke-width","opacity"]):name==="circle"?new Set(["id","cx","cy","r","fill","stroke","stroke-width","opacity"]):new Set(["id","x1","y1","x2","y2","stroke","stroke-width","opacity"]));
  if(name==="text"){open={name,attrs:a};plain="";continue;}
  if(!raw.trim().endsWith("/"))throw fail("SVG shapes must be self-closing except text.","VECTOR_SVG_IMPORT");
  if(name==="rect"&&(a.width==="100%"||a.width===String(width))&&(a.height==="100%"||a.height===String(height))&&number(a.x,0,"background x")===0&&number(a.y,0,"background y")===0){if(a.fill&&a.fill!=="none"){if(!/^#[0-9a-f]{6}$/i.test(a.fill))throw fail("SVG background color is unsupported.","VECTOR_SVG_IMPORT");background=a.fill;}continue;}
  const id=a.id||"layer-"+(++index),fill=a.fill||(name==="line"?"none":"#000000"),stroke=a.stroke||"none",strokeWidth=number(a["stroke-width"],2,"stroke width"),opacity=number(a.opacity,1,"opacity");
  if(name==="rect")shapes.push(createVectorShape("rect",id,{x:number(a.x,0,"x"),y:number(a.y,0,"y"),width:number(a.width,0,"width"),height:number(a.height,0,"height"),fill,stroke,strokeWidth,opacity}));
  else if(name==="ellipse")shapes.push(createVectorShape("ellipse",id,{x:number(a.cx,0,"center x")-number(a.rx,0,"radius x"),y:number(a.cy,0,"center y")-number(a.ry,0,"radius y"),width:number(a.rx,0,"radius x")*2,height:number(a.ry,0,"radius y")*2,fill,stroke,strokeWidth,opacity}));
  else if(name==="circle"){const radius=number(a.r,0,"radius");shapes.push(createVectorShape("ellipse",id,{x:number(a.cx,0,"center x")-radius,y:number(a.cy,0,"center y")-radius,width:radius*2,height:radius*2,fill,stroke,strokeWidth,opacity}));}
  else shapes.push(createVectorShape("line",id,{x:number(a.x1,0,"x1"),y:number(a.y1,0,"y1"),width:number(a.x2,0,"x2")-number(a.x1,0,"x1"),height:number(a.y2,0,"y2")-number(a.y1,0,"y1"),fill:"none",stroke:a.stroke||"#20242d",strokeWidth,opacity}));
  if(shapes.length>100)throw fail("SVG import is limited to 100 editable layers.","VECTOR_SVG_IMPORT");
 }
 plain+=body.slice(lastIndex);
 if(open||plain.trim()||!width||!height)throw fail("SVG document is incomplete or has unsupported content.","VECTOR_SVG_IMPORT");
 return validateVectorDocument({schemaVersion:1,title,width,height,background,shapes});
}

export function serializeVectorSvg(document){
 const doc=validateVectorDocument(document);
 const shapes=doc.shapes.map(shape=>{
  const common=' fill="'+shape.fill+'" stroke="'+shape.stroke+'" stroke-width="'+shape.strokeWidth+'" opacity="'+shape.opacity+'"';
  if(shape.type==="rect")return '<rect id="'+escapeXml(shape.id)+'" x="'+shape.x+'" y="'+shape.y+'" width="'+shape.width+'" height="'+shape.height+'"'+common+'/>';
  if(shape.type==="ellipse")return '<ellipse id="'+escapeXml(shape.id)+'" cx="'+(shape.x+shape.width/2)+'" cy="'+(shape.y+shape.height/2)+'" rx="'+(shape.width/2)+'" ry="'+(shape.height/2)+'"'+common+'/>';
  if(shape.type==="line")return '<line id="'+escapeXml(shape.id)+'" x1="'+shape.x+'" y1="'+shape.y+'" x2="'+(shape.x+shape.width)+'" y2="'+(shape.y+shape.height)+'" fill="none" stroke="'+shape.stroke+'" stroke-width="'+shape.strokeWidth+'" opacity="'+shape.opacity+'"/>';
  return '<text id="'+escapeXml(shape.id)+'" x="'+shape.x+'" y="'+(shape.y+shape.fontSize)+'" data-vector-width="'+shape.width+'" data-vector-height="'+shape.height+'" font-family="'+escapeXml(shape.fontFamily)+'" font-size="'+shape.fontSize+'" font-weight="'+shape.fontWeight+'"'+common+'>'+escapeXml(shape.text)+'</text>';
 }).join("");
 const background=doc.background==="none"?"":'<rect width="100%" height="100%" fill="'+doc.background+'"/>';
 return '<?xml version="1.0" encoding="UTF-8"?>\n<svg xmlns="http://www.w3.org/2000/svg" width="'+doc.width+'" height="'+doc.height+'" viewBox="0 0 '+doc.width+' '+doc.height+'" role="img" aria-label="'+escapeXml(doc.title)+'">'+background+shapes+'</svg>';
}
export function createVectorShape(type,id,overrides={}){
 const defaults={rect:{x:120,y:120,width:320,height:220,fill:"#dce8ff",stroke:"#355c9a"},
  ellipse:{x:180,y:160,width:260,height:220,fill:"#f9d8c4",stroke:"#9a5135"},
  line:{x:120,y:120,width:320,height:0,fill:"none",stroke:"#20242d",strokeWidth:4},
  text:{x:120,y:120,width:420,height:72,fill:"#20242d",stroke:"none",text:"Your headline",fontSize:64,fontFamily:"Inter",fontWeight:"700"}};
 if(!defaults[type])throw fail("Vector shape type is unsupported.");
 return normalizeShape({id,type,...defaults[type],...overrides});
}
export async function uploadVectorDocumentAsset({document,projectId,apiRequest,fetchImpl=globalThis.fetch,cryptoImpl=globalThis.crypto}={}){
 const doc=validateVectorDocument(document);
 if(typeof projectId!=="string"||!UUID.test(projectId)||typeof apiRequest!=="function"||typeof fetchImpl!=="function"||!cryptoImpl?.subtle)
  throw fail("Saving a vector document requires an active project and authenticated private asset upload.","VECTOR_SAVE_UNAVAILABLE");
 const text=JSON.stringify(doc),bytes=new TextEncoder().encode(text),hashBuffer=await cryptoImpl.subtle.digest("SHA-256",bytes);
 const sha256=Array.from(new Uint8Array(hashBuffer),byte=>byte.toString(16).padStart(2,"0")).join("");
 const originalName=(String(doc.title||"vector-design").normalize("NFKC").replace(/[^a-zA-Z0-9_-]+/g,"-").replace(/^-+|-+$/g,"").slice(0,72)||"vector-design")+".json";
 const metadata={kind:"vector-document",schemaVersion:1,width:doc.width,height:doc.height,layerCount:doc.shapes.length};
 const started=await apiRequest("/api/workflow-assets/uploads",{method:"POST",headers:{"content-type":"application/json"},
  body:JSON.stringify({projectId,originalName,mediaType:"application/json",byteSize:bytes.byteLength,metadata})});
 if(!started||typeof started.assetId!=="string"||!UUID.test(started.assetId)||typeof started.uploadUrl!=="string"||!started.uploadUrl.startsWith("https://")||
  !started.headers||typeof started.headers!=="object")throw fail("Private vector upload reservation returned an invalid receipt.","VECTOR_SAVE_RECEIPT_INVALID");
 try{
  const response=await fetchImpl(started.uploadUrl,{method:"PUT",headers:started.headers,body:bytes,redirect:"error"});
  if(!response.ok)throw fail("Private vector document upload failed (HTTP "+response.status+").","VECTOR_SAVE_UPLOAD_FAILED");
  const completed=await apiRequest("/api/workflow-assets/"+encodeURIComponent(started.assetId)+"/complete",{method:"POST",
   headers:{"content-type":"application/json"},body:JSON.stringify({projectId,originalName,mediaType:"application/json",byteSize:bytes.byteLength,sha256})});
  if(!completed||completed.assetId!==started.assetId||completed.state!=="ready")
   throw fail("Private vector asset completion receipt does not match the reserved project asset.","VECTOR_SAVE_RECEIPT_INVALID");
  return Object.freeze({id:started.assetId,projectId,mediaType:"application/json",size:bytes.byteLength,originalName});
 }catch(error){
  await apiRequest("/api/workflow-assets/"+encodeURIComponent(started.assetId)+"/abort",{method:"POST",
   headers:{"content-type":"application/json"},body:JSON.stringify({projectId})}).catch(()=>{});
  throw error;
 }
}
export async function downloadVectorDocumentAsset({assetId,projectId,apiRequest,fetchImpl=globalThis.fetch,cryptoImpl=globalThis.crypto}={}){
 if(typeof assetId!=="string"||!UUID.test(assetId)||typeof projectId!=="string"||!UUID.test(projectId)||typeof apiRequest!=="function"||typeof fetchImpl!=="function"||!cryptoImpl?.subtle)
  throw fail("Loading a vector document requires a project-scoped asset ID and checksum verification.","VECTOR_LOAD_INVALID");
 const result=await apiRequest("/api/workflow-assets/"+encodeURIComponent(assetId)+"/download?projectId="+encodeURIComponent(projectId));
 if(!result||result.assetId!==assetId||result.mediaType!=="application/json"||
  !Number.isSafeInteger(result.byteSize)||result.byteSize<1||result.byteSize>1024*1024||! /^[a-f0-9]{64}$/i.test(String(result.sha256||""))||typeof result.downloadUrl!=="string")
  throw fail("The selected project asset is not a bounded vector document.","VECTOR_LOAD_INVALID");
 let signedUrl;
 try{signedUrl=new URL(result.downloadUrl);}catch{throw fail("The private vector download URL is invalid.","VECTOR_LOAD_INVALID");}
 if(signedUrl.protocol!=="https:"||signedUrl.username||signedUrl.password||signedUrl.hash)
  throw fail("The private vector download URL is not a safe HTTPS URL.","VECTOR_LOAD_INVALID");
 const response=await fetchImpl(signedUrl.toString(),{method:"GET",redirect:"error"});
 if(!response.ok)throw fail("Private vector document download failed (HTTP "+response.status+").","VECTOR_LOAD_FAILED");
 const contentLength=Number(response.headers?.get?.("content-length"));
 if(Number.isFinite(contentLength)&&contentLength>0&&contentLength!==result.byteSize)
  throw fail("Vector document content length does not match its private asset receipt.","VECTOR_LOAD_INTEGRITY_FAILED");
 if(!response.body)throw fail("Private vector document response has no readable body.","VECTOR_LOAD_FAILED");
 const chunks=[];let totalBytes=0;
 for await(const chunk of response.body){
  const part=new Uint8Array(chunk);totalBytes+=part.byteLength;
  if(totalBytes>1024*1024||totalBytes>result.byteSize)throw fail("Vector document download exceeded its verified size limit.","VECTOR_LOAD_INTEGRITY_FAILED");
  chunks.push(part);
 }
 if(totalBytes!==result.byteSize)throw fail("Downloaded vector document size does not match its private asset receipt.","VECTOR_LOAD_INTEGRITY_FAILED");
 const bytes=new Uint8Array(totalBytes);let offset=0;for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.byteLength;}
 const hashBuffer=await cryptoImpl.subtle.digest("SHA-256",bytes);
 const sha256=Array.from(new Uint8Array(hashBuffer),byte=>byte.toString(16).padStart(2,"0")).join("");
 if(sha256!==String(result.sha256).toLowerCase())throw fail("Vector document SHA-256 does not match its private asset receipt.","VECTOR_LOAD_INTEGRITY_FAILED");
 let parsed;try{parsed=JSON.parse(new TextDecoder().decode(bytes));}catch{throw fail("The selected asset is not valid vector document JSON.","VECTOR_LOAD_INVALID");}
 return validateVectorDocument(parsed);
}
