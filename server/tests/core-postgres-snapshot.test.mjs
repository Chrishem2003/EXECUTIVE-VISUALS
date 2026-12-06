import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { randomUUID } from "node:crypto";
import { Pool } from "pg";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildCorePostgresImportPlan, exportCorePostgresSnapshot, importCorePostgresSnapshot, verifyCorePostgresSnapshot } from "../../scripts/core-postgres-snapshot.mjs";

async function fixture() {
  const root = await mkdtemp(join(tmpdir(), "ev-core-snapshot-"));
  const source = join(root, "source.sqlite");
  const db = new DatabaseSync(source);
  db.exec(`
    PRAGMA foreign_keys=ON;
    CREATE TABLE users (id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE);
    CREATE TABLE projects (id TEXT PRIMARY KEY, owner_id TEXT NOT NULL REFERENCES users(id), name TEXT NOT NULL);
    CREATE TABLE project_members (project_id TEXT NOT NULL REFERENCES projects(id), member_id TEXT NOT NULL REFERENCES users(id), role TEXT NOT NULL, PRIMARY KEY(project_id, member_id));
    CREATE TABLE audit_events (id INTEGER PRIMARY KEY AUTOINCREMENT, event_type TEXT NOT NULL);
    CREATE TABLE assets (id TEXT PRIMARY KEY, derivative_of TEXT REFERENCES assets(id), name TEXT NOT NULL);
    CREATE INDEX projects_owner_idx ON projects(owner_id);
    CREATE TRIGGER projects_name_guard BEFORE UPDATE OF name ON projects BEGIN SELECT CASE WHEN NEW.name='' THEN RAISE(ABORT,'empty name') END; END;
    INSERT INTO users VALUES ('u1','creator@example.com'),('u2','editor@example.com');
    INSERT INTO projects VALUES ('p1','u1','Launch');
    INSERT INTO project_members VALUES ('p1','u2','editor');
    INSERT INTO audit_events (event_type) VALUES ('project.created');
    INSERT INTO assets VALUES ('z-parent', NULL, 'Parent'), ('a-child', 'z-parent', 'Child');
  `);
  db.close();
  return { root, source };
}

test("exports a private, deterministic table snapshot with foreign-key import order and hashes", async () => {
  const { root, source } = await fixture();
  try {
    const output = join(root, "snapshot");
    const result = await exportCorePostgresSnapshot({ sourcePath: source, outputDirectory: output });
    assert.equal(result.manifest.tableCount, 5);
    assert.equal(result.manifest.totalRows, 7);
    assert.ok(result.manifest.importOrder.indexOf("users") < result.manifest.importOrder.indexOf("projects"));
    assert.ok(result.manifest.importOrder.indexOf("projects") < result.manifest.importOrder.indexOf("project_members"));
    assert.ok(result.manifest.schemaFingerprint.length === 64);
    assert.ok(result.manifest.tables.every(table => table.sha256.length === 64));
    const verified = await verifyCorePostgresSnapshot(output);
    assert.equal(verified.valid, true);
    assert.equal(verified.totalRows, 7);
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

test("import requires explicit approval, isolated-staging label and exact host allowlist", async () => {
  const { root, source } = await fixture();
  try {
    const output = join(root, "snapshot");
    await exportCorePostgresSnapshot({ sourcePath: source, outputDirectory: output });
    const pool = { async connect() { throw new Error("must not connect"); } };
    await assert.rejects(importCorePostgresSnapshot({ directory: output, pool }), /Explicit import approval/);
    await assert.rejects(importCorePostgresSnapshot({ directory: output, pool, approval: true, targetLabel: "production", allowedHost: "localhost", connectionHost: "localhost" }), /isolated-staging/);
    await assert.rejects(importCorePostgresSnapshot({ directory: output, pool, approval: true, targetLabel: "isolated-staging", allowedHost: "staging.example", connectionHost: "production.example" }), /host allowlist/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("import holds an exclusive empty-target gate inside one transaction", async () => {
  const { root, source } = await fixture();
  const calls = [];
  const columns = {
    users: [["id","text","text","NO","NO"],["email","text","text","NO","NO"]],
    projects: [["id","text","text","NO","NO"],["owner_id","text","text","NO","NO"],["name","text","text","NO","NO"]],
    project_members: [["project_id","text","text","NO","NO"],["member_id","text","text","NO","NO"],["role","text","text","NO","NO"]],
    audit_events: [["id","bigint","int8","NO","YES"],["event_type","text","text","NO","NO"]],
    assets: [["id","text","text","NO","NO"],["derivative_of","text","text","YES","NO"],["name","text","text","NO","NO"]]
  };
  const rows = Object.entries(columns).flatMap(([table, items]) => items.map(([column_name,data_type,udt_name,is_nullable,is_identity]) => ({
    table_name:table,column_name,data_type,udt_name,is_nullable:is_nullable==="YES"?"YES":"NO",
    column_default:null,is_identity:is_identity==="YES"?"YES":"NO"
  })));
  const client = {
    async query(sql) {
      calls.push(sql);
      if (sql.includes("FROM information_schema.columns")) return { rows };
      if (sql.startsWith("SELECT count(*)")) return { rows:[{count:"1"}] };
      return { rows:[] };
    },
    release() { calls.push("RELEASE"); }
  };
  const pool = { async connect() { return client; } };
  try {
    const output = join(root, "snapshot");
    await exportCorePostgresSnapshot({ sourcePath: source, outputDirectory: output });
    await assert.rejects(importCorePostgresSnapshot({
      directory:output,pool,approval:true,targetLabel:"isolated-staging",
      allowedHost:"localhost",connectionHost:"localhost",schemaName:"ev_import_gate"
    }), /not empty/);
    const begin = calls.indexOf("BEGIN");
    const security = calls.indexOf("SET LOCAL row_security = off");
    const metadataReads = calls.map((sql,index) => sql.includes("FROM information_schema.columns") ? index : -1).filter(index => index >= 0);
    const firstLock = calls.findIndex(sql => sql.startsWith("LOCK TABLE"));
    const firstCount = calls.findIndex(sql => sql.startsWith("SELECT count(*)"));
    assert.ok(begin >= 0 && begin < security && security < metadataReads[0]);
    assert.ok(metadataReads[0] < firstLock && firstLock < metadataReads[1] && metadataReads[1] < firstCount);
    assert.ok(calls.includes("ROLLBACK"));
    assert.equal(calls.at(-1), "RELEASE");
  } finally {
    await rm(root, { recursive:true, force:true });
  }
});

const transferConnectionString = process.env.CORE_POSTGRES_TRANSFER_TEST_URL;
test("imports a verified snapshot transactionally into an empty disposable PostgreSQL schema and repairs identity sequences", { skip: !transferConnectionString }, async () => {
  const { root, source } = await fixture();
  const pool = new Pool({ connectionString: transferConnectionString, max: 2, ssl: false });
  const schemaName = "ev_transfer_" + randomUUID().replaceAll("-", "");
  const rollbackSchema = "ev_transfer_rollback_" + randomUUID().replaceAll("-", "");
  const q = value => '"' + value.replaceAll('"', '""') + '"';
  try {
    await pool.query("CREATE SCHEMA " + q(schemaName));
    await pool.query("CREATE TABLE " + q(schemaName) + ".users (id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE)");
    await pool.query("CREATE TABLE " + q(schemaName) + ".projects (id TEXT PRIMARY KEY, owner_id TEXT NOT NULL REFERENCES " + q(schemaName) + ".users(id), name TEXT NOT NULL)");
    await pool.query("CREATE TABLE " + q(schemaName) + ".project_members (project_id TEXT NOT NULL REFERENCES " + q(schemaName) + ".projects(id), member_id TEXT NOT NULL REFERENCES " + q(schemaName) + ".users(id), role TEXT NOT NULL, PRIMARY KEY(project_id, member_id))");
    await pool.query("CREATE TABLE " + q(schemaName) + ".audit_events (id BIGINT GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY, event_type TEXT NOT NULL)");
    await pool.query("CREATE TABLE " + q(schemaName) + ".assets (id TEXT PRIMARY KEY, derivative_of TEXT REFERENCES " + q(schemaName) + ".assets(id), name TEXT NOT NULL)");
    const output = join(root, "snapshot");
    await exportCorePostgresSnapshot({ sourcePath: source, outputDirectory: output });
    const concurrentAttempts = await Promise.allSettled([0, 1].map(() => importCorePostgresSnapshot({
      directory: output, pool, approval: true, targetLabel: "isolated-staging",
      allowedHost: "localhost", connectionHost: "localhost", schemaName
    })));
    const successes = concurrentAttempts.filter(result => result.status === "fulfilled");
    const failures = concurrentAttempts.filter(result => result.status === "rejected");
    assert.equal(successes.length, 1, "exactly one concurrent importer may populate an empty target");
    assert.equal(failures.length, 1, "the competing importer must be refused after the first commits");
    assert.match(failures[0].reason.message, /not empty/);
    const imported = successes[0].value;
    assert.equal(imported.imported, true);
    assert.equal(imported.totalRows, 7);
    const events = await pool.query("SELECT id, event_type FROM " + q(schemaName) + ".audit_events");
    assert.equal(events.rows[0].id, "1");
    await pool.query("INSERT INTO " + q(schemaName) + ".audit_events (event_type) VALUES ('after-import')");
    const next = await pool.query("SELECT max(id) AS id FROM " + q(schemaName) + ".audit_events");
    assert.equal(next.rows[0].id, "2");
    await assert.rejects(importCorePostgresSnapshot({
      directory: output, pool, approval: true, targetLabel: "isolated-staging",
      allowedHost: "localhost", connectionHost: "localhost", schemaName
    }), /not empty/);
    const projects = await pool.query("SELECT id, owner_id, name FROM " + q(schemaName) + ".projects");
    assert.deepEqual(projects.rows, [{ id: "p1", owner_id: "u1", name: "Launch" }]);
    const child = await pool.query("SELECT derivative_of FROM " + q(schemaName) + ".assets WHERE id = 'a-child'");
    assert.equal(child.rows[0].derivative_of, "z-parent");

    await pool.query("CREATE SCHEMA " + q(rollbackSchema));
    await pool.query("CREATE TABLE " + q(rollbackSchema) + ".users (id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE)");
    await pool.query("CREATE TABLE " + q(rollbackSchema) + ".projects (id TEXT PRIMARY KEY, owner_id TEXT NOT NULL REFERENCES " + q(rollbackSchema) + ".users(id), name TEXT NOT NULL CHECK (name <> 'Launch'))");
    await pool.query("CREATE TABLE " + q(rollbackSchema) + ".project_members (project_id TEXT NOT NULL REFERENCES " + q(rollbackSchema) + ".projects(id), member_id TEXT NOT NULL REFERENCES " + q(rollbackSchema) + ".users(id), role TEXT NOT NULL, PRIMARY KEY(project_id, member_id))");
    await pool.query("CREATE TABLE " + q(rollbackSchema) + ".audit_events (id BIGINT GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY, event_type TEXT NOT NULL)");
    await pool.query("CREATE TABLE " + q(rollbackSchema) + ".assets (id TEXT PRIMARY KEY, derivative_of TEXT REFERENCES " + q(rollbackSchema) + ".assets(id), name TEXT NOT NULL)");
    await assert.rejects(importCorePostgresSnapshot({
      directory: output, pool, approval: true, targetLabel: "isolated-staging",
      allowedHost: "localhost", connectionHost: "localhost", schemaName: rollbackSchema
    }));
    const rolledBack = await pool.query("SELECT count(*) AS count FROM " + q(rollbackSchema) + ".users");
    assert.equal(rolledBack.rows[0].count, "0");
  } finally {
    await pool.query("DROP SCHEMA IF EXISTS " + q(schemaName) + " CASCADE").catch(() => {});
    await pool.query("DROP SCHEMA IF EXISTS " + q(rollbackSchema) + " CASCADE").catch(() => {});
    await pool.end();
    await rm(root, { recursive: true, force: true });
  }
});
