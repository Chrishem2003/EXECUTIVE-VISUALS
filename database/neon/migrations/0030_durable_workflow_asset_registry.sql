BEGIN;

-- Durable metadata for private objects referenced by Neon workflow executions.
-- Objects are uploaded and byte-verified before this registry accepts them.
CREATE TABLE IF NOT EXISTS executive_visuals.workflow_assets (
  id uuid PRIMARY KEY,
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
  byte_size bigint NOT NULL CHECK (byte_size BETWEEN 1 AND 262144000),
  sha256 text NOT NULL CHECK (sha256 ~ '^[a-f0-9]{64}$'),
  original_name text NOT NULL CHECK (char_length(original_name) BETWEEN 1 AND 240),
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (
    jsonb_typeof(metadata)='object' AND octet_length(metadata::text)<=8192
  ),
  state text NOT NULL DEFAULT 'ready' CHECK (state IN ('ready','quarantined','deleted')),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  deleted_at timestamptz,
  CHECK (
    object_path LIKE owner_id::text || '/' || project_id::text || '/' || id::text || '/%'
  ),
  CHECK ((state='deleted')=(deleted_at IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS ev_workflow_assets_owner_project_created
  ON executive_visuals.workflow_assets(owner_id,project_id,created_at DESC)
  WHERE state='ready';

-- Application and worker roles must use the narrowly scoped RPCs below.
REVOKE ALL ON TABLE executive_visuals.workflow_assets FROM PUBLIC, executive_visuals_api_login, executive_visuals_worker_login;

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
      'audio/mpeg','audio/wav','audio/x-wav','audio/mp4','audio/ogg',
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

CREATE OR REPLACE FUNCTION executive_visuals.get_workflow_asset_v1(
  p_asset_id uuid,p_owner_id uuid,p_project_id uuid
)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path=pg_catalog,executive_visuals,pg_temp
AS $function$
  SELECT jsonb_build_object(
    'id',a.id,'ownerId',a.owner_id,'projectId',a.project_id,
    'objectPath',a.object_path,'mediaType',a.media_type,'byteSize',a.byte_size,
    'sha256',a.sha256,'originalName',a.original_name,'metadata',a.metadata,
    'state',a.state,'createdAt',a.created_at
  )
  FROM executive_visuals.workflow_assets a
  WHERE a.id=p_asset_id AND a.owner_id=p_owner_id AND a.project_id=p_project_id AND a.state='ready';
$function$;

CREATE OR REPLACE FUNCTION executive_visuals.quarantine_workflow_asset_v1(
  p_asset_id uuid,p_owner_id uuid,p_project_id uuid,p_reason text
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path=pg_catalog,executive_visuals,pg_temp
AS $function$
BEGIN
  IF p_reason IS NULL OR char_length(btrim(p_reason)) NOT BETWEEN 1 AND 240 THEN
    RAISE EXCEPTION 'WORKFLOW_ASSET_REASON_INVALID' USING ERRCODE='22023';
  END IF;
  UPDATE executive_visuals.workflow_assets
    SET state='quarantined',updated_at=clock_timestamp(),metadata=metadata||jsonb_build_object('quarantineReason',p_reason)
  WHERE id=p_asset_id AND owner_id=p_owner_id AND project_id=p_project_id AND state='ready';
  RETURN FOUND;
END;
$function$;

REVOKE ALL ON FUNCTION executive_visuals.register_workflow_asset_v1(uuid,uuid,uuid,text,text,bigint,text,text,jsonb) FROM PUBLIC;
REVOKE ALL ON FUNCTION executive_visuals.get_workflow_asset_v1(uuid,uuid,uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION executive_visuals.quarantine_workflow_asset_v1(uuid,uuid,uuid,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION executive_visuals.register_workflow_asset_v1(uuid,uuid,uuid,text,text,bigint,text,text,jsonb) TO executive_visuals_api_login;
GRANT EXECUTE ON FUNCTION executive_visuals.get_workflow_asset_v1(uuid,uuid,uuid) TO executive_visuals_api_login,executive_visuals_worker_login;
GRANT EXECUTE ON FUNCTION executive_visuals.quarantine_workflow_asset_v1(uuid,uuid,uuid,text) TO executive_visuals_worker_login;

COMMIT;
