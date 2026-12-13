import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";

const sql=await readFile(new URL("../../scripts/verify-neon-workflow-asset-tenant-isolation-postgres.sql",import.meta.url),"utf8");
const backup=await readFile(new URL("../../scripts/verify-neon-postgres-backup-restore.sh",import.meta.url),"utf8");

test("runs workflow asset ownership checks under the real least-privilege API role",()=>{
 assert.match(sql,/set local role executive_visuals_api_login/i);
 assert.match(sql,/has_table_privilege\(current_user,'executive_visuals\.workflow_assets','SELECT'\)/i);
 assert.match(sql,/get_workflow_asset_v1\(asset_id,owner_a,project_a\)/i);
 assert.match(sql,/get_workflow_asset_v1\(asset_id,owner_b,project_b\)/i);
 assert.match(sql,/Cross-tenant workflow asset read was not denied/);
 assert.match(sql,/rollback;/i);
});

test("backup restore uses a unique isolated target and never drops a fixed restore database",()=>{
 assert.match(backup,/restore_db="ev_restore_/);
 assert.match(backup,/createdb .* "\$restore_db"/);
 assert.match(backup,/pg_restore .* "\$restore_db"/);
 assert.match(backup,/dropdb --if-exists .* "\$restore_db"/);
 assert.doesNotMatch(backup,/DROP DATABASE IF EXISTS executive_visuals_restore/i);
 assert.match(backup,/pg_policy/);
 assert.match(backup,/relforcerowsecurity/);
});

test("real PostgreSQL RLS script exercises owner isolation and pooled-context reset",async()=>{
 const rls=await readFile(new URL("../../scripts/verify-neon-batch178-tenant-rls-postgres.sql",import.meta.url),"utf8");
 assert.match(rls,/set local role executive_visuals_api_login/i);
 assert.match(rls,/Cross-tenant vector artifact read was not denied/);
 assert.match(rls,/Cross-tenant insert passed the RLS WITH CHECK policy/);
 assert.match(rls,/reset app\.owner_id/i);
});
