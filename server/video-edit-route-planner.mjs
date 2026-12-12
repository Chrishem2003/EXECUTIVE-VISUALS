import { listRoutableModelBenchmarkScorecards } from "./model-benchmark-registry.mjs";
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
 maxEstimatedUsd=100,allowedRoutes=null,deniedRoutes=[],optimizeFor="cost",
 benchmarkScorecards=[],benchmarkId=null,benchmarkVersion=null,
 benchmarkTaskCategory=null,benchmarkTaskType=null,
 providers=listVideoProviders(),pricingDate
}={}){
 if(!finite(sourceDurationSeconds,0.1,30))throw fail("Source duration must be between 0.1 and 30 seconds.");
 if(typeof resolution!=="string"||!resolution.trim())throw fail("A target resolution is required.");
 if(!["localized-edit","replace-shot","structural-replan"].includes(operation))throw fail("Unsupported edit operation.");
 if(!Number.isSafeInteger(referenceImageCount)||referenceImageCount<0||referenceImageCount>30)throw fail("Reference image count must be an integer from 0 to 30.");
 if(!finite(referenceVideoSeconds,0,30))throw fail("Reference video duration must be between zero and the source duration.");
 if(typeof includeAudio!=="boolean"||!finite(maxEstimatedUsd,0.01,100000))throw fail("Audio and budget settings are invalid.");
 if(!["cost","quality","latency"].includes(optimizeFor))throw fail("Optimization objective must be cost, quality or latency.");
 if(!Array.isArray(benchmarkScorecards)||benchmarkScorecards.length>500)throw fail("Benchmark scorecards must be an array of at most 500 records.");
 let scorecardByRoute=new Map();
 if(optimizeFor!=="cost"){
  for(const [name,value] of Object.entries({benchmarkId,benchmarkVersion,benchmarkTaskCategory,benchmarkTaskType})){
   if(typeof value!=="string"||!value.trim()||value.length>160)throw fail(name+" is required for benchmark-driven routing.","VIDEO_EDIT_ROUTE_BENCHMARK_SCOPE_REQUIRED");
  }
  for(const scorecard of benchmarkScorecards){
   if(!scorecard||typeof scorecard!=="object"||Array.isArray(scorecard))throw fail("Benchmark scorecard entries must be objects.");
   const subject=scorecard.subject||{},benchmark=scorecard.benchmark||{},readiness=scorecard.routingReadiness||{};
   if(benchmark.id!==benchmarkId||benchmark.version!==benchmarkVersion||
      benchmark.taskCategory!==benchmarkTaskCategory||benchmark.taskType!==benchmarkTaskType)continue;
   const key=String(subject.provider||"")+"/"+String(subject.model||"");
   if(!/^[-a-z0-9_.]+\/[-a-z0-9_.]+$/i.test(key)||scorecard.schemaVersion!==1||scorecardByRoute.has(key))
    throw fail("Matching benchmark scorecards must use schema v1 and have unique provider/model identities.","VIDEO_EDIT_ROUTE_BENCHMARK_INVALID");
   const sample=scorecard.sample||{},quality=scorecard.quality||{},latency=scorecard.latency||{},economics=scorecard.economics||{};
   if(readiness.eligible!==true||!Number.isSafeInteger(sample.attemptCount)||sample.attemptCount<20||
      !finite(sample.usableRate,0,1)||
      !finite(quality.meanComposite,1,5)||quality.reviewMethod!=="versioned-human-review"||
      !finite(latency.p95,1,86400000)||
      !finite(economics.costPerUsableOutputUsd,0,1000000)||
      economics.costEvidenceComplete!==true||quality.reviewMethod!=="versioned-human-review")
    throw fail("Matching benchmark scorecards need at least 20 attempts, complete verified costs and human-reviewed quality evidence.","VIDEO_EDIT_ROUTE_BENCHMARK_NOT_READY");
   if(optimizeFor==="quality"&&readiness.qualityObjectiveReady!==true)
    throw fail("A matching scorecard is not eligible for quality optimization.","VIDEO_EDIT_ROUTE_BENCHMARK_NOT_READY");
   if(optimizeFor==="latency"&&readiness.latencyObjectiveReady!==true)
    throw fail("A matching scorecard is not eligible for latency optimization.","VIDEO_EDIT_ROUTE_BENCHMARK_NOT_READY");
   scorecardByRoute.set(key,Object.freeze({
    benchmarkId,benchmarkVersion,taskCategory:benchmarkTaskCategory,taskType:benchmarkTaskType,
    attemptCount:sample.attemptCount,usableRate:sample.usableRate,
    meanQuality:quality.meanComposite,p95LatencyMs:latency.p95,
    verifiedCostPerUsableOutputUsd:economics.costPerUsableOutputUsd
   }));
  }
 }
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
   const providerReady=provider.availability==="enabled"&&model.availability==="enabled";
   const benchmark=scorecardByRoute.get(routeId)||null;
   if(optimizeFor!=="cost"&&!benchmark){
    excluded.push({provider:provider.id,model:model.id,reason:"No eligible human-reviewed benchmark exists for the exact requested benchmark version and task scope.",reasonCode:"benchmark_missing"});
    continue;
   }
   routes.push(Object.freeze({
    provider:provider.id,providerName:provider.name,model:model.id,modelName:model.name,
    adapter,operation,sourceDurationSeconds,resolution,
    benchmarkEvidence:benchmark,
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
 if(optimizeFor==="quality"){
  routes.sort((a,b)=>b.benchmarkEvidence.meanQuality-a.benchmarkEvidence.meanQuality||
   a.benchmarkEvidence.verifiedCostPerUsableOutputUsd-b.benchmarkEvidence.verifiedCostPerUsableOutputUsd||
   a.estimatedProviderCostUsd-b.estimatedProviderCostUsd||a.provider.localeCompare(b.provider)||a.model.localeCompare(b.model));
 }else if(optimizeFor==="latency"){
  routes.sort((a,b)=>a.benchmarkEvidence.p95LatencyMs-b.benchmarkEvidence.p95LatencyMs||
   b.benchmarkEvidence.meanQuality-a.benchmarkEvidence.meanQuality||
   a.benchmarkEvidence.verifiedCostPerUsableOutputUsd-b.benchmarkEvidence.verifiedCostPerUsableOutputUsd||
   a.estimatedProviderCostUsd-b.estimatedProviderCostUsd||a.provider.localeCompare(b.provider)||a.model.localeCompare(b.model));
 }else{
  routes.sort((a,b)=>a.estimatedProviderCostUsd-b.estimatedProviderCostUsd||a.provider.localeCompare(b.provider)||a.model.localeCompare(b.model));
 }
 const withinBudget=routes.filter(route=>route.estimatedProviderCostUsd<=maxEstimatedUsd);
 const selected=withinBudget[0]||null;
 const routeDecision=Object.freeze({
  status:selected?(selected.providerReady?"candidate-selected":"candidate-selected-provider-disabled"):"no-eligible-route",
  reasonCode:selected?(selected.providerReady?
   (optimizeFor==="quality"?"highest_benchmarked_quality":optimizeFor==="latency"?"lowest_benchmarked_p95_latency":"lowest_cost_within_policy"):
   (optimizeFor==="quality"?"highest_quality_candidate_provider_disabled":optimizeFor==="latency"?"lowest_latency_candidate_provider_disabled":"lowest_cost_but_provider_disabled")):
   routes.length?"price_cap_exceeded":optimizeFor!=="cost"?"no_benchmark_eligible_route":allow&&excluded.length?"no_allowlisted_eligible_route":
   deny.length&&excluded.length?"all_candidates_filtered_by_policy":"no_priced_implemented_route",
  explanation:selected?
   (optimizeFor==="quality"?"Selected the highest human-reviewed quality score among eligible, benchmark-matched routes, using verified cost per usable output as a tie-breaker. This is a recommendation only.":
    optimizeFor==="latency"?"Selected the lowest measured P95 latency among eligible, benchmark-matched routes, using human-reviewed quality and verified cost per usable output as tie-breakers. This is a recommendation only.":
    "Selected the lowest locally priced, registry-backed edit route that satisfies the request, allow/deny policy and hard cost ceiling. This is a recommendation only."):
   routes.length?
    "No priced route satisfies the hard cost ceiling; the planner will not silently exceed the customer's maximum.":
    "No route survived adapter, capability, pricing and routing-policy checks.",
  selectedRouteId:selected?selected.provider+"/"+selected.model:null,
  optimizeFor,benchmarkScope:optimizeFor==="cost"?null:Object.freeze({benchmarkId,benchmarkVersion,taskCategory:benchmarkTaskCategory,taskType:benchmarkTaskType}),maxEstimatedUsd,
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
  request:Object.freeze({sourceDurationSeconds,resolution,operation,referenceImageCount,referenceVideoSeconds,includeAudio,maxEstimatedUsd,optimizeFor,benchmarkId:optimizeFor==="cost"?null:benchmarkId,benchmarkVersion:optimizeFor==="cost"?null:benchmarkVersion,benchmarkTaskCategory:optimizeFor==="cost"?null:benchmarkTaskCategory,benchmarkTaskType:optimizeFor==="cost"?null:benchmarkTaskType,allowedRoutes:allow?Object.freeze(allow):null,deniedRoutes:Object.freeze(deny)}),
  routeDecision,
  selectedRoute:selected,
  routes:Object.freeze(routes),
  excluded:Object.freeze(excluded),
  summary:Object.freeze({
   pricedRoutes:routes.length,withinBudget:withinBudget.length,excludedCandidates:excluded.length,
   lowestEstimatedProviderCostUsd:routes[0]?.estimatedProviderCostUsd??null,
   decisionReasonCode:routeDecision.reasonCode,
   executionAllowed:false,providerRequestsSubmitted:false,creditsReserved:false
  }),
  disclaimer:"Planning estimate only. No provider request was submitted and no credits were reserved. Provider availability, live quote, user approval, budget reservation, worker readiness and private output ingestion must all be revalidated before execution."
 });
}


/**
 * Loads only approved, fresh, published benchmark evidence from the persistent
 * owner-scoped registry before planning a quality/latency route. Still planning
 * only: this function never submits provider work or reserves customer credits.
 */
export function planVideoEditRoutesFromBenchmarkRegistry({
 db,ownerId,benchmarkId,benchmarkVersion,benchmarkTaskCategory,benchmarkTaskType,
 now=()=>new Date(),...request
}={}){
 if(!db||typeof db.prepare!=="function")throw fail("A database connection is required for registry-backed routing.");
 if(typeof ownerId!=="string"||!ownerId.trim())throw fail("An owner scope is required for registry-backed routing.");
 const benchmarkScorecards=listRoutableModelBenchmarkScorecards(db,{
  ownerId,benchmarkId,version:benchmarkVersion,taskCategory:benchmarkTaskCategory,
  taskType:benchmarkTaskType,now
 });
 return planVideoEditRoutes({
  ...request,benchmarkScorecards,benchmarkId,benchmarkVersion,
  benchmarkTaskCategory,benchmarkTaskType,
  optimizeFor:request.optimizeFor||"quality"
 });
}
