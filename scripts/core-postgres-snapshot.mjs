import { DatabaseSync } from "node:sqlite";
import { createHash } from "node:crypto";
import { mkdir, open, readFile, readdir, rm, stat } from "node:fs/promises";
import { createReadStream } from "node:fs";
import { createInterface } from "node:readline";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";

const FORMAT = "executive-visuals-sqlite-snapshot";
const VERSION = 1;
const IDENTIFIER = /^[A-Za-z_][A-Za-z0-9_]*$/;
const quoteIdentifier = value => {
  if (typeof value !== "string" || !IDENTIFIER.test(value)) throw new TypeError("Unsafe SQLite identifier.");
  return '"' + value.replaceAll('"', '""') + '"';
};
const digest = value => createHash("sha256").update(value).digest("hex");
const encodeValue = value => {
  if (value instanceof Uint8Array) return { $evType: "sqlite-blob", base64: Buffer.from(value).toString("base64") };
  if (typeof value === "bigint") return { $evType: "sqlite-bigint", value: value.toString() };
  return value;
};
const validManifest = value =>
  value && typeof value === "object" && value.format === FORMAT && value.version === VERSION &&
  Array.isArray(value.tables) && Array.isArray(value.importOrder) && typeof value.schemaFingerprint === "string";

function dependencyOrder(tables) {
  const names = new Set(tables.map(table => table.name));
  const outgoing = new Map([...names].map(name => [name, new Set()]));
  const indegree = new Map([...names].map(name => [name, 0]));
  for (const table of tables) {
    for (const foreignKey of table.foreignKeys) {
      const parent = foreignKey.table;
      if (!names.has(parent)) throw new Error("Snapshot references a table that is not included: " + parent);
      if (parent === table.name || outgoing.get(parent).has(table.name)) continue;
      outgoing.get(parent).add(table.name);
      indegree.set(table.name, indegree.get(table.name) + 1);
    }
  }
  const ready = [...names].filter(name => indegree.get(name) === 0).sort();
  const ordered = [];
  while (ready.length) {
    const name = ready.shift();
    ordered.push(name);
    for (const child of [...outgoing.get(name)].sort()) {
      indegree.set(child, indegree.get(child) - 1);
      if (indegree.get(child) === 0) {
        ready.push(child);
        ready.sort();
      }
    }
  }
  if (ordered.length !== names.size) throw new Error("Foreign-key dependency cycle detected; snapshot import order cannot be proven safe.");
  return ordered;
}

async function writePrivateFile(path, content) {
  const handle = await open(path, "wx", 0o600);
  try { await handle.writeFile(content); } finally { await handle.close(); }
}

export async function exportCorePostgresSnapshot({ sourcePath, outputDirectory, Database = DatabaseSync } = {}) {
  if (typeof sourcePath !== "string" || !sourcePath.trim() || sourcePath === ":memory:") {
    throw new TypeError("sourcePath must be an existing SQLite database file.");
  }
  if (typeof outputDirectory !== "string" || !outputDirectory.trim()) throw new TypeError("outputDirectory is required.");
  const source = resolve(sourcePath);
  const output = resolve(outputDirectory);
  if (source === output || output.startsWith(source + "/")) throw new Error("Snapshot output must not be inside the SQLite database file path.");
  const db = new Database(source, { readOnly: true, enableForeignKeyConstraints: true });
  let createdOutput = false;
  try {
    const objects = db.prepare(
      "SELECT type, name, tbl_name, sql FROM sqlite_master WHERE type IN ('table','index','trigger') AND name NOT LIKE 'sqlite_%' ORDER BY type, name"
    ).all();
    const tableRows = objects.filter(item => item.type === "table");
    if (!tableRows.length) throw new Error("The SQLite source contains no application tables.");
    const tables = [];
    for (const table of tableRows) {
      quoteIdentifier(table.name);
      const columns = db.prepare("PRAGMA table_info(" + quoteIdentifier(table.name) + ")").all().map(column => ({
        name: column.name, type: column.type || "", notNull: Boolean(column.notnull),
        defaultValue: column.dflt_value, primaryKeyOrder: Number(column.pk)
      }));
      if (!columns.length) throw new Error("Table has no readable columns: " + table.name);
      const foreignKeys = db.prepare("PRAGMA foreign_key_list(" + quoteIdentifier(table.name) + ")").all().map(key => ({
        table: key.table, from: key.from, to: key.to, onUpdate: key.on_update, onDelete: key.on_delete, match: key.match
      }));
      tables.push({ name: table.name, createSql: table.sql, columns, foreignKeys, rowCount: 0, file: "table-" + table.name + ".jsonl", bytes: 0, sha256: "" });
    }
    const importOrder = dependencyOrder(tables);
    const schemaFingerprint = digest(JSON.stringify(objects.map(item => ({ type: item.type, name: item.name, table: item.tbl_name, sql: item.sql }))));
    await mkdir(dirname(output), { recursive: true });
    await mkdir(output, { recursive: false, mode: 0o700 });
    createdOutput = true;

    for (const table of tables) {
      const filePath = join(output, table.file);
      const handle = await open(filePath, "wx", 0o600);
      const hash = createHash("sha256");
      try {
        const primaryKeys = table.columns.filter(column => column.primaryKeyOrder > 0)
          .sort((a, b) => a.primaryKeyOrder - b.primaryKeyOrder).map(column => quoteIdentifier(column.name));
        const orderBy = primaryKeys.length ? primaryKeys.join(", ") : "rowid";
        const statement = db.prepare("SELECT * FROM " + quoteIdentifier(table.name) + " ORDER BY " + orderBy);
        for (const row of statement.iterate()) {
          const encoded = Object.fromEntries(table.columns.map(column => [column.name, encodeValue(row[column.name])]));
          const line = JSON.stringify(encoded) + "\n";
          await handle.write(line);
          hash.update(line);
          table.rowCount++;
          table.bytes += Buffer.byteLength(line);
        }
      } finally {
        await handle.close();
      }
      table.sha256 = hash.digest("hex");
    }

    const manifest = {
      format: FORMAT, version: VERSION, createdAt: new Date().toISOString(),
      sourceEngine: "sqlite", sourceFileName: basename(source),
      sourceSchemaFingerprint: schemaFingerprint, schemaFingerprint,
      importOrder, tableCount: tables.length, totalRows: tables.reduce((sum, table) => sum + table.rowCount, 0),
      tables
    };
    await writePrivateFile(join(output, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n");
    return { directory: output, manifest };
  } catch (error) {
    if (createdOutput) await rm(output, { recursive: true, force: true }).catch(() => {});
    throw error;
  } finally {
    db.close();
  }
}

export async function verifyCorePostgresSnapshot(directory) {
  if (typeof directory !== "string" || !directory.trim()) throw new TypeError("Snapshot directory is required.");
  const root = resolve(directory);
  const manifest = JSON.parse(await readFile(join(root, "manifest.json"), "utf8"));
  if (!validManifest(manifest)) throw new Error("Snapshot manifest format or version is invalid.");
  if (manifest.tableCount !== manifest.tables.length || manifest.totalRows !== manifest.tables.reduce((sum, table) => sum + table.rowCount, 0)) {
    throw new Error("Snapshot manifest table or row totals are inconsistent.");
  }
  const names = new Set();
  let totalRows = 0;
  for (const table of manifest.tables) {
    if (!table || typeof table.name !== "string" || !IDENTIFIER.test(table.name) || names.has(table.name)) throw new Error("Snapshot contains an invalid or duplicate table name.");
    names.add(table.name);
    if (table.file !== "table-" + table.name + ".jsonl" || basename(table.file) !== table.file) throw new Error("Snapshot table file path is invalid.");
    if (!Array.isArray(table.columns) || !table.columns.length || !Array.isArray(table.foreignKeys)) throw new Error("Snapshot table metadata is incomplete: " + table.name);
    const filePath = join(root, table.file);
    const fileStat = await stat(filePath);
    if (fileStat.size !== table.bytes) throw new Error("Snapshot byte count mismatch: " + table.name);
    const hash = createHash("sha256");
    let rowCount = 0;
    const input = createReadStream(filePath);
    const lines = createInterface({ input, crlfDelay: Infinity });
    for await (const line of lines) {
      if (!line) throw new Error("Snapshot contains an empty data row: " + table.name);
      const row = JSON.parse(line);
      const expected = table.columns.map(column => column.name).sort();
      const actual = Object.keys(row).sort();
      if (JSON.stringify(expected) !== JSON.stringify(actual)) throw new Error("Snapshot row columns do not match manifest: " + table.name);
      hash.update(line + "\n");
      rowCount++;
    }
    if (rowCount !== table.rowCount) throw new Error("Snapshot row count mismatch: " + table.name);
    if (hash.digest("hex") !== table.sha256) throw new Error("Snapshot SHA-256 mismatch: " + table.name);
    totalRows += rowCount;
  }
  if (manifest.importOrder.length !== manifest.tables.length || new Set(manifest.importOrder).size !== manifest.tables.length ||
      manifest.importOrder.some(name => !names.has(name))) throw new Error("Snapshot import order is incomplete or invalid.");
  const entries = await readdir(root);
  const expectedFiles = new Set(["manifest.json", ...manifest.tables.map(table => table.file)]);
  if (entries.some(name => !expectedFiles.has(name)) || [...expectedFiles].some(name => !entries.includes(name))) {
    throw new Error("Snapshot directory contains missing or unexpected files.");
  }
  return { valid: true, tableCount: manifest.tableCount, totalRows, schemaFingerprint: manifest.schemaFingerprint, importOrder: manifest.importOrder };
}

export async function buildCorePostgresImportPlan(directory) {
  const verified = await verifyCorePostgresSnapshot(directory);
  const manifest = JSON.parse(await readFile(join(resolve(directory), "manifest.json"), "utf8"));
  return {
    mode: "dry-run-only",
    verified: true,
    schemaFingerprint: verified.schemaFingerprint,
    tableCount: verified.tableCount,
    totalRows: verified.totalRows,
    importOrder: manifest.importOrder,
    tables: manifest.importOrder.map(name => {
      const table = manifest.tables.find(item => item.name === name);
      return { name, rows: table.rowCount, columns: table.columns.length, sha256: table.sha256 };
    }),
    writesPerformed: false,
    hostedDatabaseContacted: false
  };
}
