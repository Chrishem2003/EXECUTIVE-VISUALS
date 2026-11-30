export type GraphicLayout = "product-ad" | "quote-card" | "video-thumbnail" | "announcement";
export type GraphicFormat = "square" | "portrait" | "story" | "landscape" | "thumbnail";
export interface GraphicBrandTokens {
  name?:string; tagline?:string;
  colors:{primary:string;secondary:string;accent:string;background:string;text:string};
  typography?:{heading?:string;body?:string};
}
export interface GraphicCompositionInput {
  brand:GraphicBrandTokens;
  layout:GraphicLayout;
  format:GraphicFormat;
  title:string;
  subtitle?:string;
  cta?:string;
  eyebrow?:string;
  quoteAttribution?:string;
  productImageDataUrl?:string;
  productImageAlt?:string;
}
export interface GraphicComposition {
  svg:string;width:number;height:number;layout:GraphicLayout;format:GraphicFormat;
  contrast:{textOnBackground:number;accentOnBackground:number;passesAa:boolean};
  warnings:string[];
}
const FORMATS:Record<GraphicFormat,{width:number;height:number}> = {
 square:{width:1080,height:1080},portrait:{width:1080,height:1350},
 story:{width:1080,height:1920},landscape:{width:1920,height:1080},thumbnail:{width:1280,height:720}
};
function escapeXml(value:string):string {
 return value.replace(/[&<>"']/g,char=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&apos;"}[char]!));
}
function validateProductImage(value:string|undefined,alt:string|undefined):{dataUrl:string;alt:string}|null {
 if(value===undefined||value==="")return null;
 if(typeof value!=="string"||value.length>4_200_000)throw new Error("Product image must be a PNG, JPEG or WebP file no larger than 3 MiB.");
 const match=/^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/]+={0,2})$/.exec(value);
 if(!match)throw new Error("Product image must use a supported PNG, JPEG or WebP data URL.");
 const payload=match[2];
 const valid=match[1]==="png"?payload.startsWith("iVBORw0KGgo"):match[1]==="jpeg"?payload.startsWith("/9j/"):payload.startsWith("UklGR");
 if(!valid)throw new Error("Product image content does not match its declared image type.");
 const safeAlt=String(alt??"Product image").trim().slice(0,120)||"Product image";
 return {dataUrl:value,alt:safeAlt};
}
function color(value:string,name:string):string {
 if(!/^#[0-9a-f]{6}$/i.test(value))throw new Error(name+" must be a six-digit hexadecimal color.");
 return value.toUpperCase();
}
function linear(channel:number):number {const v=channel/255;return v<=0.04045?v/12.92:((v+0.055)/1.055)**2.4;}
function luminance(hex:string):number {
 const rgb=hex.slice(1).match(/.{2}/g)!.map(part=>parseInt(part,16));
 return 0.2126*linear(rgb[0])+0.7152*linear(rgb[1])+0.0722*linear(rgb[2]);
}
function contrast(a:string,b:string):number {const values=[luminance(a),luminance(b)].sort((x,y)=>y-x);return (values[0]+0.05)/(values[1]+0.05);}
function wrap(value:string,max:number):string[] {
 const words=value.trim().split(/\s+/).filter(Boolean),lines:string[]=[];let line="";
 for(const word of words){if((line+" "+word).trim().length>max&&line){lines.push(line);line=word;}else line=(line+" "+word).trim();}
 if(line)lines.push(line);return lines;
}
function textBlock(lines:string[],x:number,y:number,size:number,colorValue:string,weight=700,lineHeight=1.12,anchor="start"):string {
 return '<text x="'+x+'" y="'+y+'" fill="'+colorValue+'" font-family="Arial, Helvetica, sans-serif" font-size="'+size+'" font-weight="'+weight+'" text-anchor="'+anchor+'">'+lines.map((line,index)=>'<tspan x="'+x+'" dy="'+(index===0?0:size*lineHeight)+'">'+escapeXml(line)+'</tspan>').join("")+'</text>';
}
export function composeGraphic(input:GraphicCompositionInput):GraphicComposition {
 if(!input||typeof input!=="object")throw new Error("A graphic composition brief is required.");
 const title=String(input.title??"").trim(),subtitle=String(input.subtitle??"").trim(),cta=String(input.cta??"").trim(),eyebrow=String(input.eyebrow??"").trim();
 const productImage=validateProductImage(input.productImageDataUrl,input.productImageAlt);
 if(!title||title.length>180)throw new Error("Enter a title between 1 and 180 characters.");
 if(subtitle.length>320||cta.length>80||eyebrow.length>80)throw new Error("Graphic copy exceeds the supported length.");
 if(!["product-ad","quote-card","video-thumbnail","announcement"].includes(input.layout))throw new Error("Choose a supported graphic layout.");
 const dimensions=FORMATS[input.format];if(!dimensions)throw new Error("Choose a supported graphic format.");
 const brand=input.brand;if(!brand||typeof brand!=="object")throw new Error("A brand kit is required.");
 const primary=color(brand.colors.primary,"Primary color"),secondary=color(brand.colors.secondary,"Secondary color"),accent=color(brand.colors.accent,"Accent color"),background=color(brand.colors.background,"Background"),foreground=color(brand.colors.text,"Text color");
 const {width,height}=dimensions,margin=Math.round(width*0.085),isTall=height>width*1.25,isWide=width>height*1.4;
 const maxChars=isWide?24:isTall?15:19,titleSize=input.layout==="video-thumbnail"?(isWide?112:90):(isTall?76:isWide?96:84);
 const titleLines=wrap(title,maxChars),subtitleLines=wrap(subtitle,isWide?42:isTall?28:34).slice(0,4);
 const imageHeight=productImage?Math.round(Math.min(height*.24,width*.34)):0;
 const imageY=Math.round(height*.22);
 const imageSvg=productImage
  ?'<defs><clipPath id="product-image-clip"><rect x="'+margin+'" y="'+imageY+'" width="'+(width-margin*2)+'" height="'+imageHeight+'" rx="28"/></clipPath></defs><image href="'+escapeXml(productImage.dataUrl)+'" x="'+margin+'" y="'+imageY+'" width="'+(width-margin*2)+'" height="'+imageHeight+'" preserveAspectRatio="xMidYMid slice" clip-path="url(#product-image-clip)" role="img" aria-label="'+escapeXml(productImage.alt)+'"/>'
  :"";
 const titleY=productImage?imageY+imageHeight+Math.round(titleSize*.95):(isTall?Math.round(height*0.39):Math.round(height*0.47));
 const titleSvg=textBlock(titleLines.slice(0,4),margin,titleY,titleSize,foreground,800,1.04);
 const subtitleSvg=subtitleLines.length?textBlock(subtitleLines,margin,titleY+titleLines.length*titleSize*1.04+38,isTall?34:30,secondary,500,1.28):"";
 const brandName=escapeXml((brand.name||"YOUR BRAND").trim().slice(0,120));
 const eyebrowSvg=eyebrow?textBlock([eyebrow.toUpperCase()],margin,Math.round(height*0.19),24,accent,700):"";
 const ctaTextColor=contrast(foreground,accent)>=4.5?foreground:"#FFFFFF";
 const ctaY=Math.round(height*0.84),ctaSvg=cta?'<rect x="'+margin+'" y="'+(ctaY-44)+'" width="'+Math.min(width-margin*2,Math.max(230,cta.length*20+100))+'" height="92" rx="22" fill="'+accent+'"/>'+textBlock([cta],margin+36,ctaY+15,30,ctaTextColor,700,1.1):"";
 const backgroundShape=input.layout==="quote-card"
  ?'<path d="M0 '+Math.round(height*.72)+' Q '+Math.round(width*.5)+' '+Math.round(height*.45)+' '+width+' '+Math.round(height*.66)+' L '+width+' '+height+' L0 '+height+'Z" fill="'+primary+'" opacity=".09"/>'
  :'<circle cx="'+Math.round(width*.86)+'" cy="'+Math.round(height*.12)+'" r="'+Math.round(Math.min(width,height)*.29)+'" fill="'+accent+'" opacity=".13"/><path d="M0 '+Math.round(height*.82)+' Q '+Math.round(width*.3)+' '+Math.round(height*.67)+' '+Math.round(width*.64)+' '+height+' L0 '+height+'Z" fill="'+primary+'" opacity=".08"/>';
 const quoteMark=input.layout==="quote-card"?'<text x="'+margin+'" y="'+Math.round(height*.29)+'" fill="'+accent+'" font-family="Georgia,serif" font-size="'+Math.round(width*.22)+'" font-weight="700">“</text>':"";
 const productAccent=input.layout==="product-ad"?'<rect x="'+(width-margin-18)+'" y="'+Math.round(height*.28)+'" width="18" height="'+Math.round(height*.32)+'" rx="9" fill="'+accent+'"/>':"";
 const attribution=input.layout==="quote-card"&&input.quoteAttribution?textBlock(["— "+input.quoteAttribution.slice(0,100)],margin,Math.min(height-110,titleY+titleLines.length*titleSize*1.04+140),25,secondary,600):"";
 const brandY=Math.round(height*.09),brandSvg=textBlock([brandName],margin,brandY,28,primary,800);
 const footer=brand.tagline?textBlock([String(brand.tagline).slice(0,100)],margin,Math.round(height*.95),20,secondary,500):"";
 const svg='<?xml version="1.0" encoding="UTF-8"?>\n<svg xmlns="http://www.w3.org/2000/svg" width="'+width+'" height="'+height+'" viewBox="0 0 '+width+' '+height+'" role="img" aria-labelledby="graphic-title graphic-desc"><title id="graphic-title">'+escapeXml(title)+'</title><desc id="graphic-desc">'+escapeXml(subtitle||title)+'</desc><defs><linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="'+background+'"/><stop offset="1" stop-color="'+background+'"/></linearGradient></defs><rect width="100%" height="100%" fill="url(#bg)"/>'+backgroundShape+imageSvg+productAccent+brandSvg+eyebrowSvg+quoteMark+titleSvg+subtitleSvg+attribution+ctaSvg+footer+'</svg>';
 const textContrast=contrast(foreground,background),accentContrast=contrast(accent,background),warnings:string[]=[];
 if(textContrast<4.5)warnings.push("Text/background contrast is below WCAG AA 4.5:1.");
 if(accentContrast<3)warnings.push("Accent/background contrast is below 3:1 for graphical elements.");
 if(cta&&contrast(ctaTextColor,accent)<4.5)warnings.push("CTA text contrast is below WCAG AA 4.5:1; choose a darker or lighter accent.");
 if(titleLines.length>4)warnings.push("Title exceeds the four-line layout limit and has been safely shortened; edit the copy before final export.");
 if(!brand.name?.trim())warnings.push("Brand name is missing; a placeholder label is used.");
 return {svg,width,height,layout:input.layout,format:input.format,contrast:{textOnBackground:Number(textContrast.toFixed(2)),accentOnBackground:Number(accentContrast.toFixed(2)),passesAa:textContrast>=4.5},warnings};
}
