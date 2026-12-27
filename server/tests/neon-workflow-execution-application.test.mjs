import test from "node:test";
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {createNeonWorkflowExecutionApplication} from "../neon-workflow-execution-application.mjs";
import {createNeonWorkflowFinancialQuoteService} from "../neon-workflow-financial-quote-service.mjs";

const owner="123e4567-e89b-42d3-a456-426614174000";
const actor="223e4567-e89b-42d3-a456-426614174000";
const project="323e4567-e89b-42d3-a456-426614174000";
const workflow="423e4567-e89b-42d3-a456-426614174000";
const run="523e4567-e89b-42d3-a456-426614174000";
const job="623e4567-e89b-42d3-a456-426614174000";
const snapshot={nodes:[{id:"prompt",kind:"prompt"},{id:"approval",kind:"approval"},{id:"media",kind:"image.generate"}],
 edges:[{sourceNodeId:"prompt",targetNodeId:"approval"}],
 runPlan:{includedNodeIds:["prompt","approval","media"],executionOrder:["prompt","approval","media"]}};
const stableJson=value=>Array.isArray(value)?"["+value.map(stableJson).join(",")+"]":value&&typeof value==="object"?"{"+Object.keys(value).sort().map(key=>JSON.stringify(key)+":"+stableJson(value[key])).join(",")+"}":JSON.stringify(value);
const snapshotHash=createHash("sha256").update(stableJson(snapshot)).digest("hex");
const nodes=[{nodeId:"prompt",status:"pending"},{nodeId:"approval",status:"pending"},{nodeId:"media",status:"pending"}];
const quoteWorkflow=async({snapshotHash})=>({quote:{quoteHash:"d".repeat(64),snapshotHash,currency:"USD",reservedCredits:100,expiresAt:"2099-01-01T00:00:00.000Z"},providerReservations:[{nodeId:"media",provider:"runway",model:"gen4.5",currency:"USD",requestHash:"e".repeat(64),approvalId:job,reservedAmount:1.25}]});
function fixture({ready=false,write=true,read=true,approve=true,execution=null,cancelResult=null,quoteService=quoteWorkflow,readinessProbe=null}={}){
 const calls=[];
 const repository={
  async create(input){calls.push(["create",input]);return{runId:run,jobId:job,status:"queued",replayed:false,quoteHash:"d".repeat(64),creditReservationId:job,providerReservationCount:1,availableCredits:900};},
  async list(input){calls.push(["list",input]);return[];},
  async get(input){calls.push(["get",input]);return execution||{run:{id:run,ownerId:owner,projectId:project,status:"awaiting_approval"},
    nodes:[{nodeId:"prompt",status:"completed"},{nodeId:"approval",status:"awaiting_approval"}]};},
  async resumeAfterApproval(input){calls.push(["resume",input]);return{jobId:job,status:"queued",replayed:false};},
  async cancel(input){calls.push(["cancel",input]);return cancelResult||{runId:run,jobId:job,status:"cancellation_requested",cancellationRequested:true,replayed:false,reason:"cancellation_requested"};}
 };
 const audits=[];
 const app=createNeonWorkflowExecutionApplication({repository,quoteWorkflow:quoteService,
  authorizeProjectWrite:async()=>write,authorizeProjectRead:async()=>read,
  authorizeProjectApproval:async()=>approve,audit:async(...args)=>audits.push(args),
  isDispatchReady:readinessProbe||(async()=>ready),clock:()=>new Date("2026-11-30T12:00:00.000Z")});
 return{app,calls,audits};
}

test("durable workflow creation remains closed until executor and worker readiness is explicit",async()=>{
 const f=fixture();
 const result=await f.app.create({runId:run,workflowId:workflow,actorId:owner,projectId:project,
  revision:1,snapshotHash,snapshot,nodes});
 assert.equal(result.status,503);
 assert.equal(f.calls.length,0);
});

test("refuses workflow creation when the server-side quote and approval service is absent",async()=>{
 const f=fixture({ready:true,quoteService:null});
 const result=await f.app.create({runId:run,workflowId:workflow,actorId:owner,projectId:project,
  revision:1,snapshotHash,snapshot,nodes});
 assert.equal(result.status,503);
 assert.equal(result.body.error.code,"WORKFLOW_FINANCIAL_QUOTING_NOT_READY");
 assert.equal(f.calls.length,0);
});
test("creates immutable run snapshots only after project write authorization and readiness",async()=>{
 const f=fixture({ready:true});
 const result=await f.app.create({runId:run,workflowId:workflow,actorId:owner,projectId:project,
  revision:1,snapshotHash,snapshot,nodes});
 assert.equal(result.status,202);
 assert.equal(result.body.backend,"neon-postgres");
 assert.equal(result.body.quoteHash,"d".repeat(64));
 assert.equal(result.body.providerReservationCount,1);
 assert.equal(result.body.availableCredits,900);
 assert.equal((await f.app.create({runId:run,workflowId:workflow,actorId:owner,projectId:null,revision:1,snapshotHash,snapshot,nodes})).status,422);
 assert.equal(f.calls[0][0],"create");
 assert.equal(f.calls[0][1].ownerId,owner);
 assert.equal(f.calls[0][1].snapshotHash,snapshotHash);
 assert.equal(f.calls[0][1].quote.snapshotHash,snapshotHash);
 assert.equal(f.calls[0][1].providerReservations.length,1);
 assert.equal(f.audits.length,1);
});

test("rejects unauthorized project writes before durable queue creation",async()=>{
 const f=fixture({ready:true,write:false});
 const result=await f.app.create({runId:run,workflowId:workflow,actorId:owner,projectId:project,
  revision:1,snapshotHash,snapshot,nodes});
 assert.equal(result.status,404);
 assert.equal(f.calls.length,0);
});

test("rejects partial-run checkpoint mismatch, duplicate nodes and snapshot hash tampering",async()=>{
 const f=fixture({ready:true});
 const base={runId:run,workflowId:workflow,actorId:owner,projectId:project,revision:1,snapshotHash,snapshot,nodes};
 assert.equal((await f.app.create({...base,nodes:[nodes[0]]})).status,422);
 assert.equal((await f.app.create({...base,nodes:[...nodes,nodes[0]]})).status,422);
 assert.equal((await f.app.create({...base,snapshot:{...snapshot,edges:[]}})).status,422);
 assert.equal(f.calls.length,0);
});

test("lists durable workflow history only after project read authorization",async()=>{
 const f=fixture();
 const result=await f.app.list({workflowId:workflow,actorId:owner,projectId:project});
 assert.equal(result.status,200);
 assert.deepEqual(result.body.runs,[]);
 assert.deepEqual(f.calls[0],["list",{workflowId:workflow,ownerId:owner}]);
 const denied=fixture({read:false});
 assert.equal((await denied.app.list({workflowId:workflow,actorId:owner,projectId:project})).status,404);
 assert.equal(denied.calls.length,0);
});

test("reads durable execution only after project read authorization and owner scoping",async()=>{
 const f=fixture({read:false});
 assert.equal((await f.app.get({runId:run,actorId:owner,projectId:project})).status,404);
 assert.equal(f.calls.length,0);
 const allowed=fixture();
 const result=await allowed.app.get({runId:run,actorId:owner,projectId:project});
 assert.equal(result.status,200);
 assert.equal(result.body.backend,"neon-postgres");
 assert.deepEqual(allowed.calls[0],["get",{runId:run,ownerId:owner}]);
});

test("approval resume requires readiness, reviewer authorization, pending checkpoint and a stable key",async()=>{
 const f=fixture({ready:true});
 const result=await f.app.approve({runId:run,actorId:actor,ownerId:owner,projectId:project,nodeId:"approval",approvalKey:"approval-request-01"});
 assert.equal(result.status,202);
 const call=f.calls.find(item=>item[0]==="resume")[1];
 assert.equal(call.approverId,actor);
 assert.equal(call.approvalOutput.approved,true);
 assert.equal(call.approvalOutput.approvedBy,actor);
 assert.equal(call.approvalOutput.approvedAt,"2026-11-30T12:00:00.000Z");
 assert.equal(call.approvalKey,"approval-request-01");
});

test("approval is blocked for unauthorized actors, non-pending runs and invalid keys",async()=>{
 const denied=fixture({ready:true,approve:false});
 assert.equal((await denied.app.approve({runId:run,actorId:actor,ownerId:owner,projectId:project,nodeId:"approval",approvalKey:"approval-request-01"})).status,404);
 const completed=fixture({ready:true,execution:{run:{id:run,ownerId:owner,projectId:project,status:"completed"},nodes:[]}});
 assert.equal((await completed.app.approve({runId:run,actorId:actor,ownerId:owner,projectId:project,nodeId:"approval",approvalKey:"approval-request-01"})).status,409);
 const invalid=fixture({ready:true});
 assert.equal((await invalid.app.approve({runId:run,actorId:actor,ownerId:owner,projectId:project,nodeId:"approval",approvalKey:"short"})).status,400);
 assert.equal(invalid.calls.length,0);
});

test("workflow cancellation remains available as a safety path and requests a lease-fenced worker stop",async()=>{
 const f=fixture({ready:false});
 const result=await f.app.cancel({runId:run,actorId:owner,cancellationKey:"cancel-request-01"});
 assert.equal(result.status,202);
 assert.equal(result.body.status,"cancellation_requested");
 assert.equal(result.body.backend,"neon-postgres");
 const call=f.calls.find(item=>item[0]==="cancel")[1];
 assert.deepEqual(call,{runId:run,ownerId:owner,projectId:project,actorId:owner,cancellationKey:"cancel-request-01"});
 assert.equal(f.audits[0][1],"workflow.neon_cancellation_requested");
});

test("workflow cancellation rejects unauthorized actors, invalid keys and hidden runs before mutation",async()=>{
 const denied=fixture({write:false});
 assert.equal((await denied.app.cancel({runId:run,actorId:owner,cancellationKey:"cancel-request-01"})).status,404);
 assert.equal(denied.calls.some(item=>item[0]==="cancel"),false);
 const invalid=fixture();
 assert.equal((await invalid.app.cancel({runId:run,actorId:owner,cancellationKey:"short"})).status,400);
 assert.equal(invalid.calls.length,0);
 const missing=fixture({execution:{run:{id:run,ownerId:owner,projectId:null,status:"queued"},nodes:[]}});
 assert.equal((await missing.app.cancel({runId:run,actorId:owner,cancellationKey:"cancel-request-01"})).status,404);
 assert.equal(missing.calls.some(item=>item[0]==="cancel"),false);
});

test("workflow cancellation reports terminal runs without changing their durable state",async()=>{
 const f=fixture({execution:{run:{id:run,ownerId:owner,projectId:project,status:"completed"},nodes:[]},
  cancelResult:{runId:run,jobId:job,status:"completed",cancellationRequested:false,replayed:false,reason:"terminal_run"}});
 const result=await f.app.cancel({runId:run,actorId:owner,cancellationKey:"cancel-request-01"});
 assert.equal(result.status,409);
 assert.equal(result.body.error.code,"WORKFLOW_CANCELLATION_NOT_AVAILABLE");
});


test("durable workflow creation fails closed with a structured 503 when readiness probing throws",async()=>{
 const f=fixture({readinessProbe:async()=>{throw new Error("database readiness unavailable");}});
 const result=await f.app.create({runId:run,workflowId:workflow,actorId:owner,projectId:project,
  revision:1,snapshotHash,snapshot,nodes});
 assert.equal(result.status,503);
 assert.equal(result.body.error.code,"NEON_WORKFLOW_DISPATCH_NOT_READY");
 assert.equal(f.calls.length,0);
 assert.equal(f.audits.length,0);
});

test("approval resume fails closed with a structured 503 when readiness probing throws",async()=>{
 const f=fixture({readinessProbe:async()=>{throw new Error("worker readiness unavailable");}});
 const result=await f.app.approve({runId:run,actorId:actor,ownerId:owner,projectId:project,
  nodeId:"approval",approvalKey:"approval-request-throw-001"});
 assert.equal(result.status,503);
 assert.equal(result.body.error.code,"NEON_WORKFLOW_DISPATCH_NOT_READY");
 assert.equal(f.calls.length,0);
 assert.equal(f.audits.length,0);
});

test("campaign customer-price reservation is reflected in the durable workflow receipt without changing provider reservations",async()=>{
 let received=null;
 const f=fixture({ready:true,quoteService:async args=>{
  received=args.creditReservation;
  const financial=await quoteWorkflow(args);
  return {...financial,quote:{...financial.quote,reservedCredits:args.creditReservation.credits,
   quoteSnapshot:{...(financial.quote.quoteSnapshot||{}),reservedCredits:args.creditReservation.credits,creditReservationKind:args.creditReservation.kind}}};
 }});
 const result=await f.app.create({runId:run,workflowId:workflow,actorId:owner,projectId:project,revision:1,snapshotHash,snapshot,nodes,
  creditReservation:{kind:"campaign_customer_price",credits:900}});
 assert.equal(result.status,202);
 assert.deepEqual(received,{kind:"campaign_customer_price",credits:900});
 assert.equal(result.body.reservedCredits,900);
 assert.equal(result.body.creditReservationKind,"campaign_customer_price");
 assert.equal(result.body.providerReservationCount,1);
 assert.equal(f.calls[0][1].providerReservations.length,1);
});

test("ordinary workflow creation keeps the provider-cost credit conversion path",async()=>{
 const f=fixture({ready:true});
 const result=await f.app.create({runId:run,workflowId:workflow,actorId:owner,projectId:project,revision:1,snapshotHash,snapshot,nodes});
 assert.equal(result.status,202);
 assert.equal(result.body.reservedCredits,100);
 assert.equal(result.body.creditReservationKind,"provider_cost");
});


test("campaign retail credits flow through the real financial quote service into the durable workflow repository",async()=>{
 const budgetChecks=[];
 const quoteService=createNeonWorkflowFinancialQuoteService({
  quoteNode:async({nodeId})=>nodeId==="media"?{
   provider:"runway",model:"gen4.5",currency:"USD",estimatedAmount:"1.25",
   request:{prompt:"Campaign creative",durationSeconds:5}
  }:null,
  resolveApprovedBudget:async input=>{
   budgetChecks.push(input);
   return{approvalId:job,approvedMaxAmount:"2.000000",expiresAt:"2026-12-01T12:00:00.000Z"};
  },
  creditsForUsd:async()=>{throw new Error("campaign retail pricing must not be replaced by provider-cost conversion");},
  now:()=>new Date("2026-11-30T12:00:00.000Z")
 });
 const f=fixture({ready:true,quoteService});
 const result=await f.app.create({runId:run,workflowId:workflow,actorId:owner,projectId:project,
  revision:1,snapshotHash,snapshot,nodes,creditReservation:{kind:"campaign_customer_price",credits:900}});
 assert.equal(result.status,202);
 assert.equal(result.body.reservedCredits,900);
 assert.equal(result.body.creditReservationKind,"campaign_customer_price");
 assert.equal(result.body.providerReservationCount,1);
 const persisted=f.calls.find(item=>item[0]==="create")[1];
 assert.equal(persisted.quote.reservedCredits,900);
 assert.equal(persisted.quote.quoteSnapshot.creditReservationKind,"campaign_customer_price");
 assert.equal(persisted.quote.quoteSnapshot.totalProviderAmount,"1.250000");
 assert.equal(persisted.providerReservations.length,1);
 assert.equal(persisted.providerReservations[0].approvalId,job);
 assert.equal(budgetChecks.length,1);
 assert.equal(budgetChecks[0].nodeId,"media");
});
