const response=(status,body)=>({status,body});
const errorResponse=(status,code,message)=>response(status,{error:{code,message}});

export function createCorePostgresSeasonOtioApprovalApi({store,repository}={}){
 return Object.freeze({
  async handle({method,path,user,readJson}={}){
   const match=typeof path==="string"?path.match(/^\/api\/core-postgres\/projects\/([^/]+)\/season-otio-approvals(?:\/([^/]+)(?:\/(consume|revoke))?)?$/):null;
   if(!match)return null;
   if(!store||!repository)return errorResponse(503,"CORE_POSTGRES_OTIO_APPROVALS_DISABLED","Durable OTIO approvals are not enabled on this deployment.");
   if(typeof user?.id!=="string"||!user.id)return errorResponse(401,"AUTH_REQUIRED","Sign in to approve or inspect a season conform.");
   let projectId,approvalId=null,transition=null;
   try{
    projectId=decodeURIComponent(match[1]);
    approvalId=match[2]?decodeURIComponent(match[2]):null;
    transition=match[3]||null;
   }catch{return errorResponse(400,"OTIO_APPROVAL_PATH_INVALID","Project or approval identifier is invalid.");}
   if(!projectId||projectId.length>256||(approvalId!==null&&(!approvalId||approvalId.length>256))){
    return errorResponse(400,"OTIO_APPROVAL_PATH_INVALID","Project or approval identifier is invalid.");
   }
   try{
    await repository.ensureActorIdentity(user.id,{email:user.email||user.id+"@supabase.invalid",authSource:"supabase"});
    const project=await repository.getProject(user.id,projectId);
    if(!project)return errorResponse(404,"PROJECT_NOT_FOUND","Project not found.");
    if(method==="GET"&&approvalId===null){
     const approvals=await store.list({actorId:user.id,projectId,limit:50});
     return response(200,{projectId,approvals,backend:"postgres"});
    }
    if(method==="POST"&&approvalId===null){
     const body=await readJson();
     if(!body||typeof body!=="object"||Array.isArray(body))return errorResponse(400,"OTIO_APPROVAL_INPUT_INVALID","An approval request is required.");
     const created=await store.create({
      actorId:user.id,projectId,seriesId:body.seriesId,seasonId:body.seasonId,
      sourceRevisionToken:body.sourceRevisionToken,plan:body.plan,idempotencyKey:body.idempotencyKey
     });
     return response(created.duplicate?200:201,{approval:created.approval,duplicate:created.duplicate,backend:"postgres"});
    }
    if(method==="GET"&&approvalId!==null&&transition===null){
     const approval=await store.get({actorId:user.id,projectId,approvalId});
     return approval?response(200,{approval,backend:"postgres"}):errorResponse(404,"OTIO_APPROVAL_NOT_FOUND","Conform approval not found.");
    }
    if(method==="POST"&&approvalId!==null&&transition==="consume"){
     // Consumption must be committed in the same PostgreSQL transaction as
     // the immutable conform revision. A standalone transition can strand
     // an approved plan without its saved OTIO result.
     return errorResponse(409,"OTIO_APPROVAL_REQUIRES_ATOMIC_APPLY",
      "Conform approvals are consumed only when the approved OTIO revision is persisted. Use the conform apply endpoint.");
    }
    if(method==="POST"&&approvalId!==null&&transition==="revoke"){
     const approval=await store.revoke({actorId:user.id,projectId,approvalId});
     return approval?response(200,{approval,backend:"postgres"}):errorResponse(409,"OTIO_APPROVAL_NOT_REVOCABLE","Approval is missing, already used, revoked or cannot be revoked by this actor.");
    }
    return errorResponse(405,"METHOD_NOT_ALLOWED","Use GET/POST on the approvals collection, GET on an approval, or POST to revoke an unused approval.");
   }catch(error){
    if(error?.code==="42501")return errorResponse(403,"PROJECT_PERMISSION_DENIED","Your project role does not permit this approval operation.");
    if(error?.code==="OTIO_APPROVAL_IDEMPOTENCY_CONFLICT")return errorResponse(409,error.code,error.message);
    if(error instanceof TypeError||error?.code==="22P02")return errorResponse(400,"OTIO_APPROVAL_INPUT_INVALID",error.message||"Approval input is invalid.");
    if(error?.code==="23505")return errorResponse(409,"OTIO_APPROVAL_ALREADY_EXISTS","An approval with this idempotency key already exists.");
    return errorResponse(503,"CORE_POSTGRES_UNAVAILABLE","The PostgreSQL approval ledger is temporarily unavailable.");
   }
  }
 });
}
