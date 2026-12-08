import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const sql=readFileSync(new URL("../migrations/postgres/0005-season-otio-conform-approvals.sql",import.meta.url),"utf8");

test("OTIO conform approval migration is additive and tenant scoped",()=>{
 assert.match(sql,/BEGIN;[\s\S]*CREATE TABLE IF NOT EXISTS season_otio_conform_approvals/);
 assert.match(sql,/REFERENCES projects\(id\) ON DELETE CASCADE/);
 assert.match(sql,/REFERENCES users\(id\)/);
 assert.match(sql,/ENABLE ROW LEVEL SECURITY/);
 assert.match(sql,/season_otio_approvals_project_read/);
 assert.match(sql,/season_otio_approvals_editor_insert/);
 assert.match(sql,/season_otio_approvals_editor_update/);
 assert.match(sql,/season_otio_approval_transition_guard/);
 assert.match(sql,/SEASON_OTIO_APPROVAL_IMMUTABLE/);
 assert.match(sql,/SEASON_OTIO_APPROVAL_TRANSITION_INVALID/);
 assert.match(sql,/0005_season_otio_conform_approvals/);
 assert.doesNotMatch(sql,/DROP TABLE|TRUNCATE|DELETE FROM/i);
});

test("approval rows preserve a plan snapshot and a unique per-actor idempotency key",()=>{
 assert.match(sql,/plan_snapshot JSONB NOT NULL CHECK \(jsonb_typeof\(plan_snapshot\) = 'object'\)/);
 assert.match(sql,/approved_action_ids JSONB NOT NULL CHECK \(jsonb_typeof\(approved_action_ids\) = 'array'\)/);
 assert.match(sql,/UNIQUE\(project_id, approved_by, idempotency_key\)/);
 assert.match(sql,/plan_fingerprint TEXT NOT NULL CHECK/);
});
