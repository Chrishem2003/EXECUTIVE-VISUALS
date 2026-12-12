-- Batch 393: durable workflow asset upload reservations and FLAC support for ElevenLabs dubbing.
-- Source-controlled only. Do not apply without explicit isolated-staging approval.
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

CREATE OR REPLACE FUNCTION executive_visuals.register_workflow_asset_v1(
 p_asset_id uuid,p_owner_id uuid,p_project_id uuid,p_object_path text,
 p_media_type text,p_byte_size bigint,p_sha256 text,p_original_name text,p_metadata jsonb DEFAULT '{}'::jsonb
) RETURNS TABLE(asset_id uuid,replayed boolean)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,executive_visuals,pg_temp
AS $function$
DECLARE v_existing executive_visuals.workflow_assets%ROWTYPE; v_inserted integer;
BEGIN
 IF p_asset_id IS NULL OR p_owner_id IS NULL OR p_project_id IS NULL
  OR p_object_path IS NULL OR char_length(p_object_path) NOT BETWEEN 1 AND 1024
  OR p_object_path NOT LIKE p_owner_id::text||'/'||p_project_id::text||'/'||p_asset_id::text||'/%'
  OR position(chr(92) in p_object_path)>0 OR p_object_path ~ '(^/|//|(^|/)[.][.]?(/|$))'
  OR p_media_type IS NULL OR p_media_type NOT IN (
   'image/jpeg','image/png','image/webp','image/gif','video/mp4','video/webm','video/quicktime','video/x-matroska',
   'audio/mpeg','audio/wav','audio/x-wav','audio/mp4','audio/ogg','audio/flac','application/pdf','text/plain','text/vtt','application/json')
  OR p_byte_size IS NULL OR p_byte_size NOT BETWEEN 1 AND 262144000
  OR p_sha256 IS NULL OR p_sha256 !~ '^[a-f0-9]{64}$'
  OR p_original_name IS NULL OR char_length(p_original_name) NOT BETWEEN 1 AND 240
  OR jsonb_typeof(coalesce(p_metadata,'{}'::jsonb))<>'object'
  OR octet_length(coalesce(p_metadata,'{}'::jsonb)::text)>8192 THEN
  RAISE EXCEPTION 'WORKFLOW_ASSET_INPUT_INVALID' USING ERRCODE='22023';
 END IF;
 INSERT INTO executive_visuals.workflow_assets(id,owner_id,project_id,object_path,media_type,byte_size,sha256,original_name,metadata)
 VALUES(p_asset_id,p_owner_id,p_project_id,p_object_path,p_media_type,p_byte_size,p_sha256,p_original_name,coalesce(p_metadata,'{}'::jsonb))
 ON CONFLICT(id) DO NOTHING;
 GET DIAGNOSTICS v_inserted=ROW_COUNT;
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

CREATE TABLE executive_visuals.workflow_asset_upload_reservations (
 asset_id uuid PRIMARY KEY,
 owner_id uuid NOT NULL,
 project_id uuid NOT NULL,
 object_path text NOT NULL UNIQUE,
 media_type text NOT NULL CHECK(media_type IN (
  'image/jpeg','image/png','image/webp','image/gif','video/mp4','video/webm','video/quicktime','video/x-matroska',
  'audio/mpeg','audio/wav','audio/x-wav','audio/mp4','audio/ogg','audio/flac','application/pdf','text/plain','text/vtt','application/json')),
 byte_size bigint NOT NULL CHECK(byte_size BETWEEN 1 AND 262144000),
 original_name text NOT NULL CHECK(char_length(original_name) BETWEEN 1 AND 240),
 metadata jsonb NOT NULL DEFAULT '{}'::jsonb CHECK(jsonb_typeof(metadata)='object' AND octet_length(metadata::text)<=8192),
 state text NOT NULL DEFAULT 'reserved' CHECK(state IN ('reserved','completed','cancelled')),
 expires_at timestamptz NOT NULL,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 completed_at timestamptz,
 CHECK(object_path LIKE owner_id::text||'/'||project_id::text||'/'||asset_id::text||'/%'),
 CHECK(position(chr(92) in object_path)=0 AND object_path !~ '(^/|//|(^|/)[.][.]?(/|$))'),
 CHECK((state='completed')=(completed_at IS NOT NULL))
);
CREATE INDEX ev_workflow_asset_upload_reservations_expiry
 ON executive_visuals.workflow_asset_upload_reservations(expires_at) WHERE state='reserved';

CREATE OR REPLACE FUNCTION executive_visuals.reserve_workflow_asset_upload_v1(
 p_asset_id uuid,p_owner_id uuid,p_project_id uuid,p_object_path text,p_media_type text,
 p_byte_size bigint,p_original_name text,p_metadata jsonb DEFAULT '{}'::jsonb,p_ttl_seconds integer DEFAULT 300
) RETURNS TABLE(asset_id uuid,object_path text,expires_at timestamptz,replayed boolean)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,executive_visuals,pg_temp
AS $function$
DECLARE v_existing executive_visuals.workflow_asset_upload_reservations%ROWTYPE; v_inserted integer;
BEGIN
 IF p_asset_id IS NULL OR p_owner_id IS NULL OR p_project_id IS NULL
  OR p_object_path IS NULL OR char_length(p_object_path) NOT BETWEEN 1 AND 1024
  OR p_object_path NOT LIKE p_owner_id::text||'/'||p_project_id::text||'/'||p_asset_id::text||'/%'
  OR position(chr(92) in p_object_path)>0 OR p_object_path ~ '(^/|//|(^|/)[.][.]?(/|$))'
  OR p_media_type IS NULL OR p_media_type NOT IN (
   'image/jpeg','image/png','image/webp','image/gif','video/mp4','video/webm','video/quicktime','video/x-matroska',
   'audio/mpeg','audio/wav','audio/x-wav','audio/mp4','audio/ogg','audio/flac','application/pdf','text/plain','text/vtt','application/json')
  OR p_byte_size IS NULL OR p_byte_size NOT BETWEEN 1 AND 262144000
  OR p_original_name IS NULL OR char_length(p_original_name) NOT BETWEEN 1 AND 240
  OR jsonb_typeof(coalesce(p_metadata,'{}'::jsonb))<>'object' OR octet_length(coalesce(p_metadata,'{}'::jsonb)::text)>8192
  OR p_ttl_seconds IS NULL OR p_ttl_seconds NOT BETWEEN 30 AND 900 THEN
  RAISE EXCEPTION 'WORKFLOW_ASSET_UPLOAD_RESERVATION_INVALID' USING ERRCODE='22023';
 END IF;
 INSERT INTO executive_visuals.workflow_asset_upload_reservations(
  asset_id,owner_id,project_id,object_path,media_type,byte_size,original_name,metadata,expires_at
 ) VALUES(p_asset_id,p_owner_id,p_project_id,p_object_path,p_media_type,p_byte_size,p_original_name,
  coalesce(p_metadata,'{}'::jsonb),clock_timestamp()+make_interval(secs=>p_ttl_seconds))
 ON CONFLICT(asset_id) DO NOTHING;
 GET DIAGNOSTICS v_inserted=ROW_COUNT;
 SELECT * INTO v_existing FROM executive_visuals.workflow_asset_upload_reservations WHERE asset_id=p_asset_id FOR UPDATE;
 IF NOT FOUND OR v_existing.owner_id<>p_owner_id OR v_existing.project_id<>p_project_id
  OR v_existing.object_path<>p_object_path OR v_existing.media_type<>p_media_type
  OR v_existing.byte_size<>p_byte_size OR v_existing.original_name<>p_original_name
  OR v_existing.metadata<>coalesce(p_metadata,'{}'::jsonb) OR v_existing.state<>'reserved' THEN
  RAISE EXCEPTION 'WORKFLOW_ASSET_UPLOAD_IDEMPOTENCY_CONFLICT' USING ERRCODE='23505';
 END IF;
 IF v_existing.expires_at<=clock_timestamp() THEN
  UPDATE executive_visuals.workflow_asset_upload_reservations SET expires_at=clock_timestamp()+make_interval(secs=>p_ttl_seconds),updated_at=clock_timestamp()
  WHERE asset_id=p_asset_id RETURNING * INTO v_existing;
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
DECLARE v_reservation executive_visuals.workflow_asset_upload_reservations%ROWTYPE;
 v_asset_id uuid; v_replayed boolean; v_inserted integer;
BEGIN
 SELECT * INTO v_reservation FROM executive_visuals.workflow_asset_upload_reservations
 WHERE asset_id=p_asset_id AND owner_id=p_owner_id AND project_id=p_project_id FOR UPDATE;
 IF NOT FOUND OR v_reservation.object_path<>p_object_path OR v_reservation.media_type<>p_media_type
  OR v_reservation.byte_size<>p_byte_size OR v_reservation.original_name<>p_original_name
  OR v_reservation.state='cancelled' THEN
  RAISE EXCEPTION 'WORKFLOW_ASSET_UPLOAD_RESERVATION_NOT_FOUND' USING ERRCODE='P0002';
 END IF;
 IF v_reservation.state='completed' THEN
  SELECT a.id INTO v_asset_id FROM executive_visuals.workflow_assets a
  WHERE a.id=p_asset_id AND a.owner_id=p_owner_id AND a.project_id=p_project_id
   AND a.object_path=p_object_path AND a.media_type=p_media_type AND a.byte_size=p_byte_size
   AND a.sha256=p_sha256 AND a.original_name=p_original_name AND a.state='ready';
  IF v_asset_id IS NULL THEN RAISE EXCEPTION 'WORKFLOW_ASSET_UPLOAD_COMPLETION_CONFLICT' USING ERRCODE='23505'; END IF;
  RETURN QUERY SELECT v_asset_id,true; RETURN;
 END IF;
 SELECT r.asset_id,r.replayed INTO v_asset_id,v_replayed
 FROM executive_visuals.register_workflow_asset_v1(p_asset_id,p_owner_id,p_project_id,p_object_path,p_media_type,p_byte_size,p_sha256,p_original_name,v_reservation.metadata) r;
 UPDATE executive_visuals.workflow_asset_upload_reservations SET state='completed',completed_at=clock_timestamp(),updated_at=clock_timestamp()
 WHERE asset_id=p_asset_id;
 RETURN QUERY SELECT v_asset_id,v_replayed;
END;
$function$;

CREATE OR REPLACE FUNCTION executive_visuals.cancel_workflow_asset_upload_v1(
 p_asset_id uuid,p_owner_id uuid,p_project_id uuid
) RETURNS TABLE(cancelled boolean,object_path text,state text)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,executive_visuals,pg_temp
AS $function$
DECLARE v_row executive_visuals.workflow_asset_upload_reservations%ROWTYPE; v_cancelled boolean:=false;
BEGIN
 SELECT * INTO v_row FROM executive_visuals.workflow_asset_upload_reservations
 WHERE asset_id=p_asset_id AND owner_id=p_owner_id AND project_id=p_project_id FOR UPDATE;
 IF NOT FOUND THEN RETURN; END IF;
 IF v_row.state='reserved' THEN
  UPDATE executive_visuals.workflow_asset_upload_reservations SET state='cancelled',updated_at=clock_timestamp()
  WHERE asset_id=p_asset_id;
  v_cancelled:=true; v_row.state:='cancelled';
 END IF;
 RETURN QUERY SELECT v_cancelled,v_row.object_path,v_row.state;
END;
$function$;

REVOKE ALL ON executive_visuals.workflow_asset_upload_reservations FROM PUBLIC,executive_visuals_api_login,executive_visuals_worker_login;
REVOKE ALL ON FUNCTION executive_visuals.register_workflow_asset_v1(uuid,uuid,uuid,text,text,bigint,text,text,jsonb) FROM PUBLIC;
REVOKE ALL ON FUNCTION executive_visuals.reserve_workflow_asset_upload_v1(uuid,uuid,uuid,text,text,bigint,text,jsonb,integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION executive_visuals.complete_workflow_asset_upload_v1(uuid,uuid,uuid,text,text,bigint,text,text) FROM PUBLIC;
REVOKE ALL ON FUNCTION executive_visuals.cancel_workflow_asset_upload_v1(uuid,uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION executive_visuals.register_workflow_asset_v1(uuid,uuid,uuid,text,text,bigint,text,text,jsonb) TO executive_visuals_api_login;
GRANT EXECUTE ON FUNCTION executive_visuals.reserve_workflow_asset_upload_v1(uuid,uuid,uuid,text,text,bigint,text,jsonb,integer) TO executive_visuals_api_login;
GRANT EXECUTE ON FUNCTION executive_visuals.complete_workflow_asset_upload_v1(uuid,uuid,uuid,text,text,bigint,text,text) TO executive_visuals_api_login;
GRANT EXECUTE ON FUNCTION executive_visuals.cancel_workflow_asset_upload_v1(uuid,uuid,uuid) TO executive_visuals_api_login;

COMMIT;
