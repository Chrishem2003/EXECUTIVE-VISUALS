import { createNeonStagingRuntime } from "./neon-staging-runtime.mjs";
import { resolveNeonStagingIdentity } from "./neon-staging-identity.mjs";
import { createNeonStagingApplicationDispatch } from "./neon-staging-application-dispatch.mjs";
import { createNeonCustomerCreditQuotePolicy } from "./neon-customer-credit-policy.mjs";
import { getProductionRoutingPolicy } from "./production-routing-policy-registry.mjs";

/**
 * Explicitly gated composition for the existing authenticated approval route.
 * Private storage and the approval/financial ledger are supplied by the
 * application host. Provider execution runs in a separate gated background
 * worker; this API process never substitutes the active Supabase worker.
 */
export async function createNeonStagingApprovalDispatch({
  env=process.env,db,canWriteProject,authorizeProjectWrite=null,authorizeProjectRead=null,authorizeProjectApproval=null,audit,createRuntime=createNeonStagingRuntime,
  runtimeOptions={}
}={}){
  if(env.NEON_STAGING_APPLICATION_DISPATCH_ENABLED!=="true"){
    return Object.freeze({enabled:false,dispatch:null,runtime:null,close:async()=>{}});
  }
  if(env.NEON_STAGING_RUNTIME_ENABLED!=="true"){
    throw new Error("Neon application dispatch requires the explicitly enabled staging runtime.");
  }
  const stagingIdentity=resolveNeonStagingIdentity({env});
  if(env.AUTH_MODE!=="supabase"||!env.SUPABASE_URL||!env.SUPABASE_PUBLISHABLE_KEY){
    throw new Error("Neon application dispatch requires the existing verified Supabase authentication boundary.");
  }
  if(!db||(typeof canWriteProject!=="function"&&typeof authorizeProjectWrite!=="function"))throw new Error("Neon application dispatch requires the application database and project authorization.");
  if(!runtimeOptions||typeof runtimeOptions!=="object"||Array.isArray(runtimeOptions)){
    throw new Error("Neon application runtime options must be a plain configuration object.");
  }
  const quoteCustomerCredits=createNeonCustomerCreditQuotePolicy({env});
  let runtime=null;
  try{
    const requireProductionPolicy=env.NEON_WORKFLOW_REQUIRE_PRODUCTION_POLICY==="true";
    const resolvePublishedProductionPolicy=async({ownerId,policyId,version})=>
      getProductionRoutingPolicy(db,{ownerId,policyId,version});
    runtime=await createRuntime({
      ...runtimeOptions,
      env,
      workflowProductionPolicyResolver:requireProductionPolicy
        ?resolvePublishedProductionPolicy
        :(runtimeOptions.workflowProductionPolicyResolver||null),
      workflowRequireProductionPolicy:requireProductionPolicy,
      quoteCustomerCredits,
      workflowAuthorizeProjectWrite:async({actorId,ownerId,projectId})=>{
        const subjectId=actorId||ownerId;
        if(typeof authorizeProjectWrite==="function")return await authorizeProjectWrite({ownerId:subjectId,projectId})===true;
        return await canWriteProject(subjectId,projectId)===true;
      },
      workflowAuthorizeProjectRead:async({actorId,projectId})=>{
        if(typeof authorizeProjectRead==="function")return await authorizeProjectRead({actorId,projectId})===true;
        if(typeof authorizeProjectWrite==="function")return await authorizeProjectWrite({ownerId:actorId,projectId})===true;
        return await canWriteProject(actorId,projectId)===true;
      },
      workflowAuthorizeProjectApproval:async({actorId,projectId})=>{
        if(typeof authorizeProjectApproval==="function")return await authorizeProjectApproval({actorId,projectId})===true;
        if(typeof authorizeProjectWrite==="function")return await authorizeProjectWrite({ownerId:actorId,projectId})===true;
        return await canWriteProject(actorId,projectId)===true;
      },
      workflowAudit:typeof audit==="function"?audit:null,
      enableVideoApprovals: true
    });
    if(runtime?.backend!=="neon-postgres"||runtime?.branch!==stagingIdentity.branchName){
      throw new Error("Neon runtime identity does not match the approved staging branch.");
    }
    const readiness=await runtime.checkReadiness();
    if(readiness?.applicationDispatchReady!==true){
      throw new Error("Neon staging approval dispatch is not ready; required migrations, financial controls, approval tables and private storage must pass readiness.");
    }
    const dispatch=createNeonStagingApplicationDispatch({db,runtime,canWriteProject,authorizeProjectWrite,authorizeProjectRead,authorizeProjectApproval,audit});
    return Object.freeze({enabled:true,dispatch,runtime,readiness,close:()=>runtime.close()});
  }catch(error){
    if(runtime&&typeof runtime.close==="function")try{await runtime.close();}catch{}
    throw error;
  }
}
