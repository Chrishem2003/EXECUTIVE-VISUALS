import {randomUUID} from "node:crypto";

const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const fail=(message,code)=>Object.assign(new Error(message),{code});
function boundedText(value,label,max){if(typeof value!=="string"||!value.trim()||value.length>max)throw fail(label+" is invalid.","VIDEO_TRANSFORMATION_OPERATOR_EVIDENCE_CLEANUP_INPUT_INVALID");return value.trim();}

export function createNeonVideoTransformationEvidenceCleanupRepository({pool,authorizeOperator=null}={}){
 if(!pool||typeof pool.query!=="function")throw new Error("Evidence cleanup repository requires a PostgreSQL pool.");
 async function query(sql,values=[]){
  try{return await pool.query(sql,values);}
  catch(error){const code=String(error?.message||"").match(/VIDEO_TRANSFORMATION_[A-Z0-9_]+/)?.[0]||"VIDEO_TRANSFORMATION_OPERATOR_EVIDENCE_CLEANUP_DATABASE_ERROR";throw fail(code==="VIDEO_TRANSFORMATION_OPERATOR_EVIDENCE_CLEANUP_DATABASE_ERROR"?"Evidence cleanup persistence failed.":code,code);}
 }
 return Object.freeze({
  async checkReadiness(){
   try{
    const result=await query(`select
     to_regclass('executive_visuals.video_transformation_operator_evidence_cleanup') is not null as cleanup_table_ready,
     to_regclass('executive_visuals.video_transformation_operator_evidence_cleanup_events') is not null as cleanup_events_ready,
     has_function_privilege('executive_visuals_api_login','executive_visuals.enqueue_video_transform_operator_evidence_cleanup_v1(uuid,uuid,text,text)','EXECUTE') as api_enqueue_ready,
     has_function_privilege('executive_visuals_worker_login','executive_visuals.claim_video_transform_operator_evidence_cleanup_v1(text,integer)','EXECUTE') as worker_claim_ready,
     has_function_privilege('executive_visuals_worker_login','executive_visuals.complete_video_transform_operator_evidence_cleanup_v1(uuid,text,uuid)','EXECUTE') as worker_complete_ready,
     has_function_privilege('executive_visuals_worker_login','executive_visuals.fail_video_transform_operator_evidence_cleanup_v1(uuid,text,uuid,text,integer)','EXECUTE') as worker_fail_ready,
     has_function_privilege('executive_visuals_worker_login','executive_visuals.recover_video_transform_operator_evidence_cleanup_v1(integer)','EXECUTE') as worker_recovery_ready,
     (select count(*)=5 from pg_proc p join pg_namespace n on n.oid=p.pronamespace
      where n.nspname='executive_visuals' and p.proname in (
       'enqueue_video_transform_operator_evidence_cleanup_v1','claim_video_transform_operator_evidence_cleanup_v1',
       'complete_video_transform_operator_evidence_cleanup_v1','fail_video_transform_operator_evidence_cleanup_v1',
       'recover_video_transform_operator_evidence_cleanup_v1') and p.prosecdef
       and exists(select 1 from unnest(coalesce(p.proconfig,array[]::text[])) config(setting) where setting like 'search_path=pg_catalog%pg_temp')
       and not exists(select 1 from aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) acl where acl.grantee=0 and acl.privilege_type='EXECUTE')) as rpc_security_ready,
     (has_function_privilege('executive_visuals_api_login','executive_visuals.enqueue_video_transform_operator_evidence_cleanup_v1(uuid,uuid,text,text)','EXECUTE')
      and not has_function_privilege('executive_visuals_worker_login','executive_visuals.enqueue_video_transform_operator_evidence_cleanup_v1(uuid,uuid,text,text)','EXECUTE')
      and has_function_privilege('executive_visuals_worker_login','executive_visuals.claim_video_transform_operator_evidence_cleanup_v1(text,integer)','EXECUTE')
      and not has_function_privilege('executive_visuals_api_login','executive_visuals.claim_video_transform_operator_evidence_cleanup_v1(text,integer)','EXECUTE')
      and has_function_privilege('executive_visuals_worker_login','executive_visuals.complete_video_transform_operator_evidence_cleanup_v1(uuid,text,uuid)','EXECUTE')
      and not has_function_privilege('executive_visuals_api_login','executive_visuals.complete_video_transform_operator_evidence_cleanup_v1(uuid,text,uuid)','EXECUTE')
      and has_function_privilege('executive_visuals_worker_login','executive_visuals.fail_video_transform_operator_evidence_cleanup_v1(uuid,text,uuid,text,integer)','EXECUTE')
      and not has_function_privilege('executive_visuals_api_login','executive_visuals.fail_video_transform_operator_evidence_cleanup_v1(uuid,text,uuid,text,integer)','EXECUTE')
      and has_function_privilege('executive_visuals_worker_login','executive_visuals.recover_video_transform_operator_evidence_cleanup_v1(integer)','EXECUTE')
      and not has_function_privilege('executive_visuals_api_login','executive_visuals.recover_video_transform_operator_evidence_cleanup_v1(integer)','EXECUTE')) as role_privileges_ready`);
    const row=result.rows?.[0]||{};
    return Object.freeze({ready:Object.keys(row).length===9&&Object.values(row).every(value=>value===true),...row});
   }catch{return Object.freeze({ready:false,cleanup_table_ready:false,cleanup_events_ready:false,api_enqueue_ready:false,worker_claim_ready:false,worker_complete_ready:false,worker_fail_ready:false,worker_recovery_ready:false,rpc_security_ready:false,role_privileges_ready:false});}
  },
  async enqueue({actorId,objectPath,reason="UPLOAD_COMPENSATION_FAILED",cleanupId=randomUUID()}={}){
   if(!UUID.test(String(actorId||""))||!UUID.test(String(cleanupId||"")))throw fail("Cleanup actor and operation IDs must be UUIDs.","VIDEO_TRANSFORMATION_OPERATOR_EVIDENCE_CLEANUP_INPUT_INVALID");
   if(typeof authorizeOperator!=="function")throw fail("A request-scoped operator authorization callback is required for cleanup enqueue.","VIDEO_TRANSFORMATION_OPERATOR_AUTH_REQUIRED");
   if(await authorizeOperator({actorId,operation:"enqueue_operator_evidence_cleanup",objectPath})!==true)
    throw fail("Authenticated operator is not authorized to enqueue evidence cleanup.","VIDEO_TRANSFORMATION_OPERATOR_AUTH_DENIED");
   const path=boundedText(objectPath,"Object path",1024);
   const why=boundedText(reason,"Cleanup reason",240);
   const result=await query("select * from executive_visuals.enqueue_video_transform_operator_evidence_cleanup_v1($1::uuid,$2::uuid,$3,$4)",[cleanupId,actorId,path,why]);
   const row=result.rows?.[0];
   if(!row||!UUID.test(String(row.cleanup_id||""))||!["pending","leased","succeeded","dead_letter"].includes(row.state))
    throw fail("Cleanup enqueue returned an invalid durable receipt.","VIDEO_TRANSFORMATION_OPERATOR_EVIDENCE_CLEANUP_INVALID_RECEIPT");
   return Object.freeze({cleanupId:row.cleanup_id,state:row.state});
  },
  async claim({workerId,leaseSeconds=60}={}){
   const worker=boundedText(workerId,"Worker identity",128);
   if(!Number.isInteger(leaseSeconds)||leaseSeconds<15||leaseSeconds>600)throw fail("Cleanup lease duration is invalid.","VIDEO_TRANSFORMATION_OPERATOR_EVIDENCE_CLEANUP_INPUT_INVALID");
   const result=await query("select * from executive_visuals.claim_video_transform_operator_evidence_cleanup_v1($1,$2)",[worker,leaseSeconds]);
   const row=result.rows?.[0];
   if(!row)return null;
   if(!UUID.test(String(row.cleanup_id||""))||!UUID.test(String(row.actor_id||""))||!UUID.test(String(row.lease_token||""))||
      typeof row.object_path!=="string"||!Number.isInteger(row.attempts)||!Number.isInteger(row.max_attempts))
    throw fail("Cleanup claim returned an invalid lease receipt.","VIDEO_TRANSFORMATION_OPERATOR_EVIDENCE_CLEANUP_INVALID_RECEIPT");
   return Object.freeze({cleanupId:row.cleanup_id,actorId:row.actor_id,objectPath:row.object_path,
    attempts:row.attempts,maxAttempts:row.max_attempts,leaseToken:row.lease_token,leaseExpiresAt:row.lease_expires_at});
  },
  async complete({cleanupId,workerId,leaseToken}={}){
   if(!UUID.test(String(cleanupId||""))||!UUID.test(String(leaseToken||"")))throw fail("Cleanup completion lease identity is invalid.","VIDEO_TRANSFORMATION_OPERATOR_EVIDENCE_CLEANUP_INPUT_INVALID");
   const result=await query("select executive_visuals.complete_video_transform_operator_evidence_cleanup_v1($1::uuid,$2,$3::uuid) as completed",[cleanupId,boundedText(workerId,"Worker identity",128),leaseToken]);
   return result.rows?.[0]?.completed===true;
  },
  async fail({cleanupId,workerId,leaseToken,errorCode,retryDelaySeconds=60}={}){
   if(!UUID.test(String(cleanupId||""))||!UUID.test(String(leaseToken||"")))throw fail("Cleanup failure lease identity is invalid.","VIDEO_TRANSFORMATION_OPERATOR_EVIDENCE_CLEANUP_INPUT_INVALID");
   const code=String(errorCode||"CLEANUP_FAILED").toUpperCase().replace(/[^A-Z0-9_]/g,"_").slice(0,80)||"CLEANUP_FAILED";
   const result=await query("select executive_visuals.fail_video_transform_operator_evidence_cleanup_v1($1::uuid,$2,$3::uuid,$4,$5) as state",
    [cleanupId,boundedText(workerId,"Worker identity",128),leaseToken,code,retryDelaySeconds]);
   return result.rows?.[0]?.state||"lease_lost";
  },
  async recoverExpired(limit=100){
   const result=await query("select executive_visuals.recover_video_transform_operator_evidence_cleanup_v1($1) as recovered",[limit]);
   return Number(result.rows?.[0]?.recovered)||0;
  }
 });
}
