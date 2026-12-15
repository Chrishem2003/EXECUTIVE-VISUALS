import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const source = await readFile(new URL("../index.mjs", import.meta.url), "utf8");

test("durable Supabase-Neon workflow routing precedes legacy SQLite workflow handlers", () => {
  const durableRoute = source.indexOf('const durableWorkflowRoute=path==="/api/workflows"');
  const durableHandler = source.indexOf("if(supabaseWorkflowDefinitionsEnabled&&durableWorkflowRoute)", durableRoute);
  const sqliteList = source.indexOf('if(path==="/api/workflows"&&req.method==="GET")');
  const sqliteCreate = source.indexOf('if(path==="/api/workflows"&&req.method==="POST")');

  assert.notEqual(durableRoute, -1, "durable route matcher must exist");
  assert.notEqual(durableHandler, -1, "durable API handler must exist");
  assert.notEqual(sqliteList, -1, "legacy SQLite list handler must remain available only as fallback");
  assert.notEqual(sqliteCreate, -1, "legacy SQLite create handler must remain available only as fallback");
  assert.ok(durableRoute < sqliteList, "durable matcher must be evaluated before SQLite list/create handlers");
  assert.ok(durableHandler < sqliteList, "durable API must intercept list/create before SQLite");
  assert.ok(durableHandler < sqliteCreate, "durable API must intercept create before SQLite");
});

test("durable dispatch fail-closed guard precedes legacy workflow execution", () => {
  const durableRoute = source.indexOf('const durableWorkflowRoute=path==="/api/workflows"');
  const failClosed = source.indexOf('if(process.env.NEON_WORKFLOW_EXECUTION_DISPATCH_ENABLED==="true"&&durableWorkflowRoute)', durableRoute);
  const legacyRun = source.indexOf("const workflowRunMatch=path.match", durableRoute);

  assert.notEqual(failClosed, -1, "durable dispatch must fail closed when definitions API is unavailable");
  assert.notEqual(legacyRun, -1, "legacy execution handler must remain present during migration");
  assert.ok(failClosed < legacyRun, "fail-closed durable guard must run before SQLite workflow execution");
});
