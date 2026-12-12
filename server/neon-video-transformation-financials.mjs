const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const fail=(message,code)=>Object.assign(new Error(message),{code});
function requiredText(value,label,max=256){if(typeof value!=="string"||!value.trim()||value.length>max)throw new Error(label+" is required and bounded.");return value;}
function requiredId(value,label){if(!UUID.test(String(value||"")))throw new Error(label+" must be a UUID.");return value;}
function object(value){return value!==null&&typeof value==="object"&&!Array.isArray(value);}

/**
 * Durable financial boundary for video.transform jobs.
 * The same configured USD-to-customer-credit policy used by video generation
 * is applied to the approved provider-cost ceiling and the reconciled actual cost.
 */
export function createNeonVideoTransformationFinancials({pool,quoteCustomerCredits}={}){
 if(!pool||typeof pool.query!=="function")throw new Error("Transformation financials require a PostgreSQL pool.");
 if(typeof quoteCustomerCredits!=="function")throw new Error("Transformation financials require the server-side customer-credit quote policy.");
 async function query(sql,values=[]){
  try{return await pool.query(sql,values);}
  catch(error){const safe=fail(String(error?.message||"Transformation financial database operation failed.").slice(0,300),"NEON_TRANSFORMATION_FINANCIAL_DATABASE_ERROR");safe.sqlState=typeof error?.code==="string"?error.code:null;throw safe;}
 }
 function leaseArgs(job,lease){
  requiredId(job?.id,"Transformation job ID");requiredId(job?.owner_id,"Transformation owner ID");requiredId(job?.project_id,"Transformation project ID");
  requiredId(lease?.leaseToken,"Transformation lease token");requiredText(lease?.workerId,"Transformation worker ID",128);
  if(lease.jobId!==job.id)throw new Error("Transformation financial lease does not match the job.");
 }
 return Object.freeze({
  async reserve({job,plan,task,adapter,approval,customerCreditQuote,lease}={}){
   leaseArgs(job,lease);requiredId(plan?.id,"Transformation plan ID");requiredId(task?.id,"Transformation task ID");
   requiredText(adapter?.id,"Transformation adapter ID",80);requiredText(adapter?.provider,"Transformation provider",100);
   requiredText(adapter?.model,"Transformation model",160);
   if(!Number.isSafeInteger(approval?.approvedBudgetMicros)||approval.approvedBudgetMicros<1||
      !/^[A-Z]{3}$/.test(String(approval.currency||"")))throw new Error("Transformation approval has no bounded provider-cost budget.");
   const rate=approval.customerCreditsPerUsd;
   const policyVersion=approval.customerCreditPolicyVersion;
   if(!Number.isSafeInteger(rate)||rate<1||rate>1000000||typeof policyVersion!=="string"||!policyVersion.trim())
    throw fail("Transformation approval is missing its immutable customer-credit policy snapshot.","VIDEO_CUSTOMER_CREDIT_QUOTE_INVALID");
   const expectedCredits=Number((BigInt(approval.approvedBudgetMicros)*BigInt(rate)+999999n)/1000000n);
   const quote=customerCreditQuote;
   if(!Number.isSafeInteger(expectedCredits)||expectedCredits<1||approval.approvedCustomerCredits!==expectedCredits||
      !object(quote)||quote.credits!==expectedCredits||quote.policyVersion!==policyVersion||quote.creditsPerUsd!==rate)
    throw fail("Transformation customer-credit quote does not match the immutable approval snapshot.","VIDEO_CUSTOMER_CREDIT_QUOTE_INVALID");
   const quoteEvidence={
    policyVersion:quote.policyVersion,creditsPerUsd:quote.creditsPerUsd,
    providerCostBudgetMicros:approval.approvedBudgetMicros,currency:approval.currency,
    reservedCustomerCredits:expectedCredits,quoteIssuedAt:quote.issuedAt||null
   };
   const result=await query("select * from executive_visuals.reserve_video_transformation_customer_credits_v1($1::uuid,$2::uuid,$3,$4::uuid,$5::uuid,$6::uuid,$7::uuid,$8,$9,$10,$11,$12::bigint,$13::bigint,$14,$15::jsonb)",
    [job.id,task.id,lease.workerId,lease.leaseToken,plan.id,job.owner_id,job.project_id,adapter.id,adapter.provider,adapter.model,
     approval.currency,approval.approvedBudgetMicros,expectedCredits,"video-transformation:"+job.id,JSON.stringify(quoteEvidence)]);
   const row=result.rows?.[0];
   if(!row||!UUID.test(String(row.reservation_id||""))||!UUID.test(String(row.credit_reservation_id||""))||
      !Number.isSafeInteger(Number(row.available_credits))||typeof row.replayed!=="boolean")
    throw fail("Transformation credit reservation returned an invalid durable receipt.","NEON_TRANSFORMATION_FINANCIAL_INVALID_RECEIPT");
   return Object.freeze({reserved:true,reservationId:row.reservation_id,creditReservationId:row.credit_reservation_id,
    reservedCredits:expectedCredits,availableCredits:Number(row.available_credits),replayed:row.replayed});
  },
  async settle({job,taskId,providerTaskId,provider,model,actualCostMicros,currency,customerCreditPolicyVersion,customerCreditsPerUsd,evidenceReference,evidenceId,evidenceType="provider_task_cost",lease}={}){
   leaseArgs(job,lease);requiredId(taskId,"Transformation task ID");requiredText(providerTaskId,"Provider task ID",240);
   requiredText(provider,"Provider",100);requiredText(model,"Model",160);
   if(!Number.isSafeInteger(actualCostMicros)||actualCostMicros<0||! /^[A-Z]{3}$/.test(String(currency||"")))
    throw new Error("Transformation actual provider cost must be an exact non-negative amount in a valid currency.");
   requiredText(evidenceReference,"Provider usage evidence reference",1000);requiredText(evidenceId,"Provider usage evidence ID",1000);
   if(evidenceType!=="provider_task_cost")throw new Error("Transformation settlement requires linked provider usage reconciliation evidence.");
   if(!Number.isSafeInteger(customerCreditsPerUsd)||customerCreditsPerUsd<1||customerCreditsPerUsd>1000000||
      typeof customerCreditPolicyVersion!=="string"||!customerCreditPolicyVersion.trim())
    throw fail("Actual customer-credit settlement is missing its approved policy snapshot.","VIDEO_CUSTOMER_CREDIT_QUOTE_INVALID");
   const actualCredits=Number((BigInt(actualCostMicros)*BigInt(customerCreditsPerUsd)+999999n)/1000000n);
   if(!Number.isSafeInteger(actualCredits)||actualCredits<0)throw fail("Actual customer-credit settlement could not be quoted safely.","VIDEO_CUSTOMER_CREDIT_QUOTE_INVALID");
   const proof={provider,model,providerTaskId,evidenceType,evidenceId,evidenceReference,
    customerCreditPolicyVersion,customerCreditsPerUsd};
   const result=await query("select * from executive_visuals.settle_video_transformation_customer_credits_v1($1::uuid,$2::uuid,$3,$4::uuid,$5::uuid,$6::uuid,$7::bigint,$8::bigint,$9::jsonb)",
    [job.id,taskId,lease.workerId,lease.leaseToken,job.owner_id,job.project_id,actualCostMicros,actualCredits,JSON.stringify(proof)]);
   const row=result.rows?.[0];
   if(!row||!UUID.test(String(row.settlement_id||""))||!Number.isSafeInteger(Number(row.balance))||
      !Number.isSafeInteger(Number(row.adjustment))||typeof row.replayed!=="boolean")
    throw fail("Transformation customer-credit settlement returned an invalid receipt.","NEON_TRANSFORMATION_FINANCIAL_INVALID_RECEIPT");
   if(row.ledger_entry_id!==null&&!UUID.test(String(row.ledger_entry_id||"")))
    throw fail("Transformation customer-credit ledger entry is invalid.","NEON_TRANSFORMATION_FINANCIAL_INVALID_RECEIPT");
   return Object.freeze({settled:true,settlementId:row.settlement_id,ledgerEntryId:row.ledger_entry_id||null,
    balance:Number(row.balance),adjustment:Number(row.adjustment),actualCredits,replayed:row.replayed});
  },
  async recordTerminalCost({job,taskId,providerTaskId,provider,model,providerStatus,actualCostMicros,currency="USD",evidenceReference,evidenceId,lease}={}){
   leaseArgs(job,lease);requiredId(taskId,"Transformation task ID");requiredText(providerTaskId,"Provider task ID",240);
   requiredText(provider,"Provider",100);requiredText(model,"Model",160);
   if(!["failed","cancelled","canceled","succeeded"].includes(String(providerStatus||"").toLowerCase())||
      !Number.isSafeInteger(actualCostMicros)||actualCostMicros<0||currency!=="USD")
    throw new Error("Terminal provider cost requires a supported task state and exact non-negative USD amount.");
   requiredText(evidenceReference,"Provider task cost evidence reference",1000);
   requiredText(evidenceId,"Provider task cost evidence ID",1000);
   const proof={evidenceType:"provider_task_cost",providerTaskId,provider,model,
    status:String(providerStatus).toLowerCase(),currency,evidenceReference,evidenceId};
   const result=await query("select * from executive_visuals.record_video_transformation_terminal_cost_v1($1::uuid,$2::uuid,$3,$4::uuid,$5::uuid,$6::uuid,$7::bigint,$8::jsonb)",
    [job.id,taskId,lease.workerId,lease.leaseToken,job.owner_id,job.project_id,actualCostMicros,JSON.stringify(proof)]);
   const row=result.rows?.[0];
   if(!row||!UUID.test(String(row.cost_receipt_id||""))||
      Number(row.actual_amount_micros)!==actualCostMicros||
      !Number.isSafeInteger(Number(row.budget_overrun_micros))||typeof row.replayed!=="boolean")
    throw fail("Terminal provider-cost recording returned an invalid durable receipt.","NEON_TRANSFORMATION_FINANCIAL_INVALID_RECEIPT");
   return Object.freeze({recorded:true,costReceiptId:row.cost_receipt_id,actualCostMicros,
    budgetOverrunMicros:Number(row.budget_overrun_micros),replayed:row.replayed});
  },
  async releaseVerified({job,lease,code,taskId=null}={}){
   leaseArgs(job,lease);requiredText(code,"Verified failure code",100);
   if(taskId!==null)requiredId(taskId,"Transformation task ID");
   const proof={evidenceType:"verified_no_submission",evidenceId:code,
    evidenceReference:"video-transformation-no-submission:"+job.id};
   const result=await query("select * from executive_visuals.release_unsubmitted_video_transformation_credits_v1($1::uuid,$2,$3::uuid,$4::uuid,$5::uuid,$6::jsonb)",
    [job.id,lease.workerId,lease.leaseToken,job.owner_id,job.project_id,JSON.stringify(proof)]);
   const row=result.rows?.[0];
   if(!row||typeof row.released!=="boolean"||!Number.isSafeInteger(Number(row.balance))||
      row.release_id!==null&&!UUID.test(String(row.release_id||"")))
    throw fail("Transformation pre-submission credit release returned an invalid receipt.","NEON_TRANSFORMATION_FINANCIAL_INVALID_RECEIPT");
   if(row.released)return Object.freeze({released:true,releaseId:row.release_id||null,balance:Number(row.balance),reason:"verified_no_submission"});
   const zeroProof={evidenceType:"verified_zero_provider_cost",evidenceId:code,
    evidenceReference:"video-transformation-zero-provider-cost:"+job.id};
   const zero=await query("select * from executive_visuals.release_zero_cost_failed_video_transformation_credits_v1($1::uuid,$2,$3::uuid,$4::uuid,$5::uuid,$6::jsonb)",
    [job.id,lease.workerId,lease.leaseToken,job.owner_id,job.project_id,JSON.stringify(zeroProof)]);
   const zeroRow=zero.rows?.[0];
   if(!zeroRow||typeof zeroRow.released!=="boolean"||!Number.isSafeInteger(Number(zeroRow.balance))||
      zeroRow.release_id!==null&&!UUID.test(String(zeroRow.release_id||"")))
    throw fail("Verified zero-cost credit release returned an invalid receipt.","NEON_TRANSFORMATION_FINANCIAL_INVALID_RECEIPT");
   return Object.freeze({released:zeroRow.released,releaseId:zeroRow.release_id||null,
    balance:Number(zeroRow.balance),replayed:zeroRow.replayed===true,
    reason:zeroRow.released?"verified_zero_provider_cost":null});
  },
  async checkReadiness(){
   const [base,failure]=await Promise.all([
    query("select * from executive_visuals.get_video_transformation_financial_readiness_v1()"),
    query("select * from executive_visuals.get_video_transformation_failure_reconciliation_readiness_v1()")
   ]);
   const baseRow=base.rows?.[0]||{},failureRow=failure.rows?.[0]||{};
   return Object.freeze({ready:Object.values(baseRow).every(value=>value===true)&&Object.values(failureRow).every(value=>value===true),
    ...baseRow,...failureRow});
  }
 });
}
