BEGIN;

CREATE OR REPLACE FUNCTION executive_visuals.create_evidence_record_v1(
  p_id uuid,
  p_owner_id uuid,
  p_project_id uuid,
  p_source_asset_id uuid,
  p_source_sha256 text,
  p_target_type text,
  p_target_id text,
  p_evidence_kind text,
  p_claim text,
  p_method text,
  p_source_ref text,
  p_observed_at timestamptz,
  p_note text
)
RETURNS SETOF executive_visuals.evidence_records
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, executive_visuals
AS $function$
DECLARE
  v_asset executive_visuals.assets%ROWTYPE;
  v_existing executive_visuals.evidence_records%ROWTYPE;
  v_created executive_visuals.evidence_records%ROWTYPE;
BEGIN
  IF p_id IS NULL OR p_owner_id IS NULL OR p_source_asset_id IS NULL
    OR p_source_sha256 IS NULL OR p_source_sha256 !~ '^[a-f0-9]{64}
    RAISE EXCEPTION 'EVIDENCE_INPUT_INVALID' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_existing
  FROM executive_visuals.evidence_records
  WHERE id = p_id
  FOR UPDATE;

  IF FOUND THEN
    IF v_existing.owner_id IS DISTINCT FROM p_owner_id
      OR v_existing.project_id IS DISTINCT FROM p_project_id
      OR v_existing.source_asset_id IS DISTINCT FROM p_source_asset_id
      OR v_existing.source_sha256 IS DISTINCT FROM lower(p_source_sha256)
      OR v_existing.target_type IS DISTINCT FROM p_target_type
      OR v_existing.target_id IS DISTINCT FROM btrim(p_target_id)
      OR v_existing.evidence_kind IS DISTINCT FROM p_evidence_kind
      OR v_existing.claim IS DISTINCT FROM btrim(p_claim)
      OR v_existing.method IS DISTINCT FROM coalesce(p_method,'')
      OR v_existing.source_ref IS DISTINCT FROM coalesce(p_source_ref,'')
      OR v_existing.observed_at IS DISTINCT FROM p_observed_at
      OR v_existing.note IS DISTINCT FROM coalesce(p_note,'') THEN
      RAISE EXCEPTION 'EVIDENCE_IDEMPOTENCY_CONFLICT' USING ERRCODE = '23505';
    END IF;
    RETURN NEXT v_existing;
    RETURN;
  END IF;

  SELECT * INTO v_asset
  FROM executive_visuals.assets
  WHERE id = p_source_asset_id
    AND deleted_at IS NULL
  FOR SHARE;

  IF NOT FOUND
    OR v_asset.sha256 IS DISTINCT FROM lower(p_source_sha256)
    OR v_asset.project_id IS DISTINCT FROM p_project_id THEN
    RAISE EXCEPTION 'EVIDENCE_SOURCE_ASSET_INVALID' USING ERRCODE = '23503';
  END IF;

  IF p_project_id IS NULL THEN
    IF v_asset.owner_id IS DISTINCT FROM p_owner_id THEN
      RAISE EXCEPTION 'EVIDENCE_ACCESS_DENIED' USING ERRCODE = '42501';
    END IF;
  ELSIF NOT EXISTS (
    SELECT 1
    FROM executive_visuals.projects p
    WHERE p.id = p_project_id
      AND p.archived_at IS NULL
      AND (
        p.owner_id = p_owner_id
        OR EXISTS (
          SELECT 1
          FROM executive_visuals.project_members pm
          WHERE pm.project_id = p.id
            AND pm.member_id = p_owner_id
            AND pm.role = 'editor'
        )
      )
  ) THEN
    RAISE EXCEPTION 'EVIDENCE_ACCESS_DENIED' USING ERRCODE = '42501';
  END IF;

  INSERT INTO executive_visuals.evidence_records (
    id, owner_id, project_id, source_asset_id, source_sha256, target_type,
    target_id, evidence_kind, claim, method, source_ref, observed_at, note
  ) VALUES (
    p_id, p_owner_id, p_project_id, p_source_asset_id, lower(p_source_sha256),
    p_target_type, btrim(p_target_id), p_evidence_kind, btrim(p_claim),
    coalesce(p_method,''), coalesce(p_source_ref,''), p_observed_at, coalesce(p_note,'')
  )
  RETURNING * INTO v_created;

  INSERT INTO executive_visuals.evidence_record_events(evidence_id,actor_id,event_type,details)
  VALUES (
    p_id, p_owner_id, 'submitted',
    jsonb_build_object('sourceSha256',lower(p_source_sha256),'targetType',p_target_type,'targetId',btrim(p_target_id),'kind',p_evidence_kind)
  );

  RETURN NEXT v_created;
END;
$function$;

CREATE OR REPLACE FUNCTION executive_visuals.review_evidence_record_v1(
  p_evidence_id uuid,
  p_reviewer_id uuid,
  p_status text,
  p_review_note text
)
RETURNS SETOF executive_visuals.evidence_records
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, executive_visuals
AS $function$
DECLARE
  v_record executive_visuals.evidence_records%ROWTYPE;
  v_updated executive_visuals.evidence_records%ROWTYPE;
BEGIN
  IF p_evidence_id IS NULL OR p_reviewer_id IS NULL
    OR p_status IS NULL OR p_status NOT IN ('needs_review','verified','rejected')
    OR char_length(coalesce(btrim(p_review_note),'')) < 8
    OR char_length(coalesce(p_review_note,'')) > 2000 THEN
    RAISE EXCEPTION 'EVIDENCE_REVIEW_INPUT_INVALID' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_record
  FROM executive_visuals.evidence_records
  WHERE id = p_evidence_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'EVIDENCE_NOT_FOUND' USING ERRCODE = 'P0002';
  END IF;

  IF v_record.status IN ('verified','rejected') THEN
    RAISE EXCEPTION 'EVIDENCE_ALREADY_REVIEWED' USING ERRCODE = '23505';
  END IF;

  IF v_record.project_id IS NULL THEN
    IF v_record.owner_id IS DISTINCT FROM p_reviewer_id THEN
      RAISE EXCEPTION 'EVIDENCE_REVIEW_FORBIDDEN' USING ERRCODE = '42501';
    END IF;
  ELSIF NOT EXISTS (
    SELECT 1
    FROM executive_visuals.projects p
    WHERE p.id = v_record.project_id
      AND p.archived_at IS NULL
      AND (
        p.owner_id = p_reviewer_id
        OR EXISTS (
          SELECT 1
          FROM executive_visuals.project_members pm
          WHERE pm.project_id = p.id
            AND pm.member_id = p_reviewer_id
            AND pm.role IN ('owner','editor','reviewer')
        )
      )
  ) THEN
    RAISE EXCEPTION 'EVIDENCE_REVIEW_FORBIDDEN' USING ERRCODE = '42501';
  END IF;

  UPDATE executive_visuals.evidence_records
  SET status = p_status,
      review_note = btrim(p_review_note),
      reviewed_by = p_reviewer_id,
      reviewed_at = now()
  WHERE id = p_evidence_id
  RETURNING * INTO v_updated;

  INSERT INTO executive_visuals.evidence_record_events(evidence_id,actor_id,event_type,details)
  VALUES (
    p_evidence_id, p_reviewer_id, 'reviewed',
    jsonb_build_object('status',p_status,'reviewNote',btrim(p_review_note))
  );

  RETURN NEXT v_updated;
END;
$function$;

CREATE OR REPLACE FUNCTION executive_visuals.evidence_ledger_readiness_v1()
RETURNS boolean
LANGUAGE sql
SECURITY DEFINER
SET search_path = pg_catalog, executive_visuals
AS $function$
  SELECT to_regprocedure('executive_visuals.create_evidence_record_v1(uuid,uuid,uuid,uuid,text,text,text,text,text,text,text,timestamptz,text)') IS NOT NULL
     AND to_regprocedure('executive_visuals.review_evidence_record_v1(uuid,uuid,text,text)') IS NOT NULL;
$function$;

REVOKE ALL ON FUNCTION executive_visuals.create_evidence_record_v1(uuid,uuid,uuid,uuid,text,text,text,text,text,text,text,timestamptz,text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION executive_visuals.review_evidence_record_v1(uuid,uuid,text,text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION executive_visuals.evidence_ledger_readiness_v1() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION executive_visuals.create_evidence_record_v1(uuid,uuid,uuid,uuid,text,text,text,text,text,text,text,timestamptz,text) TO service_role;
GRANT EXECUTE ON FUNCTION executive_visuals.review_evidence_record_v1(uuid,uuid,text,text) TO service_role;
GRANT EXECUTE ON FUNCTION executive_visuals.evidence_ledger_readiness_v1() TO service_role;

NOTIFY pgrst, 'reload schema';

COMMIT;

    OR p_target_type IS NULL OR p_target_type NOT IN ('project','scene','shot','timeline','asset')
    OR coalesce(btrim(p_target_id),'') = ''
    OR p_evidence_kind IS NULL OR p_evidence_kind !~ '^[a-z][a-z0-9_-]{1,63}
    RAISE EXCEPTION 'EVIDENCE_INPUT_INVALID' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_existing
  FROM executive_visuals.evidence_records
  WHERE id = p_id
  FOR UPDATE;

  IF FOUND THEN
    IF v_existing.owner_id IS DISTINCT FROM p_owner_id
      OR v_existing.project_id IS DISTINCT FROM p_project_id
      OR v_existing.source_asset_id IS DISTINCT FROM p_source_asset_id
      OR v_existing.source_sha256 IS DISTINCT FROM lower(p_source_sha256)
      OR v_existing.target_type IS DISTINCT FROM p_target_type
      OR v_existing.target_id IS DISTINCT FROM btrim(p_target_id)
      OR v_existing.evidence_kind IS DISTINCT FROM p_evidence_kind
      OR v_existing.claim IS DISTINCT FROM btrim(p_claim) THEN
      RAISE EXCEPTION 'EVIDENCE_IDEMPOTENCY_CONFLICT' USING ERRCODE = '23505';
    END IF;
    RETURN NEXT v_existing;
    RETURN;
  END IF;

  SELECT * INTO v_asset
  FROM executive_visuals.assets
  WHERE id = p_source_asset_id
    AND deleted_at IS NULL
  FOR SHARE;

  IF NOT FOUND
    OR v_asset.sha256 IS DISTINCT FROM lower(p_source_sha256)
    OR v_asset.project_id IS DISTINCT FROM p_project_id THEN
    RAISE EXCEPTION 'EVIDENCE_SOURCE_ASSET_INVALID' USING ERRCODE = '23503';
  END IF;

  IF p_project_id IS NULL THEN
    IF v_asset.owner_id IS DISTINCT FROM p_owner_id THEN
      RAISE EXCEPTION 'EVIDENCE_ACCESS_DENIED' USING ERRCODE = '42501';
    END IF;
  ELSIF NOT EXISTS (
    SELECT 1
    FROM executive_visuals.projects p
    WHERE p.id = p_project_id
      AND p.archived_at IS NULL
      AND (
        p.owner_id = p_owner_id
        OR EXISTS (
          SELECT 1
          FROM executive_visuals.project_members pm
          WHERE pm.project_id = p.id
            AND pm.member_id = p_owner_id
            AND pm.role = 'editor'
        )
      )
  ) THEN
    RAISE EXCEPTION 'EVIDENCE_ACCESS_DENIED' USING ERRCODE = '42501';
  END IF;

  INSERT INTO executive_visuals.evidence_records (
    id, owner_id, project_id, source_asset_id, source_sha256, target_type,
    target_id, evidence_kind, claim, method, source_ref, observed_at, note
  ) VALUES (
    p_id, p_owner_id, p_project_id, p_source_asset_id, lower(p_source_sha256),
    p_target_type, btrim(p_target_id), p_evidence_kind, btrim(p_claim),
    coalesce(p_method,''), coalesce(p_source_ref,''), p_observed_at, coalesce(p_note,'')
  )
  RETURNING * INTO v_created;

  INSERT INTO executive_visuals.evidence_record_events(evidence_id,actor_id,event_type,details)
  VALUES (
    p_id, p_owner_id, 'submitted',
    jsonb_build_object('sourceSha256',lower(p_source_sha256),'targetType',p_target_type,'targetId',btrim(p_target_id),'kind',p_evidence_kind)
  );

  RETURN NEXT v_created;
END;
$function$;

CREATE OR REPLACE FUNCTION executive_visuals.review_evidence_record_v1(
  p_evidence_id uuid,
  p_reviewer_id uuid,
  p_status text,
  p_review_note text
)
RETURNS SETOF executive_visuals.evidence_records
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, executive_visuals
AS $function$
DECLARE
  v_record executive_visuals.evidence_records%ROWTYPE;
  v_updated executive_visuals.evidence_records%ROWTYPE;
BEGIN
  IF p_evidence_id IS NULL OR p_reviewer_id IS NULL
    OR p_status NOT IN ('needs_review','verified','rejected')
    OR char_length(coalesce(btrim(p_review_note),'')) < 8
    OR char_length(coalesce(p_review_note,'')) > 2000 THEN
    RAISE EXCEPTION 'EVIDENCE_REVIEW_INPUT_INVALID' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_record
  FROM executive_visuals.evidence_records
  WHERE id = p_evidence_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'EVIDENCE_NOT_FOUND' USING ERRCODE = 'P0002';
  END IF;

  IF v_record.status IN ('verified','rejected') THEN
    RAISE EXCEPTION 'EVIDENCE_ALREADY_REVIEWED' USING ERRCODE = '23505';
  END IF;

  IF v_record.project_id IS NULL THEN
    IF v_record.owner_id IS DISTINCT FROM p_reviewer_id THEN
      RAISE EXCEPTION 'EVIDENCE_REVIEW_FORBIDDEN' USING ERRCODE = '42501';
    END IF;
  ELSIF NOT EXISTS (
    SELECT 1
    FROM executive_visuals.projects p
    WHERE p.id = v_record.project_id
      AND p.archived_at IS NULL
      AND (
        p.owner_id = p_reviewer_id
        OR EXISTS (
          SELECT 1
          FROM executive_visuals.project_members pm
          WHERE pm.project_id = p.id
            AND pm.member_id = p_reviewer_id
            AND pm.role IN ('owner','editor','reviewer')
        )
      )
  ) THEN
    RAISE EXCEPTION 'EVIDENCE_REVIEW_FORBIDDEN' USING ERRCODE = '42501';
  END IF;

  UPDATE executive_visuals.evidence_records
  SET status = p_status,
      review_note = btrim(p_review_note),
      reviewed_by = p_reviewer_id,
      reviewed_at = now()
  WHERE id = p_evidence_id
  RETURNING * INTO v_updated;

  INSERT INTO executive_visuals.evidence_record_events(evidence_id,actor_id,event_type,details)
  VALUES (
    p_evidence_id, p_reviewer_id, 'reviewed',
    jsonb_build_object('status',p_status,'reviewNote',btrim(p_review_note))
  );

  RETURN NEXT v_updated;
END;
$function$;

CREATE OR REPLACE FUNCTION executive_visuals.evidence_ledger_readiness_v1()
RETURNS boolean
LANGUAGE sql
SECURITY DEFINER
SET search_path = pg_catalog, executive_visuals
AS $function$
  SELECT to_regprocedure('executive_visuals.create_evidence_record_v1(uuid,uuid,uuid,uuid,text,text,text,text,text,text,text,timestamptz,text)') IS NOT NULL
     AND to_regprocedure('executive_visuals.review_evidence_record_v1(uuid,uuid,text,text)') IS NOT NULL;
$function$;

REVOKE ALL ON FUNCTION executive_visuals.create_evidence_record_v1(uuid,uuid,uuid,uuid,text,text,text,text,text,text,text,timestamptz,text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION executive_visuals.review_evidence_record_v1(uuid,uuid,text,text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION executive_visuals.evidence_ledger_readiness_v1() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION executive_visuals.create_evidence_record_v1(uuid,uuid,uuid,uuid,text,text,text,text,text,text,text,timestamptz,text) TO service_role;
GRANT EXECUTE ON FUNCTION executive_visuals.review_evidence_record_v1(uuid,uuid,text,text) TO service_role;
GRANT EXECUTE ON FUNCTION executive_visuals.evidence_ledger_readiness_v1() TO service_role;

NOTIFY pgrst, 'reload schema';

COMMIT;

    OR char_length(coalesce(btrim(p_claim),'')) < 8
    OR char_length(coalesce(p_claim,'')) > 1200 THEN
    RAISE EXCEPTION 'EVIDENCE_INPUT_INVALID' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_existing
  FROM executive_visuals.evidence_records
  WHERE id = p_id
  FOR UPDATE;

  IF FOUND THEN
    IF v_existing.owner_id IS DISTINCT FROM p_owner_id
      OR v_existing.project_id IS DISTINCT FROM p_project_id
      OR v_existing.source_asset_id IS DISTINCT FROM p_source_asset_id
      OR v_existing.source_sha256 IS DISTINCT FROM lower(p_source_sha256)
      OR v_existing.target_type IS DISTINCT FROM p_target_type
      OR v_existing.target_id IS DISTINCT FROM btrim(p_target_id)
      OR v_existing.evidence_kind IS DISTINCT FROM p_evidence_kind
      OR v_existing.claim IS DISTINCT FROM btrim(p_claim) THEN
      RAISE EXCEPTION 'EVIDENCE_IDEMPOTENCY_CONFLICT' USING ERRCODE = '23505';
    END IF;
    RETURN NEXT v_existing;
    RETURN;
  END IF;

  SELECT * INTO v_asset
  FROM executive_visuals.assets
  WHERE id = p_source_asset_id
    AND deleted_at IS NULL
  FOR SHARE;

  IF NOT FOUND
    OR v_asset.sha256 IS DISTINCT FROM lower(p_source_sha256)
    OR v_asset.project_id IS DISTINCT FROM p_project_id THEN
    RAISE EXCEPTION 'EVIDENCE_SOURCE_ASSET_INVALID' USING ERRCODE = '23503';
  END IF;

  IF p_project_id IS NULL THEN
    IF v_asset.owner_id IS DISTINCT FROM p_owner_id THEN
      RAISE EXCEPTION 'EVIDENCE_ACCESS_DENIED' USING ERRCODE = '42501';
    END IF;
  ELSIF NOT EXISTS (
    SELECT 1
    FROM executive_visuals.projects p
    WHERE p.id = p_project_id
      AND p.archived_at IS NULL
      AND (
        p.owner_id = p_owner_id
        OR EXISTS (
          SELECT 1
          FROM executive_visuals.project_members pm
          WHERE pm.project_id = p.id
            AND pm.member_id = p_owner_id
            AND pm.role = 'editor'
        )
      )
  ) THEN
    RAISE EXCEPTION 'EVIDENCE_ACCESS_DENIED' USING ERRCODE = '42501';
  END IF;

  INSERT INTO executive_visuals.evidence_records (
    id, owner_id, project_id, source_asset_id, source_sha256, target_type,
    target_id, evidence_kind, claim, method, source_ref, observed_at, note
  ) VALUES (
    p_id, p_owner_id, p_project_id, p_source_asset_id, lower(p_source_sha256),
    p_target_type, btrim(p_target_id), p_evidence_kind, btrim(p_claim),
    coalesce(p_method,''), coalesce(p_source_ref,''), p_observed_at, coalesce(p_note,'')
  )
  RETURNING * INTO v_created;

  INSERT INTO executive_visuals.evidence_record_events(evidence_id,actor_id,event_type,details)
  VALUES (
    p_id, p_owner_id, 'submitted',
    jsonb_build_object('sourceSha256',lower(p_source_sha256),'targetType',p_target_type,'targetId',btrim(p_target_id),'kind',p_evidence_kind)
  );

  RETURN NEXT v_created;
END;
$function$;

CREATE OR REPLACE FUNCTION executive_visuals.review_evidence_record_v1(
  p_evidence_id uuid,
  p_reviewer_id uuid,
  p_status text,
  p_review_note text
)
RETURNS SETOF executive_visuals.evidence_records
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, executive_visuals
AS $function$
DECLARE
  v_record executive_visuals.evidence_records%ROWTYPE;
  v_updated executive_visuals.evidence_records%ROWTYPE;
BEGIN
  IF p_evidence_id IS NULL OR p_reviewer_id IS NULL
    OR p_status NOT IN ('needs_review','verified','rejected')
    OR char_length(coalesce(btrim(p_review_note),'')) < 8
    OR char_length(coalesce(p_review_note,'')) > 2000 THEN
    RAISE EXCEPTION 'EVIDENCE_REVIEW_INPUT_INVALID' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_record
  FROM executive_visuals.evidence_records
  WHERE id = p_evidence_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'EVIDENCE_NOT_FOUND' USING ERRCODE = 'P0002';
  END IF;

  IF v_record.status IN ('verified','rejected') THEN
    RAISE EXCEPTION 'EVIDENCE_ALREADY_REVIEWED' USING ERRCODE = '23505';
  END IF;

  IF v_record.project_id IS NULL THEN
    IF v_record.owner_id IS DISTINCT FROM p_reviewer_id THEN
      RAISE EXCEPTION 'EVIDENCE_REVIEW_FORBIDDEN' USING ERRCODE = '42501';
    END IF;
  ELSIF NOT EXISTS (
    SELECT 1
    FROM executive_visuals.projects p
    WHERE p.id = v_record.project_id
      AND p.archived_at IS NULL
      AND (
        p.owner_id = p_reviewer_id
        OR EXISTS (
          SELECT 1
          FROM executive_visuals.project_members pm
          WHERE pm.project_id = p.id
            AND pm.member_id = p_reviewer_id
            AND pm.role IN ('owner','editor','reviewer')
        )
      )
  ) THEN
    RAISE EXCEPTION 'EVIDENCE_REVIEW_FORBIDDEN' USING ERRCODE = '42501';
  END IF;

  UPDATE executive_visuals.evidence_records
  SET status = p_status,
      review_note = btrim(p_review_note),
      reviewed_by = p_reviewer_id,
      reviewed_at = now()
  WHERE id = p_evidence_id
  RETURNING * INTO v_updated;

  INSERT INTO executive_visuals.evidence_record_events(evidence_id,actor_id,event_type,details)
  VALUES (
    p_evidence_id, p_reviewer_id, 'reviewed',
    jsonb_build_object('status',p_status,'reviewNote',btrim(p_review_note))
  );

  RETURN NEXT v_updated;
END;
$function$;

CREATE OR REPLACE FUNCTION executive_visuals.evidence_ledger_readiness_v1()
RETURNS boolean
LANGUAGE sql
SECURITY DEFINER
SET search_path = pg_catalog, executive_visuals
AS $function$
  SELECT to_regprocedure('executive_visuals.create_evidence_record_v1(uuid,uuid,uuid,uuid,text,text,text,text,text,text,text,timestamptz,text)') IS NOT NULL
     AND to_regprocedure('executive_visuals.review_evidence_record_v1(uuid,uuid,text,text)') IS NOT NULL;
$function$;

REVOKE ALL ON FUNCTION executive_visuals.create_evidence_record_v1(uuid,uuid,uuid,uuid,text,text,text,text,text,text,text,timestamptz,text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION executive_visuals.review_evidence_record_v1(uuid,uuid,text,text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION executive_visuals.evidence_ledger_readiness_v1() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION executive_visuals.create_evidence_record_v1(uuid,uuid,uuid,uuid,text,text,text,text,text,text,text,timestamptz,text) TO service_role;
GRANT EXECUTE ON FUNCTION executive_visuals.review_evidence_record_v1(uuid,uuid,text,text) TO service_role;
GRANT EXECUTE ON FUNCTION executive_visuals.evidence_ledger_readiness_v1() TO service_role;

NOTIFY pgrst, 'reload schema';

COMMIT;
