import test from "node:test";
import assert from "node:assert/strict";
import {createNeonGoogleVeoWorkflowAdapter} from "../neon-google-veo-workflow-adapter.mjs";

const env={GOOGLE_CLOUD_PROJECT_ID:"executive-visuals-staging",GOOGLE_CLOUD_LOCATION:"us-central1",
 GOOGLE_VEO_MODEL:"veo-3.1-fast-generate-001",GOOGLE_VEO_OUTPUT_GCS_URI:"gs://ev-staging-bucket/veo-output/",
 GOOGLE_VEO_VIDEO_ENABLED:"true",GOOGLE_VEO_VIDEO_ALLOW_REMOTE:"true"};
const identity={identityMode:"google-metadata-server",getAccessToken:async()=>"short-lived-access-token",
 resolveGcsOutputUrl:async({uri})=>{
  if(!uri.startsWith("gs://ev-staging-bucket/veo-output/"))throw Object.assign(new Error("out of prefix"),{code:"GOOGLE_CLOUD_GCS_OBJECT_OUT_OF_SCOPE"});
  return "https://storage.googleapis.com/ev-staging-bucket/veo-output/result.mp4?X-Goog-Signature=abc";
 }};

test("composes direct Google Veo adapter with the metadata workload identity and private GCS signer",async()=>{
 const calls=[];
 const composed=createNeonGoogleVeoWorkflowAdapter({env,identity,
  resolveActualCost:async()=>({available:true,estimatedUsd:0.1,maximumProviderCostUsd:1,currency:"USD",pricingVersion:"veo-v1",rateCardSnapshot:{version:"veo-v1"}}),
  ingestOutputs:async input=>({assets:[{assetId:"private-output"}],provider:input.provider}),
  fetchImpl:async(url,options)=>{
   calls.push({url:String(url),options});
   if(String(url).endsWith(":predictLongRunning"))return Response.json({name:"projects/executive-visuals-staging/locations/us-central1/publishers/google/models/veo-3.1-fast-generate-001/operations/123"});
   return Response.json({done:true,response:{videos:[{gcsUri:"gs://ev-staging-bucket/veo-output/result.mp4",durationSeconds:8}]}});
  }});
 assert.equal(composed.provider,"google-veo");
 assert.equal(composed.model,"veo-3.1-fast-generate-001");
 assert.equal(composed.identityMode,"google-metadata-server");
 const adapter=composed.adapter;
 const input={provider:"google-veo",model:composed.model,requestHash:"a".repeat(64),
  providerInput:{prompt:"A cinematic product launch",durationSeconds:8,resolution:"720p",aspectRatio:"16:9",sampleCount:1}};
 const prepared=await adapter.prepareInput(input);
 const submitted=await adapter.submit(prepared);
 assert.equal(submitted.status,"queued");
 assert.match(calls[0].url,/aiplatform.googleapis.com/);
 assert.equal(calls[0].options.headers.authorization,"Bearer short-lived-access-token");
 const status=await adapter.getStatus(submitted.taskId);
 assert.ok(calls[1].url.endsWith("/operations/123"));
 assert.equal(calls[1].options.method,"GET");
 assert.equal(status.status,"succeeded");
 assert.equal(status.outputUrls[0].startsWith("https://storage.googleapis.com/"),true);
 assert.equal(status.usage.durationSeconds,8);
});

test("Neon Veo composition forwards owner-scoped private reference resolver into provider preparation",async()=>{
 const resolved=[],calls=[];
 const composed=createNeonGoogleVeoWorkflowAdapter({env,identity,
  resolveReferenceImageDataUrl:async args=>{
   resolved.push(args);
   return "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAAB";
  },
  resolveActualCost:async()=>({available:true,estimatedUsd:0.1,maximumProviderCostUsd:1,currency:"USD",pricingVersion:"veo-v1",rateCardSnapshot:{version:"veo-v1"}}),
  ingestOutputs:async()=>({assets:[]}),fetchImpl:async(url,options)=>{calls.push({url:String(url),options});return Response.json({name:"projects/executive-visuals-staging/locations/us-central1/publishers/google/models/veo-3.1-fast-generate-001/operations/123"});}
 });
 const prepared=await composed.adapter.prepareInput({provider:"google-veo",model:composed.model,providerInput:{
  prompt:"A product launch",durationSeconds:8,referenceImageAssetIds:["private-asset-1"]
 }},{job:{owner_id:"owner-1",project_id:"project-1"}});
 assert.equal(prepared.referenceImages.length,1);
 assert.deepEqual(resolved,[{assetId:"private-asset-1",ownerId:"owner-1",projectId:"project-1"}]);
 const submitted=await composed.adapter.submit(prepared);
 assert.equal(submitted.status,"queued");
 const payload=JSON.parse(calls[0].options.body);
 assert.equal(payload.instances[0].referenceImages.length,1);
 assert.equal(payload.instances[0].referenceImages[0].referenceType,"asset");
 assert.equal(payload.instances[0].referenceImages[0].image.mimeType,"image/png");
});

test("keeps provider and remote gates off unless explicitly enabled",async()=>{
 const disabled=createNeonGoogleVeoWorkflowAdapter({env:{...env,GOOGLE_VEO_VIDEO_ENABLED:"false"},identity,
  resolveActualCost:async()=>({}),ingestOutputs:async()=>({}),fetchImpl:async()=>Response.json({})});
 const prepared=await disabled.adapter.prepareInput({provider:"google-veo",model:disabled.model,providerInput:{
  prompt:"Test",durationSeconds:4,resolution:"720p",aspectRatio:"16:9"}});
 await assert.rejects(()=>disabled.adapter.submit(prepared),{code:"GOOGLE_VEO_DISABLED"});
});

test("fails closed when private GCS output prefix or governed callbacks are missing",()=>{
 assert.throws(()=>createNeonGoogleVeoWorkflowAdapter({env:{...env,GOOGLE_VEO_OUTPUT_GCS_URI:""},identity,
  resolveActualCost:async()=>({}),ingestOutputs:async()=>({})}),{code:"GOOGLE_VEO_CONFIGURATION_INVALID"});
 assert.throws(()=>createNeonGoogleVeoWorkflowAdapter({env,identity,ingestOutputs:async()=>({})}),
  {code:"GOOGLE_VEO_GOVERNANCE_REQUIRED"});
});
