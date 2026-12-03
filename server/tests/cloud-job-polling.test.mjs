import test from "node:test";
import assert from "node:assert/strict";
import { cloudJobStatusPath, shouldPollCloudJobs } from "../../src/platform/cloud-job-polling.ts";

test("routes Neon jobs to the owner-scoped Neon status endpoint", () => {
  assert.equal(
    cloudJobStatusPath("neon-postgres", "423e4567-e89b-42d3-a456-426614174000"),
    "/api/neon-staging/video-generation-jobs/423e4567-e89b-42d3-a456-426614174000"
  );
});

test("keeps existing cloud jobs on their original status endpoint", () => {
  assert.equal(
    cloudJobStatusPath("cloud", "job/with spaces"),
    "/api/cloud/jobs/job%2Fwith%20spaces"
  );
});

test("defaults historical records without a backend to the existing cloud endpoint", () => {
  assert.equal(cloudJobStatusPath(undefined, "legacy-job"), "/api/cloud/jobs/legacy-job");
});

test("continues polling terminal Neon jobs until durable shot receipts are available", () => {
  const approval = {
    submitted: true, backend: "neon-postgres", jobIds: ["job-1"],
    jobStatuses: [{ jobId: "job-1", status: "succeeded" }], shotReceipts: []
  };
  assert.equal(shouldPollCloudJobs(approval, true), true);
  assert.equal(shouldPollCloudJobs({ ...approval, shotReceipts: [{ shotIndex: 0, status: "processing" }] }, true), true);
  assert.equal(shouldPollCloudJobs({ ...approval, shotReceipts: [{ shotIndex: 0, status: "succeeded" }] }, true), false);
  assert.equal(shouldPollCloudJobs(approval, false), false);
});

test("does not add receipt polling to existing cloud jobs", () => {
  const approval = {
    submitted: true, backend: "cloud", jobIds: ["job-1"],
    jobStatuses: [{ jobId: "job-1", status: "succeeded" }], shotReceipts: []
  };
  assert.equal(shouldPollCloudJobs(approval, true), false);
});
