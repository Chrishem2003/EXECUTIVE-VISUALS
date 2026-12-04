import test from "node:test";
import assert from "node:assert/strict";
import { createNeonLumaProviderFileRepository } from "../neon-luma-provider-file-repository.mjs";

const ownerId = "123e4567-e89b-42d3-a456-426614174000";
const projectId = "223e4567-e89b-42d3-a456-426614174000";
const assetId = "323e4567-e89b-42d3-a456-426614174000";
const fileId = "423e4567-e89b-42d3-a456-426614174000";
const attemptId = "523e4567-e89b-42d3-a456-426614174000";
const sha256 = "a".repeat(64);
const attemptKey = "b".repeat(64);
const identity = {
  assetId, ownerId, projectId, purpose: "input", mimeType: "video/mp4",
  byteSize: 1024, sha256, attemptKey, filename: "source.mp4"
};
const attemptRow = {
  id: attemptId, attempt_key: attemptKey, asset_id: assetId, owner_id: ownerId,
  project_id: projectId, purpose: "input", mime_type: "video/mp4",
  byte_size: 1024, sha256, filename: "source.mp4", state: "PREPARED",
  provider_file_id: null, upload_expires_at: null, upload_completed_at: null,
  attempt_count: 1, last_error_code: null
};
const fileRow = {
  id: "623e4567-e89b-42d3-a456-426614174000", provider: "luma-ray32",
  provider_file_id: fileId, asset_id: assetId, owner_id: ownerId, project_id: projectId,
  purpose: "input", mime_type: "video/mp4", byte_size: 1024, sha256,
  state: "READY", provider_expires_at: null, failure_code: null,
  uploaded_at: null, ready_at: null, deleted_at: null
};

function poolWith(handler) {
  const calls = [];
  return {
    calls,
    pool: {
      async query(sql, values = []) {
        calls.push({ sql: String(sql), values });
        return handler(String(sql), values, calls.length - 1);
      }
    }
  };
}

test("Neon Luma repository inserts idempotent provider-file upload attempts", async () => {
  const f = poolWith(async (sql, values) => {
    assert.match(sql, /INSERT INTO executive_visuals\.luma_provider_file_upload_attempts/);
    assert.match(sql, /ON CONFLICT \(attempt_key\) DO NOTHING/);
    assert.deepEqual(values, [attemptKey, assetId, ownerId, projectId, "input", "video/mp4", 1024, sha256, "source.mp4"]);
    return { rows: [attemptRow] };
  });
  const repo = createNeonLumaProviderFileRepository({ pool: f.pool });
  assert.deepEqual(await repo.createAttempt(identity), attemptRow);
  assert.equal(f.calls.length, 1);
});

test("Neon Luma repository rejects an idempotency key reused for another asset", async () => {
  const mismatched = { ...attemptRow, asset_id: "723e4567-e89b-42d3-a456-426614174000" };
  const f = poolWith(async (sql) => {
    if (sql.includes("INSERT INTO")) return { rows: [] };
    return { rows: [mismatched] };
  });
  const repo = createNeonLumaProviderFileRepository({ pool: f.pool });
  await assert.rejects(repo.createAttempt(identity), error => error.code === "LUMA_FILE_ATTEMPT_CONFLICT");
});

test("Neon Luma repository fences attempt transitions by the expected current state", async () => {
  const updated = { ...attemptRow, state: "UPLOADING" };
  const f = poolWith(async (sql, values) => {
    assert.match(sql, /WHERE id=\$1 AND state=ANY\(\$2::text\[\]\)/);
    assert.deepEqual(values.slice(0, 3), [attemptId, ["PREPARED"], "UPLOADING"]);
    return { rows: [updated] };
  });
  const repo = createNeonLumaProviderFileRepository({ pool: f.pool });
  assert.deepEqual(await repo.updateAttempt({
    id: attemptId, fromStates: ["PREPARED"], state: "UPLOADING"
  }), updated);
});

test("Neon Luma repository rejects stale attempt updates instead of overwriting recovery state", async () => {
  const f = poolWith(async (sql) => {
    if (sql.startsWith("UPDATE")) return { rows: [] };
    return { rows: [{ ...attemptRow, state: "QUARANTINED" }] };
  });
  const repo = createNeonLumaProviderFileRepository({ pool: f.pool });
  await assert.rejects(repo.updateAttempt({
    id: attemptId, fromStates: ["UPLOADING"], state: "PROVIDER_CREATED",
    patch: { provider_file_id: fileId }
  }), error => error.code === "LUMA_FILE_ATTEMPT_CONFLICT");
});

test("Neon Luma repository only looks up provider files by exact asset, owner, project and purpose", async () => {
  const f = poolWith(async (sql, values) => {
    assert.match(sql, /provider='luma-ray32'/);
    assert.match(sql, /asset_id=\$1 AND owner_id=\$2 AND purpose=\$3 AND project_id IS NOT DISTINCT FROM \$4::uuid/);
    assert.deepEqual(values, [assetId, ownerId, "input", projectId]);
    return { rows: [fileRow] };
  });
  const repo = createNeonLumaProviderFileRepository({ pool: f.pool });
  assert.deepEqual(await repo.getFileByAsset({ assetId, ownerId, projectId, purpose: "input" }), fileRow);
});

test("Neon Luma repository upserts a provider file only when the immutable source checksum matches", async () => {
  const f = poolWith(async (sql, values) => {
    assert.match(sql, /ON CONFLICT \(provider,asset_id,owner_id,purpose\) DO UPDATE/);
    assert.match(sql, /WHERE executive_visuals\.luma_provider_files\.sha256=EXCLUDED\.sha256/);
    assert.ok(sql.includes("AND executive_visuals.luma_provider_files.provider_file_id=EXCLUDED.provider_file_id"));
    assert.equal(values[0], fileId);
    assert.equal(values[7], sha256);
    return { rows: [fileRow] };
  });
  const repo = createNeonLumaProviderFileRepository({ pool: f.pool });
  const result = await repo.upsertFile({
    ...identity, providerFileId: fileId, state: "READY"
  });
  assert.deepEqual(result, fileRow);
});

test("Neon Luma repository rejects replacement of an existing provider file ID even when the source checksum matches", async () => {
  const f = poolWith(async sql => {
    assert.match(sql, /AND executive_visuals\.luma_provider_files\.provider_file_id=EXCLUDED\.provider_file_id/);
    return { rows: [] };
  });
  const repo = createNeonLumaProviderFileRepository({ pool: f.pool });
  await assert.rejects(repo.upsertFile({
    ...identity,
    providerFileId: "723e4567-e89b-42d3-a456-426614174000",
    state: "READY"
  }), error => error.code === "LUMA_FILE_RECORD_MISMATCH");
});

test("Neon Luma repository bounds recovery listing and uses only recoverable states", async () => {
  const f = poolWith(async (sql, values) => {
    assert.match(sql, /state=ANY\(\$1::text\[\]\)/);
    assert.match(sql, /ORDER BY updated_at ASC LIMIT \$2/);
    assert.deepEqual(values, [["UPLOADING", "OUTCOME_UNKNOWN", "PROVIDER_CREATED"], 100]);
    return { rows: [attemptRow] };
  });
  const repo = createNeonLumaProviderFileRepository({ pool: f.pool });
  assert.deepEqual(await repo.listRecoverable({ limit: 1000 }), [attemptRow]);
});

test("Neon Luma repository readiness requires worker-only RLS and exact privileges", async () => {
  const f = poolWith(async sql => {
    assert.match(sql, /current_user AS role/);
    assert.match(sql, /relrowsecurity AND relforcerowsecurity/);
    return { rows: [{
      role: "executive_visuals_worker_login",
      files_table: true, attempts_table: true,
      files_privileges: true, attempts_privileges: true,
      files_rls: true, attempts_rls: true,
      files_policy: true, attempts_policy: true
    }] };
  });
  const repo = createNeonLumaProviderFileRepository({ pool: f.pool });
  assert.deepEqual(await repo.checkReadiness(), {
    ready: true, role: "executive_visuals_worker_login",
    filesTable: true, attemptsTable: true,
    filesPrivileges: true, attemptsPrivileges: true,
    filesRls: true, attemptsRls: true, filesPolicy: true, attemptsPolicy: true
  });
});

test("Neon Luma repository refuses readiness under the API role", async () => {
  const f = poolWith(async () => ({ rows: [{
    role: "executive_visuals_api_login",
    files_table: true, attempts_table: true,
    files_privileges: true, attempts_privileges: true,
    files_rls: true, attempts_rls: true,
    files_policy: true, attempts_policy: true
  }] }));
  const repo = createNeonLumaProviderFileRepository({ pool: f.pool });
  const readiness = await repo.checkReadiness();
  assert.equal(readiness.ready, false);
  assert.equal(readiness.role, "executive_visuals_api_login");
});
