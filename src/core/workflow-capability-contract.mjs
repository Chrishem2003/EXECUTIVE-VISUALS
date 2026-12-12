const MAX_NODE_KINDS = 256;
const MAX_REASON_CODE_LENGTH = 100;
const MAX_REQUIREMENT_LENGTH = 300;
const NODE_KIND_PATTERN = /^[a-z0-9][a-z0-9._:-]{0,127}$/i;

function isRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/**
 * Treat the capability endpoint as an untrusted runtime contract. A malformed
 * or partial response must never be promoted to "ready" by the workflow UI.
 * Returns a small, normalized map or null when the entire envelope is invalid.
 */
export function normalizeWorkflowCapabilities(response) {
  if (!isRecord(response) || !isRecord(response.capabilities)) return null;
  const nodes = response.capabilities.nodes;
  if (!isRecord(nodes)) return null;

  const entries = Object.entries(nodes);
  if (entries.length === 0 || entries.length > MAX_NODE_KINDS) return null;

  const normalized = {};
  for (const [kind, capability] of entries) {
    if (!NODE_KIND_PATTERN.test(kind) || kind === "__proto__" || kind === "constructor" || kind === "prototype") {
      return null;
    }
    if (!isRecord(capability) || typeof capability.ready !== "boolean") return null;
    if (capability.requirement !== undefined && (typeof capability.requirement !== "string" || capability.requirement.length > MAX_REQUIREMENT_LENGTH)) {
      return null;
    }
    if (capability.reasonCode !== undefined && capability.reasonCode !== null &&
        (typeof capability.reasonCode !== "string" || capability.reasonCode.length > MAX_REASON_CODE_LENGTH)) {
      return null;
    }
    normalized[kind] = {
      ready: capability.ready,
      ...(typeof capability.requirement === "string" ? { requirement: capability.requirement } : {}),
      ...(typeof capability.reasonCode === "string" || capability.reasonCode === null ? { reasonCode: capability.reasonCode } : {})
    };
  }
  return normalized;
}
