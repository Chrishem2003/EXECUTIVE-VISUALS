import {createHash} from "node:crypto";

const fail=(code,message)=>{throw Object.assign(new Error(message),{code});};
const object=value=>value!==null&&typeof value==="object"&&!Array.isArray(value);
const HASH=/^[a-f0-9]{64}$/i;
const CURRENCY=/^[A-Z]{3}$/;
const MAX_MINOR=1_000_000_000_000;
const MAX_QUANTITY=1_000_000_000_000;
const DIMENSION_RATES=Object.freeze({
 referenceVideoSeconds:"referenceVideoSecondMinor",
 inputVideoSeconds:"inputVideoSecondMinor",
 audioSeconds:"audioSecondMinor",
 audioMinutes:"audioMinuteMinor",
 characterCount:"characterBlockMinor",
 requestCount:"requestUnitMinor"
});
const BASE_RATES=Object.freeze({
 inputTokens:"inputPerMillionMinor",
 outputTokens:"outputPerMillionMinor",
 imageCount:"imageUnitMinor",
 outputVideoSeconds:"videoSecondMinor",
 renderSeconds:"renderSecondMinor"
});
const QUALITY_RATE_SUFFIXES=Object.freeze(["480p","720p","1080p","4k"]);
const QUALITY_RATE_FIELDS=Object.freeze(QUALITY_RATE_SUFFIXES.flatMap(quality=>["videoSecond"+quality+"Minor","inputVideoSecond"+quality+"Minor","referenceVideoSecond"+quality+"Minor"]));
const integer=(value,label,{min=0,max=MAX_MINOR}={})=>{
 const n=Number(value);
 if(!Number.isSafeInteger(n)||n<min||n>max)fail("WORKFLOW_RATE_CARD_VALUE_INVALID",label+" must be a safe integer in range.");
 return n;
};
const requiredText=(value,label,max=240)=>{
 if(typeof value!=="string"||!value.trim()||value.trim().length>max)fail("WORKFLOW_RATE_CARD_VALUE_INVALID",label+" is required.");
 return value.trim();
};
const timestamp=(value,label)=>{
 if(typeof value!=="string"||!Number.isFinite(Date.parse(value)))fail("WORKFLOW_RATE_CARD_DATE_INVALID",label+" must be a valid timestamp.");
 return Date.parse(value);
};
function quantityMicros(value,label,{integerOnly=false}={}){
 const text=typeof value==="number"&&Number.isFinite(value)?value.toString():String(value??"").trim();
 if(!/^(?:0|[1-9][0-9]*)(?:\.[0-9]{1,6})?$/.test(text))fail("WORKFLOW_RATE_CARD_USAGE_INVALID",label+" must be a non-negative decimal with at most six places.");
 const [whole,fraction=""]=text.split(".");
 const result=Number(whole)*1_000_000+Number((fraction+"000000").slice(0,6));
 if(!Number.isSafeInteger(result)||result>MAX_QUANTITY*1_000_000||(integerOnly&&result%1_000_000!==0))fail("WORKFLOW_RATE_CARD_USAGE_INVALID",label+" is outside the supported range.");
 return result;
}
const ceilDiv=(numerator,denominator)=>Number((BigInt(numerator)+BigInt(denominator)-1n)/BigInt(denominator));
function verifiedRateCard(card,{provider,model,currency,at,maxSourceAgeDays}){
 if(!object(card))fail("WORKFLOW_RATE_CARD_NOT_FOUND","No verified provider rate card is available for "+provider+"/"+model+".");
 const actualProvider=requiredText(card.provider,"Rate-card provider",100).toLowerCase();
 const actualModel=requiredText(card.model,"Rate-card model",160);
 const actualCurrency=requiredText(card.currency,"Rate-card currency",3).toUpperCase();
 const version=requiredText(card.rateCardVersion??card.version,"Rate-card version",80);
 const billingUnit=requiredText(card.billingUnit,"Rate-card billing unit",40);
 if(!["tokens_per_million","image","video_second","render_second","request","frame","minute","character_block","mixed"].includes(billingUnit))fail("WORKFLOW_RATE_CARD_VALUE_INVALID","Rate-card billing unit is unsupported.");
 if(actualProvider!==provider||actualModel!==model||actualCurrency!==currency)fail("WORKFLOW_RATE_CARD_SCOPE_MISMATCH","Resolved rate card does not match the exact provider, model and currency.");
 if(!CURRENCY.test(actualCurrency)||actualCurrency!=="USD")fail("WORKFLOW_RATE_CARD_CURRENCY_UNSUPPORTED","Workflow provider pricing currently requires a USD rate card.");
 const effectiveFrom=timestamp(card.effectiveFrom,"Rate-card effectiveFrom");
 const effectiveTo=card.effectiveTo===null||card.effectiveTo===undefined||card.effectiveTo===""?null:timestamp(card.effectiveTo,"Rate-card effectiveTo");
 if(effectiveFrom>at.getTime()||(effectiveTo!==null&&effectiveTo<=at.getTime()))fail("WORKFLOW_RATE_CARD_NOT_EFFECTIVE","Provider rate card is outside its effective period.");
 if(effectiveTo!==null&&effectiveTo<=effectiveFrom)fail("WORKFLOW_RATE_CARD_DATE_INVALID","Rate-card effectiveTo must follow effectiveFrom.");
 const sourceType=requiredText(card.sourceType,"Rate-card sourceType",40);
 const verificationStatus=requiredText(card.verificationStatus,"Rate-card verificationStatus",40);
 const sourceReference=requiredText(card.sourceReference,"Rate-card sourceReference",240);
 const sourceFingerprint=String(card.sourceFingerprint||"").toLowerCase();
 if(!HASH.test(sourceFingerprint))fail("WORKFLOW_RATE_CARD_EVIDENCE_INVALID","Verified rate card requires a SHA-256 source fingerprint.");
 const sourceUrl=String(card.sourceUrl||"").trim();
 if(sourceUrl.length>1000||sourceUrl&&!/^https:\/\//i.test(sourceUrl))fail("WORKFLOW_RATE_CARD_EVIDENCE_INVALID","Rate-card source URL must be HTTPS and no longer than 1,000 characters.");
 const sourceCheckedAt=timestamp(card.sourceCheckedAt,"Rate-card sourceCheckedAt");
 if(sourceCheckedAt>at.getTime())fail("WORKFLOW_RATE_CARD_EVIDENCE_INVALID","Rate-card evidence timestamp cannot be in the future.");
 if(sourceType==="provider_pricing"){
  if(verificationStatus!=="source_linked"||!/^https:\/\//i.test(sourceUrl))fail("WORKFLOW_RATE_CARD_EVIDENCE_INVALID","Public provider pricing requires a linked HTTPS source.");
  const age=at.getTime()-sourceCheckedAt;
  if(age<0||age>maxSourceAgeDays*86_400_000)fail("WORKFLOW_RATE_CARD_SOURCE_STALE","Public provider pricing evidence is older than the configured freshness window.");
 }else if(sourceType==="provider_contract"){
  if(verificationStatus!=="contract_attested")fail("WORKFLOW_RATE_CARD_EVIDENCE_INVALID","Provider contract rate cards require contract_attested evidence.");
 }else if(sourceType==="admin_verified"){
  if(verificationStatus!=="admin_attested")fail("WORKFLOW_RATE_CARD_EVIDENCE_INVALID","Admin-maintained rate cards require admin_attested evidence.");
 }else fail("WORKFLOW_RATE_CARD_EVIDENCE_INVALID","Rate-card source type is not supported.");
 const pricingDimensions=card.pricingDimensions??{};
 if(!object(pricingDimensions)||Object.entries(pricingDimensions).some(([key,value])=>!key||key.length>80||typeof value!=="number"||!Number.isSafeInteger(value)||value<0||value>MAX_MINOR))
  fail("WORKFLOW_RATE_CARD_VALUE_INVALID","Rate-card pricing dimensions must contain non-negative integer minor-unit rates.");
 const rates={};
 for(const field of [...Object.values(BASE_RATES),...Object.values(DIMENSION_RATES),...QUALITY_RATE_FIELDS,"minGenerationMinor"]){
  const value=field in pricingDimensions?pricingDimensions[field]:card[field];
  if(value!==undefined&&value!==null)rates[field]=integer(value,"Rate-card "+field);
 }
 return Object.freeze({provider:actualProvider,model:actualModel,currency:actualCurrency,version,billingUnit,sourceType,verificationStatus,sourceReference,sourceUrl,sourceCheckedAt:new Date(sourceCheckedAt).toISOString(),sourceFingerprint,effectiveFrom:new Date(effectiveFrom).toISOString(),effectiveTo:effectiveTo===null?null:new Date(effectiveTo).toISOString(),rates:Object.freeze(rates)});
}
function requestResolution(request){
 const quality=String(request?.quality??request?.resolution??request?.providerInput?.resolution??"").trim().toLowerCase();
 if(QUALITY_RATE_SUFFIXES.includes(quality))return quality;
 const ratio=String(request?.ratio??request?.aspectRatio??"").replace(/\\s/g,"");
 if(["854:480","480:854","640:360","360:640"].includes(ratio))return "480p";
 if(["1280:720","720:1280"].includes(ratio))return "720p";
 if(["1920:1080","1080:1920"].includes(ratio))return "1080p";
 if(["3840:2160","2160:3840"].includes(ratio))return "4k";
 return null;
}
function estimateLines(rateCard,usage,request){
 if(!object(usage))fail("WORKFLOW_RATE_CARD_USAGE_INVALID","Provider usage must be a structured object.");
 const resolution=requestResolution(request);
 const hasQualityRates=QUALITY_RATE_SUFFIXES.some(quality=>
  ["videoSecond","inputVideoSecond","referenceVideoSecond"].some(prefix=>rateCard.rates[prefix+quality+"Minor"]!==undefined));
 const hasBillableVideoUsage=Number(usage.outputVideoSeconds)>0||Number(usage.inputVideoSeconds)>0||Number(usage.referenceVideoSeconds)>0;
 if(hasQualityRates&&hasBillableVideoUsage&&!resolution)fail("WORKFLOW_RATE_CARD_RESOLUTION_REQUIRED","A quality-specific provider rate card requires an explicit supported output resolution for video usage.");
 if(!object(usage))fail("WORKFLOW_RATE_CARD_USAGE_INVALID","Provider usage must be a structured object.");
 const allowed=new Set([...Object.keys(BASE_RATES),...Object.keys(DIMENSION_RATES)]);
 if(Object.keys(usage).some(key=>!allowed.has(key)))fail("WORKFLOW_RATE_CARD_USAGE_INVALID","Provider usage contains an unsupported billing dimension.");
 const lines=[];
 for(const [quantityField,rateField] of [...Object.entries(BASE_RATES),...Object.entries(DIMENSION_RATES)]){
  if(usage[quantityField]===undefined||usage[quantityField]===null)continue;
  const integerOnly=["inputTokens","outputTokens","imageCount","characterCount","requestCount"].includes(quantityField);
  const quantity=quantityMicros(usage[quantityField],quantityField,{integerOnly});
  if(quantity===0)continue;
  const qualityRateField=resolution&&(quantityField==="outputVideoSeconds"||quantityField==="inputVideoSeconds"||quantityField==="referenceVideoSeconds")?rateField.replace(/Minor$/,"")+resolution+"Minor":null;
  const rate=qualityRateField&&rateCard.rates[qualityRateField]!==undefined?rateCard.rates[qualityRateField]:rateCard.rates[rateField];
  if(rate===undefined)fail("WORKFLOW_RATE_CARD_DIMENSION_MISSING","Rate card "+rateCard.provider+"/"+rateCard.model+" is missing "+(qualityRateField||rateField)+" required by this request.");
  const amountMinor=integerOnly?ceilDiv(BigInt(quantity/1_000_000)*BigInt(rate),quantityField.endsWith("Tokens")?1_000_000:quantityField==="characterCount"?1000:1):ceilDiv(BigInt(quantity)*BigInt(rate),1_000_000);
  if(!Number.isSafeInteger(amountMinor)||amountMinor<0||amountMinor>MAX_MINOR)fail("WORKFLOW_RATE_CARD_COST_OVERFLOW","Provider cost line exceeds the supported range.");
  lines.push({dimension:quantityField,quantity:quantity/1_000_000,rateMinor:rate,amountMinor});
 }
 if(!lines.length)fail("WORKFLOW_RATE_CARD_USAGE_EMPTY","At least one positive billable provider usage quantity is required.");
 const subtotal=lines.reduce((sum,line)=>sum+line.amountMinor,0);
 if(!Number.isSafeInteger(subtotal)||subtotal>MAX_MINOR)fail("WORKFLOW_RATE_CARD_COST_OVERFLOW","Provider subtotal exceeds the supported range.");
 const minimum=rateCard.rates.minGenerationMinor??0;
 const totalMinor=Math.max(subtotal,minimum);
 if(totalMinor<1)fail("WORKFLOW_RATE_CARD_COST_ZERO","Provider rate card produced a zero-cost generation; a positive verified cost is required.");
 return {lines,subtotalMinor:subtotal,minimumGenerationMinor:minimum,totalMinor};
}

/**
 * Creates a workflow quote-node adapter backed only by explicitly resolved,
 * current, source-evidenced provider rate cards. It performs no provider calls.
 */
export function createNeonWorkflowProviderCostEstimator({
 describeNode,resolveRateCard,now=()=>new Date(),maxSourceAgeDays=30
}={}){
 if(typeof describeNode!=="function")throw new TypeError("Provider cost estimator requires a trusted workflow-node descriptor.");
 if(typeof resolveRateCard!=="function")throw new TypeError("Provider cost estimator requires a source-backed rate-card resolver.");
 if(typeof now!=="function")throw new TypeError("Provider cost estimator clock must be a function.");
 if(!Number.isInteger(maxSourceAgeDays)||maxSourceAgeDays<1||maxSourceAgeDays>365)throw new TypeError("Rate-card source freshness must be between 1 and 365 days.");
 return async function quoteProviderNode(context={}){
  const described=await describeNode(context);
  if(described===null||described===undefined)return null;
  if(!object(described)||!object(described.request)||!object(described.usage))fail("WORKFLOW_RATE_CARD_NODE_INVALID","Provider node descriptor must return request and usage objects.");
  const provider=requiredText(described.provider,"Provider",100).toLowerCase();
  const model=requiredText(described.model,"Model",160);
  const currency=String(described.currency||"USD").toUpperCase();
  if(!/^[a-z0-9][a-z0-9._-]{0,99}$/.test(provider)||currency!=="USD")fail("WORKFLOW_RATE_CARD_SCOPE_MISMATCH","Provider node descriptor must identify a supported provider and USD currency.");
  const at=new Date(now());
  if(!Number.isFinite(at.getTime()))fail("WORKFLOW_RATE_CARD_DATE_INVALID","Provider cost estimator clock is invalid.");
  const resolved=await resolveRateCard({provider,model,currency,at:at.toISOString()});
  const card=verifiedRateCard(resolved,{provider,model,currency,at,maxSourceAgeDays});
  const breakdown=estimateLines(card,described.usage,described.request);
  let request;
  try{const encoded=JSON.stringify(described.request);if(typeof encoded!=="string"||Buffer.byteLength(encoded,"utf8")>256*1024)throw new Error();request=JSON.parse(encoded);}catch{fail("WORKFLOW_RATE_CARD_NODE_INVALID","Provider request must be a bounded JSON object.");}
  if(!object(request))fail("WORKFLOW_RATE_CARD_NODE_INVALID","Provider request must be a bounded JSON object.");
  const amountMicros=breakdown.totalMinor*10_000;
  if(!Number.isSafeInteger(amountMicros)||amountMicros<1||amountMicros>1_000_000_000_000)fail("WORKFLOW_RATE_CARD_COST_OVERFLOW","Provider USD estimate exceeds the supported quote-service range.");
  return Object.freeze({
   provider,model,currency,
   request,
   estimatedAmount:(amountMicros/1_000_000).toFixed(6),
   pricingEvidence:Object.freeze({
    rateCardVersion:card.version,
    rateCardSnapshot:Object.freeze({provider:card.provider,model:card.model,currency:card.currency,version:card.version,
     billingUnit:card.billingUnit,sourceType:card.sourceType,verificationStatus:card.verificationStatus,
     sourceReference:card.sourceReference,sourceUrl:card.sourceUrl,sourceCheckedAt:card.sourceCheckedAt,
     sourceFingerprint:card.sourceFingerprint,effectiveFrom:card.effectiveFrom,effectiveTo:card.effectiveTo,
     verifiedAt:at.toISOString(),sourceFreshnessMaxDays:maxSourceAgeDays,rates:card.rates}),
    billingUnit:card.billingUnit,sourceType:card.sourceType,verificationStatus:card.verificationStatus,
    sourceReference:card.sourceReference,sourceUrl:card.sourceUrl,sourceCheckedAt:card.sourceCheckedAt,
    sourceFingerprint:card.sourceFingerprint,effectiveFrom:card.effectiveFrom,effectiveTo:card.effectiveTo,
    currency:card.currency,subtotalMinor:breakdown.subtotalMinor,minimumGenerationMinor:breakdown.minimumGenerationMinor,
    totalMinor:breakdown.totalMinor,lines:breakdown.lines
   })
  });
 };
}

/**
 * Reconcile actual provider usage against the exact immutable rate-card
 * snapshot attached to the approved workflow quote. The current live card is
 * never substituted during a task retry or after a provider price update.
 */
export function createNeonWorkflowProviderActualCostResolver({now=()=>new Date()}={}){
 if(typeof now!=="function")throw new TypeError("Provider actual-cost resolver clock must be a function.");
 return async function resolveProviderActualCost({mode,provider,model,input,task,providerTaskId,maxProviderCostUsd,rateCardSnapshot,usage:estimatedUsage}={}){
  if(!["estimate","actual"].includes(mode))fail("WORKFLOW_RATE_CARD_MODE_INVALID","Provider cost mode must be estimate or actual.");
  provider=requiredText(provider,"Provider",100).toLowerCase();
  model=requiredText(model,"Model",160);
  if(!object(rateCardSnapshot)||!object(rateCardSnapshot.rates))fail("WORKFLOW_RATE_CARD_SNAPSHOT_MISSING","Actual provider settlement requires the immutable approved rate-card snapshot.");
  const verifiedAt=new Date(rateCardSnapshot.verifiedAt);
  const currentAt=new Date(now());
  if(!Number.isFinite(verifiedAt.getTime())||!Number.isFinite(currentAt.getTime())||verifiedAt.getTime()>currentAt.getTime())
   fail("WORKFLOW_RATE_CARD_SNAPSHOT_INVALID","Approved rate-card verification timestamp is invalid.");
  const card=verifiedRateCard({
   provider:rateCardSnapshot.provider,model:rateCardSnapshot.model,currency:rateCardSnapshot.currency,
   version:rateCardSnapshot.version,billingUnit:rateCardSnapshot.billingUnit,sourceType:rateCardSnapshot.sourceType,
   verificationStatus:rateCardSnapshot.verificationStatus,sourceReference:rateCardSnapshot.sourceReference,
   sourceUrl:rateCardSnapshot.sourceUrl,sourceCheckedAt:rateCardSnapshot.sourceCheckedAt,
   sourceFingerprint:rateCardSnapshot.sourceFingerprint,effectiveFrom:rateCardSnapshot.effectiveFrom,
   effectiveTo:rateCardSnapshot.effectiveTo,pricingDimensions:rateCardSnapshot.rates
  },{provider,model,currency:"USD",at:verifiedAt,maxSourceAgeDays:integer(rateCardSnapshot.sourceFreshnessMaxDays??30,"Rate-card source freshness",{min:1,max:365})});
  const request=object(input?.providerInput)?input.providerInput:object(input)?input:{};
  if(mode==="estimate"){
   const duration=Number(input?.providerInput?.durationSeconds??input?.durationSeconds);
   const sampleCount=provider==="google-veo"?Number(input?.providerInput?.sampleCount??1):1;
   if(!Number.isInteger(sampleCount)||sampleCount<1||sampleCount>4)fail("WORKFLOW_RATE_CARD_USAGE_INVALID","Google Veo sampleCount must be an integer from 1 to 4.");
   const quoteUsage=object(estimatedUsage)?estimatedUsage:{outputVideoSeconds:duration*sampleCount};
   const breakdown=estimateLines(card,quoteUsage,request);
   const estimatedUsd=Number((breakdown.totalMinor/100).toFixed(6));
   const maximum=Number(maxProviderCostUsd);
   return Object.freeze({available:true,estimatedUsd,currency:"USD",pricingVersion:card.version,
    maximumProviderCostUsd:Number.isFinite(maximum)&&maximum>0?maximum:estimatedUsd,
    rateCardSnapshot:Object.freeze({...rateCardSnapshot,rates:Object.freeze({...rateCardSnapshot.rates})})});
  }
  if(!object(task?.usage))fail("WORKFLOW_RATE_CARD_USAGE_INVALID","Actual provider settlement requires an authoritative structured usage receipt.");
  const allowedUsage=new Set([...Object.keys(BASE_RATES),...Object.keys(DIMENSION_RATES)]);
  const usage={};
  for(const [key,value] of Object.entries(task.usage)){
   if(allowedUsage.has(key))usage[key]=value;
  }
  // Existing video adapters report durationSeconds; normalize that receipt to
  // the same outputVideoSeconds dimension used by the immutable quote.
  if(usage.outputVideoSeconds===undefined&&task.usage.durationSeconds!==undefined){
   usage.outputVideoSeconds=task.usage.durationSeconds;
  }
  const breakdown=estimateLines(card,usage,request);
  const amount=Number((breakdown.totalMinor/100).toFixed(6));
  const maximum=Number(maxProviderCostUsd);
  if(!Number.isFinite(maximum)||maximum<=0||amount>maximum+0.000001)
   fail("WORKFLOW_PROVIDER_COST_EXCEEDS_RESERVATION","Actual provider cost is missing or exceeds the approved workflow reservation.");
  const identity=String(providerTaskId||task?.taskId||task?.id||"").trim();
  if(!identity||identity.length>240)fail("WORKFLOW_PROVIDER_EVIDENCE_ID_INVALID","Actual provider settlement requires a durable task identity.");
  return Object.freeze({amount,currency:"USD",pricingVersion:card.version,
   evidenceReference:provider+":"+model+":"+identity+":"+card.version,
   usage:Object.freeze({...usage}),rateCardSnapshot:Object.freeze({...rateCardSnapshot})});
 };
}
