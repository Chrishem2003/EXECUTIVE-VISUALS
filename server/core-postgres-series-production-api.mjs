import { CorePostgresPermissionError, WorkspaceRevisionConflictError } from "./core-postgres-project-repository.mjs";

const response=(status,body)=>({status,body});
const errorResponse=(status,code,message,details={})=>response(status,{error:{code,message,...details}});
const requireId=(value,label)=>{
 if(typeof value!=="string"||!value.trim()||value.length>256)throw new TypeError(label+" must be a non-empty identifier of at most 256 characters.");
 return value.trim();
};
function validateSeriesPlan(plan,seriesId){
 if(!plan||typeof plan!=="object"||Array.isArray(plan))throw new TypeError("A series production plan is required.");
 if(plan.schemaVersion!==1)throw new TypeError("Only series production plan schema version 1 is supported.");
 if(plan.id!==seriesId)throw new TypeError("The plan ID must match the series ID in the route.");
 if(typeof plan.title!=="string"||!plan.title.trim()||plan.title.length>180)throw new TypeError("Series title must contain 1–180 characters.");
 if(!Array.isArray(plan.seasons)||plan.seasons.length<1||plan.seasons.length>20)throw new TypeError("A series must contain 1–20 seasons.");
 let episodes=0,scenes=0,shots=0;
 for(const season of plan.seasons){
  if(!season||typeof season!=="object"||typeof season.id!=="string"||!season.id||!Array.isArray(season.episodes))throw new TypeError("Each season must have an ID and an episode list.");
  episodes+=season.episodes.length;
  for(const episode of season.episodes){
   if(!episode||typeof episode!=="object"||typeof episode.id!=="string"||!episode.id||!Array.isArray(episode.scenes))throw new TypeError("Each episode must have an ID and a scene list.");
   scenes+=episode.scenes.length;
   for(const scene of episode.scenes){
    if(!scene||typeof scene!=="object"||typeof scene.id!=="string"||!scene.id||!Array.isArray(scene.shots))throw new TypeError("Each scene must have an ID and a shot list.");
    shots+=scene.shots.length;
   }
  }
 }
 if(episodes<1||episodes>500||scenes>5000||shots>20000)throw new TypeError("The series exceeds the supported limits of 500 episodes, 5,000 scenes or 20,000 shots.");
 const serialized=JSON.stringify(plan);
 if(serialized.length>5*1024*1024)throw new TypeError("A series production plan cannot exceed 5 MiB.");
 return plan;
}

/**
 * Stores Series Producer plans inside the project workspace document, using
 * its existing PostgreSQL row-level security and optimistic revision contract.
 * No SQLite or browser-provided actor identity is involved.
 */
export function createCorePostgresSeriesProductionApi({repository}={}){
 return Object.freeze({
  async handle({method,path,user,readJson}={}){
   const match=typeof path==="string"?path.match(/^\/api\/core-postgres\/projects\/([^/]+)\/series(?:\/([^/]+))?$/):null;
   if(!match)return null;
   if(!repository)return errorResponse(503,"CORE_POSTGRES_SERIES_DISABLED","PostgreSQL series persistence is not enabled.");
   if(typeof user?.id!=="string"||!user.id)return errorResponse(401,"AUTH_REQUIRED","Sign in to access series production.");
   let projectId,seriesId=null;
   try{projectId=decodeURIComponent(match[1]);seriesId=match[2]?decodeURIComponent(match[2]):null;}
   catch{return errorResponse(400,"CORE_POSTGRES_SERIES_PATH_INVALID","Project or series identifier is invalid.");}
   try{
    requireId(projectId,"projectId");
    if(seriesId!==null)requireId(seriesId,"seriesId");
    await repository.ensureActorIdentity(user.id,{email:user.email||user.id+"@supabase.invalid",authSource:"supabase"});
    const project=await repository.getProject(user.id,projectId);
    if(!project)return errorResponse(404,"PROJECT_NOT_FOUND","Project not found.");
    if(method==="GET"&&seriesId!==null){
     const workspace=await repository.readWorkspaceDocument(user.id,projectId);
     const plan=workspace?.document?.seriesProductionPlans?.[seriesId]??null;
     return response(200,{projectId,seriesId,plan,workspaceRevision:workspace?.revision??0,backend:"postgres"});
    }
    if(method==="PUT"&&seriesId!==null){
     const body=await readJson();
     if(!body||typeof body!=="object"||Array.isArray(body))return errorResponse(400,"CORE_POSTGRES_SERIES_INPUT_INVALID","A series plan and expected workspace revision are required.");
     if(!Number.isSafeInteger(body.expectedRevision)||body.expectedRevision<0)return errorResponse(400,"CORE_POSTGRES_SERIES_REVISION_REQUIRED","expectedRevision must be a non-negative integer from the latest workspace read.");
     const plan=validateSeriesPlan(body.plan,seriesId);
     const current=await repository.readWorkspaceDocument(user.id,projectId);
     const currentRevision=current?.revision??0;
     if(currentRevision!==body.expectedRevision){
      throw new WorkspaceRevisionConflictError(body.expectedRevision,currentRevision);
     }
     const document=current?.document&&typeof current.document==="object"&&!Array.isArray(current.document)?current.document:{};
     const seriesProductionPlans={...(document.seriesProductionPlans||{}),[seriesId]:plan};
     const workspace=await repository.saveWorkspaceDocument(user.id,projectId,{...document,seriesProductionPlans,activeSeriesId:seriesId},body.expectedRevision);
     return response(200,{projectId,seriesId,plan:workspace.document.seriesProductionPlans[seriesId],workspaceRevision:workspace.revision,backend:"postgres"});
    }
    return errorResponse(405,"METHOD_NOT_ALLOWED","Use GET or PUT on a project series resource.");
   }catch(error){
    if(error instanceof WorkspaceRevisionConflictError||error?.code==="WORKSPACE_REVISION_CONFLICT"){
     return errorResponse(409,"WORKSPACE_REVISION_CONFLICT",error.message,{expectedRevision:error.expectedRevision,currentRevision:error.currentRevision});
    }
    if(error instanceof CorePostgresPermissionError||error?.code==="CORE_POSTGRES_PERMISSION_DENIED"||error?.code==="42501"){
     return errorResponse(403,"PROJECT_PERMISSION_DENIED","Your project role does not permit this series operation.");
    }
    if(error instanceof TypeError)return errorResponse(400,"CORE_POSTGRES_SERIES_INPUT_INVALID",error.message);
    return errorResponse(503,"CORE_POSTGRES_UNAVAILABLE","The PostgreSQL series store is temporarily unavailable.");
   }
  }
 });
}
