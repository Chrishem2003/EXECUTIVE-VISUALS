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
 assert.match(source,/const neonWebRuntimeEnv=\{\.\.\.process\.env,NEON_WORKFLOW_WORKER_ENABLED:"false"\}/,"web API must not start the dedicated workflow worker");
 const createStart=source.indexOf("const workflowRunMatch");
 const listStart=source.indexOf("const workflowRunsMatch");
 const createRoute=source.slice(createStart,listStart);
 const durableApi=source.indexOf("supabaseNeonWorkflowApi.handle");
 const createGuard=source.indexOf('if(process.env.NEON_WORKFLOW_EXECUTION_DISPATCH_ENABLED==="true"&&!supabaseNeonWorkflowApi');
 const createLookup=createRoute.indexOf('db.prepare("SELECT * FROM workflows');
 assert.ok(durableApi>=0&&createGuard>durableApi&&createStart>createGuard&&createLookup>=0,
  "Supabase/Neon API must run first and durable create must fail closed before any SQLite workflow definition lookup");
 assert.match(source.slice(createGuard,createStart),/DURABLE_WORKFLOW_DEFINITIONS_REQUIRED/);
 assert.doesNotMatch(createRoute,/cloudWorkflowRepository|cloudProjectRepository|cloudProjectsPostgresEnabled/,"the route must not reference uncomposed repository variables");

 const detailStart=source.indexOf("const workflowRunDetail",listStart);
 const workflowStart=source.indexOf("const workflowMatch",detailStart);
 assert.ok(listStart>=0&&detailStart>listStart&&workflowStart>detailStart);
 const listRoute=source.slice(listStart,detailStart);
 const detailRoute=source.slice(detailStart,workflowStart);
 const listFlag=listRoute.indexOf('process.env.NEON_WORKFLOW_EXECUTION_DISPATCH_ENABLED==="true"');
 const listSql=listRoute.indexOf('db.prepare("SELECT id,workflow_id');
 assert.ok(listFlag>=0&&listSql>listFlag,"Neon list branch must execute before any local SQLite run query");
 assert.doesNotMatch(listRoute,/responseRuns=\[\.\.\.durableRuns/);
 const detailFlag=detailRoute.indexOf('process.env.NEON_WORKFLOW_EXECUTION_DISPATCH_ENABLED==="true"');
 const detailSql=detailRoute.indexOf('db.prepare("SELECT * FROM workflow_runs');
 assert.ok(detailFlag>=0&&detailSql>detailFlag,"Neon detail/approval branch must execute before any local SQLite run query");
 assert.match(detailRoute,/approveNeonWorkflowRun/);
 assert.match(detailRoute,/cancelNeonWorkflowRun/);
 assert.match(detailRoute,/workflowRunDetail\[2\]==="cancel"/);
 assert.ok(detailRoute.indexOf("NEON_WORKFLOW_EXECUTION_REQUIRED")<detailRoute.indexOf('db.prepare("SELECT * FROM workflow_runs'),"cancellation must fail closed before any legacy SQLite run lookup");
});

test("workflow cancellation reads the immutable owner/project scope and delegates to Neon only",async()=>{
 let input;
 const durable={
  async get(args){assert.deepEqual(args,{runId,actorId:ownerId});return{status:200,body:{run:baseRun,nodes:[]}};},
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

