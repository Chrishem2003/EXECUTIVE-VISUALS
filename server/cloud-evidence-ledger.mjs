import { randomUUID } from "node:crypto";
import { resolveSupabaseServerKey } from "./supabase-server-credentials.mjs";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const object = value => value !== null && typeof value === "object" && !Array.isArray(value);
const fail = (message, code, status = 400) => Object.assign(new Error(message), { code, status });

export function createCloudEvidenceLedgerRepository({
  url = process.env.SUPABASE_URL,
  serviceRoleKey = resolveSupabaseServerKey(process.env),
  fetchImpl = globalThis.fetch,
  authorize,
  timeoutMs = 12000
} = {}) {
  if (!url || !serviceRoleKey || typeof fetchImpl !== "function" || typeof authorize !== "function") {
    throw new Error("Cloud evidence ledger requires Supabase credentials, fetch and an authorization callback.");
  }
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1000 || timeoutMs > 60000) throw new Error("Cloud evidence timeout is invalid.");
  let base;
  try {
    const parsed = new URL(url);
    const local = ["localhost", "127.0.0.1", "::1", "[::1]"].includes(parsed.hostname.toLowerCase());
    if ((parsed.protocol !== "https:" && !(local && parsed.protocol === "http:")) || parsed.username || parsed.password || parsed.search || parsed.hash) throw new Error();
    base = parsed.origin;
  } catch {
    throw new Error("Cloud evidence URL must use HTTPS without embedded credentials.");
  }

  async function request(path, { method = "GET", body = null } = {}) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const headers = {
        apikey: serviceRoleKey,
        "accept-profile": "executive_visuals",
        "content-profile": "executive_visuals",
        accept: "application/json",
        prefer: "return=representation"
      };
      if (!String(serviceRoleKey).startsWith("sb_secret_")) headers.authorization = "Bearer " + serviceRoleKey;
      if (body !== null) headers["content-type"] = "application/json";
      const response = await fetchImpl(base + "/rest/v1/" + path, {
        method, headers, ...(body === null ? {} : { body: JSON.stringify(body) }), signal: controller.signal
      });
      const raw = await response.text();
      let data = null;
      if (raw) {
        try { data = JSON.parse(raw); }
        catch { throw fail("Evidence database returned invalid JSON.", "CLOUD_EVIDENCE_INVALID_RESPONSE", 502); }
      }
      if (!response.ok) {
        const message = String(data?.message || "");
        const code = message.match(/EVIDENCE_[A-Z_]+/)?.[0] || "CLOUD_EVIDENCE_DATABASE_ERROR";
        throw fail("Evidence database request failed (" + code + ").", code, response.status === 409 || response.status === 400 ? response.status : 502);
      }
      return data;
    } catch (error) {
      if (error?.name === "AbortError") throw fail("Evidence database request timed out.", "CLOUD_EVIDENCE_TIMEOUT", 504);
      throw error;
    } finally {
      clearTimeout(timer);
    }
  }

  async function rpc(name, args) {
    return request("rpc/" + name, { method: "POST", body: args });
  }

  function mapRecord(row) {
    return {
      id: row.id,
      ownerId: row.owner_id,
      projectId: row.project_id || null,
      sourceAssetId: row.source_asset_id,
      sourceSha256: row.source_sha256,
      targetType: row.target_type,
      targetId: row.target_id,
      target: row.target_type + ":" + row.target_id,
      kind: row.evidence_kind,
      claim: row.claim,
      method: row.method,
      sourceRef: row.source_ref,
      observedAt: row.observed_at,
      note: row.note,
      status: row.status,
      reviewNote: row.review_note,
      reviewedBy: row.reviewed_by,
      reviewedAt: row.reviewed_at,
      createdAt: row.created_at
    };
  }

  async function getRow({ ownerId, evidenceId } = {}) {
    if (typeof ownerId !== "string" || !UUID.test(ownerId) || typeof evidenceId !== "string" || !UUID.test(evidenceId)) {
      throw fail("Owner and evidence IDs must be UUIDs.", "CLOUD_EVIDENCE_INVALID_ID");
    }
    const rows = await request("evidence_records?select=*&id=eq." + encodeURIComponent(evidenceId) + "&limit=1");
    const row = Array.isArray(rows) ? rows[0] : null;
    if (!row) return null;
    if (await authorize({ ownerId, projectId: row.project_id || null, sourceAssetId: row.source_asset_id, action: "read" }) !== true) {
      throw fail("Evidence access denied.", "CLOUD_EVIDENCE_ACCESS_DENIED", 403);
    }
    if (!row.project_id && row.owner_id !== ownerId) throw fail("Evidence not found.", "CLOUD_EVIDENCE_NOT_FOUND", 404);
    return row;
  }

  return Object.freeze({
    async create({
      id = randomUUID(), ownerId, projectId = null, sourceAsset,
      targetType, targetId, kind, claim, method = "", sourceRef = "",
      observedAt = null, note = ""
    } = {}) {
      if (typeof id !== "string" || !UUID.test(id) || typeof ownerId !== "string" || !UUID.test(ownerId)) throw fail("Evidence and owner IDs must be UUIDs.", "CLOUD_EVIDENCE_INVALID_ID");
      if (projectId !== null && (typeof projectId !== "string" || !UUID.test(projectId))) throw fail("Project ID must be a UUID or null.", "CLOUD_EVIDENCE_INVALID_ID");
      if (!object(sourceAsset) || typeof sourceAsset.id !== "string" || !UUID.test(sourceAsset.id) || typeof sourceAsset.sha256 !== "string" || !/^[a-f0-9]{64}$/i.test(sourceAsset.sha256)) throw fail("A verified source asset ID and SHA-256 are required.", "CLOUD_EVIDENCE_SOURCE_INVALID");
      if (!["project","scene","shot","timeline","asset"].includes(targetType) || typeof targetId !== "string" || !targetId.trim()) throw fail("Evidence target is invalid.", "CLOUD_EVIDENCE_TARGET_INVALID");
      if (typeof kind !== "string" || !/^[a-z][a-z0-9_-]{1,63}$/.test(kind)) throw fail("Evidence kind is invalid.", "CLOUD_EVIDENCE_KIND_INVALID");
      if (typeof claim !== "string" || claim.trim().length < 8 || claim.length > 1200) throw fail("Evidence claim must contain 8–1200 characters.", "CLOUD_EVIDENCE_CLAIM_INVALID");
      if (typeof method !== "string" || typeof sourceRef !== "string" || typeof note !== "string") throw fail("Evidence optional fields must be text.", "CLOUD_EVIDENCE_INPUT_INVALID");
      if (await authorize({ ownerId, projectId, sourceAssetId: sourceAsset.id, action: "write" }) !== true) throw fail("Evidence submission access denied.", "CLOUD_EVIDENCE_ACCESS_DENIED", 403);
      const rows = await rpc("create_evidence_record_v1", {
        p_id: id, p_owner_id: ownerId, p_project_id: projectId,
        p_source_asset_id: sourceAsset.id, p_source_sha256: sourceAsset.sha256.toLowerCase(),
        p_target_type: targetType, p_target_id: targetId.trim(), p_evidence_kind: kind,
        p_claim: claim.trim(), p_method: method, p_source_ref: sourceRef,
        p_observed_at: observedAt, p_note: note
      });
      const row = Array.isArray(rows) ? rows[0] : rows;
      if (!row || row.id !== id || row.owner_id !== ownerId || row.status !== "submitted") throw fail("Evidence submission returned an invalid receipt.", "CLOUD_EVIDENCE_CREATE_INVALID", 502);
      return mapRecord(row);
    },

    async get({ ownerId, evidenceId } = {}) {
      const row = await getRow({ ownerId, evidenceId });
      return row ? mapRecord(row) : null;
    },

    async list({ ownerId, projectId = null, sourceAssetId = null, limit = 100 } = {}) {
      if (typeof ownerId !== "string" || !UUID.test(ownerId)) throw fail("Owner ID must be a UUID.", "CLOUD_EVIDENCE_INVALID_ID");
      if (projectId !== null && (typeof projectId !== "string" || !UUID.test(projectId))) throw fail("Project ID must be a UUID.", "CLOUD_EVIDENCE_INVALID_ID");
      if (sourceAssetId !== null && (typeof sourceAssetId !== "string" || !UUID.test(sourceAssetId))) throw fail("Source asset ID must be a UUID.", "CLOUD_EVIDENCE_INVALID_ID");
      if (!projectId && !sourceAssetId) throw fail("Project or source asset scope is required.", "CLOUD_EVIDENCE_SCOPE_REQUIRED");
      if (await authorize({ ownerId, projectId, sourceAssetId, action: "read" }) !== true) throw fail("Evidence access denied.", "CLOUD_EVIDENCE_ACCESS_DENIED", 403);
      limit = Math.max(1, Math.min(500, Number.isInteger(limit) ? limit : 100));
      let path = "evidence_records?select=*&";
      path += projectId ? "project_id=eq." + encodeURIComponent(projectId) : "source_asset_id=eq." + encodeURIComponent(sourceAssetId) + "&owner_id=eq." + encodeURIComponent(ownerId);
      path += "&order=created_at.desc,id.desc&limit=" + limit;
      const rows = await request(path);
      if (!Array.isArray(rows)) throw fail("Evidence list returned an invalid response.", "CLOUD_EVIDENCE_INVALID_RESPONSE", 502);
      return rows.map(mapRecord);
    },

    async listEvents({ ownerId, evidenceId } = {}) {
      const row = await getRow({ ownerId, evidenceId });
      if (!row) throw fail("Evidence not found.", "CLOUD_EVIDENCE_NOT_FOUND", 404);
      const rows = await request("evidence_record_events?select=id,evidence_id,actor_id,event_type,details,created_at&evidence_id=eq." + encodeURIComponent(evidenceId) + "&order=id.asc");
      if (!Array.isArray(rows)) throw fail("Evidence event list returned an invalid response.", "CLOUD_EVIDENCE_INVALID_RESPONSE", 502);
      return rows.map(event => ({
        id: Number(event.id), evidenceId: event.evidence_id, actorId: event.actor_id,
        type: event.event_type, details: object(event.details) ? event.details : {}, createdAt: event.created_at
      }));
    },

    async review({ ownerId, evidenceId, status, reviewNote } = {}) {
      const row = await getRow({ ownerId, evidenceId });
      if (!row) throw fail("Evidence not found.", "CLOUD_EVIDENCE_NOT_FOUND", 404);
      if (["verified","rejected"].includes(row.status)) throw fail("Evidence already has a final reviewer decision.", "CLOUD_EVIDENCE_ALREADY_REVIEWED", 409);
      if (typeof reviewNote !== "string" || reviewNote.trim().length < 8 || reviewNote.length > 2000) throw fail("A review reason of at least eight characters is required.", "CLOUD_EVIDENCE_REVIEW_NOTE_REQUIRED");
      if (!["needs_review","verified","rejected"].includes(status)) throw fail("Evidence review status is invalid.", "CLOUD_EVIDENCE_REVIEW_STATUS_INVALID");
      if (await authorize({ ownerId, projectId: row.project_id || null, sourceAssetId: row.source_asset_id, action: "review" }) !== true) throw fail("Evidence review access denied.", "CLOUD_EVIDENCE_REVIEW_FORBIDDEN", 403);
      const rows = await rpc("review_evidence_record_v1", {
        p_evidence_id: evidenceId, p_reviewer_id: ownerId,
        p_status: status, p_review_note: reviewNote.trim()
      });
      const updated = Array.isArray(rows) ? rows[0] : rows;
      if (!updated || updated.id !== evidenceId || updated.reviewed_by !== ownerId) throw fail("Evidence review returned an invalid receipt.", "CLOUD_EVIDENCE_REVIEW_INVALID", 502);
      return mapRecord(updated);
    },

    async checkReadiness() {
      const result = await rpc("evidence_ledger_readiness_v1", {});
      if (result !== true) throw fail("Evidence ledger RPCs are not installed.", "CLOUD_EVIDENCE_NOT_READY", 503);
      return { backend: "supabase-postgres", ready: true, atomicSubmissionAndReview: true };
    }
  });
}
