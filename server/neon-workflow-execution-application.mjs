import { createHash } from "node:crypto";
import {getNeonWorkflowExpectedNodeIds,validateNeonWorkflowExecutionNodes} from "./neon-workflow-execution-contract.mjs";

const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const HASH=/^[a-f0-9]{64}$/i;
const object=value=>value!==null&&typeof value==="object"&&!Array.isArray(value);
const fail=(message,code)=>Object.assign(new Error(message),{code});
const stableJson=value=>Array.isArray(value)?"["+value.map(stableJson).join(",")+"]":value&&typeof value==="object"?"{"+Object.keys(value).sort().map(key=>JSON.stringify(key)+":"+stableJson(value[key])).join(",")+"}":JSON.stringify(value);
const digest=value=>createHash("sha256").update(stableJson(value)).digest("hex");

function validateSnapshot({snapshot,snapshotHash,nodes}={}){
  if(!object(snapshot)||!Array.isArray(snapshot.nodes)||!Array.isArray(snapshot.edges)){
    throw fail("Workflow execution snapshot must contain a graph with nodes and edges.","WORKFLOW_SNAPSHOT_INVALID");
  }
  if(!HASH.test(String(snapshotHash||""))||digest(snapshot)!==snapshotHash.toLowerCase()){
    throw fail("Workflow execution snapshot hash does not match its immutable JSON.","WORKFLOW_SNAPSHOT_HASH_MISMATCH");
  }
  if(!Array.isArray(nodes)||nodes.length<1||nodes.length>500){
    throw fail("Workflow execution requires 1–500 initial node checkpoints.","WORKFLOW_NODES_INVALID");
  }
  const expectedIds=getNeonWorkflowExpectedNodeIds(snapshot);
  if(!expectedIds){
    throw fail("Workflow snapshot node identities or included execution plan are invalid.","WORKFLOW_NODES_INVALID");
  }
  const executionOrder=snapshot.runPlan?.executionOrder;
  if(executionOrder!==undefined&&(!Array.isArray(executionOrder)||executionOrder.length>500||
    new Set(executionOrder).size!==executionOrder.length||
    executionOrder.some(id=>typeof id!=="string"||!expectedIds.includes(id)))){
    throw fail("Workflow execution order must contain unique node identities from the included immutable snapshot.","WORKFLOW_NODES_INVALID");
  }
  const graphIds=new Set(expectedIds);
  const nodeIds=new Set();
  for(const node of nodes){
    if(!object(node)||typeof node.nodeId!=="string"||!graphIds.has(node.nodeId)||nodeIds.has(node.nodeId)){
      throw fail("Initial workflow checkpoints must map uniquely to nodes in the immutable snapshot.","WORKFLOW_NODES_INVALID");
    }
    nodeIds.add(node.nodeId);
  }
  if(nodeIds.size!==graphIds.size){
    throw fail("Every node in the immutable workflow snapshot requires an initial checkpoint.","WORKFLOW_NODES_INVALID");
  }
}

export function createNeonWorkflowExecutionApplication({
  repository,quoteWorkflow=null,authorizeProjectWrite,authorizeProjectRead=authorizeProjectWrite,
  authorizeProjectApproval=authorizeProjectWrite,audit=async()=>{},isDispatchReady=()=>false,clock=()=>new Date()
}={}){
  for(const [name,fn] of [["repository",repository],["authorizeProjectWrite",authorizeProjectWrite],
    ["authorizeProjectRead",authorizeProjectRead],["authorizeProjectApproval",authorizeProjectApproval]]){
    if(!fn)throw new Error("Neon workflow application requires "+name+".");
  }
  if(typeof repository.create!=="function"||typeof repository.get!=="function"||
     typeof repository.resumeAfterApproval!=="function"||typeof repository.list!=="function"||typeof repository.cancel!=="function")throw new Error("Neon workflow repository is incomplete.");
  if(quoteWorkflow!==null&&typeof quoteWorkflow!=="function")throw new Error("Workflow quote service must be a function.");

  async function allowed(fn,args){
    try{return await fn(args)===true;}catch{return false;}
  }
  async function dispatchReady(){
    try{return await isDispatchReady()===true;}catch{return false;}
  }
  async function recordAudit(...args){
    // The durable PostgreSQL transaction is authoritative. A secondary audit
    // sink must never turn a committed workflow mutation into an API failure.
    try{await audit(...args);}catch{}
  }
  async function create(input={}){
    const {runId,workflowId,actorId,projectId,revision,snapshotHash,snapshot,nodes,maxAttempts=3}=input;
    if(!UUID.test(String(runId||""))||!UUID.test(String(workflowId||""))||!UUID.test(String(actorId||""))){
      return {status:400,body:{error:{code:"WORKFLOW_ID_INVALID",message:"Valid workflow, run and account identifiers are required."}}};
    }
    if(!UUID.test(String(projectId||"")))return {status:422,body:{error:{code:"WORKFLOW_PROJECT_REQUIRED",message:"Durable workflow execution requires a canonical project identity."}}};
    if(!await allowed(authorizeProjectWrite,{actorId,projectId}))return {status:404,body:{error:{code:"PROJECT_NOT_FOUND",message:"Project not found or editor access required."}}};
    if(!await dispatchReady()){
      return {status:503,body:{error:{code:"NEON_WORKFLOW_DISPATCH_NOT_READY",message:"Durable workflow execution is stored in Neon, but the application executor and worker integration have not passed staging acceptance. No job was queued."}}};
    }
    if(typeof quoteWorkflow!=="function"){
      return {status:503,body:{error:{code:"WORKFLOW_FINANCIAL_QUOTING_NOT_READY",message:"Workflow creation is disabled until the server-side financial quote and provider budget approval service is configured. No job was queued."}}};
    }
    try{validateSnapshot({snapshot,snapshotHash,nodes});}
    catch(error){return {status:422,body:{error:{code:error.code||"WORKFLOW_SNAPSHOT_INVALID",message:error.message}}};}
    if(!Number.isSafeInteger(revision)||revision<1)return {status:422,body:{error:{code:"WORKFLOW_REVISION_INVALID",message:"Workflow revision must be a positive integer."}}};
    if(!Number.isInteger(maxAttempts)||maxAttempts<1||maxAttempts>10){
      return {status:422,body:{error:{code:"WORKFLOW_MAX_ATTEMPTS_INVALID",message:"Maximum workflow attempts must be an integer between 1 and 10."}}};
    }
    try{
      const financial=await quoteWorkflow({runId,workflowId,ownerId:actorId,projectId,revision,snapshotHash,snapshot,nodes});
      if(!financial||!financial.quote||!Array.isArray(financial.providerReservations)){
        return {status:503,body:{error:{code:"WORKFLOW_FINANCIAL_QUOTE_INVALID",message:"The server could not produce a complete immutable workflow quote and provider budget reservations. No job was queued."}}};
      }
      const receipt=await repository.create({runId,workflowId,ownerId:actorId,projectId,revision,snapshotHash,snapshot,nodes,
        quote:financial.quote,providerReservations:financial.providerReservations,maxAttempts});
      if(!receipt.replayed)await recordAudit(actorId,"workflow.neon_execution_created","workflow_run",runId,
        {workflowId,revision,snapshotHash,jobId:receipt.jobId,replayed:false,
          quoteHash:receipt.quoteHash,providerReservationCount:receipt.providerReservationCount,
          creditReservationId:receipt.creditReservationId},projectId);
      return {status:receipt.replayed?200:202,body:{runId,jobId:receipt.jobId,status:receipt.status,
        snapshotHash,quoteHash:receipt.quoteHash,providerReservationCount:receipt.providerReservationCount,
        availableCredits:receipt.availableCredits,idempotentReplay:receipt.replayed,backend:"neon-postgres"}};
    }catch(error){
      return {status:503,body:{error:{code:"NEON_WORKFLOW_CREATE_FAILED",message:"Durable workflow creation and financial admission could not be confirmed. Retry with the same run ID."}}};
    }
  }

  async function list({workflowId,actorId,projectId}={}){
    if(!UUID.test(String(workflowId||""))||!UUID.test(String(actorId||""))||
       (projectId!==undefined&&projectId!==null&&!UUID.test(String(projectId)))){
      return {status:400,body:{error:{code:"WORKFLOW_ID_INVALID",message:"Valid workflow and account identifiers are required."}}};
    }
    if(!UUID.test(String(projectId||"")))return {status:422,body:{error:{code:"WORKFLOW_PROJECT_REQUIRED",message:"Project-scoped workflow history requires a valid project identity."}}};
    if(!await allowed(authorizeProjectRead,{actorId,projectId}))return {status:404,body:{error:{code:"WORKFLOW_NOT_FOUND",message:"Workflow not found."}}};
    try{
      if(typeof repository.listForProject!=="function")return {status:503,body:{error:{code:"NEON_PROJECT_HISTORY_NOT_READY",message:"Project-scoped durable workflow history is not available. No owner-only fallback was attempted."}}};
      const runs=await repository.listForProject({workflowId,projectId});
      if(runs.some(run=>run.projectId!==projectId||run.workflowId!==workflowId))return {status:404,body:{error:{code:"WORKFLOW_NOT_FOUND",message:"Workflow not found."}}};
      return {status:200,body:{runs,backend:"neon-postgres"}};
    }catch{
      return {status:503,body:{error:{code:"NEON_WORKFLOW_LIST_FAILED",message:"Durable workflow history could not be verified."}}};
    }
  }

  async function get({runId,actorId,projectId}={}){
    if(!UUID.test(String(runId||""))||!UUID.test(String(actorId||""))||(projectId!==undefined&&projectId!==null&&!UUID.test(String(projectId)))){
      return {status:400,body:{error:{code:"WORKFLOW_ID_INVALID",message:"Valid run and account identifiers are required."}}};
    }
    try{
      if(typeof repository.getScope!=="function"||typeof repository.getForProject!=="function")return {status:503,body:{error:{code:"NEON_PROJECT_READ_NOT_READY",message:"Project-scoped durable workflow reads are not available. No owner-only fallback was attempted."}}};
      const scope=await repository.getScope({runId});
      if(!scope||!UUID.test(String(scope.projectId||""))||(projectId&&scope.projectId!==projectId))return {status:404,body:{error:{code:"WORKFLOW_RUN_NOT_FOUND",message:"Workflow run not found."}}};
      if(!await allowed(authorizeProjectRead,{actorId,projectId:scope.projectId}))return {status:404,body:{error:{code:"WORKFLOW_RUN_NOT_FOUND",message:"Workflow run not found."}}};
      const execution=await repository.getForProject({runId,projectId:scope.projectId});
      if(!execution||execution.run.ownerId!==scope.ownerId||execution.run.projectId!==scope.projectId)return {status:404,body:{error:{code:"WORKFLOW_RUN_NOT_FOUND",message:"Workflow run not found."}}};
      return {status:200,body:{...execution,backend:"neon-postgres"}};
    }catch{
      return {status:503,body:{error:{code:"NEON_WORKFLOW_READ_FAILED",message:"The durable workflow state could not be verified."}}};
    }
  }

  async function approve({runId,actorId,ownerId,projectId,nodeId,approvalKey}={}){
    if(!UUID.test(String(runId||""))||!UUID.test(String(actorId||""))||
       !UUID.test(String(ownerId||""))||!UUID.test(String(projectId||""))||
       typeof nodeId!=="string"||!nodeId.trim()||nodeId.length>256||
       typeof approvalKey!=="string"||approvalKey.length<8||approvalKey.length>180){
      return {status:400,body:{error:{code:"WORKFLOW_APPROVAL_INPUT_INVALID",message:"Valid workflow, approver, owner, project, node and idempotency identifiers are required."}}};
    }
    if(!await allowed(authorizeProjectApproval,{actorId,projectId}))return {status:404,body:{error:{code:"WORKFLOW_RUN_NOT_FOUND",message:"Workflow run not found."}}};
    if(!await dispatchReady())return {status:503,body:{error:{code:"NEON_WORKFLOW_DISPATCH_NOT_READY",message:"Approval resume remains disabled until the durable executor and worker integration pass staging acceptance."}}};
    try{
      const execution=await repository.get({runId,ownerId});
      if(!execution||execution.run?.id!==runId||execution.run?.ownerId!==ownerId||execution.run?.projectId!==projectId){
        return {status:404,body:{error:{code:"WORKFLOW_RUN_NOT_FOUND",message:"Workflow run not found."}}};
      }
      if(execution.run.status!=="awaiting_approval"){
        return {status:409,body:{error:{code:"APPROVAL_NOT_PENDING",message:"This workflow is not waiting for approval."}}};
      }
      if(!validateNeonWorkflowExecutionNodes(execution.run,execution.nodes)){
        return {status:503,body:{error:{code:"NEON_WORKFLOW_APPROVAL_READ_INVALID",message:"Durable approval checkpoints do not match the immutable workflow snapshot. No approval was applied."}}};
      }
      const waitingNodes=execution.nodes.filter(node=>node.status==="awaiting_approval");
      if(waitingNodes.length===0)return {status:409,body:{error:{code:"APPROVAL_NOT_PENDING",message:"This workflow has no pending approval checkpoint."}}};
      if(waitingNodes.length!==1)return {status:503,body:{error:{code:"NEON_WORKFLOW_APPROVAL_AMBIGUOUS",message:"Multiple approval checkpoints are pending. No approval was applied."}}};
      const waiting=waitingNodes[0];
      if(waiting.nodeId!==nodeId)return {status:409,body:{error:{code:"APPROVAL_NOT_PENDING",message:"The requested workflow node is not the pending approval checkpoint."}}};
      const expectedNodeIds=getNeonWorkflowExpectedNodeIds(execution.run.snapshot);
      const nodeIndex=expectedNodeIds?.indexOf(nodeId)??-1;
      const node=nodeIndex>=0?execution.run.snapshot.nodes.find(item=>object(item)&&item.id===nodeId):null;
      if(!node||waiting.nodeIndex!==nodeIndex){
        return {status:503,body:{error:{code:"NEON_WORKFLOW_APPROVAL_NODE_INVALID",message:"Pending approval checkpoint does not match the immutable workflow snapshot. No approval was applied."}}};
      }
      if(node.kind==="video.generate"){
        return {status:503,body:{error:{code:"NEON_VIDEO_WORKFLOW_RESUME_NOT_READY",message:"Paid video quote approval is not yet connected to the durable workflow resume transaction. No approval was applied."}}};
      }
      if(node.kind!=="approval"){
        return {status:409,body:{error:{code:"APPROVAL_NODE_KIND_INVALID",message:"Only an explicit approval node can be resumed through this endpoint."}}};
      }
      const approvalOutput={approved:true,approvedBy:actorId,approvedAt:clock().toISOString()};
      const receipt=await repository.resumeAfterApproval({runId,ownerId,nodeId,approverId:actorId,
        approvalKey,approvalOutput});
      if(!receipt)return {status:409,body:{error:{code:"APPROVAL_STATE_CHANGED",message:"The approval state changed. Refresh the workflow before retrying."}}};
      if(!receipt.replayed)await recordAudit(actorId,"workflow.neon_approval_resumed","workflow_run",runId,
        {nodeId,jobId:receipt.jobId,replayed:false},projectId);
      return {status:receipt.replayed?200:202,body:{runId,jobId:receipt.jobId,status:receipt.status,
        idempotentReplay:receipt.replayed,backend:"neon-postgres"}};
    }catch{
      return {status:503,body:{error:{code:"NEON_WORKFLOW_APPROVAL_FAILED",message:"Approval resume could not be confirmed. Retry using the same approval key."}}};
    }
  }
  async function cancel({runId,actorId,cancellationKey}={}){
    if(!UUID.test(String(runId||""))||!UUID.test(String(actorId||""))||
       typeof cancellationKey!=="string"||cancellationKey.length<8||cancellationKey.length>180||
       !/^[A-Za-z0-9._:-]+$/.test(cancellationKey)){
      return {status:400,body:{error:{code:"WORKFLOW_CANCELLATION_INPUT_INVALID",message:"A valid workflow run, authenticated actor and idempotency key are required."}}};
    }
    try{
      if(typeof repository.getScope!=="function")return {status:503,body:{error:{code:"NEON_PROJECT_READ_NOT_READY",message:"Project-scoped durable workflow reads are not available. Cancellation was not attempted."}}};
      const scope=await repository.getScope({runId});
      if(!scope||!UUID.test(String(scope.projectId||""))){
        return {status:404,body:{error:{code:"WORKFLOW_RUN_NOT_FOUND",message:"Workflow run not found."}}};
      }
      const projectId=scope.projectId;
      // Cancellation is a reviewer decision, not a workflow-definition write.
      // Use the same owner/editor/reviewer capability as approval so reviewers
      // can stop a run without receiving permission to edit the workflow itself.
      if(!await allowed(authorizeProjectApproval,{actorId,projectId})){
        return {status:404,body:{error:{code:"WORKFLOW_RUN_NOT_FOUND",message:"Workflow run not found."}}};
      }
      const receipt=await repository.cancel({runId,ownerId:scope.ownerId,projectId,actorId,cancellationKey});
      if(!receipt||receipt.reason==="not_found"){
        return {status:404,body:{error:{code:"WORKFLOW_RUN_NOT_FOUND",message:"Workflow run not found."}}};
      }
      if(receipt.reason==="terminal_run"||receipt.reason==="state_conflict"){
        return {status:409,body:{error:{code:"WORKFLOW_CANCELLATION_NOT_AVAILABLE",message:"This workflow is already terminal or its durable job state requires reconciliation."}}};
      }
      if(receipt.cancellationRequested===true){
        if(!receipt.replayed){
          // The Neon job event is the durable audit record; a secondary audit sink
          // must not turn an already-committed cancellation into an ambiguous 503.
          try{await audit(actorId,"workflow.neon_cancellation_requested","workflow_run",runId,
            {jobId:receipt.jobId,replayed:false},projectId);}catch{}
        }
        return {status:202,body:{runId,jobId:receipt.jobId,status:"cancellation_requested",
          idempotentReplay:receipt.replayed,backend:"neon-postgres"}};
      }
      if(receipt.status==="cancelled"){
        if(!receipt.replayed&&receipt.reason!=="already_cancelled"){
          try{await audit(actorId,"workflow.neon_cancelled","workflow_run",runId,
            {jobId:receipt.jobId,replayed:false,reason:receipt.reason},projectId);}catch{}
        }
        return {status:200,body:{runId,jobId:receipt.jobId,status:"cancelled",
          idempotentReplay:receipt.replayed,backend:"neon-postgres"}};
      }
      return {status:409,body:{error:{code:"WORKFLOW_CANCELLATION_STATE_CONFLICT",message:"The workflow cancellation state could not be confirmed."}}};
    }catch{
      return {status:503,body:{error:{code:"NEON_WORKFLOW_CANCELLATION_FAILED",message:"Workflow cancellation could not be confirmed. Retry using the same idempotency key."}}};
    }
  }
  return Object.freeze({create,list,get,approve,cancel});
}
