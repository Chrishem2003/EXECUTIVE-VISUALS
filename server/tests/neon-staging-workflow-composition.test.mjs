import test from "node:test";
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {createNeonStagingWorkflowNodeExecutor,createNeonWorkflowPrivateImageReferenceResolver} from "../neon-staging-workflow-composition.mjs";

const bytes=Buffer.from("private-image-reference");
const ownerId="11111111-1111-4111-8111-111111111111";
const projectId="22222222-2222-4222-8222-222222222222";
const assetId="33333333-3333-4333-8333-333333333333";
const sha256=createHash("sha256").update(bytes).digest("hex");
const asset={id:assetId,ownerId,projectId,objectPath:ownerId+"/"+projectId+"/"+assetId+"/source.png",
 mediaType:"image/png",byteSize:bytes.length,sha256,state:"ready"};

test("private image reference resolver reads only the exact tenant asset and verifies bytes",async()=>{
 let requested=null;
 const resolve=createNeonWorkflowPrivateImageReferenceResolver({
  assets:{async get(input){requested=input;return asset;}},
  storage:{endpoint:"https://storage.example.test",async createSignedUrl(path){assert.equal(path,asset.objectPath);return "https://storage.example.test/"+path+"?signature=valid";}},
  fetchImpl:async url=>{assert.match(String(url),/^https:\/\/storage\.example\.test\//);return new Response(bytes,{status:200,headers:{"content-length":String(bytes.length),"content-type":"image/png"}});}
 });
 const result=await resolve({assetId,ownerId,projectId});
 assert.deepEqual(requested,{assetId,ownerId,projectId});
 assert.equal(result,"data:image/png;base64,"+bytes.toString("base64"));
});

test("private image reference resolver rejects cross-tenant or corrupted asset bytes",async()=>{
 const resolveMissing=createNeonWorkflowPrivateImageReferenceResolver({
  assets:{async get(){return null;}},storage:{endpoint:"https://storage.example.test",async createSignedUrl(){throw new Error("must not sign");}},
  fetchImpl:async()=>{throw new Error("must not fetch");}
 });
 await assert.rejects(()=>resolveMissing({assetId,ownerId,projectId}),error=>error.code==="WORKFLOW_IMAGE_REFERENCE_INVALID");
 const resolveCorrupt=createNeonWorkflowPrivateImageReferenceResolver({
  assets:{async get(){return asset;}},storage:{endpoint:"https://storage.example.test",async createSignedUrl(){return "https://storage.example.test/object?signature=valid";}},
  fetchImpl:async()=>new Response(Buffer.from("tampered"),{status:200})
 });
 await assert.rejects(()=>resolveCorrupt({assetId,ownerId,projectId}),error=>error.code==="WORKFLOW_IMAGE_REFERENCE_INTEGRITY_FAILED");
});

test("default Neon workflow composition registers the existing video adapters and gated FAL image adapter",async()=>{
 const workflowAssets={async get(){return asset;},async reserveUpload(){},async completeUpload(){},async cancelUpload(){}};
 const storage={endpoint:"https://storage.example.test",async createSignedUrl(){return "https://storage.example.test/object?signature=valid";},
  async upload(){},async verifyObject(){},async remove(){}};
 const videoProvider={provider:"runway",model:"gen4_turbo",async preflight(){},async submit(){},async getStatus(){},
  async ingestOutputs(){},async resolveActualCost(){}};
 const execute=await createNeonStagingWorkflowNodeExecutor({
  env:{FAL_KEY:"test-key",FAL_IMAGE_MODEL:"fal-ai/flux-pro"},
  workerAdapters:[videoProvider,{provider:"legacy-fal",model:"legacy",async submit(){},async getStatus(){},async ingestOutputs(){},async resolveActualCost(){}}],workflowAssets,storage,authorizeJob:async()=>true,
  workspaceContext:async()=>({document:{},revision:1})
 });
 assert.equal(typeof execute,"function");
 assert.deepEqual(execute.composition,{video:true,image:true,audio:false,translation:false,workspace:true,privateImageReferences:true});
});

test("default Neon workflow composition leaves paid image execution unregistered without explicit provider gates",async()=>{
 const execute=await createNeonStagingWorkflowNodeExecutor({
  env:{},workerAdapters:[],workflowAssets:{async get(){return asset;},async reserveUpload(){},async completeUpload(){},async cancelUpload(){}},
  storage:{endpoint:"https://storage.example.test",async createSignedUrl(){},async upload(){},async verifyObject(){},async remove(){}},
  authorizeJob:async()=>true
 });
 assert.deepEqual(execute.composition,{video:false,image:false,audio:false,translation:false,workspace:false,privateImageReferences:false});
});


test("legacy video adapters without non-billable preflight are not registered as workflow capabilities",async()=>{
 const execute=await createNeonStagingWorkflowNodeExecutor({
  env:{},workerAdapters:[{provider:"fal",model:"legacy",async submit(){},async getStatus(){},async ingestOutputs(){},async resolveActualCost(){}}],
  authorizeJob:async()=>true
 });
 assert.equal(execute.composition.video,false);
});


test("default Neon workflow composition registers ElevenLabs only with durable ready repositories",async()=>{
 const ready=async()=>({ready:true});
 const workflowAssets={checkReadiness:ready,async get(){return null;},async register(){},async reserveUpload(){},async completeUpload(){},async cancelUpload(){}};
 const storage={endpoint:"https://storage.example.test",bucket:"executive-visuals-media",checkReadiness:ready,
  async createSignedUrl(){return "https://storage.example.test/signed";},async upload(){},async verifyObject(){},async remove(){}};
 const workflowExecutions={checkReadiness:ready,async getFinancialSettlementContext(){return{providerReservations:[]};}};
 const workflowDubbingRepository={checkReadiness:ready,async getDubbingFinancialEvidence(){return null;},async registerTask(){return{recorded:false};},
  async getDubbingTaskByNode(){return null;},async getDubbingTask(){return null;},async claimDubbingCompletion(){return null;},
  async renewDubbingLease(){return false;},async checkpointDubbingOutput(){return false;},async markDubbingState(){return false;}};
 const workflowProviderOperationRepository={checkReadiness:ready,async beginOperation(){return{state:"new"};},async getOperation(){return null;},
  async markSubmitting(){return{recorded:false};},async recordSubmission(){return{recorded:false};},async completeOperation(){return{settled:false};},
  async markReconciliationRequired(){return{recorded:false};}};
 const execute=await createNeonStagingWorkflowNodeExecutor({
  env:{ELEVENLABS_ENABLED:"true",ELEVENLABS_ALLOW_REMOTE:"true",ELEVENLABS_API_KEY:"test-only-never-submitted"},
  workflowAssets,storage,workflowExecutions,workflowDubbingRepository,workflowProviderOperationRepository,
  authorizeJob:async()=>true
 });
 assert.equal(execute.composition.audio,true);
 assert.equal(execute.audioAdapter.provider,"elevenlabs");
 assert.equal(typeof execute.audioAdapter.generateSpeech,"function");
 assert.equal(typeof execute.audioAdapter.completeDubbing,"function");
});

test("enabled ElevenLabs fails closed when its durable provider-operation repository is not ready",async()=>{
 const ready=async()=>({ready:true});
 const workflowAssets={checkReadiness:ready,async get(){return null;},async register(){}};
 const storage={endpoint:"https://storage.example.test",bucket:"executive-visuals-media",checkReadiness:ready,
  async createSignedUrl(){},async upload(){},async verifyObject(){},async remove(){}};
 const workflowExecutions={checkReadiness:ready,async getFinancialSettlementContext(){return{providerReservations:[]};}};
 const workflowDubbingRepository={checkReadiness:ready,async getDubbingFinancialEvidence(){return null;}};
 const workflowProviderOperationRepository={checkReadiness:async()=>({ready:false})};
 await assert.rejects(()=>createNeonStagingWorkflowNodeExecutor({
  env:{ELEVENLABS_ENABLED:"true",ELEVENLABS_ALLOW_REMOTE:"true",ELEVENLABS_API_KEY:"test-only-never-submitted"},
  workflowAssets,storage,workflowExecutions,workflowDubbingRepository,workflowProviderOperationRepository,
  authorizeJob:async()=>true
 }),/operation journal, dubbing lifecycle/);
});
