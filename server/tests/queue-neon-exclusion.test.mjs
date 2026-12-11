import test from "node:test";
import assert from "node:assert/strict";
import { claimNextJob, recoverExpiredJobs } from "../queue.mjs";

const timestamp = "2026-12-11T12:00:00.000Z";
const excluded = ["workflow.execute"];

function createDb({ candidate = null, expired = [], updateChanges = 0, claimed = null } = {}) {
  const calls = [];
  return {
    calls,
    prepare(sql) {
      return {
        all(...params) {
          calls.push({ kind: "all", sql, params });
          return expired;
        },
        get(...params) {
          calls.push({ kind: "get", sql, params });
          if (sql.startsWith("SELECT id FROM jobs")) return candidate;
          if (sql.startsWith("SELECT * FROM jobs")) return claimed;
          return null;
        },
        run(...params) {
          calls.push({ kind: "run", sql, params });
          return { changes: updateChanges };
        }
      };
    }
  };
}

test("claim rechecks excluded job types in the lease UPDATE after candidate selection", () => {
  const db = createDb({ candidate: { id: "workflow-job" }, updateChanges: 0 });
  const result = claimNextJob(db, "worker-1", 90_000, timestamp, { excludeJobTypes: excluded });

  assert.equal(result, null, "a row that no longer satisfies the guarded claim must not be returned");
  const candidateRead = db.calls.find(call => call.kind === "get" && call.sql.startsWith("SELECT id FROM jobs"));
  const claimWrite = db.calls.find(call => call.kind === "run" && call.sql.startsWith("UPDATE jobs SET status='running'"));
  assert.ok(candidateRead.sql.includes("job_type NOT IN (?)"));
  assert.deepEqual(candidateRead.params, [timestamp, "workflow.execute"]);
  assert.ok(claimWrite.sql.includes("job_type NOT IN (?)"), "the write must repeat the exclusion predicate");
  assert.deepEqual(claimWrite.params.slice(-3), ["workflow-job", timestamp, "workflow.execute"]);
});

test("expired-lease recovery rechecks excluded job types in the guarded UPDATE", () => {
  const db = createDb({
    expired: [{
      id: "workflow-expired",
      owner_id: "owner-1",
      job_type: "media.probe",
      attempt_count: 1,
      max_attempts: 3
    }],
    updateChanges: 0
  });

  assert.equal(recoverExpiredJobs(db, timestamp, { excludeJobTypes: excluded }), 0);
  const expiredRead = db.calls.find(call => call.kind === "all");
  const recoveryWrite = db.calls.find(call => call.kind === "run" && call.sql.startsWith("UPDATE jobs SET status=?"));
  assert.ok(expiredRead.sql.includes("job_type NOT IN (?)"));
  assert.deepEqual(expiredRead.params, [timestamp, "workflow.execute"]);
  assert.ok(recoveryWrite.sql.includes("job_type NOT IN (?)"), "recovery must repeat the exclusion predicate");
  assert.deepEqual(recoveryWrite.params.slice(-3), ["workflow-expired", timestamp, "workflow.execute"]);
});

test("invalid exclusions fail before any queue query is prepared", () => {
  const db = createDb();
  assert.throws(
    () => claimNextJob(db, "worker-1", 90_000, timestamp, { excludeJobTypes: ["", 42] }),
    /excludeJobTypes/
  );
  assert.throws(
    () => recoverExpiredJobs(db, timestamp, { excludeJobTypes: [null] }),
    /excludeJobTypes/
  );
  assert.equal(db.calls.length, 0);
});
