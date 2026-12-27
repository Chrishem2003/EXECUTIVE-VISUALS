import test from "node:test";
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {parseVideoPricingCatalog} from "../video-cost-estimator.mjs";
import {parseCampaignRoutingEvidence,resolveCampaignRoutingCandidates} from "../campaign-routing-candidate-resolver.mjs";

const now=new Date("2026-12-27T10:00:00.000Z");
const measuredAt="2026-12-26T10:00:00.000Z";
const makeArtifact=(provider,model,evaluationVersion,metric,value,sampleCount,measuredAt)=>{
 const artifact=JSON.stringify({provider,model,evaluationVersion,metric,value,sampleCount,measuredAt});
 return {artifact,digest:createHash("sha256").update(artifact).digest("hex")};
};
const quality=makeArtifact("fal","fal-model","eval-v4","qualityScore",0.92,40,measuredAt);
const reliability=makeArtifact("fal","fal-model","eval-v4","failureRate",0.04,80,measuredAt);
const latency=makeArtifact("fal","fal-model","eval-v4","p95LatencyMs",4200,80,measuredAt);
const evidence=[{
 provider:"fal",model:"fal-model",verified:true,evaluationVersion:"eval-v4",
 qualityScore:0.92,qualitySampleCount:40,qualityMeasuredAt:measuredAt,
 qualityEvidenceReference:"https://evidence.example/quality/fal-model",qualityEvidenceSha256:quality.digest,qualityEvidenceArtifact:quality.artifact,
 failureRate:0.04,reliabilitySampleCount:80,reliabilityMeasuredAt:measuredAt,
 reliabilityEvidenceReference:"https://evidence.example/reliability/fal-model",reliabilityEvidenceSha256:reliability.digest,reliabilityEvidenceArtifact:reliability.artifact,
 p95LatencyMs:4200,latencySampleCount:80,latencyMeasuredAt:measuredAt,
 latencyEvidenceReference:"https://evidence.example/latency/fal-model",latencyEvidenceSha256:latency.digest,latencyEvidenceArtifact:latency.artifact
}];
const env={
 CAMPAIGN_ROUTING_MIN_CONTRIBUTION_MARGIN_BPS:"5000",
 CAMPAIGN_ROUTING_EVIDENCE_JSON:JSON.stringify(evidence),
 CUSTOMER_CREDIT_CURRENCY:"USD",CUSTOMER_CREDIT_VALUE_MINOR:"1",CUSTOMER_CREDIT_MINOR_UNITS_PER_MAJOR:"100",
 CUSTOMER_CREDIT_TARGET_MARGIN_BPS:"5000",CUSTOMER_CREDIT_PAYMENT_FEE_BPS:"300",
 CUSTOMER_CREDIT_RETRY_RESERVE_BPS:"500",CUSTOMER_CREDIT_INFRA_RESERVE_BPS:"300",
 CUSTOMER_CREDIT_FIXED_PAYMENT_FEE_MINOR:"30",CUSTOMER_CREDIT_PRICING_VERSION:"campaign-test-v1",
 VIDEO_MODEL_PRICING_JSON:JSON.stringify([{
  provider:"fal",model:"fal-model",currency:"USD",sourceUrl:"https://fal.ai/pricing",
  observedAt:"2026-12-27T08:00:00.000Z",expiresAt:"2026-12-28T08:00:00.000Z",
  ratesPerSecond:{"720p":0.2001,provider_default:0.2001},billingIncrementSeconds:1
 }])
};
const catalog={providers:[{
 provider:"fal",status:"ready",capabilities:["video.generate"],model:"fal-model",
 modelCapabilities:{textToVideo:true,imageToVideo:false,videoToVideo:false,videoEdit:false,videoExtend:false,videoReframe:false,nativeAudio:false,seed:true,resolutions:["720p"],aspectRatios:["9:16"],minDurationSeconds:1,maxDurationSeconds:30}
}]};

test("campaign routing evidence verifies raw artifact hashes and matching metric summaries",()=>{
 const parsed=parseCampaignRoutingEvidence(JSON.stringify(evidence),{now});
 assert.equal(parsed.configured,true);
 assert.equal(parsed.records[0].qualityEvidence.sampleCount,40);
 assert.equal(parsed.records[0].reliabilityEvidence.failureRate,0.04);
 assert.equal(parsed.records[0].evidenceProvenance.quality.sha256,quality.digest);
 const tampered=[{...evidence[0],qualityScore:0.99}];
 const mismatch=parseCampaignRoutingEvidence(JSON.stringify(tampered),{now});
 assert.equal(mismatch.configured,false);
 assert.equal(mismatch.rejectedCount,1);
 const forged=[{...evidence[0],qualityEvidenceSha256:"a".repeat(64)}];
 const badDigest=parseCampaignRoutingEvidence(JSON.stringify(forged),{now});
 assert.equal(badDigest.configured,false);
 assert.equal(badDigest.rejectedCount,1);
 const stale=[{...evidence[0],qualityMeasuredAt:"2026-01-01T00:00:00.000Z"}];
 const rejected=parseCampaignRoutingEvidence(JSON.stringify(stale),{now});
 assert.equal(rejected.configured,false);
 assert.equal(rejected.rejectedCount,1);
});

test("server resolver derives quote and immutable pricing fingerprint without trusting request economics",()=>{
 const result=resolveCampaignRoutingCandidates({
  ownerId:"owner-1",projectId:"project-1",campaign:{id:"campaign-1"},variant:{id:"variant-1"},
  requirements:{durationSeconds:10,resolution:"720p",aspectRatio:"9:16"},optimizeFor:"cost",
  now,env,providerCatalog:catalog,pricingCatalog:parseVideoPricingCatalog(env.VIDEO_MODEL_PRICING_JSON)
 });
 assert.equal(result.minimumContributionMarginBps,5000);
 assert.equal(result.candidates.length,1);
 const candidate=result.candidates[0];
 assert.equal(candidate.providerId,"fal");
 assert.equal(candidate.modelId,"fal-model");
 assert.equal(candidate.estimate.amount,2.01);
 assert.equal(candidate.estimate.sourceEstimateAmountUsd,2.001);
 assert.equal(candidate.customerQuote.providerCostUsd,2.01);
 assert.ok(candidate.customerQuote.customerPriceUsd>candidate.customerQuote.providerCostUsd);
 assert.ok(Number.isSafeInteger(candidate.customerQuote.customerCredits));
 assert.ok(candidate.customerQuote.customerCredits>0);
 assert.ok(candidate.customerQuote.expiresAt==="2026-12-27T10:15:00.000Z");
 assert.match(candidate.customerQuote.rateCardFingerprint,/^[a-f0-9]{64}$/);
 assert.equal(candidate.customerQuote.rateCardSnapshot.sourceUrl,"https://fal.ai/pricing");
 assert.equal(candidate.qualityScore,0.92);
 assert.equal(candidate.failureRate,0.04);
 assert.equal(candidate.observedLatencyMs,4200);
 assert.equal(candidate.evidenceProvenance.evaluationVersion,"eval-v4");
 assert.equal(candidate.evidenceProvenance.quality.sha256,quality.digest);
 assert.equal(candidate.evidenceProvenance.reliability.sha256,reliability.digest);
 assert.equal(candidate.evidenceProvenance.latency.sha256,latency.digest);
 assert.equal(result.candidates[0].customerQuote.rateCardSnapshot.currency,"USD");
});

test("resolver refuses missing reliability evidence, missing margin policy and implicit FX",()=>{
 const noEvidence={...env,CAMPAIGN_ROUTING_EVIDENCE_JSON:"[]"};
 assert.throws(()=>resolveCampaignRoutingCandidates({
  ownerId:"o",projectId:"p",campaign:{id:"c"},variant:{id:"v"},requirements:{durationSeconds:10},now,env:noEvidence,providerCatalog:catalog
 }),error=>error.code==="CAMPAIGN_ROUTING_EVIDENCE_NOT_CONFIGURED");
 const noMargin={...env};delete noMargin.CAMPAIGN_ROUTING_MIN_CONTRIBUTION_MARGIN_BPS;
 assert.throws(()=>resolveCampaignRoutingCandidates({
  ownerId:"o",projectId:"p",campaign:{id:"c"},variant:{id:"v"},requirements:{durationSeconds:10},now,env:noMargin,providerCatalog:catalog
 }),error=>error.code==="CAMPAIGN_ROUTING_MARGIN_POLICY_MISSING");
 const blankMargin={...env,CAMPAIGN_ROUTING_MIN_CONTRIBUTION_MARGIN_BPS:""};
 assert.throws(()=>resolveCampaignRoutingCandidates({
  ownerId:"o",projectId:"p",campaign:{id:"c"},variant:{id:"v"},requirements:{durationSeconds:10},now,env:blankMargin,providerCatalog:catalog
 }),error=>error.code==="CAMPAIGN_ROUTING_MARGIN_POLICY_MISSING");
 const ugx={...env,CUSTOMER_CREDIT_CURRENCY:"UGX"};
 assert.throws(()=>resolveCampaignRoutingCandidates({
  ownerId:"o",projectId:"p",campaign:{id:"c"},variant:{id:"v"},requirements:{durationSeconds:10},now,env:ugx,providerCatalog:catalog
 }),error=>error.code==="CAMPAIGN_ROUTING_CUSTOMER_PRICING_UNAVAILABLE");
});

test("resolver never substitutes a model with no matching exact provider price",()=>{
 const pricing=parseVideoPricingCatalog(JSON.stringify([{
  provider:"fal",model:"different-model",currency:"USD",sourceUrl:"https://fal.ai/pricing",
  observedAt:"2026-12-27T08:00:00.000Z",expiresAt:"2026-12-28T08:00:00.000Z",ratesPerSecond:{"720p":0.2}
 }]));
 const result=resolveCampaignRoutingCandidates({
  ownerId:"o",projectId:"p",campaign:{id:"c"},variant:{id:"v"},
  requirements:{durationSeconds:10,resolution:"720p"},now,env,providerCatalog:catalog,pricingCatalog:pricing
 });
 assert.equal(result.candidates.length,0);
});
