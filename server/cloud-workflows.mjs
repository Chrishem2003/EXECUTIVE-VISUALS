import { createHash, randomUUID } from "node:crypto";
import { resolveSupabaseServerKey } from "./supabase-server-credentials.mjs";

const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const HASH=/^[a-f0-9]{64}$/i;
const object=value=>value!==null&&typeof value==="object"&&!Array.isArray(value);
const fail=(message,code)=>Object.assign(new Error(message),{code});
const graphHash=graph=>createHash("sha256").update(JSON.stringify(graph),"utf8").digest("hex");
const map=row=>row?({
 id:row.id,owner_id:row.owner_id,project_id:row.project_id??null,name:row.name,
 revision:Number(row.revision),graph:row.graph,graph_json:JSON.stringify(row.graph),
 graph_hash:row.graph_hash,created_at:row.created_at,updated_at:row.updated_at
}):null;

function baseUrl(value){
 let url;try{url=new URL(value);}catch{throw new Error("Cloud workflow database URL must be absolute.");}
 const local=["localhost","127.0.0.1","::1","[::1]"].includes(url.hostname.toLowerCase());
 if((url.protocol!=="https:"&&!(local&&url.protocol==="http:"))||url.username||url.password||url.search||url.hash)
  throw new Error("Cloud workflow database URL must use HTTPS and contain no credentials, query or fragment.");
 return url.origin;
}
function validateGraph(graph){
 if(!object(graph)||!Array.isArray(graph.nodes)||!Array.isArray(graph.edges))throw fail("Workflow graph must contain nodes and edges.","WORKFLOW_INVALID");
 if(JSON.stringify(graph).length>2*1024*1024)throw fail("Workflow graph exceeds the 2 MiB limit.","WORKFLOW_TOO_LARGE");
}
export function createCloudWorkflowRepository({
 url=process.env.SUPABASE_URL,serviceRoleKey=resolveSupabaseServerKey(process.env),
 fetchImpl=globalThis.fetch,authorize,timeoutMs=12000
}={}){
 if(!url||!serviceRoleKey||typeof fetchImpl!=="function"||typeof authorize!=="function")
  throw new Error("Cloud workflow repository requires server-side Supabase credentials, fetch and authorization.");
 if(!Number.isInteger(timeoutMs)||timeoutMs<1000||timeoutMs>120000)throw new Error("Cloud workflow repository timeout is invalid.");
 const base=baseUrl(url);
 async function request(path,{method="GET",body=null}={}){
  const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),timeoutMs);
  try{
   const headers={apikey:serviceRoleKey,"accept-profile":"executive_visuals","content-profile":"executive_visuals",
    accept:"application/json",prefer:"return=representation"};
   if(!String(serviceRoleKey).startsWith("sb_secret_"))headers.authorization="Bearer "+serviceRoleKey;
   if(body!==null)headers["content-type"]="application/json";
   const response=await fetchImpl(base+"/rest/v1/"+path,{method,headers,...(body===null?{}:{body:JSON.stringify(body)}),signal:controller.signal});
   const raw=await response.text();let data=null;
   if(raw){try{data=JSON.parse(raw);}catch{throw fail("Cloud workflow database returned invalid JSON.","CLOUD_WORKFLOW_INVALID_RESPONSE");}}
   if(!response.ok){
    const error=fail("Cloud workflow database request failed (HTTP "+response.status+").","CLOUD_WORKFLOW_DATABASE_HTTP_"+response.status);
    error.status=response.status;throw error;
   }
   return data;
  }catch(error){
   if(error?.name==="AbortError")throw fail("Cloud workflow database request timed out.","CLOUD_WORKFLOW_TIMEOUT");
   throw error;
  }finally{clearTimeout(timer);}
 }
 async function allowed(actorId,ownerId,projectId,action){
  if(!UUID.test(String(actorId||""))||!UUID.test(String(ownerId||"")))return false;
  if(projectId===null||projectId===undefined)return actorId===ownerId;
  if(!UUID.test(String(projectId)))return false;
  try{return await authorize({actorId,ownerId,projectId,action})===true;}catch{return false;}
 }
 async function get({actorId,workflowId}={}){
  if(!UUID.test(String(actorId||""))||!UUID.test(String(workflowId||"")))throw fail("Authenticated actor and workflow UUIDs are required.","WORKFLOW_ID_INVALID");
  const rows=await request("workflows?select=id,owner_id,project_id,name,revision,graph,graph_hash,created_at,updated_at&id=eq."+encodeURIComponent(workflowId)+"&limit=1");
  if(!Array.isArray(rows)||rows.length>1)throw fail("Cloud workflow lookup returned an invalid result.","CLOUD_WORKFLOW_INVALID_RESPONSE");
  const row=rows[0];if(!row)return null;
  if(!await allowed(actorId,row.owner_id,row.project_id,"read"))return null;
  return map(row);
 }
 async function list({actorId,projectIds=[]}={}){
  if(!UUID.test(String(actorId||""))||!Array.isArray(projectIds)||projectIds.length>100||
     projectIds.some(id=>!UUID.test(String(id))))throw fail("Workflow list scope is invalid.","WORKFLOW_QUERY_INVALID");
  const accessible=[...new Set(projectIds)];
  for(const projectId of accessible)if(!await allowed(actorId,actorId,projectId,"read")&&!await allowed(actorId,actorId,projectId,"write"))
   throw fail("A requested project is not accessible.","CLOUD_WORKFLOW_ACCESS_DENIED");
  const owned=await request("workflows?select=id,owner_id,project_id,name,revision,graph,graph_hash,created_at,updated_at&owner_id=eq."+encodeURIComponent(actorId)+"&order=updated_at.desc&limit=500");
  if(!Array.isArray(owned))throw fail("Cloud workflow list returned an invalid result.","CLOUD_WORKFLOW_INVALID_RESPONSE");
  let shared=[];
  if(accessible.length){
   const rows=await request("workflows?select=id,owner_id,project_id,name,revision,graph,graph_hash,created_at,updated_at&project_id=in.("+accessible.join(",")+")&order=updated_at.desc&limit=500");
   if(!Array.isArray(rows))throw fail("Cloud shared workflow list returned an invalid result.","CLOUD_WORKFLOW_INVALID_RESPONSE");
   shared=rows;
  }
  const unique=[...new Map([...owned,...shared].map(row=>[row.id,row])).values()];
  const visible=[];
  for(const row of unique){
   if(await allowed(actorId,row.owner_id,row.project_id,"read"))visible.push(map(row));
  }
  return visible.sort((a,b)=>String(b.updated_at).localeCompare(String(a.updated_at))).slice(0,500);
 }
 async function create({actorId,workflowId=randomUUID(),ownerId=actorId,projectId=null,name,graph,revision=1,graphHash:providedHash=null}={}){
  if(!UUID.test(String(actorId||""))||!UUID.test(String(ownerId||""))||!UUID.test(String(workflowId||""))||
     (projectId!==null&&!UUID.test(String(projectId))))throw fail("Workflow identity fields must be UUIDs.","WORKFLOW_ID_INVALID");
  if(typeof name!=="string"||!name.trim()||name.trim().length>160)throw fail("Workflow name must contain 1–160 characters.","WORKFLOW_NAME_INVALID");
  validateGraph(graph);
  if(!Number.isInteger(revision)||revision<1||revision>2147483647)throw fail("Workflow revision is invalid.","WORKFLOW_REVISION_INVALID");
  const actualHash=graphHash(graph);
  if(providedHash!==null&&(!HASH.test(String(providedHash))||providedHash.toLowerCase()!==actualHash))
   throw fail("Workflow graph hash does not match its immutable JSON.","WORKFLOW_HASH_MISMATCH");
  if(!await allowed(actorId,ownerId,projectId,"write"))throw fail("Project editor access is required to create this workflow.","CLOUD_WORKFLOW_ACCESS_DENIED");
  const existing=await request("workflows?select=id,owner_id,project_id,name,revision,graph,graph_hash,created_at,updated_at&id=eq."+encodeURIComponent(workflowId)+"&limit=1");
  if(Array.isArray(existing)&&existing.length){
   const row=existing[0];
   if(row.owner_id!==ownerId||row.project_id!==projectId||row.name!==name.trim()||Number(row.revision)!==revision||row.graph_hash!==actualHash||JSON.stringify(row.graph)!==JSON.stringify(graph))
    throw fail("Workflow ID already exists with different content or ownership.","CLOUD_WORKFLOW_IDEMPOTENCY_CONFLICT");
   return map(row);
  }
  const rows=await request("workflows",{method:"POST",body:{id:workflowId,owner_id:ownerId,project_id:projectId,
   name:name.trim(),revision,graph,graph_hash:actualHash}});
  if(!Array.isArray(rows)||rows.length!==1||rows[0].id!==workflowId||rows[0].graph_hash!==actualHash)
   throw fail("Durable workflow creation was not confirmed.","CLOUD_WORKFLOW_CREATE_FAILED");
  return map(rows[0]);
 }
 async function update({actorId,workflowId,expectedRevision,name,graph}={}){
  const current=await get({actorId,workflowId});
  if(!current)throw fail("Workflow not found.","CLOUD_WORKFLOW_NOT_FOUND");
  if(!await allowed(actorId,current.owner_id,current.project_id,"write"))throw fail("Project editor access is required to update this workflow.","CLOUD_WORKFLOW_ACCESS_DENIED");
  if(!Number.isInteger(expectedRevision)||expectedRevision!==current.revision)
   throw fail("Workflow revision changed. Refresh and retry.","CLOUD_WORKFLOW_REVISION_CONFLICT");
  validateGraph(graph);
  const nextName=name===undefined?current.name:String(name).trim();
  if(!nextName||nextName.length>160)throw fail("Workflow name must contain 1–160 characters.","WORKFLOW_NAME_INVALID");
  const actualHash=graphHash(graph);
  const rows=await request("workflows?id=eq."+encodeURIComponent(workflowId)+"&owner_id=eq."+encodeURIComponent(current.owner_id)+
   "&revision=eq."+expectedRevision,{method:"PATCH",body:{name:nextName,graph,graph_hash:actualHash,revision:expectedRevision+1,updated_at:new Date().toISOString()}});
  if(!Array.isArray(rows)||rows.length!==1)throw fail("Workflow revision changed while saving. Refresh and retry.","CLOUD_WORKFLOW_REVISION_CONFLICT");
  return map(rows[0]);
 }
 return Object.freeze({create,get,list,update,checkReadiness:async()=>{
  const rows=await request("workflows?select=id&limit=0");
  if(!Array.isArray(rows))throw fail("Cloud workflow readiness returned invalid data.","CLOUD_WORKFLOW_INVALID_RESPONSE");
  return {backend:"supabase-postgres",configured:true,ready:true,durableAcrossDeploys:true};
 }});
}
