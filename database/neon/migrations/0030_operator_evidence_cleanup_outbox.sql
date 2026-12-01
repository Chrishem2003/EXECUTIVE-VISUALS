-- Batch 213: durable, lease-fenced cleanup for unregistered private operator evidence.
-- Source-controlled only. Apply to isolated Neon staging after explicit approval.
begin;

create table executive_visuals.video_transformation_operator_evidence_cleanup (
 id uuid primary key,
 actor_id uuid not null,
 object_path text not null unique check(char_length(object_path) between 1 and 1024),
 reason text not null check(char_length(reason) between 1 and 240),
 state text not null default 'pending' check(state in ('pending','leased','succeeded','dead_letter')),
 attempts integer not null default 0 check(attempts>=0),
 max_attempts integer not null default 8 check(max_attempts between 1 and 20),
 available_at timestamptz not null default clock_timestamp(),
 lease_owner text,
 lease_token uuid,
 lease_expires_at timestamptz,
 last_error_code text,
 created_at timestamptz not null default clock_timestamp(),
 updated_at timestamptz not null default clock_timestamp(),
 completed_at timestamptz,
 check((state='leased' and lease_owner is not null and lease_token is not null and lease_expires_at is not null) or (state<>'leased' and lease_owner is null and lease_token is null and lease_expires_at is null)),
 check((state='succeeded')=(completed_at is not null))
);
create index ev_operator_evidence_cleanup_claim_idx
 on executive_visuals.video_transformation_operator_evidence_cleanup(state,available_at,created_at)
 where state in ('pending','leased');

create table executive_visuals.video_transformation_operator_evidence_cleanup_events (
 id bigint generated always as identity primary key,
 cleanup_id uuid not null references executive_visuals.video_transformation_operator_evidence_cleanup(id) on delete restrict,
 attempt integer not null check(attempt>=0),
 event_type text not null check(event_type in ('enqueued','claimed','deleted','retry_scheduled','dead_lettered','lease_recovered')),
 worker_id text,
 error_code text,
 created_at timestamptz not null default clock_timestamp()
);
create index ev_operator_evidence_cleanup_events_idx
 on executive_visuals.video_transformation_operator_evidence_cleanup_events(cleanup_id,created_at);

create or replace function executive_visuals.enqueue_video_transform_operator_evidence_cleanup_v1(
 p_cleanup_id uuid,p_actor_id uuid,p_object_path text,p_reason text
) returns table(cleanup_id uuid,state text)
language plpgsql security definer set search_path=pg_catalog,executive_visuals,pg_temp as $function$
declare row_value executive_visuals.video_transformation_operator_evidence_cleanup%rowtype;
begin
 if p_cleanup_id is null or p_actor_id is null or p_object_path is null
  or char_length(p_object_path) not between 1 and 1024
  or p_object_path !~ ('^'||p_actor_id::text||'/operator-reviews/[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}[.](jpg|png|webp|pdf|txt|vtt|json)$')
  or p_reason is null or char_length(p_reason) not between 1 and 240 then
  raise exception 'VIDEO_TRANSFORMATION_OPERATOR_EVIDENCE_CLEANUP_ARGUMENTS_INVALID';
 end if;
 insert into executive_visuals.video_transformation_operator_evidence_cleanup(id,actor_id,object_path,reason)
 values(p_cleanup_id,p_actor_id,p_object_path,p_reason)
 on conflict(object_path) do nothing;
 select * into row_value from executive_visuals.video_transformation_operator_evidence_cleanup q
  where q.object_path=p_object_path;
 if row_value.actor_id<>p_actor_id then
  raise exception 'VIDEO_TRANSFORMATION_OPERATOR_EVIDENCE_CLEANUP_SCOPE_CONFLICT';
 end if;
 if row_value.id=p_cleanup_id then
  insert into executive_visuals.video_transformation_operator_evidence_cleanup_events(cleanup_id,attempt,event_type)
  values(row_value.id,0,'enqueued');
 end if;
 return query select row_value.id,row_value.state;
end;
$function$;

create or replace function executive_visuals.claim_video_transform_operator_evidence_cleanup_v1(
 p_worker_id text,p_lease_seconds integer default 60
) returns table(cleanup_id uuid,actor_id uuid,object_path text,attempts integer,max_attempts integer,lease_token uuid,lease_expires_at timestamptz)
language plpgsql security definer set search_path=pg_catalog,executive_visuals,pg_temp as $function$
declare selected_id uuid;
begin
 if p_worker_id is null or char_length(p_worker_id) not between 1 and 128
  or p_lease_seconds is null or p_lease_seconds not between 15 and 600 then
  raise exception 'VIDEO_TRANSFORMATION_OPERATOR_EVIDENCE_CLEANUP_CLAIM_INVALID';
 end if;
 select q.id into selected_id from executive_visuals.video_transformation_operator_evidence_cleanup q
  where q.state='pending' and q.available_at<=clock_timestamp() and q.attempts<q.max_attempts
  order by q.available_at,q.created_at
  limit 1 for update skip locked;
 if selected_id is null then return; end if;
 return query
 with claimed as (
  update executive_visuals.video_transformation_operator_evidence_cleanup q
   set state='leased',attempts=q.attempts+1,lease_owner=p_worker_id,
    lease_token=gen_random_uuid(),lease_expires_at=clock_timestamp()+make_interval(secs=>p_lease_seconds),
    updated_at=clock_timestamp()
   where q.id=selected_id
   returning q.id,q.actor_id,q.object_path,q.attempts,q.max_attempts,q.lease_token,q.lease_expires_at
 )
 select claimed.id,claimed.actor_id,claimed.object_path,claimed.attempts,claimed.max_attempts,claimed.lease_token,claimed.lease_expires_at
 from claimed;
 insert into executive_visuals.video_transformation_operator_evidence_cleanup_events(cleanup_id,attempt,event_type,worker_id)
 select q.id,q.attempts,'claimed',p_worker_id
 from executive_visuals.video_transformation_operator_evidence_cleanup q where q.id=selected_id;
end;
$function$;

create or replace function executive_visuals.complete_video_transform_operator_evidence_cleanup_v1(
 p_cleanup_id uuid,p_worker_id text,p_lease_token uuid
) returns boolean
language plpgsql security definer set search_path=pg_catalog,executive_visuals,pg_temp as $function$
declare changed integer;
begin
 update executive_visuals.video_transformation_operator_evidence_cleanup q
  set state='succeeded',lease_owner=null,lease_token=null,lease_expires_at=null,
   completed_at=clock_timestamp(),updated_at=clock_timestamp(),last_error_code=null
  where q.id=p_cleanup_id and q.state='leased' and q.lease_owner=p_worker_id
   and q.lease_token=p_lease_token and q.lease_expires_at>clock_timestamp();
 get diagnostics changed=row_count;
 if changed=1 then
  insert into executive_visuals.video_transformation_operator_evidence_cleanup_events(cleanup_id,attempt,event_type,worker_id)
  select q.id,q.attempts,'deleted',p_worker_id from executive_visuals.video_transformation_operator_evidence_cleanup q where q.id=p_cleanup_id;
 end if;
 return changed=1;
end;
$function$;

create or replace function executive_visuals.fail_video_transform_operator_evidence_cleanup_v1(
 p_cleanup_id uuid,p_worker_id text,p_lease_token uuid,p_error_code text,p_retry_delay_seconds integer default 60
) returns text
language plpgsql security definer set search_path=pg_catalog,executive_visuals,pg_temp as $function$
declare q executive_visuals.video_transformation_operator_evidence_cleanup%rowtype; next_state text; changed integer;
begin
 if p_error_code is null or p_error_code !~ '^[A-Z0-9_]{1,80}$'
  or p_retry_delay_seconds is null or p_retry_delay_seconds not between 1 and 86400 then
  raise exception 'VIDEO_TRANSFORMATION_OPERATOR_EVIDENCE_CLEANUP_FAILURE_INVALID';
 end if;
 update executive_visuals.video_transformation_operator_evidence_cleanup row_value
  set state=case when row_value.attempts>=row_value.max_attempts then 'dead_letter' else 'pending' end,
   available_at=clock_timestamp()+make_interval(secs=>p_retry_delay_seconds),
   lease_owner=null,lease_token=null,lease_expires_at=null,last_error_code=p_error_code,
   updated_at=clock_timestamp()
  where row_value.id=p_cleanup_id and row_value.state='leased' and row_value.lease_owner=p_worker_id
   and row_value.lease_token=p_lease_token and row_value.lease_expires_at>clock_timestamp()
  returning row_value.* into q;
 get diagnostics changed=row_count;
 if changed<>1 then return 'lease_lost'; end if;
 next_state:=q.state;
 insert into executive_visuals.video_transformation_operator_evidence_cleanup_events(cleanup_id,attempt,event_type,worker_id,error_code)
 values(q.id,q.attempts,case when next_state='dead_letter' then 'dead_lettered' else 'retry_scheduled' end,p_worker_id,p_error_code);
 return next_state;
end;
$function$;

create or replace function executive_visuals.recover_video_transform_operator_evidence_cleanup_v1(p_limit integer default 100)
returns integer language plpgsql security definer set search_path=pg_catalog,executive_visuals,pg_temp as $function$
declare recovered integer;
begin
 if p_limit is null or p_limit not between 1 and 1000 then
  raise exception 'VIDEO_TRANSFORMATION_OPERATOR_EVIDENCE_CLEANUP_RECOVERY_INVALID';
 end if;
 with expired as (
  select q.id from executive_visuals.video_transformation_operator_evidence_cleanup q
   where q.state='leased' and q.lease_expires_at<=clock_timestamp()
   order by q.lease_expires_at limit p_limit for update skip locked
 ), changed as (
  update executive_visuals.video_transformation_operator_evidence_cleanup q
   set state=case when q.attempts>=q.max_attempts then 'dead_letter' else 'pending' end,
    available_at=clock_timestamp(),lease_owner=null,lease_token=null,lease_expires_at=null,
    last_error_code='CLEANUP_LEASE_EXPIRED',updated_at=clock_timestamp()
   from expired where q.id=expired.id returning q.id,q.attempts,q.state
 )
 insert into executive_visuals.video_transformation_operator_evidence_cleanup_events(cleanup_id,attempt,event_type,error_code)
 select changed.id,changed.attempt,'lease_recovered','CLEANUP_LEASE_EXPIRED' from changed;
 get diagnostics recovered=row_count;
 return recovered;
end;
$function$;

revoke all on table executive_visuals.video_transformation_operator_evidence_cleanup,
 executive_visuals.video_transformation_operator_evidence_cleanup_events
 from public,executive_visuals_api_login,executive_visuals_worker_login;
revoke all on function executive_visuals.enqueue_video_transform_operator_evidence_cleanup_v1(uuid,uuid,text,text)
 from public,executive_visuals_worker_login;
grant execute on function executive_visuals.enqueue_video_transform_operator_evidence_cleanup_v1(uuid,uuid,text,text)
 to executive_visuals_api_login;
revoke all on function executive_visuals.claim_video_transform_operator_evidence_cleanup_v1(text,integer),
 executive_visuals.complete_video_transform_operator_evidence_cleanup_v1(uuid,text,uuid),
 executive_visuals.fail_video_transform_operator_evidence_cleanup_v1(uuid,text,uuid,text,integer),
 executive_visuals.recover_video_transform_operator_evidence_cleanup_v1(integer)
 from public,executive_visuals_api_login;
grant execute on function executive_visuals.claim_video_transform_operator_evidence_cleanup_v1(text,integer),
 executive_visuals.complete_video_transform_operator_evidence_cleanup_v1(uuid,text,uuid),
 executive_visuals.fail_video_transform_operator_evidence_cleanup_v1(uuid,text,uuid,text,integer),
 executive_visuals.recover_video_transform_operator_evidence_cleanup_v1(integer)
 to executive_visuals_worker_login;

commit;
)
  or p_reason is null or char_length(p_reason) not between 1 and 240 then
  raise exception 'VIDEO_TRANSFORMATION_OPERATOR_EVIDENCE_CLEANUP_ARGUMENTS_INVALID';
 end if;
 insert into executive_visuals.video_transformation_operator_evidence_cleanup(id,actor_id,object_path,reason)
 values(p_cleanup_id,p_actor_id,p_object_path,p_reason)
 on conflict(object_path) do nothing;
 select * into row_value from executive_visuals.video_transformation_operator_evidence_cleanup q
  where q.object_path=p_object_path;
 if row_value.actor_id<>p_actor_id then
  raise exception 'VIDEO_TRANSFORMATION_OPERATOR_EVIDENCE_CLEANUP_SCOPE_CONFLICT';
 end if;
 if row_value.id=p_cleanup_id then
  insert into executive_visuals.video_transformation_operator_evidence_cleanup_events(cleanup_id,attempt,event_type)
  values(row_value.id,0,'enqueued');
 end if;
 return query select row_value.id,row_value.state;
end;
$function$;

create or replace function executive_visuals.claim_video_transform_operator_evidence_cleanup_v1(
 p_worker_id text,p_lease_seconds integer default 60
) returns table(cleanup_id uuid,actor_id uuid,object_path text,attempts integer,max_attempts integer,lease_token uuid,lease_expires_at timestamptz)
language plpgsql security definer set search_path=pg_catalog,executive_visuals,pg_temp as $function$
declare selected_id uuid;
begin
 if p_worker_id is null or char_length(p_worker_id) not between 1 and 128
  or p_lease_seconds is null or p_lease_seconds not between 15 and 600 then
  raise exception 'VIDEO_TRANSFORMATION_OPERATOR_EVIDENCE_CLEANUP_CLAIM_INVALID';
 end if;
 select q.id into selected_id from executive_visuals.video_transformation_operator_evidence_cleanup q
  where q.state='pending' and q.available_at<=clock_timestamp() and q.attempts<q.max_attempts
  order by q.available_at,q.created_at
  for update skip locked limit 1;
 if selected_id is null then return; end if;
 return query
 with claimed as (
  update executive_visuals.video_transformation_operator_evidence_cleanup q
   set state='leased',attempts=q.attempts+1,lease_owner=p_worker_id,
    lease_token=gen_random_uuid(),lease_expires_at=clock_timestamp()+make_interval(secs=>p_lease_seconds),
    updated_at=clock_timestamp()
   where q.id=selected_id
   returning q.id,q.actor_id,q.object_path,q.attempts,q.max_attempts,q.lease_token,q.lease_expires_at
 )
 select claimed.id,claimed.actor_id,claimed.object_path,claimed.attempts,claimed.max_attempts,claimed.lease_token,claimed.lease_expires_at
 from claimed;
 insert into executive_visuals.video_transformation_operator_evidence_cleanup_events(cleanup_id,attempt,event_type,worker_id)
 select q.id,q.attempts,'claimed',p_worker_id
 from executive_visuals.video_transformation_operator_evidence_cleanup q where q.id=selected_id;
end;
$function$;

create or replace function executive_visuals.complete_video_transform_operator_evidence_cleanup_v1(
 p_cleanup_id uuid,p_worker_id text,p_lease_token uuid
) returns boolean
language plpgsql security definer set search_path=pg_catalog,executive_visuals,pg_temp as $function$
declare changed integer;
begin
 update executive_visuals.video_transformation_operator_evidence_cleanup q
  set state='succeeded',lease_owner=null,lease_token=null,lease_expires_at=null,
   completed_at=clock_timestamp(),updated_at=clock_timestamp(),last_error_code=null
  where q.id=p_cleanup_id and q.state='leased' and q.lease_owner=p_worker_id
   and q.lease_token=p_lease_token and q.lease_expires_at>clock_timestamp();
 get diagnostics changed=row_count;
 if changed=1 then
  insert into executive_visuals.video_transformation_operator_evidence_cleanup_events(cleanup_id,attempt,event_type,worker_id)
  select q.id,q.attempts,'deleted',p_worker_id from executive_visuals.video_transformation_operator_evidence_cleanup q where q.id=p_cleanup_id;
 end if;
 return changed=1;
end;
$function$;

create or replace function executive_visuals.fail_video_transform_operator_evidence_cleanup_v1(
 p_cleanup_id uuid,p_worker_id text,p_lease_token uuid,p_error_code text,p_retry_delay_seconds integer default 60
) returns text
language plpgsql security definer set search_path=pg_catalog,executive_visuals,pg_temp as $function$
declare q executive_visuals.video_transformation_operator_evidence_cleanup%rowtype; next_state text; changed integer;
begin
 if p_error_code is null or p_error_code !~ '^[A-Z0-9_]{1,80}$'
  or p_retry_delay_seconds is null or p_retry_delay_seconds not between 1 and 86400 then
  raise exception 'VIDEO_TRANSFORMATION_OPERATOR_EVIDENCE_CLEANUP_FAILURE_INVALID';
 end if;
 update executive_visuals.video_transformation_operator_evidence_cleanup row_value
  set state=case when row_value.attempts>=row_value.max_attempts then 'dead_letter' else 'pending' end,
   available_at=clock_timestamp()+make_interval(secs=>p_retry_delay_seconds),
   lease_owner=null,lease_token=null,lease_expires_at=null,last_error_code=p_error_code,
   updated_at=clock_timestamp()
  where row_value.id=p_cleanup_id and row_value.state='leased' and row_value.lease_owner=p_worker_id
   and row_value.lease_token=p_lease_token and row_value.lease_expires_at>clock_timestamp()
  returning row_value.* into q;
 get diagnostics changed=row_count;
 if changed<>1 then return 'lease_lost'; end if;
 next_state:=q.state;
 insert into executive_visuals.video_transformation_operator_evidence_cleanup_events(cleanup_id,attempt,event_type,worker_id,error_code)
 values(q.id,q.attempts,case when next_state='dead_letter' then 'dead_lettered' else 'retry_scheduled' end,p_worker_id,p_error_code);
 return next_state;
end;
$function$;

create or replace function executive_visuals.recover_video_transform_operator_evidence_cleanup_v1(p_limit integer default 100)
returns integer language plpgsql security definer set search_path=pg_catalog,executive_visuals,pg_temp as $function$
declare recovered integer;
begin
 if p_limit is null or p_limit not between 1 and 1000 then
  raise exception 'VIDEO_TRANSFORMATION_OPERATOR_EVIDENCE_CLEANUP_RECOVERY_INVALID';
 end if;
 with expired as (
  select q.id from executive_visuals.video_transformation_operator_evidence_cleanup q
   where q.state='leased' and q.lease_expires_at<=clock_timestamp()
   order by q.lease_expires_at for update skip locked limit p_limit
 ), changed as (
  update executive_visuals.video_transformation_operator_evidence_cleanup q
   set state=case when q.attempts>=q.max_attempts then 'dead_letter' else 'pending' end,
    available_at=clock_timestamp(),lease_owner=null,lease_token=null,lease_expires_at=null,
    last_error_code='CLEANUP_LEASE_EXPIRED',updated_at=clock_timestamp()
   from expired where q.id=expired.id returning q.id,q.attempts,q.state
 )
 insert into executive_visuals.video_transformation_operator_evidence_cleanup_events(cleanup_id,attempt,event_type,error_code)
 select changed.id,changed.attempt,'lease_recovered','CLEANUP_LEASE_EXPIRED' from changed;
 get diagnostics recovered=row_count;
 return recovered;
end;
$function$;

revoke all on table executive_visuals.video_transformation_operator_evidence_cleanup,
 executive_visuals.video_transformation_operator_evidence_cleanup_events
 from public,executive_visuals_api_login,executive_visuals_worker_login;
revoke all on function executive_visuals.enqueue_video_transform_operator_evidence_cleanup_v1(uuid,uuid,text,text)
 from public,executive_visuals_worker_login;
grant execute on function executive_visuals.enqueue_video_transform_operator_evidence_cleanup_v1(uuid,uuid,text,text)
 to executive_visuals_api_login;
revoke all on function executive_visuals.claim_video_transform_operator_evidence_cleanup_v1(text,integer),
 executive_visuals.complete_video_transform_operator_evidence_cleanup_v1(uuid,text,uuid),
 executive_visuals.fail_video_transform_operator_evidence_cleanup_v1(uuid,text,uuid,text,integer),
 executive_visuals.recover_video_transform_operator_evidence_cleanup_v1(integer)
 from public,executive_visuals_api_login;
grant execute on function executive_visuals.claim_video_transform_operator_evidence_cleanup_v1(text,integer),
 executive_visuals.complete_video_transform_operator_evidence_cleanup_v1(uuid,text,uuid),
 executive_visuals.fail_video_transform_operator_evidence_cleanup_v1(uuid,text,uuid,text,integer),
 executive_visuals.recover_video_transform_operator_evidence_cleanup_v1(integer)
 to executive_visuals_worker_login;

commit;
)
  or p_reason is null or char_length(p_reason) not between 1 and 240 then
  raise exception 'VIDEO_TRANSFORMATION_OPERATOR_EVIDENCE_CLEANUP_ARGUMENTS_INVALID';
 end if;
 insert into executive_visuals.video_transformation_operator_evidence_cleanup(id,actor_id,object_path,reason)
 values(p_cleanup_id,p_actor_id,p_object_path,p_reason)
 on conflict(object_path) do nothing;
 select * into row_value from executive_visuals.video_transformation_operator_evidence_cleanup q
  where q.object_path=p_object_path;
 if row_value.actor_id<>p_actor_id then
  raise exception 'VIDEO_TRANSFORMATION_OPERATOR_EVIDENCE_CLEANUP_SCOPE_CONFLICT';
 end if;
 if row_value.id=p_cleanup_id then
  insert into executive_visuals.video_transformation_operator_evidence_cleanup_events(cleanup_id,attempt,event_type)
  values(row_value.id,0,'enqueued');
 end if;
 return query select row_value.id,row_value.state;
end;
$function$;

create or replace function executive_visuals.claim_video_transform_operator_evidence_cleanup_v1(
 p_worker_id text,p_lease_seconds integer default 60
) returns table(cleanup_id uuid,actor_id uuid,object_path text,attempts integer,max_attempts integer,lease_token uuid,lease_expires_at timestamptz)
language plpgsql security definer set search_path=pg_catalog,executive_visuals,pg_temp as $function$
declare selected_id uuid;
begin
 if p_worker_id is null or char_length(p_worker_id) not between 1 and 128
  or p_lease_seconds is null or p_lease_seconds not between 15 and 600 then
  raise exception 'VIDEO_TRANSFORMATION_OPERATOR_EVIDENCE_CLEANUP_CLAIM_INVALID';
 end if;
 select q.id into selected_id from executive_visuals.video_transformation_operator_evidence_cleanup q
  where q.state='pending' and q.available_at<=clock_timestamp() and q.attempts<q.max_attempts
  order by q.available_at,q.created_at
  limit 1 for update skip locked;
 if selected_id is null then return; end if;
 return query
 with claimed as (
  update executive_visuals.video_transformation_operator_evidence_cleanup q
   set state='leased',attempts=q.attempts+1,lease_owner=p_worker_id,
    lease_token=gen_random_uuid(),lease_expires_at=clock_timestamp()+make_interval(secs=>p_lease_seconds),
    updated_at=clock_timestamp()
   where q.id=selected_id
   returning q.id,q.actor_id,q.object_path,q.attempts,q.max_attempts,q.lease_token,q.lease_expires_at
 )
 select claimed.id,claimed.actor_id,claimed.object_path,claimed.attempts,claimed.max_attempts,claimed.lease_token,claimed.lease_expires_at
 from claimed;
 insert into executive_visuals.video_transformation_operator_evidence_cleanup_events(cleanup_id,attempt,event_type,worker_id)
 select q.id,q.attempts,'claimed',p_worker_id
 from executive_visuals.video_transformation_operator_evidence_cleanup q where q.id=selected_id;
end;
$function$;

create or replace function executive_visuals.complete_video_transform_operator_evidence_cleanup_v1(
 p_cleanup_id uuid,p_worker_id text,p_lease_token uuid
) returns boolean
language plpgsql security definer set search_path=pg_catalog,executive_visuals,pg_temp as $function$
declare changed integer;
begin
 update executive_visuals.video_transformation_operator_evidence_cleanup q
  set state='succeeded',lease_owner=null,lease_token=null,lease_expires_at=null,
   completed_at=clock_timestamp(),updated_at=clock_timestamp(),last_error_code=null
  where q.id=p_cleanup_id and q.state='leased' and q.lease_owner=p_worker_id
   and q.lease_token=p_lease_token and q.lease_expires_at>clock_timestamp();
 get diagnostics changed=row_count;
 if changed=1 then
  insert into executive_visuals.video_transformation_operator_evidence_cleanup_events(cleanup_id,attempt,event_type,worker_id)
  select q.id,q.attempts,'deleted',p_worker_id from executive_visuals.video_transformation_operator_evidence_cleanup q where q.id=p_cleanup_id;
 end if;
 return changed=1;
end;
$function$;

create or replace function executive_visuals.fail_video_transform_operator_evidence_cleanup_v1(
 p_cleanup_id uuid,p_worker_id text,p_lease_token uuid,p_error_code text,p_retry_delay_seconds integer default 60
) returns text
language plpgsql security definer set search_path=pg_catalog,executive_visuals,pg_temp as $function$
declare q executive_visuals.video_transformation_operator_evidence_cleanup%rowtype; next_state text; changed integer;
begin
 if p_error_code is null or p_error_code !~ '^[A-Z0-9_]{1,80}$'
  or p_retry_delay_seconds is null or p_retry_delay_seconds not between 1 and 86400 then
  raise exception 'VIDEO_TRANSFORMATION_OPERATOR_EVIDENCE_CLEANUP_FAILURE_INVALID';
 end if;
 update executive_visuals.video_transformation_operator_evidence_cleanup row_value
  set state=case when row_value.attempts>=row_value.max_attempts then 'dead_letter' else 'pending' end,
   available_at=clock_timestamp()+make_interval(secs=>p_retry_delay_seconds),
   lease_owner=null,lease_token=null,lease_expires_at=null,last_error_code=p_error_code,
   updated_at=clock_timestamp()
  where row_value.id=p_cleanup_id and row_value.state='leased' and row_value.lease_owner=p_worker_id
   and row_value.lease_token=p_lease_token and row_value.lease_expires_at>clock_timestamp()
  returning row_value.* into q;
 get diagnostics changed=row_count;
 if changed<>1 then return 'lease_lost'; end if;
 next_state:=q.state;
 insert into executive_visuals.video_transformation_operator_evidence_cleanup_events(cleanup_id,attempt,event_type,worker_id,error_code)
 values(q.id,q.attempts,case when next_state='dead_letter' then 'dead_lettered' else 'retry_scheduled' end,p_worker_id,p_error_code);
 return next_state;
end;
$function$;

create or replace function executive_visuals.recover_video_transform_operator_evidence_cleanup_v1(p_limit integer default 100)
returns integer language plpgsql security definer set search_path=pg_catalog,executive_visuals,pg_temp as $function$
declare recovered integer;
begin
 if p_limit is null or p_limit not between 1 and 1000 then
  raise exception 'VIDEO_TRANSFORMATION_OPERATOR_EVIDENCE_CLEANUP_RECOVERY_INVALID';
 end if;
 with expired as (
  select q.id from executive_visuals.video_transformation_operator_evidence_cleanup q
   where q.state='leased' and q.lease_expires_at<=clock_timestamp()
   order by q.lease_expires_at limit p_limit for update skip locked
 ), changed as (
  update executive_visuals.video_transformation_operator_evidence_cleanup q
   set state=case when q.attempts>=q.max_attempts then 'dead_letter' else 'pending' end,
    available_at=clock_timestamp(),lease_owner=null,lease_token=null,lease_expires_at=null,
    last_error_code='CLEANUP_LEASE_EXPIRED',updated_at=clock_timestamp()
   from expired where q.id=expired.id returning q.id,q.attempts,q.state
 )
 insert into executive_visuals.video_transformation_operator_evidence_cleanup_events(cleanup_id,attempt,event_type,error_code)
 select changed.id,changed.attempt,'lease_recovered','CLEANUP_LEASE_EXPIRED' from changed;
 get diagnostics recovered=row_count;
 return recovered;
end;
$function$;

revoke all on table executive_visuals.video_transformation_operator_evidence_cleanup,
 executive_visuals.video_transformation_operator_evidence_cleanup_events
 from public,executive_visuals_api_login,executive_visuals_worker_login;
revoke all on function executive_visuals.enqueue_video_transform_operator_evidence_cleanup_v1(uuid,uuid,text,text)
 from public,executive_visuals_worker_login;
grant execute on function executive_visuals.enqueue_video_transform_operator_evidence_cleanup_v1(uuid,uuid,text,text)
 to executive_visuals_api_login;
revoke all on function executive_visuals.claim_video_transform_operator_evidence_cleanup_v1(text,integer),
 executive_visuals.complete_video_transform_operator_evidence_cleanup_v1(uuid,text,uuid),
 executive_visuals.fail_video_transform_operator_evidence_cleanup_v1(uuid,text,uuid,text,integer),
 executive_visuals.recover_video_transform_operator_evidence_cleanup_v1(integer)
 from public,executive_visuals_api_login;
grant execute on function executive_visuals.claim_video_transform_operator_evidence_cleanup_v1(text,integer),
 executive_visuals.complete_video_transform_operator_evidence_cleanup_v1(uuid,text,uuid),
 executive_visuals.fail_video_transform_operator_evidence_cleanup_v1(uuid,text,uuid,text,integer),
 executive_visuals.recover_video_transform_operator_evidence_cleanup_v1(integer)
 to executive_visuals_worker_login;

commit;
)
  or p_reason is null or char_length(p_reason) not between 1 and 240 then
  raise exception 'VIDEO_TRANSFORMATION_OPERATOR_EVIDENCE_CLEANUP_ARGUMENTS_INVALID';
 end if;
 insert into executive_visuals.video_transformation_operator_evidence_cleanup(id,actor_id,object_path,reason)
 values(p_cleanup_id,p_actor_id,p_object_path,p_reason)
 on conflict(object_path) do nothing;
 select * into row_value from executive_visuals.video_transformation_operator_evidence_cleanup q
  where q.object_path=p_object_path;
 if row_value.actor_id<>p_actor_id then
  raise exception 'VIDEO_TRANSFORMATION_OPERATOR_EVIDENCE_CLEANUP_SCOPE_CONFLICT';
 end if;
 if row_value.id=p_cleanup_id then
  insert into executive_visuals.video_transformation_operator_evidence_cleanup_events(cleanup_id,attempt,event_type)
  values(row_value.id,0,'enqueued');
 end if;
 return query select row_value.id,row_value.state;
end;
$function$;

create or replace function executive_visuals.claim_video_transform_operator_evidence_cleanup_v1(
 p_worker_id text,p_lease_seconds integer default 60
) returns table(cleanup_id uuid,actor_id uuid,object_path text,attempts integer,max_attempts integer,lease_token uuid,lease_expires_at timestamptz)
language plpgsql security definer set search_path=pg_catalog,executive_visuals,pg_temp as $function$
declare selected_id uuid;
begin
 if p_worker_id is null or char_length(p_worker_id) not between 1 and 128
  or p_lease_seconds is null or p_lease_seconds not between 15 and 600 then
  raise exception 'VIDEO_TRANSFORMATION_OPERATOR_EVIDENCE_CLEANUP_CLAIM_INVALID';
 end if;
 select q.id into selected_id from executive_visuals.video_transformation_operator_evidence_cleanup q
  where q.state='pending' and q.available_at<=clock_timestamp() and q.attempts<q.max_attempts
  order by q.available_at,q.created_at
  for update skip locked limit 1;
 if selected_id is null then return; end if;
 return query
 with claimed as (
  update executive_visuals.video_transformation_operator_evidence_cleanup q
   set state='leased',attempts=q.attempts+1,lease_owner=p_worker_id,
    lease_token=gen_random_uuid(),lease_expires_at=clock_timestamp()+make_interval(secs=>p_lease_seconds),
    updated_at=clock_timestamp()
   where q.id=selected_id
   returning q.id,q.actor_id,q.object_path,q.attempts,q.max_attempts,q.lease_token,q.lease_expires_at
 )
 select claimed.id,claimed.actor_id,claimed.object_path,claimed.attempts,claimed.max_attempts,claimed.lease_token,claimed.lease_expires_at
 from claimed;
 insert into executive_visuals.video_transformation_operator_evidence_cleanup_events(cleanup_id,attempt,event_type,worker_id)
 select q.id,q.attempts,'claimed',p_worker_id
 from executive_visuals.video_transformation_operator_evidence_cleanup q where q.id=selected_id;
end;
$function$;

create or replace function executive_visuals.complete_video_transform_operator_evidence_cleanup_v1(
 p_cleanup_id uuid,p_worker_id text,p_lease_token uuid
) returns boolean
language plpgsql security definer set search_path=pg_catalog,executive_visuals,pg_temp as $function$
declare changed integer;
begin
 update executive_visuals.video_transformation_operator_evidence_cleanup q
  set state='succeeded',lease_owner=null,lease_token=null,lease_expires_at=null,
   completed_at=clock_timestamp(),updated_at=clock_timestamp(),last_error_code=null
  where q.id=p_cleanup_id and q.state='leased' and q.lease_owner=p_worker_id
   and q.lease_token=p_lease_token and q.lease_expires_at>clock_timestamp();
 get diagnostics changed=row_count;
 if changed=1 then
  insert into executive_visuals.video_transformation_operator_evidence_cleanup_events(cleanup_id,attempt,event_type,worker_id)
  select q.id,q.attempts,'deleted',p_worker_id from executive_visuals.video_transformation_operator_evidence_cleanup q where q.id=p_cleanup_id;
 end if;
 return changed=1;
end;
$function$;

create or replace function executive_visuals.fail_video_transform_operator_evidence_cleanup_v1(
 p_cleanup_id uuid,p_worker_id text,p_lease_token uuid,p_error_code text,p_retry_delay_seconds integer default 60
) returns text
language plpgsql security definer set search_path=pg_catalog,executive_visuals,pg_temp as $function$
declare q executive_visuals.video_transformation_operator_evidence_cleanup%rowtype; next_state text; changed integer;
begin
 if p_error_code is null or p_error_code !~ '^[A-Z0-9_]{1,80}$'
  or p_retry_delay_seconds is null or p_retry_delay_seconds not between 1 and 86400 then
  raise exception 'VIDEO_TRANSFORMATION_OPERATOR_EVIDENCE_CLEANUP_FAILURE_INVALID';
 end if;
 update executive_visuals.video_transformation_operator_evidence_cleanup row_value
  set state=case when row_value.attempts>=row_value.max_attempts then 'dead_letter' else 'pending' end,
   available_at=clock_timestamp()+make_interval(secs=>p_retry_delay_seconds),
   lease_owner=null,lease_token=null,lease_expires_at=null,last_error_code=p_error_code,
   updated_at=clock_timestamp()
  where row_value.id=p_cleanup_id and row_value.state='leased' and row_value.lease_owner=p_worker_id
   and row_value.lease_token=p_lease_token and row_value.lease_expires_at>clock_timestamp()
  returning row_value.* into q;
 get diagnostics changed=row_count;
 if changed<>1 then return 'lease_lost'; end if;
 next_state:=q.state;
 insert into executive_visuals.video_transformation_operator_evidence_cleanup_events(cleanup_id,attempt,event_type,worker_id,error_code)
 values(q.id,q.attempts,case when next_state='dead_letter' then 'dead_lettered' else 'retry_scheduled' end,p_worker_id,p_error_code);
 return next_state;
end;
$function$;

create or replace function executive_visuals.recover_video_transform_operator_evidence_cleanup_v1(p_limit integer default 100)
returns integer language plpgsql security definer set search_path=pg_catalog,executive_visuals,pg_temp as $function$
declare recovered integer;
begin
 if p_limit is null or p_limit not between 1 and 1000 then
  raise exception 'VIDEO_TRANSFORMATION_OPERATOR_EVIDENCE_CLEANUP_RECOVERY_INVALID';
 end if;
 with expired as (
  select q.id from executive_visuals.video_transformation_operator_evidence_cleanup q
   where q.state='leased' and q.lease_expires_at<=clock_timestamp()
   order by q.lease_expires_at for update skip locked limit p_limit
 ), changed as (
  update executive_visuals.video_transformation_operator_evidence_cleanup q
   set state=case when q.attempts>=q.max_attempts then 'dead_letter' else 'pending' end,
    available_at=clock_timestamp(),lease_owner=null,lease_token=null,lease_expires_at=null,
    last_error_code='CLEANUP_LEASE_EXPIRED',updated_at=clock_timestamp()
   from expired where q.id=expired.id returning q.id,q.attempts,q.state
 )
 insert into executive_visuals.video_transformation_operator_evidence_cleanup_events(cleanup_id,attempt,event_type,error_code)
 select changed.id,changed.attempt,'lease_recovered','CLEANUP_LEASE_EXPIRED' from changed;
 get diagnostics recovered=row_count;
 return recovered;
end;
$function$;

revoke all on table executive_visuals.video_transformation_operator_evidence_cleanup,
 executive_visuals.video_transformation_operator_evidence_cleanup_events
 from public,executive_visuals_api_login,executive_visuals_worker_login;
revoke all on function executive_visuals.enqueue_video_transform_operator_evidence_cleanup_v1(uuid,uuid,text,text)
 from public,executive_visuals_worker_login;
grant execute on function executive_visuals.enqueue_video_transform_operator_evidence_cleanup_v1(uuid,uuid,text,text)
 to executive_visuals_api_login;
revoke all on function executive_visuals.claim_video_transform_operator_evidence_cleanup_v1(text,integer),
 executive_visuals.complete_video_transform_operator_evidence_cleanup_v1(uuid,text,uuid),
 executive_visuals.fail_video_transform_operator_evidence_cleanup_v1(uuid,text,uuid,text,integer),
 executive_visuals.recover_video_transform_operator_evidence_cleanup_v1(integer)
 from public,executive_visuals_api_login;
grant execute on function executive_visuals.claim_video_transform_operator_evidence_cleanup_v1(text,integer),
 executive_visuals.complete_video_transform_operator_evidence_cleanup_v1(uuid,text,uuid),
 executive_visuals.fail_video_transform_operator_evidence_cleanup_v1(uuid,text,uuid,text,integer),
 executive_visuals.recover_video_transform_operator_evidence_cleanup_v1(integer)
 to executive_visuals_worker_login;

commit;
