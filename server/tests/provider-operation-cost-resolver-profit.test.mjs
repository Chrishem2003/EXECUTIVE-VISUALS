import test from "node:test";
import assert from "node:assert/strict";
import {createProviderOperationCostResolver} from "../provider-operation-cost-resolver.mjs";

const pricingRecords=[{provider:"bfl",model:"flux-2-pro",operation:"image.generate",currency:"USD",sourceUrl:"https://bfl.ai/pricing",version:"bfl-test-v1",observedAt:"2026-11-01T00:00:00Z",expiresAt:"2026-12-01T00:00:00Z",unit:"images",amountPerUnit:0.4,marginFloor:0.25}];
const commercialPolicy={targetGrossMargin:0.5,operatingCostUsd:0.02,paymentFeeRate:0.03,paymentFeeFixedUsd:0.1,creditsPerUsd:100};

test("provider quote exposes protected customer price and credits separately from provider cost",async()=>{
 const resolve=createProviderOperationCostResolver({pricingRecords,provider:"bfl",model:"flux-2-pro",operation:"image.generate",unit:"images",usageFields:["count"],commercialPolicy,now:()=>new Date("2026-11-30T00:00:00Z")});
 const estimate=await resolve({mode:"estimate",input:{count:1}});
 assert.equal(estimate.estimatedUsd,0.4);
 assert.ok(estimate.customerAmountUsd>estimate.estimatedUsd);
 assert.ok(estimate.grossMargin>=0.5);
 assert.equal(estimate.estimatedCustomerCredits,Math.ceil(estimate.customerAmountUsd*100-1e-9));
 assert.equal(estimate.billable,false);
});

test("actual usage produces evidence-bound customer credits from the commercial price",async()=>{
 const resolve=createProviderOperationCostResolver({pricingRecords,provider:"bfl",model:"flux-2-pro",operation:"image.generate",unit:"images",usageFields:["count"],commercialPolicy,now:()=>new Date("2026-11-30T00:00:00Z")});
 const actual=await resolve({task:{id:"bfl-task-1",usage:{count:1}}});
 assert.equal(actual.amount,0.4);
 assert.ok(actual.actualCredits>40);
 assert.ok(actual.grossMargin>=0.5);
 assert.match(actual.evidenceReference,/bfl:flux-2-pro:bfl-task-1:bfl-test-v1/);
 assert.equal(actual.estimated,false);
});

test("commercial provider pricing fails closed when credits or target margin are missing",async()=>{
 const resolve=createProviderOperationCostResolver({pricingRecords,provider:"bfl",model:"flux-2-pro",operation:"image.generate",unit:"images",usageFields:["count"],commercialPolicy:{targetGrossMargin:0.5},creditsPerUsd:null,now:()=>new Date("2026-11-30T00:00:00Z")});
 await assert.rejects(()=>resolve({mode:"estimate",input:{count:1}}),error=>error.code==="PROVIDER_PROFIT_POLICY_INVALID");
});


test("commercial resolver returns maximum customer credits for the approved provider cap", async () => {
  const pricingRecords=[{provider:"replicate",model:"owner/video-model",operation:"video.generate",currency:"USD",sourceUrl:"https://replicate.com/pricing",version:"r1",observedAt:"2026-11-01T00:00:00Z",expiresAt:"2026-12-01T00:00:00Z",unit:"seconds",amountPerUnit:0.1}];
  const resolve=createProviderOperationCostResolver({
    pricingRecords,provider:"replicate",model:"owner/video-model",operation:"video.generate",unit:"seconds",
    usageFields:["input.durationSeconds","usage.predictTimeSeconds"],creditsPerUsd:100,
    commercialPolicy:{targetGrossMargin:0.5,operatingCostUsd:0.01,paymentFeeRate:0.03,paymentFeeFixedUsd:0.1,minimumMarkup:0.25,creditsPerUsd:100},
    now:()=>new Date("2026-11-30T00:00:00Z")
  });
  const quote=await resolve({mode:"estimate",input:{providerInput:{durationSeconds:4}},maxProviderCostUsd:2});
  assert.equal(quote.estimatedUsd,0.4);
  assert.equal(quote.maximumProviderCostUsd,2);
  assert.equal(quote.maximumCustomerAmountUsd,4.489362);
  assert.equal(quote.maximumCustomerCredits,449);
  assert.ok(quote.maximumCustomerCredits>=quote.estimatedCustomerCredits);
});


test("commercial resolver does not invent a maximum reserve without an approved spend ceiling", async () => {
  const pricingRecords=[{provider:"replicate",model:"owner/video-model",operation:"video.generate",currency:"USD",sourceUrl:"https://replicate.com/pricing",version:"r1",observedAt:"2026-11-01T00:00:00Z",expiresAt:"2026-12-01T00:00:00Z",unit:"seconds",amountPerUnit:0.1}];
  const resolve=createProviderOperationCostResolver({
    pricingRecords,provider:"replicate",model:"owner/video-model",operation:"video.generate",unit:"seconds",
    usageFields:["input.durationSeconds","usage.predictTimeSeconds"],creditsPerUsd:100,
    commercialPolicy:{targetGrossMargin:0.5,creditsPerUsd:100},
    now:()=>new Date("2026-11-30T00:00:00Z")
  });
  const quote=await resolve({mode:"estimate",input:{providerInput:{durationSeconds:4}}});
  assert.equal(quote.estimatedCustomerCredits>0,true);
  assert.equal(quote.maximumCustomerCredits,undefined);
  assert.equal(quote.maximumProviderCostUsd,undefined);
});


test("actual settlement honors the persisted commercial policy snapshot after worker restart", async () => {
  const pricingRecords=[
    {provider:"replicate",model:"owner/video-model",operation:"video.generate",currency:"USD",sourceUrl:"https://replicate.com/pricing",version:"r1",observedAt:"2026-11-01T00:00:00Z",expiresAt:"2026-12-01T00:00:00Z",unit:"seconds",amountPerUnit:0.1},
    {provider:"replicate",model:"owner/video-model",operation:"video.generate",currency:"USD",sourceUrl:"https://replicate.com/pricing",version:"r2",observedAt:"2026-11-29T00:00:00Z",expiresAt:"2026-12-02T00:00:00Z",unit:"seconds",amountPerUnit:0.5}
  ];
  const resolve=createProviderOperationCostResolver({
    pricingRecords,provider:"replicate",model:"owner/video-model",operation:"video.generate",unit:"seconds",
    usageFields:["input.durationSeconds","usage.predictTimeSeconds"],creditsPerUsd:100,
    commercialPolicy:{targetGrossMargin:0.5,operatingCostUsd:0.01,paymentFeeRate:0.03,paymentFeeFixedUsd:0.1,minimumMarkup:0.25,creditsPerUsd:100},
    now:()=>new Date("2026-11-30T00:00:00Z")
  });
  const actual=await resolve({
    mode:"actual",providerTaskId:"replicate-task-1",task:{usage:{predictTimeSeconds:2}},pricingVersionSnapshot:"r1",
    commercialPolicySnapshot:{provider:"replicate",model:"owner/video-model",operation:"video.generate",
      policyVersion:"commercial-v1",pricingVersion:"r1",sourceUrl:"https://replicate.com/pricing",
      operatingCostUsd:0.01,paymentFeeRate:0.03,paymentFeeFixedUsd:0.1,
      targetGrossMargin:0.7,minimumMarkup:0.25,creditsPerUsd:100}
  });
  assert.equal(actual.amount,0.2);
  assert.equal(actual.pricingVersion,"r1");
  assert.equal(actual.actualCredits,115);
  assert.ok(actual.grossMargin>=0.7&&actual.grossMargin<0.70001);
});


test("pinned preflight rate cards remain valid for settlement after their quote expiry", async () => {
  const pricingRecords=[{provider:"replicate",model:"owner/video-model",operation:"video.generate",currency:"USD",sourceUrl:"https://replicate.com/pricing",version:"r1",observedAt:"2026-11-01T00:00:00Z",expiresAt:"2026-12-01T00:00:00Z",unit:"seconds",amountPerUnit:0.1}];
  const policy={provider:"replicate",model:"owner/video-model",operation:"video.generate",policyVersion:"commercial-v1",pricingVersion:"r1",sourceUrl:"https://replicate.com/pricing",operatingCostUsd:0.01,paymentFeeRate:0.03,paymentFeeFixedUsd:0.1,targetGrossMargin:0.55,minimumMarkup:0.25,creditsPerUsd:100};
  const resolve=createProviderOperationCostResolver({
    pricingRecords,provider:"replicate",model:"owner/video-model",operation:"video.generate",unit:"seconds",
    usageFields:["input.durationSeconds","usage.predictTimeSeconds"],creditsPerUsd:100,
    commercialPolicy:{targetGrossMargin:0.5,operatingCostUsd:0.01,paymentFeeRate:0.03,paymentFeeFixedUsd:0.1,minimumMarkup:0.25,creditsPerUsd:100},
    now:()=>new Date("2027-01-01T00:00:00Z")
  });
  const actual=await resolve({mode:"actual",providerTaskId:"replicate-task-1",task:{usage:{predictTimeSeconds:2}},pricingVersionSnapshot:"r1",commercialPolicySnapshot:policy});
  assert.equal(actual.pricingVersion,"r1");
  assert.ok(actual.grossMargin>=0.55&&actual.grossMargin<0.55001);
  await assert.rejects(
    ()=>resolve({mode:"actual",providerTaskId:"replicate-task-1",task:{usage:{predictTimeSeconds:2}}}),
    error=>error.code==="VIDEO_BUDGET_COST_UNRESOLVED"
  );
});
