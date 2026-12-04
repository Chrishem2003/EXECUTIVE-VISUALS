const fail=(code,message)=>{throw Object.assign(new Error(message),{code});};
const object=value=>value!==null&&typeof value==="object"&&!Array.isArray(value);
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const amount=value=>{
 const text=typeof value==="number"&&Number.isFinite(value)?value.toFixed(6):String(value??"").trim();
 if(!/^(?:0|[1-9][0-9]*)(?:\.[0-9]{1,6})?$/.test(text))return null;
 const [whole,fraction=""]=text.split(".");
 const micros=Number(whole)*1_000_000+Number((fraction+"000000").slice(0,6));
 return Number.isSafeInteger(micros)&&micros>0?micros/1_000_000:null;
};
function modalityFor(node,estimate){
 const explicit=String(estimate?.modality||node?.modality||"").toLowerCase();
 if(["image","video","audio"].includes(explicit))return explicit;
 const kind=String(node?.kind||node?.type||node?.nodeType||node?.capability||"").toLowerCase();
 if(/(^|[._-])video([._-]|$)/.test(kind))return "video";
 if(/(^|[._-])image([._-]|$)/.test(kind))return "image";
 if(/(^|[._-])audio([._-]|$)/.test(kind)||/(^|[._-])voice([._-]|$)/.test(kind))return "audio";
 if(kind==="media.upscale")return "image";
 return null;
}

/**
 * Enforces an exact published Production Control Centre policy before a
 * Neon workflow quote can proceed to durable reservation. It configures the
 * shared Neon budget row; database triggers enforce modality-wide monthly
 * spend and concurrency limits atomically at reservation time.
 */
export function createNeonWorkflowProductionPolicyQuoteGuard({
 quoteNode,resolvePublishedPolicy,financials
}={}){
 if(typeof quoteNode!=="function")throw new TypeError("Production policy quote guard requires a trusted provider quote adapter.");
 if(typeof resolvePublishedPolicy!=="function")throw new TypeError("Production policy quote guard requires an exact published-policy resolver.");
 if(typeof financials?.configureGovernedPolicy!=="function")throw new TypeError("Production policy quote guard requires the governed Neon financial adapter.");
 return async function quoteGovernedProviderNode(context={}){
  const estimate=await quoteNode(context);
  if(estimate===null||estimate===undefined)return null;
  if(!object(estimate)||!object(estimate.request))fail("WORKFLOW_PRODUCTION_POLICY_QUOTE_INVALID","Provider quote must include a structured request.");
  const {ownerId,projectId,workflowId,revision,snapshot,node}=context;
  if(!UUID.test(String(ownerId||""))||!UUID.test(String(projectId||""))||!UUID.test(String(workflowId||""))||
     !Number.isSafeInteger(revision)||revision<1||!object(snapshot))fail("WORKFLOW_PRODUCTION_POLICY_SCOPE_INVALID","Production policy scope must match an authenticated, project-scoped workflow.");
  const selection=snapshot.productionPolicy;
  if(!object(selection)||typeof selection.policyId!=="string"||!selection.policyId.trim()||
     typeof selection.version!=="string"||!selection.version.trim())fail("WORKFLOW_PRODUCTION_POLICY_REQUIRED","The immutable workflow snapshot must select an exact published production policy version.");
  const policy=await resolvePublishedPolicy({ownerId,projectId,workflowId,revision,policyId:selection.policyId,version:selection.version});
  if(!object(policy)||policy.ownerId!==ownerId||policy.policyId!==selection.policyId||policy.version!==selection.version||policy.status!=="published"){
   fail("WORKFLOW_PRODUCTION_POLICY_NOT_PUBLISHED","The exact selected production policy is unavailable, belongs to another owner, or is not published.");
  }
  const modality=modalityFor(node,estimate);
  if(!modality)fail("WORKFLOW_PRODUCTION_POLICY_MODALITY_UNKNOWN","Provider workflow nodes must declare image, video or audio modality.");
  const budget=policy.budgets?.[modality];
  if(!object(budget)||budget.enabled!==true)fail("WORKFLOW_PRODUCTION_POLICY_MODALITY_DISABLED","The selected production policy disables "+modality+" generation.");
  const provider=String(estimate.provider||"").trim().toLowerCase();
  const model=String(estimate.model||"").trim();
  if(!/^[a-z0-9][a-z0-9._-]{0,99}$/.test(provider)||!model||model.length>160||estimate.currency!=="USD"){
   fail("WORKFLOW_PRODUCTION_POLICY_ROUTE_INVALID","Provider, model and USD quote scope are required.");
  }
  const route=provider+"/"+model.toLowerCase();
  if(policy.allowedRoutes!==null&&(!Array.isArray(policy.allowedRoutes)||!policy.allowedRoutes.map(x=>String(x).toLowerCase()).includes(route))){
   fail("WORKFLOW_PRODUCTION_POLICY_ROUTE_NOT_ALLOWED","The selected production policy does not allow "+route+".");
  }
  if(!Array.isArray(policy.deniedRoutes)||policy.deniedRoutes.map(x=>String(x).toLowerCase()).includes(route)){
   fail("WORKFLOW_PRODUCTION_POLICY_ROUTE_DENIED","The selected production policy denies "+route+".");
  }
  const estimatedAmount=amount(estimate.estimatedAmount);
  if(estimatedAmount===null||typeof budget.maxPerGenerationUsd!=="number"||estimatedAmount>budget.maxPerGenerationUsd){
   fail("WORKFLOW_PRODUCTION_POLICY_GENERATION_LIMIT","The provider quote exceeds the selected modality's per-generation ceiling.");
  }
  if(typeof budget.monthlySpendLimitUsd!=="number"||!Number.isFinite(budget.monthlySpendLimitUsd)||budget.monthlySpendLimitUsd<=0||
     !Number.isSafeInteger(budget.maxConcurrentJobs)||budget.maxConcurrentJobs<1||budget.maxConcurrentJobs>100){
   fail("WORKFLOW_PRODUCTION_POLICY_BUDGET_INVALID","The published modality budget is missing valid monthly or concurrency limits.");
  }
  await financials.configureGovernedPolicy({
   ownerId,projectId,provider,model,currency:"USD",modality,
   maxPerJob:budget.maxPerGenerationUsd,monthlySpendLimit:budget.monthlySpendLimitUsd,
   maxConcurrentJobs:budget.maxConcurrentJobs,rolling24hLimit:0,enabled:true
  });
  return Object.freeze({...estimate,modality});
 };
}
