import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const source = await readFile(new URL("../index.mjs", import.meta.url), "utf8");

test("canonical Supabase workflow routes bypass the legacy PostgreSQL cutover blocker", () => {
  assert.ok(source.includes("if(!supabaseWorkflowDefinitionsEnabled&&shouldBlockLegacyWorkflowLifecycle(path,{corePostgresProjectsEnabled})){"));
});

test("canonical Supabase workflow collection bypasses the legacy SQLite GET handler", () => {
  assert.ok(source.includes('if(!supabaseWorkflowDefinitionsEnabled&&path==="/api/workflows"&&req.method==="GET"){'));
});

test("canonical Supabase workflow collection bypasses the legacy SQLite POST handler", () => {
  assert.ok(source.includes('if(!supabaseWorkflowDefinitionsEnabled&&path==="/api/workflows"&&req.method==="POST"){'));
});

test("canonical durable workflow router remains responsible for workflow routes", () => {
  const legacyGate = source.indexOf("if(!supabaseWorkflowDefinitionsEnabled&&shouldBlockLegacyWorkflowLifecycle(");
  const legacyGet = source.indexOf('if(!supabaseWorkflowDefinitionsEnabled&&path==="/api/workflows"&&req.method==="GET"){');
  const legacyPost = source.indexOf('if(!supabaseWorkflowDefinitionsEnabled&&path==="/api/workflows"&&req.method==="POST"){');
  const durableRouter = source.indexOf("const durableWorkflowRoute=");
  assert.notEqual(legacyGate, -1);
  assert.notEqual(legacyGet, -1);
  assert.notEqual(legacyPost, -1);
  assert.notEqual(durableRouter, -1);
  assert.ok(durableRouter > legacyGate && durableRouter > legacyGet && durableRouter > legacyPost);
});
