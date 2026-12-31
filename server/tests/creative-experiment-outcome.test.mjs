import test from "node:test";
import assert from "node:assert/strict";
import {evaluateCreativeExperimentOutcome} from "../../src/core/creative-experiment-outcome.ts";

const plan={planId:"exp_123",measurement:{primaryMetric:"conversionRate",guardrails:["costPerAcquisition","returnOnAdSpend"]}};
const arm=(overrides={})=>({
 impressions:2000,conversions:20,reportingDays:8,currency:"USD",attributionWindowDays:7,attributionModel:"last_click",
 metrics:{conversionRate:2,costPerAcquisition:10,returnOnAdSpend:2},
 economics:{revenueMinor:50000,mediaSpendMinor:10000,providerCostMinor:3000,paymentFeesMinor:500,refundsMinor:500,otherVariableCostsMinor:1000},
 ...overrides
});

test("favors a treatment only when primary metric, guardrails and contribution all pass",()=>{
 const result=evaluateCreativeExperimentOutcome({plan,control:arm(),treatment:arm({
  metrics:{conversionRate:2.2,costPerAcquisition:9.5,returnOnAdSpend:2.1},
  economics:{revenueMinor:60000,mediaSpendMinor:10000,providerCostMinor:3000,paymentFeesMinor:500,refundsMinor:500,otherVariableCostsMinor:1000}
 })});
 assert.equal(result.status,"directional_treatment_favored");
 assert.equal(result.decision.winnerDeclared,false);
 assert.equal(result.decision.causalLiftClaimed,false);
 assert.equal(result.methodology.type,"observational_arm_comparison");
 assert.equal(result.methodology.platformRandomizationVerified,false);
 assert.equal(result.methodology.audienceExclusivityVerified,false);
 assert.equal(result.methodology.statisticalSignificanceAssessed,false);
 assert.equal(result.execution.generationAuthorized,false);
 assert.equal(result.economics.scope,"contribution_after_supplied_variable_costs_not_net_profit");
});

test("withholds a result until both arms meet sample and duration minimums",()=>{
 const result=evaluateCreativeExperimentOutcome({plan,control:arm({impressions:999}),treatment:arm()});
 assert.equal(result.status,"insufficient_evidence");
 assert.equal(result.evidence.ready,false);
});

test("requires identical currency and attribution settings",()=>{
 assert.throws(()=>evaluateCreativeExperimentOutcome({plan,control:arm(),treatment:arm({currency:"UGX"})}),/same currency/);
 assert.throws(()=>evaluateCreativeExperimentOutcome({plan,control:arm(),treatment:arm({attributionWindowDays:1})}),/same currency/);
 assert.throws(()=>evaluateCreativeExperimentOutcome({plan,control:arm(),treatment:arm({attributionModel:"first_click"})}),/same currency/);
});

test("blocks treatment when a guardrail regresses beyond tolerance",()=>{
 const result=evaluateCreativeExperimentOutcome({plan,control:arm(),treatment:arm({
  metrics:{conversionRate:2.2,costPerAcquisition:12,returnOnAdSpend:2.1},
  economics:{revenueMinor:60000,mediaSpendMinor:10000,providerCostMinor:3000,paymentFeesMinor:500,refundsMinor:500,otherVariableCostsMinor:1000}
 })});
 assert.equal(result.status,"blocked_by_guardrail");
 assert.equal(result.guardrails.passed,false);
});

test("does not recommend a treatment that loses contribution per thousand impressions",()=>{
 const result=evaluateCreativeExperimentOutcome({plan,control:arm(),treatment:arm({
  metrics:{conversionRate:2.2,costPerAcquisition:9.5,returnOnAdSpend:2.1},
  economics:{revenueMinor:40000,mediaSpendMinor:10000,providerCostMinor:3000,paymentFeesMinor:500,refundsMinor:500,otherVariableCostsMinor:1000}
 })});
 assert.equal(result.status,"economics_not_improved");
});

test("retains control when primary metric declines and returns immutable execution-denied output",()=>{
 const result=evaluateCreativeExperimentOutcome({plan,control:arm(),treatment:arm({
  metrics:{conversionRate:1.5,costPerAcquisition:9,returnOnAdSpend:2.1},
  economics:{revenueMinor:60000,mediaSpendMinor:10000,providerCostMinor:3000,paymentFeesMinor:500,refundsMinor:500,otherVariableCostsMinor:1000}
 })});
 assert.equal(result.status,"control_retained");
 assert.equal(result.execution.publicationAuthorized,false);
 assert.equal(Object.isFrozen(result.economics),true);
});

test("rejects missing economics, unsupported metrics and unsafe counters",()=>{
 assert.throws(()=>evaluateCreativeExperimentOutcome({plan:{...plan,measurement:{primaryMetric:"netProfit"}},control:arm(),treatment:arm()}),/unsupported/);
 assert.throws(()=>evaluateCreativeExperimentOutcome({plan,control:arm({impressions:Number.MAX_SAFE_INTEGER+1}),treatment:arm()}),/safe integer/);
 assert.throws(()=>evaluateCreativeExperimentOutcome({plan,control:arm({economics:{}}),treatment:arm()}),/revenue/);
});

test("keeps equal primary metrics inconclusive rather than inventing a control win",()=>{
 const result=evaluateCreativeExperimentOutcome({plan,control:arm(),treatment:arm({
  metrics:{conversionRate:2,costPerAcquisition:10,returnOnAdSpend:2}
 })});
 assert.equal(result.status,"inconclusive");
});

test("rejects cost totals that exceed safe integer arithmetic",()=>{
 const result=()=>evaluateCreativeExperimentOutcome({plan,control:arm({
  economics:{revenueMinor:Number.MAX_SAFE_INTEGER,mediaSpendMinor:Number.MAX_SAFE_INTEGER,providerCostMinor:1,paymentFeesMinor:0,refundsMinor:0,otherVariableCostsMinor:0}
 }),treatment:arm()});
 assert.throws(result,/safe integer bounds/);
});
