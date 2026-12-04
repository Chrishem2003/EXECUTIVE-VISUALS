export type VideoBrandDirection={name?:unknown;visualStyle?:unknown;colors?:Record<string,unknown>};
const clean=(value:unknown,max:number)=>typeof value==="string"?value.replace(/[\u0000-\u001f\u007f]/g," ").replace(/\s+/g," ").trim().slice(0,max):"";
const color=(value:unknown)=>typeof value==="string"&&/^#[0-9a-f]{6}$/i.test(value)?value.toUpperCase():"";

/** True only when the active project kit has at least one usable visual direction. */
export function hasBrandVisualDirection(kit:VideoBrandDirection|null|undefined):boolean{
 if(!kit||typeof kit!=="object")return false;
 return Boolean(clean(kit.name,100)||clean(kit.visualStyle,600)||color(kit.colors?.primary)||color(kit.colors?.secondary)||color(kit.colors?.accent)||color(kit.colors?.background));
}

/**
 * Add explicit, bounded brand guidance to a video prompt.
 * Voice, legal copy and prohibited claims are deliberately excluded from visual instructions.
 * The function never fabricates logos or promises exact model adherence.
 */
export function buildBrandDirectedVideoPrompt(prompt:string,kit:VideoBrandDirection):string{
 const base=clean(prompt,26000);
 if(!base)throw new Error("A video prompt is required before applying brand direction.");
 if(base.length>12000)throw new Error("Video prompts must not exceed 12,000 characters.");
 if(!hasBrandVisualDirection(kit))return base;
 const lines:string[]=[];
 const name=clean(kit.name,100),style=clean(kit.visualStyle,600);
 if(name)lines.push("Brand identity: "+name);
 if(style)lines.push("Visual style: "+style);
 const palette=[["Primary",color(kit.colors?.primary)],["Secondary",color(kit.colors?.secondary)],["Accent",color(kit.colors?.accent)],["Background",color(kit.colors?.background)]].filter((item):item is [string,string]=>Boolean(item[1]));
 if(palette.length)lines.push("Brand palette: "+palette.map(([label,value])=>label+" "+value).join(", "));
 if(!lines.length)return base;
 const directed=base+"\n\nBRAND VISUAL DIRECTION (creative guidance; preserve the requested scene):\n"+
  lines.join("\n")+"\n"+
  "Use these colors naturally in set dressing, wardrobe, props and lighting accents where appropriate. Preserve natural skin tones and scene readability. Do not invent logos, slogans, product labels or readable brand text. Use only supplied, authorized reference assets for exact logo or product identity. Keep the requested subject, action, framing and story intact.";
 if(directed.length>12000)throw new Error("The prompt plus brand direction exceeds 12,000 characters. Shorten the prompt or disable brand direction.");
 return directed;
}
