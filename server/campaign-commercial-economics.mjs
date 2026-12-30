const invalid=(message)=>Object.assign(new TypeError(message),{code:"CAMPAIGN_COMMERCIAL_ECONOMICS_INVALID"});
function micros(value,label,{zero=false}={}){
 if(typeof value!=="number"||!Number.isFinite(value)||value<0||(!zero&&value===0)||value>1_000_000)throw invalid(label+" must be "+(zero?"a non-negative":"a positive")+" bounded USD amount.");
 const scaled=Math.round(value*1_000_000);
 if(!Number.isSafeInteger(scaled)||Math.abs(value-scaled/1_000_000)>1e-8)throw invalid(label+" must have no more than six decimal places.");
 return scaled;
}
/**
 * Verifies the retail quote's unit economics without confusing customer credits
 * with provider-cost reservations. This is a pure validation boundary: it never
 * reserves funds, grants credits, calls providers, or changes a ledger.
 */
export function validateCampaignCommercialEconomics(value={}){
 if(!value||typeof value!=="object"||Array.isArray(value))throw invalid("Commercial quote evidence must be an object.");
 const price=micros(value.customerPriceUsd,"Customer price");
 const provider=micros(value.estimatedProviderCostUsd,"Estimated provider cost",{zero:true});
 const fees=micros(value.paymentFeeUsd??0,"Payment fee",{zero:true});
 const support=micros(value.supportReserveUsd??0,"Support reserve",{zero:true});
 const otherVariable=micros(value.otherVariableCostUsd??0,"Other variable cost",{zero:true});
 const contribution=micros(value.estimatedContributionUsd,"Estimated contribution",{zero:true});
 const credits=value.customerCredits;
 const margin=value.contributionMarginBps;
 if(!Number.isSafeInteger(credits)||credits<1||credits>100_000_000)throw invalid("Customer credits must be a positive server-priced integer.");
 if(!Number.isInteger(margin)||margin<0||margin>10000)throw invalid("Contribution margin must be between 0 and 10,000 basis points.");
 if(typeof value.pricingPolicyVersion!=="string"||!value.pricingPolicyVersion.trim()||value.pricingPolicyVersion.length>80)throw invalid("A versioned server pricing policy is required.");
 if(provider+fees+support+otherVariable>price)throw invalid("Provider cost and all variable costs exceed the customer price.");
 const expected=price-provider-fees-support-otherVariable;
 if(contribution!==expected)throw invalid("Estimated contribution does not reconcile to customer price less provider cost, payment fees and support reserve.");
 const expectedMargin=Math.floor(expected*10_000/price);
 if(margin!==expectedMargin)throw invalid("Contribution margin basis points do not reconcile to the verified contribution.");
 return Object.freeze({
  customerPriceUsd:(price/1_000_000).toFixed(6),
  estimatedProviderCostUsd:(provider/1_000_000).toFixed(6),
  paymentFeeUsd:(fees/1_000_000).toFixed(6),
  supportReserveUsd:(support/1_000_000).toFixed(6),
  otherVariableCostUsd:(otherVariable/1_000_000).toFixed(6),
  estimatedContributionUsd:(expected/1_000_000).toFixed(6),
  contributionMarginBps:expectedMargin,
  customerCredits:credits,
  pricingPolicyVersion:value.pricingPolicyVersion.trim()
 });
}
