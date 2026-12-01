-- Batch 186: recoverable, lease-fenced ElevenLabs dubbing completion.
-- Source-controlled only. Apply only to the isolated staging branch after explicit approval.
begin;

alter table executive_visuals.provider_audio_submissions
  add column if not exists completion_claim_worker text,
  add column if not exists completion_claim_token uuid,
  add column if not exists completion_lease_expires_at timestamptz,
  add column if not exists completion_attempt_count integer not null default 0,
  add column if not exists completion_checkpoint text not null default 'none';

update executive_visuals.provider_audio_submissions
set completion_checkpoint = case
  when state = 'completed' and output_asset_id is not null then 'settled'
  when state = 'failed' then 'failed'
  when state = 'processing' and output_asset_id is not null then 'output_ingested'
  else completion_checkpoint
end
where completion_checkpoint = 'none';

-- Fence any legacy processing rows that predate task-level leases. Their
-- synthetic lease expires immediately so the first Batch 186 worker can safely
-- reclaim them with a new token instead of leaving them stuck forever.
update executive_visuals.provider_audio_submissions
set completion_claim_worker = 'batch-186-migration-recovery',
    completion_claim_token = gen_random_uuid(),
    completion_lease_expires_at = clock_timestamp()
where state = 'processing' and completion_claim_token is null;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conrelid='executive_visuals.provider_audio_submissions'::regclass
      and conname='provider_audio_completion_lease_pair'
  ) then
    alter table executive_visuals.provider_audio_submissions
      add constraint provider_audio_completion_lease_pair
      check (
        (completion_claim_worker is null) = (completion_claim_token is null)
        and (completion_claim_token is null) = (completion_lease_expires_at is null)
      );
  end if;
  if not exists (
    select 1 from pg_constraint
    where conrelid='executive_visuals.provider_audio_submissions'::regclass
      and conname='provider_audio_completion_attempt_count'
  ) then
    alter table executive_visuals.provider_audio_submissions
      add constraint provider_audio_completion_attempt_count
      check (completion_attempt_count >= 0 and completion_attempt_count <= 1000000);
  end if;
  if not exists (
    select 1 from pg_constraint
    where conrelid='executive_visuals.provider_audio_submissions'::regclass
      and conname='provider_audio_completion_checkpoint'
  ) then
    alter table executive_visuals.provider_audio_submissions
      add constraint provider_audio_completion_checkpoint
      check (completion_checkpoint in ('none','output_ingested','settled','failed'));
  end if;
end $$;

create index if not exists ev_provider_audio_completion_lease
  on executive_visuals.provider_audio_submissions(completion_lease_expires_at)
  where state='processing' and completion_claim_token is not null;

-- The Batch 178 repository uses owner-scoped direct DML under FORCE RLS.
-- Table grants alone are insufficient without schema USAGE for the runtime roles.
grant usage on schema executive_visuals to executive_visuals_api_login,executive_visuals_worker_login;

commit;
