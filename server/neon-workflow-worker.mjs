import { createHash } from "node:crypto";
import {validateNeonWorkflowExecutionNodes} from "./neon-workflow-execution-contract.mjs";

const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const HASH=/^[a-f0-9]{64}$/i;
const object=value=>value!==null&&typeof value==="object"&&!Array.isArray(value);
const PROVIDER_NODE_KINDS=new Set([
 "video.generate","video.translate","image.generate","voice.generate","audio.speech.generate",
 "audio.sound_effect.generate","audio.dubbing.create"
]);
function requireProviderReservationContext(context,{job,run,node}={}){
 if(!object(context)||context.state!=="reserved"||context.runId!==run?.id||context.jobId!==job?.id||
    context.ownerId!==job?.owner_id||context.projectId!==job?.project_id||
    context.snapshotHash!==run?.snapshotHash||!HASH.test(String(context.quoteHash||""))||
    !Array.isArray(context.providerBudgetReservations)||!Array.isArray(context.providerReservations)||
    !object(context.quoteSnapshot)||!Array.isArray(context.quoteSnapshot.providerLines)){
  throw fail("Provider execution requires a reserved financial context bound to the exact tenant, project, job and immutable workflow snapshot.","WORKFLOW_FINANCIAL_CONTEXT_MISMATCH");
 }
 const reservations=context.providerReservations.filter(line=>object(line)&&line.nodeId===node?.id);
 const quoteLines=context.quoteSnapshot.providerLines.filter(line=>object(line)&&line.nodeId===node?.id);
 if(reservations.length!==1||quoteLines.length!==1){
  throw fail("Provider execution requires exactly one immutable quote line and one durable reservation for this node.","WORKFLOW_PROVIDER_RESERVATION_REQUIRED");
 }
 const reservation=reservations[0],quoteLine=quoteLines[0];
 const amountMicros=value=>{
  const text=String(value??"");
  if(!/^(?:0|[1-9][0-9]*)(?:\.[0-9]{1,6})?$/.test(text))return null;
  const micros=Number(text)*1_000_000;
  return Number.isSafeInteger(micros)&&micros>0&&micros<=1_000_000_000_000?micros:null;
 };
 const reservedMicros=amountMicros(reservation.reservedAmount);
 const quoteMicros=amountMicros(quoteLine.reservedAmount);
 if(reservedMicros===null||quoteMicros!==reservedMicros||
    !UUID.test(String(reservation.approvalId||""))||!HASH.test(String(reservation.requestHash||""))||
    typeof reservation.provider!=="string"||!reservation.provider.trim()||
    typeof reservation.model!=="string"||!reservation.model.trim()||reservation.currency!=="USD"||
    quoteLine.provider!==reservation.provider||quoteLine.model!==reservation.model||quoteLine.currency!==reservation.currency||
    quoteLine.requestHash!==reservation.requestHash||quoteLine.approvalId!==reservation.approvalId){
  throw fail("Provider reservation does not match the immutable quote line for this workflow node.","WORKFLOW_FINANCIAL_CONTEXT_MISMATCH");
 }
 return context;
}
const sanitizeNodeOutput=value=>{const safe={...value};delete safe.usage;return safe;};
const fail=(message,code)=>Object.assign(new Error(message),{code});
const stableJson=value=>Array.isArray(value)?"["+value.map(stableJson).join(",")+"]":value&&typeof value==="object"?"{"+Object.keys(value).sort().map(key=>JSON.stringify(key)+":"+stableJson(value[key])).join(",")+"}":JSON.stringify(value);
const digest=value=>createHash("sha256").update(stableJson(value)).digest("hex");

function orderGraph(snapshot){
  if(!object(snapshot)||!Array.isArray(snapshot.nodes)||!Array.isArray(snapshot.edges)||
     snapshot.nodes.length<1||snapshot.nodes.length>500||snapshot.edges.length>5000){
    throw fail("Workflow snapshot graph is malformed or exceeds its execution bounds.","WORKFLOW_GRAPH_INVALID");
  }
  const nodes=new Map();
  for(const node of snapshot.nodes){
    if(!object(node)||typeof node.id!=="string"||!node.id.trim()||node.id.length>256||nodes.has(node.id)){
      throw fail("Workflow graph contains an invalid or duplicate node identifier.","WORKFLOW_GRAPH_INVALID");
    }
    nodes.set(node.id,node);
  }
  const incoming=new Map([...nodes.keys()].map(id=>[id,[]]));
  const outgoing=new Map([...nodes.keys()].map(id=>[id,[]]));
  for(const edge of snapshot.edges){
    if(!object(edge)||!nodes.has(edge.sourceNodeId)||!nodes.has(edge.targetNodeId)||edge.sourceNodeId===edge.targetNodeId){
      throw fail("Workflow graph contains an invalid edge.","WORKFLOW_GRAPH_INVALID");
    }
    incoming.get(edge.targetNodeId).push(edge);
    outgoing.get(edge.sourceNodeId).push(edge.targetNodeId);
  }
  const planned=Array.isArray(snapshot.runPlan?.executionOrder)?snapshot.runPlan.executionOrder:
    Array.isArray(snapshot.runPlan?.includedNodeIds)?snapshot.runPlan.includedNodeIds:null;
  const includedPlan=Array.isArray(snapshot.runPlan?.includedNodeIds)?snapshot.runPlan.includedNodeIds:planned;
  let selected;
  if(planned){
    if(planned.length>500||new Set(planned).size!==planned.length||
       planned.some(id=>typeof id!=="string"||!nodes.has(id))){
      throw fail("Workflow run plan contains invalid or duplicate node identifiers.","WORKFLOW_RUN_PLAN_INVALID");
    }
    selected=planned;
    if(!Array.isArray(includedPlan)||includedPlan.length<1||includedPlan.length>500||new Set(includedPlan).size!==includedPlan.length||
       includedPlan.some(id=>typeof id!=="string"||!nodes.has(id))||
       selected.some(id=>!includedPlan.includes(id))){
      throw fail("Workflow run plan has an invalid included-node checkpoint set.","WORKFLOW_RUN_PLAN_INVALID");
    }
    const position=new Map(selected.map((id,index)=>[id,index]));
    const includedSet=new Set(includedPlan);
    for(const id of selected)for(const edge of incoming.get(id)){
      if(!includedSet.has(edge.sourceNodeId)||
         (position.has(edge.sourceNodeId)&&position.get(edge.sourceNodeId)>=position.get(id))){
        throw fail("Workflow run plan omits or reorders a required dependency.","WORKFLOW_RUN_PLAN_INVALID");
      }
    }
  }else{
    const indegree=new Map([...incoming].map(([id,edges])=>[id,edges.length]));
    const ready=[...nodes.keys()].filter(id=>indegree.get(id)===0);
    selected=[];
    while(ready.length){
      const id=ready.shift();selected.push(id);
      for(const next of outgoing.get(id)){
        indegree.set(next,indegree.get(next)-1);
        if(indegree.get(next)===0)ready.push(next);
      }
    }
    if(selected.length!==nodes.size)throw fail("Workflow graph contains a dependency cycle.","WORKFLOW_GRAPH_CYCLE");
  }
  const includedIds=Array.isArray(includedPlan)?includedPlan:selected;
  const included=new Set(includedIds);
  const ordered=selected.map(id=>nodes.get(id));
  for(const id of selected)incoming.set(id,incoming.get(id).filter(edge=>included.has(edge.sourceNodeId)));
  return {ordered,incoming,includedIds};
}

function checkpointMap(nodes){
  if(!Array.isArray(nodes))throw fail("Durable workflow checkpoints are missing.","WORKFLOW_CHECKPOINTS_INVALID");
  const map=new Map();
  for(const row of nodes){
    if(!object(row)||typeof row.nodeId!=="string"||map.has(row.nodeId))throw fail("Durable workflow checkpoints contain duplicate or invalid nodes.","WORKFLOW_CHECKPOINTS_INVALID");
    const normalized=["completed","skipped"].includes(row.status)&&object(row.output)
      ?{...row,output:sanitizeNodeOutput(row.output)}:row;
    map.set(row.nodeId,normalized);
  }
  return map;
}

/**
 * Durable workflow worker. The executor is deliberately injected: production
 * node adapters must own provider idempotency, asset authorization and budget
 * reservation. This coordinator owns only fenced claims and PostgreSQL state.
 */
export function createNeonWorkflowWorker({
  workerId,queue,repository,authorizeJob,executeNode,resolveFinancialSettlement=null,
  leaseSeconds=90,heartbeatIntervalMs=15000,scheduleInterval=setInterval,cancelInterval=clearInterval
}={}){
  if(typeof workerId!=="string"||!workerId.trim()||workerId.length>128)throw new Error("Neon workflow worker requires a bounded worker identity.");
  for(const [name,service,methods] of [
    ["queue",queue,["claim","renew","assertLease","quarantine","recover","cancellationRequested"]],
    ["repository",repository,["get","setRunState","setNodeState"]]
  ])for(const method of methods)if(typeof service?.[method]!=="function")throw new Error("Neon workflow worker requires "+name+"."+method+".");
  if(typeof authorizeJob!=="function"||typeof executeNode!=="function")throw new Error("Neon workflow worker requires project authorization and a registered node executor.");
  if(typeof resolveFinancialSettlement!=="function")throw new Error("Neon workflow worker requires an explicit financial settlement resolver.");
  if(typeof repository.finalizeFinancials!=="function"||typeof repository.getFinancialSettlementContext!=="function")throw new Error("Neon workflow worker requires the lease-fenced financial settlement repository.");
  if(!Number.isInteger(leaseSeconds)||leaseSeconds<15||leaseSeconds>900)throw new Error("Workflow worker lease duration is outside supported bounds.");
  if(!Number.isInteger(heartbeatIntervalMs)||heartbeatIntervalMs<1000||heartbeatIntervalMs>=leaseSeconds*1000)throw new Error("Workflow worker heartbeat interval must be shorter than its lease.");
  if(typeof scheduleInterval!=="function"||typeof cancelInterval!=="function")throw new Error("Workflow worker heartbeat scheduler is invalid.");

  async function runCycle(){
    const job=await queue.claim(workerId,leaseSeconds,["workflow.execute"]);
    if(!job)return Object.freeze({claimed:false,finished:false,status:"idle"});
    const jobId=job.id,leaseToken=job.lease_token;
    const quarantine=async(code,message)=>{
      await queue.quarantine(jobId,workerId,leaseToken,{code,message});
      return Object.freeze({claimed:true,finished:true,status:"quarantined",code});
    };
    if(!UUID.test(String(jobId||""))||!UUID.test(String(leaseToken||""))||
       !UUID.test(String(job.owner_id||""))||!UUID.test(String(job.project_id||""))||
       job.job_type!=="workflow.execute"||!object(job.input)||!UUID.test(String(job.input.runId||""))||!UUID.test(String(job.input.workflowId||""))||!HASH.test(String(job.input.snapshotHash||""))){
      return quarantine("WORKFLOW_JOB_SCOPE_INVALID","Workflow execution job has invalid identity, project scope or payload.");
    }
    let authorized=false;
    try{authorized=await authorizeJob({ownerId:job.owner_id,projectId:job.project_id,jobId});}catch{}
    if(authorized!==true)return quarantine("WORKFLOW_TENANT_AUTHORIZATION_DENIED","Worker could not verify the workflow owner and project membership.");
    const execution=await repository.get({runId:job.input.runId,ownerId:job.owner_id});
    if(!execution||execution.run.id!==job.input.runId||execution.run.jobId!==jobId||
       execution.run.ownerId!==job.owner_id||execution.run.projectId!==job.project_id||
       execution.run.workflowId!==job.input.workflowId||execution.run.snapshotHash!==job.input.snapshotHash||!HASH.test(String(execution.run.snapshotHash||""))||
       digest(execution.run.snapshot)!==execution.run.snapshotHash){
      return quarantine("WORKFLOW_EXECUTION_SCOPE_MISMATCH","Durable workflow record does not match the claimed job or immutable snapshot.");
    }
    if(!validateNeonWorkflowExecutionNodes(execution.run,execution.nodes)){
      return quarantine("WORKFLOW_CHECKPOINTS_INVALID","Durable workflow checkpoints do not match the immutable included-node order, indexes or status contract.");
    }
    let ordered,incoming,includedIds,checkpoints;
    try{
      ({ordered,incoming,includedIds}=orderGraph(execution.run.snapshot));
      checkpoints=checkpointMap(execution.nodes);
    }catch(error){
      return quarantine(error.code||"WORKFLOW_GRAPH_INVALID",String(error.message||"Workflow graph validation failed.").slice(0,300));
    }
    if(checkpoints.size!==includedIds.length||includedIds.some(nodeId=>!checkpoints.has(nodeId))){
      return quarantine("WORKFLOW_CHECKPOINTS_INVALID","Durable node checkpoints do not match the immutable workflow graph.");
    }
    const nodesById=new Map(execution.run.snapshot.nodes.map(node=>[node.id,node]));
    let outputs=new Map();
    for(const [nodeId,row] of checkpoints)if(["completed","skipped"].includes(row.status)&&object(row.output))outputs.set(nodeId,row.output);
    const hasPendingProviderSubmission=()=>ordered.some(node=>{
      if(node.kind!=="video.generate"&&node.kind!=="audio.dubbing.create")return false;
      const checkpoint=checkpoints.get(node.id);
      return checkpoint&&!["completed","skipped"].includes(checkpoint.status)&&
        ["submitting","submitted"].includes(checkpoint.output?.submissionState);
    });
    const abortController=new AbortController();
    let leaseLost=false,heartbeatError=null,cancellationObserved=false,activeNode=null;
    const finalizeRun=async({status,output=null,error=null}={})=>{
      const financialContext=await repository.getFinancialSettlementContext({jobId,ownerId:job.owner_id,workerId,leaseToken,runId:execution.run.id});
      if(!object(financialContext)||financialContext.state!=="reserved")throw fail("Workflow financial reservation context is unavailable or no longer active.","WORKFLOW_FINANCIAL_CONTEXT_UNAVAILABLE");
      if(financialContext.runId!==execution.run.id||financialContext.jobId!==jobId||
         financialContext.ownerId!==job.owner_id||financialContext.projectId!==job.project_id||
         financialContext.snapshotHash!==execution.run.snapshotHash||
         !HASH.test(String(financialContext.quoteHash||""))||
         !Array.isArray(financialContext.providerBudgetReservations)||
         !Array.isArray(financialContext.providerReservations)){
        throw fail("Workflow financial context does not match the claimed tenant, job and immutable snapshot.","WORKFLOW_FINANCIAL_CONTEXT_MISMATCH");
      }
      const financial=await resolveFinancialSettlement({
        run:execution.run,job,financialContext,outputs:Object.freeze(Object.fromEntries(outputs)),
        checkpoints:Object.freeze([...checkpoints.values()]),status,output,error
      });
      if(!object(financial)||!Number.isSafeInteger(financial.actualCredits)||!Array.isArray(financial.providerEvidence)){
        throw fail("Workflow financial settlement resolver returned an incomplete receipt.","WORKFLOW_FINANCIAL_SETTLEMENT_INVALID");
      }
      const receipt=await repository.finalizeFinancials({
        jobId,ownerId:job.owner_id,workerId,leaseToken,runId:execution.run.id,status,
        actualCredits:financial.actualCredits,providerEvidence:financial.providerEvidence,output,error
      });
      if(receipt.finalized!==true)throw fail("Workflow financial settlement lost its worker lease fence.","WORKFLOW_LEASE_LOST");
      return true;
    };
    const finalizeCancellation=async()=>{
      if(activeNode){
        const current=activeNode;activeNode=null;
        await repository.setNodeState({jobId,workerId,leaseToken,runId:execution.run.id,
          nodeId:current.nodeId,expectedStatus:"running",status:"skipped",attempt:current.attempt,
          input:current.input,output:checkpoints.get(current.nodeId)?.output||null,error:{code:"WORKFLOW_CANCELLED",message:"The active node was stopped after an authorized workflow cancellation."}});
        checkpoints.set(current.nodeId,{...checkpoints.get(current.nodeId),status:"skipped",attempt:current.attempt,input:current.input});
      }
      const refreshed=await repository.get({runId:execution.run.id,ownerId:job.owner_id});
      if(refreshed?.run?.id===execution.run.id)checkpoints=checkpointMap(refreshed.nodes);
      for(const [pendingNodeId,pendingCheckpoint] of checkpoints){
        if(!["pending","awaiting_approval","blocked"].includes(pendingCheckpoint.status))continue;
        const skipped=await repository.setNodeState({jobId,workerId,leaseToken,runId:execution.run.id,
          nodeId:pendingNodeId,expectedStatus:pendingCheckpoint.status,status:"skipped",attempt:pendingCheckpoint.attempt||0,
          input:pendingCheckpoint.input||null,output:pendingCheckpoint.output||null,error:{code:"WORKFLOW_CANCELLED",message:"Node was not executed because the workflow was cancelled."}});
        if(!skipped)throw fail("Pending workflow node could not be skipped during cancellation.","WORKFLOW_LEASE_LOST");
        checkpoints.set(pendingNodeId,{...pendingCheckpoint,status:"skipped"});
      }
      outputs=new Map();
      for(const [nodeId,row] of checkpoints)if(["completed","skipped"].includes(row.status)&&object(row.output))outputs.set(nodeId,row.output);
      // The API may already have atomically changed pending checkpoints to skipped.
      // The terminal financial RPC remains the authoritative lease fence.
      const changed=await finalizeRun({status:"cancelled",error:{code:"WORKFLOW_CANCELLED",message:"Workflow execution was cancelled by its authorized owner."}});
      if(!changed)throw fail("Workflow cancellation lost its lease fence.","WORKFLOW_LEASE_LOST");
      throw fail("Workflow execution was cancelled.","WORKFLOW_CANCELLED");
    };
    let heartbeatStopped=false,heartbeatInFlight=false,heartbeatPromise=Promise.resolve();
    const heartbeat=scheduleInterval(()=>{
      // Never overlap lease renewals: an older, slower renewal must not race a newer
      // renewal and report a false lease loss or observe cancellation out of order.
      // Ignore timer callbacks already queued when the run cycle shuts down.
      if(heartbeatStopped||heartbeatInFlight)return;
      heartbeatInFlight=true;
      heartbeatPromise=(async()=>{
        try{
          const renewed=await queue.renew(jobId,workerId,leaseSeconds,leaseToken);
          if(renewed!==true){leaseLost=true;abortController.abort(fail("Workflow worker lease was lost.","WORKFLOW_LEASE_LOST"));return;}
          if(await queue.cancellationRequested(jobId,workerId,leaseToken)===true){
            cancellationObserved=true;
            // An already-submitted provider task must be reconciled before cancellation
            // can settle the parent workflow; keep its worker lease alive and resume polling.
            if(!hasPendingProviderSubmission()&&!abortController.signal.aborted)abortController.abort(fail("Workflow execution was cancelled.","WORKFLOW_CANCELLED"));
          }
        }catch(error){heartbeatError=error;leaseLost=true;abortController.abort(fail("Workflow worker could not renew its lease.","WORKFLOW_LEASE_LOST"));}
        finally{heartbeatInFlight=false;}
      })();
    },heartbeatIntervalMs);
    heartbeat.unref?.();
    const requireMutation=async(changed,message)=>{
      if(changed)return;
      if(await queue.cancellationRequested(jobId,workerId,leaseToken)===true){
        cancellationObserved=true;
        if(!hasPendingProviderSubmission())await finalizeCancellation();
      }
      throw fail(message,"WORKFLOW_LEASE_LOST");
    };
    const assertLease=async({ignoreCancellation=false}={})=>{
      if(leaseLost)throw fail("Workflow worker lease was lost.","WORKFLOW_LEASE_LOST");
      if(await queue.assertLease(jobId,workerId,leaseToken)!==true){
        leaseLost=true;abortController.abort(fail("Workflow worker lease was lost.","WORKFLOW_LEASE_LOST"));
        throw fail("Workflow worker lease was lost.","WORKFLOW_LEASE_LOST");
      }
      if(heartbeatError)throw fail("Workflow worker lease renewal failed.","WORKFLOW_LEASE_LOST");
      if(!ignoreCancellation&&await queue.cancellationRequested(jobId,workerId,leaseToken)===true){
        cancellationObserved=true;
        if(!hasPendingProviderSubmission())await finalizeCancellation();
      }
    };
    try{
      await assertLease();
      const started=await repository.setRunState({jobId,workerId,leaseToken,runId:execution.run.id,status:"running"});
      await requireMutation(started,"Workflow run could not enter running state under the current lease.");
      for(const node of ordered){
        await assertLease();
        const checkpoint=checkpoints.get(node.id);
        if(checkpoint.status==="completed"||checkpoint.status==="skipped")continue;
        if(checkpoint.status==="awaiting_approval"){
          const paused=await repository.setRunState({jobId,workerId,leaseToken,runId:execution.run.id,status:"awaiting_approval"});
          await requireMutation(paused,"Approval pause lost its lease fence.");
          return Object.freeze({claimed:true,finished:true,status:"awaiting_approval",runId:execution.run.id,nodeId:node.id});
        }
        const dependencies=incoming.get(node.id).map(edge=>({
          edge,sourceNodeId:edge.sourceNodeId,output:outputs.get(edge.sourceNodeId)||null
        }));
        const nodeInput={dependencies:dependencies.map(item=>({sourceNodeId:item.sourceNodeId,edge:item.edge,output:item.output}))};
        const unselectedBranch=dependencies.some(item=>{
          const source=nodesById.get(item.sourceNodeId),selected=item.output?.selectedBranch;
          return source?.kind==="branch"&&["true","false"].includes(item.edge.sourcePortId)&&
            ["true","false"].includes(selected)&&item.edge.sourcePortId!==selected;
        });
        const skippedUpstream=dependencies.some(item=>checkpoints.get(item.sourceNodeId)?.status==="skipped"&&item.output===null);
        if(unselectedBranch||skippedUpstream){
          const error=unselectedBranch
            ?{code:"WORKFLOW_BRANCH_NOT_SELECTED",message:"Node was skipped because its connected conditional branch was not selected."}
            :{code:"WORKFLOW_UPSTREAM_SKIPPED",message:"Node was skipped because an upstream dependency was skipped."};
          const changed=await repository.setNodeState({jobId,workerId,leaseToken,runId:execution.run.id,nodeId:node.id,
            expectedStatus:checkpoint.status,status:"skipped",attempt:checkpoint.attempt||0,input:nodeInput,output:null,error});
          await requireMutation(changed,"Could not persist skipped workflow checkpoint.");
          checkpoints.set(node.id,{...checkpoint,status:"skipped",attempt:checkpoint.attempt||0,input:nodeInput,output:null,error});
          outputs.delete(node.id);
          continue;
        }
        if(dependencies.some(item=>item.output===null)){
          const error={code:"WORKFLOW_DEPENDENCY_OUTPUT_MISSING",message:"A required upstream workflow node has no durable output."};
          const changed=await repository.setNodeState({jobId,workerId,leaseToken,runId:execution.run.id,nodeId:node.id,
            expectedStatus:checkpoint.status,status:"blocked",attempt:checkpoint.attempt||0,output:checkpoint.output||null,error});
          await requireMutation(changed,"Could not persist blocked workflow checkpoint.");
          const finished=await repository.setRunState({jobId,workerId,leaseToken,runId:execution.run.id,status:"blocked",error});
          await requireMutation(finished,"Could not finalize blocked workflow.");
          return Object.freeze({claimed:true,finished:true,status:"blocked",runId:execution.run.id,nodeId:node.id});
        }
        const attempt=(checkpoint.attempt||0)+1;
        const marked=await repository.setNodeState({jobId,workerId,leaseToken,runId:execution.run.id,nodeId:node.id,
          expectedStatus:checkpoint.status,status:"running",attempt,input:nodeInput,output:checkpoint.output||null});
        await requireMutation(marked,"Workflow node checkpoint could not be claimed under the current lease.");
        activeNode={nodeId:node.id,attempt,input:nodeInput};
        if(node.kind==="approval"){
          const approvalOutput=outputs.get(node.id);
          if(!approvalOutput||approvalOutput.approved!==true){
            const waiting=await repository.setNodeState({jobId,workerId,leaseToken,runId:execution.run.id,nodeId:node.id,
              expectedStatus:"running",status:"awaiting_approval",attempt,input:nodeInput});
            await requireMutation(waiting,"Approval checkpoint could not be persisted.");
            activeNode=null;
            const paused=await repository.setRunState({jobId,workerId,leaseToken,runId:execution.run.id,status:"awaiting_approval"});
            await requireMutation(paused,"Approval pause could not be persisted.");
            return Object.freeze({claimed:true,finished:true,status:"awaiting_approval",runId:execution.run.id,nodeId:node.id});
          }
        }
        try{
          let financialContext=null;
          if(PROVIDER_NODE_KINDS.has(node.kind)){
            if(typeof repository.getFinancialSettlementContext!=="function")throw fail("Provider execution requires the durable financial context repository.","WORKFLOW_VIDEO_FINANCIAL_CONTEXT_REQUIRED");
            financialContext=await repository.getFinancialSettlementContext({jobId,ownerId:job.owner_id,workerId,leaseToken,runId:execution.run.id});
            requireProviderReservationContext(financialContext,{job,run:execution.run,node});
          }
          const persistCheckpoint=async output=>{
            if(!object(output))throw fail("Workflow submission checkpoint must be a JSON object.","WORKFLOW_CHECKPOINT_OUTPUT_INVALID");
            const changed=await repository.setNodeState({jobId,workerId,leaseToken,runId:execution.run.id,nodeId:node.id,
              expectedStatus:"running",status:"running",attempt,input:nodeInput,output});
            await requireMutation(changed,"Workflow provider submission receipt could not be persisted under the current lease.");
            checkpoints.set(node.id,{...checkpoints.get(node.id),status:"running",attempt,input:nodeInput,output});
          };
          const output=await executeNode({
            node,snapshot:execution.run.snapshot,run:execution.run,job,
            dependencies,outputs:Object.freeze(Object.fromEntries(outputs)),
            financialContext,checkpointOutput:checkpoint.output||null,persistCheckpoint,
            idempotencyKey:"workflow:"+execution.run.id+":"+node.id,
            signal:abortController.signal,assertLease
          });
          await assertLease({ignoreCancellation:true});
          if(!object(output))throw fail("Workflow node executor must return a JSON object output.","WORKFLOW_NODE_OUTPUT_INVALID");
          const nodeOutput=sanitizeNodeOutput(output);
          const saved=await repository.setNodeState({jobId,workerId,leaseToken,runId:execution.run.id,nodeId:node.id,
            expectedStatus:"running",status:"completed",attempt,input:nodeInput,output:nodeOutput});
          await requireMutation(saved,"Workflow node output could not be checkpointed under the current lease.");
          outputs.set(node.id,nodeOutput);
          checkpoints.set(node.id,{...checkpoints.get(node.id),status:"completed",attempt,input:nodeInput,output:nodeOutput});
          activeNode=null;
          if(await queue.cancellationRequested(jobId,workerId,leaseToken)===true){
            cancellationObserved=true;
            await finalizeCancellation();
          }
        }catch(error){
          if(error?.code==="WORKFLOW_CANCELLED"){
            return Object.freeze({claimed:true,finished:true,status:"cancelled",runId:execution.run.id});
          }
          if(cancellationObserved||abortController.signal.reason?.code==="WORKFLOW_CANCELLED"){
            if(!hasPendingProviderSubmission())await finalizeCancellation();
          }
          if(error?.code==="WORKFLOW_LEASE_LOST"||leaseLost)throw error;
          const detail={code:String(error?.code||"WORKFLOW_NODE_FAILED").slice(0,100),
            message:String(error?.message||"Workflow node failed.").slice(0,500)};
          if(error?.code==="WORKFLOW_NODE_DEFERRED"){
            const current=checkpoints.get(node.id);
            const saved=await repository.setNodeState({jobId,workerId,leaseToken,runId:execution.run.id,nodeId:node.id,
              expectedStatus:"running",status:"pending",attempt,input:nodeInput,output:current?.output||null,error:detail});
            await requireMutation(saved,"Deferred workflow node checkpoint could not be persisted.");
            checkpoints.set(node.id,{...current,status:"pending",attempt,input:nodeInput,output:current?.output||null,error:detail});
            const queued=await repository.setRunState({jobId,workerId,leaseToken,runId:execution.run.id,status:"queued",error:detail});
            await requireMutation(queued,"Workflow run could not be returned to the queue.");
            const retryAfterSeconds=Number.isSafeInteger(error.retryAfterSeconds)&&error.retryAfterSeconds>=5&&error.retryAfterSeconds<=900?error.retryAfterSeconds:30;
            if(typeof queue.defer!=="function")throw fail("Workflow queue does not support safe deferred polling.","WORKFLOW_DEFER_UNAVAILABLE");
            const deferred=await queue.defer(jobId,workerId,leaseToken,retryAfterSeconds,detail);
            if(deferred!==true)throw fail("Workflow job could not be safely deferred under its current lease.","WORKFLOW_LEASE_LOST");
            activeNode=null;
            return Object.freeze({claimed:true,finished:false,status:"deferred",runId:execution.run.id,nodeId:node.id,retryAfterSeconds});
          }
          const status=error?.blocked===true?"blocked":"failed";
          const saved=await repository.setNodeState({jobId,workerId,leaseToken,runId:execution.run.id,nodeId:node.id,
            expectedStatus:"running",status,attempt,input:nodeInput,output:checkpoints.get(node.id)?.output||null,error:detail});
          await requireMutation(saved,"Workflow node failure could not be checkpointed under the current lease.");
          checkpoints.set(node.id,{...checkpoints.get(node.id),status,error:detail,attempt,input:nodeInput});
          activeNode=null;
          const finalStatus=status==="blocked"?"blocked":"failed";
          if(finalStatus==="failed"){
            for(const [pendingNodeId,pendingCheckpoint] of checkpoints){
              if(pendingCheckpoint.status!=="pending")continue;
              const skipped=await repository.setNodeState({jobId,workerId,leaseToken,runId:execution.run.id,
                nodeId:pendingNodeId,expectedStatus:"pending",status:"skipped",attempt:pendingCheckpoint.attempt||0,
                input:pendingCheckpoint.input||null,error:{code:"WORKFLOW_UPSTREAM_FAILED",message:"Node was not executed because an upstream node failed."}});
              await requireMutation(skipped,"Pending workflow node could not be skipped after upstream failure.");
              checkpoints.set(pendingNodeId,{...pendingCheckpoint,status:"skipped",error:{code:"WORKFLOW_UPSTREAM_FAILED"}});
            }
          }
          const finalized=finalStatus==="failed"
            ?await finalizeRun({status:finalStatus,error:detail})
            :await repository.setRunState({jobId,workerId,leaseToken,runId:execution.run.id,status:finalStatus,error:detail});
          await requireMutation(finalized,"Workflow failure could not be finalized under the current lease.");
          return Object.freeze({claimed:true,finished:true,status:finalStatus,runId:execution.run.id,nodeId:node.id,code:detail.code});
        }
      }
      await assertLease();
      const finished=await finalizeRun({status:"completed",output:Object.fromEntries(outputs)});
      await requireMutation(finished,"Workflow completion could not be committed under the current lease.");
      return Object.freeze({claimed:true,finished:true,status:"completed",runId:execution.run.id});
    }catch(error){
      if(error?.code==="WORKFLOW_CANCELLED")return Object.freeze({claimed:true,finished:true,status:"cancelled",runId:execution.run.id});
      throw error;
    }finally{heartbeatStopped=true;cancelInterval(heartbeat);await heartbeatPromise;}
  }

  return Object.freeze({
    runCycle,
    async recoverExpired(limit=100){
      // Recovery is an operational batch, not an unbounded queue sweep. Keep each
      // invocation small so stale-lease repair cannot monopolize the worker database.
      if(!Number.isSafeInteger(limit)||limit<1||limit>100){
        throw fail("Expired workflow recovery limit must be an integer between 1 and 100.","WORKFLOW_RECOVERY_LIMIT_INVALID");
      }
      const recovered=await queue.recover(limit);
      if(!Number.isSafeInteger(recovered)||recovered<0||recovered>limit){
        throw fail("Expired workflow recovery returned an invalid recovery count.","WORKFLOW_RECOVERY_RESULT_INVALID");
      }
      return recovered;
    }
  });
}
