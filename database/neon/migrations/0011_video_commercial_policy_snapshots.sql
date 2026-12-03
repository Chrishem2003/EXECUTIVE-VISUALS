-- Persist the exact server-owned commercial policy used to reserve each
-- customer's maximum credit exposure. Existing rows remain nullable for
-- backward-compatible reconciliation; new commercial providers are required
-- by application code to store a valid snapshot before enqueue.
begin;

alter table executive_visuals.video_generation_approval_shots
  add column if not exists commercial_policy_snapshot jsonb;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname='video_generation_approval_shots_commercial_policy_snapshot_check'
      and conrelid='executive_visuals.video_generation_approval_shots'::regclass
  ) then
    alter table executive_visuals.video_generation_approval_shots
      add constraint video_generation_approval_shots_commercial_policy_snapshot_check
      check (
        commercial_policy_snapshot is null or
        (jsonb_typeof(commercial_policy_snapshot)='object' and octet_length(commercial_policy_snapshot::text)<=8192)
      );
  end if;
end $$;

commit;
