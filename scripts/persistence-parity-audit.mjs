import { readdir, readFile } from "node:fs/promises";
import { join, relative, extname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const SKIP = new Set([".git", "node_modules", "dist", "coverage", "build", ".next", "data", "media"]);
const SOURCE_EXTENSIONS = new Set([".mjs", ".cjs", ".js", ".ts", ".tsx", ".sql"]);
const MIGRATION_PATH = /(?:^|\/)(?:migrations|database\/neon\/migrations|supabase\/migrations)(?:\/|$)/i;
const cleanIdentifier = value => value.replaceAll('"', "").split(".").at(-1).toLowerCase();

async function walk(root, directory = root, files = []) {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (!SKIP.has(entry.name)) await walk(root, join(directory, entry.name), files);
    } else if (entry.isFile() && SOURCE_EXTENSIONS.has(extname(entry.name).toLowerCase())) {
      files.push(relative(root, join(directory, entry.name)).replaceAll("\\", "/"));
    }
  }
  return files;
}

function matchesWithLines(content, expression, file) {
  const found = [];
  const lines = content.split(/\r?\n/);
  for (let index = 0; index < lines.length; index++) {
    expression.lastIndex = 0;
    if (expression.test(lines[index])) found.push({ file, line: index + 1, text: lines[index].trim().slice(0, 240) });
  }
  return found;
}

export async function buildPersistenceParityInventory(root = process.cwd()) {
  const files = (await walk(root)).sort();
  const contents = new Map();
  for (const file of files) contents.set(file, await readFile(join(root, file), "utf8"));

  const sqliteSchemaPath = "server/db.mjs";
  const sqliteSchema = contents.get(sqliteSchemaPath) || "";
  const sqliteTables = [...sqliteSchema.matchAll(/CREATE\s+TABLE\s+IF\s+NOT\s+EXISTS\s+([\w"]+)/gi)]
    .map(match => cleanIdentifier(match[1])).sort();

  const migrationTables = new Map();
  for (const [file, content] of contents) {
    if (!MIGRATION_PATH.test(file)) continue;
    const expression = /CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?((?:"?[a-z_][\w$]*"?)\.)?("?[\w$]+"?)/gi;
    for (const match of content.matchAll(expression)) {
      const table = cleanIdentifier(match[2]);
      const schema = (match[1] || "").replaceAll(".", "").replaceAll('"', "").toLowerCase() || null;
      if (!migrationTables.has(table)) migrationTables.set(table, []);
      migrationTables.get(table).push({ file, schema });
    }
  }

  const sqliteReferences = [];
  const filesystemPersistenceReferences = [];
  const candidateSqlAccessReferences = [];
  const dbModuleImporters = [];
  for (const [file, content] of contents) {
    if (file.startsWith("server/tests/") || file.startsWith("scripts/tests/") || file === "scripts/persistence-parity-audit.mjs") continue;
    sqliteReferences.push(...matchesWithLines(content, /node:sqlite|DatabaseSync|better-sqlite3|sqlite3\.Database|openDatabase\s*\(/i, file));
    filesystemPersistenceReferences.push(...matchesWithLines(content, /\b(?:DATA_DIR|DB_FILE|MEDIA_ROOT)\b|storage:\s*["']local-disk["']/i, file));
    candidateSqlAccessReferences.push(...matchesWithLines(content, /\b(?:SELECT|INSERT\s+INTO|UPDATE|DELETE\s+FROM)\b/i, file).filter(item => /\b(?:projects|assets|workflows|jobs|workflow_runs|timelines|users|sessions|reviews|consents|audit_events|campaign_delivery_packs|creative_project_artifacts|creative_graph_snapshots|video_generation_approvals|model_usage_events|evidence_records|evidence_record_events|transformation_plans|control_remediation_actions|control_remediation_evidence|control_remediation_history)\b/i.test(item.text)));
    if (file !== sqliteSchemaPath && /from\s+["'][^"']*\/db\.mjs["']|from\s+["']\.\/db\.mjs["']/.test(content)) dbModuleImporters.push(file);
  }

  const tableParityCandidates = sqliteTables.map(table => ({
    sqliteTable: table,
    postgresMigrationDefinitions: migrationTables.get(table) || [],
    status: migrationTables.has(table) ? "same_name_definition_found_schema_review_required" : "no_same_name_migration_definition_found"
  }));

  return {
    generatedAt: new Date().toISOString(),
    mode: "read-only-static-source-inventory",
    safety: {
      readsOnly: true,
      connectsToHostedServices: false,
      appliesMigrations: false,
      readsRuntimeSecrets: false,
      comparesLiveDatabaseSchemas: false,
      sameNameIsNotSchemaParity: true
    },
    scope: { scannedFileCount: files.length, sourceExtensions: [...SOURCE_EXTENSIONS], excludedDirectories: [...SKIP] },
    sqlite: {
      schemaFile: sqliteSchemaPath,
      schemaTableCount: sqliteTables.length,
      tables: tableParityCandidates,
      directRuntimeReferences: sqliteReferences.sort((a,b) => a.file.localeCompare(b.file) || a.line-b.line),
      dbModuleImporters: dbModuleImporters.sort(),
      candidateSqlAccessReferences: candidateSqlAccessReferences.sort((a,b) => a.file.localeCompare(b.file) || a.line-b.line)
    },
    postgres: {
      migrationTableDefinitionCount: [...migrationTables.keys()].length,
      sameNameCandidates: tableParityCandidates.filter(item => item.postgresMigrationDefinitions.length).length,
      migrationDefinitions: [...migrationTables.entries()].sort(([a],[b])=>a.localeCompare(b)).map(([table,definitions])=>({table,definitions}))
    },
    localFilesystemPersistenceReferences: filesystemPersistenceReferences.sort((a,b)=>a.file.localeCompare(b.file)||a.line-b.line),
    limitations: [
      "This is a source inventory, not proof of schema or behavioral parity.",
      "Same-named PostgreSQL tables may differ in columns, constraints, indexes, triggers, policies, ownership semantics or transaction behavior.",
      "Dynamic SQL, generated SQL, runtime-selected adapters and external services may not be fully discoverable by static scanning.",
      "Live staging schema comparison, RLS/FORCE RLS inspection, tenant-negative tests, restart/redeploy persistence, object-storage round-trip and backup/restore acceptance remain separate gates."
    ]
  };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const inventory = await buildPersistenceParityInventory();
  if (process.argv.includes("--json")) process.stdout.write(JSON.stringify(inventory, null, 2) + "\n");
  else {
    const missing = inventory.sqlite.tables.filter(item => item.status === "no_same_name_migration_definition_found");
    console.log("Read-only SQLite/PostgreSQL source inventory");
    console.log(`Scanned files: ${inventory.scope.scannedFileCount}`);
    console.log(`SQLite tables: ${inventory.sqlite.schemaTableCount}`);
    console.log(`Same-name PostgreSQL migration candidates: ${inventory.postgres.sameNameCandidates}`);
    console.log(`SQLite tables without a same-name migration definition: ${missing.length}`);
    for (const item of inventory.sqlite.tables) console.log(`- ${item.sqliteTable}: ${item.status}`);
    console.log(`Direct SQLite runtime references: ${inventory.sqlite.directRuntimeReferences.length}`);
    console.log(`db.mjs importers: ${inventory.sqlite.dbModuleImporters.length}`);
    console.log(`Candidate SQL access references mentioning SQLite table names: ${inventory.sqlite.candidateSqlAccessReferences.length}`);
    console.log(`Local filesystem persistence references: ${inventory.localFilesystemPersistenceReferences.length}`);
    console.log("WARNING: same-name matches are candidates only; schema and behavioral parity are not asserted.");
  }
}
