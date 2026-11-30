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

/**
 * Backup export additionally requires a positively configured persistent
 * data directory. An ephemeral SQLite file must never be exported after a
 * redeploy and mistaken for the previous live source.
 */
export function evaluateStagingSqliteBackupExportAccess({
  serviceId,
  enabled,
  sourcePersistence,
  requirePersistentDataDir,
  user,
  now = Date.now(),
  env = process.env
} = {}) {
  const base = evaluateStagingSqliteInspectionAccess({ serviceId, enabled, user, now, env });
  if (!base.allowed) return base;
  if (sourcePersistence !== "operator-confirmed-volume" || requirePersistentDataDir !== true) {
    return { allowed: false, reason: "source_persistence_unverified" };
  }
  return { allowed: true, reason: "authorized" };
}
