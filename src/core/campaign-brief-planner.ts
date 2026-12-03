import { readCampaignBrandKit, type CampaignBrandKit } from "./campaign-brand-guardrails.ts";
type Metadata = Record<string, unknown>;
export type CampaignObjective = "awareness" | "conversion" | "launch" | "retention";
export interface CampaignBriefInput {
  productName: string;
  audience: string;
  objective: CampaignObjective;
  offer: string;
  callToAction: string;
  differentiators: string[];
  tone: string;
}
export interface CampaignConcept {
  id: string;
  title: string;
  angle: string;
  hook: string;
  storyBeats: string[];
  closing: string;
  recommendedFormats: string[];
  humanReview: string[];
}
export interface CampaignBriefPlan {
  schemaVersion: 1;
  status: "planning";
  createdAt: string;
  brandName: string;
  brief: CampaignBriefInput;
  concepts: CampaignConcept[];
  evidenceReview: { approvedDifferentiators: string[]; unverifiedDifferentiators: string[]; requiredDisclosures: string[] };
  execution: { providerRequestsSubmitted: false; creditsReserved: false; variantsCreated: false; renderReady: false };
}
const clean=(value:unknown,max:number)=>typeof value==="string"?value.replace(/[\u0000-\u001f\u007f]/g," ").trim().replace(/\s+/g," ").slice(0,max):"";
const list=(value:unknown,max:number)=>Array.isArray(value)?[...new Set(value.map(item=>clean(item,240)).filter(Boolean))].slice(0,max):[];
export function normalizeCampaignBrief(input:unknown):CampaignBriefInput {
 if(!input||typeof input!=="object"||Array.isArray(input))throw new Error("Campaign brief must be an object.");
 const raw=input as Record<string,unknown>,objective=raw.objective;
 if(objective!=="awareness"&&objective!=="conversion"&&objective!=="launch"&&objective!=="retention")throw new Error("Choose a supported campaign objective.");
 const brief:CampaignBriefInput={productName:clean(raw.productName,120),audience:clean(raw.audience,240),objective,offer:clean(raw.offer,240),callToAction:clean(raw.callToAction,120),differentiators:list(raw.differentiators,5),tone:clean(raw.tone,120)};
 if(!brief.productName||!brief.audience||!brief.callToAction||brief.differentiators.length===0)throw new Error("Add a product, target audience, call to action and at least one differentiator.");
 return brief;
}
function concept(id:string,title:string,angle:string,hook:string,beats:string[],closing:string,formats:string[],review:string[]):CampaignConcept {
 return {id,title,angle,hook,storyBeats:beats,closing,recommendedFormats:formats,humanReview:review};
}
export function compileCampaignBriefPlan(input:unknown,options:{metadata?:unknown;createdAt?:string}={}):CampaignBriefPlan {
 const brief=normalizeCampaignBrief(input),createdAt=options.createdAt??new Date().toISOString();
 if(!Number.isFinite(Date.parse(createdAt)))throw new Error("Campaign plan timestamp must be valid.");
 const metadata=options.metadata&&typeof options.metadata==="object"&&!Array.isArray(options.metadata)?options.metadata as Metadata:{};
 const brand=readCampaignBrandKit(metadata),approved=(brand?.approvedClaims??[]).map(item=>item.claim.toLowerCase());
 const approvedDifferentiators=brief.differentiators.filter(item=>approved.includes(item.toLowerCase()));
 const unverifiedDifferentiators=brief.differentiators.filter(item=>!approved.includes(item.toLowerCase()));
 const review=["Verify product facts and all performance claims against source evidence.","Review final framing, music, talent permissions and platform-specific disclosures."];
 if(unverifiedDifferentiators.length)review.push("Substantiate or remove differentiators not present in the brand kit's evidence-backed approved claims.");
 const objectiveLabel=brief.objective==="awareness"?"Make the product memorable":brief.objective==="conversion"?"Show value and earn the next action":brief.objective==="launch"?"Introduce the new offer with clarity":"Give existing customers a reason to return";
 const product=brief.productName,audience=brief.audience,offer=brief.offer||"the product experience",cta=brief.callToAction;
 const concepts=[
  concept("problem-solution","The problem / the payoff","A relatable audience tension followed by a clear product reveal.","For "+audience+": what if "+product+" made the next step simpler?",["Open on a recognizable audience problem or unmet need.","Reveal "+product+" in a real-use context.","Demonstrate one differentiator with evidence visible on screen.","Close with "+(offer||"the product benefit")+" and a clear next step."],cta,["vertical_9_16","portrait_4_5"],review),
  concept("product-proof","Show, don't just tell","A tactile product demonstration that makes the value easy to understand.","See how "+product+" fits into the moment that matters.",["Establish the product and its context in a clean hero shot.","Show the product in use through two or three deliberate details.","Use on-screen labels only for verified differentiators.","End on a clean product frame and "+cta+"."],cta,["landscape_16_9","square_1_1"],review),
  concept("creator-story","A human point of view","A creator-led story built around a specific audience use case.","I was looking for a better way to approach "+audience+" — then I tried "+product+".",["Open with a natural first-person observation; cast and endorsement require approval.","Show the creator using the product, not merely holding it.","Capture an honest, demonstrable outcome without implying unsupported results.","Close with the offer and "+cta+"."],cta,["vertical_9_16","portrait_4_5"],[...review,"Confirm creator consent, paid-partnership labeling and testimonial substantiation before publication"])
 ];
 return {schemaVersion:1,status:"planning",createdAt:new Date(createdAt).toISOString(),brandName:brand?.brandName??"",brief,concepts,evidenceReview:{approvedDifferentiators,unverifiedDifferentiators,requiredDisclosures:brand?.requiredDisclosures??[]},execution:{providerRequestsSubmitted:false,creditsReserved:false,variantsCreated:false,renderReady:false}};
}
export function readCampaignBriefPlan(metadata:unknown):CampaignBriefPlan|null {
 if(!metadata||typeof metadata!=="object"||Array.isArray(metadata))return null;
 const plan=(metadata as Metadata).campaignBriefPlan;
 if(!plan||typeof plan!=="object"||Array.isArray(plan))return null;
 try {
  const raw=plan as Record<string,unknown>,brief=normalizeCampaignBrief(raw.brief);
  if(raw.schemaVersion!==1||raw.status!=="planning"||!Array.isArray(raw.concepts)||raw.concepts.length!==3||!raw.execution||typeof raw.execution!=="object")return null;
  return raw as unknown as CampaignBriefPlan;
 }catch{return null;}
}
export function saveCampaignBriefPlan(metadata:Metadata,input:unknown,createdAt?:string):Metadata {
 if(!metadata||typeof metadata!=="object"||Array.isArray(metadata))throw new Error("Timeline metadata must be an object.");
 const plan=compileCampaignBriefPlan(input,{metadata,createdAt});
 return {...metadata,campaignBriefPlan:plan};
}
