import test from "node:test";
import assert from "node:assert/strict";
import { createLumaWorkflowQuoteAdapter } from "../luma-workflow-quote-adapter.mjs";
import { estimateLumaRay32Cost } from "../luma-video-pricing.mjs";

const assetId="123e4567-e89b-42d3-a456-426614174000";
const ownerId="223e4567-e89b-42d3-a456-426614174000";
const projectId="323e4567-e89b-42d3-a456-426614174000";

test("Luma workflow quote validates private first-frame input and returns a non-billable account-rate estimate",async()=>{
 let preparedInput;
 const adapter=createLumaWorkflowQuoteAdapter({
  client:{prepareInput(input){preparedInput=input;return{model:"ray-3.2",type:"video",video:{resolution:input.resolution,duration:input.durationSeconds+"s",start_frame:input.startFrame}};}},
  usdPerCredit:"0.003",now:()=>new Date("2026-11-15T12:00:00.000Z")
 });
 const prepared=await adapter.prepareInput({
  provider:"luma",model:"ray-3.2",prompt:"A cinematic scene",durationSeconds:5,
  resolution:"720p",aspectRatio:"16:9",startFrameAssetId:assetId
 },{job:{owner_id:ownerId}});
 assert.equal(prepared.video.start_frame.file_id,assetId);
 assert.equal(preparedInput.user_id,ownerId);
 const quote=await adapter.preflight(prepared);
 assert.equal(quote.provider,"luma");
 assert.equal(quote.model,"ray-3.2");
 assert.equal(quote.estimatedCredits,100);
 assert.equal(quote.estimatedUsd,0.3);
 assert.equal(quote.currency,"USD");
 assert.equal(quote.billable,false);
 assert.equal(quote.configId,"luma-ray32");
 assert.equal(quote.pricingSource,"luma_ray32_published_credits_contract_rate");
 assert.match(quote.pricingUrl,/lumalabs\.ai/);
});

test("Luma workflow quote maps private indexed keyframe assets to provider references",async()=>{
 let received;
 const adapter=createLumaWorkflowQuoteAdapter({
  client:{prepareInput(input){received=input;return{model:"ray-3.2",type:"video",video:{resolution:input.resolution,duration:input.durationSeconds+"s",keyframes:input.keyframes,keyframe_indexes:input.keyframeIndexes}};}},
  usdPerCredit:"0.003",now:()=>new Date("2026-11-15T12:00:00.000Z")
 });
 const prepared=await adapter.prepareInput({
  provider:"luma",model:"ray-3.2",prompt:"A continuous cinematic shot",durationSeconds:10,
  resolution:"720p",aspectRatio:"16:9",keyframeAssetIds:[assetId,"423e4567-e89b-42d3-a456-426614174000"],keyframeIndexes:[0,120]
 },{job:{owner_id:ownerId}});
 assert.deepEqual(received.keyframes,[{file_id:assetId},{file_id:"423e4567-e89b-42d3-a456-426614174000"}]);
 assert.deepEqual(prepared.video.keyframe_indexes,[0,120]);
 const quote=await adapter.preflight(prepared);
 assert.equal(quote.estimatedCredits,300);
 assert.equal(quote.estimatedUsd,0.9);
});
test("Luma source-video edit and reframe quotes use operation-specific pricing and private file references",async()=>{
 const seen=[];
 const adapter=createLumaWorkflowQuoteAdapter({
  client:{prepareInput(input){seen.push(input);return{model:"ray-3.2",type:input.operation==="edit"?"video_edit":"video_reframe",video:{resolution:input.resolution}};}},
  usdPerCredit:"0.003",now:()=>new Date("2026-11-15T12:00:00.000Z")
 });
 const edit=await adapter.prepareInput({
  provider:"luma",model:"ray-3.2",operation:"edit",prompt:"Replace the background",durationSeconds:5,
  resolution:"720p",aspectRatio:"16:9",editStrength:"reimagine_2",sourceVideoAssetId:assetId,
  editKeyframeAssetIds:[assetId,"423e4567-e89b-42d3-a456-426614174000"],editKeyframeIndexes:[0,48]
 },{job:{owner_id:ownerId}});
 assert.deepEqual(seen[0].sourceVideo,{file_id:assetId});
 assert.equal(seen[0].editStrength,"reimagine_2");
 assert.deepEqual(seen[0].editKeyframes,[{file_id:assetId},{file_id:"423e4567-e89b-42d3-a456-426614174000"}]);
 assert.deepEqual(seen[0].editKeyframeIndexes,[0,48]);
 const editQuote=await adapter.preflight(edit,{sourceMetadata:{sourceDurationSeconds:5}});
 assert.equal(editQuote.estimatedCredits,estimateLumaRay32Cost({operation:"video_edit",resolution:"720p",durationSeconds:5,pricingDate:"2026-11-15"}).credits);
 const eightSecondEdit=await adapter.prepareInput({provider:"luma",model:"ray-3.2",operation:"edit",prompt:"Eight second source",durationSeconds:10,resolution:"720p",editStrength:"flex_2",sourceVideoAssetId:assetId},{job:{owner_id:ownerId}});
 const eightSecondQuote=await adapter.preflight(eightSecondEdit,{sourceMetadata:{sourceDurationSeconds:8}});
 assert.equal(eightSecondQuote.estimatedCredits,estimateLumaRay32Cost({operation:"video_edit",resolution:"720p",durationSeconds:10,pricingDate:"2026-11-15"}).credits);
 await assert.rejects(adapter.preflight(edit,{sourceMetadata:{sourceDurationSeconds:8}}),error=>error.code==="LUMA_EDIT_QUOTE_DURATION_MISMATCH");
 const longerEdit=await adapter.prepareInput({provider:"luma",model:"ray-3.2",operation:"edit",prompt:"Long source edit",durationSeconds:18,resolution:"720p",editStrength:"flex_2",sourceVideoAssetId:assetId},{job:{owner_id:ownerId}});
 await assert.rejects(adapter.preflight(longerEdit,{sourceMetadata:{sourceDurationSeconds:18}}),error=>error.code==="LUMA_EDIT_PRICING_DURATION_UNSUPPORTED");
 await assert.rejects(adapter.preflight(edit),error=>error.code==="VIDEO_WORKFLOW_QUOTE_INVALID");
 const reframe=await adapter.prepareInput({
  provider:"luma",model:"ray-3.2",operation:"reframe",prompt:"Recompose vertically",durationSeconds:10,
  resolution:"540p",aspectRatio:"9:16",sourcePosition:{x_norm:0,y_norm:0,w_norm:1,h_norm:1},sourceVideoAssetId:assetId
 },{job:{owner_id:ownerId}});
 assert.deepEqual(seen[1].sourceVideo,{file_id:assetId});
 const reframeQuote=await adapter.preflight(reframe,{sourceMetadata:{durationSeconds:9.4}});
 assert.equal(reframeQuote.estimatedCredits,estimateLumaRay32Cost({operation:"video_reframe",resolution:"540p",durationSeconds:10,pricingDate:"2026-11-15"}).credits);
 assert.equal(reframeQuote.billable,false);
});
test("resolves verified private edit source duration before quote without uploading to Luma",async()=>{
 let resolved=0;
 const adapter=createLumaWorkflowQuoteAdapter({
  client:{prepareInput(input){return{model:"ray-3.2",type:"video_edit",video:{resolution:input.resolution}};}},
  sourceMetadataResolver:async scope=>{
   resolved++;
   assert.deepEqual(scope,{ownerId,projectId,assetId});
   return{sourceDurationSeconds:8,sourceFrameCount:192};
  },
  usdPerCredit:"0.003",now:()=>new Date("2026-11-15T12:00:00.000Z")
 });
 const prepared=await adapter.prepareInput({
  provider:"luma",model:"ray-3.2",operation:"edit",prompt:"Edit source",durationSeconds:10,
  resolution:"720p",sourceVideoAssetId:assetId
 },{job:{owner_id:ownerId,project_id:projectId}});
 assert.equal(resolved,1);
 const quote=await adapter.preflight(prepared);
 assert.equal(quote.estimatedCredits,estimateLumaRay32Cost({operation:"video_edit",resolution:"720p",durationSeconds:10,pricingDate:"2026-11-15"}).credits);
});

test("Luma workflow quote rejects missing rates and invalid prepared requests",async()=>{
 assert.throws(()=>createLumaWorkflowQuoteAdapter({client:{prepareInput(){return{};}},usdPerCredit:""}),error=>error.code==="LUMA_BILLING_RATE_REQUIRED");
 const adapter=createLumaWorkflowQuoteAdapter({client:{prepareInput(){return{};}},usdPerCredit:"0.003"});
 await assert.rejects(adapter.prepareInput({provider:"runway",model:"model-router"},{job:{owner_id:ownerId}}),error=>error.code==="VIDEO_WORKFLOW_CLOUD_ADAPTER_UNAVAILABLE");
 await assert.rejects(adapter.preflight({model:"wrong",type:"video",video:{duration:"5s",resolution:"720p"}}),error=>error.code==="VIDEO_WORKFLOW_QUOTE_INVALID");
});
