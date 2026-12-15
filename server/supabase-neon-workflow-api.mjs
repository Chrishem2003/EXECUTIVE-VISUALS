import { createHash, randomUUID } from "node:crypto";
import { validateWorkflowGraph, planWorkflowTarget } from "./workflow-validation.mjs";
import { SupabaseWorkflowAccessError, SupabaseWorkflowRevisionConflictError } from "./supabase-workflow-repository.mjs";
import { normalizeWorkflowCapabilities } from "../src/core/workflow-capability-contract.mjs";

const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const object=value=>value!==null&&typeof value==="object"&&!Array.isArray(value);
const response=(status,body)=>({status,body});
const error=(status,code,message,details={})=>response(status,{error:{code,message,...details}});
const stableJson=value=>Array.isArray(value)?"["+value.map(stableJson).join(",")+"]":object(value)?"{"+Object.keys(value).sort().map(key=>JSON.stringify(key)+":"+stableJson(value[key])).join(",")+"}":JSON.stringify(value);
const digest=value=>createHash("sha256").update(stableJson(value)).digest("hex");
function deterministicRunId(actorId,workflowId,key){
 const hex=createHash("sha1").update(actorId+"\0"+workflowId+"\0"+key).digest("hex").slice(0,32).split("");
 hex[12]="5";hex[16]=(parseInt(hex[16],16)&3|8).toString(16);
 const value=hex.join("");
 return value.slice(0,8)+"-"+value.slice(8,12)+"-"+value.slice(12,16)+"-"+value.slice(16,20)+"-"+value.slice(20);
}
function decode(value,label){try{return decodeURIComponent(value);}catch{return null;}}
const id=(value)=>UUID.test(String(value||""));

export function createSupabaseNeonWorkflowApi({
 workflowRepository,projectAccess,assetRepository=null,executionApplication=null,idFactory=randomUUID,
 validateGraph=validateWorkflowGraph,planTarget=planWorkflowTarget,getExecutionCapabilities=null,clock=()=>new Date()
}={}){
 if(typeof workflowRepository?.get!=="function"||typeof workflowRepository?.list!=="function"||
    typeof workflowRepository?.create!=="function"||typeof workflowRepository?.update!=="function"||
    typeof projectAccess?.authorize!=="function")throw new Error("Supabase/Neon workflow API requires canonical workflow and project authorization repositories.");
 if(typeof idFactory!=="function"||typeof validateGraph!=="function"||typeof planTarget!=="function"||
    (getExecutionCapabilities!==null&&typeof getExecutionCapabilities!=="function"))throw new TypeError("Workflow API dependencies are invalid.");

 async function handle({method,path,user,readJson=async()=>({}),searchParams=null,headers={},accessToken=null}={}){
  const collection=path==="/api/workflows";
  const capabilitiesRoute=path==="/api/workflows/capabilities";
  const runDetail=path.match(/^\/api\/workflow-runs\/([^/]+)(?:\/(approve|cancel))?$/);
  const runStart=path.match(/^\/api\/workflows\/([^/]+)\/run$/);
  const runList=path.match(/^\/api\/workflows\/([^/]+)\/runs$/);
  const workflowDetail=path.match(/^\/api\/workflows\/([^/]+)$/);
  if(!collection&&!capabilitiesRoute&&!runDetail&&!runStart&&!runList&&!workflowDetail)return null;
  if(!id(user?.id))return error(401,"AUTH_REQUIRED","Sign in to access workflows.");
  if(typeof accessToken!=="string"||!accessToken.trim())return error(401,"SUPABASE_SESSION_REQUIRED","A verified Supabase user session is required for workflow access.");
  const actorId=user.id;
  try{
   if(capabilitiesRoute){
    if(method!=="GET")return error(405,"METHOD_NOT_ALLOWED","Use GET to inspect durable workflow capabilities.");
    if(!getExecutionCapabilities)return error(503,"WORKFLOW_CAPABILITY_CHECK_UNAVAILABLE","The durable workflow executor capability manifest is not configured.");
    let capabilities=null;
    try{capabilities=await getExecutionCapabilities({actorId});}catch{
     return error(503,"WORKFLOW_CAPABILITY_CHECK_UNAVAILABLE","The durable workflow executor capability manifest could not be verified.");
    }
    const nodes=normalizeWorkflowCapabilities({capabilities});
    if(!nodes)return error(503,"WORKFLOW_CAPABILITY_CHECK_UNAVAILABLE","The durable workflow executor capability manifest could not be verified.");
    return response(200,{backend:capabilities.backend||"neon-postgres",capabilities:{...capabilities,nodes}});
   }
   if(collection){
    if(method==="GET"){
     const projectId=searchParams?.get("projectId")||null;
     if(projectId!==null&&!id(projectId))return error(400,"PROJECT_ID_INVALID","Project identifier is invalid.");
     const workflows=await workflowRepository.list({actorId,projectId,limit:100,accessToken});
     return response(200,{workflows,backend:"supabase"});
    }
    if(method==="POST"){
     const body=await readJson();
     if(!object(body))return error(400,"WORKFLOW_INPUT_INVALID","A workflow object is required.");
     const projectId=body.projectId||null;
     if(projectId!==null&&!id(projectId))return error(400,"PROJECT_ID_INVALID","Project identifier is invalid.");
     if(!object(body.graph)||!Array.isArray(body.graph.nodes)||!Array.isArray(body.graph.edges))return error(400,"WORKFLOW_INPUT_INVALID","A workflow graph with node and edge arrays is required.");
     const validation=validateGraph(body.graph);
     if(!validation.valid)return response(422,{error:{code:"WORKFLOW_INVALID",message:"Workflow graph failed validation.",issues:validation.issues}});
     const workflow=await workflowRepository.create({actorId,projectId,name:body.name,graph:body.graph,accessToken});
     return response(201,{workflow,backend:"supabase"});
    }
    return error(405,"METHOD_NOT_ALLOWED","Use GET or POST for workflows.");
   }
   if(workflowDetail){
    const workflowId=decode(workflowDetail[1],"Workflow ID");
    if(!id(workflowId))return error(400,"WORKFLOW_ID_INVALID","Workflow identifier is invalid.");
    if(method==="GET"){
     const workflow=await workflowRepository.get({actorId,workflowId,accessToken});
     return workflow?response(200,{workflow,backend:"supabase"}):error(404,"WORKFLOW_NOT_FOUND","Workflow not found.");
    }
    if(method==="PUT"){
     const body=await readJson();
     if(!object(body))return error(400,"WORKFLOW_INPUT_INVALID","A workflow update is required.");
     if(!Number.isInteger(Number(body.revision))||Number(body.revision)<1)return error(400,"WORKFLOW_REVISION_REQUIRED","A positive workflow revision is required for optimistic updates.");
     if(body.graph!==undefined){
      const validation=validateGraph(body.graph);
      if(!validation.valid)return response(422,{error:{code:"WORKFLOW_INVALID",message:"Workflow graph failed validation.",issues:validation.issues}});
     }
     const workflow=await workflowRepository.update({actorId,workflowId,expectedRevision:Number(body.revision),name:body.name,graph:body.graph,accessToken});
     return response(200,{workflow,backend:"supabase"});
    }
    return error(405,"METHOD_NOT_ALLOWED","Use GET or PUT for a workflow.");
   }
   if(runStart){
    if(method!=="POST")return error(405,"METHOD_NOT_ALLOWED","Use POST to start a workflow run.");
    if(!executionApplication)return error(503,"NEON_WORKFLOW_API_UNAVAILABLE","The durable Neon workflow execution application is not configured.");
    const workflowId=decode(runStart[1],"Workflow ID");
    if(!id(workflowId))return error(400,"WORKFLOW_ID_INVALID","Workflow identifier is invalid.");
    const workflow=await workflowRepository.get({actorId,workflowId,accessToken});
    if(!workflow)return error(404,"WORKFLOW_NOT_FOUND","Workflow not found.");
    if(!workflow.projectId)return error(422,"WORKFLOW_PROJECT_REQUIRED","Durable workflow execution requires a project-backed workflow.");
    if(!await projectAccess.authorize({actorId,projectId:workflow.projectId,action:"write"}))return error(404,"WORKFLOW_NOT_FOUND","Workflow not found.");
    const body=await readJson();
    if(!object(body))return error(400,"WORKFLOW_RUN_INPUT_INVALID","A workflow run request is required.");
    const validation=validateGraph(workflow.graph);
    if(!validation.valid)return response(422,{error:{code:"WORKFLOW_INVALID",message:"Workflow graph failed validation.",issues:validation.issues}});
    const target=body.target||{kind:"all"},plan=planTarget(workflow.graph,target);
    if(!plan.valid)return response(422,{error:{code:"WORKFLOW_TARGET_INVALID",message:"Workflow run target failed validation.",issues:plan.issues}});
    if(typeof getExecutionCapabilities!=="function")return error(503,"WORKFLOW_CAPABILITY_CHECK_UNAVAILABLE","The durable workflow executor capability manifest is not configured. No run was queued.");
    let capabilities=null;
    try{
     capabilities=await getExecutionCapabilities({
      actorId,projectId:workflow.projectId,workflowId,graph:workflow.graph,plan
     });
    }catch{
     return error(503,"WORKFLOW_CAPABILITY_CHECK_UNAVAILABLE","The durable workflow executor capability manifest could not be verified. No run was queued.");
    }
    const capabilityNodes=normalizeWorkflowCapabilities({capabilities});
    if(!capabilityNodes)return error(503,"WORKFLOW_CAPABILITY_CHECK_UNAVAILABLE","The durable workflow executor capability manifest could not be verified. No run was queued.");
    const unavailable=(plan.runNodeIds||[]).flatMap(nodeId=>{
     const node=workflow.graph.nodes.find(item=>item.id===nodeId);
     const capability=capabilityNodes[node?.kind];
     return capability?.ready===true?[]:[{
      nodeId,kind:node?.kind||"unknown",
      reasonCode:capability?.reasonCode||"WORKFLOW_NODE_KIND_NOT_REGISTERED",
      requirement:capability?.requirement||"unknown"
     }];
    });
    if(unavailable.length)return response(422,{error:{
     code:"WORKFLOW_NODE_CAPABILITY_UNAVAILABLE",
     message:"This workflow contains node types that are not currently executable by the durable Neon worker. No run was queued.",
     unavailableNodes:unavailable,
     backend:capabilities.backend||"neon-postgres"
    }});
    for(const nodeId of plan.reusedNodeIds||[]){
     const node=workflow.graph.nodes.find(item=>item.id===nodeId);
     for(const assetId of node?.lockedOutputIds||[]){
      if(!assetRepository||typeof assetRepository.get!=="function")return error(503,"NEON_WORKFLOW_ASSET_REGISTRY_UNAVAILABLE","Locked workflow outputs require the durable Neon private asset registry.");
      const asset=await assetRepository.get({assetId:String(assetId),ownerId:actorId,projectId:workflow.projectId});
      if(!asset||asset.id!==String(assetId)||asset.ownerId!==actorId||asset.projectId!==workflow.projectId||asset.state!=="ready")return error(422,"LOCKED_OUTPUT_MISSING","A locked node references an output asset that is not ready in the authorized Neon workspace.");
     }
    }
    const snapshot={...workflow.graph,runPlan:{target:plan.target,includedNodeIds:plan.includedNodeIds,executionOrder:plan.executionOrder,runNodeIds:plan.runNodeIds,reusedNodeIds:plan.reusedNodeIds}};
    const snapshotHash=digest(snapshot),key=String(headers["idempotency-key"]||body.idempotencyKey||"");
    if(key&&(key.length<8||key.length>180||!/^[A-Za-z0-9._:-]+$/.test(key)))return error(400,"IDEMPOTENCY_KEY_INVALID","The workflow run idempotency key is invalid.");
    const runId=key?deterministicRunId(actorId,workflowId,key):idFactory();
    const nodes=plan.includedNodeIds.map(nodeId=>{
     const node=workflow.graph.nodes.find(item=>item.id===nodeId),reused=(plan.reusedNodeIds||[]).includes(nodeId);
     return {nodeId,status:reused?"skipped":"pending",attempt:0,input:{},output:reused?{lockedOutputIds:node?.lockedOutputIds||[]}:null};
    });
    const result=await executionApplication.create({runId,workflowId,actorId,projectId:workflow.projectId,revision:workflow.revision,snapshotHash,snapshot,nodes});
    return response(result.status,result.body);
   }
   if(runList){
    if(method!=="GET")return error(405,"METHOD_NOT_ALLOWED","Use GET to list workflow runs.");
    if(!executionApplication)return error(503,"NEON_WORKFLOW_API_UNAVAILABLE","The durable Neon workflow execution application is not configured.");
    const workflowId=decode(runList[1],"Workflow ID");
    if(!id(workflowId))return error(400,"WORKFLOW_ID_INVALID","Workflow identifier is invalid.");
    const workflow=await workflowRepository.get({actorId,workflowId,accessToken});
    if(!workflow)return error(404,"WORKFLOW_NOT_FOUND","Workflow not found.");
    return executionApplication.list({workflowId,actorId,projectId:workflow.projectId});
   }
   if(runDetail){
    const runId=decode(runDetail[1],"Workflow run ID");
    if(!id(runId))return error(400,"WORKFLOW_RUN_ID_INVALID","Workflow run identifier is invalid.");
    if(!executionApplication)return error(503,"NEON_WORKFLOW_API_UNAVAILABLE","The durable Neon workflow execution application is not configured.");
    if(method==="GET"&&!runDetail[2])return executionApplication.get({runId,actorId});
    if(method==="POST"&&runDetail[2]==="approve"){
     const body=await readJson();
     const key=String(headers["idempotency-key"]||body?.idempotencyKey||"");
     if(key.length<8||key.length>180||!/^[A-Za-z0-9._:-]+$/.test(key))return error(400,"WORKFLOW_APPROVAL_KEY_INVALID","An approval idempotency key is required.");
     const current=await executionApplication.get({runId,actorId});
     if(current.status!==200)return current;
     const run=current.body.run,waitingNodes=current.body.nodes.filter(node=>node.status==="awaiting_approval");
     const requestedNodeId=body?.nodeId;
     const waiting=requestedNodeId?waitingNodes.find(node=>node.nodeId===requestedNodeId):waitingNodes[0];
     if(!waiting)return error(409,"APPROVAL_NODE_NOT_FOUND","The requested workflow node is not waiting for approval.");
     const pendingNode=run.snapshot?.nodes?.find(node=>node.id===waiting.nodeId);
     if(pendingNode?.kind==="video.generate"){
      return error(503,"NEON_VIDEO_WORKFLOW_RESUME_NOT_READY",
       "Durable video quote approval is not yet connected to the Neon workflow resume transaction. No legacy SQLite resume was attempted.");
     }
     return executionApplication.approve({runId,actorId,ownerId:run.ownerId,projectId:run.projectId,nodeId:waiting.nodeId,approvalKey:key});
    }
    if(method==="POST"&&runDetail[2]==="cancel"){
     const body=await readJson();
     const key=String(headers["idempotency-key"]||body?.idempotencyKey||"cancel:"+runId+":"+actorId);
     if(key.length<8||key.length>180||!/^[A-Za-z0-9._:-]+$/.test(key))return error(400,"WORKFLOW_CANCELLATION_KEY_INVALID","The cancellation idempotency key is invalid.");
     return executionApplication.cancel({runId,actorId,cancellationKey:key});
    }
    return error(405,"WORKFLOW_RUN_METHOD_NOT_ALLOWED","This workflow run endpoint does not support the requested method.");
   }
   return null;
  }catch(err){
   if(err instanceof SupabaseWorkflowAccessError)return error(404,err.code,err.message);
   if(err instanceof SupabaseWorkflowRevisionConflictError)return error(409,err.code,err.message,{expectedRevision:err.expectedRevision,currentRevision:err.currentRevision});
   if(err instanceof TypeError)return error(400,"WORKFLOW_INPUT_INVALID",err.message);
   if(err?.code==="SUPABASE_WORKFLOW_DATABASE_ERROR"&&[401,403,404].includes(err.status))return error(err.status===401?401:404,"WORKFLOW_NOT_FOUND","Workflow not found.");
   return error(503,"WORKFLOW_API_UNAVAILABLE","The Supabase workflow or Neon execution service could not confirm this operation.");
  }
 }
 return Object.freeze({handle});
}
