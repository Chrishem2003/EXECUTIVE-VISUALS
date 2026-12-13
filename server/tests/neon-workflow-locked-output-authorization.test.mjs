import test from "node:test";
import assert from "node:assert/strict";
import {authorizeNeonWorkflowLockedOutputs} from "../neon-workflow-locked-output-authorization.mjs";

const ownerId="123e4567-e89b-42d3-a456-426614174000";
const projectId="223e4567-e89b-42d3-a456-426614174000";
const assetA="323e4567-e89b-42d3-a456-426614174000";
const assetB="423e4567-e89b-42d3-a456-426614174000";
const graph={nodes:[
 {id:"source",lockedOutputIds:[assetA,assetB]},
 {id:"render",lockedOutputIds:[assetA]}
]};

test("authorizes reused outputs only through the durable owner/project-scoped asset repository",async()=>{
 const calls=[];
 const result=await authorizeNeonWorkflowLockedOutputs({
  graph,reusedNodeIds:["source","render"],ownerId,projectId,
  assets:{get:async input=>{calls.push(input);return{id:input.assetId,ownerId,projectId,state:"ready"};}}
 });
 assert.deepEqual(result,{ready:true,authorized:true,checked:2});
 assert.deepEqual(calls,[{assetId:assetA,ownerId,projectId},{assetId:assetB,ownerId,projectId}]);
});

test("rejects assets hidden by owner or project scoping without falling back to local storage",async()=>{
 const result=await authorizeNeonWorkflowLockedOutputs({
  graph,reusedNodeIds:["source"],ownerId,projectId,
  assets:{get:async()=>null}
 });
 assert.deepEqual(result,{ready:true,authorized:false,reason:"locked_output_missing"});
});

test("fails closed when a durable asset repository or canonical project scope is unavailable",async()=>{
 const noRepository=await authorizeNeonWorkflowLockedOutputs({graph,reusedNodeIds:["source"],ownerId,projectId});
 assert.equal(noRepository.ready,false);
 assert.equal(noRepository.reason,"durable_asset_repository_unavailable");
 const noProject=await authorizeNeonWorkflowLockedOutputs({
  graph,reusedNodeIds:["source"],ownerId,projectId:null,
  assets:{get:async()=>null}
 });
 assert.equal(noProject.ready,false);
});

test("fails closed on invalid graph references, IDs and repository receipts",async()=>{
 assert.equal((await authorizeNeonWorkflowLockedOutputs({graph,reusedNodeIds:["missing"],ownerId,projectId,assets:{get:async()=>null}})).reason,"node_missing");
 assert.equal((await authorizeNeonWorkflowLockedOutputs({graph:{nodes:[{id:"x",lockedOutputIds:["../../other"]}]},reusedNodeIds:["x"],ownerId,projectId,assets:{get:async()=>null}})).reason,"asset_id_invalid");
 assert.equal((await authorizeNeonWorkflowLockedOutputs({graph,reusedNodeIds:["source"],ownerId,projectId,assets:{get:async()=>({id:assetA,ownerId:projectId,projectId,state:"ready"})}})).reason,"durable_asset_receipt_invalid");
});
