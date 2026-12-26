import { resolveCampaignObjectivePlaybook, type CampaignObjective, type CampaignObjectivePlaybook } from "./campaign-objective-playbook.ts";
import { resolveCampaignCreativeRecipe, type CampaignCreativeRecipe, type CampaignCreativeRecipeId } from "./campaign-creative-recipes.ts";
export type CampaignVariantFormat = "vertical_short" | "portrait_feed" | "landscape" | "square";
export type CampaignVariantAngle = "curiosity" | "problem_solution" | "demonstration" | "objection";
export interface CampaignVariantMatrixInput {
  product: string;
  audience: string;
  promise: string;
  proof?: string;
  callToAction: string;
  tone?: string;
  formats: CampaignVariantFormat[];
  objective?: CampaignObjective;
  recipeId?: CampaignCreativeRecipeId;
}
export interface CampaignCreativeVariant {
  id: string;
  format: CampaignVariantFormat;
  formatLabel: string;
  aspectRatio: "9:16" | "4:5" | "16:9" | "1:1";
  targetDurationSeconds: number;
  productionSequence: string[];
  angle: CampaignVariantAngle;
  angleLabel: string;
  hook: string;
  narrativeBeats: string[];
  proofDirection: string;
  evidenceSupplied: boolean;
  callToAction: string;
  direction: string;
  reviewRequired: true;
}
export interface CampaignVariantMatrix {
  schemaVersion: 1;
  objective: CampaignObjective;
  strategy: CampaignObjectivePlaybook;
  recipe: CampaignCreativeRecipe;
  variants: CampaignCreativeVariant[];
  formats: CampaignVariantFormat[];
  angleCount: number;
  planningOnly: true;
  providerSubmitted: false;
  mediaRendered: false;
  publicationApproved: false;
  reviewNotes: string[];
}
const FORMAT: Record<CampaignVariantFormat, {label:string;ratio:"9:16"|"4:5"|"16:9"|"1:1";seconds:number;channel:string}> = {
  vertical_short:{label:"Vertical short-form",ratio:"9:16",seconds:20,channel:"TikTok · Reels · Shorts"},
  portrait_feed:{label:"Portrait feed",ratio:"4:5",seconds:30,channel:"Instagram · Facebook feed"},
  landscape:{label:"Landscape commercial",ratio:"16:9",seconds:30,channel:"YouTube · web · in-stream"},
  square:{label:"Square social",ratio:"1:1",seconds:20,channel:"Square social placements"}
};
const ANGLES: Array<{id:CampaignVariantAngle;label:string}> = [
  {id:"curiosity",label:"Curiosity hook"},
  {id:"problem_solution",label:"Problem → solution"},
  {id:"demonstration",label:"Show, don't tell"},
  {id:"objection",label:"Objection handler"}
];
const clean=(value:unknown,field:string,max:number)=>{
  if(value===undefined||value===null)return "";
  if(typeof value!=="string")throw new TypeError(field+" must be text.");
  const normalized=value.trim().replace(/\\s+/g," ");
  if(normalized.length>max)throw new RangeError(field+" must be "+max+" characters or fewer; content is never silently truncated.");
  return normalized;
};
const OBJECTIVES=new Set(["brand_awareness","product_launch","consideration","direct_response","retargeting"]);
const RECIPES=new Set(["hero_product_demo","problem_solution","creator_walkthrough","launch_story","objection_clarity","brand_world"]);
export function buildCampaignVariantMatrix(input:CampaignVariantMatrixInput):CampaignVariantMatrix{
  if(!input||typeof input!=="object"||Array.isArray(input))throw new TypeError("A campaign brief object is required.");
  const product=clean(input.product,"Product",160),audience=clean(input.audience,"Audience",500),promise=clean(input.promise,"Core promise",700);
  const proof=clean(input.proof,"Proof",700),cta=clean(input.callToAction,"Call to action",240),tone=clean(input.tone,"Tone",120)||"Clear, confident and audience-first";
  if(input.objective!==undefined&&!OBJECTIVES.has(input.objective))throw new RangeError("The selected campaign objective is not supported.");
  if(input.recipeId!==undefined&&!RECIPES.has(input.recipeId))throw new RangeError("The selected creative recipe is not supported.");
  const recipe=resolveCampaignCreativeRecipe(input.recipeId);
  const strategy=resolveCampaignObjectivePlaybook(input.objective || recipe.objective);
  if(!product||!audience||!promise||!cta)throw new TypeError("Product, audience, promise and call to action are required.");
  if(!Array.isArray(input.formats)||input.formats.length===0)throw new RangeError("Choose at least one delivery format.");
  if(input.formats.length>8)throw new RangeError("Choose no more than 8 format entries; supported formats are deduplicated before planning.");
  const formats=[...new Set(input.formats)];
  if(formats.some(format=>!Object.prototype.hasOwnProperty.call(FORMAT,format)))throw new RangeError("A selected delivery format is not supported.");
  const angleOrder=new Map(strategy.recommendedAngles.map((angle,index)=>[angle,index]));
  const prioritizedAngles=[...ANGLES].sort((a,b)=>(angleOrder.get(a.id)??99)-(angleOrder.get(b.id)??99));
  const variants=formats.flatMap(format=>prioritizedAngles.map(angle=>{
    const spec=FORMAT[format];
    const hook=angle.id==="curiosity"? "What if "+audience.toLowerCase()+" could "+promise.charAt(0).toLowerCase()+promise.slice(1)+"?"
      :angle.id==="problem_solution"?"Still dealing with the challenge behind "+product+"? Here's a better way."
      :angle.id==="demonstration"?"See how "+product+" helps deliver: "+promise
      :"Before you decide on "+product+", here's what to look for.";
    const proofDirection=proof?"Show or substantiate: "+proof:"Add a verifiable demonstration, source or approved customer evidence. Do not invent testimonials, statistics or performance claims.";
    const narrativeBeats=angle.id==="curiosity"
      ?["Open on a visual contradiction or intriguing outcome","Reveal the audience problem and introduce "+product,"Demonstrate the promise with the supplied proof direction","Close with one clear action: "+cta]
      :angle.id==="problem_solution"
      ?["Show the recognizable audience problem","Introduce "+product+" as the proposed solution","Demonstrate how the promise is delivered; substantiate every claim","Close with one clear action: "+cta]
      :angle.id==="demonstration"
      ?["Start with the product or outcome in frame","Show a concrete use sequence, not an unsupported claim","Use the supplied proof as an on-screen demonstration","Close with one clear action: "+cta]
      :["State the most relevant buyer hesitation without exaggeration","Answer using the supplied promise and verifiable proof","Show the product in a realistic context","Close with one clear action: "+cta];
    return {
      id:format+"-"+angle.id,format,formatLabel:spec.label,aspectRatio:spec.ratio,targetDurationSeconds:spec.seconds,
      productionSequence:[...recipe.sequence],
      angle:angle.id,angleLabel:angle.label,hook,narrativeBeats,proofDirection,evidenceSupplied:Boolean(proof),callToAction:cta,
      direction:"Tone: "+tone+". Audience: "+audience+". Keep product identity, brand rules and visual continuity consistent. Adapt framing and pacing for "+spec.channel+".",
      reviewRequired:true as const
    };
  }));
  return {
    schemaVersion:1,objective:strategy.objective,strategy,recipe,variants,formats,angleCount:ANGLES.length,planningOnly:true,providerSubmitted:false,mediaRendered:false,publicationApproved:false,
    reviewNotes:[
      "Campaign objective: "+strategy.label+". Primary readout: "+strategy.primaryKpi+". "+strategy.hypothesis,
      ...strategy.guardrails,
      ...recipe.reviewNotes,
      ...(proof?[]:["Proof is missing: every factual, comparative, performance and testimonial claim needs evidence before production or publication."]),
      "Confirm product rights, likeness and voice permissions, music licensing and required disclosures.",
      "Review each cut against current destination-platform specifications and advertising policies.",
      "This matrix is a creative planning artifact. It does not call providers, spend credits, render media or publish campaigns."
    ]
  };
}
