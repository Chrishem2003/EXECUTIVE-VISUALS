import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

test("Batch 186 migration adds task-level completion leases and resumable private-output checkpoints",async()=>{
 const sql=await readFile(new URL("../../database/neon/migrations/0018_batch_186_lease_fenced_dubbing_completion.sql",import.meta.url),"utf8");
 assert.match(sql,/completion_claim_worker text/);
 assert.match(sql,/completion_claim_token uuid/);
 assert.match(sql,/completion_lease_expires_at timestamptz/);
 assert.match(sql,/completion_attempt_count integer/);
 assert.match(sql,/completion_checkpoint text/);
 assert.match(sql,/output_ingested/);
 assert.match(sql,/provider_audio_completion_lease/);
 assert.match(sql,/grant usage on schema executive_visuals to executive_visuals_api_login,executive_visuals_worker_login/i);
 assert.match(sql,/completion_claim_token is null/);
 assert.doesNotMatch(sql,/\bDROP\s+(TABLE|SCHEMA|COLUMN)\b/i);
 assert.doesNotMatch(sql,/DELETE\s+FROM\s+executive_visuals\.provider_audio_submissions/i);
});

test("Batch 186 migration preserves completed historical task output checkpoints",async()=>{
 const sql=await readFile(new URL("../../database/neon/migrations/0018_batch_186_lease_fenced_dubbing_completion.sql",import.meta.url),"utf8");
 assert.match(sql,/when state = 'completed' and output_asset_id is not null then 'settled'/);
 assert.match(sql,/when state = 'failed' then 'failed'/);
 assert.match(sql,/completion_claim_worker = 'batch-186-migration-recovery'/);
 assert.match(sql,/where state = 'processing' and completion_claim_token is null/);
});
