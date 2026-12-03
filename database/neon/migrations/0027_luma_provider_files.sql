BEGIN;

-- Provider-side Luma file IDs and upload recovery are staging worker metadata.
-- Keep this ledger in Neon; source bytes remain in the private object bucket.
-- No Supabase auth/assets foreign keys are used in the isolated staging database.
CREATE TABLE executive_visuals.luma_provider_files (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  provider text NOT NULL DEFAULT 'luma-ray32' CHECK (provider = 'luma-ray32'),
  provider_file_id uuid NOT NULL UNIQUE,
  asset_id uuid NOT NULL,
  owner_id uuid NOT NULL,
  project_id uuid,
  purpose text NOT NULL CHECK (purpose IN ('input','reference')),
  mime_type text NOT NULL,
  byte_size bigint NOT NULL CHECK (byte_size > 0 AND byte_size <= 262144000),
  sha256 text NOT NULL CHECK (sha256 ~ '^[a-f0-9]{64}$'),
  state text NOT NULL CHECK (state IN ('PENDING','READY','FAILED','DELETED','EXPIRED','QUARANTINED')),
  provider_expires_at timestamptz,
  failure_code text,
  uploaded_at timestamptz,
  ready_at timestamptz,
  deleted_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (provider, asset_id, owner_id, purpose)
);

CREATE INDEX luma_provider_files_owner_state_idx
  ON executive_visuals.luma_provider_files (owner_id, state, updated_at DESC);
CREATE INDEX luma_provider_files_expiry_idx
  ON executive_visuals.luma_provider_files (provider_expires_at)
  WHERE state IN ('PENDING','READY');

CREATE TABLE executive_visuals.luma_provider_file_upload_attempts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  attempt_key text NOT NULL UNIQUE CHECK (attempt_key ~ '^[a-f0-9]{64}$'),
  asset_id uuid NOT NULL,
  owner_id uuid NOT NULL,
  project_id uuid,
  purpose text NOT NULL CHECK (purpose IN ('input','reference')),
  mime_type text NOT NULL,
  byte_size bigint NOT NULL CHECK (byte_size > 0 AND byte_size <= 262144000),
  sha256 text NOT NULL CHECK (sha256 ~ '^[a-f0-9]{64}$'),
  filename text NOT NULL CHECK (char_length(filename) BETWEEN 1 AND 255),
  state text NOT NULL CHECK (state IN ('PREPARED','UPLOADING','OUTCOME_UNKNOWN','PROVIDER_CREATED','COMPLETED','FAILED','QUARANTINED')),
  provider_file_id uuid,
  upload_expires_at timestamptz,
  upload_completed_at timestamptz,
  attempt_count integer NOT NULL DEFAULT 1 CHECK (attempt_count > 0),
  last_error_code text,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  reconciled_at timestamptz
);

CREATE INDEX luma_provider_file_attempts_recovery_idx
  ON executive_visuals.luma_provider_file_upload_attempts (state, updated_at)
  WHERE state IN ('UPLOADING','OUTCOME_UNKNOWN','PROVIDER_CREATED');

ALTER TABLE executive_visuals.luma_provider_files ENABLE ROW LEVEL SECURITY;
ALTER TABLE executive_visuals.luma_provider_files FORCE ROW LEVEL SECURITY;
ALTER TABLE executive_visuals.luma_provider_file_upload_attempts ENABLE ROW LEVEL SECURITY;
ALTER TABLE executive_visuals.luma_provider_file_upload_attempts FORCE ROW LEVEL SECURITY;

CREATE POLICY luma_provider_files_worker_only
  ON executive_visuals.luma_provider_files
  FOR ALL TO executive_visuals_worker_login
  USING (current_user = 'executive_visuals_worker_login')
  WITH CHECK (current_user = 'executive_visuals_worker_login');
CREATE POLICY luma_provider_file_attempts_worker_only
  ON executive_visuals.luma_provider_file_upload_attempts
  FOR ALL TO executive_visuals_worker_login
  USING (current_user = 'executive_visuals_worker_login')
  WITH CHECK (current_user = 'executive_visuals_worker_login');

REVOKE ALL ON TABLE
  executive_visuals.luma_provider_files,
  executive_visuals.luma_provider_file_upload_attempts
FROM PUBLIC, executive_visuals_api_login;
GRANT USAGE ON SCHEMA executive_visuals TO executive_visuals_worker_login;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE executive_visuals.luma_provider_files
  TO executive_visuals_worker_login;
GRANT SELECT, INSERT, UPDATE ON TABLE executive_visuals.luma_provider_file_upload_attempts
  TO executive_visuals_worker_login;

COMMIT;
