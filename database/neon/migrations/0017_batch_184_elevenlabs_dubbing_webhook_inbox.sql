-- Batch 184: authenticated, idempotent ElevenLabs Dubbing webhook inbox.
-- Source-controlled only. Applying this migration requires explicit staging approval.
begin;

create table if not exists executive_visuals.provider_audio_webhook_targets (
 provider text not null check(provider='elevenlabs'),
 provider_project_id text not null check(provider_project_id ~ '^[A-Za-z0-9_-]{1,120}$'),
 provider_language_id text not null check(provider_language_id ~ '^[A-Za-z0-9_-]{1,120}$'),
 owner_id uuid not null,
 project_scope_id uuid not null,
 created_at timestamptz not null default clock_timestamp(),
 primary key(provider,provider_project_id,provider_language_id)
);
revoke all on executive_visuals.provider_audio_webhook_targets from public,executive_visuals_api_login,executive_visuals_worker_login;

create or replace function executive_visuals.sync_provider_audio_webhook_target()
returns trigger language plpgsql security definer
set search_path=pg_catalog,executive_visuals as $$
begin
 if new.provider='elevenlabs' and new.provider_project_id is not null and new.provider_language_id is not null
    and new.project_scope_id is not null then
  insert into executive_visuals.provider_audio_webhook_targets(provider,provider_project_id,provider_language_id,owner_id,project_scope_id)
  values(new.provider,new.provider_project_id,new.provider_language_id,new.owner_id,new.project_scope_id)
  on conflict(provider,provider_project_id,provider_language_id) do nothing;
  if not exists(select 1 from executive_visuals.provider_audio_webhook_targets t
    where t.provider=new.provider and t.provider_project_id=new.provider_project_id
      and t.provider_language_id=new.provider_language_id and t.owner_id=new.owner_id
      and t.project_scope_id=new.project_scope_id) then
   raise exception 'provider audio webhook target scope is immutable';
  end if;
 end if;
 return new;
end $$;

drop trigger if exists provider_audio_webhook_target_sync on executive_visuals.provider_audio_submissions;
create trigger provider_audio_webhook_target_sync
after insert or update of provider_project_id,provider_language_id,owner_id,project_scope_id
on executive_visuals.provider_audio_submissions
for each row execute function executive_visuals.sync_provider_audio_webhook_target();

-- Internal-only inbox. All access is through narrow SECURITY DEFINER functions;
-- neither API nor worker roles receive direct table privileges.
create table if not exists executive_visuals.provider_webhook_inbox (
 id uuid primary key default gen_random_uuid(),
 provider text not null check(provider='elevenlabs'),
 event_hash text not null check(event_hash ~ '^[a-f0-9]{64}$'),
 event_type text not null check(event_type in ('dubbing_project_ready','dubbing_project_failed','dubbing_language_completed','dubbing_language_failed')),
 provider_project_id text not null,
 provider_language_id text,
 owner_id uuid not null,
 project_scope_id uuid not null,
 event_timestamp bigint not null check(event_timestamp>0),
 event_data jsonb not null check(jsonb_typeof(event_data)='object'),
 state text not null default 'queued' check(state in ('queued','processing','processed','reconciliation_required')),
 attempt_count integer not null default 0 check(attempt_count>=0),
 available_at timestamptz not null default clock_timestamp(),
 claim_worker text,
 claim_token uuid,
 lease_expires_at timestamptz,
 last_error_code text,
 received_at timestamptz not null default clock_timestamp(),
 updated_at timestamptz not null default clock_timestamp(),
 unique(provider,event_hash),
 check((claim_worker is null)=(claim_token is null)),
 check((claim_token is null)=(lease_expires_at is null))
);
create index if not exists ev_provider_webhook_inbox_queue
 on executive_visuals.provider_webhook_inbox(available_at,received_at,id) where state='queued';
create index if not exists ev_provider_webhook_inbox_lease
 on executive_visuals.provider_webhook_inbox(lease_expires_at) where state='processing';
create index if not exists ev_provider_webhook_inbox_owner
 on executive_visuals.provider_webhook_inbox(owner_id,received_at desc);

create or replace function executive_visuals.ingest_elevenlabs_dubbing_webhook(
 p_event_hash text,p_event_type text,p_provider_project_id text,p_provider_language_id text,
 p_event_timestamp bigint,p_event_data jsonb
) returns table(accepted boolean,replayed boolean,event_id uuid)
language plpgsql security definer set search_path=pg_catalog,executive_visuals as $$
declare target executive_visuals.provider_audio_webhook_targets; inserted_id uuid;
begin
 if p_event_hash is null or p_event_hash !~ '^[a-f0-9]{64}$'
  or p_event_type not in ('dubbing_project_ready','dubbing_project_failed','dubbing_language_completed','dubbing_language_failed')
  or p_provider_project_id is null or p_provider_project_id !~ '^[A-Za-z0-9_-]{1,120}$'
  or p_event_timestamp is null or p_event_timestamp<=0
  or p_event_data is null or jsonb_typeof(p_event_data)<>'object' then
  raise exception 'invalid ElevenLabs dubbing webhook event';
 end if;
 if p_event_type like 'dubbing_language_%' then
  if p_provider_language_id is null or p_provider_language_id !~ '^[A-Za-z0-9_-]{1,120}$' then
   raise exception 'language webhook event requires a language identifier';
  end if;
  select * into target from executive_visuals.provider_audio_webhook_targets
   where provider='elevenlabs' and provider_project_id=p_provider_project_id
     and provider_language_id=p_provider_language_id;
 else
  select * into target from executive_visuals.provider_audio_webhook_targets
   where provider='elevenlabs' and provider_project_id=p_provider_project_id
   order by created_at limit 1;
 end if;
 if target.provider_project_id is null then
  raise exception 'webhook does not match a known owner-scoped dubbing target';
 end if;
 insert into executive_visuals.provider_webhook_inbox(
  provider,event_hash,event_type,provider_project_id,provider_language_id,
  owner_id,project_scope_id,event_timestamp,event_data
 ) values('elevenlabs',p_event_hash,p_event_type,p_provider_project_id,p_provider_language_id,
  target.owner_id,target.project_scope_id,p_event_timestamp,p_event_data)
 on conflict(provider,event_hash) do nothing returning id into inserted_id;
 if inserted_id is null then
  select id into inserted_id from executive_visuals.provider_webhook_inbox
   where provider='elevenlabs' and event_hash=p_event_hash;
  return query select true,true,inserted_id;
 else
  return query select true,false,inserted_id;
 end if;
end $$;

create or replace function executive_visuals.claim_elevenlabs_dubbing_webhook(p_worker text,p_lease_seconds integer default 90)
returns setof executive_visuals.provider_webhook_inbox
language plpgsql security definer set search_path=pg_catalog,executive_visuals as $$
declare candidate executive_visuals.provider_webhook_inbox; claimed executive_visuals.provider_webhook_inbox;
begin
 if p_worker is null or char_length(btrim(p_worker)) not between 1 and 128
  or p_lease_seconds is null or p_lease_seconds not between 15 and 900 then
  raise exception 'invalid dubbing webhook claim arguments';
 end if;
 select * into candidate from executive_visuals.provider_webhook_inbox
  where (state='queued' and available_at<=clock_timestamp())
     or (state='processing' and lease_expires_at<=clock_timestamp())
  order by received_at,id limit 1 for update skip locked;
 if candidate.id is null then return; end if;
 update executive_visuals.provider_webhook_inbox set state='processing',attempt_count=attempt_count+1,
  claim_worker=p_worker,claim_token=gen_random_uuid(),
  lease_expires_at=clock_timestamp()+make_interval(secs=>p_lease_seconds),updated_at=clock_timestamp()
 where id=candidate.id returning * into claimed;
 return next claimed;
end $$;

create or replace function executive_visuals.renew_elevenlabs_dubbing_webhook(
 p_event_id uuid,p_worker text,p_claim_token uuid,p_lease_seconds integer default 90
) returns boolean language plpgsql security definer set search_path=pg_catalog,executive_visuals as $
declare changed integer;
begin
 if p_worker is null or char_length(btrim(p_worker)) not between 1 and 128
  or p_lease_seconds is null or p_lease_seconds not between 15 and 900 then
  raise exception 'invalid webhook lease renewal arguments';
 end if;
 update executive_visuals.provider_webhook_inbox set
  lease_expires_at=clock_timestamp()+make_interval(secs=>p_lease_seconds),updated_at=clock_timestamp()
 where id=p_event_id and state='processing' and claim_worker=p_worker
  and claim_token=p_claim_token and lease_expires_at>clock_timestamp();
 get diagnostics changed=row_count;
 return changed=1;
end $;

create or replace function executive_visuals.finish_elevenlabs_dubbing_webhook(
 p_event_id uuid,p_worker text,p_claim_token uuid,p_state text,p_error_code text default null,p_retry_seconds integer default 0
) returns boolean language plpgsql security definer set search_path=pg_catalog,executive_visuals as $$
declare changed integer;
begin
 if p_state not in ('queued','processed','reconciliation_required')
  or p_retry_seconds not between 0 and 86400 then raise exception 'invalid webhook completion state'; end if;
 update executive_visuals.provider_webhook_inbox set state=p_state,
  available_at=case when p_state='queued' then clock_timestamp()+make_interval(secs=>p_retry_seconds) else available_at end,
  last_error_code=case when p_error_code is null then null else left(p_error_code,100) end,
  claim_worker=null,claim_token=null,lease_expires_at=null,updated_at=clock_timestamp()
 where id=p_event_id and state='processing' and claim_worker=p_worker and claim_token=p_claim_token
  and lease_expires_at>clock_timestamp();
 get diagnostics changed=row_count;
 return changed=1;
end $$;

revoke all on executive_visuals.provider_webhook_inbox from public,executive_visuals_api_login,executive_visuals_worker_login;
revoke all on function executive_visuals.ingest_elevenlabs_dubbing_webhook(text,text,text,text,bigint,jsonb) from public;
revoke all on function executive_visuals.claim_elevenlabs_dubbing_webhook(text,integer) from public;
revoke all on function executive_visuals.finish_elevenlabs_dubbing_webhook(uuid,text,uuid,text,text,integer) from public;
revoke all on function executive_visuals.renew_elevenlabs_dubbing_webhook(uuid,text,uuid,integer) from public;
grant execute on function executive_visuals.ingest_elevenlabs_dubbing_webhook(text,text,text,text,bigint,jsonb) to executive_visuals_api_login;
grant execute on function executive_visuals.claim_elevenlabs_dubbing_webhook(text,integer) to executive_visuals_worker_login;
grant execute on function executive_visuals.finish_elevenlabs_dubbing_webhook(uuid,text,uuid,text,text,integer) to executive_visuals_worker_login;
grant execute on function executive_visuals.renew_elevenlabs_dubbing_webhook(uuid,text,uuid,integer) to executive_visuals_worker_login;
commit;
