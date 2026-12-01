import test from "node:test";
import assert from "node:assert/strict";
import {createRunwayAleph2TransformationAdapter,createRunwayAleph2ActualCostResolver,createRunwayAleph2InputResolver} from "../runway-aleph2-transformation-adapter.mjs";

const job={id:"11111111-1111-4111-8111-111111111111",owner_id:"22222222-2222-4222-8222-222222222222",
 project_id:"33333333-3333-4333-8333-333333333333",lease_owner:"worker-1"};
const capabilities={operations:["object_replace","background_replace"],preserves:["camera_motion","timing","composition"],
 maxDurationSeconds:30,maxKeyframes:5,maxReferenceImages:0};
function fixture(){
 const calls=[];
 const runwayAdapter={
  provider:"runway",model:"aleph2",
  async prepareInput(input,context){calls.push(["prepare",input,context]);return{videoUri:"runway://ephemeral/video",keyframes:input.keyframes.map(frame=>({uri:"runway://ephemeral/frame",at:frame.at}))};},
  async submit(prepared){calls.push(["submit",prepared]);return{taskId:"provider-task-1",status:"queued"};},
  async getStatus(taskId){calls.push(["poll",taskId]);return{taskId,status:"succeeded",outputUrls:["https://cdn.runway.example/output.mp4"]};},
  async ingestOutputs(input){calls.push(["ingest",input]);return{privateObjects:[{assetId:"66666666-6666-4666-8666-666666666666",
  ownerId:job.owner_id,projectId:job.project_id,objectPath:job.project_id+"/66666666-6666-4666-8666-666666666666/original.mp4",
  mediaType:"video/mp4",byteSize:100,sha256:"a".repeat(64),originalName:"output.mp4",private:true}]};},
  async resolveActualCost(input){calls.push(["cost",input]);return{amount:0.125,currency:"USD",evidenceReference:"runway:usage:123"};},
  async assertActualCostReady(){calls.push(["billing-ready"]);return true;}
 };
 return{adapter:createRunwayAleph2TransformationAdapter({runwayAdapter,capabilities,validateOutputUrl:async value=>new URL(value).hostname==="cdn.runway.example",preflightQuote:async context=>({verified:true,adapterId:context.adapterId,model:context.model,estimatedCostMicros:100,currency:"USD",requestHash:context.requestHash,expiresAt:"2099-01-01T00:00:00.000Z",evidenceId:"quote-evidence"})}),calls,runwayAdapter};
}
test("submits Aleph 2.0 video-to-video with owner context and provider-timestamped keyframes",async()=>{
 const {adapter,calls}=fixture();
 const result=await adapter.submit({job,prepared:{sourceMetadata:{durationSeconds:8,fps:24,width:1920,height:1080}},signal:new AbortController().signal,idempotencyKey:"task-1",
  request:{prompt:"Replace the car with a blue electric car",durationSeconds:8,
   sourceAsset:{id:"44444444-4444-4444-8444-444444444444"},
   keyframes:[{assetId:"55555555-5555-4555-8555-555555555555",at:4}]}});
 assert.equal(result.taskId,"provider-task-1");
 assert.equal(calls[0][1].operation,"video-to-video");
 assert.equal(calls[0][1].keyframeAssetIds[0],"55555555-5555-4555-8555-555555555555");
 assert.equal(calls[0][1].keyframes[0].at,4);
 assert.equal(calls[0][2].job,job);
 const submitted=calls.find(call=>call[0]==="submit")[1];
 assert.equal(submitted.runwayUsageTag,"evjob:"+job.id);
 assert.equal(submitted.outputFormat,"mp4");
});

test("passes approved Aleph output formats and ProRes profiles through the exact provider request",async()=>{
 const {adapter,calls}=fixture();
 await adapter.submit({job,prepared:{sourceMetadata:{durationSeconds:8,fps:24,width:1920,height:1080}},
  signal:new AbortController().signal,request:{prompt:"Preserve the shot",durationSeconds:8,
   outputFormat:"prores",proresProfile:"422 HQ",
   sourceAsset:{id:"44444444-4444-4444-8444-444444444444"},keyframes:[]}});
 const submitted=calls.find(call=>call[0]==="submit")[1];
 assert.equal(submitted.outputFormat,"prores");
 assert.equal(submitted.proresProfile,"422 HQ");
});

test("enforces Aleph 2.0 source duration, frame-rate and resolution limits before provider upload",async()=>{
 const {adapter,calls}=fixture();
 const request={prompt:"Preserve the shot",durationSeconds:8,sourceAsset:{id:"44444444-4444-4444-8444-444444444444"},keyframes:[]};
 const submit=(sourceMetadata,durationSeconds=8)=>adapter.submit({job,prepared:{sourceMetadata},signal:new AbortController().signal,request:{...request,durationSeconds}});
 await assert.rejects(()=>submit({durationSeconds:1.99,fps:24,width:1920,height:1080}),{code:"RUNWAY_ALEPH2_DURATION_UNSUPPORTED"});
 await assert.rejects(()=>submit({durationSeconds:30.01,fps:24,width:1920,height:1080},30.01),{code:"RUNWAY_ALEPH2_DURATION_UNSUPPORTED"});
 await assert.rejects(()=>submit({durationSeconds:8,fps:30.01,width:1920,height:1080}),{code:"RUNWAY_ALEPH2_FRAME_RATE_UNSUPPORTED"});
 await assert.rejects(()=>submit({durationSeconds:8,fps:"30000/1001",width:2048,height:1080}),{code:"RUNWAY_ALEPH2_RESOLUTION_UNSUPPORTED"});
 await assert.rejects(()=>submit({durationSeconds:8,width:1920,height:1080}),{code:"RUNWAY_ALEPH2_FRAME_RATE_UNSUPPORTED"});
 assert.equal(calls.filter(call=>call[0]==="prepare").length,0,"invalid media must be rejected before ephemeral provider upload");
});
test("enforces the documented prompt and five-keyframe limits before provider upload",async()=>{
 const {adapter,calls}=fixture();
 const base={prompt:"Preserve the shot",durationSeconds:8,sourceAsset:{id:"44444444-4444-4444-8444-444444444444"}};
 const prepared={sourceMetadata:{durationSeconds:8,fps:24,width:1920,height:1080}};
 await assert.rejects(()=>adapter.submit({job,prepared,signal:new AbortController().signal,request:{...base,prompt:"x".repeat(1001)}}),
  {code:"RUNWAY_ALEPH2_PROMPT_INVALID"});
 await assert.rejects(()=>adapter.submit({job,prepared,signal:new AbortController().signal,request:{...base,prompt:" "}}),
  {code:"RUNWAY_ALEPH2_PROMPT_INVALID"});
 await assert.rejects(()=>adapter.submit({job,prepared,signal:new AbortController().signal,request:{...base,keyframes:Array.from({length:6},(_,i)=>({assetId:String(i),at:i}))}}),
  {code:"RUNWAY_ALEPH2_KEYFRAME_LIMIT_EXCEEDED"});
 assert.equal(calls.filter(call=>call[0]==="prepare").length,0);
});
test("requires keyframe timestamps to be within the probed source duration",async()=>{
 const {adapter,calls}=fixture();
 await assert.rejects(()=>adapter.submit({job,prepared:{sourceMetadata:{durationSeconds:8,fps:24,width:1920,height:1080}},
  signal:new AbortController().signal,request:{prompt:"Preserve the shot",durationSeconds:8,
   sourceAsset:{id:"44444444-4444-4444-8444-444444444444"},keyframes:[{assetId:"55555555-5555-4555-8555-555555555555",at:8}]}}),
  {code:"RUNWAY_ALEPH2_KEYFRAME_TIMESTAMP_INVALID"});
 assert.equal(calls.filter(call=>call[0]==="prepare").length,0);
});
test("normalizes Runway status and ingests output privately with task-scoped idempotency",async()=>{
 const {adapter,calls}=fixture();
 const status=await adapter.poll({taskId:"provider-task-1",job});
 assert.equal(status.status,"SUCCEEDED");
 const output=await adapter.download({taskId:"provider-task-1",result:status,job});
 assert.deepEqual(output.assetIds,["66666666-6666-4666-8666-666666666666"]);
 assert.equal(output.privateObjects.length,1);
 assert.equal(output.privateObjects[0].private,true);
 assert.equal(calls.find(x=>x[0]==="ingest")[1].idempotencyKey,"runway-aleph2-output:provider-task-1");
 const ingestionCall=calls.find(x=>x[0]==="ingest")[1];
 assert.equal(ingestionCall.task.taskId,"provider-task-1");
 assert.deepEqual(ingestionCall.task.outputUrls,["https://cdn.runway.example/output.mp4"]);
 assert.equal(ingestionCall.input.provider,"runway");
 assert.equal(ingestionCall.input.model,"aleph2");
});
test("converts exact Runway billing evidence into integer micros",async()=>{
 const {adapter,calls}=fixture();
 const costJob={...job,created_at:"2026-12-01T10:00:00.000Z"};
 const cost=await adapter.resolveActualCost({providerTaskId:"provider-task-1",job:costJob,result:{status:"SUCCEEDED"}});
 assert.deepEqual(cost,{actualCostMicros:125000,currency:"USD",evidenceId:"runway:usage:123",evidenceType:"provider_usage_reconciliation"});
 const billingCall=calls.find(x=>x[0]==="cost")[1];
 assert.deepEqual(billingCall.input,{provider:"runway",model:"aleph2"});
 assert.deepEqual(billingCall.task,{taskId:"provider-task-1",status:"succeeded",provider:"runway",model:"aleph2"});
 assert.equal(billingCall.submissionMetadata.submittedAt,costJob.created_at);
 assert.equal(billingCall.submissionMetadata.usageTag,"evjob:"+costJob.id);
});
test("rejects incomplete capability profiles and missing private ingestion evidence",async()=>{
 assert.throws(()=>createRunwayAleph2TransformationAdapter({runwayAdapter:{},capabilities}),/missing prepareInput/);
 const {runwayAdapter}=fixture();
 assert.throws(()=>createRunwayAleph2TransformationAdapter({runwayAdapter,capabilities}),/allowlist validator/);
 const blocked=createRunwayAleph2TransformationAdapter({runwayAdapter:{...runwayAdapter,assertActualCostReady:undefined},capabilities,validateOutputUrl:async()=>true});
 await assert.rejects(()=>blocked.preflight({requestHash:"a".repeat(64),plan:{durationSeconds:8}}),{code:"RUNWAY_TASK_BILLING_DISABLED"});
 const {adapter}=fixture();
 const result=await adapter.download({taskId:"provider-task-1",job,result:{status:"SUCCEEDED",outputUrls:["https://cdn.runway.example/output.mp4"]}});
 assert.equal(result.assetIds[0],"66666666-6666-4666-8666-666666666666");
});
test("routes authoritative cost resolution only to the selected adapter",async()=>{
 const {adapter}=fixture();
 const resolve=createRunwayAleph2ActualCostResolver({"runway:aleph2":adapter});
 const cost=await resolve({adapterId:"runway:aleph2",providerTaskId:"provider-task-1",job});
 assert.equal(cost.actualCostMicros,125000);
 await assert.rejects(()=>resolve({adapterId:"missing"}),{code:"VIDEO_TRANSFORM_COST_UNVERIFIED"});
});

test("rejects provider output outside the configured host allowlist and non-private ingestion receipts",async()=>{
 const {runwayAdapter}=fixture();
 const adapter=createRunwayAleph2TransformationAdapter({runwayAdapter,capabilities,validateOutputUrl:async()=>false,preflightQuote:async()=>({verified:true})});
 await assert.rejects(()=>adapter.download({taskId:"provider-task-1",job,result:{
  status:"SUCCEEDED",outputUrls:["https://untrusted.example/output.mp4"]
 }}),{code:"VIDEO_TRANSFORM_OUTPUT_URL_REJECTED"});
 runwayAdapter.ingestOutputs=async()=>({privateObjects:[{assetId:"66666666-6666-4666-8666-666666666666",ownerId:job.owner_id,projectId:job.project_id,objectPath:"bad/path",mediaType:"video/mp4",byteSize:100,sha256:"a".repeat(64),originalName:"output.mp4",private:false}]});
 const allowed=createRunwayAleph2TransformationAdapter({runwayAdapter,capabilities,validateOutputUrl:async()=>true,preflightQuote:async()=>({verified:true})});
 await assert.rejects(()=>allowed.download({taskId:"provider-task-1",job,result:{
  status:"SUCCEEDED",outputUrls:["https://cdn.runway.example/output.mp4"]
 }}),{code:"VIDEO_TRANSFORM_OUTPUT_INGESTION_FAILED"});
});


test("blocks PNG-sequence execution until the private archive and frame/audio publication path exists",async()=>{
 const {adapter}=fixture();
 await assert.rejects(
  ()=>adapter.preflight({requestHash:"c".repeat(64),plan:{durationSeconds:8,outputFormat:"png_sequence"}}),
  {code:"RUNWAY_ALEPH2_OUTPUT_FORMAT_UNSUPPORTED"}
 );
 await assert.rejects(
  ()=>adapter.submit({job,prepared:{sourceMetadata:{durationSeconds:8,fps:24,width:1920,height:1080}},
   signal:new AbortController().signal,request:{prompt:"Preserve the shot",durationSeconds:8,outputFormat:"png_sequence",
    sourceAsset:{id:"44444444-4444-4444-8444-444444444444"},keyframes:[]}}),
  {code:"RUNWAY_ALEPH2_OUTPUT_FORMAT_UNSUPPORTED"}
 );
});

test("provides a non-billable quote preflight bound to the approved request hash",async()=>{
 const {adapter,calls}=fixture();
 const quote=await adapter.preflight({requestHash:"a".repeat(64),plan:{id:"plan-1",durationSeconds:8}});
 assert.equal(quote.verified,true);assert.equal(quote.adapterId,"runway:aleph2");
 assert.equal(quote.model,"aleph2");assert.equal(quote.requestHash,"a".repeat(64));
 assert.equal(calls.some(x=>x[0]==="billing-ready"),true);
 assert.equal(quote.pricing,undefined);
});


test("builds the default public-price quote for the exact approved professional output",async()=>{
 const {runwayAdapter}=fixture();
 const adapter=createRunwayAleph2TransformationAdapter({
  runwayAdapter,capabilities,
  validateOutputUrl:async value=>new URL(value).hostname==="cdn.runway.example"
 });
 const quote=await adapter.preflight({
  requestHash:"b".repeat(64),
  plan:{durationSeconds:8,outputFormat:"prores"},
  sourceMetadata:{width:1920,height:1080}
 });
 assert.equal(quote.estimatedCostMicros,2640000);
 assert.equal(quote.pricing.credits,264);
 assert.equal(quote.pricing.outputFormat,"prores");
 assert.equal(quote.requestHash,"b".repeat(64));
});

test("resolves only owner-scoped source and keyframe buffers prepared by the Neon media boundary",async()=>{
 const resolve=createRunwayAleph2InputResolver();
 const prepared={sourceAsset:{ownerId:job.owner_id,projectId:job.project_id},
  sourceVideo:{buffer:Buffer.from("video"),filename:"source.mp4",mimeType:"video/mp4"},
  keyframes:[{assetId:"55555555-5555-4555-8555-555555555555",ownerId:job.owner_id,projectId:job.project_id,mediaType:"image/png",buffer:Buffer.from("frame"),filename:"frame.png",mimeType:"image/png",at:2}]};
 const result=await resolve({keyframes:[{assetId:"55555555-5555-4555-8555-555555555555",at:2}]},{prepared,job});
 assert.equal(result.sourceVideo,prepared.sourceVideo);assert.equal(result.keyframes[0].at,2);
 await assert.rejects(()=>resolve({keyframes:[]},{prepared:{...prepared,keyframes:[]},job:{}}),{code:"VIDEO_INPUT_ASSET_RESOLUTION_REQUIRED"});
 await assert.rejects(()=>resolve({keyframes:[{assetId:"55555555-5555-4555-8555-555555555555",at:3}]},{prepared,job}),
  {code:"VIDEO_TRANSFORM_KEYFRAME_PREPARATION_FAILED"});
});
