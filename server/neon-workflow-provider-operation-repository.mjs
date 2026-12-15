const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const HASH=/^[a-f0-9]{64}$/i;
const object=value=>value!==null&&typeof value==="object"&&!Array.isArray(value);
const fail=(message,code)=>Object.assign(new Error(message),{code});
const OPERATIONS=new Set(["speech","sound_effect","dubbing","timeline_render"]);
const USAGE_FIELDS=new Set(["inputTokens","outputTokens","imageCount","outputVideoSeconds","renderSeconds",
 "referenceVideoSeconds","inputVideoSeconds","audioSeconds","audioMinutes","characterCount","requestCount"]);

function id(value,label){if(!UUID.test(String(value||"")))throw new Error(label+" must be a UUID.");return value;}
function text(value,label,max){if(typeof value!=="string"||!value.trim()||value.length>max)throw new Error(label+" is required and bounded.");return value.trim();}
function usage(value){
 if(!object(value)||Object.keys(value).length<1||Object.keys(value).length>12||
  Object.keys(value).some(key=>!USAGE_FIELDS.has(key))||Buffer.byteLength(JSON.stringify(value),"utf8")>8192||
  Object.entries(value).some(([key,amount])=>typeof amount!=="number"||!Number.isFinite(amount)||amount<=0||amount>1000000000||
   (["inputTokens","outputTokens","imageCount","characterCount","requestCount"].includes(key)&&!Number.isSafeInteger(amount))))
  throw fail("Provider operation usage must contain supported positive bounded billable dimensions.","WORKFLOW_PROVIDER_OPERATION_USAGE_INVALID");
 return value;
}
function rateCardSnapshot(value,provider,model){
 if(!object(value)||value.provider!==provider||value.model!==model||value.currency!=="USD"||
  typeof value.version!=="string"||!value.version.trim()||value.version.length>80||
  !(provider==="ffmpeg"&&model==="cloud-timeline-renderer"?["render_second"]:["character_block","minute"]).includes(value.billingUnit)||
  !["provider_pricing","provider_contract","admin_verified"].includes(value.sourceType)||
  !["source_linked","contract_attested","admin_attested"].includes(value.verificationStatus)||
  (value.sourceType==="provider_pricing"&&value.verificationStatus!=="source_linked")||
  (value.sourceType==="provider_contract"&&value.verificationStatus!=="contract_attested")||
  (value.sourceType==="admin_verified"&&value.verificationStatus!=="admin_attested")||
  typeof value.sourceReference!=="string"||!value.sourceReference.trim()||value.sourceReference.length>240||
  (value.sourceType==="provider_pricing"&&!/^https:\/\//i.test(String(value.sourceUrl||"")))||
  (value.sourceUrl!==undefined&&value.sourceUrl!==""&&!/^https:\/\//i.test(value.sourceUrl))||
  !Number.isFinite(Date.parse(value.sourceCheckedAt))||!Number.isFinite(Date.parse(value.effectiveFrom))||
  (value.effectiveTo!==null&&value.effectiveTo!==undefined&&!Number.isFinite(Date.parse(value.effectiveTo)))||
  !HASH.test(String(value.sourceFingerprint||""))||!object(value.rates)||
  (provider==="ffmpeg"&&model==="cloud-timeline-renderer"&&(!Number.isSafeInteger(value.rates.renderSecondMinor)||value.rates.renderSecondMinor<1))||
  Object.keys(value.rates).length<1||Object.keys(value.rates).length>80||
  Object.entries(value.rates).some(([key,amount])=>!/^[A-Za-z][A-Za-z0-9_]{0,79}$/.test(key)||!Number.isSafeInteger(amount)||amount<0)||
  !Number.isFinite(Date.parse(value.verifiedAt))||Date.parse(value.verifiedAt)<Date.parse(value.sourceCheckedAt)||
  !Number.isInteger(value.sourceFreshnessMaxDays)||value.sourceFreshnessMaxDays<1||value.sourceFreshnessMaxDays>365)
  throw fail("Provider operation requires the exact verified source-fingerprinted USD rate-card snapshot.","WORKFLOW_PROVIDER_OPERATION_RATE_CARD_INVALID");
 return value;
}
function result(value){
 if(!object(value)||value.submissionState!=="completed"||value.evidenceType!=="provider_task_receipt"||
  value.currency!=="USD"||typeof value.provider!=="string"||!value.provider.trim()||
  typeof value.model!=="string"||!value.model.trim()||!OPERATIONS.has(value.operation)||
  typeof value.providerTaskId!=="string"||!value.providerTaskId.trim()||
  typeof value.evidenceId!=="string"||!value.evidenceId.trim()||
  typeof value.evidenceReference!=="string"||!value.evidenceReference.trim()||
  !UUID.test(String(value.assetId||""))||value.actualAmount===undefined||value.actualAmount===null||!Number.isFinite(Number(value.actualAmount))||
  Number(value.actualAmount)<0||Buffer.byteLength(JSON.stringify(value),"utf8")>65536)
  throw fail("Provider operation result must contain private asset and authoritative task-receipt evidence.","WORKFLOW_PROVIDER_OPERATION_RESULT_INVALID");
 return value;
}

export function createNeonWorkflowProviderOperationRepository({pool}={}){
 if(typeof pool?.query!=="function")throw new TypeError("Workflow provider-operation repository requires a PostgreSQL pool.");
 async function query(sql,values=[]){
  try{return await pool.query(sql,values);}
  catch(error){throw fail(String(error?.message||"Neon provider-operation request failed.").slice(0,300),"NEON_WORKFLOW_PROVIDER_OPERATION_DATABASE_ERROR");}
 }
 return Object.freeze({
  async checkReadiness(){
   const result=await query(`select
    to_regclass('executive_visuals.workflow_provider_operations') is not null as table_ready,
    to_regprocedure('executive_visuals.begin_workflow_provider_operation_v1(uuid,uuid,uuid,uuid,text,text,text,text,text,text,numeric,jsonb)') is not null as begin_ready,
    to_regprocedure('executive_visuals.mark_workflow_provider_operation_submitting_v1(uuid,uuid,uuid,text)') is not null as submitting_ready,
    to_regprocedure('executive_visuals.record_workflow_provider_operation_submission_v1(uuid,uuid,uuid,text,jsonb)') is not null as submission_ready,
    to_regprocedure('executive_visuals.complete_workflow_provider_operation_v1(uuid,uuid,uuid,jsonb)') is not null as complete_ready,
    to_regprocedure('executive_visuals.get_workflow_provider_operation_v1(uuid,text,uuid,uuid,text,text)') is not null as get_ready,
    to_regprocedure('executive_visuals.mark_workflow_provider_operation_reconciliation_required_v1(uuid,uuid,uuid,text)') is not null as reconciliation_ready,
    coalesce((select pg_get_constraintdef(c.oid) like '%timeline_render%' from pg_constraint c where c.conname='workflow_provider_operations_operation_check' and c.conrelid=to_regclass('executive_visuals.workflow_provider_operations')),false) as timeline_operation_ready,
    coalesce((select pg_get_constraintdef(c.oid) like '%render_second%' from pg_constraint c where c.conname='ev_workflow_provider_operation_rate_card_snapshot_check' and c.conrelid=to_regclass('executive_visuals.workflow_provider_operations')),false) as timeline_rate_card_ready,
    coalesce(pg_get_functiondef(to_regprocedure('executive_visuals.begin_workflow_provider_operation_v1(uuid,uuid,uuid,uuid,text,text,text,text,text,text,numeric,jsonb)')) like '%timeline_render%',false) as timeline_begin_ready`);
   const row=result.rows?.[0]||{};
   const checks={table:row.table_ready===true,begin:row.begin_ready===true,markSubmitting:row.submitting_ready===true,
    recordSubmission:row.submission_ready===true,complete:row.complete_ready===true,get:row.get_ready===true,
    reconciliation:row.reconciliation_ready===true,
    timelineRender:row.timeline_operation_ready===true&&row.timeline_rate_card_ready===true&&row.timeline_begin_ready===true};
   const {timelineRender,...coreChecks}=checks;
   return Object.freeze({ready:Object.values(coreChecks).every(Boolean),timelineRenderReady:timelineRender,checks:Object.freeze(checks)});
  },
  async beginOperation(input={}){
   const runId=id(input.runId,"Workflow run ID"),jobId=id(input.jobId,"Workflow job ID"),
    ownerId=id(input.ownerId,"Owner ID"),projectId=id(input.projectId,"Project ID"),
    nodeId=text(input.nodeId,"Workflow node ID",256),provider=text(input.provider,"Provider",100).toLowerCase(),
    model=text(input.model,"Provider model",160),operation=text(input.operation,"Provider operation",32),
    idempotencyKey=text(input.idempotencyKey,"Provider idempotency key",180),
    requestHash=String(input.requestHash||"").toLowerCase(),maximumUsd=Number(input.maximumUsd),
    safeRateCardSnapshot=rateCardSnapshot(input.rateCardSnapshot,provider,model);
   if(!HASH.test(requestHash)||idempotencyKey!=="workflow:"+runId+":"+nodeId||!OPERATIONS.has(operation)||
    !/^[a-z0-9][a-z0-9._-]{0,99}$/.test(provider)||!Number.isFinite(maximumUsd)||maximumUsd<=0||maximumUsd>1000000||
    Math.round(maximumUsd*1_000_000)!==maximumUsd*1_000_000)
    throw fail("Provider operation admission does not match its immutable quote and workflow identity.","WORKFLOW_PROVIDER_OPERATION_INPUT_INVALID");
   if(operation==="timeline_render"
      ?provider!=="ffmpeg"||model!=="cloud-timeline-renderer"||safeRateCardSnapshot.billingUnit!=="render_second"
      :safeRateCardSnapshot.billingUnit==="render_second")
    throw fail("Internal FFmpeg render-second pricing is valid only for the timeline_render operation.","WORKFLOW_PROVIDER_OPERATION_RATE_CARD_INVALID");
   const response=await query("select * from executive_visuals.begin_workflow_provider_operation_v1($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5,$6,$7,$8,$9,$10,$11::numeric,$12::jsonb)",
    [runId,jobId,ownerId,projectId,nodeId,provider,model,operation,idempotencyKey,requestHash,maximumUsd.toFixed(6),JSON.stringify(safeRateCardSnapshot)]);
   const row=response.rows?.[0];
   if(!row||!UUID.test(String(row.operation_id||""))||!["new","completed","reconciliation_required"].includes(row.state)||
    typeof row.replayed!=="boolean"||(row.state==="completed"&&!object(row.result)))
    throw fail("Neon provider-operation admission returned an invalid journal receipt.","NEON_WORKFLOW_PROVIDER_OPERATION_INVALID_RECEIPT");
   return Object.freeze({operationId:row.operation_id,state:row.state,result:row.result||null,replayed:row.replayed});
  },
  async markSubmitting({operationId,ownerId,projectId,requestHash}={}){
   id(operationId,"Provider operation ID");id(ownerId,"Owner ID");id(projectId,"Project ID");
   if(!HASH.test(String(requestHash||"")))throw new Error("Provider operation request hash must be SHA-256.");
   const response=await query("select executive_visuals.mark_workflow_provider_operation_submitting_v1($1::uuid,$2::uuid,$3::uuid,$4) as recorded",
    [operationId,ownerId,projectId,String(requestHash).toLowerCase()]);
   return Object.freeze({recorded:response.rows?.[0]?.recorded===true});
  },
  async recordSubmission({operationId,ownerId,projectId,providerRequestId=null,usage:billableUsage}={}){
   id(operationId,"Provider operation ID");id(ownerId,"Owner ID");id(projectId,"Project ID");
   if(providerRequestId!==null)text(providerRequestId,"Provider request ID",240);
   const safeUsage=usage(billableUsage);
   const response=await query("select executive_visuals.record_workflow_provider_operation_submission_v1($1::uuid,$2::uuid,$3::uuid,$4,$5::jsonb) as recorded",
    [operationId,ownerId,projectId,providerRequestId,JSON.stringify(safeUsage)]);
   return Object.freeze({recorded:response.rows?.[0]?.recorded===true,providerRequestId});
  },
  async completeOperation({operationId,ownerId,projectId,result:operationResult}={}){
   id(operationId,"Provider operation ID");id(ownerId,"Owner ID");id(projectId,"Project ID");
   const safeResult=result(operationResult);
   const response=await query("select executive_visuals.complete_workflow_provider_operation_v1($1::uuid,$2::uuid,$3::uuid,$4::jsonb) as completed",
    [operationId,ownerId,projectId,JSON.stringify(safeResult)]);
   return Object.freeze({settled:response.rows?.[0]?.completed===true});
  },
  async markReconciliationRequired({operationId,ownerId,projectId,errorCode="PROVIDER_OPERATION_AMBIGUOUS"}={}){
   id(operationId,"Provider operation ID");id(ownerId,"Owner ID");id(projectId,"Project ID");
   if(typeof errorCode!=="string"||!/^[A-Z0-9_]{1,100}$/.test(errorCode))
    throw fail("Provider operation reconciliation error code is invalid.","WORKFLOW_PROVIDER_OPERATION_RECONCILIATION_INPUT_INVALID");
   const response=await query("select executive_visuals.mark_workflow_provider_operation_reconciliation_required_v1($1::uuid,$2::uuid,$3::uuid,$4) as recorded",
    [operationId,ownerId,projectId,errorCode]);
   return Object.freeze({recorded:response.rows?.[0]?.recorded===true});
  },
  async getOperation({runId,nodeId,ownerId,projectId,provider,operation}={}){
   id(runId,"Workflow run ID");id(ownerId,"Owner ID");id(projectId,"Project ID");
   text(nodeId,"Workflow node ID",256);text(provider,"Provider",100);text(operation,"Provider operation",32);
   if(!OPERATIONS.has(operation))throw new Error("Provider operation is unsupported.");
   const response=await query("select executive_visuals.get_workflow_provider_operation_v1($1::uuid,$2,$3::uuid,$4::uuid,$5,$6) as operation",
    [runId,nodeId,ownerId,projectId,provider.toLowerCase(),operation]);
   const value=response.rows?.[0]?.operation??null;
   if(value===null)return null;
   if(!object(value)||value.runId!==runId||value.nodeId!==nodeId||value.ownerId!==ownerId||
    value.projectId!==projectId||value.provider!==provider.toLowerCase()||value.operation!==operation||
    !UUID.test(String(value.id||""))||!object(value.rateCardSnapshot)||value.rateCardSnapshot.provider!==value.provider||
    value.rateCardSnapshot.model!==value.model||value.rateCardSnapshot.currency!=="USD")
    throw fail("Neon provider-operation lookup returned a cross-tenant or malformed record.","NEON_WORKFLOW_PROVIDER_OPERATION_INVALID_RECEIPT");
   return Object.freeze(value);
  }
 });
}
