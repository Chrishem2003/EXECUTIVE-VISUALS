const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const HASH=/^[a-f0-9]{64}$/i;
const object=value=>value!==null&&typeof value==="object"&&!Array.isArray(value);
const fail=(message,code)=>Object.assign(new Error(message),{code});
function id(value,label){if(!UUID.test(String(value||"")))throw new Error(label+" must be a UUID.");return value;}
function text(value,label,max){if(typeof value!=="string"||!value.trim()||value.length>max)throw new Error(label+" is required and bounded.");return value;}
function metadata(value){if(!object(value)||Buffer.byteLength(JSON.stringify(value),"utf8")>8192)throw new Error("Workflow asset metadata must be a JSON object no larger than 8 KiB.");return value;}
function canonicalPrivateObjectPath(value,{ownerId,projectId,assetId}={}){
 if(typeof value!=="string"||!value.trim()||value.length>1024||value.includes(String.fromCharCode(92)))return false;
 const segments=value.split("/");
 return segments.length>=4&&segments[0]===ownerId&&segments[1]===projectId&&segments[2]===assetId&&
  segments.every(part=>part!==""&&part!=="."&&part!==".."&&/^[A-Za-z0-9._-]{1,180}$/.test(part));
}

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
    to_regprocedure('executive_visuals.cancel_workflow_asset_upload_v1(uuid,uuid,uuid)') is not null as cancel_upload_ready`);
   const row=result.rows?.[0]||{};
   const schemaReady=row.table_ready===true&&row.register_ready===true&&row.get_ready===true&&row.quarantine_ready===true&&row.reserve_upload_ready===true&&row.complete_upload_ready===true&&row.cancel_upload_ready===true;
   return Object.freeze({configured:true,ready:schemaReady,schemaReady,roleKind:"rpc"});
  },
  async register({assetId,ownerId,projectId,objectPath,mediaType,byteSize,sha256,originalName,metadata:details={}}={}){
   id(assetId,"Asset ID");id(ownerId,"Owner ID");id(projectId,"Project ID");
   text(objectPath,"Private object path",1024);
   if(!canonicalPrivateObjectPath(objectPath,{ownerId,projectId,assetId})){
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
   if(!canonicalPrivateObjectPath(objectPath,{ownerId,projectId,assetId}))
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
   if(!canonicalPrivateObjectPath(objectPath,{ownerId,projectId,assetId}))throw new Error("Private object path must be scoped to owner/project/asset identity and contain only safe path segments.");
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
     !canonicalPrivateObjectPath(row.object_path,{ownerId,projectId,assetId}))
    throw fail("Neon workflow asset upload cancellation returned an invalid receipt.","NEON_WORKFLOW_ASSET_INVALID_RECEIPT");
   return Object.freeze({assetId,cancelled:row.cancelled,objectPath:row.object_path,state:row.state});
  },
  async get({assetId,ownerId,projectId}={}){
   id(assetId,"Asset ID");id(ownerId,"Owner ID");id(projectId,"Project ID");
   const result=await query("select executive_visuals.get_workflow_asset_v1($1::uuid,$2::uuid,$3::uuid) as asset",[assetId,ownerId,projectId]);
   const asset=result.rows?.[0]?.asset??null;
   if(asset===null)return null;
   if(!object(asset)||asset.id!==assetId||asset.ownerId!==ownerId||asset.projectId!==projectId||
      !canonicalPrivateObjectPath(asset.objectPath,{ownerId,projectId,assetId})||!HASH.test(String(asset.sha256||""))||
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
