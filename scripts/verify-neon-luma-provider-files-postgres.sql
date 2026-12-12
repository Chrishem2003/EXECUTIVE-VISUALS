\set ON_ERROR_STOP on

DO $assert$
BEGIN
  IF to_regclass('executive_visuals.luma_provider_files') IS NULL OR
     to_regclass('executive_visuals.luma_provider_file_upload_attempts') IS NULL THEN
    RAISE EXCEPTION 'NEON_LUMA_PROVIDER_FILE_TABLES_MISSING';
  END IF;
  IF NOT (SELECT relrowsecurity AND relforcerowsecurity FROM pg_class WHERE oid='executive_visuals.luma_provider_files'::regclass) OR
     NOT (SELECT relrowsecurity AND relforcerowsecurity FROM pg_class WHERE oid='executive_visuals.luma_provider_file_upload_attempts'::regclass) THEN
    RAISE EXCEPTION 'NEON_LUMA_PROVIDER_FILE_RLS_NOT_FORCED';
  END IF;
  IF has_table_privilege('executive_visuals_api_login','executive_visuals.luma_provider_files','SELECT') OR
     has_table_privilege('executive_visuals_api_login','executive_visuals.luma_provider_file_upload_attempts','SELECT') THEN
    RAISE EXCEPTION 'NEON_LUMA_PROVIDER_FILE_API_READ_MUST_BE_DENIED';
  END IF;
  IF NOT has_table_privilege('executive_visuals_worker_login','executive_visuals.luma_provider_files','SELECT') OR
     NOT has_table_privilege('executive_visuals_worker_login','executive_visuals.luma_provider_files','INSERT') OR
     NOT has_table_privilege('executive_visuals_worker_login','executive_visuals.luma_provider_files','UPDATE') OR
     NOT has_table_privilege('executive_visuals_worker_login','executive_visuals.luma_provider_files','DELETE') OR
     NOT has_table_privilege('executive_visuals_worker_login','executive_visuals.luma_provider_file_upload_attempts','SELECT') OR
     NOT has_table_privilege('executive_visuals_worker_login','executive_visuals.luma_provider_file_upload_attempts','INSERT') OR
     NOT has_table_privilege('executive_visuals_worker_login','executive_visuals.luma_provider_file_upload_attempts','UPDATE') THEN
    RAISE EXCEPTION 'NEON_LUMA_PROVIDER_FILE_WORKER_PRIVILEGES_MISSING';
  END IF;
END;
$assert$;

BEGIN;
SET LOCAL ROLE executive_visuals_worker_login;

INSERT INTO executive_visuals.luma_provider_files(
  provider_file_id,asset_id,owner_id,project_id,purpose,mime_type,byte_size,sha256,state
) VALUES (
  '423e4567-e89b-42d3-a456-426614174000',
  '323e4567-e89b-42d3-a456-426614174000',
  '123e4567-e89b-42d3-a456-426614174000',
  '223e4567-e89b-42d3-a456-426614174000',
  'input','video/mp4',1024,repeat('a',64),'READY'
);

INSERT INTO executive_visuals.luma_provider_file_upload_attempts(
  attempt_key,asset_id,owner_id,project_id,purpose,mime_type,byte_size,sha256,filename,state
) VALUES (
  repeat('b',64),
  '323e4567-e89b-42d3-a456-426614174000',
  '123e4567-e89b-42d3-a456-426614174000',
  '223e4567-e89b-42d3-a456-426614174000',
  'input','video/mp4',1024,repeat('a',64),'source.mp4','PREPARED'
);

UPDATE executive_visuals.luma_provider_file_upload_attempts
SET state='UPLOADING',updated_at=clock_timestamp()
WHERE attempt_key=repeat('b',64) AND state='PREPARED';

DO $verify_worker$
BEGIN
  IF (SELECT count(*) FROM executive_visuals.luma_provider_files
      WHERE provider_file_id='423e4567-e89b-42d3-a456-426614174000')<>1 THEN
    RAISE EXCEPTION 'NEON_LUMA_PROVIDER_FILE_WORKER_READ_FAILED';
  END IF;
  IF (SELECT state FROM executive_visuals.luma_provider_file_upload_attempts
      WHERE attempt_key=repeat('b',64))<>'UPLOADING' THEN
    RAISE EXCEPTION 'NEON_LUMA_PROVIDER_FILE_ATTEMPT_TRANSITION_FAILED';
  END IF;
END;
$verify_worker$;

ROLLBACK;
