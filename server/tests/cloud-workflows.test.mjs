import test from "node:test";
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {createCloudWorkflowRepository} from "../cloud-workflows.mjs";

const owner="123e4567-e89b-42d3-a456-426614174000";
const editor="223e4567-e89b-42d3-a456-426614174000";
const project="323e4567-e89b-42d3-a456-426614174000";
const workflow="423e4567-e89b-42d3-a456-426614174000";
const graph={id:workflow,projectId:project,nodes:[{id:"prompt",kind:"prompt"}],edges:[]};
const hash=createHash("sha256").update(JSON.stringify(graph)).digest("hex");
const stamp="2026-11-30T12:00:00.000Z";
const row={id:workflow,owner_id:owner,project_id:project,name:"Launch film",revision:2,graph,graph_hash:hash,created_at:stamp,updated_at:stamp};
function fixture({rows=[row],allow=true,actor=owner}={}){
 const state=rows.map(x=>structuredClone(x)),calls=[];
 const fetchImpl=async(url,options)=>{
  calls.push({url,options});
  const parsed=new URL(url),path=parsed.pathname.split("/").at(-1);
  let result=[];
  if(path==="workflows"){
   if(options.method==="POST"){
    const body=JSON.parse(options.body),created={...body,created_at:stamp,updated_at:stamp};
    state.push(created);result=[created];
   }else if(options.method==="PATCH"){
    const id=parsed.searchParams.get("id")?.replace("eq.",""),revision=Number(parsed.searchParams.get("revision")?.replace("eq.",""));
    const current=state.find(x=>x.id===id&&x.revision===revision&&x.owner_id===parsed.searchParams.get("owner_id")?.replace("eq.",""));
    if(current){Object.assign(current,JSON.parse(options.body));result=[current];}
   }else{
    const id=parsed.searchParams.get("id")?.replace("eq.","");
    const ownerFilter=parsed.searchParams.get("owner_id")?.replace("eq.","");
    const projectFilter=parsed.searchParams.get("project_id");
    result=state.filter(x=>(!id||x.id===id)&&(!ownerFilter||x.owner_id===ownerFilter)&&
      (!projectFilter||projectFilter.startsWith("in.(")&&projectFilter.slice(4,-1).split(",").includes(x.project_id)));
   }
  }
  return{ok:true,status:options.method==="POST"?201:200,async text(){return JSON.stringify(result);}};
 };
 const repository=createCloudWorkflowRepository({url:"https://example.supabase.co",serviceRoleKey:"secret",fetchImpl,
  authorize:async({actorId,projectId,action})=>allow&&[owner,editor].includes(actorId)&&projectId===project&&["read","write"].includes(action)});
 return{repository,calls,state};
}

test("rejects insecure Supabase workflow endpoints before network access",()=>{
 assert.throws(()=>createCloudWorkflowRepository({url:"http://example.supabase.co",serviceRoleKey:"secret",authorize:async()=>true}),/HTTPS/);
 assert.throws(()=>createCloudWorkflowRepository({url:"https://user:pass@example.supabase.co",serviceRoleKey:"secret",authorize:async()=>true}),/credentials/);
});

test("creates durable workflow definitions with server-side schema headers and a verified graph hash",async()=>{
 const f=fixture({rows:[]});
 const created=await f.repository.create({actorId:owner,workflowId:workflow,ownerId:owner,projectId:project,name:" Launch film ",graph,graphHash:hash});
 assert.equal(created.id,workflow);assert.equal(created.revision,1);assert.equal(created.graph_hash,hash);
 const call=f.calls.at(-1);assert.equal(call.options.method,"POST");
 assert.equal(call.options.headers["content-profile"],"executive_visuals");
 assert.equal(call.options.headers["accept-profile"],"executive_visuals");
 const body=JSON.parse(call.options.body);assert.equal(body.owner_id,owner);assert.equal(body.project_id,project);
});

test("replays the same workflow creation idempotently but rejects a conflicting reuse of its UUID",async()=>{
 const f=fixture({rows:[]});
 const created=await f.repository.create({actorId:owner,workflowId:workflow,ownerId:owner,projectId:project,name:"Launch film",graph,graphHash:hash});
 const replay=await f.repository.create({actorId:owner,workflowId:workflow,ownerId:owner,projectId:project,name:"Launch film",graph,graphHash:hash});
 assert.equal(replay.id,created.id);
 await assert.rejects(f.repository.create({actorId:owner,workflowId:workflow,ownerId:owner,projectId:project,name:"Different name",graph,graphHash:hash}),e=>e.code==="CLOUD_WORKFLOW_IDEMPOTENCY_CONFLICT");
 assert.equal(f.calls.filter(x=>x.options.method==="POST").length,1);
});

test("rejects invalid graph hashes and unauthorized writes before mutation",async()=>{
 const f=fixture({rows:[]});
 await assert.rejects(f.repository.create({actorId:owner,workflowId:workflow,ownerId:owner,projectId:project,name:"Film",graph,graphHash:"a".repeat(64)}),e=>e.code==="WORKFLOW_HASH_MISMATCH");
 const denied=fixture({rows:[],allow:false});
 await assert.rejects(denied.repository.create({actorId:editor,workflowId:workflow,ownerId:owner,projectId:project,name:"Film",graph,graphHash:hash}),e=>e.code==="CLOUD_WORKFLOW_ACCESS_DENIED");
 assert.equal(f.calls.filter(x=>x.options.method==="POST").length,0);
 assert.equal(denied.calls.filter(x=>x.options.method==="POST").length,0);
});

test("supports owner-only personal workflows without granting project access",async()=>{
 const f=fixture({rows:[]});
 const personal={nodes:[{id:"n1",kind:"prompt"}],edges:[]};
 const personalWorkflow="523e4567-e89b-42d3-a456-426614174000";
 const result=await f.repository.create({actorId:owner,workflowId:personalWorkflow,ownerId:owner,projectId:null,name:"Personal",graph:personal});
 assert.equal(result.project_id,null);
 await assert.rejects(f.repository.create({actorId:editor,workflowId:personalWorkflow,ownerId:owner,projectId:null,name:"Private",graph:personal}),e=>e.code==="CLOUD_WORKFLOW_ACCESS_DENIED");
});

test("reads project workflows only after the project authorizer approves access",async()=>{
 const f=fixture({actor:editor});
 const result=await f.repository.get({actorId:editor,workflowId:workflow});
 assert.equal(result.id,workflow);assert.equal(result.owner_id,owner);
 const denied=fixture({allow:false});
 assert.equal(await denied.repository.get({actorId:editor,workflowId:workflow}),null);
});

test("lists owned and shared project workflows without duplicates",async()=>{
 const f=fixture({rows:[row,{...row,id:"523e4567-e89b-42d3-a456-426614174000",owner_id:editor,name:"Shared"}],actor:owner});
 const result=await f.repository.list({actorId:owner,projectIds:[project]});
 assert.equal(result.length,2);
 assert.ok(f.calls.some(x=>x.url.includes("project_id=in.("+project+")")));
});

test("updates workflow graphs with optimistic revision checks",async()=>{
 const f=fixture();
 const next={...graph,nodes:[{id:"prompt",kind:"prompt"},{id:"review",kind:"approval"}]};
 const result=await f.repository.update({actorId:owner,workflowId:workflow,expectedRevision:2,name:"Revised",graph:next});
 assert.equal(result.revision,3);assert.equal(result.name,"Revised");
 assert.ok(f.calls.at(-1).url.includes("revision=eq.2"));
});

test("rejects stale workflow revisions without patching",async()=>{
 const f=fixture();
 await assert.rejects(f.repository.update({actorId:owner,workflowId:workflow,expectedRevision:1,graph}),e=>e.code==="CLOUD_WORKFLOW_REVISION_CONFLICT");
 assert.equal(f.calls.filter(x=>x.options.method==="PATCH").length,0);
});

test("reports durable Supabase workflow storage readiness",async()=>{
 const f=fixture({rows:[]});
 assert.deepEqual(await f.repository.checkReadiness(),{backend:"supabase-postgres",configured:true,ready:true,durableAcrossDeploys:true});
});
