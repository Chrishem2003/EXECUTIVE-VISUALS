const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const HASH=/^[a-f0-9]{64}$/i;
const object=value=>value!==null&&typeof value==="object"&&!Array.isArray(value);
const fail=(message,code)=>Object.assign(new Error(message),{code});
function id(value,label){if(!UUID.test(String(value||"")))throw new Error(label+" must be a UUID.");return value;}
function text(value,label,max=240){if(typeof value!=="string"||!value.trim()||value.length>max)throw new Error(label+" is required and must be bounded.");return value;}
function jsonObject(value,label,maxBytes=65536){if(!object(value)||Buffer.byteLength(JSON.stringify(value),"utf8")>maxBytes)throw new Error(label+" must be a bounded JSON object.");}
function boundedPositive(value,label,max=1000000){if(typeof value!=="number"||!Number.isFinite(value)||value<=0||value>max)throw new Error(label+" must be a positive bounded number.");return value;}
function evidenceObject(value,label="Transformation financial evidence"){jsonObject(value,label,8000);return value;}

export function createNeonVideoTransformationRepository({pool}={}){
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
 async function releaseNoSubmissionReservation(taskId,context,lease){
  const task=await getTask(taskId,context);
  if(!task||!["failed","cancelled"].includes(task.state)||task.providerTaskId)return false;
  const proof={evidenceType:"verified_no_submission",evidenceId:"neon-task-terminal-no-submission:"+taskId,
   evidenceReference:"neon-task-state:"+task.state+":no-provider-task:"+taskId};
  const result=await query("select * from executive_visuals.release_video_transformation_financials_v1($1::uuid,$2::uuid,$3,$4::uuid,$5::jsonb)",
   [taskId,context.jobId,lease.workerId,lease.leaseToken,JSON.stringify(proof)]);
  const row=result.rows?.[0];
  if(!row||!UUID.test(String(row.receipt_id||""))||typeof row.replayed!=="boolean")
   throw fail("Verified no-submission credit release returned an invalid receipt.","NEON_VIDEO_TRANSFORMATION_FINANCIAL_INVALID_RECEIPT");
  return true;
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
   if(!Number.isSafeInteger(estimatedCostMicros)||estimatedCostMicros<0||!Number.isSafeInteger(approvedBudgetMicros)||approvedBudgetMicros<estimatedCostMicros)throw new Error("Transformation approval requires a non-negative estimate and a covering budget.");
   if(!/^[A-Z]{3}$/.test(String(currency||"")))throw new Error("Transformation currency must be an ISO-style three-letter code.");
   text(adapterId,"Transformation adapter ID",80);text(capability,"Transformation capability",120);
   const result=await query("select executive_visuals.approve_video_transformation_plan_v1($1::uuid,$2::uuid,$3::bigint,$4::bigint,$5,$6,$7) as plan",
    [planId,ownerId,estimatedCostMicros,approvedBudgetMicros,currency,adapterId,capability]);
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
    const persisted=await getTask(row.task_id,context);
    if(!persisted||persisted.id!==row.task_id||persisted.state!==row.state)
     throw fail("Neon transformation task reservation could not be reconciled with its durable task record.","NEON_VIDEO_TRANSFORMATION_INVALID_RECEIPT");
    if(["failed","cancelled"].includes(row.state)){
     try{await releaseNoSubmissionReservation(row.task_id,context,lease);}
     catch(error){if(!String(error?.message||"").includes("VIDEO_TRANSFORMATION_CUSTOMER_RESERVATION_MISSING"))throw error;}
     taskContext.delete(row.task_id);
     return Object.freeze({id:row.task_id,state:row.state,providerTaskId:row.provider_task_id||null,
      outputAssetId:row.output_asset_id||null,actualCostMicros:persisted.actualCostMicros??null,
      currency:persisted.currency??null,costEvidenceId:persisted.costEvidenceId??null,
      qaEvidenceId:persisted.qaEvidenceId??null,provider:persisted.provider??null,model:persisted.model??null});
    }
    let financialRow;
    try{
     const financial=await query("select * from executive_visuals.reserve_video_transformation_financials_v1($1::uuid,$2::uuid,$3,$4::uuid)",
      [row.task_id,lease.jobId,lease.workerId,lease.leaseToken]);
     financialRow=financial.rows?.[0];
     if(!financialRow||!UUID.test(String(financialRow.reservation_id||""))||
        !Number.isSafeInteger(Number(financialRow.reserved_credits))||Number(financialRow.reserved_credits)<1||
        typeof financialRow.replayed!=="boolean")
      throw fail("Transformation customer-credit and provider-budget reservation was not durably confirmed.","NEON_VIDEO_TRANSFORMATION_FINANCIAL_RESERVATION_INVALID");
    }catch(error){
     try{
      await transition(row.task_id,lease,"failed",{code:"VIDEO_TRANSFORMATION_FINANCIAL_RESERVATION_FAILED"});
      await releaseNoSubmissionReservation(row.task_id,context,lease);
     }catch{}
     taskContext.delete(row.task_id);
     throw error;
    }
    return Object.freeze({id:row.task_id,state:row.state,providerTaskId:row.provider_task_id||null,
     outputAssetId:row.output_asset_id||null,actualCostMicros:persisted.actualCostMicros??null,
     currency:persisted.currency??null,costEvidenceId:persisted.costEvidenceId??null,
     qaEvidenceId:persisted.qaEvidenceId??null,provider:persisted.provider??null,model:persisted.model??null});
   },
   markSubmitting:(taskId,lease)=>transition(taskId,lease,"submitting"),
   markSubmitted:(taskId,details,lease)=>transition(taskId,lease,"submitted",details),
   async markSubmissionUnknown(taskId,details,lease){const changed=await transition(taskId,lease,"submission_unknown",details);if(changed)taskContext.delete(taskId);return changed;},
   markProcessing:(taskId,details,lease)=>transition(taskId,lease,"processing",details),
   async markFailed(taskId,details,lease){
    const changed=await transition(taskId,lease,"failed",details);
    const context=taskContext.get(taskId);
    if(context)await releaseNoSubmissionReservation(taskId,context,lease);
    if(changed||context)taskContext.delete(taskId);
    return changed;
   },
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
  async configureCreditPolicy({ownerId,projectId,adapterId,provider,model,currency="USD",creditsPerUsd,maxCustomerCreditsPerJob,enabled=false}={}){
   id(ownerId,"Owner ID");id(projectId,"Project ID");text(adapterId,"Transformation adapter ID",80);
   text(provider,"Transformation provider",100);text(model,"Transformation model",160);
   if(!/^[A-Z]{3}$/.test(String(currency||"")))throw new Error("Transformation credit-policy currency must be a three-letter code.");
   boundedPositive(creditsPerUsd,"Customer credits per USD",1000000);
   if(!Number.isSafeInteger(maxCustomerCreditsPerJob)||maxCustomerCreditsPerJob<1||maxCustomerCreditsPerJob>100000000||typeof enabled!=="boolean")
    throw new Error("Transformation customer-credit policy limits are invalid.");
   const result=await query("select executive_visuals.configure_video_transformation_credit_policy_v1($1::uuid,$2::uuid,$3,$4,$5,$6,$7::numeric,$8::bigint,$9) as configured",
    [ownerId,projectId,adapterId,provider,model,currency,creditsPerUsd,maxCustomerCreditsPerJob,enabled]);
   if(result.rows?.[0]?.configured!==true)throw fail("Neon transformation credit policy was not confirmed.","NEON_VIDEO_TRANSFORMATION_FINANCIAL_INVALID_RECEIPT");
   return true;
  },
  async settleCustomerCredits({ownerId,projectId,jobId,taskId,providerTaskId,actualCostMicros,currency,costEvidenceId,lease}={}){
   id(ownerId,"Owner ID");id(projectId,"Project ID");id(jobId,"Job ID");id(taskId,"Transformation task ID");
   id(lease?.leaseToken,"Worker lease token");text(lease?.workerId,"Worker ID",128);
   text(providerTaskId,"Provider task ID",256);text(costEvidenceId,"Provider cost evidence reference",1000);
   if(lease.jobId!==jobId||!Number.isSafeInteger(actualCostMicros)||actualCostMicros<0||actualCostMicros>100000000000||
      !/^[A-Z]{3}$/.test(String(currency||"")))throw new Error("Transformation settlement actuals or lease scope are invalid.");
   const proof={providerTaskId,provider:null,model:null,evidenceType:"provider_usage_reconciliation",evidenceId:costEvidenceId,evidenceReference:costEvidenceId};
   const task=await getTask(taskId,{jobId,ownerId,projectId});
   if(!task||task.providerTaskId!==providerTaskId||task.actualCostMicros!==actualCostMicros||
      task.currency!==currency||task.costEvidenceId!==costEvidenceId||!task.provider||!task.model)
    throw fail("Transformation settlement does not match the durable provider-task cost evidence.","NEON_VIDEO_TRANSFORMATION_SETTLEMENT_EVIDENCE_MISMATCH");
   proof.provider=task.provider;proof.model=task.model;
   evidenceObject(proof);
   const result=await query("select * from executive_visuals.settle_video_transformation_customer_credits_v1($1::uuid,$2::uuid,$3,$4::uuid,$5,$6::bigint,$7,$8::jsonb)",
    [taskId,jobId,lease.workerId,lease.leaseToken,providerTaskId,actualCostMicros,currency,JSON.stringify(proof)]);
   const row=result.rows?.[0];
   if(!row||!UUID.test(String(row.receipt_id||""))||!Number.isSafeInteger(Number(row.actual_credits))||
      typeof row.replayed!=="boolean")throw fail("Neon transformation settlement returned an invalid durable receipt.","NEON_VIDEO_TRANSFORMATION_FINANCIAL_INVALID_RECEIPT");
   return Object.freeze({settled:true,receiptId:row.receipt_id,ledgerEntryId:row.credit_ledger_id||null,
    balance:Number(row.balance),actualCredits:Number(row.actual_credits),replayed:row.replayed});
  },
  async releaseCustomerCredits({ownerId,projectId,jobId,taskId,lease,evidence:proof}={}){
   id(ownerId,"Owner ID");id(projectId,"Project ID");id(jobId,"Job ID");id(taskId,"Transformation task ID");
   id(lease?.leaseToken,"Worker lease token");text(lease?.workerId,"Worker ID",128);evidenceObject(proof);
   if(!["verified_no_submission","verified_no_charge_cancellation"].includes(proof.evidenceType)||
      typeof proof.evidenceId!=="string"||!proof.evidenceId.trim()||
      typeof proof.evidenceReference!=="string"||!proof.evidenceReference.trim())
    throw fail("Transformation reservation release requires explicit provider no-charge evidence.","NEON_VIDEO_TRANSFORMATION_RELEASE_EVIDENCE_INVALID");
   const task=await getTask(taskId,{jobId,ownerId,projectId});
   if(!task||!["failed","cancelled"].includes(task.state))throw fail("Only a terminal transformation with verified no-charge evidence can release its reservation.","NEON_VIDEO_TRANSFORMATION_RELEASE_NOT_ALLOWED");
   const result=await query("select * from executive_visuals.release_video_transformation_financials_v1($1::uuid,$2::uuid,$3,$4::uuid,$5::jsonb)",
    [taskId,jobId,lease.workerId,lease.leaseToken,JSON.stringify(proof)]);
   const row=result.rows?.[0];
   if(!row||!UUID.test(String(row.receipt_id||""))||typeof row.replayed!=="boolean")
    throw fail("Neon transformation reservation release returned an invalid receipt.","NEON_VIDEO_TRANSFORMATION_FINANCIAL_INVALID_RECEIPT");
   return Object.freeze({released:true,receiptId:row.receipt_id,replayed:row.replayed});
  },
  async checkReadiness(){
   const result=await query("select to_regclass('executive_visuals.video_transformation_plans') is not null as plans_ready,to_regclass('executive_visuals.video_transformation_tasks') is not null as tasks_ready,to_regprocedure('executive_visuals.create_video_transformation_plan_v2(uuid,uuid,uuid,uuid,text,text,integer,jsonb,jsonb,jsonb,boolean,boolean,text,text)') is not null as create_plan_ready,to_regprocedure('executive_visuals.approve_video_transformation_plan_v1(uuid,uuid,bigint,bigint,text,text,text)') is not null as approve_plan_ready,to_regprocedure('executive_visuals.reserve_video_transformation_task_v1(uuid,text,uuid,uuid,uuid,uuid,text)') is not null as reserve_task_ready,to_regprocedure('executive_visuals.transition_video_transformation_task_v1(uuid,uuid,text,uuid,text,text,text,text,text,text,text)') is not null as transition_task_ready,to_regprocedure('executive_visuals.succeed_video_transformation_task_v1(uuid,uuid,text,uuid,uuid,bigint,text,text,text)') is not null as succeed_task_ready,to_regprocedure('executive_visuals.get_video_transformation_task_v1(uuid,uuid,uuid)') is not null as get_task_ready,to_regprocedure('executive_visuals.list_video_transformation_plans_v1(uuid,uuid)') is not null as list_plan_ready");
   const row=result.rows?.[0]||{};
   const financial=await query("select to_regclass('executive_visuals.video_transformation_credit_policies') is not null as policy_ready,"+
    "to_regclass('executive_visuals.video_transformation_financial_reservations') is not null as reservation_ready,"+
    "exists(select 1 from information_schema.columns where table_schema='executive_visuals' and table_name='video_transformation_tasks' and column_name='submitted_at' and data_type='timestamp with time zone') as submission_timestamp_ready,"+
    "to_regprocedure('executive_visuals.get_video_transformation_task_v1(uuid,uuid,uuid)') is not null as get_task_rpc_ready,"+
    "to_regprocedure('executive_visuals.reserve_video_transformation_financials_v1(uuid,uuid,text,uuid)') is not null as reserve_rpc_ready,"+
    "to_regprocedure('executive_visuals.settle_video_transformation_customer_credits_v1(uuid,uuid,text,uuid,text,bigint,text,jsonb)') is not null as settle_rpc_ready,"+
    "to_regprocedure('executive_visuals.release_video_transformation_financials_v1(uuid,uuid,text,uuid,jsonb)') is not null as release_rpc_ready");
   const financialRow=financial.rows?.[0]||{};
   financialRow.reservation_ready=financialRow.reservation_ready===true&&financialRow.reserve_rpc_ready===true&&
    financialRow.submission_timestamp_ready===true&&financialRow.get_task_rpc_ready===true;
   financialRow.settlement_ready=financialRow.settle_rpc_ready===true;
   financialRow.release_ready=financialRow.release_rpc_ready===true;
   return Object.freeze({ready:Object.values(row).every(value=>value===true)&&
    financialRow.policy_ready===true&&financialRow.reservation_ready===true&&
    financialRow.settlement_ready===true&&financialRow.release_ready===true,
    ...row,financial:Object.freeze(financialRow)});
  }
 });
}
