import test from "node:test";
import assert from "node:assert/strict";
import {createNeonWorkflowImageProviderAdapters} from "../neon-workflow-image-provider-adapters.mjs";

const png=Buffer.from([137,80,78,71,13,10,26,10,0,0,0,0]);
const reservation={reservedAmount:"0.040000"};
const quote={pricingEvidence:{currency:"USD",rateCardVersion:"fal-image-v3",sourceFingerprint:"a".repeat(64),
 verificationStatus:"source_linked",totalMinor:4}};
const context={reservation,quote};
const job={id:"job-1",owner_id:"owner-1",project_id:"project-1",created_at:"2026-12-07T00:00:00.000Z"};
const run={id:"run-1",createdAt:"2026-12-07T00:00:00.000Z"};
const node={id:"image-1",kind:"image.generate",config:{provider:"fal",model:"fal-ai/nano-banana-2",prompt:"A mountain landscape"}};

test("composes fal with verified preflight, durable request identity and authoritative billing evidence",async()=>{
 const calls=[];
 const adapters=createNeonWorkflowImageProviderAdapters({env:{FAL_IMAGE_MODEL:"fal-ai/nano-banana-2",FAL_KEY:"test-key"},
  generateFal:async input=>{calls.push(["generate",input]);return {buffer:png,requestId:"fal-request-1"};},
  resolveFalActualCost:async input=>{calls.push(["billing",input]);return {amount:0.03,currency:"USD",evidenceReference:"fal-billing-event:fal-request-1:2026-12-07T00:00:02Z"};}});
 assert.equal(adapters.length,1);
 assert.equal(adapters[0].provider,"fal");
 assert.deepEqual(await adapters[0].preflight(context),{billable:false,estimatedUsd:0.04,currency:"USD",provider:"fal",model:"fal-ai/nano-banana-2",rateCardVersion:"fal-image-v3"});
 const generated=await adapters[0].generate({node,values:{prompt:"A mountain landscape"}});
 assert.equal(generated.mediaType,"image/png");
 assert.equal(generated.providerTaskId,"fal-request-1");
 const cost=await adapters[0].resolveActualCost({job,generated});
 assert.equal(cost.amount,0.03);
 assert.equal(cost.evidenceId,cost.evidenceReference);
 assert.equal(calls.length,2);
});

test("composes both Gemini image models only when an authoritative cost resolver is supplied",async()=>{
 const calls=[];
 const adapters=createNeonWorkflowImageProviderAdapters({env:{},generateGemini:async input=>{
  calls.push(input);return {buffer:png,model:input.model,responseId:"gemini-response-1",usage:{outputTokens:1}};
 },resolveGeminiActualCost:async input=>({amount:0.02,currency:"USD",evidenceId:"billing-ledger-1",evidenceReference:"ledger:gemini-response-1"})});
 assert.deepEqual(adapters.map(adapter=>adapter.model),["gemini-3-pro-image","gemini-3.1-flash-image"]);
 const adapter=adapters[1];
 const geminiNode={...node,config:{provider:"gemini",model:adapter.model,prompt:"A mountain landscape"}};
 const geminiQuote={pricingEvidence:{...quote.pricingEvidence,rateCardVersion:"gemini-v2",totalMinor:4}};
 await adapter.preflight({reservation,quote:geminiQuote});
 const generated=await adapter.generate({node:geminiNode,values:{}});
 assert.equal(generated.providerTaskId,"gemini-response-1");
 const cost=await adapter.resolveActualCost({job,run,node:geminiNode,generated,preflight:{rateCardVersion:"gemini-v2"},reservation});
 assert.equal(cost.evidenceId,"billing-ledger-1");
 assert.equal(calls.length,1);
});

test("fails closed when Gemini actual-cost evidence is not wired",()=>{
 const adapters=createNeonWorkflowImageProviderAdapters({env:{},generateGemini:async()=>({buffer:png})});
 assert.deepEqual(adapters,[]);
});

test("rejects missing or unverified source-linked pricing before provider generation",async()=>{
 let generated=0;
 const adapters=createNeonWorkflowImageProviderAdapters({env:{FAL_IMAGE_MODEL:"fal-ai/nano-banana-2",FAL_KEY:"test-key"},
  generateFal:async()=>{generated++;return {buffer:png,requestId:"request-1"};},
  resolveFalActualCost:async()=>({amount:0.01,currency:"USD",evidenceReference:"event"})});
 const badQuote={pricingEvidence:{...quote.pricingEvidence,sourceFingerprint:"",verificationStatus:"unverified"}};
 await assert.rejects(()=>adapters[0].preflight({reservation,quote:badQuote}),e=>e.code==="WORKFLOW_IMAGE_RATE_CARD_UNVERIFIED");
 assert.equal(generated,0);
});

test("rejects a MIME-mismatched or unknown binary image response",async()=>{
 const adapters=createNeonWorkflowImageProviderAdapters({env:{FAL_IMAGE_MODEL:"fal-ai/nano-banana-2",FAL_KEY:"test-key"},
  generateFal:async()=>({buffer:Buffer.from("not an image"),requestId:"request-1"}),
  resolveFalActualCost:async()=>({amount:0.01,currency:"USD",evidenceReference:"event"})});
 await assert.rejects(()=>adapters[0].generate({node,values:{prompt:"hello"}}),e=>e.code==="WORKFLOW_IMAGE_OUTPUT_INVALID");
});
