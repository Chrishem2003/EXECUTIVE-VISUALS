import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createNeonAleph2TransformationDependencies } from "../neon-aleph2-transformation-dependencies.mjs";

const ownerId="22222222-2222-4222-8222-222222222222";
const projectId="33333333-3333-4333-8333-333333333333";
const sourceAssetId="44444444-4444-4444-8444-444444444444";
const outputAssetId="66666666-6666-4666-8666-666666666666";
const providerTaskId="77777777-7777-4777-8777-777777777777";
const jobId="99999999-9999-4999-8999-999999999999";
const bytes=Buffer.from("private verified video bytes");
const sha=createHash("sha256").update(bytes).digest("hex");
const sourceMetadata={durationSeconds:8.01,frameRate:24,width:1920,height:1080};
const env={NEON_VIDEO_TRANSFORMATION_WORKER_ENABLED:"true",RUNWAY_ALEPH2_ENABLED:"true",RUNWAY_ALEPH2_ALLOW_REMOTE:"true",RUNWAY_API_USAGE_ENABLED:"true"};

function fixture(){
 const calls=[];
 const outputAsset={id:outputAssetId,ownerId,projectId,name:"generated.mp4",mediaType:"video/mp4",size:bytes.length,sha256:sha};
 const assets={
  async get({assetId}){calls.push(["asset.get",assetId]);return outputAsset;},
  async createSignedUrl({assetId}){calls.push(["asset.sign",assetId]);return{url:"https://private-storage.example/signed",asset:outputAsset};}
 };
 const runwayAdapter={
  provider:"runway",model:"aleph2",
  async assertActualCostReady(){calls.push(["billing.ready"]);return true;},
  async prepareInput(input,context){calls.push(["provider.prepare",input,context]);return{videoUri:"runway://ephemeral/source",keyframes:[]};},
  async submit(input){calls.push(["provider.submit",input]);return{taskId:providerTaskId,status:"queued",metadata:{submittedAt:"2026-12-09T18:45:12.345Z"}};},
  async getStatus(taskId){calls.push(["provider.poll",taskId]);return{taskId,status:"succeeded",outputUrls:["https://cdn.runway.example/output.mp4"]};},
  async ingestOutputs(args){calls.push(["provider.ingest",args]);return{privateObjects:[{
   assetId:outputAssetId,ownerId,projectId,objectPath:ownerId+"/"+projectId+"/"+outputAssetId+"/original.mp4",
   mediaType:"video/mp4",byteSize:bytes.length,sha256:sha,originalName:"generated.mp4",private:true
  }]};},
  async resolveActualCost(args){calls.push(["provider.actual-cost",args]);return{
   actualCostMicros:10000,currency:"USD",
   evidenceReference:"runway-api-tag-usage:"+args.submissionMetadata.usageTag+":aleph2:10000:"+"b".repeat(64)
  };}
 };
 const sourceResolver={async prepare(input,{job}){calls.push(["source.prepare",input,job]);return{
  sourceAsset:{id:sourceAssetId,ownerId,projectId,mediaType:"video/mp4",sha256:sha,byteSize:bytes.length,objectPath:ownerId+"/"+projectId+"/"+sourceAssetId+"/original.mp4",privateObjectVerified:true},
  sourceVideo:{buffer:bytes,filename:"source.mp4",mimeType:"video/mp4"},keyframes:[],sourceMetadata
 };}};
 const storage={bucket:"executive-visuals-media",endpoint:"https://private-storage.example/",
  async upload(path,payload,type){calls.push(["storage.upload",path,payload.length,type]);return{bucket:this.bucket,path,size:payload.length,sha256:createHash("sha256").update(payload).digest("hex"),contentType:type};},
  async verifyObject(path,expected){calls.push(["storage.verify",path,expected]);return{
   bucket:this.bucket,path,size:expected.expectedSize,sha256:expected.expectedSha256,contentType:expected.contentType
  };}};
 let workflowRegistered=false,registeredMetadata=null;
 const workflowAssets={
  async register(args){calls.push(["workflow.register",args]);workflowRegistered=true;registeredMetadata=args.metadata;return{assetId:outputAssetId,replayed:false};},
  async get(){return workflowRegistered?{id:outputAssetId,ownerId,projectId,state:"ready",objectPath:ownerId+"/"+projectId+"/"+outputAssetId+"/original.mp4",sha256:sha,byteSize:bytes.length,mediaType:"video/mp4",metadata:registeredMetadata}:null;}
 };
 const financials={async settleJob(args){calls.push(["financials.settle",args]);return{balance:900,replayed:false};}};
 const provider={assets,storage,transformation:{runwayAdapter,sourceResolver,validateOutputUrl:async()=>true},
  async authorizeJob(){calls.push(["authorize-job"]);return true;},
  async authorizeSubmit(){calls.push(["authorize-submit"]);return true;}};
 const fetchImpl=async()=>new Response(bytes,{status:200,headers:{"content-type":"video/mp4","content-length":String(bytes.length)}});
 const execFileImpl=(binary,args,options,callback)=>{
  calls.push(["exec",binary,args]);
  if(binary==="ffprobe")callback(null,JSON.stringify({format:{duration:"8"},streams:[{
   codec_type:"video",width:1920,height:1080,nb_read_frames:"192",avg_frame_rate:"24/1"
  },{codec_type:"audio",sample_rate:"48000"}]}),"");
  else if(args.some(value=>String(value).includes("blackdetect")))callback(null,"",
   "black_start:1.0 black_end:2.2 black_duration:1.2\n"+
   "freeze_start:3.0 freeze_end:5.5 freeze_duration:2.5\n"+
   "silence_start:4.0\nsilence_end:6.5 | silence_duration:2.5\n"+
   "Number of samples clipped: 2\nPeak level dB: -0.5\nRMS level dB: -12.0\n"+
   "I: -16.0 LUFS\nTrue peak: Peak: -0.7 dBFS");
  else if(args.some(value=>String(value).includes("signalstats")))callback(null,"",
   "[Parsed_metadata] frame:0 pts:0 pts_time:0.000\n[Parsed_metadata] lavfi.signalstats.YAVG=40\n[Parsed_metadata] lavfi.signalstats.SATAVG=40\n[Parsed_metadata] lavfi.signalstats.UAVG=128\n[Parsed_metadata] lavfi.signalstats.VAVG=128\n"+
   "[Parsed_metadata] frame:1 pts:5625 pts_time:0.125\n[Parsed_metadata] lavfi.signalstats.YAVG=100\n[Parsed_metadata] lavfi.signalstats.SATAVG=70\n[Parsed_metadata] lavfi.signalstats.UAVG=158\n[Parsed_metadata] lavfi.signalstats.VAVG=128\n"+
   "[Parsed_metadata] frame:2 pts:11250 pts_time:0.250\n[Parsed_metadata] lavfi.signalstats.YAVG=42\n[Parsed_metadata] lavfi.signalstats.SATAVG=41\n[Parsed_metadata] lavfi.signalstats.UAVG=128\n[Parsed_metadata] lavfi.signalstats.VAVG=128\n"+
   "[Parsed_metadata] frame:3 pts:16875 pts_time:0.375\n[Parsed_metadata] lavfi.signalstats.YAVG=102\n[Parsed_metadata] lavfi.signalstats.SATAVG=72\n[Parsed_metadata] lavfi.signalstats.UAVG=158\n[Parsed_metadata] lavfi.signalstats.VAVG=128");
  else callback(null,"","");
 };
 return{calls,assets,runwayAdapter,sourceResolver,storage,workflowAssets,financials,provider,fetchImpl,execFileImpl};
}

test("Aleph 2.0 composition is explicitly default-off and requires the canonical runtime resources",async()=>{
 const f=fixture();
 await assert.rejects(()=>createNeonAleph2TransformationDependencies({...f,env:{...env,NEON_VIDEO_TRANSFORMATION_WORKER_ENABLED:"false"}}),/default-off/);
 await assert.rejects(()=>createNeonAleph2TransformationDependencies({env,pool:{query:async()=>({rows:[]})}}),/canonical runtime repositories/);
});

test("composes source preparation, Aleph 2.0 adapter and separate owner/submit authorization",async()=>{
 const f=fixture();
 const deps=await createNeonAleph2TransformationDependencies({...f,env,pool:{query:async()=>({rows:[]})},
  storage:f.storage,queue:{},plans:{},tasks:{},workflowAssets:f.workflowAssets,financials:f.financials,
  quoteCustomerCredits:()=>100,provider:f.provider,workerId:"worker-aleph2"});
 assert.equal(deps.adapters.length,1);
 assert.equal(deps.adapters[0].id,"runway:aleph2");
 const prepared=await deps.mediaIO.prepareInput({ownerId,projectId,sourceAssetId,keyframes:[]});
 assert.equal(prepared.sourceAsset.id,sourceAssetId);
 assert.equal(f.calls.find(x=>x[0]==="source.prepare")[1].model,"aleph2");
 assert.equal(await deps.authorizeJob({ownerId,projectId}),true);
 assert.equal(await deps.authorizeSubmit({ownerId,projectId}),true);
 assert.equal(f.calls.some(x=>x[0]==="authorize-job"),true);
 assert.equal(f.calls.some(x=>x[0]==="authorize-submit"),true);
 const submitted=await deps.adapters[0].submit({job:{owner_id:ownerId,project_id:projectId},prepared,
  signal:new AbortController().signal,idempotencyKey:"task-id",request:{prompt:"Replace the background",durationSeconds:9,
   sourceAsset:{id:sourceAssetId},keyframes:[]}});
 assert.equal(submitted.taskId,providerTaskId);
 assert.equal(f.calls.some(x=>x[0]==="provider.submit"),true);
});


test("private media signed URLs must remain on the configured Neon storage origin",async()=>{
 const f=fixture();
 let fetchCalls=0;
 f.assets.createSignedUrl=async({assetId})=>({url:"https://attacker.example/steal",asset:{
  id:assetId,ownerId,projectId,name:"generated.mp4",mediaType:"video/mp4",size:bytes.length,sha256:sha
 }});
 const fetchImpl=async()=>{fetchCalls++;return new Response(bytes,{status:200,headers:{
  "content-type":"video/mp4","content-length":String(bytes.length)
 }});};
 const deps=await createNeonAleph2TransformationDependencies({...f,fetchImpl,env,pool:{query:async()=>({rows:[]})},
  storage:f.storage,queue:{},plans:{},tasks:{},workflowAssets:f.workflowAssets,financials:f.financials,
  quoteCustomerCredits:()=>100,provider:f.provider,workerId:"worker-aleph2"});
 await assert.rejects(()=>deps.visualQa.inspect({
  ownerId,projectId,jobId,planId:"88888888-8888-4888-8888-888888888888",
  taskId:"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",providerTaskId,requestHash:sha,
  request:{preservation:[]},source:{id:sourceAssetId},
  output:{privateObjects:[{assetId:outputAssetId,ownerId,projectId,objectPath:ownerId+"/"+projectId+"/"+outputAssetId+"/original.mp4",
   mediaType:"video/mp4",byteSize:bytes.length,sha256:sha,private:true}]}
 }),error=>error?.code==="VIDEO_TRANSFORM_SOURCE_INVALID");
 assert.equal(fetchCalls,0,"off-origin signed media URLs must be rejected before any request");
});

test("Aleph 2.0 composition rejects provider and publication storage endpoint drift",async()=>{
 const f=fixture();
 f.provider.storage={endpoint:"https://other-storage.example/"};
 await assert.rejects(()=>createNeonAleph2TransformationDependencies({...f,env,pool:{query:async()=>({rows:[]})},
  storage:f.storage,queue:{},plans:{},tasks:{},workflowAssets:f.workflowAssets,financials:f.financials,
  quoteCustomerCredits:()=>100,provider:f.provider,workerId:"worker-aleph2"}),
  error=>error?.code==="VIDEO_TRANSFORM_STORAGE_NOT_READY");
});

test("Aleph 2.0 refuses a second storage client even when it points at the same endpoint",async()=>{
 const f=fixture();
 const duplicateStorage={...f.storage};
 assert.equal(duplicateStorage.endpoint,f.storage.endpoint);
 await assert.rejects(()=>createNeonAleph2TransformationDependencies({...f,env,pool:{query:async()=>({rows:[]})},
  storage:duplicateStorage,queue:{},plans:{},tasks:{},workflowAssets:f.workflowAssets,financials:f.financials,
  quoteCustomerCredits:()=>100,provider:f.provider,workerId:"worker-aleph2"}),
  error=>error?.code==="VIDEO_TRANSFORM_STORAGE_NOT_READY");
 assert.equal(f.calls.some(call=>call[0]==="provider.submit"),false);
});

test("source preparation accepts only the canonical owner/project/asset private path",async()=>{
 const f=fixture();
 f.sourceResolver.prepare=async(input,{job})=>({
  sourceAsset:{id:sourceAssetId,ownerId,projectId,mediaType:"video/mp4",sha256:sha,byteSize:bytes.length,
   objectPath:projectId+"/"+sourceAssetId+"/original.mp4",privateObjectVerified:true},
  sourceVideo:{buffer:bytes,filename:"source.mp4",mimeType:"video/mp4"},keyframes:[],sourceMetadata
 });
 const deps=await createNeonAleph2TransformationDependencies({...f,env,pool:{query:async()=>({rows:[]})},
  storage:f.storage,queue:{},plans:{},tasks:{},workflowAssets:f.workflowAssets,financials:f.financials,
  quoteCustomerCredits:()=>100,provider:f.provider,workerId:"worker-aleph2"});
 await assert.rejects(()=>deps.mediaIO.prepareInput({ownerId,projectId,sourceAssetId,keyframes:[]}),
  error=>error?.code==="VIDEO_TRANSFORM_SOURCE_INVALID");
});

test("source preparation rejects traversal, empty and backslash private path segments",async()=>{
 for(const objectPath of [
  ownerId+"/"+projectId+"/"+sourceAssetId+"/../other/original.mp4",
  ownerId+"/"+projectId+"/"+sourceAssetId+"//original.mp4",
  ownerId+"/"+projectId+"/"+sourceAssetId+"/\\\\other/original.mp4"
 ]){
  const f=fixture();
  f.sourceResolver.prepare=async()=>({
   sourceAsset:{id:sourceAssetId,ownerId,projectId,mediaType:"video/mp4",sha256:sha,byteSize:bytes.length,
    objectPath,privateObjectVerified:true},
   sourceVideo:{buffer:bytes,filename:"source.mp4",mimeType:"video/mp4"},keyframes:[],sourceMetadata
  });
  const deps=await createNeonAleph2TransformationDependencies({...f,env,pool:{query:async()=>({rows:[]})},
   storage:f.storage,queue:{},plans:{},tasks:{},workflowAssets:f.workflowAssets,financials:f.financials,
   quoteCustomerCredits:()=>100,provider:f.provider,workerId:"worker-aleph2"});
  await assert.rejects(()=>deps.mediaIO.prepareInput({ownerId,projectId,sourceAssetId,keyframes:[]}),
   error=>error?.code==="VIDEO_TRANSFORM_SOURCE_INVALID");
 }
});

test("private output publication copies to canonical owner/project storage and registers workflow asset",async()=>{
 const f=fixture();
 const deps=await createNeonAleph2TransformationDependencies({...f,env,pool:{query:async()=>({rows:[]})},
  storage:f.storage,queue:{},plans:{},tasks:{},workflowAssets:f.workflowAssets,financials:f.financials,
  quoteCustomerCredits:()=>100,provider:f.provider,workerId:"worker-aleph2"});
 const output={privateObjects:[{assetId:outputAssetId,ownerId,projectId,
  objectPath:ownerId+"/"+projectId+"/"+outputAssetId+"/original.mp4",mediaType:"video/mp4",byteSize:bytes.length,
  sha256:sha,originalName:"generated.mp4",private:true}]};
 const qa=await deps.visualQa.inspect({source:{id:sourceAssetId},request:{preservation:["source_audio"]},output,ownerId,projectId,
  jobId:"99999999-9999-4999-8999-999999999999",planId:"88888888-8888-4888-8888-888888888888",
  taskId:"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",providerTaskId,requestHash:sha});
 const taskId="aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
 const providerEvidence="runway-api-tag-usage:evjob:"+jobId+":aleph2:20000:"+"b".repeat(64);
 const published=await deps.mediaIO.publish({ownerId,projectId,sourceAssetId,output,idempotencyKey:taskId,
  metadata:{jobId:"99999999-9999-4999-8999-999999999999",transformationPlanId:"88888888-8888-4888-8888-888888888888",
   taskId,providerTaskId,requestHash:sha,qaEvidenceId:qa.evidenceId,qaEvidence:qa,costEvidenceId:providerEvidence}});
 assert.equal(published.private,true);
 assert.equal(published.objectPath,ownerId+"/"+projectId+"/"+outputAssetId+"/original.mp4");
 assert.equal(f.calls.some(x=>x[0]==="workflow.register"),true);
 const registration=f.calls.find(x=>x[0]==="workflow.register")[1];
 assert.equal(registration.metadata.jobId,"99999999-9999-4999-8999-999999999999");
 assert.equal(registration.metadata.qaEvidence.evidenceId,qa.evidenceId);
 assert.equal(registration.metadata.qaEvidence.evidence.qualityReport.status,"review");
 assert.equal(f.calls.some(x=>x[0]==="storage.upload"),true);
 const storageVerification=f.calls.find(x=>x[0]==="storage.verify");
 assert.deepEqual(storageVerification.slice(1),[ownerId+"/"+projectId+"/"+outputAssetId+"/original.mp4",
  {expectedSize:bytes.length,expectedSha256:sha,contentType:"video/mp4"}]);
});

test("private output publication rejects legacy project-only object paths",async()=>{
 const f=fixture();
 const deps=await createNeonAleph2TransformationDependencies({...f,env,pool:{query:async()=>({rows:[]})},
  storage:f.storage,queue:{},plans:{},tasks:{},workflowAssets:f.workflowAssets,financials:f.financials,
  quoteCustomerCredits:()=>100,provider:f.provider,workerId:"worker-aleph2"});
 const taskId="aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
 const jobId="99999999-9999-4999-8999-999999999999";
 const planId="88888888-8888-4888-8888-888888888888";
 const output={privateObjects:[{assetId:outputAssetId,ownerId,projectId,
  objectPath:projectId+"/"+outputAssetId+"/original.mp4",mediaType:"video/mp4",byteSize:bytes.length,
  sha256:sha,originalName:"generated.mp4",private:true}]};
 const qa=await deps.visualQa.inspect({source:{id:sourceAssetId},request:{preservation:["source_audio"]},output,ownerId,projectId,
  jobId,planId,taskId,providerTaskId,requestHash:sha});
 await assert.rejects(()=>deps.mediaIO.publish({ownerId,projectId,sourceAssetId,output,idempotencyKey:taskId,
  metadata:{jobId,transformationPlanId:planId,taskId,providerTaskId,requestHash:sha,
   qaEvidenceId:qa.evidenceId,qaEvidence:qa,
   costEvidenceId:"runway-api-tag-usage:evjob:"+jobId+":aleph2:20000:"+"b".repeat(64)}}),
  {code:"VIDEO_TRANSFORM_PUBLICATION_INVALID"});
 assert.equal(f.calls.some(x=>x[0]==="workflow.register"),false,
  "legacy project-only provider paths must never be promoted into canonical customer assets");
 output.privateObjects[0].objectPath=ownerId+"/"+projectId+"/"+outputAssetId+"/../other/original.mp4";
 await assert.rejects(()=>deps.mediaIO.publish({ownerId,projectId,sourceAssetId,output,idempotencyKey:taskId,
  metadata:{jobId,transformationPlanId:planId,taskId,providerTaskId,requestHash:sha,
   qaEvidenceId:qa.evidenceId,qaEvidence:qa,
   costEvidenceId:"runway-api-tag-usage:evjob:"+jobId+":aleph2:20000:"+"b".repeat(64)}}),
  {code:"VIDEO_TRANSFORM_PUBLICATION_INVALID"});
 assert.equal(f.calls.some(x=>x[0]==="workflow.register"),false,
  "traversal paths must never be promoted into canonical customer assets");
});

test("technical QA requires FFprobe metadata and a complete FFmpeg decode",async()=>{
 const f=fixture();
 const deps=await createNeonAleph2TransformationDependencies({...f,env,pool:{query:async()=>({rows:[]})},
  storage:f.storage,queue:{},plans:{},tasks:{},workflowAssets:f.workflowAssets,financials:f.financials,
  quoteCustomerCredits:()=>100,provider:f.provider,workerId:"worker-aleph2"});
 const output={privateObjects:[{assetId:outputAssetId,ownerId,projectId,
  objectPath:ownerId+"/"+projectId+"/"+outputAssetId+"/original.mp4",mediaType:"video/mp4",byteSize:bytes.length,
  sha256:sha,originalName:"generated.mp4",private:true}]};
 const qa=await deps.visualQa.inspect({source:{id:sourceAssetId},request:{preservation:["source_audio"]},output,ownerId,projectId,
  jobId:"99999999-9999-4999-8999-999999999999",planId:"88888888-8888-4888-8888-888888888888",
  taskId:"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",providerTaskId,requestHash:sha});
 assert.equal(qa.passed,true);
 assert.equal(qa.status,"review");
 assert.ok(qa.warnings.length>=7);
 assert.ok(qa.evidence.qualityReport.findings.some(item=>item.code==="SUSTAINED_BLACK_FRAME"));
 assert.ok(qa.evidence.qualityReport.findings.some(item=>item.code==="FROZEN_VIDEO_INTERVAL"));
 assert.ok(qa.evidence.qualityReport.findings.some(item=>item.code==="SUSTAINED_SILENCE"));
 assert.ok(qa.evidence.qualityReport.findings.some(item=>item.code==="AUDIO_CLIPPING"));
 assert.ok(qa.evidence.qualityReport.signalAnalysis.performed.includes("black-frame-detection"));
 assert.ok(qa.evidence.qualityReport.signalAnalysis.performed.includes("audio-metrics"));
 assert.ok(qa.evidence.qualityReport.signalAnalysis.performed.includes("temporal-signalstats-8fps"));
 assert.ok(qa.evidence.qualityReport.signalAnalysis.temporalLumaFindings.some(item=>item.code==="ALTERNATING_LUMINANCE_INSTABILITY"));
 assert.ok(qa.evidence.qualityReport.signalAnalysis.temporalColorFindings.some(item=>item.code==="ALTERNATING_SATURATION_INSTABILITY"));
 assert.equal(qa.evidence.qualityReport.signalAnalysis.temporalLumaSampleCount,4);
 assert.match(qa.evidenceId,/^aleph2-qa:[a-f0-9]{64}$/);
 assert.equal(f.calls.filter(x=>x[0]==="exec"&&x[1]==="ffmpeg").length,3);
});

test("actual-cost composition maps the durable succeeded task into the API-project tagged usage contract",async()=>{
 const f=fixture();
 const deps=await createNeonAleph2TransformationDependencies({...f,env,pool:{query:async()=>({rows:[]})},
  storage:f.storage,queue:{},plans:{},tasks:{},workflowAssets:f.workflowAssets,financials:f.financials,
  quoteCustomerCredits:()=>100,provider:f.provider,workerId:"worker-aleph2"});
 const submittedAt="2026-12-09T18:45:12.345Z";
 const result=await deps.resolveActualCost({adapterId:"runway:aleph2",providerTaskId,
  result:{taskId:providerTaskId,status:"succeeded"},job:{id:jobId},
  task:{provider:"runway",model:"aleph2",providerTaskId,providerSubmittedAt:submittedAt},
  providerSubmittedAt:submittedAt});
 assert.deepEqual(result,{actualCostMicros:10000,currency:"USD",
  evidenceId:"runway-api-tag-usage:evjob:"+jobId+":aleph2:10000:"+"b".repeat(64)});
 const call=f.calls.find(item=>item[0]==="provider.actual-cost")[1];
 assert.deepEqual(call.input,{provider:"runway",model:"aleph2"});
 assert.deepEqual(call.task,{provider:"runway",model:"aleph2",taskId:providerTaskId,status:"succeeded"});
 assert.deepEqual(call.submissionMetadata,{submittedAt,usageTag:"evjob:"+jobId});
});

test("actual-cost composition rejects task identity, timestamp, price and usage-evidence mismatches",async()=>{
 const submittedAt="2026-12-09T18:45:12.345Z";
 const base={adapterId:"runway:aleph2",providerTaskId,result:{taskId:providerTaskId,status:"succeeded"},job:{id:jobId},
  task:{provider:"runway",model:"aleph2",providerTaskId,providerSubmittedAt:submittedAt},providerSubmittedAt:submittedAt};
 for(const patch of [
  {adapterId:"runway:other"},
  {result:{taskId:sourceAssetId,status:"succeeded"}},
  {result:{taskId:providerTaskId,status:"running"}},
  {task:{provider:"other",model:"aleph2",providerTaskId,providerSubmittedAt:submittedAt}},
  {providerSubmittedAt:"2026-12-09T18:45:12.346Z"}
 ]){
  const f=fixture();
  const deps=await createNeonAleph2TransformationDependencies({...f,env,pool:{query:async()=>({rows:[]})},
   storage:f.storage,queue:{},plans:{},tasks:{},workflowAssets:f.workflowAssets,financials:f.financials,
   quoteCustomerCredits:()=>100,provider:f.provider,workerId:"worker-aleph2"});
  await assert.rejects(deps.resolveActualCost({...base,...patch}),error=>error.code==="VIDEO_TRANSFORM_COST_UNVERIFIED");
 }
 for(const patch of [
  {actualCostMicros:-1},
  {evidenceReference:"runway-usage-evidence"},
  {actualCostMicros:10001},
  {currency:"EUR"},
  {evidenceReference:"runway-api-tag-usage:evjob:88888888-8888-4888-8888-888888888888:aleph2:10000:"+"b".repeat(64)}
 ]){
  const f=fixture();
  const original=f.runwayAdapter.resolveActualCost;
  f.runwayAdapter.resolveActualCost=async args=>({...await original(args),...patch});
  const deps=await createNeonAleph2TransformationDependencies({...f,env,pool:{query:async()=>({rows:[]})},
   storage:f.storage,queue:{},plans:{},tasks:{},workflowAssets:f.workflowAssets,financials:f.financials,
   quoteCustomerCredits:()=>100,provider:f.provider,workerId:"worker-aleph2"});
  await assert.rejects(deps.resolveActualCost(base),error=>error.code==="VIDEO_TRANSFORM_COST_UNVERIFIED");
 }
});

test("settlement uses exact provider task evidence and the existing Neon credit ledger",async()=>{
 const f=fixture();
 const deps=await createNeonAleph2TransformationDependencies({...f,env,pool:{query:async()=>({rows:[]})},
  storage:f.storage,queue:{},plans:{},tasks:{},workflowAssets:f.workflowAssets,financials:f.financials,
  quoteCustomerCredits:({currency,amountMicros})=>currency==="USD"?Math.ceil(amountMicros/10000):0,
  provider:f.provider,workerId:"worker-aleph2"});
 const result=await deps.settleCustomerCredits({ownerId,jobId,taskId:"55555555-5555-4555-8555-555555555555",
  providerTaskId,costEvidenceId:"runway-api-tag-usage:evjob:"+jobId+":aleph2:20000:"+"b".repeat(64),
  actualCostMicros:20000,currency:"USD",idempotencyKey:"video-transformation:internal-task"});
 assert.equal(result.settled,true);
 const settlement=f.calls.find(x=>x[0]==="financials.settle")[1];
 assert.equal(settlement.provider,"runway");
 assert.equal(settlement.actualCredits,2);
 assert.equal(settlement.evidence.evidenceId,providerTaskId);
 assert.equal(settlement.evidence.evidenceReference,"runway-api-tag-usage:evjob:"+jobId+":aleph2:20000:"+"b".repeat(64));
});


test("private output publication refuses registration when canonical storage read-back verification fails",async()=>{
 const f=fixture();
 f.storage.verifyObject=async(path,expected)=>{f.calls.push(["storage.verify",path,expected]);return false;};
 const deps=await createNeonAleph2TransformationDependencies({...f,env,pool:{query:async()=>({rows:[]})},
  storage:f.storage,queue:{},plans:{},tasks:{},workflowAssets:f.workflowAssets,financials:f.financials,
  quoteCustomerCredits:()=>100,provider:f.provider,workerId:"worker-aleph2"});
 const taskId="aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
 const jobId="99999999-9999-4999-8999-999999999999";
 const planId="88888888-8888-4888-8888-888888888888";
 const output={privateObjects:[{assetId:outputAssetId,ownerId,projectId,
  objectPath:ownerId+"/"+projectId+"/"+outputAssetId+"/original.mp4",mediaType:"video/mp4",byteSize:bytes.length,
  sha256:sha,originalName:"generated.mp4",private:true}]};
 const qaEvidence={passed:true,evidenceId:"aleph2-qa:verified",evidence:{
  ownerId,projectId,jobId,planId,taskId,providerTaskId,requestHash:sha,sourceAssetId,
  outputAssetId,sha256:sha,byteSize:bytes.length,mediaType:"video/mp4",qualityReport:{status:"review"}
 }};
 const costEvidenceId="runway-api-tag-usage:evjob:"+jobId+":aleph2:20000:"+"b".repeat(64);
 await assert.rejects(deps.mediaIO.publish({ownerId,projectId,sourceAssetId,output,idempotencyKey:taskId,
  metadata:{jobId,transformationPlanId:planId,taskId,providerTaskId,requestHash:sha,
   qaEvidenceId:qaEvidence.evidenceId,qaEvidence,costEvidenceId}}),
  error=>error.code==="VIDEO_TRANSFORM_PUBLICATION_INVALID");
 assert.equal(f.calls.some(x=>x[0]==="workflow.register"),false,"unverified private bytes must never be registered as a ready asset");
});

test("private output publication rejects every mismatched structured storage verification receipt",async()=>{
 const invalidReceipts=[
  {bucket:"production-media",path:"PATH",size:bytes.length,sha256:sha,contentType:"video/mp4"},
  {bucket:"executive-visuals-media",path:"wrong/path",size:bytes.length,sha256:sha,contentType:"video/mp4"},
  {bucket:"executive-visuals-media",path:"PATH",size:bytes.length+1,sha256:sha,contentType:"video/mp4"},
  {bucket:"executive-visuals-media",path:"PATH",size:bytes.length,sha256:"f".repeat(64),contentType:"video/mp4"},
  {bucket:"executive-visuals-media",path:"PATH",size:bytes.length,sha256:sha,contentType:"application/octet-stream"},
  true
 ];
 for(const invalid of invalidReceipts){
  const f=fixture();
  f.storage.verifyObject=async(path,expected)=>{
   f.calls.push(["storage.verify",path,expected]);
   if(invalid===true)return true;
   return {...invalid,path:invalid.path==="PATH"?path:invalid.path};
  };
  const deps=await createNeonAleph2TransformationDependencies({...f,env,pool:{query:async()=>({rows:[]})},
   storage:f.storage,queue:{},plans:{},tasks:{},workflowAssets:f.workflowAssets,financials:f.financials,
   quoteCustomerCredits:()=>100,provider:f.provider,workerId:"worker-aleph2"});
  const taskId="aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  const jobId="99999999-9999-4999-8999-999999999999";
  const planId="88888888-8888-4888-8888-888888888888";
  const output={privateObjects:[{assetId:outputAssetId,ownerId,projectId,
   objectPath:ownerId+"/"+projectId+"/"+outputAssetId+"/original.mp4",mediaType:"video/mp4",byteSize:bytes.length,
   sha256:sha,originalName:"generated.mp4",private:true}]};
  const qaEvidence={passed:true,evidenceId:"aleph2-qa:verified",evidence:{
   ownerId,projectId,jobId,planId,taskId,providerTaskId,requestHash:sha,sourceAssetId,
   outputAssetId,sha256:sha,byteSize:bytes.length,mediaType:"video/mp4",qualityReport:{status:"review"}
  }};
  const costEvidenceId="runway-api-tag-usage:evjob:"+jobId+":aleph2:20000:"+"b".repeat(64);
  await assert.rejects(deps.mediaIO.publish({ownerId,projectId,sourceAssetId,output,idempotencyKey:taskId,
   metadata:{jobId,transformationPlanId:planId,taskId,providerTaskId,requestHash:sha,
    qaEvidenceId:qaEvidence.evidenceId,qaEvidence,costEvidenceId}}),
   error=>error.code==="VIDEO_TRANSFORM_PUBLICATION_INVALID");
  assert.equal(f.calls.some(x=>x[0]==="workflow.register"),false);
 }
});


test("private output publication rejects mismatched upload receipts before readback or workflow registration",async()=>{
 const invalidReceipts=[
  {bucket:"production-media",path:"PATH",size:bytes.length,sha256:sha,contentType:"video/mp4"},
  {bucket:"executive-visuals-media",path:"wrong/path",size:bytes.length,sha256:sha,contentType:"video/mp4"},
  {bucket:"executive-visuals-media",path:"PATH",size:bytes.length+1,sha256:sha,contentType:"video/mp4"},
  {bucket:"executive-visuals-media",path:"PATH",size:bytes.length,sha256:sha,contentType:"application/octet-stream"},
  {bucket:"executive-visuals-media",path:"PATH",size:bytes.length,sha256:"f".repeat(64),contentType:"video/mp4"},
  {bucket:"executive-visuals-media",path:"PATH",size:bytes.length,contentType:"video/mp4"},
  true,
  null
 ];
 for(const invalid of invalidReceipts){
  const f=fixture();
  f.storage.upload=async(path,payload,type)=>{
   f.calls.push(["storage.upload",path,payload.length,type]);
   if(invalid===true||invalid===null)return invalid;
   return {...invalid,path:invalid.path==="PATH"?path:invalid.path};
  };
  const deps=await createNeonAleph2TransformationDependencies({...f,env,pool:{query:async()=>({rows:[]})},
   storage:f.storage,queue:{},plans:{},tasks:{},workflowAssets:f.workflowAssets,financials:f.financials,
   quoteCustomerCredits:()=>100,provider:f.provider,workerId:"worker-aleph2"});
  const taskId="aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  const jobId="99999999-9999-4999-8999-999999999999";
  const planId="88888888-8888-4888-8888-888888888888";
  const output={privateObjects:[{assetId:outputAssetId,ownerId,projectId,
   objectPath:ownerId+"/"+projectId+"/"+outputAssetId+"/original.mp4",mediaType:"video/mp4",byteSize:bytes.length,
   sha256:sha,originalName:"generated.mp4",private:true}]};
  const qaEvidence={passed:true,evidenceId:"aleph2-qa:verified",evidence:{
   ownerId,projectId,jobId,planId,taskId,providerTaskId,requestHash:sha,sourceAssetId,
   outputAssetId,sha256:sha,byteSize:bytes.length,mediaType:"video/mp4",qualityReport:{status:"review"}
  }};
  const costEvidenceId="runway-api-tag-usage:evjob:"+jobId+":aleph2:20000:"+"b".repeat(64);
  await assert.rejects(deps.mediaIO.publish({ownerId,projectId,sourceAssetId,output,idempotencyKey:taskId,
   metadata:{jobId,transformationPlanId:planId,taskId,providerTaskId,requestHash:sha,
    qaEvidenceId:qaEvidence.evidenceId,qaEvidence,costEvidenceId}}),
   error=>error.code==="VIDEO_TRANSFORM_PUBLICATION_INVALID");
  assert.equal(f.calls.some(x=>x[0]==="storage.verify"),false,"unverified upload receipt must stop before readback");
  assert.equal(f.calls.some(x=>x[0]==="workflow.register"),false,"unverified upload must never register a ready asset");
 }
});

test("optional signal-analysis failure is recorded as unknown rather than a clean quality pass",async()=>{
 const f=fixture();
 const original=f.execFileImpl;
 f.execFileImpl=(binary,args,options,callback)=>{
  if(args.some(value=>String(value).includes("blackdetect"))){callback(Object.assign(new Error("filter unavailable"),{code:1}),"","filter unavailable");return;}
  original(binary,args,options,callback);
 };
 const deps=await createNeonAleph2TransformationDependencies({...f,env,pool:{query:async()=>({rows:[]})},
  storage:f.storage,queue:{},plans:{},tasks:{},workflowAssets:f.workflowAssets,financials:f.financials,
  quoteCustomerCredits:()=>100,provider:f.provider,workerId:"worker-aleph2"});
 const output={privateObjects:[{assetId:outputAssetId,ownerId,projectId,
  objectPath:ownerId+"/"+projectId+"/"+outputAssetId+"/original.mp4",mediaType:"video/mp4",byteSize:bytes.length,
  sha256:sha,originalName:"generated.mp4",private:true}]};
 const qa=await deps.visualQa.inspect({source:{id:sourceAssetId},request:{preservation:["source_audio"]},output,ownerId,projectId,
  jobId,planId:"88888888-8888-4888-8888-888888888888",
  taskId:"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",providerTaskId,requestHash:sha});
 assert.equal(qa.passed,true);
 assert.equal(qa.status,"review");
 assert.ok(qa.evidence.qualityReport.findings.some(item=>item.code==="SIGNAL_ANALYSIS_UNAVAILABLE"&&item.check==="black-frame-detection"));
 assert.ok(qa.evidence.qualityReport.findings.some(item=>item.code==="SIGNAL_ANALYSIS_UNAVAILABLE"&&item.check==="freeze-detection"));
});
