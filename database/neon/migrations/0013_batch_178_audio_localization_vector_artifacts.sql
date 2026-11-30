-- Batch 178: durable audio submissions, localization orchestration and vector design artifacts.
-- Apply only to the isolated executive-visuals-staging Neon branch after explicit approval.
-- This migration does not create infrastructure, enable providers or authorize generation spend.
begin;
create schema if not exists executive_visuals;

create table if not exists executive_visuals.provider_audio_submissions (
 id uuid primary key default gen_random_uuid(),
 owner_id uuid not null,
 project_scope_id uuid,
 provider text not null check(provider='elevenlabs'),
 operation text not null check(operation in ('speech.generate','sound_effect.generate','dubbing.create')),
 request_hash text not null check(request_hash ~ '^[a-f0-9]{64}$'),
 source_asset_id uuid,
 target_language text,
 source_language text,
 source_audio_seconds numeric(12,3) check(source_audio_seconds is null or source_audio_seconds between 0.5 and 10800),
 quote_id text,
 reservation_id text not null,
 rate_card_version text not null,
 state text not null default 'submitting' check(state in ('submitting','submitted','processing','completed','failed','reconciliation_required')),
 provider_project_id text,
 provider_language_id text,
 output_asset_id uuid,
 error_code text,
 created_at timestamptz not null default clock_timestamp(),
 updated_at timestamptz not null default clock_timestamp(),
 unique(owner_id,provider,request_hash),
 check((provider_project_id is null)=(provider_language_id is null))
);
create index if not exists ev_provider_audio_owner_idx on executive_visuals.provider_audio_submissions(owner_id,created_at desc);
create index if not exists ev_provider_audio_project_idx on executive_visuals.provider_audio_submissions(owner_id,project_scope_id,created_at desc);
create unique index if not exists ev_provider_audio_external_task_idx on executive_visuals.provider_audio_submissions(provider,provider_project_id,provider_language_id)
 where provider_project_id is not null and provider_language_id is not null;

create table if not exists executive_visuals.localization_locales (
 id uuid primary key default gen_random_uuid(),
 owner_id uuid not null,
 project_id uuid not null,
 source_asset_id uuid not null,
 source_locale text,
 target_locale text not null check(target_locale ~ '^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$'),
 glossary_version text not null,
 voice_consent_ref uuid not null,
 stages_json jsonb not null check(jsonb_typeof(stages_json)='array'),
 stage_outputs_json jsonb not null default '{}'::jsonb check(jsonb_typeof(stage_outputs_json)='object'),
 revision integer not null default 1 check(revision>0),
 claim_stage text,
 claim_token uuid,
 claim_worker text,
 lease_expires_at timestamptz,
 created_at timestamptz not null default clock_timestamp(),
 updated_at timestamptz not null default clock_timestamp(),
 unique(project_id,target_locale),
 check((claim_stage is null)=(claim_token is null)),
 check((claim_token is null)=(lease_expires_at is null))
);
create index if not exists ev_localization_owner_idx on executive_visuals.localization_locales(owner_id,project_id,created_at desc);
create index if not exists ev_localization_lease_idx on executive_visuals.localization_locales(lease_expires_at) where claim_token is not null;

create table if not exists executive_visuals.vector_design_artifacts (
 id uuid primary key default gen_random_uuid(),
 owner_id uuid not null,
 project_id uuid not null,
 title text not null check(char_length(title) between 1 and 160),
 revision integer not null check(revision>0),
 svg_text text not null check(octet_length(svg_text)<=2000000),
 content_hash text not null check(content_hash ~ '^[a-f0-9]{64}$'),
 width integer not null check(width between 1 and 10000),
 height integer not null check(height between 1 and 10000),
 created_at timestamptz not null default clock_timestamp(),
 unique(project_id,title,revision)
);
create index if not exists ev_vector_artifact_project_idx on executive_visuals.vector_design_artifacts(owner_id,project_id,created_at desc);

-- All tenant data is owner-scoped at the database boundary. Repositories set
-- app.owner_id transaction-locally before touching these tables.
alter table executive_visuals.provider_audio_submissions enable row level security;
alter table executive_visuals.provider_audio_submissions force row level security;
alter table executive_visuals.localization_locales enable row level security;
alter table executive_visuals.localization_locales force row level security;
alter table executive_visuals.vector_design_artifacts enable row level security;
alter table executive_visuals.vector_design_artifacts force row level security;

do $rls$
begin
 if not exists(select 1 from pg_policies where schemaname='executive_visuals' and tablename='provider_audio_submissions' and policyname='provider_audio_owner_scope') then
  create policy provider_audio_owner_scope on executive_visuals.provider_audio_submissions
   using(owner_id=nullif(current_setting('app.owner_id',true),'')::uuid)
   with check(owner_id=nullif(current_setting('app.owner_id',true),'')::uuid);
 end if;
 if not exists(select 1 from pg_policies where schemaname='executive_visuals' and tablename='localization_locales' and policyname='localization_owner_scope') then
  create policy localization_owner_scope on executive_visuals.localization_locales
   using(owner_id=nullif(current_setting('app.owner_id',true),'')::uuid)
   with check(owner_id=nullif(current_setting('app.owner_id',true),'')::uuid);
 end if;
 if not exists(select 1 from pg_policies where schemaname='executive_visuals' and tablename='vector_design_artifacts' and policyname='vector_artifact_owner_scope') then
  create policy vector_artifact_owner_scope on executive_visuals.vector_design_artifacts
   using(owner_id=nullif(current_setting('app.owner_id',true),'')::uuid)
   with check(owner_id=nullif(current_setting('app.owner_id',true),'')::uuid);
 end if;
end $rls$;

revoke all on executive_visuals.provider_audio_submissions from public,executive_visuals_api_login,executive_visuals_worker_login;
revoke all on executive_visuals.localization_locales from public,executive_visuals_api_login,executive_visuals_worker_login;
revoke all on executive_visuals.vector_design_artifacts from public,executive_visuals_api_login,executive_visuals_worker_login;

grant select,insert,update on executive_visuals.provider_audio_submissions to executive_visuals_api_login,executive_visuals_worker_login;
grant select,insert,update on executive_visuals.localization_locales to executive_visuals_api_login,executive_visuals_worker_login;
grant select,insert,update on executive_visuals.vector_design_artifacts to executive_visuals_api_login,executive_visuals_worker_login;
commit;
