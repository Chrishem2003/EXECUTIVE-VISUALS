import test from "node:test";
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {createNeonWorkflowTransformationMediaIO,createNeonRunwayPrivateOutputIngestor,createNeonWorkflowTransformationVisualQa} from "../neon-workflow-transformation-media-io.mjs";

const owner="11111111-1111-4111-8111-111111111111";
const project="22222222-2222-4222-8222-222222222222";
const sourceId="33333333-3333-4333-8333-333333333333";
const frameId="44444444-4444-4444-8444-444444444444";
const outputId="55555555-5555-4555-8555-555555555555";
const video=Buffer.from("private-source-video");
const image=Buffer.from("private-keyframe-image");
const sha=b=>createHash("sha256").update(b).digest("hex");
function fixture(){
 const assets=new Map([
  [sourceId,{id:sourceId,ownerId:owner,projectId:project,state:"ready",objectPath:owner+"/"+project+"/"+sourceId+"/source.mp4",
   mediaType:"video/mp4",byteSize:video.length,sha256:sha(video),originalName:"source.mp4"}],
  [frameId,{id:frameId,ownerId:owner,projectId:project,state:"ready",objectPath:owner+"/"+project+"/"+frameId+"/frame.png",
   mediaType:"image/png",byteSize:image.length,sha256:sha(image),originalName:"frame.png"}]
 ]);
 const uploaded=new Map(),registered=new Map(),removed=[];
 const storage={
  endpoint:"https://storage.example.test",
  createSignedUrl:async path=>"https://storage.example.test/"+path+"?signed=1",
  verifyObject:async(path)=>({path}),
  upload:async(path,bytes,mediaType)=>{uploaded.set(path,{bytes:Buffer.from(bytes),mediaType});return{path};},
  remove:async path=>{removed.push(path);uploaded.delete(path);return true;}
 };
 const workflowAssets={
  get:async({assetId,ownerId,projectId})=>{const a=assets.get(assetId);return a&&a.ownerId===ownerId&&a.projectId===projectId?a:null;},
  register:async input=>{const asset={...input,id:input.assetId,ownerId,projectId,state:"ready"};registered.set(input.assetId,asset);assets.set(input.assetId,asset);return{assetId:input.assetId,replayed:false};}
 };
 const fetchImpl=async url=>{
  const path=new URL(url).pathname.slice(1);
  const asset=[...assets.values()].find(a=>a.objectPath===path);
  const output=[...uploaded.entries()].find(([key])=>key===path);
  const bytes=asset?(asset.id===sourceId?video:image):output?.[1].bytes;
  const type=asset?.mediaType||output?.[1].mediaType;
  if(!bytes)return new Response("missing",{status:404});
  return new Response(bytes,{status:200,headers:{"content-type":type,"content-length":String(bytes.length)}});
 };
 const mediaIO=createNeonWorkflowTransformationMediaIO({workflowAssets,storage,fetchImpl,
  probeVideo:async({bytes})=>({durationSeconds:8,width:1920,height:1080,codec:"h264",checksum:sha(bytes)})});
 return{mediaIO,storage,uploaded,registered,removed,fetchImpl};
}
test("prepares owner-scoped source and keyframe bytes and probes source duration",async()=>{
 const {mediaIO}=fixture();
 const prepared=await mediaIO.prepareInput({ownerId:owner,projectId:project,sourceAssetId:sourceId,
  keyframes:[{assetId:frameId,at:0.5}]});
 assert.equal(prepared.sourceAsset.ownerId,owner);assert.equal(prepared.sourceMetadata.durationSeconds,8);
 assert.equal(prepared.keyframes[0].at,4);assert.deepEqual(prepared.keyframes[0].buffer,image);
});
test("publishes only private owner/project output receipts after QA and verifies the object",async()=>{
 const {mediaIO,uploaded,registered}=fixture();
 const objectPath=owner+"/"+project+"/"+outputId+"/output.mp4";
 const bytes=Buffer.from("private-generated-video");
 uploaded.set(objectPath,{bytes,mediaType:"video/mp4"});
 const result=await mediaIO.publish({ownerId:owner,projectId:project,sourceAssetId:sourceId,idempotencyKey:"task-1",
  output:{provider:"runway",model:"aleph2",providerTaskId:"provider-task",privateObjects:[{
   assetId:outputId,ownerId:owner,projectId:project,objectPath,mediaType:"video/mp4",byteSize:bytes.length,sha256:sha(bytes),originalName:"output.mp4",private:true
  }]},metadata:{transformationPlanId:"plan-1",qaEvidenceId:"qa-1"}});
 assert.deepEqual(result,{id:outputId,ownerId:owner,projectId:project,private:true,replayed:false});
 assert.equal(registered.get(outputId).metadata.qaEvidenceId,"qa-1");
});
test("rejects cross-tenant source/keyframe media and removes rejected private outputs",async()=>{
 const {mediaIO,removed,uploaded}=fixture();
 await assert.rejects(()=>mediaIO.prepareInput({ownerId:owner,projectId:"66666666-6666-4666-8666-666666666666",sourceAssetId:sourceId}),
  {code:"VIDEO_TRANSFORM_SOURCE_INVALID"});
 const path=owner+"/"+project+"/"+outputId+"/output.mp4";
 uploaded.set(path,{bytes:Buffer.from("x"),mediaType:"video/mp4"});
 await mediaIO.quarantine({ownerId:owner,projectId:project,output:{privateObjects:[{
  assetId:outputId,ownerId:owner,projectId:project,objectPath:path,private:true
 }]}});
 assert.deepEqual(removed,[path]);
});
test("ingests Runway output through an allowlisted HTTPS host into private object storage",async()=>{
 const {storage,uploaded}=fixture();
 const ingest=createNeonRunwayPrivateOutputIngestor({storage,validateOutputUrl:async url=>new URL(url).hostname==="cdn.runway.example",
  fetchImpl:async()=>new Response(Buffer.from("runway-output"),{status:200,headers:{"content-type":"video/mp4"}})});
 const job={id:"77777777-7777-4777-8777-777777777777",owner_id:owner,project_id:project};
 const result=await ingest({job,providerTaskId:"provider-task-1",providerOutput:{outputUrls:["https://cdn.runway.example/out.mp4"]}});
 assert.equal(result.privateObjects.length,1);assert.equal(result.privateObjects[0].private,true);
 assert.equal(uploaded.size,1);
});
test("rejects untrusted provider hosts and unsupported media types before storage writes",async()=>{
 const {storage,uploaded}=fixture();
 const ingest=createNeonRunwayPrivateOutputIngestor({storage,validateOutputUrl:async()=>false,fetchImpl:async()=>new Response("x")});
 const job={id:"77777777-7777-4777-8777-777777777777",owner_id:owner,project_id:project};
 await assert.rejects(()=>ingest({job,providerTaskId:"task",providerOutput:{outputUrls:["https://bad.example/out.mp4"]}}),
  {code:"VIDEO_TRANSFORM_OUTPUT_URL_REJECTED"});
 assert.equal(uploaded.size,0);
});
test("visual QA inspects private source and unregistered private output bytes before publication",async()=>{
 const {mediaIO,uploaded}=fixture();
 const path=owner+"/"+project+"/"+outputId+"/output.mp4",bytes=Buffer.from("qa-output");
 uploaded.set(path,{bytes,mediaType:"video/mp4"});
 let inspected;
 const qa=createNeonWorkflowTransformationVisualQa({mediaIO,inspectVideo:async input=>{inspected=input;return{passed:true,evidenceId:"qa-evidence-1"};}});
 const result=await qa.inspect({ownerId:owner,projectId:project,source:{id:sourceId},output:{privateObjects:[{
  assetId:outputId,ownerId:owner,projectId:project,objectPath:path,mediaType:"video/mp4",byteSize:bytes.length,sha256:sha(bytes),private:true
 }]},request:{operation:"object_replace"}});
 assert.equal(result.passed,true);assert.equal(result.evidenceId,"qa-evidence-1");
 assert.deepEqual(inspected.source.bytes,video);assert.deepEqual(inspected.output.bytes,bytes);
});
