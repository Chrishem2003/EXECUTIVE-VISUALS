const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const HASH = /^[a-f0-9]{64}$/i;
const PURPOSES = new Set(["input", "reference"]);
const FILE_STATES = new Set(["PENDING", "READY", "FAILED", "DELETED", "EXPIRED", "QUARANTINED"]);
const ATTEMPT_STATES = new Set(["PREPARED", "UPLOADING", "OUTCOME_UNKNOWN", "PROVIDER_CREATED", "COMPLETED", "FAILED", "QUARANTINED"]);
const PATCH_COLUMNS = new Set([
  "provider_file_id", "upload_expires_at", "upload_completed_at",
  "last_error_code", "attempt_count", "reconciled_at"
]);
const fail = (message, code, status = 409) => Object.assign(new Error(message), { code, status });
const plain = value => value !== null && typeof value === "object" && !Array.isArray(value);

function validIdentity(value) {
  if (!plain(value) || !UUID.test(value.assetId || "") || !UUID.test(value.ownerId || "") ||
      (value.projectId !== null && value.projectId !== undefined && !UUID.test(value.projectId)) ||
      !PURPOSES.has(value.purpose) || typeof value.mimeType !== "string" ||
      !Number.isSafeInteger(value.byteSize) || value.byteSize < 1 || value.byteSize > 250 * 1024 * 1024 ||
      !HASH.test(value.sha256 || "")) {
    throw fail("Neon Luma provider-file identity is invalid.", "LUMA_FILE_IDENTITY_INVALID", 400);
  }
  return value;
}

/**
 * Worker-only durable Luma provider-file mappings on the isolated Neon branch.
 * The worker role is checked again by RLS; the API/Supabase metadata database
 * is never used for provider-file state in Neon staging.
 */
export function createNeonLumaProviderFileRepository({ pool } = {}) {
  if (!pool || typeof pool.query !== "function") {
    throw new TypeError("Neon Luma provider-file repository requires the shared staging PostgreSQL pool.");
  }

  const attemptSelect = `id,attempt_key,asset_id,owner_id,project_id,purpose,mime_type,byte_size,sha256,filename,state,provider_file_id,upload_expires_at,upload_completed_at,attempt_count,last_error_code,created_at,updated_at,reconciled_at`;
  const fileSelect = `id,provider,provider_file_id,asset_id,owner_id,project_id,purpose,mime_type,byte_size,sha256,state,provider_expires_at,failure_code,uploaded_at,ready_at,deleted_at,created_at,updated_at`;

  async function getAttemptByKey(attemptKey) {
    if (typeof attemptKey !== "string" || !HASH.test(attemptKey)) {
      throw fail("Neon Luma upload attempt key is invalid.", "LUMA_FILE_ATTEMPT_INVALID", 400);
    }
    const result = await pool.query(
      "SELECT " + attemptSelect + " FROM executive_visuals.luma_provider_file_upload_attempts WHERE attempt_key=$1 LIMIT 1",
      [attemptKey]
    );
    return result.rows?.[0] || null;
  }

  async function createAttempt(value) {
    validIdentity(value);
    if (typeof value.attemptKey !== "string" || !HASH.test(value.attemptKey) ||
        typeof value.filename !== "string" || !value.filename.trim() || value.filename.length > 255) {
      throw fail("Neon Luma upload attempt key or filename is invalid.", "LUMA_FILE_ATTEMPT_INVALID", 400);
    }
    const values = [
      value.attemptKey, value.assetId, value.ownerId, value.projectId || null,
      value.purpose, value.mimeType, value.byteSize, value.sha256, value.filename
    ];
    const inserted = await pool.query(
      `INSERT INTO executive_visuals.luma_provider_file_upload_attempts
       (attempt_key,asset_id,owner_id,project_id,purpose,mime_type,byte_size,sha256,filename,state,attempt_count)
       VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,'PREPARED',1)
       ON CONFLICT (attempt_key) DO NOTHING
       RETURNING ${attemptSelect}`,
      values
    );
    const existing = inserted.rows?.[0] || await getAttemptByKey(value.attemptKey);
    if (!existing || existing.asset_id !== value.assetId || existing.owner_id !== value.ownerId ||
        (existing.project_id || null) !== (value.projectId || null) ||
        existing.purpose !== value.purpose || existing.mime_type !== value.mimeType ||
        Number(existing.byte_size) !== value.byteSize || existing.sha256 !== value.sha256 ||
        existing.filename !== value.filename) {
      throw fail("Existing Neon Luma upload attempt does not match the requested asset identity.", "LUMA_FILE_ATTEMPT_CONFLICT");
    }
    return existing;
  }

  async function updateAttempt({ id, fromStates, state, patch = {} } = {}) {
    if (!UUID.test(id || "") || !Array.isArray(fromStates) || !fromStates.length ||
        fromStates.some(value => !ATTEMPT_STATES.has(value)) || !ATTEMPT_STATES.has(state) || !plain(patch)) {
      throw fail("Neon Luma upload attempt transition is invalid.", "LUMA_FILE_ATTEMPT_TRANSITION_INVALID", 400);
    }
    const entries = Object.entries(patch);
    if (entries.some(([key]) => !PATCH_COLUMNS.has(key))) {
      throw fail("Neon Luma upload attempt patch contains a forbidden field.", "LUMA_FILE_ATTEMPT_PATCH_INVALID", 400);
    }
    const values = [id, fromStates, state];
    const assignments = ["state=$3", "updated_at=clock_timestamp()"];
    for (const [key, value] of entries) {
      values.push(value);
      assignments.push(key + "=$" + values.length);
    }
    const updated = await pool.query(
      `UPDATE executive_visuals.luma_provider_file_upload_attempts
       SET ${assignments.join(",")}
       WHERE id=$1 AND state=ANY($2::text[])
       RETURNING ${attemptSelect}`,
      values
    );
    if (updated.rows?.[0]) return updated.rows[0];
    const current = await pool.query(
      "SELECT " + attemptSelect + " FROM executive_visuals.luma_provider_file_upload_attempts WHERE id=$1 LIMIT 1",
      [id]
    );
    const row = current.rows?.[0] || null;
    if (row && row.state === state && entries.every(([key, value]) => row[key] === value)) return row;
    throw fail("Neon Luma upload attempt changed concurrently; refusing to overwrite recovery state.", "LUMA_FILE_ATTEMPT_CONFLICT");
  }

  async function getFileByAsset({ assetId, ownerId, projectId = null, purpose = "input" } = {}) {
    if (!UUID.test(assetId || "") || !UUID.test(ownerId || "") ||
        (projectId !== null && projectId !== undefined && !UUID.test(projectId)) ||
        !PURPOSES.has(purpose)) {
      throw fail("Neon Luma provider-file lookup scope is invalid.", "LUMA_FILE_LOOKUP_INVALID", 400);
    }
    const result = await pool.query(
      "SELECT " + fileSelect + " FROM executive_visuals.luma_provider_files WHERE provider='luma-ray32' AND asset_id=$1 AND owner_id=$2 AND purpose=$3 AND project_id IS NOT DISTINCT FROM $4::uuid LIMIT 1",
      [assetId, ownerId, purpose, projectId || null]
    );
    return result.rows?.[0] || null;
  }

  async function upsertFile(value) {
    validIdentity(value);
    if (!UUID.test(value.providerFileId || "") || !FILE_STATES.has(value.state)) {
      throw fail("Neon Luma provider-file record is invalid.", "LUMA_FILE_RECORD_INVALID", 400);
    }
    const values = [
      value.providerFileId, value.assetId, value.ownerId, value.projectId || null,
      value.purpose, value.mimeType, value.byteSize, value.sha256, value.state,
      value.providerExpiresAt || null, value.failureCode || null,
      value.uploadedAt || null, value.readyAt || null, value.deletedAt || null
    ];
    const result = await pool.query(
      `INSERT INTO executive_visuals.luma_provider_files
       (provider,provider_file_id,asset_id,owner_id,project_id,purpose,mime_type,byte_size,sha256,state,provider_expires_at,failure_code,uploaded_at,ready_at,deleted_at)
       VALUES('luma-ray32',$1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)
       ON CONFLICT (provider,asset_id,owner_id,purpose) DO UPDATE SET
        provider_file_id=EXCLUDED.provider_file_id,
        project_id=EXCLUDED.project_id,
        mime_type=EXCLUDED.mime_type,
        byte_size=EXCLUDED.byte_size,
        sha256=EXCLUDED.sha256,
        state=EXCLUDED.state,
        provider_expires_at=EXCLUDED.provider_expires_at,
        failure_code=EXCLUDED.failure_code,
        uploaded_at=EXCLUDED.uploaded_at,
        ready_at=EXCLUDED.ready_at,
        deleted_at=EXCLUDED.deleted_at,
        updated_at=clock_timestamp()
       WHERE executive_visuals.luma_provider_files.sha256=EXCLUDED.sha256
         AND executive_visuals.luma_provider_files.provider_file_id=EXCLUDED.provider_file_id
       RETURNING ${fileSelect}`,
      values
    );
    const row = result.rows?.[0] || null;
    if (!row || row.provider_file_id !== value.providerFileId || row.asset_id !== value.assetId ||
        row.owner_id !== value.ownerId || (row.project_id || null) !== (value.projectId || null) ||
        row.sha256 !== value.sha256 || row.purpose !== value.purpose) {
      throw fail("Neon Luma provider-file upsert returned a mismatched record.", "LUMA_FILE_RECORD_MISMATCH", 502);
    }
    return row;
  }

  async function listRecoverable({ limit = 20 } = {}) {
    const bounded = Math.max(1, Math.min(100, Number.isInteger(limit) ? limit : 20));
    const result = await pool.query(
      "SELECT " + attemptSelect + " FROM executive_visuals.luma_provider_file_upload_attempts WHERE state=ANY($1::text[]) ORDER BY updated_at ASC LIMIT $2",
      [["UPLOADING", "OUTCOME_UNKNOWN", "PROVIDER_CREATED"], bounded]
    );
    return result.rows || [];
  }

  async function checkReadiness() {
    const result = await pool.query(`
      SELECT
        current_user AS role,
        to_regclass('executive_visuals.luma_provider_files') IS NOT NULL AS files_table,
        to_regclass('executive_visuals.luma_provider_file_upload_attempts') IS NOT NULL AS attempts_table,
        CASE WHEN to_regclass('executive_visuals.luma_provider_files') IS NOT NULL
          THEN has_table_privilege(current_user,'executive_visuals.luma_provider_files','SELECT')
            AND has_table_privilege(current_user,'executive_visuals.luma_provider_files','INSERT')
            AND has_table_privilege(current_user,'executive_visuals.luma_provider_files','UPDATE')
            AND has_table_privilege(current_user,'executive_visuals.luma_provider_files','DELETE')
          ELSE false END AS files_privileges,
        CASE WHEN to_regclass('executive_visuals.luma_provider_file_upload_attempts') IS NOT NULL
          THEN has_table_privilege(current_user,'executive_visuals.luma_provider_file_upload_attempts','SELECT')
            AND has_table_privilege(current_user,'executive_visuals.luma_provider_file_upload_attempts','INSERT')
            AND has_table_privilege(current_user,'executive_visuals.luma_provider_file_upload_attempts','UPDATE')
          ELSE false END AS attempts_privileges,
        coalesce((SELECT relrowsecurity AND relforcerowsecurity FROM pg_class WHERE oid=to_regclass('executive_visuals.luma_provider_files')),false) AS files_rls,
        coalesce((SELECT relrowsecurity AND relforcerowsecurity FROM pg_class WHERE oid=to_regclass('executive_visuals.luma_provider_file_upload_attempts')),false) AS attempts_rls,
        EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='executive_visuals' AND tablename='luma_provider_files' AND policyname='luma_provider_files_worker_only') AS files_policy,
        EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='executive_visuals' AND tablename='luma_provider_file_upload_attempts' AND policyname='luma_provider_file_attempts_worker_only') AS attempts_policy
    `);
    const row = result.rows?.[0] || {};
    const ready = row.role === "executive_visuals_worker_login" &&
      row.files_table === true && row.attempts_table === true &&
      row.files_privileges === true && row.attempts_privileges === true &&
      row.files_rls === true && row.attempts_rls === true &&
      row.files_policy === true && row.attempts_policy === true;
    return Object.freeze({
      ready,
      role: row.role || null,
      filesTable: row.files_table === true,
      attemptsTable: row.attempts_table === true,
      filesPrivileges: row.files_privileges === true,
      attemptsPrivileges: row.attempts_privileges === true,
      filesRls: row.files_rls === true,
      attemptsRls: row.attempts_rls === true,
      filesPolicy: row.files_policy === true,
      attemptsPolicy: row.attempts_policy === true
    });
  }

  return Object.freeze({ createAttempt, getAttemptByKey, updateAttempt, getFileByAsset, upsertFile, listRecoverable, checkReadiness });
}
