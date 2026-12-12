import test from "node:test";
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {createNeonAleph2TransformationDependencies} from "../neon-aleph2-transformation-dependencies.mjs";

const owner="11111111-1111-4111-8111-111111111111";
const project="22222222-2222-4222-8222-222222222222";
const sourceId="33333333-3333-4333-8333-333333333333";
const frameId="44444444-4444-4444-8444-444444444444";
const outputId="55555555-5555-4555-8555-555555555555";
const taskId="66666666-6666-4666-8666-666666666666";
const providerTaskId="77777777-7777-4777-8777-777777777777";
const digest="a".repeat(64);
const sourceBytes=Buffer.from("source-video");
const frameBytes=Buffer.from("frame");
const sourceDigest=createHash("sha256").update(sourceBytes).digest("hex");
const frameDigest=createHash("sha256").update(frameBytes).digest("hex");
const job={owner_id:owner,project_id:project};
const source={id:sourceId,ownerId:owner,projectId:project,mediaType:"video/mp4",media_type:"video/mp4",
 storageBucket:"executive-visuals-media",size:sourceBytes.length,sha256:sourceDigest,durationSeconds:8};
const frame={id:frameId,ownerId:owner,projectId:project,mediaType:"image/png",storageBucket:"executive-visuals-media",size:frameBytes.length,sha256:frameDigest};
const output={id:outputId,ownerId:owner,projectId:project,mediaType:"video/mp4",media_type:"video/mp4",
 storageBucket:"executive-visuals-media",objectPath:project+"/"+outputId+"/original.mp4",size:1100,sha256:digest,
 metadata:{provider:"runway",model:"aleph2",providerTaskId,outputIndex:0,validated:true}};
function fixture({qaOutput,qaAudioCount=1,sourceAudioCount=1,softDeleteResult={storageRemoved:true,cleanupPending:false}}={}){
 const calls=[];
 const assets={async get({assetId}){calls.push(["get",assetId]);return ({[sourceId]:source,[frameId]:frame,[outputId]:qaOutput||output})[assetId]||null;},
  async softDelete({assetId}){calls.push(["delete",assetId]);return {id:assetId,deleted:true,...softDeleteResult};}};
 const sourceResolver={
  async prepare(input,context){calls.push(["prepare",input,context]);return{
   sourceVideo:{buffer:sourceBytes,filename:"source.mp4",mimeType:"video/mp4"},
   sourceMetadata:{durationSeconds:8,frameRate:24,width:1280,height:720,frameCount:192},
   keyframes:[{buffer:frameBytes,filename:"frame.png",mimeType:"image/png",at:2}]
  };},
  async resolveMetadata({assetId}){calls.push(["probe",assetId]);return assetId===sourceId
   ?{durationSeconds:8,frameRate:24,width:1280,height:720,frameCount:192,audioStreamCount:sourceAudioCount}
   :{durationSeconds:8,frameRate:24,width:1280,height:720,frameCount:192,audioStreamCount:qaAudioCount};},
  async verifyReadable({assetId}){calls.push(["decode",assetId]);return {passed:true,assetId,method:"ffmpeg-full-stream-decode",warningCount:0,stderrSha256:"b".repeat(64)};},
  async checkReadiness(){return {ready:true,ffprobe:true,ffmpeg:true};}
 };
 const adapter={id:"runway:aleph2",provider:"runway",model:"aleph2",capabilities:{},
  async submit(){},async poll(){},async download(){},async preflight(){return{};},async resolveActualCost(){return{};}};
 const authorized=[];
 const authorizeJob=async args=>{authorized.push(["job",args]);return true;};
 const authorizeSubmit=async args=>{authorized.push(["submit",args]);return args.operation==="submit"&&args.adapterId==="runway:aleph2";};
 const storage={async verifyObject(path,expected){return {bucket:"executive-visuals-media",path,size:expected.expectedSize,sha256:expected.expectedSha256,contentType:expected.contentType};}};
 const deps=createNeonAleph2TransformationDependencies({assets,sourceResolver,storage,adapter,authorizeJob,authorizeSubmit});
 return {deps,calls,authorized};
}
test("requires distinct job and provider-submission authorization callbacks",async()=>{
 const assets={get:async()=>source,softDelete:async()=>({deleted:true})};
 const sourceResolver={
  prepare:async()=>({sourceVideo:{buffer:sourceBytes},sourceMetadata:{durationSeconds:8,frameRate:24,width:1280,height:720},keyframes:[]}),
  resolveMetadata:async()=>({}),
  verifyReadable:async({assetId})=>({passed:true,assetId,method:"ffmpeg-full-stream-decode"}),
  checkReadiness:async()=>({ready:true,ffprobe:true,ffmpeg:true})
 };
 const adapter={id:"runway:aleph2",submit(){},poll(){},download(){},preflight(){},resolveActualCost(){}};
 const authorizeJob=async()=>true;
 assert.throws(()=>createNeonAleph2TransformationDependencies({
  assets,sourceResolver,storage:{verifyObject:async()=>({})},adapter,authorizeJob,authorizeSubmit:authorizeJob
 }),/distinct owner\/project job and provider-submission/);
 const authorizeSubmit=async args=>args.operation==="submit"&&args.adapterId==="runway:aleph2";
 const deps=createNeonAleph2TransformationDependencies({
  assets,sourceResolver,storage:{verifyObject:async()=>({})},adapter,authorizeJob,authorizeSubmit
 });
 assert.notEqual(deps.authorizeJob,deps.authorizeSubmit);
 assert.equal(await deps.authorizeSubmit({operation:"submit",adapterId:"runway:aleph2",ownerId:"22222222-2222-4222-8222-222222222222",projectId:"33333333-3333-4333-8333-333333333333",jobId:"11111111-1111-4111-8111-111111111111"}),true);
 assert.equal(await deps.authorizeSubmit({operation:"submit",adapterId:"runway:other",ownerId:"22222222-2222-4222-8222-222222222222",projectId:"33333333-3333-4333-8333-333333333333",jobId:"11111111-1111-4111-8111-111111111111"}),false);
});

test("prepares Aleph 2.0 source and keyframes through the tenant-scoped private resolver",async()=>{
 const {deps,calls}=fixture();
 const prepared=await deps.mediaIO.prepareInput({ownerId:owner,projectId:project,sourceAssetId:sourceId,
  keyframes:[{assetId:frameId,at:2}]});
 assert.equal(prepared.sourceAsset.id,sourceId);
 assert.equal(prepared.sourceAsset.ownerId,owner);
 assert.equal(prepared.sourceMetadata.durationSeconds,8);
 assert.equal(prepared.keyframes[0].assetId,frameId);
 assert.equal(prepared.keyframes[0].ownerId,owner);
 assert.equal(prepared.providerPrepared.sourceVideo,prepared.sourceVideo);
 assert.equal(calls.some(x=>x[0]==="prepare"),true);
});
test("rejects generic reference assets instead of silently dropping them",async()=>{
 const {deps}=fixture();
 await assert.rejects(()=>deps.mediaIO.prepareInput({ownerId:owner,projectId:project,sourceAssetId:sourceId,referenceAssetIds:[frameId]}),{code:"VIDEO_TRANSFORM_SOURCE_INVALID"});
});
test("rejects cross-project source and keyframe assets before any provider request",async()=>{
 const {deps}=fixture();
 const crossProject={...source,projectId:"99999999-9999-4999-8999-999999999999"};
 const assets={get:async({assetId})=>assetId===sourceId?crossProject:frame,softDelete:async()=>({deleted:true})};
 const sourceResolver={
  prepare:async()=>{throw new Error("must not be called");},resolveMetadata:async()=>({}),
  verifyReadable:async({assetId})=>({passed:true,assetId,method:"ffmpeg-full-stream-decode"}),
  checkReadiness:async()=>({ready:true,ffprobe:true,ffmpeg:true})
 };
 const adapter={id:"runway:aleph2",submit(){},poll(){},download(){},preflight(){},resolveActualCost(){}};
 const composed=createNeonAleph2TransformationDependencies({assets,sourceResolver,storage:{verifyObject:async()=>({})},adapter,authorizeJob:async()=>true,authorizeSubmit:async()=>true});
 await assert.rejects(()=>composed.mediaIO.prepareInput({ownerId:owner,projectId:project,sourceAssetId:sourceId}),{code:"VIDEO_TRANSFORM_SOURCE_INVALID"});
});
test("publishes only a verified private object with matching provider, task, QA and cost receipts",async()=>{
 const {deps,calls}=fixture();
 const metadata={transformationPlanId:sourceId,taskId,providerTaskId,requestHash:digest,
  qaEvidenceId:"sha256:"+digest,costEvidenceId:"runway-task-cost:"+providerTaskId};
 const result=await deps.mediaIO.publish({ownerId:owner,projectId:project,idempotencyKey:taskId,metadata,
  output:{privateObjects:[{assetId:outputId,ownerId:owner,projectId:project,
   objectPath:project+"/"+outputId+"/original.mp4",mediaType:"video/mp4",byteSize:1100,
   sha256:digest,private:true}]}});
 assert.deepEqual({id:result.id,ownerId:result.ownerId,projectId:result.projectId,private:result.private},
  {id:outputId,ownerId:owner,projectId:project,private:true});
 assert.equal(calls.some(x=>x[0]==="get"&&x[1]===outputId),true);
 assert.equal(result.qaEvidenceId,metadata.qaEvidenceId);
 assert.equal(result.costEvidenceId,metadata.costEvidenceId);
});
test("rejects a private output whose durable object path or checksum does not match its asset record",async()=>{
 const {deps}=fixture();
 const metadata={transformationPlanId:sourceId,taskId,providerTaskId,requestHash:digest,
  qaEvidenceId:"sha256:"+digest,costEvidenceId:"runway-task-cost:"+providerTaskId};
 await assert.rejects(()=>deps.mediaIO.publish({ownerId:owner,projectId:project,idempotencyKey:taskId,metadata,
  output:{privateObjects:[{assetId:outputId,ownerId:owner,projectId:project,
   objectPath:owner+"/"+project+"/"+outputId+"/original.mp4",mediaType:"video/mp4",byteSize:1100,
   sha256:digest,private:true}]}}),{code:"VIDEO_TRANSFORM_PUBLICATION_INVALID"});
});
test("issues deterministic ffprobe technical QA evidence and rejects changed output dimensions",async()=>{
 const {deps,calls}=fixture();
 const result=await deps.visualQa.inspect({request:{requestId:"plan-1"},source:{id:sourceId,ownerId:owner,projectId:project},
  output:{privateObjects:[{assetId:outputId,ownerId:owner,projectId:project}]},ownerId:owner,projectId:project});
 assert.equal(result.passed,true);
 assert.match(result.evidenceId,/^sha256:[a-f0-9]{64}$/);
 assert.equal(result.qaType,"technical-media-integrity");
 assert.equal(result.metadata.checks.outputReadable,true);
 assert.equal(result.metadata.decode.stderrSha256,"b".repeat(64));
 assert.deepEqual(result.metadata.decode.warnings,[]);
 assert.deepEqual(result.metadata.unknownChecks,[]);
 assert.equal(calls.some(call=>call[0]==="decode"&&call[1]===outputId),true);
});
test("fails technical QA when the output no longer preserves the source dimensions",async()=>{
 const altered={...output};
 const {deps}=fixture({qaOutput:altered});
 const resolver={
  prepare:async()=>({sourceVideo:{buffer:Buffer.from("x")},sourceMetadata:{durationSeconds:8,frameRate:24,width:1280,height:720},keyframes:[]}),
  resolveMetadata:async({assetId})=>assetId===sourceId
   ?{durationSeconds:8,frameRate:24,width:1280,height:720,frameCount:192}
   :{durationSeconds:8,frameRate:24,width:1920,height:1080,frameCount:192},
  verifyReadable:async({assetId})=>({passed:true,assetId,method:"ffmpeg-full-stream-decode",warningCount:0,stderrSha256:"b".repeat(64)}),
  checkReadiness:async()=>({ready:true,ffprobe:true,ffmpeg:true})
 };
 const assets={get:async({assetId})=>({[sourceId]:source,[outputId]:altered})[assetId]||null,softDelete:async()=>({deleted:true})};
 const adapter={id:"runway:aleph2",submit(){},poll(){},download(){},preflight(){},resolveActualCost(){}};
 const qa=createNeonAleph2TransformationDependencies({assets,sourceResolver:resolver,storage:{verifyObject:async()=>({})},adapter,authorizeJob:async()=>true,authorizeSubmit:async()=>true}).visualQa;
 const result=await qa.inspect({request:{},source:{id:sourceId,ownerId:owner,projectId:project},
  output:{privateObjects:[{assetId:outputId,ownerId:owner,projectId:project}]},ownerId:owner,projectId:project});
 assert.equal(result.passed,false);
 assert.equal(result.metadata.checks.dimensionsPreserved,false);
});
test("fails closed when the authorization callback denies source preparation",async()=>{
 const {deps}=fixture();
 const denied=createNeonAleph2TransformationDependencies({
  assets:{get:async()=>source,softDelete:async()=>({deleted:true})},
  sourceResolver:{
   prepare:async()=>{throw new Error("must not be called");},resolveMetadata:async()=>({}),
   verifyReadable:async({assetId})=>({passed:true,assetId,method:"ffmpeg-full-stream-decode"}),
   checkReadiness:async()=>({ready:true,ffprobe:true,ffmpeg:true})
  },
  storage:{verifyObject:async()=>({})},
  adapter:{id:"runway:aleph2",submit(){},poll(){},download(){},preflight(){},resolveActualCost(){}},
  authorizeJob:async()=>false,authorizeSubmit:async()=>false
 });
 await assert.rejects(()=>denied.mediaIO.prepareInput({ownerId:owner,projectId:project,sourceAssetId:sourceId}),
  {code:"VIDEO_TENANT_AUTHORIZATION_DENIED"});
});

test("fails technical QA when Aleph 2.0 drops source audio",async()=>{
 const {deps}=fixture({qaAudioCount:0});
 const result=await deps.visualQa.inspect({request:{},source:{id:sourceId,ownerId:owner,projectId:project},
  output:{privateObjects:[{assetId:outputId,ownerId:owner,projectId:project}]},ownerId:owner,projectId:project});
 assert.equal(result.passed,false);
 assert.equal(result.metadata.checks.audioPreserved,false);
});

test("deletes only the matching unpublished Aleph 2.0 private output",async()=>{
 const {deps,calls}=fixture();
 const result=await deps.mediaIO.discardUnpublished({ownerId:owner,projectId:project,providerTaskId,
  reason:"qa_failed",output:{privateObjects:[{assetId:outputId,ownerId:owner,projectId:project,
   objectPath:project+"/"+outputId+"/original.mp4",mediaType:"video/mp4",private:true}]}});
 assert.equal(result.deleted,true);
 assert.equal(result.storageRemoved,true);
 assert.equal(calls.some(call=>call[0]==="delete"&&call[1]===outputId),true);
});
test("refuses unpublished-output cleanup for a different provider task",async()=>{
 const {deps,calls}=fixture();
 await assert.rejects(()=>deps.mediaIO.discardUnpublished({ownerId:owner,projectId:project,
  providerTaskId:"88888888-8888-4888-8888-888888888888",
  output:{privateObjects:[{assetId:outputId,ownerId:owner,projectId:project,
   objectPath:project+"/"+outputId+"/original.mp4",mediaType:"video/mp4",private:true}]}}),
  {code:"VIDEO_TRANSFORM_OUTPUT_CLEANUP_INVALID"});
 assert.equal(calls.some(call=>call[0]==="delete"),false);
});


test("technical QA fails closed when full-stream FFmpeg decoding detects corrupt output",async()=>{
 const sourceResolver={
  prepare:async()=>({sourceVideo:{buffer:sourceBytes},sourceMetadata:{durationSeconds:8,frameRate:24,width:1280,height:720},keyframes:[]}),
  resolveMetadata:async()=>({durationSeconds:8,frameRate:24,width:1280,height:720,frameCount:192,audioStreamCount:1}),
  verifyReadable:async({assetId})=>({passed:false,assetId,method:"ffmpeg-full-stream-decode",code:"FFMPEG_DECODE_FAILED",warningCount:2,stderrSha256:"c".repeat(64)}),
  checkReadiness:async()=>({ready:true,ffprobe:true,ffmpeg:true})
 };
 const failed=createNeonAleph2TransformationDependencies({
  assets:{get:async({assetId})=>({[sourceId]:source,[outputId]:output})[assetId]||null,softDelete:async()=>({deleted:true})},
  sourceResolver,storage:{verifyObject:async()=>({})},
  adapter:{id:"runway:aleph2",submit(){},poll(){},download(){},preflight(){},resolveActualCost(){}},
  authorizeJob:async()=>true,authorizeSubmit:async()=>true
 });
 const result=await failed.visualQa.inspect({request:{},source:{id:sourceId,ownerId:owner,projectId:project},
  output:{privateObjects:[{assetId:outputId,ownerId:owner,projectId:project}]},ownerId:owner,projectId:project});
 assert.equal(result.passed,false);
 assert.equal(result.metadata.checks.outputReadable,false);
 assert.equal(result.metadata.decode.code,"FFMPEG_DECODE_FAILED");
 assert.equal(result.metadata.decode.stderrSha256,"c".repeat(64));
});


test("technical QA records unknown stream metadata and never treats it as a passing audio check",async()=>{
 const {deps}=fixture({sourceAudioCount:null,qaAudioCount:null});
 const result=await deps.visualQa.inspect({request:{},source:{id:sourceId,ownerId:owner,projectId:project},
  output:{privateObjects:[{assetId:outputId,ownerId:owner,projectId:project}]},ownerId:owner,projectId:project});
 assert.equal(result.passed,false);
 assert.equal(result.metadata.checks.audioPreserved,false);
 assert.ok(result.metadata.unknownChecks.includes("sourceAudioStreamCount"));
  assert.ok(result.metadata.unknownChecks.includes("outputAudioStreamCount"));
});

test("rejects a tombstoned output when durable cleanup-outbox persistence failed",async()=>{
 const {deps,calls}=fixture({softDeleteResult:{storageRemoved:false,cleanupPending:true,cleanupRecordFailed:true}});
 await assert.rejects(()=>deps.mediaIO.discardUnpublished({ownerId:owner,projectId:project,providerTaskId,
  output:{privateObjects:[{assetId:outputId,ownerId:owner,projectId:project,
   objectPath:project+"/"+outputId+"/original.mp4",mediaType:"video/mp4",private:true}]}}),
  error=>error.code==="VIDEO_TRANSFORM_OUTPUT_CLEANUP_FAILED");
 assert.equal(calls.some(call=>call[0]==="delete"&&call[1]===outputId),true);
});

test("accepts asynchronous cleanup only when the storage repository confirms the outbox record",async()=>{
 const {deps}=fixture({softDeleteResult:{storageRemoved:false,cleanupPending:true,cleanupRecordFailed:false}});
 const result=await deps.mediaIO.discardUnpublished({ownerId:owner,projectId:project,providerTaskId,
  output:{privateObjects:[{assetId:outputId,ownerId:owner,projectId:project,
   objectPath:project+"/"+outputId+"/original.mp4",mediaType:"video/mp4",private:true}]}});
 assert.equal(result.assetId,outputId);
 assert.equal(result.deleted,true);
 assert.equal(result.storageRemoved,false);
 assert.equal(result.cleanupPending,true);
});