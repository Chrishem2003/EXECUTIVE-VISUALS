import { isRecentOwnerAal2 } from "./owner-admin-security.mjs";

export const CANONICAL_STAGING_RENDER_SERVICE_ID = "srv-dbtajsek1f9s73bbe97g";

export function evaluateStagingSqliteInspectionAccess({
  serviceId,
  enabled,
  user,
  now = Date.now(),
  env = process.env
} = {}) {
  if (serviceId !== CANONICAL_STAGING_RENDER_SERVICE_ID) {
    return { allowed: false, reason: "not_canonical_staging" };
  }
  if (enabled !== true) {
    return { allowed: false, reason: "feature_disabled" };
  }
  if (!isRecentOwnerAal2(user, { now, maxAgeSeconds: 600, clockSkewSeconds: 30, env })) {
    return { allowed: false, reason: "recent_owner_mfa_required" };
  }
  return { allowed: true, reason: "authorized" };
}
