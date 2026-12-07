import {createHash} from "node:crypto";

const object=value=>value!==null&&typeof value==="object"&&!Array.isArray(value);
const fail=(code,message)=>{throw Object.assign(new Error(message),{code});};
const amount=value=>Number(value);
const safeText=(value,max=1000)=>typeof value==="string"&&value.trim()&&value.length<=max;

function contextLine({financialContext,job,node,provider,model,ownerId,projectId,run}={}){
 if(!object(financialContext)||financialContext.ownerId!==ownerId||financialContext.projectId!==projectId||
   financialContext.runId!==run?.id||financialContext.jobId!==job?.id||
   !object(financialContext.quoteSnapshot)||!Array.isArray(financialContext.providerReservations)||
   !Array.isArray(financialContext.providerBudgetReservations)||!Array.isArray(financialContext.quoteSnapshot.providerLines))
  fail("WORKFLOW_AUDIO_FINANCIAL_CONTEXT_INVALID","ElevenLabs operation requires the current immutable workflow financial context.");
 const nodeId=String(node?.id||"");
 const quoteLine=financialContext.quoteSnapshot.providerLines.find(line=>line?.nodeId===nodeId);
 const reservation=financialContext.providerReservations.find(line=>line?.nodeId===nodeId);
 const budget=financialContext.providerBudgetReservations.find(line=>line?.nodeId===nodeId);
 if(!quoteLine||!reservation||!budget||quoteLine.provider!==provider||reservation.provider!==provider||budget.provider!==provider||
   quoteLine.model!==model||reservation.model!==model||budget.model!==model||
   quoteLine.currency!=="USD"||reservation.currency!=="USD"||budget.currency!=="USD"||
   quoteLine.requestHash!==reservation.requestHash||quoteLine.approvalId!==reservation.approvalId||
   budget.approvalId!==quoteLine.approvalId||budget.state!=="reserved")
  fail("WORKFLOW_AUDIO_FINANCIAL_RESERVATION_INVALID","ElevenLabs node does not have a matching immutable USD quote and reserved provider budget.");
 const quoted=amount(quoteLine.reservedAmount),reserved=amount(budget.reservedAmount);
 if(!Number.isFinite(quoted)||quoted<=0||!Number.isFinite(reserved)||Math.abs(quoted-reserved)>0.000001)
  fail("WORKFLOW_AUDIO_FINANCIAL_RESERVATION_INVALID","ElevenLabs quote and reserved provider budget do not reconcile.");
 const pricingEvidence=quoteLine.pricingEvidence;
 if(!object(pricingEvidence)||pricingEvidence.currency!=="USD"||!Array.isArray(pricingEvidence.lines)||!pricingEvidence.lines.length)
  fail("WORKFLOW_AUDIO_PRICING_EVIDENCE_REQUIRED","ElevenLabs node requires verified source-linked rate-card evidence.");
 const dubbingLine=pricingEvidence.lines.find(line=>line?.dimension==="dubbingMinutes");
 return Object.freeze({quoteLine,reservation,budget,maximumUsd:reserved,requestHash:quoteLine.requestHash,
  sourceAudioSeconds:dubbingLine?Number(dubbingLine.quantity)*60:null,pricingEvidence});
}

function billableMinor(context,usage,node,operation){
 const lines=context.pricingEvidence.lines;
 const lineFor=dimension=>lines.find(line=>line?.dimension===dimension);
 if(operation==="speech"){
  const line=lineFor("characterBlocks");
  const text=node?.config?.text??node?.config?.prompt??"";
  const characters=Number(usage?.characterCost??usage?.characterCount??Array.from(String(text)).length);
  if(!line||!Number.isSafeInteger(characters)||characters<1)fail("WORKFLOW_AUDIO_USAGE_EVIDENCE_INVALID","Speech character usage is missing or invalid.");
  return Math.ceil(characters/1000)*line.rateMinor;
 }
 if(operation==="sound_effect"){
  const line=lineFor("soundEffectSeconds");
  const seconds=Number(usage?.soundEffectSeconds??node?.config?.durationSeconds??line?.quantity);
  if(!line||!Number.isFinite(seconds)||seconds<=0)fail("WORKFLOW_AUDIO_USAGE_EVIDENCE_INVALID","Sound-effect duration evidence is missing or invalid.");
  return Math.ceil(seconds*line.rateMinor);
 }
 if(operation==="dubbing"){
  const line=lineFor("dubbingMinutes");
  const seconds=Number(usage?.sourceAudioSeconds??context.sourceAudioSeconds);
  if(!line||!Number.isFinite(seconds)||seconds<=0)fail("WORKFLOW_AUDIO_USAGE_EVIDENCE_INVALID","Dubbing source-duration evidence is missing or invalid.");
  return Math.ceil(seconds/60)*line.rateMinor;
 }
 fail("WORKFLOW_AUDIO_OPERATION_UNSUPPORTED","ElevenLabs operation is not supported by the verified rate-card resolver.");
}

/** Financial-context-backed callbacks; final workflow settlement remains in the workflow financial resolver. */
export function createNeonWorkflowElevenLabsFinancialCallbacks(){
 return Object.freeze({
  async verifyEstimate({financialContext,ownerId,projectId,job,run,node,provider,model}={}){
   const line=contextLine({financialContext,job,ownerId,projectId,run,node,provider,model});
   return Object.freeze({verified:true,currency:"USD",maximumUsd:line.maximumUsd,requestHash:line.requestHash,sourceAudioSeconds:line.sourceAudioSeconds});
  },
  async resolveDubbingActualCost({task,providerReceipt,usage}={}){
   const pricing=task?.pricingEvidence;
   if(!object(pricing)||pricing.currency!=="USD"||!Array.isArray(pricing.lines))fail("WORKFLOW_AUDIO_PRICING_EVIDENCE_REQUIRED","Dubbing task is missing its immutable USD rate-card evidence.");
   const line=pricing.lines.find(item=>item?.dimension==="dubbingMinutes");
   const seconds=Number(usage?.sourceAudioSeconds??task.sourceAudioSeconds);
   if(!line||!Number.isSafeInteger(line.rateMinor)||line.rateMinor<0||!Number.isFinite(seconds)||seconds<=0)fail("WORKFLOW_AUDIO_USAGE_EVIDENCE_INVALID","Dubbing task source duration or minute rate is invalid.");
   const amountMinor=Math.ceil(seconds/60)*line.rateMinor;
   if(!Number.isSafeInteger(amountMinor)||amountMinor<1)fail("WORKFLOW_AUDIO_COST_INVALID","Dubbing actual cost must be a positive minor-unit amount.");
   const actualAmount=amountMinor/100,maximumUsd=Number(task.maximumUsd);
   if(!Number.isFinite(maximumUsd)||actualAmount>maximumUsd+0.000001)fail("WORKFLOW_AUDIO_COST_OVER_APPROVED","Dubbing actual cost exceeds the immutable approved USD maximum.");
   const providerTaskId=String(providerReceipt?.projectId&&providerReceipt?.languageId?providerReceipt.projectId+":"+providerReceipt.languageId:"");
   if(!safeText(providerTaskId,256))fail("WORKFLOW_AUDIO_PROVIDER_RECEIPT_REQUIRED","Dubbing project and language IDs are required for cost evidence.");
   const evidenceReference="elevenlabs:"+providerTaskId;
   const evidenceId=createHash("sha256").update([task.runId,task.nodeId,providerTaskId,actualAmount.toFixed(6)].join(":")).digest("hex");
   return Object.freeze({amount:actualAmount,currency:"USD",evidenceType:"provider_task_receipt",evidenceId,evidenceReference,providerTaskId});
  },
  async resolveActualCost({financialContext,ownerId,projectId,job,run,node,provider,model,operation,providerReceipt,usage}={}){
   const line=contextLine({financialContext,ownerId,projectId,run,node,provider,model});
   const amountMinor=billableMinor(line,usage,node,operation==="speech.generate"?"speech":operation==="sound_effect"?"sound_effect":operation==="dubbing.create"?"dubbing":operation);
   if(!Number.isSafeInteger(amountMinor)||amountMinor<1)fail("WORKFLOW_AUDIO_COST_INVALID","ElevenLabs actual cost evidence must be a positive minor-unit amount.");
   const actualAmount=amountMinor/100;
   if(actualAmount>line.maximumUsd+0.000001)fail("WORKFLOW_AUDIO_COST_OVER_APPROVED","ElevenLabs actual cost exceeds the reserved provider budget.");
   const providerTaskId=String(providerReceipt?.providerRequestId||providerReceipt?.providerTaskId||
    (providerReceipt?.projectId&&providerReceipt?.languageId?providerReceipt.projectId+":"+providerReceipt.languageId:""));
   if(!safeText(providerTaskId,256))fail("WORKFLOW_AUDIO_PROVIDER_RECEIPT_REQUIRED","ElevenLabs provider request or task identity is required for cost evidence.");
   const evidenceReference="elevenlabs:"+providerTaskId;
   const evidenceId=createHash("sha256").update([financialContext.runId,node.id,provider,model,providerTaskId,actualAmount.toFixed(6)].join(":")).digest("hex");
   return Object.freeze({amount:actualAmount,currency:"USD",evidenceType:"provider_task_receipt",evidenceId,evidenceReference,providerTaskId});
  }
 });
}
