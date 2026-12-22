import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";

const migration=await readFile(new URL("../../supabase/migrations/20261222210000_plan_aware_customer_provider_spend_caps_batch363.sql",import.meta.url),"utf8");

test("provisioning is scoped to the exact approved plan code and version",()=>{
 assert.match(migration,/v_proposal_row\.plan_code/);
 assert.match(migration,/v_proposal_row\.plan_version/);
 assert.match(migration,/plan_code=v_proposal_row\.plan_code and plan_version=v_proposal_row\.plan_version/);
 assert.match(migration,/v_sub\.plan_code,v_sub\.plan_version/);
 assert.match(migration,/CUSTOMER_PROVIDER_SPEND_NO_SUBSCRIPTIONS_FOR_PROPOSAL_PLAN/);
 assert.match(migration,/CUSTOMER_PROVIDER_SPEND_SUBSCRIPTION_PLAN_IDENTITY_INCOMPLETE/);
 assert.match(migration,/v_proposal_row\.proposal_hash\|\|':'\|\|v_proposal_row\.plan_code\|\|':'\|\|v_proposal_row\.plan_version/);
});

test("the global guard cannot activate unless every active subscription has a matching plan-version cap",()=>{
 assert.match(migration,/enforce_customer_provider_spend_plan_coverage_v1/);
 assert.match(migration,/ev_customer_provider_spend_plan_coverage_required/);
 assert.match(migration,/CUSTOMER_PROVIDER_SPEND_PLAN_CAP_COVERAGE_INCOMPLETE/);
 assert.match(migration,/l\.plan_code=s\.plan_code and l\.plan_version=s\.plan_version/);
 assert.match(migration,/new\.enabled is distinct from true/);
});

test("plan identity is immutable after binding and legacy identity is never guessed from price",()=>{
 assert.match(migration,/CUSTOMER_PROVIDER_SPEND_PLAN_IDENTITY_IMMUTABLE/);
 assert.match(migration,/CUSTOMER_PROVIDER_SPEND_PLAN_IDENTITY_INVALID/);
 assert.match(migration,/before update on executive_visuals\.customer_subscriptions/);
 assert.match(migration,/before update on executive_visuals\.customer_provider_spend_limits/);
 assert.match(migration,/Never backfill plan identity onto Batch 362 limits/);\n assert.match(migration,/CUSTOMER_PROVIDER_SPEND_LEGACY_CAP_RECONCILIATION_REQUIRED/);\n assert.doesNotMatch(migration,/update executive_visuals\\.customer_provider_spend_limits l\\s+set plan_code=s\\.plan_code/);
 assert.doesNotMatch(migration,/monthly_price_minor[^;]*customer_subscriptions/i);
});

test("the customer spend summary returns the approved cap plan identity",()=>{
 assert.match(migration,/'planCode',v_limit\.plan_code/);
 assert.match(migration,/'planVersion',v_limit\.plan_version/);
 assert.match(migration,/'committedAmount',v_reserved\+v_settled/);
 assert.match(migration,/'remainingAmount',greatest\(v_limit\.monthly_limit_amount-v_reserved-v_settled,0\)/);
 assert.match(migration,/'utilizationPercent'/);
});

test("the migration keeps the RPC server-only and does not enable the global guard",()=>{
 assert.match(migration,/grant execute on function executive_visuals\.provision_customer_spend_caps_from_approved_allowance_v1\(uuid,uuid\)\s+to service_role/i);
 assert.match(migration,/grant execute on function executive_visuals\.get_customer_provider_spend_summary_v1\(uuid\)\s+to service_role/i);
 assert.doesNotMatch(migration,/set enabled=true/i);
});
