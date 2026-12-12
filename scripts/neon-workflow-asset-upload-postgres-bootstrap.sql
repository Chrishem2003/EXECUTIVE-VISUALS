DO $role$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='executive_visuals_api_login') THEN
    CREATE ROLE executive_visuals_api_login NOLOGIN;
  END IF;
END
$role$;

DO $worker_role$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='executive_visuals_worker_login') THEN
    CREATE ROLE executive_visuals_worker_login NOLOGIN;
  END IF;
END
$worker_role$;

CREATE SCHEMA IF NOT EXISTS executive_visuals;
GRANT USAGE ON SCHEMA executive_visuals TO executive_visuals_api_login,executive_visuals_worker_login;

CREATE TABLE IF NOT EXISTS executive_visuals.workflow_assets (
  id uuid PRIMARY KEY,
  owner_id uuid NOT NULL,
  project_id uuid NOT NULL,
  object_path text NOT NULL UNIQUE,
  media_type text NOT NULL,
  byte_size bigint NOT NULL,
  sha256 text NOT NULL,
  original_name text NOT NULL,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  state text NOT NULL DEFAULT 'ready',
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  deleted_at timestamptz,
  CHECK (state IN ('ready','quarantined','deleted'))
);

CREATE OR REPLACE FUNCTION executive_visuals.register_workflow_asset_v1(
  p_asset_id uuid,p_owner_id uuid,p_project_id uuid,p_object_path text,
  p_media_type text,p_byte_size bigint,p_sha256 text,p_original_name text,p_metadata jsonb DEFAULT '{}'::jsonb
) RETURNS TABLE(asset_id uuid,replayed boolean)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,executive_visuals,pg_temp
AS $function$
DECLARE v_inserted integer;
BEGIN
  INSERT INTO executive_visuals.workflow_assets(
    id,owner_id,project_id,object_path,media_type,byte_size,sha256,original_name,metadata,state
  ) VALUES (
    p_asset_id,p_owner_id,p_project_id,p_object_path,p_media_type,p_byte_size,p_sha256,p_original_name,
    coalesce(p_metadata,'{}'::jsonb),'ready'
  ) ON CONFLICT(id) DO NOTHING;
  GET DIAGNOSTICS v_inserted=ROW_COUNT;
  RETURN QUERY SELECT p_asset_id,(v_inserted=0);
END;
$function$;

REVOKE ALL ON executive_visuals.workflow_assets FROM PUBLIC;
REVOKE ALL ON FUNCTION executive_visuals.register_workflow_asset_v1(uuid,uuid,uuid,text,text,bigint,text,text,jsonb) FROM PUBLIC;
