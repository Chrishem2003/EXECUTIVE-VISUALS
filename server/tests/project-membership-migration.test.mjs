import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const migration=readFileSync(new URL("../../supabase/migrations/20261130110000_atomic_project_membership_management.sql",import.meta.url),"utf8");

test("membership mutation is a single security-definer transaction with a pinned search path",()=>{
 assert.match(migration,/RETURNS jsonb\s+LANGUAGE plpgsql\s+SECURITY DEFINER\s+SET search_path = pg_catalog, executive_visuals/i);
 assert.match(migration,/FOR UPDATE/i);
 assert.match(migration,/INSERT INTO executive_visuals\.audit_events/i);
 assert.match(migration,/DELETE FROM executive_visuals\.project_members/i);
 assert.match(migration,/INSERT INTO executive_visuals\.project_members/i);
});

test("membership RPC enforces owner-only changes and rejects owner self-membership",()=>{
 assert.match(migration,/IF v_owner_id <> p_actor_id THEN[\s\S]*?ERRCODE = '42501'/i);
 assert.match(migration,/IF p_member_id = v_owner_id THEN/i);
 assert.match(migration,/p_role NOT IN \('editor', 'reviewer', 'viewer'\)/i);
});

test("membership RPC is not executable by browser roles",()=>{
 assert.match(migration,/REVOKE ALL ON FUNCTION executive_visuals\.manage_project_membership[\s\S]*?FROM PUBLIC/i);
 assert.match(migration,/FROM anon, authenticated/i);
 assert.match(migration,/TO service_role/i);
});

test("membership audit records are written only when a membership changes",()=>{
 assert.match(migration,/IF v_changed THEN[\s\S]*?INSERT INTO executive_visuals\.audit_events/i);
 assert.match(migration,/project\.member_added/);
 assert.match(migration,/project\.member_role_changed/);
 assert.match(migration,/project\.member_removed/);
});
