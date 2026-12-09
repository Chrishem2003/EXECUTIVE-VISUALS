const fail=(status,code,message)=>({status,body:{error:{code,message}}});
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const object=value=>value!==null&&typeof value==="object"&&!Array.isArray(value);
const validRun=run=>object(run)&&UUID.test(String(run.id||""))&&UUID.test(String(run.workflowId||""))&&
  UUID.test(String(run.ownerId||""))&&UUID.test(String(run.projectId||""))&&object(run.snapshot)&&Array.isArray(run.snapshot.nodes);
const validNode=node=>object(node)&&typeof node.nodeId==="string"&&node.nodeId.length>0&&node.nodeId.length<=256&&
  ["pending","running","completed","failed","blocked","awaiting_approval","skipped"].includes(node.status);

function validExecutionNodes(run,nodes){
  if(!Array.isArray(nodes)||!Array.isArray(run?.snapshot?.nodes))return false;
  const snapshotIndex=new Map();
  for(let index=0;index<run.snapshot.nodes.length;index++){
    const item=run.snapshot.nodes[index];
    if(!object(item)||typeof item.id!=="string"||item.id.length===0||item.id.length>256||snapshotIndex.has(item.id))return false;
    snapshotIndex.set(item.id,index);
  }
  const seen=new Set();
  for(const node of nodes){
    if(!validNode(node)||seen.has(node.nodeId))return false;
    const expectedIndex=snapshotIndex.get(node.nodeId);
    if(expectedIndex===undefined||node.nodeIndex!==expectedIndex)return false;
    if(!Number.isSafeInteger(node.attempt)||node.attempt<0)return false;
    seen.add(node.nodeId);
  }
  return true;
}

function mapRun(run){
  const snapshot=run.snapshot||{};
  return {
    id:run.id,
    workflowId:run.workflowId,
    revision:run.revision,
    status:run.status,
    jobId:run.jobId||null,
    snapshotHash:run.snapshotHash,
    target:snapshot.runPlan?.target||{kind:"all"},
    executionOrder:snapshot.runPlan?.executionOrder||[],
    error:run.error||null,
    createdAt:run.createdAt,
    updatedAt:run.updatedAt,
    completedAt:run.completedAt,
    backend:"neon-postgres"
  };
}

function mapNode(node){
  return {
    node_id:node.nodeId,
    node_index:node.nodeIndex,
    status:node.status,
    attempt:node.attempt,
    input:node.input||{},
    output:node.output??null,
    error:node.error??null,
    started_at:node.startedAt,
    completed_at:node.completedAt
  };
}

/**
 * HTTP-facing adapters for the durable Neon workflow execution application.
 * These functions intentionally have no SQLite dependency or fallback.
 */
export async function listNeonWorkflowRuns({durable,workflowId,actorId,projectId}={}){
  if(!durable||typeof durable.list!=="function")return fail(503,"NEON_WORKFLOW_LIST_UNAVAILABLE","Durable workflow history is unavailable. No local fallback was attempted.");
  try{
    const result=await durable.list({workflowId,actorId,projectId});
    if(!result||!Number.isInteger(result.status))return fail(503,"NEON_WORKFLOW_LIST_FAILED","Durable workflow history could not be verified.");
    if(result.status!==200)return result;
    const runs=result.body?.runs;
    if(!Array.isArray(runs)||runs.length>50||runs.some(run=>!validRun(run)||run.workflowId!==workflowId||run.projectId!==projectId)){
      return fail(503,"NEON_WORKFLOW_LIST_INVALID","Durable workflow history returned an incomplete or malformed execution envelope.");
    }
    return {status:200,body:{runs:runs.map(run=>({
      id:run.id,workflow_id:run.workflowId,workflow_revision:run.revision,
      snapshot_hash:run.snapshotHash,status:run.status,job_id:run.jobId||null,
      error:run.error||null,created_at:run.createdAt,updated_at:run.updatedAt,
      completed_at:run.completedAt,backend:"neon-postgres"
    })),backend:"neon-postgres"}};
  }catch{
    return fail(503,"NEON_WORKFLOW_LIST_FAILED","Durable workflow history could not be verified.");
  }
}

export async function getNeonWorkflowRun({durable,runId,actorId}={}){
  if(!durable||typeof durable.get!=="function")return fail(503,"NEON_WORKFLOW_READ_UNAVAILABLE","Durable workflow history is unavailable. No local fallback was attempted.");
  try{
    const result=await durable.get({runId,actorId});
    if(!result||!Number.isInteger(result.status))return fail(503,"NEON_WORKFLOW_READ_FAILED","The durable workflow state could not be verified.");
    if(result.status!==200)return result;
    const execution=result.body;
    if(!object(execution)||!validRun(execution.run)||!validExecutionNodes(execution.run,execution.nodes)){
      return fail(503,"NEON_WORKFLOW_READ_INVALID","Durable workflow read returned an incomplete or malformed execution envelope.");
    }
    return {status:200,body:{
      run:mapRun(execution.run),
      nodes:(Array.isArray(execution.nodes)?execution.nodes:[]).map(mapNode),
      backend:"neon-postgres"
    }};
  }catch{
    return fail(503,"NEON_WORKFLOW_READ_FAILED","The durable workflow state could not be verified.");
  }
}

export async function approveNeonWorkflowRun({durable,runId,actorId,approvalKey}={}){
  if(!durable||typeof durable.get!=="function"||typeof durable.approve!=="function"){
    return fail(503,"NEON_WORKFLOW_APPROVAL_UNAVAILABLE","Durable workflow approval is unavailable. No local fallback was attempted.");
  }
  try{
    const read=await durable.get({runId,actorId});
    if(!read||!Number.isInteger(read.status))return fail(503,"NEON_WORKFLOW_READ_FAILED","The durable workflow state could not be verified. No approval was applied.");
    if(read.status!==200)return read;
    const execution=read.body,run=execution?.run;
    if(!object(execution)||!validRun(run)||!Array.isArray(execution.nodes)||
      execution.nodes.some(node=>!validNode(node)||!Number.isSafeInteger(node.nodeIndex)||node.nodeIndex<0)||
      new Set(execution.nodes.map(node=>node.nodeId)).size!==execution.nodes.length){
      return fail(503,"NEON_WORKFLOW_READ_INVALID","Durable workflow approval read returned an incomplete or malformed execution envelope. No approval was applied.");
    }
    const waitingNodes=execution.nodes.filter(node=>node.status==="awaiting_approval");
    if(waitingNodes.length===0)return fail(409,"APPROVAL_NODE_NOT_FOUND","The durable workflow has no pending approval checkpoint.");
    if(waitingNodes.length!==1)return fail(503,"NEON_WORKFLOW_APPROVAL_AMBIGUOUS","Durable workflow contains multiple pending approval checkpoints. No approval was applied.");
    const waitingNode=waitingNodes[0];
    const nodeIndex=run.snapshot.nodes.findIndex(item=>object(item)&&item.id===waitingNode.nodeId);
    const node=nodeIndex>=0?run.snapshot.nodes[nodeIndex]:null;
    if(!node){
      return fail(503,"NEON_WORKFLOW_APPROVAL_NODE_INVALID","Pending approval checkpoint does not exist in the immutable workflow snapshot. No approval was applied.");
    }
    if(waitingNode.nodeIndex!==nodeIndex){
      return fail(503,"NEON_WORKFLOW_READ_INVALID","Durable workflow approval checkpoint index does not match the immutable workflow snapshot. No approval was applied.");
    }
    if(node.kind==="video.generate"){
      return fail(503,"NEON_VIDEO_WORKFLOW_RESUME_NOT_READY","Durable video quote approval is not yet connected to the Neon workflow resume transaction. No legacy SQLite resume was attempted.");
    }
    if(node.kind!=="approval")return fail(409,"APPROVAL_NODE_KIND_INVALID","Only an explicit approval node can be resumed through this endpoint.");
    return await durable.approve({
      runId,actorId,ownerId:run.ownerId,projectId:run.projectId,
      nodeId:waitingNode.nodeId,approvalKey
    });
  }catch{
    return fail(503,"NEON_WORKFLOW_APPROVAL_FAILED","Approval resume could not be confirmed. Retry using the same approval key.");
  }
}

export async function cancelNeonWorkflowRun({durable,runId,actorId,cancellationKey}={}){
  if(!durable||typeof durable.get!=="function"||typeof durable.cancel!=="function"){
    return fail(503,"NEON_WORKFLOW_CANCELLATION_UNAVAILABLE","Durable workflow cancellation is unavailable. No local fallback was attempted.");
  }
  try{
    const read=await durable.get({runId,actorId});
    if(!read||!Number.isInteger(read.status))return fail(503,"NEON_WORKFLOW_READ_FAILED","The durable workflow state could not be verified. No cancellation was applied.");
    if(read.status!==200)return read;
    const run=read.body?.run;
    if(!validRun(run)||!validExecutionNodes(run,read.body?.nodes)){
      return fail(503,"NEON_WORKFLOW_READ_INVALID","Durable workflow cancellation read returned an incomplete or malformed execution envelope. No cancellation was applied.");
    }
    return await durable.cancel({runId,actorId,ownerId:run.ownerId,projectId:run.projectId,cancellationKey});
  }catch{
    return fail(503,"NEON_WORKFLOW_CANCELLATION_FAILED","Workflow cancellation could not be confirmed. Retry using the same idempotency key.");
  }
}
