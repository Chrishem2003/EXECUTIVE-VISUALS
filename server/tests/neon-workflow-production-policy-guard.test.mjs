import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {createNeonWorkflowProductionPolicyQuoteGuard} from "../neon-workflow-production-policy-guard.mjs";
import {createNeonStagingRuntime} from "../neon-staging-runtime.mjs";

const ownerId="123e4567-e89b-42d3-a456-426614174000";
const projectId="223e4567-e89b-42d3-a456-426614174000";
const workflowId="323e4567-e89b-42d3-a456-426614174000";
const policy=()=>({
 ownerId,policyId:"studio-default",version:"v2",status:"published",
 allowedRoutes:["runway/gen4.5"],deniedRoutes:[],
 budgets:{
  video:{enabled:true,maxPerGenerationUsd:8,monthlySpendLimitUsd:250,maxConcurrentJobs:3},
  image:{enabled:false,maxPerGenerationUsd:2,monthlySpendLimitUsd:50,maxConcurrentJobs:2},
  audio:{enabled:true,maxPerGenerationUsd:1,monthlySpendLimitUsd:25,maxConcurrentJobs:2}
 }
});
const context={ownerId,projectId,workflowId,revision:3,node:{id:"video-1",kind:"video.generate"},
 snapshot:{productionPolicy:{policyId:"studio-default",version:"v2"}}};
const estimate={provider:"runway",model:"gen4.5",currency:"USD",estimatedAmount:"4.250000",request:{duration:5}};
function setup(overrides={}){
 const calls=[];
 const guard=createNeonWorkflowProductionPolicyQuoteGuard({
  quoteNode:async()=>estimate,
  resolvePublishedPolicy:async()=>policy(),
  financials:{async configureGovernedPolicy(value){calls.push(value);return "policy-db-id";}},
  ...overrides
 });
 return {guard,calls};
}
test("published routing policy is applied to exact provider/model quote and syncs Neon monthly/concurrency caps",async()=>{
 const {guard,calls}=setup();
 const result=await guard(context);
 assert.equal(result.modality,"video");
 assert.equal(calls.length,1);
 assert.deepEqual(calls[0],{ownerId,projectId,provider:"runway",model:"gen4.5",currency:"USD",modality:"video",
  maxPerJob:8,monthlySpendLimit:250,maxConcurrentJobs:3,rolling24hLimit:0,enabled:true});
});
test("voice generation and image upscaling use their modality-specific budgets",async()=>{
 const {guard,calls}=setup({quoteNode:async({node})=>({...estimate,estimatedAmount:node.kind==="voice.generate"?"0.5":"1.5"}),resolvePublishedPolicy:async()=>({...policy(),budgets:{...policy().budgets,image:{...policy().budgets.image,enabled:true}}})});
 const voice=await guard({...context,node:{id:"voice-1",kind:"voice.generate"}});
 const upscale=await guard({...context,node:{id:"upscale-1",kind:"media.upscale"}});
 assert.equal(voice.modality,"audio");
 assert.equal(upscale.modality,"image");
 assert.deepEqual(calls.map(call=>call.modality),["audio","image"]);
 assert.deepEqual(calls.map(call=>call.maxPerJob),[1,2]);
});
test("denied routes fail before Neon budget configuration",async()=>{
 const {guard,calls}=setup({resolvePublishedPolicy:async()=>({...policy(),deniedRoutes:["runway/gen4.5"]})});
 await assert.rejects(()=>guard(context),error=>error.code==="WORKFLOW_PRODUCTION_POLICY_ROUTE_DENIED");
 assert.equal(calls.length,0);
});
test("allowlist, modality disablement and per-generation ceiling fail closed",async()=>{
 const cases=[
  [async()=>({...policy(),allowedRoutes:["kling/kling-4"]}),"WORKFLOW_PRODUCTION_POLICY_ROUTE_NOT_ALLOWED"],
  [async()=>({...policy(),budgets:{...policy().budgets,video:{...policy().budgets.video,enabled:false}}}),"WORKFLOW_PRODUCTION_POLICY_MODALITY_DISABLED"],
  [async()=>({...policy(),budgets:{...policy().budgets,video:{...policy().budgets.video,maxPerGenerationUsd:4}}}),"WORKFLOW_PRODUCTION_POLICY_GENERATION_LIMIT"]
 ];
 for(const [resolver,code] of cases){const {guard,calls}=setup({resolvePublishedPolicy:resolver});await assert.rejects(()=>guard(context),error=>error.code===code);assert.equal(calls.length,0);}
});
test("exact immutable policy selection, owner scope and known modality are mandatory",async()=>{
 for(const [ctx,resolver,code] of [
  [{...context,snapshot:{}},async()=>policy(),"WORKFLOW_PRODUCTION_POLICY_REQUIRED"],
  [context,async()=>({...policy(),ownerId:projectId}),"WORKFLOW_PRODUCTION_POLICY_NOT_PUBLISHED"],
  [{...context,node:{id:"other",kind:"model.unknown"}},async()=>policy(),"WORKFLOW_PRODUCTION_POLICY_MODALITY_UNKNOWN"],
  [context,async()=>({...policy(),status:"draft"}),"WORKFLOW_PRODUCTION_POLICY_NOT_PUBLISHED"]
 ]){
  const {guard,calls}=setup({resolvePublishedPolicy:resolver});
  await assert.rejects(()=>guard(ctx),error=>error.code===code);
  assert.equal(calls.length,0);
 }
});
test("non-provider workflow nodes do not require a production policy quote",async()=>{
 let resolved=0;
 const guard=createNeonWorkflowProductionPolicyQuoteGuard({quoteNode:async()=>null,
  resolvePublishedPolicy:async()=>{resolved++;return policy();},financials:{configureGovernedPolicy:async()=>{}}});
 assert.equal(await guard(context),null);
 assert.equal(resolved,0);
});
test("Neon staging runtime cannot enable mandatory production governance without a resolver",async()=>{
 const env={NEON_STAGING_RUNTIME_ENABLED:"true",NEON_STAGING_BRANCH_NAME:"executive-visuals-staging",
  NEON_DATABASE_URL:"postgresql://ev:secret@ep-staging-pooler.us-east-2.aws.neon.tech/neondb?sslmode=require",
  NEON_WORKFLOW_REQUIRE_PRODUCTION_POLICY:"true"};
 await assert.rejects(()=>createNeonStagingRuntime({env,pool:{query:async()=>({rows:[]}),end:async()=>{}}}),
  /requires an exact published-policy resolver/);
});
test("Neon migration enforces shared modality-wide monthly spend and concurrent reservations",async()=>{
 const sql=await readFile(new URL("../../database/neon/migrations/0029_production_modality_budget_enforcement.sql",import.meta.url),"utf8");
 assert.match(sql,/monthly_spend_limit_amount/);
 assert.match(sql,/max_concurrent_jobs/);
 assert.match(sql,/configure_video_budget_policy_v2/);
 assert.match(sql,/PRODUCTION_MODALITY_CONCURRENCY_LIMIT/);
 assert.match(sql,/PRODUCTION_MODALITY_MONTHLY_SPEND_LIMIT/);
 assert.match(sql,/PRODUCTION_MODALITY_MONTHLY_LIMIT_BELOW_COMMITTED/);
 assert.match(sql,/guard_production_modality_policy_update_v1/);
 assert.match(sql,/workflow_provider_cost_ledger/);
 assert.match(sql,/video_generation_cost_ledger/);
 assert.match(sql,/video_generation_budget_reservations/);
 assert.match(sql,/workflow_provider_budget_reservations/);
 assert.match(sql,/pg_advisory_xact_lock/);
 assert.match(sql,/BEFORE INSERT ON executive_visuals\.video_generation_budget_reservations/);
 assert.match(sql,/BEFORE INSERT ON executive_visuals\.workflow_provider_budget_reservations/);
});
