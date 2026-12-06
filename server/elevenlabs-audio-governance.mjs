import { createHash } from "node:crypto";
import { createProviderOperationCostResolver } from "./provider-operation-cost-resolver.mjs";

const fail=(message,code)=>Object.assign(new Error(message),{code});
function deterministicUuid(seed){
 const bytes=createHash("sha256").update(seed,"utf8").digest().subarray(0,16);
 bytes[6]=(bytes[6]&0x0f)|0x50;bytes[8]=(bytes[8]&0x3f)|0x80;
 const hex=Buffer.from(bytes).toString("hex");
 return hex.slice(0,8)+"-"+hex.slice(8,12)+"-"+hex.slice(12,16)+"-"+hex.slice(16,20)+"-"+hex.slice(20);
}
const SPECS={
 "speech.generate":{unit:"characters",usageFields:["inputCharacters"],estimateField:"textLength"},
 "sound_effect.generate":{unit:"seconds",usageFields:["durationSeconds"],estimateField:"durationSeconds"},
 "dubbing.create":{unit:"seconds",usageFields:["sourceAudioSeconds"],estimateField:"sourceAudioSeconds"}
};
function policyFor(source,model,operation){
 const value=typeof source==="function"?source({provider:"elevenlabs",model,operation}):
  Array.isArray(source)?source.find(item=>item?.provider==="elevenlabs"&&item?.model===model&&item?.operation===operation):
  source?.[operation]?.[model]||source?.[operation]||source;
 if(!value||typeof value!=="object"||Array.isArray(value))throw fail("An approved commercial policy is required for this ElevenLabs operation.","PROVIDER_PROFIT_POLICY_INVALID");
 return value;
}
function validatePolicy(policy,model,operation){
 if(policy.provider&&policy.provider!=="elevenlabs")throw fail("Commercial policy provider does not match ElevenLabs.","PROVIDER_PROFIT_POLICY_INVALID");
 if(policy.model&&policy.model!==model)throw fail("Commercial policy model does not match the selected audio model.","PROVIDER_PROFIT_POLICY_INVALID");
 if(policy.operation&&policy.operation!==operation)throw fail("Commercial policy operation does not match the audio request.","PROVIDER_PROFIT_POLICY_INVALID");
 if(!Number.isFinite(policy.targetGrossMargin)||policy.targetGrossMargin<=0||policy.targetGrossMargin>=1||
   !Number.isSafeInteger(policy.creditsPerUsd)||policy.creditsPerUsd<1||
   !Number.isFinite(policy.minimumMarkup)||policy.minimumMarkup<0||
   !Number.isFinite(policy.operatingCostUsd??0)||(policy.operatingCostUsd??0)<0||
   !Number.isFinite(policy.paymentFeeRate??0)||(policy.paymentFeeRate??0)<0||(policy.paymentFeeRate??0)>=1||
   !Number.isFinite(policy.paymentFeeFixedUsd??0)||(policy.paymentFeeFixedUsd??0)<0){
  throw fail("Commercial policy must define a positive margin target, minimum markup, fee model and credits-per-USD.","PROVIDER_PROFIT_POLICY_INVALID");
 }
 return Object.freeze({provider:"elevenlabs",model,operation,operatingCostUsd:policy.operatingCostUsd??0,
  paymentFeeRate:policy.paymentFeeRate??0,paymentFeeFixedUsd:policy.paymentFeeFixedUsd??0,
  targetGrossMargin:policy.targetGrossMargin,minimumMarkup:policy.minimumMarkup,creditsPerUsd:policy.creditsPerUsd});
}

export function createElevenLabsAudioGovernance({
 customerCreditLedger,pricingRecords,commercialPolicy,authorizeProject,now=()=>new Date()
}={}){
 if(!customerCreditLedger||typeof customerCreditLedger.reserveAudio!=="function"||
   typeof customerCreditLedger.settleAudio!=="function"||typeof customerCreditLedger.releaseAudio!=="function"||
   !Array.isArray(pricingRecords)||!pricingRecords.length||typeof authorizeProject!=="function"||typeof now!=="function"){
  throw new TypeError("ElevenLabs audio governance requires the dedicated credit ledger, verified pricing records, commercial policy and project authorization.");
 }
 const resolveSpec=operation=>SPECS[operation]||null;
 function createResolver({operation,model,rateCard,policySnapshot}){
  const spec=resolveSpec(operation);
  if(!spec)throw fail("ElevenLabs operation is not supported by the credit governor.","PROVIDER_COST_CONFIGURATION_INVALID");
  const records=pricingRecords.some(card=>card?.version===rateCard?.version)?pricingRecords:[...pricingRecords,rateCard];
  return createProviderOperationCostResolver({
   pricingRecords:records,provider:"elevenlabs",model,operation,unit:spec.unit,
   usageFields:spec.usageFields,estimateUsageFields:["input."+spec.estimateField],
   actualUsageFields:["usage."+spec.usageFields[0]],creditsPerUsd:policySnapshot?.creditsPerUsd??null,
   commercialPolicy:policySnapshot||null,now
  });
 }
 return Object.freeze({
  async authorizeAndReserve({provider,operation,requestHash,input,rateCard}={}){
   if(provider!=="elevenlabs"||!resolveSpec(operation))throw fail("Unsupported ElevenLabs audio operation.","PROVIDER_OPERATION_NOT_ALLOWED");
   const ownerId=input?.ownerId,projectId=input?.projectId;
   if(typeof ownerId!=="string"||typeof projectId!=="string"||!ownerId||!projectId||
     typeof requestHash!=="string"||!/^[a-f0-9]{64}$/i.test(requestHash))throw fail("Authenticated project scope and request fingerprint are required.","ELEVENLABS_PROJECT_SCOPE_REQUIRED");
   const model=operation==="dubbing.create"?"dubbing_v2":input.modelId;
   if(!rateCard||rateCard.provider!=="elevenlabs"||rateCard.model!==model||rateCard.operation!==operation||
      typeof rateCard.version!=="string"||!rateCard.version||typeof rateCard.sourceUrl!=="string"||!rateCard.sourceUrl.startsWith("https://")){
    throw fail("An exact, versioned and sourced ElevenLabs rate card is required.","ELEVENLABS_PRICE_UNVERIFIED");
   }
   const authorized=await authorizeProject({ownerId,projectId,operation,action:"generate_audio"});
   if(authorized!==true)throw fail("The user cannot generate audio in this project.","PROJECT_PERMISSION_DENIED");
   const rawPolicy=policyFor(commercialPolicy,model,operation);
   const policySnapshot=validatePolicy(rawPolicy,model,operation);
   const resolver=createResolver({operation,model,rateCard,policySnapshot});
   const estimateInput=operation==="speech.generate"
    ?{textLength:String(input.text||"").length}
    :operation==="sound_effect.generate"
     ?{durationSeconds:input.durationSeconds}
     :{sourceAudioSeconds:input.sourceAudioSeconds};
   const estimate=await resolver({mode:"estimate",input:{providerInput:estimateInput}});
   if(!estimate?.available||!Number.isFinite(estimate.estimatedUsd)||estimate.estimatedUsd<=0)throw fail("Exact provider cost could not be estimated.","VIDEO_BUDGET_COST_UNRESOLVED");
   const maximum=await resolver({mode:"estimate",input:{providerInput:estimateInput},maxProviderCostUsd:estimate.estimatedUsd});
   if(!Number.isSafeInteger(maximum?.maximumCustomerCredits)||maximum.maximumCustomerCredits<1)throw fail("The customer-credit maximum could not be priced safely.","PROVIDER_PROFIT_POLICY_INVALID");
   const quoteId=deterministicUuid("elevenlabs:"+ownerId+":"+projectId+":"+requestHash);
   const reservation=await customerCreditLedger.reserveAudio({
    ownerId,projectScopeId:projectId,provider:"elevenlabs",operation,requestHash,quoteId,
    reservedCredits:maximum.maximumCustomerCredits,providerCostCeilingUsd:estimate.estimatedUsd,
    idempotencyKey:"elevenlabs:"+operation+":"+requestHash,
    evidence:{provider:"elevenlabs",operation,requestHash,quoteId,rateCardVersion:estimate.pricingVersion,
      rateCardSourceUrl:estimate.sourceUrl,providerCostCeilingUsd:estimate.estimatedUsd,
      commercialPolicySnapshot:policySnapshot,estimatedCustomerCredits:maximum.maximumCustomerCredits,
      estimatedCustomerAmountUsd:maximum.maximumCustomerAmountUsd,quotedAt:now().toISOString()}
   });
   return Object.freeze({
    approved:true,operation,reservationId:reservation.reservationId,quoteId,
    customerCreditsReserved:true,providerBudgetReserved:true,
    providerCostCeilingUsd:estimate.estimatedUsd,rateCardVersion:estimate.pricingVersion,
    commercialPolicySnapshot:policySnapshot,estimatedCustomerCredits:maximum.maximumCustomerCredits,
    replayed:reservation.replayed===true
   });
  },
  async settleActualCost({reservationId,provider,operation,usage,providerReceipt,rateCard,providerCostCeilingUsd,commercialPolicySnapshot,pricingVersionSnapshot,requestHash}={}){
   if(provider!=="elevenlabs"||!resolveSpec(operation)||typeof reservationId!=="string"||
      !Number.isFinite(providerCostCeilingUsd)||providerCostCeilingUsd<=0||
      !commercialPolicySnapshot||commercialPolicySnapshot.provider!=="elevenlabs"||
      commercialPolicySnapshot.operation!==operation||!pricingVersionSnapshot){
    throw fail("Audio settlement is missing its reservation, exact rate-card version or commercial policy snapshot.","VIDEO_BUDGET_COST_UNRESOLVED");
   }
   const model=commercialPolicySnapshot.model;
   if(rateCard?.model!==model||rateCard?.operation!==operation)throw fail("Settlement rate card does not match the reserved audio model.","VIDEO_BUDGET_COST_UNRESOLVED");
   const resolver=createResolver({operation,model,rateCard,policySnapshot:commercialPolicySnapshot});
   const evidenceId=providerReceipt?.projectId?String(providerReceipt.projectId)+":"+String(providerReceipt.languageId||""):String(requestHash||"");
   if(!evidenceId)throw fail("Audio settlement requires a durable request or provider receipt identifier.","VIDEO_BUDGET_COST_UNRESOLVED");
   const actual=await resolver({mode:"actual",usage,task:{taskId:evidenceId},pricingVersionSnapshot,commercialPolicySnapshot});
   if(!Number.isSafeInteger(actual.actualCredits)||actual.actualCredits<0||
      !Number.isFinite(actual.amount)||actual.amount<0||actual.amount>providerCostCeilingUsd){
    throw fail("Actual audio usage exceeds the reserved provider-cost ceiling or cannot be priced.","BILLING_AUDIO_PROVIDER_COST_EXCEEDS_RESERVED_CEILING");
   }
   const evidence={provider:"elevenlabs",evidenceType:"provider_usage_reconciliation",
    evidenceId,evidenceReference:actual.evidenceReference,pricingVersion:actual.pricingVersion,
    commercialPolicySnapshot,usage:actual.usage,providerCostUsd:actual.amount};
   const settled=await customerCreditLedger.settleAudio({reservationId,actualCredits:actual.actualCredits,actualCostUsd:actual.amount,evidence});
   return Object.freeze({settled:true,customerCreditsSettled:true,providerBudgetSettled:true,
    reference:evidence.evidenceReference,balance:settled.balance,actualCredits:actual.actualCredits,actualCostUsd:actual.amount});
  },
  async releaseReservation({reservationId,reasonCode}={}){
   const released=await customerCreditLedger.releaseAudio({reservationId,reasonCode:reasonCode||"ELEVENLABS_NO_CHARGE_FAILURE"});
   if(released.state!=="released")throw fail("Audio reservation was not safely released.","BILLING_AUDIO_CREDIT_SETTLEMENT_CONFLICT");
   return Object.freeze({released:true,customerCreditsReleased:true,providerBudgetReleased:true,balance:released.balance});
  }
 });
}
