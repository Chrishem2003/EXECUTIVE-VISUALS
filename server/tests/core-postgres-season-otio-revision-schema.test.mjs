import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const migration=await readFile(new URL("../migrations/postgres/0006-season-otio-conform-revisions.sql",import.meta.url),"utf8");

test("OTIO conform revision migration defines tenant-scoped append-only snapshots",()=>{
 assert.match(migration,/CREATE TABLE IF NOT EXISTS executive_visuals_core\.season_otio_conform_revisions/);
 assert.match(migration,/UNIQUE \(project_id, series_id, season_id, revision\)/);
 assert.match(migration,/UNIQUE \(project_id, approval_id\)/);
 assert.match(migration,/UNIQUE \(project_id, idempotency_key\)/);
 assert.match(migration,/plan_fingerprint TEXT NOT NULL CHECK \(plan_fingerprint ~ '\^\[a-f0-9\]\{64\}\$'\)/);
 assert.match(migration,/otio_snapshot JSONB NOT NULL CHECK/);
 assert.match(migration,/checksum TEXT NOT NULL CHECK/);
 assert.match(migration,/ENABLE ROW LEVEL SECURITY/);
 assert.match(migration,/project_can_read\(project_id\)/);
 assert.match(migration,/project_can_edit\(project_id\)/);
 assert.match(migration,/season_otio_revision_immutable/);
 assert.match(migration,/prevent_season_otio_revision_mutation/);
 assert.match(migration,/0006_season_otio_conform_revisions/);
});

test("approval consumption trigger requires a matching immutable revision in the same transaction",()=>{
 assert.match(migration,/CREATE OR REPLACE FUNCTION executive_visuals_core\.guard_season_otio_approval_transition/);
 assert.match(migration,/SEASON_OTIO_APPROVAL_REQUIRES_PERSISTED_REVISION/);
 assert.match(migration,/revision\.project_id = NEW\.project_id/);
 assert.match(migration,/revision\.approval_id = NEW\.id/);
 assert.match(migration,/revision\.applied_by = NEW\.approved_by/);
});

test("OTIO revision inserts must match the complete immutable approval snapshot",()=>{
 assert.ok(migration.split("AS "+String.fromCharCode(36,36)).length-1>=3,"every PL/pgSQL trigger function must use valid dollar quoting");
 assert.match(migration,/guard_season_otio_revision_approval_binding/);
 assert.match(migration,/SEASON_OTIO_REVISION_APPROVAL_BINDING_MISMATCH/);
 assert.match(migration,/NEW\.series_id IS DISTINCT FROM approved\.series_id/);
 assert.match(migration,/NEW\.season_id IS DISTINCT FROM approved\.season_id/);
 assert.match(migration,/NEW\.source_revision_token IS DISTINCT FROM approved\.source_revision_token/);
 assert.match(migration,/NEW\.plan_fingerprint IS DISTINCT FROM approved\.plan_fingerprint/);
 assert.match(migration,/NEW\.otio_snapshot #> '\{metadata,executive_visuals,lastConform,actionIds\}' IS DISTINCT FROM approved\.approved_action_ids/);
 assert.match(migration,/BEFORE INSERT ON executive_visuals_core\.season_otio_conform_revisions/);
});

test("OTIO conform revision migration is additive and does not alter application cutover settings",()=>{
 assert.doesNotMatch(migration,/DROP TABLE|TRUNCATE|UPDATE executive_visuals_core\.projects/i);
 assert.doesNotMatch(migration,/ALTER SYSTEM|CREATE EXTENSION/i);
});
