const dimensions=["hooks","offers","ctas","locales","durationsSec","aspectRatios"];
const record=value=>Boolean(value)&&typeof value==="object"&&!Array.isArray(value);
const cleanValue=value=>{
 if(typeof value==="string")return value.trim().slice(0,120);
 if(typeof value==="number"&&Number.isFinite(value))return value;
 if(typeof value==="boolean"||value===null)return value;
 if(Array.isArray(value))return value.slice(0,5).map(item=>typeof item==="string"?item.trim().slice(0,120):typeof item==="number"&&Number.isFinite(item)?item:null);
 return null;
};
const signature=value=>JSON.stringify(cleanValue(value));
const round=value=>Number.isFinite(value)?Number(value.toFixed(4)):null;

/**
 * Turns same-cohort observational leaders into bounded, human-reviewable
 * creative test hypotheses. It never creates variants, spends, or launches tests.
 */
export function buildCampaignNextTestPlan(campaign,rankings){
 if(!record(campaign)||typeof campaign.id!=="string"||!campaign.id.trim())throw new TypeError("A campaign identity is required.");
 if(!Array.isArray(rankings)||rankings.length>1000)throw new RangeError("Campaign next-test planning accepts at most 1,000 ranking cohorts.");
 const recommendations=[],withheld=[];
 for(const cohort of rankings){
  if(!record(cohort)||cohort.objective!==campaign.objective||!Array.isArray(cohort.variants))continue;
  if(cohort.status!=="ranked"){withheld.push({reportId:cohort.reportId||null,platform:cohort.platform||null,reason:cohort.status||"ranking_unavailable"});continue;}
  const leaders=cohort.variants.filter(item=>item?.rank===1&&item.eligible===true);
  if(leaders.length!==1){withheld.push({reportId:cohort.reportId||null,platform:cohort.platform||null,reason:"unique_observed_leader_required"});continue;}
  const leader=leaders[0];
  const comparators=cohort.variants.filter(item=>item?.rank===2&&item.eligible===true);
  if(comparators.length!==1){withheld.push({reportId:cohort.reportId||null,platform:cohort.platform||null,reason:comparators.length===0?"ranked_comparator_required":"unique_ranked_comparator_required"});continue;}
  const comparator=comparators[0];
  const primary=cohort.primaryMetric;
  if(!record(primary)||typeof primary.key!=="string"||!primary.key.trim()||!["higher","lower"].includes(primary.direction)){
   withheld.push({reportId:cohort.reportId||null,platform:cohort.platform||null,reason:"primary_metric_direction_unsupported"});continue;
  }
  const leaderMetric=leader.metrics?.[primary.key],comparatorMetric=comparator.metrics?.[primary.key];
  if(typeof leaderMetric!=="number"||!Number.isFinite(leaderMetric)||leaderMetric<0||
     typeof comparatorMetric!=="number"||!Number.isFinite(comparatorMetric)||comparatorMetric<0){
   withheld.push({reportId:cohort.reportId||null,platform:cohort.platform||null,reason:"primary_metric_unavailable"});continue;
  }
  let differences=0;
  for(const dimension of dimensions){
   const leaderValue=leader.creativeElements?.[dimension],comparatorValue=comparator.creativeElements?.[dimension];
   if(leaderValue===undefined||comparatorValue===undefined||signature(leaderValue)===signature(comparatorValue))continue;
   differences++;
   const relativeChange=comparatorMetric>0
    ?(primary.direction==="higher"?leaderMetric-comparatorMetric:comparatorMetric-leaderMetric)/Math.abs(comparatorMetric)*100:null;
   recommendations.push({
    id:[cohort.reportId,cohort.platform,dimension,leader.variantId,comparator.variantId].map(value=>String(value||"")).join(":").slice(0,240),
    reportId:cohort.reportId,sourceName:cohort.sourceName,platform:cohort.platform,
    reportingPeriod:{start:cohort.reportStart,end:cohort.reportEnd},attributionWindowDays:cohort.attributionWindowDays,
    objective:campaign.objective,primaryMetric:cohort.primaryMetric,
    dimension,leaderVariantId:leader.variantId,comparatorVariantId:comparator.variantId,
    leaderVariantName:leader.variantName,comparatorVariantName:comparator.variantName,
    observedLeaderValue:cleanValue(leaderValue),comparatorValue:cleanValue(comparatorValue),
    leaderMetricValue:leaderMetric??null,comparatorMetricValue:comparatorMetric??null,
    observedMetricDifferencePercent:round(relativeChange),
    evidence:{leader:leader.evidenceLevel,comparator:comparator.evidenceLevel,
     leaderImpressions:leader.metrics?.impressions??0,leaderClicks:leader.metrics?.clicks??0,
     leaderConversions:leader.metrics?.conversions??0,comparatorImpressions:comparator.metrics?.impressions??0,
     comparatorClicks:comparator.metrics?.clicks??0,comparatorConversions:comparator.metrics?.conversions??0},
    hypothesis:"In a controlled follow-up, isolate the "+dimension+" difference by changing only this element while holding audience, offer, placement, budget and attribution settings constant.",
    decision:"human_review_required",execution:"not_created",budgetChangeAllowed:false,publishAllowed:false,
    caveat:"The observed leader is descriptive evidence, not proof that this element caused the metric difference. Run a controlled experiment and review contribution margin before scaling."
   });
  }
  if(!differences)withheld.push({reportId:cohort.reportId||null,platform:cohort.platform||null,reason:"no_supported_creative_element_difference"});
 }
 recommendations.sort((a,b)=>String(a.reportId).localeCompare(String(b.reportId))||a.dimension.localeCompare(b.dimension)||a.leaderVariantId.localeCompare(b.leaderVariantId));
 return {
  campaignId:campaign.id,objective:campaign.objective,status:recommendations.length?"recommendations_available":"no_actionable_hypotheses",
  recommendations:recommendations.slice(0,20),withheld:withheld.slice(0,100),
  summary:{recommendations:Math.min(recommendations.length,20),withheld:withheld.length,dimensions:dimensions},
  execution:"read_only",providerCalls:0,creditsReserved:0,creditsDeducted:0,published:false,
  limitations:["Only same-report, same-platform, same-period and same-attribution-window ranked cohorts are eligible.","A unique observed leader and a unique second-place eligible comparator are required.","The primary metric must have a supported higher-is-better or lower-is-better direction and finite non-negative values for both variants.","Percentage improvement is direction-adjusted so positive values always indicate better performance; it is omitted when the comparator baseline is zero.","Only hooks, offers, calls to action, locales, durations and aspect ratios are considered.","Each hypothesis changes one creative dimension; audience, budget, placement and attribution must be controlled by the human experiment owner.","No statistical significance, causal attribution, budget recommendation or automatic experiment creation is performed."]
 };
}
