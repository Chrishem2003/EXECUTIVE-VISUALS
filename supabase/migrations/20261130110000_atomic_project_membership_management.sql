-- Durable, atomic project-membership changes.
-- The trusted API server calls this function with its server-only Supabase key.
-- Membership mutation and its audit event commit or roll back together.
CREATE OR REPLACE FUNCTION executive_visuals.manage_project_membership(
  p_actor_id uuid,
  p_project_id uuid,
  p_member_id uuid,
  p_role text,
  p_action text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, executive_visuals
AS $function$
DECLARE
  v_owner_id uuid;
  v_previous_role text;
  v_rows integer := 0;
  v_changed boolean := false;
  v_event_type text;
BEGIN
  IF p_actor_id IS NULL OR p_project_id IS NULL OR p_member_id IS NULL THEN
    RAISE EXCEPTION 'Membership identity fields are required' USING ERRCODE = '22023';
  END IF;
  IF p_action NOT IN ('upsert', 'remove') THEN
    RAISE EXCEPTION 'Unsupported membership action' USING ERRCODE = '22023';
  END IF;
  IF p_action = 'upsert' AND p_role NOT IN ('editor', 'reviewer', 'viewer') THEN
    RAISE EXCEPTION 'Unsupported project membership role' USING ERRCODE = '22023';
  END IF;

  SELECT p.owner_id
    INTO v_owner_id
    FROM executive_visuals.projects AS p
   WHERE p.id = p_project_id
     AND p.archived_at IS NULL
   FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Project not found' USING ERRCODE = 'P0002';
  END IF;
  IF v_owner_id <> p_actor_id THEN
    RAISE EXCEPTION 'Only the project owner can manage membership' USING ERRCODE = '42501';
  END IF;
  IF p_member_id = v_owner_id THEN
    RAISE EXCEPTION 'The project owner cannot be added as a member' USING ERRCODE = '22023';
  END IF;

  SELECT m.role
    INTO v_previous_role
    FROM executive_visuals.project_members AS m
   WHERE m.project_id = p_project_id
     AND m.member_id = p_member_id
   FOR UPDATE;

  IF p_action = 'upsert' THEN
    IF v_previous_role IS NULL THEN
      INSERT INTO executive_visuals.project_members(project_id, member_id, role, invited_by)
      VALUES (p_project_id, p_member_id, p_role, p_actor_id);
      v_changed := true;
      v_event_type := 'project.member_added';
    ELSIF v_previous_role IS DISTINCT FROM p_role THEN
      UPDATE executive_visuals.project_members
         SET role = p_role, invited_by = p_actor_id
       WHERE project_id = p_project_id
         AND member_id = p_member_id;
      v_changed := true;
      v_event_type := 'project.member_role_changed';
    END IF;
  ELSE
    DELETE FROM executive_visuals.project_members
     WHERE project_id = p_project_id
       AND member_id = p_member_id;
    GET DIAGNOSTICS v_rows = ROW_COUNT;
    v_changed := v_rows = 1;
    IF v_changed THEN
      v_event_type := 'project.member_removed';
    END IF;
  END IF;

  IF v_changed THEN
    INSERT INTO executive_visuals.audit_events(
      owner_id, project_id, event_type, subject_type, subject_id, details
    ) VALUES (
      v_owner_id,
      p_project_id,
      v_event_type,
      'project_member',
      p_member_id::text,
      jsonb_build_object(
        'memberId', p_member_id,
        'role', CASE WHEN p_action = 'remove' THEN v_previous_role ELSE p_role END,
        'action', p_action
      )
    );
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'changed', v_changed,
    'memberId', p_member_id,
    'role', CASE WHEN p_action = 'remove' THEN v_previous_role ELSE p_role END,
    'action', p_action
  );
END;
$function$;

REVOKE ALL ON FUNCTION executive_visuals.manage_project_membership(uuid, uuid, uuid, text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION executive_visuals.manage_project_membership(uuid, uuid, uuid, text, text) FROM anon, authenticated;
GRANT USAGE ON SCHEMA executive_visuals TO service_role;
GRANT EXECUTE ON FUNCTION executive_visuals.manage_project_membership(uuid, uuid, uuid, text, text) TO service_role;
NOTIFY pgrst, 'reload schema';
