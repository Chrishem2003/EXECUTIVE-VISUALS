-- Batch 456: extend the canonical workflow asset upload/registry contract for FLAC.
-- Reuses the existing workflow_assets and workflow_asset_upload_intents tables and v1 RPC identities.
-- No parallel upload reservation table or duplicate RPC is introduced.
BEGIN;

ALTER TABLE executive_visuals.workflow_assets
  DROP CONSTRAINT IF EXISTS workflow_assets_media_type_check;
ALTER TABLE executive_visuals.workflow_assets
  ADD CONSTRAINT workflow_assets_media_type_check CHECK (media_type IN (
    'image/jpeg','image/png','image/webp','image/gif',
    'video/mp4','video/webm','video/quicktime','video/x-matroska',
    'audio/mpeg','audio/wav','audio/x-wav','audio/mp4','audio/ogg','audio/flac',
    'application/pdf','text/plain','text/vtt','application/json'
  ));

ALTER TABLE executive_visuals.workflow_asset_upload_intents
  DROP CONSTRAINT IF EXISTS workflow_asset_upload_intents_media_type_check;
ALTER TABLE executive_visuals.workflow_asset_upload_intents
  ADD CONSTRAINT workflow_asset_upload_intents_media_type_check CHECK (media_type IN (
    'image/jpeg','image/png','image/webp','image/gif',
    'video/mp4','video/webm','video/quicktime','video/x-matroska',
    'audio/mpeg','audio/wav','audio/x-wav','audio/mp4','audio/ogg','audio/flac',
    'application/pdf','text/plain','text/vtt','application/json'
  ));

CREATE OR REPLACE FUNCTION executive_visuals.register_workflow_asset_v1(
  p_asset_id uuid,p_owner_id uuid,p_project_id uuid,p_object_path text,
  p_media_type text,p_byte_size bigint,p_sha256 text,p_original_name text,p_metadata jsonb DEFAULT '{}'::jsonb
)
RETURNS TABLE(asset_id uuid,replayed boolean)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path=pg_catalog,executive_visuals,pg_temp
AS $function$
DECLARE v_existing executive_visuals.workflow_assets%ROWTYPE;
  v_inserted integer;
BEGIN
  IF p_asset_id IS NULL OR p_owner_id IS NULL OR p_project_id IS NULL
    OR p_object_path IS NULL OR char_length(p_object_path) NOT BETWEEN 1 AND 1024
    OR p_object_path NOT LIKE p_owner_id::text || '/' || p_project_id::text || '/' || p_asset_id::text || '/%'
    OR p_media_type NOT IN (
      'image/jpeg','image/png','image/webp','image/gif',
      'video/mp4','video/webm','video/quicktime','video/x-matroska',
      'audio/mpeg','audio/wav','audio/x-wav','audio/mp4','audio/ogg','audio/flac',
      'application/pdf','text/plain','text/vtt','application/json'
    )
    OR p_byte_size IS NULL OR p_byte_size NOT BETWEEN 1 AND 262144000
    OR p_sha256 IS NULL OR p_sha256 !~ '^[a-f0-9]{64}$'
    OR p_original_name IS NULL OR char_length(p_original_name) NOT BETWEEN 1 AND 240
    OR jsonb_typeof(coalesce(p_metadata,'{}'::jsonb))<>'object'
    OR octet_length(coalesce(p_metadata,'{}'::jsonb)::text)>8192 THEN
    RAISE EXCEPTION 'WORKFLOW_ASSET_INPUT_INVALID' USING ERRCODE='22023';
  END IF;

  INSERT INTO executive_visuals.workflow_assets(
    id,owner_id,project_id,object_path,media_type,byte_size,sha256,original_name,metadata
  ) VALUES (
    p_asset_id,p_owner_id,p_project_id,p_object_path,p_media_type,p_byte_size,p_sha256,p_original_name,coalesce(p_metadata,'{}'::jsonb)
  ) ON CONFLICT(id) DO NOTHING;
  GET DIAGNOSTICS v_inserted = ROW_COUNT;

  SELECT * INTO v_existing FROM executive_visuals.workflow_assets WHERE id=p_asset_id FOR UPDATE;
  IF NOT FOUND OR v_existing.owner_id<>p_owner_id OR v_existing.project_id<>p_project_id
    OR v_existing.object_path<>p_object_path OR v_existing.media_type<>p_media_type
    OR v_existing.byte_size<>p_byte_size OR v_existing.sha256<>p_sha256
    OR v_existing.original_name<>p_original_name OR v_existing.state<>'ready' THEN
    RAISE EXCEPTION 'WORKFLOW_ASSET_IDEMPOTENCY_CONFLICT' USING ERRCODE='23505';
  END IF;
  RETURN QUERY SELECT v_existing.id,(v_inserted=0);
END;
$function$;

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
      'audio/mpeg','audio/wav','audio/x-wav','audio/mp4','audio/ogg','audio/flac',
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

COMMIT;
