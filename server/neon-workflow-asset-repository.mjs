const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const HASH=/^[a-f0-9]{64}$/i;
const object=value=>value!==null&&typeof value==="object"&&!Array.isArray(value);
const fail=(message,code)=>Object.assign(new Error(message),{code});
function id(value,label){if(!UUID.test(String(value||"")))throw new Error(label+" must be a UUID.");return value;}
function text(value,label,max){if(typeof value!=="string"||!value.trim()||value.length>max)throw new Error(label+" is required and bounded.");return value;}
function metadata(value){if(!object(value)||Buffer.byteLength(JSON.stringify(value),"utf8")>8192)throw new Error("Workflow asset metadata must be a JSON object no larger than 8 KiB.");return value;}

export function createNeonWorkflowAssetRepository({pool,storage=null}={}){
 if(!pool||typeof pool.query!=="function")throw new Error("Neon workflow asset repository requires a PostgreSQL pool.");
 async function query(sql,values=[]){
  try{return await pool.query(sql,values);}
  catch(error){throw fail(String(error?.message||"Neon workflow asset request failed.").slice(0,300),"NEON_WORKFLOW_ASSET_DATABASE_ERROR");}
 }
 return Object.freeze({
  async checkReadiness(){
   const result=await query(`select
    to_regclass('executive_visuals.workflow_assets') is not null as table_ready,
    to_regprocedure('executive_visuals.register_workflow_asset_v1(uuid,uuid,uuid,text,text,bigint,text,text,jsonb)') is not null as register_ready,
    to_regprocedure('executive_visuals.get_workflow_asset_v1(uuid,uuid,uuid)') is not null as get_ready,
    to_regprocedure('executive_visuals.quarantine_workflow_asset_v1(uuid,uuid,uuid,text)') is not null as quarantine_ready,
    to_regprocedure('executive_visuals.reserve_workflow_asset_upload_v1(uuid,uuid,uuid,text,text,bigint,text,jsonb,integer)') is not null as reserve_upload_ready,
    to_regprocedure('executive_visuals.complete_workflow_asset_upload_v1(uuid,uuid,uuid,text,text,bigint,text,text)') is not null as complete_upload_ready,
    to_regprocedure('executive_visuals.cancel_workflow_asset_upload_v1(uuid,uuid,uuid)') is not null as cancel_upload_ready,
    to_regprocedure('executive_visuals.claim_workflow_asset_upload_cleanup_v1(uuid,integer,integer)') is not null as claim_cleanup_ready,
    to_regprocedure('executive_visuals.complete_workflow_asset_upload_cleanup_v1(uuid,uuid,uuid)') is not null as complete_cleanup_ready,
    to_regprocedure('executive_visuals.retry_workflow_asset_upload_cleanup_v1(uuid,uuid,uuid,text)') is not null as retry_cleanup_ready,
    to_regprocedure('executive_visuals.list_workflow_assets_v1(uuid,uuid,integer)') is not null as list_assets_ready,
    to_regprocedure('executive_visuals.claim_workflow_asset_object_cleanup_v1(text,integer,integer)') is not null as claim_object_cleanup_ready,
    to_regprocedure('executive_visuals.complete_workflow_asset_object_cleanup_v1(uuid,text,uuid)') is not null as complete_object_cleanup_ready,
    to_regprocedure('executive_visuals.retry_workflow_asset_object_cleanup_v1(uuid,text,uuid,text)') is not null as retry_object_cleanup_ready,
    to_regprocedure('executive_visuals.enqueue_workflow_asset_object_cleanup_v1(uuid,uuid,text,text)') is not null as enqueue_object_cleanup_ready,
    CASE WHEN EXISTS (SELECT 1 FROM pg_roles WHERE rolname='executive_visuals_worker_login')
      THEN has_schema_privilege('executive_visuals_worker_login','executive_visuals','USAGE')
       AND has_function_privilege('executive_visuals_worker_login',to_regprocedure('executive_visuals.claim_workflow_asset_upload_cleanup_v1(uuid,integer,integer)'),'EXECUTE')
       AND has_function_privilege('executive_visuals_worker_login',to_regprocedure('executive_visuals.complete_workflow_asset_upload_cleanup_v1(uuid,uuid,uuid)'),'EXECUTE')
       AND has_function_privilege('executive_visuals_worker_login',to_regprocedure('executive_visuals.retry_workflow_asset_upload_cleanup_v1(uuid,uuid,uuid,text)'),'EXECUTE')
       AND has_function_privilege('executive_visuals_worker_login',to_regprocedure('executive_visuals.claim_workflow_asset_object_cleanup_v1(text,integer,integer)'),'EXECUTE')
       AND has_function_privilege('executive_visuals_worker_login',to_regprocedure('executive_visuals.complete_workflow_asset_object_cleanup_v1(uuid,text,uuid)'),'EXECUTE')
       AND has_function_privilege('executive_visuals_worker_login',to_regprocedure('executive_visuals.retry_workflow_asset_object_cleanup_v1(uuid,text,uuid,text)'),'EXECUTE')
       AND has_function_privilege('executive_visuals_worker_login',to_regprocedure('executive_visuals.enqueue_workflow_asset_object_cleanup_v1(uuid,uuid,text,text)'),'EXECUTE')
      ELSE false END AS cleanup_worker_privileges_ready,
    CASE WHEN EXISTS (SELECT 1 FROM pg_roles WHERE rolname='executive_visuals_worker_login')
      THEN has_table_privilege('executive_visuals_worker_login','executive_visuals.workflow_asset_upload_intents','SELECT')
       OR has_table_privilege('executive_visuals_worker_login','executive_visuals.workflow_asset_upload_intents','DELETE')
       OR has_table_privilege('executive_visuals_worker_login','executive_visuals.workflow_asset_object_cleanup','SELECT')
       OR has_table_privilege('executive_visuals_worker_login','executive_visuals.workflow_asset_object_cleanup','DELETE')
      ELSE true END AS cleanup_worker_table_access`);
   const row=result.rows?.[0]||{};
   const schemaReady=row.table_ready===true&&row.register_ready===true&&row.get_ready===true&&row.quarantine_ready===true&&row.reserve_upload_ready===true&&row.complete_upload_ready===true&&row.cancel_upload_ready===true&&row.claim_cleanup_ready===true&&row.complete_cleanup_ready===true&&row.retry_cleanup_ready===true&&row.list_assets_ready===true&&row.claim_object_cleanup_ready===true&&row.complete_object_cleanup_ready===true&&row.retry_object_cleanup_ready===true&&row.enqueue_object_cleanup_ready===true;
   return Object.freeze({configured:true,ready:schemaReady,schemaReady,cleanupWorkerReady:schemaReady&&row.cleanup_worker_privileges_ready===true&&row.cleanup_worker_table_access===false,roleKind:"rpc"});
  },
  async register({assetId,ownerId,projectId,objectPath,mediaType,byteSize,sha256,originalName,metadata:details={}}={}){
   id(assetId,"Asset ID");id(ownerId,"Owner ID");id(projectId,"Project ID");
   text(objectPath,"Private object path",1024);
   if(!objectPath.startsWith(ownerId+"/"+projectId+"/"+assetId+"/")||objectPath.includes(String.fromCharCode(92))||
      objectPath.split("/").some(part=>!part||part==="."||part===".."||!/^[A-Za-z0-9._-]{1,180}$/.test(part))){
    throw new Error("Private object path must be scoped to owner/project/asset identity and contain only safe path segments.");
   }
   text(mediaType,"Media type",100);
   if(!Number.isSafeInteger(byteSize)||byteSize<1||byteSize>262144000)throw new Error("Workflow asset byte size is outside the 250 MiB limit.");
   if(!HASH.test(String(sha256||"")))throw new Error("Workflow asset SHA-256 is invalid.");
   text(originalName,"Original filename",240);metadata(details);
   if(typeof storage?.verifyObject!=="function")throw fail("Private object verification is required before workflow asset registration.","NEON_WORKFLOW_ASSET_STORAGE_NOT_CONFIGURED");
   await storage.verifyObject(objectPath,{expectedSize:byteSize,expectedSha256:sha256.toLowerCase(),contentType:mediaType,
    expectedMetadata:{ownerId,projectId,assetId,expectedSize:byteSize}});
   const result=await query("select * from executive_visuals.register_workflow_asset_v1($1::uuid,$2::uuid,$3::uuid,$4,$5,$6::bigint,$7,$8,$9::jsonb)",
    [assetId,ownerId,projectId,objectPath,mediaType,byteSize,sha256.toLowerCase(),originalName,JSON.stringify(details)]);
   const row=result.rows?.[0];
   if(!row||row.asset_id!==assetId||typeof row.replayed!=="boolean")throw fail("Neon workflow asset registration returned an invalid receipt.","NEON_WORKFLOW_ASSET_INVALID_RECEIPT");
   return Object.freeze({assetId:row.asset_id,replayed:row.replayed});
  },
  async reserveUpload({assetId,ownerId,projectId,objectPath,mediaType,byteSize,originalName,metadata:details={},ttlSeconds=300}={}){
   id(assetId,"Asset ID");id(ownerId,"Owner ID");id(projectId,"Project ID");
   text(objectPath,"Private object path",1024);text(mediaType,"Media type",100);text(originalName,"Original filename",240);metadata(details);
   if(!objectPath.startsWith(ownerId+"/"+projectId+"/"+assetId+"/")||objectPath.includes(String.fromCharCode(92))||
     objectPath.split("/").some(part=>!part||part==="."||part===".."||!/^[A-Za-z0-9._-]{1,180}$/.test(part)))
    throw new Error("Private object path must be scoped to owner/project/asset identity and contain only safe path segments.");
   if(!Number.isSafeInteger(byteSize)||byteSize<1||byteSize>262144000)throw new Error("Workflow asset byte size is outside the 250 MiB limit.");
   if(!Number.isInteger(ttlSeconds)||ttlSeconds<30||ttlSeconds>900)throw new Error("Workflow asset upload reservation TTL is invalid.");
   const result=await query("select * from executive_visuals.reserve_workflow_asset_upload_v1($1::uuid,$2::uuid,$3::uuid,$4,$5,$6::bigint,$7,$8::jsonb,$9::integer)",
    [assetId,ownerId,projectId,objectPath,mediaType,byteSize,originalName,JSON.stringify(details),ttlSeconds]);
   const row=result.rows?.[0];
   if(!row||row.asset_id!==assetId||row.object_path!==objectPath||!row.expires_at||typeof row.replayed!=="boolean")
    throw fail("Neon workflow asset upload reservation returned an invalid receipt.","NEON_WORKFLOW_ASSET_INVALID_RECEIPT");
   return Object.freeze({assetId:row.asset_id,objectPath:row.object_path,expiresAt:row.expires_at,replayed:row.replayed});
  },
  async completeUpload({assetId,ownerId,projectId,objectPath,mediaType,byteSize,sha256,originalName}={}){
   id(assetId,"Asset ID");id(ownerId,"Owner ID");id(projectId,"Project ID");
   text(objectPath,"Private object path",1024);text(mediaType,"Media type",100);text(originalName,"Original filename",240);
   if(!Number.isSafeInteger(byteSize)||byteSize<1||byteSize>262144000)throw new Error("Workflow asset byte size is outside the 250 MiB limit.");
   if(!HASH.test(String(sha256||"")))throw new Error("Workflow asset SHA-256 is invalid.");
   if(typeof storage?.verifyObject!=="function")throw fail("Private object verification is required before workflow asset registration.","NEON_WORKFLOW_ASSET_STORAGE_NOT_CONFIGURED");
   await storage.verifyObject(objectPath,{expectedSize:byteSize,expectedSha256:sha256.toLowerCase(),contentType:mediaType,
    expectedMetadata:{ownerId,projectId,assetId,expectedSize:byteSize}});
   const result=await query("select * from executive_visuals.complete_workflow_asset_upload_v1($1::uuid,$2::uuid,$3::uuid,$4,$5,$6::bigint,$7,$8)",
    [assetId,ownerId,projectId,objectPath,mediaType,byteSize,sha256.toLowerCase(),originalName]);
   const row=result.rows?.[0];
   if(!row||row.asset_id!==assetId||typeof row.replayed!=="boolean")
    throw fail("Neon workflow asset upload completion returned an invalid receipt.","NEON_WORKFLOW_ASSET_INVALID_RECEIPT");
   return Object.freeze({assetId:row.asset_id,replayed:row.replayed,state:"ready"});
  },
  async cancelUpload({assetId,ownerId,projectId}={}){
   id(assetId,"Asset ID");id(ownerId,"Owner ID");id(projectId,"Project ID");
   const result=await query("select * from executive_visuals.cancel_workflow_asset_upload_v1($1::uuid,$2::uuid,$3::uuid)",
    [assetId,ownerId,projectId]);
   const row=result.rows?.[0];
   if(!row)return Object.freeze({assetId,cancelled:false,objectPath:null,state:"not_found"});
   if(typeof row.cancelled!=="boolean"||typeof row.state!=="string"||
     typeof row.object_path!=="string"||!row.object_path.startsWith(ownerId+"/"+projectId+"/"+assetId+"/"))
    throw fail("Neon workflow asset upload cancellation returned an invalid receipt.","NEON_WORKFLOW_ASSET_INVALID_RECEIPT");
   return Object.freeze({assetId,cancelled:row.cancelled,objectPath:row.object_path,state:row.state});
  },
  async claimCleanup({workerId,leaseSeconds=90,limit=25}={}){
   id(workerId,"Cleanup worker ID");
   if(!Number.isInteger(leaseSeconds)||leaseSeconds<15||leaseSeconds>900)throw new Error("Workflow asset cleanup lease is outside supported bounds.");
   if(!Number.isInteger(limit)||limit<1||limit>100)throw new Error("Workflow asset cleanup claim limit is outside supported bounds.");
   const result=await query("select * from executive_visuals.claim_workflow_asset_upload_cleanup_v1($1::uuid,$2::integer,$3::integer)",[workerId,leaseSeconds,limit]);
   if(!Array.isArray(result.rows))throw fail("Workflow asset cleanup claim returned an invalid list.","NEON_WORKFLOW_ASSET_CLEANUP_INVALID_RECEIPT");
   return Object.freeze(result.rows.map(row=>{
    if(!row||!UUID.test(String(row.asset_id||""))||!UUID.test(String(row.owner_id||""))||
       !UUID.test(String(row.project_id||""))||!UUID.test(String(row.lease_token||""))||
       typeof row.object_path!=="string"||!["cancelled","expired"].includes(row.upload_state)||
       !Number.isInteger(Number(row.attempt))||Number(row.attempt)<1)
     throw fail("Workflow asset cleanup claim returned an invalid or cross-tenant record.","NEON_WORKFLOW_ASSET_CLEANUP_INVALID_RECEIPT");
    const prefix=row.owner_id+"/"+row.project_id+"/"+row.asset_id+"/";
    if(!row.object_path.startsWith(prefix)||row.object_path.slice(prefix.length).length<1||
       row.object_path.slice(prefix.length).split("/").some(part=>!part||part==="."||part===".."||!/^[A-Za-z0-9._-]{1,180}$/.test(part)))
     throw fail("Workflow asset cleanup claim returned an unsafe object path.","NEON_WORKFLOW_ASSET_CLEANUP_INVALID_PATH");
    return Object.freeze({assetId:row.asset_id,ownerId:row.owner_id,projectId:row.project_id,
     objectPath:row.object_path,uploadState:row.upload_state,leaseToken:row.lease_token,attempt:Number(row.attempt)});
   }));
  },
  async completeCleanup({assetId,workerId,leaseToken}={}){
   id(assetId,"Asset ID");id(workerId,"Cleanup worker ID");id(leaseToken,"Cleanup lease token");
   const result=await query("select executive_visuals.complete_workflow_asset_upload_cleanup_v1($1::uuid,$2::uuid,$3::uuid) as completed",[assetId,workerId,leaseToken]);
   if(typeof result.rows?.[0]?.completed!=="boolean")throw fail("Workflow asset cleanup completion returned an invalid receipt.","NEON_WORKFLOW_ASSET_CLEANUP_INVALID_RECEIPT");
   return result.rows[0].completed;
  },
  async retryCleanup({assetId,workerId,leaseToken,errorCode="STORAGE_DELETE_FAILED"}={}){
   id(assetId,"Asset ID");id(workerId,"Cleanup worker ID");id(leaseToken,"Cleanup lease token");
   const safeCode=String(errorCode||"STORAGE_DELETE_FAILED").toUpperCase().replace(/[^A-Z0-9_]/g,"").slice(0,100)||"STORAGE_DELETE_FAILED";
   const result=await query("select executive_visuals.retry_workflow_asset_upload_cleanup_v1($1::uuid,$2::uuid,$3::uuid,$4) as retried",[assetId,workerId,leaseToken,safeCode]);
   if(typeof result.rows?.[0]?.retried!=="boolean")throw fail("Workflow asset cleanup retry returned an invalid receipt.","NEON_WORKFLOW_ASSET_CLEANUP_INVALID_RECEIPT");
   return result.rows[0].retried;
  },
  async claimObjectCleanup({workerId,leaseSeconds=90,limit=25}={}){
   if(typeof workerId!=="string"||!workerId.trim()||workerId.length>128)throw new Error("Object cleanup worker ID is invalid.");
   if(!Number.isInteger(leaseSeconds)||leaseSeconds<15||leaseSeconds>900)throw new Error("Object cleanup lease is outside supported bounds.");
   if(!Number.isInteger(limit)||limit<1||limit>100)throw new Error("Object cleanup claim limit is outside supported bounds.");
   const result=await query("select * from executive_visuals.claim_workflow_asset_object_cleanup_v1($1::text,$2::integer,$3::integer)",[workerId,leaseSeconds,limit]);
   if(!Array.isArray(result.rows))throw fail("Object cleanup claim returned an invalid list.","NEON_WORKFLOW_ASSET_CLEANUP_INVALID_RECEIPT");
   return Object.freeze(result.rows.map(row=>{
    if(!row||!UUID.test(String(row.id||""))||!UUID.test(String(row.owner_id||""))||!UUID.test(String(row.project_id||""))||
       !UUID.test(String(row.lease_token||""))||typeof row.object_path!=="string"||
       !Number.isInteger(Number(row.attempt))||Number(row.attempt)<1)
     throw fail("Object cleanup claim returned an invalid record.","NEON_WORKFLOW_ASSET_CLEANUP_INVALID_RECEIPT");
    const parts=row.object_path.split("/");
    if(parts.length!==4||parts[0]!==row.owner_id||parts[1]!==row.project_id||!UUID.test(parts[2])||
       !/^attempt-[0-9a-f-]{36}\.[A-Za-z0-9]{1,8}$/i.test(parts[3]))
     throw fail("Object cleanup claim returned an unsafe object path.","NEON_WORKFLOW_ASSET_CLEANUP_INVALID_PATH");
    return Object.freeze({id:row.id,ownerId:row.owner_id,projectId:row.project_id,objectPath:row.object_path,leaseToken:row.lease_token,attempt:Number(row.attempt)});
   }));
  },
  async completeObjectCleanup({id:cleanupId,workerId,leaseToken}={}){
   id(cleanupId,"Object cleanup ID");if(typeof workerId!=="string"||!workerId.trim()||workerId.length>128)throw new Error("Object cleanup worker ID is invalid.");id(leaseToken,"Object cleanup lease token");
   const result=await query("select executive_visuals.complete_workflow_asset_object_cleanup_v1($1::uuid,$2::text,$3::uuid) as completed",[cleanupId,workerId,leaseToken]);
   if(typeof result.rows?.[0]?.completed!=="boolean")throw fail("Object cleanup completion returned an invalid receipt.","NEON_WORKFLOW_ASSET_CLEANUP_INVALID_RECEIPT");
   return result.rows[0].completed;
  },
  async retryObjectCleanup({id:cleanupId,workerId,leaseToken,errorCode="STORAGE_DELETE_FAILED"}={}){
   id(cleanupId,"Object cleanup ID");if(typeof workerId!=="string"||!workerId.trim()||workerId.length>128)throw new Error("Object cleanup worker ID is invalid.");id(leaseToken,"Object cleanup lease token");
   const safeCode=String(errorCode||"STORAGE_DELETE_FAILED").toUpperCase().replace(/[^A-Z0-9_]/g,"").slice(0,100)||"STORAGE_DELETE_FAILED";
   const result=await query("select executive_visuals.retry_workflow_asset_object_cleanup_v1($1::uuid,$2::text,$3::uuid,$4) as retried",[cleanupId,workerId,leaseToken,safeCode]);
   if(typeof result.rows?.[0]?.retried!=="boolean")throw fail("Object cleanup retry returned an invalid receipt.","NEON_WORKFLOW_ASSET_CLEANUP_INVALID_RECEIPT");
   return result.rows[0].retried;
  },
  async enqueueObjectCleanup({ownerId,projectId,objectPath,reasonCode="ORPHANED_MEDIA_OUTPUT"}={}){
   id(ownerId,"Owner ID");id(projectId,"Project ID");
   if(typeof objectPath!=="string")throw new Error("Object cleanup path is invalid.");
   const parts=objectPath.split("/");
   if(parts.length!==4||parts[0]!==ownerId||parts[1]!==projectId||!UUID.test(parts[2])||!/^attempt-[0-9a-f-]{36}\.[A-Za-z0-9]{1,8}$/i.test(parts[3]))
    throw fail("Object cleanup path is unsafe.","NEON_WORKFLOW_ASSET_CLEANUP_INVALID_PATH");
   const safeReason=String(reasonCode||"ORPHANED_MEDIA_OUTPUT").toUpperCase().replace(/[^A-Z0-9_]/g,"").slice(0,100)||"ORPHANED_MEDIA_OUTPUT";
   const result=await query("select executive_visuals.enqueue_workflow_asset_object_cleanup_v1($1::uuid,$2::uuid,$3::text,$4) as queued",[ownerId,projectId,objectPath,safeReason]);
   if(typeof result.rows?.[0]?.queued!=="boolean")throw fail("Object cleanup enqueue returned an invalid receipt.","NEON_WORKFLOW_ASSET_CLEANUP_INVALID_RECEIPT");
   return result.rows[0].queued;
  },
  async list({ownerId,projectId,limit=50}={}){
   id(ownerId,"Owner ID");id(projectId,"Project ID");
   if(!Number.isInteger(limit)||limit<1||limit>100)throw new Error("Workflow asset list limit must be between 1 and 100.");
   const result=await query("select * from executive_visuals.list_workflow_assets_v1($1::uuid,$2::uuid,$3::integer)",[ownerId,projectId,limit]);
   if(!Array.isArray(result.rows))throw fail("Neon workflow asset list returned an invalid list.","NEON_WORKFLOW_ASSET_INVALID_RECEIPT");
   return Object.freeze(result.rows.map(row=>{
    if(!row||!UUID.test(String(row.asset_id||""))||row.media_type==null||
       !Number.isSafeInteger(Number(row.byte_size))||Number(row.byte_size)<1||
       !HASH.test(String(row.sha256||""))||typeof row.original_name!=="string"||
       !["ready"].includes(row.state)||!object(row.metadata||{}))
     throw fail("Neon workflow asset list returned an invalid or cross-tenant record.","NEON_WORKFLOW_ASSET_INVALID_RECEIPT");
    return Object.freeze({id:row.asset_id,ownerId,projectId,mediaType:row.media_type,byteSize:Number(row.byte_size),
     sha256:row.sha256,originalName:row.original_name,metadata:row.metadata||{},state:row.state,
     createdAt:row.created_at,updatedAt:row.updated_at});
   }));
  },
  async get({assetId,ownerId,projectId}={}){
   id(assetId,"Asset ID");id(ownerId,"Owner ID");id(projectId,"Project ID");
   const result=await query("select executive_visuals.get_workflow_asset_v1($1::uuid,$2::uuid,$3::uuid) as asset",[assetId,ownerId,projectId]);
   const asset=result.rows?.[0]?.asset??null;
   if(asset===null)return null;
   if(!object(asset)||asset.id!==assetId||asset.ownerId!==ownerId||asset.projectId!==projectId||
      typeof asset.objectPath!=="string"||!HASH.test(String(asset.sha256||""))||
      !Number.isSafeInteger(Number(asset.byteSize))||Number(asset.byteSize)<1||
      typeof asset.mediaType!=="string"||asset.state!=="ready"){
    throw fail("Neon workflow asset lookup returned an invalid or cross-tenant record.","NEON_WORKFLOW_ASSET_INVALID_RECEIPT");
   }
   return Object.freeze(asset);
  },
  async quarantine({assetId,ownerId,projectId,reason}={}){
   id(assetId,"Asset ID");id(ownerId,"Owner ID");id(projectId,"Project ID");text(reason,"Quarantine reason",240);
   const result=await query("select executive_visuals.quarantine_workflow_asset_v1($1::uuid,$2::uuid,$3::uuid,$4) as quarantined",
    [assetId,ownerId,projectId,reason]);
   if(typeof result.rows?.[0]?.quarantined!=="boolean")throw fail("Neon workflow asset quarantine returned an invalid receipt.","NEON_WORKFLOW_ASSET_INVALID_RECEIPT");
   return result.rows[0].quarantined;
  }
 });
}
