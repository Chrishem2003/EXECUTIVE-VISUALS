import test from "node:test";
import assert from "node:assert/strict";
import {createNeonStagingApprovalDispatch} from "../neon-staging-application-runtime.mjs";
import {approvedNeonStagingIdentity} from "./fixtures/neon-staging-identity.mjs";

const baseEnv={
  ...approvedNeonStagingIdentity,
  NEON_STAGING_APPLICATION_DISPATCH_ENABLED:"true",
  NEON_STAGING_RUNTIME_ENABLED:"true",
  AUTH_MODE:"supabase",
  SUPABASE_URL:"https://auth.example.test",
  SUPABASE_PUBLISHABLE_KEY:"public-test-key",
  NEON_CUSTOMER_CREDITS_PER_USD:"100"
};
function readyRuntime(){
  const state={closed:false,quote:null};
  return {
    state,
    async factory(args){
      state.quote=args.quoteCustomerCredits;
      return {
        backend:"neon-postgres",branch:"staging",
        async checkReadiness(){return{applicationDispatchReady:true,ready:true};},
        async close(){state.closed=true;},
        videoApprovals:{approvals:{register(){},enqueue(){}}}
      };
    }
  };
}
test("remains inert unless the explicit application dispatch gate is enabled",async()=>{
  const result=await createNeonStagingApprovalDispatch({env:{...baseEnv,NEON_STAGING_APPLICATION_DISPATCH_ENABLED:"false"}});
  assert.equal(result.enabled,false);assert.equal(result.dispatch,null);
});
test("requires isolated branch, existing Supabase identity boundary and an explicit credit policy",async()=>{
  await assert.rejects(createNeonStagingApprovalDispatch({env:{...baseEnv,NEON_STAGING_BRANCH_NAME:"main"}}),/explicitly enabled/);
  await assert.rejects(createNeonStagingApprovalDispatch({env:{...baseEnv,AUTH_MODE:"local"}}),/Supabase authentication/);
  await assert.rejects(createNeonStagingApprovalDispatch({env:{...baseEnv,NEON_CUSTOMER_CREDITS_PER_USD:""},db:{prepare(){}},canWriteProject:()=>true}),/positive integer/);
  await assert.rejects(createNeonStagingApprovalDispatch({env:{...baseEnv,NEON_CUSTOMER_CREDITS_PER_USD:"1.5"},db:{prepare(){}},canWriteProject:()=>true}),/positive integer/);
});
test("builds a deterministic server-side USD credit quote using integer arithmetic",async()=>{
  const runtime=readyRuntime();
  const result=await createNeonStagingApprovalDispatch({env:baseEnv,db:{prepare(){}},canWriteProject:()=>true,createRuntime:runtime.factory});
  assert.equal(result.enabled,true);
  assert.equal(runtime.state.quote({currency:"USD",amountMicros:1_250_000}),125);
  assert.equal(runtime.state.quote({currency:"USD",amountMicros:1}),1);
  assert.throws(()=>runtime.state.quote({currency:"EUR",amountMicros:1_000_000}),/requires a verified USD quote/);
  assert.throws(()=>runtime.state.quote({currency:"USD",amountMicros:1_000_000_000_001}),/exceeds/);
  await result.close();assert.equal(runtime.state.closed,true);
});
test("fails closed and closes the pool if Neon schema readiness is incomplete",async()=>{
  const runtime=readyRuntime();
  await assert.rejects(createNeonStagingApprovalDispatch({
    env:baseEnv,db:{prepare(){}},canWriteProject:()=>true,
    createRuntime:async()=>({...await runtime.factory({}),async checkReadiness(){return{applicationDispatchReady:false};}})
  }),/not ready/);
  assert.equal(runtime.state.closed,true);
});
test("rejects a runtime whose branch identity does not match staging",async()=>{
  const runtime=readyRuntime();
  await assert.rejects(createNeonStagingApprovalDispatch({
    env:baseEnv,db:{prepare(){}},canWriteProject:()=>true,
    createRuntime:async()=>({...await runtime.factory({}),branch:"main"})
  }),/identity/);
  assert.equal(runtime.state.closed,true);
});

test("forwards isolated worker, authorization and storage dependencies without allowing credit-policy override",async()=>{
  const runtime=readyRuntime();
  const workerAdapters=[{provider:"test",model:"test-model"}];
  const authorizeJob=async()=>true;
  const authorizeTransformationJob=async()=>true;
  const authorizeTransformationSubmit=async()=>true;
  const preflightTransformation=async()=>({verified:true});
  const storageOptions={endpoint:"https://storage.example.test"};
  let received;
  const createRuntime=async(args)=>{
    received=args;
    return runtime.factory(args);
  };
  const result=await createNeonStagingApprovalDispatch({
    env:baseEnv,db:{prepare(){}},canWriteProject:()=>true,createRuntime,
    runtimeOptions:{includeStorage:true,storageOptions,workerAdapters,workerAuthorizeJob:authorizeJob,workerId:"neon-staging-worker",authorizeTransformationJob,authorizeTransformationSubmit,preflightTransformation}
  });
  assert.equal(received.includeStorage,true);
  assert.equal(received.storageOptions,storageOptions);
  assert.equal(received.workerAdapters,workerAdapters);
  assert.equal(received.workerAuthorizeJob,authorizeJob);
  assert.equal(received.workerId,"neon-staging-worker");
  assert.equal(received.authorizeTransformationJob,authorizeTransformationJob);
  assert.equal(received.authorizeTransformationSubmit,authorizeTransformationSubmit);
  assert.equal(received.preflightTransformation,preflightTransformation);
  assert.equal(typeof received.quoteCustomerCredits,"function");
  await result.close();
});
test("rejects malformed runtime options before opening Neon connections",async()=>{
  await assert.rejects(createNeonStagingApprovalDispatch({
    env:baseEnv,db:{prepare(){}},canWriteProject:()=>true,runtimeOptions:null
  }),/runtime options/);
});

test("rejects the production-capable Neon project before composing application dispatch",async()=>{
 let runtimeCalls=0;
 await assert.rejects(createNeonStagingApprovalDispatch({
  env:{...baseEnv,NEON_STAGING_PROJECT_ID:"dawn-credit-96457353",NEON_STAGING_BRANCH_ID:"br-cool-meadow-befe3yf4"},
  db:{prepare(){}},canWriteProject:()=>true,
  async createRuntime(){runtimeCalls++;return readyRuntime().factory({});}
 }),/approved isolated project, branch, endpoint and database/);
 assert.equal(runtimeCalls,0);
});
