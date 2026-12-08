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

test("OTIO conform revision migration is additive and does not alter application cutover settings",()=>{
 assert.doesNotMatch(migration,/DROP TABLE|TRUNCATE|UPDATE executive_visuals_core\.projects/i);
 assert.doesNotMatch(migration,/ALTER SYSTEM|CREATE EXTENSION/i);
});
