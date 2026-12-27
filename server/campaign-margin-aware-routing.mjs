import { routeVideoModel } from "./video-model-router.mjs";

const object=value=>value!==null&&typeof value==="object"&&!Array.isArray(value);
const fail=(code,message)=>{throw Object.assign(new Error(message),{code});};
const freeze=(value,seen=new WeakSet())=>{
 if(value===null||typeof value!=="object"||seen.has(value))return value;
 seen.add(value);
 for(const child of Object.values(value))freeze(child,seen);
 return Object.freeze(value);
};
const positive=(value,label,{zero=false,max=1_000_000}={})=>{
 if(typeof value!=="number"||!Number.isFinite(value)||(zero?value<0:value<=0)||value>max)
  fail("CAMPAIGN_ROUTING_FINANCIAL_INPUT_INVALID",label+" must be a "+(zero?"non-negative":"positive")+" finite amount within the supported range.");
 return value;
};
const evidence=(value,label,{minSamples=5,maxAgeDays=90,now,metricKey,metricValue}={})=>{
 if(!object(value)||!Number.isSafeInteger(value.sampleCount)||value.sampleCount<minSamples||
   typeof value.measuredAt!=="string"||!Number.isFinite(Date.parse(value.measuredAt))||
   Date.parse(value.measuredAt)>now.getTime()||
   now.getTime()-Date.parse(value.measuredAt)>maxAgeDays*86400000||
   typeof value.evidenceReference!=="string"||!value.evidenceReference.trim()||value.evidenceReference.length>1000||
   (metricKey!==undefined&&value[metricKey]!==metricValue))
  fail("CAMPAIGN_ROUTING_EVIDENCE_INVALID",label+" requires recent, attributable evidence with at least "+minSamples+" observations matching the measured candidate metric.");
};
const validHttps=value=>{
 try{const url=new URL(value);return url.protocol==="https:"&&!url.username&&!url.password;}catch{return false;}
};
function validateRateCard(snapshot,{provider,model,now,maxSourceAgeDays}){
 if(!object(snapshot)||snapshot.currency!=="USD"||
   typeof snapshot.version!=="string"||!snapshot.version.trim()||
   !["source_linked","contract_attested","admin_attested"].includes(snapshot.verificationStatus)||
   !["provider_pricing","provider_contract","admin_verified"].includes(snapshot.sourceType)||
   !/^[a-f0-9]{64}$/i.test(String(snapshot.sourceFingerprint||""))||
   typeof snapshot.sourceReference!=="string"||!snapshot.sourceReference.trim()||
   typeof snapshot.sourceCheckedAt!=="string"||!Number.isFinite(Date.parse(snapshot.sourceCheckedAt))||
   typeof snapshot.verifiedAt!=="string"||!Number.isFinite(Date.parse(snapshot.verifiedAt))||
   typeof snapshot.effectiveFrom!=="string"||!Number.isFinite(Date.parse(snapshot.effectiveFrom))||
   !object(snapshot.rates)||!Object.keys(snapshot.rates).length)
  fail("CAMPAIGN_ROUTING_RATE_CARD_INVALID","Candidate must include an immutable, verified USD rate-card snapshot for its exact provider and model.");
 if(snapshot.provider!==provider||snapshot.model!==model)fail("CAMPAIGN_ROUTING_RATE_CARD_MISMATCH","Rate-card snapshot provider/model does not match the selected candidate.");
 if(Object.entries(snapshot.rates).length>80||Object.entries(snapshot.rates).some(([key,value])=>!/^[A-Za-z][A-Za-z0-9_]{0,79}$/.test(key)||!Number.isSafeInteger(value)||value<0))fail("CAMPAIGN_ROUTING_RATE_CARD_INVALID","Rate-card snapshot contains unsupported or invalid pricing dimensions.");
 if(snapshot.sourceType==="provider_pricing"&&(!validHttps(snapshot.sourceUrl)||snapshot.verificationStatus!=="source_linked"))
  fail("CAMPAIGN_ROUTING_RATE_CARD_INVALID","Source-linked provider pricing must retain its HTTPS source URL.");
 if(snapshot.sourceType==="provider_contract"&&snapshot.verificationStatus!=="contract_attested")
  fail("CAMPAIGN_ROUTING_RATE_CARD_INVALID","Contract pricing must be contract-attested.");
 if(snapshot.sourceType==="admin_verified"&&snapshot.verificationStatus!=="admin_attested")
  fail("CAMPAIGN_ROUTING_RATE_CARD_INVALID","Admin pricing must be explicitly attested.");
 const checked=Date.parse(snapshot.sourceCheckedAt),verified=Date.parse(snapshot.verifiedAt),effective=Date.parse(snapshot.effectiveFrom);
 const until=snapshot.effectiveTo?Date.parse(snapshot.effectiveTo):null;
 if(checked>now.getTime()||verified>now.getTime()||effective>now.getTime()||
   now.getTime()-checked>maxSourceAgeDays*86400000||
   (until!==null&&(!Number.isFinite(until)||until<=now.getTime()||until<=effective)))
  fail("CAMPAIGN_ROUTING_RATE_CARD_STALE","Rate-card evidence is future-dated, stale or outside its effective period.");
 if(!Number.isInteger(snapshot.sourceFreshnessMaxDays)||snapshot.sourceFreshnessMaxDays<1||
   snapshot.sourceFreshnessMaxDays>365||now.getTime()-checked>snapshot.sourceFreshnessMaxDays*86400000)
  fail("CAMPAIGN_ROUTING_RATE_CARD_STALE","Rate-card source evidence exceeds its own freshness policy.");
 return snapshot;
}

/**
 * Advisory campaign routing over the existing deterministic video model router.
 * The resolver must supply server-derived current quotes and immutable rate-card
 * snapshots. This function never contacts providers, creates reservations,
 * deducts credits, persists a campaign change or publishes an asset.
 */
export function recommendCampaignCreativeRoute({
 candidates,requirements={},optimizeFor="cost",maxCostUsd,
 minimumContributionMarginBps=2500,maxFailureRate=0.2,minQualityScore=0.65,
 allowModels,denyModels=[],now=()=>new Date(),maxRateCardAgeDays=30,
 minEvidenceSamples=5,maxMetricAgeDays=90
}={}){
 if(!Array.isArray(candidates)||candidates.length<1||candidates.length>100)
  fail("CAMPAIGN_ROUTING_CANDIDATES_INVALID","Provide between 1 and 100 server-resolved routing candidates.");
 if(!object(requirements))fail("CAMPAIGN_ROUTING_REQUIREMENTS_INVALID","Campaign routing requirements must be an object.");
 if(!["cost","latency","quality"].includes(optimizeFor))
  fail("CAMPAIGN_ROUTING_OPTIMIZATION_INVALID","Choose cost, latency or quality optimization.");
 if(!Number.isInteger(minimumContributionMarginBps)||minimumContributionMarginBps<0||minimumContributionMarginBps>9500)
  fail("CAMPAIGN_ROUTING_MARGIN_POLICY_INVALID","Minimum contribution margin must be between 0 and 9,500 basis points.");
 if(typeof maxFailureRate!=="number"||!Number.isFinite(maxFailureRate)||maxFailureRate<0||maxFailureRate>1||
   typeof minQualityScore!=="number"||!Number.isFinite(minQualityScore)||minQualityScore<0||minQualityScore>1)
  fail("CAMPAIGN_ROUTING_QUALITY_POLICY_INVALID","Reliability and quality thresholds must be between zero and one.");
 if(!Number.isInteger(maxRateCardAgeDays)||maxRateCardAgeDays<1||maxRateCardAgeDays>365||
   !Number.isInteger(minEvidenceSamples)||minEvidenceSamples<1||minEvidenceSamples>100000||
   !Number.isInteger(maxMetricAgeDays)||maxMetricAgeDays<1||maxMetricAgeDays>365)
  fail("CAMPAIGN_ROUTING_EVIDENCE_POLICY_INVALID","Evidence freshness and sample thresholds are invalid.");
 const instant=new Date(now());
 if(!Number.isFinite(instant.getTime()))fail("CAMPAIGN_ROUTING_CLOCK_INVALID","Routing clock returned an invalid timestamp.");
 const eligible=[],excluded=[];
 for(const candidate of candidates){
  const id=object(candidate)&&typeof candidate.providerId==="string"&&typeof candidate.modelId==="string"
   ?candidate.providerId+":"+candidate.modelId:null;
  const reject=reason=>excluded.push({modelKey:id,reason});
  if(!object(candidate)||!id){reject("candidate_identity_invalid");continue;}
  try{
   const quote=candidate.customerQuote;
   if(!object(quote)||typeof quote.quoteId!=="string"||!quote.quoteId.trim()||quote.quoteId.length>160||
     !Number.isSafeInteger(quote.customerCredits)||quote.customerCredits<1||quote.customerCredits>100000000||
     typeof quote.expiresAt!=="string"||!Number.isFinite(Date.parse(quote.expiresAt))||Date.parse(quote.expiresAt)<=instant.getTime()||
     Date.parse(quote.expiresAt)-instant.getTime()>60*60*1000)
    fail("CAMPAIGN_ROUTING_QUOTE_INVALID","A current customer quote with a bounded expiry is required.");
   const providerCost=positive(candidate.estimate?.amount,"Verified provider estimate");
   if(candidate.estimate?.currency!=="USD"||candidate.estimate?.billable!==false||
     candidate.estimate?.settlementEligible!==false||
     typeof candidate.estimate?.pricingDate!=="string"||
     !Number.isFinite(Date.parse(candidate.estimate.pricingDate))||
     !validHttps(candidate.estimate?.pricingSource))
    fail("CAMPAIGN_ROUTING_QUOTE_INVALID","Provider estimates must remain non-billable, USD-denominated and source-linked.");
   const snapshot=validateRateCard(quote.rateCardSnapshot,{
    provider:candidate.providerId,model:candidate.modelId,now:instant,maxSourceAgeDays:maxRateCardAgeDays
   });
   if(candidate.estimate.pricingDate!==snapshot.sourceCheckedAt.slice(0,10)||
     candidate.estimate.pricingSource!==snapshot.sourceUrl&&snapshot.sourceType==="provider_pricing")
    fail("CAMPAIGN_ROUTING_RATE_CARD_MISMATCH","Provider estimate does not match its immutable rate-card evidence.");
   if(quote.providerCostUsd!==providerCost||quote.rateCardVersion!==snapshot.version||String(quote.rateCardFingerprint||"").toLowerCase()!==String(snapshot.sourceFingerprint).toLowerCase()||typeof quote.pricingPolicyVersion!=="string"||!quote.pricingPolicyVersion.trim())
    fail("CAMPAIGN_ROUTING_RATE_CARD_MISMATCH","Customer quote must be bound to the exact provider cost, immutable rate-card version/fingerprint and pricing-policy version.");
   const customerPrice=positive(quote.customerPriceUsd,"Customer quote price");
   const customerCredits=quote.customerCredits;
   const paymentFee=positive(quote.paymentFeeUsd??0,"Payment fee",{zero:true});
   const supportReserve=positive(quote.supportReserveUsd??0,"Support reserve",{zero:true});
   const otherVariable=positive(quote.otherVariableCostUsd??0,"Other variable cost",{zero:true});
   const totalVariable=providerCost+paymentFee+supportReserve+otherVariable;
   const contribution=customerPrice-totalVariable;
   const marginBps=Math.floor(contribution/customerPrice*10000);
   if(!Number.isFinite(marginBps))fail("CAMPAIGN_ROUTING_FINANCIAL_INPUT_INVALID","Contribution margin calculation is not finite.");
   if(marginBps<minimumContributionMarginBps){reject("below_minimum_contribution_margin");continue;}
   evidence(candidate.qualityEvidence,"Quality",{minSamples:minEvidenceSamples,maxAgeDays:maxMetricAgeDays,now:instant,metricKey:"qualityScore",metricValue:candidate.qualityScore});
   if(typeof candidate.qualityScore!=="number"||!Number.isFinite(candidate.qualityScore)||
     candidate.qualityScore<minQualityScore||candidate.qualityScore>1){reject("quality_below_floor");continue;}
   evidence(candidate.reliabilityEvidence,"Reliability",{minSamples:minEvidenceSamples,maxAgeDays:maxMetricAgeDays,now:instant,metricKey:"failureRate",metricValue:candidate.failureRate});
   if(typeof candidate.failureRate!=="number"||!Number.isFinite(candidate.failureRate)||
     candidate.failureRate<0||candidate.failureRate>1||candidate.failureRate>maxFailureRate){reject("failure_rate_above_ceiling");continue;}
   const latencyEvidence=candidate.latencyEvidence;
   if(candidate.observedLatencyMs!==undefined){
    evidence(latencyEvidence,"Latency",{minSamples:minEvidenceSamples,maxAgeDays:maxMetricAgeDays,now:instant,metricKey:"observedLatencyMs",metricValue:candidate.observedLatencyMs});
   }
   eligible.push({
    ...candidate,
    estimate:{...candidate.estimate},
    _commercial:{quoteId:quote.quoteId,quoteExpiresAt:quote.expiresAt,customerPriceUsd:customerPrice,customerCredits,pricingPolicyVersion:quote.pricingPolicyVersion,
     providerCostUsd:providerCost,sourceEstimateAmountUsd:Number.isFinite(candidate.estimate?.sourceEstimateAmountUsd)?candidate.estimate.sourceEstimateAmountUsd:providerCost,
     paymentFeeUsd:paymentFee,supportReserveUsd:supportReserve,
     otherVariableCostUsd:otherVariable,contributionUsd:Number(contribution.toFixed(6)),marginBps,
     rateCardVersion:snapshot.version,rateCardFingerprint:snapshot.sourceFingerprint,
     failureRate:candidate.failureRate}
   });
  }catch(error){
   if(error?.code==="CAMPAIGN_ROUTING_RATE_CARD_STALE")reject("rate_card_stale");
   else if(error?.code==="CAMPAIGN_ROUTING_RATE_CARD_MISMATCH")reject("rate_card_mismatch");
   else if(error?.code==="CAMPAIGN_ROUTING_QUOTE_INVALID")reject("customer_quote_invalid");
   else if(error?.code==="CAMPAIGN_ROUTING_RATE_CARD_INVALID")reject("rate_card_unverified");
   else if(error?.code==="CAMPAIGN_ROUTING_EVIDENCE_INVALID")reject("required_evidence_missing_or_stale");
   else if(error?.code==="CAMPAIGN_ROUTING_FINANCIAL_INPUT_INVALID")reject("financial_quote_invalid");
   else throw error;
  }
 }
 if(!eligible.length)return freeze({
  status:"no_eligible_model",optimizeFor,selected:null,eligibleModelCount:0,
  excludedCandidates:excluded,advisoryOnly:true,requiresCustomerApproval:true,
  providerCalls:0,creditsReserved:0,creditsDeducted:0
 });
 const decision=routeVideoModel({
  candidates:eligible,requirements,optimizeFor,maxCostUsd,allowModels,denyModels
 });
 const winner=decision.selected?eligible.find(item=>item.providerId+":"+item.modelId===decision.selected.modelKey):null;
 const allExcluded=[...excluded,...decision.excludedCandidates];
 return freeze({
  status:winner?"selected":"no_eligible_model",optimizeFor,
  selected:winner?{
   providerId:winner.providerId,modelId:winner.modelId,modelKey:winner.providerId+":"+winner.modelId,
   estimatedProviderCostUsd:winner._commercial.providerCostUsd,
   sourceEstimateAmountUsd:winner._commercial.sourceEstimateAmountUsd,
   customerPriceUsd:winner._commercial.customerPriceUsd,
   customerCredits:winner._commercial.customerCredits,
   pricingPolicyVersion:winner._commercial.pricingPolicyVersion,
   paymentFeeUsd:winner._commercial.paymentFeeUsd,
   supportReserveUsd:winner._commercial.supportReserveUsd,
   otherVariableCostUsd:winner._commercial.otherVariableCostUsd,
   estimatedContributionUsd:winner._commercial.contributionUsd,
   contributionMarginBps:winner._commercial.marginBps,
   rateCardVersion:winner._commercial.rateCardVersion,
   rateCardFingerprint:winner._commercial.rateCardFingerprint,
   quoteId:winner._commercial.quoteId,quoteExpiresAt:winner._commercial.quoteExpiresAt,
   observedLatencyMs:decision.selected.observedLatencyMs,
   qualityScore:decision.selected.qualityScore,failureRate:winner._commercial.failureRate,
   evidenceProvenance:winner.evidenceProvenance||null
  }:null,
  eligibleModelCount:decision.eligibleModelCount,excludedCandidates:allExcluded,
  advisoryOnly:true,requiresCustomerApproval:true,providerCalls:0,creditsReserved:0,creditsDeducted:0,
  limitations:["This is a recommendation, not a provider execution or financial settlement.","A customer must approve the unexpired quote before the existing credit and provider reservation gates may run.","Quality and reliability scores are directional evidence, not guarantees of output quality or delivery."]
 });
}
