DO $$
DECLARE
  table_oid regclass;
BEGIN
  table_oid := to_regclass('executive_visuals_core.season_otio_conform_revisions');
  IF table_oid IS NULL THEN
    RAISE EXCEPTION 'season_otio_conform_revisions table is missing';
  END IF;
  IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid=table_oid) THEN
    RAISE EXCEPTION 'season_otio_conform_revisions must have row-level security enabled';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname='executive_visuals_core'
      AND tablename='season_otio_conform_revisions'
      AND policyname='season_otio_revisions_project_read'
      AND cmd='SELECT'
  ) THEN
    RAISE EXCEPTION 'season OTIO revision project-read policy is missing';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname='executive_visuals_core'
      AND tablename='season_otio_conform_revisions'
      AND policyname='season_otio_revisions_editor_insert'
      AND cmd='INSERT'
  ) THEN
    RAISE EXCEPTION 'season OTIO revision editor-insert policy is missing';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger
    WHERE tgrelid=table_oid AND tgname='season_otio_revision_immutable' AND NOT tgisinternal
  ) THEN
    RAISE EXCEPTION 'season OTIO revision immutability trigger is missing';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid=table_oid AND conname='season_otio_revision_project_identity_unique'
  ) THEN
    RAISE EXCEPTION 'season OTIO revision project identity constraint is missing';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid=table_oid AND conname='season_otio_revision_sequence_unique'
  ) THEN
    RAISE EXCEPTION 'season OTIO revision sequence uniqueness constraint is missing';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid=table_oid AND conname='season_otio_revision_approval_unique'
  ) THEN
    RAISE EXCEPTION 'season OTIO revision approval uniqueness constraint is missing';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid=table_oid AND conname='season_otio_revision_idempotency_unique'
  ) THEN
    RAISE EXCEPTION 'season OTIO revision idempotency uniqueness constraint is missing';
  END IF;
END $$;
