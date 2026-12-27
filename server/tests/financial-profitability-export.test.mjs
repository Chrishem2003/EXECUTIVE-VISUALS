import test from "node:test";
import assert from "node:assert/strict";
import {buildFinancialProfitabilityCsv} from "../financial-profitability-export.mjs";

const owner="11111111-1111-4111-8111-111111111111";
const report={
 generatedAt:"2026-12-26T10:00:00.000Z",periodMonth:"2026-11-01",
 byCurrency:[{currency:"USD",paidCustomers:2,mrrMinor:10000,directCostMinor:2500,grossContributionMinor:7500,directGrossMarginPct:75}],
 customers:[{
  ownerId:owner,currency:"USD",mrrMinor:5000,directCostMinor:1000,grossContributionMinor:4000,
  grossMarginPct:80,channel:"referral",cacMinor:500,cacPaybackMonths:0.13,
  estimatedGrossProfitLtvMinor:12000,ltvCacRatio:24,ltvAvailability:"modeled_from_latest_monthly_logo_churn"
 }],
 sharedCosts:[{category:"infrastructure",currency:"USD",amountMinor:900}],
 limitations:["Direct costs only; shared overhead is separately reported."]
};

test("exports currency summaries, customer contribution and separately identified shared costs",()=>{
 const result=buildFinancialProfitabilityCsv(report);
 assert.equal(result.fileName,"executive-visuals-profitability-2026-11-01.csv");
 assert.equal(result.contentType,"text/csv; charset=utf-8");
 assert.equal(result.periodMonth,"2026-11-01");
 assert.equal(result.rowCount,3);
 assert.match(result.csv,/currency_summary/);
 assert.match(result.csv,/customer/);
 assert.match(result.csv,/shared_cost/);
 assert.match(result.csv,/4000/);
 assert.match(result.csv,/900/);
 assert.match(result.csv,/# limitation:/);
});

test("does not allocate shared overhead or invent missing customer economics",()=>{
 const result=buildFinancialProfitabilityCsv({
  ...report,
  customers:[{...report.customers[0],cacMinor:null,cacPaybackMonths:null,estimatedGrossProfitLtvMinor:null,ltvCacRatio:null}],
  sharedCosts:[{category:"hosting",currency:"USD",amountMinor:1000}]
 });
 const lines=result.csv.split("\r\n");
 const customer=lines.find(line=>line.startsWith('"customer"'));
 assert.ok(customer);
 assert.match(customer,/"","","",""/);
 assert.equal(result.rowCount,3);
});

test("neutralizes spreadsheet formula injection in text fields and quotes CSV delimiters",()=>{
 const result=buildFinancialProfitabilityCsv({
  ...report,
  customers:[{...report.customers[0],channel:'=HYPERLINK("https://evil.invalid","open"),campaign'}],
  sharedCosts:[{category:"+SUM(A1:A2)",currency:"USD",amountMinor:10}]
 });
 assert.match(result.csv,/'=HYPERLINK/);
 assert.match(result.csv,/"'\+SUM\(A1:A2\)"/);
 assert.match(result.csv,/"'referral|HYPERLINK/);
 assert.ok(result.csv.includes('"https://evil.invalid"'));
});

test("rejects invalid dates, missing customer identity, unsafe amounts and excessive rows",()=>{
 assert.throws(()=>buildFinancialProfitabilityCsv({...report,periodMonth:"2026-02-30"}),{code:"FINANCIAL_PROFITABILITY_EXPORT_INVALID"});
 assert.throws(()=>buildFinancialProfitabilityCsv({...report,customers:[{...report.customers[0],ownerId:"not-a-uuid"}]}),{code:"FINANCIAL_PROFITABILITY_EXPORT_INVALID"});
 assert.throws(()=>buildFinancialProfitabilityCsv({...report,customers:[{...report.customers[0],mrrMinor:1.5}]}),{code:"FINANCIAL_PROFITABILITY_EXPORT_INVALID"});
 assert.throws(()=>buildFinancialProfitabilityCsv({...report,customers:new Array(5001).fill(report.customers[0])}),{code:"FINANCIAL_PROFITABILITY_EXPORT_INVALID"});
});

test("rejects malformed report timestamps and unsafe text controls",()=>{
 assert.throws(()=>buildFinancialProfitabilityCsv({...report,generatedAt:"not-a-date"}),{code:"FINANCIAL_PROFITABILITY_EXPORT_INVALID"});
 assert.throws(()=>buildFinancialProfitabilityCsv({...report,limitations:["bad\u0000value"]}),{code:"FINANCIAL_PROFITABILITY_EXPORT_INVALID"});
});
