const fail=(message,code)=>Object.assign(new Error(message),{code});

export function createNeonVideoTransformationOperatorReviewApi({runtime}={}){
 if(typeof runtime?.createOperatorReviewRepository!=="function")
  throw new Error("Operator review API requires the Neon staging runtime's request-scoped repository factory.");

 async function repository(authorizeOperator){
  if(typeof authorizeOperator!=="function")
   throw fail("A request-scoped authenticated operator authorization callback is required.","VIDEO_TRANSFORMATION_OPERATOR_AUTH_REQUIRED");
  const value=runtime.createOperatorReviewRepository({authorizeOperator});
  const readiness=await value.checkReadiness();
  if(readiness?.ready!==true)
   throw fail("Operator review tables, API grants and pinned RPC search paths have not passed readiness.","VIDEO_TRANSFORMATION_OPERATOR_REVIEW_NOT_READY");
  return value;
 }

 return Object.freeze({
  async listCandidates({actorId,authorizeOperator,limit=100}={}){
   const value=await repository(authorizeOperator);
   return value.listCandidates({actorId,limit});
  },
  async listReviews({actorId,authorizeOperator,status=null,limit=100}={}){
   const value=await repository(authorizeOperator);
   return value.listReviews({actorId,status,limit});
  },
  async openReview({actorId,authorizeOperator,receiptId,decision,providerTaskId=null,
   evidenceType,evidenceReference,evidenceSha256,rationale}={}){
   const value=await repository(authorizeOperator);
   return value.openReview({actorId,receiptId,decision,providerTaskId,evidenceType,
    evidenceReference,evidenceSha256,rationale});
  },
  async decideReview({actorId,authorizeOperator,reviewId,decision,evidenceReference,
   evidenceSha256,rationale}={}){
   const value=await repository(authorizeOperator);
   return value.decideReview({actorId,reviewId,decision,evidenceReference,evidenceSha256,rationale});
  }
 });
}
