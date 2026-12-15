import test from "node:test";
import assert from "node:assert/strict";
import { runNeonStagingHostedAcceptance } from "../../scripts/verify-neon-staging-hosted-acceptance.mjs";
import { approvedNeonStagingIdentity } from "./fixtures/neon-staging-identity.mjs";

const env = {
  ...approvedNeonStagingIdentity,
  NEON_STAGING_HOSTED_ACCEPTANCE_ENABLED: "true"
};

class FakePool {
  static instances = [];
  constructor(options) {
    this.options = options;
    this.calls = [];
    this.ended = false;
    FakePool.instances.push(this);
  }
  async query(sql) {
    this.calls.push(sql);
    if (sql.includes("current_database()")) {
      return { rows: [{
        database_name: "executive_visuals",
        role_name: "executive_visuals_api_login",
        server_version_num: 180000,
        in_recovery: false,
        is_superuser: false,
        can_create_database: false,
        can_create_role: false,
        can_replicate: false,
        bypasses_rls: false
      }] };
    }
    if (sql.includes("to_regnamespace")) {
      assert.match(sql, /executive_visuals\.schema_migrations/);
      assert.doesNotMatch(sql, /executive_visuals_meta/);
      assert.match(sql, /pg_policies/);
      assert.match(sql, /has_table_privilege/);
      assert.match(sql, /api_owned_tables/);
      assert.match(sql, /api_unprotected_tables/);
      return { rows: [{
        application_schema_exists: true,
        migration_ledger_exists: true,
        application_tables: 24,
        rls_tables: 21,
        forced_rls_tables: 18,
        api_role_exists: true,
        api_owned_tables: 0,
        api_privileged_tables: 7,
        api_unprotected_tables: 0,
        rls_policies: 34
      }] };
    }
    if (sql.includes("schema_migrations")) return { rows: [{ applied_migrations: 30 }] };
    throw new Error("Unexpected SQL in hosted acceptance test.");
  }
  async end() { this.ended = true; }
}

test("hosted acceptance verifies exact isolated Neon identity and read-only PostgreSQL posture", async () => {
  FakePool.instances = [];
  const result = await runNeonStagingHostedAcceptance({ env, PoolClass: FakePool });
  const pool = FakePool.instances[0];
  assert.equal(result.provider, "neon-postgres");
  assert.equal(result.projectId, approvedNeonStagingIdentity.NEON_STAGING_PROJECT_ID);
  assert.equal(result.postgresMajor, 18);
  assert.equal(result.migrationLedgerPresent, true);
  assert.equal(result.apiPrivilegedTables, 7);
  assert.equal(result.apiUnprotectedTables, 0);
  assert.equal(result.rowLevelSecurityPolicies, 34);
  assert.equal(result.readOnly, true);
  assert.equal(pool.options.max, 1);
  assert.equal(pool.options.ssl.rejectUnauthorized, true);
  assert.equal(pool.ended, true);
});

test("disabled hosted acceptance fails before opening a database connection", async () => {
  FakePool.instances = [];
  await assert.rejects(
    runNeonStagingHostedAcceptance({ env: { ...env, NEON_STAGING_HOSTED_ACCEPTANCE_ENABLED: "false" }, PoolClass: FakePool }),
    /explicitly enable/
  );
  assert.equal(FakePool.instances.length, 0);
});

test("wrong project identity is rejected before opening a database connection", async () => {
  FakePool.instances = [];
  await assert.rejects(
    runNeonStagingHostedAcceptance({ env: { ...env, NEON_STAGING_PROJECT_ID: "dawn-credit-96457353" }, PoolClass: FakePool }),
    /approved isolated project/
  );
  assert.equal(FakePool.instances.length, 0);
});

test("non-production-safe database role is rejected and the pool is closed", async () => {
  class PrivilegedPool extends FakePool {
    async query(sql) {
      if (sql.includes("current_database()")) return { rows: [{
        database_name: "executive_visuals",
        role_name: "executive_visuals_api_login",
        server_version_num: 180000,
        in_recovery: false,
        is_superuser: true,
        can_create_database: false,
        can_create_role: false,
        can_replicate: false,
        bypasses_rls: false
      }] };
      return super.query(sql);
    }
  }
  const poolCount = PrivilegedPool.instances.length;
  await assert.rejects(
    runNeonStagingHostedAcceptance({ env, PoolClass: PrivilegedPool }),
    /excessive PostgreSQL privileges/
  );
  assert.equal(PrivilegedPool.instances.length, poolCount + 1);
  assert.equal(PrivilegedPool.instances.at(-1).ended, true);
});

test("missing migration ledger fails closed and closes the pool", async () => {
  class MissingLedgerPool extends FakePool {
    async query(sql) {
      if (sql.includes("to_regnamespace")) return { rows: [{
        application_schema_exists: true,
        migration_ledger_exists: false,
        application_tables: 24,
        rls_tables: 21,
        forced_rls_tables: 18
      }] };
      return super.query(sql);
    }
  }
  await assert.rejects(
    runNeonStagingHostedAcceptance({ env, PoolClass: MissingLedgerPool }),
    /migration ledger is missing/
  );
  assert.equal(MissingLedgerPool.instances.at(-1).ended, true);
});



test("hosted acceptance rejects API-granted tables without RLS", async () => {
  class UnprotectedApiTablePool extends FakePool {
    async query(sql) {
      if (sql.includes("to_regnamespace")) return { rows: [{
        application_schema_exists: true, migration_ledger_exists: true,
        application_tables: 24, rls_tables: 21, forced_rls_tables: 18,
        rls_policies: 34, api_role_exists: true,
        api_owned_tables: 0, api_privileged_tables: 7, api_unprotected_tables: 4
      }] };
      return super.query(sql);
    }
  }
  await assert.rejects(runNeonStagingHostedAcceptance({ env, PoolClass: UnprotectedApiTablePool }), /without row-level security/);
  assert.equal(UnprotectedApiTablePool.instances.at(-1).ended, true);
});

test("hosted acceptance rejects API-owned application tables", async () => {
  class ApiOwnedPool extends FakePool {
    async query(sql) {
      if (sql.includes("to_regnamespace")) return { rows: [{
        application_schema_exists: true, migration_ledger_exists: true,
        application_tables: 24, rls_tables: 21, forced_rls_tables: 18,
        rls_policies: 34, api_role_exists: true,
        api_owned_tables: 1, api_privileged_tables: 7, api_unprotected_tables: 0
      }] };
      return super.query(sql);
    }
  }
  await assert.rejects(runNeonStagingHostedAcceptance({ env, PoolClass: ApiOwnedPool }), /must not own application tables/);
  assert.equal(ApiOwnedPool.instances.at(-1).ended, true);
});

test("hosted acceptance fails closed when required privilege metrics are absent", async () => {
  class MissingMetricsPool extends FakePool {
    async query(sql) {
      if (sql.includes("to_regnamespace")) return { rows: [{
        application_schema_exists: true, migration_ledger_exists: true,
        application_tables: 24, rls_tables: 21, forced_rls_tables: 18,
        rls_policies: 34, api_role_exists: true, api_owned_tables: 0
      }] };
      return super.query(sql);
    }
  }
  await assert.rejects(runNeonStagingHostedAcceptance({ env, PoolClass: MissingMetricsPool }), /privilege metrics could not be verified/);
  assert.equal(MissingMetricsPool.instances.at(-1).ended, true);
});

test("hosted acceptance rejects a schema with no RLS policies", async () => {
  class NoRlsPoliciesPool extends FakePool {
    async query(sql) {
      if (sql.includes("to_regnamespace")) return { rows: [{
        application_schema_exists: true, migration_ledger_exists: true,
        application_tables: 24, rls_tables: 21, forced_rls_tables: 18,
        rls_policies: 0, api_role_exists: true, api_owned_tables: 0,
        api_privileged_tables: 7, api_unprotected_tables: 0
      }] };
      return super.query(sql);
    }
  }
  await assert.rejects(runNeonStagingHostedAcceptance({ env, PoolClass: NoRlsPoliciesPool }), /row-level-security protected/);
  assert.equal(NoRlsPoliciesPool.instances.at(-1).ended, true);
});
