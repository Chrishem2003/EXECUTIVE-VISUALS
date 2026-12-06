-- Tenant-aware row security for the isolated core application schema.
-- Requires the application to set app.current_user_id transaction-locally after authentication.
-- Runtime roles must not own these tables. The schema owner remains the migration/admin role.
BEGIN;

CREATE OR REPLACE FUNCTION executive_visuals_core.current_actor_id()
RETURNS TEXT
LANGUAGE SQL
STABLE
AS $$
  SELECT NULLIF(current_setting('app.current_user_id', true), '')
$$;

CREATE OR REPLACE FUNCTION executive_visuals_core.project_access_role(p_project_id TEXT)
RETURNS TEXT
LANGUAGE SQL
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, executive_visuals_core
AS $$
  SELECT CASE WHEN p.owner_id = executive_visuals_core.current_actor_id() THEN 'owner' ELSE pm.role END
  FROM executive_visuals_core.projects AS p
  LEFT JOIN executive_visuals_core.project_members AS pm
    ON pm.project_id = p.id
   AND pm.member_id = executive_visuals_core.current_actor_id()
  WHERE p.id = p_project_id
    AND (
      p.owner_id = executive_visuals_core.current_actor_id()
      OR pm.member_id = executive_visuals_core.current_actor_id()
    )
  LIMIT 1
$$;

CREATE OR REPLACE FUNCTION executive_visuals_core.project_owner_id(p_project_id TEXT)
RETURNS TEXT
LANGUAGE SQL
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, executive_visuals_core
AS $$
  SELECT p.owner_id
  FROM executive_visuals_core.projects AS p
  WHERE p.id = p_project_id
    AND executive_visuals_core.project_access_role(p.id) IS NOT NULL
$$;

CREATE OR REPLACE FUNCTION executive_visuals_core.project_can_read(p_project_id TEXT)
RETURNS BOOLEAN
LANGUAGE SQL
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, executive_visuals_core
AS $$
  SELECT executive_visuals_core.project_access_role(p_project_id) IS NOT NULL
$$;

CREATE OR REPLACE FUNCTION executive_visuals_core.project_can_edit(p_project_id TEXT)
RETURNS BOOLEAN
LANGUAGE SQL
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, executive_visuals_core
AS $$
  SELECT COALESCE(executive_visuals_core.project_access_role(p_project_id) IN ('owner', 'editor'), FALSE)
$$;

CREATE OR REPLACE FUNCTION executive_visuals_core.project_can_review(p_project_id TEXT)
RETURNS BOOLEAN
LANGUAGE SQL
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, executive_visuals_core
AS $$
  SELECT COALESCE(executive_visuals_core.project_access_role(p_project_id) IN ('owner', 'editor', 'reviewer'), FALSE)
$$;

-- Prevent an editor from transferring ownership or moving a row across tenants.
CREATE OR REPLACE FUNCTION executive_visuals_core.guard_tenant_scope_immutable()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = pg_catalog, executive_visuals_core
AS $$
BEGIN
  IF (to_jsonb(NEW) ? 'owner_id')
     AND (to_jsonb(OLD) ->> 'owner_id') IS DISTINCT FROM (to_jsonb(NEW) ->> 'owner_id') THEN
    RAISE EXCEPTION 'TENANT_OWNER_IMMUTABLE' USING ERRCODE = '42501';
  END IF;
  IF (to_jsonb(NEW) ? 'project_id')
     AND (to_jsonb(OLD) ->> 'project_id') IS DISTINCT FROM (to_jsonb(NEW) ->> 'project_id') THEN
    RAISE EXCEPTION 'TENANT_PROJECT_IMMUTABLE' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;

DO $$
DECLARE
  table_name TEXT;
BEGIN
  FOREACH table_name IN ARRAY ARRAY[
    'users','sessions','supabase_sessions','projects','project_workspace_documents','project_members','assets',
    'workflows','jobs','workflow_runs','workflow_node_runs','job_events',
    'video_generation_approvals','model_usage_events','evidence_records','evidence_record_events',
    'campaign_delivery_packs','creative_project_artifacts','creative_graph_snapshots','audit_events',
    'timelines','reviews','consents','video_pipeline_checkpoints','transformation_plans',
    'control_remediation_actions','control_remediation_evidence','control_remediation_history'
  ] LOOP
    EXECUTE format('ALTER TABLE executive_visuals_core.%I ENABLE ROW LEVEL SECURITY', table_name);
  END LOOP;
END;
$$;

-- Identity and session rows are visible only to their authenticated subject.
DROP POLICY IF EXISTS users_self_select ON executive_visuals_core.users;
CREATE POLICY users_self_select ON executive_visuals_core.users
  FOR SELECT USING (id = executive_visuals_core.current_actor_id());
DROP POLICY IF EXISTS users_self_insert ON executive_visuals_core.users;
CREATE POLICY users_self_insert ON executive_visuals_core.users
  FOR INSERT WITH CHECK (id = executive_visuals_core.current_actor_id());
DROP POLICY IF EXISTS users_self_update ON executive_visuals_core.users;
CREATE POLICY users_self_update ON executive_visuals_core.users
  FOR UPDATE USING (id = executive_visuals_core.current_actor_id())
  WITH CHECK (id = executive_visuals_core.current_actor_id());

DROP POLICY IF EXISTS sessions_self_select ON executive_visuals_core.sessions;
CREATE POLICY sessions_self_select ON executive_visuals_core.sessions
  FOR SELECT USING (user_id = executive_visuals_core.current_actor_id());
DROP POLICY IF EXISTS sessions_self_insert ON executive_visuals_core.sessions;
CREATE POLICY sessions_self_insert ON executive_visuals_core.sessions
  FOR INSERT WITH CHECK (user_id = executive_visuals_core.current_actor_id());
DROP POLICY IF EXISTS sessions_self_delete ON executive_visuals_core.sessions;
CREATE POLICY sessions_self_delete ON executive_visuals_core.sessions
  FOR DELETE USING (user_id = executive_visuals_core.current_actor_id());

-- Encrypted Supabase credentials are accessed only through a transaction-local
-- opaque token-hash capability. Insert and cleanup remain actor-scoped.
DROP POLICY IF EXISTS supabase_sessions_token_select ON executive_visuals_core.supabase_sessions;
CREATE POLICY supabase_sessions_token_select ON executive_visuals_core.supabase_sessions
  FOR SELECT USING (
    token_hash = NULLIF(current_setting('app.current_session_token_hash', true), '')
  );
DROP POLICY IF EXISTS supabase_sessions_actor_insert ON executive_visuals_core.supabase_sessions;
CREATE POLICY supabase_sessions_actor_insert ON executive_visuals_core.supabase_sessions
  FOR INSERT WITH CHECK (user_id = executive_visuals_core.current_actor_id());
DROP POLICY IF EXISTS supabase_sessions_token_update ON executive_visuals_core.supabase_sessions;
CREATE POLICY supabase_sessions_token_update ON executive_visuals_core.supabase_sessions
  FOR UPDATE USING (
    token_hash = NULLIF(current_setting('app.current_session_token_hash', true), '')
  )
  WITH CHECK (
    token_hash = NULLIF(current_setting('app.current_session_token_hash', true), '')
  );
DROP POLICY IF EXISTS supabase_sessions_token_or_expired_delete ON executive_visuals_core.supabase_sessions;
CREATE POLICY supabase_sessions_token_or_expired_delete ON executive_visuals_core.supabase_sessions
  FOR DELETE USING (
    token_hash = NULLIF(current_setting('app.current_session_token_hash', true), '')
    OR (
      user_id = executive_visuals_core.current_actor_id()
      AND expires_at <= to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
    )
  );

-- Project membership is the single source of workspace read/edit/review authority.
DROP POLICY IF EXISTS projects_member_select ON executive_visuals_core.projects;
CREATE POLICY projects_member_select ON executive_visuals_core.projects
  FOR SELECT USING (executive_visuals_core.project_can_read(id));
DROP POLICY IF EXISTS projects_owner_insert ON executive_visuals_core.projects;
CREATE POLICY projects_owner_insert ON executive_visuals_core.projects
  FOR INSERT WITH CHECK (owner_id = executive_visuals_core.current_actor_id());
DROP POLICY IF EXISTS projects_editor_update ON executive_visuals_core.projects;
CREATE POLICY projects_editor_update ON executive_visuals_core.projects
  FOR UPDATE USING (executive_visuals_core.project_can_edit(id))
  WITH CHECK (
    executive_visuals_core.project_can_edit(id)
    AND owner_id = executive_visuals_core.project_owner_id(id)
  );
DROP POLICY IF EXISTS project_members_project_select ON executive_visuals_core.project_members;
CREATE POLICY project_members_project_select ON executive_visuals_core.project_members
  FOR SELECT USING (executive_visuals_core.project_can_read(project_id));
DROP POLICY IF EXISTS project_members_owner_insert ON executive_visuals_core.project_members;
CREATE POLICY project_members_owner_insert ON executive_visuals_core.project_members
  FOR INSERT WITH CHECK (
    executive_visuals_core.project_access_role(project_id) = 'owner'
    AND invited_by = executive_visuals_core.current_actor_id()
  );
DROP POLICY IF EXISTS project_members_owner_update ON executive_visuals_core.project_members;
CREATE POLICY project_members_owner_update ON executive_visuals_core.project_members
  FOR UPDATE USING (executive_visuals_core.project_access_role(project_id) = 'owner')
  WITH CHECK (executive_visuals_core.project_access_role(project_id) = 'owner');
DROP POLICY IF EXISTS project_members_owner_delete ON executive_visuals_core.project_members;
CREATE POLICY project_members_owner_delete ON executive_visuals_core.project_members
  FOR DELETE USING (executive_visuals_core.project_access_role(project_id) = 'owner');

DROP POLICY IF EXISTS project_documents_read ON executive_visuals_core.project_workspace_documents;
CREATE POLICY project_documents_read ON executive_visuals_core.project_workspace_documents
  FOR SELECT USING (executive_visuals_core.project_can_read(project_id));
DROP POLICY IF EXISTS project_documents_insert ON executive_visuals_core.project_workspace_documents;
CREATE POLICY project_documents_insert ON executive_visuals_core.project_workspace_documents
  FOR INSERT WITH CHECK (executive_visuals_core.project_can_edit(project_id));
DROP POLICY IF EXISTS project_documents_update ON executive_visuals_core.project_workspace_documents;
CREATE POLICY project_documents_update ON executive_visuals_core.project_workspace_documents
  FOR UPDATE USING (executive_visuals_core.project_can_edit(project_id))
  WITH CHECK (executive_visuals_core.project_can_edit(project_id));
DROP POLICY IF EXISTS project_documents_delete ON executive_visuals_core.project_workspace_documents;
CREATE POLICY project_documents_delete ON executive_visuals_core.project_workspace_documents
  FOR DELETE USING (executive_visuals_core.project_can_edit(project_id));

-- Project-scoped creative and execution records.
DROP POLICY IF EXISTS assets_project_read ON executive_visuals_core.assets;
CREATE POLICY assets_project_read ON executive_visuals_core.assets
  FOR SELECT USING (
    (project_id IS NULL AND owner_id = executive_visuals_core.current_actor_id())
    OR executive_visuals_core.project_can_read(project_id)
  );
DROP POLICY IF EXISTS assets_project_insert ON executive_visuals_core.assets;
CREATE POLICY assets_project_insert ON executive_visuals_core.assets
  FOR INSERT WITH CHECK (
    owner_id = executive_visuals_core.current_actor_id()
    AND (project_id IS NULL OR executive_visuals_core.project_can_edit(project_id))
  );
DROP POLICY IF EXISTS assets_project_update ON executive_visuals_core.assets;
CREATE POLICY assets_project_update ON executive_visuals_core.assets
  FOR UPDATE USING (
    (project_id IS NULL AND owner_id = executive_visuals_core.current_actor_id())
    OR executive_visuals_core.project_can_edit(project_id)
  )
  WITH CHECK (
    (project_id IS NULL AND owner_id = executive_visuals_core.current_actor_id())
    OR executive_visuals_core.project_can_edit(project_id)
  );
DROP POLICY IF EXISTS assets_project_delete ON executive_visuals_core.assets;
CREATE POLICY assets_project_delete ON executive_visuals_core.assets
  FOR DELETE USING (
    (project_id IS NULL AND owner_id = executive_visuals_core.current_actor_id())
    OR executive_visuals_core.project_access_role(project_id) = 'owner'
  );

DROP POLICY IF EXISTS workflows_project_read ON executive_visuals_core.workflows;
CREATE POLICY workflows_project_read ON executive_visuals_core.workflows
  FOR SELECT USING (
    (project_id IS NULL AND owner_id = executive_visuals_core.current_actor_id())
    OR executive_visuals_core.project_can_read(project_id)
  );
DROP POLICY IF EXISTS workflows_project_insert ON executive_visuals_core.workflows;
CREATE POLICY workflows_project_insert ON executive_visuals_core.workflows
  FOR INSERT WITH CHECK (
    owner_id = executive_visuals_core.current_actor_id()
    AND (project_id IS NULL OR executive_visuals_core.project_can_edit(project_id))
  );
DROP POLICY IF EXISTS workflows_project_update ON executive_visuals_core.workflows;
CREATE POLICY workflows_project_update ON executive_visuals_core.workflows
  FOR UPDATE USING (
    (project_id IS NULL AND owner_id = executive_visuals_core.current_actor_id())
    OR executive_visuals_core.project_can_edit(project_id)
  )
  WITH CHECK (
    (project_id IS NULL AND owner_id = executive_visuals_core.current_actor_id())
    OR executive_visuals_core.project_can_edit(project_id)
  );
DROP POLICY IF EXISTS workflows_project_delete ON executive_visuals_core.workflows;
CREATE POLICY workflows_project_delete ON executive_visuals_core.workflows
  FOR DELETE USING (
    (project_id IS NULL AND owner_id = executive_visuals_core.current_actor_id())
    OR executive_visuals_core.project_access_role(project_id) = 'owner'
  );

DROP POLICY IF EXISTS jobs_project_read ON executive_visuals_core.jobs;
CREATE POLICY jobs_project_read ON executive_visuals_core.jobs
  FOR SELECT USING (
    owner_id = executive_visuals_core.current_actor_id()
    OR executive_visuals_core.project_can_read(project_id)
  );
DROP POLICY IF EXISTS jobs_project_insert ON executive_visuals_core.jobs;
CREATE POLICY jobs_project_insert ON executive_visuals_core.jobs
  FOR INSERT WITH CHECK (
    owner_id = executive_visuals_core.current_actor_id()
    AND (project_id IS NULL OR executive_visuals_core.project_can_edit(project_id))
  );
DROP POLICY IF EXISTS jobs_project_update ON executive_visuals_core.jobs;
CREATE POLICY jobs_project_update ON executive_visuals_core.jobs
  FOR UPDATE USING (
    owner_id = executive_visuals_core.current_actor_id()
    OR executive_visuals_core.project_can_edit(project_id)
  )
  WITH CHECK (
    owner_id = executive_visuals_core.current_actor_id()
    OR executive_visuals_core.project_can_edit(project_id)
  );
DROP POLICY IF EXISTS workflow_runs_project_read ON executive_visuals_core.workflow_runs;
CREATE POLICY workflow_runs_project_read ON executive_visuals_core.workflow_runs
  FOR SELECT USING (
    owner_id = executive_visuals_core.current_actor_id()
    OR executive_visuals_core.project_can_read(project_id)
  );
DROP POLICY IF EXISTS workflow_runs_project_insert ON executive_visuals_core.workflow_runs;
CREATE POLICY workflow_runs_project_insert ON executive_visuals_core.workflow_runs
  FOR INSERT WITH CHECK (
    owner_id = executive_visuals_core.current_actor_id()
    AND (project_id IS NULL OR executive_visuals_core.project_can_edit(project_id))
  );
DROP POLICY IF EXISTS workflow_runs_project_update ON executive_visuals_core.workflow_runs;
CREATE POLICY workflow_runs_project_update ON executive_visuals_core.workflow_runs
  FOR UPDATE USING (
    owner_id = executive_visuals_core.current_actor_id()
    OR executive_visuals_core.project_can_edit(project_id)
  )
  WITH CHECK (
    owner_id = executive_visuals_core.current_actor_id()
    OR executive_visuals_core.project_can_edit(project_id)
  );
DROP POLICY IF EXISTS workflow_node_runs_parent_read ON executive_visuals_core.workflow_node_runs;
CREATE POLICY workflow_node_runs_parent_read ON executive_visuals_core.workflow_node_runs
  FOR SELECT USING (
    EXISTS (
      SELECT 1 FROM executive_visuals_core.workflow_runs AS wr
      WHERE wr.id = run_id
        AND (wr.owner_id = executive_visuals_core.current_actor_id()
          OR executive_visuals_core.project_can_read(wr.project_id))
    )
  );
DROP POLICY IF EXISTS workflow_node_runs_parent_insert ON executive_visuals_core.workflow_node_runs;
CREATE POLICY workflow_node_runs_parent_insert ON executive_visuals_core.workflow_node_runs
  FOR INSERT WITH CHECK (
    EXISTS (
      SELECT 1 FROM executive_visuals_core.workflow_runs AS wr
      WHERE wr.id = run_id
        AND (wr.owner_id = executive_visuals_core.current_actor_id()
          OR executive_visuals_core.project_can_edit(wr.project_id))
    )
  );
DROP POLICY IF EXISTS workflow_node_runs_parent_update ON executive_visuals_core.workflow_node_runs;
CREATE POLICY workflow_node_runs_parent_update ON executive_visuals_core.workflow_node_runs
  FOR UPDATE USING (
    EXISTS (
      SELECT 1 FROM executive_visuals_core.workflow_runs AS wr
      WHERE wr.id = run_id
        AND (wr.owner_id = executive_visuals_core.current_actor_id()
          OR executive_visuals_core.project_can_edit(wr.project_id))
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM executive_visuals_core.workflow_runs AS wr
      WHERE wr.id = run_id
        AND (wr.owner_id = executive_visuals_core.current_actor_id()
          OR executive_visuals_core.project_can_edit(wr.project_id))
    )
  );
-- Append-only events and financial/evidence records.
DROP POLICY IF EXISTS job_events_owner_read ON executive_visuals_core.job_events;
CREATE POLICY job_events_owner_read ON executive_visuals_core.job_events
  FOR SELECT USING (
    owner_id = executive_visuals_core.current_actor_id()
    OR EXISTS (
      SELECT 1 FROM executive_visuals_core.jobs AS j
      WHERE j.id = job_id
        AND (j.owner_id = executive_visuals_core.current_actor_id()
          OR executive_visuals_core.project_can_read(j.project_id))
    )
  );
DROP POLICY IF EXISTS job_events_owner_insert ON executive_visuals_core.job_events;
CREATE POLICY job_events_owner_insert ON executive_visuals_core.job_events
  FOR INSERT WITH CHECK (
    owner_id = executive_visuals_core.current_actor_id()
    AND EXISTS (
      SELECT 1 FROM executive_visuals_core.jobs AS j
      WHERE j.id = job_id
        AND (j.owner_id = executive_visuals_core.current_actor_id()
          OR executive_visuals_core.project_can_edit(j.project_id))
    )
  );

DROP POLICY IF EXISTS video_approvals_project_read ON executive_visuals_core.video_generation_approvals;
CREATE POLICY video_approvals_project_read ON executive_visuals_core.video_generation_approvals
  FOR SELECT USING (
    owner_id = executive_visuals_core.current_actor_id()
    OR executive_visuals_core.project_can_read(project_id)
  );
DROP POLICY IF EXISTS video_approvals_project_insert ON executive_visuals_core.video_generation_approvals;
CREATE POLICY video_approvals_project_insert ON executive_visuals_core.video_generation_approvals
  FOR INSERT WITH CHECK (
    owner_id = executive_visuals_core.current_actor_id()
    AND (project_id IS NULL OR executive_visuals_core.project_can_edit(project_id))
  );
DROP POLICY IF EXISTS video_approvals_project_update ON executive_visuals_core.video_generation_approvals;
CREATE POLICY video_approvals_project_update ON executive_visuals_core.video_generation_approvals
  FOR UPDATE USING (
    owner_id = executive_visuals_core.current_actor_id()
    OR executive_visuals_core.project_can_edit(project_id)
  )
  WITH CHECK (
    owner_id = executive_visuals_core.current_actor_id()
    OR executive_visuals_core.project_can_edit(project_id)
  );

DROP POLICY IF EXISTS model_usage_project_read ON executive_visuals_core.model_usage_events;
CREATE POLICY model_usage_project_read ON executive_visuals_core.model_usage_events
  FOR SELECT USING (
    owner_id = executive_visuals_core.current_actor_id()
    OR executive_visuals_core.project_can_read(project_id)
  );
DROP POLICY IF EXISTS model_usage_project_insert ON executive_visuals_core.model_usage_events;
CREATE POLICY model_usage_project_insert ON executive_visuals_core.model_usage_events
  FOR INSERT WITH CHECK (
    owner_id = executive_visuals_core.current_actor_id()
    AND (project_id IS NULL OR executive_visuals_core.project_can_edit(project_id))
  );

DROP POLICY IF EXISTS evidence_records_project_read ON executive_visuals_core.evidence_records;
CREATE POLICY evidence_records_project_read ON executive_visuals_core.evidence_records
  FOR SELECT USING (
    owner_id = executive_visuals_core.current_actor_id()
    OR executive_visuals_core.project_can_read(project_id)
  );
DROP POLICY IF EXISTS evidence_records_project_insert ON executive_visuals_core.evidence_records;
CREATE POLICY evidence_records_project_insert ON executive_visuals_core.evidence_records
  FOR INSERT WITH CHECK (
    owner_id = executive_visuals_core.current_actor_id()
    AND (project_id IS NULL OR executive_visuals_core.project_can_edit(project_id))
  );
DROP POLICY IF EXISTS evidence_records_project_update ON executive_visuals_core.evidence_records;
CREATE POLICY evidence_records_project_update ON executive_visuals_core.evidence_records
  FOR UPDATE USING (
    owner_id = executive_visuals_core.current_actor_id()
    OR executive_visuals_core.project_can_edit(project_id)
  )
  WITH CHECK (
    owner_id = executive_visuals_core.current_actor_id()
    OR executive_visuals_core.project_can_edit(project_id)
  );

DROP POLICY IF EXISTS evidence_events_parent_read ON executive_visuals_core.evidence_record_events;
CREATE POLICY evidence_events_parent_read ON executive_visuals_core.evidence_record_events
  FOR SELECT USING (
    actor_id = executive_visuals_core.current_actor_id()
    OR EXISTS (
      SELECT 1 FROM executive_visuals_core.evidence_records AS e
      WHERE e.id = evidence_id
        AND (e.owner_id = executive_visuals_core.current_actor_id()
          OR executive_visuals_core.project_can_read(e.project_id))
    )
  );
DROP POLICY IF EXISTS evidence_events_parent_insert ON executive_visuals_core.evidence_record_events;
CREATE POLICY evidence_events_parent_insert ON executive_visuals_core.evidence_record_events
  FOR INSERT WITH CHECK (
    actor_id = executive_visuals_core.current_actor_id()
    AND EXISTS (
      SELECT 1 FROM executive_visuals_core.evidence_records AS e
      WHERE e.id = evidence_id
        AND (e.owner_id = executive_visuals_core.current_actor_id()
          OR executive_visuals_core.project_can_edit(e.project_id))
    )
  );

DROP POLICY IF EXISTS campaign_packs_project_read ON executive_visuals_core.campaign_delivery_packs;
CREATE POLICY campaign_packs_project_read ON executive_visuals_core.campaign_delivery_packs
  FOR SELECT USING (executive_visuals_core.project_can_read(project_id));
DROP POLICY IF EXISTS campaign_packs_project_insert ON executive_visuals_core.campaign_delivery_packs;
CREATE POLICY campaign_packs_project_insert ON executive_visuals_core.campaign_delivery_packs
  FOR INSERT WITH CHECK (
    created_by = executive_visuals_core.current_actor_id()
    AND executive_visuals_core.project_can_edit(project_id)
  );

DROP POLICY IF EXISTS creative_artifacts_project_read ON executive_visuals_core.creative_project_artifacts;
CREATE POLICY creative_artifacts_project_read ON executive_visuals_core.creative_project_artifacts
  FOR SELECT USING (executive_visuals_core.project_can_read(project_id));
DROP POLICY IF EXISTS creative_artifacts_project_insert ON executive_visuals_core.creative_project_artifacts;
CREATE POLICY creative_artifacts_project_insert ON executive_visuals_core.creative_project_artifacts
  FOR INSERT WITH CHECK (
    created_by = executive_visuals_core.current_actor_id()
    AND executive_visuals_core.project_can_edit(project_id)
  );

DROP POLICY IF EXISTS creative_graph_project_read ON executive_visuals_core.creative_graph_snapshots;
CREATE POLICY creative_graph_project_read ON executive_visuals_core.creative_graph_snapshots
  FOR SELECT USING (executive_visuals_core.project_can_read(project_id));
DROP POLICY IF EXISTS creative_graph_project_insert ON executive_visuals_core.creative_graph_snapshots;
CREATE POLICY creative_graph_project_insert ON executive_visuals_core.creative_graph_snapshots
  FOR INSERT WITH CHECK (
    owner_id = executive_visuals_core.current_actor_id()
    AND executive_visuals_core.project_can_edit(project_id)
  );

DROP POLICY IF EXISTS audit_events_project_read ON executive_visuals_core.audit_events;
CREATE POLICY audit_events_project_read ON executive_visuals_core.audit_events
  FOR SELECT USING (
    owner_id = executive_visuals_core.current_actor_id()
    OR executive_visuals_core.project_can_read(project_id)
  );
DROP POLICY IF EXISTS audit_events_owner_insert ON executive_visuals_core.audit_events;
CREATE POLICY audit_events_owner_insert ON executive_visuals_core.audit_events
  FOR INSERT WITH CHECK (owner_id = executive_visuals_core.current_actor_id());

-- Timelines, reviews, consents and transformation/remediation workspaces.
DROP POLICY IF EXISTS timelines_project_read ON executive_visuals_core.timelines;
CREATE POLICY timelines_project_read ON executive_visuals_core.timelines
  FOR SELECT USING (
    owner_id = executive_visuals_core.current_actor_id()
    OR executive_visuals_core.project_can_read(project_id)
  );
DROP POLICY IF EXISTS timelines_project_insert ON executive_visuals_core.timelines;
CREATE POLICY timelines_project_insert ON executive_visuals_core.timelines
  FOR INSERT WITH CHECK (
    owner_id = executive_visuals_core.current_actor_id()
    AND (project_id IS NULL OR executive_visuals_core.project_can_edit(project_id))
  );
DROP POLICY IF EXISTS timelines_project_update ON executive_visuals_core.timelines;
CREATE POLICY timelines_project_update ON executive_visuals_core.timelines
  FOR UPDATE USING (
    owner_id = executive_visuals_core.current_actor_id()
    OR executive_visuals_core.project_can_edit(project_id)
  )
  WITH CHECK (
    owner_id = executive_visuals_core.current_actor_id()
    OR executive_visuals_core.project_can_edit(project_id)
  );
DROP POLICY IF EXISTS timelines_project_delete ON executive_visuals_core.timelines;
CREATE POLICY timelines_project_delete ON executive_visuals_core.timelines
  FOR DELETE USING (
    owner_id = executive_visuals_core.current_actor_id()
    OR executive_visuals_core.project_access_role(project_id) = 'owner'
  );

DROP POLICY IF EXISTS reviews_project_read ON executive_visuals_core.reviews;
CREATE POLICY reviews_project_read ON executive_visuals_core.reviews
  FOR SELECT USING (
    owner_id = executive_visuals_core.current_actor_id()
    OR executive_visuals_core.project_can_read(project_id)
  );
DROP POLICY IF EXISTS reviews_project_insert ON executive_visuals_core.reviews;
CREATE POLICY reviews_project_insert ON executive_visuals_core.reviews
  FOR INSERT WITH CHECK (
    owner_id = executive_visuals_core.current_actor_id()
    AND executive_visuals_core.project_can_review(project_id)
  );
DROP POLICY IF EXISTS reviews_project_update ON executive_visuals_core.reviews;
CREATE POLICY reviews_project_update ON executive_visuals_core.reviews
  FOR UPDATE USING (
    owner_id = executive_visuals_core.current_actor_id()
    OR executive_visuals_core.project_can_edit(project_id)
  )
  WITH CHECK (
    owner_id = executive_visuals_core.current_actor_id()
    OR executive_visuals_core.project_can_edit(project_id)
  );
DROP POLICY IF EXISTS reviews_owner_delete ON executive_visuals_core.reviews;
CREATE POLICY reviews_owner_delete ON executive_visuals_core.reviews
  FOR DELETE USING (owner_id = executive_visuals_core.current_actor_id());

DROP POLICY IF EXISTS consents_project_read ON executive_visuals_core.consents;
CREATE POLICY consents_project_read ON executive_visuals_core.consents
  FOR SELECT USING (
    owner_id = executive_visuals_core.current_actor_id()
    OR executive_visuals_core.project_can_read(project_id)
  );
DROP POLICY IF EXISTS consents_project_insert ON executive_visuals_core.consents;
CREATE POLICY consents_project_insert ON executive_visuals_core.consents
  FOR INSERT WITH CHECK (
    owner_id = executive_visuals_core.current_actor_id()
    AND (project_id IS NULL OR executive_visuals_core.project_can_edit(project_id))
  );
DROP POLICY IF EXISTS consents_owner_update ON executive_visuals_core.consents;
CREATE POLICY consents_owner_update ON executive_visuals_core.consents
  FOR UPDATE USING (owner_id = executive_visuals_core.current_actor_id())
  WITH CHECK (owner_id = executive_visuals_core.current_actor_id());

DROP POLICY IF EXISTS checkpoints_project_read ON executive_visuals_core.video_pipeline_checkpoints;
CREATE POLICY checkpoints_project_read ON executive_visuals_core.video_pipeline_checkpoints
  FOR SELECT USING (
    owner_id = executive_visuals_core.current_actor_id()
    OR executive_visuals_core.project_can_read(project_id)
  );
DROP POLICY IF EXISTS checkpoints_project_insert ON executive_visuals_core.video_pipeline_checkpoints;
CREATE POLICY checkpoints_project_insert ON executive_visuals_core.video_pipeline_checkpoints
  FOR INSERT WITH CHECK (
    owner_id = executive_visuals_core.current_actor_id()
    AND executive_visuals_core.project_can_edit(project_id)
  );
DROP POLICY IF EXISTS checkpoints_project_update ON executive_visuals_core.video_pipeline_checkpoints;
CREATE POLICY checkpoints_project_update ON executive_visuals_core.video_pipeline_checkpoints
  FOR UPDATE USING (
    owner_id = executive_visuals_core.current_actor_id()
    OR executive_visuals_core.project_can_edit(project_id)
  )
  WITH CHECK (
    owner_id = executive_visuals_core.current_actor_id()
    OR executive_visuals_core.project_can_edit(project_id)
  );
DROP POLICY IF EXISTS checkpoints_owner_delete ON executive_visuals_core.video_pipeline_checkpoints;
CREATE POLICY checkpoints_owner_delete ON executive_visuals_core.video_pipeline_checkpoints
  FOR DELETE USING (owner_id = executive_visuals_core.current_actor_id());

DROP POLICY IF EXISTS transformation_plans_project_read ON executive_visuals_core.transformation_plans;
CREATE POLICY transformation_plans_project_read ON executive_visuals_core.transformation_plans
  FOR SELECT USING (
    owner_id = executive_visuals_core.current_actor_id()
    OR executive_visuals_core.project_can_read(project_id)
  );
DROP POLICY IF EXISTS transformation_plans_project_insert ON executive_visuals_core.transformation_plans;
CREATE POLICY transformation_plans_project_insert ON executive_visuals_core.transformation_plans
  FOR INSERT WITH CHECK (
    owner_id = executive_visuals_core.current_actor_id()
    AND (project_id IS NULL OR executive_visuals_core.project_can_edit(project_id))
  );
DROP POLICY IF EXISTS transformation_plans_project_update ON executive_visuals_core.transformation_plans;
CREATE POLICY transformation_plans_project_update ON executive_visuals_core.transformation_plans
  FOR UPDATE USING (
    owner_id = executive_visuals_core.current_actor_id()
    OR executive_visuals_core.project_can_edit(project_id)
  )
  WITH CHECK (
    owner_id = executive_visuals_core.current_actor_id()
    OR executive_visuals_core.project_can_edit(project_id)
  );
DROP POLICY IF EXISTS transformation_plans_project_delete ON executive_visuals_core.transformation_plans;
CREATE POLICY transformation_plans_project_delete ON executive_visuals_core.transformation_plans
  FOR DELETE USING (
    owner_id = executive_visuals_core.current_actor_id()
    OR executive_visuals_core.project_access_role(project_id) = 'owner'
  );

DROP POLICY IF EXISTS remediation_actions_project_read ON executive_visuals_core.control_remediation_actions;
CREATE POLICY remediation_actions_project_read ON executive_visuals_core.control_remediation_actions
  FOR SELECT USING (
    owner_id = executive_visuals_core.current_actor_id()
    OR executive_visuals_core.project_can_read(project_id)
  );
DROP POLICY IF EXISTS remediation_actions_project_insert ON executive_visuals_core.control_remediation_actions;
CREATE POLICY remediation_actions_project_insert ON executive_visuals_core.control_remediation_actions
  FOR INSERT WITH CHECK (
    owner_id = executive_visuals_core.current_actor_id()
    AND (project_id IS NULL OR executive_visuals_core.project_can_edit(project_id))
  );
DROP POLICY IF EXISTS remediation_actions_project_update ON executive_visuals_core.control_remediation_actions;
CREATE POLICY remediation_actions_project_update ON executive_visuals_core.control_remediation_actions
  FOR UPDATE USING (
    owner_id = executive_visuals_core.current_actor_id()
    OR executive_visuals_core.project_can_edit(project_id)
  )
  WITH CHECK (
    owner_id = executive_visuals_core.current_actor_id()
    OR executive_visuals_core.project_can_edit(project_id)
  );
DROP POLICY IF EXISTS remediation_actions_project_delete ON executive_visuals_core.control_remediation_actions;
CREATE POLICY remediation_actions_project_delete ON executive_visuals_core.control_remediation_actions
  FOR DELETE USING (
    owner_id = executive_visuals_core.current_actor_id()
    OR executive_visuals_core.project_access_role(project_id) = 'owner'
  );

DROP POLICY IF EXISTS remediation_evidence_parent_read ON executive_visuals_core.control_remediation_evidence;
CREATE POLICY remediation_evidence_parent_read ON executive_visuals_core.control_remediation_evidence
  FOR SELECT USING (
    EXISTS (
      SELECT 1 FROM executive_visuals_core.control_remediation_actions AS a
      WHERE a.id = action_id
        AND (a.owner_id = executive_visuals_core.current_actor_id()
          OR executive_visuals_core.project_can_read(a.project_id))
    )
  );
DROP POLICY IF EXISTS remediation_evidence_parent_insert ON executive_visuals_core.control_remediation_evidence;
CREATE POLICY remediation_evidence_parent_insert ON executive_visuals_core.control_remediation_evidence
  FOR INSERT WITH CHECK (
    submitted_by = executive_visuals_core.current_actor_id()
    AND EXISTS (
      SELECT 1 FROM executive_visuals_core.control_remediation_actions AS a
      WHERE a.id = action_id
        AND (a.owner_id = executive_visuals_core.current_actor_id()
          OR executive_visuals_core.project_can_edit(a.project_id))
    )
  );

DROP POLICY IF EXISTS remediation_history_parent_read ON executive_visuals_core.control_remediation_history;
CREATE POLICY remediation_history_parent_read ON executive_visuals_core.control_remediation_history
  FOR SELECT USING (
    actor_id = executive_visuals_core.current_actor_id()
    OR EXISTS (
      SELECT 1 FROM executive_visuals_core.control_remediation_actions AS a
      WHERE a.id = action_id
        AND (a.owner_id = executive_visuals_core.current_actor_id()
          OR executive_visuals_core.project_can_read(a.project_id))
    )
  );
DROP POLICY IF EXISTS remediation_history_parent_insert ON executive_visuals_core.control_remediation_history;
CREATE POLICY remediation_history_parent_insert ON executive_visuals_core.control_remediation_history
  FOR INSERT WITH CHECK (
    actor_id = executive_visuals_core.current_actor_id()
    AND EXISTS (
      SELECT 1 FROM executive_visuals_core.control_remediation_actions AS a
      WHERE a.id = action_id
        AND (a.owner_id = executive_visuals_core.current_actor_id()
          OR executive_visuals_core.project_can_edit(a.project_id))
    )
  );

-- Scope-bearing columns are immutable after creation; reassignment must be an explicit owner workflow.
DO $$
DECLARE
  table_name TEXT;
BEGIN
  FOREACH table_name IN ARRAY ARRAY[
    'projects','assets','workflows','jobs','workflow_runs','video_generation_approvals',
    'model_usage_events','evidence_records','creative_graph_snapshots','audit_events',
    'timelines','reviews','consents','video_pipeline_checkpoints','transformation_plans',
    'control_remediation_actions'
  ] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS tenant_scope_immutable ON executive_visuals_core.%I', table_name);
    EXECUTE format(
      'CREATE TRIGGER tenant_scope_immutable BEFORE UPDATE ON executive_visuals_core.%I FOR EACH ROW EXECUTE FUNCTION executive_visuals_core.guard_tenant_scope_immutable()',
      table_name
    );
  END LOOP;
END;
$$;

REVOKE ALL ON TABLE executive_visuals_core.schema_migrations FROM PUBLIC;
COMMIT;
