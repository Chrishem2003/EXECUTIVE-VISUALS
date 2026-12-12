const PRODUCTION_SERVICE = Object.freeze({
  id: "srv-dblblnlg1s2s73e8bl00",
  name: "EXECUTIVE-VISUALS",
  repo: "https://github.com/Chrishem2003/EXECUTIVE-VISUALS",
  branch: "main",
  type: "web_service"
});

function failure(message, code) {
  return Object.assign(new Error(message), { code });
}

/**
 * Read-only check of the exact production Render service.
 * This function never updates service settings or triggers a deployment.
 */
export async function auditRenderProductionAutoDeploy({
  apiKey,
  fetchImpl = globalThis.fetch
} = {}) {
  const token = typeof apiKey === "string" ? apiKey.trim() : "";
  if (!token) {
    throw failure("RENDER_API_KEY is required for the read-only production configuration audit.", "RENDER_AUDIT_KEY_MISSING");
  }
  if (typeof fetchImpl !== "function") {
    throw failure("A Fetch-compatible implementation is required.", "RENDER_AUDIT_FETCH_UNAVAILABLE");
  }

  let response;
  try {
    response = await fetchImpl("https://api.render.com/v1/services/" + PRODUCTION_SERVICE.id, {
      method: "GET",
      redirect: "error",
      headers: {
        accept: "application/json",
        authorization: "Bearer " + token
      },
      signal: AbortSignal.timeout(15000)
    });
  } catch {
    throw failure("Render production configuration could not be retrieved. Check network access and the read-only API credential.", "RENDER_AUDIT_NETWORK_ERROR");
  }

  if (!response || response.ok !== true) {
    const status = Number.isInteger(response?.status) ? response.status : 0;
    throw failure("Render production configuration request failed (HTTP " + status + ").", "RENDER_AUDIT_HTTP_ERROR");
  }

  let service;
  try {
    service = await response.json();
  } catch {
    throw failure("Render returned an unreadable service configuration.", "RENDER_AUDIT_RESPONSE_INVALID");
  }

  if (!service || typeof service !== "object" || Array.isArray(service)) {
    throw failure("Render returned an invalid service configuration.", "RENDER_AUDIT_RESPONSE_INVALID");
  }

  const identityMatches =
    service.id === PRODUCTION_SERVICE.id &&
    service.name === PRODUCTION_SERVICE.name &&
    service.repo === PRODUCTION_SERVICE.repo &&
    service.branch === PRODUCTION_SERVICE.branch &&
    service.type === PRODUCTION_SERVICE.type;

  if (!identityMatches) {
    throw failure("The Render API response does not identify the expected Executive Visuals production service. No settings were changed.", "RENDER_AUDIT_SERVICE_IDENTITY_MISMATCH");
  }

  const autoDeployDisabled = service.autoDeploy === "no" && service.autoDeployTrigger === "off";
  const result = Object.freeze({
    serviceId: PRODUCTION_SERVICE.id,
    serviceName: PRODUCTION_SERVICE.name,
    branch: PRODUCTION_SERVICE.branch,
    autoDeploy: service.autoDeploy,
    autoDeployTrigger: service.autoDeployTrigger,
    autoDeployDisabled
  });

  if (!autoDeployDisabled) {
    throw Object.assign(
      failure("Production auto-deployment is still enabled. Set the Render service Auto-Deploy setting to Off, then rerun this read-only audit.", "RENDER_PRODUCTION_AUTODEPLOY_ENABLED"),
      { audit: result }
    );
  }

  return result;
}

if (import.meta.url === new URL(process.argv[1], "file:").href) {
  try {
    const result = await auditRenderProductionAutoDeploy({ apiKey: process.env.RENDER_API_KEY });
    process.stdout.write(JSON.stringify({ passed: true, ...result }, null, 2) + "\n");
  } catch (error) {
    const code = String(error?.code || "RENDER_AUDIT_FAILED");
    process.stderr.write(JSON.stringify({
      passed: false,
      code,
      message: String(error?.message || "Render production audit failed.")
    }, null, 2) + "\n");
    process.exitCode = 1;
  }
}
