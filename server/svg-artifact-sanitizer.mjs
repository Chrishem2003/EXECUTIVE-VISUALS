const fail=(message,code="SVG_ARTIFACT_REJECTED")=>Object.assign(new Error(message),{code});
const TAGS=new Set(["svg","g","path","rect","circle","ellipse","line","polyline","polygon","text","tspan","defs","linearGradient","radialGradient","stop","clipPath","mask","pattern","symbol","use"]);
const ATTRS=new Set(["xmlns","viewBox","width","height","x","y","x1","x2","y1","y2","cx","cy","r","rx","ry","d","points","fill","fill-rule","fill-opacity","stroke","stroke-width","stroke-linecap","stroke-linejoin","stroke-dasharray","stroke-dashoffset","stroke-opacity","opacity","transform","font-family","font-size","font-weight","text-anchor","dominant-baseline","letter-spacing","id","class","offset","stop-color","stop-opacity","gradientUnits","gradientTransform","clip-path","mask","preserveAspectRatio","href"]);
const ID=/^[A-Za-z_][A-Za-z0-9_.:-]{0,127}$/;
function safeValue(name,value){
 const v=value.trim();
 if(name==="xmlns"&&v==="http://www.w3.org/2000/svg")return v;
 if(name==="href"&&!/^#[A-Za-z_][A-Za-z0-9_.:-]{0,127}$/.test(v))throw fail("External SVG references are not permitted.");
 if(/(?:javascript:|data:|https?:|file:|url\s*\(|expression\s*\(|@import|\\|\u0000)/i.test(v))throw fail("SVG attribute contains an executable or external reference.");
 if(name==="id"&&!ID.test(v))throw fail("SVG ID is invalid.");
 if(v.length>20000)throw fail("SVG attribute exceeds the size limit.");
 return v.replace(/&(?!(?:amp|lt|gt|quot|apos);)/g,"&amp;").replace(/"/g,"&quot;");
}
/** Conservative allowlist sanitizer: unsupported markup is rejected, never passed through. */
export function sanitizeSvg(source,{maxBytes=2_000_000,maxElements=50000,maxDimension=10000}={}){
 if(typeof source!=="string"||!source.trim()||Buffer.byteLength(source,"utf8")>maxBytes)throw fail("SVG source is empty or exceeds the configured size limit.");
 if(/<!DOCTYPE|<!ENTITY|<\?|<!--|<script\b|<foreignObject\b|<iframe\b|<object\b|<embed\b/i.test(source))throw fail("SVG contains forbidden document, script or embedded content.");
 const xml=source.trim();
 if(!/^<svg\b/i.test(xml)||!/<\/svg>\s*$/i.test(xml))throw fail("A single well-formed SVG root is required.");
 const tokens=xml.match(/<[^>]*>|[^<]+/g)||[];
 if(tokens.join("")!==xml)throw fail("SVG markup is malformed.");
 let elements=0,depth=0,rootSeen=false;const ids=new Set(),out=[];
 for(const token of tokens){
  if(!token.startsWith("<")){if(/&(?!amp;|lt;|gt;|quot;|apos;)/.test(token))throw fail("SVG text contains an unsupported entity.");out.push(token.replace(/&/g,"&amp;").replace(/</g,"&lt;"));continue;}
  if(/^<\//.test(token)){const name=token.slice(2,-1).trim();if(!TAGS.has(name)||depth<1)throw fail("SVG closing tag is invalid.");depth--;out.push("</"+name+">");continue;}
  const self=/\/\s*>$/.test(token);const match=token.match(/^<([A-Za-z][A-Za-z0-9]*)\s*([\s\S]*?)\/?\s*>$/);
  if(!match||!TAGS.has(match[1]))throw fail("SVG contains an unsupported element.");
  const name=match[1];elements++;if(elements>maxElements)throw fail("SVG contains too many elements.");
  if(name==="svg"){if(rootSeen||depth!==0)throw fail("Nested or multiple SVG roots are not permitted.");rootSeen=true;}
  else if(!rootSeen||depth<1)throw fail("SVG child appears outside the root.");
  const attrs=match[2],parsed=[];const re=/([A-Za-z_:][A-Za-z0-9_.:-]*)\s*=\s*("([^"]*)"|'([^']*)')/g;let consumed="",m;
  while((m=re.exec(attrs))){const gap=attrs.slice(consumed.length,m.index);if(gap.trim())throw fail("SVG attributes are malformed.");const key=m[1],value=m[3]??m[4];if(!ATTRS.has(key)||/^on/i.test(key))throw fail("SVG attribute is not permitted: "+key);if(parsed.some(x=>x[0]===key))throw fail("SVG contains duplicate attributes.");parsed.push([key,safeValue(key,value)]);consumed=attrs.slice(0,re.lastIndex);}
  if(attrs.slice(consumed.length).trim())throw fail("SVG attributes are malformed.");
  if(name==="svg"){
   const values=Object.fromEntries(parsed);for(const field of ["width","height"]){if(values[field]&&(!/^\d+(?:\.\d+)?(?:px)?$/.test(values[field])||parseFloat(values[field])>maxDimension))throw fail("SVG dimensions exceed safe limits.");}
   if(values.xmlns&&values.xmlns!=="http://www.w3.org/2000/svg")throw fail("SVG namespace is invalid.");
  }
  if(name==="use"&&!parsed.some(([k])=>k==="href"))throw fail("SVG use elements require a local fragment reference.");
  out.push("<"+name+parsed.map(([k,v])=>" "+k+"=\""+v+"\"").join("")+(self?"/>":">"));if(!self)depth++;
 }
 if(!rootSeen||depth!==0)throw fail("SVG markup is not balanced.");
 return out.join("");
}
