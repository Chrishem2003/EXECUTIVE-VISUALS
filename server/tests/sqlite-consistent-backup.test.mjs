import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { mkdtemp, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createSqliteConsistentBackup, verifySqliteConsistentBackup } from "../../scripts/sqlite-consistent-backup.mjs";

const key = "test-only-fingerprint-key-that-is-long-enough-2026";
async function fixture(t) {
  const dir = await mkdtemp(join(tmpdir(), "ev-sqlite-backup-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const source = join(dir, "source.db");
  const destination = join(dir, "snapshot.db");
  const db = new DatabaseSync(source);
  db.exec(`
    PRAGMA journal_mode=WAL;
    PRAGMA foreign_keys=ON;
    CREATE TABLE users(id TEXT PRIMARY KEY, email TEXT NOT NULL, password_hash TEXT NOT NULL);
    CREATE TABLE projects(id TEXT PRIMARY KEY, owner_id TEXT NOT NULL REFERENCES users(id), title TEXT NOT NULL);
    CREATE TABLE sessions(id TEXT PRIMARY KEY, token_hash TEXT NOT NULL);
    INSERT INTO users VALUES ('u1','creator@example.test','argon2id$private-test-hash');
    INSERT INTO projects VALUES ('p1','u1','Launch storyboard');
    INSERT INTO sessions VALUES ('s1','private-session-token-hash');
  `);
  return { dir, source, destination, db };
}

test("online backup captures committed WAL state, validates it and does not mutate the source", async t => {
  const f = await fixture(t);
  const before = f.db.prepare("SELECT COUNT(*) AS count FROM projects").get().count;
  const result = await createSqliteConsistentBackup({
    sourcePath: f.source, destinationPath: f.destination, fingerprintKey: key, rate: 1
  });
  assert.equal(result.manifest.method, "sqlite-online-backup-api");
  assert.equal(result.manifest.integrity.quickCheck, "ok");
  assert.equal(result.manifest.integrity.foreignKeyViolationCount, 0);
  assert.equal(result.manifest.summary.totalRows, 3);
  assert.equal(result.manifest.summary.tableCount, 3);
  assert.equal(result.manifest.tables.find(x => x.name === "projects").rowCount, 1);
  assert.equal(result.manifest.tables.find(x => x.name === "users").sensitiveColumnsIncludedInKeyedFingerprint, true);
  assert.equal(result.manifest.fingerprint.keyStored, false);
  assert.equal(f.db.prepare("SELECT COUNT(*) AS count FROM projects").get().count, before);
  const verified = await verifySqliteConsistentBackup({ backupPath: f.destination, fingerprintKey: key });
  assert.equal(verified.ok, true);
  assert.equal(verified.totalRows, 3);
  assert.deepEqual(verified.restoreProof, { ok: true, method: "sqlite-online-backup-api", scratchDatabaseRemoved: true });
  assert.equal((await readdir(f.dir)).some(name => name.startsWith(".sqlite-restore-proof-")), false);
  f.db.close();
});

test("backup publication refuses to overwrite an existing backup or manifest", async t => {
  const f = await fixture(t);
  await createSqliteConsistentBackup({ sourcePath: f.source, destinationPath: f.destination, fingerprintKey: key });
  const original = await readFile(f.destination);
  await assert.rejects(
    createSqliteConsistentBackup({ sourcePath: f.source, destinationPath: f.destination, fingerprintKey: key }),
    error => error.code === "SQLITE_BACKUP_DESTINATION_EXISTS"
  );
  assert.deepEqual(await readFile(f.destination), original);
  f.db.close();
});

test("verification rejects a mismatched fingerprint key and altered backup bytes", async t => {
  const f = await fixture(t);
  await createSqliteConsistentBackup({ sourcePath: f.source, destinationPath: f.destination, fingerprintKey: key });
  await assert.rejects(
    verifySqliteConsistentBackup({ backupPath: f.destination, fingerprintKey: "wrong-key-with-enough-bytes-to-pass-validation" }),
    error => error.code === "SQLITE_BACKUP_FINGERPRINT_KEY_MISMATCH"
  );
  const bytes = await readFile(f.destination);
  bytes[bytes.length - 1] ^= 1;
  await writeFile(f.destination, bytes);
  await assert.rejects(
    verifySqliteConsistentBackup({ backupPath: f.destination, fingerprintKey: key }),
    error => error.code === "SQLITE_BACKUP_FILE_HASH_MISMATCH"
  );
  f.db.close();
});

test("backup validation rejects a source with foreign-key violations", async t => {
  const f = await fixture(t);
  f.db.exec("PRAGMA foreign_keys=OFF; INSERT INTO projects VALUES ('orphan','missing-user','Invalid row');");
  await assert.rejects(
    createSqliteConsistentBackup({ sourcePath: f.source, destinationPath: f.destination, fingerprintKey: key }),
    error => error.code === "SQLITE_BACKUP_FOREIGN_KEY_FAILED"
  );
  await assert.rejects(stat(f.destination), error => error.code === "ENOENT");
  f.db.close();
});

test("backup requires a dedicated strong fingerprint key and a distinct destination", async t => {
  const f = await fixture(t);
  await assert.rejects(
    createSqliteConsistentBackup({ sourcePath: f.source, destinationPath: f.destination, fingerprintKey: "short" }),
    error => error.code === "SQLITE_BACKUP_FINGERPRINT_KEY_REQUIRED"
  );
  await assert.rejects(
    createSqliteConsistentBackup({ sourcePath: f.source, destinationPath: f.source, fingerprintKey: key }),
    error => error.code === "SQLITE_BACKUP_SOURCE_EQUALS_DESTINATION"
  );
  f.db.close();
});
