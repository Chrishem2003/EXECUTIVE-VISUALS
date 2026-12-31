import {createHash} from "node:crypto";

type ChannelItem={channel:string;format:string;deliverable:string;openingDirection:string;captionDirection:string;cta:string;adaptationChecks:string[];reviewStatus:string};
type DistributionPlan={id:string;campaignId:string;blueprintId:string;blueprintDigest:string;inputDigest:string;items:ChannelItem[];status:string};
export type DeliveryPackage={
 schemaVersion:1;id:string;campaignId:string;distributionPlanId:string;blueprintId:string;blueprintDigest:string;
 market:string;locale:string;createdAt:string;status:"pending_human_signoff"|"approved_for_delivery";
 deliverables:Array<{channel:string;format:string;resolution:string;container:"MP4";videoCodec:"H.264";frameRate:30;audio:"AAC 48 kHz";captionFiles:["SRT","VTT"];openingDirection:string;captionDirection:string;cta:string;adaptationChecks:string[]}>;
 review:{status:"pending_human_signoff"|"approved_for_delivery";requiredChecks:string[];signoffs:Array<{reviewerId:string;decision:"approved_for_delivery";note:string;createdAt:string}>};
 manifestDigest:string;mediaGenerated:false;providerCalls:0;creditsReserved:0;creditsDeducted:0;published:false;
};
const profiles:Record<string,{resolution:string}>={"9:16":{resolution:"1080x1920"},"1:1":{resolution:"1080x1080"},"16:9":{resolution:"1920x1080"}};
const requiredChecks=["Verify localized copy, currency, offer terms and destination links for the selected market.","Verify all factual, comparative, performance and regulated-category claims against approved evidence.","Confirm music, footage, talent, location, trademark and model-release rights for every included asset.","Review subtitles, accessibility, spelling, cultural context and sensitive-content suitability.","Preview each export on the destination placement, including crop, overlays, safe areas and muted playback.","Confirm final media files, checksums, captions, thumbnail and delivery permissions before handoff."];
function stable(value:unknown):string{if(Array.isArray(value))return "["+value.map(stable).join(",")+"]";if(value&&typeof value==="object")return "{"+Object.keys(value as Record<string,unknown>).sort().map(k=>JSON.stringify(k)+":"+stable((value as Record<string,unknown>)[k])).join(",")+"}";return JSON.stringify(value)??"null";}
const digest=(value:unknown)=>createHash("sha256").update(stable(value)).digest("hex");
export function compileCustomerDeliveryPackage(input:{id:string;campaign:{id:string;title:string};distributionPlan:DistributionPlan;market:string;locale:string;createdAt:string}):DeliveryPackage{
 const {campaign,distributionPlan}=input;
 const market=typeof input.market==="string"?input.market.trim():"";
 const locale=typeof input.locale==="string"?input.locale.trim():"";
 if(!campaign?.id||distributionPlan?.campaignId!==campaign.id||!distributionPlan.id||!/^([a-f0-9]{64})$/i.test(distributionPlan.blueprintDigest||""))throw new TypeError("A current campaign-linked distribution plan is required.");
 if(!market||market.length>100||/[<>\u0000-\u001f]/.test(market))throw new TypeError("Provide a valid target market.");
 if(!/^[a-z]{2,3}(?:-[A-Z][a-z]{3})?(?:-[A-Z]{2}|-[0-9]{3})?$/.test(locale))throw new TypeError("Provide a valid locale such as en-UG, en-GB or sw-UG.");
 if(distributionPlan.status!=="draft_for_human_review"||!Array.isArray(distributionPlan.items)||distributionPlan.items.length<1||distributionPlan.items.length>6)throw new TypeError("The distribution plan must contain one to six reviewable deliverables.");
 const deliverables=distributionPlan.items.map(item=>{
  const profile=profiles[item.format];if(!profile||!item.channel||!Array.isArray(item.adaptationChecks))throw new TypeError("The distribution plan contains an unsupported export profile.");
  return {channel:item.channel,format:item.format,resolution:profile.resolution,container:"MP4" as const,videoCodec:"H.264" as const,frameRate:30 as const,audio:"AAC 48 kHz" as const,captionFiles:["SRT","VTT"] as ["SRT","VTT"],openingDirection:item.openingDirection,captionDirection:item.captionDirection,cta:item.cta,adaptationChecks:item.adaptationChecks};
 });
 const packageBody={schemaVersion:1 as const,id:input.id,campaignId:campaign.id,distributionPlanId:distributionPlan.id,blueprintId:distributionPlan.blueprintId,blueprintDigest:distributionPlan.blueprintDigest,market,locale,createdAt:input.createdAt,status:"pending_human_signoff" as const,deliverables,review:{status:"pending_human_signoff" as const,requiredChecks,signoffs:[] as Array<{reviewerId:string;decision:"approved_for_delivery";note:string;createdAt:string}>},mediaGenerated:false as const,providerCalls:0 as const,creditsReserved:0 as const,creditsDeducted:0 as const,published:false as const};
 const manifest={schemaVersion:packageBody.schemaVersion,id:packageBody.id,campaignId:packageBody.campaignId,distributionPlanId:packageBody.distributionPlanId,blueprintId:packageBody.blueprintId,blueprintDigest:packageBody.blueprintDigest,market:packageBody.market,locale:packageBody.locale,createdAt:packageBody.createdAt,deliverables:packageBody.deliverables};
 return {...packageBody,manifestDigest:digest(manifest)};
}
