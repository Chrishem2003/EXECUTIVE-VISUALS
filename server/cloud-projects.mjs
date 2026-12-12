import { randomUUID } from "node:crypto";
import { resolveSupabaseServerKey } from "./supabase-server-credentials.mjs";

const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const validId=(value,label)=>{if(typeof value!=="string"||!UUID.test(value))throw new Error(label+" must be a UUID.");return value;};
const map=row=>({id:row.id,ownerId:row.owner_id,name:row.name,description:row.description||"",settings:row.settings||{},revision:Number(row.revision),createdAt:row.created_at,updatedAt:row.updated_at,archivedAt:row.archived_at||null});
function safeBaseUrl(value){
 let parsed;try{parsed=new URL(value);}catch{throw new Error("Cloud project database URL must be absolute.");}
 const local=["localhost","127.0.0.1","::1","[::1]"].includes(parsed.hostname.toLowerCase());
 if((parsed.protocol!=="https:"&&!(local&&parsed.protocol==="http:"))||parsed.username||parsed.password||parsed.search||parsed.hash)throw new Error("Cloud project database URL must use HTTPS and contain no credentials, query or fragment.");
 return parsed.origin;
}

export function createCloudProjectRepository({url=process.env.SUPABASE_URL,serviceRoleKey=resolveSupabaseServerKey(process.env),fetchImpl=globalThis.fetch,authorize,timeoutMs=12000}={}){
 if(!url||!serviceRoleKey||typeof fetchImpl!=="function"||typeof authorize!=="function")throw new Error("Cloud project repository requires credentials, fetch and authorization.");
 const base=safeBaseUrl(url);
 if(!Number.isInteger(timeoutMs)||timeoutMs<1000||timeoutMs>120000)throw new Error("Cloud project repository timeout is invalid.");
 async function request(path,{method="GET",body=null}={}){
  const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),timeoutMs);
  try{
   const headers={apikey:serviceRoleKey,"accept-profile":"executive_visuals","content-profile":"executive_visuals",accept:"application/json",prefer:"return=representation"};if(!String(serviceRoleKey).startsWith("sb_secret_"))headers.authorization="Bearer "+serviceRoleKey;
   if(body!==null)headers["content-type"]="application/json";
   const res=await fetchImpl(base+"/rest/v1/"+path,{method,headers,...(body===null?{}:{body:JSON.stringify(body)}),signal:controller.signal});
   const raw=await res.text();let data=null;if(raw){try{data=JSON.parse(raw);}catch{throw new Error("Cloud project service returned invalid database data.");}}
   if(!res.ok){const e=new Error("Cloud project database request failed (HTTP "+res.status+").");e.status=res.status;e.code="CLOUD_PROJECT_DATABASE_ERROR";throw e;}
   return data;
  }catch(e){if(e?.name==="AbortError"){const x=new Error("Cloud project database request timed out.");x.code="CLOUD_PROJECT_TIMEOUT";throw x;}throw e;}
  finally{clearTimeout(timer);}
 }
 async function allowed(ownerId,projectId,action){if(await authorize({ownerId,projectId,action})!==true){const e=new Error("Cloud project access denied.");e.code="CLOUD_PROJECT_ACCESS_DENIED";throw e;}}
 async function getAuthUserById(userId){
  validId(userId,"User ID");
  const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),timeoutMs);
  try{
   const headers={apikey:serviceRoleKey,accept:"application/json"};
   if(!String(serviceRoleKey).startsWith("sb_secret_"))headers.authorization="Bearer "+serviceRoleKey;
   const response=await fetchImpl(base+"/auth/v1/admin/users/"+encodeURIComponent(userId),{headers,signal:controller.signal});
   const raw=await response.text();let data=null;
   if(raw){try{data=JSON.parse(raw);}catch{throw new Error("Supabase Auth returned invalid user data.");}}
   if(response.status===404)return null;
   if(!response.ok){const error=new Error("Supabase Auth user lookup failed (HTTP "+response.status+").");error.code="CLOUD_PROJECT_AUTH_USER_LOOKUP_FAILED";throw error;}
   const user=data?.user||data;
   if(!user||user.id!==userId)throw new Error("Supabase Auth user lookup returned an invalid identity.");
   return {id:user.id,email:typeof user.email==="string"?user.email:null};
  }catch(error){if(error?.name==="AbortError"){const timeout=new Error("Supabase Auth user lookup timed out.");timeout.code="CLOUD_PROJECT_TIMEOUT";throw timeout;}throw error;}
  finally{clearTimeout(timer);}
 }
 async function listMembers({ownerId,projectId}={}){
  const access=await getAccess({ownerId,projectId});
  if(!access){const error=new Error("Cloud project not found or not accessible.");error.code="CLOUD_PROJECT_ACCESS_DENIED";throw error;}
  const rows=await request("project_members?select=member_id,role,created_at&project_id=eq."+encodeURIComponent(projectId)+"&order=created_at.asc");
  const [owner,members]=await Promise.all([
   getAuthUserById(access.ownerId),
   Promise.all((Array.isArray(rows)?rows:[]).map(async row=>{
    const user=await getAuthUserById(row.member_id);
    if(!user){const error=new Error("A project membership references a missing Supabase Auth user.");error.code="CLOUD_PROJECT_MEMBERSHIP_IDENTITY_MISSING";throw error;}
    return {...user,role:row.role,createdAt:row.created_at};
   }))
  ]);
  if(!owner){const error=new Error("The project owner is missing from Supabase Auth.");error.code="CLOUD_PROJECT_MEMBERSHIP_IDENTITY_MISSING";throw error;}
  return {owner,members};
 }
 async function findAuthUserByEmail(email){
  const normalized=String(email||"").trim().toLowerCase();
  if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalized))throw Object.assign(new Error("Enter a valid account email address."),{code:"INVALID_MEMBER_EMAIL"});
  const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),timeoutMs);
  try{
   const headers={apikey:serviceRoleKey,accept:"application/json"};
   if(!String(serviceRoleKey).startsWith("sb_secret_"))headers.authorization="Bearer "+serviceRoleKey;
   const query=new URLSearchParams({filter:normalized,page:"1",per_page:"1000"});
   const response=await fetchImpl(base+"/auth/v1/admin/users?"+query.toString(),{headers,signal:controller.signal});
   const raw=await response.text();let data=null;
   if(raw){try{data=JSON.parse(raw);}catch{throw new Error("Supabase Auth returned invalid user data.");}}
   if(!response.ok){const error=new Error("Supabase Auth user search failed (HTTP "+response.status+").");error.code="CLOUD_PROJECT_AUTH_USER_LOOKUP_FAILED";throw error;}
   const users=Array.isArray(data)?data:Array.isArray(data?.users)?data.users:[];
   const matches=users.filter(user=>typeof user.email==="string"&&user.email.trim().toLowerCase()===normalized);
   if(matches.length>1)throw Object.assign(new Error("More than one account matched this email; membership was not changed."),{code:"CLOUD_PROJECT_MEMBER_AMBIGUOUS"});
   return matches[0]?{id:validId(matches[0].id,"Member ID"),email:matches[0].email}:null;
  }catch(error){if(error?.name==="AbortError"){const timeout=new Error("Supabase Auth user search timed out.");timeout.code="CLOUD_PROJECT_TIMEOUT";throw timeout;}throw error;}
  finally{clearTimeout(timer);}
 }
 async function getWorkspaceDocument({ownerId,projectId}={}){
  const access=await getAccess({ownerId,projectId});
  if(!access)return null;
  const rows=await request("project_workspace_documents?select=project_id,revision,document,updated_at&project_id=eq."+encodeURIComponent(projectId)+"&limit=1");
  const row=Array.isArray(rows)?rows[0]:null;
  return row?{projectId:row.project_id,revision:Number(row.revision),document:row.document||{},updatedAt:row.updated_at}: {projectId,revision:0,document:{},updatedAt:null};
 }
 async function saveWorkspaceDocument({ownerId,projectId,expectedRevision,document}={}){
  const access=await getAccess({ownerId,projectId});
  if(!access)throw Object.assign(new Error("Project not found or not accessible."),{code:"CLOUD_PROJECT_ACCESS_DENIED"});
  if(!["owner","editor"].includes(access.accessRole))throw Object.assign(new Error("Owner or editor access is required to save project workspace data."),{code:"CLOUD_PROJECT_ACCESS_DENIED"});
  if(!Number.isInteger(expectedRevision)||expectedRevision<0||expectedRevision>2147483646)throw Object.assign(new Error("Workspace revision is invalid."),{code:"CLOUD_WORKSPACE_REVISION_INVALID"});
  if(!document||typeof document!=="object"||Array.isArray(document))throw Object.assign(new Error("Workspace document must be a JSON object."),{code:"INVALID_WORKSPACE_DOCUMENT"});
  const current=await getWorkspaceDocument({ownerId,projectId});
  if(!current||current.revision!==expectedRevision)throw Object.assign(new Error("Creative workspace changed since it was loaded. Refresh and retry."),{code:"CLOUD_WORKSPACE_REVISION_CONFLICT"});
  const nextRevision=expectedRevision+1,updatedAt=new Date().toISOString();
  let rows;
  try{
   if(expectedRevision===0){
    rows=await request("project_workspace_documents",{method:"POST",body:{project_id:projectId,revision:nextRevision,document,updated_at:updatedAt}});
   }else{
    rows=await request("project_workspace_documents?project_id=eq."+encodeURIComponent(projectId)+"&revision=eq."+expectedRevision,{method:"PATCH",body:{revision:nextRevision,document,updated_at:updatedAt}});
   }
  }catch(error){
   if(error?.status===409||error?.status===412)throw Object.assign(new Error("Creative workspace changed while saving. Refresh and retry."),{code:"CLOUD_WORKSPACE_REVISION_CONFLICT"});
   throw error;
  }
  if(!Array.isArray(rows)||rows.length!==1)throw Object.assign(new Error("Creative workspace changed while saving. Refresh and retry."),{code:"CLOUD_WORKSPACE_REVISION_CONFLICT"});
  return {projectId,revision:nextRevision,document,updatedAt:rows[0].updated_at||updatedAt};
 }
 async function recordAudit({ownerId,projectId,eventType,subjectType="project",subjectId,details={}}={}){
  validId(ownerId,"Audit owner ID");if(projectId!==null&&projectId!==undefined)validId(projectId,"Audit project ID");
  if(typeof eventType!=="string"||!/^[a-z][a-z0-9_.-]{2,95}$/.test(eventType))throw new Error("Audit event type is invalid.");
  if(typeof subjectType!=="string"||!subjectType.trim()||subjectType.length>80)throw new Error("Audit subject type is invalid.");
  if(typeof subjectId!=="string"||!subjectId.trim()||subjectId.length>180)throw new Error("Audit subject ID is invalid.");
  if(!details||typeof details!=="object"||Array.isArray(details))throw new Error("Audit details must be an object.");
  await request("audit_events",{method:"POST",body:{owner_id:ownerId,project_id:projectId||null,event_type:eventType,subject_type:subjectType,subject_id:subjectId,details}});
 }
 async function mutateMembership({actorId,projectId,memberId,role=null,action}={}){
  validId(actorId,"Actor ID");validId(projectId,"Project ID");validId(memberId,"Member ID");
  if(!["upsert","remove"].includes(action))throw new Error("Membership action is invalid.");
  if(action==="upsert"&&!["editor","reviewer","viewer"].includes(role))throw Object.assign(new Error("Choose editor, reviewer or viewer."),{code:"INVALID_ROLE"});
  const result=await request("rpc/manage_project_membership",{method:"POST",body:{p_actor_id:actorId,p_project_id:projectId,p_member_id:memberId,p_role:role,p_action:action}});
  const value=Array.isArray(result)?result[0]:result;
  if(!value||typeof value!=="object"||value.ok!==true)throw Object.assign(new Error("Durable project membership change was not confirmed."),{code:"CLOUD_PROJECT_MEMBERSHIP_WRITE_FAILED"});
  return value;
 }
 async function getAccess({ownerId,projectId}={}){
  validId(ownerId,"Owner ID");validId(projectId,"Project ID");
  const rows=await request("projects?select=id,owner_id&id=eq."+encodeURIComponent(projectId)+"&archived_at=is.null&limit=1");
  const project=Array.isArray(rows)?rows[0]:null;if(!project)return null;
  if(project.owner_id===ownerId)return {projectId,ownerId:project.owner_id,accessRole:"owner"};
  const memberships=await request("project_members?select=role&project_id=eq."+encodeURIComponent(projectId)+"&member_id=eq."+encodeURIComponent(ownerId)+"&limit=1");
  const role=Array.isArray(memberships)?memberships[0]?.role:null;
  if(!["owner","editor","reviewer","viewer"].includes(role))return null;
  return {projectId,ownerId:project.owner_id,accessRole:role};
 }
 async function get({ownerId,projectId}){validId(ownerId,"Owner ID");validId(projectId,"Project ID");const rows=await request("projects?select=id,owner_id,name,description,settings,revision,created_at,updated_at,archived_at&id=eq."+encodeURIComponent(projectId)+"&archived_at=is.null&limit=1");const row=Array.isArray(rows)?rows[0]:null;if(!row)return null;if(row.owner_id!==ownerId)await allowed(ownerId,projectId,"read");return map(row);}
 return Object.freeze({
  async checkReadiness(){
   await request("projects?select=id&limit=0");
   return {backend:"supabase-postgres",ready:true,durableAcrossDeploys:true};
  },
  async create({ownerId,projectId=null,name,description="",settings={},revision=1}={}){
   validId(ownerId,"Owner ID");if(projectId!==null)validId(projectId,"Project ID");
   if(typeof name!=="string"||!name.trim()||name.trim().length>160)throw new Error("Project name must contain 1–160 characters.");
   if(typeof description!=="string"||description.length>4000)throw new Error("Project description is too long.");
   if(!settings||typeof settings!=="object"||Array.isArray(settings))throw new Error("Project settings must be an object.");
   if(!Number.isInteger(revision)||revision<1||revision>2147483647)throw new Error("Project revision must be a positive 32-bit integer.");
   const select="projects?select=id,owner_id,name,description,settings,revision,created_at,updated_at,archived_at";
   if(projectId){
    const existing=await request(select+"&id=eq."+encodeURIComponent(projectId)+"&limit=1");
    const row=Array.isArray(existing)?existing[0]:null;
    if(row){
     if(row.owner_id!==ownerId)throw Object.assign(new Error("Cloud project ID is not available to this account."),{code:"CLOUD_PROJECT_ACCESS_DENIED"});
     if(row.archived_at)throw Object.assign(new Error("An archived cloud project cannot be linked to an active local project."),{code:"CLOUD_PROJECT_ARCHIVED"});
     return map(row);
    }
   }
   const id=projectId||randomUUID();
   try{
    const rows=await request(select,{method:"POST",body:{id,owner_id:ownerId,name:name.trim(),description,settings,revision}});
    if(!Array.isArray(rows)||rows.length!==1||rows[0].owner_id!==ownerId||rows[0].id!==id)throw new Error("Cloud project creation returned an invalid record.");
    return map(rows[0]);
   }catch(error){
    if(!projectId)throw error;
    const raced=await request(select+"&id=eq."+encodeURIComponent(projectId)+"&limit=1");
    const row=Array.isArray(raced)?raced[0]:null;
    if(row&&row.owner_id===ownerId&&!row.archived_at){await allowed(ownerId,projectId,"read");return map(row);}
    throw error;
   }
  },
  async list({ownerId,limit=50,offset=0}={}){
   validId(ownerId,"Owner ID");limit=Math.max(1,Math.min(100,Number.isInteger(limit)?limit:50));offset=Math.max(0,Math.min(100000,Number.isInteger(offset)?offset:0));
   const [owned,memberships]=await Promise.all([
    request("projects?select=id,owner_id,name,description,settings,revision,created_at,updated_at,archived_at&owner_id=eq."+encodeURIComponent(ownerId)+"&archived_at=is.null&order=updated_at.desc&limit="+limit+"&offset="+offset),
    request("project_members?select=project_id,role&member_id=eq."+encodeURIComponent(ownerId)+"&order=created_at.desc&limit="+limit+"&offset="+offset)
   ]);
   const ids=[...new Set((Array.isArray(memberships)?memberships:[]).map(x=>x.project_id).filter(x=>UUID.test(x)))];
   let shared=[];
   if(ids.length)shared=await request("projects?select=id,owner_id,name,description,settings,revision,created_at,updated_at,archived_at&id=in.("+ids.map(encodeURIComponent).join(",")+")&archived_at=is.null");
   const rows=[...(Array.isArray(owned)?owned:[]),...(Array.isArray(shared)?shared:[])];
   const unique=[...new Map(rows.map(row=>[row.id,row])).values()].sort((a,b)=>String(b.updated_at).localeCompare(String(a.updated_at))).slice(0,limit);
   // Service-role queries are scoped to projects owned by ownerId or project IDs
   // present in that same user's membership rows. A local SQLite auth row here
   // would prevent recovery after a local database replacement.
   const roleByProject=new Map((Array.isArray(memberships)?memberships:[]).map(row=>[row.project_id,row.role]));
   return unique.map(row=>({...map(row),accessRole:row.owner_id===ownerId?"owner":roleByProject.get(row.id)||null}));
  },
  get,
  getAccess,
  listMembers,
  findAuthUserByEmail,
  mutateMembership,
  recordAudit,
  getWorkspaceDocument,
  saveWorkspaceDocument,
  async update({ownerId,projectId,expectedRevision,name,description,settings}={}){
   const current=await get({ownerId,projectId});if(!current){const e=new Error("Cloud project not found.");e.code="CLOUD_PROJECT_NOT_FOUND";throw e;}
   await allowed(ownerId,projectId,"write");if(!Number.isInteger(expectedRevision)||expectedRevision!==current.revision){const e=new Error("Cloud project revision changed.");e.code="CLOUD_PROJECT_REVISION_CONFLICT";throw e;}
   const patch={revision:expectedRevision+1,updated_at:new Date().toISOString()};
   if(name!==undefined){if(typeof name!=="string"||!name.trim()||name.trim().length>160)throw new Error("Project name must contain 1–160 characters.");patch.name=name.trim();}
   if(description!==undefined){if(typeof description!=="string"||description.length>4000)throw new Error("Project description is too long.");patch.description=description;}
   if(settings!==undefined){if(!settings||typeof settings!=="object"||Array.isArray(settings))throw new Error("Project settings must be an object.");patch.settings=settings;}
   const rows=await request("projects?id=eq."+encodeURIComponent(projectId)+"&revision=eq."+expectedRevision+"&archived_at=is.null",{method:"PATCH",body:patch});
   if(!Array.isArray(rows)||rows.length!==1){const e=new Error("Cloud project revision changed.");e.code="CLOUD_PROJECT_REVISION_CONFLICT";throw e;}return map(rows[0]);
  },
  async archive({ownerId,projectId,expectedRevision}={}){
   const current=await get({ownerId,projectId});if(!current){
    const archived=await request("projects?select=id,owner_id,revision,archived_at&id=eq."+encodeURIComponent(projectId)+"&limit=1");
    const row=Array.isArray(archived)?archived[0]:null;
    if(row?.owner_id===ownerId&&row.archived_at)return{id:projectId,archived:true,revision:Number(row.revision),unchanged:true};
    const e=new Error("Cloud project not found.");e.code="CLOUD_PROJECT_NOT_FOUND";throw e;
   }if(current.ownerId!==ownerId){const e=new Error("Only the project owner can archive this project.");e.code="CLOUD_PROJECT_ACCESS_DENIED";throw e;}await allowed(ownerId,projectId,"write");
   if(expectedRevision!==current.revision){const e=new Error("Cloud project revision changed.");e.code="CLOUD_PROJECT_REVISION_CONFLICT";throw e;}
   const rows=await request("projects?id=eq."+encodeURIComponent(projectId)+"&owner_id=eq."+encodeURIComponent(current.ownerId)+"&revision=eq."+expectedRevision+"&archived_at=is.null",{method:"PATCH",body:{archived_at:new Date().toISOString(),revision:expectedRevision+1,updated_at:new Date().toISOString()}});
   if(!Array.isArray(rows)||rows.length!==1){const e=new Error("Cloud project revision changed.");e.code="CLOUD_PROJECT_REVISION_CONFLICT";throw e;}return{id:projectId,archived:true,revision:Number(rows[0].revision)};
  }
 });
}
