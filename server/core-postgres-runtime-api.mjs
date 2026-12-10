import { randomUUID } from "node:crypto";
import { CorePostgresPermissionError, WorkspaceRevisionConflictError } from "./core-postgres-project-repository.mjs";
import { CorePostgresRuntimeTransitionError } from "./core-postgres-runtime-repository.mjs";
import { validateWorkflowGraph } from "./workflow-validation.mjs";

const response=(status,body)=>({status,body});
const error=(status,code,message,details={})=>response(status,{error:{code,message,...details}});
export function createCorePostgresRuntimeApi({repository,idFactory=randomUUID,workflowExecutionEnabled=false}={}){
 return Object.freeze({async handle({method,path,user,readJson}){
  const workflowCollection=path.match(/^\/api\/core-postgres\/projects\/([^/]+)\/workflows$/);
  const workflowDetail=path.match(/^\/api\/core-postgres\/workflows\/([^/]+)$/);
  const workflowRuns=path.match(/^\/api\/core-postgres\/workflows\/([^/]+)\/runs$/);
  const runDetail=path.match(/^\/api\/core-postgres\/workflow-runs\/([^/]+)$/);
  if(!workflowCollection&&!workflowDetail&&!workflowRuns&&!runDetail)return null;
  if(!repository)return error(503,"CORE_POSTGRES_RUNTIME_DISABLED","PostgreSQL runtime persistence is not enabled on this deployment.");
  if(!user?.id||typeof user.id!=="string")return error(401,"AUTH_REQUIRED","Sign in to access this workspace.");
  try{
   await repository.ensureActorIdentity(user.id,{email:user.email||user.id+"@supabase.invalid",authSource:"supabase"});
   if(workflowCollection){
    let projectId;try{projectId=decodeURIComponent(workflowCollection[1]);}catch{return error(400,"PROJECT_ID_INVALID","Project identifier is invalid.");}
    if(method==="GET"){
     const project=await repository.getProject(user.id,projectId);
     if(!project)return error(404,"PROJECT_NOT_FOUND","Project not found.");
     return response(200,{workflows:await repository.listWorkflows(user.id,projectId),backend:"postgres",cutover:"feature_gated"});
    }
    if(method==="POST"){
     const project=await repository.getProject(user.id,projectId);
     if(!project)return error(404,"PROJECT_NOT_FOUND","Project not found.");
     const body=await readJson();
     if(!body||typeof body!=="object"||Array.isArray(body))return error(400,"WORKFLOW_INPUT_INVALID","A workflow object is required.");
     const name=typeof body.name==="string"?body.name.trim().slice(0,180):"";
     if(!name||!body.graph||typeof body.graph!=="object"||Array.isArray(body.graph))return error(400,"WORKFLOW_INPUT_INVALID","Workflow name and graph object are required.");
     const validation=validateWorkflowGraph(body.graph);
     if(!validation.valid)return error(400,"WORKFLOW_GRAPH_INVALID","Workflow graph failed structural validation.",{issues:validation.issues});
     const workflow=await repository.createWorkflow(user.id,{id:idFactory(),projectId,name,graph:body.graph});
     return response(201,{workflow,backend:"postgres",cutover:"feature_gated"});
    }
    return error(405,"METHOD_NOT_ALLOWED","Use GET or POST for project workflows.");
   }
   if(workflowDetail){
    let workflowId;try{workflowId=decodeURIComponent(workflowDetail[1]);}catch{return error(400,"WORKFLOW_ID_INVALID","Workflow identifier is invalid.");}
    if(method==="GET"){
     const workflow=await repository.getWorkflow(user.id,workflowId);
     return workflow?response(200,{workflow,backend:"postgres",cutover:"feature_gated"}):error(404,"WORKFLOW_NOT_FOUND","Workflow not found.");
    }
    if(method==="PUT"){
     const body=await readJson();
     if(!body||typeof body!=="object"||Array.isArray(body))return error(400,"WORKFLOW_INPUT_INVALID","A workflow update object is required.");
     const name=typeof body.name==="string"?body.name.trim().slice(0,180):"";
     if(!name||!body.graph||typeof body.graph!=="object"||Array.isArray(body.graph))return error(400,"WORKFLOW_INPUT_INVALID","Workflow name and graph object are required.");
     if(!Number.isSafeInteger(body.expectedRevision)||body.expectedRevision<1)return error(400,"WORKFLOW_REVISION_REQUIRED","A positive expectedRevision from the latest workflow read is required.");
     const validation=validateWorkflowGraph(body.graph);
     if(!validation.valid)return error(400,"WORKFLOW_GRAPH_INVALID","Workflow graph failed structural validation.",{issues:validation.issues});
     const workflow=await repository.updateWorkflow(user.id,workflowId,{name,graph:body.graph,expectedRevision:body.expectedRevision});
     return workflow?response(200,{workflow,backend:"postgres",cutover:"feature_gated"}):error(404,"WORKFLOW_NOT_FOUND","Workflow not found.");
    }
    return error(405,"METHOD_NOT_ALLOWED","Use GET or PUT for a workflow.");
   }
   if(workflowRuns){
    if(method!=="POST")return error(405,"METHOD_NOT_ALLOWED","Use POST to queue a workflow run.");
    if(workflowExecutionEnabled!==true)return error(503,"CORE_POSTGRES_WORKER_NOT_READY","Durable workflow admission is disabled until the PostgreSQL executor, worker and financial lifecycle pass staging acceptance.");
    let workflowId;try{workflowId=decodeURIComponent(workflowRuns[1]);}catch{return error(400,"WORKFLOW_ID_INVALID","Workflow identifier is invalid.");}
    const workflow=await repository.getWorkflow(user.id,workflowId);
    if(!workflow)return error(404,"WORKFLOW_NOT_FOUND","Workflow not found.");
    const body=await readJson();
    if(!body||typeof body!=="object"||Array.isArray(body))return error(400,"WORKFLOW_RUN_INPUT_INVALID","A workflow run request is required.");
    if(typeof body.idempotencyKey!=="string"||!body.idempotencyKey.trim()||body.idempotencyKey.length>256)return error(400,"IDEMPOTENCY_KEY_REQUIRED","A bounded idempotency key is required.");
    const result=await repository.enqueueWorkflowRun(user.id,{workflowId,runId:idFactory(),jobId:idFactory(),idempotencyKey:body.idempotencyKey});
    return response(result.replayed?200:202,{...result,backend:"postgres",execution:"queued_worker_cutover_pending"});
   }
   if(runDetail){
    if(method!=="GET")return error(405,"METHOD_NOT_ALLOWED","Use GET to inspect a workflow run.");
    let runId;try{runId=decodeURIComponent(runDetail[1]);}catch{return error(400,"WORKFLOW_RUN_ID_INVALID","Workflow run identifier is invalid.");}
    const run=await repository.getWorkflowRun(user.id,runId);
    if(!run)return error(404,"WORKFLOW_RUN_NOT_FOUND","Workflow run not found.");
    return response(200,{run,backend:"postgres",execution:"queued_worker_cutover_pending"});
   }
   return null;
  }catch(e){
   if(e instanceof WorkspaceRevisionConflictError)return error(409,e.code,e.message,{expectedRevision:e.expectedRevision,currentRevision:e.currentRevision});
   if(e instanceof CorePostgresPermissionError||e?.code==="42501")return error(403,"PROJECT_PERMISSION_DENIED","Your project role does not permit this operation.");
   if(e instanceof CorePostgresRuntimeTransitionError)return error(409,e.code,e.message);
   if(e instanceof TypeError||e?.code==="22P02")return error(400,"CORE_POSTGRES_INPUT_INVALID",e.message||"Request input is invalid.");
   if(e?.code==="23505")return error(409,"CORE_POSTGRES_CONFLICT","The requested workflow conflicts with an existing record.");
   return error(503,"CORE_POSTGRES_UNAVAILABLE","The PostgreSQL runtime persistence service is temporarily unavailable.");
  }
 }});
}
