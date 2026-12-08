import test from "node:test";
import assert from "node:assert/strict";
import { filterWorkflowRunHistory, getLatestWorkflowRunId, normalizeWorkflowRunHistory, summarizeWorkflowRunHistory } from "../../src/core/workflow-run-selection.mjs";

test("selects the newest valid workflow run from a newest-first API response", () => {
  assert.equal(getLatestWorkflowRunId([
    { id: "newest-run", status: "processing" },
    { id: "older-run", status: "completed" }
  ]), "newest-run");
});

test("skips malformed run entries without selecting an older valid run first", () => {
  assert.equal(getLatestWorkflowRunId([
    null,
    { id: "  " },
    { id: "current-run", status: "queued" },
    { id: "previous-run", status: "completed" }
  ]), "current-run");
});

test("returns an empty identifier when the selected workflow has no runs", () => {
  assert.equal(getLatestWorkflowRunId([]), "");
  assert.equal(getLatestWorkflowRunId(undefined), "");
  assert.equal(getLatestWorkflowRunId(null), "");
});

test("normalizes run history and caps it to the server-supported 50 entries", () => {
  const history = Array.from({ length: 55 }, (_, index) => ({
    id: "run-" + index,
    status: "completed",
    created_at: "2026-11-18T00:00:00Z"
  }));
  const normalized = normalizeWorkflowRunHistory(history);
  assert.equal(normalized.length, 50);
  assert.equal(normalized[0].id, "run-0");
  assert.equal(normalized[0].created_at, "2026-11-18T00:00:00Z");
});

test("normalizes malformed history rows without inventing identifiers", () => {
  assert.deepEqual(normalizeWorkflowRunHistory([
    null,
    {},
    { id: " " },
    { id: "valid-run" },
    { id: "next-run", status: 12, created_at: 4 }
  ]), [
    { id: "valid-run", status: "unknown" },
    { id: "next-run", status: "unknown" }
  ]);
});


test("summarizes active, review, completed, failed and cancelled workflow runs", () => {
  const summary = summarizeWorkflowRunHistory([
    { id: "queued", status: "queued" },
    { id: "running", status: "running" },
    { id: "approval", status: "awaiting_approval" },
    { id: "blocked", status: "blocked" },
    { id: "completed", status: "completed" },
    { id: "succeeded", status: "succeeded" },
    { id: "failed", status: "failed" },
    { id: "cancelled", status: "cancelled" },
    { id: "unknown", status: "future_state" }
  ]);
  assert.deepEqual(summary, {
    all: 9, active: 2, review: 2, completed: 2, failed: 1, cancelled: 1, other: 1
  });
});

test("filters preserve newest-first ordering and never mutate source history", () => {
  const runs = [
    { id: "failed-newest", status: "failed" },
    { id: "completed", status: "completed" },
    { id: "queued", status: "queued" },
    { id: "approval", status: "awaiting_approval" },
    { id: "failed-older", status: "error" }
  ];
  const original = structuredClone(runs);
  assert.deepEqual(filterWorkflowRunHistory(runs, "failed").map(run => run.id), ["failed-newest", "failed-older"]);
  assert.deepEqual(filterWorkflowRunHistory(runs, "review").map(run => run.id), ["approval"]);
  assert.deepEqual(filterWorkflowRunHistory(runs, "active").map(run => run.id), ["queued"]);
  assert.deepEqual(filterWorkflowRunHistory(runs, "completed").map(run => run.id), ["completed"]);
  assert.deepEqual(filterWorkflowRunHistory(runs, "other").map(run => run.id), []);
  assert.deepEqual(filterWorkflowRunHistory(runs, "all").map(run => run.id), runs.map(run => run.id));
  assert.deepEqual(runs, original);
});

test("unknown filters fail open to the complete normalized history", () => {
  assert.deepEqual(
    filterWorkflowRunHistory([{ id: "one", status: "queued" }], "not-a-filter"),
    [{ id: "one", status: "queued" }]
  );
});

test("history summaries and filters honor the same 50-run normalization boundary", () => {
  const runs = Array.from({ length: 55 }, (_, index) => ({
    id: "run-" + index,
    status: index % 2 === 0 ? "completed" : "failed"
  }));
  const summary = summarizeWorkflowRunHistory(runs);
  assert.equal(summary.all, 50);
  assert.equal(summary.completed, 25);
  assert.equal(summary.failed, 25);
  assert.equal(filterWorkflowRunHistory(runs, "completed").length, 25);
});

test("groups unknown future run states into the explicit Other filter", () => {
  const runs = [
    { id: "future", status: "future_worker_state" },
    { id: "known", status: "running" }
  ];
  assert.deepEqual(filterWorkflowRunHistory(runs, "other").map(run => run.id), ["future"]);
});
