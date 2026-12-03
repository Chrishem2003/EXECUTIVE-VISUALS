BEGIN;

ALTER TABLE executive_visuals.workflow_assets
  ADD COLUMN IF NOT EXISTS derivative_of uuid REFERENCES executive_visuals.workflow_assets(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS workflow_assets_derivative_of_idx
  ON executive_visuals.workflow_assets(derivative_of) WHERE derivative_of IS NOT NULL;

CREATE TABLE IF NOT EXISTS executive_visuals.workflow_asset_media_jobs (
  id uuid PRIMARY KEY,
  owner_id uuid NOT NULL,
  project_id uuid NOT NULL,
  source_asset_id uuid NOT NULL REFERENCES executive_visuals.workflow_assets(id) ON DELETE RESTRICT,
  job_type text NOT NULL CHECK (job_type IN ('media.probe','media.thumbnail','media.audio_extract','media.proxy','media.transcode')),
  input jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(input)='object' AND octet_length(input::text)<=8192),
  idempotency_key text NOT NULL CHECK (length(idempotency_key) BETWEEN 1 AND 128),
  state text NOT NULL DEFAULT 'pending' CHECK (state IN ('pending','leased','succeeded','failed','cancelled')),
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 3),
  lease_owner text,
  lease_token uuid,
  lease_expires_at timestamptz,
  cancel_requested_at timestamptz,
  result jsonb,
  error_code text,
  error_message text,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  completed_at timestamptz,
  UNIQUE(owner_id,idempotency_key),
  CHECK ((state='leased')=(lease_owner IS NOT NULL AND lease_token IS NOT NULL AND lease_expires_at IS NOT NULL)),
  CHECK ((state IN ('succeeded','failed','cancelled'))=(completed_at IS NOT NULL))
);

CREATE INDEX IF NOT EXISTS workflow_asset_media_jobs_claim_idx
  ON executive_visuals.workflow_asset_media_jobs(state,created_at)
  WHERE state IN ('pending','leased');
CREATE INDEX IF NOT EXISTS workflow_asset_media_jobs_project_idx
  ON executive_visuals.workflow_asset_media_jobs(owner_id,project_id,created_at DESC);

CREATE TABLE IF NOT EXISTS executive_visuals.workflow_asset_media_publications (
  job_id uuid NOT NULL REFERENCES executive_visuals.workflow_asset_media_jobs(id) ON DELETE CASCADE,
  publication_key text NOT NULL CHECK (length(publication_key) BETWEEN 1 AND 200),
  owner_id uuid NOT NULL,
  project_id uuid NOT NULL,
  source_asset_id uuid NOT NULL REFERENCES executive_visuals.workflow_assets(id) ON DELETE RESTRICT,
  asset_id uuid NOT NULL UNIQUE,
  object_path text NOT NULL UNIQUE,
  media_type text NOT NULL,
  byte_size bigint NOT NULL CHECK (byte_size BETWEEN 1 AND 262144000),
  sha256 text NOT NULL CHECK (sha256 ~ '^[a-f0-9]{64}$'),
  original_name text NOT NULL CHECK (length(original_name) BETWEEN 1 AND 180),
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(metadata)='object' AND octet_length(metadata::text)<=16384),
  state text NOT NULL DEFAULT 'reserved' CHECK (state IN ('reserved','published')),
  lease_owner text,
  lease_token uuid,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY(job_id,publication_key),
  CHECK ((state='reserved')=(lease_owner IS NOT NULL AND lease_token IS NOT NULL))
);

CREATE TABLE IF NOT EXISTS executive_visuals.workflow_asset_object_cleanup (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id uuid NOT NULL,
  project_id uuid NOT NULL,
  object_path text NOT NULL UNIQUE,
  reason_code text NOT NULL DEFAULT 'ORPHANED_MEDIA_OUTPUT',
  state text NOT NULL DEFAULT 'pending' CHECK (state IN ('pending','leased','retry','completed','exhausted')),
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 100),
  lease_owner text,
  lease_token uuid,
  lease_expires_at timestamptz,
  completed_at timestamptz,
  last_error_code text,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CHECK ((state='leased')=(lease_owner IS NOT NULL AND lease_token IS NOT NULL AND lease_expires_at IS NOT NULL)),
  CHECK ((state='completed')=(completed_at IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS workflow_asset_object_cleanup_claim_idx
  ON executive_visuals.workflow_asset_object_cleanup(state,created_at)
  WHERE state IN ('pending','retry','leased');

CREATE OR REPLACE FUNCTION executive_visuals.get_workflow_asset_v1(
  p_asset_id uuid,p_owner_id uuid,p_project_id uuid
) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path=pg_catalog,executive_visuals,pg_temp
AS $function$
  SELECT jsonb_build_object(
    'id',a.id,'ownerId',a.owner_id,'projectId',a.project_id,'objectPath',a.object_path,
    'mediaType',a.media_type,'byteSize',a.byte_size,'sha256',a.sha256,'originalName',a.original_name,
    'metadata',a.metadata,'state',a.state,'createdAt',a.created_at,'derivativeOf',a.derivative_of
  )
  FROM executive_visuals.workflow_assets a
  WHERE a.id=p_asset_id AND a.owner_id=p_owner_id AND a.project_id=p_project_id AND a.state='ready' AND a.deleted_at IS NULL;
$function$;

CREATE OR REPLACE FUNCTION executive_visuals.enqueue_workflow_asset_media_job_v1(
  p_job_id uuid,p_owner_id uuid,p_project_id uuid,p_source_asset_id uuid,
  p_job_type text,p_input jsonb,p_idempotency_key text
) RETURNS TABLE(job_id uuid,state text,job_type text,created_at timestamptz,replayed boolean)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,executive_visuals,pg_temp
AS $function$
DECLARE v_job executive_visuals.workflow_asset_media_jobs%ROWTYPE;
DECLARE v_inserted integer;
BEGIN
  IF p_job_id IS NULL OR p_owner_id IS NULL OR p_project_id IS NULL OR p_source_asset_id IS NULL
    OR p_job_type NOT IN ('media.probe','media.thumbnail','media.audio_extract','media.proxy','media.transcode')
    OR p_input IS NULL OR jsonb_typeof(p_input)<>'object' OR octet_length(p_input::text)>8192
    OR p_idempotency_key IS NULL OR length(p_idempotency_key) NOT BETWEEN 1 AND 128 THEN
    RAISE EXCEPTION 'WORKFLOW_ASSET_MEDIA_JOB_ARGUMENTS_INVALID' USING ERRCODE='22023';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM executive_visuals.workflow_assets a
    WHERE a.id=p_source_asset_id AND a.owner_id=p_owner_id AND a.project_id=p_project_id
      AND a.state='ready' AND a.deleted_at IS NULL
  ) THEN RAISE EXCEPTION 'WORKFLOW_ASSET_MEDIA_SOURCE_NOT_FOUND' USING ERRCODE='P0002'; END IF;
  INSERT INTO executive_visuals.workflow_asset_media_jobs(id,owner_id,project_id,source_asset_id,job_type,input,idempotency_key)
  VALUES(p_job_id,p_owner_id,p_project_id,p_source_asset_id,p_job_type,p_input,p_idempotency_key)
  ON CONFLICT(owner_id,idempotency_key) DO NOTHING;
  GET DIAGNOSTICS v_inserted=ROW_COUNT;
  SELECT * INTO v_job FROM executive_visuals.workflow_asset_media_jobs
    WHERE owner_id=p_owner_id AND idempotency_key=p_idempotency_key FOR UPDATE;
  IF v_job.id IS NULL OR v_job.project_id<>p_project_id OR v_job.source_asset_id<>p_source_asset_id
    OR v_job.job_type<>p_job_type OR v_job.input<>p_input THEN
    RAISE EXCEPTION 'WORKFLOW_ASSET_MEDIA_IDEMPOTENCY_CONFLICT' USING ERRCODE='23505';
  END IF;
  IF v_inserted=1 AND (SELECT count(*) FROM executive_visuals.workflow_asset_media_jobs
      WHERE owner_id=p_owner_id AND state IN ('pending','leased'))>10 THEN
    RAISE EXCEPTION 'WORKFLOW_ASSET_MEDIA_QUEUE_LIMIT' USING ERRCODE='54000';
  END IF;
  RETURN QUERY SELECT v_job.id,v_job.state,v_job.job_type,v_job.created_at,(v_job.id<>p_job_id);
END;
$function$;


CREATE OR REPLACE FUNCTION executive_visuals.list_workflow_asset_media_jobs_v1(
  p_owner_id uuid,p_project_id uuid,p_limit integer DEFAULT 50
) RETURNS TABLE(
  id uuid,source_asset_id uuid,job_type text,state text,attempts integer,
  result jsonb,error_code text,error_message text,created_at timestamptz,updated_at timestamptz,completed_at timestamptz
)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,executive_visuals,pg_temp
AS $function$
BEGIN
  IF p_owner_id IS NULL OR p_project_id IS NULL OR p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 100 THEN
    RAISE EXCEPTION 'WORKFLOW_ASSET_MEDIA_LIST_ARGUMENTS_INVALID' USING ERRCODE='22023';
  END IF;
  RETURN QUERY SELECT j.id,j.source_asset_id,j.job_type,j.state,j.attempts,j.result,j.error_code,j.error_message,j.created_at,j.updated_at,j.completed_at
    FROM executive_visuals.workflow_asset_media_jobs j
    WHERE j.owner_id=p_owner_id AND j.project_id=p_project_id
    ORDER BY j.created_at DESC,j.id DESC LIMIT p_limit;
END;
$function$;

CREATE OR REPLACE FUNCTION executive_visuals.claim_workflow_asset_media_job_v1(
  p_worker_id text,p_lease_seconds integer DEFAULT 90
) RETURNS TABLE(
  id uuid,owner_id uuid,project_id uuid,job_type text,input jsonb,
  lease_owner text,lease_token uuid,attempt integer
)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,executive_visuals,pg_temp
AS $function$
BEGIN
  IF p_worker_id IS NULL OR length(trim(p_worker_id)) NOT BETWEEN 1 AND 128
    OR p_lease_seconds IS NULL OR p_lease_seconds NOT BETWEEN 15 AND 900 THEN
    RAISE EXCEPTION 'WORKFLOW_ASSET_MEDIA_CLAIM_ARGUMENTS_INVALID' USING ERRCODE='22023';
  END IF;
  RETURN QUERY
  WITH candidate AS (
    SELECT j.id FROM executive_visuals.workflow_asset_media_jobs j
    WHERE j.attempts<3 AND j.cancel_requested_at IS NULL
      AND (j.state='pending' OR (j.state='leased' AND j.lease_expires_at<=clock_timestamp()))
    ORDER BY j.created_at,j.id
    FOR UPDATE SKIP LOCKED LIMIT 1
  )
  UPDATE executive_visuals.workflow_asset_media_jobs j
  SET state='leased',lease_owner=p_worker_id,lease_token=gen_random_uuid(),
      lease_expires_at=clock_timestamp()+make_interval(secs=>p_lease_seconds),
      attempts=j.attempts+1,updated_at=clock_timestamp()
  FROM candidate c WHERE j.id=c.id
  RETURNING j.id,j.owner_id,j.project_id,j.job_type,j.input,j.lease_owner,j.lease_token,j.attempts;
END;
$function$;

CREATE OR REPLACE FUNCTION executive_visuals.renew_workflow_asset_media_job_lease_v1(
  p_job_id uuid,p_worker_id text,p_lease_token uuid,p_lease_seconds integer DEFAULT 90
) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,executive_visuals,pg_temp
AS $function$
DECLARE v_count integer;
BEGIN
  IF p_lease_seconds NOT BETWEEN 15 AND 900 THEN RETURN false; END IF;
  UPDATE executive_visuals.workflow_asset_media_jobs
  SET lease_expires_at=clock_timestamp()+make_interval(secs=>p_lease_seconds),updated_at=clock_timestamp()
  WHERE id=p_job_id AND state='leased' AND lease_owner=p_worker_id AND lease_token=p_lease_token
    AND lease_expires_at>clock_timestamp();
  GET DIAGNOSTICS v_count=ROW_COUNT;
  RETURN v_count=1;
END;
$function$;

CREATE OR REPLACE FUNCTION executive_visuals.assert_workflow_asset_media_job_lease_v1(
  p_job_id uuid,p_worker_id text,p_lease_token uuid
) RETURNS boolean
LANGUAGE sql SECURITY DEFINER
SET search_path=pg_catalog,executive_visuals,pg_temp
AS $function$
  SELECT EXISTS(SELECT 1 FROM executive_visuals.workflow_asset_media_jobs
    WHERE id=p_job_id AND state='leased' AND lease_owner=p_worker_id AND lease_token=p_lease_token
      AND lease_expires_at>clock_timestamp())
$function$;

CREATE OR REPLACE FUNCTION executive_visuals.workflow_asset_media_job_cancellation_requested_v1(
  p_job_id uuid,p_worker_id text,p_lease_token uuid
) RETURNS boolean
LANGUAGE sql SECURITY DEFINER
SET search_path=pg_catalog,executive_visuals,pg_temp
AS $function$
  SELECT EXISTS(SELECT 1 FROM executive_visuals.workflow_asset_media_jobs
    WHERE id=p_job_id AND state='leased' AND lease_owner=p_worker_id AND lease_token=p_lease_token
      AND cancel_requested_at IS NOT NULL)
$function$;

CREATE OR REPLACE FUNCTION executive_visuals.request_workflow_asset_media_job_cancel_v1(
  p_job_id uuid,p_owner_id uuid,p_project_id uuid
) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,executive_visuals,pg_temp
AS $function$
DECLARE v_count integer;
BEGIN
  UPDATE executive_visuals.workflow_asset_media_jobs
  SET state=CASE WHEN state='pending' THEN 'cancelled' ELSE state END,
      cancel_requested_at=CASE WHEN state='leased' THEN clock_timestamp() ELSE cancel_requested_at END,
      completed_at=CASE WHEN state='pending' THEN clock_timestamp() ELSE completed_at END,
      updated_at=clock_timestamp()
  WHERE id=p_job_id AND owner_id=p_owner_id AND project_id=p_project_id AND state IN ('pending','leased');
  GET DIAGNOSTICS v_count=ROW_COUNT;
  RETURN v_count=1;
END;
$function$;

CREATE OR REPLACE FUNCTION executive_visuals.finish_workflow_asset_media_job_v1(
  p_job_id uuid,p_worker_id text,p_lease_token uuid,p_status text,p_result jsonb DEFAULT NULL,
  p_error_code text DEFAULT NULL,p_error_message text DEFAULT NULL
) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,executive_visuals,pg_temp
AS $function$
DECLARE v_count integer;
BEGIN
  IF p_status NOT IN ('succeeded','failed','cancelled') THEN RETURN false; END IF;
  UPDATE executive_visuals.workflow_asset_media_jobs
  SET state=p_status,result=CASE WHEN p_status='succeeded' THEN coalesce(p_result,'{}'::jsonb) ELSE NULL END,
      error_code=CASE WHEN p_status='failed' THEN left(coalesce(p_error_code,'CLOUD_JOB_FAILED'),100) ELSE NULL END,
      error_message=CASE WHEN p_status='failed' THEN left(coalesce(p_error_message,'Media processing failed.'),500) ELSE NULL END,
      lease_owner=NULL,lease_token=NULL,lease_expires_at=NULL,completed_at=clock_timestamp(),updated_at=clock_timestamp()
  WHERE id=p_job_id AND state='leased' AND lease_owner=p_worker_id AND lease_token=p_lease_token
    AND lease_expires_at>clock_timestamp()
    AND (p_status<>'succeeded' OR cancel_requested_at IS NULL);
  GET DIAGNOSTICS v_count=ROW_COUNT;
  RETURN v_count=1;
END;
$function$;

CREATE OR REPLACE FUNCTION executive_visuals.recover_expired_workflow_asset_media_jobs_v1(p_limit integer DEFAULT 100)
RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,executive_visuals,pg_temp
AS $function$
DECLARE v_count integer;
BEGIN
  IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 1000 THEN RETURN 0; END IF;
  WITH expired AS (
    SELECT id FROM executive_visuals.workflow_asset_media_jobs
    WHERE state='leased' AND lease_expires_at<=clock_timestamp()
    ORDER BY lease_expires_at,id FOR UPDATE SKIP LOCKED LIMIT p_limit
  )
  UPDATE executive_visuals.workflow_asset_media_jobs j
  SET state=CASE WHEN j.cancel_requested_at IS NOT NULL THEN 'cancelled'
                 WHEN j.attempts>=3 THEN 'failed' ELSE 'pending' END,
      error_code=CASE WHEN j.attempts>=3 THEN 'WORKER_LEASE_EXHAUSTED' ELSE j.error_code END,
      error_message=CASE WHEN j.attempts>=3 THEN 'Media worker lease expired too many times.' ELSE j.error_message END,
      lease_owner=NULL,lease_token=NULL,lease_expires_at=NULL,
      completed_at=CASE WHEN j.cancel_requested_at IS NOT NULL OR j.attempts>=3 THEN clock_timestamp() ELSE NULL END,
      updated_at=clock_timestamp()
  FROM expired e WHERE j.id=e.id;
  GET DIAGNOSTICS v_count=ROW_COUNT;
  RETURN v_count;
END;
$function$;

CREATE OR REPLACE FUNCTION executive_visuals.reserve_workflow_asset_media_publication_v1(
  p_job_id uuid,p_worker_id text,p_lease_token uuid,p_publication_key text,
  p_candidate_asset_id uuid,p_object_path text,p_owner_id uuid,p_project_id uuid,
  p_source_asset_id uuid,p_media_type text,p_byte_size bigint,p_sha256 text,
  p_original_name text,p_metadata jsonb
) RETURNS TABLE(asset_id uuid,object_path text,state text)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,executive_visuals,pg_temp
AS $function$
DECLARE v_job executive_visuals.workflow_asset_media_jobs%ROWTYPE;
DECLARE v_pub executive_visuals.workflow_asset_media_publications%ROWTYPE;
DECLARE v_object_path text;
BEGIN
  SELECT * INTO v_job FROM executive_visuals.workflow_asset_media_jobs
  WHERE id=p_job_id AND state='leased' AND lease_owner=p_worker_id AND lease_token=p_lease_token
    AND lease_expires_at>clock_timestamp() AND cancel_requested_at IS NULL FOR UPDATE;
  IF v_job.id IS NULL OR v_job.owner_id<>p_owner_id OR v_job.project_id<>p_project_id OR v_job.source_asset_id<>p_source_asset_id THEN
    RAISE EXCEPTION 'WORKFLOW_ASSET_MEDIA_PUBLICATION_LEASE_LOST' USING ERRCODE='40001';
  END IF;
  IF p_publication_key IS NULL OR length(p_publication_key) NOT BETWEEN 1 AND 200
    OR p_candidate_asset_id IS NULL OR p_owner_id IS NULL OR p_project_id IS NULL
    OR p_media_type NOT IN ('image/jpeg','image/png','image/webp','video/mp4','video/webm','video/quicktime','video/x-matroska','audio/mpeg','audio/wav','audio/x-wav','audio/mp4','audio/ogg')
    OR p_byte_size NOT BETWEEN 1 AND 262144000 OR p_sha256 !~ '^[a-f0-9]{64}$'
    OR p_original_name IS NULL OR length(p_original_name) NOT BETWEEN 1 AND 180
    OR p_metadata IS NULL OR jsonb_typeof(p_metadata)<>'object' OR octet_length(p_metadata::text)>16384
    OR p_object_path !~ ('^'||p_owner_id::text||'/'||p_project_id::text||'/'||p_candidate_asset_id::text||'/attempt-[0-9a-f-]{36}\.[A-Za-z0-9]{1,8}$') THEN
    RAISE EXCEPTION 'WORKFLOW_ASSET_MEDIA_PUBLICATION_ARGUMENTS_INVALID' USING ERRCODE='22023';
  END IF;
  IF NOT EXISTS(SELECT 1 FROM executive_visuals.workflow_assets a WHERE a.id=p_source_asset_id
    AND a.owner_id=p_owner_id AND a.project_id=p_project_id AND a.state='ready' AND a.deleted_at IS NULL) THEN
    RAISE EXCEPTION 'WORKFLOW_ASSET_MEDIA_SOURCE_NOT_FOUND' USING ERRCODE='P0002';
  END IF;
  SELECT * INTO v_pub FROM executive_visuals.workflow_asset_media_publications
    WHERE job_id=p_job_id AND publication_key=p_publication_key FOR UPDATE;
  IF v_pub.job_id IS NULL THEN
    IF split_part(p_object_path,'/',3)<>p_candidate_asset_id::text THEN
      RAISE EXCEPTION 'WORKFLOW_ASSET_MEDIA_OBJECT_PATH_INVALID' USING ERRCODE='22023';
    END IF;
    INSERT INTO executive_visuals.workflow_asset_media_publications(
      job_id,publication_key,owner_id,project_id,source_asset_id,asset_id,object_path,
      media_type,byte_size,sha256,original_name,metadata,state,lease_owner,lease_token
    ) VALUES(p_job_id,p_publication_key,p_owner_id,p_project_id,p_source_asset_id,p_candidate_asset_id,p_object_path,
      p_media_type,p_byte_size,p_sha256,p_original_name,p_metadata,'reserved',p_worker_id,p_lease_token)
    RETURNING * INTO v_pub;
  ELSE
    IF v_pub.owner_id<>p_owner_id OR v_pub.project_id<>p_project_id OR v_pub.source_asset_id<>p_source_asset_id
      OR v_pub.media_type<>p_media_type OR v_pub.byte_size<>p_byte_size OR v_pub.sha256<>p_sha256
      OR v_pub.original_name<>p_original_name OR v_pub.metadata<>p_metadata THEN
      RAISE EXCEPTION 'WORKFLOW_ASSET_MEDIA_PUBLICATION_IDEMPOTENCY_CONFLICT' USING ERRCODE='23505';
    END IF;
    IF v_pub.state='reserved' THEN
      v_object_path:=v_pub.owner_id::text||'/'||v_pub.project_id::text||'/'||v_pub.asset_id::text||'/'||split_part(p_object_path,'/',4);
      IF v_pub.object_path<>v_object_path THEN
        INSERT INTO executive_visuals.workflow_asset_object_cleanup(owner_id,project_id,object_path,reason_code)
        VALUES(v_pub.owner_id,v_pub.project_id,v_pub.object_path,'STALE_MEDIA_PUBLICATION_ATTEMPT')
        ON CONFLICT(object_path) DO NOTHING;
      END IF;
      UPDATE executive_visuals.workflow_asset_media_publications
      SET object_path=v_object_path,lease_owner=p_worker_id,lease_token=p_lease_token,updated_at=clock_timestamp()
      WHERE job_id=p_job_id AND publication_key=p_publication_key
      RETURNING * INTO v_pub;
    END IF;
  END IF;
  RETURN QUERY SELECT v_pub.asset_id,v_pub.object_path,v_pub.state;
END;
$function$;

CREATE OR REPLACE FUNCTION executive_visuals.finalize_workflow_asset_media_publication_v1(
  p_job_id uuid,p_worker_id text,p_lease_token uuid,p_publication_key text,
  p_asset_id uuid,p_object_path text,p_sha256 text
) RETURNS TABLE(
  id uuid,owner_id uuid,project_id uuid,object_path text,media_type text,
  byte_size bigint,sha256 text,original_name text,metadata jsonb,state text,derivative_of uuid
)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,executive_visuals,pg_temp
AS $function$
DECLARE v_pub executive_visuals.workflow_asset_media_publications%ROWTYPE;
DECLARE v_asset executive_visuals.workflow_assets%ROWTYPE;
DECLARE v_job executive_visuals.workflow_asset_media_jobs%ROWTYPE;
BEGIN
  SELECT * INTO v_job FROM executive_visuals.workflow_asset_media_jobs
  WHERE id=p_job_id AND state='leased' AND lease_owner=p_worker_id AND lease_token=p_lease_token
    AND lease_expires_at>clock_timestamp() AND cancel_requested_at IS NULL FOR UPDATE;
  IF v_job.id IS NULL THEN RAISE EXCEPTION 'WORKFLOW_ASSET_MEDIA_PUBLICATION_LEASE_LOST' USING ERRCODE='40001'; END IF;
  SELECT * INTO v_pub FROM executive_visuals.workflow_asset_media_publications
  WHERE job_id=p_job_id AND publication_key=p_publication_key FOR UPDATE;
  IF v_pub.job_id IS NULL OR v_pub.asset_id<>p_asset_id OR v_pub.object_path<>p_object_path OR v_pub.sha256<>p_sha256 THEN
    RAISE EXCEPTION 'WORKFLOW_ASSET_MEDIA_PUBLICATION_FENCE_REJECTED' USING ERRCODE='40001';
  END IF;
  IF v_pub.state='published' THEN
    SELECT * INTO v_asset FROM executive_visuals.workflow_assets WHERE id=v_pub.asset_id;
    IF v_asset.id IS NULL THEN RAISE EXCEPTION 'WORKFLOW_ASSET_MEDIA_PUBLICATION_MISSING_ASSET' USING ERRCODE='P0002'; END IF;
  ELSE
    IF v_pub.lease_owner<>p_worker_id OR v_pub.lease_token<>p_lease_token THEN
      RAISE EXCEPTION 'WORKFLOW_ASSET_MEDIA_PUBLICATION_FENCE_REJECTED' USING ERRCODE='40001';
    END IF;
    INSERT INTO executive_visuals.workflow_assets(
      id,owner_id,project_id,object_path,media_type,byte_size,sha256,original_name,metadata,state,derivative_of
    ) VALUES(v_pub.asset_id,v_pub.owner_id,v_pub.project_id,v_pub.object_path,v_pub.media_type,
      v_pub.byte_size,v_pub.sha256,v_pub.original_name,v_pub.metadata,'ready',v_pub.source_asset_id)
    ON CONFLICT(id) DO NOTHING;
    SELECT * INTO v_asset FROM executive_visuals.workflow_assets WHERE id=v_pub.asset_id FOR UPDATE;
    IF v_asset.id IS NULL OR v_asset.owner_id<>v_pub.owner_id OR v_asset.project_id<>v_pub.project_id
      OR v_asset.object_path<>v_pub.object_path OR v_asset.sha256<>v_pub.sha256 OR v_asset.byte_size<>v_pub.byte_size
      OR v_asset.original_name<>v_pub.original_name OR v_asset.media_type<>v_pub.media_type
      OR v_asset.metadata<>v_pub.metadata OR v_asset.derivative_of<>v_pub.source_asset_id THEN
      RAISE EXCEPTION 'WORKFLOW_ASSET_MEDIA_PUBLICATION_ASSET_CONFLICT' USING ERRCODE='23505';
    END IF;
    UPDATE executive_visuals.workflow_asset_media_publications
    SET state='published',lease_owner=NULL,lease_token=NULL,updated_at=clock_timestamp()
    WHERE job_id=p_job_id AND publication_key=p_publication_key;
  END IF;
  RETURN QUERY SELECT v_asset.id,v_asset.owner_id,v_asset.project_id,v_asset.object_path,v_asset.media_type,
    v_asset.byte_size,v_asset.sha256,v_asset.original_name,v_asset.metadata,v_asset.state,v_asset.derivative_of;
END;
$function$;

REVOKE ALL ON executive_visuals.workflow_asset_media_jobs FROM PUBLIC,executive_visuals_api_login,executive_visuals_worker_login;
REVOKE ALL ON executive_visuals.workflow_asset_media_publications FROM PUBLIC,executive_visuals_api_login,executive_visuals_worker_login;
REVOKE ALL ON executive_visuals.workflow_asset_object_cleanup FROM PUBLIC,executive_visuals_api_login,executive_visuals_worker_login;
REVOKE ALL ON FUNCTION executive_visuals.get_workflow_asset_v1(uuid,uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION executive_visuals.get_workflow_asset_v1(uuid,uuid,uuid) TO executive_visuals_api_login,executive_visuals_worker_login;
REVOKE ALL ON FUNCTION executive_visuals.enqueue_workflow_asset_media_job_v1(uuid,uuid,uuid,uuid,text,jsonb,text) FROM PUBLIC,executive_visuals_worker_login;
REVOKE ALL ON FUNCTION executive_visuals.list_workflow_asset_media_jobs_v1(uuid,uuid,integer) FROM PUBLIC,executive_visuals_worker_login;
GRANT EXECUTE ON FUNCTION executive_visuals.list_workflow_asset_media_jobs_v1(uuid,uuid,integer) TO executive_visuals_api_login;
REVOKE ALL ON FUNCTION executive_visuals.claim_workflow_asset_media_job_v1(text,integer) FROM PUBLIC,executive_visuals_api_login;
REVOKE ALL ON FUNCTION executive_visuals.renew_workflow_asset_media_job_lease_v1(uuid,text,uuid,integer) FROM PUBLIC,executive_visuals_api_login;
REVOKE ALL ON FUNCTION executive_visuals.assert_workflow_asset_media_job_lease_v1(uuid,text,uuid) FROM PUBLIC,executive_visuals_api_login;
REVOKE ALL ON FUNCTION executive_visuals.workflow_asset_media_job_cancellation_requested_v1(uuid,text,uuid) FROM PUBLIC,executive_visuals_api_login;
REVOKE ALL ON FUNCTION executive_visuals.request_workflow_asset_media_job_cancel_v1(uuid,uuid,uuid) FROM PUBLIC,executive_visuals_worker_login;
REVOKE ALL ON FUNCTION executive_visuals.finish_workflow_asset_media_job_v1(uuid,text,uuid,text,jsonb,text,text) FROM PUBLIC,executive_visuals_api_login;
REVOKE ALL ON FUNCTION executive_visuals.recover_expired_workflow_asset_media_jobs_v1(integer) FROM PUBLIC,executive_visuals_api_login;
REVOKE ALL ON FUNCTION executive_visuals.reserve_workflow_asset_media_publication_v1(uuid,text,uuid,text,uuid,text,uuid,uuid,uuid,text,bigint,text,text,jsonb) FROM PUBLIC,executive_visuals_api_login;
REVOKE ALL ON FUNCTION executive_visuals.finalize_workflow_asset_media_publication_v1(uuid,text,uuid,text,uuid,text,text) FROM PUBLIC,executive_visuals_api_login;

GRANT USAGE ON SCHEMA executive_visuals TO executive_visuals_api_login,executive_visuals_worker_login;
GRANT EXECUTE ON FUNCTION executive_visuals.enqueue_workflow_asset_media_job_v1(uuid,uuid,uuid,uuid,text,jsonb,text) TO executive_visuals_api_login;
GRANT EXECUTE ON FUNCTION executive_visuals.request_workflow_asset_media_job_cancel_v1(uuid,uuid,uuid) TO executive_visuals_api_login;
GRANT EXECUTE ON FUNCTION executive_visuals.claim_workflow_asset_media_job_v1(text,integer) TO executive_visuals_worker_login;
GRANT EXECUTE ON FUNCTION executive_visuals.renew_workflow_asset_media_job_lease_v1(uuid,text,uuid,integer) TO executive_visuals_worker_login;
GRANT EXECUTE ON FUNCTION executive_visuals.assert_workflow_asset_media_job_lease_v1(uuid,text,uuid) TO executive_visuals_worker_login;
GRANT EXECUTE ON FUNCTION executive_visuals.workflow_asset_media_job_cancellation_requested_v1(uuid,text,uuid) TO executive_visuals_worker_login;
GRANT EXECUTE ON FUNCTION executive_visuals.finish_workflow_asset_media_job_v1(uuid,text,uuid,text,jsonb,text,text) TO executive_visuals_worker_login;
GRANT EXECUTE ON FUNCTION executive_visuals.recover_expired_workflow_asset_media_jobs_v1(integer) TO executive_visuals_worker_login;
GRANT EXECUTE ON FUNCTION executive_visuals.reserve_workflow_asset_media_publication_v1(uuid,text,uuid,text,uuid,text,uuid,uuid,uuid,text,bigint,text,text,jsonb) TO executive_visuals_worker_login;
GRANT EXECUTE ON FUNCTION executive_visuals.finalize_workflow_asset_media_publication_v1(uuid,text,uuid,text,uuid,text,text) TO executive_visuals_worker_login;

COMMIT;
