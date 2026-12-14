import { createHash, randomUUID } from "node:crypto";

function fault(code,message,status=409){
  return Object.assign(new Error(message),{code,status});
}
function requireActor(actorId){
  if(typeof actorId!=="string"||!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(actorId))
    throw fault("VIDEO_TRANSFORMATION_OPERATOR_AUTH_REQUIRED","A verified operator identity is required.",401);
}
async function authorize(actorId,authorizeOperator){
  requireActor(actorId);
  if(typeof authorizeOperator!=="function")
    throw fault("VIDEO_TRANSFORMATION_OPERATOR_AUTH_REQUIRED","A request-scoped operator authorization callback is required.",401);
  if(await authorizeOperator({actorId})!==true)
    throw fault("VIDEO_TRANSFORMATION_OPERATOR_AUTH_DENIED","The actor is not authorized to perform operator review actions.",403);
}
function requireBytes(bytes){
  if(!(bytes instanceof Uint8Array)||bytes.byteLength<1||bytes.byteLength>10*1024*1024)
    throw fault("VIDEO_TRANSFORMATION_OPERATOR_EVIDENCE_INVALID","Evidence must be a non-empty byte array no larger than 10 MiB.",400);
}
function validateEvidenceType(bytes,contentType){
  const signatures=[
    ["image/png","89504e470d0a1a0a"],
    ["image/jpeg","ffd8ff"],
    ["image/gif","474946383761"],
    ["image/webp","52494646"],
    ["application/pdf","25504446"]
  ];
  const hex=Buffer.from(bytes.subarray(0,12)).toString("hex");
  const match=signatures.find(([type,prefix])=>hex.startsWith(prefix));
  if(match){if(match[0]!==contentType)throw fault("VIDEO_TRANSFORMATION_OPERATOR_EVIDENCE_TYPE_MISMATCH","Evidence bytes do not match the declared content type.",400);return;}
  if(["text/plain","text/vtt","application/json"].includes(contentType)){
    let value;
    try{value=new TextDecoder("utf-8",{fatal:true}).decode(bytes);}
    catch{throw fault("VIDEO_TRANSFORMATION_OPERATOR_EVIDENCE_TYPE_MISMATCH","Evidence file is not valid UTF-8 text.",400);}
    if(value.includes("\u0000"))throw fault("VIDEO_TRANSFORMATION_OPERATOR_EVIDENCE_TYPE_MISMATCH","Evidence text contains a NUL byte.",400);
    if(contentType==="text/vtt"&&!value.startsWith("WEBVTT"))throw fault("VIDEO_TRANSFORMATION_OPERATOR_EVIDENCE_TYPE_MISMATCH","Evidence is not valid WebVTT.",400);
    if(contentType==="application/json"){try{JSON.parse(value);}catch{throw fault("VIDEO_TRANSFORMATION_OPERATOR_EVIDENCE_TYPE_MISMATCH","Evidence is not valid JSON.",400);}}
    return;
  }
  throw fault("VIDEO_TRANSFORMATION_OPERATOR_EVIDENCE_TYPE_MISMATCH","The evidence format is not supported or does not match its declaration.",400);
}
function extensionFor(type){
  return {"image/png":"png","image/jpeg":"jpg","image/gif":"gif","image/webp":"webp","application/pdf":"pdf","text/plain":"txt","text/vtt":"vtt","application/json":"json"}[type];
}

async function readyRepository(runtime,authorizeOperator){
  const repository=runtime.createOperatorReviewRepository({authorizeOperator});
  const readiness=await repository.checkReadiness();
  if(readiness?.ready!==true)
    throw fault("VIDEO_TRANSFORMATION_OPERATOR_REVIEW_NOT_READY","Operator review persistence is not ready.");
  return repository;
}
export function createNeonVideoTransformationOperatorReviewApi({runtime}={}){
  if(!runtime||typeof runtime.createOperatorReviewRepository!=="function"||!runtime.storage)
    throw new TypeError("A Neon operator-review runtime with repository and private storage adapters is required.");
  const repositoryFor=authorizeOperator=>readyRepository(runtime,authorizeOperator);
  return Object.freeze({
    async listReviews({actorId,authorizeOperator,status,limit}={}){
      await authorize(actorId,authorizeOperator);
      const repository=await repositoryFor(authorizeOperator);
      return repository.listReviews({actorId,status,limit});
    },
    async listCandidates({actorId,authorizeOperator,limit}={}){
      await authorize(actorId,authorizeOperator);
      const repository=await repositoryFor(authorizeOperator);
      return repository.listCandidates({actorId,limit});
    },
    async openReview(input={}){
      const {actorId,authorizeOperator}=input;
      await authorize(actorId,authorizeOperator);
      const repository=await repositoryFor(authorizeOperator);
      const {receiptId,decision,evidenceType,evidenceReference,evidenceSha256,rationale}=input;
      return repository.openReview({actorId,receiptId,decision,evidenceType,evidenceReference,evidenceSha256,rationale});
    },
    async decideReview(input={}){
      const {actorId,authorizeOperator}=input;
      await authorize(actorId,authorizeOperator);
      const repository=await repositoryFor(authorizeOperator);
      const {reviewId,decision,evidenceReference,evidenceSha256,rationale}=input;
      return repository.decideReview({actorId,reviewId,decision,evidenceReference,evidenceSha256,rationale});
    },
    async uploadEvidence(input={}){
      const {actorId,authorizeOperator,receiptId,purpose,bytes,contentType}=input;
      await authorize(actorId,authorizeOperator);
      requireBytes(bytes);
      if(typeof receiptId!=="string"||!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(receiptId))
        throw fault("VIDEO_TRANSFORMATION_OPERATOR_EVIDENCE_INVALID","A valid receipt identifier is required.",400);
      if(!["opening","decision","supporting"].includes(purpose))
        throw fault("VIDEO_TRANSFORMATION_OPERATOR_EVIDENCE_INVALID","A supported evidence purpose is required.",400);
      validateEvidenceType(bytes,contentType);
      const storage=runtime.storage;
      const storageReadiness=await storage.checkReadiness();
      if(storageReadiness?.ready!==true)
        throw fault("VIDEO_TRANSFORMATION_OPERATOR_REVIEW_NOT_READY","Private evidence storage is not ready.");
      const evidenceId=randomUUID();
      const objectPath=actorId+"/operator-reviews/"+receiptId+"/"+evidenceId+"."+extensionFor(contentType);
      const sha256=createHash("sha256").update(bytes).digest("hex");
      let uploaded=false;
      try{
        await storage.upload(objectPath,bytes,contentType);
        uploaded=true;
        const verified=await storage.verifyObject(objectPath,{expectedSize:bytes.byteLength,expectedSha256:sha256,contentType});
        if(verified?.size!==bytes.byteLength||verified?.sha256!==sha256||verified?.contentType!==contentType)
          throw fault("VIDEO_TRANSFORMATION_OPERATOR_EVIDENCE_VERIFICATION_FAILED","Private evidence read-back verification failed.");
        const signedUrl=await storage.createSignedUrl(objectPath);
        if(typeof signedUrl!=="string"||!signedUrl.startsWith("https://"))
          throw fault("VIDEO_TRANSFORMATION_OPERATOR_EVIDENCE_VERIFICATION_FAILED","Private evidence storage did not return a safe HTTPS viewing URL.");
        const repository=await repositoryFor(authorizeOperator);
        const record=await repository.registerEvidence({
          actorId,receiptId,evidenceId,objectPath,contentType,byteSize:bytes.byteLength,sha256,purpose
        });
        return {...record,signedUrl};
      }catch(error){
        // A PUT may have committed even when its response timed out; always attempt compensation.
        if(uploaded||error?.code==="NEON_STORAGE_TIMEOUT"){
          try{await storage.remove(objectPath);}catch{}
        }
        throw error;
      }
    },
    async createEvidenceViewUrl({actorId,authorizeOperator,evidenceId}={}){
      await authorize(actorId,authorizeOperator);
      const repository=await repositoryFor(authorizeOperator);
      const evidence=await repository.getEvidence({actorId,evidenceId});
      if(!evidence||typeof evidence.objectPath!=="string"||!evidence.objectPath.trim())
        throw fault("VIDEO_TRANSFORMATION_OPERATOR_EVIDENCE_NOT_FOUND","Private operator evidence was not found.",404);
      const signedUrl=await runtime.storage.createSignedUrl(evidence.objectPath);
      if(typeof signedUrl!=="string"||!signedUrl.startsWith("https://"))
        throw fault("VIDEO_TRANSFORMATION_OPERATOR_EVIDENCE_VERIFICATION_FAILED","Private evidence storage did not return a safe HTTPS viewing URL.");
      return {signedUrl,expiresInSeconds:300};
    }
  });
}
