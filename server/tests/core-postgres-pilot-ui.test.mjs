import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const [server, app] = await Promise.all([
  readFile(new URL("../index.mjs", import.meta.url), "utf8"),
  readFile(new URL("../../src/platform/app.ts", import.meta.url), "utf8")
]);

test("health exposes only the explicit isolated PostgreSQL pilot gate", () => {
  assert.match(server, /corePostgresProjects:\{enabled:corePostgresProjectsEnabled,backend:corePostgresProjectsEnabled\?"postgres":"disabled",isolatedPilot:true\}/);
  assert.match(app, /state\.corePostgresPilotEnabled=health\.corePostgresProjects\?\.enabled===true/);
});

test("pilot UI uses authenticated isolated endpoints and never replaces legacy project routes", () => {
  assert.match(app, /\/api\/core-postgres\/projects/);
  assert.match(app, /\/api\/core-postgres\/projects\//);
  assert.match(app, /expectedRevision:state\.corePostgresPilotRevision/);
  assert.match(app, /These pilot records are separate from active production projects/);
  assert.match(app, /if\(!state\.corePostgresPilotEnabled\)return/);
  assert.match(app, /\/api\/projects\//);
});

test("pilot documents use JSON validation and explicit staging-only messaging", () => {
  assert.match(app, /documentValue=JSON\.parse\(String\(new FormData\(form\)\.get\("document"\)\|\|""\)\)/);
  assert.match(app, /Staging validation only/);
  assert.match(app, /Another editor saved a newer revision/);
});

test("staging pilot exposes owner-controlled membership actions without claiming email invitations", () => {
  assert.match(app, /\/members/);
  assert.match(app, /core-postgres-member-add/);
  assert.match(app, /data-core-postgres-member-update/);
  assert.match(app, /data-core-postgres-member-remove/);
  assert.match(app, /This does not send an email invitation or create an account/);
  assert.match(app, /The database enforces owner-only membership changes/);
});
