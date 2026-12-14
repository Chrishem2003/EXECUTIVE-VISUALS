import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { basename, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { DatabaseSync } from "node:sqlite";

export const EXPECTED_APPLICATION_TABLES = [
  "users", "sessions", "projects", "project_workspace_documents", "project_members",
  "assets", "workflows", "jobs", "workflow_runs", "workflow_node_runs", "job_events",
  "video_generation_approvals", "model_usage_events", "evidence_records",
  "evidence_record_events", "creative_project_artifacts", "creative_graph_snapshots",
  "audit_events", "timelines", "reviews", "consents", "video_pipeline_checkpoints",
  "transformation_plans", "control_remediation_actions", "control_remediation_evidence",
  "control_remediation_history", "user_access_controls"
];

function quoteIdentifier(value) {
  return '"' + String(value).replaceAll('"', '""') + '"';
}

async function sha256File(filename) {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(filename)) hash.update(chunk);
  return hash.digest("hex");
}

/**
 * Read-only preflight for a SQLite database before an isolated PostgreSQL
 * migration. It never exports row values or changes the source database.
 */
export async function inspectSqliteMigrationSource(filename) {
  if (typeof filename !== "string" || !filename.trim() || filename === ":memory:" || filename.startsWith("file:")) {
    throw new Error("Provide a filesystem path to an existing SQLite database file.");
  }

  const absolutePath = resolve(filename);
  const fileStat = await stat(absolutePath);
  if (!fileStat.isFile()) throw new Error("SQLite migration source must be a regular file.");

  const sourceSha256 = await sha256File(absolutePath);
  const db = new DatabaseSync(absolutePath, { readOnly: true });
  let transactionOpen = false;
  try {
    db.exec("PRAGMA query_only = ON;");
    db.exec("PRAGMA foreign_keys = ON;");
    // Pin all metadata and row counts to one SQLite read snapshot.
    db.exec("BEGIN;");
    transactionOpen = true;

    const journalMode = db.prepare("PRAGMA journal_mode").get().journal_mode;
    const sqliteVersion = db.prepare("SELECT sqlite_version() AS version").get().version;
    const userVersion = db.prepare("PRAGMA user_version").get().user_version;
    const integrityRows = db.prepare("PRAGMA quick_check").all();
    const integrityOk = integrityRows.length === 1 && integrityRows[0].quick_check === "ok";
    const foreignKeyViolations = db.prepare("PRAGMA foreign_key_check").all();

    const objects = db.prepare(
      "SELECT type, name, tbl_name, sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' ORDER BY type, name"
    ).all();
    const tables = objects.filter((item) => item.type === "table").map((item) => {
      const table = item.name;
      const quoted = quoteIdentifier(table);
      const columns = db.prepare(`PRAGMA table_info(${quoted})`).all().map((column) => ({
        name: column.name,
        type: column.type,
        notNull: column.notnull === 1,
        primaryKeyPosition: column.pk,
        defaultValue: column.dflt_value
      }));
      const indexes = db.prepare(`PRAGMA index_list(${quoted})`).all().map((index) => ({
        name: index.name,
        unique: index.unique === 1,
        origin: index.origin,
        partial: index.partial === 1,
        columns: db.prepare(`PRAGMA index_info(${quoteIdentifier(index.name)})`).all().map((entry) => entry.name)
      }));
      const foreignKeys = db.prepare(`PRAGMA foreign_key_list(${quoted})`).all().map((key) => ({
        id: key.id,
        sequence: key.seq,
        referencedTable: key.table,
        from: key.from,
        to: key.to,
        onUpdate: key.on_update,
        onDelete: key.on_delete
      }));
      const count = db.prepare(`SELECT COUNT(*) AS count FROM ${quoted}`).get().count;
      return { name: table, rowCount: Number(count), columns, indexes, foreignKeys, definitionSql: objects.find((object) => object.type === "table" && object.name === table)?.sql ?? null };
    });

    const triggers = objects.filter((item) => item.type === "trigger").map((item) => ({
      name: item.name,
      table: item.tbl_name,
      definitionSql: item.sql
    }));
    const views = objects.filter((item) => item.type === "view").map((item) => ({
      name: item.name,
      definitionSql: item.sql
    }));

    const report = {
      reportVersion: 1,
      inspectedAt: new Date().toISOString(),
      source: {
        fileName: basename(absolutePath),
        sizeBytes: fileStat.size,
        sha256: sourceSha256,
        fingerprintScope: "main-database-file-only"
      },
      sqlite: { version: sqliteVersion, userVersion, journalMode },
      inspectionSnapshot: "single-read-transaction",
      integrity: {
        quickCheck: integrityOk ? "ok" : "failed",
        quickCheckMessages: integrityRows.map((row) => row.quick_check),
        foreignKeyViolationCount: foreignKeyViolations.length,
        foreignKeyViolations: foreignKeyViolations.slice(0, 100).map((row) => ({
          table: row.table,
          referencedTable: row.parent,
          foreignKeyId: row.fkid
        })),
        foreignKeyViolationsTruncated: foreignKeyViolations.length > 100
      },
      summary: {
        tableCount: tables.length,
        applicationTableCount: tables.filter((table) => EXPECTED_APPLICATION_TABLES.includes(table.name)).length,
        expectedApplicationTableCount: EXPECTED_APPLICATION_TABLES.length,
        missingApplicationTables: EXPECTED_APPLICATION_TABLES.filter((name) => !tables.some((table) => table.name === name)),
        unexpectedApplicationTables: tables.filter((table) => !EXPECTED_APPLICATION_TABLES.includes(table.name)).map((table) => table.name),
        viewCount: views.length,
        triggerCount: triggers.length,
        totalRows: tables.reduce((sum, table) => sum + table.rowCount, 0)
      },
      tables,
      views,
      triggers,
      sourceValuesExported: false,
      sourceMutated: false
    };
    db.exec("COMMIT;");
    transactionOpen = false;
    return report;
  } finally {
    if (transactionOpen) {
      try { db.exec("ROLLBACK;"); } catch {}
    }
    db.close();
  }
}

async function main() {
  const filename = process.argv[2] || process.env.SQLITE_MIGRATION_SOURCE;
  if (!filename) {
    process.stderr.write("Usage: node scripts/inspect-sqlite-migration-source.mjs <path-to-sqlite-file>\n");
    process.exitCode = 2;
    return;
  }
  try {
    const report = await inspectSqliteMigrationSource(filename);
    process.stdout.write(JSON.stringify(report, null, 2) + "\n");
    if (report.integrity.quickCheck !== "ok" || report.integrity.foreignKeyViolationCount > 0) {
      process.exitCode = 1;
    }
  } catch (error) {
    process.stderr.write(`SQLite source inspection failed: ${error.message}\n`);
    process.exitCode = 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  await main();
}
