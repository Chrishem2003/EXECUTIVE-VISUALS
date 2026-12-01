const ALLOWED_BRANCH_NAMES = new Set(["staging"]);
const RESOURCE_ID = /^[a-z0-9-]{1,60}$/;

// This tuple was verified read-only against the connected Neon account on
// 2026-12-02. It identifies the isolated staging project, not the separate
// Executive-Visuals Pro project that contains the production branch.
export const APPROVED_NEON_STAGING_IDENTITY = Object.freeze({
  branchName: "staging",
  projectId: "hidden-boat-85273783",
  branchId: "br-rapid-cherry-bemy096c",
  endpointId: "ep-floral-bird-bew4kq75",
  databaseName: "executive_visuals"
});

/**
 * Bind every real Neon runtime to the exact approved isolated staging tuple.
 * A branch label alone is not an identity: the separate production-capable
 * Neon project also contains a branch named "executive-visuals-staging".
 */
export function resolveNeonStagingIdentity({ env = process.env, requireEndpointBinding = false, expectedRole = "executive_visuals_api_login" } = {}) {
  const branchName = String(env.NEON_STAGING_BRANCH_NAME || "").trim();
  if (!ALLOWED_BRANCH_NAMES.has(branchName)) {
    throw new Error("Neon runtime requires the explicitly enabled, explicitly named isolated staging branch; only the approved staging branch name is allowed.");
  }
  if (!requireEndpointBinding) return Object.freeze({ branchName });

  const projectId = String(env.NEON_STAGING_PROJECT_ID || "").trim();
  const branchId = String(env.NEON_STAGING_BRANCH_ID || "").trim();
  const endpointId = String(env.NEON_STAGING_ENDPOINT_ID || "").trim();
  const databaseName = String(env.NEON_STAGING_DATABASE_NAME || "").trim();
  for (const [label, value] of [["project ID", projectId], ["branch ID", branchId], ["endpoint ID", endpointId]]) {
    if (!RESOURCE_ID.test(value)) throw new Error("Neon staging " + label + " is missing or invalid.");
  }
  if (!/^[a-z_][a-z0-9_]{0,62}$/.test(databaseName)) {
    throw new Error("Neon staging database name is missing or invalid.");
  }

  const approved = APPROVED_NEON_STAGING_IDENTITY;
  if (branchName !== approved.branchName || projectId !== approved.projectId ||
      branchId !== approved.branchId || endpointId !== approved.endpointId ||
      databaseName !== approved.databaseName) {
    throw new Error("Neon staging identity does not match the approved isolated project, branch, endpoint and database.");
  }

  let url;
  try { url = new URL(String(env.NEON_DATABASE_URL || "")); }
  catch { throw new Error("NEON_DATABASE_URL must be a valid pooled Neon connection URL."); }
  if (!["postgres:", "postgresql:"].includes(url.protocol) || !url.hostname ||
      !url.hostname.endsWith(".us-east-2.aws.neon.tech") ||
      !url.hostname.split(".")[0].endsWith("-pooler") ||
      url.searchParams.get("sslmode") === "disable") {
    throw new Error("Neon staging application traffic must use the pooled endpoint.");
  }
  if (!["executive_visuals_api_login", "executive_visuals_worker_login"].includes(expectedRole)) {
    throw new Error("Neon staging runtime expected role is invalid.");
  }
  if (decodeURIComponent(url.username) !== expectedRole) {
    throw new Error("NEON_DATABASE_URL must use the dedicated " + expectedRole + " role.");
  }
  const hostnameEndpointId = url.hostname.split(".")[0].replace(/-pooler$/, "");
  if (hostnameEndpointId !== endpointId) {
    throw new Error("NEON_DATABASE_URL endpoint does not match NEON_STAGING_ENDPOINT_ID.");
  }
  if (decodeURIComponent(url.pathname.replace(/^\/+/, "")) !== databaseName) {
    throw new Error("NEON_DATABASE_URL database does not match NEON_STAGING_DATABASE_NAME.");
  }
  return Object.freeze({ branchName, projectId, branchId, endpointId, databaseName });
}
