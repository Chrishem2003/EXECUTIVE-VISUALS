import {buildCampaignDeliveryPack} from "./campaign-delivery-pack.mjs";
import {buildCampaignVariantMatrix,type CampaignVariantMatrix,type CampaignVariantMatrixInput} from "./campaign-variant-matrix.ts";
export interface CampaignDeliveryTemplate {id?:string;name:string;channel:string;aspectRatio:string;width:number;height:number;maxDurationSeconds:number;safeArea?:Record<string,number>;subtitleSafeArea?:boolean;enabled?:boolean}
export interface CampaignVariantDeliveryInput extends CampaignVariantMatrixInput {brandKit?:object;templates:CampaignDeliveryTemplate[];researchSource?:{title?:string;url:string;excerpt?:string}|null}
export interface CampaignVariantDeliveryResult {matrix:CampaignVariantMatrix;deliveryPack:ReturnType<typeof buildCampaignDeliveryPack>;selectedTemplateCount:number}
const RATIO:Record<CampaignVariantMatrixInput["formats"][number],string>={vertical_short:"9:16",portrait_feed:"4:5",landscape:"16:9",square:"1:1"};
const ratioValue=(value:string)=>{const [width,height]=value.split(":").map(Number);return width>0&&height>0?width/height:NaN;};
const identity=(value:string)=>value.trim().toLocaleLowerCase("en").replace(/\\s+/g," ");
const assertText=(value:unknown,field:string,max:number)=>{
 if(value===undefined||value===null)return;
 if(typeof value!=="string")throw new TypeError(field+" must be text.");
 if(value.trim().length>max)throw new RangeError(field+" must be "+max+" characters or fewer; content is never silently truncated.");
};
const assertBrandKit=(value:unknown)=>{
 if(value===undefined||value===null)return;
 if(typeof value!=="object"||Array.isArray(value))throw new TypeError("Brand kit must be an object.");
 const kit=value as Record<string,unknown>;
 for(const [key,max] of [["name",120],["tagline",240],["voice",1200],["visualStyle",1200],["legalFooter",600]] as const)assertText(kit[key],"Brand "+key,max);
 for(const key of ["colors","typography"])if(kit[key]!==undefined&&kit[key]!==null&&(typeof kit[key]!=="object"||Array.isArray(kit[key])))throw new TypeError("Brand "+key+" must be a structured object.");
 if(kit.prohibitedTerms!==undefined&&kit.prohibitedTerms!==null){
  if(!Array.isArray(kit.prohibitedTerms)||kit.prohibitedTerms.length>80)throw new RangeError("Brand prohibited terms must contain no more than 80 entries.");
  kit.prohibitedTerms.forEach((term,index)=>{if(typeof term!=="string")throw new TypeError("Brand prohibited term "+(index+1)+" must be text.");assertText(term,"Brand prohibited term "+(index+1),120);});
 }
};
export function buildCampaignVariantDelivery(input:CampaignVariantDeliveryInput):CampaignVariantDeliveryResult{
 const matrix=buildCampaignVariantMatrix(input);
 if(!Array.isArray(input.templates))throw new TypeError("Campaign delivery templates are required.");
 if(input.templates.length>100)throw new RangeError("At most 100 configured templates may be evaluated per campaign.");
 assertBrandKit(input.brandKit);
 if(input.researchSource!==undefined&&input.researchSource!==null){
  if(typeof input.researchSource!=="object"||Array.isArray(input.researchSource))throw new TypeError("Research source must be an object.");
  assertText(input.researchSource.title,"Research source title",180);
  assertText(input.researchSource.excerpt,"Research source excerpt",1600);
  if(typeof input.researchSource.url!=="string"||input.researchSource.url.length>2048)throw new RangeError("Research source URL must be text no longer than 2048 characters.");
 }
 const selectedRatios=new Set(matrix.formats.map(format=>RATIO[format]));
 const ids=new Set<string>(),identities=new Set<string>();
 const templates=input.templates.filter(template=>{
  if(!template||typeof template!=="object"||Array.isArray(template))throw new TypeError("Every campaign delivery template must be a valid object.");
  if(template.enabled!==undefined&&typeof template.enabled!=="boolean")throw new TypeError("Template enabled state must be explicit true or false.");
  if(template.enabled===false)return false;
  const name=typeof template.name==="string"?template.name.trim():"";
  const channel=typeof template.channel==="string"?template.channel.trim():"";
  const aspectRatio=typeof template.aspectRatio==="string"?template.aspectRatio.trim():"";
  if(!name||!channel||!aspectRatio)throw new TypeError("Every enabled template requires a name, channel and aspect ratio.");
  if(name.length>120||channel.length>100||aspectRatio.length>8)throw new RangeError("Template name, channel or aspect ratio exceeds its supported length.");
  const id=typeof template.id==="string"?template.id.trim():"";
  if(template.id!==undefined&&typeof template.id!=="string")throw new TypeError("Template ID must be text.");
  if(id.length>80)throw new RangeError("Template ID must be 80 characters or fewer.");
  if(id){if(ids.has(id))throw new RangeError("Enabled campaign delivery template IDs must be unique.");ids.add(id);}
  const key=[identity(channel),identity(name),aspectRatio].join("|");
  if(identities.has(key))throw new RangeError("Enabled campaign delivery templates must have unique channel, name and aspect-ratio identities.");
  identities.add(key);
  if(selectedRatios.has(aspectRatio)){
   const width=Number(template.width),height=Number(template.height);
   const actual=width/height,expected=ratioValue(aspectRatio);
   if(!Number.isInteger(width)||!Number.isInteger(height)||width<1||height<1||width>8192||height>8192||
      !Number.isFinite(expected)||Math.abs(actual-expected)/expected>0.015){
    throw new RangeError("Template dimensions must match its selected aspect ratio within 1.5 percent.");
   }
   const duration=Number(template.maxDurationSeconds);
   if(!Number.isInteger(duration)||duration<1||duration>3600)throw new RangeError("Template maximum duration must be between 1 and 3600 seconds.");
  }
  return true;
 }).filter(template=>selectedRatios.has(template.aspectRatio));
 if(!templates.length)throw new RangeError("No enabled delivery templates match the selected creative formats. Enable or configure a matching channel template.");
 const channels=[...new Set(templates.map(template=>template.channel).filter(Boolean))].join(", ");
 if(channels.length>240)throw new RangeError("Selected channel names exceed the 240-character campaign handoff limit.");
 const deliveryPack=buildCampaignDeliveryPack({
  campaign:{product:input.product,audience:input.audience,promise:input.promise,proof:input.proof||"",callToAction:input.callToAction,tone:input.tone||"",channels},
  brandKit:input.brandKit||{},templates,researchSource:input.researchSource||null
 });
 return {matrix,deliveryPack,selectedTemplateCount:templates.length};
}
