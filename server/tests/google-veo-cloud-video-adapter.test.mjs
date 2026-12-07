import test from "node:test";
import assert from "node:assert/strict";
import {createGoogleVeoCloudVideoAdapter} from "../google-veo-cloud-video-adapter.mjs";

const quote={available:true,estimatedUsd:0.4,currency:"USD",pricingVersion:"veo-card-v1"};
function adapter(overrides={}){
 const calls=[],costCalls=[];
 const instance=createGoogleVeoCloudVideoAdapter({
  projectId:"ev-staging-project",location:"us-central1",model:"veo-3.1-generate-001",
  outputStorageUri:"gs://ev-private-bucket/veo/staging/",enabled:true,allowRemote:true,
  getAccessToken:async()=>"short-lived-access-token",
  resolveGcsOutputUrl:async({uri})=>"https://storage.googleapis.com/"+uri.slice(5)+"?signed=1",
  resolveActualCost:async args=>{costCalls.push(args);return args.mode==="estimate"?quote:{amount:0.31,currency:"USD",evidenceReference:"veo:task-1:card-v1",pricingVersion:"veo-card-v1"};},
  ingestOutputs:async args=>({assets:[{assetId:"private-video-1"}],usage:args.task?.usage||null}),
  fetchImpl:async(url,options)=>{calls.push({url:String(url),options});return new Response(JSON.stringify(
   calls.length===1?{name:"projects/ev-staging-project/locations/us-central1/publishers/google/models/veo-3.1-generate-001/operations/op-123"}:
   {done:true,response:{videos:[{gcsUri:"gs://ev-private-bucket/veo/staging/output.mp4",durationSeconds:8}]}}
  ),{status:200,headers:{"content-type":"application/json"}});},
  outputHosts:["storage.googleapis.com"],
  ...overrides
 });
 return {instance,calls,costCalls};
}

test("Veo validates exact model input and computes quote from approved duration",async()=>{
 const {instance}=adapter();
 const prepared=await instance.prepareInput({provider:"google-veo",model:"veo-3.1-generate-001",requestHash:"a".repeat(64),providerInput:{prompt:"A cinematic mountain sunrise",durationSeconds:8,resolution:"720p",aspectRatio:"16:9"}});
 const preflight=await instance.preflight(prepared,{job:{estimated_cost:{amount:2}}});
 assert.equal(preflight.estimatedUsd,0.4);
 assert.equal(preflight.pricingVersion,"veo-card-v1");
 await assert.rejects(()=>instance.prepareInput({provider:"google-veo",model:"veo-3.1-generate-001",providerInput:{prompt:"x",durationSeconds:7}}),{code:"VIDEO_JOB_INPUT_INVALID"});
 const safety=await instance.prepareInput({provider:"google-veo",model:"veo-3.1-generate-001",providerInput:{
  prompt:"A calm family-friendly scene",durationSeconds:8,resolution:"720p",aspectRatio:"16:9",personGeneration:"disallow",seed:4294967295
 }});
 assert.equal(safety.providerInput.personGeneration,"disallow");
 await assert.rejects(()=>instance.prepareInput({provider:"google-veo",model:"veo-3.1-generate-001",providerInput:{
  prompt:"x",durationSeconds:8,personGeneration:"allow_all"
 }}),{code:"VIDEO_JOB_INPUT_INVALID"});
 await assert.rejects(()=>instance.prepareInput({provider:"google-veo",model:"veo-3.1-generate-001",providerInput:{
  prompt:"x",durationSeconds:8,seed:4294967296
 }}),{code:"VIDEO_JOB_INPUT_INVALID"});
});

test("Veo submits the requested sample count and aggregates actual billable output seconds",async()=>{
 const {instance,calls}=adapter({fetchImpl:async(url,options)=>{
  calls.push({url:String(url),options});
  return new Response(JSON.stringify(calls.length===1
   ?{name:"projects/ev-staging-project/locations/us-central1/publishers/google/models/veo-3.1-generate-001/operations/op-multi"}
   :{done:true,response:{videos:[
    {gcsUri:"gs://ev-private-bucket/veo/staging/output-1.mp4",durationSeconds:8},
    {gcsUri:"gs://ev-private-bucket/veo/staging/output-2.mp4",durationSeconds:8}
   ]}}),{status:200,headers:{"content-type":"application/json"}});
 }});
 const prepared=await instance.prepareInput({provider:"google-veo",model:"veo-3.1-generate-001",providerInput:{
  prompt:"A cinematic mountain sunrise",durationSeconds:8,resolution:"720p",aspectRatio:"16:9",sampleCount:2
 }});
 await instance.submit(prepared);
 assert.equal(JSON.parse(calls[0].options.body).parameters.sampleCount,2);
 const task=await instance.getStatus("projects/ev-staging-project/locations/us-central1/publishers/google/models/veo-3.1-generate-001/operations/op-multi");
 assert.equal(task.outputUrls.length,2);
 assert.equal(task.usage.outputCount,2);
 assert.equal(task.usage.clipDurationSeconds,8);
 assert.equal(task.usage.durationSeconds,16);
});

test("Veo submits a long-running Vertex operation and privately ingests signed GCS output",async()=>{
 const {instance,calls,costCalls}=adapter();
 const prepared=await instance.prepareInput({provider:"google-veo",model:"veo-3.1-generate-001",requestHash:"b".repeat(64),providerInput:{prompt:"A cinematic mountain sunrise",durationSeconds:8,resolution:"720p",aspectRatio:"16:9"}});
 const submitted=await instance.submit(prepared);
 assert.equal(submitted.status,"queued");
 assert.match(calls[0].url,/predictLongRunning$/);
 assert.equal(JSON.parse(calls[0].options.body).parameters.storageUri,"gs://ev-private-bucket/veo/staging/");
 assert.equal(JSON.parse(calls[0].options.body).parameters.personGeneration,"allow_adult");
 const task=await instance.getStatus(submitted.taskId);
 assert.equal(task.status,"succeeded");
 assert.ok(calls[1].url.endsWith("/models/veo-3.1-generate-001:fetchPredictOperation"));
 assert.equal(calls[1].options.method,"POST");
 assert.deepEqual(JSON.parse(calls[1].options.body),{operationName:submitted.taskId});
 assert.equal(task.usage.durationSeconds,8);
 assert.match(task.outputUrls[0],/^https:\/\/storage\.googleapis\.com\//);
 const ingested=await instance.ingestOutputs({task,providerTaskId:submitted.taskId});
 assert.equal(ingested.assets[0].assetId,"private-video-1");
 const cost=await instance.resolveActualCost({task,providerTaskId:submitted.taskId,job:{estimated_cost:{amount:2}},preflightQuote:{maximumProviderCostUsd:1.5,rateCardSnapshot:{version:"veo-card-v1"}}});
 assert.equal(cost.amount,0.31);
 assert.equal(costCalls.at(-1).maxProviderCostUsd,1.5);
});

test("Veo forwards an explicit disallow person-generation safety setting",async()=>{
 const {instance,calls}=adapter();
 const prepared=await instance.prepareInput({provider:"google-veo",model:"veo-3.1-generate-001",providerInput:{
  prompt:"A product-only studio scene",durationSeconds:8,resolution:"720p",aspectRatio:"16:9",personGeneration:"disallow"
 }});
 await instance.submit(prepared);
 assert.equal(JSON.parse(calls[0].options.body).parameters.personGeneration,"disallow");
});

test("Veo rejects operation resources outside the exact configured operations collection",async()=>{
 let calls=0;
 const {instance}=adapter({fetchImpl:async()=>{calls++;return Response.json({name:"projects/other-project/locations/us-central1/publishers/google/models/veo-3.1-generate-001/operations/op-123"});}});
 const prepared=await instance.prepareInput({provider:"google-veo",model:"veo-3.1-generate-001",providerInput:{
  prompt:"A cinematic mountain sunrise",durationSeconds:8,resolution:"720p",aspectRatio:"16:9"
 }});
 await assert.rejects(()=>instance.submit(prepared),{code:"VIDEO_PROVIDER_TASK_INVALID"});
 assert.equal(calls,1);
 await assert.rejects(()=>instance.getStatus("projects/ev-staging-project/locations/us-central1/publishers/google/models/veo-3.1-fast-generate-001/operations/op-123"),{code:"VIDEO_PROVIDER_TASK_INVALID"});
 await assert.rejects(()=>instance.getStatus("projects/ev-staging-project/locations/us-central1/models/evil"),{code:"VIDEO_PROVIDER_TASK_INVALID"});
 assert.equal(calls,1);
});

test("Veo refuses completed outputs outside its exact private GCS prefix before signing",async()=>{
 let signingCalls=0;
 const {instance}=adapter({
  resolveGcsOutputUrl:async()=>{signingCalls++;return "https://storage.googleapis.com/ev-private-bucket/veo/staging-evil/output.mp4";},
  fetchImpl:async()=>Response.json({done:true,response:{videos:[{gcsUri:"gs://ev-private-bucket/veo/staging-evil/output.mp4",durationSeconds:8}]}})
 });
 await assert.rejects(()=>instance.getStatus("projects/ev-staging-project/locations/us-central1/publishers/google/models/veo-3.1-generate-001/operations/op-123"),{code:"VIDEO_OUTPUT_URL_REJECTED"});
 assert.equal(signingCalls,0);
});

test("Veo rejects dot-segment GCS object paths inside the configured output prefix",async()=>{
 let signingCalls=0;
 const {instance}=adapter({
  resolveGcsOutputUrl:async()=>{signingCalls++;return "https://storage.googleapis.com/ev-private-bucket/other.mp4";},
  fetchImpl:async()=>Response.json({done:true,response:{videos:[{gcsUri:"gs://ev-private-bucket/veo/staging/../other.mp4",durationSeconds:8}]}})
 });
 await assert.rejects(()=>instance.getStatus("projects/ev-staging-project/locations/us-central1/publishers/google/models/veo-3.1-generate-001/operations/op-123"),{code:"VIDEO_OUTPUT_URL_REJECTED"});
 assert.equal(signingCalls,0);
});

test("Veo refuses non-allowlisted signed output URLs",async()=>{
 const {instance}=adapter({resolveGcsOutputUrl:async()=>"https://storage.googleapis.com.attacker.invalid/output.mp4"});
 const prepared=await instance.prepareInput({provider:"google-veo",model:"veo-3.1-generate-001",providerInput:{prompt:"x",durationSeconds:8,resolution:"720p",aspectRatio:"16:9"}});
 const submitted=await instance.submit(prepared);
 await assert.rejects(()=>instance.getStatus(submitted.taskId),{code:"VIDEO_OUTPUT_URL_REJECTED"});
});
