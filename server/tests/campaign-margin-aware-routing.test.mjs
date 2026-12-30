import test from "node:test";
import assert from "node:assert/strict";
import {recommendCampaignCreativeRoute} from "../campaign-margin-aware-routing.mjs";
import {validateCampaignCommercialEconomics} from "../campaign-commercial-economics.mjs";

const now=()=>new Date("2026-12-26T12:00:00.000Z");
const measured={sampleCount:12,measuredAt:"2026-12-20T12:00:00.000Z",evidenceReference:"benchmark:batch373:sample-12"};
const rateCard=(provider,model,overrides={})=>({
 provider,model,currency:"USD",version:"2026-12-v3",billingUnit:"video_second",
 sourceType:"provider_pricing",verificationStatus:"source_linked",
 sourceReference:"official pricing page",sourceUrl:"https://pricing.example.com/"+provider,
 sourceCheckedAt:"2026-12-20T00:00:00.000Z",sourceFingerprint:"a".repeat(64),
 effectiveFrom:"2026-12-01T00:00:00.000Z",effectiveTo:null,
 verifiedAt:"2026-12-20T00:00:00.000Z",sourceFreshnessMaxDays:30,rates:{videoSecondMinor:10},
 ...overrides
});
const candidate=(providerId,modelId,providerCost,customerPrice,overrides={})=>({
 providerId,modelId,providerAvailability:"enabled",modelAvailability:"enabled",adapterState:"ready",
 capabilities:{textToVideo:true,imageToVideo:true,videoToVideo:false,videoEdit:false,videoExtend:false,videoReframe:false,nativeAudio:false,seed:true,resolutions:["720p","1080p"],aspectRatios:["16:9","9:16"]},
 constraints:{minDurationSeconds:4,maxDurationSeconds:15},
 estimate:{amount:providerCost,currency:"USD",billable:false,settlementEligible:false,pricingDate:"2026-12-20",pricingSource:"https://pricing.example.com/"+providerId},
 customerQuote:{quoteId:"quote-"+providerId,expiresAt:"2026-12-26T12:20:00.000Z",customerPriceUsd:customerPrice,customerCredits:500,providerCostUsd:providerCost,rateCardVersion:"2026-12-v3",rateCardFingerprint:"a".repeat(64),pricingPolicyVersion:"customer-pricing-v2",paymentFeeUsd:0.2,supportReserveUsd:0.1,otherVariableCostUsd:0.1,rateCardSnapshot:rateCard(providerId,modelId)},
 qualityScore:0.9,qualityEvidence:{...measured,qualityScore:overrides.qualityScore??0.9},
 failureRate:overrides.failureRate??0.05,reliabilityEvidence:{...measured,failureRate:overrides.failureRate??0.05},
 observedLatencyMs:overrides.observedLatencyMs??4500,latencyEvidence:{...measured,observedLatencyMs:overrides.observedLatencyMs??4500},
 evidenceProvenance:{evaluationVersion:"eval-v1",quality:{sha256:"a".repeat(64),evidenceReference:"https://evidence.example/quality",sampleCount:12,measuredAt:measured.measuredAt},reliability:{sha256:"b".repeat(64),evidenceReference:"https://evidence.example/reliability",sampleCount:12,measuredAt:measured.measuredAt},latency:{sha256:"c".repeat(64),evidenceReference:"https://evidence.example/latency",sampleCount:12,measuredAt:measured.measuredAt}},
 ...overrides
});

test("selects a capable candidate only after verified quote, quality, reliability and margin gates",()=>{
 const result=recommendCampaignCreativeRoute({
  candidates:[
   candidate("runway","seedance",4,10),
   candidate("luma","ray",1,2)
  ],requirements:{operation:"text_to_video",durationSeconds:10,resolution:"720p"},
  optimizeFor:"cost",minimumContributionMarginBps:4000,now
 });
 assert.equal(result.status,"selected");
 assert.equal(result.selected.modelKey,"runway:seedance");
 assert.equal(result.selected.estimatedProviderCostUsd,4);
 assert.equal(result.selected.customerPriceUsd,10);
 assert.equal(result.selected.customerCredits,500);
 assert.equal(result.selected.pricingPolicyVersion,"customer-pricing-v2");
 assert.equal(result.selected.estimatedContributionUsd,5.6);
 assert.equal(result.selected.contributionMarginBps,5600);
 assert.equal(result.selected.evidenceProvenance.quality.sha256,"a".repeat(64));
 assert.equal(result.selected.evidenceProvenance.reliability.sha256,"b".repeat(64));
 assert.equal(result.excludedCandidates[0].reason,"below_minimum_contribution_margin");
 assert.equal(result.providerCalls,0);
 assert.equal(result.creditsReserved,0);
 assert.equal(result.creditsDeducted,0);
 assert.equal(result.advisoryOnly,true);
 assert.equal(result.requiresCustomerApproval,true);
 assert.ok(Object.isFrozen(result));
 assert.ok(Object.isFrozen(result.selected));
});

test("rejects stale, mismatched and unverified rate-card snapshots",()=>{
 const stale=candidate("runway","stale",1,5,{customerQuote:{...candidate("runway","stale",1,5).customerQuote,rateCardSnapshot:rateCard("runway","stale",{sourceCheckedAt:"2026-10-01T00:00:00.000Z",verifiedAt:"2026-10-01T00:00:00.000Z"})}});
 const mismatch=candidate("luma","wrong-model",1,5,{customerQuote:{...candidate("luma","wrong-model",1,5).customerQuote,rateCardSnapshot:rateCard("luma","different-model")}});
 const unverified=candidate("kling","legacy",1,5,{customerQuote:{...candidate("kling","legacy",1,5).customerQuote,rateCardSnapshot:rateCard("kling","legacy",{verificationStatus:"legacy_unverified"})}});
 const result=recommendCampaignCreativeRoute({candidates:[stale,mismatch,unverified],now});
 assert.equal(result.status,"no_eligible_model");
 assert.deepEqual(result.excludedCandidates.map(x=>x.reason),["rate_card_stale","rate_card_mismatch","rate_card_unverified"]);
});

test("fails closed when customer quote is absent, expired or exceeds the bounded quote lifetime",()=>{
 const missing=candidate("runway","missing",1,5,{customerQuote:null});
 const expired=candidate("luma","expired",1,5,{customerQuote:{...candidate("luma","expired",1,5).customerQuote,expiresAt:"2026-12-26T11:59:59.000Z"}});
 const long=candidate("kling","long",1,5,{customerQuote:{...candidate("kling","long",1,5).customerQuote,expiresAt:"2026-12-26T14:00:00.000Z"}});
 const result=recommendCampaignCreativeRoute({candidates:[missing,expired,long],now});
 assert.equal(result.status,"no_eligible_model");
 assert.ok(result.excludedCandidates.every(x=>x.reason==="customer_quote_invalid"));
});

test("requires fresh quality and reliability evidence and enforces failure and quality floors",()=>{
 const staleEvidence={...measured,measuredAt:"2026-01-01T00:00:00.000Z"};
 const result=recommendCampaignCreativeRoute({candidates:[
  candidate("runway","stale-quality",1,5,{qualityEvidence:staleEvidence}),
  candidate("luma","unreliable",1,5,{failureRate:0.8}),
  candidate("kling","low-quality",1,5,{qualityScore:0.2})
 ],now});
 assert.equal(result.status,"no_eligible_model");
 assert.deepEqual(result.excludedCandidates.map(x=>x.reason),[
  "required_evidence_missing_or_stale","failure_rate_above_ceiling","quality_below_floor"
 ]);
});

test("routes by measured quality or latency only when evidence is current",()=>{
 const result=recommendCampaignCreativeRoute({
  candidates:[candidate("runway","fast",1,5,{observedLatencyMs:7000,qualityScore:0.96}),
   candidate("luma","slow",1.2,5,{observedLatencyMs:3000,qualityScore:0.82})],
  optimizeFor:"quality",minimumContributionMarginBps:1000,now
 });
 assert.equal(result.selected.modelKey,"runway:fast");
 const latency=recommendCampaignCreativeRoute({
  candidates:[candidate("runway","fast",1,5,{observedLatencyMs:7000}),
   candidate("luma","slow",1.2,5,{observedLatencyMs:3000})],
  optimizeFor:"latency",minimumContributionMarginBps:1000,now
 });
 assert.equal(latency.selected.modelKey,"luma:slow");
});

test("does not allow malformed policies or invalid customer economics",()=>{
 assert.throws(()=>recommendCampaignCreativeRoute({candidates:[],now}),error=>error.code==="CAMPAIGN_ROUTING_CANDIDATES_INVALID");
 assert.throws(()=>recommendCampaignCreativeRoute({candidates:[candidate("runway","x",1,5)],minimumContributionMarginBps:10000,now}),error=>error.code==="CAMPAIGN_ROUTING_MARGIN_POLICY_INVALID");
 const invalid=recommendCampaignCreativeRoute({candidates:[candidate("runway","x",1,5,{customerQuote:{...candidate("runway","x",1,5).customerQuote,customerPriceUsd:0}})],now});
 assert.equal(invalid.status,"no_eligible_model");
 assert.equal(invalid.excludedCandidates[0].reason,"financial_quote_invalid");
});

test("selected campaign quote reconciles all variable costs with conservative margin rounding",()=>{
 const result=recommendCampaignCreativeRoute({candidates:[candidate("runway","fractional-margin",1.99985,3)],minimumContributionMarginBps:1000,now});
 assert.equal(result.status,"selected");
 assert.equal(result.selected.estimatedContributionUsd,0.60015);
 assert.equal(result.selected.contributionMarginBps,2000);
 const verified=validateCampaignCommercialEconomics(result.selected);
 assert.equal(verified.estimatedContributionUsd,"0.600150");
 assert.equal(verified.otherVariableCostUsd,"0.100000");
 assert.equal(verified.contributionMarginBps,2000);
});
