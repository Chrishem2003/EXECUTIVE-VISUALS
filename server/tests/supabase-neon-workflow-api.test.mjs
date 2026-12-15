import test from "node:test";
import assert from "node:assert/strict";
import { createSupabaseNeonWorkflowApi } from "../supabase-neon-workflow-api.mjs";
import { buildNeonWorkflowCapabilityManifest } from "../neon-workflow-capability-manifest.mjs";

const actor="123e4567-e89b-42d3-a456-426614174000";
const project="223e4567-e89b-42d3-a456-426614174000";
const workflowId="323e4567-e89b-42d3-a456-426614174000";
const runId="423e4567-e89b-42d3-a456-426614174000";
const graph={id:workflowId,projectId:project,nodes:[{id:"prompt",kind:"prompt",config:{text:"Hello"},outputs:[{id:"text"}]}],edges:[]};
function fixture({assetRepository=null,getExecutionCapabilities=async()=>({backend:"neon-postgres",nodes:{prompt:{ready:true,requirement:"always",reasonCode:null}}}),planTarget=(_graph,target)=>({valid:true,target,includedNodeIds:["prompt"],executionOrder:["prompt"],runNodeIds:["prompt"],reusedNodeIds:[]})}={}){
 const calls=[];
 const workflow={id:workflowId,ownerId:actor,projectId:project,name:"Campaign",revision:4,graph:JSON.parse(JSON.stringify(graph)),graphHash:"a".repeat(64)};
 const workflowRepository={
  async get({workflowId}){calls.push(["get",workflowId]);return workflowId===workflow.id?workflow:null;},
  async list(input){calls.push(["list",input]);return [workflow];},
  async create(input){calls.push(["create",input]);return workflow;},
  async update(input){calls.push(["update",input]);return workflow;}
 };
 const projectAccess={async authorize(input){calls.push(["authorize",input]);return true;},async getAsset(input){calls.push(["asset",input]);return {id:input.assetId};}};
 const executionApplication={
  async create(input){calls.push(["execute",input]);return {status:202,body:{runId:input.runId,status:"queued",snapshotHash:input.snapshotHash}};},
  async list(input){calls.push(["runs",input]);return {status:200,body:{runs:[]}};},
  async get(input){calls.push(["run",input]);return {status:200,body:{run:{id:runId,ownerId:actor,projectId:project},nodes:[{nodeId:"approval",status:"awaiting_approval"}]}};},
  async approve(input){calls.push(["approve",input]);return {status:202,body:{status:"queued"}};},
  async cancel(input){calls.push(["cancel",input]);return {status:202,body:{status:"cancellation_requested"}};}
 };
 const apiBase=createSupabaseNeonWorkflowApi({workflowRepository,projectAccess,assetRepository,executionApplication,idFactory:()=>runId,
  validateGraph:()=>({valid:true}),planTarget,getExecutionCapabilities});
 const api={handle:input=>apiBase.handle({accessToken:"user-access-token",...input})};
 return{api,apiBase,calls,workflow,executionApplication};
}
test("serves workflow definitions from Supabase and creates them through the canonical repository",async()=>{
 const f=fixture();
 const listed=await f.api.handle({method:"GET",path:"/api/workflows",user:{id:actor},searchParams:new URLSearchParams()});
 const created=await f.api.handle({method:"POST",path:"/api/workflows",user:{id:actor},readJson:async()=>({projectId:project,name:"Campaign",graph})});
 assert.equal(listed.status,200);assert.equal(listed.body.backend,"supabase");
 assert.equal(created.status,201);assert.equal(f.calls.find(x=>x[0]==="create")[1].projectId,project);
});
test("creates immutable Neon execution snapshots from Supabase workflow definitions",async()=>{
 const f=fixture();
 const result=await f.api.handle({method:"POST",path:"/api/workflows/"+workflowId+"/run",user:{id:actor},headers:{"idempotency-key":"run-request-001"},readJson:async()=>({target:{kind:"all"}})});
 assert.equal(result.status,202);
 const request=f.calls.find(x=>x[0]==="execute")[1];
 assert.equal(request.workflowId,workflowId);assert.equal(request.projectId,project);assert.equal(request.revision,4);
 assert.equal(request.snapshotHash.length,64);assert.deepEqual(request.snapshot.runPlan.executionOrder,["prompt"]);
 assert.equal(request.nodes[0].status,"pending");
});
test("requires ready Neon registry assets before reusing locked workflow outputs",async()=>{
 const f=fixture({planTarget:(_graph,target)=>({valid:true,target,includedNodeIds:["prompt"],executionOrder:["prompt"],runNodeIds:[],reusedNodeIds:["prompt"]})});
 f.workflow.graph.nodes[0].lockedOutputIds=["523e4567-e89b-42d3-a456-426614174000"];
 const blocked=await f.api.handle({method:"POST",path:"/api/workflows/"+workflowId+"/run",user:{id:actor},readJson:async()=>({})});
 assert.equal(blocked.status,503);assert.equal(blocked.body.error.code,"NEON_WORKFLOW_ASSET_REGISTRY_UNAVAILABLE");
 const ready=fixture({assetRepository:{async get(input){assert.equal(input.ownerId,actor);assert.equal(input.projectId,project);return{id:input.assetId,ownerId:input.ownerId,projectId:input.projectId,state:"ready"};}},
  planTarget:(_graph,target)=>({valid:true,target,includedNodeIds:["prompt"],executionOrder:["prompt"],runNodeIds:[],reusedNodeIds:["prompt"]})});
 ready.workflow.graph.nodes[0].lockedOutputIds=["523e4567-e89b-42d3-a456-426614174000"];
 const accepted=await ready.api.handle({method:"POST",path:"/api/workflows/"+workflowId+"/run",user:{id:actor},readJson:async()=>({})});
 assert.equal(accepted.status,202);
});
test("rejects locked output receipts whose tenant identity does not match the workflow",async()=>{
 const f=fixture({assetRepository:{async get(input){return{id:input.assetId,ownerId:"523e4567-e89b-42d3-a456-426614174000",projectId:input.projectId,state:"ready"};}},
  planTarget:(_graph,target)=>({valid:true,target,includedNodeIds:["prompt"],executionOrder:["prompt"],runNodeIds:[],reusedNodeIds:["prompt"]})});
 f.workflow.graph.nodes[0].lockedOutputIds=["523e4567-e89b-42d3-a456-426614174000"];
 const result=await f.api.handle({method:"POST",path:"/api/workflows/"+workflowId+"/run",user:{id:actor},readJson:async()=>({})});
 assert.equal(result.status,422);assert.equal(result.body.error.code,"LOCKED_OUTPUT_MISSING");
 assert.equal(f.calls.some(x=>x[0]==="execute"),false);
});
test("same idempotency key maps to the same immutable run identity",async()=>{
 const f=fixture();
 const input={method:"POST",path:"/api/workflows/"+workflowId+"/run",user:{id:actor},headers:{"idempotency-key":"same-request-001"},readJson:async()=>({})};
 await f.api.handle(input);await f.api.handle(input);
 const ids=f.calls.filter(x=>x[0]==="execute").map(x=>x[1].runId);
 assert.equal(ids[0],ids[1]);
});
test("lists, reads, approves and cancels durable Neon workflow runs",async()=>{
 const f=fixture();
 assert.equal((await f.api.handle({method:"GET",path:"/api/workflows/"+workflowId+"/runs",user:{id:actor}})).status,200);
 assert.equal((await f.api.handle({method:"GET",path:"/api/workflow-runs/"+runId,user:{id:actor}})).status,200);
 assert.equal((await f.api.handle({method:"POST",path:"/api/workflow-runs/"+runId+"/approve",user:{id:actor},headers:{"idempotency-key":"approval-001"},readJson:async()=>({})})).status,202);
 assert.equal((await f.api.handle({method:"POST",path:"/api/workflow-runs/"+runId+"/cancel",user:{id:actor},readJson:async()=>({})})).status,202);
});
test("requires a verified Supabase session token before touching workflow definitions",async()=>{
 const f=fixture();
 const result=await f.apiBase.handle({method:"GET",path:"/api/workflows",user:{id:actor}});
 assert.equal(result.status,401);assert.equal(result.body.error.code,"SUPABASE_SESSION_REQUIRED");
 assert.equal(f.calls.some(x=>x[0]==="list"),false);
});
test("rejects invalid identity and does not fall back to SQLite for workflow runs",async()=>{
 const f=fixture();
 assert.equal((await f.api.handle({method:"GET",path:"/api/workflows",user:null})).status,401);
 assert.equal(await f.api.handle({method:"GET",path:"/api/not-a-workflow",user:{id:actor}}),null);
});


test("rejects visual-canvas nodes without a durable Neon adapter before creating a run",async()=>{
 const f=fixture({
  planTarget:(_graph,target)=>({valid:true,target,includedNodeIds:["image"],executionOrder:["image"],runNodeIds:["image"],reusedNodeIds:[]}),
  getExecutionCapabilities:async()=>({backend:"neon-postgres",nodes:{
   "image.generate":{ready:false,requirement:"adapter",reasonCode:"WORKFLOW_IMAGE_ADAPTER_NOT_REGISTERED"}
  }})
 });
 f.workflow.graph.nodes=[{id:"image",kind:"image.generate",config:{prompt:"A studio portrait"},inputs:[],outputs:[{id:"image"}]}];
 const result=await f.api.handle({method:"POST",path:"/api/workflows/"+workflowId+"/run",user:{id:actor},readJson:async()=>({})});
 assert.equal(result.status,422);
 assert.equal(result.body.error.code,"WORKFLOW_NODE_CAPABILITY_UNAVAILABLE");
 assert.deepEqual(result.body.error.unavailableNodes,[{
  nodeId:"image",kind:"image.generate",reasonCode:"WORKFLOW_IMAGE_ADAPTER_NOT_REGISTERED",requirement:"adapter"
 }]);
 assert.equal(f.calls.some(x=>x[0]==="execute"),false,"unsupported workflow must not create a durable run or queue a worker job");
});

test("keeps supported deterministic nodes runnable when optional provider capabilities are unavailable",async()=>{
 const f=fixture({
  getExecutionCapabilities:async()=>({backend:"neon-postgres",nodes:{
   prompt:{ready:true,requirement:"always",reasonCode:null},
   "video.generate":{ready:false,requirement:"adapter",reasonCode:"WORKFLOW_VIDEO_ADAPTER_NOT_REGISTERED"}
  }})
 });
 const result=await f.api.handle({method:"POST",path:"/api/workflows/"+workflowId+"/run",user:{id:actor},readJson:async()=>({})});
 assert.equal(result.status,202);
 assert.equal(f.calls.some(x=>x[0]==="execute"),true);
});

test("fails closed when the runtime capability manifest cannot be verified",async()=>{
 const f=fixture({getExecutionCapabilities:async()=>null});
 const result=await f.api.handle({method:"POST",path:"/api/workflows/"+workflowId+"/run",user:{id:actor},readJson:async()=>({})});
 assert.equal(result.status,503);
 assert.equal(result.body.error.code,"WORKFLOW_CAPABILITY_CHECK_UNAVAILABLE");
 assert.equal(f.calls.some(x=>x[0]==="execute"),false);
});

test("rejects audio nodes until the governed audio adapter is actually registered",async()=>{
 const f=fixture({
  planTarget:(_graph,target)=>({valid:true,target,includedNodeIds:["speech"],executionOrder:["speech"],runNodeIds:["speech"],reusedNodeIds:[]}),
  getExecutionCapabilities:async()=>({backend:"neon-postgres",nodes:{
   "audio.speech.generate":{ready:false,requirement:"audio",reasonCode:"WORKFLOW_AUDIO_ADAPTER_NOT_REGISTERED"}
  }})
 });
 f.workflow.graph.nodes=[{id:"speech",kind:"audio.speech.generate",config:{text:"Hello",voiceId:"voice-1"},inputs:[],outputs:[{id:"audio"}]}];
 const result=await f.api.handle({method:"POST",path:"/api/workflows/"+workflowId+"/run",user:{id:actor},readJson:async()=>({})});
 assert.equal(result.status,422);
 assert.equal(result.body.error.unavailableNodes[0].reasonCode,"WORKFLOW_AUDIO_ADAPTER_NOT_REGISTERED");
 assert.equal(f.calls.some(x=>x[0]==="execute"),false);
});


test("exposes the authenticated durable node capability manifest to the workflow canvas",async()=>{
 const f=fixture({getExecutionCapabilities:async()=>({backend:"neon-postgres",nodes:{
  prompt:{ready:true,requirement:"always",reasonCode:null},
  "image.generate":{ready:false,requirement:"adapter",reasonCode:"WORKFLOW_IMAGE_ADAPTER_NOT_REGISTERED"}
 }})});
 const result=await f.api.handle({method:"GET",path:"/api/workflows/capabilities",user:{id:actor}});
 assert.equal(result.status,200);
 assert.equal(result.body.backend,"neon-postgres");
 assert.equal(result.body.capabilities.nodes.prompt.ready,true);
 assert.equal(result.body.capabilities.nodes["image.generate"].ready,false);
});

test("does not publish an unverified durable capability manifest",async()=>{
 const f=fixture({getExecutionCapabilities:null});
 const result=await f.api.handle({method:"GET",path:"/api/workflows/capabilities",user:{id:actor}});
 assert.equal(result.status,503);
 assert.equal(result.body.error.code,"WORKFLOW_CAPABILITY_CHECK_UNAVAILABLE");
});


test("does not resume a video-generation approval before the Neon quote transaction is connected",async()=>{
 const f=fixture();
 f.executionApplication.get=async()=>({status:200,body:{
  run:{id:runId,ownerId:actor,projectId:project,snapshot:{nodes:[{id:"approval",kind:"video.generate"}]}},
  nodes:[{nodeId:"approval",status:"awaiting_approval"}]
 }});
 const result=await f.api.handle({
  method:"POST",path:"/api/workflow-runs/"+runId+"/approve",user:{id:actor},
  headers:{"idempotency-key":"video-approval-001"},readJson:async()=>({})
 });
 assert.equal(result.status,503);
 assert.equal(result.body.error.code,"NEON_VIDEO_WORKFLOW_RESUME_NOT_READY");
 assert.equal(f.calls.some(call=>call[0]==="approve"),false,
  "video approval must not enqueue a worker job without the quote/reservation transaction");
});


test("blocks all governed audio node families with the canonical runtime blocker before queue creation", async () => {
  for (const [nodeId, kind] of [
    ["speech", "audio.speech.generate"],
    ["sfx", "audio.sound_effect.generate"],
    ["dubbing", "audio.dubbing.create"]
  ]) {
    const blocker = "NEON_WORKFLOW_PRIVATE_STORAGE_NOT_READY";
    const f = fixture({
      planTarget: (_graph, target) => ({
        valid: true, target, includedNodeIds: [nodeId],
        executionOrder: [nodeId], runNodeIds: [nodeId], reusedNodeIds: []
      }),
      getExecutionCapabilities: async () => buildNeonWorkflowCapabilityManifest({
        workflowExecution: {
          audioExecutionReady: false,
          audioExecutionBlocker: blocker,
          blockers: []
        }
      })
    });
    f.workflow.graph.nodes = [{
      id: nodeId, kind, config: { text: "A short audio sample" },
      inputs: [], outputs: [{ id: "audio" }]
    }];
    const result = await f.api.handle({
      method: "POST", path: "/api/workflows/" + workflowId + "/run",
      user: { id: actor }, readJson: async () => ({})
    });
    assert.equal(result.status, 422, kind);
    assert.equal(result.body.error.unavailableNodes[0].reasonCode, blocker, kind);
    assert.equal(f.calls.some(call => call[0] === "execute"), false, kind + " must not enqueue");
  }
});

test("rejects malformed capability entries before publishing a readiness response",async()=>{
 const f=fixture({getExecutionCapabilities:async()=>({backend:"neon-postgres",nodes:{
  prompt:{ready:"true",requirement:"always",reasonCode:null}
 }})});
 const result=await f.api.handle({method:"GET",path:"/api/workflows/capabilities",user:{id:actor}});
 assert.equal(result.status,503);
 assert.equal(result.body.error.code,"WORKFLOW_CAPABILITY_CHECK_UNAVAILABLE");
});

test("rejects malformed runtime manifests before creating or queueing a workflow run",async()=>{
 const f=fixture({getExecutionCapabilities:async()=>({backend:"neon-postgres",nodes:{
  prompt:{ready:true,requirement:"always",reasonCode:null},
  "image.generate":{ready:1,reasonCode:"WORKFLOW_IMAGE_ADAPTER_NOT_REGISTERED"}
 }})});
 const result=await f.api.handle({method:"POST",path:"/api/workflows/"+workflowId+"/run",user:{id:actor},readJson:async()=>({})});
 assert.equal(result.status,503);
 assert.equal(result.body.error.code,"WORKFLOW_CAPABILITY_CHECK_UNAVAILABLE");
 assert.equal(f.calls.some(x=>x[0]==="execute"),false);
});

test("refuses workflow run admission when the capability checker is not configured",async()=>{
 const f=fixture({getExecutionCapabilities:null});
 const result=await f.api.handle({method:"POST",path:"/api/workflows/"+workflowId+"/run",user:{id:actor},readJson:async()=>({})});
 assert.equal(result.status,503);
 assert.equal(result.body.error.code,"WORKFLOW_CAPABILITY_CHECK_UNAVAILABLE");
 assert.equal(f.calls.some(x=>x[0]==="execute"),false);
});
