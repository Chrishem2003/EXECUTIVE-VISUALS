-- Freeze the commercial pricing policy used to reserve Neon staging customer credits.
-- Source-controlled only. Do not apply to the connected Neon branch without explicit approval.
begin;

alter table executive_visuals.video_generation_approval_shots
  add column if not exists commercial_policy_snapshot jsonb;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conrelid='executive_visuals.video_generation_approval_shots'::regclass
      and conname='video_generation_approval_shots_commercial_policy_snapshot_check'
  ) then
    alter table executive_visuals.video_generation_approval_shots
      add constraint video_generation_approval_shots_commercial_policy_snapshot_check
      check (
        commercial_policy_snapshot is null or (
          jsonb_typeof(commercial_policy_snapshot)='object'
          and octet_length(commercial_policy_snapshot::text)<=8000
        )
      );
  end if;
end $$;

commit;
