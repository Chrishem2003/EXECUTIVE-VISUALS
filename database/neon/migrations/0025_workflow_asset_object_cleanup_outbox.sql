BEGIN;

CREATE OR REPLACE FUNCTION executive_visuals.claim_workflow_asset_object_cleanup_v1(
  p_worker_id text,p_lease_seconds integer DEFAULT 90,p_limit integer DEFAULT 20
) RETURNS TABLE(id uuid,owner_id uuid,project_id uuid,object_path text,lease_token uuid,attempt integer)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,executive_visuals,pg_temp
AS $function$
BEGIN
  IF p_worker_id IS NULL OR length(trim(p_worker_id)) NOT BETWEEN 1 AND 128
    OR p_lease_seconds IS NULL OR p_lease_seconds NOT BETWEEN 15 AND 900
    OR p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 100 THEN
    RAISE EXCEPTION 'WORKFLOW_ASSET_OBJECT_CLEANUP_ARGUMENTS_INVALID' USING ERRCODE='22023';
  END IF;
  UPDATE executive_visuals.workflow_asset_object_cleanup AS c
  SET state='exhausted',lease_owner=NULL,lease_token=NULL,lease_expires_at=NULL,
      last_error_code='RETRY_LIMIT_EXCEEDED',updated_at=clock_timestamp()
  WHERE c.state='leased' AND c.lease_expires_at<=clock_timestamp() AND c.attempts>=100;
  RETURN QUERY
  WITH candidate AS (
    SELECT c.id FROM executive_visuals.workflow_asset_object_cleanup c
    WHERE c.attempts<100 AND (c.state IN ('pending','retry')
      OR (c.state='leased' AND c.lease_expires_at<=clock_timestamp()))
    ORDER BY c.created_at,c.id FOR UPDATE SKIP LOCKED LIMIT p_limit
  )
  UPDATE executive_visuals.workflow_asset_object_cleanup c
  SET state='leased',lease_owner=p_worker_id,lease_token=gen_random_uuid(),
      lease_expires_at=clock_timestamp()+make_interval(secs=>p_lease_seconds),
      attempts=c.attempts+1,updated_at=clock_timestamp()
  FROM candidate x WHERE c.id=x.id
  RETURNING c.id,c.owner_id,c.project_id,c.object_path,c.lease_token,c.attempts;
END;
$function$;

CREATE OR REPLACE FUNCTION executive_visuals.complete_workflow_asset_object_cleanup_v1(
  p_id uuid,p_worker_id text,p_lease_token uuid
) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,executive_visuals,pg_temp
AS $function$
DECLARE v_count integer;
BEGIN
  UPDATE executive_visuals.workflow_asset_object_cleanup
  SET state='completed',lease_owner=NULL,lease_token=NULL,lease_expires_at=NULL,
      completed_at=clock_timestamp(),last_error_code=NULL,updated_at=clock_timestamp()
  WHERE id=p_id AND state='leased' AND lease_owner=p_worker_id AND lease_token=p_lease_token
    AND lease_expires_at>clock_timestamp();
  GET DIAGNOSTICS v_count=ROW_COUNT;
  RETURN v_count=1;
END;
$function$;

CREATE OR REPLACE FUNCTION executive_visuals.retry_workflow_asset_object_cleanup_v1(
  p_id uuid,p_worker_id text,p_lease_token uuid,p_error_code text
) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,executive_visuals,pg_temp
AS $function$
DECLARE v_count integer;
BEGIN
  UPDATE executive_visuals.workflow_asset_object_cleanup
  SET state=CASE WHEN attempts>=100 THEN 'exhausted' ELSE 'retry' END,
      lease_owner=NULL,lease_token=NULL,lease_expires_at=NULL,
      last_error_code=left(coalesce(nullif(p_error_code,''),'STORAGE_DELETE_FAILED'),100),
      updated_at=clock_timestamp()
  WHERE id=p_id AND state='leased' AND lease_owner=p_worker_id AND lease_token=p_lease_token
    AND lease_expires_at>clock_timestamp();
  GET DIAGNOSTICS v_count=ROW_COUNT;
  RETURN v_count=1;
END;
$function$;

CREATE OR REPLACE FUNCTION executive_visuals.enqueue_workflow_asset_object_cleanup_v1(
  p_owner_id uuid,p_project_id uuid,p_object_path text,p_reason_code text DEFAULT 'ORPHANED_MEDIA_OUTPUT'
) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,executive_visuals,pg_temp
AS $function$
DECLARE v_count integer;
BEGIN
  IF p_owner_id IS NULL OR p_project_id IS NULL OR p_object_path IS NULL
    OR p_object_path !~ ('^'||p_owner_id::text||'/'||p_project_id::text||'/[0-9a-f-]{36}/attempt-[0-9a-f-]{36}\.[A-Za-z0-9]{1,8}$') THEN
    RAISE EXCEPTION 'WORKFLOW_ASSET_OBJECT_CLEANUP_PATH_INVALID' USING ERRCODE='22023';
  END IF;
  INSERT INTO executive_visuals.workflow_asset_object_cleanup(owner_id,project_id,object_path,reason_code)
  VALUES(p_owner_id,p_project_id,p_object_path,left(coalesce(p_reason_code,'ORPHANED_MEDIA_OUTPUT'),100))
  ON CONFLICT(object_path) DO NOTHING;
  GET DIAGNOSTICS v_count=ROW_COUNT;
  RETURN v_count=1 OR EXISTS(SELECT 1 FROM executive_visuals.workflow_asset_object_cleanup WHERE object_path=p_object_path);
END;
$function$;

REVOKE ALL ON FUNCTION executive_visuals.claim_workflow_asset_object_cleanup_v1(text,integer,integer) FROM PUBLIC,executive_visuals_api_login;
REVOKE ALL ON FUNCTION executive_visuals.complete_workflow_asset_object_cleanup_v1(uuid,text,uuid) FROM PUBLIC,executive_visuals_api_login;
REVOKE ALL ON FUNCTION executive_visuals.retry_workflow_asset_object_cleanup_v1(uuid,text,uuid,text) FROM PUBLIC,executive_visuals_api_login;
REVOKE ALL ON FUNCTION executive_visuals.enqueue_workflow_asset_object_cleanup_v1(uuid,uuid,text,text) FROM PUBLIC,executive_visuals_api_login;

GRANT USAGE ON SCHEMA executive_visuals TO executive_visuals_worker_login;
GRANT EXECUTE ON FUNCTION executive_visuals.claim_workflow_asset_object_cleanup_v1(text,integer,integer) TO executive_visuals_worker_login;
GRANT EXECUTE ON FUNCTION executive_visuals.complete_workflow_asset_object_cleanup_v1(uuid,text,uuid) TO executive_visuals_worker_login;
GRANT EXECUTE ON FUNCTION executive_visuals.retry_workflow_asset_object_cleanup_v1(uuid,text,uuid,text) TO executive_visuals_worker_login;
GRANT EXECUTE ON FUNCTION executive_visuals.enqueue_workflow_asset_object_cleanup_v1(uuid,uuid,text,text) TO executive_visuals_worker_login;

COMMIT;
