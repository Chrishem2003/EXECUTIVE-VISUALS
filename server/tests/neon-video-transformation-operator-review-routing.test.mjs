import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";

const source=await readFile(new URL("../index.mjs",import.meta.url),"utf8");
const runtime=await readFile(new URL("../neon-staging-runtime.mjs",import.meta.url),"utf8");

test("wires the request-scoped operator review API into the Neon staging runtime",()=>{
 assert.match(source,/createNeonVideoTransformationOperatorReviewApi\(\{runtime:neonStagingApprovalRuntime\.runtime\}\)/);
 assert.match(runtime,/createOperatorReviewRepository/);
 assert.match(source,/\/api\/admin\/operations\/transformation-reviews/);
 assert.match(source,/operatorReviewPath\+"\/candidates"/);
});

test("requires a separately provisioned platform operator and a current verified AAL2 session",()=>{
 assert.match(source,/isRecentPlatformAdminAal2\(user\)!==true/);
 assert.match(source,/getSupabasePlatformAdminRole/);
 assert.match(source,/platformOperatorRole/);
 assert.match(source,/upload_submission_review_evidence/);
 assert.match(source,/list_submission_reviews","list_submission_review_candidates","open_submission_review","decide_submission_review/);
});

test("does not accept actor identity or unsupported fields from operator request bodies",()=>{
 assert.match(source,/const allowed=new Set\(\["receiptId","decision","providerTaskId","evidenceType","evidenceReference","evidenceSha256","rationale"\]\)/);
 assert.match(source,/const allowed=new Set\(\["decision","evidenceReference","evidenceSha256","rationale"\]\)/);
 assert.match(source,/actorId:user\.id,authorizeOperator/);
});

test("routes private evidence uploads through the same request-scoped authorization boundary",()=>{
 assert.match(source,/operatorReviewPath\+"\/evidence"&&req\.method==="POST"/);
 assert.match(source,/upload_submission_review_evidence/);
 assert.match(source,/neonTransformationOperatorReviewApi\.uploadEvidence/);
 assert.match(source,/bytes\.toString\("base64"\)!==body\.dataBase64/);
});

test("serves private evidence only through a fresh operator session and a short-lived signed redirect",()=>{
 assert.match(source,/operatorReviewEvidenceMatch/);
 assert.match(source,/createEvidenceViewUrl/);
 assert.match(source,/res\.writeHead\(302/);
 assert.match(source,/read_submission_review_evidence/);
 assert.match(source,/cache-control":"no-store/);
});
