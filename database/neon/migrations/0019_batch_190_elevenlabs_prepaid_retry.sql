-- Batch 190: ElevenLabs Dubbing v2 prepaid first-language retry lineage.
-- Source-controlled only. Apply to isolated staging after explicit approval.
begin;

alter table executive_visuals.provider_audio_submissions
  add column if not exists parent_request_hash text,
  add column if not exists retry_attempt integer not null default 0;

alter table executive_visuals.provider_audio_submissions
  drop constraint if exists provider_audio_submissions_operation_check;
alter table executive_visuals.provider_audio_submissions
  add constraint provider_audio_submissions_operation_check
  check(operation in (
    'speech.generate','sound_effect.generate','dubbing.create',
    'dubbing.language.create','dubbing.language.regenerate','dubbing.language.retry'
  ));

do $constraints$
begin
  if not exists(
    select 1 from pg_constraint where conrelid='executive_visuals.provider_audio_submissions'::regclass
      and conname='provider_audio_prepaid_retry_parent_hash'
  ) then
    alter table executive_visuals.provider_audio_submissions
      add constraint provider_audio_prepaid_retry_parent_hash
      check(parent_request_hash is null or parent_request_hash ~ '^[a-f0-9]{64}$');
  end if;
  if not exists(
    select 1 from pg_constraint where conrelid='executive_visuals.provider_audio_submissions'::regclass
      and conname='provider_audio_prepaid_retry_attempt'
  ) then
    alter table executive_visuals.provider_audio_submissions
      add constraint provider_audio_prepaid_retry_attempt
      check(
        (operation='dubbing.language.retry' and parent_request_hash is not null and retry_attempt between 1 and 20)
        or (operation<>'dubbing.language.retry' and parent_request_hash is null and retry_attempt=0)
      );
  end if;
  if not exists(
    select 1 from pg_constraint where conrelid='executive_visuals.provider_audio_submissions'::regclass
      and conname='provider_audio_prepaid_retry_parent_fk'
  ) then
    alter table executive_visuals.provider_audio_submissions
      add constraint provider_audio_prepaid_retry_parent_fk
      foreign key(owner_id,provider,parent_request_hash)
      references executive_visuals.provider_audio_submissions(owner_id,provider,request_hash)
      on delete restrict;
  end if;
end $constraints$;

create unique index if not exists ev_provider_audio_prepaid_retry_attempt
  on executive_visuals.provider_audio_submissions(owner_id,provider,parent_request_hash,retry_attempt)
  where operation='dubbing.language.retry';
create index if not exists ev_provider_audio_provider_project_lookup
  on executive_visuals.provider_audio_submissions(owner_id,project_scope_id,provider,provider_project_id,created_at)
  where provider_project_id is not null;

comment on column executive_visuals.provider_audio_submissions.parent_request_hash is
  'Original project-creation request hash for a first-language retry that reuses the already-paid project prepayment.';
comment on column executive_visuals.provider_audio_submissions.retry_attempt is
  'Monotonic, owner-scoped first-language retry attempt number, bounded to 20.';

-- The table already has FORCE RLS and owner policies from Batch 178. This
-- migration adds no direct grants and does not alter worker/provider gates.
commit;
