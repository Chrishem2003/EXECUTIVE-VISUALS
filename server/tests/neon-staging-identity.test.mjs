import test from "node:test";
import assert from "node:assert/strict";
import { APPROVED_NEON_STAGING_IDENTITY, resolveNeonStagingIdentity } from "../neon-staging-identity.mjs";

const base = {
  NEON_STAGING_BRANCH_NAME: "staging",
  NEON_STAGING_PROJECT_ID: "hidden-boat-85273783",
  NEON_STAGING_BRANCH_ID: "br-rapid-cherry-bemy096c",
  NEON_STAGING_ENDPOINT_ID: "ep-floral-bird-bew4kq75",
  NEON_STAGING_DATABASE_NAME: "executive_visuals",
  NEON_DATABASE_URL: "postgresql://executive_visuals_api_login:secret@ep-floral-bird-bew4kq75-pooler.c-9.us-east-2.aws.neon.tech/executive_visuals?sslmode=require"
};

test("accepts the actual isolated Neon staging branch and endpoint identity", () => {
  assert.deepEqual(resolveNeonStagingIdentity({ env: base, requireEndpointBinding: true }), {
    branchName: "staging",
    projectId: "hidden-boat-85273783",
    branchId: "br-rapid-cherry-bemy096c",
    endpointId: "ep-floral-bird-bew4kq75",
    databaseName: "executive_visuals"
  });
});

test("rejects a pooled connection URL pointing at another endpoint", () => {
  assert.throws(() => resolveNeonStagingIdentity({
    env: { ...base, NEON_DATABASE_URL: base.NEON_DATABASE_URL.replace("ep-floral-bird-bew4kq75", "ep-production-00000000") },
    requireEndpointBinding: true
  }), /does not match NEON_STAGING_ENDPOINT_ID/);
});

test("rejects a connection URL for another database", () => {
  assert.throws(() => resolveNeonStagingIdentity({
    env: { ...base, NEON_DATABASE_URL: base.NEON_DATABASE_URL.replace("/executive_visuals?", "/neondb?") },
    requireEndpointBinding: true
  }), /does not match NEON_STAGING_DATABASE_NAME/);
});

test("rejects direct rather than pooled application traffic", () => {
  assert.throws(() => resolveNeonStagingIdentity({
    env: { ...base, NEON_DATABASE_URL: base.NEON_DATABASE_URL.replace("-pooler", "") },
    requireEndpointBinding: true
  }), /must use the pooled endpoint/);
});

test("rejects unapproved branch labels", () => {
  assert.throws(() => resolveNeonStagingIdentity({
    env: { ...base, NEON_STAGING_BRANCH_NAME: "production" }
  }), /approved staging branch name/);
});

test("rejects the privileged database owner role for application runtime traffic", () => {
  assert.throws(() => resolveNeonStagingIdentity({
    env: {
      ...base,
      NEON_DATABASE_URL: base.NEON_DATABASE_URL.replace(
        "executive_visuals_api_login",
        "executive_visuals_owner"
      )
    },
    requireEndpointBinding: true
  }), /dedicated executive_visuals_api_login role/);
});

test("accepts the separate worker login only when the worker runtime explicitly expects it", () => {
  const workerEnv = {
    ...base,
    NEON_DATABASE_URL: base.NEON_DATABASE_URL
      .replace("executive_visuals_api_login", "executive_visuals_worker_login")
  };
  assert.deepEqual(resolveNeonStagingIdentity({
    env: workerEnv, requireEndpointBinding: true, expectedRole: "executive_visuals_worker_login"
  }), {
    branchName: "staging",
    projectId: "hidden-boat-85273783",
    branchId: "br-rapid-cherry-bemy096c",
    endpointId: "ep-floral-bird-bew4kq75",
    databaseName: "executive_visuals"
  });
  assert.throws(() => resolveNeonStagingIdentity({
    env: workerEnv, requireEndpointBinding: true
  }), /dedicated executive_visuals_api_login role/);
});

test("rejects the separate production-capable Neon project even when its branch is named staging", () => {
  assert.throws(() => resolveNeonStagingIdentity({
    env: { ...base, NEON_STAGING_PROJECT_ID: "dawn-credit-96457353", NEON_STAGING_BRANCH_ID: "br-cool-meadow-befe3yf4" },
    requireEndpointBinding: true
  }), /approved isolated project, branch, endpoint and database/);
});

test("rejects a staging-looking branch alias that belongs to another Neon project", () => {
  assert.throws(() => resolveNeonStagingIdentity({
    env: { ...base, NEON_STAGING_BRANCH_NAME: "executive-visuals-staging" }
  }), /only the approved staging branch name/);
});

test("rejects a branch ID mismatch even when the project and endpoint are correct", () => {
  assert.throws(() => resolveNeonStagingIdentity({
    env: { ...base, NEON_STAGING_BRANCH_ID: "br-mute-thunder-befc5kjf" },
    requireEndpointBinding: true
  }), /approved isolated project, branch, endpoint and database/);
});

test("commits only the verified isolated staging tuple as the approved runtime identity",()=>{
  assert.deepEqual(APPROVED_NEON_STAGING_IDENTITY,{
    branchName:"staging",
    projectId:"hidden-boat-85273783",
    branchId:"br-rapid-cherry-bemy096c",
    endpointId:"ep-floral-bird-bew4kq75",
    databaseName:"executive_visuals"
  });
  assert.notEqual(APPROVED_NEON_STAGING_IDENTITY.projectId,"dawn-credit-96457353");
});
