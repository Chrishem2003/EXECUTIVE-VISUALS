export const CAMPAIGN_VARIANT_CHANNELS = Object.freeze({
  instagram_reels: { id: "instagram_reels", label: "Instagram Reels", formatId: "vertical_9_16", placement: "Reels", objectiveHint: "Discovery and engagement" },
  tiktok: { id: "tiktok", label: "TikTok", formatId: "vertical_9_16", placement: "In-feed video", objectiveHint: "Discovery and consideration" },
  youtube_shorts: { id: "youtube_shorts", label: "YouTube Shorts", formatId: "vertical_9_16", placement: "Shorts", objectiveHint: "Reach and recall" },
  instagram_feed: { id: "instagram_feed", label: "Instagram Feed", formatId: "portrait_4_5", placement: "Feed", objectiveHint: "Consideration and action" },
  youtube_landscape: { id: "youtube_landscape", label: "YouTube", formatId: "landscape_16_9", placement: "In-stream / landscape", objectiveHint: "Demonstration and conversion" }
} as const);
export type CampaignVariantChannelId = keyof typeof CAMPAIGN_VARIANT_CHANNELS;
export interface CampaignVariantBrief {
  campaignName: string;
  product: string;
  audience: string;
  objective: "awareness" | "consideration" | "conversion" | "retention";
  keyBenefit: string;
  offer: string;
  callToAction: string;
  approvedClaim: string;
  evidenceNote: string;
  channels: CampaignVariantChannelId[];
}
export interface CampaignVariantDraft {
  id: string;
  channelId: CampaignVariantChannelId;
  channelLabel: string;
  formatId: string;
  placement: string;
  objective: string;
  hook: string;
  primaryCopy: string;
  callToAction: string;
  requiredDisclosures: string[];
  prohibitedClaimsToCheck: string[];
  evidenceNote: string;
  status: "draft";
  humanReviewRequired: true;
}
export interface CampaignVariantPlan {
  schemaVersion: 1;
  campaignName: string;
  brief: CampaignVariantBrief;
  createdAt: string;
  status: "needs_human_review";
  variants: CampaignVariantDraft[];
}
type CampaignMetadata = Record<string, unknown>;
const clean = (value: unknown, max: number) => typeof value === "string" ? value.replace(/[\u0000-\u001f\u007f]/g, " ").trim().replace(/\s+/g, " ").slice(0, max) : "";
const isRecord = (value: unknown): value is CampaignMetadata => Boolean(value) && typeof value === "object" && !Array.isArray(value);
function validateBrief(input: CampaignVariantBrief, createdAt: string): CampaignVariantBrief {
  if (!isRecord(input)) throw new Error("A campaign brief is required.");
  const campaignName=clean(input.campaignName,120), product=clean(input.product,180), audience=clean(input.audience,240), keyBenefit=clean(input.keyBenefit,320), offer=clean(input.offer,240), callToAction=clean(input.callToAction,120), approvedClaim=clean(input.approvedClaim,320), evidenceNote=clean(input.evidenceNote,1000);
  if (!campaignName || !product || !audience || !keyBenefit || !callToAction) throw new Error("Campaign name, product, audience, key benefit and call to action are required.");
  if (!["awareness","consideration","conversion","retention"].includes(input.objective)) throw new Error("Select a supported campaign objective.");
  if (!Array.isArray(input.channels) || input.channels.length < 1 || input.channels.length > 5) throw new Error("Select between one and five campaign channels.");
  if (new Set(input.channels).size !== input.channels.length || input.channels.some(id => !Object.hasOwn(CAMPAIGN_VARIANT_CHANNELS, id))) throw new Error("Campaign channels must be supported and unique.");
  if (!Number.isFinite(Date.parse(createdAt))) throw new Error("Campaign plan date must be valid.");
  if (approvedClaim && !evidenceNote) throw new Error("An advertising claim requires a supporting evidence note.");
  return {campaignName,product,audience,objective:input.objective,keyBenefit,offer,callToAction,approvedClaim,evidenceNote,channels:[...input.channels]};
}
export function compileCampaignVariantPlan(input: CampaignVariantBrief, options: {createdAt?:string; idFactory?:(channelId:CampaignVariantChannelId,index:number)=>string; requiredDisclosures?:string[]; prohibitedClaims?:string[]} = {}): CampaignVariantPlan {
  const createdAt=options.createdAt??new Date().toISOString();
  const brief=validateBrief(input,createdAt);
  const idFactory=options.idFactory??((channelId,index)=>"campaign-"+channelId+"-"+index);
  const variantsIds=new Set<string>();
  const hooks:Record<CampaignVariantBrief["objective"],string>={awareness:"Meet {product}.",consideration:"Looking for a better way to {benefit}?",conversion:"Ready to {benefit}?",retention:"Keep getting more from {product}."};
  const requiredDisclosures=(options.requiredDisclosures??[]).map(item=>clean(item,320)).filter(Boolean).slice(0,20);
  const prohibitedClaimsToCheck=(options.prohibitedClaims??[]).map(item=>clean(item,320)).filter(Boolean).slice(0,30);
  const variants=brief.channels.map((channelId,index)=>{
    const channel=CAMPAIGN_VARIANT_CHANNELS[channelId],id=idFactory(channelId,index);
    if(typeof id!=="string"||!id.trim()||id.length>160||variantsIds.has(id)) throw new Error("Campaign variant IDs must be unique, non-empty and bounded.");
    variantsIds.add(id);
    const hook=hooks[brief.objective].replace("{product}",brief.product).replace("{benefit}",brief.keyBenefit);
    const primaryCopy=[brief.product+" for "+brief.audience+".",brief.keyBenefit+".",brief.approvedClaim?brief.approvedClaim+".":"",brief.offer?brief.offer+".":""].filter(Boolean).join(" ");
    return {id,channelId,channelLabel:channel.label,formatId:channel.formatId,placement:channel.placement,objective:channel.objectiveHint,hook,primaryCopy,callToAction:brief.callToAction,requiredDisclosures:[...requiredDisclosures],prohibitedClaimsToCheck:[...prohibitedClaimsToCheck],evidenceNote:brief.evidenceNote,status:"draft" as const,humanReviewRequired:true as const};
  });
  return {schemaVersion:1,campaignName:brief.campaignName,brief,createdAt:new Date(createdAt).toISOString(),status:"needs_human_review",variants};
}
export function saveCampaignVariantPlan(metadata: CampaignMetadata, plan: CampaignVariantPlan): CampaignMetadata {
  if(!isRecord(metadata)) throw new Error("Timeline metadata must be an object.");
  const normalized=compileCampaignVariantPlan(plan.brief,{createdAt:plan.createdAt,idFactory:(channel,index)=>plan.variants[index]?.id||"campaign-"+channel+"-"+index,requiredDisclosures:plan.variants[0]?.requiredDisclosures||[],prohibitedClaims:plan.variants[0]?.prohibitedClaimsToCheck||[]});
  return {...metadata,campaignVariantPlan:normalized,campaignVariantReview:{status:"needs_review",reviewedAt:null,reviewedBy:null}};
}
export function readCampaignVariantPlan(metadata: unknown): CampaignVariantPlan|null {
  if(!isRecord(metadata)||!isRecord(metadata.campaignVariantPlan)) return null;
  try {
    const plan=metadata.campaignVariantPlan as unknown as CampaignVariantPlan;
    return compileCampaignVariantPlan(plan.brief,{createdAt:plan.createdAt,idFactory:(channel,index)=>plan.variants?.[index]?.id||"campaign-"+channel+"-"+index,requiredDisclosures:plan.variants?.[0]?.requiredDisclosures||[],prohibitedClaims:plan.variants?.[0]?.prohibitedClaimsToCheck||[]});
  } catch { return null; }
}

export function markCampaignVariantPlanReviewed(metadata: CampaignMetadata, reviewedAt = new Date().toISOString()): CampaignMetadata {
  if (!isRecord(metadata) || !readCampaignVariantPlan(metadata)) throw new Error("Create a valid campaign variant plan before recording its review.");
  if (!Number.isFinite(Date.parse(reviewedAt))) throw new Error("Campaign review time must be a valid timestamp.");
  return { ...metadata, campaignVariantReview: { status: "reviewed", reviewedAt: new Date(reviewedAt).toISOString() } };
}
