import {createHash} from "node:crypto";

const object=value=>value!==null&&typeof value==="object"&&!Array.isArray(value);
const fail=(message,code)=>Object.assign(new Error(message),{code});
const stableJson=value=>Array.isArray(value)?"["+value.map(stableJson).join(",")+"]":value&&typeof value==="object"?"{"+Object.keys(value).sort().map(key=>JSON.stringify(key)+":"+stableJson(value[key])).join(",")+"}":JSON.stringify(value);
const digest=value=>createHash("sha256").update(stableJson(value)).digest("hex");
function deepFreeze(value,seen=new WeakSet()){
 if(value===null||typeof value!=="object"||seen.has(value))return value;
 seen.add(value);
 for(const child of Object.values(value))deepFreeze(child,seen);
 return Object.freeze(value);
}
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const HASH=/^[a-f0-9]{64}$/i;

function pricingEvidence(value,provider,model){
 if(value===undefined||value===null)return null;
 if(!object(value)||!HASH.test(String(value.sourceFingerprint||""))||
   !["provider_pricing","provider_contract","admin_verified"].includes(value.sourceType)||
   !["source_linked","contract_attested","admin_attested"].includes(value.verificationStatus)||
   typeof value.rateCardVersion!=="string"||!value.rateCardVersion.trim()||value.rateCardVersion.length>80||
   !["tokens_per_million","image","video_second","render_second","request","frame","minute","character_block","mixed"].includes(value.billingUnit)||
   value.currency!=="USD"||!Number.isSafeInteger(value.totalMinor)||value.totalMinor<1||
   !Number.isSafeInteger(value.subtotalMinor)||value.subtotalMinor<0||
   !Number.isSafeInteger(value.minimumGenerationMinor)||value.minimumGenerationMinor<0||
   !Array.isArray(value.lines)||value.lines.length<1||value.lines.length>20||
   typeof value.sourceReference!=="string"||!value.sourceReference.trim()||value.sourceReference.length>240||
   String(value.sourceUrl||"").length>1000||(value.sourceUrl&&!/^https:\/\//i.test(value.sourceUrl))||
   !Number.isFinite(Date.parse(value.sourceCheckedAt))||!Number.isFinite(Date.parse(value.effectiveFrom))||
   (value.effectiveTo!==null&&value.effectiveTo!==undefined&&!Number.isFinite(Date.parse(value.effectiveTo)))||
   (value.sourceType==="provider_pricing"&&(value.verificationStatus!=="source_linked"||typeof value.sourceUrl!=="string"||!/^https:\/\//i.test(value.sourceUrl)))||
   (value.sourceType==="provider_contract"&&value.verificationStatus!=="contract_attested")||
   (value.sourceType==="admin_verified"&&value.verificationStatus!=="admin_attested")){
  throw fail("Provider quote adapter returned invalid or unverified rate-card evidence.","WORKFLOW_FINANCIAL_QUOTE_EVIDENCE_INVALID");
 }
 const lines=value.lines.map(line=>{
  if(!object(line)||typeof line.dimension!=="string"||!line.dimension.trim()||
   !Number.isFinite(line.quantity)||line.quantity<=0||
   !Number.isSafeInteger(line.rateMinor)||line.rateMinor<0||
   !Number.isSafeInteger(line.amountMinor)||line.amountMinor<0){
   throw fail("Provider quote adapter returned an invalid rate-card cost line.","WORKFLOW_FINANCIAL_QUOTE_EVIDENCE_INVALID");
  }
  return {dimension:line.dimension,quantity:line.quantity,rateMinor:line.rateMinor,amountMinor:line.amountMinor};
 });
 if(lines.reduce((sum,line)=>sum+line.amountMinor,0)!==value.subtotalMinor||
   Math.max(value.subtotalMinor,value.minimumGenerationMinor)!==value.totalMinor){
  throw fail("Provider quote rate-card evidence does not reconcile to its estimate.","WORKFLOW_FINANCIAL_QUOTE_EVIDENCE_INVALID");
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
   throw fail("Provider quote adapter returned an invalid immutable rate-card snapshot.","WORKFLOW_FINANCIAL_QUOTE_EVIDENCE_INVALID");
  }
  rateCardSnapshot={
   provider:snapshot.provider,model:snapshot.model,currency:snapshot.currency,version:snapshot.version,
   billingUnit:snapshot.billingUnit,sourceType:snapshot.sourceType,verificationStatus:snapshot.verificationStatus,
   sourceReference:snapshot.sourceReference,sourceUrl:snapshot.sourceUrl||"",
   sourceCheckedAt:new Date(snapshot.sourceCheckedAt).toISOString(),sourceFingerprint:String(snapshot.sourceFingerprint).toLowerCase(),
   effectiveFrom:new Date(snapshot.effectiveFrom).toISOString(),effectiveTo:snapshot.effectiveTo?new Date(snapshot.effectiveTo).toISOString():null,
   verifiedAt:new Date(snapshot.verifiedAt).toISOString(),sourceFreshnessMaxDays:snapshot.sourceFreshnessMaxDays,
   rates:{...snapshot.rates}
  };
 }
 return deepFreeze({
  ...(rateCardSnapshot?{rateCardSnapshot}:{}),
  rateCardVersion:value.rateCardVersion,billingUnit:value.billingUnit,sourceType:value.sourceType,verificationStatus:value.verificationStatus,
  sourceReference:value.sourceReference,sourceUrl:value.sourceUrl||"",sourceCheckedAt:new Date(value.sourceCheckedAt).toISOString(),
  sourceFingerprint:String(value.sourceFingerprint).toLowerCase(),effectiveFrom:new Date(value.effectiveFrom).toISOString(),
  effectiveTo:value.effectiveTo?new Date(value.effectiveTo).toISOString():null,currency:value.currency,
  subtotalMinor:value.subtotalMinor,minimumGenerationMinor:value.minimumGenerationMinor,totalMinor:value.totalMinor,lines
 });
}

function amountMicros(value,label){
 const text=typeof value==="number"&&Number.isFinite(value)?value.toFixed(6):String(value??"").trim();
 if(!/^(?:0|[1-9][0-9]*)(?:\.[0-9]{1,6})?$/.test(text))throw fail(label+" must be a positive decimal with at most six places.","WORKFLOW_FINANCIAL_AMOUNT_INVALID");
 const [whole,fraction=""]=text.split(".");
 const micros=Number(whole)*1_000_000+Number((fraction+"000000").slice(0,6));
 if(!Number.isSafeInteger(micros)||micros<=0||micros>1_000_000_000_000)throw fail(label+" is outside the supported range.","WORKFLOW_FINANCIAL_AMOUNT_INVALID");
 return micros;
}
function decimalAmount(micros){return (micros/1_000_000).toFixed(6);}

/**
 * Builds an immutable, non-billable workflow quote from registered node
 * estimators and pre-existing explicit provider-budget approvals. It never
 * creates approvals, contacts providers, or charges credits.
 */
export function createNeonWorkflowFinancialQuoteService({
 quoteNode,resolveApprovedBudget,creditsForUsd,now=()=>new Date(),quoteTtlMinutes=30
}={}){
 if(typeof quoteNode!=="function")throw new TypeError("Workflow quote service requires a provider/node quote adapter.");
 if(typeof resolveApprovedBudget!=="function")throw new TypeError("Workflow quote service requires an explicit approved-budget resolver.");
 if(typeof creditsForUsd!=="function")throw new TypeError("Workflow quote service requires the server-side USD-to-credit policy.");
 if(typeof now!=="function")throw new TypeError("Workflow quote service clock must be a function.");
 if(!Number.isInteger(quoteTtlMinutes)||quoteTtlMinutes<1||quoteTtlMinutes>60)throw new TypeError("Workflow quote TTL must be 1–60 minutes.");

 return async function quoteWorkflow({runId,workflowId,ownerId,projectId,revision,snapshotHash,snapshot,nodes,creditReservation=null}={}){
  if(!UUID.test(String(runId||""))||!UUID.test(String(workflowId||""))||!UUID.test(String(ownerId||""))||!UUID.test(String(projectId||""))||
     !Number.isSafeInteger(revision)||revision<1||!HASH.test(String(snapshotHash||""))||!object(snapshot)||!Array.isArray(snapshot.nodes)||
     !Array.isArray(nodes)||nodes.length<1||nodes.length>500){
   throw fail("Workflow financial quote scope or immutable snapshot is invalid.","WORKFLOW_FINANCIAL_QUOTE_INPUT_INVALID");
  }
  if(digest(snapshot)!==snapshotHash.toLowerCase())throw fail("Workflow quote snapshot hash does not match its immutable graph.","WORKFLOW_SNAPSHOT_HASH_MISMATCH");
  const included=Array.isArray(snapshot.runPlan?.includedNodeIds)?snapshot.runPlan.includedNodeIds:snapshot.nodes.map(node=>node?.id);
  const graph=new Map(snapshot.nodes.filter(object).map(node=>[node.id,node]));
  if(included.length<1||included.length>500||new Set(included).size!==included.length||
     included.some(id=>typeof id!=="string"||!graph.has(id))||
     nodes.length!==included.length||nodes.some(node=>!object(node)||!included.includes(node.nodeId))){
   throw fail("Workflow quote nodes must exactly match the immutable run plan.","WORKFLOW_FINANCIAL_QUOTE_NODES_INVALID");
  }
  if(creditReservation!==null&&(!object(creditReservation)||creditReservation.kind!=="campaign_customer_price"||
     !Number.isSafeInteger(creditReservation.credits)||creditReservation.credits<1||creditReservation.credits>100_000_000||
     (creditReservation.quotedAt!==undefined&&!Number.isFinite(Date.parse(creditReservation.quotedAt))))){
   throw fail("Campaign customer-credit reservation must contain a trusted amount and, when supplied, a valid immutable quote time.","WORKFLOW_FINANCIAL_CREDIT_QUOTE_INVALID");
  }
  const createdAt=new Date(creditReservation?.quotedAt??now());
  if(!Number.isFinite(createdAt.getTime()))throw fail("Workflow quote clock returned an invalid time.","WORKFLOW_FINANCIAL_QUOTE_CLOCK_INVALID");
  const serviceExpiry=createdAt.getTime()+quoteTtlMinutes*60_000;
  const lines=[];
  let earliestExpiry=serviceExpiry,totalMicros=0;
  for(const nodeId of included){
   const node=graph.get(nodeId);
   const estimate=await quoteNode({node,nodeId,runId,workflowId,ownerId,projectId,revision,snapshotHash,snapshot});
   if(estimate===null||estimate===undefined)continue;
   if(!object(estimate)||!object(estimate.request))throw fail("Provider quote adapter must return a JSON request object.","WORKFLOW_FINANCIAL_QUOTE_ADAPTER_INVALID");
   let requestSnapshot;
   try{
    const encoded=JSON.stringify(estimate.request);
    if(typeof encoded!=="string"||Buffer.byteLength(encoded,"utf8")>256*1024)throw new Error();
    requestSnapshot=JSON.parse(encoded);
    if(!object(requestSnapshot))throw new Error();
   }catch{throw fail("Provider quote request must be a bounded JSON object no larger than 256 KiB.","WORKFLOW_FINANCIAL_QUOTE_ADAPTER_INVALID");}
   const provider=String(estimate.provider||"").trim().toLowerCase();
   const model=String(estimate.model||"").trim();
   if(!/^[a-z0-9][a-z0-9._-]{0,99}$/.test(provider)||!model||model.length>160||estimate.currency!=="USD"){
    throw fail("Provider quote adapter returned an unsupported provider, model or currency.","WORKFLOW_FINANCIAL_QUOTE_ADAPTER_INVALID");
   }
   const lineMicros=amountMicros(estimate.estimatedAmount,"Provider estimated amount");
   totalMicros+=lineMicros;
   if(!Number.isSafeInteger(totalMicros)||totalMicros>1_000_000_000_000)throw fail("Workflow provider quote total exceeds the supported range.","WORKFLOW_FINANCIAL_AMOUNT_INVALID");
   const requestHash=digest({provider,model,nodeId,request:requestSnapshot});
   const approval=await resolveApprovedBudget({ownerId,projectId,provider,model,nodeId,requestHash,currency:"USD",estimatedAmount:decimalAmount(lineMicros)});
   if(!object(approval)||!UUID.test(String(approval.approvalId||"")))throw fail("A matching, pre-existing provider budget approval is required for every billable workflow node.","WORKFLOW_PROVIDER_BUDGET_APPROVAL_REQUIRED");
   const approvedMicros=amountMicros(approval.approvedMaxAmount,"Approved provider budget");
   if(approvedMicros<lineMicros)throw fail("Provider budget approval is below the current immutable quote.","WORKFLOW_PROVIDER_BUDGET_APPROVAL_INSUFFICIENT");
   const approvalExpiry=Date.parse(approval.expiresAt);
   if(!Number.isFinite(approvalExpiry)||approvalExpiry<=createdAt.getTime())throw fail("Provider budget approval has expired.","WORKFLOW_PROVIDER_BUDGET_APPROVAL_EXPIRED");
   earliestExpiry=Math.min(earliestExpiry,approvalExpiry);
   const evidence=pricingEvidence(estimate.pricingEvidence,provider,model);
   if(evidence&&evidence.totalMinor*10_000!==lineMicros)throw fail("Provider rate-card evidence does not equal the approved quote amount.","WORKFLOW_FINANCIAL_QUOTE_EVIDENCE_MISMATCH");
   lines.push({
    nodeId,provider,model,currency:"USD",requestHash,approvalId:approval.approvalId,
    reservedAmount:decimalAmount(lineMicros),...(evidence?{pricingEvidence:evidence}:{})
   });
   if(lines.length>500)throw fail("Workflow quote exceeds 500 provider reservations.","WORKFLOW_FINANCIAL_QUOTE_TOO_LARGE");
  }
  if(lines.length<1||totalMicros<1)throw fail("Workflow contains no billable provider nodes to quote.","WORKFLOW_FINANCIAL_QUOTE_EMPTY");
  const reservedCredits=creditReservation===null
   ?await creditsForUsd({ownerId,projectId,currency:"USD",amountMicros:totalMicros})
   :creditReservation.credits;
  if(!Number.isSafeInteger(reservedCredits)||reservedCredits<1||reservedCredits>100_000_000)throw fail("USD-to-credit policy returned an invalid reservation.","WORKFLOW_FINANCIAL_CREDIT_QUOTE_INVALID");
  const expiresAt=new Date(earliestExpiry).toISOString();
  const quoteSnapshot={
   version:1,runId,workflowId,ownerId,projectId,revision,snapshotHash:snapshotHash.toLowerCase(),
   currency:"USD",totalProviderAmount:decimalAmount(totalMicros),totalProviderAmountMicros:totalMicros,
   reservedCredits,creditReservationKind:creditReservation?.kind||"provider_cost",expiresAt,providerLines:lines.map(({nodeId,provider,model,currency,requestHash,approvalId,reservedAmount,pricingEvidence})=>({nodeId,provider,model,currency,requestHash,approvalId,reservedAmount,...(pricingEvidence?{pricingEvidence}:{})}))
  };
  const quoteBase={snapshotHash:snapshotHash.toLowerCase(),currency:"USD",reservedCredits,expiresAt,quoteSnapshot};
  const quote=deepFreeze({...quoteBase,quoteHash:digest(quoteBase)});
  return Object.freeze({quote,providerReservations:Object.freeze(lines.map(line=>Object.freeze(line)))});
 };
}
