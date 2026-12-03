const fail=(message,code="VIDEO_MODEL_BENCHMARK_INVALID")=>Object.assign(new Error(message),{code});
const SHA256=/^[a-f0-9]{64}$/i;
const ID=/^[a-z0-9][a-z0-9_.-]{0,79}$/i;
const METRICS=["visualQuality","promptAdherence","temporalConsistency","identityConsistency","artifactControl"];
const MAX_AGE_MS=30*24*60*60*1000;
const finite=(value,min,max)=>typeof value==="number"&&Number.isFinite(value)&&value>=min&&value<=max;
const median=values=>{
 const sorted=[...values].sort((a,b)=>a-b),middle=Math.floor(sorted.length/2);
 return sorted.length%2?sorted[middle]:(sorted[middle-1]+sorted[middle])/2;
};
const percentile=(values,p)=>{
 const sorted=[...values].sort((a,b)=>a-b);
 return sorted[Math.max(0,Math.ceil(p*sorted.length)-1)];
};
const iso=value=>typeof value==="string"&&Number.isFinite(Date.parse(value))&&new Date(value).toISOString()===value;

export function validateVideoModelBenchmarkRecord(record,{now=new Date()}={}){
 const issues=[];
 if(!record||typeof record!=="object"||Array.isArray(record))return{valid:false,issues:["record must be an object"]};
 for(const key of ["provider","model","modelVersion","suiteId","suiteVersion","sampleId","fixtureId","taskType","resolution","requestSha256","fixtureSha256","costEvidenceId","costEvidenceSha256","measuredAt","currency","executionStatus"])
  if(typeof record[key]!=="string"||!record[key].trim())issues.push(key+" is required");
 for(const key of ["provider","model","suiteId","suiteVersion","sampleId","fixtureId","costEvidenceId"])
  if(typeof record[key]==="string"&&!ID.test(record[key]))issues.push(key+" has an invalid identifier");
 if(record.taskType!=="video-edit")issues.push("taskType must be video-edit for this benchmark suite");
 if(typeof record.resolution==="string"&&!["720p","1080p","4k"].includes(record.resolution))issues.push("resolution is unsupported");
 if(record.currency!=="USD")issues.push("currency must be USD for comparable provider cost evidence");
 if(record.executionStatus!=="passed"&&record.executionStatus!=="failed")issues.push("executionStatus must be passed or failed");
 if(!finite(record.durationSeconds,0.1,30))issues.push("durationSeconds must be between 0.1 and 30");
 if(!finite(record.latencyMs,1,3_600_000))issues.push("latencyMs must be a positive measured duration no greater than one hour");
 if(!finite(record.actualCostUsd,0,100_000))issues.push("actualCostUsd must be a non-negative settled provider cost");
 for(const key of ["requestSha256","fixtureSha256","costEvidenceSha256"])
  if(typeof record[key]==="string"&&!SHA256.test(record[key]))issues.push(key+" must be a SHA-256 digest");
 if(record.executionStatus==="passed"&&!(typeof record.outputSha256==="string"&&SHA256.test(record.outputSha256)))issues.push("passed outputs require an outputSha256 digest");
 if(!iso(record.measuredAt))issues.push("measuredAt must be a canonical ISO-8601 timestamp");
 else if(Date.parse(record.measuredAt)>now.getTime()+5*60_000)issues.push("measuredAt cannot be in the future");
 if(!Number.isInteger(record.sampleNumber)||record.sampleNumber<1||record.sampleNumber>1000)issues.push("sampleNumber must be an integer from 1 to 1000");
 if(!["pending","reviewed_pass","reviewed_fail"].includes(record.qualityReview))issues.push("qualityReview state is invalid");
 if(record.qualityReview==="reviewed_pass"||record.qualityReview==="reviewed_fail"){
  if(typeof record.qualityReviewer!=="string"||record.qualityReviewer.trim().length<2)issues.push("reviewed records require a reviewer identifier");
  if(!iso(record.qualityReviewedAt))issues.push("reviewed records require a canonical qualityReviewedAt timestamp");
  if(typeof record.qualityReviewNotes!=="string"||record.qualityReviewNotes.trim().length<20)issues.push("reviewed records require substantive qualityReviewNotes");
  if(typeof record.reviewArtifactSha256!=="string"||!SHA256.test(record.reviewArtifactSha256))issues.push("reviewed records require a reviewArtifactSha256 digest");
  if(!record.metrics||typeof record.metrics!=="object"||Array.isArray(record.metrics))issues.push("reviewed records require measured quality metrics");
  else for(const key of METRICS)if(!finite(record.metrics[key],0,100))issues.push("metrics."+key+" must be between 0 and 100");
 }
 return{valid:issues.length===0,issues};
}

/**
 * Summarize comparable, server-verified benchmark samples. The caller must
 * resolve private output/review artifacts and verify their hashes before
 * supplying records. No provider is called and no route is enabled here.
 */
export function summarizeVideoModelBenchmarks(records,{now=new Date(),maxAgeMs=MAX_AGE_MS,minSamples=5,minFixtures=3}={}){
 if(!Array.isArray(records))records=[];
 if(!(now instanceof Date)||!Number.isFinite(now.getTime())||!Number.isInteger(maxAgeMs)||maxAgeMs<1||
    !Number.isInteger(minSamples)||minSamples<3||minSamples>100||!Number.isInteger(minFixtures)||minFixtures<2||minFixtures>minSamples)
  throw fail("Benchmark summary policy settings are invalid.");
 const groups=new Map(),invalidRecords=[];
 for(const [index,record]of records.entries()){
  const validation=validateVideoModelBenchmarkRecord(record,{now});
  if(!validation.valid){invalidRecords.push({index,sampleId:record?.sampleId||null,issues:validation.issues});continue;}
  const key=[record.provider,record.model,record.modelVersion,record.suiteId,record.suiteVersion,record.taskType,record.resolution,record.durationSeconds].join("|");
  if(!groups.has(key))groups.set(key,[]);
  groups.get(key).push(record);
 }
 const summaries=[];
 for(const group of groups.values()){
  const identity=group[0],seen=new Set(),valid=[],duplicateSamples=[];
  for(const record of group){
   if(seen.has(record.sampleId)){duplicateSamples.push(record.sampleId);continue;}
   seen.add(record.sampleId);valid.push(record);
  }
  const duplicateFixtureSample=valid.some((record,index)=>valid.findIndex(other=>other.fixtureId===record.fixtureId&&other.sampleNumber===record.sampleNumber)!==index);
  const freshnessMs=Math.max(0,now.getTime()-Math.max(...valid.map(record=>Date.parse(record.measuredAt))));
  const fresh=freshnessMs<=maxAgeMs&&valid.every(record=>now.getTime()-Date.parse(record.measuredAt)<=maxAgeMs);
  const successful=valid.filter(record=>record.executionStatus==="passed");
  const failed=valid.length-successful.length;
  const enough=valid.length>=minSamples&&new Set(valid.map(record=>record.fixtureId)).size>=minFixtures&&!duplicateSamples.length&&!duplicateFixtureSample;
  const latencyVerified=enough&&fresh&&successful.length>=minSamples;
  const qualityReviewed=successful.length>=minSamples&&successful.every(record=>record.qualityReview==="reviewed_pass"&&METRICS.every(metric=>finite(record.metrics?.[metric],0,100)));
  const qualityVerified=latencyVerified&&failed===0&&qualityReviewed;
  const qualityMetrics=qualityVerified?Object.fromEntries(METRICS.map(metric=>[metric,Number(median(successful.map(record=>record.metrics[metric])).toFixed(3))])):null;
  const qualityScore=qualityMetrics?Number((METRICS.reduce((sum,key)=>sum+qualityMetrics[key],0)/METRICS.length).toFixed(3)):null;
  const latencies=successful.map(record=>record.latencyMs);
  const costs=successful.map(record=>record.actualCostUsd);
  summaries.push(Object.freeze({
   provider:identity.provider,model:identity.model,modelVersion:identity.modelVersion,
   suiteId:identity.suiteId,suiteVersion:identity.suiteVersion,taskType:identity.taskType,
   resolution:identity.resolution,durationSeconds:identity.durationSeconds,
   sampleCount:valid.length,fixtureCount:new Set(valid.map(record=>record.fixtureId)).size,
   successfulCount:successful.length,failedCount:failed,
   executionSuccessRate:valid.length?Number((successful.length/valid.length).toFixed(4)):0,
   latestMeasuredAt:new Date(Math.max(...valid.map(record=>Date.parse(record.measuredAt)))).toISOString(),
   freshnessMs,fresh,latencyVerified,qualityVerified,
   p50LatencyMs:latencyVerified?Math.round(percentile(latencies,0.5)):null,
   p95LatencyMs:latencyVerified?Math.round(percentile(latencies,0.95)):null,
   medianActualCostUsd:latencyVerified?Number(median(costs).toFixed(6)):null,
   qualityMetrics,qualityScore,
   duplicateSampleCount:duplicateSamples.length,
   reason:!enough?"insufficient_or_duplicate_samples":!fresh?"benchmark_evidence_stale":!latencyVerified?"insufficient_successful_runs":!qualityVerified?"human_quality_review_incomplete":"verified"
  }));
 }
 return Object.freeze({
  schemaVersion:1,generatedAt:now.toISOString(),maxAgeMs,minSamples,minFixtures,
  summaries:Object.freeze(summaries),
  invalidRecords:Object.freeze(invalidRecords),
  disclaimer:"Benchmark evidence is comparable only within the same suite, version, task, resolution, duration and pinned model version. Quality scores are equal-weight medians of five separately reported human-reviewed dimensions. No cross-suite or cross-version ranking is implied."
 });
}
