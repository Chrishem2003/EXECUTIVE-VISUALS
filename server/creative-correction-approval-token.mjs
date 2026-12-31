import { createHmac, timingSafeEqual } from "node:crypto";

const stable=value=>Array.isArray(value)?"["+value.map(stable).join(",")+"]":value&&typeof value==="object"?"{"+Object.keys(value).sort().map(key=>JSON.stringify(key)+":"+stable(value[key])).join(",")+"}":JSON.stringify(value);
const signature=(payload,secret)=>createHmac("sha256",secret).update(stable(payload)).digest("base64url");

export function issueCreativeCorrectionApprovalToken({approval,receiptFingerprint,plan,timeline,ownerId,secret,now=Date.now,ttlMs=5*60*1000}={}){
 if(typeof secret!=="string"||secret.length<32)throw new TypeError("A server-only approval signing secret of at least 32 characters is required.");
 if(!approval||typeof receiptFingerprint!=="string"||!/^[a-f0-9]{64}$/.test(receiptFingerprint)||!plan?.planFingerprint||!timeline?.id||!timeline?.projectId||!Number.isSafeInteger(timeline.revision)||typeof ownerId!=="string")throw new TypeError("A complete verified approval envelope is required.");
 if(!Number.isSafeInteger(ttlMs)||ttlMs<30000||ttlMs>10*60*1000)throw new TypeError("Approval token lifetime must be between 30 seconds and 10 minutes.");
 const issuedAt=now();
 if(!Number.isFinite(issuedAt))throw new TypeError("Approval token clock is invalid.");
 const payload={schemaVersion:1,ownerId,timelineId:timeline.id,projectId:timeline.projectId,timelineRevision:timeline.revision,planFingerprint:plan.planFingerprint,receiptFingerprint,approval,issuedAt,expiresAt:issuedAt+ttlMs};
 const encoded=Buffer.from(stable(payload)).toString("base64url");
 return encoded+"."+signature(payload,secret);
}

export function verifyCreativeCorrectionApprovalToken({token,secret,ownerId,timeline,plan,receiptFingerprint,now=Date.now}={}){
 const reject=(code,message)=>({valid:false,code,message});
 if(typeof secret!=="string"||secret.length<32)return reject("CORRECTION_APPROVAL_SIGNING_UNAVAILABLE","Server approval signing is not configured.");
 if(typeof token!=="string"||token.length>8192)return reject("CORRECTION_APPROVAL_TOKEN_REQUIRED","A server-issued approval token is required.");
 const parts=token.split(".");
 if(parts.length!==2||!/^[A-Za-z0-9_-]+$/.test(parts[0])||!/^[A-Za-z0-9_-]+$/.test(parts[1]))return reject("CORRECTION_APPROVAL_TOKEN_INVALID","The approval token is malformed.");
 let payload;
 try{payload=JSON.parse(Buffer.from(parts[0],"base64url").toString("utf8"));}catch{return reject("CORRECTION_APPROVAL_TOKEN_INVALID","The approval token payload is invalid.");}
 const expected=Buffer.from(signature(payload,secret));
 const supplied=Buffer.from(parts[1]);
 if(expected.length!==supplied.length||!timingSafeEqual(expected,supplied))return reject("CORRECTION_APPROVAL_TOKEN_SIGNATURE_INVALID","The approval token signature is invalid.");
 const currentTime=now();
 if(!Number.isFinite(currentTime)||payload.schemaVersion!==1||!Number.isFinite(payload.expiresAt)||payload.expiresAt<=currentTime)return reject("CORRECTION_APPROVAL_TOKEN_EXPIRED","The approval token has expired. Review and approve the proposal again.");
 if(payload.ownerId!==ownerId||payload.timelineId!==timeline?.id||payload.projectId!==timeline?.projectId||payload.timelineRevision!==timeline?.revision||payload.planFingerprint!==plan?.planFingerprint||payload.receiptFingerprint!==receiptFingerprint)return reject("CORRECTION_APPROVAL_TOKEN_SCOPE_MISMATCH","The approval token is not valid for this editor, proposal or current timeline revision.");
 if(!payload.approval||payload.approval.actorId!==ownerId||typeof payload.approval.approvalId!=="string")return reject("CORRECTION_APPROVAL_TOKEN_IDENTITY_INVALID","The approval token does not contain a verified editor approval.");
 return {valid:true,approval:payload.approval,issuedAt:payload.issuedAt,expiresAt:payload.expiresAt};
}
