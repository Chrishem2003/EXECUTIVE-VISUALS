import { CorePostgresPermissionError, WorkspaceRevisionConflictError } from "./core-postgres-project-repository.mjs";

const response=(status,body)=>({status,body});
const errorResponse=(status,code,message,details={})=>response(status,{error:{code,message,...details}});
const requireId=(value,label)=>{
 if(typeof value!=="string"||!value.trim()||value.length>256)throw new TypeError(label+" must be a non-empty identifier of at most 256 characters.");
 return value.trim();
};
function validateTimeline(timeline,timelineId,projectId){
 if(!timeline||typeof timeline!=="object"||Array.isArray(timeline))throw new TypeError("A timeline document is required.");
 if(timeline.id!==timelineId)throw new TypeError("Timeline ID must match the route.");
 if(timeline.projectId!==projectId)throw new TypeError("Timeline project ID must match the authorized project.");
 if(typeof timeline.name!=="string"||!timeline.name.trim()||timeline.name.length>240)throw new TypeError("Timeline name must contain 1–240 characters.");
 if(!Array.isArray(timeline.tracks)||timeline.tracks.length>100)throw new TypeError("Timeline must contain at most 100 tracks.");
 if(!Array.isArray(timeline.markers)||timeline.markers.length>20000)throw new TypeError("Timeline must contain at most 20,000 markers.");
 const serialized=JSON.stringify(timeline);
 if(serialized.length>10*1024*1024)throw new TypeError("Timeline document cannot exceed 10 MiB.");
 return timeline;
}

/** Durable, tenant-scoped timeline document storage on the existing PostgreSQL workspace row. */
export function createCorePostgresTimelineApi({repository}={}){
 return Object.freeze({
  async handle({method,path,user,readJson}={}){
   const match=typeof path==="string"?path.match(/^\/api\/core-postgres\/projects\/([^/]+)\/timelines(?:\/([^/]+))?$/):null;
   if(!match)return null;
   if(!repository)return errorResponse(503,"CORE_POSTGRES_TIMELINES_DISABLED","PostgreSQL timeline persistence is not enabled.");
   if(typeof user?.id!=="string"||!user.id)return errorResponse(401,"AUTH_REQUIRED","Sign in to access project timelines.");
   let projectId,timelineId=null;
   try{
    projectId=decodeURIComponent(match[1]);timelineId=match[2]?decodeURIComponent(match[2]):null;
    requireId(projectId,"projectId");if(timelineId!==null)requireId(timelineId,"timelineId");
   }catch(error){return errorResponse(400,"CORE_POSTGRES_TIMELINE_PATH_INVALID",error.message||"Project or timeline identifier is invalid.");}
   try{
    await repository.ensureActorIdentity(user.id,{email:user.email||user.id+"@supabase.invalid",authSource:"supabase"});
    const project=await repository.getProject(user.id,projectId);
    if(!project)return errorResponse(404,"PROJECT_NOT_FOUND","Project not found.");
    if(method==="GET"){
     const workspace=await repository.readWorkspaceDocument(user.id,projectId);
     const documents=workspace?.document?.timelineDocuments||{};
     if(timelineId===null){
      const timelines=Object.values(documents).filter(item=>item&&typeof item==="object").sort((a,b)=>String(b.updatedAt||"").localeCompare(String(a.updatedAt||"")));
      return response(200,{projectId,timelines,workspaceRevision:workspace?.revision??0,backend:"postgres"});
     }
     return response(200,{projectId,timelineId,timeline:documents[timelineId]??null,workspaceRevision:workspace?.revision??0,backend:"postgres"});
    }
    if(method==="PUT"&&timelineId!==null){
     const body=await readJson();
     if(!body||typeof body!=="object"||Array.isArray(body)||!Number.isSafeInteger(body.expectedWorkspaceRevision)||body.expectedWorkspaceRevision<0){
      return errorResponse(400,"CORE_POSTGRES_TIMELINE_REVISION_REQUIRED","A timeline and expectedWorkspaceRevision from the latest workspace read are required.");
     }
     const timeline=validateTimeline(body.timeline,timelineId,projectId);
     const current=await repository.readWorkspaceDocument(user.id,projectId);
     const currentRevision=current?.revision??0;
     if(currentRevision!==body.expectedWorkspaceRevision)throw new WorkspaceRevisionConflictError(body.expectedWorkspaceRevision,currentRevision);
     const document=current?.document&&typeof current.document==="object"&&!Array.isArray(current.document)?current.document:{};
     const prior=document.timelineDocuments?.[timelineId];
     const nextTimeline={...timeline,revision:Number.isSafeInteger(prior?.revision)?prior.revision+1:1,updatedAt:new Date().toISOString()};
     const timelineDocuments={...(document.timelineDocuments||{}),[timelineId]:nextTimeline};
     const workspace=await repository.saveWorkspaceDocument(user.id,projectId,{...document,timelineDocuments},body.expectedWorkspaceRevision);
     return response(200,{projectId,timelineId,timeline:workspace.document.timelineDocuments[timelineId],workspaceRevision:workspace.revision,backend:"postgres"});
    }
    return errorResponse(405,"METHOD_NOT_ALLOWED",timelineId===null?"Use GET to list project timelines.":"Use GET or PUT on a project timeline.");
   }catch(error){
    if(error instanceof WorkspaceRevisionConflictError||error?.code==="WORKSPACE_REVISION_CONFLICT"){
     return errorResponse(409,"WORKSPACE_REVISION_CONFLICT",error.message,{expectedRevision:error.expectedRevision,currentRevision:error.currentRevision});
    }
    if(error instanceof CorePostgresPermissionError||error?.code==="CORE_POSTGRES_PERMISSION_DENIED"||error?.code==="42501"){
     return errorResponse(403,"PROJECT_PERMISSION_DENIED","Your project role does not permit this timeline operation.");
    }
    if(error instanceof TypeError)return errorResponse(400,"CORE_POSTGRES_TIMELINE_INPUT_INVALID",error.message);
    return errorResponse(503,"CORE_POSTGRES_UNAVAILABLE","The PostgreSQL timeline store is temporarily unavailable.");
   }
  }
 });
}
