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

function createWorker(options={}){
 const repository=options.repository;
 if(!repository||typeof repository!=="object")throw new Error("Test worker repository is required.");
 if(typeof repository.getFinancialSettlementContext!=="function"){
  repository.getFinancialSettlementContext=async({runId,jobId,ownerId}={})=>{
   const execution=await repository.get({runId,ownerId});
   return {state:"reserved",runId,jobId,ownerId,projectId:execution?.run?.projectId,snapshotHash:execution?.run?.snapshotHash,
    quoteHash:"f".repeat(64),providerBudgetReservations:[],providerReservations:[]};
  };
 }
 if(typeof repository.finalizeFinancials!=="function")repository.finalizeFinancials=async()=>({finalized:true});
 const resolveFinancialSettlement=Object.hasOwn(options,"resolveFinancialSettlement")
  ?options.resolveFinancialSettlement
  :async({checkpoints=[]})=>({actualCredits:0,providerEvidence:checkpoints.map(row=>({
    nodeId:row.nodeId,provider:"internal",model:"test-no-provider",currency:"USD",actualAmount:0,
    evidenceType:"verified_no_submission",evidenceReference:"test://no-submission/"+row.nodeId,
    evidenceId:"test-no-submission-"+row.nodeId
   }))});
 return createNeonWorkflowWorker({...options,resolveFinancialSettlement});
}

function fixture({authorized=true,leaseValid=true,cancelled=false,run=undefined,checkpoints=undefined,snapshot=graph,executeNode=async({node})=>({nodeId:node.id,ok:true}),scheduleInterval=setInterval,cancelInterval=clearInterval}={}){
 const calls={claims:0,quarantines:[],runStates:[],nodeStates:[],executions:[]};
 const snapshotHash=createHash("sha256").update(stableJson(snapshot)).digest("hex");
 const checkpointOrder=Array.isArray(snapshot.runPlan?.includedNodeIds)?snapshot.runPlan.includedNodeIds:
  Array.isArray(snapshot.runPlan?.executionOrder)?snapshot.runPlan.executionOrder:snapshot.nodes.map(node=>node.id);
 const rows=(checkpoints||checkpointOrder.map(nodeId=>({nodeId,status:"pending",attempt:0,output:null})))
  .map((x,index)=>({...x,nodeIndex:x.nodeIndex??index,attempt:x.attempt??0}));
 const execution={run:{id:runId,jobId,workflowId:owner,ownerId:owner,projectId:project,revision:1,snapshotHash,snapshot,status:"queued",...(run||{})},nodes:rows};
 const job={id:jobId,owner_id:owner,project_id:project,job_type:"workflow.execute",status:"processing",lease_owner:workerId,lease_token:lease,input:{runId,workflowId:owner,snapshotHash}};
 const queue={
  async claim(id,seconds,types){calls.claims++;assert.equal(id,workerId);assert.deepEqual(types,["workflow.execute"]);return job;},
  async renew(){return leaseValid;},async assertLease(){return leaseValid;},
  async cancellationRequested(){return typeof cancelled==="function"?cancelled():cancelled;},
  async quarantine(...args){calls.quarantines.push(args);return true;},
  async recover(){return 0;}
 };
 calls.financialFinalizations=[];
 const repository={
  async get(){return execution;},
  async getFinancialSettlementContext({runId:requestedRunId,jobId:requestedJobId,ownerId:requestedOwnerId}={}){return {
   state:"reserved",runId:requestedRunId||runId,jobId:requestedJobId||jobId,ownerId:requestedOwnerId||owner,
   projectId:project,snapshotHash:execution.run.snapshotHash,quoteHash:"f".repeat(64),providerBudgetReservations:[],providerReservations:[]
  };},
  async finalizeFinancials(input){calls.financialFinalizations.push(input);if(!leaseValid)return {finalized:false};execution.run.status=input.status;return {finalized:true};},
  async setRunState(input){calls.runStates.push(input);if(!leaseValid)return false;execution.run.status=input.status;return true;},
  async setNodeState(input){calls.nodeStates.push(input);if(!leaseValid)return false;const row=rows.find(x=>x.nodeId===input.nodeId);if(!row||row.status!==input.expectedStatus)return false;row.status=input.status;row.attempt=input.attempt;if(input.output)row.output=input.output;if(input.error)row.error=input.error;return true;}
 };
 const worker=createWorker({workerId,queue,repository,authorizeJob:async()=>authorized,executeNode,scheduleInterval,cancelInterval});
 return {worker,calls,execution,rows,job,queue,repository};
}


function installProviderReservation(f,nodeId,{provider="runway",model="model-router"}={}){
 const reservation={nodeId,provider,model,currency:"USD",requestHash:"d".repeat(64),
  approvalId:"623e4567-e89b-42d3-a456-426614174000",reservedAmount:"1.000000"};
 const context={state:"reserved",runId:f.execution.run.id,jobId:f.job.id,ownerId:f.job.owner_id,
  projectId:f.job.project_id,snapshotHash:f.execution.run.snapshotHash,quoteHash:"f".repeat(64),
  reservedCredits:10,currency:"USD",providerBudgetReservations:[],providerReservations:[reservation],
  quoteSnapshot:{providerLines:[{...reservation,reservedAmount:1}]}};
 f.repository.getFinancialSettlementContext=async()=>context;
 return context;
}

test("worker construction requires explicit financial settlement and lease-fenced repository methods",()=>{
 const f=fixture();
 assert.throws(()=>createNeonWorkflowWorker({workerId,queue:f.queue,repository:f.repository,
  authorizeJob:async()=>true,executeNode:async()=>({ok:true})}),/explicit financial settlement resolver/);
 assert.throws(()=>createNeonWorkflowWorker({workerId,queue:f.queue,repository:{
  get:async()=>f.execution,setRunState:async()=>true,setNodeState:async()=>true,
  getFinancialSettlementContext:async()=>({state:"reserved"})
 },authorizeJob:async()=>true,executeNode:async()=>({ok:true}),resolveFinancialSettlement:async()=>({actualCredits:0,providerEvidence:[]})}),/lease-fenced financial settlement repository/);
});

test("gates every external provider node on an exact tenant, project, snapshot and per-node reservation",async()=>{
 const providerKinds=["video.generate","video.translate","image.generate","voice.generate","audio.speech.generate","audio.sound_effect.generate","audio.dubbing.create"];
 for(const kind of providerKinds){
  let executions=0;
  const f=fixture({snapshot:{nodes:[{id:"provider-node",kind}],edges:[]},executeNode:async()=>{executions++;return {ok:true};}});
  const reservation={nodeId:"provider-node",provider:"runway",model:"model-router",currency:"USD",
   requestHash:"d".repeat(64),approvalId:"623e4567-e89b-42d3-a456-426614174000",reservedAmount:"1.000000"};
  const context={state:"reserved",runId,jobId,ownerId:owner,projectId:project,
   snapshotHash:f.execution.run.snapshotHash,quoteHash:"f".repeat(64),reservedCredits:10,currency:"USD",
   providerBudgetReservations:[],providerReservations:[reservation],
   quoteSnapshot:{providerLines:[{...reservation}]}};
  f.repository.getFinancialSettlementContext=async()=>context;
  const result=await f.worker.runCycle();
  assert.equal(result.status,"completed",kind);
  assert.equal(executions,1,kind);
 }
});

test("refuses provider submission when financial identity, quote or node reservation is mismatched",async()=>{
 const providerKinds=["video.generate","video.translate","image.generate","voice.generate","audio.speech.generate","audio.sound_effect.generate","audio.dubbing.create"];
 const reservation={nodeId:"provider-node",provider:"runway",model:"model-router",currency:"USD",
  requestHash:"d".repeat(64),approvalId:"623e4567-e89b-42d3-a456-426614174000",reservedAmount:"1.000000"};
 for(const kind of providerKinds){
  const cases=[
   {name:"run",patch:{runId:"623e4567-e89b-42d3-a456-426614174000"},expected:"WORKFLOW_FINANCIAL_CONTEXT_MISMATCH"},
   {name:"job",patch:{jobId:"623e4567-e89b-42d3-a456-426614174000"},expected:"WORKFLOW_FINANCIAL_CONTEXT_MISMATCH"},
   {name:"owner",patch:{ownerId:"623e4567-e89b-42d3-a456-426614174000"},expected:"WORKFLOW_FINANCIAL_CONTEXT_MISMATCH"},
   {name:"project",patch:{projectId:"623e4567-e89b-42d3-a456-426614174000"},expected:"WORKFLOW_FINANCIAL_CONTEXT_MISMATCH"},
   {name:"snapshot",patch:{snapshotHash:"a".repeat(64)},expected:"WORKFLOW_FINANCIAL_CONTEXT_MISMATCH"},
   {name:"missing node reservation",patch:{providerReservations:[],quoteSnapshot:{providerLines:[]}},expected:"WORKFLOW_PROVIDER_RESERVATION_REQUIRED"},
   {name:"quote mismatch",patch:{quoteSnapshot:{providerLines:[{...reservation,reservedAmount:"2.000000"}]}},expected:"WORKFLOW_FINANCIAL_CONTEXT_MISMATCH"}
  ];
  for(const scenario of cases){
   let executions=0;
   const f=fixture({snapshot:{nodes:[{id:"provider-node",kind}],edges:[]},executeNode:async()=>{executions++;return {ok:true};}});
   const base={state:"reserved",runId,jobId,ownerId:owner,projectId:project,
    snapshotHash:f.execution.run.snapshotHash,quoteHash:"f".repeat(64),reservedCredits:10,currency:"USD",
    providerBudgetReservations:[],providerReservations:[reservation],quoteSnapshot:{providerLines:[{...reservation}]}};
   f.repository.getFinancialSettlementContext=async()=>({...base,...scenario.patch});
   const result=await f.worker.runCycle().catch(error=>({error}));
   assert.equal(executions,0,kind+" "+scenario.name);
   assert.equal(result.error?.code||result.code,scenario.expected,kind+" "+scenario.name);
  }
 }
});


test("rejects malformed, duplicated and price-inconsistent provider reservations for every external node family",async()=>{
 const providerKinds=["video.generate","video.translate","image.generate","voice.generate","audio.speech.generate","audio.sound_effect.generate","audio.dubbing.create"];
 const reservation={nodeId:"provider-node",provider:"runway",model:"model-router",currency:"USD",
  requestHash:"d".repeat(64),approvalId:"623e4567-e89b-42d3-a456-426614174000",reservedAmount:"1.000000"};
 const cases=[
  {name:"duplicate node reservations",patch:base=>({providerReservations:[reservation,reservation]}),expected:"WORKFLOW_PROVIDER_RESERVATION_REQUIRED"},
  {name:"duplicate immutable quote lines",patch:base=>({quoteSnapshot:{providerLines:[{...reservation},{...reservation}]}}),expected:"WORKFLOW_PROVIDER_RESERVATION_REQUIRED"},
  {name:"provider mismatch",patch:base=>({providerReservations:[{...reservation,provider:"other"}]}),expected:"WORKFLOW_FINANCIAL_CONTEXT_MISMATCH"},
  {name:"model mismatch",patch:base=>({providerReservations:[{...reservation,model:"other"}]}),expected:"WORKFLOW_FINANCIAL_CONTEXT_MISMATCH"},
  {name:"currency mismatch",patch:base=>({providerReservations:[{...reservation,currency:"EUR"}]}),expected:"WORKFLOW_FINANCIAL_CONTEXT_MISMATCH"},
  {name:"request hash mismatch",patch:base=>({providerReservations:[{...reservation,requestHash:"e".repeat(64)}]}),expected:"WORKFLOW_FINANCIAL_CONTEXT_MISMATCH"},
  {name:"approval identity mismatch",patch:base=>({providerReservations:[{...reservation,approvalId:"723e4567-e89b-42d3-a456-426614174000"}]}),expected:"WORKFLOW_FINANCIAL_CONTEXT_MISMATCH"},
  {name:"zero reserved amount",patch:base=>({providerReservations:[{...reservation,reservedAmount:"0"}]}),expected:"WORKFLOW_FINANCIAL_CONTEXT_MISMATCH"},
  {name:"negative reserved amount",patch:base=>({providerReservations:[{...reservation,reservedAmount:"-1"}]}),expected:"WORKFLOW_FINANCIAL_CONTEXT_MISMATCH"},
  {name:"excessive decimal precision",patch:base=>({providerReservations:[{...reservation,reservedAmount:"1.0000001"}]}),expected:"WORKFLOW_FINANCIAL_CONTEXT_MISMATCH"},
  {name:"quote amount mismatch",patch:base=>({quoteSnapshot:{providerLines:[{...reservation,reservedAmount:"2.000000"}]}}),expected:"WORKFLOW_FINANCIAL_CONTEXT_MISMATCH"}
 ];
 for(const kind of providerKinds){
  for(const scenario of cases){
   let executions=0;
   const f=fixture({snapshot:{nodes:[{id:"provider-node",kind}],edges:[]},
    executeNode:async()=>{executions++;return {ok:true};}});
   const base={state:"reserved",runId,jobId,ownerId:owner,projectId:project,
    snapshotHash:f.execution.run.snapshotHash,quoteHash:"f".repeat(64),reservedCredits:10,currency:"USD",
    providerBudgetReservations:[],providerReservations:[reservation],
    quoteSnapshot:{providerLines:[{...reservation}]}};
   const patch=scenario.patch(base);
   f.repository.getFinancialSettlementContext=async()=>({...base,...patch});
   const result=await f.worker.runCycle().catch(error=>({error}));
   assert.equal(executions,0,kind+" "+scenario.name);
   assert.equal(result.error?.code||result.code,scenario.expected,kind+" "+scenario.name);
   // Invalid admission must stop before provider execution; the failed-run financial
   // finalizer still runs to release/reconcile the reserved credits safely.
   assert.equal(f.calls.financialFinalizations.length,1,kind+" "+scenario.name);
   assert.equal(f.calls.financialFinalizations[0].status,"failed",kind+" "+scenario.name);
  }
 }
});

test("removes provider usage metadata from fresh and restored completed node outputs",async()=>{
 const usage={provider:"elevenlabs",model:"eleven_turbo_v2_5",capability:"audio.speech",totalTokens:12};
 const f=fixture({executeNode:async({node,dependencies})=>node.id==="a"
  ?{assetId:"623e4567-e89b-42d3-a456-426614174000",provider:"elevenlabs",usage}
  :{received:dependencies[0].output}});
 const result=await f.worker.runCycle();
 assert.equal(result.status,"completed");
 assert.equal(Object.hasOwn(f.rows[0].output,"usage"),false);
 assert.equal(Object.hasOwn(f.calls.nodeStates.find(row=>row.nodeId==="b"&&row.status==="completed").input.dependencies[0].output,"usage"),false);
 assert.equal(f.rows[0].output.assetId,"623e4567-e89b-42d3-a456-426614174000");
 assert.equal(f.rows[0].output.provider,"elevenlabs");
 assert.equal(Object.hasOwn(f.rows[1].output.received,"usage"),false);
});

test("sanitizes legacy usage metadata while hydrating completed checkpoints for resumed workflows",async()=>{
 const usage={provider:"legacy-provider",model:"legacy-model",capability:"legacy.call"};
 const f=fixture({checkpoints:[
  {nodeId:"a",nodeIndex:0,status:"completed",attempt:1,output:{assetId:"623e4567-e89b-42d3-a456-426614174000",usage}},
  {nodeId:"b",nodeIndex:1,status:"pending",attempt:0,output:null}
 ]});
 const result=await f.worker.runCycle();
 assert.equal(result.status,"completed");
 const downstreamInput=f.calls.nodeStates.find(row=>row.nodeId==="b"&&row.status==="completed").input;
 assert.equal(Object.hasOwn(downstreamInput.dependencies[0].output,"usage"),false);
 assert.equal(downstreamInput.dependencies[0].output.assetId,"623e4567-e89b-42d3-a456-426614174000");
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
 assert.equal(f.calls.financialFinalizations.at(-1).status,"completed");
});

test("skips unselected conditional branches and all downstream descendants without executing them",async()=>{
 const conditionalGraph={
  nodes:[
   {id:"input",kind:"prompt"},
   {id:"branch",kind:"branch"},
   {id:"unselected-video",kind:"video.generate"},
   {id:"unselected-audio",kind:"audio.dubbing.create"},
   {id:"selected-text",kind:"text"}
  ],
  edges:[
   {sourceNodeId:"input",targetNodeId:"branch",sourcePortId:"text",targetPortId:"input"},
   {sourceNodeId:"branch",targetNodeId:"unselected-video",sourcePortId:"true",targetPortId:"prompt"},
   {sourceNodeId:"unselected-video",targetNodeId:"unselected-audio",sourcePortId:"video",targetPortId:"video"},
   {sourceNodeId:"branch",targetNodeId:"selected-text",sourcePortId:"false",targetPortId:"input"}
  ]
 };
 const executed=[];
 const f=fixture({snapshot:conditionalGraph,executeNode:async({node})=>{
  executed.push(node.id);
  if(node.id==="branch")return {true:"true-path",false:"false-path",condition:false,selectedBranch:"false"};
  return {nodeId:node.id,ok:true};
 }});
 const result=await f.worker.runCycle();
 assert.equal(result.status,"completed");
 assert.deepEqual(executed,["input","branch","selected-text"]);
 assert.deepEqual(f.rows.map(row=>[row.nodeId,row.status]),[
  ["input","completed"],["branch","completed"],["unselected-video","skipped"],
  ["unselected-audio","skipped"],["selected-text","completed"]
 ]);
 assert.equal(f.rows.find(row=>row.nodeId==="unselected-video").error.code,"WORKFLOW_BRANCH_NOT_SELECTED");
 assert.equal(f.rows.find(row=>row.nodeId==="unselected-audio").error.code,"WORKFLOW_UPSTREAM_SKIPPED");
 assert.equal(f.calls.nodeStates.some(row=>row.nodeId==="unselected-video"&&row.status==="running"),false);
 assert.equal(f.calls.nodeStates.some(row=>row.nodeId==="unselected-audio"&&row.status==="running"),false);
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
 const worker=createWorker({workerId,queue:{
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

test("aborts an in-flight node and discards its output when a heartbeat loses the worker lease",async()=>{
 const f=fixture();
 let tick,signal;
 const worker=createWorker({queue:f.queue,repository:f.repository,authorizeJob:async()=>true,
  workerId,leaseSeconds:60,heartbeatIntervalMs:10000,
  scheduleInterval(callback){tick=callback;return 1;},cancelInterval(){},
  executeNode:async({signal:nodeSignal})=>{
   signal=nodeSignal;
   f.queue.renew=async()=>false;
   tick();
   await Promise.resolve();
   return {generated:true};
  }});
 const result=await worker.runCycle().catch(error=>error);
 assert.equal(result.code,"WORKFLOW_LEASE_LOST");
 assert.equal(signal.aborted,true);
 assert.equal(f.calls.nodeStates.some(x=>x.status==="completed"),false);
});

test("quarantines full-graph indexes when a partial run requires included-node indexes",async()=>{
 const partial={nodes:[{id:"excluded",kind:"prompt"},{id:"selected",kind:"prompt"}],edges:[],
  runPlan:{executionOrder:["selected"]}};
 const f=fixture({snapshot:partial,checkpoints:[{nodeId:"selected",nodeIndex:1,status:"pending",attempt:0}]});
 const result=await f.worker.runCycle();
 assert.equal(result.status,"quarantined");
 assert.equal(result.code,"WORKFLOW_CHECKPOINTS_INVALID");
 assert.equal(f.calls.runStates.length,0);
 assert.equal(f.calls.nodeStates.length,0);
 assert.equal(f.calls.executions.length,0);
});

test("accepts partial-run checkpoints indexed by execution order when includedNodeIds is omitted",async()=>{
 const partial={nodes:[{id:"excluded",kind:"prompt"},{id:"selected",kind:"prompt"}],edges:[],
  runPlan:{executionOrder:["selected"]}};
 const f=fixture({snapshot:partial,checkpoints:[{nodeId:"selected",nodeIndex:0,status:"pending",attempt:0}]});
 const result=await f.worker.runCycle();
 assert.equal(result.status,"completed");
 assert.deepEqual(f.calls.nodeStates.filter(x=>x.status==="completed").map(x=>x.nodeId),["selected"]);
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
 const worker=createWorker({workerId,queue:{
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
 const worker=createWorker({workerId,queue:{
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
 assert.equal(f.calls.financialFinalizations.at(-1).status,"cancelled");
 assert.ok(f.calls.nodeStates.length>0);
 assert.ok(f.calls.nodeStates.every(input=>input.status==="skipped"));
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
 const worker=createWorker({workerId,queue:{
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
 const worker=createWorker({workerId,queue:{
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
 const worker=createWorker({workerId,queue:{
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
 installProviderReservation(f,"video");
 const result=await f.worker.runCycle();
 assert.equal(result.status,"blocked");
 assert.equal(f.rows[0].status,"blocked");
 assert.equal(f.rows[0].error.code,"WORKFLOW_VIDEO_ADAPTER_NOT_READY");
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
 assert.equal(f.calls.financialFinalizations.at(-1).status,"cancelled");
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
 const worker=createWorker({queue:f.queue,repository:f.repository,authorizeJob:async()=>true,executeNode,workerId,leaseSeconds:60,heartbeatIntervalMs:10000});
 const result=await worker.runCycle();
 assert.equal(result.status,"cancelled");
 assert.equal(executions,0);
 assert.equal(f.rows[0].status,"skipped");
 assert.equal(f.calls.financialFinalizations.at(-1).status,"cancelled");
});

test("routes successful terminal execution through lease-fenced financial settlement when configured",async()=>{
 const f=fixture();
 f.calls.financialFinalizations=[];
 f.repository.finalizeFinancials=async input=>{f.calls.financialFinalizations.push(input);return {finalized:true};};
 f.repository.getFinancialSettlementContext=async()=>({state:"reserved",runId,jobId,ownerId:owner,projectId:project,
  snapshotHash:f.execution.run.snapshotHash,quoteHash:"f".repeat(64),providerBudgetReservations:[],providerReservations:[]});
 const worker=createWorker({workerId,queue:f.queue,repository:f.repository,authorizeJob:async()=>true,
  executeNode:async({node})=>({nodeId:node.id,ok:true}),
  resolveFinancialSettlement:async({status,outputs})=>({actualCredits:50,providerEvidence:[{
   nodeId:"a",provider:"runway",model:"model-router",currency:"USD",actualAmount:0.25,
   evidenceType:"provider_task_receipt",evidenceReference:"ci://receipt",evidenceId:"receipt-1",providerTaskId:"task-1"
  }]})
 });
 const result=await worker.runCycle();
 assert.equal(result.status,"completed");
 assert.equal(f.calls.financialFinalizations.length,1);
 assert.equal(f.calls.financialFinalizations[0].status,"completed");
 assert.equal(f.calls.financialFinalizations[0].actualCredits,50);
 assert.equal(f.calls.runStates.at(-1).status,"running");
});

test("binds financial settlement context to the exact claimed tenant, job and immutable snapshot",async()=>{
 for(const mismatch of [
  {runId:"623e4567-e89b-42d3-a456-426614174000"},
  {jobId:"623e4567-e89b-42d3-a456-426614174000"},
  {ownerId:"623e4567-e89b-42d3-a456-426614174000"},
  {projectId:"623e4567-e89b-42d3-a456-426614174000"},
  {snapshotHash:"a".repeat(64)}
 ]){
  const f=fixture();
  f.repository.getFinancialSettlementContext=async()=>({
   state:"reserved",runId,jobId,ownerId:owner,projectId:project,snapshotHash:f.execution.run.snapshotHash,
   quoteHash:"f".repeat(64),providerBudgetReservations:[],providerReservations:[],...mismatch
  });
  const result=await f.worker.runCycle().catch(error=>error);
  assert.equal(result.code,"WORKFLOW_FINANCIAL_CONTEXT_MISMATCH");
  assert.equal(f.calls.financialFinalizations.length,0);
  assert.notEqual(f.execution.run.status,"completed");
 }
});

test("does not commit a terminal workflow state when the reserved financial context is unavailable",async()=>{
 const f=fixture();
 f.repository.getFinancialSettlementContext=async()=>null;
 const result=await f.worker.runCycle().catch(error=>error);
 assert.equal(result.code,"WORKFLOW_FINANCIAL_CONTEXT_UNAVAILABLE");
 assert.equal(f.calls.financialFinalizations.length,0);
 assert.notEqual(f.execution.run.status,"completed");
});

test("does not accept a terminal financial receipt after its worker lease fence is lost",async()=>{
 const f=fixture();
 f.repository.finalizeFinancials=async input=>{f.calls.financialFinalizations.push(input);return {finalized:false};};
 const result=await f.worker.runCycle().catch(error=>error);
 assert.equal(result.code,"WORKFLOW_LEASE_LOST");
 assert.equal(f.calls.financialFinalizations.length,1);
 assert.notEqual(f.execution.run.status,"completed");
});

test("rejects an incomplete financial settlement resolver before terminal state mutation",async()=>{
 const f=fixture();
 f.repository.finalizeFinancials=async()=>{throw new Error("must not be called");};
 f.repository.getFinancialSettlementContext=async()=>({state:"reserved",runId,jobId,ownerId:owner,projectId:project,
  snapshotHash:f.execution.run.snapshotHash,quoteHash:"f".repeat(64),providerBudgetReservations:[],providerReservations:[]});
 const worker=createWorker({workerId,queue:f.queue,repository:f.repository,authorizeJob:async()=>true,
  executeNode:async({node})=>({nodeId:node.id}),resolveFinancialSettlement:async()=>({actualCredits:1,providerEvidence:null})
 });
 await assert.rejects(worker.runCycle(),/incomplete receipt/);
 assert.equal(f.calls.runStates.at(-1).status,"running");
});


test("defers a running workflow node without losing its provider submission checkpoint",async()=>{
 const f=fixture({executeNode:async()=>{throw Object.assign(new Error("provider task is still running"),{code:"WORKFLOW_NODE_DEFERRED",retryAfterSeconds:15,blocked:false});}});
 f.rows[0].output={submissionState:"submitted",providerTaskId:"runway-task-1"};
 const deferred=[];
 f.queue.defer=async(...args)=>{deferred.push(args);return true;};
 const result=await f.worker.runCycle();
 assert.equal(result.status,"deferred");
 assert.equal(result.finished,false);
 assert.equal(result.retryAfterSeconds,15);
 assert.equal(f.execution.run.status,"queued");
 assert.equal(f.rows[0].status,"pending");
 assert.deepEqual(f.rows[0].output,{submissionState:"submitted",providerTaskId:"runway-task-1"});
 assert.equal(deferred.length,1);
 assert.equal(deferred[0][0],jobId);
 assert.equal(deferred[0][3],15);
});


test("reconciles an already-submitted video task before honoring workflow cancellation",async()=>{
 const videoGraph={nodes:[{id:"video",kind:"video.generate"}],edges:[]};
 const f=fixture({snapshot:videoGraph,cancelled:true,
  checkpoints:[{nodeId:"video",nodeIndex:0,status:"pending",attempt:1,
   output:{submissionState:"submitted",providerTaskId:"runway-task-1"}}],
  executeNode:async()=>{throw Object.assign(new Error("provider task is still running"),{code:"WORKFLOW_NODE_DEFERRED",retryAfterSeconds:15,blocked:false});}});
 installProviderReservation(f,"video");
 const deferred=[];
 f.queue.defer=async(...args)=>{deferred.push(args);return true;};
 const result=await f.worker.runCycle();
 assert.equal(result.status,"deferred");
 assert.equal(f.execution.run.status,"queued");
 assert.deepEqual(f.rows[0].output,{submissionState:"submitted",providerTaskId:"runway-task-1"});
 assert.ok(f.calls.runStates.some(state=>state.status==="running"));
 assert.ok(f.calls.runStates.some(state=>state.status==="queued"));
 assert.equal(f.calls.runStates.some(state=>state.status==="cancelled"),false);
 assert.equal(deferred.length,1);
});


test("blocks cancellation with an ambiguous provider submission while retaining the reservation receipt",async()=>{
 const videoGraph={nodes:[{id:"video",kind:"video.generate"}],edges:[]};
 const receipt={submissionState:"submitting",requestHash:"a".repeat(64),provider:"runway",model:"model-router"};
 const f=fixture({snapshot:videoGraph,cancelled:true,
  checkpoints:[{nodeId:"video",nodeIndex:0,status:"pending",attempt:1,output:receipt}],
  executeNode:async()=>{throw Object.assign(new Error("provider submission needs reconciliation"),{code:"WORKFLOW_VIDEO_SUBMISSION_REQUIRES_RECONCILIATION",blocked:true});}});
 installProviderReservation(f,"video");
 const result=await f.worker.runCycle();
 assert.equal(result.status,"blocked");
 assert.equal(f.execution.run.status,"blocked");
 assert.equal(f.rows[0].status,"blocked");
 assert.deepEqual(f.rows[0].output,receipt);
 assert.equal(f.calls.runStates.some(state=>state.status==="cancelled"),false);
});

test("reconciles a submitted dubbing task before honoring workflow cancellation",async()=>{
 const audioGraph={nodes:[{id:"dub",kind:"audio.dubbing.create"}],edges:[]};
 const receipt={submissionState:"submitted",provider:"elevenlabs",model:"dubbing_v2",providerTaskId:"proj_1234567890:lang_1234567890"};
 const f=fixture({snapshot:audioGraph,cancelled:true,
  checkpoints:[{nodeId:"dub",nodeIndex:0,status:"pending",attempt:1,output:receipt}],
  executeNode:async()=>{throw Object.assign(new Error("dubbing task is still running"),{code:"WORKFLOW_NODE_DEFERRED",retryAfterSeconds:30,blocked:false});}});
 installProviderReservation(f,"dub",{provider:"elevenlabs",model:"dubbing_v2"});
 const deferred=[];
 f.queue.defer=async(...args)=>{deferred.push(args);return true;};
 const result=await f.worker.runCycle();
 assert.equal(result.status,"deferred");
 assert.equal(f.execution.run.status,"queued");
 assert.deepEqual(f.rows[0].output,receipt);
 assert.ok(f.calls.runStates.some(state=>state.status==="running"));
 assert.ok(f.calls.runStates.some(state=>state.status==="queued"));
 assert.equal(f.calls.runStates.some(state=>state.status==="cancelled"),false);
 assert.equal(deferred.length,1);
});


test("serializes slow lease heartbeats and waits for the in-flight renewal before releasing the cycle",async()=>{
 let tick,renewCalls=0,releaseRenewal;
 const renewal=new Promise(resolve=>{releaseRenewal=resolve;});
 let f;
 f=fixture({
  scheduleInterval(callback){tick=callback;return 1;},
  cancelInterval(){tick();},
  executeNode:async({node})=>{
   if(node.id==="a"){
    f.queue.renew=async()=>{renewCalls++;await renewal;return true;};
    tick();tick();
    await Promise.resolve();
    assert.equal(renewCalls,1,"a second timer tick must not overlap the first lease renewal");
    releaseRenewal();
   }
   return {nodeId:node.id};
  }
 });
 const result=await f.worker.runCycle();
 assert.equal(result.status,"completed",JSON.stringify(result));
 assert.equal(renewCalls,1);
});


test("bounds expired lease recovery to positive batches of at most 100",async()=>{
 const f=fixture();
 const calls=[];
 f.queue.recover=async limit=>{calls.push(limit);return limit===100?17:0;};
 assert.equal(await f.worker.recoverExpired(),17);
 assert.equal(await f.worker.recoverExpired(1),0);
 assert.deepEqual(calls,[100,1]);
});

test("rejects invalid expired lease recovery limits before touching the queue",async()=>{
 const f=fixture();
 let calls=0;
 f.queue.recover=async()=>{calls++;return 0;};
 for(const limit of [0,-1,101,1.5,NaN,Infinity,"10",null]){
  await assert.rejects(()=>f.worker.recoverExpired(limit),error=>
   error.code==="WORKFLOW_RECOVERY_LIMIT_INVALID");
 }
 assert.equal(calls,0);
});

test("rejects impossible expired lease recovery counts from the queue adapter",async()=>{
 const f=fixture();
 f.queue.recover=async()=>101;
 await assert.rejects(()=>f.worker.recoverExpired(100),error=>
  error.code==="WORKFLOW_RECOVERY_RESULT_INVALID");
});
