import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { inspectSqliteMigrationSource } from "../../scripts/inspect-sqlite-migration-source.mjs";

test("SQLite migration source inspection is read-only and never returns row values", async () => {
  const directory = await mkdtemp(join(tmpdir(), "ev-sqlite-preflight-"));
  const filename = join(directory, "source.sqlite");
  try {
    const db = new DatabaseSync(filename);
    db.exec(`
      PRAGMA foreign_keys = ON;
      CREATE TABLE users (id TEXT PRIMARY KEY, email TEXT NOT NULL, password_hash TEXT);
      CREATE TABLE projects (id TEXT PRIMARY KEY, owner_id TEXT NOT NULL REFERENCES users(id), settings_json TEXT NOT NULL DEFAULT '{}', status TEXT NOT NULL DEFAULT 'draft' CHECK(status IN ('draft','published')));
      CREATE INDEX projects_owner_idx ON projects(owner_id);
      CREATE TRIGGER projects_owner_guard BEFORE UPDATE OF owner_id ON projects
      BEGIN SELECT RAISE(ABORT, 'owner immutable'); END;
      INSERT INTO users VALUES ('u1', 'private@example.test', 'secret-hash-must-not-leak');
      INSERT INTO projects VALUES ('p1', 'u1', '{}', 'draft');
    `);
    db.close();

    const before = createHash("sha256").update(await readFile(filename)).digest("hex");
    const report = await inspectSqliteMigrationSource(filename);
    const after = createHash("sha256").update(await readFile(filename)).digest("hex");

    assert.equal(report.source.sha256, before);
    assert.equal(before, after);
    assert.equal(report.integrity.quickCheck, "ok");
    assert.equal(report.inspectionSnapshot, "single-read-transaction");
    assert.equal(report.integrity.foreignKeyViolationCount, 0);
    assert.equal(report.summary.tableCount, 2);
    assert.equal(report.summary.expectedApplicationTableCount, 27);
    assert.equal(report.summary.applicationTableCount, 2);
    assert.equal(report.summary.missingApplicationTables.length, 25);
    assert.equal(report.summary.unexpectedApplicationTables.length, 0);
    assert.equal(report.summary.totalRows, 2);
    assert.equal(report.tables.find((table) => table.name === "projects").foreignKeys[0].referencedTable, "users");
    assert.equal(Object.hasOwn(report.tables.find((table) => table.name === "projects"), "definitionSql"), false);
    assert.equal(report.tables.find((table) => table.name === "projects").indexes.some((index) => index.name === "projects_owner_idx"), true);
    assert.equal(report.triggers.some((trigger) => trigger.name === "projects_owner_guard"), true);
    assert.equal(Object.hasOwn(report.triggers.find((trigger) => trigger.name === "projects_owner_guard"), "definitionSql"), false);
    for (const view of report.views) assert.equal(Object.hasOwn(view, "definitionSql"), false);
    for (const trigger of report.triggers) assert.equal(Object.hasOwn(trigger, "definitionSql"), false);
    for (const table of report.tables) assert.equal(Object.hasOwn(table, "definitionSql"), false);
    assert.equal(report.sourceValuesExported, false);
    assert.equal(report.source.fingerprintScope, "main-database-file-only");
    assert.equal(JSON.stringify(report.integrity).includes("rowId"), false);
    assert.equal(report.sourceMutated, false);
    const serialized = JSON.stringify(report);
    assert.equal(serialized.includes("private@example.test"), false);
    assert.equal(serialized.includes("secret-hash-must-not-leak"), false);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("SQLite migration source inspection rejects missing and non-file inputs", async () => {
  await assert.rejects(inspectSqliteMigrationSource(":memory:"), /filesystem path/);
  await assert.rejects(inspectSqliteMigrationSource(join(tmpdir(), "ev-file-that-does-not-exist.sqlite")));
});
