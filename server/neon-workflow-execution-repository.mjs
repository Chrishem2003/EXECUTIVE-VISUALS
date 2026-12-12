const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const HASH=/^[a-f0-9]{64}$/i;
const object=(value)=>value!==null&&typeof value==="object"&&!Array.isArray(value);
const fail=(message,code)=>Object.assign(new Error(message),{code});

function boundedObject(value,label,maxBytes=1024*1024){
  if(!object(value))throw new Error(label+" must be a JSON object.");
  if(Buffer.byteLength(JSON.stringify(value),"utf8")>maxBytes)throw new Error(label+" exceeds the 1 MiB limit.");
}
function requiredId(value,label){if(!UUID.test(String(value||"")))throw new Error(label+" must be a UUID.");return value;}
function requiredText(value,label,max=256){if(typeof value!=="string"||!value.trim()||value.length>max)throw new Error(label+" is required and must be bounded.");return value;}
function safePricingEvidence(value,provider,model){
  if(value===undefined||value===null)return null;
  boundedObject(value,"Workflow provider pricing evidence",32*1024);
  const units=["tokens_per_million","image","video_second","render_second","request","frame","minute","character_block","mixed"];
  if(typeof value.rateCardVersion!=="string"||!value.rateCardVersion.trim()||value.rateCardVersion.length>80||
    !units.includes(value.billingUnit)||value.currency!=="USD"||
    !["provider_pricing","provider_contract","admin_verified"].includes(value.sourceType)||
    !["source_linked","contract_attested","admin_attested"].includes(value.verificationStatus)||
    !HASH.test(String(value.sourceFingerprint||""))||
    typeof value.sourceReference!=="string"||!value.sourceReference.trim()||value.sourceReference.length>240||
    String(value.sourceUrl||"").length>1000||
    !Number.isFinite(Date.parse(value.sourceCheckedAt))||!Number.isFinite(Date.parse(value.effectiveFrom))||
    (value.effectiveTo!==null&&value.effectiveTo!==undefined&&!Number.isFinite(Date.parse(value.effectiveTo)))||
    !Number.isSafeInteger(value.subtotalMinor)||value.subtotalMinor<0||
    !Number.isSafeInteger(value.minimumGenerationMinor)||value.minimumGenerationMinor<0||
    !Number.isSafeInteger(value.totalMinor)||value.totalMinor<1||
    !Array.isArray(value.lines)||value.lines.length<1||value.lines.length>20||
    (value.sourceType==="provider_pricing"&&(value.verificationStatus!=="source_linked"||typeof value.sourceUrl!=="string"||!/^https:\/\//i.test(value.sourceUrl)))||
    (value.sourceType==="provider_contract"&&value.verificationStatus!=="contract_attested")||
    (value.sourceType==="admin_verified"&&value.verificationStatus!=="admin_attested")){
    throw new Error("Workflow provider pricing evidence is invalid or unverified.");
  }
  const lines=value.lines.map(line=>{
    if(!object(line)||typeof line.dimension!=="string"||!line.dimension.trim()||line.dimension.length>80||
      !Number.isFinite(line.quantity)||line.quantity<=0||
      !Number.isSafeInteger(line.rateMinor)||line.rateMinor<0||
      !Number.isSafeInteger(line.amountMinor)||line.amountMinor<0){
      throw new Error("Workflow provider pricing evidence contains an invalid cost line.");
    }
    return {dimension:line.dimension,quantity:line.quantity,rateMinor:line.rateMinor,amountMinor:line.amountMinor};
  });
  if(lines.reduce((sum,line)=>sum+line.amountMinor,0)!==value.subtotalMinor||
    Math.max(value.subtotalMinor,value.minimumGenerationMinor)!==value.totalMinor){
    throw new Error("Workflow provider pricing evidence does not reconcile.");
  }
  let rateCardSnapshot=null;
  if(value.rateCardSnapshot!==undefined&&value.rateCardSnapshot!==null){
    const snapshot=value.rateCardSnapshot;
    if(!object(snapshot)||snapshot.provider!==provider||snapshot.model!==model||snapshot.currency!=="USD"||
      snapshot.version!==value.rateCardVersion||snapshot.billingUnit!==value.billingUnit||snapshot.sourceType!==value.sourceType||
      snapshot.verificationStatus!==value.verificationStatus||snapshot.sourceReference!==value.sourceReference||snapshot.sourceUrl!==(value.sourceUrl||"")||
      Date.parse(snapshot.sourceCheckedAt)!==Date.parse(value.sourceCheckedAt)||Date.parse(snapshot.effectiveFrom)!==Date.parse(value.effectiveFrom)||
      (snapshot.effectiveTo?Date.parse(snapshot.effectiveTo):null)!==(value.effectiveTo?Date.parse(value.effectiveTo):null)||
      String(snapshot.sourceFingerprint||"").toLowerCase()!==String(value.sourceFingerprint).toLowerCase()||
      !object(snapshot.rates)||Object.entries(snapshot.rates).length<1||Object.entries(snapshot.rates).length>80||
      Object.entries(snapshot.rates).some(([key,rate])=>!/^[A-Za-z][A-Za-z0-9_]{0,79}$/.test(key)||!Number.isSafeInteger(rate)||rate<0)||
      !Number.isFinite(Date.parse(snapshot.verifiedAt))||Date.parse(snapshot.verifiedAt)<Date.parse(value.sourceCheckedAt)||
      !Number.isInteger(snapshot.sourceFreshnessMaxDays)||snapshot.sourceFreshnessMaxDays<1||snapshot.sourceFreshnessMaxDays>365){
      throw new Error("Workflow provider immutable rate-card snapshot is invalid.");
    }
    rateCardSnapshot={
      provider:snapshot.provider,model:snapshot.model,currency:snapshot.currency,version:snapshot.version,
      billingUnit:snapshot.billingUnit,sourceType:snapshot.sourceType,verificationStatus:snapshot.verificationStatus,
      sourceReference:snapshot.sourceReference,sourceUrl:snapshot.sourceUrl||"",
      sourceCheckedAt:new Date(snapshot.sourceCheckedAt).toISOString(),sourceFingerprint:String(snapshot.sourceFingerprint).toLowerCase(),
      effectiveFrom:new Date(snapshot.effectiveFrom).toISOString(),effectiveTo:snapshot.effectiveTo?new Date(snapshot.effectiveTo).toISOString():null,
      verifiedAt:new Date(snapshot.verifiedAt).toISOString(),sourceFreshnessMaxDays:snapshot.sourceFreshnessMaxDays,
      rates:Object.freeze({...snapshot.rates})
    };
  }
  return Object.freeze({
    ...(rateCardSnapshot?{rateCardSnapshot}:{}),
    rateCardVersion:value.rateCardVersion,billingUnit:value.billingUnit,sourceType:value.sourceType,
    verificationStatus:value.verificationStatus,sourceReference:value.sourceReference,sourceUrl:value.sourceUrl||"",
    sourceCheckedAt:new Date(value.sourceCheckedAt).toISOString(),sourceFingerprint:String(value.sourceFingerprint).toLowerCase(),
    effectiveFrom:new Date(value.effectiveFrom).toISOString(),effectiveTo:value.effectiveTo?new Date(value.effectiveTo).toISOString():null,
    currency:value.currency,subtotalMinor:value.subtotalMinor,minimumGenerationMinor:value.minimumGenerationMinor,
    totalMinor:value.totalMinor,lines
  });
}

export function createNeonWorkflowExecutionRepository({pool}={}){
  if(!pool||typeof pool.query!=="function")throw new Error("Neon workflow execution repository requires a pg-compatible pool.");
  async function query(sql,values=[]){
    try{return await pool.query(sql,values);}
    catch(error){const safe=fail(String(error?.message||"Neon workflow execution request failed.").slice(0,300),"NEON_WORKFLOW_DATABASE_ERROR");safe.sqlState=typeof error?.code==="string"?error.code:null;throw safe;}
  }
  return Object.freeze({
    async resolveApprovedBudget({ownerId,projectId,provider,model,nodeId,requestHash,currency,estimatedAmount}={}) {
      requiredId(ownerId,"Provider approval owner ID");requiredId(projectId,"Provider approval project ID");
      requiredText(provider,"Provider approval provider",100);requiredText(model,"Provider approval model",160);
      requiredText(nodeId,"Provider approval node ID",256);
      if(!HASH.test(String(requestHash||"")))throw new Error("Provider approval request hash must be SHA-256.");
      if(currency!=="USD")throw new Error("Provider approval currency must be USD.");
      const amount=Number(estimatedAmount);
      if(!Number.isFinite(amount)||amount<=0||amount>1000000||Math.round(amount*1_000_000)!==amount*1_000_000){
        throw new Error("Provider approval estimate must be positive USD with at most six decimal places.");
      }
      const result=await query(
        "select * from executive_visuals.resolve_workflow_provider_budget_approval_v1($1::uuid,$2::uuid,$3,$4,$5,$6,$7,$8::numeric)",
        [ownerId,projectId,provider.trim().toLowerCase(),model,nodeId,requestHash.toLowerCase(),currency,amount.toFixed(6)]
      );
      const row=result.rows?.[0];
      if(!row)return null;
      const approvedAmount=Number(row.approved_max_amount);
      const expiry=Date.parse(row.expires_at);
      if(!UUID.test(String(row.approval_id||""))||!Number.isFinite(approvedAmount)||approvedAmount<amount||
        !Number.isFinite(expiry)||expiry<=Date.now()){
        throw fail("Neon provider approval lookup returned an invalid or expired receipt.","NEON_WORKFLOW_INVALID_APPROVAL_RECEIPT");
      }
      return Object.freeze({approvalId:row.approval_id,approvedMaxAmount:approvedAmount.toFixed(6),expiresAt:new Date(expiry).toISOString()});
    },
    async create({runId,workflowId,ownerId,projectId=null,revision,snapshotHash,snapshot,nodes,quote,providerReservations,maxAttempts=3}={}){
      requiredId(runId,"Workflow run ID");requiredId(workflowId,"Workflow ID");requiredId(ownerId,"Owner ID");
      if(projectId!==null)requiredId(projectId,"Project ID");
      if(!Number.isSafeInteger(revision)||revision<1)throw new Error("Workflow revision must be a positive integer.");
      if(!HASH.test(String(snapshotHash||"")))throw new Error("Workflow snapshot hash must be SHA-256.");
      boundedObject(snapshot,"Workflow snapshot");
      boundedObject(quote,"Workflow financial quote",256*1024);
      if(!HASH.test(String(quote.quoteHash||""))||quote.snapshotHash!==snapshotHash||
         !/^[A-Z]{3}$/.test(String(quote.currency||""))||
         !Number.isSafeInteger(quote.reservedCredits)||quote.reservedCredits<1||quote.reservedCredits>100000000||
         typeof quote.expiresAt!=="string"||!Number.isFinite(Date.parse(quote.expiresAt))||Date.parse(quote.expiresAt)<=Date.now()){
        throw new Error("Workflow financial quote is invalid, expired, or does not match the immutable snapshot.");
      }
      if(!Array.isArray(providerReservations)||providerReservations.length<1||providerReservations.length>500){
        throw new Error("Workflow requires 1–500 provider budget reservations.");
      }
      const reservedNodes=new Set();
      const safeReservations=providerReservations.map(line=>{
        if(!object(line))throw new Error("Workflow provider reservation must be an object.");
        const nodeId=requiredText(line.nodeId,"Workflow provider node ID");
        if(reservedNodes.has(nodeId))throw new Error("Workflow provider reservation node IDs must be unique.");
        reservedNodes.add(nodeId);
        const provider=requiredText(line.provider,"Workflow provider",100).toLowerCase();
        const model=requiredText(line.model,"Workflow model",160);
        requiredId(line.approvalId,"Workflow provider budget approval ID");
        if(!HASH.test(String(line.requestHash||"")))throw new Error("Workflow provider request hash must be SHA-256.");
        const amount=Number(line.reservedAmount);
        if(!Number.isFinite(amount)||amount<=0||amount>1000000||Math.round(amount*1000000)!==amount*1000000){
          throw new Error("Workflow provider reservation amount must be positive and have at most six decimal places.");
        }
        if(line.currency!==quote.currency)throw new Error("Workflow provider reservation currency must match the quote.");
        const pricing=safePricingEvidence(line.pricingEvidence,line.provider,line.model);
        if(pricing&&pricing.totalMinor*10_000!==Math.round(amount*1_000_000))throw new Error("Workflow provider pricing evidence does not match its reserved amount.");
        return {nodeId,provider,model,currency:line.currency,requestHash:line.requestHash.toLowerCase(),
          approvalId:line.approvalId,reservedAmount:amount.toFixed(6),...(pricing?{pricingEvidence:pricing}:{})};
      });
      if(!Number.isInteger(maxAttempts)||maxAttempts<1||maxAttempts>10)throw new Error("Maximum attempts must be between 1 and 10.");
      if(!Array.isArray(nodes)||nodes.length<1||nodes.length>500)throw new Error("Workflow execution requires 1–500 node records.");
      const seen=new Set();
      const safeNodes=nodes.map(node=>{
        if(!object(node))throw new Error("Workflow node record must be an object.");
        const nodeId=requiredText(node.nodeId,"Workflow node ID");
        if(seen.has(nodeId))throw new Error("Workflow node IDs must be unique.");
        seen.add(nodeId);
        const status=node.status??"pending";
        if(!["pending","skipped"].includes(status))throw new Error("Initial workflow node status is invalid.");
        if(node.output!==undefined&&node.output!==null)boundedObject(node.output,"Workflow node output");
        return {nodeId,status,...(node.output?{output:node.output}:{})};
      });
      if(safeReservations.some(line=>!seen.has(line.nodeId)))throw new Error("Every provider reservation must reference an initial workflow node.");
      const safeQuote={...quote,quoteHash:quote.quoteHash.toLowerCase(),snapshotHash:snapshotHash.toLowerCase()};
      const result=await query(
        "select * from executive_visuals.create_workflow_execution_financial_v1($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5,$6,$7::jsonb,$8::jsonb,$9::jsonb,$10::jsonb,$11)",
        [runId,workflowId,ownerId,projectId,revision,snapshotHash.toLowerCase(),JSON.stringify(snapshot),
          JSON.stringify(safeNodes),JSON.stringify(safeQuote),JSON.stringify(safeReservations),maxAttempts]
      );
      const row=result.rows?.[0];
      if(!row||row.run_id!==runId||!UUID.test(String(row.job_id||""))||typeof row.status!=="string"||
         typeof row.replayed!=="boolean"||row.quote_hash!==safeQuote.quoteHash||
         !UUID.test(String(row.credit_reservation_id||""))||
         Number(row.provider_reservation_count)!==safeReservations.length||!Number.isSafeInteger(Number(row.available_credits))){
        throw fail("Neon workflow financial admission returned an invalid durable receipt.","NEON_WORKFLOW_INVALID_RECEIPT");
      }
      return Object.freeze({runId:row.run_id,jobId:row.job_id,status:row.status,replayed:row.replayed,
        quoteHash:row.quote_hash,creditReservationId:row.credit_reservation_id,
        providerReservationCount:Number(row.provider_reservation_count),availableCredits:Number(row.available_credits)});
    },
    async get({runId,ownerId}={}){
      requiredId(runId,"Workflow run ID");requiredId(ownerId,"Owner ID");
      const result=await query("select executive_visuals.get_workflow_execution_v1($1::uuid,$2::uuid) as execution",[runId,ownerId]);
      const value=result.rows?.[0]?.execution??null;
      if(value===null)return null;
      if(!object(value)||!object(value.run)||!Array.isArray(value.nodes)||value.run.id!==runId||value.run.ownerId!==ownerId){
        throw fail("Neon workflow read returned an invalid or mismatched execution.","NEON_WORKFLOW_INVALID_RECEIPT");
      }
      return Object.freeze({run:Object.freeze(value.run),nodes:Object.freeze(value.nodes.map(node=>Object.freeze(node)))});
    },
    async getScope({runId}={}){
      requiredId(runId,"Workflow run ID");
      const result=await query("select executive_visuals.get_workflow_execution_scope_v1($1::uuid) as scope",[runId]);
      const scope=result.rows?.[0]?.scope??null;
      if(scope===null)return null;
      if(!object(scope)||scope.id!==runId||!UUID.test(String(scope.workflowId||""))||
        !UUID.test(String(scope.ownerId||""))||!UUID.test(String(scope.projectId||""))||
        typeof scope.status!=="string"){
        throw fail("Neon workflow scope lookup returned an invalid receipt.","NEON_WORKFLOW_INVALID_RECEIPT");
      }
      return Object.freeze({runId:scope.id,workflowId:scope.workflowId,ownerId:scope.ownerId,projectId:scope.projectId,status:scope.status});
    },
    async getForProject({runId,projectId}={}){
      requiredId(runId,"Workflow run ID");requiredId(projectId,"Project ID");
      const result=await query("select executive_visuals.get_workflow_execution_for_project_v1($1::uuid,$2::uuid) as execution",[runId,projectId]);
      const value=result.rows?.[0]?.execution??null;
      if(value===null)return null;
      if(!object(value)||!object(value.run)||!Array.isArray(value.nodes)||value.run.id!==runId||
        value.run.projectId!==projectId||!UUID.test(String(value.run.ownerId||""))){
        throw fail("Neon project-scoped workflow read returned an invalid or mismatched execution.","NEON_WORKFLOW_INVALID_RECEIPT");
      }
      return Object.freeze({run:Object.freeze(value.run),nodes:Object.freeze(value.nodes.map(node=>Object.freeze(node)))});
    },
    async listForProject({workflowId,projectId}={}){
      requiredId(workflowId,"Workflow ID");requiredId(projectId,"Project ID");
      const result=await query("select executive_visuals.list_workflow_executions_for_project_v1($1::uuid,$2::uuid) as executions",[workflowId,projectId]);
      const value=result.rows?.[0]?.executions??[];
      const seenRunIds=new Set();
      if(!Array.isArray(value)||value.length>50||value.some(item=>{
        if(!object(item))return true;
        const id=String(item.id||"");
        if(seenRunIds.has(id))return true;
        seenRunIds.add(id);
        return !UUID.test(id)||item.workflowId!==workflowId||item.projectId!==projectId||
          !UUID.test(String(item.ownerId||""))||!object(item.snapshot);
      })){
        throw fail("Neon project workflow list returned invalid or cross-project records.","NEON_WORKFLOW_INVALID_RECEIPT");
      }
      return Object.freeze(value.map(item=>Object.freeze(item)));
    },
    async list({workflowId,ownerId}={}){
      requiredId(workflowId,"Workflow ID");requiredId(ownerId,"Owner ID");
      const result=await query("select executive_visuals.list_workflow_executions_v1($1::uuid,$2::uuid) as executions",[workflowId,ownerId]);
      const value=result.rows?.[0]?.executions??[];
      const seenRunIds=new Set();
      if(!Array.isArray(value)||value.length>50||value.some(item=>{
        if(!object(item))return true;
        const id=String(item.id||"");
        if(seenRunIds.has(id))return true;
        seenRunIds.add(id);
        return !UUID.test(id)||item.workflowId!==workflowId||item.ownerId!==ownerId||!object(item.snapshot);
      })){
        throw fail("Neon workflow list returned invalid owner-scoped records.","NEON_WORKFLOW_INVALID_RECEIPT");
      }
      return Object.freeze(value.map(item=>Object.freeze(item)));
    },
    async resumeAfterApproval({runId,ownerId,nodeId,approverId,approvalKey,approvalOutput,maxAttempts=3}={}){
      requiredId(runId,"Workflow run ID");requiredId(ownerId,"Owner ID");requiredId(approverId,"Approver ID");
      requiredText(nodeId,"Workflow node ID");
      requiredText(approvalKey,"Approval idempotency key",180);
      if(approvalKey.length<8)throw new Error("Approval idempotency key must contain at least 8 characters.");
      boundedObject(approvalOutput,"Workflow approval output",64*1024);
      if(approvalOutput.approved!==true||approvalOutput.approvedBy!==approverId)throw new Error("Approval output must explicitly identify the authenticated approver.");
      if(!Number.isInteger(maxAttempts)||maxAttempts<1||maxAttempts>10)throw new Error("Maximum attempts must be between 1 and 10.");
      const result=await query("select * from executive_visuals.resume_workflow_after_approval_v1($1::uuid,$2::uuid,$3,$4::uuid,$5,$6::jsonb,$7)",
        [runId,ownerId,nodeId,approverId,approvalKey,JSON.stringify(approvalOutput),maxAttempts]);
      const row=result.rows?.[0];
      if(!row)return null;
      if(!UUID.test(String(row.job_id||""))||row.status!=="queued"||typeof row.replayed!=="boolean"){
        throw fail("Neon workflow approval returned an invalid resume receipt.","NEON_WORKFLOW_INVALID_RECEIPT");
      }
      return Object.freeze({jobId:row.job_id,status:row.status,replayed:row.replayed});
    },
    async getFinancialSettlementContext({jobId,ownerId,workerId,leaseToken,runId}={}){
      requiredId(jobId,"Job ID");requiredId(runId,"Workflow run ID");requiredId(ownerId,"Owner ID");requiredId(leaseToken,"Lease token");requiredText(workerId,"Worker ID",128);
      const result=await query("select executive_visuals.get_workflow_financial_settlement_context_v1($1::uuid,$2,$3::uuid,$4::uuid) as context",[ownerId,workerId,leaseToken,runId]);
      const context=result.rows?.[0]?.context;
      if(context===null||context===undefined)return null;
      if(!object(context)||context.runId!==runId||context.jobId!==jobId||context.ownerId!==ownerId||!HASH.test(String(context.quoteHash||""))||
        !HASH.test(String(context.snapshotHash||""))||!Array.isArray(context.providerBudgetReservations)||!Array.isArray(context.providerReservations)){
        throw fail("Neon workflow financial context returned an invalid snapshot.","NEON_WORKFLOW_INVALID_FINANCIAL_CONTEXT");
      }
      return Object.freeze(context);
    },
    async finalizeFinancials({jobId,ownerId,workerId,leaseToken,runId,status,actualCredits,providerEvidence,output=null,error=null}={}){
      requiredId(jobId,"Job ID");requiredId(ownerId,"Owner ID");requiredId(runId,"Workflow run ID");requiredId(leaseToken,"Lease token");
      requiredText(workerId,"Worker ID",128);
      if(!["completed","partial","failed","cancelled"].includes(status))throw new Error("Workflow financial terminal status is invalid.");
      if(!Number.isSafeInteger(actualCredits)||actualCredits<0||actualCredits>100000000)throw new Error("Workflow actual credits are invalid.");
      if(!Array.isArray(providerEvidence)||providerEvidence.length<1||providerEvidence.length>500)throw new Error("Workflow provider settlement evidence must contain 1–500 records.");
      if(output!==null)boundedObject(output,"Workflow settlement output",256*1024);
      if(error!==null)boundedObject(error,"Workflow settlement error",64*1024);
      if(["completed","partial"].includes(status)&&output===null)throw new Error("Successful workflow settlement requires an output object.");
      if(["failed","cancelled"].includes(status)&&error===null)throw new Error("Failed or cancelled workflow settlement requires an error object.");
      const seen=new Set();
      const safeEvidence=providerEvidence.map(line=>{
        if(!object(line))throw new Error("Workflow provider settlement evidence must be an object.");
        const nodeId=requiredText(line.nodeId,"Provider evidence node ID");
        if(seen.has(nodeId))throw new Error("Workflow provider evidence node IDs must be unique.");
        seen.add(nodeId);
        const provider=requiredText(line.provider,"Provider evidence provider",100).toLowerCase();
        const model=requiredText(line.model,"Provider evidence model",160);
        if(!/^[A-Z]{3}$/.test(String(line.currency||"")))throw new Error("Provider evidence currency is invalid.");
        const amount=Number(line.actualAmount);
        if(!Number.isFinite(amount)||amount<0||amount>1000000||Math.round(amount*1000000)!==amount*1000000)throw new Error("Provider actual amount is invalid.");
        const evidenceType=requiredText(line.evidenceType,"Provider evidence type",80);
        if(!["provider_task_receipt","provider_invoice","provider_usage_reconciliation","verified_no_submission","verified_no_charge_cancellation","verified_no_charge_failure"].includes(evidenceType))throw new Error("Provider evidence type is not supported.");
        const evidenceReference=requiredText(line.evidenceReference,"Provider evidence reference",1000);
        const evidenceId=requiredText(line.evidenceId,"Provider evidence ID",256);
        const providerTaskId=line.providerTaskId==null?null:requiredText(line.providerTaskId,"Provider task ID",256);
        if(["provider_task_receipt","provider_invoice","provider_usage_reconciliation"].includes(evidenceType)&&!providerTaskId)throw new Error("Provider task receipt is required for billed evidence.");
        if(evidenceType.startsWith("verified_no_")&&amount!==0)throw new Error("Verified no-charge evidence must have zero actual cost.");
        return {nodeId,provider,model,currency:line.currency,actualAmount:amount.toFixed(6),evidenceType,evidenceReference,evidenceId,...(providerTaskId?{providerTaskId}:{})};
      });
      const result=await query("select * from executive_visuals.finalize_workflow_execution_financials_v1($1::uuid,$2::uuid,$3,$4::uuid,$5::uuid,$6,$7,$8::jsonb,$9::jsonb,$10::jsonb)",
        [jobId,ownerId,workerId,leaseToken,runId,status,actualCredits,JSON.stringify(safeEvidence),output===null?null:JSON.stringify(output),error===null?null:JSON.stringify(error)]);
      const row=result.rows?.[0];
      if(!row||row.run_id!==runId||row.job_id!==jobId||row.status!==status||typeof row.finalized!=="boolean"||
        typeof row.replayed!=="boolean"||!HASH.test(String(row.quote_hash||""))||
        !Number.isSafeInteger(Number(row.credit_adjustment))||!Number.isSafeInteger(Number(row.available_credits))){
        throw fail("Neon workflow financial finalization returned an invalid receipt.","NEON_WORKFLOW_INVALID_FINANCIAL_RECEIPT");
      }
      return Object.freeze({runId:row.run_id,jobId:row.job_id,status:row.status,finalized:row.finalized,replayed:row.replayed,
        quoteHash:row.quote_hash,providerCostTotal:Number(row.provider_cost_total),creditAdjustment:Number(row.credit_adjustment),
        availableCredits:Number(row.available_credits)});
    },
    async setRunState({jobId,workerId,leaseToken,runId,status,error=null}={}){
      requiredId(jobId,"Job ID");requiredId(runId,"Workflow run ID");requiredId(leaseToken,"Lease token");requiredText(workerId,"Worker ID",128);
      if(!["queued","running","awaiting_approval","completed","partial","failed","blocked","cancelled"].includes(status))throw new Error("Workflow run status is invalid.");
      if(error!==null)boundedObject(error,"Workflow run error",64*1024);
      const result=await query("select executive_visuals.set_workflow_run_state_v1($1::uuid,$2,$3::uuid,$4::uuid,$5,$6::jsonb) as changed",
        [jobId,workerId,leaseToken,runId,status,error===null?null:JSON.stringify(error)]);
      return result.rows?.[0]?.changed===true;
    },
    async setNodeState({jobId,workerId,leaseToken,runId,nodeId,expectedStatus,status,attempt,input=null,output=null,error=null}={}){
      requiredId(jobId,"Job ID");requiredId(runId,"Workflow run ID");requiredId(leaseToken,"Lease token");requiredText(workerId,"Worker ID",128);requiredText(nodeId,"Workflow node ID");
      const states=["pending","running","completed","failed","blocked","awaiting_approval","skipped"];
      if(!states.includes(expectedStatus)||!states.includes(status))throw new Error("Workflow node state is invalid.");
      if(!Number.isSafeInteger(attempt)||attempt<0||attempt>1000)throw new Error("Workflow node attempt is invalid.");
      for(const [label,value] of [["input",input],["output",output],["error",error]])if(value!==null)boundedObject(value,"Workflow node "+label,64*1024);
      const result=await query("select executive_visuals.set_workflow_node_state_v1($1::uuid,$2,$3::uuid,$4::uuid,$5,$6,$7,$8,$9::jsonb,$10::jsonb,$11::jsonb) as changed",
        [jobId,workerId,leaseToken,runId,nodeId,expectedStatus,status,attempt,input===null?null:JSON.stringify(input),output===null?null:JSON.stringify(output),error===null?null:JSON.stringify(error)]);
      return result.rows?.[0]?.changed===true;
    },
    async cancel({runId,ownerId,projectId,actorId,cancellationKey}={}){
      requiredId(runId,"Workflow run ID");requiredId(ownerId,"Owner ID");requiredId(projectId,"Project ID");requiredId(actorId,"Actor ID");
      requiredText(cancellationKey,"Workflow cancellation idempotency key",180);
      if(cancellationKey.length<8||!/^[A-Za-z0-9._:-]+$/.test(cancellationKey))throw new Error("Workflow cancellation idempotency key is invalid.");
      const result=await query("select * from executive_visuals.cancel_workflow_execution_v1($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5)",
        [runId,ownerId,projectId,actorId,cancellationKey]);
      const row=result.rows?.[0];
      const allowedStatuses=new Set(["not_found","queued","running","awaiting_approval","completed","partial","failed","blocked","cancelled","cancellation_requested"]);
      if(!row||row.run_id!==runId||!(row.job_id===null||UUID.test(String(row.job_id||"")))||
         typeof row.status!=="string"||!allowedStatuses.has(row.status)||
         typeof row.cancellation_requested!=="boolean"||typeof row.replayed!=="boolean"||
         typeof row.reason!=="string"){
        throw fail("Neon workflow cancellation returned an invalid receipt.","NEON_WORKFLOW_INVALID_RECEIPT");
      }
      return Object.freeze({runId:row.run_id,jobId:row.job_id,status:row.status,
        cancellationRequested:row.cancellation_requested,replayed:row.replayed,reason:row.reason});
    },
    async checkReadiness(){
      const result=await query("select current_user::text as role_name,to_regclass('executive_visuals.workflow_runs') is not null as runs_ready,to_regclass('executive_visuals.workflow_node_runs') is not null as nodes_ready,to_regprocedure('executive_visuals.create_workflow_execution_financial_v1(uuid,uuid,uuid,uuid,integer,text,jsonb,jsonb,jsonb,jsonb,integer)') is not null as create_ready,to_regprocedure('executive_visuals.get_workflow_execution_v1(uuid,uuid)') is not null as read_ready,to_regprocedure('executive_visuals.list_workflow_executions_v1(uuid,uuid)') is not null as list_ready,to_regprocedure('executive_visuals.resume_workflow_after_approval_v1(uuid,uuid,text,uuid,text,jsonb,integer)') is not null as resume_ready,to_regprocedure('executive_visuals.set_workflow_run_state_v1(uuid,text,uuid,uuid,text,jsonb)') is not null as run_state_ready,to_regprocedure('executive_visuals.set_workflow_node_state_v1(uuid,text,uuid,uuid,text,text,text,integer,jsonb,jsonb,jsonb)') is not null as node_state_ready,to_regprocedure('executive_visuals.cancel_workflow_execution_v1(uuid,uuid,uuid,uuid,text)') is not null as cancel_ready,to_regprocedure('executive_visuals.finalize_workflow_execution_financials_v1(uuid,uuid,text,uuid,uuid,text,bigint,jsonb,jsonb,jsonb)') is not null as financial_finalize_ready,to_regprocedure('executive_visuals.get_workflow_financial_settlement_context_v1(uuid,text,uuid,uuid)') is not null as financial_context_ready,to_regprocedure('executive_visuals.resolve_workflow_provider_budget_approval_v1(uuid,uuid,text,text,text,text,text,numeric)') is not null as approval_resolver_ready,has_function_privilege(current_user,'executive_visuals.resolve_workflow_provider_budget_approval_v1(uuid,uuid,text,text,text,text,text,numeric)','EXECUTE') as api_approval_resolver_allowed,has_function_privilege(current_user,'executive_visuals.create_workflow_execution_financial_v1(uuid,uuid,uuid,uuid,integer,text,jsonb,jsonb,jsonb,jsonb,integer)','EXECUTE') as api_create_allowed,has_function_privilege(current_user,'executive_visuals.create_workflow_execution_v1(uuid,uuid,uuid,uuid,integer,text,jsonb,jsonb,integer)','EXECUTE') as api_legacy_create_allowed,has_function_privilege(current_user,'executive_visuals.finalize_workflow_execution_financials_v1(uuid,uuid,text,uuid,uuid,text,bigint,jsonb,jsonb,jsonb)','EXECUTE') as worker_financial_finalize_allowed,has_function_privilege(current_user,'executive_visuals.get_workflow_financial_settlement_context_v1(uuid,text,uuid,uuid)','EXECUTE') as worker_financial_context_allowed,has_function_privilege(current_user,'executive_visuals.get_workflow_execution_v1(uuid,uuid)','EXECUTE') as api_read_allowed,has_function_privilege(current_user,'executive_visuals.list_workflow_executions_v1(uuid,uuid)','EXECUTE') as api_list_allowed,has_function_privilege(current_user,'executive_visuals.resume_workflow_after_approval_v1(uuid,uuid,text,uuid,text,jsonb,integer)','EXECUTE') as api_resume_allowed,has_function_privilege(current_user,'executive_visuals.cancel_workflow_execution_v1(uuid,uuid,uuid,uuid,text)','EXECUTE') as api_cancel_allowed,has_function_privilege(current_user,'executive_visuals.set_workflow_run_state_v1(uuid,text,uuid,uuid,text,jsonb)','EXECUTE') as worker_run_allowed,has_function_privilege(current_user,'executive_visuals.set_workflow_node_state_v1(uuid,text,uuid,uuid,text,text,text,integer,jsonb,jsonb,jsonb)','EXECUTE') as worker_node_allowed");
      const row=result.rows?.[0];
      const schemaReady=row?.runs_ready===true&&row?.nodes_ready===true&&row?.create_ready===true&&row?.read_ready===true&&row?.list_ready===true&&row?.resume_ready===true&&row?.run_state_ready===true&&row?.node_state_ready===true&&row?.cancel_ready===true&&row?.financial_finalize_ready===true&&row?.financial_context_ready===true&&row?.approval_resolver_ready===true;
      const roleName=String(row?.role_name||"");
      const apiRoleReady=roleName==="executive_visuals_api_login"&&row?.api_create_allowed===true&&row?.api_legacy_create_allowed===false&&row?.worker_financial_finalize_allowed===false&&row?.worker_financial_context_allowed===false&&row?.api_read_allowed===true&&row?.api_list_allowed===true&&row?.api_resume_allowed===true&&row?.api_cancel_allowed===true&&row?.api_approval_resolver_allowed===true&&row?.worker_run_allowed===false&&row?.worker_node_allowed===false;
      const workerRoleReady=roleName==="executive_visuals_worker_login"&&row?.worker_run_allowed===true&&row?.worker_node_allowed===true&&row?.api_create_allowed===false&&row?.api_legacy_create_allowed===false&&row?.worker_financial_finalize_allowed===true&&row?.worker_financial_context_allowed===true&&row?.api_read_allowed===false&&row?.api_list_allowed===false&&row?.api_resume_allowed===false&&row?.api_cancel_allowed===false&&row?.api_approval_resolver_allowed===false;
      return Object.freeze({backend:"neon-postgres",configured:true,ready:schemaReady&&(apiRoleReady||workerRoleReady),schemaReady,roleName,roleKind:apiRoleReady?"api":workerRoleReady?"worker":"unrecognized",apiRoleReady,workerRoleReady,financialFinalizeReady:row?.financial_finalize_ready===true,apiLegacyCreateAllowed:row?.api_legacy_create_allowed===true,workerFinancialFinalizeAllowed:row?.worker_financial_finalize_allowed===true,financialContextReady:row?.financial_context_ready===true,approvalResolverReady:row?.approval_resolver_ready===true,apiApprovalResolverAllowed:row?.api_approval_resolver_allowed===true,workerFinancialContextAllowed:row?.worker_financial_context_allowed===true,durableAcrossDeploys:true});
    }
  });
}
