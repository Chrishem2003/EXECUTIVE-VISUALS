import type { CampaignAttributionModel, CampaignAttributionWindow, CampaignPerformanceSnapshot, CampaignPerformanceSource } from "./campaign-performance-ledger.ts";
export type CampaignExperimentMetric = "ctr" | "click_to_conversion" | "net_roas" | "ad_cpa" | "contribution_profit";
export type CampaignExperimentStatus = "no_data" | "not_randomized" | "not_isolated" | "insufficient_sample" | "directional_only" | "no_clear_winner" | "control_wins" | "treatment_wins";
export interface CampaignExperimentConfig {
  campaignName:string;
  hypothesis:string;
  variable:string;
  controlVariantId:string;
  treatmentVariantId:string;
  source:CampaignPerformanceSource;
  currency:string;
  attributionModel:CampaignAttributionModel;
  attributionWindow:CampaignAttributionWindow;
  periodStart:string;
  periodEnd:string;
  metric:CampaignExperimentMetric;
  randomizedSplitConfirmed:boolean;
  singleVariableConfirmed:boolean;
}
export interface CampaignExperimentVariantResult {
  variantId:string;
  impressions:number;
  clicks:number;
  conversions:number;
  adSpendMinor:number;
  productionCostMinor:number;
  netRevenueMinor:number;
  contributionProfitMinor:number;
  ctrPercent:number|null;
  clickToConversionPercent:number|null;
  netRoas:number|null;
  adCpaMinor:number|null;
  metricValue:number|null;
  wilsonInterval:[number,number]|null;
}
export interface CampaignExperimentAnalysis {
  status:CampaignExperimentStatus;
  metric:CampaignExperimentMetric;
  control:CampaignExperimentVariantResult|null;
  treatment:CampaignExperimentVariantResult|null;
  absoluteDifference:number|null;
  relativeLiftPercent:number|null;
  pValue:number|null;
  confidenceLevel:95;
  differenceInterval:[number,number]|null;
  sampleGate:string;
  interpretation:string;
  warnings:string[];
  analyzedAt:string;
}
const clean=(value:unknown,max:number)=>typeof value==="string"?value.replace(/[\u0000-\u001f\u007f]/g," ").trim().replace(/\s+/g," ").slice(0,max):"";
const validDate=(value:string)=>/^\d{4}-\d{2}-\d{2}$/.test(value)&&Number.isFinite(Date.parse(value+"T00:00:00Z"))&&new Date(value+"T00:00:00Z").toISOString().slice(0,10)===value;
function validate(config:CampaignExperimentConfig):CampaignExperimentConfig {
  const result={...config,campaignName:clean(config.campaignName,120),hypothesis:clean(config.hypothesis,500),variable:clean(config.variable,120),controlVariantId:clean(config.controlVariantId,160),treatmentVariantId:clean(config.treatmentVariantId,160),currency:clean(config.currency,3).toUpperCase(),periodStart:clean(config.periodStart,10),periodEnd:clean(config.periodEnd,10)};
  if(!result.campaignName||!result.hypothesis||!result.variable||!result.controlVariantId||!result.treatmentVariantId)throw new Error("Campaign, hypothesis, variable and both variant IDs are required.");
  if(result.controlVariantId===result.treatmentVariantId)throw new Error("Choose two different creative variants.");
  if(!/^[A-Z]{3}$/.test(result.currency))throw new Error("Choose a valid three-letter currency code.");
  if(!["manual","meta","tiktok","youtube","other"].includes(result.source))throw new Error("Choose a supported report source.");
  if(!["last_click","first_click","linear","platform_reported","blended"].includes(result.attributionModel))throw new Error("Choose a supported attribution model.");
  if(!["1d_click","7d_click","28d_click","1d_view_7d_click","platform_default","not_applicable"].includes(result.attributionWindow))throw new Error("Choose a supported attribution window.");
  if(typeof result.randomizedSplitConfirmed!=="boolean"||typeof result.singleVariableConfirmed!=="boolean")throw new Error("Experiment design confirmations must be explicit.");
  if(!validDate(result.periodStart)||!validDate(result.periodEnd)||result.periodStart>result.periodEnd)throw new Error("Choose a valid experiment date range.");
  if(!["ctr","click_to_conversion","net_roas","ad_cpa","contribution_profit"].includes(result.metric))throw new Error("Choose a supported experiment metric.");
  return result;
}
function sum(items:CampaignPerformanceSnapshot[],key:"impressions"|"clicks"|"conversions"|"adSpendMinor"|"productionCostMinor"|"grossRevenueMinor"|"refundsMinor"):number {
  const value=items.reduce((total,item)=>total+item[key],0);
  if(!Number.isSafeInteger(value))throw new Error("Experiment totals exceed the supported safe integer range.");
  return value;
}
function wilson(successes:number,trials:number):[number,number]|null {
  if(trials<=0||successes<0||successes>trials)return null;
  const z=1.96,p=successes/trials,z2=z*z,denominator=1+z2/trials,center=(p+z2/(2*trials))/denominator,margin=z*Math.sqrt((p*(1-p)+z2/(4*trials))/trials)/denominator;
  return [Math.max(0,center-margin),Math.min(1,center+margin)];
}
function erf(x:number):number {
  const sign=x<0?-1:1,value=Math.abs(x),t=1/(1+0.3275911*value);
  const y=1-(((((1.061405429*t-1.453152027)*t)+1.421413741)*t-0.284496736)*t+0.254829592)*t*Math.exp(-value*value);
  return sign*y;
}
function normalCdf(z:number):number{return 0.5*(1+erf(z/Math.SQRT2));}
function proportions(a:number,nA:number,b:number,nB:number) {
  const pA=a/nA,pB=b/nB,pooled=(a+b)/(nA+nB),se=Math.sqrt(pooled*(1-pooled)*(1/nA+1/nB));
  if(!Number.isFinite(se)||se===0)return {pValue:1,interval:[0,0] as [number,number]};
  const z=(pB-pA)/se,pValue=Math.max(0,Math.min(1,2*(1-normalCdf(Math.abs(z)))));
  const ciSe=Math.sqrt(pA*(1-pA)/nA+pB*(1-pB)/nB),margin=1.96*ciSe;
  return {pValue,interval:[pB-pA-margin,pB-pA+margin] as [number,number]};
}
function result(variantId:string,items:CampaignPerformanceSnapshot[],metric:CampaignExperimentMetric):CampaignExperimentVariantResult {
  const impressions=sum(items,"impressions"),clicks=sum(items,"clicks"),conversions=sum(items,"conversions"),adSpendMinor=sum(items,"adSpendMinor"),productionCostMinor=sum(items,"productionCostMinor"),netRevenueMinor=sum(items,"grossRevenueMinor")-sum(items,"refundsMinor"),contributionProfitMinor=netRevenueMinor-adSpendMinor-productionCostMinor;
  const ctrPercent=impressions>0?clicks/impressions*100:null,clickToConversionPercent=clicks>0?conversions/clicks*100:null,netRoas=adSpendMinor>0?netRevenueMinor/adSpendMinor:null,adCpaMinor=conversions>0?adSpendMinor/conversions:null;
  const metricValue=metric==="ctr"?(ctrPercent===null?null:ctrPercent):metric==="click_to_conversion"?(clickToConversionPercent===null?null:clickToConversionPercent):metric==="net_roas"?netRoas:metric==="ad_cpa"?adCpaMinor:contributionProfitMinor;
  const interval=metric==="ctr"?wilson(clicks,impressions):metric==="click_to_conversion"?wilson(conversions,clicks):null;
  return {variantId,impressions,clicks,conversions,adSpendMinor,productionCostMinor,netRevenueMinor,contributionProfitMinor,ctrPercent,clickToConversionPercent,netRoas,adCpaMinor,metricValue,wilsonInterval:interval};
}
export function analyzeCampaignExperiment(snapshots:CampaignPerformanceSnapshot[],rawConfig:CampaignExperimentConfig,analyzedAt=new Date().toISOString()):CampaignExperimentAnalysis {
  const config=validate(rawConfig);
  if(!Number.isFinite(Date.parse(analyzedAt)))throw new Error("Experiment analysis timestamp must be valid.");
  const matching=snapshots.filter(item=>item.campaignName===config.campaignName&&item.source===config.source&&item.currency===config.currency&&item.attributionModel===config.attributionModel&&item.attributionWindow===config.attributionWindow&&item.periodStart===config.periodStart&&item.periodEnd===config.periodEnd);
  const controlRows=matching.filter(item=>item.variantId===config.controlVariantId),treatmentRows=matching.filter(item=>item.variantId===config.treatmentVariantId);
  const durationDays=(Date.parse(config.periodEnd+"T00:00:00Z")-Date.parse(config.periodStart+"T00:00:00Z"))/86400000+1;
  const warnings=["This analysis uses imported aggregate report rows; it cannot verify randomized audience assignment or rule out cross-exposure.","The two-proportion test is an approximate z-test for rate metrics, not a platform-native experiment engine. It does not adjust for multiple comparisons.","Revenue and cost metrics are descriptive only; aggregate snapshots do not provide the variance data needed for a defensible significance test.",...(durationDays<7?["The selected reporting period is shorter than seven days and may miss weekly performance patterns."]:[])];
  if(!controlRows.length||!treatmentRows.length)return {status:"no_data",metric:config.metric,control:controlRows.length?result(config.controlVariantId,controlRows,config.metric):null,treatment:treatmentRows.length?result(config.treatmentVariantId,treatmentRows,config.metric):null,absoluteDifference:null,relativeLiftPercent:null,pValue:null,confidenceLevel:95,differenceInterval:null,sampleGate:"Both variants need imported data for the same campaign, source, currency, attribution settings and reporting period.",interpretation:"No comparable pair of variant reports was found.",warnings,analyzedAt:new Date(analyzedAt).toISOString()};
  const control=result(config.controlVariantId,controlRows,config.metric),treatment=result(config.treatmentVariantId,treatmentRows,config.metric);
  const higherIsBetter=config.metric!=="ad_cpa",absoluteDifference=control.metricValue===null||treatment.metricValue===null?null:treatment.metricValue-control.metricValue,relativeLiftPercent=control.metricValue!==null&&control.metricValue!==0&&absoluteDifference!==null?absoluteDifference/Math.abs(control.metricValue)*100:null;
  let status:CampaignExperimentStatus="directional_only",pValue:number|null=null,differenceInterval:[number,number]|null=null,sampleGate="Descriptive comparison only; this metric does not have a proportion-based significance test in this report.";
  if(config.metric==="ctr"||config.metric==="click_to_conversion"){
    if(!config.randomizedSplitConfirmed){status="not_randomized";sampleGate="Confirm that the audience was randomly split into non-overlapping groups before interpreting significance.";}
    else if(!config.singleVariableConfirmed){status="not_isolated";sampleGate="Confirm that only one test variable changed between control and treatment.";}
    else {
      const successesA=config.metric==="ctr"?control.clicks:control.conversions,trialsA=config.metric==="ctr"?control.impressions:control.clicks,successesB=config.metric==="ctr"?treatment.clicks:treatment.conversions,trialsB=config.metric==="ctr"?treatment.impressions:treatment.clicks;
      const minimum=config.metric==="ctr"?1000:100;
      if(trialsA<minimum||trialsB<minimum||successesA<5||successesB<5||successesA>trialsA-5||successesB>trialsB-5){status="insufficient_sample";sampleGate="Minimum gate: "+minimum+" observations per variant and at least five successes and failures per variant. More data may be required for adequate statistical power.";}
      else {
        const test=proportions(successesA,trialsA,successesB,trialsB);pValue=test.pValue;differenceInterval=test.interval;sampleGate="Approximate two-sided two-proportion z-test at 95% confidence. Confirmed random split and one-variable isolation are assumed, not independently verified.";
        if(pValue<0.05&&absoluteDifference!==null)status=(higherIsBetter?absoluteDifference>0:absoluteDifference<0)?"treatment_wins":"control_wins";
        else status="no_clear_winner";
      }
    }
  }
  const interpretation=status==="treatment_wins"?"Treatment has a statistically significant higher result for the selected metric in the imported sample.":status==="control_wins"?"Control has a statistically significant higher result for the selected metric in the imported sample.":status==="no_clear_winner"?"The imported sample does not establish a statistically significant difference at 95% confidence.":status==="insufficient_sample"?"The minimum sample gate has not been met. Do not call a winner.":status==="not_randomized"?"The audience split was not confirmed as randomized and non-overlapping; report is descriptive only.":status==="not_isolated"?"The test did not isolate one variable; report is descriptive only.":status==="directional_only"?"The selected financial metric is shown as a directional comparison only; statistical significance is not estimated.":"Comparable data is not available for both variants.";
  return {status,metric:config.metric,control,treatment,absoluteDifference,relativeLiftPercent,pValue,confidenceLevel:95,differenceInterval,sampleGate,interpretation,warnings,analyzedAt:new Date(analyzedAt).toISOString()};
}
