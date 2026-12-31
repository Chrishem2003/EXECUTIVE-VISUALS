import { compileCreativeIntent, compileCreativeStoryboard } from "./creative-intent.ts";

const record=(value:unknown):value is Record<string,unknown>=>Boolean(value&&typeof value==="object"&&!Array.isArray(value));
const clean=(value:unknown,max=500)=>typeof value==="string"?Array.from(value).filter(ch=>{const code=ch.charCodeAt(0);return code>=32&&code!==127;}).join("").trim().slice(0,max):"";
const list=(value:unknown,max=12,itemMax=180):string[]=>Array.isArray(value)?value.slice(0,max).map(item=>clean(item,itemMax)).filter(Boolean):[];

/**
 * Connects an approved campaign brief and its pinned brand profile to the
 * existing Creative Director storyboard compiler. This is a planning artifact:
 * it never invokes a provider, creates a generation job, reserves credits or publishes.
 */
export function compileCampaignProductionBlueprint({
 campaign,brandProfile,generatedAt=new Date().toISOString(),blueprintId
}:{campaign:Record<string,unknown>;brandProfile:Record<string,unknown>;generatedAt?:string;blueprintId:string}){
 if(!record(campaign)||!clean(campaign.id,256)||!clean(campaign.title,160))throw new TypeError("A persisted campaign is required.");
 if(!record(brandProfile)||!clean(brandProfile.brandName,160))throw new TypeError("The campaign's pinned approved brand profile is required.");
 if(!clean(blueprintId,256))throw new TypeError("A blueprint identifier is required.");
 const objective=clean(campaign.objective,40);
 const audience=clean(campaign.audience,500),product=clean(campaign.productOrService,300),offer=clean(campaign.offer,300),cta=clean(campaign.primaryCta,120);
 const voice=record(brandProfile.voice)?clean(brandProfile.voice.tone,160):"";
 const colors=list(Array.isArray(brandProfile.colors)?brandProfile.colors.map(item=>record(item)?[clean(item.name,60),clean(item.hex,10)].filter(Boolean).join(" "):"") : [],8,80);
 const messaging=list(brandProfile.messaging,8,180);
 const restrictions=list(brandProfile.restrictions,12,180);
 const visualSignature=colors.length?"Approved brand palette: "+colors.join(", "):"Follow the pinned brand profile; confirm visual palette before generation.";
 const soundSignature=clean(brandProfile.soundSignature,240)||"Use a restrained, intelligible sound identity; confirm licensed audio before production.";
 const creativePromise=product||clean(campaign.title,160);
 const strategy=record(campaign.creativeStrategy)?campaign.creativeStrategy:{};
 const direction=Array.isArray(strategy.creativeDirection)?strategy.creativeDirection.filter(value=>typeof value==="string").slice(0,4).join(" "):"";
 const intent=compileCreativeIntent({
  title:clean(campaign.title,160),
  brief:[creativePromise,offer,direction].filter(Boolean).join(". ")||clean(campaign.title,160),
  audience:audience||"Audience definition required before production",
  channel:"Primary channel to be confirmed during campaign review",
  style:voice||"Pinned brand style; human confirmation required",
  duration:"30 seconds",
  desiredFeeling:"Confidence",
  differentiator:creativePromise,
  proof:"",
  callToAction:cta,
  visualSignature,
  soundSignature,
  constraints:["Pinned Creative DNA v"+String(campaign.brandVersion||"unknown"),...restrictions].join("; ")
 });
 const storyboard=compileCreativeStoryboard(intent,30,6);
 const continuity={
  brandVersion:Number.isSafeInteger(campaign.brandVersion)?campaign.brandVersion:null,
  brandName:clean(brandProfile.brandName,160),
  brandVoice:voice||null,
  approvedPalette:colors,
  messagingPillars:messaging,
  restrictions,
  lockAcrossScenes:["Product identity, proportions and packaging","Character identity, wardrobe and likeness permissions","Location geography, screen direction and time of day","Lighting direction, palette and exposure continuity","Typography, logo placement and approved claims"],
  sourceBrandDigest:clean(campaign.brandDigest,64)||null
 };
 const scenes=storyboard.scenes.map(scene=>({
  ...scene,
  continuityIn:scene.sequence===1?"Establish the approved product, subject and location identity.":"Match the previous scene's approved subject, wardrobe, props, location and screen direction.",
  continuityOut:scene.sequence===storyboard.sceneCount?"Resolve into the approved campaign CTA without introducing a new claim.":"Hand off a clear visual or sound bridge into the next scene.",
  reviewChecks:["Scene advances its named story beat","Camera movement is motivated and executable","No unsupported product claim or fabricated proof","Brand and subject continuity preserved","Rights and likeness requirements are satisfied"]
 }));
 const shots=scenes.flatMap(scene=>scene.shots.map(shot=>({
  ...shot,sceneId:scene.id,sceneTitle:scene.title,
  continuityLock:continuity.lockAcrossScenes,
  qualityChecks:["Prompt matches the approved brief","No unintended text, watermark or identity drift","Framing and movement are compatible with adjacent shots","Sound direction remains intelligible and rights-cleared"]
 })));
 const missing=[...new Set([...intent.missingInputs,...(!audience?["audience"]:[]),...(!product?["product_or_service"]:[]),...(!offer?["offer"]:[]),...(!cta?["primary_call_to_action"]:[])])];
 return Object.freeze({
  schemaVersion:1,id:blueprintId,status:"draft_for_human_review",
  source:{campaignId:clean(campaign.id,256),campaignTitle:clean(campaign.title,160),objective,brandVersion:continuity.brandVersion,brandDigest:continuity.sourceBrandDigest,generatedAt},
  creativeIntent:intent,continuity,storyboard:{...storyboard,scenes,shots,shotCount:shots.length},
  productionReadiness:{status:missing.length?"needs_brief_detail":"ready_for_human_review",missingInputs:missing,
   sceneCount:scenes.length,shotCount:shots.length,targetDurationSeconds:storyboard.durationSeconds,
   requiresHumanApproval:true,requiresRightsReview:true,requiresFreshProviderQuote:true,
   generationAuthorized:false,providerSubmitted:false,creditsReserved:0,creditsDeducted:0,published:false},
  qualityPlan:{perShot:shots.map(shot=>({shotId:shot.id,checks:shot.qualityChecks})),perScene:scenes.map(scene=>({sceneId:scene.id,checks:scene.reviewChecks})),
   finalChecks:["Verify factual claims against supplied evidence","Review brand and rights approvals","Confirm platform format and disclosure requirements","Approve exact storyboard and shot prompts","Obtain fresh cost quote and explicit customer approval"]},
  safeguards:["Deterministic planning only; no model inference or provider request.","No media generation, queue insertion, credit reservation or deduction.","No publication, ad-account action, budget change or paid spend.","A missing proof source is never fabricated; evidence-led scenes remain review-gated."]
 });
}
