import { auditNeonProductionBranchProtection } from "../server/neon-production-branch-protection-audit.mjs";

export async function runNeonProductionBranchProtectionAudit(env = process.env, fetchImpl = globalThis.fetch) {
  if (env.NEON_PRODUCTION_BRANCH_AUDIT_CONFIRMATION !== "READ_ONLY") {
    throw new Error("Set NEON_PRODUCTION_BRANCH_AUDIT_CONFIRMATION=READ_ONLY to confirm this non-mutating audit.");
  }
  const result = await auditNeonProductionBranchProtection({
    apiKey: env.NEON_API_KEY,
    fetchImpl
  });
  return result;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  try {
    const result = await runNeonProductionBranchProtectionAudit();
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
    if (result.status !== "passed") process.exitCode = 1;
  } catch (error) {
    process.stderr.write(`Neon production branch audit blocked: ${error.message}\n`);
    process.exitCode = 1;
  }
}
