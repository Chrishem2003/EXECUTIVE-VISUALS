import test from "node:test";
import assert from "node:assert/strict";
import { verifyNeonStagingSecurityDefinerPaths } from "./verify-neon-staging-security-definer-paths.mjs";

function fakePool(overrides = {}) {
  const state = { released: false };
  const row = {
    routine_count: 50,
    runtime_login_count: 2,
    runtime_elevated_role_count: 0,
    runtime_owner_membership_count: 0,
    runtime_elevated_attribute_membership_count: 0,
    runtime_admin_option_membership_count: 0,
    unsafe_search_path_count: 0,
    public_execute_count: 0,
    unexpected_owner_count: 0,
    expected_schema_owner: true,
    owner_schema_usage: true,
    owner_schema_create: true,
    runtime_schema_usage_count: 2,
    runtime_schema_create_count: 0,
    public_schema_create: false,
    migration_26_count: 1,
    latest_migration: 26,
    ...overrides
  };
  return {
    state,
    async connect() {
      return {
        async query(sql) {
          assert.match(String(sql), /prosecdef/);
          assert.match(String(sql), /pg_temp/);
          assert.match(String(sql), /search_path=pg_catalog, executive_visuals, pg_temp/);
          assert.match(String(sql), /search_path=pg_catalog, pg_temp/);
          assert.match(String(sql), /WHERE cfg IN/);
          assert.doesNotMatch(String(sql), /right\\s*\\(\\s*cfg\\s*,\\s*7\\s*\\)/i);
          assert.match(String(sql), /has_function_privilege/);
          assert.match(String(sql), /has_schema_privilege/);
          assert.match(String(sql), /n\.nspowner/);
          assert.match(String(sql), /pg_auth_members/);
          assert.match(String(sql), /rolbypassrls/);
          assert.match(String(sql), /WITH RECURSIVE/);
          assert.match(String(sql), /inherit_option/);
          assert.match(String(sql), /set_option/);
          assert.match(String(sql), /memberships\.can_admin OR memberships\.can_inherit OR memberships\.can_set/);
          assert.match(String(sql), /WHERE memberships\.can_set/);
          assert.match(String(sql), /WHERE memberships\.can_admin/);
          assert.match(String(sql), /runtime_owner_membership_count/);
          assert.match(String(sql), /runtime_elevated_attribute_membership_count/);
          assert.match(String(sql), /runtime_admin_option_membership_count/);
          assert.match(String(sql), /grants\.admin_option/);
          return { rows: [row] };
        },
        release() { state.released = true; }
      };
    }
  };
}

test("accepts staging only when every SECURITY DEFINER invariant passes", async () => {
  const pool = fakePool();
  const result = await verifyNeonStagingSecurityDefinerPaths({ pool });
  assert.equal(result.verified, true);
  assert.equal(result.routineCount, 50);
  assert.ok(Object.values(result.checks).every(Boolean));
  assert.equal(pool.state.released, true);
});

test("fails closed on any privileged function with an unsafe search_path", async () => {
  const pool = fakePool({ unsafe_search_path_count: 1 });
  await assert.rejects(() => verifyNeonStagingSecurityDefinerPaths({ pool }), /safeSearchPaths/);
});

test("fails closed if PUBLIC can execute any SECURITY DEFINER function", async () => {
  await assert.rejects(() => verifyNeonStagingSecurityDefinerPaths({
    pool: fakePool({ public_execute_count: 1 })
  }), /noPublicExecute/);
});

test("requires the expected owner and migration 0026 as the final ledger entry", async () => {
  await assert.rejects(() => verifyNeonStagingSecurityDefinerPaths({
    pool: fakePool({ unexpected_owner_count: 1 })
  }), /expectedOwner/);
  await assert.rejects(() => verifyNeonStagingSecurityDefinerPaths({
    pool: fakePool({ migration_26_count: 0, latest_migration: 25 })
  }), /migration26Applied, latestMigration/);
});


test("fails closed when runtime roles can create objects in the trusted SECURITY DEFINER schema", async () => {
  await assert.rejects(() => verifyNeonStagingSecurityDefinerPaths({
    pool: fakePool({ runtime_schema_create_count: 1 })
  }), /runtimeSchemaCreateDenied/);
});

test("requires the trusted SECURITY DEFINER schema to be owned by the dedicated owner role", async () => {
  await assert.rejects(() => verifyNeonStagingSecurityDefinerPaths({
    pool: fakePool({ expected_schema_owner: false })
  }), /trustedSchemaOwner/);
});

test("requires runtime schema usage, owner schema ownership capabilities, and no PUBLIC CREATE", async () => {
  await assert.rejects(() => verifyNeonStagingSecurityDefinerPaths({
    pool: fakePool({ runtime_schema_usage_count: 1 })
  }), /runtimeSchemaUsage/);
  await assert.rejects(() => verifyNeonStagingSecurityDefinerPaths({
    pool: fakePool({ owner_schema_create: false })
  }), /ownerSchemaAccess/);
  await assert.rejects(() => verifyNeonStagingSecurityDefinerPaths({
    pool: fakePool({ public_schema_create: true })
  }), /publicSchemaCreateDenied/);
});


test("requires both API and worker roles to be real login roles", async () => {
  await assert.rejects(() => verifyNeonStagingSecurityDefinerPaths({
    pool: fakePool({ runtime_login_count: 1 })
  }), /runtimeLoginsPresent/);
});

test("rejects privileged runtime roles that can bypass RLS or administer database roles", async () => {
  await assert.rejects(() => verifyNeonStagingSecurityDefinerPaths({
    pool: fakePool({ runtime_elevated_role_count: 1 })
  }), /runtimeRolesLeastPrivilege/);
});

test("rejects effective membership in the trusted schema owner", async () => {
  await assert.rejects(() => verifyNeonStagingSecurityDefinerPaths({
    pool: fakePool({ runtime_owner_membership_count: 1 })
  }), /noRuntimeOwnerMembership/);
});

test("rejects SET ROLE access to elevated PostgreSQL role attributes", async () => {
  await assert.rejects(() => verifyNeonStagingSecurityDefinerPaths({
    pool: fakePool({ runtime_elevated_attribute_membership_count: 1 })
  }), /noSettableElevatedRoleMembership/);
});


test("rejects ADMIN OPTION reachable through any membership path to the owner or an elevated role", async () => {
  await assert.rejects(() => verifyNeonStagingSecurityDefinerPaths({
    pool: fakePool({ runtime_admin_option_membership_count: 1 })
  }), /noDelegatedPrivilegedRoleAdministration/);
});
