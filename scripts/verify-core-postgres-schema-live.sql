DO $$
DECLARE
  actual_tables INTEGER;
  actual_triggers INTEGER;
  actual_identity_columns INTEGER;
  actual_foreign_keys INTEGER;
  migration_recorded BOOLEAN;
  email_index TEXT;
BEGIN
  SELECT count(*) INTO actual_tables
  FROM information_schema.tables
  WHERE table_schema = 'executive_visuals_core' AND table_type = 'BASE TABLE';
  IF actual_tables <> 29 THEN
    RAISE EXCEPTION 'CORE_SCHEMA_TABLE_COUNT expected 29, got %', actual_tables;
  END IF;

  SELECT count(*) INTO actual_triggers
  FROM information_schema.triggers
  WHERE trigger_schema = 'executive_visuals_core';
  IF actual_triggers <> 10 THEN
    RAISE EXCEPTION 'CORE_SCHEMA_TRIGGER_COUNT expected 10, got %', actual_triggers;
  END IF;

  SELECT count(*) INTO actual_identity_columns
  FROM information_schema.columns
  WHERE table_schema = 'executive_visuals_core'
    AND (table_name, column_name) IN (
      ('job_events','id'),('evidence_record_events','id'),
      ('audit_events','id'),('control_remediation_history','id')
    )
    AND is_identity = 'YES';
  IF actual_identity_columns <> 4 THEN
    RAISE EXCEPTION 'CORE_SCHEMA_IDENTITY_COUNT expected 4, got %', actual_identity_columns;
  END IF;

  SELECT count(*) INTO actual_foreign_keys
  FROM information_schema.table_constraints
  WHERE constraint_schema = 'executive_visuals_core' AND constraint_type = 'FOREIGN KEY';
  IF actual_foreign_keys < 20 THEN
    RAISE EXCEPTION 'CORE_SCHEMA_FOREIGN_KEY_COUNT expected at least 20, got %', actual_foreign_keys;
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM executive_visuals_core.schema_migrations
    WHERE version = '0001_core_application_schema'
  ) INTO migration_recorded;
  IF NOT migration_recorded THEN
    RAISE EXCEPTION 'CORE_SCHEMA_MIGRATION_RECORD_MISSING';
  END IF;

  SELECT indexdef INTO email_index
  FROM pg_indexes
  WHERE schemaname = 'executive_visuals_core' AND indexname = 'users_email_lower_unique';
  IF email_index IS NULL OR position('lower(email)' in email_index) = 0 THEN
    RAISE EXCEPTION 'CORE_SCHEMA_CASE_INSENSITIVE_EMAIL_INDEX_MISSING';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'executive_visuals_core'
      AND table_name = 'supabase_sessions' AND column_name = 'refresh_token_ciphertext'
  ) THEN
    RAISE EXCEPTION 'CORE_SCHEMA_ENCRYPTED_SUPABASE_SESSION_TABLE_MISSING';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'executive_visuals_core'
      AND table_name = 'reviews' AND column_name = 'asset_sha256'
  ) THEN
    RAISE EXCEPTION 'CORE_SCHEMA_REVIEW_ASSET_CHECKSUM_COLUMN_MISSING';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'executive_visuals_core'
      AND table_name = 'jobs' AND column_name = 'lease_expires_at'
  ) THEN
    RAISE EXCEPTION 'CORE_SCHEMA_JOB_LEASE_COLUMNS_MISSING';
  END IF;
END;
$$;
