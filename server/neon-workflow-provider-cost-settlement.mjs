const object=value=>value!==null&&typeof value==="object"&&!Array.isArray(value);
const fail=(code,message)=>{throw Object.assign(new Error(message),{code});};
const HASH=/^[a-f0-9]{64}$/i;
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const BILLABLE_TYPES=new Set(["provider_task_receipt","provider_invoice","provider_usage_reconciliation"]);
const NO_CHARGE_TYPES=new Set(["verified_no_submission","verified_no_charge_cancellation","verified_no_charge_failure"]);
const MAX_MICROS=1_000_000_000_000;

function requiredText(value,label,max=256){
 if(typeof value!=="string"||!value.trim()||value.trim().length>max)fail("WORKFLOW_PROVIDER_EVIDENCE_INVALID",label+" is required and must be bounded.");
 return value.trim();
}
function amountMicros(value,label,{allowZero=false}={}){
 const text=typeof value==="number"&&Number.isFinite(value)?value.toFixed(6):String(value??"").trim();
 if(!/^(?:0|[1-9][0-9]*)(?:\.[0-9]{1,6})?$/.test(text))fail("WORKFLOW_PROVIDER_EVIDENCE_AMOUNT_INVALID",label+" must be a non-negative USD decimal with at most six places.");
 const [whole,fraction=""]=text.split(".");
 const micros=Number(whole)*1_000_000+Number((fraction+"000000").slice(0,6));
 if(!Number.isSafeInteger(micros)||micros>(MAX_MICROS)||(!allowZero&&micros<1))fail("WORKFLOW_PROVIDER_EVIDENCE_AMOUNT_INVALID",label+" is outside the supported range.");
 return micros;
}
function decimal(micros){return (micros/1_000_000).toFixed(6);}

/**
 * Resolves one independently verified actual-cost receipt for every admitted
 * provider reservation. This adapter never assumes that a missing task means
 * no charge; the host resolver must prove the provider outcome.
 */
export function createNeonWorkflowProviderCostSettlementResolver({
 resolveProviderEvidence,creditsForUsd
}={}){
 if(typeof resolveProviderEvidence!=="function")throw new TypeError("Provider cost settlement requires an authoritative provider-evidence resolver.");
 if(typeof creditsForUsd!=="function")throw new TypeError("Provider cost settlement requires the shared server-side USD-to-credit policy.");
 return async function resolveWorkflowFinancialSettlement({
  run,job,financialContext,outputs={},checkpoints=[],status,output=null,error=null
 }={}){
  if(!object(run)||!UUID.test(String(run.id||""))||!object(job)||!UUID.test(String(job.owner_id||""))||
    run.ownerId!==undefined&&run.ownerId!==job.owner_id||
    !object(financialContext)||financialContext.state!=="reserved"||
    financialContext.currency!=="USD"||!Number.isSafeInteger(financialContext.reservedCredits)||
    financialContext.reservedCredits<0||financialContext.reservedCredits>100_000_000||
    !HASH.test(String(financialContext.quoteHash||""))||
    !object(financialContext.quoteSnapshot)||!Array.isArray(financialContext.quoteSnapshot.providerLines)||
    !Array.isArray(financialContext.providerReservations)||financialContext.providerReservations.length>500||
    !["completed","partial","failed","cancelled"].includes(status)||!object(outputs)||!Array.isArray(checkpoints)){
   fail("WORKFLOW_FINANCIAL_CONTEXT_INVALID","Provider settlement requires the exact reserved USD workflow context and terminal state.");
  }
  const noBillableReservation=financialContext.reservedCredits===0&&financialContext.providerReservations.length===0&&
    financialContext.quoteSnapshot.providerLines.length===0&&financialContext.quoteSnapshot.totalProviderAmountMicros===0&&
    financialContext.quoteSnapshot.totalProviderAmount==="0.000000"&&financialContext.quoteSnapshot.reservedCredits===0;
  if(financialContext.providerReservations.length===0&&!noBillableReservation){
    fail("WORKFLOW_FINANCIAL_CONTEXT_INVALID","An empty provider reservation set is valid only for an immutable zero-cost quote.");
  }
  if(noBillableReservation){
    const hasProviderReceipt=(value,depth=0)=>{
      if(depth>5||!object(value))return false;
      if(["providerTaskId","providerOperationId","providerEvidence","providerSubmissionId","providerRequestId"].some(key=>value[key]!==undefined&&value[key]!==null))return true;
      return Object.values(value).some(child=>object(child)&&hasProviderReceipt(child,depth+1));
    };
    if(hasProviderReceipt(outputs)||checkpoints.some(item=>hasProviderReceipt(item))){
      fail("WORKFLOW_UNQUOTED_PROVIDER_OPERATION","A zero-cost workflow cannot contain provider submission or usage evidence.");
    }
    return Object.freeze({actualCredits:0,providerEvidence:Object.freeze([])});
  }
  const quoteLines=new Map(financialContext.quoteSnapshot.providerLines.map(line=>[line?.nodeId,line]));
  if(quoteLines.size!==financialContext.quoteSnapshot.providerLines.length)fail("WORKFLOW_FINANCIAL_CONTEXT_INVALID","Immutable quote contains duplicate provider node lines.");
  const seenNodes=new Set(),seenEvidence=new Set(),providerEvidence=[];
  let totalMicros=0;
  for(const reservation of financialContext.providerReservations){
   if(!object(reservation))fail("WORKFLOW_FINANCIAL_CONTEXT_INVALID","Provider reservation must be an object.");
   const nodeId=requiredText(reservation.nodeId,"Provider reservation node ID",256);
   if(seenNodes.has(nodeId))fail("WORKFLOW_FINANCIAL_CONTEXT_INVALID","Provider reservation node IDs must be unique.");
   seenNodes.add(nodeId);
   const provider=requiredText(reservation.provider,"Provider",100).toLowerCase();
   const model=requiredText(reservation.model,"Model",160);
   const currency=requiredText(reservation.currency,"Currency",3).toUpperCase();
   if(currency!=="USD"||!HASH.test(String(reservation.requestHash||""))||!UUID.test(String(reservation.approvalId||"")))
    fail("WORKFLOW_FINANCIAL_CONTEXT_INVALID","Provider reservation scope is invalid.");
   const reservedMicros=amountMicros(reservation.reservedAmount,"Provider reservation");
   const quoteLine=quoteLines.get(nodeId);
   if(!object(quoteLine)||quoteLine.provider!==provider||quoteLine.model!==model||quoteLine.currency!==currency||
     quoteLine.requestHash!==reservation.requestHash||quoteLine.approvalId!==reservation.approvalId||
     amountMicros(quoteLine.reservedAmount,"Immutable provider quote")!==reservedMicros){
    fail("WORKFLOW_FINANCIAL_CONTEXT_MISMATCH","Durable provider reservation does not match its immutable quote line.");
   }
   const resolved=await resolveProviderEvidence({
    run,job,financialContext,reservation:Object.freeze({...reservation}),quoteLine,
    outputs,checkpoints,status,output,error
   });
   if(!object(resolved))fail("WORKFLOW_PROVIDER_EVIDENCE_MISSING","Provider resolver did not return verified evidence for node "+nodeId+".");
   if((resolved.nodeId!==undefined&&resolved.nodeId!==nodeId)||
     (resolved.provider!==undefined&&String(resolved.provider).toLowerCase()!==provider)||
     (resolved.model!==undefined&&resolved.model!==model)||
     (resolved.currency!==undefined&&String(resolved.currency).toUpperCase()!==currency)){
    fail("WORKFLOW_PROVIDER_EVIDENCE_SCOPE_MISMATCH","Provider evidence does not match the admitted node, provider, model and currency.");
   }
   const evidenceType=requiredText(resolved.evidenceType,"Provider evidence type",80);
   if(!BILLABLE_TYPES.has(evidenceType)&&!NO_CHARGE_TYPES.has(evidenceType))fail("WORKFLOW_PROVIDER_EVIDENCE_TYPE_INVALID","Provider evidence type is not supported.");
   const actualMicros=amountMicros(resolved.actualAmount,"Provider actual cost",{allowZero:true});
   if(actualMicros>reservedMicros)fail("WORKFLOW_PROVIDER_ACTUAL_COST_EXCEEDS_RESERVATION","Verified provider actual cost exceeds the approved reservation for node "+nodeId+".");
   const evidenceReference=requiredText(resolved.evidenceReference,"Provider evidence reference",1000);
   const evidenceId=requiredText(resolved.evidenceId,"Provider evidence ID",256);
   if(seenEvidence.has(evidenceId))fail("WORKFLOW_PROVIDER_EVIDENCE_DUPLICATE","Provider evidence IDs must be unique within a workflow settlement.");
   seenEvidence.add(evidenceId);
   const providerTaskId=resolved.providerTaskId===null||resolved.providerTaskId===undefined?null:requiredText(resolved.providerTaskId,"Provider task ID",256);
   if(BILLABLE_TYPES.has(evidenceType)&&!providerTaskId)fail("WORKFLOW_PROVIDER_TASK_RECEIPT_REQUIRED","Billed provider evidence requires a verified provider task ID.");
   if(NO_CHARGE_TYPES.has(evidenceType)&&(actualMicros!==0))fail("WORKFLOW_NO_CHARGE_EVIDENCE_HAS_COST","Verified no-charge evidence must have zero actual cost.");
   totalMicros+=actualMicros;
   if(!Number.isSafeInteger(totalMicros)||totalMicros>MAX_MICROS)fail("WORKFLOW_PROVIDER_ACTUAL_COST_OVERFLOW","Workflow provider actual cost exceeds the supported range.");
   providerEvidence.push(Object.freeze({
    nodeId,provider,model,currency,actualAmount:decimal(actualMicros),evidenceType,evidenceReference,evidenceId,
    ...(providerTaskId?{providerTaskId}:{})
   }));
  }
  if(seenNodes.size!==quoteLines.size)fail("WORKFLOW_FINANCIAL_CONTEXT_MISMATCH","Every immutable provider quote line must have exactly one durable reservation.");
  const actualCredits=totalMicros===0?0:await creditsForUsd({
   ownerId:job.owner_id,projectId:financialContext.projectId||run.projectId||null,currency:"USD",amountMicros:totalMicros
  });
  if(!Number.isSafeInteger(actualCredits)||actualCredits<(totalMicros>0?1:0)||actualCredits>financialContext.reservedCredits||actualCredits>100_000_000){
   fail("WORKFLOW_ACTUAL_CREDIT_OVER_RESERVATION","Actual customer credit settlement is invalid or exceeds the reserved credit amount.");
  }
  return Object.freeze({actualCredits,providerEvidence:Object.freeze(providerEvidence)});
 };
}
