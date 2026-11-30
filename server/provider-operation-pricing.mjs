const ISO=/^[A-Z]{3}$/;
const fail=(message,code="PROVIDER_PRICE_INVALID")=>Object.assign(new Error(message),{code});
const round=value=>Math.round((value+Number.EPSILON)*1e6)/1e6;
const finite=(v,min=0,max=1e9)=>typeof v==="number"&&Number.isFinite(v)&&v>=min&&v<=max;
const UNITS=new Set(["seconds","generated_seconds","characters","source_audio_seconds","images","requests","megapixels","tokens"]);
function normalize(record){
 if(!record||typeof record!=="object"||Array.isArray(record))return null;
 if(!/^[a-z0-9][a-z0-9._-]{0,63}$/i.test(String(record.provider||""))||
    typeof record.model!=="string"||!record.model.trim()||
    typeof record.operation!=="string"||!record.operation.trim()||
    !ISO.test(String(record.currency||""))||
    typeof record.sourceUrl!=="string"||!record.sourceUrl.startsWith("https://")||
    typeof record.version!=="string"||!record.version.trim()||
    !Number.isFinite(Date.parse(record.observedAt))||!Number.isFinite(Date.parse(record.expiresAt))||
    Date.parse(record.expiresAt)<=Date.parse(record.observedAt)||
    !UNITS.has(record.unit)||!finite(record.amountPerUnit))return null;
 let u;try{u=new URL(record.sourceUrl);}catch{return null;}
 if(u.protocol!=="https:"||u.username||u.password)return null;
 return Object.freeze({provider:record.provider,model:record.model.trim(),operation:record.operation.trim(),
  currency:record.currency,sourceUrl:u.toString(),version:record.version,observedAt:record.observedAt,
  expiresAt:record.expiresAt,unit:record.unit,amountPerUnit:record.amountPerUnit,
  minimumAmount:finite(record.minimumAmount)?record.minimumAmount:0,
  marginFloor:finite(record.marginFloor,0,0.95)?record.marginFloor:0});
}
/** Exact-match, expiry-aware quote estimator. A quote is never a settlement receipt. */
export function quoteProviderOperation({provider,model,operation,quantity,unit,pricingRecords,now=new Date(),marginMarkup=0,allowExpiredRateCard=false}={}){
 const no=(reason)=>Object.freeze({available:false,reason});
 if(!provider||!model||!operation||!finite(quantity,0.000001,1e9)||!unit)return no("Provider, exact model, operation, positive quantity and unit are required.");
 const records=Array.isArray(pricingRecords)?pricingRecords.map(normalize).filter(Boolean):[];
 const card=records.find(r=>r.provider===provider&&r.model===model&&r.operation===operation);
 if(!card)return no("No verified rate card exists for this exact provider/model/operation.");
 const nowMs=now instanceof Date?now.getTime():Date.parse(now);
 if(!Number.isFinite(nowMs)||Date.parse(card.observedAt)>nowMs||(!allowExpiredRateCard&&Date.parse(card.expiresAt)<=nowMs))return no("Rate card is expired or not yet valid.");
 if(card.unit!==unit)return no("Usage unit does not match the verified rate card.");
 if(!finite(marginMarkup,0,10)||marginMarkup<card.marginFloor)return no("Requested margin is below the configured minimum.");
 const providerCost=round(Math.max(card.minimumAmount,quantity*card.amountPerUnit));
 const customerAmount=round(providerCost*(1+marginMarkup));
 return Object.freeze({available:true,estimated:true,provider,model,operation,unit,quantity,currency:card.currency,
  providerCost,customerAmount,marginMarkup,rateCard:Object.freeze({version:card.version,sourceUrl:card.sourceUrl,observedAt:card.observedAt,expiresAt:card.expiresAt}),
  quoteHash:null,settlementAllowed:false,disclaimer:"Estimate only. Actual charges must be reconciled from provider usage or invoice evidence."});
}
export function assertQuoteBinding({quote,requestHash,approvedRequestHash,approvedQuoteId,reservationId,now=new Date()}={}){
 if(!quote?.available||quote.estimated!==true||quote.settlementAllowed!==false)throw fail("A valid estimated quote is required.","PROVIDER_QUOTE_REQUIRED");
 if(!requestHash||requestHash!==approvedRequestHash||!approvedQuoteId||!reservationId)throw fail("Approval, request hash and both reservations must match before provider execution.","PROVIDER_APPROVAL_REQUIRED");
 if(Date.parse(quote.rateCard.expiresAt)<=((now instanceof Date)?now.getTime():Date.parse(now)))throw fail("The approved quote rate card has expired.","PROVIDER_QUOTE_EXPIRED");
 return true;
}
