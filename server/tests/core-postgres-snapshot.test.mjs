import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildCorePostgresImportPlan, exportCorePostgresSnapshot, verifyCorePostgresSnapshot } from "../../scripts/core-postgres-snapshot.mjs";

async function fixture() {
  const root = await mkdtemp(join(tmpdir(), "ev-core-snapshot-"));
  const source = join(root, "source.sqlite");
  const db = new DatabaseSync(source);
  db.exec(`
    PRAGMA foreign_keys=ON;
    CREATE TABLE users (id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE);
    CREATE TABLE projects (id TEXT PRIMARY KEY, owner_id TEXT NOT NULL REFERENCES users(id), name TEXT NOT NULL);
    CREATE TABLE project_members (project_id TEXT NOT NULL REFERENCES projects(id), member_id TEXT NOT NULL REFERENCES users(id), role TEXT NOT NULL, PRIMARY KEY(project_id, member_id));
    CREATE INDEX projects_owner_idx ON projects(owner_id);
    CREATE TRIGGER projects_name_guard BEFORE UPDATE OF name ON projects BEGIN SELECT CASE WHEN NEW.name='' THEN RAISE(ABORT,'empty name') END; END;
    INSERT INTO users VALUES ('u1','creator@example.com'),('u2','editor@example.com');
    INSERT INTO projects VALUES ('p1','u1','Launch');
    INSERT INTO project_members VALUES ('p1','u2','editor');
  `);
  db.close();
  return { root, source };
}

test("exports a private, deterministic table snapshot with foreign-key import order and hashes", async () => {
  const { root, source } = await fixture();
  try {
    const output = join(root, "snapshot");
    const result = await exportCorePostgresSnapshot({ sourcePath: source, outputDirectory: output });
    assert.equal(result.manifest.tableCount, 3);
    assert.equal(result.manifest.totalRows, 4);
    assert.deepEqual(result.manifest.importOrder, ["users", "projects", "project_members"]);
    assert.ok(result.manifest.schemaFingerprint.length === 64);
    assert.ok(result.manifest.tables.every(table => table.sha256.length === 64));
    const verified = await verifyCorePostgresSnapshot(output);
    assert.equal(verified.valid, true);
    assert.equal(verified.totalRows, 4);
    const plan = await buildCorePostgresImportPlan(output);
    assert.equal(plan.mode, "dry-run-only");
    assert.equal(plan.writesPerformed, false);
    assert.equal(plan.hostedDatabaseContacted, false);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("snapshot verification rejects a changed table file", async () => {
  const { root, source } = await fixture();
  try {
    const output = join(root, "snapshot");
    await exportCorePostgresSnapshot({ sourcePath: source, outputDirectory: output });
    await writeFile(join(output, "table-users.jsonl"), '{"id":"u1","email":"tampered@example.com"}\n');
    await assert.rejects(verifyCorePostgresSnapshot(output), /byte count mismatch|SHA-256 mismatch/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("export refuses to overwrite an existing snapshot directory", async () => {
  const { root, source } = await fixture();
  try {
    const output = join(root, "snapshot");
    await mkdir(output);
    await writeFile(join(output, "keep.txt"), "keep");
    await assert.rejects(exportCorePostgresSnapshot({ sourcePath: source, outputDirectory: output }));
    assert.equal(await readFile(join(output, "keep.txt"), "utf8"), "keep");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("export reads the SQLite source without changing its schema or rows", async () => {
  const { root, source } = await fixture();
  try {
    const before = new DatabaseSync(source, { readOnly: true });
    const countBefore = before.prepare("SELECT count(*) AS n FROM projects").get().n;
    const schemaBefore = before.prepare("SELECT count(*) AS n FROM sqlite_master WHERE type='table'").get().n;
    before.close();
    await exportCorePostgresSnapshot({ sourcePath: source, outputDirectory: join(root, "snapshot") });
    const after = new DatabaseSync(source, { readOnly: true });
    assert.equal(after.prepare("SELECT count(*) AS n FROM projects").get().n, countBefore);
    assert.equal(after.prepare("SELECT count(*) AS n FROM sqlite_master WHERE type='table'").get().n, schemaBefore);
    after.close();
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
