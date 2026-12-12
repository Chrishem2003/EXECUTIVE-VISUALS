import test from "node:test";
import assert from "node:assert/strict";
import {
  createWorkflowLifecycleRepository,
  WORKFLOW_LIFECYCLE_EXECUTION_METHODS,
  WORKFLOW_LIFECYCLE_QUEUE_METHODS
} from "../workflow-lifecycle-repository-contract.mjs";

const adapter=(methods,label,calls)=>Object.fromEntries(methods.map(name=>[name,async(...args)=>{
  calls.push({label,name,args});
  return {adapter:label,method:name,args};
}]));
const executionNames={
  resolveApprovedBudget:"resolveApprovedBudget",createRun:"create",getRun:"get",getRunScope:"getScope",
  getRunForProject:"getForProject",listRunsForProject:"listForProject",listRuns:"list",
  resumeRunAfterApproval:"resumeAfterApproval",getFinancialSettlementContext:"getFinancialSettlementContext",
  finalizeFinancials:"finalizeFinancials",setRunState:"setRunState",setNodeState:"setNodeState",cancelRun:"cancel"
};
const queueNames={
  enqueueJob:"enqueue",deferJob:"defer",quarantineJob:"quarantine",claimJob:"claim",
  renewJobLease:"renew",assertJobLease:"assertLease",isCancellationRequested:"cancellationRequested",
  getOwnedJob:"getOwnedJob",listOwnedJobEvents:"listOwnedJobEvents",cancelQueuedVideoJob:"cancelQueuedVideoJob",
  recoverExpiredJobs:"recover",finishJob:"finish"
};
function fixture(){
  const calls=[];
  const execution=adapter(Object.values(executionNames),"execution",calls);
  execution.checkReadiness=async()=>({configured:true,ready:true,durableAcrossDeploys:true});
  const queue=adapter(Object.values(queueNames),"queue",calls);
  queue.checkReadiness=async()=>({configured:true,ready:true,durableAcrossDeploys:true});
  queue.close=async()=>{calls.push({label:"queue",name:"close",args:[]});return "closed";};
  return {repository:createWorkflowLifecycleRepository({executionRepository:execution,queue}),calls,execution,queue};
}

test("workflow lifecycle facade exposes the complete asynchronous execution and queue contract",async()=>{
  const {repository}=fixture();
  for(const name of [...WORKFLOW_LIFECYCLE_EXECUTION_METHODS,...WORKFLOW_LIFECYCLE_QUEUE_METHODS]){
    assert.equal(typeof repository[name],"function",name+" must be exposed");
    const result=await repository[name]({sentinel:name});
    assert.equal(result.method,executionNames[name]||queueNames[name]);
  }
});

test("workflow lifecycle facade retains native repository and queue method names for drop-in composition",()=>{
  const {repository}=fixture();
  for(const name of [...Object.values(executionNames),...Object.values(queueNames)]){
    assert.equal(typeof repository[name],"function",name+" must remain available to existing application and worker coordinators");
  }
});

test("workflow lifecycle facade delegates without rewriting arguments or results",async()=>{
  const {repository,calls}=fixture();
  const input={runId:"run-1",ownerId:"owner-1",leaseToken:"lease-1"};
  const result=await repository.createRun(input);
  assert.deepEqual(result,{adapter:"execution",method:"create",args:[input]});
  assert.deepEqual(calls[0],{label:"execution",name:"create",args:[input]});
  const claimed=await repository.claimJob("worker-1",90,["workflow.execute"]);
  assert.deepEqual(claimed,{adapter:"queue",method:"claim",args:["worker-1",90,["workflow.execute"]]});
  assert.deepEqual(calls[1],{label:"queue",name:"claim",args:["worker-1",90,["workflow.execute"]]});
});

test("workflow creation is exposed as one atomic execution-repository operation, not queue dual-write",async()=>{
  const {repository,calls}=fixture();
  await repository.createRun({runId:"run-1",idempotencyKey:"request-1"});
  assert.deepEqual(calls.map(item=>item.label),["execution"]);
  assert.equal(calls[0].name,"create");
});

test("readiness fails closed unless both execution and queue adapters are ready and durable",async()=>{
  const {repository,queue}=fixture();
  assert.deepEqual(await repository.checkReadiness(),{
    backend:"neon-postgres",configured:true,ready:true,durableAcrossDeploys:true,
    execution:{configured:true,ready:true,durableAcrossDeploys:true},
    queue:{configured:true,ready:true,durableAcrossDeploys:true}
  });
  queue.checkReadiness=async()=>({configured:true,ready:true,durableAcrossDeploys:false});
  const degraded=await repository.checkReadiness();
  assert.equal(degraded.ready,false,"a non-durable queue must not advertise lifecycle readiness");
  assert.equal(degraded.durableAcrossDeploys,false);
});

test("workflow lifecycle composition rejects incomplete adapters before use",()=>{
  const calls=[];
  const execution=adapter(Object.values(executionNames),"execution",calls);
  execution.checkReadiness=async()=>({ready:true});
  const queue=adapter(Object.values(queueNames),"queue",calls);
  queue.checkReadiness=async()=>({ready:true});
  queue.close=async()=>{};
  delete queue.renew;
  assert.throws(()=>createWorkflowLifecycleRepository({executionRepository:execution,queue}),/missing renew/);
  assert.equal(calls.length,0);
});

test("close delegates once to the owning queue pool lifecycle",async()=>{
  const {repository,calls}=fixture();
  assert.equal(await repository.close(),"closed");
  assert.deepEqual(calls,[{label:"queue",name:"close",args:[]}]);
});
