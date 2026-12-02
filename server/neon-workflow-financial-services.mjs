import {createHash} from "node:crypto";

const object=value=>value!==null&&typeof value==="object"&&!Array.isArray(value);
const HASH=/^[a-f0-9]{64}$/i;
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const PROVIDER_KINDS=new Set(["voice.generate","audio.speech.generate","audio.sound_effect.generate","audio.dubbing.create"]);
const fail=(message,code)=>Object.assign(new Error(message),{code});
const stableJson=value=>{
  if(value===null||typeof value==="string"||typeof value==="boolean")return JSON.stringify(value);
  if(typeof value==="number"&&Number.isFinite(value))return JSON.stringify(value);
  if(Array.isArray(value))return "["+value.map(stableJson).join(",")+"]";
  if(object(value))return "{"+Object.keys(value).sort().map(key=>JSON.stringify(key)+":"+stableJson(value[key])).join(",")+"}";
  throw fail("Workflow quote contains a non-JSON value.","WORKFLOW_QUOTE_NON_JSON_VALUE");
};
const digest=value=>createHash("sha256").update(stableJson(value)).digest("hex");
const round6=value=>Number(value.toFixed(6));
const validAmount=value=>typeof value==="number"&&Number.isFinite(value)&&value>=0&&value<=1000000&&Math.round(value*1000000)===value*1000000;
const requiredText=(value,label,max=500)=>{if(typeof value!=="string"||!value.trim()||value.length>max)throw fail(label+" is invalid.","WORKFLOW_FINANCIAL_INPUT_INVALID");return value.trim();};

export function createNeonWorkflowQuoteService({
  resolveProviderEstimate,issueProviderBudgetApproval,ttlMinutes=30,clock=()=>new Date(),
  minimumQuoteLifetimeSeconds=30
}={}){
  if(typeof resolveProviderEstimate!=="function"||typeof issueProviderBudgetApproval!=="function"||
    !Number.isInteger(ttlMinutes)||ttlMinutes<1||ttlMinutes>1440||
    !Number.isInteger(minimumQuoteLifetimeSeconds)||minimumQuoteLifetimeSeconds<1||minimumQuoteLifetimeSeconds>3600){
    throw new TypeError("Workflow quote service requires exact provider estimation, a privileged idempotent approval issuer and bounded expiry settings.");
  }
  return async function quoteWorkflow({runId,workflowId,ownerId,projectId,revision,snapshotHash,snapshot,nodes}={}){
    if(!UUID.test(String(runId||""))||!UUID.test(String(workflowId||""))||!UUID.test(String(ownerId||""))||
      !UUID.test(String(projectId||""))||!Number.isSafeInteger(revision)||revision<1||!HASH.test(String(snapshotHash||""))||
      !object(snapshot)||!Array.isArray(snapshot.nodes)||!Array.isArray(nodes)){
      throw fail("Workflow quote scope or immutable snapshot is invalid.","WORKFLOW_QUOTE_SCOPE_INVALID");
    }
    const checkpointIds=new Set(nodes.map(node=>node?.nodeId));
    const providerNodes=snapshot.nodes.filter(node=>PROVIDER_KINDS.has(node?.kind));
    const undeclaredProviderNodes=snapshot.nodes.filter(node=>!PROVIDER_KINDS.has(node?.kind)&&
      object(node?.config)&&(node.config.provider||node.config.model||node.config.modelId));
    if(undeclaredProviderNodes.length)throw fail("A workflow node declares a provider/model without a registered financial estimator.","WORKFLOW_PROVIDER_ESTIMATOR_NOT_REGISTERED");
    if(providerNodes.length<1||providerNodes.length>500)throw fail("A paid workflow requires at least one supported provider node.","WORKFLOW_PROVIDER_NODES_REQUIRED");
    if(providerNodes.some(node=>!checkpointIds.has(node.id)))throw fail("Every billable provider node must have a durable checkpoint.","WORKFLOW_PROVIDER_CHECKPOINT_MISSING");

    const estimates=[];
    let currency=null,reservedCredits=0;
    for(const node of providerNodes){
      const estimate=await resolveProviderEstimate({runId,workflowId,ownerId,projectId,revision,snapshotHash,snapshot,node});
      if(!object(estimate)||estimate.available!==true||estimate.billable!==false){
        throw fail("A provider node has no exact, non-billable estimate from a current rate card.","WORKFLOW_PROVIDER_ESTIMATE_UNAVAILABLE");
      }
      const provider=requiredText(estimate.provider,"Provider",100).toLowerCase();
      const model=requiredText(estimate.model,"Model",160);
      const lineCurrency=requiredText(estimate.currency,"Currency",3);
      if(!/^[A-Z]{3}$/.test(lineCurrency)||lineCurrency!=="USD")throw fail("Workflow customer-credit quoting currently requires USD provider rate cards.","WORKFLOW_QUOTE_CURRENCY_UNSUPPORTED");
      if(currency!==null&&currency!==lineCurrency)throw fail("All provider reservations in a workflow must use one currency.","WORKFLOW_QUOTE_CURRENCY_MISMATCH");
      currency=lineCurrency;
      if(!validAmount(estimate.estimatedUsd)||estimate.estimatedUsd<=0||
        !validAmount(estimate.maximumProviderCostUsd)||estimate.maximumProviderCostUsd<=0||
        estimate.estimatedUsd>estimate.maximumProviderCostUsd||
        !Number.isSafeInteger(estimate.estimatedCustomerCredits)||estimate.estimatedCustomerCredits<1||
        !Number.isSafeInteger(estimate.maximumCustomerCredits)||estimate.maximumCustomerCredits<1||
        estimate.estimatedCustomerCredits>estimate.maximumCustomerCredits||
        typeof estimate.pricingVersion!=="string"||!estimate.pricingVersion.trim()||
        typeof estimate.sourceUrl!=="string"||!estimate.sourceUrl.startsWith("https://")||
        !object(estimate.commercialPolicySnapshot)||!object(estimate.usage)){
        throw fail("Provider estimate is missing a bounded maximum cost, customer-credit ceiling or versioned pricing evidence.","WORKFLOW_PROVIDER_ESTIMATE_INVALID");
      }
      const requestSnapshot={
        runId,workflowId,ownerId,projectId,revision,snapshotHash,nodeId:node.id,kind:node.kind,
        provider,model,currency,operation:requiredText(estimate.operation,"Provider operation",120),
        unit:requiredText(estimate.unit,"Provider billing unit",60),
        usage:estimate.usage,estimatedUsd:round6(estimate.estimatedUsd),
        maximumProviderCostUsd:round6(estimate.maximumProviderCostUsd),
        estimatedCustomerCredits:estimate.estimatedCustomerCredits,
        maximumCustomerCredits:estimate.maximumCustomerCredits,
        pricingVersion:estimate.pricingVersion,sourceUrl:estimate.sourceUrl,
        commercialPolicySnapshot:estimate.commercialPolicySnapshot
      };
      const requestHash=digest(requestSnapshot);
      const approvalKey="workflow:"+runId+":"+digest(node.id).slice(0,16)+":"+requestHash.slice(0,24);
      const approval=await issueProviderBudgetApproval({
        ownerId,approvedBy:ownerId,projectId,provider,model,nodeId:node.id,requestHash,currency,
        approvedMaxAmount:round6(estimate.maximumProviderCostUsd),approvalKey,
        approvalNote:"Workflow provider budget approval "+runId+"/"+node.id,ttlMinutes
      });
      if(!object(approval)||!UUID.test(String(approval.approvalId||""))||!Number.isFinite(Date.parse(String(approval.expiresAt||"")))){
        throw fail("Provider budget approval issuer did not return an idempotent approval receipt.","WORKFLOW_BUDGET_APPROVAL_RECEIPT_INVALID");
      }
      const line={
        ...requestSnapshot,requestHash,approvalId:approval.approvalId,
        approvalExpiresAt:new Date(approval.expiresAt).toISOString(),
        reservedAmount:round6(estimate.maximumProviderCostUsd)
      };
      estimates.push(line);
      reservedCredits+=estimate.maximumCustomerCredits;
      if(!Number.isSafeInteger(reservedCredits)||reservedCredits>100000000)throw fail("Workflow customer-credit reservation exceeds the supported limit.","WORKFLOW_CREDIT_RESERVATION_OUT_OF_RANGE");
    }
    const expiresAt=new Date(Math.min(...estimates.map(line=>Date.parse(line.approvalExpiresAt))));
    if(expiresAt.getTime()-clock().getTime()<minimumQuoteLifetimeSeconds*1000){
      throw fail("Provider budget approvals expire too soon to safely admit this workflow.","WORKFLOW_BUDGET_APPROVAL_EXPIRING");
    }
    const quoteSnapshot={
      version:1,runId,workflowId,ownerId,projectId,revision,snapshotHash:snapshotHash.toLowerCase(),
      currency,reservedCredits,expiresAt:expiresAt.toISOString(),lines:estimates
    };
    const quoteHash=digest(quoteSnapshot);
    const providerReservations=estimates.map(line=>({
      nodeId:line.nodeId,provider:line.provider,model:line.model,currency:line.currency,
      requestHash:line.requestHash,approvalId:line.approvalId,reservedAmount:line.reservedAmount
    }));
    return Object.freeze({
      quote:Object.freeze({quoteHash,snapshotHash:snapshotHash.toLowerCase(),currency,reservedCredits,
        expiresAt:expiresAt.toISOString(),quoteSnapshot}),
      providerReservations:Object.freeze(providerReservations)
    });
  };
}

export function createNeonWorkflowSettlementResolver({resolveProviderActual,verifyNoSubmission}={}){
  if(typeof resolveProviderActual!=="function"||typeof verifyNoSubmission!=="function"){
    throw new TypeError("Workflow settlement requires verified provider-receipt and no-submission evidence resolvers.");
  }
  return async function resolveWorkflowFinancialSettlement({
    run,job,financialContext,outputs={},checkpoints=[],status,output=null,error=null
  }={}){
    if(!object(run)||!object(job)||!object(financialContext)||financialContext.state!=="reserved"||
      !object(financialContext.quoteSnapshot)||!Array.isArray(financialContext.providerBudgetReservations)||
      !Array.isArray(financialContext.quoteSnapshot.lines)||!object(outputs)||!Array.isArray(checkpoints)||
      !["completed","partial","failed","cancelled"].includes(status)){
      throw fail("Workflow settlement context or terminal execution evidence is incomplete.","WORKFLOW_FINANCIAL_SETTLEMENT_CONTEXT_INVALID");
    }
    const quote=financialContext.quoteSnapshot;
    if(quote.runId!==run.id||quote.ownerId!==job.owner_id||quote.projectId!==job.project_id||
      quote.snapshotHash!==run.snapshotHash||quote.reservedCredits!==financialContext.reservedCredits){
      throw fail("Persisted workflow quote does not match the claimed job and immutable run.","WORKFLOW_FINANCIAL_SETTLEMENT_SCOPE_MISMATCH");
    }
    const checkpointById=new Map(checkpoints.map(checkpoint=>[checkpoint?.nodeId,checkpoint]));
    const quoteByNode=new Map(quote.lines.map(line=>[line?.nodeId,line]));
    const seen=new Set(),providerEvidence=[];
    let actualCredits=0;
    for(const reservation of financialContext.providerBudgetReservations){
      if(!object(reservation)||typeof reservation.nodeId!=="string"||seen.has(reservation.nodeId)){
        throw fail("Provider reservation context contains duplicate or invalid nodes.","WORKFLOW_PROVIDER_RESERVATION_CONTEXT_INVALID");
      }
      seen.add(reservation.nodeId);
      const checkpoint=checkpointById.get(reservation.nodeId);
      const quoteLine=quoteByNode.get(reservation.nodeId);
      if(!checkpoint||!quoteLine||reservation.requestHash!==quoteLine.requestHash||
        reservation.provider!==quoteLine.provider||reservation.model!==quoteLine.model||
        reservation.currency!==quoteLine.currency||Number(reservation.reservedAmount)!==Number(quoteLine.reservedAmount)){
        throw fail("Provider reservation does not match the immutable quote line and node checkpoint.","WORKFLOW_PROVIDER_RESERVATION_SCOPE_MISMATCH");
      }
      let evidence;
      const nodeOutput=outputs[reservation.nodeId];
      if(object(nodeOutput)&&(object(nodeOutput.providerReceipt)||object(nodeOutput.receipt)||object(nodeOutput.task))){
        evidence=await resolveProviderActual({run,job,financialContext,quoteLine,reservation,checkpoint,output:nodeOutput,status,error});
      }else if(["skipped","failed"].includes(checkpoint.status)){
        evidence=await verifyNoSubmission({run,job,financialContext,quoteLine,reservation,checkpoint,status,error});
      }else{
        throw fail("A provider node has no verifiable receipt or no-submission evidence.","WORKFLOW_PROVIDER_SETTLEMENT_EVIDENCE_MISSING");
      }
      if(!object(evidence)||!validAmount(evidence.actualAmount)||evidence.currency!==reservation.currency||
        !["provider_task_receipt","provider_invoice","provider_usage_reconciliation","verified_no_submission","verified_no_charge_cancellation","verified_no_charge_failure"].includes(evidence.evidenceType)||
        typeof evidence.evidenceReference!=="string"||!evidence.evidenceReference.trim()||evidence.evidenceReference.length>1000||
        typeof evidence.evidenceId!=="string"||!evidence.evidenceId.trim()||evidence.evidenceId.length>256||
        !Number.isSafeInteger(evidence.actualCredits)||evidence.actualCredits<0||
        evidence.actualAmount>Number(reservation.reservedAmount)){
        throw fail("Provider settlement evidence is invalid or exceeds the reserved provider budget.","WORKFLOW_PROVIDER_SETTLEMENT_EVIDENCE_INVALID");
      }
      const noChargeEvidence=["verified_no_submission","verified_no_charge_cancellation","verified_no_charge_failure"].includes(evidence.evidenceType);
      if(!noChargeEvidence&&(typeof evidence.providerTaskId!=="string"||!evidence.providerTaskId.trim())){
        throw fail("A billed provider operation requires a verified provider task receipt.","WORKFLOW_PROVIDER_TASK_RECEIPT_REQUIRED");
      }
      if(noChargeEvidence&&
        (evidence.actualAmount!==0||evidence.actualCredits!==0)){
        throw fail("No-submission evidence cannot carry provider cost or customer credits.","WORKFLOW_NO_CHARGE_EVIDENCE_INVALID");
      }
      if(evidence.actualAmount>0&&evidence.actualCredits<1)throw fail("A billed provider operation must charge at least one customer credit.","WORKFLOW_BILLED_PROVIDER_CREDITS_REQUIRED");
      actualCredits+=evidence.actualCredits;
      if(!Number.isSafeInteger(actualCredits)||actualCredits>financialContext.reservedCredits){
        throw fail("Verified customer charges exceed the reserved workflow credits.","WORKFLOW_ACTUAL_CREDITS_EXCEED_RESERVATION");
      }
      providerEvidence.push({
        nodeId:reservation.nodeId,provider:reservation.provider,model:reservation.model,currency:reservation.currency,
        actualAmount:round6(evidence.actualAmount),evidenceType:evidence.evidenceType,
        evidenceReference:evidence.evidenceReference.trim(),evidenceId:evidence.evidenceId.trim(),
        ...(evidence.providerTaskId?{providerTaskId:evidence.providerTaskId.trim()}: {})
      });
    }
    if(providerEvidence.length!==financialContext.providerBudgetReservations.length){
      throw fail("Every provider reservation requires exactly one settlement evidence record.","WORKFLOW_PROVIDER_SETTLEMENT_EVIDENCE_INCOMPLETE");
    }
    return Object.freeze({actualCredits,providerEvidence:Object.freeze(providerEvidence)});
  };
}
