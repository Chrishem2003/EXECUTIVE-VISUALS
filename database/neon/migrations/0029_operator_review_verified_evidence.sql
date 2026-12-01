-- Batch 209: private, byte-verified operator evidence attachments.
-- Source-controlled only. Apply to isolated Neon staging after explicit approval.
begin;

create table executive_visuals.video_transformation_submission_operator_review_evidence (
 id uuid primary key,
 receipt_id uuid not null references executive_visuals.video_transformation_submission_receipts(id) on delete restrict,
 review_id uuid references executive_visuals.video_transformation_submission_operator_reviews(id) on delete restrict,
 actor_id uuid not null,
 purpose text not null check(purpose in ('opening','decision')),
 object_path text not null unique check(char_length(object_path) between 1 and 1024),
 content_type text not null check(content_type in ('image/jpeg','image/png','image/webp','application/pdf','text/plain','text/vtt','application/json')),
 byte_size bigint not null check(byte_size between 1 and 8388608),
 sha256 text not null check(sha256 ~ '^[a-f0-9]{64}$'),
 created_at timestamptz not null default clock_timestamp(),
 consumed_at timestamptz,
 check((purpose='opening')=(review_id is null)),
 check(consumed_at is null or consumed_at>=created_at)
);
create index ev_transform_operator_evidence_receipt_idx
 on executive_visuals.video_transformation_submission_operator_review_evidence(receipt_id,purpose,created_at desc);
create index ev_transform_operator_evidence_review_idx
 on executive_visuals.video_transformation_submission_operator_review_evidence(review_id,purpose,created_at desc);

create or replace function executive_visuals.register_video_transform_operator_evidence_v1(
 p_evidence_id uuid,p_receipt_id uuid,p_review_id uuid,p_actor_id uuid,p_purpose text,
 p_object_path text,p_content_type text,p_byte_size bigint,p_sha256 text
) returns table(evidence_id uuid,evidence_reference text,object_path text,content_type text,byte_size bigint,sha256 text)
language plpgsql security definer set search_path=pg_catalog,executive_visuals,pg_temp as $function$
declare r executive_visuals.video_transformation_submission_receipts%rowtype;
 review_row executive_visuals.video_transformation_submission_operator_reviews%rowtype;
begin
 if p_evidence_id is null or p_receipt_id is null or p_actor_id is null or p_purpose is null
  or p_purpose not in ('opening','decision')
  or p_object_path is null or char_length(p_object_path) not between 1 and 1024
  or p_object_path !~ ('^'||p_actor_id::text||'/operator-reviews/'||p_receipt_id::text||'/'||p_evidence_id::text||'[.][A-Za-z0-9]{1,8}  or p_byte_size is null or p_byte_size not between 1 and 8388608
  or p_sha256 is null or p_sha256 !~ '^[a-f0-9]{64}$'
  or (p_purpose='opening' and p_review_id is not null)
  or (p_purpose='decision' and p_review_id is null) then
  raise exception 'VIDEO_TRANSFORMATION_OPERATOR_EVIDENCE_ARGUMENTS_INVALID';
 end if;
 select * into r from executive_visuals.video_transformation_submission_receipts receipt_row
  where receipt_row.id=p_receipt_id;
 if r.id is null or r.state not in ('unknown','dispatching') or r.provider_task_id is not null then
  raise exception 'VIDEO_TRANSFORMATION_OPERATOR_EVIDENCE_RECEIPT_NOT_AMBIGUOUS';
 end if;
 if p_purpose='decision' then
  select * into review_row from executive_visuals.video_transformation_submission_operator_reviews review_case
   where review_case.id=p_review_id and review_case.receipt_id=p_receipt_id for update;
  if review_row.id is null or review_row.status<>'pending' or review_row.opened_by=p_actor_id then
   raise exception 'VIDEO_TRANSFORMATION_OPERATOR_EVIDENCE_REVIEW_NOT_ELIGIBLE';
  end if;
 end if;
 insert into executive_visuals.video_transformation_submission_operator_review_evidence(
  id,receipt_id,review_id,actor_id,purpose,object_path,content_type,byte_size,sha256
 ) values(p_evidence_id,p_receipt_id,p_review_id,p_actor_id,p_purpose,p_object_path,p_content_type,p_byte_size,p_sha256);
 return query select p_evidence_id,'neon-evidence://'||p_evidence_id::text,p_object_path,p_content_type,p_byte_size,p_sha256;
end;
$function$;

create or replace function executive_visuals.consume_video_transform_operator_evidence_v1()
returns trigger language plpgsql set search_path=pg_catalog,executive_visuals,pg_temp as $function$
declare evidence_row executive_visuals.video_transformation_submission_operator_review_evidence%rowtype;
begin
 if tg_op='INSERT' then
  select * into evidence_row from executive_visuals.video_transformation_submission_operator_review_evidence
   where receipt_id=new.receipt_id and review_id is null and purpose='opening'
    and actor_id=new.opened_by and sha256=new.evidence_sha256
    and 'neon-evidence://'||id::text=new.evidence_reference and consumed_at is null
   for update;
  if evidence_row.id is null then raise exception 'VIDEO_TRANSFORMATION_OPERATOR_EVIDENCE_OPENING_REQUIRED'; end if;
  update executive_visuals.video_transformation_submission_operator_review_evidence
   set consumed_at=clock_timestamp() where id=evidence_row.id;
  return new;
 end if;
 if tg_op='UPDATE' and old.status='pending' and new.status in ('approved','rejected') then
  select * into evidence_row from executive_visuals.video_transformation_submission_operator_review_evidence
   where receipt_id=new.receipt_id and review_id=new.id and purpose='decision'
    and actor_id=new.reviewed_by and sha256=new.review_evidence_sha256
    and 'neon-evidence://'||id::text=new.review_evidence_reference and consumed_at is null
   for update;
  if evidence_row.id is null then raise exception 'VIDEO_TRANSFORMATION_OPERATOR_EVIDENCE_DECISION_REQUIRED'; end if;
  update executive_visuals.video_transformation_submission_operator_review_evidence
   set consumed_at=clock_timestamp() where id=evidence_row.id;
 end if;
 return new;
end;
$function$;

create trigger ev_transform_operator_review_evidence_guard
 before insert or update on executive_visuals.video_transformation_submission_operator_reviews
 for each row execute function executive_visuals.consume_video_transform_operator_evidence_v1();

create or replace function executive_visuals.reject_video_transform_operator_evidence_mutation_v1()
returns trigger language plpgsql set search_path=pg_catalog,executive_visuals,pg_temp as $function$
begin
 if tg_op='DELETE' then raise exception 'VIDEO_TRANSFORMATION_OPERATOR_EVIDENCE_IMMUTABLE'; end if;
 if new.id is distinct from old.id or new.receipt_id is distinct from old.receipt_id
  or new.review_id is distinct from old.review_id or new.actor_id is distinct from old.actor_id
  or new.purpose is distinct from old.purpose or new.object_path is distinct from old.object_path
  or new.content_type is distinct from old.content_type or new.byte_size is distinct from old.byte_size
  or new.sha256 is distinct from old.sha256 or new.created_at is distinct from old.created_at
  or old.consumed_at is not null or new.consumed_at is null then
  raise exception 'VIDEO_TRANSFORMATION_OPERATOR_EVIDENCE_IMMUTABLE';
 end if;
 return new;
end;
$function$;
create trigger ev_transform_operator_review_evidence_immutable
 before update or delete on executive_visuals.video_transformation_submission_operator_review_evidence
 for each row execute function executive_visuals.reject_video_transform_operator_evidence_mutation_v1();

create or replace function executive_visuals.get_video_transform_operator_evidence_v1(p_evidence_id uuid)
returns table(evidence_id uuid,receipt_id uuid,review_id uuid,purpose text,object_path text,content_type text,byte_size bigint,sha256 text,consumed_at timestamptz)
language sql stable security definer set search_path=pg_catalog,executive_visuals,pg_temp as $function$
 select id,receipt_id,review_id,purpose,object_path,content_type,byte_size,sha256,consumed_at
 from executive_visuals.video_transformation_submission_operator_review_evidence
 where id=p_evidence_id
$function$;

create or replace function executive_visuals.get_video_transform_operator_evidence_readiness_v1()
returns table(evidence_table_ready boolean,register_rpc_ready boolean,evidence_guard_ready boolean)
language sql stable security definer set search_path=pg_catalog,executive_visuals,pg_temp as $function$
 select to_regclass('executive_visuals.video_transformation_submission_operator_review_evidence') is not null,
  to_regprocedure('executive_visuals.register_video_transform_operator_evidence_v1(uuid,uuid,uuid,uuid,text,text,text,bigint,text)') is not null,
  exists(select 1 from pg_trigger where tgrelid='executive_visuals.video_transformation_submission_operator_reviews'::regclass
   and tgname='ev_transform_operator_review_evidence_guard' and not tgisinternal);
$function$;

revoke all on table executive_visuals.video_transformation_submission_operator_review_evidence from public,executive_visuals_api_login,executive_visuals_worker_login;
revoke all on function executive_visuals.register_video_transform_operator_evidence_v1(uuid,uuid,uuid,uuid,text,text,text,bigint,text)
 from public,executive_visuals_worker_login;
grant execute on function executive_visuals.register_video_transform_operator_evidence_v1(uuid,uuid,uuid,uuid,text,text,text,bigint,text)
 to executive_visuals_api_login;
revoke all on function executive_visuals.get_video_transform_operator_evidence_v1(uuid)
 from public,executive_visuals_worker_login;
grant execute on function executive_visuals.get_video_transform_operator_evidence_v1(uuid)
 to executive_visuals_api_login;
revoke all on function executive_visuals.get_video_transform_operator_evidence_readiness_v1()
 from public,executive_visuals_api_login,executive_visuals_worker_login;

commit;
)
  or p_content_type is null or p_content_type not in ('image/jpeg','image/png','image/webp','application/pdf','text/plain','text/vtt','application/json')
  or p_byte_size is null or p_byte_size not between 1 and 8388608
  or p_sha256 is null or p_sha256 !~ '^[a-f0-9]{64}$'
  or (p_purpose='opening' and p_review_id is not null)
  or (p_purpose='decision' and p_review_id is null) then
  raise exception 'VIDEO_TRANSFORMATION_OPERATOR_EVIDENCE_ARGUMENTS_INVALID';
 end if;
 select * into r from executive_visuals.video_transformation_submission_receipts receipt_row
  where receipt_row.id=p_receipt_id;
 if r.id is null or r.state not in ('unknown','dispatching') or r.provider_task_id is not null then
  raise exception 'VIDEO_TRANSFORMATION_OPERATOR_EVIDENCE_RECEIPT_NOT_AMBIGUOUS';
 end if;
 if p_purpose='decision' then
  select * into review_row from executive_visuals.video_transformation_submission_operator_reviews review_case
   where review_case.id=p_review_id and review_case.receipt_id=p_receipt_id for update;
  if review_row.id is null or review_row.status<>'pending' or review_row.opened_by=p_actor_id then
   raise exception 'VIDEO_TRANSFORMATION_OPERATOR_EVIDENCE_REVIEW_NOT_ELIGIBLE';
  end if;
 end if;
 insert into executive_visuals.video_transformation_submission_operator_review_evidence(
  id,receipt_id,review_id,actor_id,purpose,object_path,content_type,byte_size,sha256
 ) values(p_evidence_id,p_receipt_id,p_review_id,p_actor_id,p_purpose,p_object_path,p_content_type,p_byte_size,p_sha256);
 return query select p_evidence_id,'neon-evidence://'||p_evidence_id::text,p_object_path,p_content_type,p_byte_size,p_sha256;
end;
$function$;

create or replace function executive_visuals.consume_video_transform_operator_evidence_v1()
returns trigger language plpgsql set search_path=pg_catalog,executive_visuals,pg_temp as $function$
declare evidence_row executive_visuals.video_transformation_submission_operator_review_evidence%rowtype;
begin
 if tg_op='INSERT' then
  select * into evidence_row from executive_visuals.video_transformation_submission_operator_review_evidence
   where receipt_id=new.receipt_id and review_id is null and purpose='opening'
    and actor_id=new.opened_by and sha256=new.evidence_sha256
    and 'neon-evidence://'||id::text=new.evidence_reference and consumed_at is null
   for update;
  if evidence_row.id is null then raise exception 'VIDEO_TRANSFORMATION_OPERATOR_EVIDENCE_OPENING_REQUIRED'; end if;
  update executive_visuals.video_transformation_submission_operator_review_evidence
   set consumed_at=clock_timestamp() where id=evidence_row.id;
  return new;
 end if;
 if tg_op='UPDATE' and old.status='pending' and new.status in ('approved','rejected') then
  select * into evidence_row from executive_visuals.video_transformation_submission_operator_review_evidence
   where receipt_id=new.receipt_id and review_id=new.id and purpose='decision'
    and actor_id=new.reviewed_by and sha256=new.review_evidence_sha256
    and 'neon-evidence://'||id::text=new.review_evidence_reference and consumed_at is null
   for update;
  if evidence_row.id is null then raise exception 'VIDEO_TRANSFORMATION_OPERATOR_EVIDENCE_DECISION_REQUIRED'; end if;
  update executive_visuals.video_transformation_submission_operator_review_evidence
   set consumed_at=clock_timestamp() where id=evidence_row.id;
 end if;
 return new;
end;
$function$;

create trigger ev_transform_operator_review_evidence_guard
 before insert or update on executive_visuals.video_transformation_submission_operator_reviews
 for each row execute function executive_visuals.consume_video_transform_operator_evidence_v1();

create or replace function executive_visuals.reject_video_transform_operator_evidence_mutation_v1()
returns trigger language plpgsql set search_path=pg_catalog,executive_visuals,pg_temp as $function$
begin
 if tg_op='DELETE' or new.id is distinct from old.id or new.receipt_id is distinct from old.receipt_id
  or new.review_id is distinct from old.review_id or new.actor_id is distinct from old.actor_id
  or new.purpose is distinct from old.purpose or new.object_path is distinct from old.object_path
  or new.content_type is distinct from old.content_type or new.byte_size is distinct from old.byte_size
  or new.sha256 is distinct from old.sha256 or new.created_at is distinct from old.created_at
  or old.consumed_at is not null or new.consumed_at is null then
  raise exception 'VIDEO_TRANSFORMATION_OPERATOR_EVIDENCE_IMMUTABLE';
 end if;
 return new;
end;
$function$;
create trigger ev_transform_operator_review_evidence_immutable
 before update or delete on executive_visuals.video_transformation_submission_operator_review_evidence
 for each row execute function executive_visuals.reject_video_transform_operator_evidence_mutation_v1();

create or replace function executive_visuals.get_video_transform_operator_evidence_readiness_v1()
returns table(evidence_table_ready boolean,register_rpc_ready boolean,evidence_guard_ready boolean)
language sql stable security definer set search_path=pg_catalog,executive_visuals,pg_temp as $function$
 select to_regclass('executive_visuals.video_transformation_submission_operator_review_evidence') is not null,
  to_regprocedure('executive_visuals.register_video_transform_operator_evidence_v1(uuid,uuid,uuid,uuid,text,text,text,bigint,text)') is not null,
  exists(select 1 from pg_trigger where tgrelid='executive_visuals.video_transformation_submission_operator_reviews'::regclass
   and tgname='ev_transform_operator_review_evidence_guard' and not tgisinternal);
$function$;

revoke all on table executive_visuals.video_transformation_submission_operator_review_evidence from public,executive_visuals_api_login,executive_visuals_worker_login;
revoke all on function executive_visuals.register_video_transform_operator_evidence_v1(uuid,uuid,uuid,uuid,text,text,text,bigint,text)
 from public,executive_visuals_worker_login;
grant execute on function executive_visuals.register_video_transform_operator_evidence_v1(uuid,uuid,uuid,uuid,text,text,text,bigint,text)
 to executive_visuals_api_login;
revoke all on function executive_visuals.get_video_transform_operator_evidence_readiness_v1()
 from public,executive_visuals_api_login,executive_visuals_worker_login;

commit;
)
  or p_content_type is null or p_content_type not in ('image/jpeg','image/png','image/webp','application/pdf','text/plain','text/vtt','application/json')
  or p_byte_size is null or p_byte_size not between 1 and 8388608
  or p_sha256 is null or p_sha256 !~ '^[a-f0-9]{64}$'
  or (p_purpose='opening' and p_review_id is not null)
  or (p_purpose='decision' and p_review_id is null) then
  raise exception 'VIDEO_TRANSFORMATION_OPERATOR_EVIDENCE_ARGUMENTS_INVALID';
 end if;
 select * into r from executive_visuals.video_transformation_submission_receipts receipt_row
  where receipt_row.id=p_receipt_id;
 if r.id is null or r.state not in ('unknown','dispatching') or r.provider_task_id is not null then
  raise exception 'VIDEO_TRANSFORMATION_OPERATOR_EVIDENCE_RECEIPT_NOT_AMBIGUOUS';
 end if;
 if p_purpose='decision' then
  select * into review_row from executive_visuals.video_transformation_submission_operator_reviews review_case
   where review_case.id=p_review_id and review_case.receipt_id=p_receipt_id for update;
  if review_row.id is null or review_row.status<>'pending' or review_row.opened_by=p_actor_id then
   raise exception 'VIDEO_TRANSFORMATION_OPERATOR_EVIDENCE_REVIEW_NOT_ELIGIBLE';
  end if;
 end if;
 insert into executive_visuals.video_transformation_submission_operator_review_evidence(
  id,receipt_id,review_id,actor_id,purpose,object_path,content_type,byte_size,sha256
 ) values(p_evidence_id,p_receipt_id,p_review_id,p_actor_id,p_purpose,p_object_path,p_content_type,p_byte_size,p_sha256);
 return query select p_evidence_id,'neon-evidence://'||p_evidence_id::text,p_object_path,p_content_type,p_byte_size,p_sha256;
end;
$function$;

create or replace function executive_visuals.consume_video_transform_operator_evidence_v1()
returns trigger language plpgsql set search_path=pg_catalog,executive_visuals,pg_temp as $function$
declare evidence_row executive_visuals.video_transformation_submission_operator_review_evidence%rowtype;
begin
 if tg_op='INSERT' then
  select * into evidence_row from executive_visuals.video_transformation_submission_operator_review_evidence
   where receipt_id=new.receipt_id and review_id is null and purpose='opening'
    and actor_id=new.opened_by and sha256=new.evidence_sha256
    and 'neon-evidence://'||id::text=new.evidence_reference and consumed_at is null
   for update;
  if evidence_row.id is null then raise exception 'VIDEO_TRANSFORMATION_OPERATOR_EVIDENCE_OPENING_REQUIRED'; end if;
  update executive_visuals.video_transformation_submission_operator_review_evidence
   set consumed_at=clock_timestamp() where id=evidence_row.id;
  return new;
 end if;
 if tg_op='UPDATE' and old.status='pending' and new.status in ('approved','rejected') then
  select * into evidence_row from executive_visuals.video_transformation_submission_operator_review_evidence
   where receipt_id=new.receipt_id and review_id=new.id and purpose='decision'
    and actor_id=new.reviewed_by and sha256=new.review_evidence_sha256
    and 'neon-evidence://'||id::text=new.review_evidence_reference and consumed_at is null
   for update;
  if evidence_row.id is null then raise exception 'VIDEO_TRANSFORMATION_OPERATOR_EVIDENCE_DECISION_REQUIRED'; end if;
  update executive_visuals.video_transformation_submission_operator_review_evidence
   set consumed_at=clock_timestamp() where id=evidence_row.id;
 end if;
 return new;
end;
$function$;

create trigger ev_transform_operator_review_evidence_guard
 before insert or update on executive_visuals.video_transformation_submission_operator_reviews
 for each row execute function executive_visuals.consume_video_transform_operator_evidence_v1();

create or replace function executive_visuals.reject_video_transform_operator_evidence_mutation_v1()
returns trigger language plpgsql set search_path=pg_catalog,executive_visuals,pg_temp as $function$
begin
 if tg_op='DELETE' then raise exception 'VIDEO_TRANSFORMATION_OPERATOR_EVIDENCE_IMMUTABLE'; end if;
 if new.id is distinct from old.id or new.receipt_id is distinct from old.receipt_id
  or new.review_id is distinct from old.review_id or new.actor_id is distinct from old.actor_id
  or new.purpose is distinct from old.purpose or new.object_path is distinct from old.object_path
  or new.content_type is distinct from old.content_type or new.byte_size is distinct from old.byte_size
  or new.sha256 is distinct from old.sha256 or new.created_at is distinct from old.created_at
  or old.consumed_at is not null or new.consumed_at is null then
  raise exception 'VIDEO_TRANSFORMATION_OPERATOR_EVIDENCE_IMMUTABLE';
 end if;
 return new;
end;
$function$;
create trigger ev_transform_operator_review_evidence_immutable
 before update or delete on executive_visuals.video_transformation_submission_operator_review_evidence
 for each row execute function executive_visuals.reject_video_transform_operator_evidence_mutation_v1();

create or replace function executive_visuals.get_video_transform_operator_evidence_v1(p_evidence_id uuid)
returns table(evidence_id uuid,receipt_id uuid,review_id uuid,purpose text,object_path text,content_type text,byte_size bigint,sha256 text,consumed_at timestamptz)
language sql stable security definer set search_path=pg_catalog,executive_visuals,pg_temp as $function$
 select id,receipt_id,review_id,purpose,object_path,content_type,byte_size,sha256,consumed_at
 from executive_visuals.video_transformation_submission_operator_review_evidence
 where id=p_evidence_id
$function$;

create or replace function executive_visuals.get_video_transform_operator_evidence_readiness_v1()
returns table(evidence_table_ready boolean,register_rpc_ready boolean,evidence_guard_ready boolean)
language sql stable security definer set search_path=pg_catalog,executive_visuals,pg_temp as $function$
 select to_regclass('executive_visuals.video_transformation_submission_operator_review_evidence') is not null,
  to_regprocedure('executive_visuals.register_video_transform_operator_evidence_v1(uuid,uuid,uuid,uuid,text,text,text,bigint,text)') is not null,
  exists(select 1 from pg_trigger where tgrelid='executive_visuals.video_transformation_submission_operator_reviews'::regclass
   and tgname='ev_transform_operator_review_evidence_guard' and not tgisinternal);
$function$;

revoke all on table executive_visuals.video_transformation_submission_operator_review_evidence from public,executive_visuals_api_login,executive_visuals_worker_login;
revoke all on function executive_visuals.register_video_transform_operator_evidence_v1(uuid,uuid,uuid,uuid,text,text,text,bigint,text)
 from public,executive_visuals_worker_login;
grant execute on function executive_visuals.register_video_transform_operator_evidence_v1(uuid,uuid,uuid,uuid,text,text,text,bigint,text)
 to executive_visuals_api_login;
revoke all on function executive_visuals.get_video_transform_operator_evidence_v1(uuid)
 from public,executive_visuals_worker_login;
grant execute on function executive_visuals.get_video_transform_operator_evidence_v1(uuid)
 to executive_visuals_api_login;
revoke all on function executive_visuals.get_video_transform_operator_evidence_readiness_v1()
 from public,executive_visuals_api_login,executive_visuals_worker_login;

commit;
)
  or p_content_type is null or p_content_type not in ('image/jpeg','image/png','image/webp','application/pdf','text/plain','text/vtt','application/json')
  or p_byte_size is null or p_byte_size not between 1 and 8388608
  or p_sha256 is null or p_sha256 !~ '^[a-f0-9]{64}$'
  or (p_purpose='opening' and p_review_id is not null)
  or (p_purpose='decision' and p_review_id is null) then
  raise exception 'VIDEO_TRANSFORMATION_OPERATOR_EVIDENCE_ARGUMENTS_INVALID';
 end if;
 select * into r from executive_visuals.video_transformation_submission_receipts receipt_row
  where receipt_row.id=p_receipt_id;
 if r.id is null or r.state not in ('unknown','dispatching') or r.provider_task_id is not null then
  raise exception 'VIDEO_TRANSFORMATION_OPERATOR_EVIDENCE_RECEIPT_NOT_AMBIGUOUS';
 end if;
 if p_purpose='decision' then
  select * into review_row from executive_visuals.video_transformation_submission_operator_reviews review_case
   where review_case.id=p_review_id and review_case.receipt_id=p_receipt_id for update;
  if review_row.id is null or review_row.status<>'pending' or review_row.opened_by=p_actor_id then
   raise exception 'VIDEO_TRANSFORMATION_OPERATOR_EVIDENCE_REVIEW_NOT_ELIGIBLE';
  end if;
 end if;
 insert into executive_visuals.video_transformation_submission_operator_review_evidence(
  id,receipt_id,review_id,actor_id,purpose,object_path,content_type,byte_size,sha256
 ) values(p_evidence_id,p_receipt_id,p_review_id,p_actor_id,p_purpose,p_object_path,p_content_type,p_byte_size,p_sha256);
 return query select p_evidence_id,'neon-evidence://'||p_evidence_id::text,p_object_path,p_content_type,p_byte_size,p_sha256;
end;
$function$;

create or replace function executive_visuals.consume_video_transform_operator_evidence_v1()
returns trigger language plpgsql set search_path=pg_catalog,executive_visuals,pg_temp as $function$
declare evidence_row executive_visuals.video_transformation_submission_operator_review_evidence%rowtype;
begin
 if tg_op='INSERT' then
  select * into evidence_row from executive_visuals.video_transformation_submission_operator_review_evidence
   where receipt_id=new.receipt_id and review_id is null and purpose='opening'
    and actor_id=new.opened_by and sha256=new.evidence_sha256
    and 'neon-evidence://'||id::text=new.evidence_reference and consumed_at is null
   for update;
  if evidence_row.id is null then raise exception 'VIDEO_TRANSFORMATION_OPERATOR_EVIDENCE_OPENING_REQUIRED'; end if;
  update executive_visuals.video_transformation_submission_operator_review_evidence
   set consumed_at=clock_timestamp() where id=evidence_row.id;
  return new;
 end if;
 if tg_op='UPDATE' and old.status='pending' and new.status in ('approved','rejected') then
  select * into evidence_row from executive_visuals.video_transformation_submission_operator_review_evidence
   where receipt_id=new.receipt_id and review_id=new.id and purpose='decision'
    and actor_id=new.reviewed_by and sha256=new.review_evidence_sha256
    and 'neon-evidence://'||id::text=new.review_evidence_reference and consumed_at is null
   for update;
  if evidence_row.id is null then raise exception 'VIDEO_TRANSFORMATION_OPERATOR_EVIDENCE_DECISION_REQUIRED'; end if;
  update executive_visuals.video_transformation_submission_operator_review_evidence
   set consumed_at=clock_timestamp() where id=evidence_row.id;
 end if;
 return new;
end;
$function$;

create trigger ev_transform_operator_review_evidence_guard
 before insert or update on executive_visuals.video_transformation_submission_operator_reviews
 for each row execute function executive_visuals.consume_video_transform_operator_evidence_v1();

create or replace function executive_visuals.reject_video_transform_operator_evidence_mutation_v1()
returns trigger language plpgsql set search_path=pg_catalog,executive_visuals,pg_temp as $function$
begin
 if tg_op='DELETE' or new.id is distinct from old.id or new.receipt_id is distinct from old.receipt_id
  or new.review_id is distinct from old.review_id or new.actor_id is distinct from old.actor_id
  or new.purpose is distinct from old.purpose or new.object_path is distinct from old.object_path
  or new.content_type is distinct from old.content_type or new.byte_size is distinct from old.byte_size
  or new.sha256 is distinct from old.sha256 or new.created_at is distinct from old.created_at
  or old.consumed_at is not null or new.consumed_at is null then
  raise exception 'VIDEO_TRANSFORMATION_OPERATOR_EVIDENCE_IMMUTABLE';
 end if;
 return new;
end;
$function$;
create trigger ev_transform_operator_review_evidence_immutable
 before update or delete on executive_visuals.video_transformation_submission_operator_review_evidence
 for each row execute function executive_visuals.reject_video_transform_operator_evidence_mutation_v1();

create or replace function executive_visuals.get_video_transform_operator_evidence_readiness_v1()
returns table(evidence_table_ready boolean,register_rpc_ready boolean,evidence_guard_ready boolean)
language sql stable security definer set search_path=pg_catalog,executive_visuals,pg_temp as $function$
 select to_regclass('executive_visuals.video_transformation_submission_operator_review_evidence') is not null,
  to_regprocedure('executive_visuals.register_video_transform_operator_evidence_v1(uuid,uuid,uuid,uuid,text,text,text,bigint,text)') is not null,
  exists(select 1 from pg_trigger where tgrelid='executive_visuals.video_transformation_submission_operator_reviews'::regclass
   and tgname='ev_transform_operator_review_evidence_guard' and not tgisinternal);
$function$;

revoke all on table executive_visuals.video_transformation_submission_operator_review_evidence from public,executive_visuals_api_login,executive_visuals_worker_login;
revoke all on function executive_visuals.register_video_transform_operator_evidence_v1(uuid,uuid,uuid,uuid,text,text,text,bigint,text)
 from public,executive_visuals_worker_login;
grant execute on function executive_visuals.register_video_transform_operator_evidence_v1(uuid,uuid,uuid,uuid,text,text,text,bigint,text)
 to executive_visuals_api_login;
revoke all on function executive_visuals.get_video_transform_operator_evidence_readiness_v1()
 from public,executive_visuals_api_login,executive_visuals_worker_login;

commit;
)
  or p_content_type is null or p_content_type not in ('image/jpeg','image/png','image/webp','application/pdf','text/plain','text/vtt','application/json')
  or p_byte_size is null or p_byte_size not between 1 and 8388608
  or p_sha256 is null or p_sha256 !~ '^[a-f0-9]{64}$'
  or (p_purpose='opening' and p_review_id is not null)
  or (p_purpose='decision' and p_review_id is null) then
  raise exception 'VIDEO_TRANSFORMATION_OPERATOR_EVIDENCE_ARGUMENTS_INVALID';
 end if;
 select * into r from executive_visuals.video_transformation_submission_receipts receipt_row
  where receipt_row.id=p_receipt_id;
 if r.id is null or r.state not in ('unknown','dispatching') or r.provider_task_id is not null then
  raise exception 'VIDEO_TRANSFORMATION_OPERATOR_EVIDENCE_RECEIPT_NOT_AMBIGUOUS';
 end if;
 if p_purpose='decision' then
  select * into review_row from executive_visuals.video_transformation_submission_operator_reviews review_case
   where review_case.id=p_review_id and review_case.receipt_id=p_receipt_id for update;
  if review_row.id is null or review_row.status<>'pending' or review_row.opened_by=p_actor_id then
   raise exception 'VIDEO_TRANSFORMATION_OPERATOR_EVIDENCE_REVIEW_NOT_ELIGIBLE';
  end if;
 end if;
 insert into executive_visuals.video_transformation_submission_operator_review_evidence(
  id,receipt_id,review_id,actor_id,purpose,object_path,content_type,byte_size,sha256
 ) values(p_evidence_id,p_receipt_id,p_review_id,p_actor_id,p_purpose,p_object_path,p_content_type,p_byte_size,p_sha256);
 return query select p_evidence_id,'neon-evidence://'||p_evidence_id::text,p_object_path,p_content_type,p_byte_size,p_sha256;
end;
$function$;

create or replace function executive_visuals.consume_video_transform_operator_evidence_v1()
returns trigger language plpgsql set search_path=pg_catalog,executive_visuals,pg_temp as $function$
declare evidence_row executive_visuals.video_transformation_submission_operator_review_evidence%rowtype;
begin
 if tg_op='INSERT' then
  select * into evidence_row from executive_visuals.video_transformation_submission_operator_review_evidence
   where receipt_id=new.receipt_id and review_id is null and purpose='opening'
    and actor_id=new.opened_by and sha256=new.evidence_sha256
    and 'neon-evidence://'||id::text=new.evidence_reference and consumed_at is null
   for update;
  if evidence_row.id is null then raise exception 'VIDEO_TRANSFORMATION_OPERATOR_EVIDENCE_OPENING_REQUIRED'; end if;
  update executive_visuals.video_transformation_submission_operator_review_evidence
   set consumed_at=clock_timestamp() where id=evidence_row.id;
  return new;
 end if;
 if tg_op='UPDATE' and old.status='pending' and new.status in ('approved','rejected') then
  select * into evidence_row from executive_visuals.video_transformation_submission_operator_review_evidence
   where receipt_id=new.receipt_id and review_id=new.id and purpose='decision'
    and actor_id=new.reviewed_by and sha256=new.review_evidence_sha256
    and 'neon-evidence://'||id::text=new.review_evidence_reference and consumed_at is null
   for update;
  if evidence_row.id is null then raise exception 'VIDEO_TRANSFORMATION_OPERATOR_EVIDENCE_DECISION_REQUIRED'; end if;
  update executive_visuals.video_transformation_submission_operator_review_evidence
   set consumed_at=clock_timestamp() where id=evidence_row.id;
 end if;
 return new;
end;
$function$;

create trigger ev_transform_operator_review_evidence_guard
 before insert or update on executive_visuals.video_transformation_submission_operator_reviews
 for each row execute function executive_visuals.consume_video_transform_operator_evidence_v1();

create or replace function executive_visuals.reject_video_transform_operator_evidence_mutation_v1()
returns trigger language plpgsql set search_path=pg_catalog,executive_visuals,pg_temp as $function$
begin
 if tg_op='DELETE' then raise exception 'VIDEO_TRANSFORMATION_OPERATOR_EVIDENCE_IMMUTABLE'; end if;
 if new.id is distinct from old.id or new.receipt_id is distinct from old.receipt_id
  or new.review_id is distinct from old.review_id or new.actor_id is distinct from old.actor_id
  or new.purpose is distinct from old.purpose or new.object_path is distinct from old.object_path
  or new.content_type is distinct from old.content_type or new.byte_size is distinct from old.byte_size
  or new.sha256 is distinct from old.sha256 or new.created_at is distinct from old.created_at
  or old.consumed_at is not null or new.consumed_at is null then
  raise exception 'VIDEO_TRANSFORMATION_OPERATOR_EVIDENCE_IMMUTABLE';
 end if;
 return new;
end;
$function$;
create trigger ev_transform_operator_review_evidence_immutable
 before update or delete on executive_visuals.video_transformation_submission_operator_review_evidence
 for each row execute function executive_visuals.reject_video_transform_operator_evidence_mutation_v1();

create or replace function executive_visuals.get_video_transform_operator_evidence_v1(p_evidence_id uuid)
returns table(evidence_id uuid,receipt_id uuid,review_id uuid,purpose text,object_path text,content_type text,byte_size bigint,sha256 text,consumed_at timestamptz)
language sql stable security definer set search_path=pg_catalog,executive_visuals,pg_temp as $function$
 select id,receipt_id,review_id,purpose,object_path,content_type,byte_size,sha256,consumed_at
 from executive_visuals.video_transformation_submission_operator_review_evidence
 where id=p_evidence_id
$function$;

create or replace function executive_visuals.get_video_transform_operator_evidence_readiness_v1()
returns table(evidence_table_ready boolean,register_rpc_ready boolean,evidence_guard_ready boolean)
language sql stable security definer set search_path=pg_catalog,executive_visuals,pg_temp as $function$
 select to_regclass('executive_visuals.video_transformation_submission_operator_review_evidence') is not null,
  to_regprocedure('executive_visuals.register_video_transform_operator_evidence_v1(uuid,uuid,uuid,uuid,text,text,text,bigint,text)') is not null,
  exists(select 1 from pg_trigger where tgrelid='executive_visuals.video_transformation_submission_operator_reviews'::regclass
   and tgname='ev_transform_operator_review_evidence_guard' and not tgisinternal);
$function$;

revoke all on table executive_visuals.video_transformation_submission_operator_review_evidence from public,executive_visuals_api_login,executive_visuals_worker_login;
revoke all on function executive_visuals.register_video_transform_operator_evidence_v1(uuid,uuid,uuid,uuid,text,text,text,bigint,text)
 from public,executive_visuals_worker_login;
grant execute on function executive_visuals.register_video_transform_operator_evidence_v1(uuid,uuid,uuid,uuid,text,text,text,bigint,text)
 to executive_visuals_api_login;
revoke all on function executive_visuals.get_video_transform_operator_evidence_v1(uuid)
 from public,executive_visuals_worker_login;
grant execute on function executive_visuals.get_video_transform_operator_evidence_v1(uuid)
 to executive_visuals_api_login;
revoke all on function executive_visuals.get_video_transform_operator_evidence_readiness_v1()
 from public,executive_visuals_api_login,executive_visuals_worker_login;

commit;
)
  or p_content_type is null or p_content_type not in ('image/jpeg','image/png','image/webp','application/pdf','text/plain','text/vtt','application/json')
  or p_byte_size is null or p_byte_size not between 1 and 8388608
  or p_sha256 is null or p_sha256 !~ '^[a-f0-9]{64}$'
  or (p_purpose='opening' and p_review_id is not null)
  or (p_purpose='decision' and p_review_id is null) then
  raise exception 'VIDEO_TRANSFORMATION_OPERATOR_EVIDENCE_ARGUMENTS_INVALID';
 end if;
 select * into r from executive_visuals.video_transformation_submission_receipts receipt_row
  where receipt_row.id=p_receipt_id;
 if r.id is null or r.state not in ('unknown','dispatching') or r.provider_task_id is not null then
  raise exception 'VIDEO_TRANSFORMATION_OPERATOR_EVIDENCE_RECEIPT_NOT_AMBIGUOUS';
 end if;
 if p_purpose='decision' then
  select * into review_row from executive_visuals.video_transformation_submission_operator_reviews review_case
   where review_case.id=p_review_id and review_case.receipt_id=p_receipt_id for update;
  if review_row.id is null or review_row.status<>'pending' or review_row.opened_by=p_actor_id then
   raise exception 'VIDEO_TRANSFORMATION_OPERATOR_EVIDENCE_REVIEW_NOT_ELIGIBLE';
  end if;
 end if;
 insert into executive_visuals.video_transformation_submission_operator_review_evidence(
  id,receipt_id,review_id,actor_id,purpose,object_path,content_type,byte_size,sha256
 ) values(p_evidence_id,p_receipt_id,p_review_id,p_actor_id,p_purpose,p_object_path,p_content_type,p_byte_size,p_sha256);
 return query select p_evidence_id,'neon-evidence://'||p_evidence_id::text,p_object_path,p_content_type,p_byte_size,p_sha256;
end;
$function$;

create or replace function executive_visuals.consume_video_transform_operator_evidence_v1()
returns trigger language plpgsql set search_path=pg_catalog,executive_visuals,pg_temp as $function$
declare evidence_row executive_visuals.video_transformation_submission_operator_review_evidence%rowtype;
begin
 if tg_op='INSERT' then
  select * into evidence_row from executive_visuals.video_transformation_submission_operator_review_evidence
   where receipt_id=new.receipt_id and review_id is null and purpose='opening'
    and actor_id=new.opened_by and sha256=new.evidence_sha256
    and 'neon-evidence://'||id::text=new.evidence_reference and consumed_at is null
   for update;
  if evidence_row.id is null then raise exception 'VIDEO_TRANSFORMATION_OPERATOR_EVIDENCE_OPENING_REQUIRED'; end if;
  update executive_visuals.video_transformation_submission_operator_review_evidence
   set consumed_at=clock_timestamp() where id=evidence_row.id;
  return new;
 end if;
 if tg_op='UPDATE' and old.status='pending' and new.status in ('approved','rejected') then
  select * into evidence_row from executive_visuals.video_transformation_submission_operator_review_evidence
   where receipt_id=new.receipt_id and review_id=new.id and purpose='decision'
    and actor_id=new.reviewed_by and sha256=new.review_evidence_sha256
    and 'neon-evidence://'||id::text=new.review_evidence_reference and consumed_at is null
   for update;
  if evidence_row.id is null then raise exception 'VIDEO_TRANSFORMATION_OPERATOR_EVIDENCE_DECISION_REQUIRED'; end if;
  update executive_visuals.video_transformation_submission_operator_review_evidence
   set consumed_at=clock_timestamp() where id=evidence_row.id;
 end if;
 return new;
end;
$function$;

create trigger ev_transform_operator_review_evidence_guard
 before insert or update on executive_visuals.video_transformation_submission_operator_reviews
 for each row execute function executive_visuals.consume_video_transform_operator_evidence_v1();

create or replace function executive_visuals.reject_video_transform_operator_evidence_mutation_v1()
returns trigger language plpgsql set search_path=pg_catalog,executive_visuals,pg_temp as $function$
begin
 if tg_op='DELETE' or new.id is distinct from old.id or new.receipt_id is distinct from old.receipt_id
  or new.review_id is distinct from old.review_id or new.actor_id is distinct from old.actor_id
  or new.purpose is distinct from old.purpose or new.object_path is distinct from old.object_path
  or new.content_type is distinct from old.content_type or new.byte_size is distinct from old.byte_size
  or new.sha256 is distinct from old.sha256 or new.created_at is distinct from old.created_at
  or old.consumed_at is not null or new.consumed_at is null then
  raise exception 'VIDEO_TRANSFORMATION_OPERATOR_EVIDENCE_IMMUTABLE';
 end if;
 return new;
end;
$function$;
create trigger ev_transform_operator_review_evidence_immutable
 before update or delete on executive_visuals.video_transformation_submission_operator_review_evidence
 for each row execute function executive_visuals.reject_video_transform_operator_evidence_mutation_v1();

create or replace function executive_visuals.get_video_transform_operator_evidence_readiness_v1()
returns table(evidence_table_ready boolean,register_rpc_ready boolean,evidence_guard_ready boolean)
language sql stable security definer set search_path=pg_catalog,executive_visuals,pg_temp as $function$
 select to_regclass('executive_visuals.video_transformation_submission_operator_review_evidence') is not null,
  to_regprocedure('executive_visuals.register_video_transform_operator_evidence_v1(uuid,uuid,uuid,uuid,text,text,text,bigint,text)') is not null,
  exists(select 1 from pg_trigger where tgrelid='executive_visuals.video_transformation_submission_operator_reviews'::regclass
   and tgname='ev_transform_operator_review_evidence_guard' and not tgisinternal);
$function$;

revoke all on table executive_visuals.video_transformation_submission_operator_review_evidence from public,executive_visuals_api_login,executive_visuals_worker_login;
revoke all on function executive_visuals.register_video_transform_operator_evidence_v1(uuid,uuid,uuid,uuid,text,text,text,bigint,text)
 from public,executive_visuals_worker_login;
grant execute on function executive_visuals.register_video_transform_operator_evidence_v1(uuid,uuid,uuid,uuid,text,text,text,bigint,text)
 to executive_visuals_api_login;
revoke all on function executive_visuals.get_video_transform_operator_evidence_readiness_v1()
 from public,executive_visuals_api_login,executive_visuals_worker_login;

commit;
)
  or p_content_type is null or p_content_type not in ('image/jpeg','image/png','image/webp','application/pdf','text/plain','text/vtt','application/json')
  or p_byte_size is null or p_byte_size not between 1 and 8388608
  or p_sha256 is null or p_sha256 !~ '^[a-f0-9]{64}$'
  or (p_purpose='opening' and p_review_id is not null)
  or (p_purpose='decision' and p_review_id is null) then
  raise exception 'VIDEO_TRANSFORMATION_OPERATOR_EVIDENCE_ARGUMENTS_INVALID';
 end if;
 select * into r from executive_visuals.video_transformation_submission_receipts receipt_row
  where receipt_row.id=p_receipt_id;
 if r.id is null or r.state not in ('unknown','dispatching') or r.provider_task_id is not null then
  raise exception 'VIDEO_TRANSFORMATION_OPERATOR_EVIDENCE_RECEIPT_NOT_AMBIGUOUS';
 end if;
 if p_purpose='decision' then
  select * into review_row from executive_visuals.video_transformation_submission_operator_reviews review_case
   where review_case.id=p_review_id and review_case.receipt_id=p_receipt_id for update;
  if review_row.id is null or review_row.status<>'pending' or review_row.opened_by=p_actor_id then
   raise exception 'VIDEO_TRANSFORMATION_OPERATOR_EVIDENCE_REVIEW_NOT_ELIGIBLE';
  end if;
 end if;
 insert into executive_visuals.video_transformation_submission_operator_review_evidence(
  id,receipt_id,review_id,actor_id,purpose,object_path,content_type,byte_size,sha256
 ) values(p_evidence_id,p_receipt_id,p_review_id,p_actor_id,p_purpose,p_object_path,p_content_type,p_byte_size,p_sha256);
 return query select p_evidence_id,'neon-evidence://'||p_evidence_id::text,p_object_path,p_content_type,p_byte_size,p_sha256;
end;
$function$;

create or replace function executive_visuals.consume_video_transform_operator_evidence_v1()
returns trigger language plpgsql set search_path=pg_catalog,executive_visuals,pg_temp as $function$
declare evidence_row executive_visuals.video_transformation_submission_operator_review_evidence%rowtype;
begin
 if tg_op='INSERT' then
  select * into evidence_row from executive_visuals.video_transformation_submission_operator_review_evidence
   where receipt_id=new.receipt_id and review_id is null and purpose='opening'
    and actor_id=new.opened_by and sha256=new.evidence_sha256
    and 'neon-evidence://'||id::text=new.evidence_reference and consumed_at is null
   for update;
  if evidence_row.id is null then raise exception 'VIDEO_TRANSFORMATION_OPERATOR_EVIDENCE_OPENING_REQUIRED'; end if;
  update executive_visuals.video_transformation_submission_operator_review_evidence
   set consumed_at=clock_timestamp() where id=evidence_row.id;
  return new;
 end if;
 if tg_op='UPDATE' and old.status='pending' and new.status in ('approved','rejected') then
  select * into evidence_row from executive_visuals.video_transformation_submission_operator_review_evidence
   where receipt_id=new.receipt_id and review_id=new.id and purpose='decision'
    and actor_id=new.reviewed_by and sha256=new.review_evidence_sha256
    and 'neon-evidence://'||id::text=new.review_evidence_reference and consumed_at is null
   for update;
  if evidence_row.id is null then raise exception 'VIDEO_TRANSFORMATION_OPERATOR_EVIDENCE_DECISION_REQUIRED'; end if;
  update executive_visuals.video_transformation_submission_operator_review_evidence
   set consumed_at=clock_timestamp() where id=evidence_row.id;
 end if;
 return new;
end;
$function$;

create trigger ev_transform_operator_review_evidence_guard
 before insert or update on executive_visuals.video_transformation_submission_operator_reviews
 for each row execute function executive_visuals.consume_video_transform_operator_evidence_v1();

create or replace function executive_visuals.reject_video_transform_operator_evidence_mutation_v1()
returns trigger language plpgsql set search_path=pg_catalog,executive_visuals,pg_temp as $function$
begin
 if tg_op='DELETE' then raise exception 'VIDEO_TRANSFORMATION_OPERATOR_EVIDENCE_IMMUTABLE'; end if;
 if new.id is distinct from old.id or new.receipt_id is distinct from old.receipt_id
  or new.review_id is distinct from old.review_id or new.actor_id is distinct from old.actor_id
  or new.purpose is distinct from old.purpose or new.object_path is distinct from old.object_path
  or new.content_type is distinct from old.content_type or new.byte_size is distinct from old.byte_size
  or new.sha256 is distinct from old.sha256 or new.created_at is distinct from old.created_at
  or old.consumed_at is not null or new.consumed_at is null then
  raise exception 'VIDEO_TRANSFORMATION_OPERATOR_EVIDENCE_IMMUTABLE';
 end if;
 return new;
end;
$function$;
create trigger ev_transform_operator_review_evidence_immutable
 before update or delete on executive_visuals.video_transformation_submission_operator_review_evidence
 for each row execute function executive_visuals.reject_video_transform_operator_evidence_mutation_v1();

create or replace function executive_visuals.get_video_transform_operator_evidence_v1(p_evidence_id uuid)
returns table(evidence_id uuid,receipt_id uuid,review_id uuid,purpose text,object_path text,content_type text,byte_size bigint,sha256 text,consumed_at timestamptz)
language sql stable security definer set search_path=pg_catalog,executive_visuals,pg_temp as $function$
 select id,receipt_id,review_id,purpose,object_path,content_type,byte_size,sha256,consumed_at
 from executive_visuals.video_transformation_submission_operator_review_evidence
 where id=p_evidence_id
$function$;

create or replace function executive_visuals.get_video_transform_operator_evidence_readiness_v1()
returns table(evidence_table_ready boolean,register_rpc_ready boolean,evidence_guard_ready boolean)
language sql stable security definer set search_path=pg_catalog,executive_visuals,pg_temp as $function$
 select to_regclass('executive_visuals.video_transformation_submission_operator_review_evidence') is not null,
  to_regprocedure('executive_visuals.register_video_transform_operator_evidence_v1(uuid,uuid,uuid,uuid,text,text,text,bigint,text)') is not null,
  exists(select 1 from pg_trigger where tgrelid='executive_visuals.video_transformation_submission_operator_reviews'::regclass
   and tgname='ev_transform_operator_review_evidence_guard' and not tgisinternal);
$function$;

revoke all on table executive_visuals.video_transformation_submission_operator_review_evidence from public,executive_visuals_api_login,executive_visuals_worker_login;
revoke all on function executive_visuals.register_video_transform_operator_evidence_v1(uuid,uuid,uuid,uuid,text,text,text,bigint,text)
 from public,executive_visuals_worker_login;
grant execute on function executive_visuals.register_video_transform_operator_evidence_v1(uuid,uuid,uuid,uuid,text,text,text,bigint,text)
 to executive_visuals_api_login;
revoke all on function executive_visuals.get_video_transform_operator_evidence_v1(uuid)
 from public,executive_visuals_worker_login;
grant execute on function executive_visuals.get_video_transform_operator_evidence_v1(uuid)
 to executive_visuals_api_login;
revoke all on function executive_visuals.get_video_transform_operator_evidence_readiness_v1()
 from public,executive_visuals_api_login,executive_visuals_worker_login;

commit;
)
  or p_content_type is null or p_content_type not in ('image/jpeg','image/png','image/webp','application/pdf','text/plain','text/vtt','application/json')
  or p_byte_size is null or p_byte_size not between 1 and 8388608
  or p_sha256 is null or p_sha256 !~ '^[a-f0-9]{64}$'
  or (p_purpose='opening' and p_review_id is not null)
  or (p_purpose='decision' and p_review_id is null) then
  raise exception 'VIDEO_TRANSFORMATION_OPERATOR_EVIDENCE_ARGUMENTS_INVALID';
 end if;
 select * into r from executive_visuals.video_transformation_submission_receipts receipt_row
  where receipt_row.id=p_receipt_id;
 if r.id is null or r.state not in ('unknown','dispatching') or r.provider_task_id is not null then
  raise exception 'VIDEO_TRANSFORMATION_OPERATOR_EVIDENCE_RECEIPT_NOT_AMBIGUOUS';
 end if;
 if p_purpose='decision' then
  select * into review_row from executive_visuals.video_transformation_submission_operator_reviews review_case
   where review_case.id=p_review_id and review_case.receipt_id=p_receipt_id for update;
  if review_row.id is null or review_row.status<>'pending' or review_row.opened_by=p_actor_id then
   raise exception 'VIDEO_TRANSFORMATION_OPERATOR_EVIDENCE_REVIEW_NOT_ELIGIBLE';
  end if;
 end if;
 insert into executive_visuals.video_transformation_submission_operator_review_evidence(
  id,receipt_id,review_id,actor_id,purpose,object_path,content_type,byte_size,sha256
 ) values(p_evidence_id,p_receipt_id,p_review_id,p_actor_id,p_purpose,p_object_path,p_content_type,p_byte_size,p_sha256);
 return query select p_evidence_id,'neon-evidence://'||p_evidence_id::text,p_object_path,p_content_type,p_byte_size,p_sha256;
end;
$function$;

create or replace function executive_visuals.consume_video_transform_operator_evidence_v1()
returns trigger language plpgsql set search_path=pg_catalog,executive_visuals,pg_temp as $function$
declare evidence_row executive_visuals.video_transformation_submission_operator_review_evidence%rowtype;
begin
 if tg_op='INSERT' then
  select * into evidence_row from executive_visuals.video_transformation_submission_operator_review_evidence
   where receipt_id=new.receipt_id and review_id is null and purpose='opening'
    and actor_id=new.opened_by and sha256=new.evidence_sha256
    and 'neon-evidence://'||id::text=new.evidence_reference and consumed_at is null
   for update;
  if evidence_row.id is null then raise exception 'VIDEO_TRANSFORMATION_OPERATOR_EVIDENCE_OPENING_REQUIRED'; end if;
  update executive_visuals.video_transformation_submission_operator_review_evidence
   set consumed_at=clock_timestamp() where id=evidence_row.id;
  return new;
 end if;
 if tg_op='UPDATE' and old.status='pending' and new.status in ('approved','rejected') then
  select * into evidence_row from executive_visuals.video_transformation_submission_operator_review_evidence
   where receipt_id=new.receipt_id and review_id=new.id and purpose='decision'
    and actor_id=new.reviewed_by and sha256=new.review_evidence_sha256
    and 'neon-evidence://'||id::text=new.review_evidence_reference and consumed_at is null
   for update;
  if evidence_row.id is null then raise exception 'VIDEO_TRANSFORMATION_OPERATOR_EVIDENCE_DECISION_REQUIRED'; end if;
  update executive_visuals.video_transformation_submission_operator_review_evidence
   set consumed_at=clock_timestamp() where id=evidence_row.id;
 end if;
 return new;
end;
$function$;

create trigger ev_transform_operator_review_evidence_guard
 before insert or update on executive_visuals.video_transformation_submission_operator_reviews
 for each row execute function executive_visuals.consume_video_transform_operator_evidence_v1();

create or replace function executive_visuals.reject_video_transform_operator_evidence_mutation_v1()
returns trigger language plpgsql set search_path=pg_catalog,executive_visuals,pg_temp as $function$
begin
 if tg_op='DELETE' or new.id is distinct from old.id or new.receipt_id is distinct from old.receipt_id
  or new.review_id is distinct from old.review_id or new.actor_id is distinct from old.actor_id
  or new.purpose is distinct from old.purpose or new.object_path is distinct from old.object_path
  or new.content_type is distinct from old.content_type or new.byte_size is distinct from old.byte_size
  or new.sha256 is distinct from old.sha256 or new.created_at is distinct from old.created_at
  or old.consumed_at is not null or new.consumed_at is null then
  raise exception 'VIDEO_TRANSFORMATION_OPERATOR_EVIDENCE_IMMUTABLE';
 end if;
 return new;
end;
$function$;
create trigger ev_transform_operator_review_evidence_immutable
 before update or delete on executive_visuals.video_transformation_submission_operator_review_evidence
 for each row execute function executive_visuals.reject_video_transform_operator_evidence_mutation_v1();

create or replace function executive_visuals.get_video_transform_operator_evidence_readiness_v1()
returns table(evidence_table_ready boolean,register_rpc_ready boolean,evidence_guard_ready boolean)
language sql stable security definer set search_path=pg_catalog,executive_visuals,pg_temp as $function$
 select to_regclass('executive_visuals.video_transformation_submission_operator_review_evidence') is not null,
  to_regprocedure('executive_visuals.register_video_transform_operator_evidence_v1(uuid,uuid,uuid,uuid,text,text,text,bigint,text)') is not null,
  exists(select 1 from pg_trigger where tgrelid='executive_visuals.video_transformation_submission_operator_reviews'::regclass
   and tgname='ev_transform_operator_review_evidence_guard' and not tgisinternal);
$function$;

revoke all on table executive_visuals.video_transformation_submission_operator_review_evidence from public,executive_visuals_api_login,executive_visuals_worker_login;
revoke all on function executive_visuals.register_video_transform_operator_evidence_v1(uuid,uuid,uuid,uuid,text,text,text,bigint,text)
 from public,executive_visuals_worker_login;
grant execute on function executive_visuals.register_video_transform_operator_evidence_v1(uuid,uuid,uuid,uuid,text,text,text,bigint,text)
 to executive_visuals_api_login;
revoke all on function executive_visuals.get_video_transform_operator_evidence_readiness_v1()
 from public,executive_visuals_api_login,executive_visuals_worker_login;

commit;
