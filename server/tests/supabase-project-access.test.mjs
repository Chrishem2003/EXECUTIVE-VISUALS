import test from "node:test";
import assert from "node:assert/strict";
import { createSupabaseProjectAccessRepository } from "../supabase-project-access.mjs";

const owner="123e4567-e89b-42d3-a456-426614174000";
const editor="223e4567-e89b-42d3-a456-426614174000";
const reviewer="323e4567-e89b-42d3-a456-426614174000";
const project="423e4567-e89b-42d3-a456-426614174000";
const asset="523e4567-e89b-42d3-a456-426614174000";
const projectRow={id:project,owner_id:owner,name:"Workspace",description:"",settings:{},revision:3,created_at:"2026-01-01T00:00:00Z",updated_at:"2026-01-02T00:00:00Z",archived_at:null};
function fixture({role="editor",workspace=true,assetRow=true}={}){
 const calls=[];
 const fetchImpl=async(url,options)=>{
  calls.push({url,options});
  const path=url.split("/rest/v1/")[1];
  let rows=[];
  if(path.startsWith("projects?"))rows=[projectRow];
  else if(path.startsWith("project_members?"))rows=[{role}];
  else if(path.startsWith("project_workspace_documents?"))rows=workspace?[{project_id:project,revision:7,document:{brief:"A campaign"},updated_at:"2026-01-03T00:00:00Z"}]:[];
  else if(path.startsWith("assets?"))rows=assetRow?[{id:asset,owner_id:owner,project_id:project,original_name:"source.mp4",media_type:"video/mp4",byte_size:42,sha256:"a".repeat(64),storage_bucket:"executive-visuals-media",object_path:"projects/"+project+"/source.mp4",metadata:{},created_at:"2026-01-03T00:00:00Z"}]:[];
  return{ok:true,status:200,async text(){return JSON.stringify(rows);}};
 };
 return{calls,repository:createSupabaseProjectAccessRepository({url:"https://example.supabase.co",serviceRoleKey:"sb_secret_test",fetchImpl})};
}
test("project access resolves owner and member roles from Supabase",async()=>{
 const f=fixture();
 assert.equal((await f.repository.getProjectAccess({actorId:owner,projectId:project})).access_role,"owner");
 assert.equal((await f.repository.getProjectAccess({actorId:editor,projectId:project})).access_role,"editor");
 assert.ok(f.calls.every(x=>x.options.headers.apikey==="sb_secret_test"));
 assert.ok(f.calls.every(x=>!Object.hasOwn(x.options.headers,"authorization")));
});
test("authorization distinguishes read, write and approval roles",async()=>{
 const f=fixture({role:"reviewer"});
 assert.equal(await f.repository.authorize({actorId:reviewer,projectId:project,action:"read"}),true);
 assert.equal(await f.repository.authorize({actorId:reviewer,projectId:project,action:"write"}),false);
 assert.equal(await f.repository.authorize({actorId:reviewer,projectId:project,action:"approval"}),true);
 const viewer=fixture({role:"viewer"});
 assert.equal(await viewer.repository.authorize({actorId:editor,projectId:project,action:"write"}),false);
});
test("workspace context and asset references are resolved only after project read authorization",async()=>{
 const f=fixture();
 const doc=await f.repository.getWorkspaceDocument({actorId:editor,projectId:project});
 const media=await f.repository.getAsset({actorId:editor,projectId:project,assetId:asset});
 assert.equal(doc.revision,7);assert.equal(doc.document.brief,"A campaign");
 assert.equal(media.objectPath,"projects/"+project+"/source.mp4");assert.equal(media.byteSize,42);
});
test("does not expose workspace documents or assets to non-members",async()=>{
 const f=fixture({role:"not-a-project-role"});
 assert.equal(await f.repository.getWorkspaceDocument({actorId:editor,projectId:project}),null);
 assert.equal(await f.repository.getAsset({actorId:editor,projectId:project,assetId:asset}),null);
});
test("rejects malformed identifiers before issuing Supabase requests",async()=>{
 const f=fixture();
 await assert.rejects(()=>f.repository.getProjectAccess({actorId:"bad",projectId:project}),/UUID/);
 assert.equal(f.calls.length,0);
});

test("uses the user JWT for workspace and asset reads while retaining the server apikey",async()=>{
 const f=fixture();
 await f.repository.getWorkspaceDocument({actorId:editor,projectId:project,accessToken:"user-session-jwt"});
 await f.repository.getAsset({actorId:editor,projectId:project,assetId:asset,accessToken:"user-session-jwt"});
 const reads=f.calls.filter(x=>x.url.includes("project_workspace_documents")||x.url.includes("assets?"));
 assert.equal(reads.length,2);
 assert.ok(reads.every(x=>x.options.headers.authorization==="Bearer user-session-jwt"));
 assert.ok(reads.every(x=>x.options.headers.apikey==="sb_secret_test"));
});
