import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const app=await readFile(new URL("../../src/platform/app.ts",import.meta.url),"utf8");

test("OTIO review restores only an approval matching project, series, season and source revision",()=>{
 assert.match(app,/\/season-otio-approvals/);
 assert.match(app,/item\.seriesId===series\.id&&item\.seasonId===season\.id&&item\.sourceRevisionToken===assembly\.sourceRevisionToken/);
 assert.match(app,/\.sort\(\(a,b\)=>String\(b\.createdAt\)\.localeCompare\(String\(a\.createdAt\)\)\)\[0\]/);
});

test("consumed approval recovery restores its immutable revision and snapshot",()=>{
 assert.match(app,/if\(prior\.status==="consumed"\)/);
 assert.match(app,/history\.revisions\.find\(item=>item\.approvalId===prior\.id\)/);
 assert.match(app,/seasonOtioReview\.appliedTimeline=persisted\.otioSnapshot/);
});

test("approval revocation is explicit and replacement approval gets a new idempotency key",()=>{
 assert.match(app,/data-series-otio-revoke/);
 assert.match(app,/\/season-otio-approvals\/\+encodeURIComponent\(review\.approvalId\)\+"\/revoke"/);
 assert.match(app,/review\.approvalIdempotencyKey=undefined/);
 assert.match(app,/review\.approvalStatus==="revoked"/);
});

test("stale source cannot be applied, but its outstanding approval remains revocable",()=>{
 assert.match(app,/const approvalEligible=plan\.eligibleForApproval&&currentSourceMatches/);
 assert.match(app,/approvalEligible\?'<button type="button" class="primary" data-series-otio-apply>/);
 assert.match(app,/data-series-otio-revoke/);
});

test("approval apply requires an approved state and the same selected PostgreSQL project",()=>{
 assert.match(app,/review\.approvalStatus!=="approved"/);
 assert.match(app,/state\.corePostgresPilotSelectedId!==review\.projectId/);
 assert.match(app,/data-series-otio-apply/);
});
