import { parseCampaignMoneyToMinor, type CampaignAttributionModel, type CampaignAttributionWindow, type CampaignPerformanceInput, type CampaignPerformanceSource } from "./campaign-performance-ledger.ts";
export const CAMPAIGN_PERFORMANCE_CSV_MAX_BYTES = 2_000_000;
export const CAMPAIGN_PERFORMANCE_CSV_MAX_ROWS = 500;
type Column = keyof CampaignPerformanceInput;
const HEADER_ALIASES:Record<string,Column>={
  campaign:"campaignName",campaign_name:"campaignName",campaignname:"campaignName",
  variant_id:"variantId",variant:"variantId",variantid:"variantId",
  channel:"channel",platform_placement:"channel",
  source:"source",platform:"source",source_record_id:"sourceRecordId",sourcerecordid:"sourceRecordId",report_row_id:"sourceRecordId",
  period_start:"periodStart",periodstart:"periodStart",date_start:"periodStart",start_date:"periodStart",
  period_end:"periodEnd",periodend:"periodEnd",date_end:"periodEnd",end_date:"periodEnd",
  currency:"currency",impressions:"impressions",clicks:"clicks",destination_clicks:"clicks",
  conversions:"conversions",ad_spend:"adSpendMinor",adspend:"adSpendMinor",spend:"adSpendMinor",
  production_cost:"productionCostMinor",productioncost:"productionCostMinor",production_cost_minor:"productionCostMinor",
  gross_revenue:"grossRevenueMinor",grossrevenue:"grossRevenueMinor",revenue:"grossRevenueMinor",refunds:"refundsMinor",
  attribution_model:"attributionModel",attributionmodel:"attributionModel",attribution_window:"attributionWindow",attributionwindow:"attributionWindow"
};
function parseCsvGrid(csv:string):string[][] {
  if(typeof csv!=="string"||!csv.trim())throw new Error("The CSV file is empty.");
  if(new TextEncoder().encode(csv).byteLength>CAMPAIGN_PERFORMANCE_CSV_MAX_BYTES)throw new Error("Campaign performance CSV files must be 2 MB or smaller.");
  const rows:string[][]=[];let row:string[]=[],field="",quoted=false,afterQuote=false;
  for(let index=0;index<csv.length;index++){
    const char=csv[index];
    if(quoted){
      if(char==='"'&&csv[index+1]==='"'){field+='"';index++;}
      else if(char==='"'){quoted=false;afterQuote=true;}
      else field+=char;
      continue;
    }
    if(afterQuote){
      if(char===","){row.push(field);field="";afterQuote=false;continue;}
      if(char==="\n"||char==="\r"){row.push(field);field="";if(row.some(cell=>cell.trim()!==""))rows.push(row);row=[];afterQuote=false;if(char==="\r"&&csv[index+1]==="\n")index++;if(rows.length>CAMPAIGN_PERFORMANCE_CSV_MAX_ROWS+1)throw new Error("CSV contains more than 500 performance rows.");continue;}
      if(char===" "||char==="\t")continue;
      throw new Error("CSV contains characters after a closing quote.");
    }
    if(char==='"'){
      if(field.length)throw new Error("CSV contains a quote in an unquoted field.");
      quoted=true;
    }else if(char===","){row.push(field);field="";}
    else if(char==="\n"||char==="\r"){
      row.push(field);field="";
      if(row.some(cell=>cell.trim()!==""))rows.push(row);
      row=[];
      if(char==="\r"&&csv[index+1]==="\n")index++;
      if(rows.length>CAMPAIGN_PERFORMANCE_CSV_MAX_ROWS+1)throw new Error("CSV contains more than 500 performance rows.");
    }else field+=char;
  }
  if(quoted)throw new Error("CSV ends inside a quoted field.");
  row.push(field);
  if(row.some(cell=>cell.trim()!==""))rows.push(row);
  if(rows.length<2)throw new Error("CSV must include a header row and at least one data row.");
  if(rows.length>CAMPAIGN_PERFORMANCE_CSV_MAX_ROWS+1)throw new Error("CSV contains more than 500 performance rows.");
  return rows;
}
function normalizeHeader(value:string):string {
  return value.replace(/^\uFEFF/,"").trim().toLowerCase().replace(/[\s-]+/g,"_");
}
function readCell(row:string[],columns:Map<Column,number>,key:Column):string {
  const index=columns.get(key);
  return index===undefined?"":String(row[index]??"").trim().replace(/\s+/g," ");
}
function readCount(value:string,label:string,line:number):number {
  if(value.includes(",")&&!/^\d{1,3}(,\d{3})+$/.test(value))throw new Error("Row "+line+": "+label+" must use valid comma thousands separators.");
  const normalized=value.replace(/,/g,"");
  if(!/^\d+$/.test(normalized))throw new Error("Row "+line+": "+label+" must be a whole non-negative number.");
  const number=Number(normalized);
  if(!Number.isSafeInteger(number))throw new Error("Row "+line+": "+label+" exceeds the supported range.");
  return number;
}
function readMoney(value:string,label:string,currency:string,line:number):number {
  try{const raw=value||"0";if(raw.includes(",")&&!/^\d{1,3}(,\d{3})+(?:\.\d+)?$/.test(raw))throw new Error("Use comma thousands separators and a period decimal separator.");return parseCampaignMoneyToMinor(raw.replace(/,/g,""),currency);}
  catch(error){throw new Error("Row "+line+": "+label+": "+(error instanceof Error?error.message:"invalid amount"));}
}
export interface CampaignPerformanceCsvDefaults {
  source?:CampaignPerformanceSource;
  currency?:string;
  attributionModel?:CampaignAttributionModel;
  attributionWindow?:CampaignAttributionWindow;
}
export function parseCampaignPerformanceCsv(csv:string,defaults:CampaignPerformanceCsvDefaults={}):CampaignPerformanceInput[] {
  const rows=parseCsvGrid(csv),header=rows[0].map(normalizeHeader),columns=new Map<Column,number>();
  for(let index=0;index<header.length;index++){
    const key=HEADER_ALIASES[header[index]];
    if(!key)continue;
    if(columns.has(key))throw new Error("CSV contains duplicate columns for "+key+".");
    columns.set(key,index);
  }
  const required:Column[]=["campaignName","variantId","channel","periodStart","periodEnd","impressions","clicks","conversions","adSpendMinor","grossRevenueMinor"];
  const missing=required.filter(key=>!columns.has(key));
  if(!columns.has("currency")&&!defaults.currency)missing.push("currency");
  if(missing.length)throw new Error("CSV is missing required columns: "+missing.join(", ")+".");
  const results:CampaignPerformanceInput[]=[];
  for(let index=1;index<rows.length;index++){
    const row=rows[index],line=index+1;
    if(row.length!==header.length)throw new Error("Row "+line+": expected "+header.length+" columns but found "+row.length+".");
    const currency=(readCell(row,columns,"currency")||defaults.currency||"").toUpperCase();
    const source=(readCell(row,columns,"source")||defaults.source||"manual") as CampaignPerformanceSource;
    const attributionModel=(readCell(row,columns,"attributionModel")||defaults.attributionModel||"platform_reported") as CampaignAttributionModel;
    const attributionWindow=(readCell(row,columns,"attributionWindow")||defaults.attributionWindow||"platform_default") as CampaignAttributionWindow;
    try{
      results.push({
        campaignName:readCell(row,columns,"campaignName"),
        variantId:readCell(row,columns,"variantId"),
        channel:readCell(row,columns,"channel"),
        source,
        sourceRecordId:readCell(row,columns,"sourceRecordId"),
        periodStart:readCell(row,columns,"periodStart"),
        periodEnd:readCell(row,columns,"periodEnd"),
        currency,
        impressions:readCount(readCell(row,columns,"impressions"),"impressions",line),
        clicks:readCount(readCell(row,columns,"clicks"),"clicks",line),
        conversions:readCount(readCell(row,columns,"conversions"),"conversions",line),
        adSpendMinor:readMoney(readCell(row,columns,"adSpendMinor"),"ad spend",currency,line),
        productionCostMinor:readMoney(readCell(row,columns,"productionCostMinor"),"production cost",currency,line),
        grossRevenueMinor:readMoney(readCell(row,columns,"grossRevenueMinor"),"gross revenue",currency,line),
        refundsMinor:readMoney(readCell(row,columns,"refundsMinor"),"refunds",currency,line),
        attributionModel,attributionWindow
      });
    }catch(error){throw error instanceof Error?error:new Error("Row "+line+": invalid campaign performance data.");}
  }
  return results;
}
