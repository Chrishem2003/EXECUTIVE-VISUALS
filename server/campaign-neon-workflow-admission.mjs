import { createHash } from "node:crypto";

const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const HASH=/^[a-f0-9]{64}$/i;
const object=value=>value!==null&&typeof value==="object"&&!Array.isArray(value);
const fail=(message,code="CAMPAIGN_WORKFLOW_ADMISSION_INVALID")=>Object.assign(new Error(message),{code});
const stableJson=value=>Array.isArray(value)?"["+value.map(stableJson).join(",")+"]":object(value)?"{"+Object.keys(value).sort().map(key=>JSON.stringify(key)+":"+stableJson(value[key])).join(",")+"}":JSON.stringify(value);
const digest=value=>createHash("sha256").update(stableJson(value)).digest("hex");
const text=value=>typeof value==="string"?value.trim().slice(0,2000):"";
const first=(...values)=>values.map(text).find(Boolean)||"";
const firstAxis=value=>Array.isArray(value)?first(value[0]):"";
const firstNumber=value=>Array.isArray(value)?value.find(item=>typeof item==="number"&&Number.isFinite(item)):undefined;

function buildCampaignPrompt({campaign,variant,productionSnapshot}){
 const spec=object(variant.spec)?variant.spec:{};
 const brand=object(productionSnapshot.creativeDNA?.profile)?productionSnapshot.creativeDNA.profile:{};
 const voice=object(brand.voice)?Object.entries(brand.voice).map(([key,value])=>{const normalized=text(value);return normalized?key+": "+normalized:"";}).filter(Boolean).join("; "):text(brand.voice);
 const colors=Array.isArray(brand.colors)?brand.colors.slice(0,8).map(item=>first(item?.name,item?.hex)).filter(Boolean).join(", "):"";
 const sections=[
  "Create a polished, commercially usable short-form video advertisement.",
  "Campaign: "+first(campaign.title),
  "Objective: "+first(campaign.objective),
  "Audience: "+first(campaign.audience),
  "Product or service: "+first(campaign.productOrService),
  "Offer: "+first(campaign.offer),
  "Primary call to action: "+first(campaign.primaryCta),
  "Creative hook: "+firstAxis(spec.hooks),
  "Offer angle: "+firstAxis(spec.offers),
  "Call to action variation: "+firstAxis(spec.ctas),
  "Target locale: "+firstAxis(spec.locales),
  "Brand voice: "+voice,
  "Brand colors: "+colors,
  "Respect the pinned brand identity, approved variant, rights-cleared source assets and all campaign assurance constraints."
 ].filter(line=>!line.includes(": ")||line.split(": ").slice(1).join(": ").trim());
 const prompt=sections.join("\n");
 if(!prompt||prompt.length>12000)throw fail("The campaign brief cannot be compiled into a bounded video prompt.","CAMPAIGN_WORKFLOW_PROMPT_INVALID");
 return prompt;
}

/**
 * Compiles a quote-bound campaign production snapshot into the existing
 * single-node video workflow contract. The campaign quote ID is the durable
 * run ID, so concurrent acceptance attempts for one quote cannot reserve
 * customer credits twice under different HTTP idempotency keys.
 */
export function compileCampaignProductionWorkflow({projectId,ownerId,campaign,variant,quote,quoteHash,productionSnapshot,productionSnapshotHash}={}){
 if(!UUID.test(String(projectId||""))||!UUID.test(String(ownerId||""))||
    !UUID.test(String(campaign?.id||""))||!UUID.test(String(variant?.id||""))||
    !UUID.test(String(quote?.id||""))||!HASH.test(String(quoteHash||""))||
    !HASH.test(String(productionSnapshotHash||""))||!object(productionSnapshot)){
  throw fail("Campaign, project, owner and quote identities must be canonical and the quote hashes must be valid.");
 }
 if(digest(productionSnapshot)!==productionSnapshotHash.toLowerCase()||
    quote.productionSnapshotHash!==productionSnapshotHash||
    quote.productionSnapshotHash!==productionSnapshotHash.toLowerCase()||
    productionSnapshot.schemaVersion!==1||
    productionSnapshot.scope?.projectId!==projectId||
    productionSnapshot.scope?.campaignId!==campaign.id||
    productionSnapshot.scope?.variantId!==variant.id||
    productionSnapshot.scope?.brandVersion!==quote.brandVersion||
    productionSnapshot.scope?.brandDigest!==quote.brandDigest||
    productionSnapshot.variant?.id!==variant.id){
  throw fail("The immutable production snapshot does not match the accepted campaign quote and its scope.","CAMPAIGN_PRODUCTION_SNAPSHOT_INVALID");
 }
 const campaignFields=["title","objective","audience","productOrService","offer","primaryCta"];
 if(campaignFields.some(key=>(campaign[key]??"")!==(productionSnapshot.campaign?.[key]??""))){
  throw fail("The live campaign brief differs from the customer-quoted production snapshot.","CAMPAIGN_WORKFLOW_CAMPAIGN_SNAPSHOT_MISMATCH");
 }
 if(variant.status!=="approved_for_production"||productionSnapshot.variant?.status!=="approved_for_production"||
    stableJson(object(variant.spec)?variant.spec:{})!==stableJson(object(productionSnapshot.variant?.spec)?productionSnapshot.variant.spec:{})){
  throw fail("The live campaign variant is no longer the exact approved variant in the customer quote.","CAMPAIGN_WORKFLOW_VARIANT_SNAPSHOT_MISMATCH");
 }
 const selected=productionSnapshot.routing?.selected;
 if(!object(selected)||selected.quoteId!==quote.providerQuoteId||
    selected.providerId!==quote.provider||selected.modelId!==quote.model||
    !/^[a-z0-9][a-z0-9._-]{0,99}$/i.test(String(selected.providerId||""))||
    typeof selected.modelId!=="string"||!selected.modelId.trim()||selected.modelId.length>160){
  throw fail("The campaign's selected provider and model do not match the immutable commercial quote.","CAMPAIGN_WORKFLOW_ROUTE_MISMATCH");
 }
 if(!Number.isFinite(Date.parse(quote.createdAt))){
  throw fail("The campaign quote creation time is invalid.","CAMPAIGN_WORKFLOW_QUOTE_TIME_INVALID");
 }
 if(!Number.isSafeInteger(quote.customerCredits)||quote.customerCredits<1||quote.customerCredits>100000000){
  throw fail("The campaign quote does not contain a valid server-calculated retail credit amount.","CAMPAIGN_WORKFLOW_CREDIT_AMOUNT_INVALID");
 }
 const requirements=object(productionSnapshot.routing?.requirements)?productionSnapshot.routing.requirements:{};
 const spec=object(variant.spec)?variant.spec:{};
 const sourceAssetIds=Array.isArray(spec.sourceAssetIds)?spec.sourceAssetIds.filter(value=>typeof value==="string"&&value.trim()):[];
 if(sourceAssetIds.length)throw fail("Campaign source assets require typed private-asset role resolution before this workflow can be admitted.","CAMPAIGN_WORKFLOW_ASSET_ROLE_RESOLUTION_REQUIRED");
 const durationSeconds=Number(requirements.durationSeconds??firstNumber(spec.durationsSec)??5);
 if(!Number.isFinite(durationSeconds)||durationSeconds<=0||durationSeconds>180){
  throw fail("The approved campaign duration is outside the supported workflow range.","CAMPAIGN_WORKFLOW_REQUIREMENTS_INVALID");
 }
 const aspectRatio=first(requirements.aspectRatio,firstAxis(spec.aspectRatios),"16:9");
 if(!["9:16","1:1","16:9"].includes(aspectRatio)){
  throw fail("The approved campaign aspect ratio is not supported by campaign production.","CAMPAIGN_WORKFLOW_REQUIREMENTS_INVALID");
 }
 const resolution=first(requirements.resolution,"provider_default");
 if(!["provider_default","360p","480p","540p","720p","1080p","4k"].includes(resolution)){
  throw fail("The approved campaign resolution is not supported by the workflow contract.","CAMPAIGN_WORKFLOW_REQUIREMENTS_INVALID");
 }
 const prompt=buildCampaignPrompt({campaign,variant,productionSnapshot});
 const node={
  id:"campaign-video",
  kind:"video.generate",
  config:{
   provider:selected.providerId,
   model:selected.modelId,
   prompt,
   durationSeconds,
   aspectRatio,
   resolution,
   ...(typeof requirements.audio==="boolean"?{audio:requirements.audio}:{}),
   ...(typeof requirements.seed==="boolean"?{seed:requirements.seed}:{})
  },
  inputs:[],
  outputs:[{id:"video",type:"asset"}]
 };
 const snapshot={
  nodes:[node],
  edges:[],
  runPlan:{target:{kind:"all"},includedNodeIds:[node.id],executionOrder:[node.id],runNodeIds:[node.id],reusedNodeIds:[]},
  campaignOrder:{
   quoteId:quote.id,quoteHash:quoteHash.toLowerCase(),
   productionSnapshotHash:productionSnapshotHash.toLowerCase(),
   providerQuoteId:quote.providerQuoteId,customerCredits:quote.customerCredits
  }
 };
 const snapshotHash=digest(snapshot);
 return Object.freeze({
  runId:quote.id,
  workflowId:campaign.id,
  projectId,
  revision:1,
  snapshot,
  snapshotHash,
  nodes:Object.freeze([{nodeId:node.id,status:"pending",attempt:0,input:{},output:null}]),
  creditReservation:Object.freeze({kind:"campaign_customer_price",credits:quote.customerCredits,quotedAt:new Date(quote.createdAt).toISOString()})
 });
}

export function createCampaignNeonWorkflowAdmission({getExecutionApplication}={}){
 if(typeof getExecutionApplication!=="function")throw new TypeError("Campaign workflow admission requires a lazy Neon execution-application resolver.");
 return async function admitCampaignQuote({ownerId,projectId,campaign,variant,quote,quoteHash,productionSnapshot,productionSnapshotHash}={}){
  const executionApplication=getExecutionApplication();
  if(!executionApplication||typeof executionApplication.create!=="function"){
   throw fail("The durable Neon workflow execution application is unavailable.","CAMPAIGN_WORKFLOW_ADMISSION_NOT_READY");
  }
  const compiled=compileCampaignProductionWorkflow({ownerId,projectId,campaign,variant,quote,quoteHash,productionSnapshot,productionSnapshotHash});
  const result=await executionApplication.create({
   runId:compiled.runId,workflowId:compiled.workflowId,actorId:ownerId,projectId:compiled.projectId,
   revision:compiled.revision,snapshotHash:compiled.snapshotHash,snapshot:compiled.snapshot,
   nodes:compiled.nodes,creditReservation:compiled.creditReservation
  });
  if(!object(result)||!Number.isInteger(result.status)||result.status<200||result.status>=300||!object(result.body)){
   const code=first(result?.body?.error?.code)||"CAMPAIGN_WORKFLOW_ADMISSION_FAILED";
   throw fail("Durable campaign workflow and financial admission could not be confirmed.",code);
  }
  const receipt=result.body;
  if(receipt.runId!==compiled.runId||!UUID.test(String(receipt.jobId||""))||
     !UUID.test(String(receipt.creditReservationId||""))||
     receipt.creditReservationKind!=="campaign_customer_price"||
     receipt.reservedCredits!==quote.customerCredits||
     !Number.isSafeInteger(receipt.availableCredits)||receipt.availableCredits<0||
     !Number.isSafeInteger(receipt.providerReservationCount)||receipt.providerReservationCount<1||
     !HASH.test(String(receipt.quoteHash||""))){
   throw fail("Neon returned an incomplete or mismatched durable campaign admission receipt.","CAMPAIGN_WORKFLOW_ADMISSION_RECEIPT_INVALID");
  }
  return {
   accepted:true,quoteHash:quoteHash.toLowerCase(),workflowRunId:receipt.runId,jobId:receipt.jobId,
   creditReservationId:receipt.creditReservationId,creditReservationKind:receipt.creditReservationKind,
   reservedCredits:receipt.reservedCredits,availableCredits:receipt.availableCredits,
   providerReservationCount:receipt.providerReservationCount,workflowQuoteHash:receipt.quoteHash
  };
 };
}
