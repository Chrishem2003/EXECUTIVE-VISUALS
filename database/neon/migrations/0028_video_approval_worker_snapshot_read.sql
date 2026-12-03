-- Batch 298: allow the isolated worker to read only an owner/project-scoped approved video snapshot.
-- No direct table grants are added; the SECURITY DEFINER RPC validates all three identifiers.
begin;

revoke all on function executive_visuals.get_video_generation_approval_v1(uuid,uuid,uuid) from public;
grant execute on function executive_visuals.get_video_generation_approval_v1(uuid,uuid,uuid)
  to executive_visuals_worker_login;

commit;
