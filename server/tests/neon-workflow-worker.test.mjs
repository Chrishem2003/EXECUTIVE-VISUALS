import test from "node:test";
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {createNeonWorkflowWorker} from "../neon-workflow-worker.mjs";
import {createNeonWorkflowNodeExecutor} from "../neon-workflow-node-executor.mjs";

const owner="123e4567-e89b-42d3-a456-426614174000";
const project="223e4567-e89b-42d3-a456-426614174000";
const runId="323e4567-e89b-42d3-a456-426614174000";
const jobId="423e4567-e89b-42d3-a456-426614174000";
const lease="523e4567-e89b-42d3-a456-426614174000";
const workerId="workflow-worker-test";
const graph={nodes:[{id:"a",kind:"prompt"},{id:"b",kind:"transform"}],edges:[{sourceNodeId:"a",targetNodeId:"b"}]};
const stableJson=value=>Array.isArray(value)?"["+value.map(stableJson).join(",")+"]":value&&typeof value==="object"?"{"+Object.keys(value).sort().map(key=>JSON.stringify(key)+":"+stableJson(value[key])).join(",")+"}":JSON.stringify(value);
const hash=createHash("sha256").update(stableJson(graph)).digest("hex");

function fixture({authorized=true,leaseValid=true,cancelled=false,run=undefined,checkpoints=undefined,executeNode=async({node})=>({nodeId:node.id,ok:true})}={}){
 const calls={claims:0,quarantines:[],runStates:[],nodeStates:[],executions:[],usageRecords:[],callOrder:[]};
 const rows=(checkpoints||graph.nodes.map((node,index)=>({nodeId:node.id,nodeIndex:index,status:"pending",attempt:0,output:null}))).map(x=>({...x}));
 const execution={run:{id:runId,jobId,workflowId:owner,ownerId:owner,projectId:project,revision:1,snapshotHash:hash,snapshot:graph,status:"queued",...(run||{})},nodes:rows};
 const job={id:jobId,owner_id:owner,project_id:project,job_type:"workflow.execute",status:"processing",lease_owner:workerId,lease_token:lease,input:{runId,workflowId:owner,snapshotHash:hash}};
 const queue={
  async claim(id,seconds,types){calls.claims++;assert.equal(id,workerId);assert.deepEqual(types,["workflow.execute"]);return job;},
  async renew(){return leaseValid;},async assertLease(){return leaseValid;},
  async cancellationRequested(){return typeof cancelled==="function"?cancelled():cancelled;},
  async quarantine(...args){calls.quarantines.push(args);return true;},
  async recover(){return 0;}
 };
 const repository={
  async get(){return execution;},
  async setRunState(input){calls.runStates.push(input);if(!leaseValid)return false;execution.run.status=input.status;return true;},
  async setNodeState(input){calls.callOrder.push("node:"+input.status);calls.nodeStates.push(input);if(!leaseValid)return false;const row=rows.find(x=>x.nodeId===input.nodeId);if(!row||row.status!==input.expectedStatus)return false;row.status=input.status;row.attempt=input.attempt;if(input.output)row.output=input.output;if(input.error)row.error=input.error;return true;},
  async recordUsage(input){calls.callOrder.push("usage");calls.usageRecords.push(input);if(!leaseValid)return null;return{eventId:"623e4567-e89b-42d3-a456-426614174000",replayed:false};}
 };
 const worker=createNeonWorkflowWorker({workerId,queue,repository,authorizeJob:async()=>authorized,executeNode});
 return {worker,calls,execution,rows,job,queue,repository};
}


test("sanitizes rehydrated checkpoint outputs before exposing them to downstream nodes",async()=>{
 const legacyUsage={provider:"legacy-provider",model:"legacy-model",capability:"legacy.call",estimatedCostMicros:10,currency:"USD"};
 const f=fixture({checkpoints:[
  {nodeId:"a",status:"completed",attempt:1,output:{assetId:"623e4567-e89b-42d3-a456-426614174000",usage:legacyUsage}},
  {nodeId:"b",status:"pending",attempt:0,output:null}
 ]});
 const seen=[];
 const worker=createNeonWorkflowWorker({workerId,queue:f.queue,repository:f.repository,
  authorizeJob:async()=>true,executeNode:async({node,dependencies})=>{
   if(node.id==="b")seen.push(dependencies[0].output);
   return {ok:true};
  }});
 const result=await worker.runCycle();
 assert.equal(result.status,"completed");
 assert.equal(seen.length,1);
 assert.equal(seen[0].assetId,"623e4567-e89b-42d3-a456-426614174000");
 assert.equal(Object.hasOwn(seen[0],"usage"),false,
  "rehydrated durable checkpoints must not reintroduce provider usage metadata into node inputs");
});

test("executes graph nodes in dependency order and checkpoints every output",async()=>{
 const seen=[];
 const f=fixture({executeNode:async({node,dependencies,idempotencyKey})=>{seen.push({id:node.id,dependencies,idempotencyKey});return {nodeId:node.id};}});
 const result=await f.worker.runCycle();
 assert.equal(result.status,"completed");
 assert.deepEqual(seen.map(x=>x.id),["a","b"]);
 assert.equal(seen[1].dependencies[0].output.nodeId,"a");
 assert.equal(seen[0].idempotencyKey,"workflow:"+runId+":a");
 assert.deepEqual(f.rows.map(x=>x.status),["completed","completed"]);
 assert.equal(f.calls.nodeStates.filter(x=>x.status==="completed").length,2);
 assert.equal(f.calls.runStates.at(-1).status,"completed");
});

test("records provider usage under the active lease before checkpointing node output",async()=>{
 const usage={provider:"elevenlabs",model:"eleven_turbo_v2_5",capability:"audio.speech",
  promptTokens:12,completionTokens:0,totalTokens:12,durationMs:850,estimatedCostMicros:240,currency:"USD",pricingRevision:"2026-12-01"};
 const downstream=[];
 const f=fixture({executeNode:async({node,dependencies})=>{
  if(node.id==="a")return {audioAssetId:"623e4567-e89b-42d3-a456-426614174000",usage};
  downstream.push(dependencies[0].output);
  return {ok:true};
 }});
 const result=await f.worker.runCycle();
 assert.equal(result.status,"completed");
 assert.equal(f.calls.usageRecords.length,1);
 assert.equal(f.calls.usageRecords[0].idempotencyKey,"workflow:"+runId+":a");
 assert.deepEqual(f.calls.usageRecords[0].usage,usage);
 assert.ok(f.calls.callOrder.indexOf("usage")<f.calls.callOrder.indexOf("node:completed"),"usage must be durable before the node output is checkpointed");
 assert.equal(Object.hasOwn(f.rows[0].output,"usage"),false);
 assert.equal(f.rows[0].output.audioAssetId,"623e4567-e89b-42d3-a456-426614174000");
 assert.equal(downstream.length,1);
 assert.equal(downstream[0].audioAssetId,"623e4567-e89b-42d3-a456-426614174000");
 assert.equal(Object.hasOwn(downstream[0],"usage"),false,
  "usage ledger metadata must not leak into downstream node inputs");
});

test("blocks a usage-bearing node when the durable usage ledger is unavailable",async()=>{
 const f=fixture({executeNode:async()=>({result:"provider completed",usage:{provider:"test",model:"test-model",capability:"test.call"}})});
 delete f.repository.recordUsage;
 const result=await f.worker.runCycle();
 assert.equal(result.status,"blocked");
 assert.equal(f.rows[0].status,"blocked");
 assert.equal(f.rows[0].error.code,"WORKFLOW_USAGE_LEDGER_NOT_READY");
 assert.equal(f.calls.nodeStates.some(row=>row.status==="completed"),false);
});

test("quarantines unauthorized tenant jobs before reading workflow state",async()=>{
 const f=fixture({authorized:false});
 const result=await f.worker.runCycle();
 assert.equal(result.status,"quarantined");
 assert.equal(f.calls.quarantines[0][3].code,"WORKFLOW_TENANT_AUTHORIZATION_DENIED");
 assert.equal(f.calls.runStates.length,0);
});

test("quarantines a workflow whose project or snapshot identity differs from the claimed job",async()=>{
 const f=fixture({run:{projectId:owner}});
 const result=await f.worker.runCycle();
 assert.equal(result.status,"quarantined");
 assert.equal(f.calls.quarantines[0][3].code,"WORKFLOW_EXECUTION_SCOPE_MISMATCH");
});

test("pauses durably at approval nodes and never executes downstream nodes",async()=>{
 const approvalGraph={nodes:[{id:"approve",kind:"approval"},{id:"generate",kind:"video.generate"}],edges:[{sourceNodeId:"approve",targetNodeId:"generate"}]};
 const approvalHash=createHash("sha256").update(stableJson(approvalGraph)).digest("hex");
 const f=fixture();
 f.execution.run.snapshot=approvalGraph;f.execution.run.snapshotHash=approvalHash;
 f.job.input.snapshotHash=approvalHash;
 f.rows.splice(0,f.rows.length,...approvalGraph.nodes.map((node,index)=>({nodeId:node.id,nodeIndex:index,status:"pending",attempt:0})));
 let executions=0;
 const worker=createNeonWorkflowWorker({workerId,queue:{
  ...f.workerQueue,claim:async()=>f.job,renew:async()=>true,assertLease:async()=>true,cancellationRequested:async()=>false,
  quarantine:async()=>true,recover:async()=>0
 },repository:{
  get:async()=>f.execution,
  setRunState:async x=>{f.calls.runStates.push(x);return true;},
  setNodeState:async x=>{f.calls.nodeStates.push(x);const row=f.rows.find(y=>y.nodeId===x.nodeId);row.status=x.status;row.attempt=x.attempt;return true;}
 },authorizeJob:async()=>true,executeNode:async()=>{executions++;return {ok:true};}});
 const result=await worker.runCycle();
 assert.equal(result.status,"awaiting_approval");
 assert.equal(result.nodeId,"approve");
 assert.equal(executions,0);
 assert.equal(f.calls.nodeStates.at(-1).status,"awaiting_approval");
 assert.equal(f.calls.runStates.at(-1).status,"awaiting_approval");
});

test("does not persist outputs after the worker loses its fencing lease",async()=>{
 const f=fixture({leaseValid:false});
 const result=await f.worker.runCycle().catch(error=>error);
 assert.equal(result.code,"WORKFLOW_LEASE_LOST");
 assert.equal(f.calls.nodeStates.some(x=>x.status==="completed"),false);
});

test("rejects cyclic workflow graphs without executing a node",async()=>{
 const cyclic={nodes:[{id:"a",kind:"prompt"},{id:"b",kind:"transform"}],edges:[{sourceNodeId:"a",targetNodeId:"b"},{sourceNodeId:"b",targetNodeId:"a"}]};
 const f=fixture();
 f.execution.run.snapshot=cyclic;f.execution.run.snapshotHash=createHash("sha256").update(stableJson(cyclic)).digest("hex");
 f.job.input.snapshotHash=f.execution.run.snapshotHash;
 const result=await f.worker.runCycle();
 assert.equal(result.status,"quarantined");
 assert.equal(result.code,"WORKFLOW_GRAPH_CYCLE");
});

test("retries a node left running by a crashed worker with the same stable idempotency key",async()=>{
 const f=fixture({checkpoints:[{nodeId:"a",status:"running",attempt:1},{nodeId:"b",status:"pending",attempt:0}]});
 const keys=[];
 const worker=createNeonWorkflowWorker({workerId,queue:{
  claim:async()=>f.job,renew:async()=>true,assertLease:async()=>true,cancellationRequested:async()=>false,quarantine:async()=>true,recover:async()=>0
 },repository:f.workerRepository||{
  get:async()=>f.execution,
  setRunState:async x=>{f.calls.runStates.push(x);return true;},
  setNodeState:async x=>{f.calls.nodeStates.push(x);const row=f.rows.find(y=>y.nodeId===x.nodeId);if(row.status!==x.expectedStatus)return false;row.status=x.status;row.attempt=x.attempt;row.output=x.output;return true;}
 },authorizeJob:async()=>true,executeNode:async({node,idempotencyKey})=>{keys.push(idempotencyKey);return {id:node.id};}});
 const result=await worker.runCycle();
 assert.equal(result.status,"completed");
 assert.deepEqual(keys,["workflow:"+runId+":a","workflow:"+runId+":b"]);
 assert.equal(f.calls.nodeStates.find(x=>x.nodeId==="a"&&x.status==="running").attempt,2);
});

test("honors the immutable execution plan instead of executing excluded graph nodes",async()=>{
 const planned={...graph,runPlan:{executionOrder:["a"]}};
 const f=fixture({checkpoints:[{nodeId:"a",status:"pending",attempt:0}]});
 f.execution.run.snapshot=planned;
 f.execution.run.snapshotHash=createHash("sha256").update(stableJson(planned)).digest("hex");
 f.job.input.snapshotHash=f.execution.run.snapshotHash;
 const executed=[];
 const worker=createNeonWorkflowWorker({workerId,queue:{
  claim:async()=>f.job,renew:async()=>true,assertLease:async()=>true,cancellationRequested:async()=>false,quarantine:async()=>true,recover:async()=>0
 },repository:{
  get:async()=>f.execution,
  setRunState:async x=>{f.calls.runStates.push(x);return true;},
  setNodeState:async x=>{f.calls.nodeStates.push(x);f.rows[0].status=x.status;f.rows[0].attempt=x.attempt;f.rows[0].output=x.output;return true;}
 },authorizeJob:async()=>true,executeNode:async({node})=>{executed.push(node.id);return{ok:true};}});
 const result=await worker.runCycle();
 assert.equal(result.status,"completed");
 assert.deepEqual(executed,["a"]);
});

test("persists cancellation and exits without executing any node",async()=>{
 const f=fixture({cancelled:true});
 const result=await f.worker.runCycle();
 assert.equal(result.status,"cancelled");
 assert.equal(f.calls.runStates.at(-1).status,"cancelled");
 assert.equal(f.calls.nodeStates.length,0);
});

test("restores reused skipped-node outputs outside the selected execution order",async()=>{
 const reusedGraph={nodes:[{id:"a",kind:"source"},{id:"b",kind:"transform"},{id:"c",kind:"render"}],
  edges:[{sourceNodeId:"a",targetNodeId:"b"},{sourceNodeId:"b",targetNodeId:"c"}],
  runPlan:{executionOrder:["c"],includedNodeIds:["a","b","c"]}};
 const f=fixture({checkpoints:[
  {nodeId:"a",status:"skipped",attempt:0,output:{asset:"asset-a"}},
  {nodeId:"b",status:"skipped",attempt:0,output:{asset:"asset-b"}},
  {nodeId:"c",status:"pending",attempt:0}
 ]});
 f.execution.run.snapshot=reusedGraph;
 f.execution.run.snapshotHash=createHash("sha256").update(stableJson(reusedGraph)).digest("hex");
 f.job.input.snapshotHash=f.execution.run.snapshotHash;
 let context;
 const worker=createNeonWorkflowWorker({workerId,queue:{
  claim:async()=>f.job,renew:async()=>true,assertLease:async()=>true,cancellationRequested:async()=>false,quarantine:async()=>true,recover:async()=>0
 },repository:{
  get:async()=>f.execution,
  setRunState:async()=>true,
  setNodeState:async x=>{f.calls.nodeStates.push(x);const row=f.rows.find(y=>y.nodeId===x.nodeId);row.status=x.status;row.attempt=x.attempt;row.output=x.output;return true;}
 },authorizeJob:async()=>true,executeNode:async input=>{context=input;return{asset:"asset-c"};}});
 const result=await worker.runCycle();
 assert.equal(result.status,"completed");
 assert.equal(context.node.id,"c");
 assert.equal(context.dependencies[0].sourceNodeId,"b");
 assert.equal(context.dependencies[0].output.asset,"asset-b");
});

test("accepts the same immutable snapshot after PostgreSQL JSONB key-order normalization",async()=>{
 const original={nodes:[{id:"a",kind:"prompt",config:{z:1,a:2}}],edges:[]};
 const reordered={edges:[],nodes:[{config:{a:2,z:1},kind:"prompt",id:"a"}]};
 const f=fixture({checkpoints:[{nodeId:"a",status:"pending",attempt:0}]});
 f.execution.run.snapshot=reordered;
 f.execution.run.snapshotHash=createHash("sha256").update(stableJson(original)).digest("hex");
 f.job.input.snapshotHash=f.execution.run.snapshotHash;
 const worker=createNeonWorkflowWorker({workerId,queue:{
  claim:async()=>f.job,renew:async()=>true,assertLease:async()=>true,cancellationRequested:async()=>false,quarantine:async()=>true,recover:async()=>0
 },repository:{
  get:async()=>f.execution,setRunState:async()=>true,
  setNodeState:async()=>true
 },authorizeJob:async()=>true,executeNode:async()=>({ok:true})});
 const result=await worker.runCycle();
 assert.equal(result.status,"completed");
});

test("completes a no-op run when every included node is already reused",async()=>{
 const reused={nodes:[{id:"a",kind:"source"}],edges:[],runPlan:{executionOrder:[],includedNodeIds:["a"]}};
 const f=fixture({checkpoints:[{nodeId:"a",status:"skipped",attempt:0,output:{asset:"already-published"}}]});
 f.execution.run.snapshot=reused;
 f.execution.run.snapshotHash=createHash("sha256").update(stableJson(reused)).digest("hex");
 f.job.input.snapshotHash=f.execution.run.snapshotHash;
 let executed=0;
 const worker=createNeonWorkflowWorker({workerId,queue:{
  claim:async()=>f.job,renew:async()=>true,assertLease:async()=>true,cancellationRequested:async()=>false,quarantine:async()=>true,recover:async()=>0
 },repository:{get:async()=>f.execution,setRunState:async()=>true,setNodeState:async()=>true},
 authorizeJob:async()=>true,executeNode:async()=>{executed++;return{};}});
 const result=await worker.runCycle();
 assert.equal(result.status,"completed");
 assert.equal(executed,0);
});

test("runs a real deterministic prompt node through the durable worker and stores its output",async()=>{
 const promptGraph={nodes:[{id:"prompt",kind:"prompt",config:{prompt:"A sunrise"},outputs:[{id:"text"}]}],edges:[]};
 const f=fixture({run:{snapshot:promptGraph,snapshotHash:createHash("sha256").update(stableJson(promptGraph)).digest("hex")},
  checkpoints:[{nodeId:"prompt",status:"pending",attempt:0}],executeNode:createNeonWorkflowNodeExecutor()});
 f.job.input.snapshotHash=f.execution.run.snapshotHash;
 const result=await f.worker.runCycle();
 assert.equal(result.status,"completed");
 assert.equal(f.rows[0].output.text,"A sunrise");
});

test("blocks a provider node durably instead of falling back to SQLite or calling a provider",async()=>{
 const providerGraph={nodes:[{id:"video",kind:"video.generate",config:{model:"premium"}}],edges:[]};
 const f=fixture({run:{snapshot:providerGraph,snapshotHash:createHash("sha256").update(stableJson(providerGraph)).digest("hex")},
  checkpoints:[{nodeId:"video",status:"pending",attempt:0}],executeNode:createNeonWorkflowNodeExecutor()});
 f.job.input.snapshotHash=f.execution.run.snapshotHash;
 const result=await f.worker.runCycle();
 assert.equal(result.status,"blocked");
 assert.equal(f.rows[0].status,"blocked");
 assert.equal(f.rows[0].error.code,"WORKFLOW_NODE_ADAPTER_NOT_READY");
});

test("executes a tenant-scoped private reference through the worker and checkpoints only its internal asset ID",async()=>{
 const assetId="623e4567-e89b-42d3-a456-426614174000";
 const objectPath=owner+"/"+project+"/"+assetId+"/reference.png";
 const asset={id:assetId,ownerId:owner,projectId:project,objectPath,mediaType:"image/png",byteSize:20,sha256:"b".repeat(64),state:"ready"};
 let verified=0,lookup;
 const graph={nodes:[{id:"reference",kind:"reference",config:{assetId},outputs:[{id:"image"}]}],edges:[]};
 const f=fixture({run:{snapshot:graph,snapshotHash:createHash("sha256").update(stableJson(graph)).digest("hex")},
  checkpoints:[{nodeId:"reference",status:"pending",attempt:0}],
  executeNode:createNeonWorkflowNodeExecutor({
   assets:{async get(input){lookup=input;return asset;}},
   storage:{async verifyObject(path,options){verified++;assert.equal(path,objectPath);assert.equal(options.expectedSha256,asset.sha256);return{size:20,sha256:asset.sha256};}}
  })});
 f.job.input.snapshotHash=f.execution.run.snapshotHash;
 const result=await f.worker.runCycle();
 assert.equal(result.status,"completed");
 assert.deepEqual(lookup,{assetId,ownerId:owner,projectId:project});
 assert.equal(verified,1);
 assert.equal(f.rows[0].output.image,assetId);
 assert.equal(f.rows[0].output.asset,assetId);
 assert.equal(Object.hasOwn(f.rows[0].output,"url"),false);
});

test("cancellation observed during a running node skips that checkpoint before finalizing the run",async()=>{
 let checks=0;
 const f=fixture({cancelled:()=>++checks>=3,executeNode:async({assertLease})=>{
  await assertLease();
  return {generated:true};
 }});
 const result=await f.worker.runCycle();
 assert.equal(result.status,"cancelled");
 assert.equal(f.rows[0].status,"skipped");
 assert.equal(f.calls.nodeStates.some(input=>input.status==="skipped"&&input.error?.code==="WORKFLOW_CANCELLED"),true);
 assert.equal(f.calls.runStates.at(-1).status,"cancelled");
});

test("cancellation between lease check and node claim prevents the next node from starting",async()=>{
 const f=fixture();
 let cancellationChecks=0,executions=0;
 f.queue.cancellationRequested=async()=>++cancellationChecks>=3;
 const original=f.repository.setNodeState;
 f.repository.setNodeState=async input=>{
  if(input.status==="running"){
   const row=f.rows.find(item=>item.nodeId===input.nodeId);
   row.status="skipped";
   return false;
  }
  return original(input);
 };
 const executeNode=async()=>{executions++;return{generated:true};};
 const worker=createNeonWorkflowWorker({queue:f.queue,repository:f.repository,authorizeJob:async()=>true,executeNode,workerId,leaseSeconds:60,heartbeatIntervalMs:15000});
 const result=await worker.runCycle();
 assert.equal(result.status,"cancelled");
 assert.equal(executions,0);
 assert.equal(f.rows[0].status,"skipped");
 assert.equal(f.calls.runStates.at(-1).status,"cancelled");
});


test("does not overlap asynchronous lease heartbeat renewals",async()=>{
 const originalSetInterval=globalThis.setInterval;
 const originalClearInterval=globalThis.clearInterval;
 let tick;
 globalThis.setInterval=callback=>{tick=callback;return{unref(){}};};
 globalThis.clearInterval=()=>{};
 const deferred=()=>{let resolve;const promise=new Promise(done=>{resolve=done;});return{promise,resolve};};
 const nodeEntered=deferred(),finishNode=deferred(),renewEntered=deferred(),finishRenew=deferred();
 let renewCalls=0,runPromise;
 try{
  const f=fixture({executeNode:async()=>{
   nodeEntered.resolve();
   await finishNode.promise;
   return{ok:true};
  }});
  const queue={...f.queue,renew:async()=>{
   renewCalls++;
   renewEntered.resolve();
   await finishRenew.promise;
   return true;
  }};
  const worker=createNeonWorkflowWorker({workerId,queue,repository:f.repository,
   authorizeJob:async()=>true,executeNode:async input=>{
    nodeEntered.resolve();
    await finishNode.promise;
    return{ok:true};
   }});
  runPromise=worker.runCycle();
  await nodeEntered.promise;
  const first=tick();
  const overlapping=tick();
  await renewEntered.promise;
  assert.equal(renewCalls,1,"a second timer tick must not start a concurrent renewal");
  finishRenew.resolve();
  await Promise.all([first,overlapping]);
  finishNode.resolve();
  const result=await runPromise;
  assert.equal(result.status,"completed");
  assert.equal(renewCalls,1);
 }finally{
  finishRenew.resolve();
  finishNode.resolve();
  if(runPromise)await runPromise.catch(()=>{});
  globalThis.setInterval=originalSetInterval;
  globalThis.clearInterval=originalClearInterval;
 }
});
