import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildPersistenceParityInventory } from "../../scripts/persistence-parity-audit.mjs";

test("inventory is read-only, identifies SQLite tables and only marks same-name PostgreSQL candidates", async () => {
  const root = await mkdtemp(join(tmpdir(), "ev-persistence-audit-"));
  try {
    await mkdir(join(root, "server"), { recursive: true });
    await mkdir(join(root, "supabase/migrations"), { recursive: true });
    await writeFile(join(root, "server/db.mjs"), `
      import { DatabaseSync } from "node:sqlite";
      CREATE TABLE IF NOT EXISTS projects (id TEXT PRIMARY KEY);
      CREATE TABLE IF NOT EXISTS assets (id TEXT PRIMARY KEY);\n      db.prepare("SELECT * FROM projects");
    `);
    await writeFile(join(root, "server/index.mjs"), `
      import { openDatabase } from "./db.mjs";
      const DB_FILE = process.env.DB_FILE;
      const db = openDatabase(DB_FILE);
      const MEDIA_ROOT = "./data/media";
    `);
    await writeFile(join(root, "supabase/migrations/0001.sql"), `
      CREATE TABLE IF NOT EXISTS executive_visuals.projects (id uuid primary key);
    `);
    const result = await buildPersistenceParityInventory(root);
    assert.equal(result.mode, "read-only-static-source-inventory");
    assert.equal(result.safety.appliesMigrations, false);
    assert.equal(result.sqlite.schemaTableCount, 2);
    assert.equal(result.sqlite.tables.find(item => item.sqliteTable === "projects").status, "same_name_definition_found_schema_review_required");
    assert.equal(result.sqlite.tables.find(item => item.sqliteTable === "assets").status, "no_same_name_migration_definition_found");
    assert.equal(result.sqlite.dbModuleImporters.includes("server/index.mjs"), true);
    assert.equal(result.sqlite.directRuntimeReferences.some(item => item.file === "server/db.mjs"), true);
    assert.equal(result.sqlite.candidateSqlAccessReferences.some(item => item.file === "server/db.mjs" && /SELECT \* FROM projects/.test(item.text)), true);
    assert.equal(result.localFilesystemPersistenceReferences.some(item => item.file === "server/index.mjs"), true);
    assert.equal(result.safety.sameNameIsNotSchemaParity, true);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("inventory does not scan dependency, build, media or runtime data directories", async () => {
  const root = await mkdtemp(join(tmpdir(), "ev-persistence-audit-skip-"));
  try {
    await mkdir(join(root, "node_modules/pkg"), { recursive: true });
    await mkdir(join(root, "data"), { recursive: true });
    await writeFile(join(root, "node_modules/pkg/index.mjs"), 'import "node:sqlite";');
    await writeFile(join(root, "data/runtime.mjs"), 'new DatabaseSync("ignored");');
    await writeFile(join(root, "README.md"), "not source");
    const result = await buildPersistenceParityInventory(root);
    assert.equal(result.scope.scannedFileCount, 0);
    assert.equal(result.sqlite.directRuntimeReferences.length, 0);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
