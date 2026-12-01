import {createHash,randomUUID} from "node:crypto";

const fail=(message,code)=>Object.assign(new Error(message),{code});
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
function validateEvidenceBytes(bytes,contentType){
 const starts=(values)=>values.every((value,index)=>bytes[index]===value);
 if(contentType==="image/png"&&bytes.length>=8&&starts([137,80,78,71,13,10,26,10]))return;
 if(contentType==="image/jpeg"&&bytes.length>=3&&starts([255,216,255]))return;
 if(contentType==="image/webp"&&bytes.length>=12&&String.fromCharCode(...bytes.subarray(0,4))==="RIFF"&&String.fromCharCode(...bytes.subarray(8,12))==="WEBP")return;
 if(contentType==="application/pdf"&&new TextDecoder().decode(bytes.subarray(0,5))==="%PDF-")return;
 if(["text/plain","text/vtt","application/json"].includes(contentType)){
  let value;
  try{value=new TextDecoder("utf-8",{fatal:true}).decode(bytes);}catch{throw fail("Evidence file is not valid UTF-8 text.","VIDEO_TRANSFORMATION_OPERATOR_EVIDENCE_TYPE_MISMATCH");}
  if(value.includes("\u0000"))throw fail("Evidence text contains a NUL byte.","VIDEO_TRANSFORMATION_OPERATOR_EVIDENCE_TYPE_MISMATCH");
  if(contentType==="text/vtt"&&!value.startsWith("WEBVTT"))throw fail("Evidence is not a valid WebVTT text file.","VIDEO_TRANSFORMATION_OPERATOR_EVIDENCE_TYPE_MISMATCH");
  if(contentType==="application/json"){try{JSON.parse(value);}catch{throw fail("Evidence is not valid JSON.","VIDEO_TRANSFORMATION_OPERATOR_EVIDENCE_TYPE_MISMATCH");}}
  return;
 }
 throw fail("Evidence bytes do not match the declared supported media type.","VIDEO_TRANSFORMATION_OPERATOR_EVIDENCE_TYPE_MISMATCH");
}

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
  async createEvidenceViewUrl({actorId,authorizeOperator,evidenceId}={}){
   const value=await repository(authorizeOperator);
   const storage=runtime.storage;
   if(!storage||typeof storage.createSignedUrl!=="function")
    throw fail("Private Neon object storage is not configured for operator evidence.","VIDEO_TRANSFORMATION_OPERATOR_EVIDENCE_STORAGE_UNAVAILABLE");
   const evidence=await value.getEvidence({evidenceId,actorId});
   if(!evidence.consumedAt)throw fail("Evidence is not attached to a durable operator review yet.","VIDEO_TRANSFORMATION_OPERATOR_EVIDENCE_NOT_READY");
   const signedUrl=await storage.createSignedUrl(evidence.objectPath,300);
   return Object.freeze({evidenceId:evidence.evidenceId,contentType:evidence.contentType,byteSize:evidence.byteSize,
    sha256:evidence.sha256,signedUrl,expiresInSeconds:300});
  },
  async uploadEvidence({actorId,authorizeOperator,receiptId,reviewId=null,purpose,bytes,contentType}={}){
   const value=await repository(authorizeOperator);
   if(!UUID.test(String(actorId||""))||!UUID.test(String(receiptId||""))||
      (reviewId!==null&&!UUID.test(String(reviewId||"")))||
      !["opening","decision"].includes(purpose)||(purpose==="opening"&&reviewId!==null)||(purpose==="decision"&&reviewId===null))
    throw fail("Operator evidence scope is invalid.","VIDEO_TRANSFORMATION_OPERATOR_REVIEW_INPUT_INVALID");
   if(await authorizeOperator({actorId,operation:"upload_submission_review_evidence",receiptId,reviewId,purpose})!==true)
    throw fail("Authenticated operator is not authorized to upload recovery evidence.","VIDEO_TRANSFORMATION_OPERATOR_AUTH_DENIED");
   const storage=runtime.storage;
   if(!storage||storage.bucket!=="executive-visuals-media"||typeof storage.checkReadiness!=="function"||typeof storage.upload!=="function"||typeof storage.verifyObject!=="function"||typeof storage.remove!=="function"||typeof storage.createSignedUrl!=="function")
    throw fail("Private Neon object storage is not configured for operator evidence.","VIDEO_TRANSFORMATION_OPERATOR_EVIDENCE_STORAGE_UNAVAILABLE");
   if(!(bytes instanceof Uint8Array)||bytes.byteLength<1||bytes.byteLength>8388608)
    throw fail("Evidence files must contain between 1 byte and 8 MiB.","VIDEO_TRANSFORMATION_OPERATOR_REVIEW_INPUT_INVALID");
   const extensions={"image/jpeg":"jpg","image/png":"png","image/webp":"webp","application/pdf":"pdf","text/plain":"txt","text/vtt":"vtt","application/json":"json"};
   if(!Object.hasOwn(extensions,contentType))throw fail("Evidence file type is not supported.","VIDEO_TRANSFORMATION_OPERATOR_REVIEW_INPUT_INVALID");
   validateEvidenceBytes(bytes,contentType);
   const digest=createHash("sha256").update(bytes).digest("hex");
   const evidenceId=randomUUID();
   const objectPath=actorId+"/operator-reviews/"+receiptId+"/"+evidenceId+"."+extensions[contentType];
   const cleanupRepository=typeof runtime.createEvidenceCleanupRepository==="function"
    ? runtime.createEvidenceCleanupRepository({authorizeOperator}) : null;
   if(!cleanupRepository||typeof cleanupRepository.checkReadiness!=="function"||typeof cleanupRepository.enqueue!=="function")
    throw fail("Durable private-evidence cleanup is not configured; evidence upload is blocked.","VIDEO_TRANSFORMATION_OPERATOR_EVIDENCE_CLEANUP_NOT_READY");
   const cleanupReadiness=await cleanupRepository.checkReadiness();
   if(cleanupReadiness?.ready!==true)
    throw fail("Durable private-evidence cleanup schema and API/worker grants must pass readiness before evidence upload.","VIDEO_TRANSFORMATION_OPERATOR_EVIDENCE_CLEANUP_NOT_READY");
   let uploadAttempted=false,registrationAttempted=false,registered=false,signedUrl=null;
   try{
    const storageReadiness=await storage.checkReadiness();
    if(storageReadiness?.ready!==true||storageReadiness?.storage!=="private"||storageReadiness?.provider!=="neon-object-storage")throw fail("Private Neon object storage is not ready for operator evidence.","VIDEO_TRANSFORMATION_OPERATOR_EVIDENCE_STORAGE_UNAVAILABLE");
    // A network failure can occur after Neon has committed the PUT. Treat the
    // deterministic unique key as possibly present from the moment PUT begins.
    uploadAttempted=true;
    await storage.upload(objectPath,bytes,contentType);
    const verified=await storage.verifyObject(objectPath,{expectedSize:bytes.byteLength,expectedSha256:digest,contentType});
    if(verified?.size!==bytes.byteLength||verified?.sha256!==digest||verified?.contentType!==contentType)
     throw fail("Stored evidence did not match the uploaded bytes.","VIDEO_TRANSFORMATION_OPERATOR_EVIDENCE_VERIFICATION_FAILED");
    signedUrl=await storage.createSignedUrl(objectPath,300);
    registrationAttempted=true;
    const evidence=await value.registerEvidence({evidenceId,receiptId,reviewId,actorId,purpose,objectPath,contentType,byteSize:bytes.byteLength,sha256:digest});
    registered=true;
    return Object.freeze({...evidence,signedUrl,expiresInSeconds:300});
   }catch(error){
    if(uploadAttempted&&!registered){
     if(registrationAttempted){
      let persisted=null;
      try{persisted=await value.getEvidence({evidenceId,actorId});}
      catch(readError){
       if(readError?.code!=="VIDEO_TRANSFORMATION_OPERATOR_EVIDENCE_NOT_FOUND")
        throw fail("Evidence registration outcome is ambiguous; the private object was retained to avoid deleting a possibly committed evidence record.","VIDEO_TRANSFORMATION_OPERATOR_EVIDENCE_REGISTRATION_AMBIGUOUS");
      }
      if(persisted){
       const matches=persisted.evidenceId===evidenceId&&persisted.receiptId===receiptId&&
        persisted.reviewId===reviewId&&persisted.purpose===purpose&&persisted.objectPath===objectPath&&
        persisted.contentType===contentType&&persisted.byteSize===bytes.byteLength&&persisted.sha256===digest;
       if(!matches)throw fail("Evidence registration identity conflicts with the uploaded object; the object was retained for manual reconciliation.","VIDEO_TRANSFORMATION_OPERATOR_EVIDENCE_REGISTRATION_CONFLICT");
       registered=true;
       return Object.freeze({evidenceId,evidenceReference:"neon-evidence://"+evidenceId,objectPath,contentType,
        byteSize:bytes.byteLength,sha256:digest,signedUrl,expiresInSeconds:300});
      }
     }
     try{await storage.remove(objectPath);}
     catch(cleanupError){
      if(!cleanupRepository)throw fail("Private evidence upload failed and cleanup could not be durably recorded.","VIDEO_TRANSFORMATION_OPERATOR_EVIDENCE_CLEANUP_UNRECORDED");
      try{
       await cleanupRepository.enqueue({actorId,objectPath,
        reason:cleanupError?.code||"UPLOAD_COMPENSATION_FAILED"});
      }catch{
       throw fail("Private evidence upload failed and the cleanup intent could not be persisted; manual reconciliation is required.","VIDEO_TRANSFORMATION_OPERATOR_EVIDENCE_CLEANUP_UNRECORDED");
      }
     }
    }
    throw error;
   }
  },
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
