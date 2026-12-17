import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

test("finance workspace exposes the non-binding credit pricing and subscription allowance calculator",async()=>{
  const source=await readFile(new URL("../../src/platform/app.ts",import.meta.url),"utf8");
  for(const fragment of [
    "CREDIT UNIT ECONOMICS · FINANCE ADMIN ONLY",
    "Credit pricing & subscription allowance calculator",
    "finance-credit-pricing-provider-cost",
    "finance-credit-pricing-infra-cost",
    "finance-credit-pricing-retry-cost",
    "finance-credit-pricing-monthly-price",
    "finance-credit-pricing-variable-credit",
    "data-finance-credit-pricing",
    "/api/admin/finance/credit-pricing/scenario",
    "no customer charge, subscription entitlement change, credit grant",
    "Processing fee incl. VAT",
    "customer.effectivePaymentFeeBps",
    "customer.paymentFeeVatBps",
    "customer.fixedPaymentFeeWithVatMinor"
  ])assert.ok(source.includes(fragment),"Finance workspace is missing "+fragment);
});
