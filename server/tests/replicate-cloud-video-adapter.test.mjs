import test from "node:test";
import assert from "node:assert/strict";
import {createReplicateCloudVideoAdapter} from "../replicate-cloud-video-adapter.mjs";
import {createNeonWorkflowProviderActualCostResolver} from "../neon-workflow-provider-cost-estimator.mjs";

const model="owner/video-model";
const version="a".repeat(64);
const rateCardSnapshot={
 provider:"replicate",model,currency:"USD",version:"replicate-render-v1",billingUnit:"render_second",
 sourceType:"admin_verified",verificationStatus:"admin_attested",sourceReference:"approved-replicate-rate-card",
 sourceUrl:"https://replicate.com/pricing",sourceCheckedAt:"2026-12-07T00:00:00.000Z",
 sourceFingerprint:"b".repeat(64),effectiveFrom:"2026-12-01T00:00:00.000Z",effectiveTo:null,
 rates:{renderSecondMinor:2},verifiedAt:"2026-12-07T00:00:00.000Z",sourceFreshnessMaxDays:30
};
const input={provider:"replicate",model,durationSeconds:5,estimatedRuntimeSeconds:10,
 providerInput:{prompt:"A cinematic waterfall",durationSeconds:5,aspect_ratio:"16:9"}};

test("Replicate preflight binds the exact pinned model and immutable render-time rate card",async()=>{
 const calls=[];
 const adapter=createReplicateCloudVideoAdapter({model,version,apiToken:"test-token",enabled:true,allowRemote:true,
  outputHosts:["replicate.delivery"],ingestOutputs:async()=>({assetIds:[]}),
  resolveActualCost:async args=>{calls.push(args);return {available:true,estimatedUsd:0.2,maximumProviderCostUsd:1,
   currency:"USD",pricingVersion:"replicate-render-v1",rateCardSnapshot};},
  fetchImpl:async()=>{throw new Error("preflight must not call provider");}});
 const quote=await adapter.preflight(input,{job:{estimated_cost:{amount:1}},quoteLine:{pricingEvidence:{rateCardSnapshot}}});
 assert.equal(quote.billable,false);
 assert.equal(quote.provider,"replicate");
 assert.equal(quote.priceCeilingUsd,1);
 assert.equal(calls[0].usage.renderSeconds,10);
 assert.equal(calls[0].rateCardSnapshot,rateCardSnapshot);
});

test("Replicate submits only the pinned version and recovers task status without resubmitting",async()=>{
 const calls=[];
 const adapter=createReplicateCloudVideoAdapter({model,version,apiToken:"test-token",enabled:true,allowRemote:true,
  outputHosts:["replicate.delivery"],ingestOutputs:async()=>({assetIds:["623e4567-e89b-42d3-a456-426614174000"]}),
  resolveActualCost:async args=>args.mode==="estimate"?{available:true,estimatedUsd:0.2,maximumProviderCostUsd:1,currency:"USD",pricingVersion:"replicate-render-v1",rateCardSnapshot}
   :{amount:0.24,currency:"USD",evidenceReference:"replicate:owner/video-model:pred_123:replicate-render-v1"},
  fetchImpl:async(url,init)=>{calls.push({url,init});if(init.method==="POST")return {ok:true,status:201,json:async()=>({id:"pred_123",status:"starting"})};
   return {ok:true,status:200,json:async()=>({id:"pred_123",status:"succeeded",output:{video:{url:"https://replicate.delivery/video.mp4"}},metrics:{predict_time:12}})};}
 });
 const submitted=await adapter.submit(input);
 assert.equal(submitted.taskId,"pred_123");
 const status=await adapter.getStatus("pred_123");
 assert.equal(status.status,"succeeded");
 assert.deepEqual(status.outputUrls,["https://replicate.delivery/video.mp4"]);
 assert.equal(status.usage.renderSeconds,12);
 assert.match(calls[0].init.body,/"version":"aaaaaaaa/);
 assert.equal(calls.length,2);
 const actual=await adapter.resolveActualCost({task:status,providerTaskId:"pred_123",preflightQuote:{rateCardSnapshot}});
 assert.equal(actual.amount,0.24);
});

test("Replicate output host allowlist rejects untrusted delivery URLs",async()=>{
 const adapter=createReplicateCloudVideoAdapter({model,version,apiToken:"test-token",enabled:true,allowRemote:true,
  outputHosts:["replicate.delivery"],ingestOutputs:async()=>({assetIds:[]}),
  resolveActualCost:async()=>({available:true,estimatedUsd:0.2,maximumProviderCostUsd:1,currency:"USD",pricingVersion:"r1",rateCardSnapshot}),
  fetchImpl:async()=>({ok:true,status:200,json:async()=>({id:"pred_123",status:"succeeded",output:"https://evil.example/video.mp4",metrics:{predict_time:12}})})});
 await assert.rejects(()=>adapter.getStatus("pred_123"),error=>error.code==="VIDEO_OUTPUT_URL_REJECTED");
});

test("Replicate rejects normalized private asset references and raw external media URLs",async()=>{
 const adapter=createReplicateCloudVideoAdapter({model,version,apiToken:"test-token",enabled:true,allowRemote:true,
  outputHosts:["replicate.delivery"],ingestOutputs:async()=>({assetIds:[]}),resolveActualCost:async()=>({})});
 for(const invalid of [
  {...input,referenceImageAssetIds:["623e4567-e89b-42d3-a456-426614174000"]},
  {...input,referenceVideoAssetIds:["623e4567-e89b-42d3-a456-426614174000"]},
  {...input,providerInput:{prompt:"animate",image:"https://private.example/frame.png"}},
  {...input,providerInput:{prompt:"animate",init_image:"data:image/png;base64,AAAA"}},
  {...input,providerInput:{prompt:"fetch https://attacker.example/secret"}}
 ]){
  await assert.rejects(()=>adapter.prepareInput(invalid),error=>error.code==="VIDEO_INPUT_ASSET_RESOLUTION_REQUIRED");
 }
 await assert.rejects(()=>adapter.submit({...input,providerInput:{prompt:"animate",video_url:"https://private.example/input.mp4"}}),
  error=>error.code==="VIDEO_INPUT_ASSET_RESOLUTION_REQUIRED");
});

test("Replicate rejects non-JSON, reserved-key and excessively nested provider input",async()=>{
 const adapter=createReplicateCloudVideoAdapter({model,version,apiToken:"test-token",enabled:true,allowRemote:true,
  outputHosts:["replicate.delivery"],ingestOutputs:async()=>({assetIds:[]}),resolveActualCost:async()=>({})});
 await assert.rejects(()=>adapter.prepareInput({...input,providerInput:{prompt:"safe",constructor:{prototype:{polluted:true}}}}),
  error=>error.code==="VIDEO_JOB_INPUT_INVALID");
 await assert.rejects(()=>adapter.prepareInput({...input,providerInput:{prompt:"safe",nested:NaN}}),
  error=>error.code==="VIDEO_JOB_INPUT_INVALID");
 let nested={value:"safe"};
 for(let i=0;i<14;i++)nested={nested};
 await assert.rejects(()=>adapter.prepareInput({...input,providerInput:{prompt:"safe",nested}}),
  error=>error.code==="VIDEO_JOB_INPUT_INVALID");
});

test("Replicate execution and reference-media paths fail closed when their gates/resolvers are absent",async()=>{
 const disabled=createReplicateCloudVideoAdapter({model,version,apiToken:"test-token",enabled:false,allowRemote:false,
  outputHosts:["replicate.delivery"],ingestOutputs:async()=>({assetIds:[]}),resolveActualCost:async()=>({})});
 await assert.rejects(()=>disabled.submit(input),error=>error.code==="VIDEO_GATEWAY_DISABLED");
 const enabled=createReplicateCloudVideoAdapter({model,version,apiToken:"test-token",enabled:true,allowRemote:true,
  outputHosts:["replicate.delivery"],ingestOutputs:async()=>({assetIds:[]}),resolveActualCost:async()=>({})});
 await assert.rejects(()=>enabled.prepareInput({...input,referenceAssetIds:["623e4567-e89b-42d3-a456-426614174000"]}),error=>error.code==="VIDEO_INPUT_ASSET_RESOLUTION_REQUIRED");
});

test("shared workflow cost resolver estimates and settles Replicate render seconds from one immutable rate card",async()=>{
 const resolve=createNeonWorkflowProviderActualCostResolver({now:()=>new Date("2026-12-07T00:00:00.000Z")});
 const estimate=await resolve({mode:"estimate",provider:"replicate",model,input,usage:{renderSeconds:10},
  maxProviderCostUsd:1,rateCardSnapshot});
 assert.equal(estimate.estimatedUsd,0.2);
 const actual=await resolve({mode:"actual",provider:"replicate",model,input,task:{usage:{renderSeconds:12}},
  providerTaskId:"pred_123",maxProviderCostUsd:1,rateCardSnapshot});
 assert.equal(actual.amount,0.24);
 assert.match(actual.evidenceReference,/pred_123/);
});
