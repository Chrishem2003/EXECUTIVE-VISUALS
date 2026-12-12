import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import {
  shouldBlockWorkflowLifecycleRequest,
  shouldHandleLegacyWorkflowCollectionRequest
} from "../workflow-route-policy.mjs";

test("canonical Supabase definitions always bypass the legacy PostgreSQL workflow lifecycle blocker", () => {
  for (const corePostgresProjectsEnabled of [false, true]) {
    for (const path of [
      "/api/workflows",
      "/api/workflows/wf-1",
      "/api/workflows/wf-1/run",
      "/api/workflows/wf-1/runs",
      "/api/workflow-runs/run-1",
      "/api/workflow-runs/run-1/approve",
      "/api/workflow-runs/run-1/cancel"
    ]) {
      assert.equal(shouldBlockWorkflowLifecycleRequest(path, {
        supabaseWorkflowDefinitionsEnabled: true,
        corePostgresProjectsEnabled
      }), false, path);
    }
  }
});

test("legacy workflow lifecycle remains blocked in Core PostgreSQL mode when Supabase definitions are disabled", () => {
  for (const path of [
    "/api/workflows",
    "/api/workflows/wf-1",
    "/api/workflows/wf-1/run",
    "/api/workflows/wf-1/runs",
    "/api/workflow-runs/run-1",
    "/api/workflow-runs/run-1/approve",
    "/api/workflow-runs/run-1/cancel"
  ]) {
    assert.equal(shouldBlockWorkflowLifecycleRequest(path, {
      supabaseWorkflowDefinitionsEnabled: false,
      corePostgresProjectsEnabled: true
    }), true, path);
    assert.equal(shouldBlockWorkflowLifecycleRequest(path, {
      supabaseWorkflowDefinitionsEnabled: false,
      corePostgresProjectsEnabled: false
    }), false, path);
  }
});

test("legacy SQLite workflow collection handlers are selected only in legacy mode", () => {
  for (const method of ["GET", "POST"]) {
    assert.equal(shouldHandleLegacyWorkflowCollectionRequest("/api/workflows", method, {
      supabaseWorkflowDefinitionsEnabled: false
    }), true);
    assert.equal(shouldHandleLegacyWorkflowCollectionRequest("/api/workflows", method, {
      supabaseWorkflowDefinitionsEnabled: true
    }), false);
  }
});

test("legacy workflow collection policy ignores unrelated routes and unsupported methods", () => {
  for (const [path, method] of [
    ["/api/workflows/wf-1", "GET"],
    ["/api/workflow-runs", "GET"],
    ["/api/workflows", "PUT"],
    ["/api/workflows", "DELETE"],
    ["/api/projects", "GET"]
  ]) {
    assert.equal(shouldHandleLegacyWorkflowCollectionRequest(path, method), false);
  }
});

test("HTTP server uses the centralized workflow route policy before legacy SQLite handlers", async () => {
  const source = await readFile(new URL("../index.mjs", import.meta.url), "utf8");
  assert.ok(source.includes('import { shouldBlockWorkflowLifecycleRequest, shouldHandleLegacyWorkflowCollectionRequest } from "./workflow-route-policy.mjs";'));
  const legacyGate = source.indexOf("if(shouldBlockWorkflowLifecycleRequest(");
  const legacyGet = source.indexOf('if(shouldHandleLegacyWorkflowCollectionRequest(path,req.method,{supabaseWorkflowDefinitionsEnabled})&&req.method==="GET"){');
  const legacyPost = source.indexOf('if(shouldHandleLegacyWorkflowCollectionRequest(path,req.method,{supabaseWorkflowDefinitionsEnabled})&&req.method==="POST"){');
  const durableRouter = source.indexOf("const durableWorkflowRoute=");
  assert.notEqual(legacyGate, -1);
  assert.notEqual(legacyGet, -1);
  assert.notEqual(legacyPost, -1);
  assert.notEqual(durableRouter, -1);
  assert.ok(durableRouter > legacyGate && durableRouter > legacyGet && durableRouter > legacyPost);
});
