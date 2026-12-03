import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const migration = await readFile(new URL("../../database/neon/migrations/0026_harden_security_definer_search_paths.sql", import.meta.url), "utf8");
const integration = await readFile(new URL("../../scripts/neon-security-definer-search-path-postgres-integration.sql", import.meta.url), "utf8");

test("migration appends pg_temp last only to SECURITY DEFINER routines using the affected trusted path", () => {
  assert.match(migration, /p\.prosecdef/);
  assert.match(migration, /search_path=pg_catalog, executive_visuals/);
  assert.match(migration, /search_path=""/);
  assert.match(migration, /pg_catalog, pg_temp/);
  assert.match(migration, /ALTER FUNCTION %s SET search_path TO %s/i);
  assert.match(migration, /SECURITY_DEFINER_SEARCH_PATH_MIGRATION_MATCHED_NO_FUNCTIONS/);
  assert.equal((migration.match(/DO \\$migration\\$/g) || []).length, 1);
  assert.equal((migration.match(/DO \\$verification\\$/g) || []).length, 1);
  assert.match(migration, /\\$verification\\$;\\s*\\n\\s*COMMIT;/);
});

test("migration fails atomically if any SECURITY DEFINER routine remains without a safe explicit path", () => {
  assert.match(migration, /SECURITY_DEFINER_SEARCH_PATH_REMAINS_UNSAFE/);
  assert.match(migration, /right\(cfg, 7\) = 'pg_temp'/);
  assert.doesNotMatch(migration, /cfg = 'search_path='/);
});

test("PostgreSQL integration verifies every privileged routine, PUBLIC execute, and owner identity", () => {
  assert.match(integration, /p\.prosecdef/);
  assert.match(integration, /has_function_privilege\('public', p\.oid, 'EXECUTE'\)/);
  assert.match(integration, /pg_get_userbyid\(p\.proowner\) <> 'executive_visuals_owner'/);
  assert.match(integration, /SECURITY_DEFINER_UNSAFE_SEARCH_PATH_COUNT/);
  assert.match(integration, /SECURITY_DEFINER_PUBLIC_EXECUTE_COUNT/);
});
