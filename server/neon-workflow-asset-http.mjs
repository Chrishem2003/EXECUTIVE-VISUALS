const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const object=value=>value!==null&&typeof value==="object"&&!Array.isArray(value);
const fail=(status,code,message)=>({status,body:{error:{code,message}}});
const statusForCode=code=>{
 if(code==="WORKFLOW_ASSET_PROJECT_FORBIDDEN"||code==="WORKFLOW_ASSET_NOT_FOUND")return 404;
 if(code==="WORKFLOW_ASSET_UPLOAD_NOT_READY"||code==="WORKFLOW_ASSET_DOWNLOAD_NOT_READY"||
    code==="NEON_WORKFLOW_ASSET_DATABASE_ERROR")return 503;
 if(code==="WORKFLOW_ASSET_SIZE_INVALID")return 413;
 if(code==="NEON_OBJECT_STORAGE_REQUEST_FAILED"||String(code||"").startsWith("NEON_OBJECT_STORAGE_")||code==="NEON_WORKFLOW_ASSET_DATABASE_ERROR")return 503;
 if(String(code||"").startsWith("NEON_OBJECT_"))return 422;
 if(code==="WORKFLOW_ASSET_MEDIA_TYPE_INVALID")return 415;
 if(String(code||"").includes("INVALID")||code==="WORKFLOW_ASSET_CHECKSUM_INVALID")return 400;
 return 500;
};
const messageForCode=code=>{
 const messages={
  WORKFLOW_ASSET_PROJECT_FORBIDDEN:"Project not found or asset permission denied.",
  WORKFLOW_ASSET_NOT_FOUND:"Asset not found.",
  WORKFLOW_ASSET_UPLOAD_NOT_READY:"Private asset uploads are not ready.",
  WORKFLOW_ASSET_DOWNLOAD_NOT_READY:"Private asset downloads are not ready.",
  WORKFLOW_ASSET_SIZE_INVALID:"Asset exceeds the configured upload limit.",
  WORKFLOW_ASSET_MEDIA_TYPE_INVALID:"Asset media type is not supported.",
  WORKFLOW_ASSET_CHECKSUM_INVALID:"A valid SHA-256 checksum is required.",
  NEON_WORKFLOW_ASSET_DATABASE_ERROR:"The durable asset service is temporarily unavailable."
 };
 return messages[code]||"The private workflow asset request could not be completed.";
};

/** Authenticated HTTP adapter. Project membership and storage readiness remain enforced by the upload service. */
export async function handleNeonWorkflowAssetHttp({uploads,method,path,actorId,body,query={}}={}){
 if(!uploads)return fail(503,"NEON_WORKFLOW_ASSET_API_UNAVAILABLE","The durable Neon workflow asset service is not configured.");
 const verb=String(method||"").toUpperCase();
 const pathname=String(path||"");
 const input=object(body)?body:{};
 try{
  if(verb==="GET"&&pathname==="/api/cloud/workflow-assets"){
   const projectId=String(query.projectId||"");
   const limit=query.limit===undefined?50:Number(query.limit);
   const result=await uploads.listAssets({actorId,projectId,limit});
   return {status:200,body:{assets:result.assets,projectId:result.projectId,backend:"neon-postgres"}};
  }
  if(verb==="POST"&&pathname==="/api/cloud/workflow-assets/uploads"){
   if(!object(body))return fail(400,"WORKFLOW_ASSET_REQUEST_INVALID","A JSON upload request is required.");
   const result=await uploads.beginUpload({actorId,projectId:input.projectId,originalName:input.originalName,
    mediaType:input.mediaType,byteSize:input.byteSize,metadata:input.metadata});
   const {objectPath,...safe}=result;
   return {status:201,body:{...safe,backend:"neon-postgres"}};
  }
  const match=pathname.match(/^\/api\/cloud\/workflow-assets\/([0-9a-f-]{36})\/(complete|cancel|download-url)$/i);
  if(!match)return fail(404,"WORKFLOW_ASSET_ROUTE_NOT_FOUND","Workflow asset route not found.");
  const assetId=match[1],action=match[2].toLowerCase();
  if(!UUID.test(assetId))return fail(400,"WORKFLOW_ASSET_ID_INVALID","Asset ID must be a UUID.");
  if(verb!=="POST")return fail(405,"WORKFLOW_ASSET_METHOD_NOT_ALLOWED","Use POST for this workflow asset operation.");
  if(!object(body))return fail(400,"WORKFLOW_ASSET_REQUEST_INVALID","A JSON workflow asset request is required.");
  if(action==="complete"){
   const result=await uploads.completeUpload({actorId,projectId:input.projectId,assetId,originalName:input.originalName,
    mediaType:input.mediaType,byteSize:input.byteSize,sha256:input.sha256});
   return {status:200,body:{...result,backend:"neon-postgres"}};
  }
  if(action==="cancel"){
   const result=await uploads.abortUpload({actorId,projectId:input.projectId,assetId});
   return {status:200,body:{...result,backend:"neon-postgres"}};
  }
  const result=await uploads.getDownloadUrl({actorId,projectId:input.projectId,assetId});
  return {status:200,body:{...result,backend:"neon-postgres"}};
 }catch(error){
  const code=String(error?.code||"NEON_WORKFLOW_ASSET_REQUEST_FAILED").slice(0,100);
  return fail(statusForCode(code),code,messageForCode(code));
 }
}
