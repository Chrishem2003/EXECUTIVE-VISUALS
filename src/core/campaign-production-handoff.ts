import { CAMPAIGN_FORMATS, compileCampaignFormatVariants, type CampaignFormatId } from "./campaign-format-compiler.ts";
import type { EditorialTimeline } from "./timeline.ts";
import { readCampaignVariantPlan } from "./campaign-variant-planner.ts";
type Metadata=Record<string,unknown>;
export interface CampaignProductionManifestVariant {
 timelineId:string; formatId:CampaignFormatId; label:string; width:number; height:number;
 channels:string[]; status:"pending"|"created"; createdAt:string|null;
}
export interface CampaignProductionManifest {
 schemaVersion:1; sourceTimelineId:string; sourceRevision:number; sourceFingerprint:string; campaignName:string;
 createdAt:string; status:"creating"|"partial"|"complete"; totalTimelines:number;
 totalChannels:number; variants:CampaignProductionManifestVariant[];
}
export interface CampaignProductionHandoffVariant {
 timeline:EditorialTimeline; formatId:CampaignFormatId; label:string;
 channels:Array<{channelId:string;channelLabel:string;placement:string;objective:string;hook:string;primaryCopy:string;callToAction:string;requiredDisclosures:string[];prohibitedClaimsToCheck:string[];evidenceNote:string}>;
}
const isRecord=(v:unknown):v is Metadata=>Boolean(v)&&typeof v==="object"&&!Array.isArray(v);
function sourceFingerprint(timeline:EditorialTimeline,metadataInput?:unknown):string {
 const metadata={...(isRecord(metadataInput)?metadataInput:timeline.metadata??{})};
 delete metadata.campaignProductionSet;
 const snapshot={...timeline,revision:undefined,updatedAt:undefined,metadata};
 const value=JSON.stringify(snapshot);
 let hash=14695981039346656037n;
 for(let index=0;index<value.length;index++){hash^=BigInt(value.charCodeAt(index));hash=BigInt.asUintN(64,hash*1099511628211n);}
 return hash.toString(16).padStart(16,"0");
}
export function readCampaignProductionSet(metadata:unknown):CampaignProductionManifest|null {
 if(!isRecord(metadata)||!isRecord(metadata.campaignProductionSet))return null;
 const raw=metadata.campaignProductionSet;
 if(raw.schemaVersion!==1||typeof raw.sourceTimelineId!=="string"||!Number.isSafeInteger(raw.sourceRevision)||typeof raw.sourceFingerprint!=="string"||typeof raw.campaignName!=="string"||!Number.isFinite(Date.parse(String(raw.createdAt)))||!["creating","partial","complete"].includes(String(raw.status))||!Array.isArray(raw.variants)||raw.variants.length<1||raw.variants.length>4)return null;
 const variants=raw.variants as unknown[];
 if(variants.some(item=>!isRecord(item)||typeof item.timelineId!=="string"||!item.timelineId||!Object.hasOwn(CAMPAIGN_FORMATS,String(item.formatId))||typeof item.label!=="string"||!Array.isArray(item.channels)||item.channels.length<1||!["pending","created"].includes(String(item.status))||(item.createdAt!==null&&!Number.isFinite(Date.parse(String(item.createdAt))))))return null;
 return raw as unknown as CampaignProductionManifest;
}
export function compileCampaignProductionSet(sourceTimeline:EditorialTimeline,metadata:Metadata,options:{createdAt?:string;idFactory?:(formatId:CampaignFormatId,index:number)=>string}={}):{metadata:Metadata;manifest:CampaignProductionManifest;variants:CampaignProductionHandoffVariant[]} {
 if(!sourceTimeline||typeof sourceTimeline!=="object"||!isRecord(metadata))throw new Error("A source timeline and its metadata are required.");
 const plan=readCampaignVariantPlan(metadata);
 if(!plan)throw new Error("Create a campaign variant plan before preparing production timelines.");
 if(!isRecord(metadata.campaignVariantReview)||metadata.campaignVariantReview.status!=="reviewed")throw new Error("Record human review of campaign copy, evidence and disclosures before creating production timelines.");
 const createdAt=options.createdAt??new Date().toISOString();
 if(!Number.isFinite(Date.parse(createdAt)))throw new Error("Campaign production handoff time must be valid.");
 const existing=readCampaignProductionSet(metadata);
 if(metadata.campaignProductionSet!==undefined&&!existing)throw new Error("The saved campaign production manifest is invalid; reconcile it before creating more timelines.");
 let manifest:CampaignProductionManifest;
 if(existing){
  if(existing.sourceTimelineId!==sourceTimeline.id||existing.sourceFingerprint!==sourceFingerprint(sourceTimeline,metadata))throw new Error("The source timeline changed after the production handoff was prepared. Review the updated source and prepare a new production set.");
  if(existing.status==="complete")throw new Error("This campaign production set has already been created.");
  manifest=existing;
 }else{
  const grouped=new Map<CampaignFormatId,typeof plan.variants>();
  for(const variant of plan.variants){
   const formatId=variant.formatId as CampaignFormatId;
   if(!Object.hasOwn(CAMPAIGN_FORMATS,formatId))throw new Error("Campaign channel references an unsupported production format.");
   const current=grouped.get(formatId)||[];
   grouped.set(formatId,[...current,variant]);
  }
  const idFactory=options.idFactory??((_formatId,_index)=>{if(typeof globalThis.crypto?.randomUUID!=="function")throw new Error("A secure UUID generator is required for production timelines.");return globalThis.crypto.randomUUID();});
  const ids=new Set<string>();
  const variants=[...grouped.entries()].map(([formatId,channels],index)=>{
   const format=CAMPAIGN_FORMATS[formatId],timelineId=idFactory(formatId,index);
   if(typeof timelineId!=="string"||!timelineId.trim()||timelineId===sourceTimeline.id||ids.has(timelineId))throw new Error("Campaign production timelines require unique secure IDs.");
   ids.add(timelineId);
   return {timelineId,formatId,label:format.label,width:format.width,height:format.height,channels:channels.map(item=>item.channelId),status:"pending" as const,createdAt:null};
  });
  manifest={schemaVersion:1,sourceTimelineId:sourceTimeline.id,sourceRevision:sourceTimeline.revision,sourceFingerprint:sourceFingerprint(sourceTimeline,metadata),campaignName:plan.campaignName,createdAt:new Date(createdAt).toISOString(),status:"creating",totalTimelines:variants.length,totalChannels:plan.variants.length,variants};
 }
 const variants:CampaignProductionHandoffVariant[]=manifest.variants.filter(item=>item.status==="pending").map(item=>{
  const channels=plan.variants.filter(variant=>variant.formatId===item.formatId).map(variant=>({channelId:variant.channelId,channelLabel:variant.channelLabel,placement:variant.placement,objective:variant.objective,hook:variant.hook,primaryCopy:variant.primaryCopy,callToAction:variant.callToAction,requiredDisclosures:[...variant.requiredDisclosures],prohibitedClaimsToCheck:[...variant.prohibitedClaimsToCheck],evidenceNote:variant.evidenceNote}));
  const compiled=compileCampaignFormatVariants({sourceTimeline,formats:[item.formatId],createdAt,idFactory:()=>item.timelineId});
  const timeline=compiled.variants[0].timeline;
  timeline.name=(manifest.campaignName+" — "+item.label+" production").slice(0,160);
  timeline.metadata={...(timeline.metadata??{}),campaignChannelProduction:{schemaVersion:1,campaignName:manifest.campaignName,sourceTimelineId:sourceTimeline.id,sourceRevision:sourceTimeline.revision,formatId:item.formatId,channels,review:{required:true,status:"pending"},export:{renderReady:false,status:"not_started"}}};
  return {timeline,formatId:item.formatId,label:item.label,channels};
 });
 const nextManifest={...manifest,status:manifest.variants.every(item=>item.status==="created")?"complete" as const:manifest.status,variants:manifest.variants.map(item=>({...item,channels:[...item.channels]}))};
 return {metadata:{...metadata,campaignProductionSet:nextManifest},manifest:nextManifest,variants};
}
export function markCampaignProductionVariantCreated(metadata:Metadata,timelineId:string,createdAt=new Date().toISOString()):Metadata {
 const manifest=readCampaignProductionSet(metadata);
 if(!manifest)throw new Error("No campaign production handoff exists.");
 if(!Number.isFinite(Date.parse(createdAt)))throw new Error("Production timeline creation time must be valid.");
 if(!manifest.variants.some(item=>item.timelineId===timelineId))throw new Error("The saved timeline does not belong to this campaign production set.");
 if(manifest.variants.find(item=>item.timelineId===timelineId)?.status==="created")throw new Error("This production timeline has already been recorded.");
 const variants=manifest.variants.map(item=>item.timelineId===timelineId?{...item,status:"created" as const,createdAt:new Date(createdAt).toISOString()}:item);
 return {...metadata,campaignProductionSet:{...manifest,variants,status:variants.every(item=>item.status==="created")?"complete" as const:"partial" as const}};
}
