import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const migration=await readFile(new URL("../../database/neon/migrations/0013_batch_178_audio_localization_vector_artifacts.sql",import.meta.url),"utf8");

test("Batch 178 persistence tables enforce forced owner-scoped RLS",()=>{
 for(const table of ["provider_audio_submissions","localization_locales","vector_design_artifacts"]){
  assert.match(migration,new RegExp("alter table executive_visuals\\."+table+" enable row level security","i"));
  assert.match(migration,new RegExp("alter table executive_visuals\\."+table+" force row level security","i"));
  assert.ok(migration.includes("using(owner_id=nullif(current_setting('app.owner_id',true),'')::uuid)"));
  assert.ok(migration.includes("with check(owner_id=nullif(current_setting('app.owner_id',true),'')::uuid)"));
 }
 assert.match(migration,/grant select,insert,update on executive_visuals\.provider_audio_submissions to executive_visuals_api_login,executive_visuals_worker_login/i);
 assert.match(migration,/grant select,insert,update on executive_visuals\.localization_locales to executive_visuals_api_login,executive_visuals_worker_login/i);
 assert.match(migration,/grant select,insert,update on executive_visuals\.vector_design_artifacts to executive_visuals_api_login,executive_visuals_worker_login/i);
 assert.doesNotMatch(migration,/grant .*delete/i);
});
