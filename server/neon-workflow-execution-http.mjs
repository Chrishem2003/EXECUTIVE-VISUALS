const fail=(status,code,message)=>({status,body:{error:{code,message}}});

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
    const runs=Array.isArray(result.body?.runs)?result.body.runs:[];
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
    const execution=result.body||{};
    if(!execution.run)return fail(404,"WORKFLOW_RUN_NOT_FOUND","Workflow run not found.");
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
    const execution=read.body||{},run=execution.run;
    if(!run)return fail(404,"WORKFLOW_RUN_NOT_FOUND","Workflow run not found.");
    const waitingNode=(Array.isArray(execution.nodes)?execution.nodes:[]).find(node=>node.status==="awaiting_approval");
    if(!waitingNode)return fail(409,"APPROVAL_NODE_NOT_FOUND","The durable workflow has no pending approval checkpoint.");
    const graph=run.snapshot||{};
    const node=graph.nodes?.find(item=>item.id===waitingNode.nodeId);
    if(node?.kind==="video.generate"){
      return fail(503,"NEON_VIDEO_WORKFLOW_RESUME_NOT_READY","Durable video quote approval is not yet connected to the Neon workflow resume transaction. No legacy SQLite resume was attempted.");
    }
    return await durable.approve({
      runId,actorId,ownerId:run.ownerId,projectId:run.projectId,
      nodeId:waitingNode.nodeId,approvalKey
    });
  }catch{
    return fail(503,"NEON_WORKFLOW_APPROVAL_FAILED","Approval resume could not be confirmed. Retry using the same approval key.");
  }
}
export async function cancelNeonWorkflowRun({durable,runId,actorId,cancelKey,reasonCode=null}={}){
  if(!durable||typeof durable.get!=="function"||typeof durable.cancel!=="function"){
    return fail(503,"NEON_WORKFLOW_CANCELLATION_UNAVAILABLE","Durable workflow cancellation is unavailable. No local fallback was attempted.");
  }
  try{
    const read=await durable.get({runId,actorId});
    if(!read||!Number.isInteger(read.status))return fail(503,"NEON_WORKFLOW_READ_FAILED","The durable workflow state could not be verified. No cancellation was applied.");
    if(read.status!==200)return read;
    const run=read.body?.run;
    if(!run||!run.ownerId||!run.projectId)return fail(404,"WORKFLOW_RUN_NOT_FOUND","Workflow run not found.");
    return await durable.cancel({runId,actorId,ownerId:run.ownerId,projectId:run.projectId,cancelKey,reasonCode});
  }catch{
    return fail(503,"NEON_WORKFLOW_CANCELLATION_FAILED","Workflow cancellation could not be confirmed. Retry with the same cancellation key.");
  }
}
