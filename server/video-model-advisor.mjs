import { preflightVideoProduction } from "./video-shot-preflight.mjs";

const cleanText=(value,max)=>typeof value==="string"&&value.trim().length>0&&value.trim().length<=max;
const money=value=>typeof value==="number"&&Number.isFinite(value)&&value>=0&&value<=1_000_000;
const round=value=>Math.round((value+Number.EPSILON)*1e6)/1e6;

/**
 * Compare configured video models for one intended shot.
 * Ranking uses verified technical fit and current source-attributed price only.
 * It never invents quality, latency or availability scores and never submits jobs.
 */
export function adviseVideoModels({
  request,providerCatalog,pricingCatalog,lumaUsdPerCredit,preferredProvider=null,
  maxBudget=null,budgetCurrency=null,now
}={}){
  if(!request||typeof request!=="object"||Array.isArray(request))
    throw Object.assign(new Error("A single video shot request is required."),{code:"VIDEO_MODEL_ADVISOR_INPUT_INVALID"});
  if(!cleanText(request.prompt,12000)||!Number.isInteger(request.durationSeconds)||request.durationSeconds<1||request.durationSeconds>180||
     !cleanText(request.aspectRatio,16)||!cleanText(request.resolution||"provider_default",16)||
     !["provider_default","generated","none","reference"].includes(request.audioMode||"none")||
     !Number.isInteger(request.referenceImageCount??0)||(request.referenceImageCount??0)<0||(request.referenceImageCount??0)>12||
     request.rightsConfirmed!==true)
    throw Object.assign(new Error("Provide a prompt, duration, aspect ratio, supported audio mode, reference count and explicit rights confirmation."),{code:"VIDEO_MODEL_ADVISOR_INPUT_INVALID"});
  if(maxBudget!==null&&(!money(maxBudget)||! /^[A-Z]{3}$/.test(String(budgetCurrency||""))))
    throw Object.assign(new Error("A budget must be a non-negative amount with an explicit three-letter currency."),{code:"VIDEO_MODEL_ADVISOR_BUDGET_INVALID"});

  const providers=Array.isArray(providerCatalog?.providers)?providerCatalog.providers:[];
  const videoProviders=providers.filter(item=>Array.isArray(item.capabilities)&&item.capabilities.includes("video.generate"));
  const unavailableProviders=videoProviders.filter(item=>item.status!=="ready").map(item=>({
    provider:item.provider,id:item.id,status:item.status,reason:String(item.reason||"Provider is not ready.").slice(0,300)
  }));
  const candidates=[];
  for(const provider of videoProviders){
    if(provider.status!=="ready")continue;
    const models=Array.isArray(provider.availableModels)&&provider.availableModels.length
      ?provider.availableModels.filter(model=>model?.available===true&&model?.executionVerified===true)
      :[{id:provider.model,available:true,executionVerified:true}].filter(model=>typeof model.id==="string"&&model.id);
    for(const model of models){
      if(candidates.length>=24)break;
      const shot={
        id:"advisor-shot",provider:provider.provider,model:model.id,
        prompt:request.prompt,durationSeconds:request.durationSeconds,
        aspectRatio:request.aspectRatio,resolution:request.resolution||"provider_default",
        audioMode:request.audioMode||"none",referenceImageCount:request.referenceImageCount??0,
        rightsConfirmed:true,operation:request.operation||"generate",
        ...(request.sourceVideoAssetId?{sourceVideoAssetId:request.sourceVideoAssetId}:{}),
        ...(request.sourceGenerationId?{sourceGenerationId:request.sourceGenerationId}:{}),
        ...(request.hdr===true?{hdr:true}:{}),...(request.exrExport===true?{exrExport:true}:{})
      };
      const report=preflightVideoProduction({
        shots:[shot],providerCatalog:{providers:[provider]},pricingCatalog,
        lumaUsdPerCredit,now
      });
      const priced=report.pricing?.status==="verified_estimate"&&report.pricing.quote?.available===true
        ?report.pricing.quote:null;
      let status=report.status;
      if(priced&&maxBudget!==null){
        if(priced.currency!==budgetCurrency)status="budget_currency_mismatch";
        else if(priced.amount>maxBudget)status="over_budget";
      }
      candidates.push({
        provider:provider.provider,providerId:provider.id,model:model.id,
        label:String(model.label||model.name||model.id).slice(0,120),
        status,technicallyReady:report.shots?.[0]?.readyForApproval===true,
        estimatedCost:priced?{amount:priced.amount,currency:priced.currency}:null,
        priceEvidence:priced?.shots?.[0]?.pricing||null,
        checks:report.shots?.[0]?.checks||[],
        reason:report.reason||"No compatible execution path.",
        preferenceMatch:preferredProvider===provider.provider
      });
    }
  }
  const currencies=[...new Set(candidates.filter(item=>item.status==="ready_for_approval").map(item=>item.estimatedCost?.currency).filter(Boolean))].sort();
  const rankedByCurrency={};
  for(const currency of currencies){
    const eligible=candidates.filter(item=>item.status==="ready_for_approval"&&item.estimatedCost?.currency===currency);
    eligible.sort((a,b)=>a.estimatedCost.amount-b.estimatedCost.amount||
      Number(b.preferenceMatch)-Number(a.preferenceMatch)||a.provider.localeCompare(b.provider)||a.model.localeCompare(b.model));
    rankedByCurrency[currency]=eligible.map((item,index)=>({...item,rank:index+1,recommendation:index===0?"lowest_verified_cost":"alternative"}));
  }
  const recommendations=Object.fromEntries(Object.entries(rankedByCurrency).map(([currency,items])=>[currency,items[0]||null]));
  return Object.freeze({
    status:Object.values(recommendations).some(Boolean)?"recommendations_available":"no_verified_option",
    strategy:"verified_compatibility_then_lowest_source_attributed_cost",
    recommendations:Object.freeze(recommendations),
    rankedByCurrency:Object.freeze(rankedByCurrency),
    candidates:Object.freeze(candidates),
    unavailableProviders:Object.freeze(unavailableProviders),
    constraints:Object.freeze({
      preferredProvider:preferredProvider||null,
      maxBudget:maxBudget===null?null:{amount:round(maxBudget),currency:budgetCurrency},
      comparedAcrossCurrencies:false
    }),
    requestsSubmitted:false,
    providerCallsMade:0,
    disclaimer:"Recommendations compare only configured, execution-verified adapters and current source-attributed estimates. They do not predict visual quality or latency. Different currencies are ranked separately. No media was generated."
  });
}
