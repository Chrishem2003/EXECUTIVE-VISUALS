import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { createHash } from "node:crypto";
import { createNeonAleph2TransformationDependencies } from "../neon-aleph2-transformation-dependencies.mjs";

const ownerId="22222222-2222-4222-8222-222222222222";
const projectId="33333333-3333-4333-8333-333333333333";
const sourceAssetId="44444444-4444-4444-8444-444444444444";
const outputAssetId="66666666-6666-4666-8666-666666666666";
const providerTaskId="77777777-7777-4777-8777-777777777777";
const bytes=Buffer.from("private verified video bytes");
const sha=createHash("sha256").update(bytes).digest("hex");
const sourceMetadata={durationSeconds:8.01,frameRate:24,width:1920,height:1080};
const env={NEON_VIDEO_TRANSFORMATION_WORKER_ENABLED:"true",RUNWAY_ALEPH2_ENABLED:"true",RUNWAY_ALEPH2_ALLOW_REMOTE:"true",RUNWAY_WORKSPACE_USAGE_ENABLED:"true"};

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
   assetId:outputAssetId,ownerId,projectId,objectPath:projectId+"/"+outputAssetId+"/original.mp4",
   mediaType:"video/mp4",byteSize:bytes.length,sha256:sha,originalName:"generated.mp4",private:true
  }]};},
  async resolveActualCost(){return{amount:0.01,currency:"USD",evidenceReference:"runway-usage-evidence"};}
 };
 const sourceResolver={async prepare(input,{job}){calls.push(["source.prepare",input,job]);return{
  sourceAsset:{id:sourceAssetId,ownerId,projectId,mediaType:"video/mp4",sha256:sha,byteSize:bytes.length,objectPath:projectId+"/"+sourceAssetId+"/original.mp4",privateObjectVerified:true},
  sourceVideo:{buffer:bytes,filename:"source.mp4",mimeType:"video/mp4"},keyframes:[],sourceMetadata
 };}};
 let storedObject=false,storedSha=sha;
 const storage={
  async upload(path,payload,type){calls.push(["storage.upload",path,payload.length,type]);storedObject=true;},
  async verifyObject(path,expected){
   calls.push(["storage.verify",path,expected]);
   if(!storedObject)throw Object.assign(new Error("not found"),{code:"NEON_STORAGE_HTTP_404"});
   return{bucket:"executive-visuals-media",path,size:expected.expectedSize,sha256:storedSha,contentType:expected.contentType};
  },
  seedObject({sha256=sha}={}){storedObject=true;storedSha=sha256;}
 };
 let workflowRegistered=false,registeredMetadata=null;
 const workflowAssets={
  async register(args){calls.push(["workflow.register",args]);workflowRegistered=true;registeredMetadata=args.metadata;return{assetId:outputAssetId,replayed:false};},
  async get(){return workflowRegistered?{id:outputAssetId,ownerId,projectId,state:"ready",objectPath:ownerId+"/"+projectId+"/"+outputAssetId+"/original.mp4",sha256:sha,byteSize:bytes.length,mediaType:"video/mp4",metadata:registeredMetadata}:null;}
 };
 const financials={async checkSettlementReceiptReadiness(){calls.push(["financials.receipt-ready"]);return{ready:true};},async settleJobWithReceipt(args){calls.push(["financials.settle",args]);return{balance:900,adjustment:0,replayed:false,settlementReceiptId:"55555555-5555-4555-8555-555555555555",ledgerEntryId:"66666666-6666-4666-8666-666666666666"};}};
 const provider={assets,transformation:{runwayAdapter,sourceResolver,validateOutputUrl:async()=>true},
  async authorizeJob(context){calls.push(["authorize-job",context]);return true;},
  async authorizeSubmit(context){calls.push(["authorize-submit",context]);return true;}};
 const fetchImpl=async()=>new Response(bytes,{status:200,headers:{"content-type":"video/mp4","content-length":String(bytes.length)}});
 const execFileImpl=(binary,args,options,callback)=>{
  calls.push(["exec",binary,args]);
  if(binary==="ffprobe")callback(null,JSON.stringify({format:{duration:"8"},streams:[{
   codec_type:"video",width:1920,height:1080,nb_read_frames:"192",avg_frame_rate:"24/1"
  },{codec_type:"audio",sample_rate:"48000"}]}),"");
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
 const authContext={ownerId,projectId,adapterId:"runway:aleph2",operation:"execute"};
 assert.equal(await deps.authorizeJob(authContext),true);
 assert.equal(await deps.authorizeSubmit({...authContext,operation:"submit"}),true);
 assert.deepEqual(f.calls.find(x=>x[0]==="authorize-job")[1],authContext);
 assert.deepEqual(f.calls.find(x=>x[0]==="authorize-submit")[1],{...authContext,operation:"submit"});
 const submitted=await deps.adapters[0].submit({job:{owner_id:ownerId,project_id:projectId},prepared,
  signal:new AbortController().signal,idempotencyKey:"task-id",request:{prompt:"Replace the background",durationSeconds:9,
   sourceAsset:{id:sourceAssetId},keyframes:[]}});
 assert.equal(submitted.taskId,providerTaskId);
 assert.equal(f.calls.some(x=>x[0]==="provider.submit"),true);
});

test("private output publication copies to canonical owner/project storage and registers workflow asset",async()=>{
 const f=fixture();
 const deps=await createNeonAleph2TransformationDependencies({...f,env,pool:{query:async()=>({rows:[]})},
  storage:f.storage,queue:{},plans:{},tasks:{},workflowAssets:f.workflowAssets,financials:f.financials,
  quoteCustomerCredits:()=>100,provider:f.provider,workerId:"worker-aleph2"});
 const output={privateObjects:[{assetId:outputAssetId,ownerId,projectId,
  objectPath:projectId+"/"+outputAssetId+"/original.mp4",mediaType:"video/mp4",byteSize:bytes.length,
  sha256:sha,originalName:"generated.mp4",private:true}]};
 const qa=await deps.visualQa.inspect({source:{id:sourceAssetId},request:{preservation:["source_audio"]},output,ownerId,projectId,
  jobId:"99999999-9999-4999-8999-999999999999",planId:"88888888-8888-4888-8888-888888888888",
  taskId:"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",providerTaskId,requestHash:sha});
 const taskId="aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
 const providerEvidence="runway-workspace-task-usage:"+providerTaskId+":2net-credits:"+"b".repeat(64);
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
 const storageChecks=f.calls.filter(x=>x[0]==="storage.verify");
 assert.equal(storageChecks.length,2);
 assert.deepEqual(storageChecks[0][2],{expectedSize:bytes.length,expectedSha256:sha,contentType:"video/mp4"});
});

test("technical QA requires FFprobe metadata and a complete FFmpeg decode",async()=>{
 const f=fixture();
 const deps=await createNeonAleph2TransformationDependencies({...f,env,pool:{query:async()=>({rows:[]})},
  storage:f.storage,queue:{},plans:{},tasks:{},workflowAssets:f.workflowAssets,financials:f.financials,
  quoteCustomerCredits:()=>100,provider:f.provider,workerId:"worker-aleph2"});
 const output={privateObjects:[{assetId:outputAssetId,ownerId,projectId,
  objectPath:projectId+"/"+outputAssetId+"/original.mp4",mediaType:"video/mp4",byteSize:bytes.length,
  sha256:sha,originalName:"generated.mp4",private:true}]};
 const qa=await deps.visualQa.inspect({source:{id:sourceAssetId},request:{preservation:["source_audio"]},output,ownerId,projectId,
  jobId:"99999999-9999-4999-8999-999999999999",planId:"88888888-8888-4888-8888-888888888888",
  taskId:"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",providerTaskId,requestHash:sha});
 assert.equal(qa.passed,true);
 assert.equal(qa.status,"review");
 assert.ok(qa.warnings.length>=6);
 assert.match(qa.evidenceId,/^aleph2-qa:[a-f0-9]{64}$/);
 assert.equal(f.calls.filter(x=>x[0]==="exec"&&x[1]==="ffmpeg").length,1);
});

test("settlement uses exact provider task evidence and the existing Neon credit ledger",async()=>{
 const f=fixture();
 const deps=await createNeonAleph2TransformationDependencies({...f,env,pool:{query:async()=>({rows:[]})},
  storage:f.storage,queue:{},plans:{},tasks:{},workflowAssets:f.workflowAssets,financials:f.financials,
  quoteCustomerCredits:({currency,amountMicros})=>currency==="USD"?Math.ceil(amountMicros/10000):0,
  provider:f.provider,workerId:"worker-aleph2"});
 const result=await deps.settleCustomerCredits({ownerId,jobId:sourceAssetId,taskId:"55555555-5555-4555-8555-555555555555",
  providerTaskId,costEvidenceId:"runway-workspace-task-usage:"+providerTaskId+":2net-credits:"+"b".repeat(64),
  actualCostMicros:20000,currency:"USD",idempotencyKey:"video-transformation:internal-task"});
 assert.equal(result.settled,true);
 const settlement=f.calls.find(x=>x[0]==="financials.settle")[1];
 assert.equal(settlement.provider,"runway");
 assert.equal(settlement.actualCredits,2);
 assert.equal(settlement.evidence.evidenceId,providerTaskId);
 assert.equal(settlement.evidence.evidenceReference,"runway-workspace-task-usage:"+providerTaskId+":2net-credits:"+"b".repeat(64));
});



test("source preparation rejects resolver metadata that crosses the requested tenant boundary",async()=>{
 const f=fixture();
 f.sourceResolver.prepare=async()=>({
  sourceAsset:{id:sourceAssetId,ownerId:"99999999-9999-4999-8999-999999999999",projectId,
   mediaType:"video/mp4",sha256:sha,byteSize:bytes.length,objectPath:projectId+"/"+sourceAssetId+"/original.mp4",privateObjectVerified:true},
  sourceVideo:{buffer:bytes,filename:"source.mp4",mimeType:"video/mp4"},keyframes:[],sourceMetadata
 });
 const deps=await createNeonAleph2TransformationDependencies({...f,env,pool:{query:async()=>({rows:[]})},
  storage:f.storage,queue:{},plans:{},tasks:{},workflowAssets:f.workflowAssets,financials:f.financials,
  quoteCustomerCredits:()=>100,provider:f.provider,workerId:"worker-aleph2"});
 await assert.rejects(()=>deps.mediaIO.prepareInput({ownerId,projectId,sourceAssetId,keyframes:[]}),
  error=>error.code==="VIDEO_TRANSFORM_SOURCE_INVALID");
 assert.equal(f.calls.some(x=>x[0]==="provider.submit"),false);
});

test("provider submission authorization remains disabled when any explicit remote gate is absent",async()=>{
 const f=fixture();
 const deps=await createNeonAleph2TransformationDependencies({...f,env:{...env,RUNWAY_ALEPH2_ALLOW_REMOTE:"false"},
  pool:{query:async()=>({rows:[]})},storage:f.storage,queue:{},plans:{},tasks:{},
  workflowAssets:f.workflowAssets,financials:f.financials,quoteCustomerCredits:()=>100,
  provider:f.provider,workerId:"worker-aleph2"});
 const authContext={ownerId,projectId,adapterId:"runway:aleph2",operation:"execute"};
 assert.equal(await deps.authorizeJob(authContext),true);
 assert.equal(await deps.authorizeSubmit({...authContext,operation:"submit"}),false);
 assert.equal(f.calls.some(x=>x[0]==="authorize-submit"),false);
});

test("visual QA rejects a complete-decode failure instead of recording a fabricated pass",async()=>{
 const f=fixture();
 f.execFileImpl=(binary,args,options,callback)=>{
  f.calls.push(["exec",binary,args]);
  if(binary==="ffprobe")callback(null,JSON.stringify({format:{duration:"8"},streams:[{
   codec_type:"video",width:1920,height:1080,nb_read_frames:"192",avg_frame_rate:"24/1"
  }]}),"");
  else callback(new Error("decode failed"),"","decode failed");
 };
 const deps=await createNeonAleph2TransformationDependencies({...f,env,pool:{query:async()=>({rows:[]})},
  storage:f.storage,queue:{},plans:{},tasks:{},workflowAssets:f.workflowAssets,financials:f.financials,
  quoteCustomerCredits:()=>100,provider:f.provider,workerId:"worker-aleph2"});
 const output={privateObjects:[{assetId:outputAssetId,ownerId,projectId,
  objectPath:projectId+"/"+outputAssetId+"/original.mp4",mediaType:"video/mp4",byteSize:bytes.length,
  sha256:sha,originalName:"generated.mp4",private:true}]};
 await assert.rejects(()=>deps.visualQa.inspect({source:{id:sourceAssetId},request:{preservation:[]},output,ownerId,projectId,
  jobId:"99999999-9999-4999-8999-999999999999",planId:"88888888-8888-4888-8888-888888888888",
  taskId:"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",providerTaskId,requestHash:sha}),
  error=>error.code==="VIDEO_TRANSFORM_VISUAL_QA_FAILED");
});

test("customer-credit settlement preserves the existing ledger idempotency receipt on replay",async()=>{
 const f=fixture();
 let received;
 f.financials.settleJobWithReceipt=async args=>{received=args;return{balance:900,adjustment:0,replayed:true,settlementReceiptId:"55555555-5555-4555-8555-555555555555",ledgerEntryId:null};};
 const deps=await createNeonAleph2TransformationDependencies({...f,env,pool:{query:async()=>({rows:[]})},
  storage:f.storage,queue:{},plans:{},tasks:{},workflowAssets:f.workflowAssets,financials:f.financials,
  quoteCustomerCredits:({currency,amountMicros})=>currency==="USD"?Math.ceil(amountMicros/10000):0,
  provider:f.provider,workerId:"worker-aleph2"});
 const idempotencyKey="video-transformation:task:aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
 const result=await deps.settleCustomerCredits({ownerId,jobId:sourceAssetId,taskId:"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  providerTaskId,costEvidenceId:"runway-workspace-task-usage:"+providerTaskId+":2net-credits:"+"b".repeat(64),
  actualCostMicros:20000,currency:"USD",idempotencyKey});
 assert.equal(result.replayed,true);
 assert.equal(result.settlementReceiptId,"customer-credit-reservation:55555555-5555-4555-8555-555555555555");
 assert.equal(result.ledgerEntryId,null);
 assert.equal(received.evidence.idempotencyKey,idempotencyKey);
 assert.equal(received.evidence.taskId,"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa");
});

test("publication refuses to overwrite a conflicting pre-existing canonical object",async()=>{
 const f=fixture();
 f.storage.seedObject({sha256:"f".repeat(64)});
 const deps=await createNeonAleph2TransformationDependencies({...f,env,pool:{query:async()=>({rows:[]})},
  storage:f.storage,queue:{},plans:{},tasks:{},workflowAssets:f.workflowAssets,financials:f.financials,
  quoteCustomerCredits:()=>100,provider:f.provider,workerId:"worker-aleph2"});
 const taskId="aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
 const jobId="99999999-9999-4999-8999-999999999999";
 const planId="88888888-8888-4888-8888-888888888888";
 const qaEvidence={passed:true,evidenceId:"qa-evidence",evidence:{
  ownerId,projectId,jobId,planId,taskId,providerTaskId,requestHash:sha,sourceAssetId,
  outputAssetId,sha256:sha,byteSize:bytes.length,mediaType:"video/mp4",qualityReport:{status:"passed"}
 }};
 const output={privateObjects:[{assetId:outputAssetId,ownerId,projectId,
  objectPath:projectId+"/"+outputAssetId+"/original.mp4",mediaType:"video/mp4",byteSize:bytes.length,
  sha256:sha,originalName:"generated.mp4",private:true}]};
 await assert.rejects(()=>deps.mediaIO.publish({ownerId,projectId,sourceAssetId,output,idempotencyKey:taskId,
  metadata:{jobId,transformationPlanId:planId,taskId,providerTaskId,requestHash:sha,
   qaEvidenceId:"qa-evidence",qaEvidence,costEvidenceId:"runway-workspace-task-usage:"+providerTaskId+":2net-credits:"+"b".repeat(64)}}),
  error=>error.code==="VIDEO_TRANSFORM_PUBLICATION_INVALID"&&/conflicting canonical workflow object/.test(error.message));
 assert.equal(f.calls.some(x=>x[0]==="storage.upload"),false);
 assert.equal(f.calls.some(x=>x[0]==="workflow.register"),false);
});


test("Aleph visual QA quarantines private temp cleanup failures after a successful decode",async()=>{
 const created=[];
 const f=fixture();
 const deps=await createNeonAleph2TransformationDependencies({...f,env,pool:{query:async()=>({rows:[]})},
  storage:f.storage,queue:{},plans:{},tasks:{},workflowAssets:f.workflowAssets,financials:f.financials,
  quoteCustomerCredits:()=>100,provider:f.provider,workerId:"worker-aleph2",
  mkdtempImpl:async template=>{const directory=await mkdtemp(template);created.push(directory);return directory;},
  rmImpl:async()=>{throw Object.assign(new Error("cleanup denied"),{code:"EACCES"});}
 });
 const output={privateObjects:[{assetId:outputAssetId,ownerId,projectId,
  objectPath:projectId+"/"+outputAssetId+"/original.mp4",mediaType:"video/mp4",byteSize:bytes.length,
  sha256:sha,originalName:"generated.mp4",private:true}]};
 await assert.rejects(()=>deps.visualQa.inspect({source:{id:sourceAssetId},request:{preservation:[]},output,ownerId,projectId,
  jobId:"99999999-9999-4999-8999-999999999999",planId:"88888888-8888-4888-8888-888888888888",
  taskId:"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",providerTaskId,requestHash:sha}),
  error=>error.code==="VIDEO_PRIVATE_TEMP_CLEANUP_FAILED"&&error.cleanupReceipt?.cleanupErrorCode==="EACCES");
 await Promise.all(created.map(directory=>rm(directory,{recursive:true,force:true})));
});
