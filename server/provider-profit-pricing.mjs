const fail=(message,code="PROVIDER_PROFIT_POLICY_INVALID")=>Object.assign(new Error(message),{code});
const finite=(value,min=0,max=1e9)=>typeof value==="number"&&Number.isFinite(value)&&value>=min&&value<=max;
const ceilMicros=value=>Math.ceil(value*1_000_000-1e-9);
const dollars=micros=>micros/1_000_000;

/**
 * Turns verified provider cost into a customer-facing price without confusing
 * provider cost, customer credits, gross margin or payment-processing fees.
 * All money arithmetic after input normalization is performed in USD micros.
 */
export function priceProviderOperation({
 providerCostUsd,currency="USD",operatingCostUsd=0,paymentFeeRate=0,
 paymentFeeFixedUsd=0,targetGrossMargin,minimumMarkup=0,creditsPerUsd
}={}){
 if(currency!=="USD"||!finite(providerCostUsd,0.000001)||!finite(operatingCostUsd)||
    !finite(paymentFeeRate,0,0.2)||!finite(paymentFeeFixedUsd)||
    !finite(targetGrossMargin,0,0.9)||!finite(minimumMarkup,0,10)||
    !Number.isSafeInteger(creditsPerUsd)||creditsPerUsd<1||creditsPerUsd>1_000_000_000){
  throw fail("A complete USD provider-cost and commercial pricing policy is required.");
 }
 if(targetGrossMargin+paymentFeeRate>=0.95)throw fail("Target margin and payment fees leave no safe pricing headroom.");
 const providerMicros=ceilMicros(providerCostUsd);
 const operatingMicros=ceilMicros(operatingCostUsd);
 const fixedFeeMicros=ceilMicros(paymentFeeFixedUsd);
 const denominator=1-targetGrossMargin-paymentFeeRate;
 const marginPriceMicros=Math.ceil((providerMicros+operatingMicros+fixedFeeMicros)/denominator-1e-9);
 const markupPriceMicros=Math.ceil(providerMicros*(1+minimumMarkup)-1e-9);
 let customerMicros=Math.max(marginPriceMicros,markupPriceMicros);
 let paymentFeeMicros=0,totalCostMicros=0,grossProfitMicros=0,grossMargin=0;
 // Fee rounding is itself a cost. Increase by the smallest possible USD-micro
 // increments until the realized margin, after rounded payment fees, meets the
 // promised target rather than relying on the unrounded algebraic estimate.
 for(let attempt=0;attempt<32;attempt++){
  const variableFeeMicros=Math.ceil(customerMicros*paymentFeeRate-1e-9);
  paymentFeeMicros=variableFeeMicros+fixedFeeMicros;
  totalCostMicros=providerMicros+operatingMicros+paymentFeeMicros;
  grossProfitMicros=customerMicros-totalCostMicros;
  grossMargin=grossProfitMicros/customerMicros;
  if(Number.isSafeInteger(customerMicros)&&customerMicros>=1&&grossMargin+1e-12>=targetGrossMargin)break;
  customerMicros+=1;
 }
 if(!Number.isSafeInteger(customerMicros)||customerMicros<1||grossMargin+1e-12<targetGrossMargin){
  throw fail("Calculated customer price does not satisfy the required gross margin.");
 }
 const customerCredits=Number((BigInt(customerMicros)*BigInt(creditsPerUsd)+999_999n)/1_000_000n);
 if(!Number.isSafeInteger(customerCredits)||customerCredits<1||customerCredits>100_000_000){
  throw fail("Customer credit charge exceeds the configured safe bounds.");
 }
 return Object.freeze({
  currency,providerCostUsd:dollars(providerMicros),operatingCostUsd:dollars(operatingMicros),
  paymentFeeUsd:dollars(paymentFeeMicros),customerAmountUsd:dollars(customerMicros),
  grossProfitUsd:dollars(grossProfitMicros),grossMargin,customerCredits,creditsPerUsd,
  targetGrossMargin,minimumMarkup,pricingBasis:"verified-provider-cost-plus-commercial-policy",
  billable:true
 });
}
