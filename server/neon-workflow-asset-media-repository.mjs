import { randomUUID } from "node:crypto";

const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const fail=(message,code)=>Object.assign(new Error(message),{code});
const plain=value=>value!==null&&typeof value==="object"&&!Array.isArray(value);
function id(value,label){if(!UUID.test(String(value||"")))throw fail(label+" must be a UUID.","WORKFLOW_ASSET_MEDIA_ID_INVALID");return String(value);}
function worker(value){if(typeof value!=="string"||!value.trim()||value.length>128)throw fail("Media worker ID is invalid.","WORKFLOW_ASSET_MEDIA_WORKER_INVALID");return value;}
function safeErrorCode(value){return String(value||"CLOUD_JOB_FAILED").toUpperCase().replace(/[^A-Z0-9_]/g,"").slice(0,100)||"CLOUD_JOB_FAILED";}
function safeErrorMessage(){return "Media processing failed. Review worker diagnostics for the internal failure details."; }

/** Neon/PostgreSQL queue and atomic derivative-publication repository. */
export function createNeonWorkflowAssetMediaRepository({pool,assetsRepository}={}){
 if(!pool||typeof pool.query!=="function")throw new Error("Neon workflow media repository requires a PostgreSQL pool.");
 if(!assetsRepository||typeof assetsRepository.get!=="function"||typeof assetsRepository.enqueueObjectCleanup!=="function")
  throw new Error("Neon workflow media repository requires the private workflow asset repository.");
 async function query(sql,values=[]){
  try{return await pool.query(sql,values);}
  catch(error){throw Object.assign(new Error("Neon workflow media database operation failed."),{code:"NEON_WORKFLOW_ASSET_MEDIA_DATABASE_ERROR",cause:error});}
 }
 return Object.freeze({
  async checkReadiness(){
   const result=await query(`SELECT
    to_regprocedure('executive_visuals.enqueue_workflow_asset_media_job_v1(uuid,uuid,uuid,uuid,text,jsonb,text)') IS NOT NULL AS enqueue_ready,
    to_regprocedure('executive_visuals.list_workflow_asset_media_jobs_v1(uuid,uuid,integer)') IS NOT NULL AS list_ready,
    to_regprocedure('executive_visuals.request_workflow_asset_media_job_cancel_v1(uuid,uuid,uuid)') IS NOT NULL AS cancel_ready,
    to_regprocedure('executive_visuals.claim_workflow_asset_media_job_v1(text,integer)') IS NOT NULL AS claim_ready,
    to_regprocedure('executive_visuals.renew_workflow_asset_media_job_lease_v1(uuid,text,uuid,integer)') IS NOT NULL AS renew_ready,
    to_regprocedure('executive_visuals.assert_workflow_asset_media_job_lease_v1(uuid,text,uuid)') IS NOT NULL AS assert_ready,
    to_regprocedure('executive_visuals.workflow_asset_media_job_cancellation_requested_v1(uuid,text,uuid)') IS NOT NULL AS cancellation_ready,
    to_regprocedure('executive_visuals.finish_workflow_asset_media_job_v1(uuid,text,uuid,text,jsonb,text,text)') IS NOT NULL AS finish_ready,
    to_regprocedure('executive_visuals.recover_expired_workflow_asset_media_jobs_v1(integer)') IS NOT NULL AS recover_ready,
    to_regprocedure('executive_visuals.reserve_workflow_asset_media_publication_v1(uuid,text,uuid,text,uuid,text,uuid,uuid,uuid,text,bigint,text,text,jsonb)') IS NOT NULL AS reserve_publication_ready,
    to_regprocedure('executive_visuals.finalize_workflow_asset_media_publication_v1(uuid,text,uuid,text,uuid,text,text)') IS NOT NULL AS finalize_publication_ready,
    CASE WHEN EXISTS(SELECT 1 FROM pg_roles WHERE rolname='executive_visuals_api_login')
      THEN has_function_privilege('executive_visuals_api_login',to_regprocedure('executive_visuals.enqueue_workflow_asset_media_job_v1(uuid,uuid,uuid,uuid,text,jsonb,text)'),'EXECUTE')
       AND has_function_privilege('executive_visuals_api_login',to_regprocedure('executive_visuals.list_workflow_asset_media_jobs_v1(uuid,uuid,integer)'),'EXECUTE')
       AND has_function_privilege('executive_visuals_api_login',to_regprocedure('executive_visuals.request_workflow_asset_media_job_cancel_v1(uuid,uuid,uuid)'),'EXECUTE')
      ELSE false END AS api_privileges_ready,
    CASE WHEN EXISTS(SELECT 1 FROM pg_roles WHERE rolname='executive_visuals_worker_login')
      THEN has_function_privilege('executive_visuals_worker_login',to_regprocedure('executive_visuals.claim_workflow_asset_media_job_v1(text,integer)'),'EXECUTE')
       AND has_function_privilege('executive_visuals_worker_login',to_regprocedure('executive_visuals.renew_workflow_asset_media_job_lease_v1(uuid,text,uuid,integer)'),'EXECUTE')
       AND has_function_privilege('executive_visuals_worker_login',to_regprocedure('executive_visuals.assert_workflow_asset_media_job_lease_v1(uuid,text,uuid)'),'EXECUTE')
       AND has_function_privilege('executive_visuals_worker_login',to_regprocedure('executive_visuals.workflow_asset_media_job_cancellation_requested_v1(uuid,text,uuid)'),'EXECUTE')
       AND has_function_privilege('executive_visuals_worker_login',to_regprocedure('executive_visuals.finish_workflow_asset_media_job_v1(uuid,text,uuid,text,jsonb,text,text)'),'EXECUTE')
       AND has_function_privilege('executive_visuals_worker_login',to_regprocedure('executive_visuals.recover_expired_workflow_asset_media_jobs_v1(integer)'),'EXECUTE')
       AND has_function_privilege('executive_visuals_worker_login',to_regprocedure('executive_visuals.reserve_workflow_asset_media_publication_v1(uuid,text,uuid,text,uuid,text,uuid,uuid,uuid,text,bigint,text,text,jsonb)'),'EXECUTE')
       AND has_function_privilege('executive_visuals_worker_login',to_regprocedure('executive_visuals.finalize_workflow_asset_media_publication_v1(uuid,text,uuid,text,uuid,text,text)'),'EXECUTE')
      ELSE false END AS worker_privileges_ready,
    CASE WHEN EXISTS(SELECT 1 FROM pg_roles WHERE rolname='executive_visuals_worker_login')
      THEN has_table_privilege('executive_visuals_worker_login','executive_visuals.workflow_asset_media_jobs','SELECT')
       OR has_table_privilege('executive_visuals_worker_login','executive_visuals.workflow_asset_media_jobs','UPDATE')
       OR has_table_privilege('executive_visuals_worker_login','executive_visuals.workflow_asset_media_publications','SELECT')
       OR has_table_privilege('executive_visuals_worker_login','executive_visuals.workflow_asset_media_publications','UPDATE')
      ELSE true END AS worker_table_access`);
   const row=result.rows?.[0]||{};
   const schemaReady=["enqueue_ready","list_ready","cancel_ready","claim_ready","renew_ready","assert_ready","cancellation_ready","finish_ready","recover_ready","reserve_publication_ready","finalize_publication_ready"].every(key=>row[key]===true);
   return Object.freeze({schemaReady,apiPrivilegesReady:row.api_privileges_ready===true,
    workerPrivilegesReady:row.worker_privileges_ready===true,workerTableAccess:row.worker_table_access===true,
    apiReady:schemaReady&&row.api_privileges_ready===true,workerReady:schemaReady&&row.worker_privileges_ready===true&&row.worker_table_access===false});
  },
  async enqueueJob({jobId=randomUUID(),ownerId,projectId,sourceAssetId,jobType,input={},idempotencyKey}={}){
   id(jobId,"Media job ID");id(ownerId,"Owner ID");id(projectId,"Project ID");id(sourceAssetId,"Source asset ID");
   if(typeof jobType!=="string"||!["media.probe","media.thumbnail","media.audio_extract","media.proxy","media.transcode"].includes(jobType))
    throw fail("Media operation is not enabled for this worker.","WORKFLOW_ASSET_MEDIA_OPERATION_UNSUPPORTED");
   if(!plain(input)||JSON.stringify(input).length>8192)throw fail("Media job input must be a bounded JSON object.","WORKFLOW_ASSET_MEDIA_INPUT_INVALID");
   if(typeof idempotencyKey!=="string"||!idempotencyKey.trim()||idempotencyKey.length>128)
    throw fail("A stable media job idempotency key is required.","WORKFLOW_ASSET_MEDIA_IDEMPOTENCY_KEY_INVALID");
   const result=await query("select * from executive_visuals.enqueue_workflow_asset_media_job_v1($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::text,$6::jsonb,$7::text)",
    [jobId,ownerId,projectId,sourceAssetId,jobType,input,idempotencyKey]);
   const row=result.rows?.[0];
   if(!row||!UUID.test(String(row.job_id||""))||row.job_type!==jobType||typeof row.state!=="string"||typeof row.replayed!=="boolean")
    throw fail("Media job enqueue returned an invalid receipt.","NEON_WORKFLOW_ASSET_MEDIA_INVALID_RECEIPT");
   return Object.freeze({id:row.job_id,state:row.state,jobType:row.job_type,createdAt:row.created_at,replayed:row.replayed});
  },
  async listJobs({ownerId,projectId,limit=50}={}){
   id(ownerId,"Owner ID");id(projectId,"Project ID");
   if(!Number.isInteger(limit)||limit<1||limit>100)throw fail("Media job list limit must be between 1 and 100.","WORKFLOW_ASSET_MEDIA_LIST_LIMIT_INVALID");
   const result=await query("select * from executive_visuals.list_workflow_asset_media_jobs_v1($1::uuid,$2::uuid,$3::integer)",[ownerId,projectId,limit]);
   if(!Array.isArray(result.rows))throw fail("Media job list returned an invalid receipt.","NEON_WORKFLOW_ASSET_MEDIA_INVALID_RECEIPT");
   return Object.freeze(result.rows.map(row=>{
    if(!row||!UUID.test(String(row.id||""))||!UUID.test(String(row.source_asset_id||""))||
       !["media.probe","media.thumbnail","media.audio_extract","media.proxy","media.transcode"].includes(row.job_type)||
       !["pending","leased","succeeded","failed","cancelled"].includes(row.state)||
       !Number.isInteger(Number(row.attempts)))throw fail("Media job list contains an invalid record.","NEON_WORKFLOW_ASSET_MEDIA_INVALID_RECEIPT");
    return Object.freeze({id:row.id,sourceAssetId:row.source_asset_id,jobType:row.job_type,state:row.state,
     attempts:Number(row.attempts),result:row.result||null,errorCode:row.error_code||null,errorMessage:row.error_message||null,
     createdAt:row.created_at,updatedAt:row.updated_at,completedAt:row.completed_at||null});
   }));
  },
  async cancelJob({jobId,ownerId,projectId}={}){
   id(jobId,"Media job ID");id(ownerId,"Owner ID");id(projectId,"Project ID");
   const result=await query("select executive_visuals.request_workflow_asset_media_job_cancel_v1($1::uuid,$2::uuid,$3::uuid) as cancelled",[jobId,ownerId,projectId]);
   if(typeof result.rows?.[0]?.cancelled!=="boolean")throw fail("Media job cancellation returned an invalid receipt.","NEON_WORKFLOW_ASSET_MEDIA_INVALID_RECEIPT");
   return result.rows[0].cancelled;
  },
  async claim(workerId,leaseSeconds=90){
   worker(workerId);
   const result=await query("select * from executive_visuals.claim_workflow_asset_media_job_v1($1::text,$2::integer)",[workerId,leaseSeconds]);
   const row=result.rows?.[0];if(!row)return null;
   if(!UUID.test(String(row.id||""))||!UUID.test(String(row.owner_id||""))||!UUID.test(String(row.project_id||""))||
      !UUID.test(String(row.lease_token||""))||row.lease_owner!==workerId||
      !["media.probe","media.thumbnail","media.audio_extract","media.proxy","media.transcode"].includes(row.job_type)||
      !plain(row.input)||!Number.isInteger(Number(row.attempt)))
    throw fail("Media job claim returned an invalid lease receipt.","NEON_WORKFLOW_ASSET_MEDIA_INVALID_RECEIPT");
   return Object.freeze({id:row.id,owner_id:row.owner_id,project_id:row.project_id,job_type:row.job_type,input:row.input,
    lease_owner:row.lease_owner,lease_token:row.lease_token,attempt:Number(row.attempt)});
  },
  async renew(jobId,workerId,leaseSeconds,leaseToken){
   id(jobId,"Media job ID");worker(workerId);id(leaseToken,"Media lease token");
   const result=await query("select executive_visuals.renew_workflow_asset_media_job_lease_v1($1::uuid,$2::text,$3::uuid,$4::integer) as renewed",
    [jobId,workerId,leaseToken,leaseSeconds]);
   if(typeof result.rows?.[0]?.renewed!=="boolean")throw fail("Media lease renewal returned an invalid receipt.","NEON_WORKFLOW_ASSET_MEDIA_INVALID_RECEIPT");
   return result.rows[0].renewed;
  },
  async assertLease(jobId,workerId,leaseToken){
   id(jobId,"Media job ID");worker(workerId);id(leaseToken,"Media lease token");
   const result=await query("select executive_visuals.assert_workflow_asset_media_job_lease_v1($1::uuid,$2::text,$3::uuid) as valid",[jobId,workerId,leaseToken]);
   if(typeof result.rows?.[0]?.valid!=="boolean")throw fail("Media lease assertion returned an invalid receipt.","NEON_WORKFLOW_ASSET_MEDIA_INVALID_RECEIPT");
   return result.rows[0].valid;
  },
  async cancellationRequested(jobId,workerId,leaseToken){
   id(jobId,"Media job ID");worker(workerId);id(leaseToken,"Media lease token");
   const result=await query("select executive_visuals.workflow_asset_media_job_cancellation_requested_v1($1::uuid,$2::text,$3::uuid) as requested",[jobId,workerId,leaseToken]);
   if(typeof result.rows?.[0]?.requested!=="boolean")throw fail("Media cancellation check returned an invalid receipt.","NEON_WORKFLOW_ASSET_MEDIA_INVALID_RECEIPT");
   return result.rows[0].requested;
  },
  async finish(jobId,workerId,status,resultValue,error,leaseToken){
   id(jobId,"Media job ID");worker(workerId);id(leaseToken,"Media lease token");
   const result=await query("select executive_visuals.finish_workflow_asset_media_job_v1($1::uuid,$2::text,$3::uuid,$4::text,$5::jsonb,$6::text,$7::text) as finished",
    [jobId,workerId,leaseToken,status,resultValue??null,error?.code?safeErrorCode(error.code):null,error?safeErrorMessage():null]);
   if(typeof result.rows?.[0]?.finished!=="boolean")throw fail("Media job finalization returned an invalid receipt.","NEON_WORKFLOW_ASSET_MEDIA_INVALID_RECEIPT");
   return result.rows[0].finished;
  },
  async recover(limit=100){
   if(!Number.isInteger(limit)||limit<1||limit>1000)throw fail("Media recovery limit is invalid.","WORKFLOW_ASSET_MEDIA_RECOVERY_LIMIT_INVALID");
   const result=await query("select executive_visuals.recover_expired_workflow_asset_media_jobs_v1($1::integer) as recovered",[limit]);
   if(!Number.isInteger(Number(result.rows?.[0]?.recovered)))throw fail("Media recovery returned an invalid receipt.","NEON_WORKFLOW_ASSET_MEDIA_INVALID_RECEIPT");
   return Number(result.rows[0].recovered);
  },
  async reservePublication(input){
   const {jobId,workerId,leaseToken,publicationKey,assetId,objectPath,ownerId,projectId,sourceAssetId,mediaType,byteSize,sha256,originalName,metadata={}}=input||{};
   id(jobId,"Media job ID");worker(workerId);id(leaseToken,"Media lease token");id(assetId,"Derivative asset ID");
   id(ownerId,"Owner ID");id(projectId,"Project ID");id(sourceAssetId,"Source asset ID");
   const result=await query("select * from executive_visuals.reserve_workflow_asset_media_publication_v1($1::uuid,$2::text,$3::uuid,$4::text,$5::uuid,$6::text,$7::uuid,$8::uuid,$9::uuid,$10::text,$11::bigint,$12::text,$13::text,$14::jsonb)",
    [jobId,workerId,leaseToken,publicationKey,assetId,objectPath,ownerId,projectId,sourceAssetId,mediaType,byteSize,sha256,originalName,metadata]);
   const row=result.rows?.[0];
   if(!row||!UUID.test(String(row.asset_id||""))||typeof row.object_path!=="string"||!["reserved","published"].includes(row.state))
    throw fail("Media publication reservation returned an invalid receipt.","NEON_WORKFLOW_ASSET_MEDIA_INVALID_RECEIPT");
   return Object.freeze({assetId:row.asset_id,objectPath:row.object_path,state:row.state});
  },
  async finalizePublication(input){
   const {jobId,workerId,leaseToken,publicationKey,assetId,objectPath,sha256}=input||{};
   id(jobId,"Media job ID");worker(workerId);id(leaseToken,"Media lease token");id(assetId,"Derivative asset ID");
   const result=await query("select * from executive_visuals.finalize_workflow_asset_media_publication_v1($1::uuid,$2::text,$3::uuid,$4::text,$5::uuid,$6::text,$7::text)",
    [jobId,workerId,leaseToken,publicationKey,assetId,objectPath,sha256]);
   const row=result.rows?.[0];
   if(!row||row.id!==assetId||!UUID.test(String(row.owner_id||""))||!UUID.test(String(row.project_id||""))||
      row.object_path!==objectPath||row.sha256!==sha256||row.state!=="ready")
    throw fail("Media publication finalization returned an invalid asset.","NEON_WORKFLOW_ASSET_MEDIA_INVALID_RECEIPT");
   return Object.freeze({id:row.id,ownerId:row.owner_id,projectId:row.project_id,objectPath:row.object_path,
    mediaType:row.media_type,byteSize:Number(row.byte_size),sha256:row.sha256,originalName:row.original_name,
    metadata:row.metadata||{},state:row.state,derivativeOf:row.derivative_of});
  },
  async getAsset({ownerId,projectId,assetId}={}){
   return assetsRepository.get({ownerId,projectId,assetId});
  },
  async enqueueObjectCleanup(input){return assetsRepository.enqueueObjectCleanup(input);}
 });
}
