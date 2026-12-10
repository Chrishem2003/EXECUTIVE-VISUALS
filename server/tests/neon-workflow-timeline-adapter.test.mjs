import test from "node:test";
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {mkdtemp,readFile,rm,writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {createNeonWorkflowTimelineAdapter} from "../neon-workflow-timeline-adapter.mjs";

const owner="123e4567-e89b-42d3-a456-426614174000";
const project="223e4567-e89b-42d3-a456-426614174000";
const otherProject="323e4567-e89b-42d3-a456-426614174000";
const runId="423e4567-e89b-42d3-a456-426614174000";
const jobId="523e4567-e89b-42d3-a456-426614174000";
const timelineId="timeline-main";
const sourceId="623e4567-e89b-42d3-a456-426614174000";
const sourceBytes=Buffer.from("verified private source media");
const sourceHash=createHash("sha256").update(sourceBytes).digest("hex");
const timeline={id:timelineId,projectId:project,revision:7,name:"Campaign master",tracks:[{id:"video",clips:[{assetId:sourceId,enabled:true}]}],markers:[]};
const job={id:jobId,owner_id:owner,project_id:project,lease_owner:"worker-1",lease_token:"lease-token"};
const run={id:runId,ownerId:owner,projectId:project};

function fixture({projectId=project,timelineDoc=timeline,sourceSha=sourceHash,settle=async()=>({settled:true,actualAmount:0.012,currency:"USD",evidenceId:"compute-evidence-1",evidenceReference:"ledger:timeline:1",providerTaskId:"worker-task-1"}),render=async({workDir})=>{const path=join(workDir,"master.mp4");await writeFile(path,"rendered master media");return{path,filename:"master.mp4",mediaType:"video/mp4"};}}={}){
 const rootPromise=mkdtemp(join(tmpdir(),"ev-neon-timeline-test-"));
 const records=new Map([[sourceId,{id:sourceId,assetId:sourceId,ownerId:owner,projectId,objectPath:owner+"/"+project+"/"+sourceId+"/source.mp4",
  originalName:"source.mp4",mediaType:"video/mp4",byteSize:sourceBytes.length,sha256:sourceSha,state:"ready",metadata:{}}]]);
 const objects=new Map(),calls={workspace:[],materialized:[],published:[],settled:[],begun:[],marked:[],reconciliation:[],verified:[],leases:0,cleaned:[],uploads:0};
 let operationState="new",operationResult=null;
 const storage={
  async createSignedUrl(path){return"https://private.example/"+path;},
  async uploadFile(path,filePath,mediaType){
   calls.uploads++;
   const bytes=await readFile(filePath),sha256=createHash("sha256").update(bytes).digest("hex");
   objects.set(path,{bytes,mediaType,sha256});
   return{path,size:bytes.length,sha256,contentType:mediaType};
  },
  async verifyObject(path,{expectedSize,expectedSha256,contentType}={}){
   calls.verified.push({path,expectedSize,expectedSha256,contentType});
   const item=objects.get(path);
   if(!item||item.bytes.length!==expectedSize||item.sha256!==expectedSha256||item.mediaType!==contentType)throw new Error("private object verification failed");
   return{path,size:item.bytes.length,sha256:item.sha256,contentType};
  },
  async remove(path){objects.delete(path);return true;}
 };
 const assets={
  async get({assetId,ownerId:actor,projectId:scope}){
   const record=records.get(assetId);
   if(!record||record.ownerId!==actor||record.projectId!==scope)return null;
   return record;
  },
  async register(args){
   await storage.verifyObject(args.objectPath,{expectedSize:args.byteSize,expectedSha256:args.sha256,contentType:args.mediaType});
   records.set(args.assetId,{id:args.assetId,assetId:args.assetId,ownerId:args.ownerId,projectId:args.projectId,
    objectPath:args.objectPath,originalName:args.originalName,mediaType:args.mediaType,byteSize:args.byteSize,
    sha256:args.sha256,state:"ready",metadata:args.metadata});
   calls.published.push(args);
   return{assetId:args.assetId,replayed:false};
  }
 };
 const timelineWorkspaceContext=async({ownerId:actor,projectId:scope})=>{
  calls.workspace.push({ownerId:actor,projectId:scope});
  if(actor!==owner||scope!==projectId)return null;
  return{projectId:scope,document:{timelineDocuments:{[timelineId]:timelineDoc}}};
 };
 const fetchImpl=async url=>{
  assert.match(String(url),/^https:\/\/private\.example\//);
  return new Response(sourceBytes,{status:200,headers:{"content-length":String(sourceBytes.length),"content-type":"video/mp4"}});
 };
 const beginTimelineRender=async args=>{calls.begun.push(args);return operationState==="completed"?{state:"completed",result:operationResult}:{state:"new",operationId:"operation-1"};};
 const markTimelineRenderSubmitting=async args=>{calls.marked.push(args);return{started:true};};
 const markTimelineRenderReconciliationRequired=async args=>{calls.reconciliation.push(args);return{recorded:true};};
 const settleTimelineRender=async args=>{
  calls.settled.push(args);
  const outcome=await settle(args);
  if(outcome?.settled===true){
   operationState="completed";
   operationResult={provider:"ffmpeg",model:"cloud-timeline-renderer",operation:"timeline_render",
    assetId:args.outputAsset.id??args.outputAsset.assetId,mediaType:args.outputAsset.mediaType,
    sha256:args.result.sha256,byteSize:args.result.byteSize,processingMs:args.processingMs,
    actualAmount:outcome.actualAmount,currency:"USD",evidenceType:"provider_task_receipt",
    providerTaskId:outcome.providerTaskId||"worker-task-1",evidenceId:outcome.evidenceId,evidenceReference:outcome.evidenceReference,
    timelineId:args.result.timelineId,timelineRevision:args.result.timelineRevision,render:args.result.render,
    probeValidation:args.result.probeValidation,c2paPreservation:args.result.c2paPreservation,
    startedAt:args.startedAt,completedAt:args.completedAt};
  }
  return outcome;
 };
 const adapter=createNeonWorkflowTimelineAdapter({
  assets,storage,timelineWorkspaceContext,beginTimelineRender,markTimelineRenderSubmitting,markTimelineRenderReconciliationRequired,settleTimelineRender,
  renderTimeline:render,fetchImpl,tempRoot:tmpdir(),maxOutputBytes:1024*1024,
  probeOutput:async()=>({format:{duration:"2",format_name:"mov,mp4,m4a,3gp,3g2,mj2"},streams:[{codec_type:"video",codec_name:"h264",width:1920,height:1080,avg_frame_rate:"30/1"}]}),
  c2paPreserver:async()=>({status:"preserved",preserved:true,ingredientCount:1})
 });
 return{adapter,records,objects,calls,timelineWorkspaceContext,assets,storage,rootPromise};
}

test("renders a revision-pinned Neon project timeline to a private settled asset",async()=>{
 const f=fixture();
 const result=await f.adapter.execute({node:{id:"render",kind:"timeline",config:{timelineId,timelineRevision:7}},job,run,assertLease:async()=>{f.calls.leases++;return true;}});
 assert.equal(result.provider,"ffmpeg");
 assert.equal(result.operation,"timeline.render");
 assert.equal(result.timelineId,timelineId);
 assert.equal(result.timelineRevision,7);
 assert.equal(result.settled,true);
 assert.equal(result.actualAmount,0.012);
 assert.equal(result.evidenceId,"compute-evidence-1");
 assert.equal(result.c2paPreservation.status,"preserved");
 assert.equal(result.mediaType,"video/mp4");
 assert.ok(result.byteSize>0);
 assert.equal(f.calls.workspace.length,1);
 assert.equal(f.calls.materialized.length,0);
 assert.equal(f.calls.published.length,1);
 assert.equal(f.calls.settled.length,1);
 assert.ok(f.calls.leases>=3);
 const output=await f.assets.get({assetId:result.assetId,ownerId:owner,projectId:project});
 assert.equal(output.state,"ready");
 assert.equal(output.sha256,result.sha256);
});

test("rejects cross-tenant job/run scope before reading the project timeline",async()=>{
 const f=fixture();let settled=false;
 await assert.rejects(()=>f.adapter.execute({node:{id:"render",kind:"timeline",config:{timelineId,timelineRevision:7}},
  job:{...job,project_id:otherProject},run,assertLease:async()=>true}),error=>error.code==="WORKFLOW_TENANT_SCOPE_MISMATCH");
 assert.equal(f.calls.workspace.length,0);
 assert.equal(f.calls.published.length,0);
 assert.equal(settled,false);
});

test("rejects stale timeline revisions before downloading source assets",async()=>{
 const f=fixture({timelineDoc:{...timeline,revision:8}});
 await assert.rejects(()=>f.adapter.execute({node:{id:"render",kind:"timeline",config:{timelineId,timelineRevision:7}},job,run,assertLease:async()=>true}),
  error=>error.code==="CLOUD_TIMELINE_REVISION_CHANGED");
 assert.equal(f.calls.published.length,0);
 assert.equal(f.calls.settled.length,0);
});

test("rejects private source bytes that do not match the registered checksum",async()=>{
 const f=fixture({sourceSha:"a".repeat(64)});
 await assert.rejects(()=>f.adapter.execute({node:{id:"render",kind:"timeline",config:{timelineId,timelineRevision:7}},job,run,assertLease:async()=>true}),
  error=>error.code==="WORKFLOW_TIMELINE_SOURCE_INTEGRITY_MISMATCH");
 assert.equal(f.calls.published.length,0);
 assert.equal(f.calls.settled.length,0);
});

test("does not complete a timeline node without durable compute settlement",async()=>{
 const f=fixture({settle:async()=>({settled:false,actualAmount:0.012,currency:"USD"})});
 await assert.rejects(()=>f.adapter.execute({node:{id:"render",kind:"timeline",config:{timelineId,timelineRevision:7}},job,run,assertLease:async()=>true}),
  error=>error.code==="WORKFLOW_TIMELINE_SETTLEMENT_UNVERIFIED");
 assert.equal(f.calls.published.length,1);
 assert.equal(f.calls.reconciliation.length,1,"an unverified compute receipt is held for manual reconciliation");
});

test("holds a render crash for manual compute reconciliation instead of automatic retry",async()=>{
 const f=fixture({render:async()=>{throw new Error("FFmpeg process exited before a receipt was written");}});
 await assert.rejects(()=>f.adapter.execute({node:{id:"render",kind:"timeline",config:{timelineId,timelineRevision:7}},job,run,assertLease:async()=>true}),
  /FFmpeg process exited/);
 assert.equal(f.calls.marked.length,1);
 assert.equal(f.calls.reconciliation.length,1);
 assert.equal(f.calls.settled.length,0);
});

test("timeline adapter requires private assets, storage, workspace context and settlement",()=>{
 assert.throws(()=>createNeonWorkflowTimelineAdapter({}),/asset repository/);
 assert.throws(()=>createNeonWorkflowTimelineAdapter({assets:{get(){},register(){}}}),/private signed-read/);
 assert.throws(()=>createNeonWorkflowTimelineAdapter({assets:{get(){},register(){}},storage:{createSignedUrl(){},uploadFile(){}}}),/verified upload and object-integrity storage/);
 assert.throws(()=>createNeonWorkflowTimelineAdapter({assets:{get(){},register(){}},storage:{createSignedUrl(){},uploadFile(){},verifyObject(){}}}),/Core PostgreSQL project timeline workspace resolver/);
 assert.throws(()=>createNeonWorkflowTimelineAdapter({assets:{get(){},register(){}},storage:{createSignedUrl(){},uploadFile(){},verifyObject(){}},timelineWorkspaceContext(){},beginTimelineRender(){},markTimelineRenderSubmitting(){},markTimelineRenderReconciliationRequired(){},settleTimelineRender(){},maxOutputBytes:250*1024*1024+1}),/limits are invalid/);
 assert.throws(()=>createNeonWorkflowTimelineAdapter({assets:{get(){},register(){}},storage:{createSignedUrl(){},uploadFile(){},verifyObject(){}},timelineWorkspaceContext(){},beginTimelineRender(){},markTimelineRenderSubmitting(){},markTimelineRenderReconciliationRequired(){},settleTimelineRender(){},maxAssetBytes:250*1024*1024+1}),/limits are invalid/);
});

test("timeline output publication is idempotent across a durable worker retry",async()=>{
 const f=fixture();
 const input={node:{id:"render-1",kind:"timeline",config:{timelineId,timelineRevision:7}},job,run,assertLease:async()=>true};
 const first=await f.adapter.execute(input);
 const second=await f.adapter.execute(input);
 assert.equal(first.assetId,second.assetId);
 assert.equal(first.sha256,second.sha256);
 assert.equal(f.calls.published.length,1,"the same immutable output asset is registered once");
 assert.equal(f.calls.uploads,1,"the second delivery reuses the registered private output");
 assert.equal(f.calls.settled.length,1,"the durable compute receipt is not settled twice");
 assert.equal(f.calls.begun.length,2,"the retry reads the existing durable operation receipt");
 assert.equal(f.calls.marked.length,1,"the completed retry does not restart the render operation");
 assert.equal(f.calls.verified.length,2,"the replay re-verifies private object bytes before reusing the asset");
});

test("settles measured timeline compute when cancellation arrives after private publication",async()=>{
 const f=fixture(),controller=new AbortController();
 const get=f.assets.get.bind(f.assets);
 f.assets.get=async args=>{const result=await get(args);if(args.assetId!==sourceId&&result)controller.abort();return result;};
 await assert.rejects(()=>f.adapter.execute({node:{id:"render-1",kind:"timeline",config:{timelineId,timelineRevision:7}},
  job,run,signal:controller.signal,assertLease:async()=>true}),
  error=>error.code==="WORKFLOW_CANCELLED");
 assert.equal(f.calls.published.length,1);
 assert.equal(f.calls.settled.length,1,"completed compute is reconciled even though the run exits as cancelled");
});


test("does not reuse an idempotent timeline asset when its private object is missing or corrupted",async()=>{
 const f=fixture();
 const first=await f.adapter.execute({node:{id:"render-1",kind:"timeline",config:{timelineId,timelineRevision:7}},job,run,assertLease:async()=>true});
 const asset=await f.assets.get({assetId:first.assetId,ownerId:owner,projectId:project});
 f.objects.delete(asset.objectPath);
 await assert.rejects(()=>f.adapter.execute({node:{id:"render-1",kind:"timeline",config:{timelineId,timelineRevision:7}},job,run,assertLease:async()=>true}),/private object verification failed/);
 assert.equal(f.calls.uploads,1,"the failed replay does not silently recreate or replace an existing published object");
});
