const fail=(message,code="CREATIVE_MODEL_SELECTION_INVALID")=>Object.assign(new Error(message),{code});
const bounded=(v,min,max)=>typeof v==="number"&&Number.isFinite(v)&&v>=min&&v<=max;
const clamp=(v,min,max)=>Math.max(min,Math.min(max,v));
/**
 * Evidence-gated model recommendation. This function never submits jobs,
 * never performs paid fallback and never treats catalog metadata as proof of
 * execution readiness.
 */
export function recommendCreativeModels({request,providers=[],benchmarks=[],policy={},now=new Date()}={}){
 if(!request||typeof request!=="object"||Array.isArray(request)||!Array.isArray(providers)||!Array.isArray(benchmarks))throw fail("A request and provider evidence collections are required.");
 const current=now instanceof Date?now.getTime():Date.parse(now);if(!Number.isFinite(current))throw fail("Model selection clock is invalid.");
 const required=Array.isArray(request.capabilities)?request.capabilities:[];
 const candidates=[];
 for(const provider of providers){
  if(!provider||provider.availability!=="ready"||provider.enabled!==true)continue;
  for(const model of Array.isArray(provider.models)?provider.models:[]){
   if(!model||model.executionVerified!==true||model.availability!=="ready")continue;
   const caps=model.capabilities||{};
   if(required.some(key=>caps[key]!==true))continue;
   if(policy.allowedProviders?.length&&!policy.allowedProviders.includes(provider.id))continue;
   if(policy.blockedProviders?.includes(provider.id)||policy.blockedModels?.includes(model.id))continue;
   if(request.region&&Array.isArray(model.regions)&&!model.regions.includes(request.region))continue;
   if(request.rightsRequired&&!model.rightsPolicy?.includes(request.rightsRequired))continue;
   if(request.voiceRequired&&model.voiceConsentRequired!==true)continue;
   const benchmark=benchmarks.find(b=>b.provider===provider.id&&b.model===model.id&&b.operation===request.operation&&Date.parse(b.observedAt)<=current&&Date.parse(b.expiresAt)>current);
   const cost=model.verifiedQuote;
   if(!cost||cost.available!==true||!bounded(cost.amount,0,1e9)||!cost.currency||cost.expiresAt&&Date.parse(cost.expiresAt)<=current)continue;
   const quality=benchmark&&bounded(benchmark.qualityScore,0,100)?benchmark.qualityScore:null;
   const reliability=benchmark&&bounded(benchmark.successRate,0,1)?benchmark.successRate*100:null;
   const latency=benchmark&&bounded(benchmark.p95LatencyMs,1,3600000)?benchmark.p95LatencyMs:null;
   if(quality===null||reliability===null||latency===null)continue;
   const costCeiling=bounded(request.maxProviderCost,0,1e9)?request.maxProviderCost:1e9;
   if(cost.amount>costCeiling)continue;
   const costScore=100*(1-clamp(cost.amount/Math.max(costCeiling,0.000001),0,1));
   const latencyScore=100*(1-clamp(latency/Math.max(policy.latencyTargetMs||60000,1),0,1));
   const score=Math.round((quality*.4+reliability*.25+costScore*.2+latencyScore*.15)*100)/100;
   candidates.push({provider:provider.id,model:model.id,score,qualityScore:quality,reliabilityScore:reliability,p95LatencyMs:latency,estimatedProviderCost:cost.amount,currency:cost.currency,benchmarkId:benchmark.id||null,pricingVersion:cost.pricingVersion||null,explanation:"Eligible under current capability, policy, pricing and benchmark evidence."});
  }
 }
 candidates.sort((a,b)=>b.score-a.score||a.estimatedProviderCost-b.estimatedProviderCost||a.provider.localeCompare(b.provider)||a.model.localeCompare(b.model));
 return Object.freeze({status:candidates.length?"recommendation_available":"no_evidence_qualified_model",recommendations:Object.freeze(candidates.slice(0,5).map(Object.freeze)),requiresHumanApproval:true,autoFallback:false,executionStarted:false,reason:candidates.length?null:"No model passed all capability, rights, readiness, pricing and benchmark gates."});
}
