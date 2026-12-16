import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const source = await readFile(new URL("../index.mjs", import.meta.url), "utf8");

test("durable Supabase-Neon workflow routing precedes legacy SQLite collection fallback", () => {
  const durableRoute = source.indexOf('const durableWorkflowRoute=path==="/api/workflows"');
  const durableHandler = source.indexOf("if(supabaseWorkflowDefinitionsEnabled&&durableWorkflowRoute)", durableRoute);
  const legacyCollection = source.indexOf("shouldHandleLegacyWorkflowCollectionRequest(path,req.method", durableHandler);
  const legacyLifecycleGuard = source.indexOf("shouldBlockWorkflowLifecycleRequest(path", durableRoute);

  assert.notEqual(durableRoute, -1, "durable route matcher must exist");
  assert.notEqual(durableHandler, -1, "durable API handler must exist");
  assert.notEqual(legacyCollection, -1, "legacy SQLite collection fallback predicate must remain explicit");
  assert.ok(durableRoute < legacyCollection, "durable matcher must be evaluated before SQLite collection fallback");
  assert.ok(durableHandler < legacyCollection, "durable API must intercept list/create before SQLite fallback");
  assert.ok(durableRoute < legacyLifecycleGuard, "durable dispatch must precede legacy lifecycle blocking");
});

test("durable dispatch fail-closed guard precedes legacy workflow execution", () => {
  const durableRoute = source.indexOf('const durableWorkflowRoute=path==="/api/workflows"');
  const failClosed = source.indexOf('if(process.env.NEON_WORKFLOW_EXECUTION_DISPATCH_ENABLED==="true"&&durableWorkflowExecutionRoute)', durableRoute);
  const legacyRun = source.indexOf("const workflowRunMatch=path.match", durableRoute);

  assert.notEqual(failClosed, -1, "durable dispatch must fail closed when definitions API is unavailable");
  assert.notEqual(legacyRun, -1, "legacy execution handler must remain present during migration");
  assert.ok(failClosed < legacyRun, "fail-closed durable guard must run before SQLite workflow execution");
});
