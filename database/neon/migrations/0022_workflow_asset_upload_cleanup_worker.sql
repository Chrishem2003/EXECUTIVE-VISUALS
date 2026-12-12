BEGIN;

ALTER TABLE executive_visuals.workflow_asset_upload_intents
  ADD COLUMN cleanup_state text NOT NULL DEFAULT 'not_required'
    CHECK (cleanup_state IN ('not_required','pending','leased','retry','completed','exhausted')),
  ADD COLUMN cleanup_lease_owner uuid,
  ADD COLUMN cleanup_lease_token uuid,
  ADD COLUMN cleanup_lease_expires_at timestamptz,
  ADD COLUMN cleanup_attempts integer NOT NULL DEFAULT 0 CHECK (cleanup_attempts BETWEEN 0 AND 100),
  ADD COLUMN cleanup_completed_at timestamptz,
  ADD COLUMN cleanup_last_error_code text CHECK (cleanup_last_error_code IS NULL OR char_length(cleanup_last_error_code)<=100),
  ADD CONSTRAINT workflow_asset_upload_cleanup_lease_shape CHECK (
    (cleanup_state='leased') =
    (cleanup_lease_owner IS NOT NULL AND cleanup_lease_token IS NOT NULL AND cleanup_lease_expires_at IS NOT NULL)
  ),
  ADD CONSTRAINT workflow_asset_upload_cleanup_completion_shape CHECK (
    (cleanup_state='completed') = (cleanup_completed_at IS NOT NULL)
  );

CREATE INDEX ev_workflow_asset_upload_cleanup_claim
  ON executive_visuals.workflow_asset_upload_intents(cleanup_state,cleanup_lease_expires_at,expires_at,created_at)
  WHERE cleanup_state IN ('pending','retry','leased') OR state='pending';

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
    UPDATE executive_visuals.workflow_asset_upload_intents AS i
      SET state='cancelled',cleanup_state='pending',updated_at=clock_timestamp()
      WHERE i.asset_id=p_asset_id;
    RETURN QUERY SELECT v_intent.object_path,true,'cancelled'::text;
    RETURN;
  END IF;
  RETURN QUERY SELECT v_intent.object_path,false,v_intent.state;
END;
$function$;

CREATE OR REPLACE FUNCTION executive_visuals.claim_workflow_asset_upload_cleanup_v1(
  p_worker_id uuid,p_lease_seconds integer DEFAULT 90,p_limit integer DEFAULT 25
) RETURNS TABLE(asset_id uuid,owner_id uuid,project_id uuid,object_path text,upload_state text,lease_token uuid,attempt integer)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,executive_visuals,pg_temp
AS $function$
BEGIN
  IF p_worker_id IS NULL OR p_lease_seconds IS NULL OR p_lease_seconds NOT BETWEEN 15 AND 900
    OR p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 100 THEN
    RAISE EXCEPTION 'WORKFLOW_ASSET_CLEANUP_ARGUMENTS_INVALID' USING ERRCODE='22023';
  END IF;

  UPDATE executive_visuals.workflow_asset_upload_intents AS i
    SET cleanup_state='exhausted',cleanup_lease_owner=NULL,cleanup_lease_token=NULL,
        cleanup_lease_expires_at=NULL,cleanup_last_error_code='RETRY_LIMIT_EXCEEDED',updated_at=clock_timestamp()
    WHERE i.cleanup_state='leased' AND i.cleanup_lease_expires_at<=clock_timestamp() AND i.cleanup_attempts>=100;

  RETURN QUERY
  WITH candidates AS (
    SELECT i.asset_id
    FROM executive_visuals.workflow_asset_upload_intents AS i
    WHERE (
      (i.state='cancelled' AND i.cleanup_state IN ('pending','retry') AND i.cleanup_attempts<100)
      OR (i.state='pending' AND i.expires_at<=clock_timestamp() AND i.cleanup_state IN ('not_required','pending','retry') AND i.cleanup_attempts<100)
      OR (i.cleanup_state='leased' AND i.state IN ('cancelled','expired') AND i.cleanup_lease_expires_at<=clock_timestamp() AND i.cleanup_attempts<100)
    )
    AND NOT EXISTS (
      SELECT 1 FROM executive_visuals.workflow_assets AS a
      WHERE a.id=i.asset_id
    )
    ORDER BY i.expires_at ASC,i.created_at ASC,i.asset_id ASC
    FOR UPDATE SKIP LOCKED
    LIMIT p_limit
  )
  UPDATE executive_visuals.workflow_asset_upload_intents AS i
  SET state=CASE WHEN i.state='pending' THEN 'expired' ELSE i.state END,
      cleanup_state='leased',
      cleanup_lease_owner=p_worker_id,
      cleanup_lease_token=gen_random_uuid(),
      cleanup_lease_expires_at=clock_timestamp()+make_interval(secs=>p_lease_seconds),
      cleanup_attempts=i.cleanup_attempts+1,
      cleanup_last_error_code=NULL,
      updated_at=clock_timestamp()
  FROM candidates AS c
  WHERE i.asset_id=c.asset_id
  RETURNING i.asset_id,i.owner_id,i.project_id,i.object_path,i.state,i.cleanup_lease_token,i.cleanup_attempts;
END;
$function$;

CREATE OR REPLACE FUNCTION executive_visuals.complete_workflow_asset_upload_cleanup_v1(
  p_asset_id uuid,p_worker_id uuid,p_lease_token uuid
) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,executive_visuals,pg_temp
AS $function$
DECLARE v_count integer;
BEGIN
  UPDATE executive_visuals.workflow_asset_upload_intents AS i
  SET cleanup_state='completed',cleanup_lease_owner=NULL,cleanup_lease_token=NULL,
      cleanup_lease_expires_at=NULL,cleanup_completed_at=clock_timestamp(),
      cleanup_last_error_code=NULL,updated_at=clock_timestamp()
  WHERE i.asset_id=p_asset_id AND i.cleanup_state='leased'
    AND i.cleanup_lease_owner=p_worker_id AND i.cleanup_lease_token=p_lease_token
    AND i.state IN ('cancelled','expired')
    AND NOT EXISTS (
      SELECT 1 FROM executive_visuals.workflow_assets AS a
      WHERE a.id=i.asset_id
    );
  GET DIAGNOSTICS v_count=ROW_COUNT;
  RETURN v_count=1;
END;
$function$;

CREATE OR REPLACE FUNCTION executive_visuals.retry_workflow_asset_upload_cleanup_v1(
  p_asset_id uuid,p_worker_id uuid,p_lease_token uuid,p_error_code text
) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,executive_visuals,pg_temp
AS $function$
DECLARE v_count integer;
BEGIN
  UPDATE executive_visuals.workflow_asset_upload_intents AS i
  SET cleanup_state=CASE WHEN i.cleanup_attempts>=100 THEN 'exhausted' ELSE 'retry' END,
      cleanup_lease_owner=NULL,cleanup_lease_token=NULL,
      cleanup_lease_expires_at=NULL,cleanup_last_error_code=left(
        regexp_replace(coalesce(p_error_code,'STORAGE_DELETE_FAILED'),'[^A-Z0-9_]','','g'),100
      ),updated_at=clock_timestamp()
  WHERE i.asset_id=p_asset_id AND i.cleanup_state='leased'
    AND i.cleanup_lease_owner=p_worker_id AND i.cleanup_lease_token=p_lease_token
    AND i.state IN ('cancelled','expired');
  GET DIAGNOSTICS v_count=ROW_COUNT;
  RETURN v_count=1;
END;
$function$;

REVOKE ALL ON FUNCTION executive_visuals.cancel_workflow_asset_upload_v1(uuid,uuid,uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION executive_visuals.claim_workflow_asset_upload_cleanup_v1(uuid,integer,integer) FROM PUBLIC,executive_visuals_api_login;
REVOKE ALL ON FUNCTION executive_visuals.complete_workflow_asset_upload_cleanup_v1(uuid,uuid,uuid) FROM PUBLIC,executive_visuals_api_login;
REVOKE ALL ON FUNCTION executive_visuals.retry_workflow_asset_upload_cleanup_v1(uuid,uuid,uuid,text) FROM PUBLIC,executive_visuals_api_login;
GRANT EXECUTE ON FUNCTION executive_visuals.cancel_workflow_asset_upload_v1(uuid,uuid,uuid) TO executive_visuals_api_login;
GRANT USAGE ON SCHEMA executive_visuals TO executive_visuals_worker_login;
GRANT EXECUTE ON FUNCTION executive_visuals.claim_workflow_asset_upload_cleanup_v1(uuid,integer,integer) TO executive_visuals_worker_login;
GRANT EXECUTE ON FUNCTION executive_visuals.complete_workflow_asset_upload_cleanup_v1(uuid,uuid,uuid) TO executive_visuals_worker_login;
GRANT EXECUTE ON FUNCTION executive_visuals.retry_workflow_asset_upload_cleanup_v1(uuid,uuid,uuid,text) TO executive_visuals_worker_login;

COMMIT;
