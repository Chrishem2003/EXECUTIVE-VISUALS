export const APPROVED_PRODUCTION_NEON_IDENTITY = Object.freeze({
  projectId: "dawn-credit-96457353",
  branchId: "br-mute-thunder-befc5kjf",
  branchName: "production"
});

const API_ORIGIN = "https://console.neon.tech/api/v2";

export async function auditNeonProductionBranchProtection({
  apiKey,
  projectId = APPROVED_PRODUCTION_NEON_IDENTITY.projectId,
  branchId = APPROVED_PRODUCTION_NEON_IDENTITY.branchId,
  fetchImpl = globalThis.fetch
} = {}) {
  if (typeof apiKey !== "string" || apiKey.trim().length === 0) {
    throw new Error("NEON_API_KEY is required for the read-only production branch audit.");
  }
  if (projectId !== APPROVED_PRODUCTION_NEON_IDENTITY.projectId ||
      branchId !== APPROVED_PRODUCTION_NEON_IDENTITY.branchId) {
    throw new Error("The production branch audit target does not match the approved project and branch identity.");
  }
  if (typeof fetchImpl !== "function") {
    throw new Error("A fetch implementation is required for the Neon production branch audit.");
  }

  const url = `${API_ORIGIN}/projects/${encodeURIComponent(projectId)}/branches/${encodeURIComponent(branchId)}`;
  const response = await fetchImpl(url, {
    method: "GET",
    headers: {
      accept: "application/json",
      authorization: `Bearer ${apiKey}`
    }
  });

  if (!response?.ok) {
    const status = Number(response?.status) || 0;
    throw new Error(`Neon production branch audit request failed with HTTP status ${status}.`);
  }

  let payload;
  try {
    payload = await response.json();
  } catch {
    throw new Error("Neon production branch audit returned invalid JSON.");
  }

  const branch = payload?.branch;
  if (!branch || branch.id !== APPROVED_PRODUCTION_NEON_IDENTITY.branchId ||
      branch.project_id !== APPROVED_PRODUCTION_NEON_IDENTITY.projectId ||
      branch.name !== APPROVED_PRODUCTION_NEON_IDENTITY.branchName ||
      branch.default !== true || branch.primary !== true) {
    throw new Error("Neon production branch audit returned an unexpected project or branch identity.");
  }

  const blockers = [];
  if (branch.current_state !== "ready") blockers.push("production-branch-not-ready");
  if (branch.protected !== true) blockers.push("production-branch-not-protected");

  return Object.freeze({
    target: Object.freeze({
      projectId: branch.project_id,
      branchId: branch.id,
      branchName: branch.name
    }),
    status: blockers.length === 0 ? "passed" : "blocked",
    protected: branch.protected === true,
    currentState: branch.current_state,
    blockers: Object.freeze(blockers)
  });
}
