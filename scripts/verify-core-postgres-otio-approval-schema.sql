DO $$
DECLARE
  table_count INTEGER;
  migration_recorded BOOLEAN;
BEGIN
  SELECT count(*) INTO table_count
  FROM information_schema.tables
  WHERE table_schema='executive_visuals_core' AND table_name='season_otio_conform_approvals' AND table_type='BASE TABLE';
  IF table_count <> 1 THEN RAISE EXCEPTION 'CORE_OTIO_APPROVAL_TABLE_MISSING'; END IF;

  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema='executive_visuals_core' AND table_name='season_otio_conform_approvals'
      AND column_name='plan_fingerprint' AND data_type='text'
  ) OR NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema='executive_visuals_core' AND table_name='season_otio_conform_approvals'
      AND column_name='approved_action_ids' AND data_type='jsonb'
  ) OR NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema='executive_visuals_core' AND table_name='season_otio_conform_approvals'
      AND column_name='status' AND data_type='text'
  ) THEN RAISE EXCEPTION 'CORE_OTIO_APPROVAL_COLUMNS_MISSING'; END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid
    JOIN pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname='executive_visuals_core' AND c.relname='season_otio_conform_approvals'
      AND t.tgname='season_otio_approval_transition_guard' AND NOT t.tgisinternal
  ) THEN RAISE EXCEPTION 'CORE_OTIO_APPROVAL_TRANSITION_GUARD_MISSING'; END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_indexes WHERE schemaname='executive_visuals_core'
      AND indexname='season_otio_approvals_project_season_idx'
  ) OR NOT EXISTS (
    SELECT 1 FROM pg_indexes WHERE schemaname='executive_visuals_core'
      AND indexname='season_otio_approvals_actor_status_idx'
  ) THEN RAISE EXCEPTION 'CORE_OTIO_APPROVAL_INDEXES_MISSING'; END IF;

  SELECT EXISTS (
    SELECT 1 FROM executive_visuals_core.schema_migrations
    WHERE version='0003_season_otio_conform_approvals'
  ) INTO migration_recorded;
  IF NOT migration_recorded THEN RAISE EXCEPTION 'CORE_OTIO_APPROVAL_MIGRATION_RECEIPT_MISSING'; END IF;
END;
$$;
