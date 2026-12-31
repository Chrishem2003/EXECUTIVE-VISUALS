import type { CampaignPerformanceImport } from "./campaign-performance-import.ts";
export type CreativeMetric = {
  creativeId: string | null;
  creativeName: string;
  campaignId?: string | null;
  campaignName?: string | null;
  currency?: string | null;
  impressions: number;
  reach?: number | null;
  frequency?: number | null;
  clicks: number;
  spend: number;
  conversions?: number | null;
  revenue?: number | null;
  videoViews?: number | null;
  videoViews3Seconds?: number | null;
  videoViews25Percent?: number | null;
  videoViews50Percent?: number | null;
  videoViews75Percent?: number | null;
  videoViews95Percent?: number | null;
  videoViews100Percent?: number | null;
  averageWatchTimeSeconds?: number | null;
  clickThroughRatePercent: number;
  costPerAcquisition?: number | null;
  returnOnAdSpend?: number | null;
};
export type CreativePerformanceSnapshot = {
  revision: number;
  importedAt: string;
  periodStart: string | null;
  periodEnd: string | null;
  currency: string | null;
  creatives: CreativeMetric[];
};
export type CreativePerformanceInsight = {
  creativeId: string | null;
  creativeName: string;
  campaignName: string | null;
  confidence: "high" | "medium" | "low";
  evidence: Array<{metric:string;value:number|null;comparison:number|null;unit:string}>;
  signals: Array<"creative_fatigue"|"hook_drop_off"|"mid_video_drop_off"|"low_completion"|"efficient_performer"|"click_to_conversion_gap"|"frequency_watch">;
  recommendations: string[];
};
export type CreativePerformanceAnalysis = {
  status: "ready" | "insufficient_data" | "currency_mismatch" | "period_overlap" | "period_unavailable";
  currentRevision: number;
  previousRevision: number | null;
  currency: string | null;
  minimumImpressions: number;
  insights: CreativePerformanceInsight[];
  summary: { analyzed: number; insufficientSample: number; fatigueSignals: number; hookDropOffSignals: number; efficientPerformers: number };
  caveat: string;
};
/** Adapts the existing imported campaign CSV report into a revisioned creative snapshot. */
export function createCreativePerformanceSnapshot(report:CampaignPerformanceImport,revision:number):CreativePerformanceSnapshot{
 if(!report||!Number.isSafeInteger(revision)||revision<1||!report.totals||!Array.isArray(report.creatives))
  throw new TypeError("A valid imported campaign report and positive revision are required.");
 return{revision,importedAt:report.importedAt,periodStart:report.periodStart,periodEnd:report.periodEnd,currency:report.totals.currency,creatives:report.creatives};
}
type RecordLike = Record<string, unknown>;
const record=(value:unknown):value is RecordLike=>Boolean(value&&typeof value==="object"&&!Array.isArray(value));
const date=(value:unknown):value is string=>typeof value==="string"&&/^\d{4}-\d{2}-\d{2}$/.test(value)&&Number.isFinite(new Date(value+"T00:00:00Z").getTime())&&new Date(value+"T00:00:00Z").toISOString().slice(0,10)===value;
const finite=(value:unknown):value is number=>typeof value==="number"&&Number.isFinite(value)&&value>=0;
const validMetric=(value:unknown)=>value===null||value===undefined||finite(value);
const nameKey=(value:string)=>value.trim().toLocaleLowerCase("en").replace(/\s+/g," ");
function validSnapshot(value:unknown):value is CreativePerformanceSnapshot{
 if(!record(value)||!Number.isSafeInteger(value.revision)||Number(value.revision)<1||typeof value.importedAt!=="string"||!Number.isFinite(new Date(value.importedAt).getTime())||!Array.isArray(value.creatives)||value.creatives.length>10000)return false;
 return value.creatives.every(item=>record(item)&&typeof item.creativeName==="string"&&item.creativeName.trim().length>0&&
  (item.creativeId===null||typeof item.creativeId==="string")&&finite(item.impressions)&&finite(item.clicks)&&finite(item.spend)&&finite(item.clickThroughRatePercent)&&
  ["reach","frequency","conversions","revenue","videoViews","videoViews3Seconds","videoViews25Percent","videoViews50Percent","videoViews75Percent","videoViews95Percent","videoViews100Percent","averageWatchTimeSeconds","costPerAcquisition","returnOnAdSpend"].every(key=>validMetric(item[key])));
}
const caveat="These are descriptive signals from platform-reported data, not causal attribution, proof of audience fatigue, or a guarantee of future performance. Attribution windows, audience mix, placements, bids and reporting definitions can change. Validate material changes with controlled tests and full contribution economics.";
function matchKey(item:CreativeMetric){return item.creativeId?.trim()?"id:"+item.creativeId.trim():"name:"+String(item.campaignId||item.campaignName||"").trim().toLocaleLowerCase("en")+":"+nameKey(item.creativeName);}
function pctChange(previous:number,current:number){return previous>0?(current-previous)/previous*100:null;}
/**
 * Diagnoses creative-level performance using minimum sample sizes and only
 * like-currency, non-overlapping reporting windows. It recommends tests, never
 * automatic budget changes or provider generation.
 */
export function analyzeCreativePerformance(current:CreativePerformanceSnapshot,history:CreativePerformanceSnapshot[]=[],options:{minimumImpressions?:number;minimumConversions?:number;highFrequency?:number;fatigueCtrDeclinePercent?:number;fatigueCpaIncreasePercent?:number;hookRateThresholdPercent?:number;midVideoRetentionThresholdPercent?:number;completionThresholdPercent?:number;efficientRoasMultiplier?:number}={}):CreativePerformanceAnalysis{
 if(!validSnapshot(current))throw new TypeError("Current creative performance snapshot is invalid.");
 if(!Array.isArray(history)||history.length>500||history.some(item=>!validSnapshot(item)))throw new RangeError("Creative performance history must contain at most 500 valid snapshots.");
 const minimumImpressions=options.minimumImpressions??1000,minimumConversions=options.minimumConversions??3,highFrequency=options.highFrequency??3;
 if(!Number.isSafeInteger(minimumImpressions)||minimumImpressions<1||minimumImpressions>100000000||!Number.isSafeInteger(minimumConversions)||minimumConversions<1||minimumConversions>1000000||!Number.isFinite(highFrequency)||highFrequency<1||highFrequency>100)throw new RangeError("Creative analysis thresholds are invalid.");
 const candidates=history.filter(item=>item.revision!==current.revision&&new Date(item.importedAt).getTime()<=new Date(current.importedAt).getTime()).sort((a,b)=>b.revision-a.revision);
 const previous=candidates[0]||null;
 const base={currentRevision:current.revision,previousRevision:previous?.revision??null,currency:current.currency,minimumImpressions,insights:[] as CreativePerformanceInsight[],summary:{analyzed:0,insufficientSample:0,fatigueSignals:0,hookDropOffSignals:0,efficientPerformers:0},caveat};
 if(!current.currency)return{...base,status:"currency_mismatch"};
 if(previous&&(!previous.currency||previous.currency.toUpperCase()!==current.currency.toUpperCase()))return{...base,status:"currency_mismatch"};
 const previousPeriodStart=previous?.periodStart??null,previousPeriodEnd=previous?.periodEnd??null;
 if(!date(current.periodStart)||!date(current.periodEnd)||(previous&&(!date(previousPeriodStart)||!date(previousPeriodEnd))))return{...base,status:"period_unavailable"};
 if(current.periodStart>current.periodEnd||(previous&&previousPeriodStart&&previousPeriodEnd&&(previousPeriodStart>previousPeriodEnd||current.periodStart<=previousPeriodEnd&&previousPeriodStart<=current.periodEnd)))return{...base,status:"period_overlap"};
 const priorByKey=new Map((previous?.creatives||[]).map(item=>[matchKey(item),item]));
 const eligible=current.creatives.filter(item=>item.impressions>=minimumImpressions);
 base.summary.insufficientSample=current.creatives.length-eligible.length;
 if(!eligible.length)return{...base,status:"insufficient_data"};
 const roasValues=eligible.map(item=>item.returnOnAdSpend).filter((value):value is number=>typeof value==="number"&&Number.isFinite(value)).sort((a,b)=>a-b);
 const middle=Math.floor(roasValues.length/2);
 const medianRoas=roasValues.length===0?null:roasValues.length%2===1?roasValues[middle]:(roasValues[middle-1]+roasValues[middle])/2;
 for(const item of eligible){
  const prior=priorByKey.get(matchKey(item));
  const signals:CreativePerformanceInsight["signals"]=[];
  const recommendations:string[]=[];
  const evidence:CreativePerformanceInsight["evidence"]=[];
  const confidence:CreativePerformanceInsight["confidence"]=item.impressions>=minimumImpressions*5?"high":item.impressions>=minimumImpressions*2?"medium":"low";
  if(typeof item.frequency==="number"){
   evidence.push({metric:"frequency",value:item.frequency,comparison:highFrequency,unit:"impressions per reached account"});
   if(item.frequency>=highFrequency)signals.push("frequency_watch");
  }
  if(prior&&item.frequency!==null&&item.frequency!==undefined&&item.frequency>=highFrequency&&prior.clickThroughRatePercent>0){
   const ctrDecline=pctChange(prior.clickThroughRatePercent,item.clickThroughRatePercent);
   const cpaIncrease=prior.costPerAcquisition&&item.costPerAcquisition!==null&&item.costPerAcquisition!==undefined?pctChange(prior.costPerAcquisition,item.costPerAcquisition):null;
   evidence.push({metric:"CTR change",value:ctrDecline,comparison:-(options.fatigueCtrDeclinePercent??20),unit:"percent"});
   if(cpaIncrease!==null)evidence.push({metric:"CPA change",value:cpaIncrease,comparison:options.fatigueCpaIncreasePercent??20,unit:"percent"});
   if(ctrDecline!==null&&ctrDecline<=-(options.fatigueCtrDeclinePercent??20)&&(cpaIncrease===null||cpaIncrease>= (options.fatigueCpaIncreasePercent??20))){
    signals.push("creative_fatigue");
    recommendations.push("Run a controlled refresh of the opening visual or first 2 seconds while holding audience, placement and offer steady; compare against this creative before reallocating spend.");
   }
  }
  const hookViews=item.videoViews3Seconds;
  if(hookViews!==null&&hookViews!==undefined&&item.impressions>0){
   const hookRate=hookViews/item.impressions*100;evidence.push({metric:"3-second view rate",value:hookRate,comparison:options.hookRateThresholdPercent??20,unit:"percent of impressions"});
   if(hookRate<(options.hookRateThresholdPercent??20)){signals.push("hook_drop_off");recommendations.push("Test a clearer first-frame promise and faster visual payoff; keep the audience and offer constant for a fair comparison.");}
  }
  if(item.videoViews25Percent!==null&&item.videoViews25Percent!==undefined&&hookViews!==null&&hookViews!==undefined&&hookViews>0){
   const retention=item.videoViews25Percent/hookViews*100;evidence.push({metric:"3-second to 25% retention",value:retention,comparison:options.midVideoRetentionThresholdPercent??50,unit:"percent"});
   if(retention<(options.midVideoRetentionThresholdPercent??50)){signals.push("mid_video_drop_off");recommendations.push("Shorten the setup between the hook and core message; move the strongest proof or product demonstration earlier.");}
  }
  if(item.videoViews100Percent!==null&&item.videoViews100Percent!==undefined&&hookViews!==null&&hookViews!==undefined&&hookViews>0){
   const completion=item.videoViews100Percent/hookViews*100;evidence.push({metric:"video completion rate",value:completion,comparison:options.completionThresholdPercent??20,unit:"percent of 3-second views"});
   if(completion<(options.completionThresholdPercent??20)){signals.push("low_completion");recommendations.push("Test a shorter cut and remove the weakest middle section; compare completion and qualified conversions, not views alone.");}
  }
  if(item.clickThroughRatePercent>=1&&item.conversions!==null&&item.conversions!==undefined&&item.conversions<minimumConversions){
   signals.push("click_to_conversion_gap");recommendations.push("Review landing-page continuity, offer clarity and conversion tracking before changing the creative; clicks without enough conversions are not proof of creative success.");
  }
  if(medianRoas!==null&&item.returnOnAdSpend!==null&&item.returnOnAdSpend!==undefined&&item.returnOnAdSpend>=medianRoas*(options.efficientRoasMultiplier??1.25)&&item.conversions!==null&&item.conversions!==undefined&&item.conversions>=minimumConversions){
   signals.push("efficient_performer");recommendations.push("Preserve this creative as a control and test one new variant at a time; verify contribution profit and incremental lift before scaling.");
  }
  if(!signals.length)continue;
  base.insights.push({creativeId:item.creativeId,creativeName:item.creativeName,campaignName:item.campaignName||null,confidence,evidence,signals,recommendations});
 }
 base.summary.analyzed=eligible.length;
 base.summary.fatigueSignals=base.insights.filter(item=>item.signals.includes("creative_fatigue")).length;
 base.summary.hookDropOffSignals=base.insights.filter(item=>item.signals.includes("hook_drop_off")||item.signals.includes("mid_video_drop_off")||item.signals.includes("low_completion")).length;
 base.summary.efficientPerformers=base.insights.filter(item=>item.signals.includes("efficient_performer")).length;
 return{...base,status:"ready"};
}
