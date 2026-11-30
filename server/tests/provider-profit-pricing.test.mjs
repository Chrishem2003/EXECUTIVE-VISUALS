import test from "node:test";
import assert from "node:assert/strict";
import {priceProviderOperation} from "../provider-profit-pricing.mjs";

test("prices a provider operation to a target gross margin after operating and payment costs",()=>{
 const result=priceProviderOperation({providerCostUsd:0.4,operatingCostUsd:0.02,paymentFeeRate:0.03,paymentFeeFixedUsd:0.1,targetGrossMargin:0.5,minimumMarkup:0,creditsPerUsd:100});
 assert.ok(result.customerAmountUsd>1);
 assert.ok(result.grossMargin>=0.5);
 assert.equal(result.customerCredits,Math.ceil(result.customerAmountUsd*100-1e-9));
 assert.equal(result.providerCostUsd,0.4);
 assert.equal(result.billable,true);
});

test("minimum markup is respected even when target margin alone would permit a lower price",()=>{
 const result=priceProviderOperation({providerCostUsd:1,targetGrossMargin:0.2,minimumMarkup:1,paymentFeeRate:0,creditsPerUsd:100});
 assert.ok(result.customerAmountUsd>=2);
 assert.ok(result.grossMargin>=0.2);
});

test("rounds credits upward and rejects incomplete or unsafe commercial policies",()=>{
 const result=priceProviderOperation({providerCostUsd:0.000001,targetGrossMargin:0.5,creditsPerUsd:100});
 assert.equal(result.customerCredits,1);
 for(const input of [
  {providerCostUsd:0.2,targetGrossMargin:0.5},
  {providerCostUsd:0.2,targetGrossMargin:0.5,creditsPerUsd:100,currency:"EUR"},
  {providerCostUsd:0.2,targetGrossMargin:0.9,paymentFeeRate:0.1,creditsPerUsd:100},
  {providerCostUsd:0.2,targetGrossMargin:-0.1,creditsPerUsd:100}
 ]) assert.throws(()=>priceProviderOperation(input),error=>error.code==="PROVIDER_PROFIT_POLICY_INVALID");
});
