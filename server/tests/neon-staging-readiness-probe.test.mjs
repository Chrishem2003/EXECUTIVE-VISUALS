import test from "node:test";
import assert from "node:assert/strict";
import { createNeonStagingReadinessProbe } from "../neon-staging-readiness-probe.mjs";

test("disabled probe does not construct a Neon runtime", async () => {
  let created = false;
  const probe = await createNeonStagingReadinessProbe({
    env: {},
    createRuntime: async () => { created = true; }
  });
  assert.equal(probe.enabled, false);
  assert.equal(probe.ready, false);
  assert.equal(created, false);
  await probe.close();
});

test("probe requires the explicit Neon runtime gate", async () => {
  await assert.rejects(
    () => createNeonStagingReadinessProbe({
      env: { NEON_STAGING_RUNTIME_PROBE_ENABLED: "true" },
      createRuntime: async () => ({})
    }),
    /NEON_STAGING_RUNTIME_ENABLED/
  );
});

test("probe verifies queue, finance, enqueue, Batch 178 and private storage without enabling approvals", async () => {
  const calls = [];
  let closed = 0;
  const probe = await createNeonStagingReadinessProbe({
    env: {
      NEON_STAGING_RUNTIME_PROBE_ENABLED: "true",
      NEON_STAGING_RUNTIME_ENABLED: "true"
    },
    createRuntime: async options => {
      calls.push(options);
      return {
        async checkReadiness() {
          return {
            backend: "neon-postgres",
            branch: "staging",
            projectId: "project-1",
            branchId: "branch-1",
            endpointId: "endpoint-1",
            databaseName: "executive_visuals",
            queue: { ready: true },
            financials: { ready: true },
            videoEnqueue: { ready: true },
            batch178Persistence: { ready: true },
            storage: { ready: true }
          };
        },
        async close() { closed += 1; }
      };
    }
  });
  const result = await probe.checkReadiness();
  assert.equal(probe.enabled, true);
  assert.equal(result.ready, true);
  assert.deepEqual(result.checks, {
    queue: true,
    financials: true,
    videoEnqueue: true,
    batch178Persistence: true,
    privateStorage: true
  });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].includeStorage, true);
  assert.equal(calls[0].enableVideoApprovals, false);
  assert.equal(calls[0].enableBatch178Persistence, true);
  await probe.close();
  await probe.close();
  assert.equal(closed, 1);
});

test("probe remains blocked if any durable persistence component is not ready", async () => {
  const probe = await createNeonStagingReadinessProbe({
    env: {
      NEON_STAGING_RUNTIME_PROBE_ENABLED: "true",
      NEON_STAGING_RUNTIME_ENABLED: "true"
    },
    createRuntime: async () => ({
      async checkReadiness() {
        return {
          backend: "neon-postgres",
          branch: "staging",
          queue: { ready: true },
          financials: { ready: true },
          videoEnqueue: { ready: true },
          batch178Persistence: { ready: false },
          storage: { ready: true }
        };
      },
      async close() {}
    })
  });
  const result = await probe.checkReadiness();
  assert.equal(result.ready, false);
  assert.equal(result.checks.batch178Persistence, false);
  await probe.close();
});

test("probe does not create a duplicate runtime when application dispatch owns Neon", async () => {
  let created = false;
  const probe = await createNeonStagingReadinessProbe({
    env: {
      NEON_STAGING_RUNTIME_PROBE_ENABLED: "true",
      NEON_STAGING_RUNTIME_ENABLED: "true",
      NEON_STAGING_APPLICATION_DISPATCH_ENABLED: "true"
    },
    createRuntime: async () => { created = true; }
  });
  assert.equal(probe.enabled, false);
  assert.equal(probe.reason, "APPLICATION_DISPATCH_OWNS_NEON_RUNTIME");
  assert.equal(created, false);
});

test("probe reports missing runtime credentials without taking the staging API down", async () => {
  const probe = await createNeonStagingReadinessProbe({
    env: {
      NEON_STAGING_RUNTIME_PROBE_ENABLED: "true",
      NEON_STAGING_RUNTIME_ENABLED: "true"
    },
    createRuntime: async () => {
      throw Object.assign(new Error("secret connection detail must not be exposed"), {
        code: "NEON_DATABASE_URL_INVALID"
      });
    }
  });
  const result = await probe.checkReadiness();
  assert.equal(result.enabled, true);
  assert.equal(result.ready, false);
  assert.equal(result.errorCode, "NEON_DATABASE_URL_INVALID");
  assert.equal(JSON.stringify(result).includes("secret connection detail"), false);
  await probe.close();
});
