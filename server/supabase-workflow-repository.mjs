import { createHash, randomUUID } from "node:crypto";
import { resolveSupabaseServerKey, supabaseServerAuthHeaders } from "./supabase-server-credentials.mjs";

const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const object=value=>value!==null&&typeof value==="object"&&!Array.isArray(value);
const validId=(value,label)=>{if(typeof value!=="string"||!UUID.test(value))throw new TypeError(label+" must be a UUID.");return value;};
const stableJson=value=>Array.isArray(value)?"["+value.map(stableJson).join(",")+"]":object(value)?"{"+Object.keys(value).sort().map(key=>JSON.stringify(key)+":"+stableJson(value[key])).join(",")+"}":JSON.stringify(value);
const digest=value=>createHash("sha256").update(stableJson(value)).digest("hex");
const map=row=>Object.freeze({id:row.id,ownerId:row.owner_id,projectId:row.project_id||null,name:row.name,revision:Number(row.revision),graph:row.graph,graphHash:row.graph_hash,createdAt:row.created_at,updatedAt:row.updated_at});

export class SupabaseWorkflowAccessError extends Error{
 constructor(message="Workflow is not available to this account."){super(message);this.name="SupabaseWorkflowAccessError";this.code="SUPABASE_WORKFLOW_ACCESS_DENIED";}
}
export class SupabaseWorkflowRevisionConflictError extends Error{
 constructor(expectedRevision,currentRevision){super("Workflow revision changed.");this.name="SupabaseWorkflowRevisionConflictError";this.code="SUPABASE_WORKFLOW_REVISION_CONFLICT";this.expectedRevision=expectedRevision;this.currentRevision=currentRevision;}
}

export function createSupabaseWorkflowRepository({
 url=process.env.SUPABASE_URL,serviceRoleKey=resolveSupabaseServerKey(process.env),
 fetchImpl=globalThis.fetch,projectAccess,idFactory=randomUUID,timeoutMs=12000,clock=()=>new Date()
}={}){
 if(!url||!serviceRoleKey||typeof fetchImpl!=="function"||typeof projectAccess?.authorize!=="function")throw new Error("Supabase workflow repository requires server credentials and project authorization.");
 if(typeof idFactory!=="function"||typeof clock!=="function")throw new TypeError("Workflow ID factory and clock must be functions.");
 const base=new URL(url).origin;
 async function request(path,{method="GET",body=null,accessToken=null}={}){
  const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),timeoutMs);
  try{
   const headers={...supabaseServerAuthHeaders(serviceRoleKey),"accept-profile":"executive_visuals","content-profile":"executive_visuals",accept:"application/json"};
   if(typeof accessToken==="string"&&accessToken.trim())headers.authorization=/^Bearer\s/i.test(accessToken)?accessToken.trim():"Bearer "+accessToken.trim();
   if(body!==null){headers["content-type"]="application/json";headers.prefer="return=representation";}
   const response=await fetchImpl(base+"/rest/v1/"+path,{method,headers,...(body===null?{}:{body:JSON.stringify(body)}),signal:controller.signal});
   const raw=await response.text();let data=null;
   if(raw){try{data=JSON.parse(raw);}catch{throw new Error("Supabase workflow repository returned invalid database data.");}}
   if(!response.ok){const error=new Error("Supabase workflow database request failed (HTTP "+response.status+").");error.status=response.status;error.code="SUPABASE_WORKFLOW_DATABASE_ERROR";throw error;}
   return data;
  }catch(error){
   if(error?.name==="AbortError"){const timeout=new Error("Supabase workflow database request timed out.");timeout.code="SUPABASE_WORKFLOW_TIMEOUT";throw timeout;}
   throw error;
  }finally{clearTimeout(timer);}
 }
 async function authorized(actorId,projectId,action){
  if(projectId===null)return true;
  return await projectAccess.authorize({actorId,projectId,action})===true;
 }
 function normalizeGraph(graph,workflowId,projectId){
  if(!object(graph)||!Array.isArray(graph.nodes)||!Array.isArray(graph.edges))throw new TypeError("Workflow graph must contain node and edge arrays.");
  const normalized={...graph,id:workflowId,projectId:projectId||""};
  if(Buffer.byteLength(JSON.stringify(normalized),"utf8")>1024*1024)throw new TypeError("Workflow graph exceeds the 1 MiB limit.");
  return normalized;
 }
 return Object.freeze({
  async get({actorId,workflowId,accessToken=null}={}){
   validId(actorId,"Actor ID");validId(workflowId,"Workflow ID");
   const rows=await request("workflows?select=id,owner_id,project_id,name,revision,graph,graph_hash,created_at,updated_at&id=eq."+encodeURIComponent(workflowId)+"&limit=1",{accessToken});
   const row=Array.isArray(rows)?rows[0]:null;
   if(!row)return null;
   if(row.project_id===null||row.project_id===undefined){
    if(row.owner_id!==actorId)return null;
   }else if(!await authorized(actorId,row.project_id,"read"))return null;
   return map(row);
  },
  async list({actorId,projectId=null,limit=50,accessToken=null}={}){
   validId(actorId,"Actor ID");
   if(projectId!==null)validId(projectId,"Project ID");
   limit=Math.max(1,Math.min(100,Number.isInteger(limit)?limit:50));
   if(projectId!==null&&!await authorized(actorId,projectId,"read"))return [];
   const scope=projectId===null?"owner_id=eq."+encodeURIComponent(actorId)+"&project_id=is.null":"project_id=eq."+encodeURIComponent(projectId);
   const rows=await request("workflows?select=id,owner_id,project_id,name,revision,graph,graph_hash,created_at,updated_at&"+scope+"&order=updated_at.desc&limit="+limit,{accessToken});
   return (Array.isArray(rows)?rows:[]).filter(row=>projectId!==null||row.owner_id===actorId).map(map);
  },
  async create({actorId,projectId=null,name,graph,accessToken=null}={}){
   validId(actorId,"Actor ID");if(projectId!==null)validId(projectId,"Project ID");
   if(projectId!==null&&!await authorized(actorId,projectId,"write"))throw new SupabaseWorkflowAccessError("Editor access is required to create a project workflow.");
   if(typeof name!=="string"||!name.trim()||name.trim().length>160)throw new TypeError("Workflow name must contain 1–160 characters.");
   const id=idFactory();validId(id,"Workflow ID");
   const persistedGraph=normalizeGraph(graph,id,projectId),graphHash=digest(persistedGraph);
   const rows=await request("workflows?select=id,owner_id,project_id,name,revision,graph,graph_hash,created_at,updated_at",{method:"POST",accessToken,body:{
    id,owner_id:actorId,project_id:projectId,name:name.trim(),revision:1,graph:persistedGraph,graph_hash:graphHash
   }});
   if(!Array.isArray(rows)||rows.length!==1||rows[0].id!==id||rows[0].owner_id!==actorId)throw new Error("Supabase workflow creation returned an invalid record.");
   return map(rows[0]);
  },
  async update({actorId,workflowId,expectedRevision,name,graph,accessToken=null}={}){
   validId(actorId,"Actor ID");validId(workflowId,"Workflow ID");
   const currentRows=await request("workflows?select=id,owner_id,project_id,name,revision,graph,graph_hash,created_at,updated_at&id=eq."+encodeURIComponent(workflowId)+"&limit=1",{accessToken});
   const currentRow=Array.isArray(currentRows)?currentRows[0]:null;
   if(!currentRow)throw new SupabaseWorkflowAccessError();
   if(currentRow.project_id===null||currentRow.project_id===undefined){
    if(currentRow.owner_id!==actorId)throw new SupabaseWorkflowAccessError();
   }else if(!await authorized(actorId,currentRow.project_id,"write"))throw new SupabaseWorkflowAccessError("Editor access is required to update this workflow.");
   const current=map(currentRow);
   if(!Number.isInteger(expectedRevision)||expectedRevision!==current.revision)throw new SupabaseWorkflowRevisionConflictError(expectedRevision,current.revision);
   const nextName=name===undefined?current.name:name;
   if(typeof nextName!=="string"||!nextName.trim()||nextName.trim().length>160)throw new TypeError("Workflow name must contain 1–160 characters.");
   const persistedGraph=graph===undefined?current.graph:normalizeGraph(graph,workflowId,current.projectId);
   const graphHash=graph===undefined?current.graphHash:digest(persistedGraph);
   const rows=await request("workflows?id=eq."+encodeURIComponent(workflowId)+"&revision=eq."+expectedRevision+"&select=id,owner_id,project_id,name,revision,graph,graph_hash,created_at,updated_at",{
    method:"PATCH",accessToken,body:{name:nextName.trim(),graph:persistedGraph,graph_hash:graphHash,revision:expectedRevision+1,updated_at:clock().toISOString()}
   });
   if(!Array.isArray(rows)||rows.length!==1){
    const latestRows=await request("workflows?select=revision&id=eq."+encodeURIComponent(workflowId)+"&limit=1",{accessToken});
    const latestRow=Array.isArray(latestRows)?latestRows[0]:null;
    throw new SupabaseWorkflowRevisionConflictError(expectedRevision,latestRow?Number(latestRow.revision):null);
   }
   return map(rows[0]);
  }
 });
}
