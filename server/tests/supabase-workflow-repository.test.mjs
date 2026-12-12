import test from "node:test";
import assert from "node:assert/strict";
import { createSupabaseWorkflowRepository, SupabaseWorkflowAccessError, SupabaseWorkflowRevisionConflictError } from "../supabase-workflow-repository.mjs";

const actor="123e4567-e89b-42d3-a456-426614174000";
const editor="223e4567-e89b-42d3-a456-426614174000";
const project="423e4567-e89b-42d3-a456-426614174000";
const workflow="523e4567-e89b-42d3-a456-426614174000";
const graph={nodes:[{id:"prompt",kind:"prompt",config:{text:"Hello"}}],edges:[]};
const row={id:workflow,owner_id:actor,project_id:project,name:"Campaign",revision:3,graph:{...graph,id:workflow,projectId:project},graph_hash:"a".repeat(64),created_at:"2026-01-01T00:00:00Z",updated_at:"2026-01-02T00:00:00Z"};
function fixture({rows=[row],authorized=true,role="editor"}={}){
 const calls=[];
 const fetchImpl=async(url,options)=>{
  calls.push({url,options});
  const path=url.split("/rest/v1/")[1];
  if(options.method==="POST"){
   const body=JSON.parse(options.body);return{ok:true,status:201,async text(){return JSON.stringify([{...body,created_at:"2026-01-01T00:00:00Z",updated_at:"2026-01-01T00:00:00Z"}]);}};
  }
  if(options.method==="PATCH"){
   const body=JSON.parse(options.body);
   const current=rows.find(x=>x.id===workflow);
   if(!current||!path.includes("revision=eq."+current.revision))return{ok:true,status:200,async text(){return "[]";}};
   return{ok:true,status:200,async text(){return JSON.stringify([{...current,...body}]);}};
  }
  return{ok:true,status:200,async text(){return JSON.stringify(rows);}};
 };
 const projectAccess={async authorize(input){return authorized&&input.projectId===project&&(input.action==="read"||role==="owner"||role==="editor"&&input.action==="write");}};
 return{calls,repository:createSupabaseWorkflowRepository({url:"https://example.supabase.co",serviceRoleKey:"sb_secret_test",fetchImpl,projectAccess,idFactory:()=>workflow,clock:()=>new Date("2026-01-03T00:00:00Z")})};
}
test("reads and lists workflows from the existing Supabase application schema",async()=>{
 const f=fixture();
 const found=await f.repository.get({actorId:actor,workflowId:workflow});
 const listed=await f.repository.list({actorId:editor,projectId:project});
 assert.equal(found.id,workflow);assert.equal(found.projectId,project);
 assert.equal(listed.length,1);assert.equal(listed[0].revision,3);
 assert.ok(f.calls.every(x=>x.options.headers["accept-profile"]==="executive_visuals"));
});
test("creates a project workflow with immutable owner and deterministic graph fingerprint",async()=>{
 const f=fixture();
 const created=await f.repository.create({actorId:actor,projectId:project,name:" New campaign ",graph});
 const body=JSON.parse(f.calls[0].options.body);
 assert.equal(created.id,workflow);assert.equal(created.revision,1);assert.equal(body.owner_id,actor);
 assert.equal(body.graph.id,workflow);assert.equal(body.graph.projectId,project);assert.equal(body.graph_hash.length,64);
});
test("prevents viewer and non-member workflow writes",async()=>{
 const viewer=fixture({role:"viewer"});
 await assert.rejects(()=>viewer.repository.create({actorId:editor,projectId:project,name:"No write",graph}),SupabaseWorkflowAccessError);
 const stranger=fixture({authorized:false});
 assert.equal(await stranger.repository.get({actorId:editor,workflowId:workflow}),null);
});
test("updates workflow definitions with optimistic revision control",async()=>{
 const f=fixture();
 const updated=await f.repository.update({actorId:editor,workflowId:workflow,expectedRevision:3,name:"Updated",graph:{...graph,nodes:[...graph.nodes,{id:"merge",kind:"merge"}]}});
 assert.equal(updated.revision,4);assert.equal(updated.name,"Updated");
 assert.ok(f.calls.at(-1).url.includes("revision=eq.3"));
});
test("rejects stale revisions without writing",async()=>{
 const f=fixture();
 await assert.rejects(()=>f.repository.update({actorId:editor,workflowId:workflow,expectedRevision:2,name:"Stale"}),SupabaseWorkflowRevisionConflictError);
 assert.equal(f.calls.filter(x=>x.options.method==="PATCH").length,0);
});
test("personal workflows remain owner-scoped and malformed IDs are rejected",async()=>{
 const personal={...row,project_id:null,owner_id:actor};
 const f=fixture({rows:[personal]});
 assert.equal((await f.repository.get({actorId:actor,workflowId:workflow})).projectId,null);
 assert.equal(await f.repository.get({actorId:editor,workflowId:workflow}),null);
 await assert.rejects(()=>f.repository.list({actorId:"bad"}),/UUID/);
});

test("uses the authenticated user JWT so Supabase RLS enforces workflow reads",async()=>{
 const f=fixture();
 await f.repository.get({actorId:actor,workflowId:workflow,accessToken:"user-session-jwt"});
 assert.equal(f.calls[0].options.headers.authorization,"Bearer user-session-jwt");
 assert.equal(f.calls[0].options.headers.apikey,"sb_secret_test");
});
