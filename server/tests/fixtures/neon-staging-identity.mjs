export const approvedNeonStagingIdentity = Object.freeze({
  NEON_STAGING_BRANCH_NAME: "staging",
  NEON_STAGING_PROJECT_ID: "hidden-boat-85273783",
  NEON_STAGING_BRANCH_ID: "br-rapid-cherry-bemy096c",
  NEON_STAGING_ENDPOINT_ID: "ep-floral-bird-bew4kq75",
  NEON_STAGING_DATABASE_NAME: "executive_visuals",
  NEON_DATABASE_URL: "postgresql://executive_visuals_api_login:test-api-password@ep-floral-bird-bew4kq75-pooler.c-9.us-east-2.aws.neon.tech/executive_visuals?sslmode=require"
});

export const approvedNeonWorkerDatabaseUrl =
  "postgresql://executive_visuals_worker_login:test-worker-password@ep-floral-bird-bew4kq75-pooler.c-9.us-east-2.aws.neon.tech/executive_visuals?sslmode=require";

export const approvedNeonWorkerIdentity = Object.freeze({
  ...approvedNeonStagingIdentity,
  NEON_DATABASE_URL: approvedNeonWorkerDatabaseUrl
});
