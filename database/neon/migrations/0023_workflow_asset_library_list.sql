BEGIN;

CREATE OR REPLACE FUNCTION executive_visuals.list_workflow_assets_v1(
  p_owner_id uuid,p_project_id uuid,p_limit integer DEFAULT 50
) RETURNS TABLE(
  asset_id uuid,media_type text,byte_size bigint,sha256 text,original_name text,
  metadata jsonb,state text,created_at timestamptz,updated_at timestamptz
)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,executive_visuals,pg_temp
AS $function$
BEGIN
  IF p_owner_id IS NULL OR p_project_id IS NULL OR p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 100 THEN
    RAISE EXCEPTION 'WORKFLOW_ASSET_LIST_ARGUMENTS_INVALID' USING ERRCODE='22023';
  END IF;
  RETURN QUERY
    SELECT a.id,a.media_type,a.byte_size,a.sha256,a.original_name,a.metadata,a.state,a.created_at,a.updated_at
    FROM executive_visuals.workflow_assets AS a
    WHERE a.owner_id=p_owner_id AND a.project_id=p_project_id
      AND a.state='ready' AND a.deleted_at IS NULL
    ORDER BY a.created_at DESC,a.id DESC
    LIMIT p_limit;
END;
$function$;

REVOKE ALL ON FUNCTION executive_visuals.list_workflow_assets_v1(uuid,uuid,integer) FROM PUBLIC,executive_visuals_worker_login;
GRANT USAGE ON SCHEMA executive_visuals TO executive_visuals_api_login;
GRANT EXECUTE ON FUNCTION executive_visuals.list_workflow_assets_v1(uuid,uuid,integer) TO executive_visuals_api_login;

COMMIT;
