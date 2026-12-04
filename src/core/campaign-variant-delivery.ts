import {buildCampaignDeliveryPack} from "./campaign-delivery-pack.mjs";
import {buildCampaignVariantMatrix,type CampaignVariantMatrix,type CampaignVariantMatrixInput} from "./campaign-variant-matrix.ts";
export interface CampaignDeliveryTemplate {id?:string;name:string;channel:string;aspectRatio:string;width:number;height:number;maxDurationSeconds:number;safeArea?:Record<string,number>;subtitleSafeArea?:boolean;enabled?:boolean}
export interface CampaignVariantDeliveryInput extends CampaignVariantMatrixInput {brandKit?:object;templates:CampaignDeliveryTemplate[];researchSource?:{title?:string;url:string;excerpt?:string}|null}
export interface CampaignVariantDeliveryResult {matrix:CampaignVariantMatrix;deliveryPack:ReturnType<typeof buildCampaignDeliveryPack>;selectedTemplateCount:number}
const RATIO:Record<CampaignVariantMatrixInput["formats"][number],string>={vertical_short:"9:16",portrait_feed:"4:5",landscape:"16:9",square:"1:1"};
export function buildCampaignVariantDelivery(input:CampaignVariantDeliveryInput):CampaignVariantDeliveryResult{
 const matrix=buildCampaignVariantMatrix(input);
 if(!Array.isArray(input.templates))throw new TypeError("Campaign delivery templates are required.");
 const selectedRatios=new Set(matrix.formats.map(format=>RATIO[format]));
 const templates=input.templates.filter(template=>template&&template.enabled!==false&&selectedRatios.has(template.aspectRatio));
 if(!templates.length)throw new RangeError("No enabled delivery templates match the selected creative formats. Enable or configure a matching channel template.");
 const channels=[...new Set(templates.map(template=>template.channel).filter(Boolean))].join(", ");
 const deliveryPack=buildCampaignDeliveryPack({
  campaign:{product:input.product,audience:input.audience,promise:input.promise,proof:input.proof||"",callToAction:input.callToAction,tone:input.tone||"",channels},
  brandKit:input.brandKit||{},templates,researchSource:input.researchSource||null
 });
 return {matrix,deliveryPack,selectedTemplateCount:templates.length};
}
