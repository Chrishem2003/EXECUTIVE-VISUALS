import test from "node:test";
import assert from "node:assert/strict";
import { verifyNeonStagingRuntimePrivileges } from "./verify-neon-staging-runtime-privileges.mjs";

function fakePool(overrides = {}) {
  const state = { released: false, queries: 0 };
  const row = {
    role_count: 2,
    elevated_runtime_role_count: 0,
    runtime_membership_count: 2,
    invalid_runtime_membership_count: 0,
    runtime_schema_create_grants: 0,
    table_count: 5,
    direct_select_grants: 0,
    upload_intent_delete_grants: 0,
    default_select_grants: 0,
    unprotected_runtime_tables: 0,
    owner_rls_table_count: 3,
    owner_scope_policy_count: 3,
    security_migrations_applied: 2,
    latest_migration: 28,
    ...overrides
  };
  return {
    state,
    async connect() {
      return {
        async query(sql) {
          state.queries += 1;
          assert.match(String(sql), /has_table_privilege/);
          assert.match(String(sql), /schema_migrations/);
          return { rows: [row] };
        },
        release() { state.released = true; }
      };
    }
  };
}

test("accepts the exact expected staging runtime permission posture", async () => {
  const pool = fakePool();
  const result = await verifyNeonStagingRuntimePrivileges({ pool });
  assert.equal(result.verified, true);
  assert.ok(Object.values(result.checks).every(Boolean));
  assert.equal(pool.state.released, true);
});

test("fails closed when runtime roles retain direct SELECT on protected tables", async () => {
  const pool = fakePool({ direct_select_grants: 1 });
  await assert.rejects(() => verifyNeonStagingRuntimePrivileges({ pool }), /directSelect/);
  assert.equal(pool.state.released, true);
});

test("fails closed when cleanup worker retains DELETE on upload intents", async () => {
  const pool = fakePool({ upload_intent_delete_grants: 1 });
  await assert.rejects(() => verifyNeonStagingRuntimePrivileges({ pool }), /uploadIntentDelete/);
});

test("fails closed when future workflow tables inherit default SELECT grants", async () => {
  const pool = fakePool({ default_select_grants: 1 });
  await assert.rejects(() => verifyNeonStagingRuntimePrivileges({ pool }), /defaultSelect/);
});

test("requires both security migrations to be recorded and latest migration to equal 28", async () => {
  await assert.rejects(() => verifyNeonStagingRuntimePrivileges({ pool: fakePool({ security_migrations_applied: 1 }) }), /securityMigrations/);
  await assert.rejects(() => verifyNeonStagingRuntimePrivileges({ pool: fakePool({ latest_migration: 24 }) }), /latestMigration/);
});


test("supports later approved batches while preserving the original privilege invariants", async () => {
  const pool = fakePool({ latest_migration: 29 });
  const result = await verifyNeonStagingRuntimePrivileges({ pool, expectedLatestMigration: 29 });
  assert.equal(result.verified, true);
  assert.equal(result.checks.latestMigration, true);
});


test("fails closed when any directly accessible runtime table lacks forced RLS", async () => {
  await assert.rejects(() => verifyNeonStagingRuntimePrivileges({
    pool: fakePool({ unprotected_runtime_tables: 1 })
  }), /runtimeTablesForcedRls/);
});

test("requires all known direct-access application tables to retain owner-scoped RLS policies", async () => {
  await assert.rejects(() => verifyNeonStagingRuntimePrivileges({
    pool: fakePool({ owner_rls_table_count: 2 })
  }), /ownerScopedTables/);
  await assert.rejects(() => verifyNeonStagingRuntimePrivileges({
    pool: fakePool({ owner_scope_policy_count: 2 })
  }), /ownerScopePolicies/);
});


test("fails closed when API or worker login roles gain elevated attributes or unexpected memberships", async () => {
  await assert.rejects(() => verifyNeonStagingRuntimePrivileges({
    pool: fakePool({ elevated_runtime_role_count: 1 })
  }), /leastPrivilegeRoles/);
  await assert.rejects(() => verifyNeonStagingRuntimePrivileges({
    pool: fakePool({ runtime_membership_count: 3, invalid_runtime_membership_count: 1 })
  }), /expectedRoleMemberships/);
  await assert.rejects(() => verifyNeonStagingRuntimePrivileges({
    pool: fakePool({ runtime_schema_create_grants: 1 })
  }), /noRuntimeSchemaCreate/);
});
