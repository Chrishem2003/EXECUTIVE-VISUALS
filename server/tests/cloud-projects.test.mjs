import test from "node:test";
import assert from "node:assert/strict";
import { createCloudProjectRepository } from "../cloud-projects.mjs";

const owner="123e4567-e89b-42d3-a456-426614174000";
const editor="223e4567-e89b-42d3-a456-426614174000";
const project="423e4567-e89b-42d3-a456-426614174000";
const row={id:project,owner_id:owner,name:"Production",description:"Film project",settings:{},revision:3,created_at:"2026-10-01T00:00:00Z",updated_at:"2026-10-02T00:00:00Z",archived_at:null};
function fixture({allowed=true,actor=owner,rows=[row]}={}){
 const calls=[];
 const fetchImpl=async(url,options)=>{
  calls.push({url,options});
  if(url.includes("/auth/v1/admin/users?"))return{ok:true,status:200,async text(){return JSON.stringify({users:[{id:editor,email:"editor@example.com"}]});}};
  if(url.includes("/auth/v1/admin/users/")){const id=url.split("/").at(-1);return{ok:true,status:200,async text(){return JSON.stringify({id,email:id===owner?"owner@example.com":"editor@example.com"});}};}
  if(url.includes("/rest/v1/rpc/manage_project_membership"))return{ok:true,status:200,async text(){return JSON.stringify({ok:true,changed:true,memberId:editor,role:"editor",action:JSON.parse(options.body).p_action});}};
  if(url.includes("/rest/v1/audit_events"))return{ok:true,status:201,async text(){return JSON.stringify([]);}};
  if(url.includes("/rest/v1/project_workspace_documents")){if(options.method==="POST"||options.method==="PATCH"){const body=JSON.parse(options.body);return{ok:true,status:options.method==="POST"?201:200,async text(){return JSON.stringify([{project_id:project,revision:body.revision,document:body.document,updated_at:body.updated_at}]);}};}return{ok:true,status:200,async text(){return JSON.stringify([]);}};}
  if(url.includes("project_members?"))return{ok:true,status:200,async text(){return JSON.stringify(url.includes("select=role")?(allowed?[{role:actor===owner?"owner":"editor"}]:[]):url.includes("select=member_id")?[{member_id:editor,role:"editor",created_at:"2026-11-01T00:00:00Z"}]:[{project_id:project,role:actor===owner?"owner":"editor"}]);}};
  if(options.method==="POST")return{ok:true,status:201,async text(){return JSON.stringify([{...JSON.parse(options.body),created_at:row.created_at,updated_at:row.updated_at,revision:1,archived_at:null}]);}};
  if(options.method==="PATCH")return{ok:true,status:200,async text(){return JSON.stringify([{...row,...JSON.parse(options.body)}]);}};
  return{ok:true,status:200,async text(){return JSON.stringify(rows)}};
 };
 const repository=createCloudProjectRepository({url:"https://example.supabase.co",serviceRoleKey:"secret",fetchImpl,authorize:async({ownerId,projectId,action})=>allowed&&ownerId===actor&&(!projectId||projectId===project)&&(action==="read"||action==="write")});
 return{repository,calls};
}
test("rejects insecure or credential-bearing cloud project endpoints before network access",()=>{
 assert.throws(()=>createCloudProjectRepository({url:"http://example.supabase.co",serviceRoleKey:"secret",authorize:async()=>true}),/HTTPS/);
 assert.throws(()=>createCloudProjectRepository({url:"https://user:password@example.supabase.co",serviceRoleKey:"secret",authorize:async()=>true}),/credentials/);
});

test("creates projects with verified owner identity and validated metadata",async()=>{
 const f=fixture();const result=await f.repository.create({ownerId:owner,name:"  Production  ",description:"Brief",settings:{aspectRatio:"16:9"}});
 assert.equal(result.ownerId,owner);assert.equal(result.name,"Production");
 const body=JSON.parse(f.calls[0].options.body);assert.equal(body.owner_id,owner);assert.equal(body.name,"Production");
});
test("creates a cloud project using the exact active local project UUID",async()=>{
 const f=fixture({rows:[]});
 const result=await f.repository.create({ownerId:owner,projectId:project,name:"Production",description:"Film project"});
 assert.equal(result.id,project);
 assert.equal(JSON.parse(f.calls.at(-1).options.body).id,project);
 assert.equal(f.calls.filter(call=>call.options.method==="POST").length,1);
});
test("preserves the local project revision when bootstrapping durable metadata",async()=>{
 const f=fixture({rows:[]});
 const result=await f.repository.create({ownerId:owner,projectId:project,name:"Production",description:"Film project",revision:7});
 assert.equal(result.revision,1);
 assert.equal(JSON.parse(f.calls.at(-1).options.body).revision,7);
});

test("links an existing same-owner cloud project idempotently without overwriting it",async()=>{
 const f=fixture();
 const result=await f.repository.create({ownerId:owner,projectId:project,name:"Changed name",description:"Changed description"});
 assert.equal(result.id,project);
 assert.equal(result.name,row.name);
 assert.equal(f.calls.filter(call=>call.options.method==="POST").length,0);
});
test("does not link a project UUID owned by another account",async()=>{
 const f=fixture({rows:[{...row,owner_id:editor}]});
 await assert.rejects(()=>f.repository.create({ownerId:owner,projectId:project,name:"Production"}),e=>e.code==="CLOUD_PROJECT_ACCESS_DENIED");
 assert.equal(f.calls.filter(call=>call.options.method==="POST").length,0);
});
test("rejects malformed explicit cloud project IDs before database access",async()=>{
 const f=fixture();
 await assert.rejects(()=>f.repository.create({ownerId:owner,projectId:"not-a-uuid",name:"Production"}));
 assert.equal(f.calls.length,0);
});

test("lists owned and shared projects without duplicates and checks membership access",async()=>{
 const f=fixture();const result=await f.repository.list({ownerId:owner});
 assert.equal(result.length,1);assert.equal(result[0].id,project);
 assert.equal(f.calls.filter(x=>x.url.includes("projects?")).length,2);
});
test("restores owner-owned cloud projects even when no local authorization row exists",async()=>{
 const f=fixture({allowed:false,rows:[row]});
 const result=await f.repository.list({ownerId:owner});
 assert.equal(result.length,1);
 assert.equal(result[0].id,project);
 assert.ok(f.calls.some(call=>call.url.includes("owner_id=eq."+owner)));
});

test("reads shared projects through the authorizer",async()=>{
 const f=fixture({actor:editor});const result=await f.repository.get({ownerId:editor,projectId:project});
 assert.equal(result.id,project);
});
test("does not disclose shared projects when authorization fails",async()=>{
 const f=fixture({allowed:false,rows:[{...row,owner_id:editor}]});await assert.rejects(()=>f.repository.get({ownerId:owner,projectId:project}),e=>e.code==="CLOUD_PROJECT_ACCESS_DENIED");
});
test("uses optimistic revision updates and permits authorized editors",async()=>{
 const f=fixture({actor:editor});const result=await f.repository.update({ownerId:editor,projectId:project,expectedRevision:3,name:"Updated"});
 assert.equal(result.revision,4);assert.ok(f.calls.at(-1).url.includes("revision=eq.3"));
});
test("rejects stale project revisions before mutation",async()=>{
 const f=fixture();await assert.rejects(()=>f.repository.update({ownerId:owner,projectId:project,expectedRevision:2,name:"Updated"}),e=>e.code==="CLOUD_PROJECT_REVISION_CONFLICT");
 assert.equal(f.calls.filter(x=>x.options.method==="PATCH").length,0);
});
test("archives without deleting project records",async()=>{
 const f=fixture();const result=await f.repository.archive({ownerId:owner,projectId:project,expectedRevision:3});
 assert.equal(result.archived,true);assert.equal(result.revision,4);
});

test("prevents project editors from archiving the owner's project",async()=>{
 const f=fixture({actor:editor});
 await assert.rejects(()=>f.repository.archive({ownerId:editor,projectId:project,expectedRevision:3}),e=>e.code==="CLOUD_PROJECT_ACCESS_DENIED");
 assert.equal(f.calls.filter(x=>x.options.method==="PATCH").length,0);
});

test("reads owner and membership access from durable project records",async()=>{
 const f=fixture({actor:editor});
 const owned=await f.repository.getAccess({ownerId:owner,projectId:project});
 assert.deepEqual(owned,{projectId:project,ownerId:owner,accessRole:"owner"});
 const shared=await f.repository.getAccess({ownerId:editor,projectId:project});
 assert.deepEqual(shared,{projectId:project,ownerId:owner,accessRole:"editor"});
 const denied=await fixture({allowed:false}).repository.getAccess({ownerId:editor,projectId:project});
 assert.equal(denied,null);
});

test("lists durable project members using Supabase Auth identities",async()=>{
 const f=fixture({actor:editor});
 const result=await f.repository.listMembers({ownerId:editor,projectId:project});
 assert.deepEqual(result.owner,{id:owner,email:"owner@example.com"});
 assert.deepEqual(result.members,[{id:editor,email:"editor@example.com",role:"editor",createdAt:"2026-11-01T00:00:00Z"}]);
 assert.ok(f.calls.some(call=>call.url.includes("/auth/v1/admin/users/"+owner)));
 assert.ok(f.calls.some(call=>call.url.includes("/auth/v1/admin/users/"+editor)));
});

test("finds an exact Supabase Auth email match without exposing Auth schema",async()=>{
 const f=fixture();const user=await f.repository.findAuthUserByEmail(" EDITOR@example.com ");
 assert.deepEqual(user,{id:editor,email:"editor@example.com"});
 const call=f.calls.find(x=>x.url.includes("/auth/v1/admin/users?"));
 assert.ok(call.url.includes("filter=editor%40example.com"));
 assert.equal(call.options.headers.apikey,"secret");
});
test("validates membership role and calls the atomic database RPC",async()=>{
 const f=fixture();const result=await f.repository.mutateMembership({actorId:owner,projectId:project,memberId:editor,role:"editor",action:"upsert"});
 assert.equal(result.ok,true);assert.equal(result.changed,true);
 const call=f.calls.find(x=>x.url.includes("/rpc/manage_project_membership"));
 assert.deepEqual(JSON.parse(call.options.body),{p_actor_id:owner,p_project_id:project,p_member_id:editor,p_role:"editor",p_action:"upsert"});
 await assert.rejects(()=>f.repository.mutateMembership({actorId:owner,projectId:project,memberId:editor,role:"owner",action:"upsert"}));
});
test("records durable audit events through the protected application schema",async()=>{
 const f=fixture();await f.repository.recordAudit({ownerId:owner,projectId:project,eventType:"project.updated",subjectType:"project",subjectId:project,details:{revision:4}});
 const call=f.calls.find(x=>x.url.includes("/rest/v1/audit_events"));
 assert.equal(JSON.parse(call.options.body).event_type,"project.updated");
});

test("returns no account for an email that has no exact Auth match",async()=>{
 const f=fixture();const user=await f.repository.findAuthUserByEmail("nobody@example.com");
 assert.equal(user,null);
});
test("rejects malformed member email before making an Auth request",async()=>{
 const f=fixture();await assert.rejects(()=>f.repository.findAuthUserByEmail("not-an-email"),e=>e.code==="INVALID_MEMBER_EMAIL");
 assert.equal(f.calls.length,0);
});

test("reads a missing durable workspace document as revision zero",async()=>{
 const f=fixture();const result=await f.repository.getWorkspaceDocument({ownerId:owner,projectId:project});
 assert.deepEqual(result,{projectId:project,revision:0,document:{},updatedAt:null});
});
test("creates a durable workspace document with an initial revision",async()=>{
 const f=fixture();const result=await f.repository.saveWorkspaceDocument({ownerId:owner,projectId:project,expectedRevision:0,document:{brief:{title:"Launch"}}});
 assert.equal(result.revision,1);assert.deepEqual(result.document,{brief:{title:"Launch"}});
 const write=f.calls.find(x=>x.url.includes("/rest/v1/project_workspace_documents")&&x.options.method==="POST");
 assert.equal(JSON.parse(write.options.body).revision,1);
});
test("rejects stale workspace revisions before writing",async()=>{
 const f=fixture();await assert.rejects(()=>f.repository.saveWorkspaceDocument({ownerId:owner,projectId:project,expectedRevision:1,document:{}}),e=>e.code==="CLOUD_WORKSPACE_REVISION_CONFLICT");
 assert.equal(f.calls.some(x=>x.url.includes("/rest/v1/project_workspace_documents")&&["POST","PATCH"].includes(x.options.method)),false);
});
