import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { auditRenderProductionAutoDeploy } from "../../scripts/audit-render-production-autodeploy.mjs";

const service = {
  id: "srv-dblblnlg1s2s73e8bl00",
  name: "EXECUTIVE-VISUALS",
  repo: "https://github.com/Chrishem2003/EXECUTIVE-VISUALS",
  branch: "main",
  type: "web_service",
  autoDeploy: "no",
  autoDeployTrigger: "off"
};

function response(body, status = 200) {
  return { ok: status >= 200 && status < 300, status, async json() { return body; } };
}

test("audits only the exact production service with a read-only GET request", async () => {
  let request;
  const result = await auditRenderProductionAutoDeploy({
    apiKey: "read-only-test-token",
    fetchImpl: async (url, options) => {
      request = { url, options };
      return response(service);
    }
  });
  assert.deepEqual(result, {
    serviceId: service.id,
    serviceName: service.name,
    branch: "main",
    autoDeploy: "no",
    autoDeployTrigger: "off",
    autoDeployDisabled: true
  });
  assert.equal(request.url, "https://api.render.com/v1/services/" + service.id);
  assert.equal(request.options.method, "GET");
  assert.equal(request.options.redirect, "error");
  assert.equal(request.options.headers.authorization, "Bearer read-only-test-token");
});

test("fails closed when the Render API key is absent without making a request", async () => {
  let calls = 0;
  await assert.rejects(
    auditRenderProductionAutoDeploy({ apiKey: "", fetchImpl: async () => { calls++; } }),
    error => error.code === "RENDER_AUDIT_KEY_MISSING"
  );
  assert.equal(calls, 0);
});

test("blocks when legacy autoDeploy says yes even if the trigger field claims off", async () => {
  await assert.rejects(
    auditRenderProductionAutoDeploy({ apiKey: "token", fetchImpl: async () => response({ ...service, autoDeploy: "yes" }) }),
    error => error.code === "RENDER_PRODUCTION_AUTODEPLOY_ENABLED" && error.audit?.autoDeployDisabled === false
  );
});

test("blocks when commit-triggered deployment remains enabled", async () => {
  await assert.rejects(
    auditRenderProductionAutoDeploy({ apiKey: "token", fetchImpl: async () => response({ ...service, autoDeployTrigger: "commit" }) }),
    error => error.code === "RENDER_PRODUCTION_AUTODEPLOY_ENABLED"
  );
});

test("rejects a response for another service, repository, branch or service type", async () => {
  for (const patch of [
    { id: "srv-not-production" },
    { name: "executive-visuals-cloud-staging" },
    { repo: "https://github.com/other/repo" },
    { branch: "feat/staging" },
    { type: "background_worker" }
  ]) {
    await assert.rejects(
      auditRenderProductionAutoDeploy({ apiKey: "token", fetchImpl: async () => response({ ...service, ...patch }) }),
      error => error.code === "RENDER_AUDIT_SERVICE_IDENTITY_MISMATCH"
    );
  }
});

test("does not expose API response bodies or credentials on HTTP and network failures", async () => {
  await assert.rejects(
    auditRenderProductionAutoDeploy({ apiKey: "private-token", fetchImpl: async () => response({ secret: "private-token" }, 401) }),
    error => error.code === "RENDER_AUDIT_HTTP_ERROR" && !error.message.includes("private-token")
  );
  await assert.rejects(
    auditRenderProductionAutoDeploy({ apiKey: "private-token", fetchImpl: async () => { throw new Error("private-token network detail"); } }),
    error => error.code === "RENDER_AUDIT_NETWORK_ERROR" && !error.message.includes("private-token")
  );
});

test("rejects malformed API responses", async () => {
  await assert.rejects(
    auditRenderProductionAutoDeploy({ apiKey: "token", fetchImpl: async () => ({ ok: true, status: 200, async json() { throw new Error("bad json"); } }) }),
    error => error.code === "RENDER_AUDIT_RESPONSE_INVALID"
  );
});

test("manual audit workflow cannot deploy and is restricted to the protected production environment on main", async () => {
  const workflow = await readFile(new URL("../../.github/workflows/render-production-autodeploy-audit.yml", import.meta.url), "utf8");
  assert.match(workflow, /workflow_dispatch:/);
  assert.match(workflow, /environment:\s*\n\s+name: production/);
  assert.match(workflow, /github\.ref == 'refs\/heads\/main'/);
  assert.match(workflow, /inputs\.confirm_read_only_audit == true/);
  assert.match(workflow, /RENDER_API_KEY:\s*\$\{\{\s*secrets\.RENDER_API_KEY\s*\}\}/);
  assert.match(workflow, /audit-render-production-autodeploy\.mjs/);
  assert.doesNotMatch(workflow, /^\s{2}(?:push|pull_request|schedule):/m);
  assert.doesNotMatch(workflow, /trigger_deploy|POST|curl .*deploy/i);
});
