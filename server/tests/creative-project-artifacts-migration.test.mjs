import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";

const migration=await readFile(new URL("../../supabase/migrations/20261129155826_creative_project_artifacts_postgres.sql",import.meta.url),"utf8");

test("creative artifact storage migration creates revisioned project-scoped records",()=>{
 assert.match(migration,/create table if not exists executive_visuals\.creative_project_artifacts/i);
 assert.match(migration,/unique\s*\(project_id,\s*artifact_type,\s*revision\)/i);
 assert.match(migration,/input_hash text not null/i);
 assert.match(migration,/content_hash text not null/i);
 assert.match(migration,/jsonb_typeof\(input\)\s*=\s*'object'/i);
 assert.match(migration,/jsonb_typeof\(content\)\s*=\s*'object'/i);
});

test("creative artifact records are private and append-only",()=>{
 assert.match(migration,/enable row level security/i);
 assert.match(migration,/revoke all on executive_visuals\.creative_project_artifacts from public, anon, authenticated/i);
 assert.match(migration,/revoke insert, update, delete, truncate/i);
 assert.match(migration,/before update or delete on executive_visuals\.creative_project_artifacts/i);
 assert.match(migration,/creative project artifacts are append-only/i);
});

test("creative artifact append RPC serializes revisions and checks project editor access",()=>{
 assert.match(migration,/function executive_visuals\.append_creative_project_artifact/i);
 assert.match(migration,/for update/i);
 assert.match(migration,/coalesce\(max\(revision\),0\)\+1/i);
 assert.match(migration,/m\.role='editor'/i);
 assert.match(migration,/creative_artifact_editor_required/i);
 assert.match(migration,/grant execute on function executive_visuals\.append_creative_project_artifact/i);
 assert.match(migration,/to service_role/i);
 assert.match(migration,/from public, anon, authenticated/i);
});
