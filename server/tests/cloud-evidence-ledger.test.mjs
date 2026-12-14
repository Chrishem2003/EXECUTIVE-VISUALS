import test from "node:test";
import assert from "node:assert/strict";
import { createCloudEvidenceLedgerRepository } from "../cloud-evidence-ledger.mjs";

const ids = {
  ownerId: "11111111-1111-4111-8111-111111111111",
  projectId: "22222222-2222-4222-8222-222222222222",
  assetId: "33333333-3333-4333-8333-333333333333",
  evidenceId: "44444444-4444-4444-8444-444444444444"
};
const config = { url: "https://staging.example.test", serviceRoleKey: "test-service-role", authorize: async () => true };
const asset = { id: ids.assetId, sha256: "a".repeat(64) };
const record = {
  id: ids.evidenceId, owner_id: ids.ownerId, project_id: ids.projectId,
  source_asset_id: ids.assetId, source_sha256: asset.sha256,
  target_type: "shot", target_id: "shot-1", evidence_kind: "reference",
  claim: "This source supports the lighting reference.", method: "visual inspection",
  source_ref: "frame-01", observed_at: null, note: "", status: "submitted",
  review_note: "", reviewed_by: null, reviewed_at: null, created_at: "2026-11-30T00:00:00Z"
};
function response(data, status = 200) {
  return { ok: status >= 200 && status < 300, status, text: async () => JSON.stringify(data) };
}
function details(url, options) {
  const parsed = new URL(url);
  return { path: parsed.pathname + parsed.search, method: options.method, body: options.body ? JSON.parse(options.body) : null, headers: options.headers };
}

test("evidence repository creates a record through the atomic submission RPC", async () => {
  let call;
  const repository = createCloudEvidenceLedgerRepository({
    ...config,
    fetchImpl: async (url, options) => {
      call = details(url, options);
      return response([{ ...record }]);
    }
  });
  const created = await repository.create({
    id: ids.evidenceId, ownerId: ids.ownerId, projectId: ids.projectId,
    sourceAsset: asset, targetType: "shot", targetId: "shot-1", kind: "reference",
    claim: record.claim, method: record.method, sourceRef: record.source_ref
  });
  assert.equal(call.path, "/rest/v1/rpc/create_evidence_record_v1");
  assert.equal(call.body.p_owner_id, ids.ownerId);
  assert.equal(call.body.p_source_asset_id, ids.assetId);
  assert.equal(created.status, "submitted");
  assert.equal(created.target, "shot:shot-1");
});

test("evidence repository returns the current record state on an idempotent replay", async () => {
  const reviewed = { ...record, status: "verified", reviewed_by: ids.ownerId, reviewed_at: "2026-11-30T01:00:00Z" };
  const repository = createCloudEvidenceLedgerRepository({
    ...config,
    fetchImpl: async () => response([reviewed])
  });
  const result = await repository.create({
    id: ids.evidenceId, ownerId: ids.ownerId, projectId: ids.projectId,
    sourceAsset: asset, targetType: "shot", targetId: "shot-1", kind: "reference",
    claim: record.claim, method: record.method, sourceRef: record.source_ref
  });
  assert.equal(result.status, "verified");
});

test("evidence repository lists scoped records and append-only events", async () => {
  const calls = [];
  const repository = createCloudEvidenceLedgerRepository({
    ...config,
    fetchImpl: async (url, options) => {
      const call = details(url, options); calls.push(call);
      if (call.path.startsWith("/rest/v1/evidence_records?")) return response([record]);
      if (call.path.startsWith("/rest/v1/evidence_record_events?")) return response([{
        id: 1, evidence_id: ids.evidenceId, actor_id: ids.ownerId,
        event_type: "submitted", details: { targetType: "shot" }, created_at: "2026-11-30T00:00:00Z"
      }]);
      throw new Error("Unexpected request " + call.path);
    }
  });
  const listed = await repository.list({ ownerId: ids.ownerId, projectId: ids.projectId });
  assert.equal(listed.length, 1);
  assert.equal(calls[0].path.includes("project_id=eq." + ids.projectId), true);
  const events = await repository.listEvents({ ownerId: ids.ownerId, evidenceId: ids.evidenceId });
  assert.equal(events[0].type, "submitted");
  assert.equal(events[0].details.targetType, "shot");
});

test("evidence repository reviews through an atomic RPC after read and review authorization", async () => {
  const calls = [];
  const reviewed = { ...record, status: "verified", review_note: "Source hash and provenance verified.", reviewed_by: ids.ownerId, reviewed_at: "2026-11-30T02:00:00Z" };
  const repository = createCloudEvidenceLedgerRepository({
    ...config,
    fetchImpl: async (url, options) => {
      const call = details(url, options); calls.push(call);
      if (call.path.startsWith("/rest/v1/evidence_records?")) return response([record]);
      if (call.path === "/rest/v1/rpc/review_evidence_record_v1") return response([reviewed]);
      throw new Error("Unexpected request " + call.path);
    }
  });
  const result = await repository.review({
    ownerId: ids.ownerId, evidenceId: ids.evidenceId, status: "verified",
    reviewNote: "Source hash and provenance verified."
  });
  assert.equal(result.status, "verified");
  assert.equal(calls[1].body.p_reviewer_id, ids.ownerId);
  assert.equal(calls[1].body.p_status, "verified");
});

test("evidence repository denies unauthorized access before calling persistence RPCs", async () => {
  let calls = 0;
  const repository = createCloudEvidenceLedgerRepository({
    ...config, authorize: async () => false,
    fetchImpl: async () => { calls++; return response([]); }
  });
  await assert.rejects(
    repository.create({
      ownerId: ids.ownerId, projectId: ids.projectId, sourceAsset: asset,
      targetType: "shot", targetId: "shot-1", kind: "reference", claim: record.claim
    }),
    error => error.code === "CLOUD_EVIDENCE_ACCESS_DENIED"
  );
  assert.equal(calls, 0);
});

test("evidence repository validates input and checks the installed atomic RPCs", async () => {
  const repository = createCloudEvidenceLedgerRepository({
    ...config, fetchImpl: async () => response(true)
  });
  await assert.rejects(
    repository.create({ ownerId: ids.ownerId, projectId: ids.projectId, sourceAsset: asset, targetType: "bad", targetId: "x", kind: "reference", claim: record.claim }),
    error => error.code === "CLOUD_EVIDENCE_TARGET_INVALID"
  );
  assert.deepEqual(await repository.checkReadiness(), {
    backend: "supabase-postgres", ready: true, atomicSubmissionAndReview: true
  });
});
