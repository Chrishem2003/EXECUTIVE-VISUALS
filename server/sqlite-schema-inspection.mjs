export const CANONICAL_STAGING_SERVICE_ID = "srv-dbtajsek1f9s73bbe97g";

export function isStagingSqliteInventoryEnabled({ serviceId, enabled } = {}) {
  return serviceId === CANONICAL_STAGING_SERVICE_ID && enabled === "true";
}

function quoteIdentifier(value) {
  return '"' + String(value).replaceAll('"', '""') + '"';
}

function readPragma(db, name) {
  return db.prepare("PRAGMA " + name).get();
}

/**
 * Return SQLite schema metadata and exact per-table row counts only.
 * No row values, SQL bodies, credentials, or filesystem paths are returned.
 * The caller is responsible for authenticating and rate-limiting access.
 */
export function inspectSqliteSchema(db, { maxTables = 100 } = {}) {
  if (!db || typeof db.prepare !== "function") {
    throw new TypeError("A SQLite database connection is required.");
  }
  if (!Number.isInteger(maxTables) || maxTables < 1 || maxTables > 500) {
    throw new RangeError("maxTables must be an integer between 1 and 500.");
  }

  const objects = db.prepare(
    "SELECT type, name, tbl_name FROM sqlite_master " +
    "WHERE name NOT LIKE 'sqlite_%' ORDER BY type, name"
  ).all();

  const tableObjects = objects.filter((item) => item.type === "table");
  if (tableObjects.length > maxTables) {
    throw Object.assign(new Error("SQLite schema exceeds the inspection table limit."), {
      code: "SQLITE_INVENTORY_TABLE_LIMIT",
      status: 413
    });
  }

  const tables = tableObjects.map((item) => {
    const tableName = String(item.name);
    const quotedTable = quoteIdentifier(tableName);
    const columns = db.prepare("PRAGMA table_info(" + quotedTable + ")").all().map((column) => ({
      name: String(column.name),
      type: String(column.type || ""),
      notNull: column.notnull === 1,
      primaryKeyPosition: Number(column.pk || 0),
      defaultValue: column.dflt_value === null ? null : String(column.dflt_value)
    }));
    const indexes = db.prepare("PRAGMA index_list(" + quotedTable + ")").all().map((index) => ({
      name: String(index.name),
      unique: index.unique === 1,
      origin: String(index.origin || ""),
      partial: index.partial === 1,
      columns: db.prepare("PRAGMA index_info(" + quoteIdentifier(index.name) + ")").all()
        .map((entry) => String(entry.name))
    }));
    const foreignKeys = db.prepare("PRAGMA foreign_key_list(" + quotedTable + ")").all().map((key) => ({
      id: Number(key.id),
      sequence: Number(key.seq),
      referencedTable: String(key.table),
      from: String(key.from),
      to: String(key.to),
      onUpdate: String(key.on_update),
      onDelete: String(key.on_delete)
    }));
    const count = db.prepare("SELECT COUNT(*) AS count FROM " + quotedTable).get().count;
    const rowCount = Number(count);
    if (!Number.isSafeInteger(rowCount) || rowCount < 0) {
      throw Object.assign(new Error("SQLite returned an unsafe row count."), {
        code: "SQLITE_INVENTORY_COUNT_INVALID",
        status: 503
      });
    }
    return { name: tableName, rowCount, columns, indexes, foreignKeys };
  });

  const views = objects.filter((item) => item.type === "view").map((item) => String(item.name));
  const triggers = objects.filter((item) => item.type === "trigger").map((item) => ({
    name: String(item.name),
    table: String(item.tbl_name)
  }));
  const quickCheckRows = db.prepare("PRAGMA quick_check(1)").all();
  const foreignKeyViolations = db.prepare("PRAGMA foreign_key_check").all();

  const sqliteVersion = db.prepare("SELECT sqlite_version() AS version").get().version;
  const schemaVersion = Number(readPragma(db, "schema_version").schema_version);
  const dataVersion = Number(readPragma(db, "data_version").data_version);
  const pageCount = Number(readPragma(db, "page_count").page_count);
  const freelistCount = Number(readPragma(db, "freelist_count").freelist_count);

  return {
    reportVersion: 1,
    inspectedAt: new Date().toISOString(),
    source: {
      engine: "sqlite",
      sqliteVersion: String(sqliteVersion),
      schemaVersion,
      dataVersion,
      pageCount,
      freelistCount
    },
    integrity: {
      quickCheck: quickCheckRows.length === 1 && quickCheckRows[0].quick_check === "ok" ? "ok" : "failed",
      quickCheckMessages: quickCheckRows.map((row) => String(row.quick_check)),
      foreignKeyViolationCount: foreignKeyViolations.length
    },
    summary: {
      tableCount: tables.length,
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
}
