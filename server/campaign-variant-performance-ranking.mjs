const objectives = new Set(["awareness","traffic","leads","sales","engagement","app_installs"]);
const platforms = new Set(["meta","instagram","facebook","tiktok","youtube","google","linkedin","snapchat","pinterest","other"]);
const finiteNonNegative = value => typeof value === "number" && Number.isFinite(value) && value >= 0;
const validDate = value => typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) &&
 Number.isFinite(Date.parse(value+"T00:00:00.000Z")) &&
 new Date(value+"T00:00:00.000Z").toISOString().slice(0,10)===value;

function objectiveMetric(objective){
 if(objective==="awareness"||objective==="engagement")return {key:"ctr",direction:"higher",label:"Click-through rate"};
 if(objective==="traffic")return {key:"cpc",direction:"lower",label:"Cost per click"};
 if(objective==="sales")return {key:"roas",direction:"higher",label:"Return on ad spend"};
 return {key:"cpa",direction:"lower",label:"Cost per acquisition"};
}
function aggregate(rows){
 const value=rows.reduce((out,row)=>{
  out.impressions+=row.impressions;out.clicks+=row.clicks;out.spendUsd+=row.spendUsd;
  out.conversions+=row.conversions;out.revenueUsd+=row.revenueUsd;return out;
 },{impressions:0,clicks:0,spendUsd:0,conversions:0,revenueUsd:0});
 return {...value,ctr:value.impressions>0?value.clicks/value.impressions:null,
  cpc:value.clicks>0?value.spendUsd/value.clicks:null,
  cpa:value.conversions>0?value.spendUsd/value.conversions:null,
  roas:value.spendUsd>0?value.revenueUsd/value.spendUsd:null};
}
function sampleEvidence(metrics,objective){
 if(objective==="sales"||objective==="leads"||objective==="app_installs"){
  if(metrics.impressions>=10000&&metrics.clicks>=100&&metrics.conversions>=30)return "strong_directional";
  if(metrics.impressions>=1000&&metrics.clicks>=30&&metrics.conversions>=5)return "directional";
  return "insufficient";
 }
 if(metrics.impressions>=10000&&metrics.clicks>=100)return "strong_directional";
 if(metrics.impressions>=1000&&metrics.clicks>=30)return "directional";
 return "insufficient";
}
const round=value=>Number.isFinite(value)?Number(value.toFixed(6)):null;

/**
 * Ranks variants only inside the same imported report, platform, date range and
 * attribution window. This is observational evidence, never a causal winner claim.
 */
export function rankCampaignVariantPerformance(campaign,reports){
 if(!campaign||typeof campaign.id!=="string"||!objectives.has(campaign.objective))throw new TypeError("A valid campaign identity and objective are required.");
 if(!Array.isArray(reports)||reports.length>1000)throw new RangeError("Campaign performance ranking accepts at most 1,000 reports.");
 const variants=new Map((Array.isArray(campaign.variants)?campaign.variants:[]).filter(item=>item&&typeof item.id==="string").map(item=>[item.id,item]));
 const cohorts=new Map();
 for(const report of reports){
  if(!report||typeof report.id!=="string"||!report.id.trim()||report.campaignId!==campaign.id||!Array.isArray(report.rows))continue;
  for(const row of report.rows){
   const platform=typeof row?.platform==="string"?row.platform.trim().toLowerCase():"";
   if(!row||typeof row.variantId!=="string"||!variants.has(row.variantId)||
      !platforms.has(platform)||!validDate(row.reportStart)||!validDate(row.reportEnd)||row.reportEnd<row.reportStart||
      !Number.isSafeInteger(row.attributionWindowDays)||row.attributionWindowDays<1||row.attributionWindowDays>365||
      !Number.isSafeInteger(row.impressions)||row.impressions<0||!Number.isSafeInteger(row.clicks)||row.clicks<0||row.clicks>row.impressions||
      !finiteNonNegative(row.spendUsd)||!finiteNonNegative(row.conversions)||!finiteNonNegative(row.revenueUsd))continue;
   const key=[report.id,platform,row.reportStart,row.reportEnd,row.attributionWindowDays].join("|");
   const cohort=cohorts.get(key)||{reportId:report.id,sourceName:report.sourceName||"CSV import",platform,
    reportStart:row.reportStart,reportEnd:row.reportEnd,attributionWindowDays:row.attributionWindowDays,byVariant:new Map(),duplicate:false};
   const current=cohort.byVariant.get(row.variantId)||[];
   current.push(row);if(current.length>1)cohort.duplicate=true;
   cohort.byVariant.set(row.variantId,current);cohorts.set(key,cohort);
  }
 }
 const objective=objectiveMetric(campaign.objective);
 const results=[];
 for(const cohort of cohorts.values()){
  const rows=[...cohort.byVariant.entries()].map(([variantId,items])=>{
   const metrics=aggregate(items),evidence=sampleEvidence(metrics,campaign.objective);
   const variant=variants.get(variantId);
   return {variantId,variantName:typeof variant.title==="string"?variant.title:typeof variant.name==="string"?variant.name:variantId,
    creativeElements:variant.spec||{},metrics:Object.fromEntries(["impressions","clicks","spendUsd","conversions","revenueUsd","ctr","cpc","cpa","roas"].map(key=>[key,round(metrics[key])])),
    evidenceLevel:evidence,eligible:evidence!=="insufficient"&&metrics[objective.key]!==null,
    exclusionReason:evidence==="insufficient"?"minimum_sample_threshold_not_met":metrics[objective.key]===null?"primary_metric_unavailable":null,
    rank:null,observation:null};
  });
  const eligible=rows.filter(item=>item.eligible);
  let status="insufficient_comparable_variants";
  if(cohort.duplicate)status="duplicate_variant_rows";
  else if(rows.length<2)status="single_variant";
  else if(eligible.length>=2)status="ranked";
  else if(eligible.length===0)status="insufficient_evidence";
  if(status==="ranked"){
   eligible.sort((a,b)=>objective.direction==="higher"?b.metrics[objective.key]-a.metrics[objective.key]:a.metrics[objective.key]-b.metrics[objective.key]);
   let rank=0,last=null;
   for(const item of eligible){
    const value=item.metrics[objective.key];
    if(last===null||Math.abs(value-last)>1e-9)rank++;
    item.rank=rank;item.observation=rank===1?"observed_leader":"observed_comparator";last=value;
   }
   rows.sort((a,b)=>a.rank===null&&b.rank===null?a.variantName.localeCompare(b.variantName):a.rank===null?1:b.rank===null?-1:a.rank-b.rank||a.variantName.localeCompare(b.variantName));
  }
  results.push({reportId:cohort.reportId,sourceName:cohort.sourceName,platform:cohort.platform,
   reportStart:cohort.reportStart,reportEnd:cohort.reportEnd,attributionWindowDays:cohort.attributionWindowDays,
   objective:campaign.objective,primaryMetric:objective, status,
   eligibleVariantCount:eligible.length,variantCount:rows.length,variants:rows,
   caveats:[
    "Ranks compare only variants in the same source report, platform, reporting period and attribution window.",
    "Sample thresholds are directional evidence gates, not statistical significance tests or confidence intervals.",
    "An observed leader is not proof of causal lift; audience, placement, spend, offer and external factors may differ.",
    "Do not scale budgets or approve paid generation from this ranking alone; require human review and project contribution-margin checks."
   ]});
 }
 return results.sort((a,b)=>a.reportStart.localeCompare(b.reportStart)||a.platform.localeCompare(b.platform)||String(a.reportId).localeCompare(String(b.reportId)));
}
