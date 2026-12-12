const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const object=value=>value!==null&&typeof value==="object"&&!Array.isArray(value);
const fail=(status,code,message)=>({status,body:{error:{code,message}}});
function statusFor(code){
 if(code==="WORKFLOW_ASSET_PROJECT_FORBIDDEN"||code==="WORKFLOW_ASSET_NOT_FOUND")return 404;
 if(code==="WORKFLOW_ASSET_UPLOAD_NOT_READY"||code==="WORKFLOW_ASSET_DOWNLOAD_NOT_READY"||code==="NEON_WORKFLOW_ASSET_DATABASE_ERROR")return 503;
 if(code==="WORKFLOW_ASSET_IDEMPOTENCY_CONFLICT")return 409;
 if(String(code||"").includes("INVALID")||String(code||"").includes("REQUIRED"))return 400;
 return 500;
}
function publicMessage(code){
 const messages={
  WORKFLOW_ASSET_PROJECT_FORBIDDEN:"Project not found or asset permission denied.",
  WORKFLOW_ASSET_NOT_FOUND:"Asset not found.",
  WORKFLOW_ASSET_UPLOAD_NOT_READY:"Private workflow asset upload is not ready for this staging environment.",
  WORKFLOW_ASSET_DOWNLOAD_NOT_READY:"Private workflow asset download is not ready for this staging environment.",
  NEON_WORKFLOW_ASSET_DATABASE_ERROR:"The private workflow asset service is temporarily unavailable."
 };
 return messages[code]||"The private workflow asset request could not be completed.";
}

/** Authenticated HTTP adapter for the durable Neon private workflow asset registry. */
export async function handleNeonWorkflowAssetUploadHttp({service,method,path,actorId,body,query={}}={}){
 const verb=String(method||"").toUpperCase(),pathname=String(path||""),input=object(body)?body:{};
 if(!/^\/api\/workflow-assets(?:\/|$)/.test(pathname))return null;
 if(!UUID.test(String(actorId||"")))return fail(401,"AUTH_REQUIRED","Sign in to manage workflow assets.");
 if(!service)return fail(503,"NEON_WORKFLOW_ASSET_UPLOAD_UNAVAILABLE","The durable Neon private asset service is not configured. No local asset fallback was attempted.");
 try{
  if(verb==="POST"&&pathname==="/api/workflow-assets/uploads"){
   if(!object(body))return fail(400,"WORKFLOW_ASSET_REQUEST_INVALID","A JSON upload request is required.");
   const result=await service.beginUpload({actorId,projectId:input.projectId,originalName:input.originalName,mediaType:input.mediaType,byteSize:input.byteSize,metadata:input.metadata});
   return{status:201,body:{...result,backend:"neon-postgres"}};
  }
  const complete=pathname.match(/^\/api\/workflow-assets\/([0-9a-f-]{36})\/complete$/i);
  if(complete){
   if(verb!=="POST")return fail(405,"WORKFLOW_ASSET_METHOD_NOT_ALLOWED","Use POST to complete an upload.");
   if(!object(body))return fail(400,"WORKFLOW_ASSET_REQUEST_INVALID","A JSON upload receipt is required.");
   if(!UUID.test(complete[1]))return fail(400,"WORKFLOW_ASSET_ID_INVALID","Asset identifier is invalid.");
   const result=await service.completeUpload({actorId,projectId:input.projectId,assetId:complete[1],originalName:input.originalName,mediaType:input.mediaType,byteSize:input.byteSize,sha256:input.sha256});
   return{status:200,body:{...result,backend:"neon-postgres"}};
  }
  const download=pathname.match(/^\/api\/workflow-assets\/([0-9a-f-]{36})\/download$/i);
  if(download){
   if(verb!=="GET")return fail(405,"WORKFLOW_ASSET_METHOD_NOT_ALLOWED","Use GET to request a private download URL.");
   if(!UUID.test(download[1]))return fail(400,"WORKFLOW_ASSET_ID_INVALID","Asset identifier is invalid.");
   const result=await service.getDownloadUrl({actorId,projectId:String(query.projectId||""),assetId:download[1]});
   return{status:200,body:{...result,backend:"neon-postgres"}};
  }
  const abort=pathname.match(/^\/api\/workflow-assets\/([0-9a-f-]{36})\/abort$/i);
  if(abort){
   if(verb!=="POST")return fail(405,"WORKFLOW_ASSET_METHOD_NOT_ALLOWED","Use POST to abort an upload.");
   if(!object(body))return fail(400,"WORKFLOW_ASSET_REQUEST_INVALID","A JSON abort request is required.");
   if(!UUID.test(abort[1]))return fail(400,"WORKFLOW_ASSET_ID_INVALID","Asset identifier is invalid.");
   const result=await service.abortUpload({actorId,projectId:input.projectId,assetId:abort[1]});
   return{status:200,body:{...result,backend:"neon-postgres"}};
  }
  return fail(404,"WORKFLOW_ASSET_ROUTE_NOT_FOUND","Workflow asset route not found.");
 }catch(err){
  const code=String(err?.code||"WORKFLOW_ASSET_REQUEST_FAILED").slice(0,100);
  return fail(statusFor(code),code,publicMessage(code));
 }
}
