import test from "node:test";
import assert from "node:assert/strict";
import { createCorePostgresRuntimeApi } from "../core-postgres-runtime-api.mjs";
import { planWorkflowTarget } from "../workflow-validation.mjs";

const user={id:"actor-1",email:"actor@example.invalid"};
function fakeRepository(overrides={}){
 const calls=[];
 return {calls,async ensureActorIdentity(...args){calls.push(["identity",...args]);},async getProject(actor,id){calls.push(["project",actor,id]);return {id,ownerId:actor};},async listWorkflows(actor,id){calls.push(["list",actor,id]);return [{id:"wf-1"}];},async createWorkflow(actor,input){calls.push(["create",actor,input]);return input;},async getWorkflow(actor,id){calls.push(["getWorkflow",actor,id]);return {id,projectId:"p1",revision:2};},async updateWorkflow(actor,id,input){calls.push(["updateWorkflow",actor,id,input]);return {id,...input,revision:input.expectedRevision+1};},async enqueueWorkflowRun(actor,input){calls.push(["enqueue",actor,input]);return {job:{id:"j1"},run:{id:"r1",status:"queued"},replayed:false};},async getWorkflowRun(actor,id){calls.push(["getRun",actor,id]);return {id,status:"queued"};},...overrides};
}
test("runtime API lists and creates project workflows with verified actor",async()=>{
 const repo=fakeRepository(),api=createCorePostgresRuntimeApi({repository:repo,idFactory:()=>"generated"});
 const listed=await api.handle({method:"GET",path:"/api/core-postgres/projects/p1/workflows",user,readJson:async()=>({})});
 assert.equal(listed.status,200);assert.equal(listed.body.workflows.length,1);
 const created=await api.handle({method:"POST",path:"/api/core-postgres/projects/p1/workflows",user,readJson:async()=>({name:"Campaign",graph:{nodes:[],edges:[]}})});
 assert.equal(created.status,201);assert.equal(created.body.workflow.id,"generated");
});
test("runtime API fails closed before enqueue when the durable worker is not enabled",async()=>{
 const repo=fakeRepository(),api=createCorePostgresRuntimeApi({repository:repo,idFactory:()=>"generated"});
 const response=await api.handle({method:"POST",path:"/api/core-postgres/workflows/wf-1/runs",user,readJson:async()=>({idempotencyKey:"request-1"})});
 assert.equal(response.status,503);assert.equal(response.body.error.code,"CORE_POSTGRES_WORKER_NOT_READY");
 assert.equal(repo.calls.some(x=>x[0]==="enqueue"),false);
});
test("runtime API queues an idempotent run without claiming worker execution",async()=>{
 const repo=fakeRepository(),api=createCorePostgresRuntimeApi({repository:repo,idFactory:()=>"generated",workflowExecutionEnabled:true});
 const queued=await api.handle({method:"POST",path:"/api/core-postgres/workflows/wf-1/runs",user,readJson:async()=>({idempotencyKey:"request-1"})});
 assert.equal(queued.status,202);assert.equal(queued.body.execution,"queued_worker_cutover_pending");
 assert.equal(repo.calls.find(x=>x[0]==="enqueue")[2].idempotencyKey,"request-1");
});
test("runtime API refuses missing project, unauthenticated and malformed run requests",async()=>{
 const repo=fakeRepository({async getProject(){return null;}});
 const api=createCorePostgresRuntimeApi({repository:repo});
 const missing=await api.handle({method:"POST",path:"/api/core-postgres/projects/p1/workflows",user,readJson:async()=>({name:"x",graph:{}})});
 assert.equal(missing.status,404);
 const unauth=await api.handle({method:"GET",path:"/api/core-postgres/projects/p1/workflows",user:null,readJson:async()=>({})});
 assert.equal(unauth.status,401);
 const bad=await createCorePostgresRuntimeApi({repository:fakeRepository(),workflowExecutionEnabled:true}).handle({method:"POST",path:"/api/core-postgres/workflows/wf-1/runs",user,readJson:async()=>({})});
 assert.equal(bad.status,400);
});

test("runtime API rejects structurally invalid workflow graphs before persistence",async()=>{
 const repo=fakeRepository(),api=createCorePostgresRuntimeApi({repository:repo});
 const response=await api.handle({method:"POST",path:"/api/core-postgres/projects/p1/workflows",user,readJson:async()=>({name:"Broken",graph:{nodes:[],edges:[{id:"edge"}]}})});
 assert.equal(response.status,400);assert.equal(response.body.error.code,"WORKFLOW_GRAPH_INVALID");
 assert.equal(repo.calls.some(x=>x[0]==="create"),false);
});
test("runtime API reads and revision-checks workflow updates in PostgreSQL",async()=>{
 const repo=fakeRepository(),api=createCorePostgresRuntimeApi({repository:repo});
 const read=await api.handle({method:"GET",path:"/api/core-postgres/workflows/wf-1",user,readJson:async()=>({})});
 assert.equal(read.status,200);assert.equal(read.body.workflow.revision,2);
 const graph={nodes:[],edges:[]};
 const update=await api.handle({method:"PUT",path:"/api/core-postgres/workflows/wf-1",user,readJson:async()=>({name:"Revised",graph,expectedRevision:2})});
 assert.equal(update.status,200);assert.equal(update.body.workflow.revision,3);
 assert.deepEqual(repo.calls.find(x=>x[0]==="updateWorkflow")[3],{name:"Revised",graph,expectedRevision:2});
});
test("runtime API rejects stale or missing workflow revision before update",async()=>{
 const repo=fakeRepository(),api=createCorePostgresRuntimeApi({repository:repo});
 const response=await api.handle({method:"PUT",path:"/api/core-postgres/workflows/wf-1",user,readJson:async()=>({name:"Revised",graph:{nodes:[],edges:[]}})});
 assert.equal(response.status,400);assert.equal(response.body.error.code,"WORKFLOW_REVISION_REQUIRED");
 assert.equal(repo.calls.some(x=>x[0]==="updateWorkflow"),false);
});


test("workflow target planner includes only required ancestors in deterministic order",()=>{
 const graph={nodes:[
  {id:"source",outputs:[{id:"out",type:"image"}],inputs:[]},
  {id:"transform",inputs:[{id:"in",type:"image"}],outputs:[{id:"out",type:"video"}]},
  {id:"publish",inputs:[{id:"in",type:"video"}],outputs:[]},
  {id:"unrelated",inputs:[],outputs:[]}
 ],edges:[
  {id:"e1",sourceNodeId:"source",sourcePortId:"out",targetNodeId:"transform",targetPortId:"in"},
  {id:"e2",sourceNodeId:"transform",sourcePortId:"out",targetNodeId:"publish",targetPortId:"in"}
 ]};
 const plan=planWorkflowTarget(graph,{kind:"node",nodeId:"publish"});
 assert.equal(plan.valid,true);
 assert.deepEqual(plan.executionOrder,["source","transform","publish"]);
 assert.deepEqual(plan.runNodeIds,["source","transform","publish"]);
 assert.deepEqual(plan.includedNodeIds,plan.executionOrder);
});

test("workflow target planner reuses locked outputs without scheduling their ancestors",()=>{
 const graph={nodes:[
  {id:"locked",locked:true,lockedOutputIds:["asset-1"],outputs:[{id:"out",type:"image"}],inputs:[]},
  {id:"next",inputs:[{id:"in",type:"image"}],outputs:[]}
 ],edges:[{id:"e1",sourceNodeId:"locked",sourcePortId:"out",targetNodeId:"next",targetPortId:"in"}]};
 const plan=planWorkflowTarget(graph,{kind:"node",nodeId:"next"});
 assert.equal(plan.valid,true);
 assert.deepEqual(plan.runNodeIds,["next"]);
 assert.deepEqual(plan.reusedNodeIds,["locked"]);
});

test("workflow target planner returns a structured invalid plan for malformed graphs",()=>{
 const plan=planWorkflowTarget({nodes:[null],edges:[]},{kind:"node",nodeId:"missing"});
 assert.equal(plan.valid,false);
 assert.deepEqual(plan.executionOrder,[]);
 assert.deepEqual(plan.runNodeIds,[]);
 assert.ok(plan.issues.some(issue=>issue.code==="invalid_node_id"));
});


test("workflow target planner emits no executable nodes for a missing target",()=>{
 const graph={nodes:[{id:"source",inputs:[],outputs:[]}],edges:[]};
 const plan=planWorkflowTarget(graph,{kind:"node",nodeId:"missing"});
 assert.equal(plan.valid,false);
 assert.deepEqual(plan.includedNodeIds,[]);
 assert.deepEqual(plan.executionOrder,[]);
 assert.deepEqual(plan.runNodeIds,[]);
 assert.ok(plan.issues.some(issue=>issue.code==="invalid_execution_target"));
});

test("workflow target planner fails closed when a locked node has no reusable output",()=>{
 const graph={nodes:[
  {id:"locked",locked:true,lockedOutputIds:[],inputs:[],outputs:[]},
  {id:"next",inputs:[],outputs:[]}
 ],edges:[]};
 const plan=planWorkflowTarget(graph,{kind:"node",nodeId:"locked"});
 assert.equal(plan.valid,false);
 assert.deepEqual(plan.includedNodeIds,[]);
 assert.deepEqual(plan.runNodeIds,[]);
 assert.ok(plan.issues.some(issue=>issue.code==="locked_node_missing_output"));
});


test("workflow graph validation rejects non-array and malformed port schemas without throwing",()=>{
 const malformed=[
  {nodes:[{id:"n1",inputs:{id:"bad"},outputs:[]}],edges:[]},
  {nodes:[{id:"n1",inputs:[null],outputs:[]}],edges:[]},
  {nodes:[{id:"n1",inputs:[{id:"in"}],outputs:[]}],edges:[]}
 ];
 for(const graph of malformed){
  const plan=planWorkflowTarget(graph,{kind:"all"});
  assert.equal(plan.valid,false);
  assert.deepEqual(plan.executionOrder,[]);
  assert.deepEqual(plan.runNodeIds,[]);
  assert.ok(plan.issues.some(issue=>issue.code==="invalid_node_ports"));
 }
});

test("workflow graph validation safely rejects edges referencing malformed port arrays",()=>{
 const graph={nodes:[
  {id:"source",outputs:{id:"out",type:"image"},inputs:[]},
  {id:"target",inputs:[{id:"in",type:"image"}],outputs:[]}
 ],edges:[{id:"e1",sourceNodeId:"source",sourcePortId:"out",targetNodeId:"target",targetPortId:"in"}]};
 const plan=planWorkflowTarget(graph,{kind:"all"});
 assert.equal(plan.valid,false);
 assert.deepEqual(plan.executionOrder,[]);
 assert.ok(plan.issues.some(issue=>issue.code==="invalid_node_ports"));
});
