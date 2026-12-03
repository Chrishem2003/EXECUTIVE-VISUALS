import { readCampaignBriefPlan } from "./campaign-brief-planner.ts";
export const EXPERIMENT_CURRENCIES=["USD","UGX","EUR","GBP"] as const;
export type ExperimentCurrency=typeof EXPERIMENT_CURRENCIES[number];
export type ExperimentMetric="ctr"|"conversion_rate"|"cpa"|"roas";
export interface CampaignExperimentVariant {
 conceptId:string; name:string; budget:number;
 results:{spend:number;impressions:number;clicks:number;conversions:number;revenue:number;updatedAt:string|null;source:"manual"|"not_recorded"};
}
export interface CampaignExperiment {
 schemaVersion:1; status:"draft"|"running"|"paused"|"completed"; createdAt:string;
 objective:string; hypothesis:string; currency:ExperimentCurrency; budgetCap:number;
 primaryMetric:ExperimentMetric; minimumImpressions:number; minimumConversions:number;
 variants:CampaignExperimentVariant[];
}
export interface CampaignExperimentResult extends CampaignExperimentVariant {
 metrics:{ctr:number|null;conversionRate:number|null;cpa:number|null;roas:number|null};
 evidenceStatus:"insufficient_data"|"ready_for_comparison";
 isLeader:boolean;
}
const record=(v:unknown):v is Record<string,unknown>=>Boolean(v)&&typeof v==="object"&&!Array.isArray(v);
const number=(v:unknown,label:string,min=0,max=1_000_000_000)=>{const n=Number(v);if(!Number.isFinite(n)||n<min||n>max)throw new Error(label+" must be between "+min+" and "+max+".");return n;};
const text=(v:unknown,max:number)=>typeof v==="string"?v.trim().replace(/\s+/g," ").slice(0,max):"";
const METRICS:ExperimentMetric[]=["ctr","conversion_rate","cpa","roas"];
export function createCampaignExperiment(metadata:unknown,input:unknown,createdAt=new Date().toISOString()):CampaignExperiment {
 if(!record(metadata)||!readCampaignBriefPlan(metadata))throw new Error("Build and save a campaign brief before creating an experiment.");
 if(!record(input))throw new Error("Experiment settings must be an object.");
 if(!Number.isFinite(Date.parse(createdAt)))throw new Error("Experiment creation time must be valid.");
 const plan=readCampaignBriefPlan(metadata)!,currency=input.currency;
 if(!EXPERIMENT_CURRENCIES.includes(currency as ExperimentCurrency))throw new Error("Choose a supported experiment currency.");
 if(!METRICS.includes(input.primaryMetric as ExperimentMetric))throw new Error("Choose a supported primary metric.");
 const budgetCap=number(input.budgetCap,"Campaign budget cap",1,100_000_000);
 const minimumImpressions=number(input.minimumImpressions??1000,"Minimum impressions",100,10_000_000);
 const minimumConversions=number(input.minimumConversions??10,"Minimum conversions",1,100_000);
 const hypothesis=text(input.hypothesis,500);
 if(!hypothesis)throw new Error("Write a testable campaign hypothesis before starting an experiment.");
 const concepts=plan.concepts;
 const budgetCents=Math.floor(budgetCap*100),perVariantCents=Math.floor(budgetCents/concepts.length);
 const normalizedBudgetCap=budgetCents/100;
 const variants=concepts.map((concept,index)=>({conceptId:concept.id,name:concept.title,budget:(index===concepts.length-1?budgetCents-perVariantCents*(concepts.length-1):perVariantCents)/100,results:{spend:0,impressions:0,clicks:0,conversions:0,revenue:0,updatedAt:null,source:"not_recorded" as const}}));
 return {schemaVersion:1,status:"draft",createdAt:new Date(createdAt).toISOString(),objective:plan.brief.objective,hypothesis,currency:currency as ExperimentCurrency,budgetCap:normalizedBudgetCap,primaryMetric:input.primaryMetric as ExperimentMetric,minimumImpressions,minimumConversions,variants};
}
export function readCampaignExperiment(metadata:unknown):CampaignExperiment|null {
 if(!record(metadata)||!record(metadata.campaignExperiment))return null;
 try{
  const x=metadata.campaignExperiment;
  if(x.schemaVersion!==1||!["draft","running","paused","completed"].includes(String(x.status))||!Array.isArray(x.variants)||x.variants.length!==3||!METRICS.includes(x.primaryMetric as ExperimentMetric)||!EXPERIMENT_CURRENCIES.includes(x.currency as ExperimentCurrency))return null;
  const budgetCap=number(x.budgetCap,"Campaign budget cap",1,100_000_000);
  if(typeof x.hypothesis!=="string"||!x.hypothesis.trim()||!Number.isFinite(Date.parse(String(x.createdAt)))||!Number.isFinite(x.minimumImpressions)||!Number.isFinite(x.minimumConversions))return null;
  const variants=x.variants.map(item=>{
   if(!record(item)||typeof item.conceptId!=="string"||!item.conceptId||typeof item.name!=="string"||!item.name||!record(item.results))throw new Error("Malformed campaign experiment variant.");
   const variantBudget=number(item.budget,"Variant budget",0,budgetCap),r=item.results;
   if(r.source!=="manual"&&r.source!=="not_recorded")throw new Error("Malformed result provenance.");
   const updatedAt=r.updatedAt===null?null:String(r.updatedAt);
   if(updatedAt!==null&&!Number.isFinite(Date.parse(updatedAt)))throw new Error("Malformed metrics timestamp.");
   const spend=number(r.spend,"Spend",0,variantBudget),impressions=number(r.impressions,"Impressions",0,100_000_000),clicks=number(r.clicks,"Clicks",0,impressions),conversions=number(r.conversions,"Conversions",0,clicks),revenue=number(r.revenue,"Revenue",0,1_000_000_000);
   return {conceptId:item.conceptId,name:item.name,budget:variantBudget,results:{spend,impressions,clicks,conversions,revenue,updatedAt,source:r.source}};
  });
  if(variants.reduce((sum,item)=>sum+item.budget,0)>budgetCap+0.000001)return null;
  return {...x,budgetCap,variants} as unknown as CampaignExperiment;
 }catch{return null;}
}
export function saveCampaignExperiment(metadata:Record<string,unknown>,input:unknown,createdAt?:string):Record<string,unknown> {
 const experiment=createCampaignExperiment(metadata,input,createdAt);
 return {...metadata,campaignExperiment:experiment};
}
export function updateCampaignExperimentMetrics(metadata:Record<string,unknown>,conceptId:string,input:unknown,updatedAt=new Date().toISOString()):Record<string,unknown> {
 if(!Number.isFinite(Date.parse(updatedAt)))throw new Error("Metrics update timestamp must be valid.");
 const experiment=readCampaignExperiment(metadata);
 if(!experiment)throw new Error("Create a campaign experiment before recording results.");
 if(experiment.status==="completed")throw new Error("Completed experiments are locked; create a new experiment to record a fresh test.");
 if(!record(input))throw new Error("Variant results must be an object.");
 const index=experiment.variants.findIndex(v=>v.conceptId===conceptId);
 if(index<0)throw new Error("Select a valid campaign concept variant.");
 const spend=number(input.spend,"Spend",0,experiment.variants[index].budget);
 const impressions=number(input.impressions,"Impressions",0,100_000_000);
 const clicks=number(input.clicks,"Clicks",0,impressions);
 const conversions=number(input.conversions,"Conversions",0,clicks);
 const revenue=number(input.revenue,"Revenue",0,1_000_000_000);
 const variants=experiment.variants.map((v,i)=>i===index?{...v,results:{spend,impressions,clicks,conversions,revenue,updatedAt:new Date(updatedAt).toISOString(),source:"manual" as const}}:v);
 return {...metadata,campaignExperiment:{...experiment,variants}};
}
export function assessCampaignExperiment(metadata:unknown) {
 const experiment=readCampaignExperiment(metadata);
 if(!experiment)return null;
 const results:CampaignExperimentResult[]=experiment.variants.map(variant=>{
  const r=variant.results,metrics={ctr:r.impressions?r.clicks/r.impressions*100:null,conversionRate:r.clicks?r.conversions/r.clicks*100:null,cpa:r.conversions?r.spend/r.conversions:null,roas:r.spend?r.revenue/r.spend:null};
  const enough=experiment.primaryMetric==="ctr"?r.impressions>=experiment.minimumImpressions:r.conversions>=experiment.minimumConversions;
  return {...variant,metrics,evidenceStatus:enough?"ready_for_comparison" as const:"insufficient_data" as const,isLeader:false};
 });
 const eligible=results.filter(x=>x.evidenceStatus==="ready_for_comparison"&&x.metrics[experiment.primaryMetric==="conversion_rate"?"conversionRate":experiment.primaryMetric]!==null);
 let leaderId:string|null=null;
 if(eligible.length){const key=experiment.primaryMetric==="conversion_rate"?"conversionRate":experiment.primaryMetric;eligible.sort((a,b)=>experiment.primaryMetric==="cpa"?Number(a.metrics[key])-Number(b.metrics[key]):Number(b.metrics[key])-Number(a.metrics[key]));leaderId=eligible[0].conceptId;}
 return {experiment,variants:results.map(x=>({...x,isLeader:x.conceptId===leaderId})),leaderConceptId:leaderId,leaderLabel:leaderId?results.find(x=>x.conceptId===leaderId)?.name??null:null,comparisonStatus:eligible.length>=2?"multiple_variants_ready":eligible.length===1?"one_variant_ready":"insufficient_data",statisticalSignificanceEstablished:false,providerTrackingConnected:false};
}
