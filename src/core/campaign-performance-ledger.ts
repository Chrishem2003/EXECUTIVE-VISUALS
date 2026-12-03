export type CampaignPerformanceSource = "manual" | "meta" | "tiktok" | "youtube" | "other";
export type CampaignAttributionModel = "last_click" | "first_click" | "linear" | "platform_reported" | "blended";
export type CampaignAttributionWindow = "1d_click" | "7d_click" | "28d_click" | "1d_view_7d_click" | "platform_default" | "not_applicable";
export interface CampaignPerformanceInput {
  id?: string;
  campaignName: string;
  variantId: string;
  channel: string;
  source: CampaignPerformanceSource;
  sourceRecordId: string;
  periodStart: string;
  periodEnd: string;
  currency: string;
  impressions: number;
  clicks: number;
  conversions: number;
  adSpendMinor: number;
  productionCostMinor: number;
  grossRevenueMinor: number;
  refundsMinor: number;
  attributionModel: CampaignAttributionModel;
  attributionWindow: CampaignAttributionWindow;
}
export interface CampaignPerformanceSnapshot extends CampaignPerformanceInput {
  id: string;
  createdAt: string;
  schemaVersion: 1;
}
export interface CampaignPerformanceMetrics {
  campaignName: string;
  source: CampaignPerformanceSource;
  currency: string;
  currencyMinorUnitDigits: number;
  attributionModel: CampaignAttributionModel;
  attributionWindow: CampaignAttributionWindow;
  snapshotCount: number;
  impressions: number;
  clicks: number;
  conversions: number;
  adSpendMinor: number;
  productionCostMinor: number;
  grossRevenueMinor: number;
  refundsMinor: number;
  netRevenueMinor: number;
  totalCostMinor: number;
  contributionProfitMinor: number;
  contributionMarginPercent: number | null;
  clickThroughRatePercent: number | null;
  clickToConversionRatePercent: number | null;
  costPerClickMinor: number | null;
  costPerThousandImpressionsMinor: number | null;
  costPerAcquisitionMinor: number | null;
  returnOnAdSpend: number | null;
  returnOnTotalCost: number | null;
}
type Metadata = Record<string, unknown>;
const ZERO_DECIMAL_CURRENCIES = new Set(["BIF","CLP","DJF","GNF","ISK","JPY","KMF","KRW","PYG","RWF","UGX","UYI","VND","VUV","XAF","XOF","XPF"]);
const isRecord=(value:unknown):value is Metadata=>Boolean(value)&&typeof value==="object"&&!Array.isArray(value);
const clean=(value:unknown,max:number)=>typeof value==="string"?value.replace(/[\u0000-\u001f\u007f]/g," ").trim().replace(/\s+/g," ").slice(0,max):"";
const safeCount=(value:unknown)=>Number.isSafeInteger(value)&&Number(value)>=0;
export function currencyMinorUnitDigits(currency:string):0|2 {
  const code=clean(currency,3).toUpperCase();
  if(!/^[A-Z]{3}$/.test(code))throw new Error("Enter a valid three-letter ISO currency code.");
  return ZERO_DECIMAL_CURRENCIES.has(code)?0:2;
}
export function parseCampaignMoneyToMinor(value:unknown,currency:string):number {
  const digits=currencyMinorUnitDigits(currency),raw=typeof value==="string"?value.trim():String(value??"");
  if(!/^\d+(?:\.\d+)?$/.test(raw))throw new Error("Enter a non-negative monetary amount.");
  const [whole,fraction=""]=raw.split(".");
  if((digits===0&&fraction.length>0)||(digits===2&&fraction.length>2))throw new Error(currency+" accepts "+digits+" decimal place(s) in this ledger.");
  const factor=digits===0?1:100;
  const minor=Number(whole)*factor+(digits===0?0:Number((fraction+"00").slice(0,2)));
  if(!Number.isSafeInteger(minor)||minor<0)throw new Error("Monetary amount is outside the supported range.");
  return minor;
}
function normalizeSnapshot(input:CampaignPerformanceInput,createdAt:string,idFactory:()=>string):CampaignPerformanceSnapshot {
  if(!isRecord(input))throw new Error("Campaign performance data is required.");
  const campaignName=clean(input.campaignName,120),variantId=clean(input.variantId,160),channel=clean(input.channel,80),sourceRecordId=clean(input.sourceRecordId,180);
  const currency=clean(input.currency,3).toUpperCase();
  currencyMinorUnitDigits(currency);
  const periodStart=clean(input.periodStart,10),periodEnd=clean(input.periodEnd,10);
  if(!campaignName||!variantId||!channel)throw new Error("Campaign name, creative variant and channel are required.");
  if(!["manual","meta","tiktok","youtube","other"].includes(input.source))throw new Error("Select a supported performance data source.");
  if(!["last_click","first_click","linear","platform_reported","blended"].includes(input.attributionModel))throw new Error("Select a supported attribution model.");
  if(!["1d_click","7d_click","28d_click","1d_view_7d_click","platform_default","not_applicable"].includes(input.attributionWindow))throw new Error("Select a supported attribution window.");
  if(!/^\d{4}-\d{2}-\d{2}$/.test(periodStart)||!Number.isFinite(Date.parse(periodStart+"T00:00:00Z"))||!/^\d{4}-\d{2}-\d{2}$/.test(periodEnd)||!Number.isFinite(Date.parse(periodEnd+"T00:00:00Z"))||periodStart>periodEnd)throw new Error("Choose a valid reporting period with the end date on or after the start date.");
  for(const key of ["impressions","clicks","conversions"] as const)if(!safeCount(input[key]))throw new Error(key+" must be a non-negative safe integer.");
  for(const key of ["adSpendMinor","productionCostMinor","grossRevenueMinor","refundsMinor"] as const)if(!safeCount(input[key]))throw new Error(key+" must be a non-negative integer in the currency's minor unit.");
  const id=clean(input.id,160)||idFactory();
  if(!id||id.length>160)throw new Error("Performance snapshot requires a bounded unique ID.");
  if(!Number.isFinite(Date.parse(createdAt)))throw new Error("Performance snapshot time must be valid.");
  return {schemaVersion:1,id,campaignName,variantId,channel,source:input.source,sourceRecordId,periodStart,periodEnd,currency,impressions:input.impressions,clicks:input.clicks,conversions:input.conversions,adSpendMinor:input.adSpendMinor,productionCostMinor:input.productionCostMinor,grossRevenueMinor:input.grossRevenueMinor,refundsMinor:input.refundsMinor,attributionModel:input.attributionModel,attributionWindow:input.attributionWindow,createdAt:new Date(createdAt).toISOString()};
}
export function appendCampaignPerformanceSnapshot(metadata:Metadata,input:CampaignPerformanceInput,options:{createdAt?:string;idFactory?:()=>string}={}):Metadata {
  if(!isRecord(metadata))throw new Error("Timeline metadata must be an object.");
  const current=readCampaignPerformanceLedger(metadata);
  if(current.length>=500)throw new Error("Campaign performance ledger is full (500 snapshots). Archive older reporting periods before adding more.");
  const snapshot=normalizeSnapshot(input,options.createdAt??new Date().toISOString(),options.idFactory??(()=>{if(typeof globalThis.crypto?.randomUUID!=="function")throw new Error("A secure UUID generator is required.");return globalThis.crypto.randomUUID();}));
  if(current.some(item=>item.id===snapshot.id))throw new Error("This performance snapshot ID already exists.");
  if(snapshot.sourceRecordId&&current.some(item=>item.source===snapshot.source&&item.sourceRecordId===snapshot.sourceRecordId))throw new Error("This source report record has already been imported.");
  return {...metadata,campaignPerformanceLedger:[...current,snapshot]};
}
export function appendCampaignPerformanceSnapshots(metadata:Metadata,inputs:CampaignPerformanceInput[],options:{createdAt?:string;idFactory?:(index:number)=>string}={}):Metadata {
  if(!Array.isArray(inputs)||inputs.length<1||inputs.length>500)throw new Error("Import between one and 500 campaign performance rows.");
  if(!isRecord(metadata))throw new Error("Timeline metadata must be an object.");
  let next:Metadata=metadata;
  for(let index=0;index<inputs.length;index++){
    next=appendCampaignPerformanceSnapshot(next,inputs[index],{createdAt:options.createdAt,idFactory:options.idFactory?()=>options.idFactory!(index):undefined});
  }
  return next;
}
export function readCampaignPerformanceLedger(metadata:unknown):CampaignPerformanceSnapshot[] {
  if(!isRecord(metadata)||!Array.isArray(metadata.campaignPerformanceLedger))return [];
  const records:CampaignPerformanceSnapshot[]=[];
  for(const item of metadata.campaignPerformanceLedger.slice(-500)){
    try{records.push(normalizeSnapshot(item as CampaignPerformanceInput,clean((item as CampaignPerformanceSnapshot).createdAt,40),()=>clean((item as CampaignPerformanceSnapshot).id,160)));}catch{/* Ignore malformed legacy entries; never invent metrics. */}
  }
  return records;
}
export function summarizeCampaignPerformance(snapshots:CampaignPerformanceSnapshot[]):CampaignPerformanceMetrics[] {
  const groups=new Map<string,CampaignPerformanceSnapshot[]>();
  for(const item of snapshots){const key=[item.campaignName,item.source,item.currency,item.attributionModel,item.attributionWindow].join("|");groups.set(key,[...(groups.get(key)||[]),item]);}
  return [...groups.values()].map(items=>{
    const first=items[0],sum=(key:"impressions"|"clicks"|"conversions"|"adSpendMinor"|"productionCostMinor"|"grossRevenueMinor"|"refundsMinor")=>{const value=items.reduce((total,item)=>total+item[key],0);if(!Number.isSafeInteger(value))throw new Error("Aggregated campaign metrics exceed the supported safe integer range.");return value;};
    const impressions=sum("impressions"),clicks=sum("clicks"),conversions=sum("conversions"),adSpendMinor=sum("adSpendMinor"),productionCostMinor=sum("productionCostMinor"),grossRevenueMinor=sum("grossRevenueMinor"),refundsMinor=sum("refundsMinor"),netRevenueMinor=grossRevenueMinor-refundsMinor,totalCostMinor=adSpendMinor+productionCostMinor,contributionProfitMinor=netRevenueMinor-totalCostMinor;
    const ratio=(numerator:number,denominator:number)=>denominator>0?numerator/denominator:null;
    return {campaignName:first.campaignName,source:first.source,currency:first.currency,currencyMinorUnitDigits:currencyMinorUnitDigits(first.currency),attributionModel:first.attributionModel,attributionWindow:first.attributionWindow,snapshotCount:items.length,impressions,clicks,conversions,adSpendMinor,productionCostMinor,grossRevenueMinor,refundsMinor,netRevenueMinor,totalCostMinor,contributionProfitMinor,contributionMarginPercent:ratio(contributionProfitMinor,netRevenueMinor)===null?null:ratio(contributionProfitMinor,netRevenueMinor)!*100,clickThroughRatePercent:ratio(clicks,impressions)===null?null:ratio(clicks,impressions)!*100,clickToConversionRatePercent:ratio(conversions,clicks)===null?null:ratio(conversions,clicks)!*100,costPerClickMinor:ratio(adSpendMinor,clicks),costPerThousandImpressionsMinor:(impressions>0?adSpendMinor/impressions*1000:null),costPerAcquisitionMinor:ratio(adSpendMinor,conversions),returnOnAdSpend:ratio(netRevenueMinor,adSpendMinor),returnOnTotalCost:ratio(contributionProfitMinor,totalCostMinor)};
  });
}
