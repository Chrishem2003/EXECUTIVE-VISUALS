-- Batch 498: project-authorized reads across all members' durable workflow executions.
-- Source-controlled only. Do not apply to hosted staging or production without explicit approval.
BEGIN;

CREATE OR REPLACE FUNCTION executive_visuals.get_workflow_execution_scope_v1(p_run_id uuid)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path=pg_catalog,executive_visuals,pg_temp
AS $function$
  SELECT jsonb_build_object(
    'id',r.id,'workflowId',r.workflow_id,'ownerId',r.owner_id,'projectId',r.project_id,'status',r.status
  )
  FROM executive_visuals.workflow_runs r
  WHERE r.id=p_run_id AND r.project_id IS NOT NULL;
$function$;

CREATE OR REPLACE FUNCTION executive_visuals.get_workflow_execution_for_project_v1(p_run_id uuid,p_project_id uuid)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path=pg_catalog,executive_visuals,pg_temp
AS $function$
  SELECT jsonb_build_object(
    'run',jsonb_build_object(
      'id',r.id,'workflowId',r.workflow_id,'ownerId',r.owner_id,'projectId',r.project_id,
      'revision',r.workflow_revision,'snapshotHash',r.snapshot_hash,'snapshot',r.snapshot,
      'status',r.status,'jobId',r.job_id,'error',r.error,'createdAt',r.created_at,
      'updatedAt',r.updated_at,'completedAt',r.completed_at
    ),
    'nodes',coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'nodeId',n.node_id,'nodeIndex',n.node_index,'status',n.status,'attempt',n.attempt,'input',n.input,
        'output',n.output,'error',n.error,'startedAt',n.started_at,'completedAt',n.completed_at
      ) ORDER BY n.node_index)
      FROM executive_visuals.workflow_node_runs n WHERE n.run_id=r.id
    ),'[]'::jsonb)
  )
  FROM executive_visuals.workflow_runs r
  WHERE r.id=p_run_id AND r.project_id=p_project_id;
$function$;

CREATE OR REPLACE FUNCTION executive_visuals.list_workflow_executions_for_project_v1(p_workflow_id uuid,p_project_id uuid)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path=pg_catalog,executive_visuals,pg_temp
AS $function$
  SELECT coalesce(jsonb_agg(item.value ORDER BY item.created_at DESC,item.id ASC),'[]'::jsonb)
  FROM (
    SELECT r.id,r.created_at,
      jsonb_build_object(
        'id',r.id,'workflowId',r.workflow_id,'ownerId',r.owner_id,'projectId',r.project_id,
        'workflowRevision',r.workflow_revision,'snapshotHash',r.snapshot_hash,'snapshot',r.snapshot,
        'status',r.status,'error',r.error,'created_at',r.created_at,'updated_at',r.updated_at,
        'completed_at',r.completed_at
      ) AS value
    FROM executive_visuals.workflow_runs r
    WHERE r.workflow_id=p_workflow_id AND r.project_id=p_project_id
    ORDER BY r.created_at DESC,r.id ASC
    LIMIT 50
  ) item;
$function$;

REVOKE ALL ON FUNCTION executive_visuals.get_workflow_execution_scope_v1(uuid)
  FROM PUBLIC,anon,authenticated,executive_visuals_worker_login,executive_visuals_api_login;
REVOKE ALL ON FUNCTION executive_visuals.get_workflow_execution_for_project_v1(uuid,uuid)
  FROM PUBLIC,anon,authenticated,executive_visuals_worker_login,executive_visuals_api_login;
REVOKE ALL ON FUNCTION executive_visuals.list_workflow_executions_for_project_v1(uuid,uuid)
  FROM PUBLIC,anon,authenticated,executive_visuals_worker_login,executive_visuals_api_login;

GRANT EXECUTE ON FUNCTION executive_visuals.get_workflow_execution_scope_v1(uuid)
  TO executive_visuals_api_login;
GRANT EXECUTE ON FUNCTION executive_visuals.get_workflow_execution_for_project_v1(uuid,uuid)
  TO executive_visuals_api_login;
GRANT EXECUTE ON FUNCTION executive_visuals.list_workflow_executions_for_project_v1(uuid,uuid)
  TO executive_visuals_api_login;

COMMENT ON FUNCTION executive_visuals.get_workflow_execution_scope_v1(uuid) IS
  'Returns only project/run ownership metadata so the API can authorize a project member before loading node history.';
COMMENT ON FUNCTION executive_visuals.get_workflow_execution_for_project_v1(uuid,uuid) IS
  'Returns one durable run and node history only when the run belongs to the already-authorized project.';
COMMENT ON FUNCTION executive_visuals.list_workflow_executions_for_project_v1(uuid,uuid) IS
  'Returns at most 50 newest-first runs for a workflow/project; project membership is checked by the authenticated Supabase API before invocation.';

COMMIT;
