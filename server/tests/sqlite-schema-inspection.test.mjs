import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { CANONICAL_STAGING_SERVICE_ID, inspectSqliteSchema, isStagingSqliteInventoryEnabled } from "../sqlite-schema-inspection.mjs";

test("SQLite schema inspection returns schema metadata and counts without row values", async () => {
  const directory = await mkdtemp(join(tmpdir(), "ev-schema-inspection-"));
  const filename = join(directory, "source.sqlite");
  let db;
  try {
    db = new DatabaseSync(filename);
    db.exec(`
      PRAGMA foreign_keys = ON;
      CREATE TABLE users (id TEXT PRIMARY KEY, email TEXT NOT NULL, password_hash TEXT);
      CREATE TABLE projects (id TEXT PRIMARY KEY, owner_id TEXT NOT NULL REFERENCES users(id), settings_json TEXT NOT NULL DEFAULT '{}');
      CREATE INDEX projects_owner_idx ON projects(owner_id);
      CREATE VIEW project_names AS SELECT id FROM projects;
      CREATE TRIGGER projects_owner_guard BEFORE UPDATE OF owner_id ON projects
      BEGIN SELECT RAISE(ABORT, 'owner immutable'); END;
      INSERT INTO users VALUES ('u1', 'private@example.test', 'secret-hash-must-not-leak');
      INSERT INTO projects VALUES ('p1', 'u1', '{}');
    `);
    const before = db.prepare("PRAGMA data_version").get().data_version;
    const report = inspectSqliteSchema(db);
    const after = db.prepare("PRAGMA data_version").get().data_version;

    assert.equal(report.integrity.quickCheck, "ok");
    assert.equal(report.integrity.foreignKeyViolationCount, 0);
    assert.equal(report.summary.tableCount, 2);
    assert.equal(report.summary.totalRows, 2);
    assert.equal(report.tables.find((table) => table.name === "projects").rowCount, 1);
    assert.equal(report.tables.find((table) => table.name === "projects").foreignKeys[0].referencedTable, "users");
    assert.equal(report.tables.find((table) => table.name === "projects").indexes.some((index) => index.name === "projects_owner_idx"), true);
    assert.equal(report.views.includes("project_names"), true);
    assert.equal(report.triggers.some((trigger) => trigger.name === "projects_owner_guard"), true);
    assert.equal(report.sourceValuesExported, false);
    assert.equal(report.sourceMutated, false);
    assert.equal(before, after);
    const serialized = JSON.stringify(report);
    assert.equal(serialized.includes("private@example.test"), false);
    assert.equal(serialized.includes("secret-hash-must-not-leak"), false);
  } finally {
    db?.close();
    await rm(directory, { recursive: true, force: true });
  }
});

test("SQLite schema inspection enforces bounded schema size and valid connections", async () => {
  const directory = await mkdtemp(join(tmpdir(), "ev-schema-limit-"));
  const filename = join(directory, "source.sqlite");
  try {
    const db = new DatabaseSync(filename);
    db.exec("CREATE TABLE first_table (id TEXT); CREATE TABLE second_table (id TEXT);");
    assert.throws(() => inspectSqliteSchema(db, { maxTables: 1 }), { code: "SQLITE_INVENTORY_TABLE_LIMIT" });
    assert.throws(() => inspectSqliteSchema(db, { maxTables: 0 }), /maxTables/);
    assert.throws(() => inspectSqliteSchema(null), /SQLite database connection/);
    db.close();
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});


test("SQLite inventory endpoint gate is bound to the canonical staging service and explicit opt-in", () => {
  assert.equal(isStagingSqliteInventoryEnabled({ serviceId: CANONICAL_STAGING_SERVICE_ID, enabled: "true" }), true);
  assert.equal(isStagingSqliteInventoryEnabled({ serviceId: CANONICAL_STAGING_SERVICE_ID, enabled: "false" }), false);
  assert.equal(isStagingSqliteInventoryEnabled({ serviceId: "srv-production", enabled: "true" }), false);
  assert.equal(isStagingSqliteInventoryEnabled({ serviceId: "", enabled: "true" }), false);
  assert.equal(isStagingSqliteInventoryEnabled({ serviceId: CANONICAL_STAGING_SERVICE_ID, enabled: true }), false);
});
