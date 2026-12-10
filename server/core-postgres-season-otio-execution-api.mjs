const response=(status,body)=>({status,body});
const errorResponse=(status,code,message)=>response(status,{error:{code,message}});
const MAX_OTIO_SNAPSHOT_BYTES=20*1024*1024;
function validateImportedTimelineEnvelope(timeline){
 return Boolean(timeline&&typeof timeline==="object"&&!Array.isArray(timeline)
  &&timeline.OTIO_SCHEMA==="Timeline.1"
  &&timeline.tracks&&typeof timeline.tracks==="object"&&!Array.isArray(timeline.tracks)
  &&timeline.tracks.OTIO_SCHEMA==="Stack.1"
  &&Array.isArray(timeline.tracks.children)
  &&timeline.tracks.children.every(track=>track&&typeof track==="object"&&!Array.isArray(track)
   &&/^Track\.\d+$/.test(track.OTIO_SCHEMA)&&Array.isArray(track.children)
   &&track.children.every(child=>child&&typeof child==="object"&&!Array.isArray(child)
    &&/^[A-Za-z][A-Za-z0-9]*\.\d+$/.test(child.OTIO_SCHEMA))));
}
function validateImportedTimelineSize(timeline){
 let serialized;
 try{serialized=JSON.stringify(timeline);}catch{
  return false;
 }
 return typeof serialized==="string"&&Buffer.byteLength(serialized,"utf8")<=MAX_OTIO_SNAPSHOT_BYTES;
}
const statuses={
 OTIO_PROJECT_FORBIDDEN:403,OTIO_APPROVAL_NOT_FOUND:404,OTIO_AUTHORITATIVE_SEASON_NOT_FOUND:404,
 OTIO_APPROVAL_ACTOR_MISMATCH:403,OTIO_APPROVAL_NOT_CONSUMABLE:409,OTIO_APPROVAL_SCOPE_MISMATCH:409,
 OTIO_APPROVAL_STALE:409,OTIO_SOURCE_REVISION_MISMATCH:409,OTIO_CONFORM_PLAN_BLOCKED:409,
 OTIO_APPROVAL_PLAN_MISMATCH:409,OTIO_APPROVED_ACTION_SET_MISMATCH:409,OTIO_REVISION_PARENT_CONFLICT:409,
 OTIO_REVISION_IDEMPOTENCY_CONFLICT:409,OTIO_APPROVAL_IDEMPOTENCY_CONFLICT:409,
 OTIO_REVISION_HISTORY_LIMIT_EXCEEDED:409
};
export function createCorePostgresSeasonOtioConformExecutionApi({service,revisionStore,repository}={}){
 return Object.freeze({
  async handle({method,path,user,readJson}={}){
   const applyMatch=typeof path==="string"?path.match(/^\/api\/core-postgres\/projects\/([^/]+)\/series\/([^/]+)\/seasons\/([^/]+)\/otio-conform\/apply$/):null;
   const revisionsMatch=typeof path==="string"?path.match(/^\/api\/core-postgres\/projects\/([^/]+)\/series\/([^/]+)\/seasons\/([^/]+)\/otio-conform\/revisions(?:\/([^/]+))?$/):null;
   const latestVerifiedMatch=typeof path==="string"?path.match(/^\/api\/core-postgres\/projects\/([^/]+)\/series\/([^/]+)\/seasons\/([^/]+)\/otio-conform\/revisions\/latest-verified$/):null;
   if(!applyMatch&&!revisionsMatch&&!latestVerifiedMatch)return null;
   if(!service||!revisionStore||!repository)return errorResponse(503,"CORE_POSTGRES_OTIO_EXECUTION_DISABLED","Approved OTIO conform execution is not enabled.");
   if(typeof user?.id!=="string"||!user.id)return errorResponse(401,"AUTH_REQUIRED","Sign in to access season conform revisions.");
   let projectId,seriesId,seasonId,revisionId=null;
   try{
    const match=applyMatch||revisionsMatch||latestVerifiedMatch;
    projectId=decodeURIComponent(match[1]);seriesId=decodeURIComponent(match[2]);seasonId=decodeURIComponent(match[3]);revisionId=match[4]?decodeURIComponent(match[4]):null;
    for(const [value,label] of [[projectId,"projectId"],[seriesId,"seriesId"],[seasonId,"seasonId"]]){
     if(!value||value.length>256)throw new TypeError(label+" is invalid.");
    }
   }catch(error){return errorResponse(400,"OTIO_EXECUTION_PATH_INVALID",error.message||"Project, series or season identifier is invalid.");}
   try{
    await repository.ensureActorIdentity(user.id,{email:user.email||user.id+"@supabase.invalid",authSource:"supabase"});
    const project=await repository.getProject(user.id,projectId);
    if(!project)return errorResponse(404,"PROJECT_NOT_FOUND","Project not found.");
    if(latestVerifiedMatch&&method==="GET"){
     if(typeof revisionStore.getLatestVerified!=="function")return errorResponse(503,"OTIO_VERIFIED_RECOVERY_UNAVAILABLE","Verified OTIO recovery is not enabled.");
     const latest=await revisionStore.getLatestVerified({actorId:user.id,projectId,seriesId,seasonId});
     return response(200,{projectId,seriesId,seasonId,integrity:latest.integrity,revision:latest.revision,backend:"postgres"});
    }
    if(revisionsMatch&&method==="GET"&&revisionId){
     const revision=await revisionStore.get({actorId:user.id,projectId,revisionId});
     if(!revision||revision.seriesId!==seriesId||revision.seasonId!==seasonId)return errorResponse(404,"OTIO_REVISION_NOT_FOUND","Conform revision not found.");
     return response(200,{projectId,seriesId,seasonId,revision,backend:"postgres"});
    }
    if(revisionsMatch&&method==="GET"){
     const revisions=await revisionStore.list({actorId:user.id,projectId,seriesId,seasonId,limit:50});
     return response(200,{projectId,seriesId,seasonId,revisions,backend:"postgres"});
    }
    if(applyMatch&&method==="POST"){
     const body=await readJson();
     if(!body||typeof body!=="object"||Array.isArray(body))return errorResponse(400,"OTIO_EXECUTION_INPUT_INVALID","An approved conform application request is required.");
     if(body.expectedParentRevisionId!==undefined&&body.expectedParentRevisionId!==null
       &&(typeof body.expectedParentRevisionId!=="string"||!body.expectedParentRevisionId.trim()||body.expectedParentRevisionId.length>256)){
      return errorResponse(400,"OTIO_EXECUTION_INPUT_INVALID","expectedParentRevisionId must be a revision ID or null.");
     }
     if(!validateImportedTimelineEnvelope(body.importedTimeline)){
      return errorResponse(400,"OTIO_EXECUTION_INPUT_INVALID","A valid Timeline.1 document with a Stack.1 tracks container is required.");
     }
     if(!validateImportedTimelineSize(body.importedTimeline)){
      return errorResponse(413,"OTIO_TIMELINE_TOO_LARGE","The imported OTIO timeline exceeds the 20 MiB snapshot limit or cannot be serialized.");
     }
     const result=await service.apply({
      actorId:user.id,projectId,seriesId,seasonId,approvalId:body.approvalId,
      importedTimeline:body.importedTimeline,expectedParentRevisionId:body.expectedParentRevisionId??null,
      idempotencyKey:body.idempotencyKey
     });
     return response(result.duplicate?200:201,{...result,backend:"postgres"});
    }
    return errorResponse(405,"METHOD_NOT_ALLOWED",revisionsMatch||latestVerifiedMatch?"Use GET to list revisions, retrieve one revision or retrieve the latest verified revision.":"Use POST to apply an approved conform.");
   }catch(error){
    if(error?.code==="42501")return errorResponse(403,"PROJECT_PERMISSION_DENIED","Your project role does not permit this operation.");
    if(error instanceof TypeError)return errorResponse(400,"OTIO_EXECUTION_INPUT_INVALID",error.message);
    if(statuses[error?.code])return errorResponse(statuses[error.code],error.code,error.message);
    return errorResponse(503,"CORE_POSTGRES_UNAVAILABLE","The PostgreSQL conform service is temporarily unavailable.");
   }
  }
 });
}
