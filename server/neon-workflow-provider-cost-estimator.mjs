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
 if(sourceUrl.length>1000)fail("WORKFLOW_RATE_CARD_EVIDENCE_INVALID","Rate-card source URL exceeds the supported length.");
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
 const pricingDimensions=card.pricingDimensions??card.rates??{};
 if(!object(pricingDimensions)||Object.entries(pricingDimensions).some(([key,value])=>!key||key.length>80||typeof value!=="number"||!Number.isSafeInteger(value)||value<0||value>MAX_MINOR))
  fail("WORKFLOW_RATE_CARD_VALUE_INVALID","Rate-card pricing dimensions must contain non-negative integer minor-unit rates.");
 const rates={};
 for(const field of [...Object.values(BASE_RATES),...Object.values(DIMENSION_RATES),"minGenerationMinor"]){
  const value=field in pricingDimensions?pricingDimensions[field]:card[field];
  if(value!==undefined&&value!==null)rates[field]=integer(value,"Rate-card "+field);
 }
 return Object.freeze({provider:actualProvider,model:actualModel,currency:actualCurrency,version,billingUnit,sourceType,verificationStatus,sourceReference,sourceUrl,sourceCheckedAt:new Date(sourceCheckedAt).toISOString(),sourceFingerprint,effectiveFrom:new Date(effectiveFrom).toISOString(),effectiveTo:effectiveTo===null?null:new Date(effectiveTo).toISOString(),rates:Object.freeze(rates)});
}
function estimateLines(rateCard,usage){
 if(!object(usage))fail("WORKFLOW_RATE_CARD_USAGE_INVALID","Provider usage must be a structured object.");
 const allowed=new Set([...Object.keys(BASE_RATES),...Object.keys(DIMENSION_RATES)]);
 if(Object.keys(usage).some(key=>!allowed.has(key)))fail("WORKFLOW_RATE_CARD_USAGE_INVALID","Provider usage contains an unsupported billing dimension.");
 const lines=[];
 for(const [quantityField,rateField] of [...Object.entries(BASE_RATES),...Object.entries(DIMENSION_RATES)]){
  if(usage[quantityField]===undefined||usage[quantityField]===null)continue;
  const integerOnly=["inputTokens","outputTokens","imageCount","requestCount","characterCount"].includes(quantityField);
  const quantity=quantityMicros(usage[quantityField],quantityField,{integerOnly});
  if(quantity===0)continue;
  const rate=rateCard.rates[rateField];
  if(rate===undefined)fail("WORKFLOW_RATE_CARD_DIMENSION_MISSING","Rate card "+rateCard.provider+"/"+rateCard.model+" is missing "+rateField+" required by this request.");
  const amountMinor=quantityField==="characterCount"?ceilDiv(BigInt(quantity/1_000_000)*BigInt(rate),1_000):integerOnly?ceilDiv(BigInt(quantity/1_000_000)*BigInt(rate),quantityField.endsWith("Tokens")?1_000_000:1):ceilDiv(BigInt(quantity)*BigInt(rate),1_000_000);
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
  const breakdown=estimateLines(card,described.usage);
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
    rateCardVersion:card.version,billingUnit:card.billingUnit,sourceType:card.sourceType,verificationStatus:card.verificationStatus,
    sourceReference:card.sourceReference,sourceUrl:card.sourceUrl,sourceCheckedAt:card.sourceCheckedAt,
    sourceFingerprint:card.sourceFingerprint,effectiveFrom:card.effectiveFrom,effectiveTo:card.effectiveTo,
    currency:card.currency,subtotalMinor:breakdown.subtotalMinor,minimumGenerationMinor:breakdown.minimumGenerationMinor,
    totalMinor:breakdown.totalMinor,lines:breakdown.lines
   })
  });
 };
}


/**
 * Reconciles actual provider usage only against the immutable source-fingerprinted
 * rate-card snapshot captured by the original financial reservation.
 */
export function createNeonWorkflowProviderActualCostResolver({resolveRateCard=null}={}){
 if(resolveRateCard!==null&&typeof resolveRateCard!=="function")throw new TypeError("Actual-cost resolver rate-card source must be a function.");
 return async function resolveActualCost(input={}){
  if(!object(input))fail("WORKFLOW_ACTUAL_COST_INPUT_INVALID","Actual provider-cost input must be an object.");
  const provider=requiredText(input.provider,"Actual-cost provider",100).toLowerCase();
  const model=requiredText(input.model,"Actual-cost model",160);
  let snapshot=input.rateCardSnapshot??input.task?.rateCardSnapshot??null;
  if(!snapshot&&resolveRateCard)snapshot=await resolveRateCard({provider,model,currency:"USD",mode:input.mode||"actual"});
  if(!object(snapshot))return Object.freeze({available:false,reason:"IMMUTABLE_RATE_CARD_SNAPSHOT_REQUIRED"});
  const version=requiredText(snapshot.version??snapshot.rateCardVersion,"Rate-card snapshot version",80);
  const currency=requiredText(snapshot.currency,"Rate-card snapshot currency",3).toUpperCase();
  const sourceFingerprint=String(snapshot.sourceFingerprint||"").toLowerCase();
  if(snapshot.provider!==provider||snapshot.model!==model||currency!=="USD"||!HASH.test(sourceFingerprint))
   fail("WORKFLOW_ACTUAL_COST_RATE_CARD_MISMATCH","Actual-cost snapshot does not match the exact provider, model, USD currency and source fingerprint.");
  const rates=object(snapshot.rates)?snapshot.rates:object(snapshot.pricingDimensions)?snapshot.pricingDimensions:null;
  if(!rates)fail("WORKFLOW_ACTUAL_COST_RATE_CARD_INVALID","Actual-cost snapshot has no immutable pricing dimensions.");
  const usage=object(input.usage)?input.usage:object(input.task?.usage)?input.task.usage:null;
  if(!usage)fail("WORKFLOW_ACTUAL_COST_USAGE_REQUIRED","Actual provider usage evidence is required.");
  const card={provider,model,currency,version,billingUnit:String(snapshot.billingUnit||"mixed"),rates};
  const breakdown=estimateLines(card,usage);
  const amount=Number((breakdown.totalMinor/100).toFixed(6));
  const maximum=input.maxProviderCostUsd===undefined||input.maxProviderCostUsd===null?null:Number(input.maxProviderCostUsd);
  if(maximum!==null&&(!Number.isFinite(maximum)||maximum<=0||amount>maximum+0.000001))
   fail("WORKFLOW_ACTUAL_COST_EXCEEDS_RESERVATION","Actual provider cost exceeds the original immutable reservation.");
  const providerTaskId=String(input.providerTaskId||input.task?.providerTaskId||input.idempotencyKey||"provider-usage").trim().slice(0,240);
  if(!providerTaskId)fail("WORKFLOW_ACTUAL_COST_EVIDENCE_REQUIRED","Provider task identity is required for settlement evidence.");
  const evidenceReference="rate-card:"+version+":"+sourceFingerprint+":"+providerTaskId;
  return Object.freeze({available:true,amount,estimatedUsd:amount,currency,providerTaskId,evidenceId:providerTaskId,
   evidenceReference,pricingVersion:version,rateCardSnapshot:snapshot,breakdown});
 };
}
