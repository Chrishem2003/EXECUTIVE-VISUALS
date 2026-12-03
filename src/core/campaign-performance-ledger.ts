type Metadata=Record<string,unknown>;
export interface CampaignPerformanceInput {
 creativeName:string; channel:string; periodStart:string; periodEnd:string;
 impressions:number; clicks:number; conversions:number; spendUsd:number; revenueUsd:number;
 source:"manual"|"platform_export"; notes?:string;
}
export interface CampaignPerformanceRecord extends CampaignPerformanceInput {
 id:string; recordedAt:string; metrics:{
 ctrPercent:number|null; conversionRatePercent:number|null; costPerClickUsd:number|null;
 costPerAcquisitionUsd:number|null; returnOnAdSpend:number|null; revenuePerThousandImpressionsUsd:number|null;
 };
 assessment:"insufficient_data"|"promising_signal"|"needs_review";
}
export interface CampaignPerformanceReport {
 schemaVersion:1; records:CampaignPerformanceRecord[]; summary:{
 totalSpendUsd:number; totalRevenueUsd:number; blendedRoas:number|null;
 totalImpressions:number; totalClicks:number; totalConversions:number;
 };
}
const clean=(v:unknown,max:number)=>typeof v==="string"?v.replace(/[\u0000-\u001f\u007f]/g," ").trim().replace(/\s+/g," ").slice(0,max):"";
const amount=(v:unknown,label:string)=>{const n=Number(v);if(!Number.isFinite(n)||n<0||n>100000000)throw new Error(label+" must be a non-negative amount within the supported range.");return Math.round(n*100)/100;};
const count=(v:unknown,label:string)=>{const n=Number(v);if(!Number.isSafeInteger(n)||n<0||n>1000000000000)throw new Error(label+" must be a non-negative whole number.");return n;};
const round=(n:number)=>Math.round(n*10000)/10000;
export function normalizeCampaignPerformanceInput(input:unknown):CampaignPerformanceInput{
 if(!input||typeof input!=="object"||Array.isArray(input))throw new Error("Performance entry must be an object.");
 const raw=input as Record<string,unknown>,creativeName=clean(raw.creativeName,120),channel=clean(raw.channel,80);
 const periodStart=clean(raw.periodStart,10),periodEnd=clean(raw.periodEnd,10);
 if(!creativeName||!channel)throw new Error("Add a creative name and channel.");
 const datePattern=/^\d{4}-\d{2}-\d{2}$/;
 if(!datePattern.test(periodStart)||!datePattern.test(periodEnd)||!Number.isFinite(Date.parse(periodStart+"T00:00:00Z"))||!Number.isFinite(Date.parse(periodEnd+"T00:00:00Z"))||periodStart>periodEnd)throw new Error("Enter a valid reporting date range with the end on or after the start.");
 const source=raw.source==="platform_export"?"platform_export":raw.source==="manual"?"manual":null;
 if(!source)throw new Error("Choose a supported performance data source.");
 const impressions=count(raw.impressions,"Impressions"),clicks=count(raw.clicks,"Clicks"),conversions=count(raw.conversions,"Conversions");
 if(clicks>impressions)throw new Error("Clicks cannot exceed impressions.");
 if(conversions>clicks)throw new Error("Conversions cannot exceed clicks.");
 return {creativeName,channel,periodStart,periodEnd,impressions,clicks,conversions,spendUsd:amount(raw.spendUsd,"Spend"),revenueUsd:amount(raw.revenueUsd,"Revenue"),source,notes:clean(raw.notes,500)};
}
function calculate(input:CampaignPerformanceInput):CampaignPerformanceRecord["metrics"]{
 const {impressions,clicks,conversions,spendUsd, revenueUsd}=input;
 return {ctrPercent:impressions?round(clicks/impressions*100):null,conversionRatePercent:clicks?round(conversions/clicks*100):null,costPerClickUsd:clicks?round(spendUsd/clicks):null,costPerAcquisitionUsd:conversions?round(spendUsd/conversions):null,returnOnAdSpend:spendUsd?round(revenueUsd/spendUsd):null,revenuePerThousandImpressionsUsd:impressions?round(revenueUsd/impressions*1000):null};
}
export function buildCampaignPerformanceRecord(input:unknown,options:{id:string;recordedAt?:string}):CampaignPerformanceRecord{
 const normalized=normalizeCampaignPerformanceInput(input),id=clean(options.id,120),recordedAt=options.recordedAt??new Date().toISOString();
 if(!id)throw new Error("A unique performance record ID is required.");
 if(!Number.isFinite(Date.parse(recordedAt)))throw new Error("Performance record timestamp must be valid.");
 const assessment=normalized.impressions<1000||normalized.clicks<30?"insufficient_data":(calculate(normalized).returnOnAdSpend??0)>=1?"promising_signal":"needs_review";
 return {...normalized,id,recordedAt:new Date(recordedAt).toISOString(),metrics:calculate(normalized),assessment};
}
export function readCampaignPerformanceReport(metadata:unknown):CampaignPerformanceReport{
 const raw=metadata&&typeof metadata==="object"&&!Array.isArray(metadata)?(metadata as Metadata).campaignPerformance:null;
 const records=raw&&typeof raw==="object"&&!Array.isArray(raw)&&Array.isArray((raw as Record<string,unknown>).records)?(raw as {records:unknown[]}).records:[];
 const valid=records.filter((r):r is CampaignPerformanceRecord=>!!r&&typeof r==="object"&&typeof (r as CampaignPerformanceRecord).id==="string"&&typeof (r as CampaignPerformanceRecord).creativeName==="string"&&!!(r as CampaignPerformanceRecord).metrics).slice(-50);
 const totalSpendUsd=round(valid.reduce((sum,r)=>sum+r.spendUsd,0)),totalRevenueUsd=round(valid.reduce((sum,r)=>sum+r.revenueUsd,0));
 const totalImpressions=valid.reduce((sum,r)=>sum+r.impressions,0),totalClicks=valid.reduce((sum,r)=>sum+r.clicks,0),totalConversions=valid.reduce((sum,r)=>sum+r.conversions,0);
 return {schemaVersion:1,records:valid,summary:{totalSpendUsd,totalRevenueUsd,blendedRoas:totalSpendUsd?round(totalRevenueUsd/totalSpendUsd):null,totalImpressions,totalClicks,totalConversions}};
}
export function saveCampaignPerformanceRecord(metadata:Metadata,input:unknown,options:{id:string;recordedAt?:string}):Metadata{
 if(!metadata||typeof metadata!=="object"||Array.isArray(metadata))throw new Error("Timeline metadata must be an object.");
 const report=readCampaignPerformanceReport(metadata),record=buildCampaignPerformanceRecord(input,options);
 if(report.records.some(item=>item.id===record.id))throw new Error("This performance record ID already exists.");
 return {...metadata,campaignPerformance:{schemaVersion:1,records:[...report.records,record].slice(-50)}};
}
export function removeCampaignPerformanceRecord(metadata:Metadata,id:string):Metadata{
 const report=readCampaignPerformanceReport(metadata),next=report.records.filter(item=>item.id!==id);
 if(next.length===report.records.length)throw new Error("Performance record was not found.");
 return {...metadata,campaignPerformance:{schemaVersion:1,records:next}};
}
