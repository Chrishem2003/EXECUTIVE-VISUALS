import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

test("Batch 190 migration supports all persisted Dubbing operations and first-language retry lineage",async()=>{
 const sql=await readFile(new URL("../../database/neon/migrations/0019_batch_190_elevenlabs_prepaid_retry.sql",import.meta.url),"utf8");
 assert.match(sql,/dubbing\.language\.create/);
 assert.match(sql,/dubbing\.language\.regenerate/);
 assert.match(sql,/dubbing\.language\.retry/);
 assert.match(sql,/parent_request_hash text/);
 assert.match(sql,/retry_attempt integer not null default 0/);
 assert.match(sql,/provider_audio_prepaid_retry_parent_fk/);
 assert.match(sql,/references executive_visuals\.provider_audio_submissions\(owner_id,provider,request_hash\)/i);
 assert.match(sql,/retry_attempt between 1 and 20/);
 assert.match(sql,/parent_request_hash is null and retry_attempt=0/);
 assert.match(sql,/ev_provider_audio_prepaid_retry_attempt/);
 assert.match(sql,/ev_provider_audio_provider_project_lookup/);
 assert.doesNotMatch(sql,/\bDROP\s+(TABLE|SCHEMA|COLUMN)\b/i);
 assert.doesNotMatch(sql,/DELETE\s+FROM\s+executive_visuals\.provider_audio_submissions/i);
});

test("Batch 190 migration leaves FORCE RLS, grants, storage and provider activation unchanged",async()=>{
 const sql=await readFile(new URL("../../database/neon/migrations/0019_batch_190_elevenlabs_prepaid_retry.sql",import.meta.url),"utf8");
 assert.match(sql,/does not alter worker\/provider gates/i);
 assert.doesNotMatch(sql,/ENABLE\s+ROW\s+LEVEL\s+SECURITY/i);
 assert.doesNotMatch(sql,/FORCE\s+ROW\s+LEVEL\s+SECURITY/i);
 assert.doesNotMatch(sql,/CREATE\s+BUCKET/i);
 assert.doesNotMatch(sql,/ELEVENLABS_API_KEY/i);
 assert.doesNotMatch(sql,/grant\s+(select|insert|update|delete)/i);
});
