const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const HASH=/^[a-f0-9]{64}$/;
const fail=(message,code)=>Object.assign(new Error(message),{code});
const text=(value,label,max)=>{if(typeof value!=="string"||!value.trim()||value.length>max)throw fail(label+" is required and must be bounded.","VIDEO_TRANSFORMATION_OPERATOR_REVIEW_INPUT_INVALID");return value.trim();};
function validateActor(actorId){if(!UUID.test(String(actorId||"")))throw fail("Operator identity must be a UUID.","VIDEO_TRANSFORMATION_OPERATOR_AUTH_REQUIRED");}
function validateEvidence(reference,sha,rationale){
 text(reference,"Evidence reference",500);
 if(!HASH.test(String(sha||"")))throw fail("Evidence SHA-256 must be a lowercase hexadecimal digest.","VIDEO_TRANSFORMATION_OPERATOR_REVIEW_INPUT_INVALID");
 if(typeof rationale!=="string"||rationale.trim().length<12||rationale.length>2000)throw fail("Review rationale must contain 12–2000 characters.","VIDEO_TRANSFORMATION_OPERATOR_REVIEW_INPUT_INVALID");
}
function normalize(row){
 if(!row||!UUID.test(String(row.review_id||""))||!["pending","approved","rejected"].includes(row.status)||typeof row.replayed!=="boolean")
  throw fail("Neon operator review returned an invalid durable receipt.","VIDEO_TRANSFORMATION_OPERATOR_REVIEW_INVALID_RECEIPT");
 return Object.freeze({reviewId:row.review_id,status:row.status,replayed:row.replayed});
}

/**
 * Server-side operator review repository.
 * The authorization callback must validate the authenticated admin identity
 * and operation against the application's trusted authorization system.
 * Database functions enforce evidence immutability and two-person approval.
 */
export function createNeonVideoTransformationOperatorReviewRepository({
 pool,authorizeOperator
}={}){
 if(!pool||typeof pool.query!=="function")throw new Error("Operator review repository requires a pg-compatible pool.");
 if(typeof authorizeOperator!=="function")throw new Error("Operator review repository requires trusted admin authorization.");
 async function authorize(actorId,operation,context={}){
  validateActor(actorId);
  if(await authorizeOperator({actorId,operation,...context})!==true)
   throw fail("Authenticated operator is not authorized for this recovery action.","VIDEO_TRANSFORMATION_OPERATOR_AUTH_DENIED");
 }
 async function query(sql,values){
  try{return await pool.query(sql,values);}
  catch(error){
   const code=String(error?.message||"");
   const mapped=code.match(/VIDEO_TRANSFORMATION_[A-Z0-9_]+/)?.[0]||"VIDEO_TRANSFORMATION_OPERATOR_REVIEW_DATABASE_ERROR";
   throw fail(mapped==="VIDEO_TRANSFORMATION_OPERATOR_REVIEW_DATABASE_ERROR"?"Operator review persistence failed.":mapped,mapped);
  }
 }
 return Object.freeze({
  async checkReadiness(){
   try{
    const result=await query(`
     select
      to_regclass('executive_visuals.video_transformation_submission_operator_reviews') is not null as review_table_ready,
      to_regclass('executive_visuals.video_transformation_submission_operator_review_events') is not null as review_events_ready,
      case when to_regprocedure('executive_visuals.open_video_transformation_submission_operator_review_v1(uuid,uuid,text,text,text,text,text,text)') is not null
       then has_function_privilege('executive_visuals_api_login','executive_visuals.open_video_transformation_submission_operator_review_v1(uuid,uuid,text,text,text,text,text,text)','EXECUTE')
       else false end as open_review_ready,
      case when to_regprocedure('executive_visuals.decide_video_transformation_submission_operator_review_v1(uuid,uuid,text,text,text,text)') is not null
       then has_function_privilege('executive_visuals_api_login','executive_visuals.decide_video_transformation_submission_operator_review_v1(uuid,uuid,text,text,text,text)','EXECUTE')
       else false end as decide_review_ready,
      case when to_regprocedure('executive_visuals.list_video_transformation_submission_operator_reviews_v1(text,integer)') is not null
       then has_function_privilege('executive_visuals_api_login','executive_visuals.list_video_transformation_submission_operator_reviews_v1(text,integer)','EXECUTE')
       else false end as list_reviews_ready,
      case when to_regprocedure('executive_visuals.list_video_transformation_submission_operator_review_candidates_v1(integer)') is not null
       then has_function_privilege('executive_visuals_api_login','executive_visuals.list_video_transformation_submission_operator_review_candidates_v1(integer)','EXECUTE')
       else false end as list_candidates_ready,
      (select count(*)=4 from pg_proc p join pg_namespace n on n.oid=p.pronamespace
       where n.nspname='executive_visuals' and p.proname in (
        'open_video_transformation_submission_operator_review_v1',
        'decide_video_transformation_submission_operator_review_v1',
        'list_video_transformation_submission_operator_reviews_v1',
        'list_video_transformation_submission_operator_review_candidates_v1')
       and exists(select 1 from unnest(coalesce(p.proconfig,array[]::text[])) setting
        where setting like 'search_path=pg_catalog%pg_temp')) as review_rpc_search_paths_ready,
      (select count(*)=4 from pg_proc p join pg_namespace n on n.oid=p.pronamespace
       where n.nspname='executive_visuals' and p.proname in (
        'open_video_transformation_submission_operator_review_v1',
        'decide_video_transformation_submission_operator_review_v1',
        'list_video_transformation_submission_operator_reviews_v1',
        'list_video_transformation_submission_operator_review_candidates_v1')
       and has_function_privilege('executive_visuals_api_login',p.oid,'EXECUTE')
       and not has_function_privilege('executive_visuals_worker_login',p.oid,'EXECUTE')
       and not exists(select 1 from aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) acl
        where acl.grantee=0 and acl.privilege_type='EXECUTE')) as review_rpc_least_privilege_ready
      ,to_regclass('executive_visuals.video_transformation_submission_operator_review_evidence') is not null as evidence_table_ready,
      case when to_regprocedure('executive_visuals.register_video_transformation_submission_operator_review_evidence_v1(uuid,uuid,uuid,uuid,text,text,text,bigint,text)') is not null
       then has_function_privilege('executive_visuals_api_login','executive_visuals.register_video_transformation_submission_operator_review_evidence_v1(uuid,uuid,uuid,uuid,text,text,text,bigint,text)','EXECUTE')
        and not has_function_privilege('executive_visuals_worker_login','executive_visuals.register_video_transformation_submission_operator_review_evidence_v1(uuid,uuid,uuid,uuid,text,text,text,bigint,text)','EXECUTE')
        and exists(select 1 from pg_proc p join pg_namespace n on n.oid=p.pronamespace
         where n.nspname='executive_visuals' and p.proname='register_video_transformation_submission_operator_review_evidence_v1'
          and exists(select 1 from unnest(coalesce(p.proconfig,array[]::text[])) as config(setting) where setting like 'search_path=pg_catalog%pg_temp')
          and not exists(select 1 from aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) acl where acl.grantee=0 and acl.privilege_type='EXECUTE'))
       else false end as register_evidence_ready,
      exists(select 1 from pg_trigger where tgrelid='executive_visuals.video_transformation_submission_operator_reviews'::regclass
       and tgname='ev_transform_operator_review_evidence_guard' and not tgisinternal) as evidence_guard_ready,
      case when to_regprocedure('executive_visuals.get_video_transformation_submission_operator_review_evidence_v1(uuid)') is not null
       then has_function_privilege('executive_visuals_api_login','executive_visuals.get_video_transformation_submission_operator_review_evidence_v1(uuid)','EXECUTE')
        and not has_function_privilege('executive_visuals_worker_login','executive_visuals.get_video_transformation_submission_operator_review_evidence_v1(uuid)','EXECUTE')
        and exists(select 1 from pg_proc p join pg_namespace n on n.oid=p.pronamespace
         where n.nspname='executive_visuals' and p.proname='get_video_transformation_submission_operator_review_evidence_v1'
          and exists(select 1 from unnest(coalesce(p.proconfig,array[]::text[])) setting where setting like 'search_path=pg_catalog%pg_temp')
          and not exists(select 1 from aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) acl where acl.grantee=0 and acl.privilege_type='EXECUTE'))
       else false end as get_evidence_ready
    `);
    const row=result.rows?.[0]||{};
    return Object.freeze({ready:Object.values(row).length===12&&Object.values(row).every(value=>value===true),...row});
   }catch{return Object.freeze({ready:false,review_table_ready:false,review_events_ready:false,
    open_review_ready:false,decide_review_ready:false,list_reviews_ready:false,list_candidates_ready:false,
    review_rpc_search_paths_ready:false,review_rpc_least_privilege_ready:false,evidence_table_ready:false,register_evidence_ready:false,evidence_guard_ready:false,get_evidence_ready:false});}
  },
  async getEvidence({evidenceId,actorId}={}){
   validateActor(actorId);
   if(!UUID.test(String(evidenceId||"")))throw fail("Operator evidence ID must be a UUID.","VIDEO_TRANSFORMATION_OPERATOR_REVIEW_INPUT_INVALID");
   await authorize(actorId,"read_submission_review_evidence",{evidenceId});
   const result=await query("select * from executive_visuals.get_video_transformation_submission_operator_review_evidence_v1($1::uuid)",[evidenceId]);
   const row=result.rows?.[0];
   if(!row)throw fail("Operator evidence was not found.","VIDEO_TRANSFORMATION_OPERATOR_EVIDENCE_NOT_FOUND");
   return Object.freeze({evidenceId:row.evidence_id,receiptId:row.receipt_id,reviewId:row.review_id,purpose:row.purpose,
    objectPath:row.object_path,contentType:row.content_type,byteSize:Number(row.byte_size),sha256:row.sha256,consumedAt:row.consumed_at});
  },
  async registerEvidence({evidenceId,receiptId,reviewId=null,actorId,purpose,objectPath,contentType,byteSize,sha256}={}){
   validateActor(actorId);
   if(!UUID.test(String(evidenceId||""))||!UUID.test(String(receiptId||""))||
      (reviewId!==null&&!UUID.test(String(reviewId||"")))||
      !["opening","decision"].includes(purpose)||
      (purpose==="opening"&&reviewId!==null)||(purpose==="decision"&&reviewId===null))
    throw fail("Operator evidence scope is invalid.","VIDEO_TRANSFORMATION_OPERATOR_REVIEW_INPUT_INVALID");
   await authorize(actorId,"upload_submission_review_evidence",{receiptId,reviewId,purpose});
   text(objectPath,"Evidence object path",1024);text(contentType,"Evidence content type",100);
   if(!Number.isSafeInteger(byteSize)||byteSize<1||byteSize>8388608||!HASH.test(String(sha256||"")))
    throw fail("Operator evidence size or digest is invalid.","VIDEO_TRANSFORMATION_OPERATOR_REVIEW_INPUT_INVALID");
   const result=await query("select * from executive_visuals.register_video_transformation_submission_operator_review_evidence_v1($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5,$6,$7,$8::bigint,$9)",
    [evidenceId,receiptId,reviewId,actorId,purpose,objectPath,contentType,byteSize,sha256]);
   const row=result.rows?.[0];
   if(!row||row.evidence_id!==evidenceId||row.sha256!==sha256)
    throw fail("Neon operator evidence registration returned an invalid receipt.","VIDEO_TRANSFORMATION_OPERATOR_EVIDENCE_INVALID_RECEIPT");
   return Object.freeze({evidenceId:row.evidence_id,evidenceReference:row.evidence_reference,objectPath:row.object_path,contentType:row.content_type,byteSize:Number(row.byte_size),sha256:row.sha256});
  },
  async openReview({receiptId,actorId,decision,providerTaskId=null,evidenceType,evidenceReference,evidenceSha256,rationale}={}){
   if(!UUID.test(String(receiptId||"")))throw fail("Submission receipt ID must be a UUID.","VIDEO_TRANSFORMATION_OPERATOR_REVIEW_INPUT_INVALID");
   await authorize(actorId,"open_submission_review",{receiptId});
   if(!["provider_task_found","provider_absence_confirmed"].includes(decision))
    throw fail("Operator review decision is invalid.","VIDEO_TRANSFORMATION_OPERATOR_REVIEW_INPUT_INVALID");
   if(decision==="provider_task_found")text(providerTaskId,"Observed provider task ID",240);
   else if(providerTaskId!==null)throw fail("Absence confirmation cannot include a provider task ID.","VIDEO_TRANSFORMATION_OPERATOR_REVIEW_INPUT_INVALID");
   text(evidenceType,"Evidence type",80);validateEvidence(evidenceReference,evidenceSha256,rationale);
   const result=await query("select * from executive_visuals.open_video_transformation_submission_operator_review_v1($1::uuid,$2::uuid,$3,$4,$5,$6,$7,$8)",
    [receiptId,actorId,decision,providerTaskId,evidenceType,evidenceReference,evidenceSha256,rationale.trim()]);
   return normalize(result.rows?.[0]);
  },
  async decideReview({reviewId,actorId,decision,evidenceReference,evidenceSha256,rationale}={}){
   if(!UUID.test(String(reviewId||"")))throw fail("Operator review ID must be a UUID.","VIDEO_TRANSFORMATION_OPERATOR_REVIEW_INPUT_INVALID");
   await authorize(actorId,"decide_submission_review",{reviewId,decision});
   if(!["approved","rejected"].includes(decision))throw fail("Operator review decision must be approved or rejected.","VIDEO_TRANSFORMATION_OPERATOR_REVIEW_INPUT_INVALID");
   validateEvidence(evidenceReference,evidenceSha256,rationale);
   const result=await query("select * from executive_visuals.decide_video_transformation_submission_operator_review_v1($1::uuid,$2::uuid,$3,$4,$5,$6)",
    [reviewId,actorId,decision,evidenceReference,evidenceSha256,rationale.trim()]);
   return normalize(result.rows?.[0]);
  },
  async listCandidates({actorId,limit=100}={}){
   await authorize(actorId,"list_submission_review_candidates",{limit});
   if(!Number.isInteger(limit)||limit<1||limit>200)
    throw fail("Operator candidate limit is invalid.","VIDEO_TRANSFORMATION_OPERATOR_REVIEW_INPUT_INVALID");
   const result=await query("select * from executive_visuals.list_video_transformation_submission_operator_review_candidates_v1($1)",
    [limit]);
   return Object.freeze((result.rows||[]).map(row=>Object.freeze({...row})));
  },
  async listReviews({actorId,status=null,limit=100}={}){
   await authorize(actorId,"list_submission_reviews",{status});
   if(status!==null&&!["pending","approved","rejected"].includes(status)||!Number.isInteger(limit)||limit<1||limit>200)
    throw fail("Operator review filters are invalid.","VIDEO_TRANSFORMATION_OPERATOR_REVIEW_INPUT_INVALID");
   const result=await query("select * from executive_visuals.list_video_transformation_submission_operator_reviews_v1($1,$2)",
    [status,limit]);
   return Object.freeze((result.rows||[]).map(row=>Object.freeze({...row})));
  }
 });
}
