const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const CURRENCY=/^[A-Z]{3}$/;
const DAY=/^\d{4}-\d{2}-\d{2}$/;
const fail=(code,message)=>{throw Object.assign(new Error(message),{code});};

function list(value,label,max){
 if(!Array.isArray(value)||value.length>max)fail("FINANCIAL_PROFITABILITY_EXPORT_INVALID",label+" is not a bounded array.");
 return value;
}
function minor(value,label,{negative=false,nullable=false}={}){
 if(nullable&&value==null)return null;
 const n=Number(value);
 if(!Number.isSafeInteger(n)||(!negative&&n<0))fail("FINANCIAL_PROFITABILITY_EXPORT_INVALID",label+" is not a safe minor-unit integer.");
 return n;
}
function currency(value){
 const result=String(value||"").toUpperCase();
 if(!CURRENCY.test(result))fail("FINANCIAL_PROFITABILITY_EXPORT_INVALID","A report row has an invalid currency.");
 return result;
}
function day(value){
 if(value==null||value==="")return null;
 const result=String(value);
 if(!DAY.test(result)||!Number.isFinite(Date.parse(result+"T00:00:00.000Z"))||
    new Date(result+"T00:00:00.000Z").toISOString().slice(0,10)!==result)
  fail("FINANCIAL_PROFITABILITY_EXPORT_INVALID","The report period is not a valid ISO calendar date.");
 return result;
}
function safeText(value,label,max=180,{nullable=true}={}){
 if(value==null&&nullable)return "";
 const result=String(value);
 if(result.length>max||/[\u0000-\u001f\u007f]/.test(result))
  fail("FINANCIAL_PROFITABILITY_EXPORT_INVALID",label+" contains unsupported text.");
 return result;
}
function optionalNumber(value,label,{min=-1_000_000,max=1_000_000}={}){
 if(value==null)return "";
 const n=Number(value);
 if(!Number.isFinite(n)||n<min||n>max)fail("FINANCIAL_PROFITABILITY_EXPORT_INVALID",label+" is outside its supported range.");
 return n;
}
function csvCell(value){
 let text=String(value??"");
 if(typeof value==="string"&&(/^[\s]*[=+@]/.test(text)||/^[\s]*-/.test(text)||/^[\t\r]/.test(text)))text="'"+text;
 return '"'+text.replace(/"/g,'""')+'"';
}
const COLUMNS=[
 "row_type","period_month","customer_id","currency","mrr_minor",
 "direct_cost_minor","gross_contribution_minor","gross_margin_pct",
 "acquisition_channel","cac_minor","cac_payback_months",
 "estimated_gross_profit_ltv_minor","ltv_cac_ratio","ltv_availability",
 "shared_cost_category","shared_cost_minor","report_generated_at"
];

/**
 * Produces a spreadsheet-safe management report from the authoritative,
 * server-calculated profitability RPC. It never estimates missing amounts,
 * converts currencies, allocates overhead or posts accounting entries.
 */
export function buildFinancialProfitabilityCsv(report={}){
 if(!report||typeof report!=="object"||Array.isArray(report))
  fail("FINANCIAL_PROFITABILITY_EXPORT_INVALID","A profitability report object is required.");
 const periodMonth=day(report.periodMonth);
 const generatedAt=safeText(report.generatedAt,"report timestamp",80,{nullable:false});
 if(!generatedAt||!Number.isFinite(Date.parse(generatedAt)))
  fail("FINANCIAL_PROFITABILITY_EXPORT_INVALID","A valid report generation timestamp is required.");
 const customers=list(report.customers??[],"Customer rows",5000);
 const byCurrency=list(report.byCurrency??[],"Currency summary rows",100);
 const sharedCosts=list(report.sharedCosts??[],"Shared cost rows",1000);
 const limitations=list(report.limitations??[],"Report limitations",50).map((v)=>safeText(v,"report limitation",1000,{nullable:false}));
 const rows=[];
 for(const row of byCurrency){
  if(!row||typeof row!=="object"||Array.isArray(row))fail("FINANCIAL_PROFITABILITY_EXPORT_INVALID","A currency summary row is invalid.");
  rows.push({
   row_type:"currency_summary",period_month:periodMonth,customer_id:"",currency:currency(row.currency),
   mrr_minor:minor(row.mrrMinor,"summary MRR"),direct_cost_minor:minor(row.directCostMinor,"summary direct cost"),
   gross_contribution_minor:minor(row.grossContributionMinor,"summary contribution",{negative:true}),
   gross_margin_pct:optionalNumber(row.directGrossMarginPct,"summary gross margin",{min:-100000,max:100}),
   acquisition_channel:"",cac_minor:"",cac_payback_months:"",estimated_gross_profit_ltv_minor:"",
   ltv_cac_ratio:"",ltv_availability:"",shared_cost_category:"",shared_cost_minor:"",report_generated_at:generatedAt
  });
 }
 for(const row of customers){
  if(!row||typeof row!=="object"||Array.isArray(row)||!UUID.test(String(row.ownerId||"")))
   fail("FINANCIAL_PROFITABILITY_EXPORT_INVALID","A customer row has no valid customer identifier.");
  rows.push({
   row_type:"customer",period_month:periodMonth,customer_id:String(row.ownerId),currency:currency(row.currency),
   mrr_minor:minor(row.mrrMinor,"customer MRR"),direct_cost_minor:minor(row.directCostMinor,"customer direct cost"),
   gross_contribution_minor:minor(row.grossContributionMinor,"customer contribution",{negative:true}),
   gross_margin_pct:optionalNumber(row.grossMarginPct,"customer gross margin",{min:-100000,max:100}),
   acquisition_channel:safeText(row.channel,"acquisition channel",100),
   cac_minor:minor(row.cacMinor,"customer CAC",{nullable:true}),
   cac_payback_months:optionalNumber(row.cacPaybackMonths,"CAC payback",{min:0,max:1_000_000}),
   estimated_gross_profit_ltv_minor:minor(row.estimatedGrossProfitLtvMinor,"estimated LTV",{nullable:true}),
   ltv_cac_ratio:optionalNumber(row.ltvCacRatio,"LTV/CAC ratio",{min:0,max:1_000_000}),
   ltv_availability:safeText(row.ltvAvailability,"LTV availability",100),
   shared_cost_category:"",shared_cost_minor:"",report_generated_at:generatedAt
  });
 }
 for(const row of sharedCosts){
  if(!row||typeof row!=="object"||Array.isArray(row))fail("FINANCIAL_PROFITABILITY_EXPORT_INVALID","A shared cost row is invalid.");
  rows.push({
   row_type:"shared_cost",period_month:periodMonth,customer_id:"",currency:currency(row.currency),
   mrr_minor:"",direct_cost_minor:"",gross_contribution_minor:"",gross_margin_pct:"",
   acquisition_channel:"",cac_minor:"",cac_payback_months:"",estimated_gross_profit_ltv_minor:"",
   ltv_cac_ratio:"",ltv_availability:"",shared_cost_category:safeText(row.category,"shared cost category",100,{nullable:false}),
   shared_cost_minor:minor(row.amountMinor,"shared cost"),report_generated_at:generatedAt
  });
 }
 const header=COLUMNS.map(csvCell).join(",");
 const body=rows.map(row=>COLUMNS.map(column=>csvCell(row[column])).join(","));
 const notes=limitations.map(note=>"# limitation: "+csvCell(note)).join("\r\n");
 const csv=[header,...body,notes].filter(Boolean).join("\r\n")+"\r\n";
 return Object.freeze({
  fileName:"executive-visuals-profitability-"+(periodMonth||"latest")+".csv",
  contentType:"text/csv; charset=utf-8",
  rowCount:rows.length,
  periodMonth,
  generatedAt,
  csv,
  limitations:Object.freeze(limitations)
 });
}
