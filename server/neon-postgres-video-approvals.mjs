import { createHash } from "node:crypto";

const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const HASH=/^[a-f0-9]{64}$/;
const fail=(message,code)=>Object.assign(new Error(message),{code});
const canonical=value=>Array.isArray(value)?value.map(canonical):value&&typeof value==="object"?Object.fromEntries(Object.keys(value).sort().map(key=>[key,canonical(value[key])])):value;
const digest=value=>createHash("sha256").update(JSON.stringify(canonical(value))).digest("hex");

function validateApproval(input){
 if(!input||typeof input!=="object"||Array.isArray(input))throw new Error("Neon approval registration requires an object.");
 for(const [key,value] of [["id",input.id],["ownerId",input.ownerId],["projectId",input.projectId]])if(!UUID.test(String(value||"")))throw new Error("Neon approval "+key+" must be a UUID.");
 if(typeof input.idempotencyKey!=="string"||input.idempotencyKey.length<8||input.idempotencyKey.length>200)throw new Error("Neon approval idempotency key is invalid.");
 if(!HASH.test(String(input.requestHash||"")))throw new Error("Neon approval request hash is invalid.");
 if(!/^[A-Z]{3}$/.test(String(input.currency||"")))throw new Error("Neon approval currency is invalid.");
 if(!Number.isSafeInteger(input.quotedAmountMicros)||input.quotedAmountMicros<1||!Number.isSafeInteger(input.budgetCeilingMicros)||input.budgetCeilingMicros<input.quotedAmountMicros)throw new Error("Neon approval quote and ceiling must be positive safe micro-units.");
 let snapshot=input.snapshotJson;
 if(typeof snapshot==="string"){try{snapshot=JSON.parse(snapshot);}catch{throw new Error("Neon approval snapshot is invalid JSON.");}}
 if(!snapshot||typeof snapshot!=="object"||Array.isArray(snapshot)||!Array.isArray(snapshot.shots)||snapshot.shots.length<1||snapshot.shots.length>12)throw new Error("Neon approval snapshot must contain 1–12 shots.");
 if(Buffer.byteLength(JSON.stringify(snapshot),"utf8")>1024*1024)throw new Error("Neon approval snapshot exceeds 1 MiB.");
 const shots=snapshot.shots.map((shot,index)=>{
  if(!shot||typeof shot!=="object"||Array.isArray(shot)||typeof shot.provider!=="string"||!shot.provider.trim()||typeof shot.model!=="string"||!shot.model.trim()||!Number.isSafeInteger(shot.estimatedCostMicros)||shot.estimatedCostMicros<1)throw new Error("Neon approval shot "+index+" is missing its provider, model or verified price.");
  const approvedMax=shot.approvedMaxAmountMicros===undefined?shot.estimatedCostMicros:shot.approvedMaxAmountMicros;
  if(!Number.isSafeInteger(approvedMax)||approvedMax<shot.estimatedCostMicros)throw new Error("Neon approval shot "+index+" has an invalid approved spending ceiling.");
  const governedProviders=new Set(["replicate","google-veo","heygen","elevenlabs"]);
  if(governedProviders.has(shot.provider)){
   const policy=shot.commercialPolicySnapshot;
   if(!policy||typeof policy!=="object"||Array.isArray(policy)||
      policy.provider!==shot.provider||policy.model!==shot.model||
      typeof policy.operation!=="string"||!policy.operation.trim()||
      typeof policy.policyVersion!=="string"||!policy.policyVersion.trim()||
      typeof policy.pricingVersion!=="string"||!policy.pricingVersion.trim()||
      typeof policy.sourceUrl!=="string"||!policy.sourceUrl.startsWith("https://")||
      !Number.isFinite(policy.targetGrossMargin)||policy.targetGrossMargin<0||policy.targetGrossMargin>0.9||
      !Number.isFinite(policy.paymentFeeRate)||policy.paymentFeeRate<0||policy.paymentFeeRate>0.2||policy.targetGrossMargin+policy.paymentFeeRate>=0.95||
      !Number.isFinite(policy.paymentFeeFixedUsd)||policy.paymentFeeFixedUsd<0||
      !Number.isFinite(policy.operatingCostUsd)||policy.operatingCostUsd<0||
      !Number.isFinite(policy.minimumMarkup)||policy.minimumMarkup<0||policy.minimumMarkup>10||
      !Number.isSafeInteger(policy.creditsPerUsd)||policy.creditsPerUsd<1||policy.creditsPerUsd>1000000||
      Buffer.byteLength(JSON.stringify(policy),"utf8")>8192){
    throw new Error("Neon approval shot "+index+" requires a complete, bounded immutable commercial policy and rate-card snapshot.");
   }
  }
  return shot;
 });
 if(shots.reduce((sum,shot)=>sum+shot.estimatedCostMicros,0)!==input.quotedAmountMicros)throw new Error("Neon approval shot prices do not sum to the approved quote.");
 const approvedTotal=shots.reduce((sum,shot)=>sum+(shot.approvedMaxAmountMicros===undefined?shot.estimatedCostMicros:shot.approvedMaxAmountMicros),0);
 if(!Number.isSafeInteger(approvedTotal)||approvedTotal>input.budgetCeilingMicros)throw new Error("Per-shot approved spending ceilings exceed the production budget ceiling.");
 return {...input,snapshotJson:snapshot};
}

/**
 * Durable bridge from the existing server-approved production snapshot to
 * Neon jobs. Customer credits are quoted by an injected server-side policy;
 * browser-supplied credit quantities are never accepted.
 */
export function createNeonVideoGenerationRepositories({pool,quoteCustomerCredits,approvalTtlSeconds=900}={}){
 if(!pool||typeof pool.query!=="function")throw new Error("Neon approval bridge requires a pg-compatible query pool.");
 if(typeof quoteCustomerCredits!=="function")throw new Error("Neon approval bridge requires a server-side customer-credit quote policy.");
 if(!Number.isInteger(approvalTtlSeconds)||approvalTtlSeconds<30||approvalTtlSeconds>900)throw new Error("Neon budget approval TTL must be 30–900 seconds.");

 function approvalRow(row){
  if(!row)return null;
  const snapshot=typeof row.snapshot_json==="string"?JSON.parse(row.snapshot_json):row.snapshot_json;
  return {id:row.id,ownerId:row.owner_id,projectId:row.project_id,requestHash:row.request_hash,
   snapshotJson:snapshot,shots:Array.isArray(snapshot?.shots)?snapshot.shots:[],
   currency:row.currency,quotedAmountMicros:Number(row.quoted_amount_micros),
   budgetCeilingMicros:Number(row.budget_ceiling_micros),status:row.status};
 }
 const approvals=Object.freeze({
   async register(raw){
    const a=validateApproval(raw);
    const shotHashes=a.snapshotJson.shots.map((shot,index)=>digest({approvalId:a.id,shotIndex:index,shot}));
    const result=await pool.query(
     "select * from executive_visuals.register_video_generation_approval_v1($1::uuid,$2::uuid,$3::uuid,$4,$5,$6::jsonb,$7,$8::bigint,$9::bigint,$10::text[])",
     [a.id,a.ownerId,a.projectId,a.idempotencyKey,a.requestHash,JSON.stringify(a.snapshotJson),a.currency,a.quotedAmountMicros,a.budgetCeilingMicros,shotHashes]
    );
    const row=approvalRow(result.rows?.[0]||null);
    if(!row||row.id!==a.id||row.ownerId!==a.ownerId||row.projectId!==a.projectId||row.requestHash!==a.requestHash){
     throw fail("Neon approval registration did not return the exact owner-scoped receipt.","VIDEO_APPROVAL_REGISTRATION_INVALID");
    }
    return row;
   },
   async get(id,{ownerId,projectId}={}){
    if(!UUID.test(String(id||""))||!UUID.test(String(ownerId||""))||!UUID.test(String(projectId||"")))throw fail("Neon approval lookup requires scoped UUIDs.","VIDEO_APPROVAL_SCOPE_INVALID");
    const result=await pool.query("select * from executive_visuals.get_video_generation_approval_v1($1::uuid,$2::uuid,$3::uuid)",[id,ownerId,projectId]);
    const approval=approvalRow(result.rows?.[0]||null);
    if(!approval)return null;
    const detail=await pool.query("select * from executive_visuals.get_video_generation_approval_for_enqueue_v1($1::uuid,$2::uuid)",[id,ownerId]);
    const rawShots=detail.rows?.[0]?.shots;
    const shotRows=typeof rawShots==="string"?JSON.parse(rawShots):rawShots;
    if(!Array.isArray(shotRows)||shotRows.length!==approval.shots.length)throw fail("Neon approval shot receipt ledger is incomplete.","VIDEO_APPROVAL_SNAPSHOT_INVALID");
    const shots=approval.shots.map((shot,index)=>{
     const row=shotRows[index];
     const outputAssetIds=typeof row?.output_asset_ids==="string"?JSON.parse(row.output_asset_ids):row?.output_asset_ids;
     const actualAmountMicros=row?.actual_amount_micros===null?null:Number(row?.actual_amount_micros);
     const actualCredits=row?.actual_credits===null?null:Number(row?.actual_credits);
     const currency=row?.currency||null;
     const validStatuses=new Set(["queued","processing","succeeded","partial","failed","cancelled","blocked","needs_input"]);
     if(!row||Number(row.shot_index)!==index||row.approval_id!==id||row.owner_id!==ownerId||row.project_id!==projectId||
        row.provider!==shot.provider||row.model!==shot.model||row.request_hash!==digest({approvalId:id,shotIndex:index,shot})||
        !validStatuses.has(row.status)||!Array.isArray(outputAssetIds)||outputAssetIds.some(assetId=>typeof assetId!=="string"||!UUID.test(assetId))||
        (row.job_id!==null&&!UUID.test(String(row.job_id||"")))||
        actualAmountMicros!==null&&!Number.isSafeInteger(actualAmountMicros)||actualCredits!==null&&!Number.isSafeInteger(actualCredits)||
        currency!==null&&!/^[A-Z]{3}$/.test(currency)||
        (row.error_json!==null&&(!row.error_json||typeof row.error_json!=="object"||Array.isArray(row.error_json)))){
      throw fail("Neon approval shot receipt does not match its immutable owner/project-scoped snapshot.","VIDEO_APPROVAL_SNAPSHOT_MISMATCH");
     }
     return Object.freeze({...shot,shotIndex:index,jobId:row.job_id,status:row.status,
      storyboardShotId:row.storyboard_shot_id||null,providerTaskId:row.provider_task_id||null,
      outputAssetIds:Object.freeze([...outputAssetIds]),
      actualAmountMicros,actualCredits,currency,costEvidenceReference:row.cost_evidence_reference||null,
      error:row.error_json||null,startedAt:row.started_at||null,completedAt:row.completed_at||null});
    });
    return Object.freeze({...approval,shots:Object.freeze(shots)});
   },
   async checkReadiness(){
    const result=await pool.query("select to_regclass('executive_visuals.video_generation_approvals') is not null as approvals_ready,to_regclass('executive_visuals.video_generation_approval_shots') is not null as shots_ready,to_regprocedure('executive_visuals.get_video_generation_approval_v1(uuid,uuid,uuid)') is not null as approval_read_rpc_ready,case when to_regprocedure('executive_visuals.get_video_generation_approval_v1(uuid,uuid,uuid)') is null then false else has_function_privilege(current_user,to_regprocedure('executive_visuals.get_video_generation_approval_v1(uuid,uuid,uuid)'),'EXECUTE') end as approval_read_allowed,to_regprocedure('executive_visuals.get_video_generation_approval_for_enqueue_v1(uuid,uuid)') is not null as approval_shot_read_rpc_ready,case when to_regprocedure('executive_visuals.get_video_generation_approval_for_enqueue_v1(uuid,uuid)') is null then false else has_function_privilege(current_user,to_regprocedure('executive_visuals.get_video_generation_approval_for_enqueue_v1(uuid,uuid)'),'EXECUTE') end as approval_shot_read_allowed,exists(select 1 from pg_catalog.pg_attribute where attrelid=to_regclass('executive_visuals.video_generation_approval_shots') and attname='status' and not attisdropped) and exists(select 1 from pg_catalog.pg_attribute where attrelid=to_regclass('executive_visuals.video_generation_approval_shots') and attname='output_asset_ids' and not attisdropped) and exists(select 1 from pg_catalog.pg_attribute where attrelid=to_regclass('executive_visuals.video_generation_approval_shots') and attname='storyboard_shot_id' and not attisdropped) as shot_lifecycle_ready");
    const row=result.rows?.[0];
    return Object.freeze({configured:true,ready:row?.approvals_ready===true&&row?.shots_ready===true&&row?.approval_read_rpc_ready===true&&row?.approval_read_allowed===true&&row?.approval_shot_read_rpc_ready===true&&row?.approval_shot_read_allowed===true&&row?.shot_lifecycle_ready===true,approvalsReady:row?.approvals_ready===true,shotsReady:row?.shots_ready===true,approvalReadRpcReady:row?.approval_read_rpc_ready===true,approvalReadAllowed:row?.approval_read_allowed===true,approvalShotReadRpcReady:row?.approval_shot_read_rpc_ready===true,approvalShotReadAllowed:row?.approval_shot_read_allowed===true,shotLifecycleReady:row?.shot_lifecycle_ready===true});
   },
   async enqueue(id,ownerId){
    if(!UUID.test(String(id||""))||!UUID.test(String(ownerId||"")))throw fail("Neon approval enqueue requires scoped UUIDs.","VIDEO_APPROVAL_SCOPE_INVALID");
    const found=await pool.query("select * from executive_visuals.get_video_generation_approval_for_enqueue_v1($1::uuid,$2::uuid)",[id,ownerId]);
    const approvalRecord=found.rows?.[0]?.approval;
    const shots=found.rows?.[0]?.shots;
    if(!approvalRecord)throw fail("Approved production was not found in Neon.","VIDEO_APPROVAL_NOT_FOUND");
    const snapshot=approvalRecord.snapshot_json;
    if(!Array.isArray(shots)||shots.length!==snapshot?.shots?.length)throw fail("Neon approval shot ledger is incomplete.","VIDEO_APPROVAL_SNAPSHOT_INVALID");
    const reservations=[];
    for(const row of shots){
     const shot=snapshot.shots[Number(row.shot_index)];
     if(!shot||shot.provider!==row.provider||shot.model!==row.model||shot.estimatedCostMicros!==Number(row.estimated_cost_micros)||!HASH.test(row.request_hash)){
      throw fail("Neon shot ledger does not match the immutable approval.","VIDEO_APPROVAL_SNAPSHOT_MISMATCH");
     }
     if(["replicate","google-veo","heygen","elevenlabs"].includes(shot.provider) &&
        (!Number.isSafeInteger(quoteCustomerCredits.creditsPerUsd) ||
         shot.commercialPolicySnapshot?.creditsPerUsd!==quoteCustomerCredits.creditsPerUsd)){
      throw fail("Commercial policy credit conversion does not match the server-side reservation policy.","VIDEO_COMMERCIAL_CREDIT_POLICY_MISMATCH");
     }
     const approvedMaxAmountMicros=Number.isSafeInteger(shot.approvedMaxAmountMicros)?shot.approvedMaxAmountMicros:Number(row.estimated_cost_micros);
     if(approvedMaxAmountMicros<Number(row.estimated_cost_micros)||approvedMaxAmountMicros>Number(approvalRecord.budget_ceiling_micros)){
      throw fail("Per-shot spending ceiling exceeds the immutable production approval.","VIDEO_APPROVAL_BUDGET_CEILING_INVALID");
     }
     let reservedCredits=row.reserved_credits===null?null:Number(row.reserved_credits);
     if(reservedCredits===null){
      reservedCredits=quoteCustomerCredits({ownerId,projectId:approvalRecord.project_id,provider:row.provider,model:row.model,
       currency:approvalRecord.currency,amountMicros:approvedMaxAmountMicros,shot,approvalId:id,shotIndex:Number(row.shot_index)});
      if(reservedCredits&&typeof reservedCredits.then==="function")throw new Error("Customer-credit quote policy must be synchronous and deterministic.");
      if(!Number.isSafeInteger(reservedCredits)||reservedCredits<1||reservedCredits>100000000){
       throw fail("Server-side customer-credit quote is unavailable or outside the supported bounds.","VIDEO_CUSTOMER_CREDIT_QUOTE_INVALID");
      }
     }else if(!UUID.test(String(row.budget_approval_id||""))){
      throw fail("Persisted per-shot budget approval is invalid.","VIDEO_APPROVAL_SNAPSHOT_INVALID");
     }
     reservations.push({shotIndex:Number(row.shot_index),requestHash:row.request_hash,reservedCredits,
      ...(shot.commercialPolicySnapshot?{commercialPolicySnapshot:shot.commercialPolicySnapshot}:{})});
    }
    const result=await pool.query(
     "select executive_visuals.enqueue_approved_video_generation_v1($1::uuid,$2::uuid,$3::jsonb,$4::integer) as receipts",
     [id,ownerId,JSON.stringify(reservations),approvalTtlSeconds]
    );
    const receipts=result.rows?.[0]?.receipts;
    if(!Array.isArray(receipts)||receipts.length!==shots.length||receipts.some(row=>!UUID.test(String(row?.jobId||""))||!Number.isInteger(row?.shotIndex)||typeof row?.status!=="string"||typeof row?.idempotentReplay!=="boolean")){
     throw fail("Neon atomic approval enqueue returned an invalid per-shot receipt.","NEON_VIDEO_ENQUEUE_INVALID_RECEIPT");
    }
    return receipts.map(row=>({jobId:row.jobId,shotIndex:row.shotIndex,status:row.status,idempotentReplay:row.idempotentReplay}));
   },
   async enqueueWorkflowNode(raw){
   if(!raw||typeof raw!=="object"||Array.isArray(raw))throw fail("Neon workflow dispatch requires a quote-bound approval object.","VIDEO_WORKFLOW_APPROVAL_INVALID");
   const {quoteId,ownerId,projectId,requestId,requestHash,provider,model,operation,input,estimatedAmount,approvedMaxAmount,expiresAt,quoteState}=raw;
   if(!UUID.test(String(quoteId||""))||!UUID.test(String(ownerId||""))||!UUID.test(String(projectId||"")))throw fail("Neon workflow dispatch requires valid quote, owner and project IDs.","VIDEO_WORKFLOW_APPROVAL_INVALID");
   if(typeof requestId!=="string"||requestId.length<8||requestId.length>200||!/^[A-Za-z0-9._:-]+$/.test(requestId)||!HASH.test(String(requestHash||"")))throw fail("Neon workflow request identity is invalid.","VIDEO_WORKFLOW_APPROVAL_INVALID");
   if(provider!=="runway"||model!=="model-router"||!["text-to-video","image-to-video","video-to-video"].includes(operation))throw fail("This Neon workflow adapter only admits the explicitly registered Runway Model Router contract.","VIDEO_WORKFLOW_MODEL_UNSUPPORTED");
   if(!input||typeof input!=="object"||Array.isArray(input)||Buffer.byteLength(JSON.stringify(input),"utf8")>1024*1024)throw fail("Neon workflow input must be a bounded JSON object.","VIDEO_WORKFLOW_INPUT_INVALID");
   const expiry=Date.parse(String(expiresAt||""));
   const existing=await approvals.get(quoteId,{ownerId,projectId});
   if(quoteState==="consumed"&&(!existing||existing.requestHash!==requestHash)){
    throw fail("A consumed workflow quote has no matching Neon approval receipt; refusing to create a second queue entry.","VIDEO_WORKFLOW_APPROVAL_RECEIPT_INVALID");
   }
   if((!existing||existing.requestHash!==requestHash)&&(!Number.isFinite(expiry)||expiry<=Date.now())){
    throw fail("The approved workflow quote has expired.","VIDEO_WORKFLOW_QUOTE_EXPIRED");
   }
   const quotedAmountMicros=Math.round(Number(estimatedAmount)*1000000);
   const budgetCeilingMicros=Math.round(Number(approvedMaxAmount)*1000000);
   if(!Number.isSafeInteger(quotedAmountMicros)||quotedAmountMicros<1||Math.abs(quotedAmountMicros/1000000-Number(estimatedAmount))>0.0000001||
      !Number.isSafeInteger(budgetCeilingMicros)||budgetCeilingMicros<quotedAmountMicros||budgetCeilingMicros>1000000000000||
      Math.abs(budgetCeilingMicros/1000000-Number(approvedMaxAmount))>0.0000001)throw fail("The workflow quote and approved USD ceiling must use bounded six-decimal amounts.","VIDEO_WORKFLOW_APPROVED_AMOUNT_INVALID");
   const shot={...input,provider,model,operation,estimatedCostMicros:quotedAmountMicros,
    approvedMaxAmountMicros:budgetCeilingMicros,approvedMaxAmount:budgetCeilingMicros/1000000,
    workflowQuoteId:quoteId,workflowRequestId:requestId,
    workflowRequestHash:requestHash,quoteExpiresAt:Number.isFinite(expiry)?new Date(expiry).toISOString():null,
    routedProvider:typeof raw.routedProvider==="string"?raw.routedProvider.slice(0,100):"runway",
    routedModel:typeof raw.routedModel==="string"?raw.routedModel.slice(0,160):"model-router",
    estimatedProviderCredits:Number.isSafeInteger(raw.estimatedCredits)&&raw.estimatedCredits>0?raw.estimatedCredits:null,
    approvalNote:typeof raw.approvalNote==="string"?raw.approvalNote.slice(0,1000):"Approved in Video Studio"};
   const snapshotJson={shots:[shot],workflow:{kind:"video.generate",quoteId,requestId,requestHash,operation}};
   const registered=await approvals.register({id:quoteId,ownerId,projectId,idempotencyKey:requestId+":"+quoteId,requestHash,
    snapshotJson,currency:"USD",quotedAmountMicros,budgetCeilingMicros});
   if(!registered||registered.id!==quoteId||registered.ownerId!==ownerId||registered.projectId!==projectId||
      registered.requestHash!==requestHash||registered.quotedAmountMicros!==quotedAmountMicros||
      registered.budgetCeilingMicros!==budgetCeilingMicros)throw fail("Neon workflow approval registration did not match the exact approved quote.","VIDEO_WORKFLOW_APPROVAL_RECEIPT_INVALID");
   const jobs=await approvals.enqueue(quoteId,ownerId);
   if(!Array.isArray(jobs)||jobs.length!==1||!UUID.test(String(jobs[0]?.jobId||"")))throw fail("Neon workflow enqueue did not return one durable job receipt.","VIDEO_WORKFLOW_JOB_RECEIPT_INVALID");
   return Object.freeze({backend:"neon-postgres",approvalId:quoteId,jobId:jobs[0].jobId,status:jobs[0].status,
    idempotentReplay:jobs[0].idempotentReplay===true,queuedForWorker:true,providerCallMadeByApi:false});
  }
 });
 return Object.freeze({approvals});
}
