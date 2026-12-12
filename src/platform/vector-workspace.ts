import {apiRequest} from "../core/api";
import {canEditCurrentProject,getCurrentProjectId} from "./runtime";
import {
 addVectorShape,alignVectorShapeToArtboard,alignVectorShapesToArtboard,createVectorDocument,createVectorShape,downloadVectorDocumentAsset,duplicateVectorShapes,moveVectorShape,moveVectorShapes,snapVectorShapeToGrid,
 parseVectorSvg,removeVectorShape,serializeVectorSvg,updateVectorShape,uploadVectorDocumentAsset,validateVectorDocument,
 type VectorDocument,type VectorShape,type VectorShapeType
} from "../core/vector-document.mjs";

const DRAFT_KEY="executive-visuals:vector-studio:draft:v1";
let vectorDoc:VectorDocument=createVectorDocument();
let selectedId="",selectedIds:string[]=[],notice="A clean artboard is ready.",savedAssetId="",busy=false,initialized=false,draftProjectId="";
const undoStack:VectorDocument[]=[],redoStack:VectorDocument[]=[];
let drag:{id:string;startX:number;startY:number;scaleX:number;scaleY:number;members:{id:string;x:number;y:number;element:SVGElement}[]}|null=null;
const esc=(value:unknown)=>String(value??"").replace(/[&<>"']/g,char=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[char]||char));
const selected=()=>vectorDoc.shapes.find(shape=>shape.id===selectedId)||null;
const id=()=>globalThis.crypto?.randomUUID?.()||"shape-"+Date.now().toString(36)+"-"+Math.random().toString(36).slice(2,8);
function draftKey(){return DRAFT_KEY+":"+(getCurrentProjectId()||"unassigned");}
function loadDraftForCurrentProject(){
 const project=getCurrentProjectId()||"unassigned";
 if(project===draftProjectId)return;
 draftProjectId=project;selectedId="";selectedIds=[];undoStack.length=0;redoStack.length=0;
 try{const saved=localStorage.getItem(draftKey());vectorDoc=saved?validateVectorDocument(JSON.parse(saved)):createVectorDocument();}
 catch{vectorDoc=createVectorDocument();notice="The saved browser draft was invalid and a fresh artboard was opened.";}
}
function persistDraft(){try{localStorage.setItem(draftKey(),JSON.stringify(vectorDoc));}catch{notice="Browser draft could not be saved. Export or save the project asset instead.";}}
function commit(next:VectorDocument,message="Changes saved to the current draft"){
 undoStack.push(vectorDoc);if(undoStack.length>50)undoStack.shift();redoStack.length=0;
 vectorDoc=validateVectorDocument(next);notice=message;persistDraft();render();
}
function renderLayers(){
 return '<div class="vector-layer-actions"><button type="button" data-vector-action="select-all">Select all</button><button type="button" data-vector-action="select-none">Clear selection</button></div>'+vectorDoc.shapes.map((shape,index)=>'<button type="button" class="vector-layer '+(selectedIds.includes(shape.id)?"is-selected":"")+'" data-vector-select="'+esc(shape.id)+'"><span class="vector-layer-index">'+String(index+1).padStart(2,"0")+'</span><span><b>'+esc(shape.type==="text"?shape.text:shape.type)+'</b><small>'+esc(shape.type)+' · '+Math.round(shape.x)+', '+Math.round(shape.y)+'</small></span></button>').reverse().join("")||'<p class="vector-empty">Your layers will appear here.</p>';
}
function renderInspector(){
 const shape=selected();
 if(!shape)return '<div class="vector-inspector-empty"><b>No layer selected</b><p>Select a layer or shape to edit its position, dimensions and appearance.</p></div>';
 const numeric=(name:string,label:string,value:number,step="1")=>'<label>'+label+'<input type="number" step="'+step+'" data-vector-field="'+name+'" value="'+value+'"></label>';
 const color=(name:string,label:string,value:string)=>'<label>'+label+'<input type="color" data-vector-field="'+name+'" value="'+(value==="none"?"#ffffff":value)+'"></label>';
 return '<div class="vector-inspector-fields">'+numeric("x","X position",shape.x)+numeric("y","Y position",shape.y)+numeric("width","Width",shape.width)+numeric("height","Height",shape.height)+
  color("fill","Fill",shape.fill)+color("stroke","Stroke",shape.stroke)+numeric("strokeWidth","Stroke width",shape.strokeWidth,"0.5")+numeric("opacity","Opacity",shape.opacity,"0.05")+
  (shape.type==="text"?'<label>Text<input type="text" maxlength="500" data-vector-field="text" value="'+esc(shape.text)+'"></label>'+numeric("fontSize","Font size",shape.fontSize||48):"")+
  '<div class="vector-layer-actions"><button type="button" data-vector-action="duplicate">Duplicate layer</button><button type="button" data-vector-action="layer-back">Send backward</button><button type="button" data-vector-action="layer-front">Bring forward</button><button type="button" class="danger" data-vector-action="delete">Delete layer</button></div>'+
  '<p class="vector-selection-note">'+(selectedIds.length>1?esc(selectedIds.length+" layers selected. Alignment preserves their relative spacing; other inspector edits target the primary layer."):"Select additional layers with Shift or Ctrl/⌘ to align them together.")+'</p>'+
  '<div class="vector-layer-actions" aria-label="Align selected layers to artboard"><button type="button" data-vector-action="align-left">Align left</button><button type="button" data-vector-action="align-center-horizontal">Center horizontally</button><button type="button" data-vector-action="align-right">Align right</button><button type="button" data-vector-action="align-top">Align top</button><button type="button" data-vector-action="align-center-vertical">Center vertically</button><button type="button" data-vector-action="align-bottom">Align bottom</button></div>'+
  '<div class="vector-layer-actions" aria-label="Grid positioning"><button type="button" data-vector-action="snap-grid-8">Snap position to 8 px grid</button></div></div>';
}
function renderVectorMarkup(){
 loadDraftForCurrentProject();
 const projectId=getCurrentProjectId();
 return '<style id="vector-studio-print-styles">@media print{@page{margin:0.25in}body *{visibility:hidden!important}.vector-studio[data-vector-pdf-export="true"],.vector-studio[data-vector-pdf-export="true"] *{visibility:visible!important}.vector-studio[data-vector-pdf-export="true"]{position:absolute!important;left:0!important;top:0!important;width:100%!important;margin:0!important;padding:0!important;background:#fff!important;color:#111!important;box-shadow:none!important}.vector-studio[data-vector-pdf-export="true"] .vector-studio-header,.vector-studio[data-vector-pdf-export="true"] .vector-toolbar,.vector-studio[data-vector-pdf-export="true"] .vector-layers,.vector-studio[data-vector-pdf-export="true"] .vector-inspector,.vector-studio[data-vector-pdf-export="true"] .vector-canvas-toolbar,.vector-studio[data-vector-pdf-export="true"] .vector-canvas-hint{display:none!important}.vector-studio[data-vector-pdf-export="true"] .vector-editor-grid{display:block!important}.vector-studio[data-vector-pdf-export="true"] .vector-canvas-panel{width:100%!important;margin:0!important;padding:0!important;border:0!important;background:#fff!important;box-shadow:none!important}.vector-studio[data-vector-pdf-export="true"] .vector-artboard-wrap{display:block!important;margin:0!important;padding:0!important;overflow:visible!important}.vector-studio[data-vector-pdf-export="true"] .vector-artboard{width:100%!important;max-width:100%!important;height:auto!important;max-height:10.5in!important;margin:0 auto!important;box-shadow:none!important}.vector-studio[data-vector-pdf-export="true"] #vector-artboard{display:block!important;width:100%!important;height:auto!important;max-height:10.5in!important}}</style><section class="vector-studio">'+
  '<header class="vector-studio-header"><div><div class="eyebrow">VECTOR DESIGN · BRAND & GRAPHIC PRODUCTION</div><h2>Vector Studio</h2><p>Create editable graphics, social layouts, title cards and brand artwork with a clean SVG source and private project saves.</p></div><div class="vector-studio-status"><span class="vector-live-dot"></span><b>'+esc(projectId?"Project selected":"Select a project")+'</b><small>'+esc(notice)+'</small></div></header>'+
  '<div class="vector-toolbar"><div class="vector-toolbar-group"><button type="button" data-vector-action="add-rect">＋ Rectangle</button><button type="button" data-vector-action="add-ellipse">＋ Ellipse</button><button type="button" data-vector-action="add-line">＋ Line</button><button type="button" data-vector-action="add-text">＋ Text</button></div><div class="vector-toolbar-group"><button type="button" data-vector-action="undo" '+(!undoStack.length?"disabled":"")+'>↶ Undo</button><button type="button" data-vector-action="redo" '+(!redoStack.length?"disabled":"")+'>↷ Redo</button><button type="button" data-vector-action="export-svg">Export SVG</button><button type="button" data-vector-action="export-png">Export PNG</button><button type="button" data-vector-action="export-pdf">Export PDF</button></div></div>'+
  '<div class="vector-editor-grid"><aside class="vector-panel vector-layers"><div class="vector-panel-heading"><b>Layers</b><span>'+vectorDoc.shapes.length+'/100</span></div><div class="vector-layer-list">'+renderLayers()+'</div><div class="vector-panel-foot"><button type="button" data-vector-action="layer-up" '+(!selected()?"disabled":"")+' >Move up</button><button type="button" data-vector-action="layer-down" '+(!selected()?"disabled":"")+' >Move down</button></div></aside>'+
  '<main class="vector-canvas-panel"><div class="vector-canvas-toolbar"><label>Artboard<select data-vector-artboard><option value="square" '+(vectorDoc.width===1080&&vectorDoc.height===1080?"selected":"")+'>Square · 1080 × 1080</option><option value="landscape" '+(vectorDoc.width===1920&&vectorDoc.height===1080?"selected":"")+'>Landscape · 1920 × 1080</option><option value="portrait" '+(vectorDoc.width===1080&&vectorDoc.height===1920?"selected":"")+'>Portrait · 1080 × 1920</option></select></label><label>Background<input type="color" data-vector-background value="'+(vectorDoc.background==="none"?"#ffffff":vectorDoc.background)+'"></label><label>Title<input type="text" data-vector-title maxlength="120" value="'+esc(vectorDoc.title)+'"></label></div><div class="vector-artboard-wrap"><div class="vector-artboard" style="aspect-ratio:'+vectorDoc.width+'/'+vectorDoc.height+'"><svg id="vector-artboard" viewBox="0 0 '+vectorDoc.width+' '+vectorDoc.height+'" role="img" aria-label="'+esc(vectorDoc.title)+'">'+(vectorDoc.background==="none"?"":'<rect width="100%" height="100%" fill="'+vectorDoc.background+'"/>')+vectorDoc.shapes.map(shape=>serializeVectorSvg({schemaVersion:1,title:"",width:vectorDoc.width,height:vectorDoc.height,background:"none",shapes:[shape]}).replace(/^.*?<svg[^>]*>/s,"").replace("</svg>","")).join("")+'</svg></div></div><p class="vector-canvas-hint">Select a layer, then drag it on the artboard or edit its exact values in the inspector.</p></main>'+
  '<aside class="vector-panel vector-inspector"><div class="vector-panel-heading"><b>Inspector</b><span>'+(selected()?esc(selected()!.type.toUpperCase()):"—")+'</span></div><div class="vector-inspector-body">'+renderInspector()+'</div><div class="vector-panel-foot"><button type="button" data-vector-action="save-project" '+(busy||!projectId||!canEditCurrentProject()?"disabled":"")+'>'+ (busy?"Saving…":"Save editable project")+'</button></div></aside></div>'+
  '<section class="vector-bottom-panel"><div><b>Open saved vector asset</b><small>Load a previously saved private JSON design from the selected project.</small></div><div class="vector-load-row"><input type="text" data-vector-asset-id placeholder="Paste project asset ID" value="'+esc(savedAssetId)+'"><button type="button" data-vector-action="load-project" '+(!projectId||busy?"disabled":"")+' >Load asset</button></div><label class="vector-file-import">Import SVG or project JSON<input type="file" accept="image/svg+xml,.svg,application/json,.json" data-vector-import></label><span class="vector-storage-note">Project save uses private Neon asset storage and remains unavailable when the staging storage gate is closed.</span></section>'+
  '</section>';
}
function render(){const root=document.querySelector<HTMLElement>("#view");if(root&&root.dataset.vectorView==="true")root.innerHTML=renderVectorWorkspace();}
function downloadBlob(blob:Blob,name:string){const url=URL.createObjectURL(blob),anchor=document.createElement("a");anchor.href=url;anchor.download=name;document.body.append(anchor);anchor.click();anchor.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);}
function exportSvg(){downloadBlob(new Blob([serializeVectorSvg(vectorDoc)],{type:"image/svg+xml;charset=utf-8"}),(vectorDoc.title||"vector-design")+".svg");notice="SVG source exported.";render();}
async function exportPng(){
 if(vectorDoc.width*vectorDoc.height>16_777_216)throw new Error("PNG export is limited to 16 megapixels to protect browser memory. Export SVG for the full-resolution artwork.");
 const svg=serializeVectorSvg(vectorDoc),url=URL.createObjectURL(new Blob([svg],{type:"image/svg+xml"}));
 try{
  const image=new Image();image.src=url;await image.decode();
  const canvas=document.createElement("canvas");canvas.width=vectorDoc.width;canvas.height=vectorDoc.height;
  const context=canvas.getContext("2d");if(!context)throw new Error("PNG export canvas is unavailable.");
  context.drawImage(image,0,0,canvas.width,canvas.height);
  const blob=await new Promise<Blob>((resolve,reject)=>canvas.toBlob(value=>value?resolve(value):reject(new Error("PNG export failed.")),"image/png"));
  downloadBlob(blob,(vectorDoc.title||"vector-design")+".png");notice="PNG export completed.";
 }finally{URL.revokeObjectURL(url);render();}
}
function exportPdf(){
 const root=document.querySelector<HTMLElement>(".vector-studio");
 if(!root)throw new Error("Vector Studio artboard is unavailable for PDF export.");
 root.setAttribute("data-vector-pdf-export","true");
 notice="Choose Save as PDF in the browser print dialog.";
 const restore=()=>{root.removeAttribute("data-vector-pdf-export");notice="PDF export dialog closed.";render();};
 window.addEventListener("afterprint",restore,{once:true});
 try{window.print();}catch(error){window.removeEventListener("afterprint",restore);restore();throw error;}
}
function selectLayer(idValue:string,additive=false){
 if(additive){selectedIds=selectedIds.includes(idValue)?selectedIds.filter(value=>value!==idValue):[...selectedIds,idValue];if(!selectedIds.includes(selectedId))selectedId=selectedIds.at(-1)||"";}
 else{selectedId=idValue;selectedIds=[idValue];}
 notice=selectedIds.length>1?selectedIds.length+" layers selected.":"Layer selected.";render();
}
function add(type:VectorShapeType){
 const shape=createVectorShape(type,id());
 try{selectedId=shape.id;selectedIds=[shape.id];commit(addVectorShape(vectorDoc,shape),"Added "+type+" layer.");}catch(error){notice=error instanceof Error?error.message:"Could not add layer.";render();}
}
async function saveProject(){
 const projectId=getCurrentProjectId();
 if(!projectId||!canEditCurrentProject())throw new Error("Select a project where you have edit permission before saving.");
 busy=true;notice="Uploading a private editable vector document…";render();
 try{
  const asset=await uploadVectorDocumentAsset({document:vectorDoc,projectId,apiRequest,fetchImpl:globalThis.fetch});
  savedAssetId=asset.id;notice="Saved as private project asset "+asset.id+".";
 }finally{busy=false;render();}
}
async function loadProject(){
 const projectId=getCurrentProjectId(),assetId=document.querySelector<HTMLInputElement>('[data-vector-asset-id]')?.value.trim()||"";
 if(!projectId||!assetId)throw new Error("Select a project and enter a saved vector asset ID.");
 busy=true;notice="Loading private vector document…";render();
 try{
  const loaded=await downloadVectorDocumentAsset({assetId,projectId,apiRequest,fetchImpl:globalThis.fetch});
  commit(loaded,"Loaded a private project vector document.");selectedId=loaded.shapes[0]?.id||"";selectedIds=selectedId?[selectedId]:[];savedAssetId=assetId;render();
 }finally{busy=false;render();}
}
function handleAction(action:string){
 try{
  if(action==="select-all"){selectedIds=vectorDoc.shapes.map(shape=>shape.id);selectedId=selectedIds[0]||"";notice=selectedIds.length+" layers selected.";render();return;}
  else if(action==="select-none"){selectedId="";selectedIds=[];notice="Selection cleared.";render();return;}
  else if(action==="add-rect")add("rect");
  else if(action==="add-ellipse")add("ellipse");
  else if(action==="add-line")add("line");
  else if(action==="add-text")add("text");
  else if(action==="duplicate"&&selectedId){const sourceIds=selectedIds.length?selectedIds:[selectedId],newIds=sourceIds.map(()=>id()),next=duplicateVectorShapes(vectorDoc,sourceIds,newIds);selectedId=newIds[0]||"";selectedIds=newIds;commit(next,newIds.length>1?"Selected layers duplicated.":"Layer duplicated.");}
  else if(action==="snap-grid-8"&&selectedId)commit(snapVectorShapeToGrid(vectorDoc,selectedId,8),"Layer snapped to the 8 px grid.");
  else if(selectedIds.length&&action in ({ "align-left":true,"align-center-horizontal":true,"align-right":true,"align-top":true,"align-center-vertical":true,"align-bottom":true } as const)){const alignment=({ "align-left":"left","align-center-horizontal":"center-horizontal","align-right":"right","align-top":"top","align-center-vertical":"center-vertical","align-bottom":"bottom" } as const)[action as "align-left"|"align-center-horizontal"|"align-right"|"align-top"|"align-center-vertical"|"align-bottom"];commit(selectedIds.length===1?alignVectorShapeToArtboard(vectorDoc,selectedIds[0],alignment):alignVectorShapesToArtboard(vectorDoc,selectedIds,alignment),selectedIds.length===1?"Layer aligned to artboard.":"Selected layers aligned as a group.");}
   else if(action==="delete"&&selectedId){const idsToDelete=selectedIds.length?selectedIds:[selectedId];let next=vectorDoc;for(const layerId of idsToDelete)next=removeVectorShape(next,layerId);commit(next,idsToDelete.length>1?"Selected layers deleted.":"Layer deleted.");selectedId="";selectedIds=[];render();}
  else if(action==="layer-up"&&selectedId)commit(moveVectorShape(vectorDoc,selectedId,"up"),"Layer moved forward.");
  else if(action==="layer-down"&&selectedId)commit(moveVectorShape(vectorDoc,selectedId,"down"),"Layer moved backward.");
  else if(action==="layer-front"&&selectedId)commit(moveVectorShape(vectorDoc,selectedId,"front"),"Layer moved to front.");
  else if(action==="layer-back"&&selectedId)commit(moveVectorShape(vectorDoc,selectedId,"back"),"Layer moved to back.");
  else if(action==="undo"&&undoStack.length){redoStack.push(vectorDoc);vectorDoc=undoStack.pop()!;selectedId=selectedId&&vectorDoc.shapes.some(s=>s.id===selectedId)?selectedId:"";selectedIds=selectedIds.filter(id=>vectorDoc.shapes.some(s=>s.id===id));notice="Undo applied.";persistDraft();render();}
  else if(action==="redo"&&redoStack.length){undoStack.push(vectorDoc);vectorDoc=redoStack.pop()!;selectedIds=selectedIds.filter(id=>vectorDoc.shapes.some(s=>s.id===id));notice="Redo applied.";persistDraft();render();}
  else if(action==="export-svg")exportSvg();
  else if(action==="export-png")void exportPng().catch(error=>{notice=error instanceof Error?error.message:"PNG export failed.";render();});
  else if(action==="export-pdf")exportPdf();
  else if(action==="save-project")void saveProject().catch(error=>{notice=error instanceof Error?error.message:"Project save failed.";render();});
  else if(action==="load-project")void loadProject().catch(error=>{notice=error instanceof Error?error.message:"Project load failed.";render();});
 }catch(error){notice=error instanceof Error?error.message:"Vector operation failed.";render();}
}
function handleChange(target:HTMLElement){
 if(target.matches("[data-vector-import]")){
  const input=target as HTMLInputElement,file=input.files?.[0];if(!file)return;
  if(file.size>1024*1024){notice="Vector document import is limited to 1 MiB.";render();input.value="";return;}
  void file.text().then(text=>{const imported=file.type==="image/svg+xml"||/\.svg$/i.test(file.name)?parseVectorSvg(text):validateVectorDocument(JSON.parse(text));commit(imported,file.name.toLowerCase().endsWith(".svg")?"Imported editable SVG artwork.":"Imported vector document JSON.");selectedId=imported.shapes[0]?.id||"";selectedIds=selectedId?[selectedId]:[];render();}).catch(error=>{notice=error instanceof Error?error.message:"Vector import failed.";render();}).finally(()=>{input.value="";});
  return;
 }
 if(target.matches("[data-vector-artboard]")){
  const value=(target as HTMLSelectElement).value,dimensions=value==="landscape"?{width:1920,height:1080}:value==="portrait"?{width:1080,height:1920}:{width:1080,height:1080};
  commit(validateVectorDocument({...vectorDoc,...dimensions}),"Artboard size changed.");return;
 }
 if(target.matches("[data-vector-background]")){commit(validateVectorDocument({...vectorDoc,background:(target as HTMLInputElement).value}),"Background updated.");return;}
 if(target.matches("[data-vector-title]")){commit(validateVectorDocument({...vectorDoc,title:(target as HTMLInputElement).value}),"Design title updated.");return;}
 const field=target.getAttribute("data-vector-field"),shape=selected();if(!field||!shape)return;
 const input=target as HTMLInputElement,raw=input.type==="number"?Number(input.value):input.value;
 try{commit(updateVectorShape(vectorDoc,shape.id,{[field]:raw} as Partial<VectorShape>),"Layer updated.");}catch(error){notice=error instanceof Error?error.message:"Layer update failed.";render();}
}
function handleKeyDown(event:KeyboardEvent){
 const target=event.target as HTMLElement|null;
 if(target?.matches("input,textarea,select,[contenteditable='true']"))return;
 const modifier=event.metaKey||event.ctrlKey,key=event.key.toLowerCase();
 if(modifier&&key==="a"){event.preventDefault();handleAction("select-all");return;}
 if(modifier&&key==="z"){event.preventDefault();handleAction(event.shiftKey?"redo":"undo");return;}
 if(modifier&&key==="y"){event.preventDefault();handleAction("redo");return;}
 if(modifier&&key==="d"&&selectedId){event.preventDefault();handleAction("duplicate");return;}
 if(event.key==="Escape"){if(selectedIds.length||selectedId){event.preventDefault();selectedId="";selectedIds=[];notice="Selection cleared.";render();}return;}
 if(!selectedId)return;
 if(event.key==="Delete"||event.key==="Backspace"){event.preventDefault();handleAction("delete");return;}
 const movement:Record<string,{x:number;y:number}>={"ArrowLeft":{x:-1,y:0},"ArrowRight":{x:1,y:0},"ArrowUp":{x:0,y:-1},"ArrowDown":{x:0,y:1}};
 const delta=movement[event.key];if(!delta)return;
 event.preventDefault();const shape=selected();if(!shape)return;const step=event.shiftKey?10:1,ids=selectedIds.length?selectedIds:[shape.id];
 try{commit(ids.length>1?moveVectorShapes(vectorDoc,ids,delta.x*step,delta.y*step):updateVectorShape(vectorDoc,shape.id,{x:shape.x+delta.x*step,y:shape.y+delta.y*step}),ids.length>1?"Selected layers nudged.":"Layer nudged.");}
 catch(error){notice=error instanceof Error?error.message:"Layer movement failed.";render();}
}
function handlePointerDown(event:PointerEvent){
 const target=event.target as Element|null,shapeElement=target?.closest<SVGElement>("#vector-artboard [id]");
 const shapeId=shapeElement?.id,shape=vectorDoc.shapes.find(item=>item.id===shapeId),svg=document.querySelector<SVGSVGElement>("#vector-artboard");
 if(!shape||!shapeElement||!svg)return;
 if(!selectedIds.includes(shape.id)){selectedId=shape.id;selectedIds=[shape.id];}
 const bounds=svg.getBoundingClientRect();if(!bounds.width||!bounds.height)return;
 const members=vectorDoc.shapes.filter(item=>selectedIds.includes(item.id)).map(item=>({id:item.id,x:item.x,y:item.y,element:Array.from(svg.querySelectorAll<SVGElement>("[id]")).find(element=>element.id===item.id)})).filter((item):item is {id:string;x:number;y:number;element:SVGElement}=>Boolean(item.element));
 if(!members.length)return;
 drag={id:shape.id,startX:event.clientX,startY:event.clientY,scaleX:vectorDoc.width/bounds.width,scaleY:vectorDoc.height/bounds.height,members};
}
function handlePointerMove(event:PointerEvent){
 if(!drag)return;
 const dx=(event.clientX-drag.startX)*drag.scaleX,dy=(event.clientY-drag.startY)*drag.scaleY;
 for(const member of drag.members)member.element.setAttribute("transform","translate("+dx+" "+dy+")");
}
function handlePointerUp(event:PointerEvent){
 if(!drag)return;
 const current=drag,dx=(event.clientX-current.startX)*current.scaleX,dy=(event.clientY-current.startY)*current.scaleY;drag=null;
 try{commit(current.members.length>1?moveVectorShapes(vectorDoc,current.members.map(member=>member.id),dx,dy):updateVectorShape(vectorDoc,current.id,{x:current.members[0].x+dx,y:current.members[0].y+dy}),current.members.length>1?"Selected layers repositioned.":"Layer repositioned.");selectedId=current.id;render();}
 catch(error){notice=error instanceof Error?error.message:"Layer reposition failed.";render();}
}
export function initVectorWorkspace(){
 if(initialized)return;initialized=true;
 try{draftProjectId="";loadDraftForCurrentProject();}catch{vectorDoc=createVectorDocument();}
 const root=document.querySelector<HTMLElement>("#view");if(!root)return;
 root.addEventListener("click",event=>{
  const target=event.target as HTMLElement,action=target.closest<HTMLElement>("[data-vector-action]"),layer=target.closest<HTMLElement>("[data-vector-select]");
  if(action){handleAction(action.dataset.vectorAction||"");return;}
  if(layer){selectLayer(layer.dataset.vectorSelect||"",event instanceof MouseEvent&&(event.shiftKey||event.ctrlKey||event.metaKey));return;}
 });
 root.addEventListener("change",event=>handleChange(event.target as HTMLElement));
 root.addEventListener("pointerdown",handlePointerDown);
 document.addEventListener("pointermove",handlePointerMove);
 document.addEventListener("pointerup",handlePointerUp);
 document.addEventListener("keydown",handleKeyDown);
}
export function renderVectorWorkspace(){return renderVectorMarkup();}
