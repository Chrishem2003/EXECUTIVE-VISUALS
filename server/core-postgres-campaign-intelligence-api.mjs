import {createHash,randomUUID} from "node:crypto";
import {CorePostgresPermissionError,WorkspaceRevisionConflictError} from "./core-postgres-project-repository.mjs";
import {recommendCampaignCreativeRoute} from "./campaign-margin-aware-routing.mjs";
import {validateCampaignCommercialEconomics} from "./campaign-commercial-economics.mjs";
import {parseCampaignPerformanceCsv} from "../src/core/campaign-performance-import.ts";
import {createCreativePerformanceSnapshot,analyzeCreativePerformance} from "../src/core/creative-performance-intelligence.ts";
import {buildCreativeExperimentPlans} from "../src/core/creative-experiment-protocol.ts";
import {evaluateCreativeExperimentOutcome} from "../src/core/creative-experiment-outcome.ts";
import {buildCreativeIntelligenceMemory} from "../src/core/creative-intelligence-memory.ts";
import {compileCreativeBriefIntelligence} from "../src/core/creative-brief-intelligence.ts";
import {compileCampaignProductionBlueprint} from "../src/core/campaign-production-director.ts";
import {createCampaignProductionTimeline} from "../src/core/campaign-production-timeline.ts";
import {auditCampaignShotQuality} from "../src/core/campaign-shot-quality-audit.ts";
import {resolveCampaignShotQualityPreflight} from "../src/core/campaign-shot-quality-preflight.ts";
import {compileCampaignDistributionPlan} from "../src/core/campaign-distribution-intelligence.ts";
import {compileCustomerDeliveryPackage,verifyCustomerDeliveryPackage} from "../src/core/customer-delivery-package.ts";

const response=(status,body)=>({status,body});
const errorResponse=(status,code,message,details={})=>response(status,{error:{code,message,...details}});
const isObject=value=>Boolean(value)&&typeof value==="object"&&!Array.isArray(value);
const clean=(value,max)=>typeof value==="string"&&value.trim().length>0&&value.length<=max?value.trim():null;
const digest=value=>createHash("sha256").update(JSON.stringify(value)).digest("hex");
const stableJson=value=>Array.isArray(value)?"["+value.map(stableJson).join(",")+"]":value&&typeof value==="object"?"{"+Object.keys(value).sort().map(key=>JSON.stringify(key)+":"+stableJson(value[key])).join(",")+"}":JSON.stringify(value);
const quoteDigest=value=>createHash("sha256").update(stableJson(value)).digest("hex");
function assessCreativeDNA(profile){
 const value=isObject(profile)?profile:{};
 const checks=[
  {key:"brandName",label:"Brand name",ready:typeof value.brandName==="string"&&value.brandName.trim().length>0},
  {key:"voice",label:"Brand voice",ready:isObject(value.voice)&&typeof value.voice.tone==="string"&&value.voice.tone.trim().length>0},
  {key:"colors",label:"Color palette",ready:Array.isArray(value.colors)&&value.colors.length>0&&value.colors.every(item=>isObject(item)&&typeof item.hex==="string"&&/^#[0-9a-fA-F]{6}$/.test(item.hex))},
  {key:"assetReferences",label:"Approved brand assets",ready:Array.isArray(value.assetReferences)&&value.assetReferences.length>0&&value.assetReferences.every(item=>isObject(item)&&typeof item.assetId==="string"&&item.assetId.trim().length>0)},
  {key:"typography",label:"Typography system",ready:Array.isArray(value.typography)&&value.typography.length>0},
  {key:"messaging",label:"Messaging pillars",ready:Array.isArray(value.messaging)&&value.messaging.length>0},
  {key:"restrictions",label:"Brand restrictions",ready:Array.isArray(value.restrictions)&&value.restrictions.length>0}
 ];
 const completed=checks.filter(item=>item.ready).length;
 return {assessmentVersion:1,profileDigest:quoteDigest(value),scorePercent:Math.round(completed/checks.length*100),status:completed===checks.length?"complete":"needs_attention",completedChecks:completed,totalChecks:checks.length,checks,missingFields:checks.filter(item=>!item.ready).map(item=>item.key),limitations:["Completeness is structural only; it does not establish legal rights, factual accuracy, visual similarity or subjective brand compliance.","A human brand owner must review the profile and generated work before publication."]};
}
const objectives=new Set(["awareness","traffic","leads","sales","engagement","app_installs"]);
const aspects=new Set(["9:16","1:1","16:9"]);
const platforms=new Set(["meta","instagram","facebook","tiktok","youtube","google","linkedin","snapchat","pinterest","other"]);
const header=["platform","campaign_id","variant_id","report_start","report_end","attribution_window_days","impressions","clicks","spend_usd","conversions","revenue_usd"];

function csvRows(source){
 if(typeof source!=="string"||Buffer.byteLength(source,"utf8")>512*1024)throw Object.assign(new TypeError("CSV must be text no larger than 512 KB."),{code:"PERFORMANCE_CSV_SIZE_INVALID"});
 const rows=[];let row=[],cell="",quoted=false;
 for(let i=0;i<source.length;i++){
  const ch=source[i];
  if(quoted){if(ch==='"'&&source[i+1]==='"'){cell+='"';i++;}else if(ch==='"')quoted=false;else cell+=ch;continue;}
  if(ch==='"'){if(cell.length)throw Object.assign(new TypeError("CSV quote placement is invalid."),{code:"PERFORMANCE_CSV_INVALID"});quoted=true;}
  else if(ch===","){row.push(cell);cell="";}
  else if(ch==="\n"||ch==="\r"){if(ch==="\r"&&source[i+1]==="\n")i++;row.push(cell);cell="";if(row.some(value=>value.trim()!==""))rows.push(row);row=[];}
  else cell+=ch;
 }
 if(quoted)throw Object.assign(new TypeError("CSV contains an unclosed quoted field."),{code:"PERFORMANCE_CSV_INVALID"});
 row.push(cell);if(row.some(value=>value.trim()!==""))rows.push(row);
 if(rows.length<2||rows.length>501)throw Object.assign(new TypeError("CSV must contain a header and between 1 and 500 data rows."),{code:"PERFORMANCE_CSV_ROWS_INVALID"});
 const actual=rows[0].map(value=>value.trim().toLowerCase());
 if(actual.length!==header.length||actual.some((value,index)=>value!==header[index]))throw Object.assign(new TypeError("CSV headers must exactly match the documented performance import schema."),{code:"PERFORMANCE_CSV_HEADERS_INVALID",requiredHeaders:header});
 return rows.slice(1).map((values,index)=>{
  if(values.length!==header.length)throw Object.assign(new TypeError("CSV row "+(index+2)+" has the wrong number of columns."),{code:"PERFORMANCE_CSV_ROW_INVALID"});
  return Object.fromEntries(header.map((key,column)=>[key,values[column].trim()]));
 });
}
function isoDate(value){const d=new Date(value);return Number.isFinite(d.getTime())&&/^\d{4}-\d{2}-\d{2}$/.test(value)&&d.toISOString().slice(0,10)===value?value:null;}
function numberCell(row,key,{integer=false,min=0,max=Number.MAX_SAFE_INTEGER}={}){
 const value=Number(row[key]);
 if(row[key]===""||!Number.isFinite(value)||value<min||value>max||(integer&&!Number.isSafeInteger(value)))return null;
 return value;
}
function campaignVariantReadiness({campaign,variant,state,document,now}){
 const blockers=[];
 const add=(code,message,resourceId=null)=>blockers.push({code,message,...(resourceId?{resourceId}:{})});
 const dna=isObject(document?.creativeDNA)?document.creativeDNA:{};
 const pinned=(Array.isArray(dna.versions)?dna.versions:[]).find(item=>item?.version===campaign.brandVersion&&item?.digest===campaign.brandDigest&&item?.status==="approved");
 if(!pinned)add("CAMPAIGN_BRAND_SNAPSHOT_STALE","The campaign's exact approved Creative DNA version and digest are no longer available.");
 if(variant.status!=="approved_for_production")add("CAMPAIGN_VARIANT_NOT_APPROVED","A project reviewer must approve this exact variant before requesting a production quote.",variant.id);
 const routing=(state.routingRecommendations||[]).filter(item=>item.campaignId===campaign.id&&item.variantId===variant.id&&item.brandVersion===campaign.brandVersion&&item.brandDigest===campaign.brandDigest).sort((a,b)=>String(b.createdAt||"").localeCompare(String(a.createdAt||""))).at(0)||null;
 if(!routing||routing.status!=="recommendation_only"||!routing.selected?.quoteId||routing.decisionStatus!=="selected")add("CAMPAIGN_ROUTING_RECOMMENDATION_REQUIRED","Create a current server-verified model recommendation for this approved variant.",variant.id);
 else if(!Number.isFinite(Date.parse(routing.selected.quoteExpiresAt))||Date.parse(routing.selected.quoteExpiresAt)<=now.getTime())add("CAMPAIGN_ROUTING_QUOTE_EXPIRED","The routing recommendation's provider quote has expired; calculate a fresh recommendation.",routing.id);
 const assurance=(state.assuranceReports||[]).filter(item=>item.campaignId===campaign.id&&item.variantId===variant.id&&item.brandVersion===campaign.brandVersion&&item.brandDigest===campaign.brandDigest).sort((a,b)=>String(b.createdAt||"").localeCompare(String(a.createdAt||""))).at(0)||null;
 if(!assurance)add("CAMPAIGN_CREATIVE_ASSURANCE_REQUIRED","Run creative assurance against this exact campaign variant and pinned brand snapshot.",variant.id);
 else if(assurance.status!=="ready_for_human_approval"||assurance.counts?.blocked>0)add("CAMPAIGN_CREATIVE_ASSURANCE_BLOCKED","The latest creative assurance report is not clear for human production approval.",assurance.id);
 const shotQuality=resolveCampaignShotQualityPreflight({campaign,state});
 if(!shotQuality.ready)add(shotQuality.blocker.code,shotQuality.blocker.message,shotQuality.reportId||campaign.id);
 const sourceAssetIds=Array.isArray(variant.spec?.sourceAssetIds)?[...new Set(variant.spec.sourceAssetIds.filter(value=>typeof value==="string"&&value.trim()))]:[];
 const sourceAssetRoles=Array.isArray(variant.spec?.sourceAssetRoles)?variant.spec.sourceAssetRoles:[];
 const roleAssetIds=sourceAssetRoles.map(item=>item?.assetId).filter(value=>typeof value==="string"&&value.trim());
 const keyframeTimes=sourceAssetRoles.filter(item=>item?.role==="keyframe").map(item=>item.at);
 const validRoleNames=new Set(["start_frame","source_video","keyframe"]);
 const typedRolesReady=sourceAssetIds.length===0||
  sourceAssetRoles.length===sourceAssetIds.length&&new Set(roleAssetIds).size===sourceAssetIds.length&&
  sourceAssetIds.every(assetId=>roleAssetIds.includes(assetId))&&
  sourceAssetRoles.every(item=>isObject(item)&&validRoleNames.has(item.role)&&
   (item.role==="keyframe"?Number.isFinite(item.at)&&item.at>=0&&item.at<=30:item.at===undefined))&&
  new Set(keyframeTimes).size===keyframeTimes.length;
 if(sourceAssetIds.length&&!typedRolesReady)add("CAMPAIGN_SOURCE_ASSET_ROLE_REQUIRED","Assign each approved source asset one valid provider input role and valid keyframe timestamp before requesting a production quote.",variant.id);
 const rightsReady=sourceAssetIds.every(assetId=>{const latest=(state.rightsPassports||[]).filter(item=>item.campaignId===campaign.id&&item.assetId===assetId).sort((a,b)=>String(b.createdAt||"").localeCompare(String(a.createdAt||""))).at(0);return Boolean(latest&&latest.status==="approved"&&(!latest.expiresAt||Number.isFinite(Date.parse(latest.expiresAt))&&Date.parse(latest.expiresAt)>now.getTime())&&latest.modelReleaseStatus!=="pending");});
 for(const assetId of sourceAssetIds){
  const passport=(state.rightsPassports||[]).filter(item=>item.campaignId===campaign.id&&item.assetId===assetId).sort((a,b)=>String(b.createdAt||"").localeCompare(String(a.createdAt||""))).at(0)||null;
  if(!passport){add("CAMPAIGN_ASSET_RIGHTS_PASSPORT_REQUIRED","Every source asset requires its own reviewed rights passport.",assetId);continue;}
  if(passport.status!=="approved")add("CAMPAIGN_ASSET_RIGHTS_NOT_APPROVED","The source asset rights passport has not been approved by an independent reviewer.",passport.id);
  if(passport.expiresAt&&(!Number.isFinite(Date.parse(passport.expiresAt))||Date.parse(passport.expiresAt)<=now.getTime()))add("CAMPAIGN_ASSET_RIGHTS_EXPIRED","The source asset rights passport has expired.",passport.id);
  if(passport.modelReleaseStatus==="pending")add("CAMPAIGN_ASSET_RELEASE_PENDING","A required model or talent release is still pending.",passport.id);
 }
 const routingReady=Boolean(routing&&routing.status==="recommendation_only"&&routing.selected?.quoteId&&routing.decisionStatus==="selected"&&Number.isFinite(Date.parse(routing.selected.quoteExpiresAt))&&Date.parse(routing.selected.quoteExpiresAt)>now.getTime());
 const assuranceReady=Boolean(assurance&&assurance.status==="ready_for_human_approval"&&!(assurance.counts?.blocked>0));
 return Object.freeze({campaignId:campaign.id,variantId:variant.id,readyForQuote:blockers.length===0,status:blockers.length===0?"preflight_passed":"blocked",blockers,checks:{brandSnapshot:Boolean(pinned),variantApproval:variant.status==="approved_for_production",routingRecommendation:routingReady,creativeAssurance:assuranceReady,sourceAssetRights:rightsReady,shotQualityAudit:shotQuality.ready},shotQualityAudit:{status:shotQuality.status,reportId:shotQuality.reportId,score:shotQuality.score,blockerCount:shotQuality.blockerCount,warningCount:shotQuality.warningCount},nextStep:blockers.length===0?"request_fresh_customer_quote":"resolve_blockers_and_rerun_preflight"});
}
function campaignProductionSnapshot({projectId,campaign,variant,state,document,routing,generatedAt}){
 const dna=isObject(document?.creativeDNA)?document.creativeDNA:{};
 const pinned=(Array.isArray(dna.versions)?dna.versions:[]).find(item=>item?.version===campaign.brandVersion&&item?.digest===campaign.brandDigest&&item?.status==="approved");
 const assurance=(state.assuranceReports||[]).filter(item=>item.campaignId===campaign.id&&item.variantId===variant.id&&item.brandVersion===campaign.brandVersion&&item.brandDigest===campaign.brandDigest).sort((a,b)=>String(b.createdAt||"").localeCompare(String(a.createdAt||""))).at(0)||null;
 const sourceAssetIds=Array.isArray(variant.spec?.sourceAssetIds)?[...new Set(variant.spec.sourceAssetIds.filter(value=>typeof value==="string"&&value.trim()))]:[];
 const rightsPassports=sourceAssetIds.map(assetId=>(state.rightsPassports||[]).filter(item=>item.campaignId===campaign.id&&item.assetId===assetId).sort((a,b)=>String(b.createdAt||"").localeCompare(String(a.createdAt||""))).at(0)).filter(Boolean);
 const snapshot={
  schemaVersion:1,
  scope:{projectId,campaignId:campaign.id,variantId:variant.id,brandVersion:campaign.brandVersion,brandDigest:campaign.brandDigest},
  generatedAt:generatedAt.toISOString(),
  campaign:{title:campaign.title,objective:campaign.objective,audience:campaign.audience||"",productOrService:campaign.productOrService||"",offer:campaign.offer||"",primaryCta:campaign.primaryCta||""},
  creativeDNA:{version:pinned?.version??null,digest:pinned?.digest??null,profile:pinned?.profile??null},
  variant:{id:variant.id,sequence:variant.sequence??null,status:variant.status,spec:variant.spec??{}},
  routing:{recommendationId:routing?.id??null,requirements:routing?.requirements??{},optimizeFor:routing?.optimizeFor??null,selected:routing?.selected??null},
  assurance:assurance?{id:assurance.id,status:assurance.status,counts:assurance.counts??{},checks:assurance.checks??[],createdAt:assurance.createdAt??null}:null,
  rightsPassports:rightsPassports.map(item=>({id:item.id,campaignId:item.campaignId,assetId:item.assetId,status:item.status,expiresAt:item.expiresAt??null,modelReleaseStatus:item.modelReleaseStatus??null,reviewedBy:item.reviewedBy??null,reviewedAt:item.reviewedAt??null,createdAt:item.createdAt??null}))
 };
 let encoded;
 try{encoded=JSON.stringify(snapshot);}catch{throw Object.assign(new TypeError("Campaign production evidence cannot be serialized."),{code:"CAMPAIGN_PRODUCTION_SNAPSHOT_INVALID"});}
 if(Buffer.byteLength(encoded,"utf8")>512*1024)throw Object.assign(new TypeError("Campaign production snapshot exceeds the 512 KB safety limit."),{code:"CAMPAIGN_PRODUCTION_SNAPSHOT_TOO_LARGE"});
 const immutable=JSON.parse(encoded);
 return {snapshot:immutable,hash:quoteDigest(immutable)};
}
function currentState(document){
 const value=isObject(document)?document:{};
 const raw=isObject(value.campaignIntelligence)?value.campaignIntelligence:{};
 return {document:value,state:{
  campaigns:Array.isArray(raw.campaigns)?raw.campaigns:[],
  reports:Array.isArray(raw.reports)?raw.reports:[],
  insights:Array.isArray(raw.insights)?raw.insights:[],
  approvedLearnings:Array.isArray(raw.approvedLearnings)?raw.approvedLearnings:[],
  assuranceReports:Array.isArray(raw.assuranceReports)?raw.assuranceReports:[],
  experiments:Array.isArray(raw.experiments)?raw.experiments:[],
  rightsPassports:Array.isArray(raw.rightsPassports)?raw.rightsPassports:[],
  routingRecommendations:Array.isArray(raw.routingRecommendations)?raw.routingRecommendations:[],
  commercialQuotes:Array.isArray(raw.commercialQuotes)?raw.commercialQuotes:[],
  commercialQuoteAcceptances:Array.isArray(raw.commercialQuoteAcceptances)?raw.commercialQuoteAcceptances:[],
  creativePerformanceReports:Array.isArray(raw.creativePerformanceReports)?raw.creativePerformanceReports:[],
  creativeExperimentPlans:Array.isArray(raw.creativeExperimentPlans)?raw.creativeExperimentPlans:[],
  creativeExperimentOutcomes:Array.isArray(raw.creativeExperimentOutcomes)?raw.creativeExperimentOutcomes:[],
  shotQualityAudits:Array.isArray(raw.shotQualityAudits)?raw.shotQualityAudits:[]
 }};
}
function combinations(axes,limit=100){
 const entries=Object.entries(axes);
 let requested=1;
 for(const [,values] of entries){
  requested*=values.length;
  if(requested>limit)throw Object.assign(new TypeError("Variant matrix exceeds the "+limit+"-variant safety limit."),{
   code:"CAMPAIGN_VARIANT_MATRIX_TOO_LARGE",maxVariants:limit,requestedVariants:requested
  });
 }
 const result=[{}];
 for(const [key,values] of entries){
  const next=new Array(result.length*values.length);
  let index=0;
  for(const item of result)for(const value of values)next[index++]={...item,[key]:value};
  result.splice(0,result.length,...next);
 }
 return result;
}
function metricSummary(rows){
 const impressions=rows.reduce((sum,row)=>sum+row.impressions,0);
 const clicks=rows.reduce((sum,row)=>sum+row.clicks,0);
 const spend=rows.reduce((sum,row)=>sum+row.spendUsd,0);
 const conversions=rows.reduce((sum,row)=>sum+row.conversions,0);
 const revenue=rows.reduce((sum,row)=>sum+row.revenueUsd,0);
 const revenueAfterMediaSpend=revenue-spend;
 return {impressions,clicks,spendUsd:Number(spend.toFixed(4)),conversions,revenueUsd:Number(revenue.toFixed(4)),
  revenueAfterMediaSpendUsd:Number(revenueAfterMediaSpend.toFixed(4)),
  revenueAfterMediaSpendMarginBps:revenue>0?Math.floor(revenueAfterMediaSpend/revenue*10000):null,
  ctr:impressions?clicks/impressions:null,cpc:clicks?spend/clicks:null,cpm:impressions?spend/impressions*1000:null,
  conversionRate:clicks?conversions/clicks:null,cpa:conversions?spend/conversions:null,roas:spend?revenue/spend:null};
}
function creativeFatigueAnalysis(campaign,reports,generatedAt){
 const groups=new Map(),excluded=[];
 for(const report of reports.filter(item=>item.campaignId===campaign.id)){
  for(const row of report.rows||[]){
   const key=[row.platform,row.variantId,row.attributionWindowDays].join("|");
   const period=[row.reportStart,row.reportEnd].join("|");
   const group=groups.get(key)||{platform:row.platform,variantId:row.variantId,attributionWindowDays:row.attributionWindowDays,periods:new Map()};
   const prior=group.periods.get(period);
   if(prior){if(prior.reportId===report.id)prior.rows.push(row);else prior.duplicate=true;}else group.periods.set(period,{start:row.reportStart,end:row.reportEnd,rows:[row],reportId:report.id,duplicate:false});
   groups.set(key,group);
  }
 }
 const signals=[];
 for(const group of groups.values()){
  const periods=[...group.periods.values()].sort((a,b)=>a.start.localeCompare(b.start));
  const duplicate=periods.some(item=>item.duplicate);
  const days=periods.map(item=>(Date.parse(item.end+"T00:00:00Z")-Date.parse(item.start+"T00:00:00Z"))/86400000+1);
  const comparable=days.every(value=>Number.isSafeInteger(value)&&value===days[0])&&periods.every((item,index)=>index===0||item.start>periods[index-1].end);
  if(duplicate||!comparable){excluded.push({platform:group.platform,variantId:group.variantId,reason:duplicate?"duplicate_period":"overlapping_or_unequal_periods"});continue;}
  if(periods.length<4){excluded.push({platform:group.platform,variantId:group.variantId,reason:"four_comparable_periods_required"});continue;}
  const baselineRows=periods.slice(0,2).flatMap(item=>item.rows),recentRows=periods.slice(-2).flatMap(item=>item.rows);
  const baseline=metricSummary(baselineRows),recent=metricSummary(recentRows);
  if(baseline.impressions<1000||recent.impressions<1000){excluded.push({platform:group.platform,variantId:group.variantId,reason:"minimum_1000_impressions_per_comparison_window"});continue;}
  const focus=campaign.objective==="awareness"||campaign.objective==="engagement"?["ctr","cpm"]:campaign.objective==="traffic"?["ctr","cpc"]:["cpa","roas","conversionRate"];
  const thresholds={ctr:15,cpc:20,cpm:20,cpa:20,roas:20,conversionRate:20};
  const lowerIsWorse=new Set(["ctr","roas","conversionRate"]);
  const changes=focus.flatMap(metric=>{
   const before=baseline[metric],after=recent[metric];
   if(!Number.isFinite(before)||!Number.isFinite(after)||before<=0)return[];
   const deltaPercent=(after-before)/before*100;
   const deterioration=lowerIsWorse.has(metric)?-deltaPercent:deltaPercent;
   return [{metric,baseline:Number(before.toFixed(6)),recent:Number(after.toFixed(6)),changePercent:Number(deltaPercent.toFixed(2)),deteriorationPercent:Number(deterioration.toFixed(2)),thresholdPercent:thresholds[metric],triggered:deterioration>=thresholds[metric]}];
  });
  if(!changes.length){excluded.push({platform:group.platform,variantId:group.variantId,reason:"objective_metrics_unavailable"});continue;}
  const triggered=changes.filter(item=>item.triggered);
  const worst=triggered.reduce((max,item)=>Math.max(max,item.deteriorationPercent),0);
  const status=triggered.length>=2||worst>=35?"high":triggered.length===1?"watch":"stable";
  signals.push({campaignId:campaign.id,variantId:group.variantId,platform:group.platform,attributionWindowDays:group.attributionWindowDays,periodCount:periods.length,baselinePeriod:{start:periods[0].start,end:periods[1].end},recentPeriod:{start:periods.at(-2).start,end:periods.at(-1).end},baseline,recent,changes,status,confidence:periods.length>=6&&baseline.impressions+recent.impressions>=10000?"strong_directional":"directional",recommendation:status==="high"?"Prioritize a controlled creative refresh and review audience, placement and offer changes before increasing spend.":status==="watch"?"Prepare a new creative hypothesis and monitor the next comparable reporting window.":"No configured fatigue threshold was crossed; continue monitoring with comparable reporting windows."});
 }
 const order={high:0,watch:1,stable:2};
 signals.sort((a,b)=>order[a.status]-order[b.status]||b.periodCount-a.periodCount);
 return {campaignId:campaign.id,objective:campaign.objective,signals,summary:{high:signals.filter(item=>item.status==="high").length,watch:signals.filter(item=>item.status==="watch").length,stable:signals.filter(item=>item.status==="stable").length,excluded:excluded.length},excluded,generatedAt,limitations:["Directional comparisons only; no statistical significance or causal inference is calculated.","Four non-overlapping, equal-length periods and at least 1,000 impressions in each comparison window are required.","The first two periods are compared with the latest two; changes in audience, placement, budget, attribution or seasonality can explain movement.","A fatigue signal is a review prompt, not permission to change budgets, regenerate assets, publish or spend."]};
}
function evidenceConfidence(metrics,objective){
 if(["sales","leads","app_installs"].includes(objective)){
  if(metrics.impressions>=10000&&metrics.clicks>=100&&metrics.conversions>=30)return "high";
  if(metrics.impressions>=1000&&metrics.clicks>=30&&metrics.conversions>=5)return "medium";
  return "low";
 }
 if(metrics.impressions>=10000&&metrics.clicks>=100)return "high";
 if(metrics.impressions>=1000&&metrics.clicks>=30)return "medium";
 return "low";
}
function createInsights(campaign,report,variants,idFactory){
 const cohorts=new Map();
 for(const row of report.rows){
  const key=[row.variantId,row.platform,row.attributionWindowDays,row.reportStart,row.reportEnd].join("|");
  const cohort=cohorts.get(key)||{variantId:row.variantId,platform:row.platform,
   attributionWindowDays:row.attributionWindowDays,reportStart:row.reportStart,reportEnd:row.reportEnd,rows:[]};
  cohort.rows.push(row);cohorts.set(key,cohort);
 }
 return [...cohorts.values()].map(cohort=>{
  const {variantId,platform,attributionWindowDays,reportStart,reportEnd,rows}=cohort;
  const metrics=metricSummary(rows),confidence=evidenceConfidence(metrics,campaign.objective);
  const metric=campaign.objective==="awareness"||campaign.objective==="engagement"?"ctr":campaign.objective==="traffic"?"cpc":"cpa";
  const value=metrics[metric];
  const variant=(variants||[]).find(item=>item.id===variantId);
  const creativeElements=variant?Object.fromEntries(["hooks","offers","ctas","locales","durationsSec","aspectRatios"].filter(key=>variant.spec?.[key]!==undefined).map(key=>[key,variant.spec[key]])):{};
  return {id:idFactory(),campaignId:campaign.id,reportId:report.id,variantId,metric,value,creativeElements,
   cohort:{platform,attributionWindowDays,reportingPeriod:{start:reportStart,end:reportEnd}},
   confidence,metrics,evidenceRows:rows.length,
   status:confidence==="low"?"insufficient_evidence":"pending_approval",
   caveat:"Observational evidence only. Evidence is isolated by platform, attribution window and reporting period; this is not proof of causality or statistical significance. Revenue after paid media spend is not net profit and excludes creative/provider costs, fees, taxes, refunds and operating expenses.",
   createdAt:report.importedAt};
 });
}

export function createCorePostgresCampaignIntelligenceApi({repository,idFactory=randomUUID,clock=()=>new Date(),resolveRoutingCandidates,admitCampaignQuote,resolveProductionAdmissionReadiness,createDeliveryHandoff,deliveryGrantStore}={}){
 return Object.freeze({async handle({method,path,user,readJson}){
  const grantListMatch=path.match(/^\/api\/core-postgres\/projects\/([^/]+)\/delivery-grants$/);
  if(grantListMatch){
   if(method!=="GET")return errorResponse(405,"DELIVERY_GRANT_METHOD_INVALID","Use GET to list customer delivery grants.");
   if(!user?.id)return errorResponse(401,"AUTH_REQUIRED","Sign in to view customer delivery grants.");
   if(!deliveryGrantStore?.list)return errorResponse(503,"DELIVERY_GRANT_STORE_UNAVAILABLE","Durable customer delivery grants are not configured.");
   let projectId;try{projectId=decodeURIComponent(grantListMatch[1]);}catch{return errorResponse(400,"DELIVERY_GRANT_PATH_INVALID","Delivery grant project path is invalid.");}
   try{
    const project=await repository.getProject(user.id,projectId);if(!project)return errorResponse(404,"PROJECT_NOT_FOUND","Project not found.");
    const role=await repository.getProjectAccessRole(user.id,projectId);if(role!=="owner")return errorResponse(403,"DELIVERY_GRANT_OWNER_REQUIRED","Only the project owner can view customer delivery grants.");
    const items=await deliveryGrantStore.list({ownerId:user.id,projectId,limit:50});
    return response(200,{items,projectId});
   }catch(error){return errorResponse(503,error?.code||"DELIVERY_GRANT_LIST_FAILED","Customer delivery grants could not be loaded.");}
  }
  const grantMatch=path.match(/^\/api\/core-postgres\/projects\/([^/]+)\/delivery-grants\/([^/]+)\/revoke$/);
  if(grantMatch){
   if(method!=="POST")return errorResponse(405,"DELIVERY_GRANT_METHOD_INVALID","Use POST to revoke a customer delivery grant.");
   if(!user?.id)return errorResponse(401,"AUTH_REQUIRED","Sign in to revoke a customer delivery grant.");
   if(!deliveryGrantStore)return errorResponse(503,"DELIVERY_GRANT_STORE_UNAVAILABLE","Durable customer delivery grants are not configured.");
   let projectId,grantId;try{projectId=decodeURIComponent(grantMatch[1]);grantId=decodeURIComponent(grantMatch[2]);}catch{return errorResponse(400,"DELIVERY_GRANT_PATH_INVALID","Delivery grant path is invalid.");}
   try{
    const project=await repository.getProject(user.id,projectId);if(!project)return errorResponse(404,"PROJECT_NOT_FOUND","Project not found.");
    const role=await repository.getProjectAccessRole(user.id,projectId);if(role!=="owner")return errorResponse(403,"DELIVERY_GRANT_OWNER_REQUIRED","Only the project owner can revoke customer delivery grants.");
    const result=await deliveryGrantStore.revoke({grantId,ownerId:user.id,projectId,actorId:user.id});
    return response(result.revoked?200:404,{...result,projectId});
   }catch(error){return errorResponse(503,error?.code||"DELIVERY_GRANT_REVOKE_FAILED","Customer delivery grant revocation could not be completed.");}
  }
  const match=path.match(/^\/api\/core-postgres\/projects\/([^/]+)\/campaigns(?:\/([^/]+)(?:\/(variants|reviews|performance\/import|creative-performance|creative-experiments|insights|export|assurance|fatigue|experiments|rights|routing|readiness|quotes|production-blueprint|production-timeline|distribution-plan|delivery-package)(?:\/([^/]+)\/(approve|review|accept|outcome|signoff|handoff))?)?)?$/);
  if(!match)return null;
  if(!repository)return errorResponse(503,"CAMPAIGN_INTELLIGENCE_DISABLED","Campaign intelligence requires the isolated PostgreSQL project workspace.");
  if(!user?.id)return errorResponse(401,"AUTH_REQUIRED","Sign in to manage campaign intelligence.");
  let projectId,campaignId,childId;
  try{projectId=decodeURIComponent(match[1]);campaignId=match[2]?decodeURIComponent(match[2]):null;childId=match[4]?decodeURIComponent(match[4]):null;}
  catch{return errorResponse(400,"CAMPAIGN_PATH_INVALID","Campaign path identifier is invalid.");}
  if(!projectId||projectId.length>256||campaignId?.length>256||childId?.length>256)return errorResponse(400,"CAMPAIGN_PATH_INVALID","Campaign path identifier is invalid.");
  const action=match[3]||null,subaction=match[5]||null,approval=subaction==="approve",rightsReview=action==="rights"&&subaction==="review",deliverySignoff=action==="delivery-package"&&subaction==="signoff",deliveryHandoff=action==="delivery-package"&&subaction==="handoff";
  try{
   if(!await repository.getProject(user.id,projectId))return errorResponse(404,"PROJECT_NOT_FOUND","Project not found.");
   const role=await repository.getProjectAccessRole(user.id,projectId);
   const canEdit=["owner","editor"].includes(role);
   if(method==="GET"&&campaignId===null){
    const workspace=await repository.readWorkspaceDocument(user.id,projectId),state=currentState(workspace?.document);
    const campaigns=state.state.campaigns.slice(-50).map(c=>({...c,variantCount:(c.variants||[]).length,variants:(c.variants||[]).slice(-100).map(({id,sequence,status,spec})=>({id,sequence,status,spec})),reviewEvents:(c.reviewEvents||[]).slice(-100)}));
    const creativeMemory=buildCreativeIntelligenceMemory({approvedLearnings:state.state.approvedLearnings,now:clock().toISOString()});
    return response(200,{projectId,campaigns,approvedLearnings:state.state.approvedLearnings.slice(-1000),creativeMemory,insights:state.state.insights.slice(-500),assuranceReports:state.state.assuranceReports.slice(-100),experiments:state.state.experiments.slice(-500),rightsPassports:state.state.rightsPassports.slice(-500),workspaceRevision:workspace?.revision??0});
   }
   if(method!=="GET"&&!canEdit&&!rightsReview&&!deliverySignoff&&!deliveryHandoff)return errorResponse(403,"PROJECT_EDIT_REQUIRED","Project owner or editor access is required for this campaign action.");
   if(rightsReview&&!["owner","reviewer"].includes(role))return errorResponse(403,"RIGHTS_REVIEW_ROLE_REQUIRED","Project owner or reviewer access is required to review an asset rights passport.");
   if(deliverySignoff&&!["owner","reviewer"].includes(role))return errorResponse(403,"DELIVERY_SIGNOFF_ROLE_REQUIRED","Project owner or reviewer access is required to sign off a customer delivery package.");
   if(deliveryHandoff&&!["owner","reviewer"].includes(role))return errorResponse(403,"DELIVERY_HANDOFF_ROLE_REQUIRED","Project owner or reviewer access is required to issue a customer delivery handoff.");
   if(deliveryHandoff&&typeof createDeliveryHandoff!=="function")return errorResponse(503,"DELIVERY_HANDOFF_UNAVAILABLE","Private customer delivery handoff is not configured for this environment.");
   if(approval&&role!=="owner")return errorResponse(403,"CAMPAIGN_LEARNING_OWNER_APPROVAL_REQUIRED","Only the project owner can approve a reusable performance learning.");
   const body=method==="GET"?{}:await readJson();
   if(method!=="GET"&&(!isObject(body)||!Number.isSafeInteger(body.expectedWorkspaceRevision)||body.expectedWorkspaceRevision<0))return errorResponse(400,"WORKSPACE_REVISION_REQUIRED","Provide the workspace revision you last read.");
   const workspace=await repository.readWorkspaceDocument(user.id,projectId),current=workspace?.revision??0;
   const snapshot=currentState(workspace?.document);
   const state=snapshot.state;
   if(method!=="GET"&&body.expectedWorkspaceRevision!==current&&!(method==="POST"&&((action==="experiments"||action==="rights")&&!rightsReview||(action==="creative-experiments"&&subaction==="outcome"))))return errorResponse(409,"WORKSPACE_REVISION_CONFLICT","The project workspace changed. Reload before continuing.",{currentRevision:current});
   const save=async(next)=>repository.saveWorkspaceDocument(user.id,projectId,{...snapshot.document,campaignIntelligence:next},current);
   if(campaignId===null){
    if(method==="GET")return response(200,{projectId,campaigns:state.campaigns,workspaceRevision:current});
    if(method!=="POST"||action)return errorResponse(405,"METHOD_NOT_ALLOWED","Use POST to create a campaign.");
    const title=clean(body.title,160),objective=String(body.objective||"");
    const brandVersion=Number(body.brandVersion);
    if(!title||!objectives.has(objective)||!Number.isSafeInteger(brandVersion)||brandVersion<1)return errorResponse(400,"CAMPAIGN_BRIEF_INVALID","Provide a title, supported objective and pinned approved Creative DNA version.");
    const dna=isObject(snapshot.document.creativeDNA)?snapshot.document.creativeDNA:{};
    const pinned=(Array.isArray(dna.versions)?dna.versions:[]).find(v=>v.version===brandVersion&&v.status==="approved");
    if(state.campaigns.length>=200)return errorResponse(409,"CAMPAIGN_LIMIT_REACHED","A project is limited to 200 persistent campaigns.");
    if(!pinned)return errorResponse(409,"CAMPAIGN_BRAND_VERSION_NOT_APPROVED","Campaigns must pin an existing approved Creative DNA version.");
    const audience=clean(body.audience,500)||"",product=clean(body.productOrService,300)||"",offer=clean(body.offer,300)||"",primaryCta=clean(body.primaryCta,120)||"";
    const brandProfileAssessment=assessCreativeDNA(pinned.profile);
    const creativeMemory=buildCreativeIntelligenceMemory({approvedLearnings:state.approvedLearnings,now:clock().toISOString()});
    const campaignBase={title,objective,audience,productOrService:product,offer,primaryCta,brandVersion,brandDigest:pinned.digest,brandProfileAssessment,inheritedLearningIds:creativeMemory.entries.map(item=>item.id),inheritedLearnings:creativeMemory.entries.slice(0,20).map(item=>({id:item.id,metric:item.learning.metric,value:item.learning.value,confidence:item.learning.confidence,creativeElements:item.learning.creativeElements,caveat:item.guidance,source:item.source,expiresAt:item.expiresAt}))};
    const creativeStrategy=compileCreativeBriefIntelligence({campaign:campaignBase,creativeMemory:creativeMemory.entries,now:clock().toISOString()});
    const campaign={id:idFactory(),...campaignBase,creativeStrategy,
     status:"draft",createdBy:user.id,createdAt:clock().toISOString(),variants:[],reviewEvents:[],performanceReportIds:[],approvedLearningIds:[]};
    const saved=await save({...state,campaigns:[...state.campaigns,campaign]});
    return response(201,{campaign,workspaceRevision:saved.revision});
   }
   const campaign=state.campaigns.find(item=>item.id===campaignId);
   if(!campaign)return errorResponse(404,"CAMPAIGN_NOT_FOUND","Campaign not found.");
   if(action==="production-blueprint"&&method==="GET")return response(200,{campaignId,productionBlueprint:campaign.productionBlueprint||null,workspaceRevision:current});
   if(action==="production-blueprint"&&method==="POST"){
    const dna=isObject(snapshot.document.creativeDNA)?snapshot.document.creativeDNA:{};
    const pinned=(Array.isArray(dna.versions)?dna.versions:[]).find(item=>item?.version===campaign.brandVersion&&item?.digest===campaign.brandDigest&&item?.status==="approved");
    if(!pinned)return errorResponse(409,"CAMPAIGN_BRAND_SNAPSHOT_STALE","The exact approved Creative DNA snapshot pinned to this campaign is unavailable.");
    const inputDigest=quoteDigest({campaign:{id:campaign.id,title:campaign.title,objective:campaign.objective,audience:campaign.audience,productOrService:campaign.productOrService,offer:campaign.offer,primaryCta:campaign.primaryCta,creativeStrategy:campaign.creativeStrategy},brandVersion:campaign.brandVersion,brandDigest:campaign.brandDigest});
    if(campaign.productionBlueprint?.inputDigest===inputDigest)return response(200,{campaignId,productionBlueprint:campaign.productionBlueprint,workspaceRevision:current,unchanged:true,providerCalls:0,creditsReserved:0,creditsDeducted:0,published:false});
    let productionBlueprint;
    try{
     productionBlueprint={...compileCampaignProductionBlueprint({campaign,brandProfile:pinned.profile,generatedAt:clock().toISOString(),blueprintId:idFactory()}),inputDigest};
    }catch(error){return errorResponse(409,"CAMPAIGN_PRODUCTION_BLUEPRINT_INVALID","The campaign brief could not be compiled into a production blueprint.",{reason:error?.message||"Invalid campaign brief."});}
    const updated={...campaign,productionBlueprint,updatedAt:clock().toISOString()};
    const saved=await save({...state,campaigns:state.campaigns.map(item=>item.id===campaignId?updated:item)});
    return response(201,{campaignId,productionBlueprint,workspaceRevision:saved.revision,unchanged:false,providerCalls:0,creditsReserved:0,creditsDeducted:0,published:false});
   }
   if(action==="shot-quality-audit"&&method==="GET"){
    const reports=state.shotQualityAudits.filter(item=>item.campaignId===campaignId);
    const latest=reports.filter(item=>item.blueprintId===campaign.productionBlueprint?.id&&item.blueprintDigest===campaign.productionBlueprint?.inputDigest).at(-1)||null;
    return response(200,{campaignId,shotQualityAudit:latest,workspaceRevision:current});
   }
   if(action==="shot-quality-audit"&&method==="POST"){
    const blueprint=campaign.productionBlueprint;
    if(!isObject(blueprint))return errorResponse(409,"CAMPAIGN_PRODUCTION_BLUEPRINT_REQUIRED","Build a campaign storyboard before running its shot quality audit.");
    const existing=state.shotQualityAudits.find(item=>item.campaignId===campaignId&&item.blueprintId===blueprint.id&&item.blueprintDigest===blueprint.inputDigest);
    if(existing)return response(200,{campaignId,shotQualityAudit:existing,workspaceRevision:current,unchanged:true,providerCalls:0,creditsReserved:0,creditsDeducted:0,published:false});
    let report;
    try{report={id:idFactory(),...auditCampaignShotQuality(blueprint,clock().toISOString())};}
    catch(error){return errorResponse(409,"CAMPAIGN_SHOT_QUALITY_AUDIT_INVALID","The campaign storyboard cannot be audited.",{reason:error?.message||"Invalid campaign blueprint."});}
    const saved=await save({...state,shotQualityAudits:[...state.shotQualityAudits,report]});
    return response(201,{campaignId,shotQualityAudit:report,workspaceRevision:saved.revision,unchanged:false,providerCalls:0,creditsReserved:0,creditsDeducted:0,published:false});
   }
   if(action==="distribution-plan"&&method==="GET")return response(200,{campaignId,distributionPlan:campaign.distributionPlan||null,workspaceRevision:current});
   if(action==="distribution-plan"&&method==="POST"){
    const blueprint=campaign.productionBlueprint;
    if(!isObject(blueprint))return errorResponse(409,"CAMPAIGN_PRODUCTION_BLUEPRINT_REQUIRED","Build a campaign storyboard before compiling channel distribution.");
    const channels=Array.isArray(body.channels)?body.channels:[];
    const prior=campaign.distributionPlan;
    if(isObject(prior)&&prior.blueprintId===blueprint.id&&prior.blueprintDigest===blueprint.inputDigest&&Array.isArray(prior.items)&&prior.items.length===channels.length&&prior.items.every((item,index)=>item.channel===channels[index]))
     return response(200,{campaignId,distributionPlan:prior,workspaceRevision:current,unchanged:true,providerCalls:0,creditsReserved:0,creditsDeducted:0,published:false});
    let distributionPlan;
    try{distributionPlan=await compileCampaignDistributionPlan({id:idFactory(),campaign,blueprint,channels,createdAt:clock().toISOString()});}
    catch(error){return errorResponse(400,"CAMPAIGN_DISTRIBUTION_PLAN_INVALID","The requested channel distribution plan is invalid.",{reason:error?.message||"Invalid distribution plan."});}
    const updated={...campaign,distributionPlan,updatedAt:clock().toISOString()};
    const saved=await save({...state,campaigns:state.campaigns.map(item=>item.id===campaignId?updated:item)});
    return response(201,{campaignId,distributionPlan,workspaceRevision:saved.revision,unchanged:false,providerCalls:0,creditsReserved:0,creditsDeducted:0,published:false});
   }
   if(action==="delivery-package"&&method==="GET")return response(200,{campaignId,deliveryPackages:Array.isArray(campaign.deliveryPackages)?campaign.deliveryPackages:[],workspaceRevision:current});
   if(action==="delivery-package"&&method==="POST"&&!subaction){
    const plan=campaign.distributionPlan;
    if(!isObject(plan))return errorResponse(409,"CAMPAIGN_DISTRIBUTION_PLAN_REQUIRED","Compile a channel distribution plan before creating a customer delivery package.");
    const marketKey=typeof body.market==="string"?body.market.trim():"",localeKey=typeof body.locale==="string"?body.locale.trim():"";
    if(!isObject(campaign.productionBlueprint)||plan.blueprintId!==campaign.productionBlueprint.id||plan.blueprintDigest!==campaign.productionBlueprint.inputDigest)return errorResponse(409,"CAMPAIGN_DISTRIBUTION_PLAN_STALE","Rebuild channel distribution from the current campaign storyboard before packaging delivery.");
    const prior=(Array.isArray(campaign.deliveryPackages)?campaign.deliveryPackages:[]).find(item=>item.distributionPlanId===plan.id&&item.market===marketKey&&item.locale===localeKey);
    if(prior)return response(200,{campaignId,deliveryPackage:prior,workspaceRevision:current,unchanged:true,providerCalls:0,creditsReserved:0,creditsDeducted:0,published:false});
    let deliveryPackage;
    try{deliveryPackage=await compileCustomerDeliveryPackage({id:idFactory(),campaign,distributionPlan:plan,market:body.market,locale:body.locale,createdAt:clock().toISOString()});}
    catch(error){return errorResponse(400,"CUSTOMER_DELIVERY_PACKAGE_INVALID","The customer delivery package request is invalid.",{reason:error?.message||"Invalid delivery package."});}
    const updated={...campaign,deliveryPackages:[...(Array.isArray(campaign.deliveryPackages)?campaign.deliveryPackages:[]),deliveryPackage],updatedAt:clock().toISOString()};
    const saved=await save({...state,campaigns:state.campaigns.map(item=>item.id===campaignId?updated:item)});
    return response(201,{campaignId,deliveryPackage,workspaceRevision:saved.revision,unchanged:false,providerCalls:0,creditsReserved:0,creditsDeducted:0,published:false});
   }
   if(action==="delivery-package"&&subaction==="signoff"&&method==="POST"){
    const packages=Array.isArray(campaign.deliveryPackages)?campaign.deliveryPackages:[];
    const deliveryPackage=packages.find(item=>item.id===childId);
    if(!deliveryPackage)return errorResponse(404,"DELIVERY_PACKAGE_NOT_FOUND","Customer delivery package not found.");
    const currentPlan=campaign.distributionPlan;
    if(!isObject(currentPlan)||currentPlan.id!==deliveryPackage.distributionPlanId||!isObject(campaign.productionBlueprint)||currentPlan.blueprintId!==campaign.productionBlueprint.id||currentPlan.blueprintDigest!==campaign.productionBlueprint.inputDigest)return errorResponse(409,"DELIVERY_PACKAGE_STALE","The campaign blueprint or channel distribution plan changed after this delivery package was compiled. Rebuild the package before sign-off.");
    const integrity=await verifyCustomerDeliveryPackage({deliveryPackage,campaign,distributionPlan:currentPlan});
    if(!integrity.valid)return errorResponse(409,"DELIVERY_PACKAGE_INTEGRITY_FAILED","The delivery package manifest or review evidence no longer matches its approved source.",{reason:integrity.reason});
    if(deliveryPackage.status==="approved_for_delivery")return response(200,{campaignId,deliveryPackage,workspaceRevision:current,unchanged:true,integrityVerified:true});
    const note=clean(body.note,1000);
    if(body.checklistConfirmed!==true)return errorResponse(400,"DELIVERY_CHECKLIST_CONFIRMATION_REQUIRED","Confirm that every delivery review checklist item has been completed.");
    if(!note)return errorResponse(400,"DELIVERY_SIGNOFF_NOTE_REQUIRED","A reviewer sign-off note is required.");
    const signedAt=clock().toISOString();
    const updatedPackage={...deliveryPackage,status:"approved_for_delivery",review:{...deliveryPackage.review,status:"approved_for_delivery",signoffs:[...deliveryPackage.review.signoffs,{reviewerId:user.id,decision:"approved_for_delivery",note,createdAt:signedAt}]}};
    const updatedCampaign={...campaign,deliveryPackages:packages.map(item=>item.id===childId?updatedPackage:item),updatedAt:signedAt};
    const saved=await save({...state,campaigns:state.campaigns.map(item=>item.id===campaignId?updatedCampaign:item)});
    return response(200,{campaignId,deliveryPackage:updatedPackage,workspaceRevision:saved.revision,unchanged:false,integrityVerified:true,providerCalls:0,creditsReserved:0,creditsDeducted:0,published:false});
   }
   if(action==="delivery-package"&&subaction==="handoff"&&method==="POST"){
    const packages=Array.isArray(campaign.deliveryPackages)?campaign.deliveryPackages:[];
    const deliveryPackage=packages.find(item=>item.id===childId);
    if(!deliveryPackage)return errorResponse(404,"DELIVERY_PACKAGE_NOT_FOUND","Customer delivery package not found.");
    const currentPlan=campaign.distributionPlan;
    if(!isObject(currentPlan)||currentPlan.id!==deliveryPackage.distributionPlanId||!isObject(campaign.productionBlueprint)||currentPlan.blueprintId!==campaign.productionBlueprint.id||currentPlan.blueprintDigest!==campaign.productionBlueprint.inputDigest)return errorResponse(409,"DELIVERY_PACKAGE_STALE","The campaign blueprint or distribution plan changed after this package was compiled.");
    if(deliveryPackage.status!=="approved_for_delivery")return errorResponse(409,"DELIVERY_HANDOFF_SIGNOFF_REQUIRED","A reviewer must approve the delivery package before customer handoff.");
    try{
     const handoff=await createDeliveryHandoff({ownerId:user.id,projectId,deliveryPackage,campaign,distributionPlan:currentPlan,assetBindings:body.assetBindings,expiresInSeconds:body.expiresInSeconds,recipientEmail:body.recipientEmail,idempotencyKey:body.idempotencyKey});
     return response(200,{campaignId,deliveryPackageId:childId,handoff,workspaceRevision:current,unchanged:false});
    }catch(error){
     const code=String(error?.code||"DELIVERY_HANDOFF_FAILED");
     const status=code.includes("ROLE")||code.includes("ACCESS_DENIED")?403:code.includes("NOT_FOUND")?404:code.includes("UNAVAILABLE")?503:code.includes("TTL")||code.includes("SCOPE")||code.includes("BINDING")||code.includes("SIGNOFF")||code.includes("RIGHTS")||code.includes("CONSENT")||code.includes("QC")||code.includes("INVALID")||code.includes("MISMATCH")?409:502;
     return errorResponse(status,code,"The customer handoff could not be issued. No media was published and no credits were charged.");
    }
   }
   if(action==="production-timeline"&&method==="GET"){
    const timelineId=campaign.productionTimeline?.timelineId||null;
    const timeline=timelineId&&isObject(snapshot.document.timelineDocuments)?snapshot.document.timelineDocuments[timelineId]||null:null;
    return response(200,{campaignId,productionTimeline:timeline?{...campaign.productionTimeline,timeline}:null,workspaceRevision:current});
   }
   if(action==="production-timeline"&&method==="POST"){
    const timelineDocuments=isObject(snapshot.document.timelineDocuments)?snapshot.document.timelineDocuments:{};
    if(typeof body.cloudTimelineId==="string"){
     const cloudTimelineId=body.cloudTimelineId.trim();
     if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(cloudTimelineId))return errorResponse(400,"CLOUD_TIMELINE_ID_INVALID","A valid saved cloud timeline ID is required.");
     const prior=campaign.productionTimeline;
     if(!isObject(prior)||typeof prior.timelineId!=="string"||!isObject(timelineDocuments[prior.timelineId]))return errorResponse(409,"CAMPAIGN_TIMELINE_NOT_CREATED","Create the campaign timeline before binding its cloud timeline receipt.");
     if(!isObject(campaign.productionBlueprint)||prior.blueprintId!==campaign.productionBlueprint.id||prior.inputDigest!==campaign.productionBlueprint.inputDigest)return errorResponse(409,"CAMPAIGN_PRODUCTION_BLUEPRINT_STALE","The campaign blueprint changed before the cloud timeline receipt could be bound.");
     if(prior.cloudTimelineId===cloudTimelineId)return response(200,{campaignId,productionTimeline:{...prior,timeline:timelineDocuments[prior.timelineId]},workspaceRevision:current,unchanged:true});
     const updatedCampaign={...campaign,productionTimeline:{...prior,cloudTimelineId,cloudLinkedAt:clock().toISOString()},updatedAt:clock().toISOString()};
     const nextDocument={...snapshot.document,campaignIntelligence:{...state,campaigns:state.campaigns.map(item=>item.id===campaignId?updatedCampaign:item)}};
     const saved=await repository.saveWorkspaceDocument(user.id,projectId,nextDocument,current);
     return response(200,{campaignId,productionTimeline:{...updatedCampaign.productionTimeline,timeline:saved.document.timelineDocuments[prior.timelineId]},workspaceRevision:saved.revision,unchanged:false});
    }
    const blueprint=campaign.productionBlueprint;
    if(!isObject(blueprint))return errorResponse(409,"CAMPAIGN_PRODUCTION_BLUEPRINT_REQUIRED","Build and review a campaign storyboard before creating its timeline.");
    const dna=isObject(snapshot.document.creativeDNA)?snapshot.document.creativeDNA:{};
    const pinned=(Array.isArray(dna.versions)?dna.versions:[]).find(item=>item?.version===campaign.brandVersion&&item?.digest===campaign.brandDigest&&item?.status==="approved");
    if(!pinned)return errorResponse(409,"CAMPAIGN_BRAND_SNAPSHOT_STALE","The exact approved Creative DNA snapshot pinned to this campaign is unavailable.");
    const expectedBlueprintDigest=quoteDigest({campaign:{id:campaign.id,title:campaign.title,objective:campaign.objective,audience:campaign.audience,productOrService:campaign.productOrService,offer:campaign.offer,primaryCta:campaign.primaryCta,creativeStrategy:campaign.creativeStrategy},brandVersion:campaign.brandVersion,brandDigest:campaign.brandDigest});
    if(blueprint.inputDigest!==expectedBlueprintDigest||blueprint.source?.campaignId!==campaign.id||blueprint.source?.brandVersion!==campaign.brandVersion||blueprint.source?.brandDigest!==campaign.brandDigest)
     return errorResponse(409,"CAMPAIGN_PRODUCTION_BLUEPRINT_STALE","The campaign brief or pinned brand lineage changed after this blueprint was compiled. Rebuild the storyboard before creating a timeline.");
    const prior=campaign.productionTimeline;
    if(isObject(prior)&&prior.inputDigest===blueprint.inputDigest&&typeof prior.timelineId==="string"&&isObject(timelineDocuments[prior.timelineId])){
     return response(200,{campaignId,productionTimeline:{...prior,timeline:timelineDocuments[prior.timelineId]},workspaceRevision:current,unchanged:true,providerCalls:0,creditsReserved:0,creditsDeducted:0,published:false});
    }
    if(Object.keys(timelineDocuments).length>=500)return errorResponse(409,"PROJECT_TIMELINE_LIMIT_REACHED","This project has reached its 500 saved timeline limit.");
    const timelineId=idFactory();
    if(Object.prototype.hasOwnProperty.call(timelineDocuments,timelineId))return errorResponse(409,"TIMELINE_ID_COLLISION","A timeline with the generated identifier already exists. Retry the operation.");
    let timeline;
    try{
     timeline=createCampaignProductionTimeline(projectId,timelineId,blueprint);
    }catch(error){return errorResponse(409,"CAMPAIGN_TIMELINE_COMPILATION_BLOCKED","The campaign blueprint cannot yet become an editable timeline.",{reason:error?.message||"Timeline compilation failed."});}
    timeline={...timeline,metadata:{...(timeline.metadata||{}),campaignProduction:{campaignId,blueprintId:blueprint.id,inputDigest:blueprint.inputDigest,brandVersion:blueprint.source?.brandVersion??campaign.brandVersion,brandDigest:blueprint.source?.brandDigest??campaign.brandDigest}}};
    const productionTimeline={timelineId,blueprintId:blueprint.id,inputDigest:blueprint.inputDigest,createdAt:clock().toISOString()};
    const updatedCampaign={...campaign,productionTimeline,updatedAt:clock().toISOString()};
    const nextDocument={...snapshot.document,campaignIntelligence:{...state,campaigns:state.campaigns.map(item=>item.id===campaignId?updatedCampaign:item)},timelineDocuments:{...timelineDocuments,[timelineId]:timeline}};
    const saved=await repository.saveWorkspaceDocument(user.id,projectId,nextDocument,current);
    return response(201,{campaignId,productionTimeline:{...productionTimeline,timeline:saved.document.timelineDocuments[timelineId]},workspaceRevision:saved.revision,unchanged:false,providerCalls:0,creditsReserved:0,creditsDeducted:0,published:false});
   }
   if(method==="GET"&&action==="routing")return response(200,{campaignId,recommendations:state.routingRecommendations.filter(item=>item.campaignId===campaignId).slice(-100),workspaceRevision:current});
   if(method==="GET"&&action==="readiness"){
    const now=clock();
    const variants=(campaign.variants||[]).map(variant=>campaignVariantReadiness({campaign,variant,state,document:snapshot.document,now}));
    let admission={ready:false,blockers:[{code:typeof resolveProductionAdmissionReadiness==="function"?"CAMPAIGN_WORKFLOW_ADMISSION_NOT_READY":"CAMPAIGN_WORKFLOW_ADMISSION_NOT_CONFIGURED"}]};
    if(typeof resolveProductionAdmissionReadiness==="function"){
     try{
      const resolved=await resolveProductionAdmissionReadiness({projectId,campaignId,ownerId:user.id});
      const blockers=Array.isArray(resolved?.blockers)?resolved.blockers.slice(0,40).map(item=>({code:clean(item?.code,100)||"CAMPAIGN_WORKFLOW_ADMISSION_NOT_READY"})):[];
      admission={ready:resolved?.ready===true,blockers:resolved?.ready===true?[]:(blockers.length?blockers:[{code:"CAMPAIGN_WORKFLOW_ADMISSION_NOT_READY"}])};
     }catch{admission={ready:false,blockers:[{code:"CAMPAIGN_WORKFLOW_ADMISSION_STATUS_UNAVAILABLE"}]};}
    }
    const productionAdmission={ready:admission.ready,status:admission.ready?"ready":"blocked",blockers:admission.blockers};
    const admissionVariants=variants.map(item=>({...item,readyForProductionAdmission:item.readyForQuote&&admission.ready,
     productionAdmissionBlockers:item.readyForQuote&&!admission.ready?admission.blockers:[]}));
    return response(200,{campaignId,workspaceRevision:current,generatedAt:now.toISOString(),
     readiness:{status:variants.some(item=>item.readyForQuote)?"quote_eligible_variants_available":"blocked",
      variantCount:variants.length,readyForQuoteCount:variants.filter(item=>item.readyForQuote).length,
      blockedVariantCount:variants.filter(item=>!item.readyForQuote).length,
      readyForProductionAdmissionCount:admissionVariants.filter(item=>item.readyForProductionAdmission).length,
      productionAdmission,variants:admissionVariants},
     providerCalls:0,creditsReserved:0,creditsDeducted:0,published:false,sideEffects:[]});
   }
   if(method==="POST"&&action==="quotes"&&subaction==="accept"){
    const quoteId=childId,quote=state.commercialQuotes.find(item=>item.id===quoteId&&item.campaignId===campaignId);
    if(!quote)return errorResponse(404,"CAMPAIGN_QUOTE_NOT_FOUND","Campaign quote not found.");
    const idempotencyKey=clean(body.idempotencyKey,180),acceptedHash=clean(body.quoteHash,64);
    if(!idempotencyKey||!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(idempotencyKey)||acceptedHash!==quote.quoteHash)
     return errorResponse(400,"CAMPAIGN_QUOTE_ACCEPTANCE_INVALID","Provide the exact displayed quote hash and a UUID idempotency key for this acceptance.");
    if(quote.customerId!==user.id||quote.projectId!==projectId)return errorResponse(404,"CAMPAIGN_QUOTE_NOT_FOUND","Campaign quote not found.");
    const replay=state.commercialQuoteAcceptances.find(item=>item.quoteId===quoteId&&(item.idempotencyKey===idempotencyKey||item.id===idempotencyKey))||(quote.acceptance?.quoteId===quoteId&&quote.acceptance?.idempotencyKey===idempotencyKey?quote.acceptance:null);
    if(replay)return replay.quoteHash===acceptedHash?response(200,{acceptance:replay,workspaceRevision:current,idempotentReplay:true}):errorResponse(409,"CAMPAIGN_QUOTE_FINGERPRINT_INVALID","The replay key is already bound to a different accepted quote.");
    const immutableQuote={...quote,status:"awaiting_customer_acceptance"};delete immutableQuote.quoteHash;delete immutableQuote.acceptedAt;delete immutableQuote.acceptanceId;delete immutableQuote.acceptance;
    if(quoteDigest(immutableQuote)!==quote.quoteHash)return errorResponse(409,"CAMPAIGN_QUOTE_FINGERPRINT_INVALID","The stored quote no longer matches its immutable commercial fingerprint.");
    try{validateCampaignCommercialEconomics(quote);}catch(error){return errorResponse(409,"CAMPAIGN_QUOTE_ECONOMICS_INVALID","The stored customer quote no longer reconciles to its server-priced commercial economics.",{reason:error?.message||"Commercial quote validation failed."});}
    if(!isObject(quote.productionSnapshot)||!/^([a-f0-9]{64})$/i.test(String(quote.productionSnapshotHash||""))||
       quoteDigest(quote.productionSnapshot)!==quote.productionSnapshotHash||
       quote.productionSnapshot.schemaVersion!==1||
       quote.productionSnapshot.scope?.projectId!==projectId||
       quote.productionSnapshot.scope?.campaignId!==campaignId||
       quote.productionSnapshot.scope?.variantId!==quote.variantId||
       quote.productionSnapshot.scope?.brandVersion!==quote.brandVersion||
       quote.productionSnapshot.scope?.brandDigest!==quote.brandDigest)
     return errorResponse(409,"CAMPAIGN_PRODUCTION_SNAPSHOT_INVALID","The customer quote is not bound to a valid, immutable campaign production snapshot.");
    if(quote.status!=="awaiting_customer_acceptance")return errorResponse(409,"CAMPAIGN_QUOTE_NOT_ACCEPTABLE","This quote has already been accepted or is no longer available.");
    if(!Number.isFinite(Date.parse(quote.expiresAt))||Date.parse(quote.expiresAt)<=clock().getTime())return errorResponse(409,"CAMPAIGN_QUOTE_EXPIRED","This customer quote has expired. Request a fresh quote.");
    if(!Number.isSafeInteger(quote.customerCredits)||quote.customerCredits<1||quote.customerCredits>100000000)return errorResponse(409,"CAMPAIGN_QUOTE_CREDIT_AMOUNT_INVALID","The quote does not contain a valid server-calculated credit amount.");
    if(typeof admitCampaignQuote!=="function")return errorResponse(503,"CAMPAIGN_QUOTE_ADMISSION_NOT_CONFIGURED","Atomic workflow and customer-credit admission is not connected. No acceptance or reservation was recorded.");
    const variant=(campaign.variants||[]).find(item=>item.id===quote.variantId);
    if(!variant)return errorResponse(409,"CAMPAIGN_QUOTE_VARIANT_MISSING","The quoted campaign variant no longer exists.");
    let admission;
    try{admission=await admitCampaignQuote({ownerId:user.id,projectId,campaign,variant,quote,quoteHash:quote.quoteHash,productionSnapshot:quote.productionSnapshot,productionSnapshotHash:quote.productionSnapshotHash,acceptanceId:idempotencyKey,idempotencyKey,expectedCredits:quote.customerCredits,now:clock()});}
    catch(error){return errorResponse(503,error?.code||"CAMPAIGN_QUOTE_ADMISSION_FAILED","Atomic campaign workflow admission could not be confirmed. Retry with the same idempotency key.");}
    const uuid=value=>/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(String(value||""));
    if(!isObject(admission)||admission.quoteHash!==quote.quoteHash||admission.accepted!==true||
       admission.creditReservationKind!=="campaign_customer_price"||admission.reservedCredits!==quote.customerCredits||
       !uuid(admission.workflowRunId)||!uuid(admission.jobId)||!uuid(admission.creditReservationId)||
       !Number.isSafeInteger(admission.availableCredits)||admission.availableCredits<0||
       !Number.isSafeInteger(admission.providerReservationCount)||admission.providerReservationCount<1)
     return errorResponse(503,"CAMPAIGN_QUOTE_ADMISSION_RECEIPT_INVALID","The financial admission adapter did not return a quote-bound durable receipt with the exact campaign retail-credit reservation type and amount.");
    if(body.expectedWorkspaceRevision!==current)return errorResponse(409,"WORKSPACE_REVISION_CONFLICT","The campaign workspace changed during acceptance. Retry the same idempotency key to recover the durable reservation receipt.",{currentRevision:current});
    const acceptedAt=clock().toISOString();
    const acceptance={id:idempotencyKey,idempotencyKey,quoteId,campaignId,variantId:quote.variantId,customerId:user.id,projectId,quoteHash:quote.quoteHash,productionSnapshotHash:quote.productionSnapshotHash,acceptedAt,workflowRunId:admission.workflowRunId,jobId:admission.jobId,creditReservationId:admission.creditReservationId,creditReservationKind:admission.creditReservationKind,reservedCredits:admission.reservedCredits,availableCredits:admission.availableCredits,providerReservationCount:admission.providerReservationCount,status:"accepted_and_reserved"};
    const saved=await save({...state,commercialQuotes:state.commercialQuotes.map(item=>item.id===quoteId?{...item,status:"accepted_and_reserved",acceptedAt,acceptanceId:idempotencyKey,acceptance}:item),commercialQuoteAcceptances:[...state.commercialQuoteAcceptances,acceptance]});
    return response(202,{acceptance,workspaceRevision:saved.revision,idempotentReplay:false,providerCalls:0,paymentInitiated:false,published:false});
   }
   if(method==="GET"&&action==="quotes")return response(200,{campaignId,quotes:state.commercialQuotes.filter(item=>item.campaignId===campaignId).slice(-100),workspaceRevision:current});
   if(method==="POST"&&action==="quotes"){
    const variantId=clean(body.variantId,256),idempotencyKey=clean(body.idempotencyKey,180);
    if(!variantId||!idempotencyKey||!/^[A-Za-z0-9._:-]{8,180}$/.test(idempotencyKey))return errorResponse(400,"CAMPAIGN_QUOTE_INPUT_INVALID","A campaign variant and stable idempotency key are required.");
    const variant=(campaign.variants||[]).find(item=>item.id===variantId);
    if(!variant)return errorResponse(404,"CAMPAIGN_VARIANT_NOT_FOUND","The selected variant does not belong to this campaign.");
    const existing=state.commercialQuotes.find(item=>item.campaignId===campaignId&&item.variantId===variantId&&item.idempotencyKey===idempotencyKey);
    if(existing)return response(200,{quote:existing,workspaceRevision:current,idempotentReplay:true,providerCalls:0,creditsReserved:0,creditsDeducted:0,published:false});
    const readiness=campaignVariantReadiness({campaign,variant,state,document:snapshot.document,now:clock()});
    if(!readiness.readyForQuote)return errorResponse(409,"CAMPAIGN_QUOTE_PREFLIGHT_BLOCKED","Resolve every production-readiness blocker before requesting a customer quote.",{blockers:readiness.blockers});
    const routing=(state.routingRecommendations||[]).filter(item=>item.campaignId===campaignId&&item.variantId===variantId&&item.brandVersion===campaign.brandVersion&&item.brandDigest===campaign.brandDigest).sort((a,b)=>String(b.createdAt||"").localeCompare(String(a.createdAt||""))).at(0);
    const selected=routing?.selected;
    if(!selected||!selected.quoteId)return errorResponse(409,"CAMPAIGN_QUOTE_COMMERCIAL_EVIDENCE_INVALID","The selected routing recommendation does not contain a complete commercial quote.");
    try{validateCampaignCommercialEconomics({...selected,pricingPolicyVersion:selected.pricingPolicyVersion||routing?.pricingPolicyVersion});}catch{return errorResponse(409,"CAMPAIGN_QUOTE_COMMERCIAL_EVIDENCE_INVALID","The selected retail price, provider cost and all variable costs do not reconcile to the server pricing policy.");}
    const now=clock(),expiry=Math.min(Date.parse(selected.quoteExpiresAt),now.getTime()+30*60*1000);
    if(!Number.isFinite(expiry)||expiry<=now.getTime())return errorResponse(409,"CAMPAIGN_ROUTING_QUOTE_EXPIRED","The underlying provider quote has expired. Recalculate routing before quoting the customer.");
    if(state.commercialQuotes.length>=5000||state.commercialQuotes.filter(item=>item.campaignId===campaignId).length>=100)return errorResponse(409,"CAMPAIGN_QUOTE_LIMIT_REACHED","Quote history has reached its project or campaign limit.");
    const customerCredits=selected.customerCredits;
    if(!Number.isSafeInteger(customerCredits)||customerCredits<1||customerCredits>100000000)return errorResponse(409,"CAMPAIGN_CREDIT_QUOTE_INVALID","The selected server-priced routing candidate has no valid customer credit amount.");
    let production;
    try{production=campaignProductionSnapshot({projectId,campaign,variant,state,document:snapshot.document,routing,generatedAt:now});}
    catch(error){return errorResponse(409,error?.code||"CAMPAIGN_PRODUCTION_SNAPSHOT_INVALID","The approved campaign evidence could not be frozen into a production snapshot.");}
    const quoteCore={id:idFactory(),campaignId,variantId,projectId,customerId:user.id,brandVersion:campaign.brandVersion,brandDigest:campaign.brandDigest,routingRecommendationId:routing.id||null,providerQuoteId:selected.quoteId,provider:selected.providerId,model:selected.modelId,customerPriceUsd:Number(selected.customerPriceUsd.toFixed(6)),customerCredits,estimatedProviderCostUsd:Number(selected.estimatedProviderCostUsd.toFixed(6)),paymentFeeUsd:Number((selected.paymentFeeUsd||0).toFixed(6)),supportReserveUsd:Number((selected.supportReserveUsd||0).toFixed(6)),otherVariableCostUsd:Number((selected.otherVariableCostUsd||0).toFixed(6)),estimatedContributionUsd:Number(selected.estimatedContributionUsd.toFixed(6)),contributionMarginBps:selected.contributionMarginBps,pricingPolicyVersion:selected.pricingPolicyVersion||routing.pricingPolicyVersion||null,productionSnapshot:production.snapshot,productionSnapshotHash:production.hash,createdAt:now.toISOString(),expiresAt:new Date(expiry).toISOString(),status:"awaiting_customer_acceptance",idempotencyKey};
    const quote={...quoteCore,quoteHash:quoteDigest(quoteCore)};
    const saved=await save({...state,commercialQuotes:[...state.commercialQuotes,quote]});
    return response(201,{quote,workspaceRevision:saved.revision,idempotentReplay:false,providerCalls:0,creditsReserved:0,creditsDeducted:0,published:false});
   }
   if(method==="POST"&&action==="routing"){
    if(typeof resolveRoutingCandidates!=="function")return errorResponse(503,"CAMPAIGN_ROUTING_NOT_CONFIGURED","Server-side campaign quote and rate-card resolution is not configured.");
    const variantId=clean(body.variantId,256),optimizeFor=body.optimizeFor===undefined?"cost":String(body.optimizeFor);
    if(!variantId)return errorResponse(400,"CAMPAIGN_ROUTING_VARIANT_REQUIRED","Select a campaign variant before requesting a model recommendation.");
    if(!["cost","latency","quality"].includes(optimizeFor))return errorResponse(400,"CAMPAIGN_ROUTING_OPTIMIZATION_INVALID","Choose cost, latency or quality optimization.");
    const variant=(campaign.variants||[]).find(item=>item.id===variantId);
    if(!variant)return errorResponse(404,"CAMPAIGN_VARIANT_NOT_FOUND","The selected variant does not belong to this campaign.");
    if(variant.status!=="approved_for_production")return errorResponse(409,"CAMPAIGN_ROUTING_APPROVAL_REQUIRED","A campaign variant must be approved for production before model routing can be recommended.");
    const requested=body.requirements===undefined?{}:body.requirements;
    const allowedRequirements=new Set(["operation","durationSeconds","resolution","aspectRatio","audio","seed"]);
    if(!isObject(requested)||Object.keys(requested).some(key=>!allowedRequirements.has(key)))return errorResponse(400,"CAMPAIGN_ROUTING_REQUIREMENTS_INVALID","Requirements may contain only operation, durationSeconds, resolution, aspectRatio, audio and seed.");
    if(requested.durationSeconds!==undefined&&(!Number.isFinite(requested.durationSeconds)||requested.durationSeconds<=0||requested.durationSeconds>180))return errorResponse(400,"CAMPAIGN_ROUTING_REQUIREMENTS_INVALID","Duration must be positive and no longer than 180 seconds.");
    if(requested.aspectRatio!==undefined&&!aspects.has(requested.aspectRatio))return errorResponse(400,"CAMPAIGN_ROUTING_REQUIREMENTS_INVALID","Aspect ratio must be 9:16, 1:1 or 16:9.");
    if(requested.audio!==undefined&&typeof requested.audio!=="boolean")return errorResponse(400,"CAMPAIGN_ROUTING_REQUIREMENTS_INVALID","Audio requirement must be a boolean.");
    if(requested.seed!==undefined&&typeof requested.seed!=="boolean")return errorResponse(400,"CAMPAIGN_ROUTING_REQUIREMENTS_INVALID","Seed requirement must be a boolean.");
    if(state.routingRecommendations.length>=2000||state.routingRecommendations.filter(item=>item.campaignId===campaignId).length>=100)return errorResponse(409,"CAMPAIGN_ROUTING_LIMIT_REACHED","A project is limited to 2,000 routing recommendations and each campaign to 100.");
    const routingNow=clock();
    let resolved;
    try{resolved=await resolveRoutingCandidates({ownerId:user.id,projectId,campaign,variant,requirements:requested,optimizeFor,now:routingNow});}
    catch(error){return errorResponse(503,error?.code||"CAMPAIGN_ROUTING_RESOLUTION_FAILED","Server-side pricing, margin or performance evidence is not ready for campaign routing.");}
    if(!isObject(resolved)||!Array.isArray(resolved.candidates))return errorResponse(503,"CAMPAIGN_ROUTING_RESOLUTION_INVALID","Server-side routing resolver did not return a candidate list.");
    if(!Number.isInteger(resolved.minimumContributionMarginBps)||resolved.minimumContributionMarginBps<0||resolved.minimumContributionMarginBps>9500)return errorResponse(503,"CAMPAIGN_ROUTING_MARGIN_POLICY_MISSING","The server has not supplied an approved contribution-margin policy.");
    const recommendation=recommendCampaignCreativeRoute({
     candidates:resolved.candidates,requirements:requested,optimizeFor,
     maxCostUsd:resolved.maxCostUsd,
     minimumContributionMarginBps:resolved.minimumContributionMarginBps,
     maxFailureRate:typeof resolved.maxFailureRate==="number"?resolved.maxFailureRate:0.2,
     minQualityScore:typeof resolved.minQualityScore==="number"?resolved.minQualityScore:0.65,
     allowModels:Array.isArray(resolved.allowModels)?resolved.allowModels:undefined,
     denyModels:Array.isArray(resolved.denyModels)?resolved.denyModels:[],
     now:()=>routingNow
    });
    const quoteId=recommendation.selected?.quoteId||null;
    const existing=quoteId?state.routingRecommendations.find(item=>item.campaignId===campaignId&&item.variantId===variantId&&item.selected?.quoteId===quoteId&&item.optimizeFor===optimizeFor&&digest(item.requirements||{})===digest(requested)):null;
    if(existing)return response(200,{recommendation:existing,unchanged:true,workspaceRevision:current,providerCalls:0,creditsReserved:0,creditsDeducted:0});
    if(body.expectedWorkspaceRevision!==current)return errorResponse(409,"WORKSPACE_REVISION_CONFLICT","The project workspace changed while the recommendation was being calculated. Reload before saving.",{currentRevision:current});
    const savedRecommendation={id:idFactory(),campaignId,variantId,brandVersion:campaign.brandVersion,brandDigest:campaign.brandDigest,
     requirements:requested,optimizeFor,...recommendation,decisionStatus:recommendation.status,status:"recommendation_only",createdBy:user.id,createdAt:routingNow.toISOString()};
    const saved=await save({
     ...state,
     routingRecommendations:[...state.routingRecommendations,savedRecommendation],
     campaigns:state.campaigns.map(item=>item.id===campaignId?{...item,routingRecommendationIds:[...(item.routingRecommendationIds||[]),savedRecommendation.id]}:item)
    });
    return response(201,{recommendation:savedRecommendation,workspaceRevision:saved.revision,providerCalls:0,creditsReserved:0,creditsDeducted:0,published:false});
   }
   if(method==="GET"&&action==="insights")return response(200,{campaignId,insights:state.insights.filter(item=>item.campaignId===campaignId),reports:state.reports.filter(item=>item.campaignId===campaignId).map(({rows,...report})=>report),workspaceRevision:current});
   if(method==="GET"&&action==="assurance")return response(200,{campaignId,reports:state.assuranceReports.filter(item=>item.campaignId===campaignId).slice(-100),workspaceRevision:current});
   if(method==="GET"&&action==="rights")return response(200,{campaignId,passports:state.rightsPassports.filter(item=>item.campaignId===campaignId).slice(-100),workspaceRevision:current});
   if(method==="GET"&&action==="fatigue")return response(200,{analysis:creativeFatigueAnalysis(campaign,state.reports,clock().toISOString()),workspaceRevision:current});
   if(method==="GET"&&action==="creative-performance"){
    const reports=state.creativePerformanceReports.filter(item=>item.campaignId===campaignId).slice(-25);
    return response(200,{campaignId,reports,latestAnalysis:reports.at(-1)?.analysis??null,workspaceRevision:current,
     limitations:["Creative-level diagnostics use imported platform-reported CSV metrics only; no ad account connection or background polling is implied.","Reports require compatible currency and non-overlapping reporting windows for comparison.","Signals are directional, not causal proof, net-profit calculations, or authorization to change spend or generate assets."]});
   }
   if(method==="GET"&&action==="creative-experiments"){
    const plans=state.creativeExperimentPlans.filter(item=>item.campaignId===campaignId).slice(-100);
    const outcomes=state.creativeExperimentOutcomes.filter(item=>item.campaignId===campaignId).slice(-100);
    return response(200,{campaignId,plans,outcomes,workspaceRevision:current,executionStarted:false,
     limitations:["Experiment plans are bound to the exact imported creative-performance snapshot revision.","Approval applies to the experiment brief only; it does not authorize paid generation, budget changes, ad-account access or publication."]});
   }
   if(method==="POST"&&action==="creative-experiments"&&!subaction){
    const reports=state.creativePerformanceReports.filter(item=>item.campaignId===campaignId);
    const latest=reports.at(-1);
    if(!latest)return errorResponse(409,"CREATIVE_EXPERIMENT_PERFORMANCE_REQUIRED","Import a creative-performance report before drafting experiments.");
    if(latest.analysis?.status!=="ready")return errorResponse(409,"CREATIVE_EXPERIMENT_EVIDENCE_NOT_READY","The latest creative-performance report does not have comparable, usable evidence.");
    const result=buildCreativeExperimentPlans(latest.snapshot,latest.analysis,{objective:campaign.objective,limit:12});
    if(!result.plans.length)return response(200,{campaignId,plans:[],generatedCount:0,unchanged:true,workspaceRevision:current,executionStarted:false});
    const existing=state.creativeExperimentPlans.filter(item=>item.campaignId===campaignId);
    const existingKeys=new Set(existing.map(item=>item.planId));
    const created=result.plans.filter(plan=>!existingKeys.has(plan.planId)).map(plan=>({
     ...plan,id:idFactory(),campaignId,sourceReportId:latest.id,createdBy:user.id,createdAt:clock().toISOString(),
     approval:null
    }));
    if(!created.length)return response(200,{campaignId,plans:existing.slice(-100),generatedCount:0,unchanged:true,workspaceRevision:current,executionStarted:false});
    if(existing.length+created.length>100||state.creativeExperimentPlans.length+created.length>1000)
     return errorResponse(409,"CREATIVE_EXPERIMENT_PLAN_LIMIT_REACHED","Experiment plans are limited to 100 per campaign and 1,000 per project.");
    const next=[...state.creativeExperimentPlans,...created];
    if(Buffer.byteLength(JSON.stringify(next),"utf8")>512*1024)
     return errorResponse(409,"CREATIVE_EXPERIMENT_STORAGE_LIMIT_REACHED","Creative experiment plans exceed the 512 KB project storage limit.");
    const saved=await save({...state,creativeExperimentPlans:next});
    return response(201,{campaignId,plans:created,generatedCount:created.length,workspaceRevision:saved.revision,executionStarted:false,providerCalls:0,creditsCharged:0,budgetChanges:0,published:false});
   }
   if(method==="POST"&&action==="creative-experiments"&&subaction==="outcome"){
    const plan=state.creativeExperimentPlans.find(item=>item.id===childId&&item.campaignId===campaignId);
    if(!plan)return errorResponse(404,"CREATIVE_EXPERIMENT_PLAN_NOT_FOUND","Experiment plan not found in this campaign.");
    const latest=state.creativePerformanceReports.filter(item=>item.campaignId===campaignId).at(-1);
    if(!latest||latest.id!==plan.sourceReportId||latest.snapshot?.revision!==plan.source?.snapshotRevision||plan.status==="stale_evidence")
     return errorResponse(409,"CREATIVE_EXPERIMENT_EVIDENCE_STALE","The source performance evidence changed. Create and approve a fresh experiment brief.");
    if(plan.status!=="approved_for_experiment_brief")return errorResponse(409,"CREATIVE_EXPERIMENT_PLAN_NOT_APPROVED","Approve the experiment brief before recording a measured outcome.");
    if(!isObject(body.control)||!isObject(body.treatment))return errorResponse(400,"CREATIVE_EXPERIMENT_ARMS_REQUIRED","Provide both control and treatment measurement arms.");
    if(body.options!==undefined&&!isObject(body.options))return errorResponse(400,"CREATIVE_EXPERIMENT_OPTIONS_INVALID","Experiment evaluation options must be an object.");
    const options=body.options??{};
    if(Buffer.byteLength(JSON.stringify({control:body.control,treatment:body.treatment,options}),"utf8")>64*1024)
     return errorResponse(413,"CREATIVE_EXPERIMENT_OUTCOME_PAYLOAD_TOO_LARGE","Experiment outcome measurements are limited to 64 KB.");
    let result;
    try{result=evaluateCreativeExperimentOutcome({plan,control:body.control,treatment:body.treatment},options);}
    catch(error){return errorResponse(400,"CREATIVE_EXPERIMENT_OUTCOME_INVALID",error instanceof Error?error.message:"Experiment outcome input is invalid.");}
    const inputDigest=quoteDigest({planId:plan.planId,sourceRevision:plan.source.snapshotRevision,control:body.control,treatment:body.treatment,options});
    const existing=state.creativeExperimentOutcomes.find(item=>item.campaignId===campaignId&&item.planId===plan.planId&&item.inputDigest===inputDigest);
    if(existing)return response(200,{campaignId,outcome:existing,unchanged:true,workspaceRevision:current,executionStarted:false});
    const campaignOutcomes=state.creativeExperimentOutcomes.filter(item=>item.campaignId===campaignId);
    if(campaignOutcomes.length>=100||state.creativeExperimentOutcomes.length>=1000)
     return errorResponse(409,"CREATIVE_EXPERIMENT_OUTCOME_LIMIT_REACHED","Experiment outcomes are limited to 100 per campaign and 1,000 per project.");
    const outcome={id:idFactory(),campaignId,planId:plan.planId,planRecordId:plan.id,sourceReportId:plan.sourceReportId,
     sourceSnapshotRevision:plan.source.snapshotRevision,inputDigest,result,recordedBy:user.id,createdAt:clock().toISOString()};
    const next=[...state.creativeExperimentOutcomes,outcome];
    if(Buffer.byteLength(JSON.stringify(next),"utf8")>512*1024)
     return errorResponse(409,"CREATIVE_EXPERIMENT_OUTCOME_STORAGE_LIMIT_REACHED","Experiment outcomes exceed the 512 KB project storage limit.");
    const saved=await save({...state,creativeExperimentOutcomes:next});
    return response(201,{campaignId,outcome,workspaceRevision:saved.revision,executionStarted:false,providerCalls:0,creditsCharged:0,budgetChanges:0,published:false});
   }
   if(method==="POST"&&action==="creative-experiments"&&subaction==="approve"){
    const plan=state.creativeExperimentPlans.find(item=>item.id===childId&&item.campaignId===campaignId);
    if(!plan)return errorResponse(404,"CREATIVE_EXPERIMENT_PLAN_NOT_FOUND","Experiment plan not found in this campaign.");
    const latest=state.creativePerformanceReports.filter(item=>item.campaignId===campaignId).at(-1);
    if(!latest||latest.snapshot?.revision!==plan.source?.snapshotRevision||plan.status==="stale_evidence")
     return errorResponse(409,"CREATIVE_EXPERIMENT_EVIDENCE_STALE","Import and review the latest performance evidence before approving this experiment brief.");
    if(plan.status!=="draft_for_human_review")return errorResponse(409,"CREATIVE_EXPERIMENT_PLAN_NOT_DRAFT","Only a draft experiment brief can be approved.");
    const approved={...plan,status:"approved_for_experiment_brief",approval:{approvedBy:user.id,approvedAt:clock().toISOString(),snapshotRevision:latest.snapshot.revision},
     execution:{generationAuthorized:false,budgetChangeAuthorized:false,publicationAuthorized:false}};
    const next=state.creativeExperimentPlans.map(item=>item.id===plan.id?approved:item);
    const saved=await save({...state,creativeExperimentPlans:next});
    return response(200,{campaignId,plan:approved,workspaceRevision:saved.revision,executionStarted:false,providerCalls:0,creditsCharged:0,budgetChanges:0,published:false});
   }
   if(method==="POST"&&action==="rights"&&!rightsReview){
    if(state.rightsPassports.length>=2000)return errorResponse(409,"ASSET_RIGHTS_PROJECT_LIMIT_REACHED","A project is limited to 2,000 asset rights passports.");
    const assetId=clean(body.assetId,256),holder=clean(body.rightsHolder,240),evidenceReference=clean(body.evidenceReference,500);
    const licenseTypes=new Set(["owned","licensed","commissioned","public_domain","cc0","cc_by","cc_by_sa","other"]);
    const licenseType=String(body.licenseType||"");
    const channelsAllowed=new Set(["meta","tiktok","youtube","google_ads","web","email","broadcast","print","other"]);
    const territories=Array.isArray(body.territories)?body.territories.map(value=>String(value).trim().toUpperCase()):[];
    const channels=Array.isArray(body.channels)?body.channels.map(value=>String(value).trim().toLowerCase()):[];
    const isoCountry=/^[A-Z]{2}$/;
    const expiresAt=body.expiresAt===null||body.expiresAt===""||body.expiresAt===undefined?null:(typeof body.expiresAt==="string"&&Number.isFinite(Date.parse(body.expiresAt))?new Date(body.expiresAt).toISOString():null);
    const releaseStatus=String(body.modelReleaseStatus||"not_required");
    if(!assetId||!holder||!evidenceReference||evidenceReference.length<8||!licenseTypes.has(licenseType))return errorResponse(400,"ASSET_RIGHTS_METADATA_INVALID","Provide an approved source asset ID, rights holder, evidence reference of at least 8 characters and a supported licence type.");
    const dna=isObject(snapshot.document.creativeDNA)?snapshot.document.creativeDNA:{};
    const pinned=(dna.versions||[]).find(item=>item.version===campaign.brandVersion&&item.digest===campaign.brandDigest&&item.status==="approved");
    const approvedAssets=new Set((pinned?.profile?.assetReferences||[]).map(item=>item?.assetId).filter(value=>typeof value==="string"));
    if(!approvedAssets.has(assetId))return errorResponse(400,"ASSET_RIGHTS_ASSET_NOT_BRAND_APPROVED","The asset must exist in the campaign's pinned approved Creative DNA version.");
    if(!Array.isArray(body.channels)||channels.length<1||channels.length>9||channels.some(value=>!channelsAllowed.has(value))||new Set(channels).size!==channels.length)return errorResponse(400,"ASSET_RIGHTS_CHANNEL_SCOPE_INVALID","Choose 1–9 unique supported distribution channels.");
    if(!Array.isArray(body.territories)||territories.length<1||territories.length>250||territories.some(value=>!isoCountry.test(value))||new Set(territories).size!==territories.length)return errorResponse(400,"ASSET_RIGHTS_TERRITORY_SCOPE_INVALID","Use 1–250 unique ISO 3166-1 alpha-2 territory codes.");
    if(body.expiresAt!==undefined&&body.expiresAt!==null&&body.expiresAt!==""&&!expiresAt)return errorResponse(400,"ASSET_RIGHTS_EXPIRY_INVALID","Expiry must be a valid ISO date-time or left blank for no stated expiry.");
    if(expiresAt&&Date.parse(expiresAt)<=clock().getTime())return errorResponse(400,"ASSET_RIGHTS_ALREADY_EXPIRED","A new rights passport cannot already be expired.");
    if(!["not_required","pending","verified"].includes(releaseStatus))return errorResponse(400,"ASSET_RIGHTS_RELEASE_STATUS_INVALID","Model or talent release status must be not_required, pending or verified.");
    const passportInput={campaignId,brandVersion:campaign.brandVersion,brandDigest:campaign.brandDigest,assetId,rightsHolder:holder,licenseType,evidenceReference,channels,territories,expiresAt,modelReleaseStatus:releaseStatus,restrictions:clean(body.restrictions,2000)||"",sourceDigest:digest({campaignId,assetId,brandDigest:campaign.brandDigest,holder,licenseType,evidenceReference,channels,territories,expiresAt,releaseStatus,restrictions:clean(body.restrictions,2000)||""})};
    const duplicate=state.rightsPassports.find(item=>item.sourceDigest===passportInput.sourceDigest);
    if(duplicate)return response(200,{passport:duplicate,unchanged:true,workspaceRevision:current});
    if(body.expectedWorkspaceRevision!==current)return errorResponse(409,"WORKSPACE_REVISION_CONFLICT","The project workspace changed. Reload before creating a different rights passport.",{currentRevision:current});
    const passport={id:idFactory(),...passportInput,status:"pending_review",createdBy:user.id,createdAt:clock().toISOString(),review:null};
    const saved=await save({...state,rightsPassports:[...state.rightsPassports,passport]});
    return response(201,{passport,workspaceRevision:saved.revision,providerCalls:0,published:false});
   }
   if(method==="POST"&&action==="rights"&&rightsReview){
    const passport=state.rightsPassports.find(item=>item.id===childId&&item.campaignId===campaignId);
    if(!passport)return errorResponse(404,"ASSET_RIGHTS_PASSPORT_NOT_FOUND","Asset rights passport not found for this campaign.");
    if(passport.createdBy===user.id)return errorResponse(409,"ASSET_RIGHTS_SELF_REVIEW_BLOCKED","A rights passport must be reviewed by a different project member.");
    if(passport.status!=="pending_review")return errorResponse(409,"ASSET_RIGHTS_ALREADY_REVIEWED","Only pending rights passports can be reviewed.");
    const decision=String(body.decision||"");
    if(!["approved","rejected"].includes(decision))return errorResponse(400,"ASSET_RIGHTS_REVIEW_DECISION_INVALID","Choose approved or rejected.");
    const note=clean(body.note,1000);
    if(!note||note.length<8)return errorResponse(400,"ASSET_RIGHTS_REVIEW_NOTE_REQUIRED","Provide a review note of at least 8 characters for either decision.");
    if(decision==="approved"&&passport.expiresAt&&Date.parse(passport.expiresAt)<=clock().getTime())return errorResponse(409,"ASSET_RIGHTS_EXPIRED_BEFORE_REVIEW","This passport expired before review and cannot be approved.");
    if(decision==="approved"&&passport.modelReleaseStatus==="pending")return errorResponse(409,"ASSET_RIGHTS_RELEASE_PENDING","A pending model or talent release must be resolved before approval.");
    const reviewed={...passport,status:decision,review:{decision,note:note||"",reviewedBy:user.id,reviewedAt:clock().toISOString()}};
    const saved=await save({...state,rightsPassports:state.rightsPassports.map(item=>item.id===childId?reviewed:item)});
    return response(200,{passport:reviewed,workspaceRevision:saved.revision,providerCalls:0,published:false});
   }
   if(method==="GET"&&action==="experiments")return response(200,{campaignId,experiments:state.experiments.filter(item=>item.campaignId===campaignId).slice(-50),workspaceRevision:current});
   if(method==="POST"&&action==="experiments"){
    const hypothesis=clean(body.hypothesis,1000),rawIds=body.variantIds;
    if(!hypothesis||hypothesis.length<20)return errorResponse(400,"CAMPAIGN_EXPERIMENT_HYPOTHESIS_INVALID","Provide a testable hypothesis of at least 20 characters.");
    if(!Array.isArray(rawIds)||rawIds.length<2||rawIds.length>8||rawIds.some(id=>typeof id!=="string"||!id.trim()))return errorResponse(400,"CAMPAIGN_EXPERIMENT_VARIANTS_INVALID","Select between 2 and 8 distinct approved variants.");
    const normalizedIds=rawIds.map(id=>id.trim());
    if(new Set(normalizedIds).size!==normalizedIds.length)return errorResponse(400,"CAMPAIGN_EXPERIMENT_VARIANTS_INVALID","Variant selections must be unique.");
    const variants=campaign.variants||[],selected=normalizedIds.map(id=>variants.find(item=>item.id===id));
    if(selected.some(item=>!item))return errorResponse(404,"CAMPAIGN_EXPERIMENT_VARIANT_NOT_FOUND","One or more selected variants do not belong to this campaign.");
    if(selected.some(item=>item.status!=="approved_for_production"))return errorResponse(409,"CAMPAIGN_EXPERIMENT_APPROVAL_REQUIRED","Every experiment variant must first be approved for production by a project reviewer.");
    const metricSets={awareness:["ctr","cpm"],engagement:["ctr","cpm"],traffic:["ctr","cpc"],sales:["cpa","roas","conversionRate"],leads:["cpa","roas","conversionRate"],app_installs:["cpa","roas","conversionRate"]};
    const metrics=metricSets[campaign.objective]||[],primaryMetric=String(body.primaryMetric||""),guardrailMetric=String(body.guardrailMetric||"");
    if(!metrics.includes(primaryMetric)||!metrics.includes(guardrailMetric)||primaryMetric===guardrailMetric)return errorResponse(400,"CAMPAIGN_EXPERIMENT_METRIC_INVALID","Choose two distinct metrics supported by the campaign objective.",{allowedMetrics:metrics});
    const minimumImpressionsPerVariant=body.minimumImpressionsPerVariant===undefined?1000:numberCell({value:body.minimumImpressionsPerVariant},"value",{integer:true,min:1000,max:10000000});
    const minimumClicksPerVariant=body.minimumClicksPerVariant===undefined?30:numberCell({value:body.minimumClicksPerVariant},"value",{integer:true,min:0,max:1000000});
    const durationDays=body.durationDays===undefined?14:numberCell({value:body.durationDays},"value",{integer:true,min:3,max:60});
    const budgetCapUsd=body.budgetCapUsd===undefined||body.budgetCapUsd===null||body.budgetCapUsd===""?null:numberCell({value:body.budgetCapUsd},"value",{min:0.01,max:1000000});
    if(minimumImpressionsPerVariant===null||minimumClicksPerVariant===null||durationDays===null||(budgetCapUsd===null&&body.budgetCapUsd!==undefined&&body.budgetCapUsd!==null&&body.budgetCapUsd!==""))return errorResponse(400,"CAMPAIGN_EXPERIMENT_GUARDRAIL_INVALID","Use at least 1,000 impressions, 0–1,000,000 clicks, 3–60 days and an optional positive USD budget cap up to 1,000,000.");
    if(state.experiments.length>=500)return errorResponse(409,"CAMPAIGN_EXPERIMENT_PROJECT_LIMIT_REACHED","A project is limited to 500 persisted experiment plans.");
    if(state.experiments.filter(item=>item.campaignId===campaignId).length>=50)return errorResponse(409,"CAMPAIGN_EXPERIMENT_LIMIT_REACHED","A campaign is limited to 50 persisted experiment plans.");
    const experimentDimensions=["hooks","offers","ctas","locales","durationsSec","aspectRatios"];
    const changedDimensions=experimentDimensions.filter(key=>new Set(selected.map(variant=>JSON.stringify(variant.spec?.[key]??null))).size>1);
    if(changedDimensions.length!==1)return errorResponse(400,"CAMPAIGN_EXPERIMENT_SINGLE_VARIABLE_REQUIRED","A controlled creative experiment must change exactly one creative dimension across its variants.",{changedDimensions,requiredDimensions:experimentDimensions});
    const allocation=selected.map((variant,index)=>({variantId:variant.id,sequence:variant.sequence,allocationPercent:Math.floor(100/selected.length)+(index<100%selected.length?1:0),variantSpec:variant.spec,approvalEventId:variant.lastReviewEventId||null}));
    const higherIsBetter=new Set(["ctr","roas","conversionRate"]);
    const planInput={campaignId,brandVersion:campaign.brandVersion,brandDigest:campaign.brandDigest,hypothesis,variantIds:normalizedIds,primaryMetric,guardrailMetric,metricDirections:{primary:higherIsBetter.has(primaryMetric)?"higher":"lower",guardrail:higherIsBetter.has(guardrailMetric)?"higher":"lower"},minimumImpressionsPerVariant,minimumClicksPerVariant,durationDays,budgetCapUsd,budgetCapSemantics:"planning_ceiling_only_not_reserved",allocation};
    const planDigest=digest(planInput),existing=state.experiments.find(item=>item.planDigest===planDigest);
    if(existing)return response(200,{experiment:existing,workspaceRevision:current,unchanged:true,executionStarted:false,providerCalls:0,creditsCharged:0});
    if(body.expectedWorkspaceRevision!==current)return errorResponse(409,"WORKSPACE_REVISION_CONFLICT","The project workspace changed. Reload before creating a different experiment plan.",{currentRevision:current});
    const experiment={id:idFactory(),...planInput,planDigest,status:"draft",executionStatus:"not_started",publication:"not_published",approvalRequired:true,decisionRule:"Do not declare a winner until every variant meets the minimum evidence thresholds and the primary metric improves without breaching the guardrail. This plan does not calculate statistical significance.",createdBy:user.id,createdAt:clock().toISOString()};
    const saved=await save({...state,experiments:[...state.experiments,experiment]});
    return response(201,{experiment,workspaceRevision:saved.revision,executionStarted:false,providerCalls:0,creditsCharged:0,published:false});
   }
   if(method==="GET"&&action==="export"){const dna=isObject(snapshot.document.creativeDNA)?snapshot.document.creativeDNA:{};const brand=(dna.versions||[]).find(v=>v.version===campaign.brandVersion&&v.digest===campaign.brandDigest);if(!brand)return errorResponse(409,"CAMPAIGN_BRAND_SNAPSHOT_MISSING","Pinned Creative DNA snapshot is unavailable; export is blocked.");return response(200,{exportPack:{schemaVersion:1,campaign:{...campaign,reviewEvents:campaign.reviewEvents||[]},brand:{version:brand.version,digest:brand.digest,profile:brand.profile},variants:campaign.variants||[],performanceReports:state.reports.filter(item=>item.campaignId===campaignId),insights:state.insights.filter(item=>item.campaignId===campaignId),assuranceReports:state.assuranceReports.filter(item=>item.campaignId===campaignId),experiments:state.experiments.filter(item=>item.campaignId===campaignId),rightsPassports:state.rightsPassports.filter(item=>item.campaignId===campaignId),generatedAt:clock().toISOString(),publication:"not_published"},workspaceRevision:current});}
   if(method==="POST"&&action==="variants"){
    if(approval)return errorResponse(404,"CAMPAIGN_ROUTE_NOT_FOUND","Campaign route not found.");
    const axisInput=isObject(body.axes)?body.axes:{};
    const axes={hooks:axisInput.hooks,offers:axisInput.offers,ctas:axisInput.ctas,locales:axisInput.locales,durationsSec:axisInput.durationsSec,aspectRatios:axisInput.aspectRatios};
    const normalized={};
    for(const [key,values] of Object.entries(axes)){
     if(values===undefined)continue;
     const maxLength=key==="durationsSec"?null:160;
     if(!Array.isArray(values)||values.length<1||values.length>10) return errorResponse(400,"CAMPAIGN_VARIANT_AXIS_INVALID","Each supplied variant axis must contain between 1 and 10 values.",{axis:key});
     if(key==="durationsSec"){
      if(values.some(v=>!Number.isSafeInteger(v)||v<3||v>180))return errorResponse(400,"CAMPAIGN_VARIANT_DURATION_INVALID","Variant durations must be whole seconds between 3 and 180.");
     }else if(values.some(v=>typeof v!=="string"||!v.trim()||v.length>maxLength))return errorResponse(400,"CAMPAIGN_VARIANT_AXIS_INVALID","Variant axis values must be non-empty strings no longer than 160 characters.",{axis:key});
     normalized[key]=[...new Set(values.map(v=>typeof v==="string"?v.trim():v))];
    }
    if(!Object.keys(normalized).length)return errorResponse(400,"CAMPAIGN_VARIANT_AXES_REQUIRED","Provide at least one variant axis.");
    if(normalized.aspectRatios?.some(value=>!aspects.has(value)))return errorResponse(400,"CAMPAIGN_ASPECT_RATIO_INVALID","Aspect ratios must be 9:16, 1:1 or 16:9.");
    const requestedSourceRoles=body.sourceAssetRoles===undefined?[]:body.sourceAssetRoles;
    if(!Array.isArray(requestedSourceRoles)||requestedSourceRoles.length>10)return errorResponse(400,"CAMPAIGN_SOURCE_ASSET_ROLES_INVALID","Provide at most ten typed source asset roles.");
    const sourceAssetIds=body.sourceAssetIds===undefined?requestedSourceRoles.map(item=>item?.assetId):body.sourceAssetIds;
    if(!Array.isArray(sourceAssetIds)||sourceAssetIds.length>30||sourceAssetIds.some(v=>typeof v!=="string"||!v.trim()||v.length>256))return errorResponse(400,"CAMPAIGN_SOURCE_ASSETS_INVALID","Source asset IDs must be a list of at most 30 non-empty IDs.");
    const roleNames=new Set(["start_frame","source_video","keyframe"]);
    const roleIds=requestedSourceRoles.map(item=>item?.assetId);
    if(requestedSourceRoles.some(item=>!isObject(item)||typeof item.assetId!=="string"||!item.assetId.trim()||!roleNames.has(item.role)||
      (item.role==="keyframe"?(!Number.isFinite(item.at)||item.at<0||item.at>30):item.at!==undefined))||
      new Set(roleIds).size!==roleIds.length||requestedSourceRoles.length>0&&
      (requestedSourceRoles.length!==sourceAssetIds.length||sourceAssetIds.some(assetId=>!roleIds.includes(assetId.trim()))))
     return errorResponse(400,"CAMPAIGN_SOURCE_ASSET_ROLES_INVALID","Each source asset must have exactly one supported role; Aleph keyframes require a timestamp from 0 to 30 seconds.");
    const pinnedDNA=(snapshot.document.creativeDNA?.versions||[]).find(v=>v.version===campaign.brandVersion&&v.digest===campaign.brandDigest);
    const approvedAssetIds=new Set((pinnedDNA?.profile?.assetReferences||[]).map(item=>item?.assetId).filter(value=>typeof value==="string"));
    if(sourceAssetIds.some(value=>!approvedAssetIds.has(value.trim())))return errorResponse(400,"CAMPAIGN_SOURCE_ASSET_NOT_BRAND_APPROVED","Source assets must be referenced by the campaign's pinned approved Creative DNA version.");
    const matrix=combinations(normalized);
    const existing=campaign.variants||[];
    if(existing.length+matrix.length>500)return errorResponse(409,"CAMPAIGN_VARIANT_LIMIT_REACHED","A campaign is limited to 500 persisted variant specifications.");
    const variants=matrix.map((axes,index)=>{
     const spec={...axes,sourceAssetIds:[...new Set(sourceAssetIds.map(v=>v.trim()))],sourceAssetRoles:requestedSourceRoles.map(item=>({...item,assetId:item.assetId.trim()})),brandVersion:campaign.brandVersion,brandDigest:campaign.brandDigest};
     return {id:idFactory(),campaignId,sequence:existing.length+index+1,status:"draft",spec,digest:digest(spec),provider:null,model:null,quote:null,reservationId:null,generatedAssetId:null,createdAt:clock().toISOString(),lineage:{parentCampaignId:campaignId,brandVersion:campaign.brandVersion,sourceAssetIds:spec.sourceAssetIds}};
    });
    const updated={...campaign,variants:[...existing,...variants]};
    const saved=await save({...state,campaigns:state.campaigns.map(item=>item.id===campaignId?updated:item)});
    return response(201,{campaignId,variants,workspaceRevision:saved.revision,providerCalls:0,creditsCharged:0,published:false});
   }
   if(method==="POST"&&action==="reviews"){
    const variantId=clean(body.variantId,256),decision=body.decision,notes=typeof body.notes==="string"?body.notes.trim().slice(0,2000):"";
    if(!variantId||!["approved_for_production","rejected"].includes(decision))return errorResponse(400,"CAMPAIGN_REVIEW_INVALID","Provide a variant ID and approved_for_production or rejected decision.");
    const variants=campaign.variants||[],target=variants.find(item=>item.id===variantId);
    if((campaign.reviewEvents||[]).length>=2000)return errorResponse(409,"CAMPAIGN_REVIEW_LIMIT_REACHED","A campaign is limited to 2,000 persisted review events.");
    if(!target)return errorResponse(404,"CAMPAIGN_VARIANT_NOT_FOUND","Campaign variant not found.");
    if(target.status==="generated"||target.status==="published")return errorResponse(409,"CAMPAIGN_VARIANT_IMMUTABLE","Generated or published assets cannot be re-reviewed through this endpoint.");
    const event={id:idFactory(),variantId,decision,notes,reviewedBy:user.id,reviewedAt:clock().toISOString(),brandVersion:campaign.brandVersion};
    const updated={...campaign,variants:variants.map(item=>item.id===variantId?{...item,status:decision,lastReviewEventId:event.id}:item),reviewEvents:[...(campaign.reviewEvents||[]),event]};
    const saved=await save({...state,campaigns:state.campaigns.map(item=>item.id===campaignId?updated:item)});
    return response(200,{campaignId,variant:updated.variants.find(item=>item.id===variantId),reviewEvent:event,workspaceRevision:saved.revision,providerCalls:0,published:false});
   }
   if(method==="POST"&&action==="assurance"){
    const dna=isObject(snapshot.document.creativeDNA)?snapshot.document.creativeDNA:{};
    const pinned=(dna.versions||[]).find(item=>item.version===campaign.brandVersion&&item.digest===campaign.brandDigest&&item.status==="approved");
    if(!pinned)return errorResponse(409,"CAMPAIGN_BRAND_SNAPSHOT_MISSING","Assurance requires the campaign's pinned approved Creative DNA snapshot.");
    if(state.assuranceReports.length>=1000)return errorResponse(409,"CREATIVE_ASSURANCE_PROJECT_LIMIT_REACHED","A project is limited to 1,000 persisted creative assurance reports.");
    const variantId=body.variantId===undefined||body.variantId===""?null:clean(body.variantId,256);
    const variant=variantId?(campaign.variants||[]).find(item=>item.id===variantId):null;
    if(body.variantId!==undefined&&body.variantId!==""&&!variant)return errorResponse(404,"CAMPAIGN_VARIANT_NOT_FOUND","The selected variant does not belong to this campaign.");
    const assetId=body.assetId===undefined||body.assetId===""?null:clean(body.assetId,256);
    if(body.assetId!==undefined&&body.assetId!==""&&!assetId)return errorResponse(400,"CREATIVE_ASSURANCE_ASSET_ID_INVALID","Asset ID must be a non-empty string no longer than 256 characters.");
    const approvedAssets=new Set((pinned.profile?.assetReferences||[]).map(item=>item?.assetId).filter(value=>typeof value==="string"));
    if(assetId&&!approvedAssets.has(assetId))return errorResponse(400,"CREATIVE_ASSURANCE_ASSET_NOT_APPROVED","The asset is not referenced by the campaign's pinned approved Creative DNA version.");
    const headline=typeof body.headline==="string"?body.headline.trim():"";
    const bodyCopy=typeof body.bodyCopy==="string"?body.bodyCopy.trim():"";
    const disclaimer=typeof body.disclaimer==="string"?body.disclaimer.trim():"";
    const cta=typeof body.cta==="string"?body.cta.trim():"";
    const claims=body.claims===undefined?[]:body.claims;
    if([headline,bodyCopy,disclaimer,cta].some(value=>value.length>4000)||!Array.isArray(claims)||claims.length>20||claims.some(value=>typeof value!=="string"||!value.trim()||value.length>500))return errorResponse(400,"CREATIVE_ASSURANCE_INPUT_INVALID","Creative copy fields are limited to 4,000 characters and claims to 20 entries of 500 characters.");
    const copy=[headline,bodyCopy,disclaimer,cta].filter(Boolean).join("\\n").toLocaleLowerCase("en");
    const allSuppliedText=[copy,...claims.map(value=>value.trim().toLocaleLowerCase("en"))].join("\\n");
    const rules=isObject(pinned.profile?.rules)?pinned.profile.rules:{};
    const brandAssetIds=body.brandAssetIds===undefined?[]:body.brandAssetIds;
    if(!Array.isArray(brandAssetIds)||brandAssetIds.length>30||brandAssetIds.some(value=>typeof value!=="string"||!value.trim()||value.length>256)||new Set(brandAssetIds).size!==brandAssetIds.length)return errorResponse(400,"CREATIVE_ASSURANCE_BRAND_ASSETS_INVALID","Brand asset IDs must be a unique list of up to 30 non-empty identifiers.");
    const requiredBrandAssetIds=Array.isArray(rules.requiredAssetIds)?[...new Set(rules.requiredAssetIds.filter(value=>typeof value==="string"&&value.trim()))]:[];
    const approvedBrandAssetIds=new Set((pinned.profile?.assetReferences||[]).map(item=>item?.assetId).filter(value=>typeof value==="string"&&value.trim()));
    const missingBrandAssetIds=requiredBrandAssetIds.filter(value=>!brandAssetIds.includes(value));
    const unapprovedBrandAssetIds=brandAssetIds.filter(value=>!approvedBrandAssetIds.has(value));
    const checks=[];
    const add=(code,severity,label,evidence)=>checks.push({code,severity,label,evidence});
    if(requiredBrandAssetIds.length||brandAssetIds.length){
     const compliant=missingBrandAssetIds.length===0&&unapprovedBrandAssetIds.length===0;
     add("BRAND_ASSET_COVERAGE",compliant?"pass":"block","Required brand asset coverage",compliant?"All required brand asset identifiers are present and approved.":JSON.stringify({missingRequiredAssetIds:missingBrandAssetIds,unapprovedAssetIds:unapprovedBrandAssetIds}));
    }
    for(const phrase of Array.isArray(rules.mustInclude)?rules.mustInclude:[])if(typeof phrase==="string"&&phrase.trim())add("BRAND_REQUIRED_PHRASE",copy.includes(phrase.toLocaleLowerCase("en") )?"pass":"warning","Required brand phrase: "+phrase,copy.includes(phrase.toLocaleLowerCase("en"))?"Present":"Not found in supplied copy.");
    for(const phrase of Array.isArray(rules.mustAvoid)?rules.mustAvoid:[])if(typeof phrase==="string"&&phrase.trim())add("BRAND_PROHIBITED_PHRASE",allSuppliedText.includes(phrase.toLocaleLowerCase("en"))?"block":"pass","Prohibited brand phrase: "+phrase,allSuppliedText.includes(phrase.toLocaleLowerCase("en"))?"Found in supplied copy or claims":"Not found.");
    for(const phrase of Array.isArray(rules.disclaimers)?rules.disclaimers:[])if(typeof phrase==="string"&&phrase.trim())add("BRAND_REQUIRED_DISCLOSURE",copy.includes(phrase.toLocaleLowerCase("en"))?"pass":"block","Required disclosure: "+phrase,copy.includes(phrase.toLocaleLowerCase("en"))?"Present":"Missing from supplied copy.");
    if(campaign.primaryCta)add("CAMPAIGN_CTA_ALIGNMENT",cta.toLocaleLowerCase("en").includes(campaign.primaryCta.toLocaleLowerCase("en"))?"pass":"warning","Campaign CTA alignment",cta.toLocaleLowerCase("en").includes(campaign.primaryCta.toLocaleLowerCase("en"))?"Primary campaign CTA is present":"CTA does not contain the campaign's primary CTA.");
    if(claims.length)add("CLAIMS_HUMAN_VERIFICATION",body.claimsVerified===true?"pass":"block","Claims verification",body.claimsVerified===true?"User confirms claims were verified":"Claims were supplied without explicit human verification.");
    else add("CLAIMS_DISCLOSURE","warning","Claims inventory","No structured claims were submitted; factual claims in free text were not automatically detected.");
    add("RIGHTS_CONFIRMATION",body.rightsConfirmed===true?"pass":"block","Asset rights confirmation",body.rightsConfirmed===true?"User confirms usage rights":"Rights confirmation is missing; verify licences, releases and permissions.");
    if(assetId){
     const passports=state.rightsPassports.filter(item=>item.campaignId===campaignId&&item.assetId===assetId).reverse();
     const passport=passports[0]||null,now=clock().getTime();
     const valid=Boolean(passport&&passport.status==="approved"&&(!passport.expiresAt||Date.parse(passport.expiresAt)>now)&&passport.modelReleaseStatus!=="pending");
     add("ASSET_RIGHTS_PASSPORT",valid?"pass":"block","Independent asset rights review",!passport?"No rights passport exists for this source asset.":passport.status!=="approved"?"Rights passport is "+passport.status+".":passport.expiresAt&&Date.parse(passport.expiresAt)<=now?"Rights passport has expired.":passport.modelReleaseStatus==="pending"?"Required model or talent release is pending.":"A separate project reviewer approved the rights passport.");
     const channel=String(body.channel||"").trim().toLowerCase(),territory=String(body.territory||"").trim().toUpperCase();
     if(channel)add("ASSET_RIGHTS_CHANNEL_SCOPE",passport?.channels?.includes(channel)?"pass":"block","Asset distribution channel",passport?.channels?.includes(channel)?"Channel is covered by the approved rights passport.":"Requested channel is outside the approved rights scope.");
     else add("ASSET_RIGHTS_CHANNEL_SCOPE","warning","Asset distribution channel","No channel supplied; verify permitted distribution before use.");
     if(territory)add("ASSET_RIGHTS_TERRITORY_SCOPE",passport?.territories?.includes(territory)?"pass":"block","Asset territory scope",passport?.territories?.includes(territory)?"Territory is covered by the approved rights passport.":"Requested territory is outside the approved rights scope.");
     else add("ASSET_RIGHTS_TERRITORY_SCOPE","warning","Asset territory scope","No territory supplied; verify permitted territory before use.");
     if(passport?.expiresAt)add("ASSET_RIGHTS_EXPIRY",Date.parse(passport.expiresAt)>now?"pass":"block","Asset rights expiry",Date.parse(passport.expiresAt)>now?"Rights passport remains within its declared term.":"Rights passport has expired.");
    }else add("ASSET_RIGHTS_PASSPORT","warning","Asset rights passport","No specific source asset was selected; this preflight cannot evaluate asset-level rights.");

    const ratio=typeof body.aspectRatio==="string"?body.aspectRatio.trim():"";
    if(ratio)add("PLACEMENT_ASPECT_RATIO",aspects.has(ratio)?"pass":"warning","Placement aspect ratio",aspects.has(ratio)?ratio+" is supported":"Aspect ratio is outside supported campaign presets.");
    else add("PLACEMENT_ASPECT_RATIO","warning","Placement aspect ratio","Not supplied; verify platform placement requirements.");
    const width=Number(body.width),height=Number(body.height);
    if(body.width!==undefined||body.height!==undefined){
     const valid=Number.isSafeInteger(width)&&Number.isSafeInteger(height)&&width>=720&&height>=720&&width<=16384&&height<=16384;
     add("DELIVERY_RESOLUTION",valid?"pass":"warning","Delivery resolution",valid?width+" × "+height+" supplied":"Resolution is missing or below the 720-pixel minimum edge.");
    }else add("DELIVERY_RESOLUTION","warning","Delivery resolution","Not supplied; technical media inspection is still required.");
    const duration=body.durationSec===undefined||body.durationSec===""?null:Number(body.durationSec);
    if(duration!==null)add("PLACEMENT_DURATION",Number.isSafeInteger(duration)&&duration>=3&&duration<=180?"pass":"warning","Placement duration",Number.isSafeInteger(duration)&&duration>=3&&duration<=180?duration+" seconds":"Duration must be between 3 and 180 seconds.");
    else add("PLACEMENT_DURATION","warning","Placement duration","Not supplied; verify platform limits.");
    if(variant?.spec?.aspectRatios?.length&&ratio&&!variant.spec.aspectRatios.includes(ratio))add("VARIANT_ASPECT_MISMATCH","warning","Variant aspect ratio","Supplied ratio differs from the selected variant specification.");
    const variantDurations=Array.isArray(variant?.spec?.durationsSec)?variant.spec.durationsSec:Number.isSafeInteger(variant?.spec?.durationsSec)?[variant.spec.durationsSec]:[];
    if(variantDurations.length&&duration!==null&&!variantDurations.includes(duration))add("VARIANT_DURATION_MISMATCH","warning","Variant duration","Supplied duration differs from the selected variant specification.");
    const blocked=checks.filter(item=>item.severity==="block").length,warnings=checks.filter(item=>item.severity==="warning").length;
    const deductions=checks.reduce((sum,item)=>sum+(item.severity==="block"?25:item.severity==="warning"?8:0),0);
    const score=Math.max(0,100-deductions);
    const status=blocked?"blocked":warnings?"review_required":"ready_for_human_approval";
    const report={id:idFactory(),campaignId,variantId,assetId,brandVersion:campaign.brandVersion,brandDigest:campaign.brandDigest,score,status,checks,counts:{passed:checks.filter(item=>item.severity==="pass").length,warnings,blocked},claims:claims.map(value=>value.trim()),brandAssetIds,claimsVerified:body.claimsVerified===true,rightsConfirmed:body.rightsConfirmed===true,rightsPassportId:assetId?(state.rightsPassports.filter(item=>item.campaignId===campaignId&&item.assetId===assetId).reverse()[0]?.id||null):null,createdBy:user.id,createdAt:clock().toISOString(),limitations:["Rule-based checks cover only supplied text and metadata; no image, video, audio, legal, trademark or platform-policy classifier ran.","A score is a triage aid, not certification, legal advice or a guarantee of ad approval.","Human review and technical media inspection remain mandatory; this report never authorizes publication.","Factual claims are not automatically extracted from free text; users must enumerate every claim for human substantiation."] ,inputDigest:digest({headline,bodyCopy,disclaimer,cta,claims:claims.map(value=>value.trim()),brandAssetIds,assetId,variantId,channel:body.channel??null,territory:body.territory??null,aspectRatio:ratio,durationSec:duration,width:body.width??null,height:body.height??null,rightsPassportId:assetId?(state.rightsPassports.filter(item=>item.campaignId===campaignId&&item.assetId===assetId).reverse()[0]?.id||null):null})};
    const campaignReports=state.assuranceReports.filter(item=>item.campaignId===campaignId);
    if(campaignReports.length>=100)return errorResponse(409,"CREATIVE_ASSURANCE_CAMPAIGN_LIMIT_REACHED","A campaign is limited to 100 persisted assurance reports.");
    if(Buffer.byteLength(JSON.stringify([...state.assuranceReports,report]),"utf8")>1024*1024)return errorResponse(409,"CREATIVE_ASSURANCE_STORAGE_LIMIT_REACHED","Persisted creative assurance reports are limited to 1 MB per project.");
    const saved=await save({...state,assuranceReports:[...state.assuranceReports,report]});
    return response(201,{report,workspaceRevision:saved.revision,providerCalls:0,creditsCharged:0,published:false});
   }
   if(method==="POST"&&action==="creative-performance"){
    const csv=typeof body.csv==="string"?body.csv:null;
    if(!csv)return errorResponse(400,"CREATIVE_PERFORMANCE_CSV_REQUIRED","Provide a creative-level CSV export to import.");
    const imported=parseCampaignPerformanceCsv(csv,clock().toISOString());
    if(!imported.creatives.length)return errorResponse(400,"CREATIVE_PERFORMANCE_IDENTIFIERS_REQUIRED","The CSV must include an ad or creative name or ID column and at least one valid creative row.",{warnings:imported.warnings});
    const campaignReports=state.creativePerformanceReports.filter(item=>item.campaignId===campaignId);
    const reportDigest=digest({campaignId,periodStart:imported.periodStart,periodEnd:imported.periodEnd,currency:imported.totals.currency,totals:imported.totals,creatives:imported.creatives});
    const duplicate=campaignReports.find(item=>item.digest===reportDigest);
    if(duplicate)return response(200,{report:duplicate,unchanged:true,workspaceRevision:current});
    if(campaignReports.length>=25)return errorResponse(409,"CREATIVE_PERFORMANCE_CAMPAIGN_LIMIT_REACHED","A campaign is limited to 25 creative performance snapshots.");
    if(state.creativePerformanceReports.length>=500)return errorResponse(409,"CREATIVE_PERFORMANCE_PROJECT_LIMIT_REACHED","A project is limited to 500 creative performance snapshots.");
    const revision=campaignReports.length+1;
    const snapshot=createCreativePerformanceSnapshot(imported,revision);
    const history=campaignReports.map(item=>item.snapshot);
    const analysis=analyzeCreativePerformance(snapshot,history);
    const report={id:idFactory(),campaignId,digest:reportDigest,sourceName:clean(body.sourceName,160)||"Creative performance CSV",importedBy:user.id,
     importedAt:imported.importedAt,periodStart:imported.periodStart,periodEnd:imported.periodEnd,currency:imported.totals.currency,
     rowCount:imported.totals.rows,totals:imported.totals,creativeCount:imported.creatives.length,warnings:imported.warnings,
     snapshot,analysis,createdAt:clock().toISOString()};
    if(Buffer.byteLength(JSON.stringify([...state.creativePerformanceReports,report]),"utf8")>512*1024)
     return errorResponse(409,"CREATIVE_PERFORMANCE_STORAGE_LIMIT_REACHED","Creative performance snapshots are limited to 512 KB per project. Import a smaller reporting period or fewer creative rows.");
    const creativeExperimentPlans=state.creativeExperimentPlans.map(plan=>
     plan.campaignId===campaignId&&plan.source?.snapshotRevision!==snapshot.revision&&plan.status!=="stale_evidence"
      ?{...plan,status:"stale_evidence",staleAt:clock().toISOString()}
      :plan);
    const saved=await save({...state,creativePerformanceReports:[...state.creativePerformanceReports,report],creativeExperimentPlans});
    return response(201,{report,workspaceRevision:saved.revision,providerCalls:0,creditsCharged:0,budgetChanges:0,published:false});
   }
   if(method==="POST"&&action==="performance/import"){
    const csv=typeof body.csv==="string"?body.csv:null;
    if(!csv)return errorResponse(400,"PERFORMANCE_CSV_REQUIRED","Provide the CSV contents to import.");
    const rows=csvRows(csv),variants=new Map((campaign.variants||[]).map(item=>[item.id,item]));
    const normalizedRows=rows.map((row,index)=>{
     const platform=row.platform.toLowerCase(),variant=variants.get(row.variant_id);
     const start=isoDate(row.report_start),end=isoDate(row.report_end);
     const attribution=numberCell(row,"attribution_window_days",{integer:true,min:1,max:365});
     const impressions=numberCell(row,"impressions",{integer:true}),clicks=numberCell(row,"clicks",{integer:true});
     const spend=numberCell(row,"spend_usd"),conversions=numberCell(row,"conversions"),revenue=numberCell(row,"revenue_usd");
     if(!platforms.has(platform)||row.campaign_id!==campaignId||!variant||!start||!end||end<start||!attribution||impressions===null||clicks===null||clicks>impressions||spend===null||conversions===null||revenue===null)
      throw Object.assign(new TypeError("Performance CSV row "+(index+2)+" has invalid identity, date, attribution or metric values."),{code:"PERFORMANCE_CSV_ROW_INVALID"});
     return {platform,campaignId,variantId:variant.id,reportStart:start,reportEnd:end,attributionWindowDays:attribution,impressions,clicks,spendUsd:spend,conversions,revenueUsd:revenue};
    });
    const seen=new Set();
    for(const row of normalizedRows){const key=[row.platform,row.variantId,row.reportStart,row.reportEnd,row.attributionWindowDays].join("|");if(seen.has(key))return errorResponse(409,"PERFORMANCE_REPORT_DUPLICATE_ROWS","CSV contains duplicate platform, variant, period and attribution rows.");seen.add(key);}
    const reportDigest=digest({campaignId,rows:normalizedRows});
    const existingReport=state.reports.find(item=>item.digest===reportDigest);
    if(existingReport)return response(200,{report:{...existingReport,rows:undefined},insights:state.insights.filter(item=>item.reportId===existingReport.id),workspaceRevision:current,unchanged:true});
    if(state.reports.length>=25)return errorResponse(409,"PERFORMANCE_REPORT_LIMIT_REACHED","A project is limited to 25 persisted performance reports.");
    const report={id:idFactory(),campaignId,digest:reportDigest,sourceName:clean(body.sourceName,160)||"CSV import",importedBy:user.id,importedAt:clock().toISOString(),rowCount:normalizedRows.length,rows:normalizedRows,metrics:metricSummary(normalizedRows),economicsScope:{measure:"revenue_after_paid_media_spend",excludes:["creative_generation_cost","provider_cost","payment_processing_fees","taxes","refunds","support_costs","other_operating_costs"],isNetProfit:false}};
    const insights=createInsights(campaign,report,campaign.variants||[],idFactory);
    if(state.insights.length+insights.length>2500)return errorResponse(409,"CAMPAIGN_INSIGHT_LIMIT_REACHED","The project has reached its 2,500 persisted-insight limit.");
    const saved=await save({...state,reports:[...state.reports,report],insights:[...state.insights,...insights],campaigns:state.campaigns.map(item=>item.id===campaignId?{...item,performanceReportIds:[...(item.performanceReportIds||[]),report.id]}:item)});
    return response(201,{report:{...report,rows:undefined},insights,workspaceRevision:saved.revision});
   }
   if(method==="POST"&&action==="insights"&&approval){
    const insight=state.insights.find(item=>item.id===childId&&item.campaignId===campaignId);
    if(!insight)return errorResponse(404,"CAMPAIGN_INSIGHT_NOT_FOUND","Campaign learning not found.");
    if(insight.status==="approved")return response(200,{insight,unchanged:true,workspaceRevision:current});
    if(insight.status!=="pending_approval")return errorResponse(409,"CAMPAIGN_INSIGHT_NOT_APPROVABLE","Only evidence-qualified pending learnings can be approved.");
    if(state.approvedLearnings.length>=500)return errorResponse(409,"CAMPAIGN_LEARNING_LIMIT_REACHED","The project has reached its 500 reusable-learning limit.");
    const approved={...insight,status:"approved",approvedBy:user.id,approvedAt:clock().toISOString()};
    const learningId=idFactory();
    const saved=await save({...state,insights:state.insights.map(item=>item.id===childId?approved:item),campaigns:state.campaigns.map(item=>item.id===campaignId?{...item,approvedLearningIds:[...(item.approvedLearningIds||[]),learningId]}:item),approvedLearnings:[...state.approvedLearnings,{id:learningId,status:"approved",campaignId,insightId:childId,sourceReportId:insight.reportId,sourcePlatform:insight.cohort?.platform??null,sourcePeriod:insight.cohort?.reportingPeriod??null,variantId:insight.variantId,metric:insight.metric,value:insight.value,confidence:insight.confidence,creativeElements:insight.creativeElements||{},approvedBy:user.id,approvedAt:approved.approvedAt,expiresAt:new Date(Date.parse(approved.approvedAt)+180*86400000).toISOString(),caveat:insight.caveat}]});
    return response(200,{insight:approved,workspaceRevision:saved.revision});
   }
   return errorResponse(405,"METHOD_NOT_ALLOWED","Campaign route does not support this method or action.");
  }catch(error){
   if(error instanceof CorePostgresPermissionError||error?.code==="CORE_POSTGRES_PERMISSION_DENIED")return errorResponse(403,"PROJECT_ACCESS_DENIED","You do not have permission to access this project.");
   if(error instanceof WorkspaceRevisionConflictError||error?.code==="WORKSPACE_REVISION_CONFLICT")return errorResponse(409,"WORKSPACE_REVISION_CONFLICT","The project workspace changed. Reload before continuing.",{currentRevision:error.currentRevision??null});
   if(error instanceof TypeError||error?.code==="CAMPAIGN_PERFORMANCE_IMPORT_INVALID")return errorResponse(400,error.code||"CAMPAIGN_INPUT_INVALID",error.message,error.requiredHeaders?{requiredHeaders:error.requiredHeaders}:{});
   return errorResponse(503,error?.code||"CAMPAIGN_INTELLIGENCE_UNAVAILABLE","Campaign intelligence could not be saved. No generation or publication was started.");
  }
 }});
}
