import test from "node:test";
import assert from "node:assert/strict";
import {createNeonWorkflowNodeExecutor} from "../neon-workflow-node-executor.mjs";

test("evaluates prompt and text nodes without touching legacy SQLite",async()=>{
 const execute=createNeonWorkflowNodeExecutor();
 const output=await execute({node:{id:"prompt-1",kind:"prompt",config:{prompt:"A cinematic sunrise"},outputs:[{id:"text",type:"text"}]}});
 assert.deepEqual(output,{text:"A cinematic sunrise"});
});

test("maps dependency values by source and target ports for merge nodes",async()=>{
 const execute=createNeonWorkflowNodeExecutor();
 const output=await execute({node:{id:"merge-1",kind:"merge",inputs:[{id:"items",multiple:true}],outputs:[{id:"result"}]},
  dependencies:[
   {edge:{sourcePortId:"image",targetPortId:"items"},output:{image:"asset-a"}},
   {edge:{sourcePortId:"video",targetPortId:"items"},output:{video:"asset-b"}}
  ]});
 assert.deepEqual(output,{result:["asset-a","asset-b"],items:["asset-a","asset-b"]});
});

test("blocks provider and media nodes before any remote side effect",async()=>{
 const execute=createNeonWorkflowNodeExecutor();
 await assert.rejects(()=>execute({node:{id:"generate-1",kind:"video.generate",config:{model:"premium"}}}),
  error=>error.code==="WORKFLOW_NODE_ADAPTER_NOT_READY"&&error.blocked===true);
});

test("enforces lease checks around deterministic node evaluation",async()=>{
 const execute=createNeonWorkflowNodeExecutor();let checks=0;
 await execute({node:{id:"prompt-1",kind:"text",config:{text:"safe"}},assertLease:async()=>{checks++;}});
 assert.equal(checks,2);
});

test("rejects oversized prompt text",async()=>{
 const execute=createNeonWorkflowNodeExecutor();
 await assert.rejects(()=>execute({node:{id:"prompt-1",kind:"text",config:{text:"x".repeat(30001)}}}),
  error=>error.code==="WORKFLOW_TEXT_TOO_LARGE"&&error.blocked===true);
});

const ownerId="123e4567-e89b-42d3-a456-426614174000";
const projectId="223e4567-e89b-42d3-a456-426614174000";
const assetId="323e4567-e89b-42d3-a456-426614174000";
const asset={id:assetId,ownerId,projectId,objectPath:ownerId+"/"+projectId+"/"+assetId+"/source.png",
 mediaType:"image/png",byteSize:12,sha256:"a".repeat(64),state:"ready"};

test("resolves a private reference only inside the claimed owner and project and verifies its bytes",async()=>{
 let lookup,verification;
 const execute=createNeonWorkflowNodeExecutor({
  assets:{async get(input){lookup=input;return asset;}},
  storage:{async verifyObject(path,options){verification={path,options};return{size:12,sha256:asset.sha256};}}
 });
 const output=await execute({node:{id:"reference-1",kind:"reference",config:{assetId},outputs:[{id:"image"}]},
  job:{owner_id:ownerId,project_id:projectId},run:{ownerId,projectId}});
 assert.deepEqual(lookup,{assetId,ownerId,projectId});
 assert.equal(verification.path,asset.objectPath);
 assert.equal(verification.options.expectedSha256,asset.sha256);
 assert.deepEqual(output,{image:assetId,asset:assetId,assetId,media:assetId,mediaType:"image/png",sha256:asset.sha256,byteSize:12});
});

test("fails closed before asset lookup when claimed job and immutable run identities disagree or are incomplete",async()=>{
 let lookups=0;
 const execute=createNeonWorkflowNodeExecutor({
  assets:{async get(){lookups++;return asset;}},
  storage:{async verifyObject(){return{size:12,sha256:asset.sha256};}}
 });
 const otherOwner="423e4567-e89b-42d3-a456-426614174000";
 const otherProject="523e4567-e89b-42d3-a456-426614174000";
 const contexts=[
  {job:{owner_id:ownerId,project_id:projectId},run:{ownerId:otherOwner,projectId}},
  {job:{owner_id:ownerId,project_id:projectId},run:{ownerId,projectId:otherProject}},
  {job:{owner_id:ownerId,project_id:null},run:{ownerId,projectId:null}},
  {job:{owner_id:ownerId,project_id:projectId},run:null},
  {job:null,run:{ownerId,projectId}}
 ];
 for(const context of contexts){
  await assert.rejects(
   ()=>execute({node:{id:"reference-1",kind:"reference",config:{assetId}},...context}),
   error=>error.code==="WORKFLOW_ASSET_SCOPE_INVALID"&&error.blocked===true
  );
 }
 assert.equal(lookups,0);
});

test("blocks an asset outside the claimed tenant without attempting object storage",async()=>{
 let storageReads=0;
 const execute=createNeonWorkflowNodeExecutor({
  assets:{async get(){return null;}},
  storage:{async verifyObject(){storageReads++;}}
 });
 await assert.rejects(()=>execute({node:{id:"reference-1",kind:"reference",config:{assetId}},
  job:{owner_id:ownerId,project_id:projectId},run:{ownerId,projectId}}),
  error=>error.code==="WORKFLOW_ASSET_NOT_FOUND"&&error.blocked===true);
 assert.equal(storageReads,0);
});

test("quarantines a private asset when its verified bytes fail checksum validation",async()=>{
 let quarantine;
 const execute=createNeonWorkflowNodeExecutor({
  assets:{async get(){return asset;},async quarantine(input){quarantine=input;return true;}},
  storage:{async verifyObject(){throw Object.assign(new Error("checksum mismatch"),{code:"NEON_OBJECT_SHA256_MISMATCH"});}}
 });
 await assert.rejects(()=>execute({node:{id:"reference-1",kind:"reference",config:{assetId}},
  job:{owner_id:ownerId,project_id:projectId},run:{ownerId,projectId}}),
  error=>error.code==="WORKFLOW_ASSET_INTEGRITY_FAILED"&&error.blocked===true);
 assert.deepEqual(quarantine,{assetId,ownerId,projectId,reason:"NEON_OBJECT_SHA256_MISMATCH"});
});
