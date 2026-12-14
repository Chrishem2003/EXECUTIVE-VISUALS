import { createHash, createHmac } from "node:crypto";
import { createReadStream } from "node:fs";
import { chmod, link, lstat, mkdir, mkdtemp, readFile, rm, stat, unlink, writeFile } from "node:fs/promises";
import { basename, dirname, resolve } from "node:path";
import { backup, DatabaseSync } from "node:sqlite";
import { pathToFileURL } from "node:url";
import { EXPECTED_APPLICATION_TABLES } from "./inspect-sqlite-migration-source.mjs";

const SECRET_COLUMN = /(?:password|passwd|salt|token|secret|credential|private.?key|refresh.?key|api.?key)/i;
const quote = value => '"' + String(value).replaceAll('"', '""') + '"';
const fail = (message, code) => Object.assign(new Error(message), { code });

async function sha256File(filename) {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(filename)) hash.update(chunk);
  return hash.digest("hex");
}

function encodeValue(value) {
  if (value === null) return ["null"];
  if (typeof value === "bigint") return ["integer", value.toString()];
  if (Buffer.isBuffer(value) || value instanceof Uint8Array) return ["blob", Buffer.from(value).toString("base64")];
  if (typeof value === "number") return ["number", Number.isFinite(value) ? String(value) : "non-finite"];
  return ["text", String(value)];
}

function tableMetadata(db, tableName) {
  const columns = db.prepare("PRAGMA table_info(" + quote(tableName) + ")").all();
  const primary = columns.filter(column => Number(column.pk) > 0).sort((a,b) => a.pk-b.pk).map(column => column.name);
  const order = primary.length ? primary : columns.map(column => column.name);
  const indexes = db.prepare("PRAGMA index_list(" + quote(tableName) + ")").all().map(index => ({
    name: index.name, unique: Number(index.unique) === 1, origin: index.origin,
    columns: db.prepare("PRAGMA index_info(" + quote(index.name) + ")").all().map(item => item.name)
  }));
  const foreignKeys = db.prepare("PRAGMA foreign_key_list(" + quote(tableName) + ")").all().map(key => ({
    id: key.id, sequence: key.seq, referencedTable: key.table,
    from: key.from, to: key.to, onUpdate: key.on_update, onDelete: key.on_delete
  }));
  return { columns, order, indexes, foreignKeys };
}

function fingerprintTable(db, tableName, key) {
  const metadata = tableMetadata(db, tableName);
  const allColumns = metadata.columns.map(column => column.name);
  const digest = createHmac("sha256", key);
  const count = db.prepare("SELECT COUNT(*) AS count FROM " + quote(tableName)).get().count;
  const orderBy = metadata.order.length ? metadata.order.map(quote).join(",") : "rowid";
  const rows = db.prepare("SELECT * FROM " + quote(tableName) + " ORDER BY " + orderBy).iterate();
  let rowsHashed = 0;
  for (const row of rows) {
    const encoded = allColumns.map(name => encodeValue(row[name]));
    digest.update(JSON.stringify(encoded));
    digest.update("\n");
    rowsHashed++;
  }
  if (rowsHashed !== Number(count)) throw fail("SQLite table row count changed during backup verification: " + tableName, "SQLITE_BACKUP_ROW_COUNT_CHANGED");
  const sensitiveColumns = allColumns.filter(name => SECRET_COLUMN.test(name));
  return {
    name: tableName,
    rowCount: Number(count),
    columnCount: allColumns.length,
    columns: allColumns,
    indexes: metadata.indexes,
    foreignKeys: metadata.foreignKeys,
    rowHmacSha256: digest.digest("hex"),
    fingerprintKeyId: createHash("sha256").update(key).digest("hex").slice(0, 16),
    sensitiveColumnsIncludedInKeyedFingerprint: sensitiveColumns.length > 0,
    sensitiveColumnNames: sensitiveColumns
  };
}

function inspectDatabase(db, key) {
  db.exec("PRAGMA query_only = ON;");
  db.exec("PRAGMA foreign_keys = ON;");
  const quickRows = db.prepare("PRAGMA quick_check").all();
  if (quickRows.length !== 1 || quickRows[0].quick_check !== "ok") {
    throw fail("SQLite backup failed PRAGMA quick_check.", "SQLITE_BACKUP_INTEGRITY_FAILED");
  }
  const violations = db.prepare("PRAGMA foreign_key_check").all();
  if (violations.length) throw fail("SQLite backup contains foreign-key violations.", "SQLITE_BACKUP_FOREIGN_KEY_FAILED");
  const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all().map(row => row.name);
  const tableFingerprints = tables.map(name => fingerprintTable(db, name, key));
  const expected = [...EXPECTED_APPLICATION_TABLES].sort();
  const actual = [...tables].sort();
  return {
    sqliteVersion: db.prepare("SELECT sqlite_version() AS version").get().version,
    journalMode: db.prepare("PRAGMA journal_mode").get().journal_mode,
    integrity: { quickCheck: "ok", foreignKeyViolationCount: 0 },
    summary: {
      tableCount: tables.length,
      totalRows: tableFingerprints.reduce((sum, table) => sum + table.rowCount, 0),
      expectedApplicationTableCount: expected.length,
      matchedApplicationTableCount: expected.filter(name => actual.includes(name)).length,
      missingExpectedApplicationTables: expected.filter(name => !actual.includes(name)),
      unexpectedTables: actual.filter(name => !expected.includes(name))
    },
    tables: tableFingerprints
  };
}

function validateKey(key) {
  if (typeof key !== "string" || Buffer.byteLength(key, "utf8") < 32) {
    throw fail("A dedicated SQLITE_BACKUP_FINGERPRINT_KEY of at least 32 bytes is required. Keep it outside the backup and repository.", "SQLITE_BACKUP_FINGERPRINT_KEY_REQUIRED");
  }
  return Buffer.from(key, "utf8");
}

async function ensureAbsent(filename) {
  try {
    await lstat(filename);
    throw fail("Refusing to overwrite an existing backup or manifest: " + basename(filename), "SQLITE_BACKUP_DESTINATION_EXISTS");
  } catch (error) {
    if (error?.code === "ENOENT") return;
    throw error;
  }
}

async function writeExclusive(filename, contents) {
  await writeFile(filename, contents, { flag: "wx", mode: 0o600 });
  await chmod(filename, 0o600);
}

/**
 * Make a consistent SQLite Online Backup API snapshot, validate it, compute
 * keyed row fingerprints, and publish backup + manifest without overwriting.
 * The source is opened read-only and is never modified.
 */
export async function createSqliteConsistentBackup({
  sourcePath, destinationPath, fingerprintKey, backupImpl = backup,
  Database = DatabaseSync, rate = 128, onProgress = () => {}
} = {}) {
  const key = validateKey(fingerprintKey);
  if (typeof sourcePath !== "string" || typeof destinationPath !== "string" || !sourcePath.trim() || !destinationPath.trim()) {
    throw fail("Both SQLite source and backup destination paths are required.", "SQLITE_BACKUP_PATH_REQUIRED");
  }
  if (!Number.isInteger(rate) || rate < 1 || rate > 10000 || typeof onProgress !== "function") {
    throw fail("Backup rate or progress callback is invalid.", "SQLITE_BACKUP_OPTIONS_INVALID");
  }
  const source = resolve(sourcePath), destination = resolve(destinationPath);
  if (source === destination) throw fail("Backup destination must differ from the SQLite source.", "SQLITE_BACKUP_SOURCE_EQUALS_DESTINATION");
  const sourceInfo = await lstat(source);
  if (!sourceInfo.isFile() || sourceInfo.isSymbolicLink()) throw fail("SQLite source must be a regular, non-symlink file.", "SQLITE_BACKUP_SOURCE_INVALID");
  const destinationDirectory = dirname(destination);
  const directoryInfo = await stat(destinationDirectory);
  if (!directoryInfo.isDirectory()) throw fail("Backup destination directory must already exist.", "SQLITE_BACKUP_DIRECTORY_INVALID");
  const manifestPath = destination + ".manifest.json";
  await ensureAbsent(destination);
  await ensureAbsent(manifestPath);

  const tempDirectory = await mkdtemp(resolve(destinationDirectory, ".sqlite-online-backup-"));
  const temporaryBackup = resolve(tempDirectory, "snapshot.sqlite");
  const temporaryManifest = resolve(tempDirectory, "manifest.json");
  let publishedBackup = false;
  let sourceDb;
  try {
    sourceDb = new Database(source, { readOnly: true, timeout: 5000 });
    sourceDb.exec("PRAGMA query_only = ON;");
    const sourceJournalMode = sourceDb.prepare("PRAGMA journal_mode").get().journal_mode;
    let lastProgress = null;
    const pages = await backupImpl(sourceDb, temporaryBackup, {
      rate,
      progress(progress) {
        if (progress && Number.isFinite(progress.remainingPages) && Number.isFinite(progress.totalPages)) {
          lastProgress = { remainingPages: progress.remainingPages, totalPages: progress.totalPages };
          onProgress(lastProgress);
        }
      }
    });
    await chmod(temporaryBackup, 0o600);

    const snapshotDb = new Database(temporaryBackup, { readOnly: true, timeout: 5000 });
    let inspected;
    try { inspected = inspectDatabase(snapshotDb, key); }
    finally { snapshotDb.close(); }

    const backupStat = await stat(temporaryBackup);
    const backupSha256 = await sha256File(temporaryBackup);
    const manifest = {
      manifestVersion: 1,
      createdAt: new Date().toISOString(),
      method: "sqlite-online-backup-api",
      source: { fileName: basename(source), sizeBytes: sourceInfo.size, journalMode: sourceJournalMode, openedReadOnly: true, mutated: false },
      backup: { fileName: basename(destination), sizeBytes: backupStat.size, sha256: backupSha256, pagesTransferred: pages, progress: lastProgress },
      fingerprint: { algorithm: "HMAC-SHA-256", keyId: createHash("sha256").update(key).digest("hex").slice(0,16), keyStored: false },
      ...inspected,
      restoreVerificationRequired: true,
      productionTouched: false,
      dataUploaded: false
    };
    await writeExclusive(temporaryManifest, JSON.stringify(manifest, null, 2) + "\n");

    // Hard-link publication is atomic and fails if a destination appeared after preflight.
    await link(temporaryBackup, destination);
    publishedBackup = true;
    try { await link(temporaryManifest, manifestPath); }
    catch (error) { await unlink(destination).catch(() => {}); publishedBackup = false; throw error; }
    return { backupPath: destination, manifestPath, manifest };
  } catch (error) {
    if (publishedBackup) await unlink(destination).catch(() => {});
    throw error;
  } finally {
    sourceDb?.close();
    await rm(tempDirectory, { recursive: true, force: true });
  }
}

/** Re-open a published backup, verify it, then prove it can be restored to a scratch DB. */
export async function verifySqliteConsistentBackup({
  backupPath, manifestPath = backupPath + ".manifest.json", fingerprintKey,
  Database = DatabaseSync, backupImpl = backup
} = {}) {
  const key = validateKey(fingerprintKey);
  if (typeof backupPath !== "string" || !backupPath.trim()) throw fail("Backup path is required.", "SQLITE_BACKUP_PATH_REQUIRED");
  const filename = resolve(backupPath), manifestFilename = resolve(manifestPath);
  const manifest = JSON.parse(await readFile(manifestFilename, "utf8"));
  if (manifest?.manifestVersion !== 1 || manifest?.method !== "sqlite-online-backup-api") {
    throw fail("Backup manifest version or method is unsupported.", "SQLITE_BACKUP_MANIFEST_INVALID");
  }
  const keyId = createHash("sha256").update(key).digest("hex").slice(0,16);
  if (manifest.fingerprint?.keyId !== keyId) throw fail("Fingerprint key does not match the backup manifest.", "SQLITE_BACKUP_FINGERPRINT_KEY_MISMATCH");
  const fileInfo = await stat(filename);
  const actualHash = await sha256File(filename);
  if (actualHash !== manifest.backup?.sha256 || fileInfo.size !== manifest.backup?.sizeBytes) {
    throw fail("Backup file SHA-256 or size does not match its manifest.", "SQLITE_BACKUP_FILE_HASH_MISMATCH");
  }
  const db = new Database(filename, { readOnly: true, timeout: 5000 });
  let restoreDirectory;
  try {
    const inspected = inspectDatabase(db, key);
    if (JSON.stringify(inspected.tables) !== JSON.stringify(manifest.tables) ||
        JSON.stringify(inspected.summary) !== JSON.stringify(manifest.summary) ||
        inspected.integrity.quickCheck !== "ok" || inspected.integrity.foreignKeyViolationCount !== 0) {
      throw fail("Backup row fingerprints, schema, counts or integrity differ from the manifest.", "SQLITE_BACKUP_CONTENT_MISMATCH");
    }

    // Exercise a real SQLite Online Backup restore into an isolated scratch file.
    restoreDirectory = await mkdtemp(resolve(dirname(filename), ".sqlite-restore-proof-"));
    const restorePath = resolve(restoreDirectory, "restored.sqlite");
    await backupImpl(db, restorePath, { rate: 128 });
    await chmod(restorePath, 0o600);
    const restoredDb = new Database(restorePath, { readOnly: true, timeout: 5000 });
    let restored;
    try { restored = inspectDatabase(restoredDb, key); }
    finally { restoredDb.close(); }
    if (JSON.stringify(restored.tables) !== JSON.stringify(manifest.tables) ||
        JSON.stringify(restored.summary) !== JSON.stringify(manifest.summary) ||
        restored.integrity.quickCheck !== "ok" || restored.integrity.foreignKeyViolationCount !== 0) {
      throw fail("Scratch restore failed schema, row-count, keyed fingerprint or integrity parity.", "SQLITE_BACKUP_RESTORE_PARITY_FAILED");
    }
    return {
      ok: true, backupPath: filename, sha256: actualHash,
      tableCount: inspected.summary.tableCount, totalRows: inspected.summary.totalRows,
      integrity: inspected.integrity,
      restoreProof: { ok: true, method: "sqlite-online-backup-api", scratchDatabaseRemoved: true }
    };
  } finally {
    db.close();
    if (restoreDirectory) await rm(restoreDirectory, { recursive: true, force: true });
  }
}

async function main() {
  const [command, sourceOrBackup, destination] = process.argv.slice(2);
  const fingerprintKey = process.env.SQLITE_BACKUP_FINGERPRINT_KEY;
  try {
    if (command === "create") {
      if (!sourceOrBackup || !destination) throw fail("Usage: node scripts/sqlite-consistent-backup.mjs create <source.db> <new-backup.db>", "SQLITE_BACKUP_USAGE");
      const result = await createSqliteConsistentBackup({
        sourcePath: sourceOrBackup, destinationPath: destination, fingerprintKey,
        onProgress: progress => process.stderr.write("Backup pages: " + (progress.totalPages - progress.remainingPages) + "/" + progress.totalPages + "\n")
      });
      process.stdout.write(JSON.stringify({ backupPath: result.backupPath, manifestPath: result.manifestPath, sha256: result.manifest.backup.sha256, tableCount: result.manifest.summary.tableCount, totalRows: result.manifest.summary.totalRows, integrity: result.manifest.integrity }, null, 2) + "\n");
      return;
    }
    if (command === "verify") {
      if (!sourceOrBackup) throw fail("Usage: node scripts/sqlite-consistent-backup.mjs verify <backup.db>", "SQLITE_BACKUP_USAGE");
      process.stdout.write(JSON.stringify(await verifySqliteConsistentBackup({ backupPath: sourceOrBackup, fingerprintKey }), null, 2) + "\n");
      return;
    }
    throw fail("Choose create or verify.", "SQLITE_BACKUP_USAGE");
  } catch (error) {
    process.stderr.write((error.code || "SQLITE_BACKUP_FAILED") + ": " + error.message + "\n");
    process.exitCode = 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) await main();
