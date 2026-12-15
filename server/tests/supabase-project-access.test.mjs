import test from "node:test";
import assert from "node:assert/strict";
import {createSupabaseProjectAccessRepository} from "../supabase-project-access.mjs";

const actor="123e4567-e89b-42d3-a456-426614174000";
const owner="223e4567-e89b-42d3-a456-426614174000";
const project="323e4567-e89b-42d3-a456-426614174000";
const base="https://project.supabase.co";
function fixture({projectOwner=owner,role="viewer",document=true}={}){
 const calls=[];
 const fetchImpl=async(url,options)=>{
  calls.push({url:String(url),options});
  const parsed=new URL(url);
  let rows=[];
  if(parsed.pathname.endsWith("/projects"))rows=[{id:project,owner_id:projectOwner,archived_at:null}];
  else if(parsed.pathname.endsWith("/project_members"))rows=role?[{role}]:[];
  else if(parsed.pathname.endsWith("/project_workspace_documents"))rows=document?[{project_id:project,revision:7,document:{title:"Authorized workspace"},updated_at:"2026-12-15T12:00:00.000Z"}]:[];
  return new Response(JSON.stringify(rows),{status:200,headers:{"content-type":"application/json"}});
 };
 return{calls,repository:createSupabaseProjectAccessRepository({url:base,serviceRoleKey:"test-service-role-key",fetchImpl})};
}

test("Supabase project authority resolves project owners without relying on local SQLite membership",async()=>{
 const f=fixture({projectOwner:actor,role:null});
 assert.deepEqual(await f.repository.getProjectAccess({actorId:actor,projectId:project}),{projectId:project,ownerId:actor,access_role:"owner"});
 assert.equal(f.calls.length,1);
 assert.equal(new URL(f.calls[0].url).pathname,"/rest/v1/projects");
});

test("viewer membership grants read access but never write or approval authority",async()=>{
 const f=fixture({role:"viewer"});
 assert.equal(await f.repository.authorize({actorId:actor,projectId:project,action:"read"}),true);
 assert.equal(await f.repository.authorize({actorId:actor,projectId:project,action:"write"}),false);
 assert.equal(await f.repository.authorize({actorId:actor,projectId:project,action:"approval"}),false);
});

test("editor membership grants write while reviewer membership grants approval but not write",async()=>{
 const editor=fixture({role:"editor"});
 assert.equal(await editor.repository.authorize({actorId:actor,projectId:project,action:"write"}),true);
 assert.equal(await editor.repository.authorize({actorId:actor,projectId:project,action:"approval"}),true);
 const reviewer=fixture({role:"reviewer"});
 assert.equal(await reviewer.repository.authorize({actorId:actor,projectId:project,action:"write"}),false);
 assert.equal(await reviewer.repository.authorize({actorId:actor,projectId:project,action:"approval"}),true);
});

test("workspace context is returned only after project read authorization",async()=>{
 const f=fixture({role:"viewer"});
 const workspace=await f.repository.getWorkspaceDocument({actorId:actor,projectId:project});
 assert.deepEqual(workspace,{projectId:project,revision:7,document:{title:"Authorized workspace"},updatedAt:"2026-12-15T12:00:00.000Z"});
 assert.equal(new URL(f.calls.at(-1).url).pathname,"/rest/v1/project_workspace_documents");
 const denied=fixture({role:null});
 assert.equal(await denied.repository.getWorkspaceDocument({actorId:actor,projectId:project}),null);
 assert.equal(denied.calls.length,2,"workspace document lookup must not run for a non-member");
});

test("invalid identifiers and unknown roles fail closed",async()=>{
 const f=fixture({role:"administrator"});
 assert.equal(await f.repository.authorize({actorId:"not-a-uuid",projectId:project,action:"read"}),false);
 assert.equal(await f.repository.authorize({actorId:actor,projectId:project,action:"write"}),false);
 assert.equal(await f.repository.authorize({actorId:actor,projectId:project,action:"approval"}),false);
});
