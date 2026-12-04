const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const object=value=>value!==null&&typeof value==="object"&&!Array.isArray(value);
const fail=(status,code,message)=>({status,body:{error:{code,message}}});
function statusFor(code){
 if(code==="WORKFLOW_ASSET_PROJECT_FORBIDDEN"||code==="WORKFLOW_ASSET_MEDIA_SOURCE_NOT_FOUND")return 404;
 if(code==="WORKFLOW_ASSET_MEDIA_QUEUE_LIMIT")return 429;
 if(code==="WORKFLOW_ASSET_MEDIA_IDEMPOTENCY_CONFLICT")return 409;
 if(code==="NEON_WORKFLOW_ASSET_MEDIA_DATABASE_ERROR")return 503;
 if(String(code||"").includes("INVALID")||code==="WORKFLOW_ASSET_MEDIA_OPERATION_UNSUPPORTED")return 400;
 return 500;
}
function publicMessage(code){
 const messages={
  WORKFLOW_ASSET_PROJECT_FORBIDDEN:"Project not found or media permission denied.",
  WORKFLOW_ASSET_MEDIA_SOURCE_NOT_FOUND:"Source asset not found in this project.",
  WORKFLOW_ASSET_MEDIA_QUEUE_LIMIT:"Your project already has the maximum number of active media jobs.",
  WORKFLOW_ASSET_MEDIA_IDEMPOTENCY_CONFLICT:"This media request key was already used with different settings.",
  WORKFLOW_ASSET_MEDIA_OPERATION_UNSUPPORTED:"This media operation is not enabled.",
  NEON_WORKFLOW_ASSET_MEDIA_DATABASE_ERROR:"The media job service is temporarily unavailable."
 };
 return messages[code]||"The media job request could not be completed.";
}

/** Authenticated HTTP adapter for bounded, tenant-scoped local media jobs. */
export async function handleNeonWorkflowAssetMediaHttp({service,method,path,actorId,body,query={}}={}){
 if(!service)return fail(503,"NEON_WORKFLOW_ASSET_MEDIA_API_UNAVAILABLE","The Neon workflow media service is not configured.");
 const verb=String(method||"").toUpperCase(),pathname=String(path||""),input=object(body)?body:{};
 try{
  if(verb==="GET"&&pathname==="/api/cloud/workflow-assets/media-jobs"){
   const projectId=String(query.projectId||""),limit=query.limit===undefined?50:Number(query.limit);
   const result=await service.list({actorId,projectId,limit});
   return{status:200,body:{...result,backend:"neon-postgres"}};
  }
  const enqueue=pathname.match(/^\/api\/cloud\/workflow-assets\/([0-9a-f-]{36})\/media-jobs$/i);
  if(enqueue){
   if(verb!=="POST")return fail(405,"WORKFLOW_ASSET_MEDIA_METHOD_NOT_ALLOWED","Use POST to enqueue a media job.");
   if(!object(body))return fail(400,"WORKFLOW_ASSET_MEDIA_REQUEST_INVALID","A JSON media job request is required.");
   if(!UUID.test(enqueue[1]))return fail(400,"WORKFLOW_ASSET_MEDIA_ID_INVALID","Source asset ID must be a UUID.");
   const result=await service.enqueue({actorId,projectId:input.projectId,sourceAssetId:enqueue[1],
    jobType:input.jobType,input:input.input,idempotencyKey:input.idempotencyKey});
   return{status:202,body:{...result,backend:"neon-postgres"}};
  }
  const cancel=pathname.match(/^\/api\/cloud\/workflow-assets\/media-jobs\/([0-9a-f-]{36})\/cancel$/i);
  if(cancel){
   if(verb!=="POST")return fail(405,"WORKFLOW_ASSET_MEDIA_METHOD_NOT_ALLOWED","Use POST to cancel a media job.");
   if(!object(body))return fail(400,"WORKFLOW_ASSET_MEDIA_REQUEST_INVALID","A JSON media job request is required.");
   if(!UUID.test(cancel[1]))return fail(400,"WORKFLOW_ASSET_MEDIA_ID_INVALID","Media job ID must be a UUID.");
   const result=await service.cancel({actorId,projectId:input.projectId,jobId:cancel[1]});
   return{status:200,body:{...result,backend:"neon-postgres"}};
  }
  return fail(404,"WORKFLOW_ASSET_MEDIA_ROUTE_NOT_FOUND","Workflow asset media route not found.");
 }catch(error){
  const code=String(error?.code||"NEON_WORKFLOW_ASSET_MEDIA_REQUEST_FAILED").slice(0,100);
  return fail(statusFor(code),code,publicMessage(code));
 }
}
