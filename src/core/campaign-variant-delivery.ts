import {buildCampaignDeliveryPack} from "./campaign-delivery-pack.mjs";
import {buildCampaignVariantMatrix,type CampaignVariantMatrix,type CampaignVariantMatrixInput} from "./campaign-variant-matrix.ts";
export interface CampaignDeliveryTemplate {id?:string;name:string;channel:string;aspectRatio:string;width:number;height:number;maxDurationSeconds:number;safeArea?:Record<string,number>;subtitleSafeArea?:boolean;enabled?:boolean}
export interface CampaignVariantDeliveryInput extends CampaignVariantMatrixInput {brandKit?:object;templates:CampaignDeliveryTemplate[];researchSource?:{title?:string;url:string;excerpt?:string}|null}
export interface CampaignVariantDeliveryResult {matrix:CampaignVariantMatrix;deliveryPack:ReturnType<typeof buildCampaignDeliveryPack>;selectedTemplateCount:number}
const RATIO:Record<CampaignVariantMatrixInput["formats"][number],string>={vertical_short:"9:16",portrait_feed:"4:5",landscape:"16:9",square:"1:1"};
const ratioValue=(value:string)=>{const [width,height]=value.split(":").map(Number);return width>0&&height>0?width/height:NaN;};
const identity=(value:string)=>value.trim().toLocaleLowerCase("en").replace(/\\s+/g," ");
export function buildCampaignVariantDelivery(input:CampaignVariantDeliveryInput):CampaignVariantDeliveryResult{
 const matrix=buildCampaignVariantMatrix(input);
 if(!Array.isArray(input.templates))throw new TypeError("Campaign delivery templates are required.");
 if(input.templates.length>100)throw new RangeError("At most 100 configured templates may be evaluated per campaign.");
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
  const id=typeof template.id==="string"?template.id.trim():"";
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
 const deliveryPack=buildCampaignDeliveryPack({
  campaign:{product:input.product,audience:input.audience,promise:input.promise,proof:input.proof||"",callToAction:input.callToAction,tone:input.tone||"",channels},
  brandKit:input.brandKit||{},templates,researchSource:input.researchSource||null
 });
 return {matrix,deliveryPack,selectedTemplateCount:templates.length};
}
