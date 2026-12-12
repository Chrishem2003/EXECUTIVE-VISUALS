import { composeGraphic, type GraphicBrandTokens, type GraphicCompositionInput } from "../core/graphic-composer.ts";
import { createGraphicSvgPack } from "../core/graphic-svg-pack.ts";
function readProductImage(form:HTMLFormElement):Promise<{dataUrl:string;alt:string}|null>{
 const input=form.elements.namedItem("productImage");
 const file=input instanceof HTMLInputElement?input.files?.[0]:undefined;
 if(!file)return Promise.resolve(null);
 if(file.size>3*1024*1024)return Promise.reject(new Error("Choose a product image smaller than 3 MiB."));
 if(!["image/png","image/jpeg","image/webp"].includes(file.type))return Promise.reject(new Error("Use a PNG, JPEG or WebP product image."));
 return new Promise((resolve,reject)=>{
  const reader=new FileReader();
  reader.onerror=()=>reject(new Error("The product image could not be read."));
  reader.onload=()=>typeof reader.result==="string"?resolve({dataUrl:reader.result,alt:file.name.slice(0,120)}):reject(new Error("The product image could not be read."));
  reader.readAsDataURL(file);
 });
}
function esc(value:string):string{return value.replace(/[&<>"']/g,char=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[char]!));}
const defaults:GraphicBrandTokens={name:"Executive Visuals",tagline:"Make every frame count",colors:{primary:"#202124",secondary:"#5F6368",accent:"#7C5CFC",background:"#FFFFFF",text:"#202124"}};
export function renderGraphicStudio(brandInput:GraphicBrandTokens):string{
 const brand:GraphicBrandTokens={...defaults,...brandInput,colors:{...defaults.colors,...brandInput?.colors}};
 const input:GraphicCompositionInput={brand,layout:"product-ad",format:"portrait",title:"Create without limits",subtitle:"One connected studio for video, design and campaigns.",cta:"Start creating",eyebrow:"EXECUTIVE VISUALS"};
 const composition=composeGraphic(input);
 return '<div class="page-head"><div><div class="eyebrow">VECTOR DESIGN & BRAND PRODUCTION</div><h1>Graphic studio</h1><p>Compose editable campaign graphics from your project brand kit. Add a product photo, preview the layout, check contrast, then export a scalable SVG or PNG.</p></div><span class="count-pill">EDITABLE SVG</span></div>'+
 '<div class="two-col" style="align-items:start"><section class="panel"><div class="eyebrow">01 · COMPOSITION BRIEF</div><form id="graphic-composer-form" class="form-grid">'+
 '<label>Design layout<select name="layout"><option value="product-ad">Product advertisement</option><option value="video-thumbnail">Video thumbnail</option><option value="quote-card">Quote card</option><option value="announcement">Announcement poster</option></select></label>'+
 '<label>Canvas format<select name="format"><option value="portrait">Portrait · 4:5</option><option value="square">Square · 1:1</option><option value="story">Story · 9:16</option><option value="landscape">Landscape · 16:9</option><option value="thumbnail">Video thumbnail · 16:9</option></select></label>'+
 '<label>Headline<input name="title" required maxlength="180" value="Create without limits"></label>'+
 '<label>Supporting copy<textarea name="subtitle" rows="3" maxlength="320">One connected studio for video, design and campaigns.</textarea></label>'+
 '<label>Eyebrow / campaign label<input name="eyebrow" maxlength="80" value="EXECUTIVE VISUALS"></label>'+
 '<label>Call to action<input name="cta" maxlength="80" value="Start creating"></label>'+
 '<label>Quote attribution (quote card only)<input name="quoteAttribution" maxlength="100" placeholder="Name or source"></label>'+
 '<label>Product / campaign image (PNG, JPEG or WebP · max 3 MiB)<input name="productImage" type="file" accept="image/png,image/jpeg,image/webp"></label>'+
 '<button class="primary wide" type="submit">Compose graphic →</button></form>'+
 '<p class="muted">Uses the active project brand colors and tagline. No external AI provider is called and no generation credits are consumed.</p></section>'+
 '<section class="panel"><div class="eyebrow">02 · LIVE VECTOR PREVIEW</div><div id="graphic-preview" class="graphic-preview" style="background:#202124;border-radius:12px;padding:12px;display:grid;place-items:center;min-height:360px;overflow:hidden">'+composition.svg.replace('<svg ','<svg style="max-width:100%;height:auto;max-height:680px;display:block" ')+'</div>'+
 '<div id="graphic-quality" class="muted" aria-live="polite" style="margin-top:12px">Text contrast '+composition.contrast.textOnBackground+':1 · Accent contrast '+composition.contrast.accentOnBackground+':1 · '+(composition.warnings.length?composition.warnings.map(esc).join(" "):"No contrast warnings.")+'</div>'+
 '<div class="action-row" style="margin-top:12px"><button type="button" class="secondary" data-graphic-export="svg">Download editable SVG</button><button type="button" class="primary" data-graphic-export="png">Download PNG</button><button type="button" class="secondary" data-graphic-export-pack>Download five-format SVG pack (.zip)</button></div><p class="muted">Campaign pack includes square, portrait, story, landscape and video-thumbnail SVGs plus a machine-readable manifest.</p><textarea id="graphic-svg-source" hidden>__SVG__</textarea></section></div>'+
 '<section class="panel"><div class="eyebrow">DESIGN SYSTEM NOTES</div><div class="form-grid"><div><b>Brand consistency</b><p class="muted">Uses the active brand kit&#39;s primary, secondary, accent, background and text tokens.</p></div><div><b>Accessibility preflight</b><p class="muted">Calculates WCAG text contrast and flags low-contrast combinations before export.</p></div><div><b>Editable output</b><p class="muted">SVG output keeps text, shapes, color and layout editable in compatible vector design tools.</p></div></div></section>'.replace("__SVG__",esc(composition.svg));
}
export async function readGraphicCompositionForm(form:HTMLFormElement,brand:GraphicBrandTokens){
 const data=new FormData(form),image=await readProductImage(form);
 return composeGraphic({brand,productImageDataUrl:image?.dataUrl,productImageAlt:image?.alt,layout:String(data.get("layout")) as GraphicCompositionInput["layout"],format:String(data.get("format")) as GraphicCompositionInput["format"],title:String(data.get("title")||""),subtitle:String(data.get("subtitle")||""),cta:String(data.get("cta")||""),eyebrow:String(data.get("eyebrow")||""),quoteAttribution:String(data.get("quoteAttribution")||"")});
}

export async function createGraphicPackFromForm(form:HTMLFormElement,brand:GraphicBrandTokens){
 const data=new FormData(form),image=await readProductImage(form);
 return createGraphicSvgPack({brand,productImageDataUrl:image?.dataUrl,productImageAlt:image?.alt,layout:String(data.get("layout")) as GraphicCompositionInput["layout"],format:String(data.get("format")) as GraphicCompositionInput["format"],title:String(data.get("title")||""),subtitle:String(data.get("subtitle")||""),cta:String(data.get("cta")||""),eyebrow:String(data.get("eyebrow")||""),quoteAttribution:String(data.get("quoteAttribution")||"")});
}
