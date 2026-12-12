const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const HASH=/^[a-f0-9]{64}$/i;
const object=value=>value!==null&&typeof value==="object"&&!Array.isArray(value);
const fail=(message,code)=>Object.assign(new Error(message),{code});
function id(value,label){if(!UUID.test(String(value||"")))throw new Error(label+" must be a UUID.");return value;}
function text(value,label,max=240){if(typeof value!=="string"||!value.trim()||value.length>max)throw new Error(label+" is required and must be bounded.");return value;}
function jsonObject(value,label,maxBytes=65536){if(!object(value)||Buffer.byteLength(JSON.stringify(value),"utf8")>maxBytes)throw new Error(label+" must be a bounded JSON object.");}

export function createNeonVideoTransformationRepository({pool,quoteCustomerCredits=null}={}){
 if(!pool||typeof pool.query!=="function")throw new Error("Neon video transformation repository requires a pg-compatible pool.");
 const taskContext=new Map();
 async function query(sql,values=[]){
  try{return await pool.query(sql,values);}
  catch(error){const safe=fail(String(error?.message||"Neon transformation request failed.").slice(0,300),"NEON_VIDEO_TRANSFORMATION_DATABASE_ERROR");safe.sqlState=typeof error?.code==="string"?error.code:null;throw safe;}
 }
 async function getTask(taskId,context){
  const result=await query("select executive_visuals.get_video_transformation_task_v1($1::uuid,$2::uuid,$3::uuid) as task",
   [taskId,context.ownerId,context.projectId]);
  const task=result.rows?.[0]?.task??null;
  if(task!==null&&(!object(task)||task.id!==taskId||task.ownerId!==context.ownerId||task.projectId!==context.projectId||task.jobId!==context.jobId)){
   throw fail("Neon transformation task lookup returned a cross-scope receipt.","NEON_VIDEO_TRANSFORMATION_INVALID_RECEIPT");
  }
  return task;
 }
 async function transition(taskId,lease,nextState,details={}){
  id(taskId,"Transformation task ID");
  const context=taskContext.get(taskId);
  if(!context||context.jobId!==lease?.jobId||context.workerId!==lease?.workerId||context.leaseToken!==lease?.leaseToken)
   throw fail("Transformation task is not bound to the active worker lease.","NEON_VIDEO_TRANSFORMATION_LEASE_CONTEXT_MISSING");
  const current=await getTask(taskId,context);
  if(!current)return false;
  const result=await query("select executive_visuals.transition_video_transformation_task_v1($1::uuid,$2::uuid,$3,$4::uuid,$5,$6,$7,$8,$9,$10,$11) as changed",
   [taskId,context.jobId,context.workerId,context.leaseToken,current.state,nextState,
    details.providerTaskId??null,details.provider??null,details.model??null,details.code??null,details.providerStatus??null]);
  return result.rows?.[0]?.changed===true;
 }
 return Object.freeze({
  async createPlan({id:planId,ownerId,projectId,sourceAssetId,operation,prompt,durationSeconds,referenceAssetIds=[],keyframes=[],preservation=[],rightsConfirmed,subjectConsentConfirmed=false,requestHash,idempotencyKey}={}){
   id(planId,"Transformation plan ID");id(ownerId,"Owner ID");id(projectId,"Project ID");id(sourceAssetId,"Source asset ID");
   if(!HASH.test(String(requestHash||"")))throw new Error("Transformation request hash must be SHA-256.");
   text(idempotencyKey,"Transformation idempotency key",180);
   if(idempotencyKey.length<8)throw new Error("Transformation idempotency key must contain at least 8 characters.");
   if(!Number.isInteger(durationSeconds)||durationSeconds<1||durationSeconds>30)throw new Error("Transformation duration must be between 1 and 30 seconds.");
   if(!Array.isArray(referenceAssetIds)||referenceAssetIds.length>4||referenceAssetIds.some(x=>!UUID.test(String(x)))||new Set(referenceAssetIds).size!==referenceAssetIds.length)throw new Error("Transformation references must contain at most four unique UUIDs.");
   if(!Array.isArray(keyframes)||keyframes.length>5||keyframes.some(frame=>!object(frame)||Object.keys(frame).some(key=>!["assetId","at"].includes(key))||!UUID.test(String(frame.assetId||""))||typeof frame.at!=="number"||!Number.isFinite(frame.at)||frame.at<0||frame.at>1)||keyframes.some((frame,index)=>index>0&&frame.at<=keyframes[index-1].at))throw new Error("Transformation keyframes must contain up to five ordered normalized timestamps and private image UUIDs.");
   if(keyframes.length&&referenceAssetIds.length)throw new Error("Transformation keyframes cannot be combined with reference images.");
   if(!Array.isArray(preservation)||preservation.length>10||preservation.some(x=>typeof x!=="string")||new Set(preservation).size!==preservation.length)throw new Error("Transformation preservation constraints are invalid or duplicated.");
   const result=await query("select * from executive_visuals.create_video_transformation_plan_v2($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5,$6,$7,$8::jsonb,$9::jsonb,$10::jsonb,$11,$12,$13,$14)",
    [planId,ownerId,projectId,sourceAssetId,operation,prompt,durationSeconds,JSON.stringify(referenceAssetIds),JSON.stringify(keyframes),JSON.stringify(preservation),rightsConfirmed===true,subjectConsentConfirmed===true,requestHash.toLowerCase(),idempotencyKey]);
   const row=result.rows?.[0];
   if(!row||!UUID.test(String(row.plan_id||""))||typeof row.replayed!=="boolean")throw fail("Neon transformation plan creation returned an invalid receipt.","NEON_VIDEO_TRANSFORMATION_INVALID_RECEIPT");
   return Object.freeze({planId:row.plan_id,replayed:row.replayed});
  },
  async approvePlan({planId,ownerId,estimatedCostMicros,approvedBudgetMicros,currency,adapterId,capability}={}){
   id(planId,"Transformation plan ID");id(ownerId,"Owner ID");
   if(!Number.isSafeInteger(estimatedCostMicros)||estimatedCostMicros<1||!Number.isSafeInteger(approvedBudgetMicros)||approvedBudgetMicros<estimatedCostMicros)throw new Error("Transformation approval requires a positive estimate and a covering budget.");
   if(!/^[A-Z]{3}$/.test(String(currency||"")))throw new Error("Transformation currency must be an ISO-style three-letter code.");
   text(adapterId,"Transformation adapter ID",80);text(capability,"Transformation capability",120);
   if(typeof quoteCustomerCredits!=="function")throw fail("A server-side customer-credit policy is required before transformation approval.","VIDEO_CUSTOMER_CREDIT_QUOTE_INVALID");
   const estimatedCustomerCredits=quoteCustomerCredits({currency,amountMicros:estimatedCostMicros});
   const approvedCustomerCredits=quoteCustomerCredits({currency,amountMicros:approvedBudgetMicros});
   const customerCreditPolicyVersion=quoteCustomerCredits.policyVersion;
   const customerCreditsPerUsd=quoteCustomerCredits.creditsPerUsd;
   if(!Number.isSafeInteger(estimatedCustomerCredits)||estimatedCustomerCredits<1||
      !Number.isSafeInteger(approvedCustomerCredits)||approvedCustomerCredits<estimatedCustomerCredits||
      typeof customerCreditPolicyVersion!=="string"||!customerCreditPolicyVersion.trim()||
      !Number.isSafeInteger(customerCreditsPerUsd)||customerCreditsPerUsd<1)
    throw fail("Transformation approval customer-credit quote is invalid.","VIDEO_CUSTOMER_CREDIT_QUOTE_INVALID");
   const result=await query("select executive_visuals.approve_video_transformation_plan_v2($1::uuid,$2::uuid,$3::bigint,$4::bigint,$5,$6,$7,$8::bigint,$9::bigint,$10,$11::bigint) as plan",
    [planId,ownerId,estimatedCostMicros,approvedBudgetMicros,currency,adapterId,capability,
     estimatedCustomerCredits,approvedCustomerCredits,customerCreditPolicyVersion,customerCreditsPerUsd]);
   const plan=result.rows?.[0]?.plan??null;
   if(!object(plan)||plan.id!==planId||plan.ownerId!==ownerId||plan.status!=="approved"||!object(plan.approval))throw fail("Neon transformation approval returned an invalid receipt.","NEON_VIDEO_TRANSFORMATION_INVALID_RECEIPT");
   return Object.freeze(plan);
  },
  async list({ownerId,projectId}={}){
   id(ownerId,"Owner ID");id(projectId,"Project ID");
   const result=await query("select executive_visuals.list_video_transformation_plans_v1($1::uuid,$2::uuid) as plans",[ownerId,projectId]);
   const plans=result.rows?.[0]?.plans??[];
   if(!Array.isArray(plans)||plans.some(plan=>!object(plan)||plan.ownerId!==ownerId||plan.projectId!==projectId))throw fail("Neon transformation list returned a cross-scope receipt.","NEON_VIDEO_TRANSFORMATION_INVALID_RECEIPT");
   return Object.freeze(plans);
  },
  async get(planId,{ownerId,projectId}={}){
   id(planId,"Transformation plan ID");id(ownerId,"Owner ID");id(projectId,"Project ID");
   const result=await query("select executive_visuals.get_video_transformation_plan_v1($1::uuid,$2::uuid,$3::uuid) as plan",[planId,ownerId,projectId]);
   const plan=result.rows?.[0]?.plan??null;
   if(plan!==null&&(!object(plan)||plan.id!==planId||plan.ownerId!==ownerId||plan.projectId!==projectId))throw fail("Neon transformation plan lookup returned a cross-scope receipt.","NEON_VIDEO_TRANSFORMATION_INVALID_RECEIPT");
   return plan;
  },
  async assertLease(context){
   id(context?.jobId,"Job ID");id(context?.leaseToken,"Worker lease token");text(context?.workerId,"Worker ID",128);
   const result=await query("select executive_visuals.assert_job_lease_v2($1::uuid,$2,$3::uuid) as valid",[context.jobId,context.workerId,context.leaseToken]);
   return result.rows?.[0]?.valid===true;
  },
  tasks:Object.freeze({
   async reserveSubmission({planId,ownerId,projectId,requestHash,lease}={}){
    id(planId,"Transformation plan ID");id(ownerId,"Owner ID");id(projectId,"Project ID");id(lease?.jobId,"Job ID");id(lease?.leaseToken,"Worker lease token");text(lease?.workerId,"Worker ID",128);
    if(!HASH.test(String(requestHash||"")))throw new Error("Transformation request hash must be SHA-256.");
    const result=await query("select * from executive_visuals.reserve_video_transformation_task_v1($1::uuid,$2,$3::uuid,$4::uuid,$5::uuid,$6::uuid,$7)",
     [lease.jobId,lease.workerId,lease.leaseToken,planId,ownerId,projectId,requestHash.toLowerCase()]);
    const row=result.rows?.[0];
    if(!row||!UUID.test(String(row.task_id||""))||typeof row.state!=="string")throw fail("Neon transformation task reservation returned an invalid receipt.","NEON_VIDEO_TRANSFORMATION_INVALID_RECEIPT");
    const context={jobId:lease.jobId,workerId:lease.workerId,leaseToken:lease.leaseToken,ownerId,projectId};
    taskContext.set(row.task_id,context);
    let persisted=await getTask(row.task_id,context);
    let approvedAbsenceResolution=null;
    if(!persisted||persisted.id!==row.task_id)
     throw fail("Neon transformation task reservation could not be reconciled with its durable task record.","NEON_VIDEO_TRANSFORMATION_INVALID_RECEIPT");
    if(["submitting","submission_unknown"].includes(persisted.state)&&!persisted.providerTaskId){
     const submission=await this.getSubmissionReceipt(row.task_id,lease);
     if(submission?.state==="submitted"&&submission.providerTaskId&&submission.conflictCount===0){
      if(await transition(row.task_id,lease,"submitted",{providerTaskId:submission.providerTaskId,provider:submission.provider,model:submission.model})!==true)
       throw fail("Persisted provider receipt could not be reconciled under the active worker lease.","NEON_VIDEO_TRANSFORMATION_LEASE_CONTEXT_MISSING");
      persisted=await getTask(row.task_id,context);
     }else if(submission&&["dispatching","unknown"].includes(submission.state)){
      const reconciled=await this.reconcileApprovedSubmission(row.task_id,lease);
      if(reconciled.reconciled===true)persisted=await getTask(row.task_id,context);
      else{
       const absence=await this.resolveApprovedProviderAbsence(row.task_id,lease);
       if(absence.resolved===true){approvedAbsenceResolution=absence;persisted=await getTask(row.task_id,context);}
      }
     }
    }
    if(persisted.state!==row.state&&!(["submitting","submission_unknown"].includes(row.state)&&["submitted","failed"].includes(persisted.state)))
     throw fail("Neon transformation task state diverged from its durable reservation receipt.","NEON_VIDEO_TRANSFORMATION_INVALID_RECEIPT");
    if(["succeeded","failed","cancelled"].includes(persisted.state))taskContext.delete(row.task_id);
    return Object.freeze({id:row.task_id,state:persisted.state,providerTaskId:persisted.providerTaskId||null,
     outputAssetId:persisted.outputAssetId||row.output_asset_id||null,actualCostMicros:persisted.actualCostMicros??null,
     currency:persisted.currency??null,costEvidenceId:persisted.costEvidenceId??null,
     qaEvidenceId:persisted.qaEvidenceId??null,provider:persisted.provider??null,model:persisted.model??null,
     errorCode:persisted.errorCode??null,customerCreditsReleased:approvedAbsenceResolution?.released===true,
     customerCreditReleaseId:approvedAbsenceResolution?.releaseId??null});
   },
   async getSubmissionReceipt(taskId,lease){
    id(taskId,"Transformation task ID");const context=taskContext.get(taskId);
    if(!context||context.jobId!==lease?.jobId||context.workerId!==lease?.workerId||context.leaseToken!==lease?.leaseToken)
     throw fail("Submission receipt lookup is not bound to the active worker lease.","NEON_VIDEO_TRANSFORMATION_LEASE_CONTEXT_MISSING");
    const result=await query("select * from executive_visuals.get_video_transformation_submission_receipt_v1($1::uuid,$2::uuid,$3,$4::uuid,$5::uuid,$6::uuid)",
     [context.jobId,taskId,context.workerId,context.leaseToken,context.ownerId,context.projectId]);
    const row=result.rows?.[0]??null;
    if(row===null)return null;
    if(!UUID.test(String(row.attempt_id||""))||typeof row.provider!=="string"||typeof row.model!=="string"||
       typeof row.usage_tag!=="string"||!/^evjob:[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(row.usage_tag)||!["dispatching","submitted","unknown","rejected"].includes(row.state)||
       !Number.isSafeInteger(Number(row.conflict_count))||
       row.provider_task_id!==null&&typeof row.provider_task_id!=="string")
     throw fail("Neon submission receipt lookup returned an invalid durable record.","NEON_VIDEO_TRANSFORMATION_INVALID_RECEIPT");
    return Object.freeze({attemptId:row.attempt_id,provider:row.provider,model:row.model,usageTag:row.usage_tag,
     state:row.state,providerTaskId:row.provider_task_id||null,conflictCount:Number(row.conflict_count)});
   },
   async reconcileApprovedSubmission(taskId,lease){
    id(taskId,"Transformation task ID");const context=taskContext.get(taskId);
    if(!context||context.jobId!==lease?.jobId||context.workerId!==lease?.workerId||context.leaseToken!==lease?.leaseToken)
     throw fail("Approved provider reconciliation is not bound to the active worker lease.","NEON_VIDEO_TRANSFORMATION_LEASE_CONTEXT_MISSING");
    const result=await query("select * from executive_visuals.reconcile_approved_video_transformation_submission_v1($1::uuid,$2::uuid,$3,$4::uuid,$5::uuid,$6::uuid)",
     [context.jobId,taskId,context.workerId,context.leaseToken,context.ownerId,context.projectId]);
    const row=result.rows?.[0];
    if(!row||typeof row.reconciled!=="boolean"||typeof row.replayed!=="boolean")
     throw fail("Approved provider reconciliation returned an invalid durable receipt.","NEON_VIDEO_TRANSFORMATION_INVALID_RECEIPT");
    if(row.reconciled===false)return Object.freeze({reconciled:false,replayed:false,providerTaskId:null,provider:null,model:null});
    if(!UUID.test(String(row.receipt_id||""))||typeof row.provider_task_id!=="string"||!row.provider_task_id.trim()||
       typeof row.provider!=="string"||typeof row.model!=="string")
     throw fail("Approved provider reconciliation returned an incomplete provider task identity.","NEON_VIDEO_TRANSFORMATION_INVALID_RECEIPT");
    return Object.freeze({reconciled:true,replayed:row.replayed,receiptId:row.receipt_id,
     providerTaskId:row.provider_task_id,provider:row.provider,model:row.model});
   },
   async resolveApprovedProviderAbsence(taskId,lease){
    id(taskId,"Transformation task ID");const context=taskContext.get(taskId);
    if(!context||context.jobId!==lease?.jobId||context.workerId!==lease?.workerId||context.leaseToken!==lease?.leaseToken)
     throw fail("Approved provider-absence resolution is not bound to the active worker lease.","NEON_VIDEO_TRANSFORMATION_LEASE_CONTEXT_MISSING");
    const result=await query("select * from executive_visuals.resolve_approved_video_transformation_provider_absence_v1($1::uuid,$2::uuid,$3,$4::uuid,$5::uuid,$6::uuid)",
     [context.jobId,taskId,context.workerId,context.leaseToken,context.ownerId,context.projectId]);
    const row=result.rows?.[0];
    if(!row||typeof row.resolved!=="boolean"||typeof row.released!=="boolean"||typeof row.replayed!=="boolean"||
       row.release_id!==null&&!UUID.test(String(row.release_id))||
       row.balance!==null&&!Number.isSafeInteger(Number(row.balance)))
     throw fail("Approved provider-absence resolution returned an invalid durable receipt.","NEON_VIDEO_TRANSFORMATION_INVALID_RECEIPT");
    return Object.freeze({resolved:row.resolved,released:row.released,releaseId:row.release_id||null,
     balance:row.balance===null?null:Number(row.balance),replayed:row.replayed});
   },
   async beginSubmission(taskId,{provider,model,idempotencyKey,lease}={}){
    id(taskId,"Transformation task ID");text(provider,"Provider",100);text(model,"Model",160);text(idempotencyKey,"Submission idempotency key",200);
    const context=taskContext.get(taskId);
    if(!context||context.jobId!==lease?.jobId||context.workerId!==lease?.workerId||context.leaseToken!==lease?.leaseToken)
     throw fail("Transformation submission is not bound to the active worker lease.","NEON_VIDEO_TRANSFORMATION_LEASE_CONTEXT_MISSING");
    const result=await query("select * from executive_visuals.begin_video_transformation_submission_v1($1::uuid,$2::uuid,$3,$4::uuid,$5::uuid,$6::uuid,$7,$8,$9)",
     [context.jobId,taskId,context.workerId,context.leaseToken,context.ownerId,context.projectId,provider,model,idempotencyKey]);
    const row=result.rows?.[0];
    if(!row||!UUID.test(String(row.attempt_id||""))||typeof row.usage_tag!=="string"||
       !/^evjob:[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(row.usage_tag)||!["dispatching","submitted","unknown","rejected"].includes(row.state)||
       typeof row.replayed!=="boolean")throw fail("Neon submission intent returned an invalid receipt.","NEON_VIDEO_TRANSFORMATION_INVALID_RECEIPT");
    return Object.freeze({attemptId:row.attempt_id,usageTag:row.usage_tag,state:row.state,replayed:row.replayed});
   },
   async recordProviderReceipt(taskId,{provider,providerTaskId,lease}={}){
    id(taskId,"Transformation task ID");text(provider,"Provider",100);text(providerTaskId,"Provider task ID",240);
    const context=taskContext.get(taskId);
    if(!context||context.jobId!==lease?.jobId||context.workerId!==lease?.workerId||context.leaseToken!==lease?.leaseToken)
     throw fail("Provider receipt is not bound to the active worker lease.","NEON_VIDEO_TRANSFORMATION_LEASE_CONTEXT_MISSING");
    const result=await query("select * from executive_visuals.record_video_transformation_provider_receipt_v1($1::uuid,$2::uuid,$3,$4::uuid,$5::uuid,$6::uuid,$7,$8)",
     [context.jobId,taskId,context.workerId,context.leaseToken,context.ownerId,context.projectId,provider,providerTaskId]);
    const row=result.rows?.[0];
    if(!row||!UUID.test(String(row.receipt_id||""))||typeof row.usage_tag!=="string"||!/^evjob:[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(row.usage_tag)||typeof row.replayed!=="boolean"||typeof row.conflict!=="boolean")
     throw fail("Neon provider task receipt returned an invalid durable record.","NEON_VIDEO_TRANSFORMATION_INVALID_RECEIPT");
    return Object.freeze({receiptId:row.receipt_id,usageTag:row.usage_tag,replayed:row.replayed,conflict:row.conflict});
   },
   async markSubmissionReceiptRejected(taskId,{provider,lease}={}){
    id(taskId,"Transformation task ID");text(provider,"Provider",100);
    const context=taskContext.get(taskId);
    if(!context||context.jobId!==lease?.jobId||context.workerId!==lease?.workerId||context.leaseToken!==lease?.leaseToken)
     throw fail("Rejected submission is not bound to the active worker lease.","NEON_VIDEO_TRANSFORMATION_LEASE_CONTEXT_MISSING");
    const result=await query("select executive_visuals.reject_video_transformation_submission_v1($1::uuid,$2::uuid,$3,$4::uuid,$5::uuid,$6::uuid,$7) as changed",
     [context.jobId,taskId,context.workerId,context.leaseToken,context.ownerId,context.projectId,provider]);
    return result.rows?.[0]?.changed===true;
   },
   async markSubmissionReceiptUnknown(taskId,{provider,lease}={}){
    id(taskId,"Transformation task ID");text(provider,"Provider",100);
    const context=taskContext.get(taskId);
    if(!context||context.jobId!==lease?.jobId||context.workerId!==lease?.workerId||context.leaseToken!==lease?.leaseToken)
     throw fail("Ambiguous submission is not bound to the active worker lease.","NEON_VIDEO_TRANSFORMATION_LEASE_CONTEXT_MISSING");
    const result=await query("select executive_visuals.mark_video_transformation_submission_unknown_v1($1::uuid,$2::uuid,$3,$4::uuid,$5::uuid,$6::uuid,$7) as changed",
     [context.jobId,taskId,context.workerId,context.leaseToken,context.ownerId,context.projectId,provider]);
    return result.rows?.[0]?.changed===true;
   },
   markSubmitting:(taskId,lease)=>transition(taskId,lease,"submitting"),
   markSubmitted:(taskId,details,lease)=>transition(taskId,lease,"submitted",details),
   async markSubmissionUnknown(taskId,details,lease){const changed=await transition(taskId,lease,"submission_unknown",details);if(changed)taskContext.delete(taskId);return changed;},
   markProcessing:(taskId,details,lease)=>transition(taskId,lease,"processing",details),
   async markFailed(taskId,details,lease){const changed=await transition(taskId,lease,"failed",details);if(changed)taskContext.delete(taskId);return changed;},
   async markSucceeded(taskId,details,lease){
    id(taskId,"Transformation task ID");const context=taskContext.get(taskId);
    if(!context||context.jobId!==lease?.jobId||context.workerId!==lease?.workerId||context.leaseToken!==lease?.leaseToken)throw fail("Transformation success is not bound to the active worker lease.","NEON_VIDEO_TRANSFORMATION_LEASE_CONTEXT_MISSING");
    const result=await query("select executive_visuals.succeed_video_transformation_task_v1($1::uuid,$2::uuid,$3,$4::uuid,$5::uuid,$6::bigint,$7,$8,$9) as changed",
     [taskId,context.jobId,context.workerId,context.leaseToken,details.outputAssetId,details.actualCostMicros,details.currency,details.costEvidenceId,details.qaEvidenceId]);
    const changed=result.rows?.[0]?.changed===true;if(changed)taskContext.delete(taskId);return changed;
   },
   async get(taskId){
    id(taskId,"Transformation task ID");const context=taskContext.get(taskId);
    if(!context)throw fail("Transformation task is not bound to this worker process.","NEON_VIDEO_TRANSFORMATION_TASK_CONTEXT_MISSING");
    return getTask(taskId,context);
   }
  }),
  async checkReadiness(){
   const result=await query("select to_regclass('executive_visuals.video_transformation_plans') is not null as plans_ready,to_regclass('executive_visuals.video_transformation_tasks') is not null as tasks_ready,to_regprocedure('executive_visuals.create_video_transformation_plan_v2(uuid,uuid,uuid,uuid,text,text,integer,jsonb,jsonb,jsonb,boolean,boolean,text,text)') is not null as create_plan_ready,to_regprocedure('executive_visuals.approve_video_transformation_plan_v2(uuid,uuid,bigint,bigint,text,text,text,bigint,bigint,text,bigint)') is not null as approve_plan_ready,to_regprocedure('executive_visuals.reserve_video_transformation_task_v1(uuid,text,uuid,uuid,uuid,uuid,text)') is not null as reserve_task_ready,to_regprocedure('executive_visuals.transition_video_transformation_task_v1(uuid,uuid,text,uuid,text,text,text,text,text,text,text)') is not null as transition_task_ready,to_regprocedure('executive_visuals.succeed_video_transformation_task_v1(uuid,uuid,text,uuid,uuid,bigint,text,text,text)') is not null as succeed_task_ready,to_regprocedure('executive_visuals.get_video_transformation_task_v1(uuid,uuid,uuid)') is not null as get_task_ready,to_regprocedure('executive_visuals.list_video_transformation_plans_v1(uuid,uuid)') is not null as list_plan_ready,to_regclass('executive_visuals.video_transformation_submission_receipts') is not null as submission_table_ready,to_regclass('executive_visuals.video_transformation_submission_conflicts') is not null as submission_conflicts_ready,to_regprocedure('executive_visuals.begin_video_transformation_submission_v1(uuid,uuid,text,uuid,uuid,uuid,text,text,text)') is not null as begin_submission_ready,to_regprocedure('executive_visuals.record_video_transformation_provider_receipt_v1(uuid,uuid,text,uuid,uuid,uuid,text,text)') is not null as provider_receipt_ready,to_regprocedure('executive_visuals.get_video_transformation_submission_receipt_v1(uuid,uuid,text,uuid,uuid,uuid)') is not null as get_submission_receipt_ready,to_regprocedure('executive_visuals.mark_video_transformation_submission_unknown_v1(uuid,uuid,text,uuid,uuid,uuid,text)') is not null as submission_unknown_ready,to_regprocedure('executive_visuals.reject_video_transformation_submission_v1(uuid,uuid,text,uuid,uuid,uuid,text)') is not null as submission_reject_ready,to_regclass('executive_visuals.ev_transform_submission_provider_task_uq') is not null as submission_unique_task_ready,to_regprocedure('executive_visuals.reconcile_approved_video_transformation_submission_v1(uuid,uuid,text,uuid,uuid,uuid)') is not null as operator_reconciliation_ready,to_regprocedure('executive_visuals.resolve_approved_video_transformation_provider_absence_v1(uuid,uuid,text,uuid,uuid,uuid)') is not null as operator_absence_resolution_ready,to_regprocedure('executive_visuals.get_video_transformation_operator_absence_readiness_v1()') is not null as operator_absence_readiness_probe_ready");
   const row=result.rows?.[0]||{};
   let absenceReadiness={};
   if(row.operator_absence_readiness_probe_ready===true){
    try{
     const absence=await query("select * from executive_visuals.get_video_transformation_operator_absence_readiness_v1()");
     absenceReadiness=absence.rows?.[0]||{};
    }catch{
     absenceReadiness={absence_resolution_rpc_ready:false,worker_only_grant_ready:false,
      absence_event_type_ready:false,unsubmitted_credit_release_ready:false};
    }
   }
   const readiness={...row,...absenceReadiness};
   return Object.freeze({ready:Object.values(readiness).every(value=>value===true),...readiness});
  }
 });
}
