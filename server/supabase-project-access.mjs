import { resolveSupabaseServerKey, supabaseServerAuthHeaders } from "./supabase-server-credentials.mjs";

const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const validId=(value,label)=>{if(typeof value!=="string"||!UUID.test(value))throw new TypeError(label+" must be a UUID.");return value;};
const readRoles=new Set(["owner","editor","reviewer","viewer"]);
const writeRoles=new Set(["owner","editor"]);
const approvalRoles=new Set(["owner","editor","reviewer"]);

export function createSupabaseProjectAccessRepository({
 url=process.env.SUPABASE_URL,serviceRoleKey=resolveSupabaseServerKey(process.env),
 fetchImpl=globalThis.fetch,timeoutMs=12000
}={}){
 if(!url||!serviceRoleKey||typeof fetchImpl!=="function")throw new Error("Supabase project access requires server credentials and fetch.");
 const base=new URL(url).origin;
 async function request(path,{accessToken=null}={}){
  const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),timeoutMs);
  try{
   const headers={...supabaseServerAuthHeaders(serviceRoleKey),"accept-profile":"executive_visuals","content-profile":"executive_visuals",accept:"application/json"};
   if(typeof accessToken==="string"&&accessToken.trim())headers.authorization=/^Bearer\\s/i.test(accessToken)?accessToken.trim():"Bearer "+accessToken.trim();
   const response=await fetchImpl(base+"/rest/v1/"+path,{method:"GET",headers,signal:controller.signal});
   const raw=await response.text();let data=null;
   if(raw){try{data=JSON.parse(raw);}catch{throw new Error("Supabase project access returned invalid database data.");}}
   if(!response.ok){const error=new Error("Supabase project access failed (HTTP "+response.status+").");error.status=response.status;error.code="SUPABASE_PROJECT_ACCESS_FAILED";throw error;}
   return data;
  }catch(error){
   if(error?.name==="AbortError"){const timeout=new Error("Supabase project access timed out.");timeout.code="SUPABASE_PROJECT_ACCESS_TIMEOUT";throw timeout;}
   throw error;
  }finally{clearTimeout(timer);}
 }
 async function getProjectAccess({actorId,projectId}={}){
  validId(actorId,"Actor ID");validId(projectId,"Project ID");
  const projects=await request("projects?select=id,owner_id,archived_at&id=eq."+encodeURIComponent(projectId)+"&archived_at=is.null&limit=1");
  const project=Array.isArray(projects)?projects[0]:null;
  if(!project)return null;
  if(project.owner_id===actorId)return Object.freeze({projectId,ownerId:project.owner_id,access_role:"owner"});
  const memberships=await request("project_members?select=role&project_id=eq."+encodeURIComponent(projectId)+"&member_id=eq."+encodeURIComponent(actorId)+"&limit=1");
  const membership=Array.isArray(memberships)?memberships[0]:null;
  if(!membership||!readRoles.has(membership.role))return null;
  return Object.freeze({projectId,ownerId:project.owner_id,access_role:membership.role});
 }
 async function authorize({actorId,projectId,action="read"}={}){
  if(!UUID.test(String(actorId||""))||!UUID.test(String(projectId||"")))return false;
  const access=await getProjectAccess({actorId,projectId});
  if(!access)return false;
  if(action==="read")return readRoles.has(access.access_role);
  if(action==="write")return writeRoles.has(access.access_role);
  if(action==="approval")return approvalRoles.has(access.access_role);
  return false;
 }
 return Object.freeze({
  getProjectAccess,authorize,
  async getProject({actorId,projectId,accessToken=null}={}){
   validId(actorId,"Actor ID");validId(projectId,"Project ID");
   const rows=await request("projects?select=id,owner_id,name,description,settings,revision,created_at,updated_at,archived_at&id=eq."+encodeURIComponent(projectId)+"&archived_at=is.null&limit=1",{accessToken});
   const row=Array.isArray(rows)?rows[0]:null;
   if(!row||!await authorize({actorId,projectId,action:"read"}))return null;
   return Object.freeze({id:row.id,ownerId:row.owner_id,name:row.name,description:row.description||"",settings:row.settings||{},revision:Number(row.revision),createdAt:row.created_at,updatedAt:row.updated_at});
  },
  async getWorkspaceDocument({actorId,projectId,accessToken=null}={}){
   validId(actorId,"Actor ID");validId(projectId,"Project ID");
   if(!await authorize({actorId,projectId,action:"read"}))return null;
   const rows=await request("project_workspace_documents?select=project_id,revision,document,updated_at&project_id=eq."+encodeURIComponent(projectId)+"&limit=1",{accessToken});
   const row=Array.isArray(rows)?rows[0]:null;
   return row?Object.freeze({projectId:row.project_id,revision:Number(row.revision),document:row.document||{},updatedAt:row.updated_at}):null;
  },
  async getAsset({actorId,projectId,assetId,accessToken=null}={}){
   validId(actorId,"Actor ID");validId(projectId,"Project ID");validId(assetId,"Asset ID");
   if(!await authorize({actorId,projectId,action:"read"}))return null;
   const rows=await request("assets?select=id,owner_id,project_id,original_name,media_type,byte_size,sha256,storage_bucket,object_path,metadata,created_at&id=eq."+encodeURIComponent(assetId)+"&project_id=eq."+encodeURIComponent(projectId)+"&deleted_at=is.null&limit=1",{accessToken});
   const row=Array.isArray(rows)?rows[0]:null;
   return row?Object.freeze({id:row.id,ownerId:row.owner_id,projectId:row.project_id,originalName:row.original_name,mediaType:row.media_type,byteSize:Number(row.byte_size),sha256:row.sha256,storageBucket:row.storage_bucket,objectPath:row.object_path,metadata:row.metadata||{},createdAt:row.created_at}):null;
  }
 });
}
