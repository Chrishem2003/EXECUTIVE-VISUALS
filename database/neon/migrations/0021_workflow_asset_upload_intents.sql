BEGIN;

CREATE TABLE executive_visuals.workflow_asset_upload_intents (
  asset_id uuid PRIMARY KEY,
  owner_id uuid NOT NULL,
  project_id uuid NOT NULL,
  object_path text NOT NULL UNIQUE CHECK (
    char_length(object_path) BETWEEN 1 AND 1024
    AND position(chr(92) in object_path)=0
    AND object_path !~ '(^/|//|(^|/)[.][.]?(/|$))'
  ),
  media_type text NOT NULL CHECK (media_type IN (
    'image/jpeg','image/png','image/webp','image/gif',
    'video/mp4','video/webm','video/quicktime','video/x-matroska',
    'audio/mpeg','audio/wav','audio/x-wav','audio/mp4','audio/ogg',
    'application/pdf','text/plain','text/vtt','application/json'
  )),
  expected_byte_size bigint NOT NULL CHECK (expected_byte_size BETWEEN 1 AND 262144000),
  original_name text NOT NULL CHECK (char_length(original_name) BETWEEN 1 AND 240),
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (
    jsonb_typeof(metadata)='object' AND octet_length(metadata::text)<=8192
  ),
  expected_sha256 text CHECK (expected_sha256 IS NULL OR expected_sha256 ~ '^[a-f0-9]{64}$'),
  state text NOT NULL DEFAULT 'pending' CHECK (state IN ('pending','completed','cancelled','expired')),
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  completed_at timestamptz,
  CHECK (object_path LIKE owner_id::text || '/' || project_id::text || '/' || asset_id::text || '/%'),
  CHECK ((state='completed')=(completed_at IS NOT NULL)),
  CHECK ((state='completed')=(expected_sha256 IS NOT NULL))
);
CREATE INDEX ev_workflow_asset_upload_intents_expiry
  ON executive_visuals.workflow_asset_upload_intents(state,expires_at)
  WHERE state IN ('pending','cancelled','expired');

CREATE OR REPLACE FUNCTION executive_visuals.reserve_workflow_asset_upload_v1(
  p_asset_id uuid,p_owner_id uuid,p_project_id uuid,p_object_path text,p_media_type text,
  p_expected_byte_size bigint,p_original_name text,p_metadata jsonb DEFAULT '{}'::jsonb,p_ttl_seconds integer DEFAULT 300
) RETURNS TABLE(asset_id uuid,object_path text,expires_at timestamptz,replayed boolean)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,executive_visuals,pg_temp
AS $function$
DECLARE v_existing executive_visuals.workflow_asset_upload_intents%ROWTYPE;
  v_inserted integer;
BEGIN
  IF p_asset_id IS NULL OR p_owner_id IS NULL OR p_project_id IS NULL
    OR p_object_path IS NULL OR char_length(p_object_path) NOT BETWEEN 1 AND 1024
    OR p_object_path NOT LIKE p_owner_id::text || '/' || p_project_id::text || '/' || p_asset_id::text || '/%'
    OR p_object_path ~ '(^/|//|(^|/)[.][.]?(/|$))'
    OR position(chr(92) in p_object_path)>0
    OR p_object_path !~ '^[0-9a-fA-F-]{36}/[0-9a-fA-F-]{36}/[0-9a-fA-F-]{36}/[A-Za-z0-9._-]{1,180}$'
    OR p_media_type NOT IN (
      'image/jpeg','image/png','image/webp','image/gif',
      'video/mp4','video/webm','video/quicktime','video/x-matroska',
      'audio/mpeg','audio/wav','audio/x-wav','audio/mp4','audio/ogg',
      'application/pdf','text/plain','text/vtt','application/json'
    )
    OR p_expected_byte_size IS NULL OR p_expected_byte_size NOT BETWEEN 1 AND 262144000
    OR p_original_name IS NULL OR char_length(p_original_name) NOT BETWEEN 1 AND 240
    OR jsonb_typeof(coalesce(p_metadata,'{}'::jsonb))<>'object'
    OR octet_length(coalesce(p_metadata,'{}'::jsonb)::text)>8192
    OR p_ttl_seconds IS NULL OR p_ttl_seconds NOT BETWEEN 30 AND 900 THEN
    RAISE EXCEPTION 'WORKFLOW_ASSET_UPLOAD_ARGUMENTS_INVALID' USING ERRCODE='22023';
  END IF;

  INSERT INTO executive_visuals.workflow_asset_upload_intents(
    asset_id,owner_id,project_id,object_path,media_type,expected_byte_size,original_name,metadata,expires_at
  ) VALUES (
    p_asset_id,p_owner_id,p_project_id,p_object_path,p_media_type,p_expected_byte_size,p_original_name,
    coalesce(p_metadata,'{}'::jsonb),clock_timestamp()+make_interval(secs=>p_ttl_seconds)
  ) ON CONFLICT ON CONSTRAINT workflow_asset_upload_intents_pkey DO NOTHING;
  GET DIAGNOSTICS v_inserted=ROW_COUNT;

  SELECT i.* INTO v_existing FROM executive_visuals.workflow_asset_upload_intents AS i WHERE i.asset_id=p_asset_id FOR UPDATE;
  IF NOT FOUND OR v_existing.owner_id<>p_owner_id OR v_existing.project_id<>p_project_id
    OR v_existing.object_path<>p_object_path OR v_existing.media_type<>p_media_type
    OR v_existing.expected_byte_size<>p_expected_byte_size OR v_existing.original_name<>p_original_name
    OR v_existing.metadata<>coalesce(p_metadata,'{}'::jsonb)
    OR v_existing.state<>'pending' OR v_existing.expires_at<=clock_timestamp() THEN
    RAISE EXCEPTION 'WORKFLOW_ASSET_UPLOAD_IDEMPOTENCY_CONFLICT' USING ERRCODE='23505';
  END IF;
  RETURN QUERY SELECT v_existing.asset_id,v_existing.object_path,v_existing.expires_at,(v_inserted=0);
END;
$function$;

CREATE OR REPLACE FUNCTION executive_visuals.complete_workflow_asset_upload_v1(
  p_asset_id uuid,p_owner_id uuid,p_project_id uuid,p_object_path text,p_media_type text,
  p_byte_size bigint,p_sha256 text,p_original_name text
) RETURNS TABLE(asset_id uuid,replayed boolean)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,executive_visuals,pg_temp
AS $function$
DECLARE v_intent executive_visuals.workflow_asset_upload_intents%ROWTYPE;
  v_asset_id uuid;
  v_replayed boolean;
BEGIN
  IF p_asset_id IS NULL OR p_owner_id IS NULL OR p_project_id IS NULL
    OR p_sha256 IS NULL OR p_sha256 !~ '^[a-f0-9]{64}$' THEN
    RAISE EXCEPTION 'WORKFLOW_ASSET_UPLOAD_COMPLETION_ARGUMENTS_INVALID' USING ERRCODE='22023';
  END IF;
  SELECT i.* INTO v_intent FROM executive_visuals.workflow_asset_upload_intents AS i
    WHERE i.asset_id=p_asset_id AND i.owner_id=p_owner_id AND i.project_id=p_project_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'WORKFLOW_ASSET_UPLOAD_INTENT_NOT_FOUND' USING ERRCODE='P0002'; END IF;
  IF v_intent.object_path<>p_object_path OR v_intent.media_type<>p_media_type
    OR v_intent.expected_byte_size<>p_byte_size OR v_intent.original_name<>p_original_name THEN
    RAISE EXCEPTION 'WORKFLOW_ASSET_UPLOAD_RESERVATION_MISMATCH' USING ERRCODE='23514';
  END IF;
  IF v_intent.state='completed' THEN
    IF v_intent.expected_sha256<>p_sha256 OR NOT EXISTS (
      SELECT 1 FROM executive_visuals.workflow_assets
      WHERE id=p_asset_id AND owner_id=p_owner_id AND project_id=p_project_id
        AND object_path=p_object_path AND sha256=p_sha256 AND state='ready'
    ) THEN
      RAISE EXCEPTION 'WORKFLOW_ASSET_UPLOAD_IDEMPOTENCY_CONFLICT' USING ERRCODE='23505';
    END IF;
    RETURN QUERY SELECT p_asset_id,true;
    RETURN;
  END IF;
  IF v_intent.state<>'pending' OR v_intent.expires_at<=clock_timestamp() THEN
    IF v_intent.state='pending' THEN
      UPDATE executive_visuals.workflow_asset_upload_intents AS i SET state='expired',updated_at=clock_timestamp()
        WHERE i.asset_id=p_asset_id;
    END IF;
    RAISE EXCEPTION 'WORKFLOW_ASSET_UPLOAD_INTENT_EXPIRED' USING ERRCODE='55000';
  END IF;

  SELECT r.asset_id,r.replayed INTO v_asset_id,v_replayed
  FROM executive_visuals.register_workflow_asset_v1(
    p_asset_id,p_owner_id,p_project_id,p_object_path,p_media_type,p_byte_size,p_sha256,p_original_name,v_intent.metadata
  ) r;
  UPDATE executive_visuals.workflow_asset_upload_intents AS i
    SET state='completed',expected_sha256=p_sha256,completed_at=clock_timestamp(),updated_at=clock_timestamp()
    WHERE i.asset_id=p_asset_id;
  RETURN QUERY SELECT v_asset_id,v_replayed;
END;
$function$;

CREATE OR REPLACE FUNCTION executive_visuals.cancel_workflow_asset_upload_v1(
  p_asset_id uuid,p_owner_id uuid,p_project_id uuid
) RETURNS TABLE(object_path text,cancelled boolean,state text)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,executive_visuals,pg_temp
AS $function$
DECLARE v_intent executive_visuals.workflow_asset_upload_intents%ROWTYPE;
BEGIN
  SELECT * INTO v_intent FROM executive_visuals.workflow_asset_upload_intents
    WHERE asset_id=p_asset_id AND owner_id=p_owner_id AND project_id=p_project_id FOR UPDATE;
  IF NOT FOUND THEN RETURN; END IF;
  IF v_intent.state='pending' THEN
    UPDATE executive_visuals.workflow_asset_upload_intents AS i SET state='cancelled',updated_at=clock_timestamp()
      WHERE i.asset_id=p_asset_id;
    RETURN QUERY SELECT v_intent.object_path,true,'cancelled'::text;
    RETURN;
  END IF;
  RETURN QUERY SELECT v_intent.object_path,false,v_intent.state;
END;
$function$;

REVOKE ALL ON executive_visuals.workflow_asset_upload_intents FROM PUBLIC,executive_visuals_api_login;
GRANT USAGE ON SCHEMA executive_visuals TO executive_visuals_api_login;
REVOKE ALL ON FUNCTION executive_visuals.reserve_workflow_asset_upload_v1(uuid,uuid,uuid,text,text,bigint,text,jsonb,integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION executive_visuals.complete_workflow_asset_upload_v1(uuid,uuid,uuid,text,text,bigint,text,text) FROM PUBLIC;
REVOKE ALL ON FUNCTION executive_visuals.cancel_workflow_asset_upload_v1(uuid,uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION executive_visuals.reserve_workflow_asset_upload_v1(uuid,uuid,uuid,text,text,bigint,text,jsonb,integer) TO executive_visuals_api_login;
GRANT EXECUTE ON FUNCTION executive_visuals.complete_workflow_asset_upload_v1(uuid,uuid,uuid,text,text,bigint,text,text) TO executive_visuals_api_login;
GRANT EXECUTE ON FUNCTION executive_visuals.cancel_workflow_asset_upload_v1(uuid,uuid,uuid) TO executive_visuals_api_login;

COMMIT;

    OR p_media_type NOT IN (
      'image/jpeg','image/png','image/webp','image/gif',
      'video/mp4','video/webm','video/quicktime','video/x-matroska',
      'audio/mpeg','audio/wav','audio/x-wav','audio/mp4','audio/ogg',
      'application/pdf','text/plain','text/vtt','application/json'
    )
    OR p_expected_byte_size IS NULL OR p_expected_byte_size NOT BETWEEN 1 AND 262144000
    OR p_original_name IS NULL OR char_length(p_original_name) NOT BETWEEN 1 AND 240
    OR jsonb_typeof(coalesce(p_metadata,'{}'::jsonb))<>'object'
    OR octet_length(coalesce(p_metadata,'{}'::jsonb)::text)>8192
    OR p_ttl_seconds IS NULL OR p_ttl_seconds NOT BETWEEN 30 AND 900 THEN
    RAISE EXCEPTION 'WORKFLOW_ASSET_UPLOAD_ARGUMENTS_INVALID' USING ERRCODE='22023';
  END IF;

  INSERT INTO executive_visuals.workflow_asset_upload_intents(
    asset_id,owner_id,project_id,object_path,media_type,expected_byte_size,original_name,metadata,expires_at
  ) VALUES (
    p_asset_id,p_owner_id,p_project_id,p_object_path,p_media_type,p_expected_byte_size,p_original_name,
    coalesce(p_metadata,'{}'::jsonb),clock_timestamp()+make_interval(secs=>p_ttl_seconds)
  ) ON CONFLICT(asset_id) DO NOTHING;
  GET DIAGNOSTICS v_inserted=ROW_COUNT;

  SELECT * INTO v_existing FROM executive_visuals.workflow_asset_upload_intents WHERE asset_id=p_asset_id FOR UPDATE;
  IF NOT FOUND OR v_existing.owner_id<>p_owner_id OR v_existing.project_id<>p_project_id
    OR v_existing.object_path<>p_object_path OR v_existing.media_type<>p_media_type
    OR v_existing.expected_byte_size<>p_expected_byte_size OR v_existing.original_name<>p_original_name
    OR v_existing.metadata<>coalesce(p_metadata,'{}'::jsonb)
    OR v_existing.state<>'pending' OR v_existing.expires_at<=clock_timestamp() THEN
    RAISE EXCEPTION 'WORKFLOW_ASSET_UPLOAD_IDEMPOTENCY_CONFLICT' USING ERRCODE='23505';
  END IF;
  RETURN QUERY SELECT v_existing.asset_id,v_existing.object_path,v_existing.expires_at,(v_inserted=0);
END;
$function$;

CREATE OR REPLACE FUNCTION executive_visuals.complete_workflow_asset_upload_v1(
  p_asset_id uuid,p_owner_id uuid,p_project_id uuid,p_object_path text,p_media_type text,
  p_byte_size bigint,p_sha256 text,p_original_name text
) RETURNS TABLE(asset_id uuid,replayed boolean)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,executive_visuals,pg_temp
AS $function$
DECLARE v_intent executive_visuals.workflow_asset_upload_intents%ROWTYPE;
  v_asset_id uuid;
  v_replayed boolean;
BEGIN
  IF p_asset_id IS NULL OR p_owner_id IS NULL OR p_project_id IS NULL
    OR p_sha256 IS NULL OR p_sha256 !~ '^[a-f0-9]{64}$' THEN
    RAISE EXCEPTION 'WORKFLOW_ASSET_UPLOAD_COMPLETION_ARGUMENTS_INVALID' USING ERRCODE='22023';
  END IF;
  SELECT * INTO v_intent FROM executive_visuals.workflow_asset_upload_intents
    WHERE asset_id=p_asset_id AND owner_id=p_owner_id AND project_id=p_project_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'WORKFLOW_ASSET_UPLOAD_INTENT_NOT_FOUND' USING ERRCODE='P0002'; END IF;
  IF v_intent.object_path<>p_object_path OR v_intent.media_type<>p_media_type
    OR v_intent.expected_byte_size<>p_byte_size OR v_intent.original_name<>p_original_name THEN
    RAISE EXCEPTION 'WORKFLOW_ASSET_UPLOAD_RESERVATION_MISMATCH' USING ERRCODE='23514';
  END IF;
  IF v_intent.state='completed' THEN
    IF v_intent.expected_sha256<>p_sha256 OR NOT EXISTS (
      SELECT 1 FROM executive_visuals.workflow_assets
      WHERE id=p_asset_id AND owner_id=p_owner_id AND project_id=p_project_id
        AND object_path=p_object_path AND sha256=p_sha256 AND state='ready'
    ) THEN
      RAISE EXCEPTION 'WORKFLOW_ASSET_UPLOAD_IDEMPOTENCY_CONFLICT' USING ERRCODE='23505';
    END IF;
    RETURN QUERY SELECT p_asset_id,true;
    RETURN;
  END IF;
  IF v_intent.state<>'pending' OR v_intent.expires_at<=clock_timestamp() THEN
    IF v_intent.state='pending' THEN
      UPDATE executive_visuals.workflow_asset_upload_intents SET state='expired',updated_at=clock_timestamp()
        WHERE asset_id=p_asset_id;
    END IF;
    RAISE EXCEPTION 'WORKFLOW_ASSET_UPLOAD_INTENT_EXPIRED' USING ERRCODE='55000';
  END IF;

  SELECT r.asset_id,r.replayed INTO v_asset_id,v_replayed
  FROM executive_visuals.register_workflow_asset_v1(
    p_asset_id,p_owner_id,p_project_id,p_object_path,p_media_type,p_byte_size,p_sha256,p_original_name,v_intent.metadata
  ) r;
  UPDATE executive_visuals.workflow_asset_upload_intents
    SET state='completed',expected_sha256=p_sha256,completed_at=clock_timestamp(),updated_at=clock_timestamp()
    WHERE asset_id=p_asset_id;
  RETURN QUERY SELECT v_asset_id,v_replayed;
END;
$function$;

CREATE OR REPLACE FUNCTION executive_visuals.cancel_workflow_asset_upload_v1(
  p_asset_id uuid,p_owner_id uuid,p_project_id uuid
) RETURNS TABLE(object_path text,cancelled boolean,state text)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,executive_visuals,pg_temp
AS $function$
DECLARE v_intent executive_visuals.workflow_asset_upload_intents%ROWTYPE;
BEGIN
  SELECT * INTO v_intent FROM executive_visuals.workflow_asset_upload_intents
    WHERE asset_id=p_asset_id AND owner_id=p_owner_id AND project_id=p_project_id FOR UPDATE;
  IF NOT FOUND THEN RETURN; END IF;
  IF v_intent.state='pending' THEN
    UPDATE executive_visuals.workflow_asset_upload_intents SET state='cancelled',updated_at=clock_timestamp()
      WHERE asset_id=p_asset_id;
    RETURN QUERY SELECT v_intent.object_path,true,'cancelled'::text;
    RETURN;
  END IF;
  RETURN QUERY SELECT v_intent.object_path,false,v_intent.state;
END;
$function$;

REVOKE ALL ON executive_visuals.workflow_asset_upload_intents FROM PUBLIC;
REVOKE ALL ON FUNCTION executive_visuals.reserve_workflow_asset_upload_v1(uuid,uuid,uuid,text,text,bigint,text,jsonb,integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION executive_visuals.complete_workflow_asset_upload_v1(uuid,uuid,uuid,text,text,bigint,text,text) FROM PUBLIC;
REVOKE ALL ON FUNCTION executive_visuals.cancel_workflow_asset_upload_v1(uuid,uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION executive_visuals.reserve_workflow_asset_upload_v1(uuid,uuid,uuid,text,text,bigint,text,jsonb,integer) TO executive_visuals_api_login;
GRANT EXECUTE ON FUNCTION executive_visuals.complete_workflow_asset_upload_v1(uuid,uuid,uuid,text,text,bigint,text,text) TO executive_visuals_api_login;
GRANT EXECUTE ON FUNCTION executive_visuals.cancel_workflow_asset_upload_v1(uuid,uuid,uuid) TO executive_visuals_api_login;

COMMIT;

    OR p_media_type NOT IN (
      'image/jpeg','image/png','image/webp','image/gif',
      'video/mp4','video/webm','video/quicktime','video/x-matroska',
      'audio/mpeg','audio/wav','audio/x-wav','audio/mp4','audio/ogg',
      'application/pdf','text/plain','text/vtt','application/json'
    )
    OR p_expected_byte_size IS NULL OR p_expected_byte_size NOT BETWEEN 1 AND 262144000
    OR p_original_name IS NULL OR char_length(p_original_name) NOT BETWEEN 1 AND 240
    OR jsonb_typeof(coalesce(p_metadata,'{}'::jsonb))<>'object'
    OR octet_length(coalesce(p_metadata,'{}'::jsonb)::text)>8192
    OR p_ttl_seconds IS NULL OR p_ttl_seconds NOT BETWEEN 30 AND 900 THEN
    RAISE EXCEPTION 'WORKFLOW_ASSET_UPLOAD_ARGUMENTS_INVALID' USING ERRCODE='22023';
  END IF;

  INSERT INTO executive_visuals.workflow_asset_upload_intents(
    asset_id,owner_id,project_id,object_path,media_type,expected_byte_size,original_name,metadata,expires_at
  ) VALUES (
    p_asset_id,p_owner_id,p_project_id,p_object_path,p_media_type,p_expected_byte_size,p_original_name,
    coalesce(p_metadata,'{}'::jsonb),clock_timestamp()+make_interval(secs=>p_ttl_seconds)
  ) ON CONFLICT ON CONSTRAINT workflow_asset_upload_intents_pkey DO NOTHING;
  GET DIAGNOSTICS v_inserted=ROW_COUNT;

  SELECT i.* INTO v_existing FROM executive_visuals.workflow_asset_upload_intents AS i WHERE i.asset_id=p_asset_id FOR UPDATE;
  IF NOT FOUND OR v_existing.owner_id<>p_owner_id OR v_existing.project_id<>p_project_id
    OR v_existing.object_path<>p_object_path OR v_existing.media_type<>p_media_type
    OR v_existing.expected_byte_size<>p_expected_byte_size OR v_existing.original_name<>p_original_name
    OR v_existing.metadata<>coalesce(p_metadata,'{}'::jsonb)
    OR v_existing.state<>'pending' OR v_existing.expires_at<=clock_timestamp() THEN
    RAISE EXCEPTION 'WORKFLOW_ASSET_UPLOAD_IDEMPOTENCY_CONFLICT' USING ERRCODE='23505';
  END IF;
  RETURN QUERY SELECT v_existing.asset_id,v_existing.object_path,v_existing.expires_at,(v_inserted=0);
END;
$function$;

CREATE OR REPLACE FUNCTION executive_visuals.complete_workflow_asset_upload_v1(
  p_asset_id uuid,p_owner_id uuid,p_project_id uuid,p_object_path text,p_media_type text,
  p_byte_size bigint,p_sha256 text,p_original_name text
) RETURNS TABLE(asset_id uuid,replayed boolean)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,executive_visuals,pg_temp
AS $function$
DECLARE v_intent executive_visuals.workflow_asset_upload_intents%ROWTYPE;
  v_asset_id uuid;
  v_replayed boolean;
BEGIN
  IF p_asset_id IS NULL OR p_owner_id IS NULL OR p_project_id IS NULL
    OR p_sha256 IS NULL OR p_sha256 !~ '^[a-f0-9]{64}$' THEN
    RAISE EXCEPTION 'WORKFLOW_ASSET_UPLOAD_COMPLETION_ARGUMENTS_INVALID' USING ERRCODE='22023';
  END IF;
  SELECT i.* INTO v_intent FROM executive_visuals.workflow_asset_upload_intents AS i
    WHERE i.asset_id=p_asset_id AND i.owner_id=p_owner_id AND i.project_id=p_project_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'WORKFLOW_ASSET_UPLOAD_INTENT_NOT_FOUND' USING ERRCODE='P0002'; END IF;
  IF v_intent.object_path<>p_object_path OR v_intent.media_type<>p_media_type
    OR v_intent.expected_byte_size<>p_byte_size OR v_intent.original_name<>p_original_name THEN
    RAISE EXCEPTION 'WORKFLOW_ASSET_UPLOAD_RESERVATION_MISMATCH' USING ERRCODE='23514';
  END IF;
  IF v_intent.state='completed' THEN
    IF v_intent.expected_sha256<>p_sha256 OR NOT EXISTS (
      SELECT 1 FROM executive_visuals.workflow_assets
      WHERE id=p_asset_id AND owner_id=p_owner_id AND project_id=p_project_id
        AND object_path=p_object_path AND sha256=p_sha256 AND state='ready'
    ) THEN
      RAISE EXCEPTION 'WORKFLOW_ASSET_UPLOAD_IDEMPOTENCY_CONFLICT' USING ERRCODE='23505';
    END IF;
    RETURN QUERY SELECT p_asset_id,true;
    RETURN;
  END IF;
  IF v_intent.state<>'pending' OR v_intent.expires_at<=clock_timestamp() THEN
    IF v_intent.state='pending' THEN
      UPDATE executive_visuals.workflow_asset_upload_intents AS i SET state='expired',updated_at=clock_timestamp()
        WHERE i.asset_id=p_asset_id;
    END IF;
    RAISE EXCEPTION 'WORKFLOW_ASSET_UPLOAD_INTENT_EXPIRED' USING ERRCODE='55000';
  END IF;

  SELECT r.asset_id,r.replayed INTO v_asset_id,v_replayed
  FROM executive_visuals.register_workflow_asset_v1(
    p_asset_id,p_owner_id,p_project_id,p_object_path,p_media_type,p_byte_size,p_sha256,p_original_name,v_intent.metadata
  ) r;
  UPDATE executive_visuals.workflow_asset_upload_intents AS i
    SET state='completed',expected_sha256=p_sha256,completed_at=clock_timestamp(),updated_at=clock_timestamp()
    WHERE i.asset_id=p_asset_id;
  RETURN QUERY SELECT v_asset_id,v_replayed;
END;
$function$;

CREATE OR REPLACE FUNCTION executive_visuals.cancel_workflow_asset_upload_v1(
  p_asset_id uuid,p_owner_id uuid,p_project_id uuid
) RETURNS TABLE(object_path text,cancelled boolean,state text)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,executive_visuals,pg_temp
AS $function$
DECLARE v_intent executive_visuals.workflow_asset_upload_intents%ROWTYPE;
BEGIN
  SELECT * INTO v_intent FROM executive_visuals.workflow_asset_upload_intents
    WHERE asset_id=p_asset_id AND owner_id=p_owner_id AND project_id=p_project_id FOR UPDATE;
  IF NOT FOUND THEN RETURN; END IF;
  IF v_intent.state='pending' THEN
    UPDATE executive_visuals.workflow_asset_upload_intents AS i SET state='cancelled',updated_at=clock_timestamp()
      WHERE i.asset_id=p_asset_id;
    RETURN QUERY SELECT v_intent.object_path,true,'cancelled'::text;
    RETURN;
  END IF;
  RETURN QUERY SELECT v_intent.object_path,false,v_intent.state;
END;
$function$;

REVOKE ALL ON executive_visuals.workflow_asset_upload_intents FROM PUBLIC,executive_visuals_api_login;
GRANT USAGE ON SCHEMA executive_visuals TO executive_visuals_api_login;
REVOKE ALL ON FUNCTION executive_visuals.reserve_workflow_asset_upload_v1(uuid,uuid,uuid,text,text,bigint,text,jsonb,integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION executive_visuals.complete_workflow_asset_upload_v1(uuid,uuid,uuid,text,text,bigint,text,text) FROM PUBLIC;
REVOKE ALL ON FUNCTION executive_visuals.cancel_workflow_asset_upload_v1(uuid,uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION executive_visuals.reserve_workflow_asset_upload_v1(uuid,uuid,uuid,text,text,bigint,text,jsonb,integer) TO executive_visuals_api_login;
GRANT EXECUTE ON FUNCTION executive_visuals.complete_workflow_asset_upload_v1(uuid,uuid,uuid,text,text,bigint,text,text) TO executive_visuals_api_login;
GRANT EXECUTE ON FUNCTION executive_visuals.cancel_workflow_asset_upload_v1(uuid,uuid,uuid) TO executive_visuals_api_login;

COMMIT;

    OR p_media_type NOT IN (
      'image/jpeg','image/png','image/webp','image/gif',
      'video/mp4','video/webm','video/quicktime','video/x-matroska',
      'audio/mpeg','audio/wav','audio/x-wav','audio/mp4','audio/ogg',
      'application/pdf','text/plain','text/vtt','application/json'
    )
    OR p_expected_byte_size IS NULL OR p_expected_byte_size NOT BETWEEN 1 AND 262144000
    OR p_original_name IS NULL OR char_length(p_original_name) NOT BETWEEN 1 AND 240
    OR jsonb_typeof(coalesce(p_metadata,'{}'::jsonb))<>'object'
    OR octet_length(coalesce(p_metadata,'{}'::jsonb)::text)>8192
    OR p_ttl_seconds IS NULL OR p_ttl_seconds NOT BETWEEN 30 AND 900 THEN
    RAISE EXCEPTION 'WORKFLOW_ASSET_UPLOAD_ARGUMENTS_INVALID' USING ERRCODE='22023';
  END IF;

  INSERT INTO executive_visuals.workflow_asset_upload_intents(
    asset_id,owner_id,project_id,object_path,media_type,expected_byte_size,original_name,metadata,expires_at
  ) VALUES (
    p_asset_id,p_owner_id,p_project_id,p_object_path,p_media_type,p_expected_byte_size,p_original_name,
    coalesce(p_metadata,'{}'::jsonb),clock_timestamp()+make_interval(secs=>p_ttl_seconds)
  ) ON CONFLICT(asset_id) DO NOTHING;
  GET DIAGNOSTICS v_inserted=ROW_COUNT;

  SELECT * INTO v_existing FROM executive_visuals.workflow_asset_upload_intents WHERE asset_id=p_asset_id FOR UPDATE;
  IF NOT FOUND OR v_existing.owner_id<>p_owner_id OR v_existing.project_id<>p_project_id
    OR v_existing.object_path<>p_object_path OR v_existing.media_type<>p_media_type
    OR v_existing.expected_byte_size<>p_expected_byte_size OR v_existing.original_name<>p_original_name
    OR v_existing.metadata<>coalesce(p_metadata,'{}'::jsonb)
    OR v_existing.state<>'pending' OR v_existing.expires_at<=clock_timestamp() THEN
    RAISE EXCEPTION 'WORKFLOW_ASSET_UPLOAD_IDEMPOTENCY_CONFLICT' USING ERRCODE='23505';
  END IF;
  RETURN QUERY SELECT v_existing.asset_id,v_existing.object_path,v_existing.expires_at,(v_inserted=0);
END;
$function$;

CREATE OR REPLACE FUNCTION executive_visuals.complete_workflow_asset_upload_v1(
  p_asset_id uuid,p_owner_id uuid,p_project_id uuid,p_object_path text,p_media_type text,
  p_byte_size bigint,p_sha256 text,p_original_name text
) RETURNS TABLE(asset_id uuid,replayed boolean)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,executive_visuals,pg_temp
AS $function$
DECLARE v_intent executive_visuals.workflow_asset_upload_intents%ROWTYPE;
  v_asset_id uuid;
  v_replayed boolean;
BEGIN
  IF p_asset_id IS NULL OR p_owner_id IS NULL OR p_project_id IS NULL
    OR p_sha256 IS NULL OR p_sha256 !~ '^[a-f0-9]{64}$' THEN
    RAISE EXCEPTION 'WORKFLOW_ASSET_UPLOAD_COMPLETION_ARGUMENTS_INVALID' USING ERRCODE='22023';
  END IF;
  SELECT * INTO v_intent FROM executive_visuals.workflow_asset_upload_intents
    WHERE asset_id=p_asset_id AND owner_id=p_owner_id AND project_id=p_project_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'WORKFLOW_ASSET_UPLOAD_INTENT_NOT_FOUND' USING ERRCODE='P0002'; END IF;
  IF v_intent.object_path<>p_object_path OR v_intent.media_type<>p_media_type
    OR v_intent.expected_byte_size<>p_byte_size OR v_intent.original_name<>p_original_name THEN
    RAISE EXCEPTION 'WORKFLOW_ASSET_UPLOAD_RESERVATION_MISMATCH' USING ERRCODE='23514';
  END IF;
  IF v_intent.state='completed' THEN
    IF v_intent.expected_sha256<>p_sha256 OR NOT EXISTS (
      SELECT 1 FROM executive_visuals.workflow_assets
      WHERE id=p_asset_id AND owner_id=p_owner_id AND project_id=p_project_id
        AND object_path=p_object_path AND sha256=p_sha256 AND state='ready'
    ) THEN
      RAISE EXCEPTION 'WORKFLOW_ASSET_UPLOAD_IDEMPOTENCY_CONFLICT' USING ERRCODE='23505';
    END IF;
    RETURN QUERY SELECT p_asset_id,true;
    RETURN;
  END IF;
  IF v_intent.state<>'pending' OR v_intent.expires_at<=clock_timestamp() THEN
    IF v_intent.state='pending' THEN
      UPDATE executive_visuals.workflow_asset_upload_intents SET state='expired',updated_at=clock_timestamp()
        WHERE asset_id=p_asset_id;
    END IF;
    RAISE EXCEPTION 'WORKFLOW_ASSET_UPLOAD_INTENT_EXPIRED' USING ERRCODE='55000';
  END IF;

  SELECT r.asset_id,r.replayed INTO v_asset_id,v_replayed
  FROM executive_visuals.register_workflow_asset_v1(
    p_asset_id,p_owner_id,p_project_id,p_object_path,p_media_type,p_byte_size,p_sha256,p_original_name,v_intent.metadata
  ) r;
  UPDATE executive_visuals.workflow_asset_upload_intents
    SET state='completed',expected_sha256=p_sha256,completed_at=clock_timestamp(),updated_at=clock_timestamp()
    WHERE asset_id=p_asset_id;
  RETURN QUERY SELECT v_asset_id,v_replayed;
END;
$function$;

CREATE OR REPLACE FUNCTION executive_visuals.cancel_workflow_asset_upload_v1(
  p_asset_id uuid,p_owner_id uuid,p_project_id uuid
) RETURNS TABLE(object_path text,cancelled boolean,state text)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,executive_visuals,pg_temp
AS $function$
DECLARE v_intent executive_visuals.workflow_asset_upload_intents%ROWTYPE;
BEGIN
  SELECT * INTO v_intent FROM executive_visuals.workflow_asset_upload_intents
    WHERE asset_id=p_asset_id AND owner_id=p_owner_id AND project_id=p_project_id FOR UPDATE;
  IF NOT FOUND THEN RETURN; END IF;
  IF v_intent.state='pending' THEN
    UPDATE executive_visuals.workflow_asset_upload_intents SET state='cancelled',updated_at=clock_timestamp()
      WHERE asset_id=p_asset_id;
    RETURN QUERY SELECT v_intent.object_path,true,'cancelled'::text;
    RETURN;
  END IF;
  RETURN QUERY SELECT v_intent.object_path,false,v_intent.state;
END;
$function$;

REVOKE ALL ON executive_visuals.workflow_asset_upload_intents FROM PUBLIC;
REVOKE ALL ON FUNCTION executive_visuals.reserve_workflow_asset_upload_v1(uuid,uuid,uuid,text,text,bigint,text,jsonb,integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION executive_visuals.complete_workflow_asset_upload_v1(uuid,uuid,uuid,text,text,bigint,text,text) FROM PUBLIC;
REVOKE ALL ON FUNCTION executive_visuals.cancel_workflow_asset_upload_v1(uuid,uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION executive_visuals.reserve_workflow_asset_upload_v1(uuid,uuid,uuid,text,text,bigint,text,jsonb,integer) TO executive_visuals_api_login;
GRANT EXECUTE ON FUNCTION executive_visuals.complete_workflow_asset_upload_v1(uuid,uuid,uuid,text,text,bigint,text,text) TO executive_visuals_api_login;
GRANT EXECUTE ON FUNCTION executive_visuals.cancel_workflow_asset_upload_v1(uuid,uuid,uuid) TO executive_visuals_api_login;

COMMIT;
