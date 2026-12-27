import {createHash} from "node:crypto";
import {getProviderCatalog} from "./provider-registry.mjs";
import {estimateVideoGenerationCost,parseVideoPricingCatalog} from "./video-cost-estimator.mjs";
import {quoteCustomerCredits,resolveCustomerCreditPolicy} from "./customer-credit-economics.mjs";

const DAY=86400000;
const object=value=>value!==null&&typeof value==="object"&&!Array.isArray(value);
const sha256=value=>createHash("sha256").update(value).digest("hex");
const parseNumber=(value,min,max)=>{if(typeof value!=="string"||!/^(0|[1-9]\d*)(\.\d+)?$/.test(value.trim()))return null;const n=Number(value);return Number.isFinite(n)&&n>=min&&n<=max?n:null;};
const list=value=>String(value||"").split(",").map(item=>item.trim()).filter(Boolean);
const iso=value=>typeof value==="string"&&Number.isFinite(Date.parse(value));
const sourceReference=value=>{if(typeof value!=="string"||!value.trim()||value.length>1000)return false;try{const u=new URL(value);return u.protocol==="https:"&&!u.username&&!u.password;}catch{return false;}};

function verifyCampaignEvidenceArtifact({artifact,digest,provider,model,evaluationVersion,metric,value,sampleCount,measuredAt}){
 if(typeof artifact!=="string"||artifact.length===0||artifact.length>32*1024)return false;
 if(sha256(artifact)!==digest.toLowerCase())return false;
 let parsed;try{parsed=JSON.parse(artifact);}catch{return false;}
 return object(parsed)&&parsed.provider===provider&&parsed.model===model&&
  parsed.evaluationVersion===evaluationVersion&&parsed.metric===metric&&
  parsed.value===value&&parsed.sampleCount===sampleCount&&parsed.measuredAt===measuredAt;
}

export function parseCampaignRoutingEvidence(raw,{now=new Date(),maxAgeDays=90,minSamples=25}={}){
 if(typeof raw!=="string"||!raw.trim())return Object.freeze({configured:false,records:Object.freeze([]),rejectedCount:0});
 if(raw.length>512*1024)return Object.freeze({configured:false,records:Object.freeze([]),rejectedCount:1});
 let parsed;try{parsed=JSON.parse(raw);}catch{return Object.freeze({configured:false,records:Object.freeze([]),rejectedCount:1});}
 if(!Array.isArray(parsed)||parsed.length>100)return Object.freeze({configured:false,records:Object.freeze([]),rejectedCount:1});
 const records=[],seen=new Set();let rejectedCount=0;
 for(const item of parsed){
  const validMetric=(metric,value,sampleCount,measuredAt,reference,digest,artifact,provider,model,evaluationVersion)=>
   Number.isSafeInteger(sampleCount)&&sampleCount>=minSamples&&sampleCount<=1000000&&
   iso(measuredAt)&&Date.parse(measuredAt)<=now.getTime()&&now.getTime()-Date.parse(measuredAt)<=maxAgeDays*DAY&&
   sourceReference(reference)&&typeof digest==="string"&&/^[a-f0-9]{64}$/i.test(digest)&&
   verifyCampaignEvidenceArtifact({artifact,digest,provider,model,evaluationVersion,metric,value,sampleCount,measuredAt});
  if(!object(item)||item.verified!==true||
    typeof item.provider!=="string"||!/^[a-z0-9][a-z0-9._-]{0,63}$/i.test(item.provider)||
    typeof item.model!=="string"||!item.model.trim()||item.model.length>160||
    typeof item.evaluationVersion!=="string"||!/^[A-Za-z0-9._-]{1,100}$/.test(item.evaluationVersion)||
    typeof item.qualityScore!=="number"||!Number.isFinite(item.qualityScore)||item.qualityScore<0||item.qualityScore>1||
    !validMetric("qualityScore",item.qualityScore,item.qualitySampleCount,item.qualityMeasuredAt,item.qualityEvidenceReference,item.qualityEvidenceSha256,item.qualityEvidenceArtifact,item.provider,item.model,item.evaluationVersion)||
    typeof item.failureRate!=="number"||!Number.isFinite(item.failureRate)||item.failureRate<0||item.failureRate>1||
    !validMetric("failureRate",item.failureRate,item.reliabilitySampleCount,item.reliabilityMeasuredAt,item.reliabilityEvidenceReference,item.reliabilityEvidenceSha256,item.reliabilityEvidenceArtifact,item.provider,item.model,item.evaluationVersion)||
    !Number.isSafeInteger(item.p95LatencyMs)||item.p95LatencyMs<1||item.p95LatencyMs>86400000||
    !validMetric("p95LatencyMs",item.p95LatencyMs,item.latencySampleCount,item.latencyMeasuredAt,item.latencyEvidenceReference,item.latencyEvidenceSha256,item.latencyEvidenceArtifact,item.provider,item.model,item.evaluationVersion)){
   rejectedCount++;continue;
  }
  const provider=item.provider.toLowerCase(),model=item.model.trim(),key=provider+"\0"+model;
  if(seen.has(key)){rejectedCount++;continue;}
  seen.add(key);
  records.push(Object.freeze({
   provider,model,verified:true,evaluationVersion:item.evaluationVersion,
   qualityScore:item.qualityScore,qualityEvidence:Object.freeze({sampleCount:item.qualitySampleCount,measuredAt:item.qualityMeasuredAt,evidenceReference:item.qualityEvidenceReference,qualityScore:item.qualityScore}),
   failureRate:item.failureRate,reliabilityEvidence:Object.freeze({sampleCount:item.reliabilitySampleCount,measuredAt:item.reliabilityMeasuredAt,evidenceReference:item.reliabilityEvidenceReference,failureRate:item.failureRate}),
   p95LatencyMs:item.p95LatencyMs,latencyEvidence:Object.freeze({sampleCount:item.latencySampleCount,measuredAt:item.latencyMeasuredAt,evidenceReference:item.latencyEvidenceReference,observedLatencyMs:item.p95LatencyMs}),
   evidenceProvenance:Object.freeze({
    evaluationVersion:item.evaluationVersion,
    quality:Object.freeze({sha256:item.qualityEvidenceSha256,evidenceReference:item.qualityEvidenceReference,sampleCount:item.qualitySampleCount,measuredAt:item.qualityMeasuredAt}),
    reliability:Object.freeze({sha256:item.reliabilityEvidenceSha256,evidenceReference:item.reliabilityEvidenceReference,sampleCount:item.reliabilitySampleCount,measuredAt:item.reliabilityMeasuredAt}),
    latency:Object.freeze({sha256:item.latencyEvidenceSha256,evidenceReference:item.latencyEvidenceReference,sampleCount:item.latencySampleCount,measuredAt:item.latencyMeasuredAt})
   })
  }));
 }
 return Object.freeze({configured:records.length>0,records:Object.freeze(records),rejectedCount});
}

function capabilitiesFor(provider,model){
 const raw=object(model?.capabilities)?model.capabilities:object(provider.modelCapabilities)?provider.modelCapabilities:{};
 const providerCaps=new Set(Array.isArray(provider.capabilities)?provider.capabilities:[]);
 const values=Array.isArray(raw.operations)?raw.operations:[];
 return {
  textToVideo:providerCaps.has("video.generate")||raw.textToVideo===true,
  imageToVideo:providerCaps.has("video.image_to_video")||raw.imageToVideo===true,
  videoToVideo:providerCaps.has("video.video_to_video")||raw.videoToVideo===true,
  videoEdit:providerCaps.has("video.edit")||raw.videoEdit===true||values.includes("edit"),
  videoExtend:providerCaps.has("video.extend")||raw.videoExtend===true||values.includes("extend"),
  videoReframe:providerCaps.has("video.reframe")||raw.videoReframe===true||values.includes("reframe"),
  nativeAudio:raw.nativeAudio===true||(Array.isArray(raw.audioModes)&&raw.audioModes.includes("generated")),
  seed:raw.seed===true||raw.seedSupport===true,
  resolutions:Array.isArray(model?.resolutions)?model.resolutions:Array.isArray(raw.resolutions)?raw.resolutions:[],
  aspectRatios:Array.isArray(model?.aspectRatios)?model.aspectRatios:Array.isArray(raw.aspectRatios)?raw.aspectRatios:[]
 };
}

function modelsFor(provider){
 if(provider.status!=="ready"||!Array.isArray(provider.capabilities)||!provider.capabilities.some(item=>item.startsWith("video.")))return [];
 if(Array.isArray(provider.availableModels)&&provider.availableModels.length){
  return provider.availableModels.filter(model=>model&&model.available===true&&model.executionVerified===true&&typeof model.id==="string").map(model=>({modelId:model.id,model}));
 }
 if(typeof provider.model==="string"&&provider.model&&provider.model!=="model-router")return [{modelId:provider.model,model:null}];
 return [];
}

/**
 * Server-only campaign candidate resolver. It accepts no financial evidence from
 * the request body: prices, customer-credit quotes, provider readiness and
 * performance evidence are all loaded from server configuration.
 */
export function resolveCampaignRoutingCandidates({
 ownerId,projectId,campaign,variant,requirements={},optimizeFor="cost",now=new Date(),
 env=process.env,providerCatalog,pricingCatalog
}={}){
 if(!ownerId||!projectId||!campaign?.id||!variant?.id)throw Object.assign(new Error("Authenticated campaign identity is required."),{code:"CAMPAIGN_ROUTING_IDENTITY_INVALID"});
 const rawMargin=String(env.CAMPAIGN_ROUTING_MIN_CONTRIBUTION_MARGIN_BPS??"").trim();
 const minimumContributionMarginBps=/^(0|[1-9][0-9]{0,3})$/.test(rawMargin)?Number(rawMargin):NaN;
 if(!Number.isInteger(minimumContributionMarginBps)||minimumContributionMarginBps<0||minimumContributionMarginBps>9500)
  throw Object.assign(new Error("Configure a server-approved contribution margin floor between 0 and 9,500 basis points."),{code:"CAMPAIGN_ROUTING_MARGIN_POLICY_MISSING"});
 const configured=resolveCustomerCreditPolicy(env);
 if(!configured.configured||configured.policy.currency!=="USD"||configured.policy.minorUnitsPerMajor!==100)
  throw Object.assign(new Error("Campaign routing requires a configured USD customer-credit policy with 100 minor units per major unit; FX conversion is not inferred."),{code:"CAMPAIGN_ROUTING_CUSTOMER_PRICING_UNAVAILABLE"});
 const instant=now instanceof Date?now:new Date(now);
 if(!Number.isFinite(instant.getTime()))throw Object.assign(new Error("Campaign routing clock is invalid."),{code:"CAMPAIGN_ROUTING_CLOCK_INVALID"});
 const duration=Number(requirements.durationSeconds);
 if(!Number.isInteger(duration)||duration<1||duration>180)
  throw Object.assign(new Error("Specify a whole-number duration from 1 to 180 seconds before requesting a priced model recommendation."),{code:"CAMPAIGN_ROUTING_DURATION_REQUIRED"});
 const pricing=pricingCatalog||parseVideoPricingCatalog(env.VIDEO_MODEL_PRICING_JSON||"");
 const evidence=parseCampaignRoutingEvidence(env.CAMPAIGN_ROUTING_EVIDENCE_JSON||"",{now:instant});
 if(!evidence.configured)
  throw Object.assign(new Error("No current, verified quality and reliability evidence is configured for campaign routing."),{code:"CAMPAIGN_ROUTING_EVIDENCE_NOT_CONFIGURED"});
 const catalog=providerCatalog||getProviderCatalog(env);
 const providers=Array.isArray(catalog?.providers)?catalog.providers:[];
 const maxCost=env.CAMPAIGN_ROUTING_MAX_COST_USD===undefined||String(env.CAMPAIGN_ROUTING_MAX_COST_USD).trim()===""?undefined:parseNumber(String(env.CAMPAIGN_ROUTING_MAX_COST_USD),0,1000000);
 if(env.CAMPAIGN_ROUTING_MAX_COST_USD!==undefined&&String(env.CAMPAIGN_ROUTING_MAX_COST_USD).trim()!==""&&maxCost===null)
  throw Object.assign(new Error("Campaign routing maximum cost must be a non-negative USD amount."),{code:"CAMPAIGN_ROUTING_COST_POLICY_INVALID"});
 const rawFailureRate=env.CAMPAIGN_ROUTING_MAX_FAILURE_RATE;
 const rawMinQuality=env.CAMPAIGN_ROUTING_MIN_QUALITY_SCORE;
 const maxFailureRate=rawFailureRate===undefined||String(rawFailureRate).trim()===""?0.2:parseNumber(String(rawFailureRate),0,1);
 const minQualityScore=rawMinQuality===undefined||String(rawMinQuality).trim()===""?0.65:parseNumber(String(rawMinQuality),0,1);
 if(maxFailureRate===null||minQualityScore===null)
  throw Object.assign(new Error("Campaign routing quality and reliability thresholds must be valid values between zero and one."),{code:"CAMPAIGN_ROUTING_QUALITY_POLICY_INVALID"});
 const candidates=[];
 for(const provider of providers){
  for(const {modelId,model} of modelsFor(provider)){
   const record=pricing.records?.find(item=>item.provider===provider.provider&&item.model===modelId);
   if(!record)continue;
   const measured=evidence.records.find(item=>item.provider===provider.provider&&item.model===modelId);
   if(!measured)continue;
   const request={
    provider:provider.provider,model:modelId,durationSeconds:duration,
    resolution:requirements.resolution||"provider_default",
    audioMode:requirements.audio===true?"generated":"none",
    referenceImageCount:Number.isInteger(requirements.referenceImageCount)?requirements.referenceImageCount:0
   };
   const estimate=estimateVideoGenerationCost(request,pricing,{now:()=>instant});
   if(!estimate.available||estimate.currency!=="USD")continue;
   const creditQuote=quoteCustomerCredits(estimate,configured.policy);
   if(creditQuote.available!==true)continue;
   const expiresAt=new Date(Math.min(Date.parse(record.expiresAt),instant.getTime()+15*60*1000)).toISOString();
   if(Date.parse(expiresAt)<=instant.getTime())continue;
   const fingerprint=sha256(JSON.stringify(record));
   const rateCardSnapshot={
    provider:provider.provider,model:modelId,currency:"USD",version:record.observedAt+":"+fingerprint.slice(0,12),
    billingUnit:"video_second",sourceType:"provider_pricing",verificationStatus:"source_linked",
    sourceReference:"Server-configured provider pricing schedule",sourceUrl:record.sourceUrl,
    sourceCheckedAt:record.observedAt,verifiedAt:record.observedAt,effectiveFrom:record.observedAt,effectiveTo:record.expiresAt,
    sourceFreshnessMaxDays:Math.max(1,Math.min(365,Math.ceil((Date.parse(record.expiresAt)-Date.parse(record.observedAt))/DAY))),
    sourceFingerprint:fingerprint,
    rates:Object.fromEntries(Object.entries(record.ratesPerSecond).map(([key,value])=>[key,Math.ceil(value*100)]))
   };
   const minor=creditQuote.minorUnitsPerMajor;
   const roundedProviderCostUsd=creditQuote.providerCostMinor/minor;
   const quoteId=sha256([ownerId,projectId,campaign.id,variant.id,provider.provider,modelId,creditQuote.pricingVersion,expiresAt,JSON.stringify(request)].join("|"));
   const cap=capabilitiesFor(provider,model);
   const constraints={
    minDurationSeconds:model?.minDurationSeconds??provider.modelCapabilities?.minDurationSeconds,
    maxDurationSeconds:model?.maxDurationSeconds??provider.modelCapabilities?.maxDurationSeconds
   };
   candidates.push({
    providerId:provider.provider,modelId,providerAvailability:"enabled",modelAvailability:"enabled",adapterState:"ready",
    capabilities:cap,constraints,
    estimate:{amount:roundedProviderCostUsd,sourceEstimateAmountUsd:estimate.amount,currency:"USD",billable:false,settlementEligible:false,pricingDate:record.observedAt.slice(0,10),pricingSource:record.sourceUrl},
    customerQuote:{
     quoteId,expiresAt,customerPriceUsd:creditQuote.customerPriceMinor/minor,
     customerCredits:creditQuote.customerCredits,
     providerCostUsd:roundedProviderCostUsd,
     paymentFeeUsd:creditQuote.estimatedPaymentFeeMinor/minor,
     supportReserveUsd:(creditQuote.retryReserveMinor+creditQuote.infrastructureReserveMinor)/minor,
     otherVariableCostUsd:0,rateCardVersion:rateCardSnapshot.version,rateCardFingerprint:fingerprint,
     pricingPolicyVersion:creditQuote.pricingVersion,rateCardSnapshot
    },
    qualityScore:measured.qualityScore,qualityEvidence:measured.qualityEvidence,
    failureRate:measured.failureRate,reliabilityEvidence:measured.reliabilityEvidence,
    observedLatencyMs:measured.p95LatencyMs,latencyEvidence:measured.latencyEvidence,evidenceProvenance:measured.evidenceProvenance
   });
  }
 }
 return {
  candidates,minimumContributionMarginBps,
  maxFailureRate,
  minQualityScore,
  maxCostUsd:maxCost,
  allowModels:list(env.CAMPAIGN_ROUTING_ALLOW_MODELS).length?list(env.CAMPAIGN_ROUTING_ALLOW_MODELS):undefined,
  denyModels:list(env.CAMPAIGN_ROUTING_DENY_MODELS)
 };
}
