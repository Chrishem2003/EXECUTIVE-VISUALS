const HASH=/^[a-f0-9]{64}$/i;
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const fail=(message,code)=>Object.assign(new Error(message),{code});
const object=value=>value!==null&&typeof value==="object"&&!Array.isArray(value);

export function createNeonWorkflowBudgetApprovalIssuer({pool}={}){
  if(!pool||typeof pool.query!=="function")throw new TypeError("Workflow budget approval issuer requires a dedicated finance-role PostgreSQL pool.");

  async function checkReadiness(){
    const result=await pool.query(
      "select current_user::text as role_name,has_function_privilege(current_user,'executive_visuals.issue_workflow_provider_budget_approval_v2(uuid,uuid,uuid,text,text,text,text,text,numeric,text,text,integer)','EXECUTE') as can_issue"
    );
    const row=result.rows?.[0];
    const ready=row?.role_name==="executive_visuals_finance_login"&&row?.can_issue===true;
    return Object.freeze({backend:"neon-postgres",configured:true,ready,roleName:row?.role_name||null,
      leastPrivilege:ready,tableAccessRequired:false});
  }

  async function issue({
    ownerId,approvedBy,projectId,provider,model,nodeId,requestHash,currency,
    approvedMaxAmount,approvalKey,approvalNote="",ttlMinutes=30
  }={}){
    if(!UUID.test(String(ownerId||""))||!UUID.test(String(approvedBy||""))||!UUID.test(String(projectId||""))||
      typeof provider!=="string"||!provider.trim()||provider.length>100||
      typeof model!=="string"||!model.trim()||model.length>160||
      typeof nodeId!=="string"||!nodeId.trim()||nodeId.length>256||
      !HASH.test(String(requestHash||""))||typeof currency!=="string"||!/^[A-Z]{3}$/.test(currency)||
      typeof approvedMaxAmount!=="number"||!Number.isFinite(approvedMaxAmount)||approvedMaxAmount<=0||
      approvedMaxAmount>1000000||Math.round(approvedMaxAmount*1000000)!==approvedMaxAmount*1000000||
      typeof approvalKey!=="string"||!approvalKey.trim()||approvalKey.length>180||!/^[A-Za-z0-9._:-]+$/.test(approvalKey)||
      typeof approvalNote!=="string"||approvalNote.length>1000||
      !Number.isInteger(ttlMinutes)||ttlMinutes<1||ttlMinutes>1440){
      throw fail("Workflow provider budget approval input is invalid.","WORKFLOW_BUDGET_APPROVAL_INPUT_INVALID");
    }
    const readiness=await checkReadiness();
    if(!readiness.ready)throw fail("The dedicated finance database role is not ready to issue provider budget approvals.","WORKFLOW_BUDGET_APPROVAL_ISSUER_NOT_READY");
    const result=await pool.query(
      "select * from executive_visuals.issue_workflow_provider_budget_approval_v2($1::uuid,$2::uuid,$3::uuid,$4,$5,$6,$7,$8,$9::numeric,$10,$11,$12::integer)",
      [ownerId,approvedBy,projectId,provider.toLowerCase(),model,nodeId,requestHash.toLowerCase(),
        currency,approvedMaxAmount,approvalKey,approvalNote,ttlMinutes]
    );
    const row=result.rows?.[0];
    const expiresAt=row?.expires_at instanceof Date?row.expires_at.toISOString():String(row?.expires_at||"");
    if(!UUID.test(String(row?.approval_id||""))||!Number.isFinite(Date.parse(expiresAt))||typeof row?.replayed!=="boolean"){
      throw fail("Workflow provider budget approval issuer returned an invalid durable receipt.","WORKFLOW_BUDGET_APPROVAL_RECEIPT_INVALID");
    }
    return Object.freeze({approvalId:row.approval_id,expiresAt,replayed:row.replayed});
  }

  return Object.freeze({checkReadiness,issue});
}
