import test from "node:test";
import assert from "node:assert/strict";
import { normalizeAgencyEngagements, summarizeAgencyEngagement, summarizeAgencyPortfolio } from "../../src/core/agency-engagements.mjs";
const sample = (overrides={}) => ({
  id:"eng-1",clientName:"Northstar Foods",engagementName:"Holiday launch campaign",contactEmail:"marketing@example.com",
  currency:"UGX",quotedFee:5000000,productionBudget:1800000,actualCosts:1200000,paidToDate:2500000,
  dueDate:"2026-12-20",stage:"active",invoiceStatus:"part-paid",scope:"Three campaign films and six cutdowns.",
  deliverables:[{id:"d1",name:"Hero film",channel:"YouTube",dueDate:"2026-12-15",status:"in-review",revisionAllowance:2,revisionsUsed:1}],
  ...overrides
});
test("normalizes bounded project-scoped agency engagements and deliverables",()=>{
  const [item]=normalizeAgencyEngagements([sample()]);
  assert.equal(item.clientName,"Northstar Foods");assert.equal(item.currency,"UGX");assert.equal(item.deliverables[0].revisionsUsed,1);
});
test("calculates margin, outstanding balance, budget headroom and revisions",()=>{
  const result=summarizeAgencyEngagement(normalizeAgencyEngagements([sample()])[0]);
  assert.equal(result.estimatedMargin,3800000);assert.equal(result.estimatedMarginPercent,76);
  assert.equal(result.outstanding,2500000);assert.equal(result.remainingProductionBudget,600000);assert.equal(result.revisionsRemaining,1);
});
test("keeps portfolio totals separate by currency",()=>{
  const items=normalizeAgencyEngagements([sample(),sample({id:"eng-2",currency:"USD",quotedFee:100,paidToDate:20,actualCosts:40})]);
  const result=summarizeAgencyPortfolio(items);
  assert.equal(result.length,2);assert.equal(result.find(item=>item.currency==="UGX").quotedFee,5000000);
  assert.equal(result.find(item=>item.currency==="USD").outstanding,80);
});
test("rejects duplicate IDs, invalid amounts, currencies, dates and stages",()=>{
  assert.throws(()=>normalizeAgencyEngagements([sample(),sample()]),/unique ID/i);
  assert.throws(()=>normalizeAgencyEngagements([sample({actualCosts:-1})]),/non-negative/i);
  assert.throws(()=>normalizeAgencyEngagements([sample({currency:"BTC"})]),/currency/i);
  assert.throws(()=>normalizeAgencyEngagements([sample({dueDate:"2026-02-30"})]),/real YYYY-MM-DD/i);
  assert.throws(()=>normalizeAgencyEngagements([sample({stage:"magical"})]),/stage/i);
});
test("bounds portfolio size, deliverables and revision allowances",()=>{
  assert.throws(()=>normalizeAgencyEngagements(Array.from({length:51},(_,i)=>sample({id:"e"+i}))),/50 client engagements/i);
  assert.throws(()=>normalizeAgencyEngagements([sample({deliverables:Array.from({length:21},(_,i)=>({id:"d"+i,name:"Asset"}))})]),/20 deliverables/i);
  assert.throws(()=>normalizeAgencyEngagements([sample({deliverables:[{id:"d1",name:"Film",revisionAllowance:21}]})]),/revision counts/i);
});
