import { listVideoProviders } from "./video-provider-registry.mjs";
import { estimateVideoGenerationCost } from "./video-generation-cost-estimator.mjs";
import { summarizeVideoModelBenchmarks } from "./video-model-benchmark.mjs";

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
 maxEstimatedUsd=100,allowedRoutes=null,deniedRoutes=[],optimizeFor="cost",
 benchmarkRecords=[],providers=listVideoProviders(),pricingDate
}={}){
 if(!finite(sourceDurationSeconds,0.1,30))throw fail("Source duration must be between 0.1 and 30 seconds.");
 if(typeof resolution!=="string"||!resolution.trim())throw fail("A target resolution is required.");
 if(!["localized-edit","replace-shot","structural-replan"].includes(operation))throw fail("Unsupported edit operation.");
 if(!Number.isSafeInteger(referenceImageCount)||referenceImageCount<0||referenceImageCount>30)throw fail("Reference image count must be an integer from 0 to 30.");
 if(!finite(referenceVideoSeconds,0,30))throw fail("Reference video duration must be between zero and the source duration.");
 if(typeof includeAudio!=="boolean"||!finite(maxEstimatedUsd,0.01,100000))throw fail("Audio and budget settings are invalid.");
 if(!["cost","quality","latency"].includes(optimizeFor))throw fail("Optimization must be cost, quality or latency.","VIDEO_EDIT_ROUTE_OBJECTIVE_UNAVAILABLE");
 if(!Array.isArray(benchmarkRecords)||benchmarkRecords.length>5000)throw fail("Benchmark evidence must be an array containing at most 5,000 records.");
 const benchmarkReport=summarizeVideoModelBenchmarks(benchmarkRecords,{now:new Date()});
 let benchmarkRejectedCount=0;
 const normalizeRouteList=(value,field,optional=false)=>{
  if(optional&&value===null)return null;
  if(!Array.isArray(value)||value.length>100)throw fail(field+" must be an array of at most 100 provider/model identifiers.");
  const normalized=value.map(item=>typeof item==="string"?item.trim():"");
  if(normalized.some(item=>!/^[-a-z0-9_.]+\/[-a-z0-9_.]+$/i.test(item))||new Set(normalized).size!==normalized.length)
   throw fail(field+" contains an invalid or duplicate provider/model identifier.");
  return normalized;
 };
 const allow=normalizeRouteList(allowedRoutes,"allowedRoutes",true);
 const deny=normalizeRouteList(deniedRoutes,"deniedRoutes");
 const routes=[],excluded=[];
 for(const provider of Array.isArray(providers)?providers:[]){
  if(!provider||!Array.isArray(provider.models))continue;
  for(const model of provider.models){
   const caps=model?.capabilities||{},adapter=String(model?.executionAdapter||"");
   const routeId=String(provider.id||"")+"/"+String(model?.id||"");
   if(deny.includes(routeId)){
    excluded.push({provider:provider.id,model:model.id,reason:"Route is explicitly denied by the routing policy.",reasonCode:"route_denied"});
    continue;
   }
   if(allow&&!allow.includes(routeId)){
    excluded.push({provider:provider.id,model:model.id,reason:"Route is not included in the routing policy allowlist.",reasonCode:"not_allowlisted"});
    continue;
   }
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
   const benchmark=benchmarkReport.summaries.find(item=>
    item.provider===provider.id&&item.model===model.id&&item.modelVersion===model.constraints?.benchmarkVersion&&
    item.taskType==="video-edit"&&item.resolution===resolution&&item.durationSeconds===sourceDurationSeconds
   )||null;
   if(optimizeFor==="quality"&&benchmark?.qualityVerified!==true){
    benchmarkRejectedCount++;
    excluded.push({provider:provider.id,model:model.id,reason:"No fresh, sufficiently sampled, human-reviewed quality benchmark matches this exact task, resolution and duration.",reasonCode:"benchmark_evidence_unavailable"});
    continue;
   }
   if(optimizeFor==="latency"&&benchmark?.latencyVerified!==true){
    benchmarkRejectedCount++;
    excluded.push({provider:provider.id,model:model.id,reason:"No fresh, sufficiently sampled successful latency benchmark matches this exact task, resolution and duration.",reasonCode:"benchmark_evidence_unavailable"});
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
    providerReady,benchmarkEvidence:benchmark,executionAllowed:false,
    executionBlockers:Object.freeze([
     ...(!providerReady?["Provider/model are not enabled in the release registry."]:[]),
     "A fresh server-side quote, request-bound approval, spend reservation and durable worker preflight are still required."
    ]),
    billable:false,settlementEligible:false
   }));
  }
 }
 const tieByCost=(a,b)=>a.estimatedProviderCostUsd-b.estimatedProviderCostUsd||a.provider.localeCompare(b.provider)||a.model.localeCompare(b.model);
 if(optimizeFor==="quality")routes.sort((a,b)=>b.benchmarkEvidence.qualityScore-a.benchmarkEvidence.qualityScore||
  a.benchmarkEvidence.p95LatencyMs-b.benchmarkEvidence.p95LatencyMs||tieByCost(a,b));
 else if(optimizeFor==="latency")routes.sort((a,b)=>a.benchmarkEvidence.p95LatencyMs-b.benchmarkEvidence.p95LatencyMs||
  (b.benchmarkEvidence.qualityScore??-1)-(a.benchmarkEvidence.qualityScore??-1)||tieByCost(a,b));
 else routes.sort(tieByCost);
 const withinBudget=routes.filter(route=>route.estimatedProviderCostUsd<=maxEstimatedUsd);
 const selected=withinBudget[0]||null;
 const routeDecision=Object.freeze({
  status:selected?(selected.providerReady?"candidate-selected":"candidate-selected-provider-disabled"):"no-eligible-route",
  reasonCode:selected?(optimizeFor==="quality"?"highest_verified_quality_within_policy":optimizeFor==="latency"?"lowest_verified_p95_latency_within_policy":selected.providerReady?"lowest_cost_within_policy":"lowest_cost_but_provider_disabled"):
   routes.length?"price_cap_exceeded":benchmarkRejectedCount?"benchmark_evidence_unavailable":allow&&excluded.length?"no_allowlisted_eligible_route":
   deny.length&&excluded.length?"all_candidates_filtered_by_policy":"no_priced_implemented_route",
  explanation:selected?
   optimizeFor==="quality"?"Selected the highest-scoring exact-match, human-reviewed benchmark within the hard cost ceiling and routing policy.":
   optimizeFor==="latency"?"Selected the lowest measured P95 latency from fresh, exact-match benchmark evidence within the hard cost ceiling and routing policy.":
   "Selected the lowest locally priced, registry-backed edit route that satisfies the request, allow/deny policy and hard cost ceiling. This is a recommendation only.":
   routes.length?
    "No priced route satisfies the hard cost ceiling; the planner will not silently exceed the customer's maximum.":
    benchmarkRejectedCount?"No route has fresh, comparable benchmark evidence for the requested optimization objective. No fallback to cost-only selection is performed.":
    "No route survived adapter, capability, pricing and routing-policy checks.",
  selectedRouteId:selected?selected.provider+"/"+selected.model:null,
  optimizeFor,maxEstimatedUsd,
  eligibleRouteCount:withinBudget.length,
  pricedRouteCount:routes.length,
  excludedRouteCount:excluded.length,
  dryRun:true,
  providerRequestsSubmitted:false,
  creditsReserved:false,
  executionAllowed:false
 });
 return Object.freeze({
  version:1,planningOnly:true,generatedAt:new Date().toISOString(),
  request:Object.freeze({sourceDurationSeconds,resolution,operation,referenceImageCount,referenceVideoSeconds,includeAudio,maxEstimatedUsd,optimizeFor,allowedRoutes:allow?Object.freeze(allow):null,deniedRoutes:Object.freeze(deny)}),
  routeDecision,
  selectedRoute:selected,
  routes:Object.freeze(routes),
  excluded:Object.freeze(excluded),
  summary:Object.freeze({
   pricedRoutes:routes.length,withinBudget:withinBudget.length,excludedCandidates:excluded.length,
   lowestEstimatedProviderCostUsd:routes.length?Math.min(...routes.map(route=>route.estimatedProviderCostUsd)):null,
   decisionReasonCode:routeDecision.reasonCode,
   executionAllowed:false,providerRequestsSubmitted:false,creditsReserved:false
  }),
  benchmarkSummary:Object.freeze({suiteCount:benchmarkReport.summaries.length,invalidRecordCount:benchmarkReport.invalidRecords.length,rejectedForObjective:benchmarkRejectedCount}),
  disclaimer:"Planning estimate only. Quality and latency objectives require fresh, exact-match benchmark evidence. Benchmarks are not compared across suites, versions, tasks, resolutions or durations. No provider request was submitted and no credits were reserved. Provider availability, live quote, user approval, budget reservation, worker readiness and private output ingestion must all be revalidated before execution."
 });
}
