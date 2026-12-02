import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";

const batch216=await readFile(new URL("../../docs/ops/BATCH-216-TENANT-RECOVERY-ACCEPTANCE.md",import.meta.url),"utf8");
const recovery=await readFile(new URL("../../docs/ops/BATCH-217-NEON-BRANCHABLE-STORAGE-RECOVERY.md",import.meta.url),"utf8");
const workflow=await readFile(new URL("../../.github/workflows/neon-storage-roundtrip-acceptance.yml",import.meta.url),"utf8");

test("recovery docs distinguish PITR from Reset from parent for Object Storage",()=>{
 assert.match(recovery,/Instant restore \/ PITR[\s\S]*?\*\*Unchanged\*\*/);
 assert.match(recovery,/Reset from parent[\s\S]*?resets child buckets\/objects/i);
 assert.match(recovery,/child Neon branch inherits the parent's buckets and objects/i);
 assert.match(recovery,/child-only sentinel is readable/);
 assert.match(recovery,/original sentinel is still readable/);
 assert.match(recovery,/not yet executed/i);
 assert.match(recovery,/Never run these operations against the production branch or existing shared staging branch/);
 assert.match(batch216,/Instant restore semantics \(database rewinds but Object Storage stays unchanged\)/i);
});

test("live storage acceptance remains manual, staging-scoped and credential-backed",()=>{
 assert.match(workflow,/workflow_dispatch:/);
 assert.match(workflow,/environment:\\s*\\n\\s*name: staging/);
 assert.match(workflow,/NEON_STORAGE_INTEGRATION_ENABLED: "true"/);
 assert.doesNotMatch(workflow,/production/i);
});
