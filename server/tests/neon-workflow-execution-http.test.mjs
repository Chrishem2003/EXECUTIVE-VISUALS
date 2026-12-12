import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import {
  listNeonWorkflowRuns,
  getNeonWorkflowRun,
  approveNeonWorkflowRun,
  cancelNeonWorkflowRun
} from "../neon-workflow-execution-http.mjs";

const ownerId="123e4567-e89b-42d3-a456-426614174000";
const projectId="223e4567-e89b-42d3-a456-426614174000";
const runId="323e4567-e89b-42d3-a456-426614174000";
const jobId="423e4567-e89b-42d3-a456-426614174000";
const baseRun={
  id:runId,workflowId:"523e4567-e89b-42d3-a456-426614174000",ownerId,projectId,
  revision:3,status:"awaiting_approval",jobId,snapshotHash:"a".repeat(64),
  snapshot:{runPlan:{target:{kind:"all"},executionOrder:["prompt-1"]},nodes:[{id:"approval-1",kind:"approval"}]},
  error:null,createdAt:"2026-12-02T10:00:00.000Z",updatedAt:"2026-12-02T10:01:00.000Z",completedAt:null
};
const node={nodeId:"approval-1",nodeIndex:0,status:"awaiting_approval",attempt:1,input:{text:"hello"},output:null,error:null,startedAt:"2026-12-02T10:00:00.000Z",completedAt:null};

test("lists only owner-authorized Neon workflow executions and labels the backend",async()=>{
 let calls=0;
 const durable={async list(args){calls++;assert.deepEqual(args,{workflowId:baseRun.workflowId,actorId:ownerId,projectId});return{status:200,body:{runs:[baseRun]}};}};
 const result=await listNeonWorkflowRuns({durable,workflowId:baseRun.workflowId,actorId:ownerId,projectId});
 assert.equal(calls,1);
 assert.equal(result.status,200);
 assert.equal(result.body.backend,"neon-postgres");
 assert.equal(result.body.runs[0].job_id,jobId);
 assert.equal(result.body.runs[0].workflow_revision,3);
});

test("fails closed when durable list is unavailable and never requests a SQLite fallback",async()=>{
 const result=await listNeonWorkflowRuns({durable:null,workflowId:baseRun.workflowId,actorId:ownerId,projectId});
 assert.equal(result.status,503);
 assert.equal(result.body.error.code,"NEON_WORKFLOW_LIST_UNAVAILABLE");
 assert.match(result.body.error.message,/No local fallback/);
});

test("reads a Neon workflow run and includes its durable job receipt and node checkpoints",async()=>{
 let calls=0;
 const durable={async get(args){calls++;assert.deepEqual(args,{runId,actorId:ownerId});return{status:200,body:{run:baseRun,nodes:[node]}};}};
 const result=await getNeonWorkflowRun({durable,runId,actorId:ownerId});
 assert.equal(calls,1);
 assert.equal(result.status,200);
 assert.equal(result.body.run.jobId,jobId);
 assert.equal(result.body.run.backend,"neon-postgres");
 assert.equal(result.body.nodes[0].node_id,"approval-1");
 assert.equal(result.body.nodes[0].status,"awaiting_approval");
});

test("preserves durable not-found and unavailable responses without local lookup",async()=>{
 const notFound=await getNeonWorkflowRun({durable:{async get(){return{status:404,body:{error:{code:"WORKFLOW_RUN_NOT_FOUND"}}};}},runId,actorId:ownerId});
 assert.equal(notFound.status,404);
 const unavailable=await getNeonWorkflowRun({durable:{async get(){throw new Error("database detail");}},runId,actorId:ownerId});
 assert.equal(unavailable.status,503);
 assert.equal(unavailable.body.error.code,"NEON_WORKFLOW_READ_FAILED");
 assert.doesNotMatch(JSON.stringify(unavailable),/database detail/);
});

test("approves the exact pending non-video node through the durable application only",async()=>{
 const calls=[];
 const durable={
  async get(args){calls.push(["get",args]);return{status:200,body:{run:baseRun,nodes:[node]}};},
  async approve(args){calls.push(["approve",args]);return{status:202,body:{runId,jobId,status:"queued",backend:"neon-postgres"}};}
 };
 const result=await approveNeonWorkflowRun({durable,runId,actorId:ownerId,approvalKey:"approval-key-123"});
 assert.equal(result.status,202);
 assert.deepEqual(calls,[
  ["get",{runId,actorId:ownerId}],
  ["approve",{runId,actorId:ownerId,ownerId,projectId,nodeId:"approval-1",approvalKey:"approval-key-123"}]
 ]);
});

test("does not approve a video-generation checkpoint without the durable quote transaction",async()=>{
 let approvals=0;
 const durable={
  async get(){return{status:200,body:{run:{...baseRun,snapshot:{nodes:[{id:"approval-1",kind:"video.generate"}]}},nodes:[node]}};},
  async approve(){approvals++;return{status:202,body:{}};}
 };
 const result=await approveNeonWorkflowRun({durable,runId,actorId:ownerId,approvalKey:"approval-key-123"});
 assert.equal(result.status,503);
 assert.equal(result.body.error.code,"NEON_VIDEO_WORKFLOW_RESUME_NOT_READY");
 assert.equal(approvals,0);
});

test("requires a pending checkpoint and never calls durable approval when none exists",async()=>{
 let approvals=0;
 const durable={
  async get(){return{status:200,body:{run:baseRun,nodes:[{...node,status:"completed"}]}};},
  async approve(){approvals++;return{status:202,body:{}};}
 };
 const result=await approveNeonWorkflowRun({durable,runId,actorId:ownerId,approvalKey:"approval-key-123"});
 assert.equal(result.status,409);
 assert.equal(result.body.error.code,"APPROVAL_NODE_NOT_FOUND");
 assert.equal(approvals,0);
});

test("workflow creation fails closed without durable definitions and history/approval routes never fall back to SQLite in Neon mode",async()=>{
 const source=await readFile(new URL("../index.mjs",import.meta.url),"utf8");
 const durableApiSource=await readFile(new URL("../supabase-neon-workflow-api.mjs",import.meta.url),"utf8");
 assert.match(durableApiSource,/runDetail\[2\]==="approve"/);
 assert.match(durableApiSource,/runDetail\[2\]==="cancel"/);
 assert.match(source,/const neonWebRuntimeEnv=\{\.\.\.process\.env,NEON_WORKFLOW_WORKER_ENABLED:"false"\}/,"web API must not start the dedicated workflow worker");
 const createStart=source.indexOf("const workflowRunMatch");
 const listStart=source.indexOf("const workflowRunsMatch");
 const createRoute=source.slice(createStart,listStart);
 const durableApi=source.indexOf("supabaseNeonWorkflowApi.handle");
 const canonicalRouteGate=source.indexOf("if(supabaseWorkflowDefinitionsEnabled&&durableWorkflowRoute)");
 const createGuard=source.indexOf('if(process.env.NEON_WORKFLOW_EXECUTION_DISPATCH_ENABLED==="true"&&durableWorkflowRoute)');
 const createLookup=createRoute.indexOf('db.prepare("SELECT * FROM workflows');
 assert.ok(canonicalRouteGate>=0&&durableApi>canonicalRouteGate&&createGuard>durableApi&&createStart>createGuard&&createLookup>=0,
  "Supabase/Neon API and canonical route gate must run before any SQLite workflow definition lookup");
 assert.match(source.slice(createGuard,createStart),/DURABLE_WORKFLOW_DEFINITIONS_REQUIRED/);
 assert.doesNotMatch(createRoute,/cloudWorkflowRepository|cloudProjectRepository|cloudProjectsPostgresEnabled/,"the route must not reference uncomposed repository variables");

 const detailStart=source.indexOf("const workflowRunDetail",listStart);
 const workflowStart=source.indexOf("const workflowMatch",detailStart);
 assert.ok(listStart>=0&&detailStart>listStart&&workflowStart>detailStart);
 const listRoute=source.slice(listStart,detailStart);
 const detailRoute=source.slice(detailStart,workflowStart);
 const listSql=source.indexOf('db.prepare("SELECT id,workflow_id',listStart);
 const detailSql=source.indexOf('db.prepare("SELECT * FROM workflow_runs',detailStart);
 assert.ok(createGuard>=0&&listSql>createGuard,"global Neon admission guard must execute before any local SQLite workflow history query");
 assert.doesNotMatch(listRoute,/responseRuns=\[\.\.\.durableRuns/);
 assert.ok(createGuard>=0&&detailSql>createGuard,"global Neon admission guard must execute before any local SQLite workflow detail or approval query");
 assert.ok(createGuard<detailSql,"global Neon admission guard must block legacy SQLite cancellation lookup");
});

test("workflow cancellation reads the immutable owner/project scope and delegates to Neon only",async()=>{
 let input;
 const durable={
  async get(args){assert.deepEqual(args,{runId,actorId:ownerId});return{status:200,body:{run:baseRun,nodes:[node]}};},
  async cancel(args){input=args;return{status:202,body:{status:"cancellation_requested",backend:"neon-postgres"}};}
 };
 const result=await cancelNeonWorkflowRun({durable,runId,actorId:ownerId,cancellationKey:"cancel-key-123"});
 assert.equal(result.status,202);
 assert.deepEqual(input,{runId,actorId:ownerId,ownerId,projectId,cancellationKey:"cancel-key-123"});
});

test("workflow cancellation fails closed without durable read or cancel adapters",async()=>{
 const result=await cancelNeonWorkflowRun({durable:null,runId,actorId:ownerId,cancellationKey:"cancel-key-123"});
 assert.equal(result.status,503);
 assert.equal(result.body.error.code,"NEON_WORKFLOW_CANCELLATION_UNAVAILABLE");
});



test("rejects malformed durable list envelopes instead of returning empty history",async()=>{
 for(const body of [{runs:null},{runs:{}},{runs:[{...baseRun,snapshot:{}}]},{runs:Array.from({length:51},()=>baseRun)}]){
  const result=await listNeonWorkflowRuns({durable:{async list(){return{status:200,body};}},workflowId:baseRun.workflowId,actorId:ownerId,projectId});
  assert.equal(result.status,503);
  assert.equal(result.body.error.code,"NEON_WORKFLOW_LIST_INVALID");
 }
});

test("rejects malformed durable execution envelopes and node checkpoints",async()=>{
 for(const body of [{run:baseRun},{run:{...baseRun,snapshot:{nodes:null}},nodes:[node]},{run:baseRun,nodes:[null]},{run:baseRun,nodes:[{...node,nodeId:""}]}]){
  const result=await getNeonWorkflowRun({durable:{async get(){return{status:200,body};}},runId,actorId:ownerId});
  assert.equal(result.status,503);
  assert.equal(result.body.error.code,"NEON_WORKFLOW_READ_INVALID");
 }
});

test("durable reads validate partial-run checkpoint indexes against included-node order",async()=>{
 const partialRun={...baseRun,snapshot:{
  nodes:[{id:"prompt-1",kind:"prompt"},{id:"approval-1",kind:"approval"},{id:"media-1",kind:"image.generate"}],
  edges:[],runPlan:{includedNodeIds:["approval-1","media-1"],executionOrder:["approval-1","media-1"]}
 }};
 const nodes=[
  {...node,nodeId:"approval-1",nodeIndex:0},
  {...node,nodeId:"media-1",nodeIndex:1,status:"pending",attempt:0,output:null}
 ];
 const result=await getNeonWorkflowRun({durable:{async get(){return{status:200,body:{run:partialRun,nodes}};}},runId,actorId:ownerId});
 assert.equal(result.status,200,"partial checkpoints use included-node indexes, not full-graph indexes");
 assert.deepEqual(result.body.nodes.map(item=>item.node_index),[0,1]);
 const bad=await getNeonWorkflowRun({durable:{async get(){return{status:200,body:{run:partialRun,nodes:[{...nodes[0],nodeIndex:1},nodes[1]]}};}},runId,actorId:ownerId});
 assert.equal(bad.status,503);
 assert.equal(bad.body.error.code,"NEON_WORKFLOW_READ_INVALID");
});

test("approval accepts a partial-run checkpoint at its included-node index",async()=>{
 const partialRun={...baseRun,snapshot:{
  nodes:[{id:"prompt-1",kind:"prompt"},{id:"approval-1",kind:"approval"},{id:"media-1",kind:"image.generate"}],
  edges:[],runPlan:{includedNodeIds:["approval-1","media-1"],executionOrder:["approval-1","media-1"]}
 }};
 const partialNode={...node,nodeId:"approval-1",nodeIndex:0};
 let calls=0;
 const result=await approveNeonWorkflowRun({durable:{
  async get(){return{status:200,body:{run:partialRun,nodes:[partialNode,{...node,nodeId:"media-1",nodeIndex:1,status:"pending",attempt:0}]}};},
  async approve(input){calls++;assert.equal(input.nodeId,"approval-1");return{status:202,body:{}};}
 },runId,actorId:ownerId,approvalKey:"partial-approval-key"});
 assert.equal(result.status,202);
 assert.equal(calls,1);
});

test("approval fails closed for ambiguous pending nodes and malformed snapshot references",async()=>{
 const secondNode={...node,nodeId:"approval-2",nodeIndex:1};
 const cases=[
  {run:{...baseRun,snapshot:{...baseRun.snapshot,nodes:[...baseRun.snapshot.nodes,{id:"approval-2",kind:"approval"}]}},nodes:[node,secondNode],code:"NEON_WORKFLOW_APPROVAL_AMBIGUOUS"},
  {run:{...baseRun,snapshot:{...baseRun.snapshot,nodes:[]}},nodes:[node],code:["NEON_WORKFLOW_READ_INVALID","NEON_WORKFLOW_APPROVAL_NODE_INVALID"]}
 ];
 for(const scenario of cases){
  let approvals=0;
  const result=await approveNeonWorkflowRun({durable:{async get(){return{status:200,body:{run:scenario.run,nodes:scenario.nodes}};},async approve(){approvals++;throw new Error("must not approve");}},runId,actorId:ownerId,approvalKey:"approval-key-123"});
  assert.equal(result.status,503);
  assert.ok((Array.isArray(scenario.code)?scenario.code:[scenario.code]).includes(result.body.error.code),`unexpected approval failure code: ${result.body.error.code}`);
  assert.equal(approvals,0);
 }
});

test("cancellation refuses malformed durable read scopes before calling cancel",async()=>{
 let calls=0;
 const result=await cancelNeonWorkflowRun({durable:{
  async get(){return{status:200,body:{run:{...baseRun,projectId:null},nodes:[]}};},
  async cancel(){calls++;return{status:202,body:{}};}
 },runId,actorId:ownerId,cancellationKey:"cancel-key-123"});
 assert.equal(result.status,503);
 assert.equal(result.body.error.code,"NEON_WORKFLOW_READ_INVALID");
 assert.equal(calls,0);
});


test("list refuses records that escape the requested workflow or project scope",async()=>{
 for(const run of [{...baseRun,workflowId:ownerId},{...baseRun,projectId:ownerId}]){
  const result=await listNeonWorkflowRuns({durable:{async list(){return{status:200,body:{runs:[run]}};}},workflowId:baseRun.workflowId,actorId:ownerId,projectId});
  assert.equal(result.status,503);
  assert.equal(result.body.error.code,"NEON_WORKFLOW_LIST_INVALID");
 }
});

test("approval endpoint only resumes a checkpoint whose immutable node kind is approval",async()=>{
 let calls=0;
 const run={...baseRun,snapshot:{nodes:[{id:"approval-1",kind:"prompt"}]}};
 const result=await approveNeonWorkflowRun({durable:{
  async get(){return{status:200,body:{run,nodes:[node]}};},
  async approve(){calls++;return{status:202,body:{}};}
 },runId,actorId:ownerId,approvalKey:"approval-key-123"});
 assert.equal(result.status,409);
 assert.equal(result.body.error.code,"APPROVAL_NODE_KIND_INVALID");
 assert.equal(calls,0);
});


test("durable node checkpoints must map uniquely to immutable snapshot nodes and indexes",async()=>{
 const invalid=[
  [node,{...node,status:"completed"}],
  [{...node,nodeId:"not-in-snapshot"}],
  [{...node,nodeIndex:1}],
  [{...node,attempt:-1}],
  [{...node,attempt:1.5}],
  [{...node,nodeId:""}],
  [{...node},{...node,nodeIndex:0}]
 ];
 for(const nodes of invalid){
  const result=await getNeonWorkflowRun({durable:{async get(){return{status:200,body:{run:baseRun,nodes}};}},runId,actorId:ownerId});
  assert.equal(result.status,503);
  assert.equal(result.body.error.code,"NEON_WORKFLOW_READ_INVALID");
 }
});

test("approval refuses duplicate or misindexed durable checkpoints before applying approval",async()=>{
 for(const nodes of [[node,{...node,status:"completed"}],[{...node,nodeIndex:2}]]){
  let calls=0;
  const result=await approveNeonWorkflowRun({durable:{
   async get(){return{status:200,body:{run:baseRun,nodes}};},
   async approve(){calls++;return{status:202,body:{}};}
  },runId,actorId:ownerId,approvalKey:"approval-key-123"});
  assert.equal(result.status,503);
  assert.equal(result.body.error.code,"NEON_WORKFLOW_READ_INVALID");
  assert.equal(calls,0);
 }
});

test("cancellation refuses durable checkpoints detached from immutable snapshot indexes",async()=>{
 let calls=0;
 const result=await cancelNeonWorkflowRun({durable:{
  async get(){return{status:200,body:{run:baseRun,nodes:[{...node,nodeIndex:9}]}};},
  async cancel(){calls++;return{status:202,body:{}};}
 },runId,actorId:ownerId,cancellationKey:"cancel-key-123"});
 assert.equal(result.status,503);
 assert.equal(result.body.error.code,"NEON_WORKFLOW_READ_INVALID");
 assert.equal(calls,0);
});
