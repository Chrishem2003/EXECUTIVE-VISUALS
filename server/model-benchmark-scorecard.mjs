const fail=(message,code="MODEL_BENCHMARK_INPUT_INVALID")=>Object.assign(new Error(message),{code});
const finite=(value,min,max)=>typeof value==="number"&&Number.isFinite(value)&&value>=min&&value<=max;
const round=(value,digits=4)=>Number(value.toFixed(digits));
const quantile=(values,q)=>{
 const sorted=[...values].sort((a,b)=>a-b);
 if(!sorted.length)return null;
 return sorted[Math.max(0,Math.ceil(q*sorted.length)-1)];
};
const wilson=(successes,total)=>{
 if(!total)return null;
 const z=1.959963984540054,p=successes/total,z2=z*z,den=1+z2/total;
 const center=(p+z2/(2*total))/den;
 const margin=z*Math.sqrt((p*(1-p)+z2/(4*total))/total)/den;
 return Object.freeze({lower:round(Math.max(0,center-margin),4),upper:round(Math.min(1,center+margin),4),confidence:0.95,method:"wilson-score"});
};
const DIMENSIONS=["promptAdherence","visualQuality","motionQuality","temporalConsistency","controllability"];
const clean=(value,max=120)=>typeof value==="string"?value.trim().slice(0,max):"";

/**
 * Aggregates evidence-backed model benchmark attempts. This module does not
 * generate media, infer visual quality, or treat model self-reports as reviews.
 * Every successful output needs a versioned human review; every attempt needs
 * independently traceable cost evidence and measured wall-clock latency.
 */
export function buildModelBenchmarkScorecard({
 benchmarkId,benchmarkVersion,taskCategory,taskType,provider,model,
 rubricVersion,attempts,minSampleSize=20
}={}){
 for(const [name,value] of Object.entries({benchmarkId,benchmarkVersion,taskCategory,taskType,provider,model,rubricVersion})){
  if(!clean(value,160))throw fail(name+" is required.");
 }
 if(!Array.isArray(attempts)||attempts.length===0||attempts.length>10000)throw fail("Attempts must contain between one and 10,000 records.");
 if(!Number.isSafeInteger(minSampleSize)||minSampleSize<5||minSampleSize>10000)throw fail("Minimum sample size must be an integer from 5 to 10,000.");
 const ids=new Set(),latencies=[],quality=Object.fromEntries(DIMENSIONS.map(key=>[key,[]]));
 let usable=0,failed=0,totalCost=0,costEvidenceCount=0,reviewedCount=0;
 const normalized=attempts.map((attempt,index)=>{
  if(!attempt||typeof attempt!=="object"||Array.isArray(attempt))throw fail("Attempt "+index+" must be an object.");
  const id=clean(attempt.id,160),caseId=clean(attempt.caseId,160);
  if(!id||ids.has(id)||!caseId)throw fail("Attempt IDs must be unique and every attempt needs a benchmark case ID.");
  ids.add(id);
  if(attempt.provider!==provider||attempt.model!==model)throw fail("Every attempt must belong to the scorecard's exact provider/model.");
  if(!["succeeded","failed","timed_out","cancelled"].includes(attempt.status))throw fail("Attempt status is invalid.");
  if(!finite(attempt.latencyMs,1,86400000))throw fail("Every attempt needs measured wall-clock latency in milliseconds.");
  latencies.push(attempt.latencyMs);
  const cost=attempt.costEvidence;
  let costEvidence=null;
  if(cost&&typeof cost==="object"&&!Array.isArray(cost)&&
    finite(cost.amountUsd,0,1000000)&&
    ["provider-settlement","provider-usage-record"].includes(cost.source)&&clean(cost.referenceId,200)){
   costEvidence=Object.freeze({amountUsd:round(cost.amountUsd,6),currency:"USD",source:cost.source,referenceId:clean(cost.referenceId,200)});
   totalCost+=cost.amountUsd;costEvidenceCount++;
  }
  const success=attempt.status==="succeeded";
  let review=null;
  if(success){
   const input=attempt.humanReview;
   if(!input||typeof input!=="object"||Array.isArray(input)||
      input.approvedUsable!==true&&input.approvedUsable!==false||
      !clean(input.reviewedBy,160)||!clean(input.reviewedAt,80)||
      !clean(input.rubricVersion,80)||input.rubricVersion!==rubricVersion||
      !input.ratings||typeof input.ratings!=="object"||Array.isArray(input.ratings))
    throw fail("Every successful output needs a complete human review using the declared rubric version.","MODEL_BENCHMARK_REVIEW_REQUIRED");
   const ratings={};
   for(const dimension of DIMENSIONS){
    const rating=input.ratings[dimension];
    if(!finite(rating,1,5))throw fail("Human review rating "+dimension+" must be between 1 and 5.");
    ratings[dimension]=rating;quality[dimension].push(rating);
   }
   review=Object.freeze({approvedUsable:input.approvedUsable,reviewedBy:clean(input.reviewedBy,160),reviewedAt:clean(input.reviewedAt,80),rubricVersion,ratings:Object.freeze(ratings)});
   reviewedCount++;
   if(input.approvedUsable)usable++;
  }else failed++;
  return Object.freeze({id,caseId,provider,model,status:attempt.status,latencyMs:attempt.latencyMs,costEvidence,humanReview:review});
 });
 const total=normalized.length,costComplete=costEvidenceCount===total,reviewComplete=reviewedCount===total-failed;
 const usableRate=round(usable/total,4);
 const meanQuality=Object.fromEntries(DIMENSIONS.map(key=>[key,quality[key].length?round(quality[key].reduce((a,b)=>a+b,0)/quality[key].length,3):null]));
 const meanComposite=Object.values(meanQuality).every(value=>value!==null)?
  round(Object.values(meanQuality).reduce((a,b)=>a+b,0)/DIMENSIONS.length,3):null;
 const eligible=total>=minSampleSize&&costComplete&&reviewComplete&&usable>0;
 const reasons=[];
 if(total<minSampleSize)reasons.push("insufficient_sample_size");
 if(!costComplete)reasons.push("incomplete_verified_cost_evidence");
 if(!reviewComplete)reasons.push("incomplete_human_review");
 if(usable===0)reasons.push("no_human_approved_usable_outputs");
 return Object.freeze({
  schemaVersion:1,benchmark:Object.freeze({id:clean(benchmarkId,160),version:clean(benchmarkVersion,80),taskCategory:clean(taskCategory,120),taskType:clean(taskType,120),rubricVersion:clean(rubricVersion,80)}),
  subject:Object.freeze({provider:clean(provider,120),model:clean(model,120)}),
  sample:Object.freeze({attemptCount:total,succeededCount:total-failed,failedCount:failed,reviewedCount,usableCount:usable,usableRate,usableRateConfidence95:wilson(usable,total)}),
  quality:Object.freeze({dimensions:Object.freeze(meanQuality),meanComposite,scale:"human-rated-1-to-5",reviewMethod:"versioned-human-review"}),
  economics:Object.freeze({costEvidenceCount,costEvidenceComplete:costComplete,totalVerifiedProviderCostUsd:costComplete?round(totalCost,6):null,costPerUsableOutputUsd:costComplete&&usable?round(totalCost/usable,6):null,costBasis:"provider-settlement-or-usage-record"}),
  latency:Object.freeze({unit:"ms",p50:quantile(latencies,0.5),p95:quantile(latencies,0.95),mean:round(latencies.reduce((a,b)=>a+b,0)/total,2)}),
  routingReadiness:Object.freeze({eligible,minimumSampleSize:minSampleSize,reasons:Object.freeze(reasons),qualityObjectiveReady:eligible&&meanComposite!==null,costObjectiveReady:eligible&&costComplete,latencyObjectiveReady:eligible}),
  attempts:Object.freeze(normalized)
 });
}
