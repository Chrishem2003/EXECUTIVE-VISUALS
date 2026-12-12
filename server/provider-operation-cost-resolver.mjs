import { quoteProviderOperation } from "./provider-operation-pricing.mjs";
import { priceProviderOperation } from "./provider-profit-pricing.mjs";

const fail=(message,code)=>Object.assign(new Error(message),{code});
const quantity=(value,min=0.000001,max=1e9)=>typeof value==="number"&&Number.isFinite(value)&&value>=min&&value<=max;
const taskIdentity=args=>String(args?.providerTaskId||args?.task?.taskId||args?.task?.id||"").trim();

/**
 * Binds provider task usage to versioned rate cards. When a commercialPolicy
 * is supplied, customer credits are calculated from the protected selling
 * price, not merely the provider's cost.
 */
export function createProviderOperationCostResolver({
 pricingRecords,provider,model,operation="video.generate",unit="seconds",
 usageFields=["durationSeconds"],estimateUsageFields=usageFields.map(field=>field.includes(".")?field:"input."+field),actualUsageFields=usageFields.map(field=>field.includes(".")?field:"usage."+field),creditsPerUsd=Number(process.env.NEON_CUSTOMER_CREDITS_PER_USD)||null,
 commercialPolicy=null,now=()=>new Date()
}={}){
 if(!Array.isArray(pricingRecords)||!provider||!model||!operation||!unit||
    !Array.isArray(usageFields)||!usageFields.length||!Array.isArray(estimateUsageFields)||!estimateUsageFields.length||!Array.isArray(actualUsageFields)||!actualUsageFields.length||
    (creditsPerUsd!==null&&(!Number.isSafeInteger(creditsPerUsd)||creditsPerUsd<1||creditsPerUsd>1000000000))||
    (commercialPolicy!==null&&(!commercialPolicy||typeof commercialPolicy!=="object"||Array.isArray(commercialPolicy))))
  throw fail("Provider operation cost resolver configuration is invalid.","PROVIDER_COST_CONFIGURATION_INVALID");
 const readQuantity=(source,fields=usageFields)=>{
  for(const field of fields){
   const value=field.split(".").reduce((current,key)=>current?.[key],source);
   if(quantity(value))return value;
  }
  return null;
 };
 return async function resolve(args={}){
  const mode=args.mode==="estimate"?"estimate":"actual";
  const input=args.input||{};
  const task=args.task||{};
  const usage=args.usage||task.usage||{};
  const amount=mode==="estimate"
   ?readQuantity({input:input.providerInput||input,usage:args.usage||{}},estimateUsageFields)
   :readQuantity({usage,task},actualUsageFields);
  if(!quantity(amount))throw fail("Provider supplied no verifiable quantity for the exact operation rate card.","VIDEO_BUDGET_COST_UNRESOLVED");
  const requestedPricingVersion=args.pricingVersionSnapshot||args.commercialPolicySnapshot?.pricingVersion||null;
  const effectivePricingRecords=requestedPricingVersion?pricingRecords.filter(card=>card?.version===requestedPricingVersion):pricingRecords;
  if(requestedPricingVersion&&(!effectivePricingRecords.length||typeof requestedPricingVersion!=="string"))throw fail("The persisted provider rate-card version is no longer available for settlement.","VIDEO_BUDGET_COST_UNRESOLVED");
  const configuredCard=effectivePricingRecords.find(card=>card?.provider===provider&&card?.model===model&&card?.operation===operation);
  const quote=quoteProviderOperation({provider,model,operation,quantity:amount,unit,pricingRecords:effectivePricingRecords,now:now(),marginMarkup:Number(configuredCard?.marginFloor)||0,allowExpiredRateCard:mode==="actual"&&Boolean(requestedPricingVersion)});
  if(!quote.available)throw fail(quote.reason||"A current exact-match provider rate card is unavailable.","VIDEO_BUDGET_COST_UNRESOLVED");
  const effectiveCommercialPolicy=args.commercialPolicySnapshot??commercialPolicy;
  if(args.commercialPolicySnapshot&&(
    args.commercialPolicySnapshot.provider!==provider||args.commercialPolicySnapshot.model!==model||
    args.commercialPolicySnapshot.sourceUrl!==quote.rateCard.sourceUrl||
    args.commercialPolicySnapshot.operation!==operation||!Number.isFinite(args.commercialPolicySnapshot.targetGrossMargin)||
    !Number.isSafeInteger(args.commercialPolicySnapshot.creditsPerUsd)||
    typeof args.commercialPolicySnapshot.policyVersion!=="string"||!args.commercialPolicySnapshot.policyVersion||
    typeof args.commercialPolicySnapshot.pricingVersion!=="string"||!args.commercialPolicySnapshot.pricingVersion||
    typeof args.commercialPolicySnapshot.sourceUrl!=="string"||!args.commercialPolicySnapshot.sourceUrl.startsWith("https://")
  ))throw fail("Persisted commercial policy snapshot does not match the provider operation.","PROVIDER_PROFIT_POLICY_INVALID");
  const policySnapshot=effectiveCommercialPolicy?Object.freeze({
   provider,model,operation,
   policyVersion:String(effectiveCommercialPolicy.policyVersion||effectiveCommercialPolicy.version||"commercial-v1"),
   pricingVersion:quote.rateCard.version,sourceUrl:quote.rateCard.sourceUrl,
   operatingCostUsd:effectiveCommercialPolicy.operatingCostUsd??0,
   paymentFeeRate:effectiveCommercialPolicy.paymentFeeRate??0,
   paymentFeeFixedUsd:effectiveCommercialPolicy.paymentFeeFixedUsd??0,
   targetGrossMargin:effectiveCommercialPolicy.targetGrossMargin,
   minimumMarkup:args.commercialPolicySnapshot?effectiveCommercialPolicy.minimumMarkup:Math.max(Number(configuredCard?.marginFloor)||0,effectiveCommercialPolicy.minimumMarkup??0),
   creditsPerUsd:effectiveCommercialPolicy.creditsPerUsd??creditsPerUsd
  }):null;
  const commercial=policySnapshot?priceProviderOperation({
   providerCostUsd:quote.providerCost,currency:quote.currency,
   operatingCostUsd:policySnapshot.operatingCostUsd,
   paymentFeeRate:policySnapshot.paymentFeeRate,
   paymentFeeFixedUsd:policySnapshot.paymentFeeFixedUsd,
   targetGrossMargin:policySnapshot.targetGrossMargin,
   minimumMarkup:policySnapshot.minimumMarkup,
   creditsPerUsd:policySnapshot.creditsPerUsd
  }):null;
  if(mode==="estimate"){
   const maximumProviderCost=Number(args.maxProviderCostUsd);
   const maximumCommercial=policySnapshot&&Number.isFinite(maximumProviderCost)&&maximumProviderCost>0
    ?priceProviderOperation({
      providerCostUsd:maximumProviderCost,currency:quote.currency,
      operatingCostUsd:policySnapshot.operatingCostUsd,
      paymentFeeRate:policySnapshot.paymentFeeRate,
      paymentFeeFixedUsd:policySnapshot.paymentFeeFixedUsd,
      targetGrossMargin:policySnapshot.targetGrossMargin,
      minimumMarkup:policySnapshot.minimumMarkup,
      creditsPerUsd:policySnapshot.creditsPerUsd
     }):null;
   return Object.freeze({
    available:true,estimatedUsd:quote.providerCost,
    ...(commercial?{customerAmountUsd:commercial.customerAmountUsd,estimatedCustomerCredits:commercial.customerCredits,grossMargin:commercial.grossMargin}:{}),
    ...(maximumCommercial?{maximumProviderCostUsd:maximumProviderCost,maximumCustomerAmountUsd:maximumCommercial.customerAmountUsd,maximumCustomerCredits:maximumCommercial.customerCredits,maximumGrossMargin:maximumCommercial.grossMargin}:{}),
    ...(policySnapshot?{commercialPolicySnapshot:policySnapshot}:{}),
    currency:quote.currency,pricingVersion:quote.rateCard.version,sourceUrl:quote.rateCard.sourceUrl,billable:false
   });
  }
  const evidenceId=taskIdentity(args);
  if(!evidenceId)throw fail("Actual provider settlement requires the provider task receipt identifier.","VIDEO_BUDGET_COST_UNRESOLVED");
  const actualCredits=commercial?commercial.customerCredits:(creditsPerUsd===null?null:Math.ceil(quote.providerCost*creditsPerUsd));
  return Object.freeze({
   amount:quote.providerCost,currency:quote.currency,model,evidenceReference:provider+":"+model+":"+evidenceId+":"+quote.rateCard.version,
   actualCredits,...(commercial?{customerAmountUsd:commercial.customerAmountUsd,grossProfitUsd:commercial.grossProfitUsd,grossMargin:commercial.grossMargin}:{}),
   usage:{[usageFields[0]]:amount,unit},pricingVersion:quote.rateCard.version,estimated:false
  });
 };
}
