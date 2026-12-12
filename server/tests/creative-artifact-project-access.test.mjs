import test from "node:test";
import assert from "node:assert/strict";
import {resolveDurableCreativeArtifactProject} from "../creative-artifact-project-access.mjs";

const actorId="123e4567-e89b-42d3-a456-426614174000";
const ownerId="223e4567-e89b-42d3-a456-426614174000";
const projectId="423e4567-e89b-42d3-a456-426614174000";
function repository(accessRole="owner"){
 const calls=[];
 return {calls,async getAccess(input){calls.push(["access",input]);return accessRole?{projectId,ownerId,accessRole}:null;},
  async get(input){calls.push(["get",input]);return{id:projectId,ownerId,name:"Durable project",description:"Cloud-only project"};}};
}
test("resolves cloud-only creative artifact project metadata from canonical project repository",async()=>{
 const repo=repository("owner");
 const project=await resolveDurableCreativeArtifactProject({projectId,actorId,repository:repo});
 assert.deepEqual(project,{id:projectId,owner_id:ownerId,name:"Durable project",description:"Cloud-only project",access_role:"owner"});
 assert.deepEqual(repo.calls,[["access",{ownerId:actorId,projectId}],["get",{ownerId:actorId,projectId}]]);
});
test("allows editor artifact writes and rejects reviewer or viewer roles",async()=>{
 const editor=repository("editor");
 assert.equal((await resolveDurableCreativeArtifactProject({projectId,actorId,repository:editor,write:true})).access_role,"editor");
 for(const role of ["reviewer","viewer"]){
  await assert.rejects(()=>resolveDurableCreativeArtifactProject({projectId,actorId,repository:repository(role),write:true}),e=>e.code==="CREATIVE_ARTIFACT_EDITOR_REQUIRED");
 }
});
test("does not resolve a missing cloud membership or a mismatched project identity",async()=>{
 await assert.rejects(()=>resolveDurableCreativeArtifactProject({projectId,actorId,repository:repository(null)}),e=>e.code==="CREATIVE_ARTIFACT_PROJECT_NOT_FOUND");
 const mismatch={getAccess:async()=>({ownerId,accessRole:"owner"}),get:async()=>({id:projectId,ownerId:actorId,name:"Wrong",description:""})};
 await assert.rejects(()=>resolveDurableCreativeArtifactProject({projectId,actorId,repository:mismatch}),e=>e.code==="CREATIVE_ARTIFACT_PROJECT_NOT_FOUND");
});
