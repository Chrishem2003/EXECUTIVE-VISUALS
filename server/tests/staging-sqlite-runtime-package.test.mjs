import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const dockerfile = readFileSync(new URL("../../Dockerfile", import.meta.url), "utf8");
const server = readFileSync(new URL("../index.mjs", import.meta.url), "utf8");

test("runtime image includes every module and contract required by staging SQLite inspection", () => {
  assert.match(dockerfile, /COPY --from=build \/app\/scripts\/inspect-sqlite-migration-source\.mjs \.\/scripts\/inspect-sqlite-migration-source\.mjs/);
  assert.match(dockerfile, /COPY --from=build \/app\/scripts\/build-sqlite-postgres-migration-plan\.mjs \.\/scripts\/build-sqlite-postgres-migration-plan\.mjs/);
  assert.match(dockerfile, /COPY --from=build \/app\/docs\/migrations\/sqlite-postgres-table-dispositions\.v1\.json \.\/docs\/migrations\/sqlite-postgres-table-dispositions\.v1\.json/);
});

test("staging migration-plan endpoint uses the owner-gated read-only inspector and review-only planner", () => {
  assert.match(server, /evaluateStagingSqliteInspectionAccess/);
  assert.match(server, /inspectSqliteMigrationSource\(DB_FILE\)/);
  assert.match(server, /buildSqlitePostgresMigrationPlan\(\{inventory,contract\}\)/);
  assert.match(server, /sqlite-migration-plan/);
  assert.match(server, /review-only-no-data-migration/);
  assert.match(server, /plan\.execution\?\.writesPerformed!==false/);
  assert.match(server, /writeSupabaseSecurityEvent/);
});
