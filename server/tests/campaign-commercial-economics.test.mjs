import test from "node:test";
import assert from "node:assert/strict";
import {validateCampaignCommercialEconomics} from "../campaign-commercial-economics.mjs";
const valid={customerPriceUsd:10,estimatedProviderCostUsd:3,paymentFeeUsd:0.3,supportReserveUsd:0.2,estimatedContributionUsd:6.5,contributionMarginBps:6500,customerCredits:100,pricingPolicyVersion:"policy-v1"};
test("reconciles retail price, provider cost, payment fee, support reserve and contribution",()=>{
 const result=validateCampaignCommercialEconomics(valid);
 assert.equal(result.estimatedContributionUsd,"6.500000");
 assert.equal(result.contributionMarginBps,6500);
 assert.equal(result.customerCredits,100);
});
test("rejects a contribution amount that hides costs",()=>{
 assert.throws(()=>validateCampaignCommercialEconomics({...valid,estimatedContributionUsd:6.8}),{code:"CAMPAIGN_COMMERCIAL_ECONOMICS_INVALID"});
});
test("rejects a contribution margin that does not reconcile",()=>{
 assert.throws(()=>validateCampaignCommercialEconomics({...valid,contributionMarginBps:7000}),{code:"CAMPAIGN_COMMERCIAL_ECONOMICS_INVALID"});
});
test("rejects provider, payment and support costs above the retail price",()=>{
 assert.throws(()=>validateCampaignCommercialEconomics({...valid,estimatedProviderCostUsd:9.8}),{code:"CAMPAIGN_COMMERCIAL_ECONOMICS_INVALID"});
});
test("accepts zero provider cost but requires a non-zero customer price and credits",()=>{
 assert.equal(validateCampaignCommercialEconomics({...valid,estimatedProviderCostUsd:0,paymentFeeUsd:0,supportReserveUsd:0,estimatedContributionUsd:10,contributionMarginBps:10000}).estimatedProviderCostUsd,"0.000000");
 assert.throws(()=>validateCampaignCommercialEconomics({...valid,customerPriceUsd:0}),{code:"CAMPAIGN_COMMERCIAL_ECONOMICS_INVALID"});
 assert.throws(()=>validateCampaignCommercialEconomics({...valid,customerCredits:0}),{code:"CAMPAIGN_COMMERCIAL_ECONOMICS_INVALID"});
});
test("rejects unversioned commercial pricing and excess decimal precision",()=>{
 assert.throws(()=>validateCampaignCommercialEconomics({...valid,pricingPolicyVersion:" "}),{code:"CAMPAIGN_COMMERCIAL_ECONOMICS_INVALID"});
 assert.throws(()=>validateCampaignCommercialEconomics({...valid,customerPriceUsd:10.0000009}),{code:"CAMPAIGN_COMMERCIAL_ECONOMICS_INVALID"});
});

test("reconciles every variable cost and conservatively floors fractional margin basis points",()=>{
 const result=validateCampaignCommercialEconomics({...valid,customerPriceUsd:3,estimatedProviderCostUsd:1.99985,
  paymentFeeUsd:0.2,supportReserveUsd:0.1,otherVariableCostUsd:0.1,
  estimatedContributionUsd:0.60015,contributionMarginBps:2000});
 assert.equal(result.otherVariableCostUsd,"0.100000");
 assert.equal(result.contributionMarginBps,2000);
});
test("rejects variable costs that exceed the customer price",()=>{
 assert.throws(()=>validateCampaignCommercialEconomics({...valid,otherVariableCostUsd:7}),{code:"CAMPAIGN_COMMERCIAL_ECONOMICS_INVALID"});
});
