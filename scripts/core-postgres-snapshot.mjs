import { DatabaseSync } from "node:sqlite";
import { createHash } from "node:crypto";
import { mkdir, open, readFile, readdir, rm, lstat } from "node:fs/promises";
import { createReadStream } from "node:fs";
import { createInterface } from "node:readline";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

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
  Array.isArray(value.tables) && Array.isArray(value.importOrder) &&
  /^[a-f0-9]{64}$/.test(value.schemaFingerprint || "") &&
  Number.isSafeInteger(value.tableCount) && Number.isSafeInteger(value.totalRows);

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
  const rootStat = await lstat(root);
  if (!rootStat.isDirectory() || rootStat.isSymbolicLink()) throw new Error("Snapshot path must be a real directory, not a symbolic link.");
  const manifestPath = join(root, "manifest.json");
  const manifestStat = await lstat(manifestPath);
  if (!manifestStat.isFile() || manifestStat.isSymbolicLink()) throw new Error("Snapshot manifest must be a regular file.");
  const manifest = JSON.parse(await readFile(manifestPath, "utf8"));
  if (!validManifest(manifest)) throw new Error("Snapshot manifest format or version is invalid.");
  if (!Number.isSafeInteger(manifest.tableCount) || !Number.isSafeInteger(manifest.totalRows) ||
      manifest.tableCount < 1 || manifest.totalRows < 0) throw new Error("Snapshot manifest totals are invalid.");
  if (manifest.tableCount !== manifest.tables.length || manifest.totalRows !== manifest.tables.reduce((sum, table) => sum + table.rowCount, 0)) {
    throw new Error("Snapshot manifest table or row totals are inconsistent.");
  }
  const names = new Set();
  let totalRows = 0;
  for (const table of manifest.tables) {
    if (!table || typeof table.name !== "string" || !IDENTIFIER.test(table.name) || names.has(table.name)) throw new Error("Snapshot contains an invalid or duplicate table name.");
    names.add(table.name);
    if (table.file !== "table-" + table.name + ".jsonl" || basename(table.file) !== table.file) throw new Error("Snapshot table file path is invalid.");
    if (!Array.isArray(table.columns) || !table.columns.length || !Array.isArray(table.foreignKeys) ||
        !Number.isSafeInteger(table.rowCount) || table.rowCount < 0 ||
        !Number.isSafeInteger(table.bytes) || table.bytes < 0 ||
        !/^[a-f0-9]{64}$/.test(table.sha256 || "")) throw new Error("Snapshot table metadata is incomplete: " + table.name);
    const columnNames = table.columns.map(column => column.name);
    if (columnNames.some(name => typeof name !== "string" || !IDENTIFIER.test(name)) ||
        new Set(columnNames).size !== columnNames.length) throw new Error("Snapshot column metadata is invalid: " + table.name);
    const filePath = join(root, table.file);
    const fileStat = await lstat(filePath);
    if (!fileStat.isFile() || fileStat.isSymbolicLink()) throw new Error("Snapshot table must be a regular file: " + table.name);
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
  const expectedImportOrder = dependencyOrder(manifest.tables);
  if (JSON.stringify(expectedImportOrder) !== JSON.stringify(manifest.importOrder)) throw new Error("Snapshot import order does not match its foreign-key dependency graph.");
  const entries = await readdir(root);
  const expectedFiles = new Set(["manifest.json", ...manifest.tables.map(table => table.file)]);
  if (entries.some(name => !expectedFiles.has(name)) || [...expectedFiles].some(name => !entries.includes(name))) {
    throw new Error("Snapshot directory contains missing or unexpected files.");
  }
  return { valid: true, tableCount: manifest.tableCount, totalRows, schemaFingerprint: manifest.schemaFingerprint, importOrder: manifest.importOrder };
}

const decodeValue = value => {
  if (value && typeof value === "object" && value.$evType === "sqlite-blob" && typeof value.base64 === "string") return Buffer.from(value.base64, "base64");
  if (value && typeof value === "object" && value.$evType === "sqlite-bigint" && typeof value.value === "string") return BigInt(value.value);
  return value;
};
function sqliteAffinity(declaredType) {
  const type = String(declaredType || "").toUpperCase();
  if (type.includes("INT")) return "INTEGER";
  if (type.includes("CHAR") || type.includes("CLOB") || type.includes("TEXT")) return "TEXT";
  if (type.includes("BLOB") || !type) return "BLOB";
  if (type.includes("REAL") || type.includes("FLOA") || type.includes("DOUB")) return "REAL";
  return "NUMERIC";
}
function postgresTypeCompatible(sourceType, target) {
  const affinity = sqliteAffinity(sourceType);
  const dataType = String(target.data_type || "").toLowerCase();
  const udt = String(target.udt_name || "").toLowerCase();
  if (affinity === "TEXT") return ["text", "character varying", "character", "uuid", "json", "jsonb"].includes(dataType) || ["text", "varchar", "bpchar", "uuid", "json", "jsonb"].includes(udt);
  if (affinity === "INTEGER") return ["smallint", "integer", "bigint", "numeric", "decimal", "boolean"].includes(dataType) || ["int2", "int4", "int8", "numeric", "bool"].includes(udt);
  if (affinity === "REAL") return ["real", "double precision", "numeric", "decimal"].includes(dataType) || ["float4", "float8", "numeric"].includes(udt);
  if (affinity === "BLOB") return dataType === "bytea" || udt === "bytea";
  return ["numeric", "decimal", "smallint", "integer", "bigint", "real", "double precision", "boolean"].includes(dataType);
}
const pgQuote = value => {
  if (typeof value !== "string" || !IDENTIFIER.test(value)) throw new TypeError("Unsafe PostgreSQL identifier.");
  return '"' + value.replaceAll('"', '""') + '"';
};

export async function importCorePostgresSnapshot({
  directory, pool, approval = false, targetLabel = "", allowedHost = "", connectionHost = "",
  schemaName = "executive_visuals_core"
} = {}) {
  if (approval !== true) throw new Error("Explicit import approval is required.");
  if (targetLabel !== "isolated-staging") throw new Error("Snapshot imports are restricted to the isolated-staging target label.");
  if (!allowedHost || allowedHost !== connectionHost) throw new Error("The PostgreSQL target host does not match the explicit host allowlist.");
  const schema = pgQuote(schemaName);
  if (!pool || typeof pool.connect !== "function") throw new TypeError("A PostgreSQL pool is required.");
  const verified = await verifyCorePostgresSnapshot(directory);
  const manifest = JSON.parse(await readFile(join(resolve(directory), "manifest.json"), "utf8"));
  const client = await pool.connect();
  let transactionOpen = false;
  try {
    // Begin before the emptiness check and hold write-blocking locks until commit.
    // This closes the race where two approved importers could both observe empty
    // tables and then interleave inserts. Disabling row security locally makes
    // hidden rows fail closed instead of being mistaken for an empty table.
    await client.query("BEGIN");
    transactionOpen = true;
    await client.query("SET LOCAL row_security = off");
    const targetColumns = await client.query(
      "SELECT table_name, column_name, data_type, udt_name, is_nullable, column_default, is_identity FROM information_schema.columns WHERE table_schema = $1 ORDER BY table_name, ordinal_position",
      [schemaName]
    );
    const byTable = new Map();
    for (const column of targetColumns.rows) {
      if (!byTable.has(column.table_name)) byTable.set(column.table_name, []);
      byTable.get(column.table_name).push(column);
    }
    const tableMetadata = new Map(manifest.tables.map(table => [table.name, table]));
    // Lock in a stable order to serialize competing importers and avoid deadlocks.
    for (const tableName of [...manifest.importOrder].sort()) {
      if (!byTable.has(tableName)) throw new Error("Target schema is missing table: " + tableName);
      await client.query("LOCK TABLE " + schema + "." + pgQuote(tableName) + " IN ACCESS EXCLUSIVE MODE");
    }
    // Re-read the schema after acquiring locks so the compatibility check cannot
    // use metadata observed before a concurrent DDL transaction completed.
    const lockedTargetColumns = await client.query(
      "SELECT table_name, column_name, data_type, udt_name, is_nullable, column_default, is_identity FROM information_schema.columns WHERE table_schema = $1 ORDER BY table_name, ordinal_position",
      [schemaName]
    );
    byTable.clear();
    for (const column of lockedTargetColumns.rows) {
      if (!byTable.has(column.table_name)) byTable.set(column.table_name, []);
      byTable.get(column.table_name).push(column);
    }
    for (const tableName of manifest.importOrder) {
      const source = tableMetadata.get(tableName);
      const target = byTable.get(tableName);
      if (!target) throw new Error("Target schema is missing table: " + tableName);
      const targetByName = new Map(target.map(column => [column.column_name, column]));
      const selfReferences = source.foreignKeys.filter(key => key.table === tableName);
      if (selfReferences.length) {
        const primaryKeys = source.columns.filter(column => column.primaryKeyOrder > 0);
        if (!primaryKeys.length) throw new Error("Self-referencing table has no primary key for safe two-pass import: " + tableName);
        for (const reference of selfReferences) {
          const sourceColumn = source.columns.find(column => column.name === reference.from);
          const targetColumn = targetByName.get(reference.from);
          if (!sourceColumn || sourceColumn.notNull || targetColumn?.is_nullable !== "YES") {
            throw new Error("Self-referencing foreign key must be nullable in both schemas for safe two-pass import: " + tableName + "." + reference.from);
          }
        }
      }
      for (const column of source.columns) {
        const targetColumn = targetByName.get(column.name);
        if (!targetColumn) throw new Error("Target schema is missing column " + tableName + "." + column.name);
        if (!postgresTypeCompatible(column.type, targetColumn)) {
          throw new Error("Target column type is incompatible with the SQLite source: " + tableName + "." + column.name);
        }
        if (column.notNull && targetColumn.is_nullable !== "NO") {
          throw new Error("Target schema weakens a source NOT NULL constraint: " + tableName + "." + column.name);
        }
      }
      for (const column of target) {
        if (!source.columns.some(item => item.name === column.column_name) &&
            column.is_nullable !== "YES" && column.column_default === null && column.is_identity !== "YES") {
          throw new Error("Target schema has an unmapped required column: " + tableName + "." + column.column_name);
        }
      }
      const count = await client.query("SELECT count(*)::bigint AS count FROM " + schema + "." + pgQuote(tableName));
      if (BigInt(count.rows[0].count) !== 0n) throw new Error("Import refused: target table is not empty: " + tableName);
    }

    await client.query("SET CONSTRAINTS ALL DEFERRED");
    for (const tableName of manifest.importOrder) {
      const table = tableMetadata.get(tableName);
      const columns = table.columns.map(column => column.name);
      const columnSql = columns.map(pgQuote).join(", ");
      const placeholders = columns.map((_, index) => "$" + (index + 1)).join(", ");
      const insertSql = "INSERT INTO " + schema + "." + pgQuote(tableName) + " (" + columnSql + ") VALUES (" + placeholders + ")";
      const filePath = join(resolve(directory), table.file);
      const input = createReadStream(filePath);
      const lines = createInterface({ input, crlfDelay: Infinity });
      let inserted = 0;
      let byteCount = 0;
      const fileHash = createHash("sha256");
      for await (const line of lines) {
        const serializedLine = line + "\n";
        fileHash.update(serializedLine);
        byteCount += Buffer.byteLength(serializedLine);
        const row = JSON.parse(line);
        const expectedKeys = [...columns].sort();
        const actualKeys = Object.keys(row).sort();
        if (JSON.stringify(expectedKeys) !== JSON.stringify(actualKeys)) throw new Error("Snapshot row shape changed during import: " + tableName);
        const values = columns.map(column => decodeValue(row[column]));
        for (const reference of table.foreignKeys.filter(key => key.table === tableName)) {
          const selfIndex = columns.indexOf(reference.from);
          if (selfIndex >= 0 && values[selfIndex] !== null) values[selfIndex] = null;
        }
        for (const column of table.columns) {
          const targetColumn = byTable.get(tableName).find(item => item.column_name === column.name);
          if (targetColumn?.is_nullable === "NO" && values[columns.indexOf(column.name)] === null) {
            throw new Error("Source contains NULL for a required target column: " + tableName + "." + column.name);
          }
        }
        await client.query(insertSql, values);
        inserted++;
      }
      if (inserted !== table.rowCount) throw new Error("Imported row count mismatch: " + tableName);
      if (byteCount !== table.bytes || fileHash.digest("hex") !== table.sha256) {
        throw new Error("Snapshot table integrity changed during import: " + tableName);
      }
    }

    // Restore self-referencing foreign keys after all rows exist. This is needed
    // for asset derivatives whose parent may sort after the child by primary key.
    for (const tableName of manifest.importOrder) {
      const table = tableMetadata.get(tableName);
      const selfReferences = table.foreignKeys.filter(key => key.table === tableName);
      if (!selfReferences.length) continue;
      const primaryKeys = table.columns.filter(column => column.primaryKeyOrder > 0)
        .sort((a, b) => a.primaryKeyOrder - b.primaryKeyOrder);
      const setSql = selfReferences.map((reference, index) => pgQuote(reference.from) + " = $" + (index + 1)).join(", ");
      const whereSql = primaryKeys.map((column, index) => pgQuote(column.name) + " = $" + (selfReferences.length + index + 1)).join(" AND ");
      const updateSql = "UPDATE " + schema + "." + pgQuote(tableName) + " SET " + setSql + " WHERE " + whereSql;
      const filePath = join(resolve(directory), table.file);
      const input = createReadStream(filePath);
      const lines = createInterface({ input, crlfDelay: Infinity });
      for await (const line of lines) {
        const row = JSON.parse(line);
        const values = selfReferences.map(reference => decodeValue(row[reference.from]));
        if (values.every(value => value === null)) continue;
        const keys = primaryKeys.map(column => decodeValue(row[column.name]));
        await client.query(updateSql, [...values, ...keys]);
      }
    }

    for (const [tableName, columns] of byTable) {
      if (!tableMetadata.has(tableName)) continue;
      for (const column of columns.filter(item => item.is_identity === "YES")) {
        const sequence = await client.query("SELECT pg_get_serial_sequence($1, $2) AS sequence", [schemaName + "." + tableName, column.column_name]);
        if (sequence.rows[0]?.sequence) {
          const setSequence = "SELECT setval($1::regclass, GREATEST(COALESCE(MAX(" + pgQuote(column.column_name) + "), 1), 1), MAX(" + pgQuote(column.column_name) + ") IS NOT NULL) FROM " + schema + "." + pgQuote(tableName);
          await client.query(setSequence, [sequence.rows[0].sequence]);
        }
      }
    }

    await client.query("SET CONSTRAINTS ALL IMMEDIATE");
    const importedCounts = {};
    for (const tableName of manifest.importOrder) {
      const result = await client.query("SELECT count(*)::bigint AS count FROM " + schema + "." + pgQuote(tableName));
      const count = Number(result.rows[0].count);
      const expected = tableMetadata.get(tableName).rowCount;
      if (count !== expected) throw new Error("Post-import verification failed for " + tableName);
      importedCounts[tableName] = count;
    }
    await client.query("COMMIT");
    transactionOpen = false;
    return { imported: true, targetLabel, schemaName, tableCount: verified.tableCount, totalRows: verified.totalRows, importedCounts };
  } catch (error) {
    if (transactionOpen) {
      try { await client.query("ROLLBACK"); } catch (rollbackError) { error.rollbackError = rollbackError; }
    }
    throw error;
  } finally {
    client.release();
  }
}

async function runCli() {
  const args = process.argv.slice(2);
  const command = args[0];
  const flag = name => args.includes(name);
  const value = name => {
    const index = args.indexOf(name);
    return index >= 0 ? args[index + 1] : null;
  };
  if (command === "export") {
    const result = await exportCorePostgresSnapshot({ sourcePath: value("--source"), outputDirectory: value("--out") });
    process.stdout.write(JSON.stringify({ directory: result.directory, tableCount: result.manifest.tableCount, totalRows: result.manifest.totalRows, schemaFingerprint: result.manifest.schemaFingerprint }, null, 2) + "\\n");
    return;
  }
  if (command === "verify") {
    const result = await verifyCorePostgresSnapshot(value("--snapshot"));
    process.stdout.write(JSON.stringify(result, null, 2) + "\\n");
    return;
  }
  if (command === "import") {
    const directory = value("--snapshot");
    if (!flag("--execute")) {
      const plan = await buildCorePostgresImportPlan(directory);
      process.stdout.write(JSON.stringify(plan, null, 2) + "\\n");
      return;
    }
    if (process.env.CORE_POSTGRES_IMPORT_APPROVED !== "true" || process.env.CORE_POSTGRES_IMPORT_TARGET !== "isolated-staging") {
      throw new Error("Import execution requires CORE_POSTGRES_IMPORT_APPROVED=true and CORE_POSTGRES_IMPORT_TARGET=isolated-staging.");
    }
    const connectionString = process.env.NEON_DATABASE_DIRECT_URL || "";
    const url = new URL(connectionString);
    if (!["postgres:", "postgresql:"].includes(url.protocol) || !url.hostname || url.hostname.includes("-pooler.") ||
        url.searchParams.get("sslmode") === "disable" || !String(process.env.CORE_POSTGRES_IMPORT_ALLOWED_HOST || "").trim()) {
      throw new Error("A TLS-enabled direct Neon URL and exact host allowlist are required.");
    }
    const allowedHost = process.env.CORE_POSTGRES_IMPORT_ALLOWED_HOST.trim();
    if (url.hostname !== allowedHost || !url.hostname.endsWith(".neon.tech")) throw new Error("Direct Neon host does not match the approved isolated staging host.");
    const { Pool } = await import("pg");
    const pool = new Pool({ connectionString, max: 1, ssl: { rejectUnauthorized: true }, application_name: "executive-visuals-staging-data-import" });
    try {
      const result = await importCorePostgresSnapshot({
        directory, pool, approval: true, targetLabel: "isolated-staging",
        allowedHost, connectionHost: url.hostname, schemaName: "executive_visuals_core"
      });
      process.stdout.write(JSON.stringify(result, null, 2) + "\\n");
    } finally {
      await pool.end();
    }
    return;
  }
  throw new Error("Usage: node scripts/core-postgres-snapshot.mjs export --source <sqlite-file> --out <new-directory> | verify --snapshot <directory> | import --snapshot <directory> [--execute]");
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  runCli().catch(error => {
    process.stderr.write("Core PostgreSQL snapshot operation failed: " + String(error?.message || error) + "\\n");
    process.exitCode = 1;
  });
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
