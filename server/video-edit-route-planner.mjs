import { listVideoProviders } from "./video-provider-registry.mjs";
import { estimateVideoGenerationCost } from "./video-generation-cost-estimator.mjs";

const fail=(message,code="VIDEO_EDIT_ROUTE_INPUT_INVALID")=>Object.assign(new Error(message),{code});
const finite=(value,min,max)=>typeof value==="number"&&Number.isFinite(value)&&value>=min&&value<=max;
const round=value=>Math.round((value+Number.EPSILON)*1e6)/1e6;

/**
 * Plans only. This selector never contacts providers, reserves credits or grants
 * execution approval. It ranks exact, registry-backed edit adapters only when
 * their local pricing estimator can produce a supported, non-settlement quote.
 */
export function planVideoEditRoutes({
 sourceDurationSeconds,resolution="720p",operation="localized-edit",
 referenceImageCount=0,referenceVideoSeconds=0,includeAudio=false,
 maxEstimatedUsd=100,providers=listVideoProviders(),pricingDate
}={}){
 if(!finite(sourceDurationSeconds,0.1,30))throw fail("Source duration must be between 0.1 and 30 seconds.");
 if(typeof resolution!=="string"||!resolution.trim())throw fail("A target resolution is required.");
 if(!["localized-edit","replace-shot","structural-replan"].includes(operation))throw fail("Unsupported edit operation.");
 if(!Number.isSafeInteger(referenceImageCount)||referenceImageCount<0||referenceImageCount>30)throw fail("Reference image count must be an integer from 0 to 30.");
 if(!finite(referenceVideoSeconds,0,30)||referenceVideoSeconds>sourceDurationSeconds)throw fail("Reference video duration must be between zero and the source duration.");
 if(typeof includeAudio!=="boolean"||!finite(maxEstimatedUsd,0.01,100000))throw fail("Audio and budget settings are invalid.");
 const routes=[],excluded=[];
 for(const provider of Array.isArray(providers)?providers:[]){
  if(!provider||!Array.isArray(provider.models))continue;
  for(const model of provider.models){
   const caps=model?.capabilities||{},adapter=String(model?.executionAdapter||"");
   if(caps.videoEdit!==true||caps.videoToVideo!==true)continue;
   if(!adapter||adapter==="not_implemented"){
    excluded.push({provider:provider.id,model:model.id,reason:"No implemented video-edit execution adapter is registered."});
    continue;
   }
   const min=caps.minDurationSeconds??0,max=Math.min(caps.maxDurationSeconds??30,model.constraints?.inputVideoMaxSeconds??30);
   if(sourceDurationSeconds<min||sourceDurationSeconds>max){
    excluded.push({provider:provider.id,model:model.id,reason:"Source duration is outside the registered model limits."});
    continue;
   }
   const supported=Array.isArray(caps.resolutions)?caps.resolutions:[];
   if(!supported.includes(resolution)&&!supported.includes("provider_default")){
    excluded.push({provider:provider.id,model:model.id,reason:"Requested resolution is not supported by the registered model contract."});
    continue;
   }
   let estimate;
   try{
    if(provider.id==="runway"){
     const pricingResolution=resolution==="4k"?"4k":resolution;
     estimate=estimateVideoGenerationCost({
      provider:"runway",model:model.id,operation:"video",durationSeconds:sourceDurationSeconds,
      inputVideoSeconds:sourceDurationSeconds,resolution:pricingResolution,inputType:"video",
      audio:includeAudio,referenceImageCount,referenceVideoSeconds,
      pricingDate:pricingDate||new Date().toISOString().slice(0,10)
     });
    }else if(provider.id==="luma"&&model.id==="ray-3.2"){
     estimate=estimateVideoGenerationCost({
      provider:"luma",model:model.id,operation:"video_edit",durationSeconds:sourceDurationSeconds,
      resolution,pricingDate
     });
    }else{
     excluded.push({provider:provider.id,model:model.id,reason:"No exact local pricing contract is available for this provider/model edit operation."});
     continue;
    }
   }catch(error){
    excluded.push({provider:provider.id,model:model.id,reason:error?.message||"The exact pricing contract does not support this request."});
    continue;
   }
   if(estimate.billable!==false||estimate.settlementEligible!==false||!finite(estimate.amount,0,100000)){
    excluded.push({provider:provider.id,model:model.id,reason:"Pricing evidence is not a non-billable estimate."});
    continue;
   }
   const providerReady=provider.availability==="enabled"&&model.availability==="enabled";
   routes.push(Object.freeze({
    provider:provider.id,providerName:provider.name,model:model.id,modelName:model.name,
    adapter,operation,sourceDurationSeconds,resolution,
    estimatedProviderCostUsd:round(estimate.amount),currency:estimate.currency,
    pricingSource:estimate.pricingSource||estimate.usageSource||null,
    pricingDate:estimate.pricingDate||pricingDate||null,
    pricingBasis:estimate.basis||estimate.formula||null,
    providerAvailability:provider.availability,modelAvailability:model.availability,
    providerReady,executionAllowed:false,
    executionBlockers:Object.freeze([
     ...(!providerReady?["Provider/model are not enabled in the release registry."]:[]),
     "A fresh server-side quote, request-bound approval, spend reservation and durable worker preflight are still required."
    ]),
    billable:false,settlementEligible:false
   }));
  }
 }
 routes.sort((a,b)=>a.estimatedProviderCostUsd-b.estimatedProviderCostUsd||a.provider.localeCompare(b.provider)||a.model.localeCompare(b.model));
 const withinBudget=routes.filter(route=>route.estimatedProviderCostUsd<=maxEstimatedUsd);
 const selected=withinBudget[0]||null;
 return Object.freeze({
  version:1,planningOnly:true,generatedAt:new Date().toISOString(),
  request:Object.freeze({sourceDurationSeconds,resolution,operation,referenceImageCount,referenceVideoSeconds,includeAudio,maxEstimatedUsd}),
  selectedRoute:selected,
  routes:Object.freeze(routes),
  excluded:Object.freeze(excluded),
  summary:Object.freeze({
   pricedRoutes:routes.length,withinBudget:withinBudget.length,excludedCandidates:excluded.length,
   lowestEstimatedProviderCostUsd:routes[0]?.estimatedProviderCostUsd??null,
   executionAllowed:false,providerRequestsSubmitted:false,creditsReserved:false
  }),
  disclaimer:"Planning estimate only. No provider request was submitted and no credits were reserved. Provider availability, live quote, user approval, budget reservation, worker readiness and private output ingestion must all be revalidated before execution."
 });
}
