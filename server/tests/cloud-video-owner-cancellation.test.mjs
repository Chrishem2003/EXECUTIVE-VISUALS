import test from "node:test";
import assert from "node:assert/strict";
import { runCloudVideoWorkerCycle } from "../cloud-video-worker.mjs";

const job = {
  id: "223e4567-e89b-42d3-a456-426614174000",
  owner_id: "123e4567-e89b-42d3-a456-426614174000",
  job_type: "video.generate",
  status: "processing",
  lease_token: "923e4567-e89b-42d3-a456-426614174000"
};

test("owner cancellation observed by the leased worker finalizes an unsubmitted job as cancelled", async () => {
  const calls = [];
  const queue = {
    async claim() { return job; },
    async renew() { return true; },
    async assertLease() { return true; },
    async cancellationRequested(jobId, workerId, leaseToken) {
      assert.equal(jobId, job.id);
      assert.equal(workerId, "video-worker");
      assert.equal(leaseToken, job.lease_token);
      return true;
    }
  };
  const enqueue = {
    async finish(args) { calls.push(["finish", args]); return true; },
    async defer() { throw new Error("must not defer"); },
    async quarantine() { throw new Error("must not quarantine"); },
    async recoverExpiredVideo() { return 0; }
  };
  const events = [];
  const result = await runCloudVideoWorkerCycle({
    queue, enqueue, workerId: "video-worker",
    leaseSeconds: 15, heartbeatIntervalMs: 1000,
    onEvent: event => events.push(event),
    execute: async ({ isCancellationRequested }) => {
      assert.equal(await isCancellationRequested(), true);
      throw Object.assign(new Error("Cancelled before provider submission."), {
        code: "VIDEO_JOB_CANCELLED_BEFORE_SUBMISSION"
      });
    }
  });
  assert.equal(result.finished, true);
  assert.equal(result.status, "cancelled");
  assert.equal(calls.length, 1);
  assert.equal(calls[0][1].status, "cancelled");
  assert.equal(calls[0][1].jobId, job.id);
  assert.ok(events.some(event => event.type === "video.job.cancellation_requested"));
  assert.ok(events.some(event => event.type === "video.job.cancelled" && event.beforeSubmission));
});

test("a provider cancellation without verified billing evidence remains quarantined", async () => {
  const calls = [];
  const queue = {
    async claim() { return job; },
    async renew() { return true; },
    async assertLease() { return true; }
  };
  const enqueue = {
    async finish(args) { calls.push(["finish", args]); return true; },
    async defer() { return true; },
    async quarantine(args) { calls.push(["quarantine", args]); return true; },
    async recoverExpiredVideo() { return 0; }
  };
  const result = await runCloudVideoWorkerCycle({
    queue, enqueue, workerId: "video-worker",
    leaseSeconds: 15, heartbeatIntervalMs: 1000,
    execute: async () => {
      throw Object.assign(new Error("Provider cancellation billing is not verified."), {
        code: "VIDEO_PROVIDER_CANCELLATION_COST_UNRESOLVED"
      });
    }
  });
  assert.equal(result.status, "needs_input");
  assert.equal(calls.some(call => call[0] === "finish"), false);
  assert.equal(calls.filter(call => call[0] === "quarantine").length, 1);
});
