-- Least-privilege API bridge for multi-shot video approvals and financial reservations.
-- SECURITY DEFINER is restricted to the trusted server API login; every RPC validates owner scope.
begin;

create or replace function executive_visuals.register_video_generation_approval_v1(
 p_id uuid,p_owner_id uuid,p_project_id uuid,p_idempotency_key text,p_request_hash text,
 p_snapshot jsonb,p_currency text,p_quoted_amount_micros bigint,p_budget_ceiling_micros bigint,
 p_shot_hashes text[]
) returns table(
 id uuid,owner_id uuid,project_id uuid,request_hash text,snapshot_json jsonb,currency text,
 quoted_amount_micros bigint,budget_ceiling_micros bigint,status text
)
language plpgsql security definer set search_path=''
as $function$
declare
 v_approval executive_visuals.video_generation_approvals%rowtype;
 v_shot executive_visuals.video_generation_approval_shots%rowtype;
 v_item jsonb; v_index integer; v_hash text; v_total bigint; v_approved_total bigint;
begin
 if p_id is null or p_owner_id is null or p_project_id is null
    or p_idempotency_key is null or pg_catalog.char_length(p_idempotency_key) not between 8 and 200
    or p_request_hash is null or p_request_hash !~ '^[a-f0-9]{64}$'
    or p_snapshot is null or pg_catalog.jsonb_typeof(p_snapshot)<>'object'
    or pg_catalog.octet_length(p_snapshot::text)>1048576
    or pg_catalog.jsonb_typeof(p_snapshot->'shots')<>'array'
    or pg_catalog.jsonb_array_length(p_snapshot->'shots') not between 1 and 12
    or p_currency is null or p_currency !~ '^[A-Z]{3}$'
    or p_quoted_amount_micros is null or p_quoted_amount_micros<1
    or p_budget_ceiling_micros is null or p_budget_ceiling_micros<p_quoted_amount_micros
    or p_shot_hashes is null or pg_catalog.cardinality(p_shot_hashes)<>pg_catalog.jsonb_array_length(p_snapshot->'shots') then
   raise exception 'VIDEO_APPROVAL_ARGUMENTS_INVALID' using errcode='22023';
 end if;
 select pg_catalog.sum((x.value->>'estimatedCostMicros')::bigint) into v_total
 from pg_catalog.jsonb_array_elements(p_snapshot->'shots') x(value);
 if v_total is distinct from p_quoted_amount_micros then
   raise exception 'VIDEO_APPROVAL_SHOT_TOTAL_MISMATCH' using errcode='22023';
 end if;
 select pg_catalog.sum(coalesce((x.value->>'approvedMaxAmountMicros')::bigint,(x.value->>'estimatedCostMicros')::bigint)) into v_approved_total
 from pg_catalog.jsonb_array_elements(p_snapshot->'shots') x(value);
 if v_approved_total>p_budget_ceiling_micros then
   raise exception 'VIDEO_APPROVAL_SHOT_CEILINGS_EXCEED_BUDGET' using errcode='22023';
 end if;
 for v_index in 0..pg_catalog.jsonb_array_length(p_snapshot->'shots')-1 loop
   v_item:=p_snapshot->'shots'->v_index;
   v_hash:=p_shot_hashes[v_index+1];
   if pg_catalog.jsonb_typeof(v_item)<>'object'
      or coalesce(v_item->>'provider','')=''
      or coalesce(v_item->>'model','')=''
      or coalesce(v_item->>'estimatedCostMicros','') !~ '^[1-9][0-9]*$'
      or v_hash is null or v_hash !~ '^[a-f0-9]{64}$'
      or ((v_item->>'approvedMaxAmountMicros') is not null and
          ((v_item->>'approvedMaxAmountMicros') !~ '^[1-9][0-9]*$' or
           (v_item->>'approvedMaxAmountMicros')::bigint < (v_item->>'estimatedCostMicros')::bigint)) then
     raise exception 'VIDEO_APPROVAL_SHOT_INVALID' using errcode='22023';
   end if;
   if coalesce((v_item->>'approvedMaxAmountMicros')::bigint,(v_item->>'estimatedCostMicros')::bigint) > p_budget_ceiling_micros then
     raise exception 'VIDEO_APPROVAL_SHOT_EXCEEDS_BUDGET' using errcode='22023';
   end if;
 end loop;

 insert into executive_visuals.video_generation_approvals(
   id,owner_id,project_id,idempotency_key,request_hash,snapshot_json,currency,
   quoted_amount_micros,budget_ceiling_micros
 ) values(p_id,p_owner_id,p_project_id,p_idempotency_key,p_request_hash,p_snapshot,p_currency,
          p_quoted_amount_micros,p_budget_ceiling_micros)
 on conflict do nothing;

 select * into v_approval
 from executive_visuals.video_generation_approvals a
 where a.id=p_id and a.owner_id=p_owner_id and a.project_id=p_project_id
 for update;
 if not found or v_approval.idempotency_key is distinct from p_idempotency_key
    or v_approval.request_hash is distinct from p_request_hash
    or v_approval.snapshot_json is distinct from p_snapshot
    or v_approval.currency is distinct from p_currency
    or v_approval.quoted_amount_micros is distinct from p_quoted_amount_micros
    or v_approval.budget_ceiling_micros is distinct from p_budget_ceiling_micros then
   raise exception 'VIDEO_APPROVAL_IDEMPOTENCY_CONFLICT' using errcode='23505';
 end if;

 for v_index in 0..pg_catalog.jsonb_array_length(p_snapshot->'shots')-1 loop
   v_item:=p_snapshot->'shots'->v_index;
   v_hash:=p_shot_hashes[v_index+1];
   insert into executive_visuals.video_generation_approval_shots(
     approval_id,shot_index,owner_id,project_id,provider,model,request_hash,estimated_cost_micros
   ) values(p_id,v_index,p_owner_id,p_project_id,v_item->>'provider',v_item->>'model',v_hash,
            (v_item->>'estimatedCostMicros')::bigint)
   on conflict(approval_id,shot_index) do nothing;
   select * into v_shot from executive_visuals.video_generation_approval_shots s
   where s.approval_id=p_id and s.shot_index=v_index and s.owner_id=p_owner_id
   for update;
   if not found or v_shot.project_id is distinct from p_project_id
      or v_shot.provider is distinct from v_item->>'provider'
      or v_shot.model is distinct from v_item->>'model'
      or v_shot.request_hash is distinct from v_hash
      or v_shot.estimated_cost_micros is distinct from (v_item->>'estimatedCostMicros')::bigint then
     raise exception 'VIDEO_APPROVAL_SHOT_IDEMPOTENCY_CONFLICT' using errcode='23505';
   end if;
 end loop;
 return query select v_approval.id,v_approval.owner_id,v_approval.project_id,v_approval.request_hash,
   v_approval.snapshot_json,v_approval.currency,v_approval.quoted_amount_micros,
   v_approval.budget_ceiling_micros,v_approval.status;
end
$function$;

create or replace function executive_visuals.get_video_generation_approval_v1(
 p_id uuid,p_owner_id uuid,p_project_id uuid
) returns table(
 id uuid,owner_id uuid,project_id uuid,request_hash text,snapshot_json jsonb,currency text,
 quoted_amount_micros bigint,budget_ceiling_micros bigint,status text
)
language sql security definer set search_path=''
as $function$
 select a.id,a.owner_id,a.project_id,a.request_hash,a.snapshot_json,a.currency,
        a.quoted_amount_micros,a.budget_ceiling_micros,a.status
 from executive_visuals.video_generation_approvals a
 where a.id=p_id and a.owner_id=p_owner_id and a.project_id=p_project_id
 limit 1
$function$;

create or replace function executive_visuals.get_video_generation_approval_for_enqueue_v1(
 p_id uuid,p_owner_id uuid
) returns table(approval jsonb,shots jsonb)
language sql security definer set search_path=''
as $function$
 select pg_catalog.to_jsonb(a),
        coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
          'approval_id',s.approval_id,'shot_index',s.shot_index,'owner_id',s.owner_id,
          'project_id',s.project_id,'provider',s.provider,'model',s.model,
          'request_hash',s.request_hash,'estimated_cost_micros',s.estimated_cost_micros,
          'reserved_credits',s.reserved_credits,'budget_approval_id',s.budget_approval_id,
          'job_id',s.job_id
        ) order by s.shot_index) filter (where s.approval_id is not null),'[]'::jsonb)
 from executive_visuals.video_generation_approvals a
 left join executive_visuals.video_generation_approval_shots s
   on s.approval_id=a.id and s.owner_id=a.owner_id
 where a.id=p_id and a.owner_id=p_owner_id
 group by a.id
$function$;

create or replace function executive_visuals.enqueue_approved_video_generation_v1(
 p_id uuid,p_owner_id uuid,p_shot_reservations jsonb,p_budget_ttl_seconds integer default 900
) returns jsonb
language plpgsql security definer set search_path=''
as $function$
declare
 v_approval executive_visuals.video_generation_approvals%rowtype;
 v_shot executive_visuals.video_generation_approval_shots%rowtype;
 v_item jsonb; v_reservation jsonb; v_index integer; v_count integer;
 v_approved_max bigint; v_reserved_credits bigint; v_budget_id uuid;
 v_input jsonb; v_enqueue record; v_receipts jsonb:='[]'::jsonb;
begin
 if p_id is null or p_owner_id is null or p_shot_reservations is null
    or pg_catalog.jsonb_typeof(p_shot_reservations)<>'array'
    or p_budget_ttl_seconds is null or p_budget_ttl_seconds not between 30 and 900 then
   raise exception 'VIDEO_APPROVAL_ENQUEUE_ARGUMENTS_INVALID' using errcode='22023';
 end if;
 select * into v_approval from executive_visuals.video_generation_approvals a
 where a.id=p_id and a.owner_id=p_owner_id for update;
 if not found then raise exception 'VIDEO_APPROVAL_NOT_FOUND' using errcode='P0002'; end if;
 select pg_catalog.count(*) into v_count from executive_visuals.video_generation_approval_shots s
 where s.approval_id=p_id and s.owner_id=p_owner_id;
 if v_count<>pg_catalog.jsonb_array_length(v_approval.snapshot_json->'shots')
    or v_count<>pg_catalog.jsonb_array_length(p_shot_reservations) then
   raise exception 'VIDEO_APPROVAL_SNAPSHOT_INVALID' using errcode='22023';
 end if;

 for v_shot in
   select s.* from executive_visuals.video_generation_approval_shots s
   where s.approval_id=p_id and s.owner_id=p_owner_id
   order by s.shot_index for update
 loop
   v_index:=v_shot.shot_index;
   v_item:=v_approval.snapshot_json->'shots'->v_index;
   v_reservation:=p_shot_reservations->v_index;
   if pg_catalog.jsonb_typeof(v_item)<>'object'
      or pg_catalog.jsonb_typeof(v_reservation)<>'object'
      or coalesce(v_reservation->>'shotIndex','') !~ '^(0|[1-9][0-9]*)
      or v_reservation->>'requestHash' is distinct from v_shot.request_hash
      or v_item->>'provider' is distinct from v_shot.provider
      or v_item->>'model' is distinct from v_shot.model
      or (v_item->>'estimatedCostMicros')::bigint is distinct from v_shot.estimated_cost_micros
      or coalesce(v_reservation->>'reservedCredits','') !~ '^[1-9][0-9]*$' then
     raise exception 'VIDEO_APPROVAL_SNAPSHOT_MISMATCH' using errcode='22023';
   end if;
   v_approved_max:=coalesce(nullif(v_item->>'approvedMaxAmountMicros','')::bigint,v_shot.estimated_cost_micros);
   if v_approved_max<v_shot.estimated_cost_micros or v_approved_max>v_approval.budget_ceiling_micros then
     raise exception 'VIDEO_APPROVAL_BUDGET_CEILING_INVALID' using errcode='22023';
   end if;
   v_reserved_credits:=(v_reservation->>'reservedCredits')::bigint;
   if v_reserved_credits>100000000 then raise exception 'VIDEO_CUSTOMER_CREDIT_QUOTE_INVALID' using errcode='22023'; end if;

   if v_shot.reserved_credits is null then
     v_budget_id:=pg_catalog.gen_random_uuid();
     insert into executive_visuals.video_generation_budget_approvals(
       id,owner_id,project_id,provider,model,request_hash,currency,approved_max_amount,approval_note,expires_at
     ) values(v_budget_id,p_owner_id,v_approval.project_id,v_shot.provider,v_shot.model,v_shot.request_hash,
       v_approval.currency,v_approved_max::numeric/1000000,
       'Approved production '||p_id::text||' shot '||v_index,
       pg_catalog.clock_timestamp()+pg_catalog.make_interval(secs=>p_budget_ttl_seconds));
     update executive_visuals.video_generation_approval_shots s
       set reserved_credits=v_reserved_credits,budget_approval_id=v_budget_id,updated_at=pg_catalog.clock_timestamp()
       where s.approval_id=p_id and s.shot_index=v_index and s.owner_id=p_owner_id;
   else
     if v_shot.reserved_credits<>v_reserved_credits or v_shot.budget_approval_id is null then
       raise exception 'VIDEO_APPROVAL_RESERVATION_CONFLICT' using errcode='23505';
     end if;
     v_budget_id:=v_shot.budget_approval_id;
   end if;

   v_input:=v_item||pg_catalog.jsonb_build_object(
     'provider',v_shot.provider,'model',v_shot.model,'requestHash',v_shot.request_hash,
     'approvalId',p_id,'approvalRequestHash',v_approval.request_hash,'shotIndex',v_index,
     'estimated_cost',pg_catalog.jsonb_build_object(
       'amount',v_shot.estimated_cost_micros::numeric/1000000,'currency',v_approval.currency));
   select * into v_enqueue from executive_visuals.enqueue_video_generation_job_v1(
     p_owner_id,v_approval.project_id,'video-shot:'||p_id::text||':'||v_index,
     v_input,v_budget_id,v_approved_max::numeric/1000000,v_reserved_credits,2);
   if v_enqueue.job_id is null or v_enqueue.budget_reservation_id is null or v_enqueue.credit_reservation_id is null then
     raise exception 'VIDEO_ENQUEUE_FINANCIAL_RESERVATION_FAILED';
   end if;
   update executive_visuals.video_generation_approval_shots s
     set job_id=v_enqueue.job_id,updated_at=pg_catalog.clock_timestamp()
     where s.approval_id=p_id and s.shot_index=v_index and s.owner_id=p_owner_id
       and (s.job_id is null or s.job_id=v_enqueue.job_id);
   if not found then raise exception 'VIDEO_APPROVAL_JOB_LINK_CONFLICT' using errcode='23505'; end if;
   v_receipts:=v_receipts||pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
     'jobId',v_enqueue.job_id,'shotIndex',v_index,'status',v_enqueue.job_status,
     'idempotentReplay',v_enqueue.idempotent_replay));
 end loop;
 update executive_visuals.video_generation_approvals a
   set status='processing',updated_at=pg_catalog.clock_timestamp()
   where a.id=p_id and a.owner_id=p_owner_id;
 return v_receipts;
end
$function$;

revoke all on function executive_visuals.register_video_generation_approval_v1(uuid,uuid,uuid,text,text,jsonb,text,bigint,bigint,text[]) from public;
revoke all on function executive_visuals.get_video_generation_approval_v1(uuid,uuid,uuid) from public;
revoke all on function executive_visuals.get_video_generation_approval_for_enqueue_v1(uuid,uuid) from public;
revoke all on function executive_visuals.enqueue_approved_video_generation_v1(uuid,uuid,jsonb,integer) from public;
grant usage on schema executive_visuals to executive_visuals_api_login;
grant execute on function executive_visuals.register_video_generation_approval_v1(uuid,uuid,uuid,text,text,jsonb,text,bigint,bigint,text[]) to executive_visuals_api_login;
grant execute on function executive_visuals.get_video_generation_approval_v1(uuid,uuid,uuid) to executive_visuals_api_login;
grant execute on function executive_visuals.get_video_generation_approval_for_enqueue_v1(uuid,uuid) to executive_visuals_api_login;
grant execute on function executive_visuals.enqueue_approved_video_generation_v1(uuid,uuid,jsonb,integer) to executive_visuals_api_login;

commit;

    or p_quoted_amount_micros is null or p_quoted_amount_micros<1
    or p_budget_ceiling_micros is null or p_budget_ceiling_micros<p_quoted_amount_micros
    or p_shot_hashes is null or pg_catalog.cardinality(p_shot_hashes)<>pg_catalog.jsonb_array_length(p_snapshot->'shots') then
   raise exception 'VIDEO_APPROVAL_ARGUMENTS_INVALID' using errcode='22023';
 end if;
 select pg_catalog.sum((x.value->>'estimatedCostMicros')::bigint) into v_total
 from pg_catalog.jsonb_array_elements(p_snapshot->'shots') x(value);
 if v_total is distinct from p_quoted_amount_micros then
   raise exception 'VIDEO_APPROVAL_SHOT_TOTAL_MISMATCH' using errcode='22023';
 end if;
 for v_index in 0..pg_catalog.jsonb_array_length(p_snapshot->'shots')-1 loop
   v_item:=p_snapshot->'shots'->v_index;
   v_hash:=p_shot_hashes[v_index+1];
   if pg_catalog.jsonb_typeof(v_item)<>'object'
      or coalesce(v_item->>'provider','')=''
      or coalesce(v_item->>'model','')=''
      or coalesce(v_item->>'estimatedCostMicros','') !~ '^[1-9][0-9]*$'
      or v_hash !~ '^[a-f0-9]{64}$'
      or ((v_item->>'approvedMaxAmountMicros') is not null and
          ((v_item->>'approvedMaxAmountMicros') !~ '^[1-9][0-9]*$' or
           (v_item->>'approvedMaxAmountMicros')::bigint < (v_item->>'estimatedCostMicros')::bigint)) then
     raise exception 'VIDEO_APPROVAL_SHOT_INVALID' using errcode='22023';
   end if;
   if ((v_item->>'approvedMaxAmountMicros')::bigint) > p_budget_ceiling_micros then
     raise exception 'VIDEO_APPROVAL_SHOT_EXCEEDS_BUDGET' using errcode='22023';
   end if;
 end loop;

 insert into executive_visuals.video_generation_approvals(
   id,owner_id,project_id,idempotency_key,request_hash,snapshot_json,currency,
   quoted_amount_micros,budget_ceiling_micros
 ) values(p_id,p_owner_id,p_project_id,p_idempotency_key,p_request_hash,p_snapshot,p_currency,
          p_quoted_amount_micros,p_budget_ceiling_micros)
 on conflict do nothing;

 select * into v_approval
 from executive_visuals.video_generation_approvals a
 where a.id=p_id and a.owner_id=p_owner_id and a.project_id=p_project_id
 for update;
 if not found or v_approval.idempotency_key is distinct from p_idempotency_key
    or v_approval.request_hash is distinct from p_request_hash
    or v_approval.snapshot_json is distinct from p_snapshot
    or v_approval.currency is distinct from p_currency
    or v_approval.quoted_amount_micros is distinct from p_quoted_amount_micros
    or v_approval.budget_ceiling_micros is distinct from p_budget_ceiling_micros then
   raise exception 'VIDEO_APPROVAL_IDEMPOTENCY_CONFLICT' using errcode='23505';
 end if;

 for v_index in 0..pg_catalog.jsonb_array_length(p_snapshot->'shots')-1 loop
   v_item:=p_snapshot->'shots'->v_index;
   v_hash:=p_shot_hashes[v_index+1];
   insert into executive_visuals.video_generation_approval_shots(
     approval_id,shot_index,owner_id,project_id,provider,model,request_hash,estimated_cost_micros
   ) values(p_id,v_index,p_owner_id,p_project_id,v_item->>'provider',v_item->>'model',v_hash,
            (v_item->>'estimatedCostMicros')::bigint)
   on conflict(approval_id,shot_index) do nothing;
   select * into v_shot from executive_visuals.video_generation_approval_shots s
   where s.approval_id=p_id and s.shot_index=v_index and s.owner_id=p_owner_id
   for update;
   if not found or v_shot.project_id is distinct from p_project_id
      or v_shot.provider is distinct from v_item->>'provider'
      or v_shot.model is distinct from v_item->>'model'
      or v_shot.request_hash is distinct from v_hash
      or v_shot.estimated_cost_micros is distinct from (v_item->>'estimatedCostMicros')::bigint then
     raise exception 'VIDEO_APPROVAL_SHOT_IDEMPOTENCY_CONFLICT' using errcode='23505';
   end if;
 end loop;
 return query select v_approval.id,v_approval.owner_id,v_approval.project_id,v_approval.request_hash,
   v_approval.snapshot_json,v_approval.currency,v_approval.quoted_amount_micros,
   v_approval.budget_ceiling_micros,v_approval.status;
end
$function$;

create or replace function executive_visuals.get_video_generation_approval_v1(
 p_id uuid,p_owner_id uuid,p_project_id uuid
) returns table(
 id uuid,owner_id uuid,project_id uuid,request_hash text,snapshot_json jsonb,currency text,
 quoted_amount_micros bigint,budget_ceiling_micros bigint,status text
)
language sql security definer set search_path=''
as $function$
 select a.id,a.owner_id,a.project_id,a.request_hash,a.snapshot_json,a.currency,
        a.quoted_amount_micros,a.budget_ceiling_micros,a.status
 from executive_visuals.video_generation_approvals a
 where a.id=p_id and a.owner_id=p_owner_id and a.project_id=p_project_id
 limit 1
$function$;

create or replace function executive_visuals.get_video_generation_approval_for_enqueue_v1(
 p_id uuid,p_owner_id uuid
) returns table(approval jsonb,shots jsonb)
language sql security definer set search_path=''
as $function$
 select pg_catalog.to_jsonb(a),
        coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
          'approval_id',s.approval_id,'shot_index',s.shot_index,'owner_id',s.owner_id,
          'project_id',s.project_id,'provider',s.provider,'model',s.model,
          'request_hash',s.request_hash,'estimated_cost_micros',s.estimated_cost_micros,
          'reserved_credits',s.reserved_credits,'budget_approval_id',s.budget_approval_id,
          'job_id',s.job_id
        ) order by s.shot_index),'[]'::jsonb)
 from executive_visuals.video_generation_approvals a
 left join executive_visuals.video_generation_approval_shots s
   on s.approval_id=a.id and s.owner_id=a.owner_id
 where a.id=p_id and a.owner_id=p_owner_id
 group by a.id
$function$;

create or replace function executive_visuals.enqueue_approved_video_generation_v1(
 p_id uuid,p_owner_id uuid,p_shot_reservations jsonb,p_budget_ttl_seconds integer default 900
) returns jsonb
language plpgsql security definer set search_path=''
as $function$
declare
 v_approval executive_visuals.video_generation_approvals%rowtype;
 v_shot executive_visuals.video_generation_approval_shots%rowtype;
 v_item jsonb; v_reservation jsonb; v_index integer; v_count integer;
 v_approved_max bigint; v_reserved_credits bigint; v_budget_id uuid;
 v_input jsonb; v_enqueue record; v_receipts jsonb:='[]'::jsonb;
begin
 if p_id is null or p_owner_id is null or p_shot_reservations is null
    or pg_catalog.jsonb_typeof(p_shot_reservations)<>'array'
    or p_budget_ttl_seconds is null or p_budget_ttl_seconds not between 60 and 3600 then
   raise exception 'VIDEO_APPROVAL_ENQUEUE_ARGUMENTS_INVALID' using errcode='22023';
 end if;
 select * into v_approval from executive_visuals.video_generation_approvals a
 where a.id=p_id and a.owner_id=p_owner_id for update;
 if not found then raise exception 'VIDEO_APPROVAL_NOT_FOUND' using errcode='P0002'; end if;
 select pg_catalog.count(*) into v_count from executive_visuals.video_generation_approval_shots s
 where s.approval_id=p_id and s.owner_id=p_owner_id;
 if v_count<>pg_catalog.jsonb_array_length(v_approval.snapshot_json->'shots')
    or v_count<>pg_catalog.jsonb_array_length(p_shot_reservations) then
   raise exception 'VIDEO_APPROVAL_SNAPSHOT_INVALID' using errcode='22023';
 end if;

 for v_shot in
   select s.* from executive_visuals.video_generation_approval_shots s
   where s.approval_id=p_id and s.owner_id=p_owner_id
   order by s.shot_index for update
 loop
   v_index:=v_shot.shot_index;
   v_item:=v_approval.snapshot_json->'shots'->v_index;
   v_reservation:=p_shot_reservations->v_index;
   if pg_catalog.jsonb_typeof(v_item)<>'object'
      or pg_catalog.jsonb_typeof(v_reservation)<>'object'
      or (v_reservation->>'shotIndex')::integer<>v_index
      or v_reservation->>'requestHash' is distinct from v_shot.request_hash
      or v_item->>'provider' is distinct from v_shot.provider
      or v_item->>'model' is distinct from v_shot.model
      or (v_item->>'estimatedCostMicros')::bigint is distinct from v_shot.estimated_cost_micros
      or coalesce(v_reservation->>'reservedCredits','') !~ '^[1-9][0-9]*$' then
     raise exception 'VIDEO_APPROVAL_SNAPSHOT_MISMATCH' using errcode='22023';
   end if;
   v_approved_max:=coalesce(nullif(v_item->>'approvedMaxAmountMicros','')::bigint,v_shot.estimated_cost_micros);
   if v_approved_max<v_shot.estimated_cost_micros or v_approved_max>v_approval.budget_ceiling_micros then
     raise exception 'VIDEO_APPROVAL_BUDGET_CEILING_INVALID' using errcode='22023';
   end if;
   v_reserved_credits:=(v_reservation->>'reservedCredits')::bigint;
   if v_reserved_credits>100000000 then raise exception 'VIDEO_CUSTOMER_CREDIT_QUOTE_INVALID' using errcode='22023'; end if;

   if v_shot.reserved_credits is null then
     v_budget_id:=pg_catalog.gen_random_uuid();
     insert into executive_visuals.video_generation_budget_approvals(
       id,owner_id,project_id,provider,model,request_hash,currency,approved_max_amount,approval_note,expires_at
     ) values(v_budget_id,p_owner_id,v_approval.project_id,v_shot.provider,v_shot.model,v_shot.request_hash,
       v_approval.currency,v_approved_max::numeric/1000000,
       'Approved production '||p_id::text||' shot '||v_index,
       pg_catalog.clock_timestamp()+pg_catalog.make_interval(secs=>p_budget_ttl_seconds));
     update executive_visuals.video_generation_approval_shots s
       set reserved_credits=v_reserved_credits,budget_approval_id=v_budget_id,updated_at=pg_catalog.clock_timestamp()
       where s.approval_id=p_id and s.shot_index=v_index and s.owner_id=p_owner_id;
   else
     if v_shot.reserved_credits<>v_reserved_credits or v_shot.budget_approval_id is null then
       raise exception 'VIDEO_APPROVAL_RESERVATION_CONFLICT' using errcode='23505';
     end if;
     v_budget_id:=v_shot.budget_approval_id;
   end if;

   v_input:=v_item||pg_catalog.jsonb_build_object(
     'provider',v_shot.provider,'model',v_shot.model,'requestHash',v_shot.request_hash,
     'approvalId',p_id,'approvalRequestHash',v_approval.request_hash,'shotIndex',v_index,
     'estimated_cost',pg_catalog.jsonb_build_object(
       'amount',v_shot.estimated_cost_micros::numeric/1000000,'currency',v_approval.currency));
   select * into v_enqueue from executive_visuals.enqueue_video_generation_job_v1(
     p_owner_id,v_approval.project_id,'video-shot:'||p_id::text||':'||v_index,
     v_input,v_budget_id,v_approved_max::numeric/1000000,v_reserved_credits,2);
   if v_enqueue.job_id is null or v_enqueue.budget_reservation_id is null or v_enqueue.credit_reservation_id is null then
     raise exception 'VIDEO_ENQUEUE_FINANCIAL_RESERVATION_FAILED';
   end if;
   update executive_visuals.video_generation_approval_shots s
     set job_id=v_enqueue.job_id,updated_at=pg_catalog.clock_timestamp()
     where s.approval_id=p_id and s.shot_index=v_index and s.owner_id=p_owner_id
       and (s.job_id is null or s.job_id=v_enqueue.job_id);
   if not found then raise exception 'VIDEO_APPROVAL_JOB_LINK_CONFLICT' using errcode='23505'; end if;
   v_receipts:=v_receipts||pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
     'jobId',v_enqueue.job_id,'shotIndex',v_index,'status',v_enqueue.job_status,
     'idempotentReplay',v_enqueue.idempotent_replay));
 end loop;
 update executive_visuals.video_generation_approvals a
   set status='processing',updated_at=pg_catalog.clock_timestamp()
   where a.id=p_id and a.owner_id=p_owner_id;
 return v_receipts;
end
$function$;

revoke all on function executive_visuals.register_video_generation_approval_v1(uuid,uuid,uuid,text,text,jsonb,text,bigint,bigint,text[]) from public;
revoke all on function executive_visuals.get_video_generation_approval_v1(uuid,uuid,uuid) from public;
revoke all on function executive_visuals.get_video_generation_approval_for_enqueue_v1(uuid,uuid) from public;
revoke all on function executive_visuals.enqueue_approved_video_generation_v1(uuid,uuid,jsonb,integer) from public;
grant usage on schema executive_visuals to executive_visuals_api_login;
grant execute on function executive_visuals.register_video_generation_approval_v1(uuid,uuid,uuid,text,text,jsonb,text,bigint,bigint,text[]) to executive_visuals_api_login;
grant execute on function executive_visuals.get_video_generation_approval_v1(uuid,uuid,uuid) to executive_visuals_api_login;
grant execute on function executive_visuals.get_video_generation_approval_for_enqueue_v1(uuid,uuid) to executive_visuals_api_login;
grant execute on function executive_visuals.enqueue_approved_video_generation_v1(uuid,uuid,jsonb,integer) to executive_visuals_api_login;

commit;

      or ((v_item->>'approvedMaxAmountMicros') is not null and
          ((v_item->>'approvedMaxAmountMicros') !~ '^[1-9][0-9]*$' or
           (v_item->>'approvedMaxAmountMicros')::bigint < (v_item->>'estimatedCostMicros')::bigint)) then
     raise exception 'VIDEO_APPROVAL_SHOT_INVALID' using errcode='22023';
   end if;
   if ((v_item->>'approvedMaxAmountMicros')::bigint) > p_budget_ceiling_micros then
     raise exception 'VIDEO_APPROVAL_SHOT_EXCEEDS_BUDGET' using errcode='22023';
   end if;
 end loop;

 insert into executive_visuals.video_generation_approvals(
   id,owner_id,project_id,idempotency_key,request_hash,snapshot_json,currency,
   quoted_amount_micros,budget_ceiling_micros
 ) values(p_id,p_owner_id,p_project_id,p_idempotency_key,p_request_hash,p_snapshot,p_currency,
          p_quoted_amount_micros,p_budget_ceiling_micros)
 on conflict do nothing;

 select * into v_approval
 from executive_visuals.video_generation_approvals a
 where a.id=p_id and a.owner_id=p_owner_id and a.project_id=p_project_id
 for update;
 if not found or v_approval.idempotency_key is distinct from p_idempotency_key
    or v_approval.request_hash is distinct from p_request_hash
    or v_approval.snapshot_json is distinct from p_snapshot
    or v_approval.currency is distinct from p_currency
    or v_approval.quoted_amount_micros is distinct from p_quoted_amount_micros
    or v_approval.budget_ceiling_micros is distinct from p_budget_ceiling_micros then
   raise exception 'VIDEO_APPROVAL_IDEMPOTENCY_CONFLICT' using errcode='23505';
 end if;

 for v_index in 0..pg_catalog.jsonb_array_length(p_snapshot->'shots')-1 loop
   v_item:=p_snapshot->'shots'->v_index;
   v_hash:=p_shot_hashes[v_index+1];
   insert into executive_visuals.video_generation_approval_shots(
     approval_id,shot_index,owner_id,project_id,provider,model,request_hash,estimated_cost_micros
   ) values(p_id,v_index,p_owner_id,p_project_id,v_item->>'provider',v_item->>'model',v_hash,
            (v_item->>'estimatedCostMicros')::bigint)
   on conflict(approval_id,shot_index) do nothing;
   select * into v_shot from executive_visuals.video_generation_approval_shots s
   where s.approval_id=p_id and s.shot_index=v_index and s.owner_id=p_owner_id
   for update;
   if not found or v_shot.project_id is distinct from p_project_id
      or v_shot.provider is distinct from v_item->>'provider'
      or v_shot.model is distinct from v_item->>'model'
      or v_shot.request_hash is distinct from v_hash
      or v_shot.estimated_cost_micros is distinct from (v_item->>'estimatedCostMicros')::bigint then
     raise exception 'VIDEO_APPROVAL_SHOT_IDEMPOTENCY_CONFLICT' using errcode='23505';
   end if;
 end loop;
 return query select v_approval.id,v_approval.owner_id,v_approval.project_id,v_approval.request_hash,
   v_approval.snapshot_json,v_approval.currency,v_approval.quoted_amount_micros,
   v_approval.budget_ceiling_micros,v_approval.status;
end
$function$;

create or replace function executive_visuals.get_video_generation_approval_v1(
 p_id uuid,p_owner_id uuid,p_project_id uuid
) returns table(
 id uuid,owner_id uuid,project_id uuid,request_hash text,snapshot_json jsonb,currency text,
 quoted_amount_micros bigint,budget_ceiling_micros bigint,status text
)
language sql security definer set search_path=''
as $function$
 select a.id,a.owner_id,a.project_id,a.request_hash,a.snapshot_json,a.currency,
        a.quoted_amount_micros,a.budget_ceiling_micros,a.status
 from executive_visuals.video_generation_approvals a
 where a.id=p_id and a.owner_id=p_owner_id and a.project_id=p_project_id
 limit 1
$function$;

create or replace function executive_visuals.get_video_generation_approval_for_enqueue_v1(
 p_id uuid,p_owner_id uuid
) returns table(approval jsonb,shots jsonb)
language sql security definer set search_path=''
as $function$
 select pg_catalog.to_jsonb(a),
        coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
          'approval_id',s.approval_id,'shot_index',s.shot_index,'owner_id',s.owner_id,
          'project_id',s.project_id,'provider',s.provider,'model',s.model,
          'request_hash',s.request_hash,'estimated_cost_micros',s.estimated_cost_micros,
          'reserved_credits',s.reserved_credits,'budget_approval_id',s.budget_approval_id,
          'job_id',s.job_id
        ) order by s.shot_index),'[]'::jsonb)
 from executive_visuals.video_generation_approvals a
 left join executive_visuals.video_generation_approval_shots s
   on s.approval_id=a.id and s.owner_id=a.owner_id
 where a.id=p_id and a.owner_id=p_owner_id
 group by a.id
$function$;

create or replace function executive_visuals.enqueue_approved_video_generation_v1(
 p_id uuid,p_owner_id uuid,p_shot_reservations jsonb,p_budget_ttl_seconds integer default 900
) returns jsonb
language plpgsql security definer set search_path=''
as $function$
declare
 v_approval executive_visuals.video_generation_approvals%rowtype;
 v_shot executive_visuals.video_generation_approval_shots%rowtype;
 v_item jsonb; v_reservation jsonb; v_index integer; v_count integer;
 v_approved_max bigint; v_reserved_credits bigint; v_budget_id uuid;
 v_input jsonb; v_enqueue record; v_receipts jsonb:='[]'::jsonb;
begin
 if p_id is null or p_owner_id is null or p_shot_reservations is null
    or pg_catalog.jsonb_typeof(p_shot_reservations)<>'array'
    or p_budget_ttl_seconds is null or p_budget_ttl_seconds not between 60 and 3600 then
   raise exception 'VIDEO_APPROVAL_ENQUEUE_ARGUMENTS_INVALID' using errcode='22023';
 end if;
 select * into v_approval from executive_visuals.video_generation_approvals a
 where a.id=p_id and a.owner_id=p_owner_id for update;
 if not found then raise exception 'VIDEO_APPROVAL_NOT_FOUND' using errcode='P0002'; end if;
 select pg_catalog.count(*) into v_count from executive_visuals.video_generation_approval_shots s
 where s.approval_id=p_id and s.owner_id=p_owner_id;
 if v_count<>pg_catalog.jsonb_array_length(v_approval.snapshot_json->'shots')
    or v_count<>pg_catalog.jsonb_array_length(p_shot_reservations) then
   raise exception 'VIDEO_APPROVAL_SNAPSHOT_INVALID' using errcode='22023';
 end if;

 for v_shot in
   select s.* from executive_visuals.video_generation_approval_shots s
   where s.approval_id=p_id and s.owner_id=p_owner_id
   order by s.shot_index for update
 loop
   v_index:=v_shot.shot_index;
   v_item:=v_approval.snapshot_json->'shots'->v_index;
   v_reservation:=p_shot_reservations->v_index;
   if pg_catalog.jsonb_typeof(v_item)<>'object'
      or pg_catalog.jsonb_typeof(v_reservation)<>'object'
      or (v_reservation->>'shotIndex')::integer<>v_index
      or v_reservation->>'requestHash' is distinct from v_shot.request_hash
      or v_item->>'provider' is distinct from v_shot.provider
      or v_item->>'model' is distinct from v_shot.model
      or (v_item->>'estimatedCostMicros')::bigint is distinct from v_shot.estimated_cost_micros
      or coalesce(v_reservation->>'reservedCredits','') !~ '^[1-9][0-9]*$' then
     raise exception 'VIDEO_APPROVAL_SNAPSHOT_MISMATCH' using errcode='22023';
   end if;
   v_approved_max:=coalesce(nullif(v_item->>'approvedMaxAmountMicros','')::bigint,v_shot.estimated_cost_micros);
   if v_approved_max<v_shot.estimated_cost_micros or v_approved_max>v_approval.budget_ceiling_micros then
     raise exception 'VIDEO_APPROVAL_BUDGET_CEILING_INVALID' using errcode='22023';
   end if;
   v_reserved_credits:=(v_reservation->>'reservedCredits')::bigint;
   if v_reserved_credits>100000000 then raise exception 'VIDEO_CUSTOMER_CREDIT_QUOTE_INVALID' using errcode='22023'; end if;

   if v_shot.reserved_credits is null then
     v_budget_id:=pg_catalog.gen_random_uuid();
     insert into executive_visuals.video_generation_budget_approvals(
       id,owner_id,project_id,provider,model,request_hash,currency,approved_max_amount,approval_note,expires_at
     ) values(v_budget_id,p_owner_id,v_approval.project_id,v_shot.provider,v_shot.model,v_shot.request_hash,
       v_approval.currency,v_approved_max::numeric/1000000,
       'Approved production '||p_id::text||' shot '||v_index,
       pg_catalog.clock_timestamp()+pg_catalog.make_interval(secs=>p_budget_ttl_seconds));
     update executive_visuals.video_generation_approval_shots s
       set reserved_credits=v_reserved_credits,budget_approval_id=v_budget_id,updated_at=pg_catalog.clock_timestamp()
       where s.approval_id=p_id and s.shot_index=v_index and s.owner_id=p_owner_id;
   else
     if v_shot.reserved_credits<>v_reserved_credits or v_shot.budget_approval_id is null then
       raise exception 'VIDEO_APPROVAL_RESERVATION_CONFLICT' using errcode='23505';
     end if;
     v_budget_id:=v_shot.budget_approval_id;
   end if;

   v_input:=v_item||pg_catalog.jsonb_build_object(
     'provider',v_shot.provider,'model',v_shot.model,'requestHash',v_shot.request_hash,
     'approvalId',p_id,'approvalRequestHash',v_approval.request_hash,'shotIndex',v_index,
     'estimated_cost',pg_catalog.jsonb_build_object(
       'amount',v_shot.estimated_cost_micros::numeric/1000000,'currency',v_approval.currency));
   select * into v_enqueue from executive_visuals.enqueue_video_generation_job_v1(
     p_owner_id,v_approval.project_id,'video-shot:'||p_id::text||':'||v_index,
     v_input,v_budget_id,v_approved_max::numeric/1000000,v_reserved_credits,2);
   if v_enqueue.job_id is null or v_enqueue.budget_reservation_id is null or v_enqueue.credit_reservation_id is null then
     raise exception 'VIDEO_ENQUEUE_FINANCIAL_RESERVATION_FAILED';
   end if;
   update executive_visuals.video_generation_approval_shots s
     set job_id=v_enqueue.job_id,updated_at=pg_catalog.clock_timestamp()
     where s.approval_id=p_id and s.shot_index=v_index and s.owner_id=p_owner_id
       and (s.job_id is null or s.job_id=v_enqueue.job_id);
   if not found then raise exception 'VIDEO_APPROVAL_JOB_LINK_CONFLICT' using errcode='23505'; end if;
   v_receipts:=v_receipts||pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
     'jobId',v_enqueue.job_id,'shotIndex',v_index,'status',v_enqueue.job_status,
     'idempotentReplay',v_enqueue.idempotent_replay));
 end loop;
 update executive_visuals.video_generation_approvals a
   set status='processing',updated_at=pg_catalog.clock_timestamp()
   where a.id=p_id and a.owner_id=p_owner_id;
 return v_receipts;
end
$function$;

revoke all on function executive_visuals.register_video_generation_approval_v1(uuid,uuid,uuid,text,text,jsonb,text,bigint,bigint,text[]) from public;
revoke all on function executive_visuals.get_video_generation_approval_v1(uuid,uuid,uuid) from public;
revoke all on function executive_visuals.get_video_generation_approval_for_enqueue_v1(uuid,uuid) from public;
revoke all on function executive_visuals.enqueue_approved_video_generation_v1(uuid,uuid,jsonb,integer) from public;
grant usage on schema executive_visuals to executive_visuals_api_login;
grant execute on function executive_visuals.register_video_generation_approval_v1(uuid,uuid,uuid,text,text,jsonb,text,bigint,bigint,text[]) to executive_visuals_api_login;
grant execute on function executive_visuals.get_video_generation_approval_v1(uuid,uuid,uuid) to executive_visuals_api_login;
grant execute on function executive_visuals.get_video_generation_approval_for_enqueue_v1(uuid,uuid) to executive_visuals_api_login;
grant execute on function executive_visuals.enqueue_approved_video_generation_v1(uuid,uuid,jsonb,integer) to executive_visuals_api_login;

commit;

    or p_quoted_amount_micros is null or p_quoted_amount_micros<1
    or p_budget_ceiling_micros is null or p_budget_ceiling_micros<p_quoted_amount_micros
    or p_shot_hashes is null or pg_catalog.cardinality(p_shot_hashes)<>pg_catalog.jsonb_array_length(p_snapshot->'shots') then
   raise exception 'VIDEO_APPROVAL_ARGUMENTS_INVALID' using errcode='22023';
 end if;
 select pg_catalog.sum((x.value->>'estimatedCostMicros')::bigint) into v_total
 from pg_catalog.jsonb_array_elements(p_snapshot->'shots') x(value);
 if v_total is distinct from p_quoted_amount_micros then
   raise exception 'VIDEO_APPROVAL_SHOT_TOTAL_MISMATCH' using errcode='22023';
 end if;
 for v_index in 0..pg_catalog.jsonb_array_length(p_snapshot->'shots')-1 loop
   v_item:=p_snapshot->'shots'->v_index;
   v_hash:=p_shot_hashes[v_index+1];
   if pg_catalog.jsonb_typeof(v_item)<>'object'
      or coalesce(v_item->>'provider','')=''
      or coalesce(v_item->>'model','')=''
      or coalesce(v_item->>'estimatedCostMicros','') !~ '^[1-9][0-9]*$'
      or v_hash !~ '^[a-f0-9]{64}$'
      or ((v_item->>'approvedMaxAmountMicros') is not null and
          ((v_item->>'approvedMaxAmountMicros') !~ '^[1-9][0-9]*$' or
           (v_item->>'approvedMaxAmountMicros')::bigint < (v_item->>'estimatedCostMicros')::bigint)) then
     raise exception 'VIDEO_APPROVAL_SHOT_INVALID' using errcode='22023';
   end if;
   if ((v_item->>'approvedMaxAmountMicros')::bigint) > p_budget_ceiling_micros then
     raise exception 'VIDEO_APPROVAL_SHOT_EXCEEDS_BUDGET' using errcode='22023';
   end if;
 end loop;

 insert into executive_visuals.video_generation_approvals(
   id,owner_id,project_id,idempotency_key,request_hash,snapshot_json,currency,
   quoted_amount_micros,budget_ceiling_micros
 ) values(p_id,p_owner_id,p_project_id,p_idempotency_key,p_request_hash,p_snapshot,p_currency,
          p_quoted_amount_micros,p_budget_ceiling_micros)
 on conflict do nothing;

 select * into v_approval
 from executive_visuals.video_generation_approvals a
 where a.id=p_id and a.owner_id=p_owner_id and a.project_id=p_project_id
 for update;
 if not found or v_approval.idempotency_key is distinct from p_idempotency_key
    or v_approval.request_hash is distinct from p_request_hash
    or v_approval.snapshot_json is distinct from p_snapshot
    or v_approval.currency is distinct from p_currency
    or v_approval.quoted_amount_micros is distinct from p_quoted_amount_micros
    or v_approval.budget_ceiling_micros is distinct from p_budget_ceiling_micros then
   raise exception 'VIDEO_APPROVAL_IDEMPOTENCY_CONFLICT' using errcode='23505';
 end if;

 for v_index in 0..pg_catalog.jsonb_array_length(p_snapshot->'shots')-1 loop
   v_item:=p_snapshot->'shots'->v_index;
   v_hash:=p_shot_hashes[v_index+1];
   insert into executive_visuals.video_generation_approval_shots(
     approval_id,shot_index,owner_id,project_id,provider,model,request_hash,estimated_cost_micros
   ) values(p_id,v_index,p_owner_id,p_project_id,v_item->>'provider',v_item->>'model',v_hash,
            (v_item->>'estimatedCostMicros')::bigint)
   on conflict(approval_id,shot_index) do nothing;
   select * into v_shot from executive_visuals.video_generation_approval_shots s
   where s.approval_id=p_id and s.shot_index=v_index and s.owner_id=p_owner_id
   for update;
   if not found or v_shot.project_id is distinct from p_project_id
      or v_shot.provider is distinct from v_item->>'provider'
      or v_shot.model is distinct from v_item->>'model'
      or v_shot.request_hash is distinct from v_hash
      or v_shot.estimated_cost_micros is distinct from (v_item->>'estimatedCostMicros')::bigint then
     raise exception 'VIDEO_APPROVAL_SHOT_IDEMPOTENCY_CONFLICT' using errcode='23505';
   end if;
 end loop;
 return query select v_approval.id,v_approval.owner_id,v_approval.project_id,v_approval.request_hash,
   v_approval.snapshot_json,v_approval.currency,v_approval.quoted_amount_micros,
   v_approval.budget_ceiling_micros,v_approval.status;
end
$function$;

create or replace function executive_visuals.get_video_generation_approval_v1(
 p_id uuid,p_owner_id uuid,p_project_id uuid
) returns table(
 id uuid,owner_id uuid,project_id uuid,request_hash text,snapshot_json jsonb,currency text,
 quoted_amount_micros bigint,budget_ceiling_micros bigint,status text
)
language sql security definer set search_path=''
as $function$
 select a.id,a.owner_id,a.project_id,a.request_hash,a.snapshot_json,a.currency,
        a.quoted_amount_micros,a.budget_ceiling_micros,a.status
 from executive_visuals.video_generation_approvals a
 where a.id=p_id and a.owner_id=p_owner_id and a.project_id=p_project_id
 limit 1
$function$;

create or replace function executive_visuals.get_video_generation_approval_for_enqueue_v1(
 p_id uuid,p_owner_id uuid
) returns table(approval jsonb,shots jsonb)
language sql security definer set search_path=''
as $function$
 select pg_catalog.to_jsonb(a),
        coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
          'approval_id',s.approval_id,'shot_index',s.shot_index,'owner_id',s.owner_id,
          'project_id',s.project_id,'provider',s.provider,'model',s.model,
          'request_hash',s.request_hash,'estimated_cost_micros',s.estimated_cost_micros,
          'reserved_credits',s.reserved_credits,'budget_approval_id',s.budget_approval_id,
          'job_id',s.job_id
        ) order by s.shot_index),'[]'::jsonb)
 from executive_visuals.video_generation_approvals a
 left join executive_visuals.video_generation_approval_shots s
   on s.approval_id=a.id and s.owner_id=a.owner_id
 where a.id=p_id and a.owner_id=p_owner_id
 group by a.id
$function$;

create or replace function executive_visuals.enqueue_approved_video_generation_v1(
 p_id uuid,p_owner_id uuid,p_shot_reservations jsonb,p_budget_ttl_seconds integer default 900
) returns jsonb
language plpgsql security definer set search_path=''
as $function$
declare
 v_approval executive_visuals.video_generation_approvals%rowtype;
 v_shot executive_visuals.video_generation_approval_shots%rowtype;
 v_item jsonb; v_reservation jsonb; v_index integer; v_count integer;
 v_approved_max bigint; v_reserved_credits bigint; v_budget_id uuid;
 v_input jsonb; v_enqueue record; v_receipts jsonb:='[]'::jsonb;
begin
 if p_id is null or p_owner_id is null or p_shot_reservations is null
    or pg_catalog.jsonb_typeof(p_shot_reservations)<>'array'
    or p_budget_ttl_seconds is null or p_budget_ttl_seconds not between 60 and 3600 then
   raise exception 'VIDEO_APPROVAL_ENQUEUE_ARGUMENTS_INVALID' using errcode='22023';
 end if;
 select * into v_approval from executive_visuals.video_generation_approvals a
 where a.id=p_id and a.owner_id=p_owner_id for update;
 if not found then raise exception 'VIDEO_APPROVAL_NOT_FOUND' using errcode='P0002'; end if;
 select pg_catalog.count(*) into v_count from executive_visuals.video_generation_approval_shots s
 where s.approval_id=p_id and s.owner_id=p_owner_id;
 if v_count<>pg_catalog.jsonb_array_length(v_approval.snapshot_json->'shots')
    or v_count<>pg_catalog.jsonb_array_length(p_shot_reservations) then
   raise exception 'VIDEO_APPROVAL_SNAPSHOT_INVALID' using errcode='22023';
 end if;

 for v_shot in
   select s.* from executive_visuals.video_generation_approval_shots s
   where s.approval_id=p_id and s.owner_id=p_owner_id
   order by s.shot_index for update
 loop
   v_index:=v_shot.shot_index;
   v_item:=v_approval.snapshot_json->'shots'->v_index;
   v_reservation:=p_shot_reservations->v_index;
   if pg_catalog.jsonb_typeof(v_item)<>'object'
      or pg_catalog.jsonb_typeof(v_reservation)<>'object'
      or (v_reservation->>'shotIndex')::integer<>v_index
      or v_reservation->>'requestHash' is distinct from v_shot.request_hash
      or v_item->>'provider' is distinct from v_shot.provider
      or v_item->>'model' is distinct from v_shot.model
      or (v_item->>'estimatedCostMicros')::bigint is distinct from v_shot.estimated_cost_micros
      or coalesce(v_reservation->>'reservedCredits','') !~ '^[1-9][0-9]*$' then
     raise exception 'VIDEO_APPROVAL_SNAPSHOT_MISMATCH' using errcode='22023';
   end if;
   v_approved_max:=coalesce(nullif(v_item->>'approvedMaxAmountMicros','')::bigint,v_shot.estimated_cost_micros);
   if v_approved_max<v_shot.estimated_cost_micros or v_approved_max>v_approval.budget_ceiling_micros then
     raise exception 'VIDEO_APPROVAL_BUDGET_CEILING_INVALID' using errcode='22023';
   end if;
   v_reserved_credits:=(v_reservation->>'reservedCredits')::bigint;
   if v_reserved_credits>100000000 then raise exception 'VIDEO_CUSTOMER_CREDIT_QUOTE_INVALID' using errcode='22023'; end if;

   if v_shot.reserved_credits is null then
     v_budget_id:=pg_catalog.gen_random_uuid();
     insert into executive_visuals.video_generation_budget_approvals(
       id,owner_id,project_id,provider,model,request_hash,currency,approved_max_amount,approval_note,expires_at
     ) values(v_budget_id,p_owner_id,v_approval.project_id,v_shot.provider,v_shot.model,v_shot.request_hash,
       v_approval.currency,v_approved_max::numeric/1000000,
       'Approved production '||p_id::text||' shot '||v_index,
       pg_catalog.clock_timestamp()+pg_catalog.make_interval(secs=>p_budget_ttl_seconds));
     update executive_visuals.video_generation_approval_shots s
       set reserved_credits=v_reserved_credits,budget_approval_id=v_budget_id,updated_at=pg_catalog.clock_timestamp()
       where s.approval_id=p_id and s.shot_index=v_index and s.owner_id=p_owner_id;
   else
     if v_shot.reserved_credits<>v_reserved_credits or v_shot.budget_approval_id is null then
       raise exception 'VIDEO_APPROVAL_RESERVATION_CONFLICT' using errcode='23505';
     end if;
     v_budget_id:=v_shot.budget_approval_id;
   end if;

   v_input:=v_item||pg_catalog.jsonb_build_object(
     'provider',v_shot.provider,'model',v_shot.model,'requestHash',v_shot.request_hash,
     'approvalId',p_id,'approvalRequestHash',v_approval.request_hash,'shotIndex',v_index,
     'estimated_cost',pg_catalog.jsonb_build_object(
       'amount',v_shot.estimated_cost_micros::numeric/1000000,'currency',v_approval.currency));
   select * into v_enqueue from executive_visuals.enqueue_video_generation_job_v1(
     p_owner_id,v_approval.project_id,'video-shot:'||p_id::text||':'||v_index,
     v_input,v_budget_id,v_approved_max::numeric/1000000,v_reserved_credits,2);
   if v_enqueue.job_id is null or v_enqueue.budget_reservation_id is null or v_enqueue.credit_reservation_id is null then
     raise exception 'VIDEO_ENQUEUE_FINANCIAL_RESERVATION_FAILED';
   end if;
   update executive_visuals.video_generation_approval_shots s
     set job_id=v_enqueue.job_id,updated_at=pg_catalog.clock_timestamp()
     where s.approval_id=p_id and s.shot_index=v_index and s.owner_id=p_owner_id
       and (s.job_id is null or s.job_id=v_enqueue.job_id);
   if not found then raise exception 'VIDEO_APPROVAL_JOB_LINK_CONFLICT' using errcode='23505'; end if;
   v_receipts:=v_receipts||pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
     'jobId',v_enqueue.job_id,'shotIndex',v_index,'status',v_enqueue.job_status,
     'idempotentReplay',v_enqueue.idempotent_replay));
 end loop;
 update executive_visuals.video_generation_approvals a
   set status='processing',updated_at=pg_catalog.clock_timestamp()
   where a.id=p_id and a.owner_id=p_owner_id;
 return v_receipts;
end
$function$;

revoke all on function executive_visuals.register_video_generation_approval_v1(uuid,uuid,uuid,text,text,jsonb,text,bigint,bigint,text[]) from public;
revoke all on function executive_visuals.get_video_generation_approval_v1(uuid,uuid,uuid) from public;
revoke all on function executive_visuals.get_video_generation_approval_for_enqueue_v1(uuid,uuid) from public;
revoke all on function executive_visuals.enqueue_approved_video_generation_v1(uuid,uuid,jsonb,integer) from public;
grant usage on schema executive_visuals to executive_visuals_api_login;
grant execute on function executive_visuals.register_video_generation_approval_v1(uuid,uuid,uuid,text,text,jsonb,text,bigint,bigint,text[]) to executive_visuals_api_login;
grant execute on function executive_visuals.get_video_generation_approval_v1(uuid,uuid,uuid) to executive_visuals_api_login;
grant execute on function executive_visuals.get_video_generation_approval_for_enqueue_v1(uuid,uuid) to executive_visuals_api_login;
grant execute on function executive_visuals.enqueue_approved_video_generation_v1(uuid,uuid,jsonb,integer) to executive_visuals_api_login;

commit;

      or (v_reservation->>'shotIndex')::integer<>v_index
      or v_reservation->>'requestHash' is distinct from v_shot.request_hash
      or v_item->>'provider' is distinct from v_shot.provider
      or v_item->>'model' is distinct from v_shot.model
      or (v_item->>'estimatedCostMicros')::bigint is distinct from v_shot.estimated_cost_micros
      or coalesce(v_reservation->>'reservedCredits','') !~ '^[1-9][0-9]*$' then
     raise exception 'VIDEO_APPROVAL_SNAPSHOT_MISMATCH' using errcode='22023';
   end if;
   v_approved_max:=coalesce(nullif(v_item->>'approvedMaxAmountMicros','')::bigint,v_shot.estimated_cost_micros);
   if v_approved_max<v_shot.estimated_cost_micros or v_approved_max>v_approval.budget_ceiling_micros then
     raise exception 'VIDEO_APPROVAL_BUDGET_CEILING_INVALID' using errcode='22023';
   end if;
   v_reserved_credits:=(v_reservation->>'reservedCredits')::bigint;
   if v_reserved_credits>100000000 then raise exception 'VIDEO_CUSTOMER_CREDIT_QUOTE_INVALID' using errcode='22023'; end if;

   if v_shot.reserved_credits is null then
     v_budget_id:=pg_catalog.gen_random_uuid();
     insert into executive_visuals.video_generation_budget_approvals(
       id,owner_id,project_id,provider,model,request_hash,currency,approved_max_amount,approval_note,expires_at
     ) values(v_budget_id,p_owner_id,v_approval.project_id,v_shot.provider,v_shot.model,v_shot.request_hash,
       v_approval.currency,v_approved_max::numeric/1000000,
       'Approved production '||p_id::text||' shot '||v_index,
       pg_catalog.clock_timestamp()+pg_catalog.make_interval(secs=>p_budget_ttl_seconds));
     update executive_visuals.video_generation_approval_shots s
       set reserved_credits=v_reserved_credits,budget_approval_id=v_budget_id,updated_at=pg_catalog.clock_timestamp()
       where s.approval_id=p_id and s.shot_index=v_index and s.owner_id=p_owner_id;
   else
     if v_shot.reserved_credits<>v_reserved_credits or v_shot.budget_approval_id is null then
       raise exception 'VIDEO_APPROVAL_RESERVATION_CONFLICT' using errcode='23505';
     end if;
     v_budget_id:=v_shot.budget_approval_id;
   end if;

   v_input:=v_item||pg_catalog.jsonb_build_object(
     'provider',v_shot.provider,'model',v_shot.model,'requestHash',v_shot.request_hash,
     'approvalId',p_id,'approvalRequestHash',v_approval.request_hash,'shotIndex',v_index,
     'estimated_cost',pg_catalog.jsonb_build_object(
       'amount',v_shot.estimated_cost_micros::numeric/1000000,'currency',v_approval.currency));
   select * into v_enqueue from executive_visuals.enqueue_video_generation_job_v1(
     p_owner_id,v_approval.project_id,'video-shot:'||p_id::text||':'||v_index,
     v_input,v_budget_id,v_approved_max::numeric/1000000,v_reserved_credits,2);
   if v_enqueue.job_id is null or v_enqueue.budget_reservation_id is null or v_enqueue.credit_reservation_id is null then
     raise exception 'VIDEO_ENQUEUE_FINANCIAL_RESERVATION_FAILED';
   end if;
   update executive_visuals.video_generation_approval_shots s
     set job_id=v_enqueue.job_id,updated_at=pg_catalog.clock_timestamp()
     where s.approval_id=p_id and s.shot_index=v_index and s.owner_id=p_owner_id
       and (s.job_id is null or s.job_id=v_enqueue.job_id);
   if not found then raise exception 'VIDEO_APPROVAL_JOB_LINK_CONFLICT' using errcode='23505'; end if;
   v_receipts:=v_receipts||pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
     'jobId',v_enqueue.job_id,'shotIndex',v_index,'status',v_enqueue.job_status,
     'idempotentReplay',v_enqueue.idempotent_replay));
 end loop;
 update executive_visuals.video_generation_approvals a
   set status='processing',updated_at=pg_catalog.clock_timestamp()
   where a.id=p_id and a.owner_id=p_owner_id;
 return v_receipts;
end
$function$;

revoke all on function executive_visuals.register_video_generation_approval_v1(uuid,uuid,uuid,text,text,jsonb,text,bigint,bigint,text[]) from public;
revoke all on function executive_visuals.get_video_generation_approval_v1(uuid,uuid,uuid) from public;
revoke all on function executive_visuals.get_video_generation_approval_for_enqueue_v1(uuid,uuid) from public;
revoke all on function executive_visuals.enqueue_approved_video_generation_v1(uuid,uuid,jsonb,integer) from public;
grant usage on schema executive_visuals to executive_visuals_api_login;
grant execute on function executive_visuals.register_video_generation_approval_v1(uuid,uuid,uuid,text,text,jsonb,text,bigint,bigint,text[]) to executive_visuals_api_login;
grant execute on function executive_visuals.get_video_generation_approval_v1(uuid,uuid,uuid) to executive_visuals_api_login;
grant execute on function executive_visuals.get_video_generation_approval_for_enqueue_v1(uuid,uuid) to executive_visuals_api_login;
grant execute on function executive_visuals.enqueue_approved_video_generation_v1(uuid,uuid,jsonb,integer) to executive_visuals_api_login;

commit;

    or p_quoted_amount_micros is null or p_quoted_amount_micros<1
    or p_budget_ceiling_micros is null or p_budget_ceiling_micros<p_quoted_amount_micros
    or p_shot_hashes is null or pg_catalog.cardinality(p_shot_hashes)<>pg_catalog.jsonb_array_length(p_snapshot->'shots') then
   raise exception 'VIDEO_APPROVAL_ARGUMENTS_INVALID' using errcode='22023';
 end if;
 select pg_catalog.sum((x.value->>'estimatedCostMicros')::bigint) into v_total
 from pg_catalog.jsonb_array_elements(p_snapshot->'shots') x(value);
 if v_total is distinct from p_quoted_amount_micros then
   raise exception 'VIDEO_APPROVAL_SHOT_TOTAL_MISMATCH' using errcode='22023';
 end if;
 for v_index in 0..pg_catalog.jsonb_array_length(p_snapshot->'shots')-1 loop
   v_item:=p_snapshot->'shots'->v_index;
   v_hash:=p_shot_hashes[v_index+1];
   if pg_catalog.jsonb_typeof(v_item)<>'object'
      or coalesce(v_item->>'provider','')=''
      or coalesce(v_item->>'model','')=''
      or coalesce(v_item->>'estimatedCostMicros','') !~ '^[1-9][0-9]*$'
      or v_hash !~ '^[a-f0-9]{64}$'
      or ((v_item->>'approvedMaxAmountMicros') is not null and
          ((v_item->>'approvedMaxAmountMicros') !~ '^[1-9][0-9]*$' or
           (v_item->>'approvedMaxAmountMicros')::bigint < (v_item->>'estimatedCostMicros')::bigint)) then
     raise exception 'VIDEO_APPROVAL_SHOT_INVALID' using errcode='22023';
   end if;
   if ((v_item->>'approvedMaxAmountMicros')::bigint) > p_budget_ceiling_micros then
     raise exception 'VIDEO_APPROVAL_SHOT_EXCEEDS_BUDGET' using errcode='22023';
   end if;
 end loop;

 insert into executive_visuals.video_generation_approvals(
   id,owner_id,project_id,idempotency_key,request_hash,snapshot_json,currency,
   quoted_amount_micros,budget_ceiling_micros
 ) values(p_id,p_owner_id,p_project_id,p_idempotency_key,p_request_hash,p_snapshot,p_currency,
          p_quoted_amount_micros,p_budget_ceiling_micros)
 on conflict do nothing;

 select * into v_approval
 from executive_visuals.video_generation_approvals a
 where a.id=p_id and a.owner_id=p_owner_id and a.project_id=p_project_id
 for update;
 if not found or v_approval.idempotency_key is distinct from p_idempotency_key
    or v_approval.request_hash is distinct from p_request_hash
    or v_approval.snapshot_json is distinct from p_snapshot
    or v_approval.currency is distinct from p_currency
    or v_approval.quoted_amount_micros is distinct from p_quoted_amount_micros
    or v_approval.budget_ceiling_micros is distinct from p_budget_ceiling_micros then
   raise exception 'VIDEO_APPROVAL_IDEMPOTENCY_CONFLICT' using errcode='23505';
 end if;

 for v_index in 0..pg_catalog.jsonb_array_length(p_snapshot->'shots')-1 loop
   v_item:=p_snapshot->'shots'->v_index;
   v_hash:=p_shot_hashes[v_index+1];
   insert into executive_visuals.video_generation_approval_shots(
     approval_id,shot_index,owner_id,project_id,provider,model,request_hash,estimated_cost_micros
   ) values(p_id,v_index,p_owner_id,p_project_id,v_item->>'provider',v_item->>'model',v_hash,
            (v_item->>'estimatedCostMicros')::bigint)
   on conflict(approval_id,shot_index) do nothing;
   select * into v_shot from executive_visuals.video_generation_approval_shots s
   where s.approval_id=p_id and s.shot_index=v_index and s.owner_id=p_owner_id
   for update;
   if not found or v_shot.project_id is distinct from p_project_id
      or v_shot.provider is distinct from v_item->>'provider'
      or v_shot.model is distinct from v_item->>'model'
      or v_shot.request_hash is distinct from v_hash
      or v_shot.estimated_cost_micros is distinct from (v_item->>'estimatedCostMicros')::bigint then
     raise exception 'VIDEO_APPROVAL_SHOT_IDEMPOTENCY_CONFLICT' using errcode='23505';
   end if;
 end loop;
 return query select v_approval.id,v_approval.owner_id,v_approval.project_id,v_approval.request_hash,
   v_approval.snapshot_json,v_approval.currency,v_approval.quoted_amount_micros,
   v_approval.budget_ceiling_micros,v_approval.status;
end
$function$;

create or replace function executive_visuals.get_video_generation_approval_v1(
 p_id uuid,p_owner_id uuid,p_project_id uuid
) returns table(
 id uuid,owner_id uuid,project_id uuid,request_hash text,snapshot_json jsonb,currency text,
 quoted_amount_micros bigint,budget_ceiling_micros bigint,status text
)
language sql security definer set search_path=''
as $function$
 select a.id,a.owner_id,a.project_id,a.request_hash,a.snapshot_json,a.currency,
        a.quoted_amount_micros,a.budget_ceiling_micros,a.status
 from executive_visuals.video_generation_approvals a
 where a.id=p_id and a.owner_id=p_owner_id and a.project_id=p_project_id
 limit 1
$function$;

create or replace function executive_visuals.get_video_generation_approval_for_enqueue_v1(
 p_id uuid,p_owner_id uuid
) returns table(approval jsonb,shots jsonb)
language sql security definer set search_path=''
as $function$
 select pg_catalog.to_jsonb(a),
        coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
          'approval_id',s.approval_id,'shot_index',s.shot_index,'owner_id',s.owner_id,
          'project_id',s.project_id,'provider',s.provider,'model',s.model,
          'request_hash',s.request_hash,'estimated_cost_micros',s.estimated_cost_micros,
          'reserved_credits',s.reserved_credits,'budget_approval_id',s.budget_approval_id,
          'job_id',s.job_id
        ) order by s.shot_index),'[]'::jsonb)
 from executive_visuals.video_generation_approvals a
 left join executive_visuals.video_generation_approval_shots s
   on s.approval_id=a.id and s.owner_id=a.owner_id
 where a.id=p_id and a.owner_id=p_owner_id
 group by a.id
$function$;

create or replace function executive_visuals.enqueue_approved_video_generation_v1(
 p_id uuid,p_owner_id uuid,p_shot_reservations jsonb,p_budget_ttl_seconds integer default 900
) returns jsonb
language plpgsql security definer set search_path=''
as $function$
declare
 v_approval executive_visuals.video_generation_approvals%rowtype;
 v_shot executive_visuals.video_generation_approval_shots%rowtype;
 v_item jsonb; v_reservation jsonb; v_index integer; v_count integer;
 v_approved_max bigint; v_reserved_credits bigint; v_budget_id uuid;
 v_input jsonb; v_enqueue record; v_receipts jsonb:='[]'::jsonb;
begin
 if p_id is null or p_owner_id is null or p_shot_reservations is null
    or pg_catalog.jsonb_typeof(p_shot_reservations)<>'array'
    or p_budget_ttl_seconds is null or p_budget_ttl_seconds not between 60 and 3600 then
   raise exception 'VIDEO_APPROVAL_ENQUEUE_ARGUMENTS_INVALID' using errcode='22023';
 end if;
 select * into v_approval from executive_visuals.video_generation_approvals a
 where a.id=p_id and a.owner_id=p_owner_id for update;
 if not found then raise exception 'VIDEO_APPROVAL_NOT_FOUND' using errcode='P0002'; end if;
 select pg_catalog.count(*) into v_count from executive_visuals.video_generation_approval_shots s
 where s.approval_id=p_id and s.owner_id=p_owner_id;
 if v_count<>pg_catalog.jsonb_array_length(v_approval.snapshot_json->'shots')
    or v_count<>pg_catalog.jsonb_array_length(p_shot_reservations) then
   raise exception 'VIDEO_APPROVAL_SNAPSHOT_INVALID' using errcode='22023';
 end if;

 for v_shot in
   select s.* from executive_visuals.video_generation_approval_shots s
   where s.approval_id=p_id and s.owner_id=p_owner_id
   order by s.shot_index for update
 loop
   v_index:=v_shot.shot_index;
   v_item:=v_approval.snapshot_json->'shots'->v_index;
   v_reservation:=p_shot_reservations->v_index;
   if pg_catalog.jsonb_typeof(v_item)<>'object'
      or pg_catalog.jsonb_typeof(v_reservation)<>'object'
      or (v_reservation->>'shotIndex')::integer<>v_index
      or v_reservation->>'requestHash' is distinct from v_shot.request_hash
      or v_item->>'provider' is distinct from v_shot.provider
      or v_item->>'model' is distinct from v_shot.model
      or (v_item->>'estimatedCostMicros')::bigint is distinct from v_shot.estimated_cost_micros
      or coalesce(v_reservation->>'reservedCredits','') !~ '^[1-9][0-9]*$' then
     raise exception 'VIDEO_APPROVAL_SNAPSHOT_MISMATCH' using errcode='22023';
   end if;
   v_approved_max:=coalesce(nullif(v_item->>'approvedMaxAmountMicros','')::bigint,v_shot.estimated_cost_micros);
   if v_approved_max<v_shot.estimated_cost_micros or v_approved_max>v_approval.budget_ceiling_micros then
     raise exception 'VIDEO_APPROVAL_BUDGET_CEILING_INVALID' using errcode='22023';
   end if;
   v_reserved_credits:=(v_reservation->>'reservedCredits')::bigint;
   if v_reserved_credits>100000000 then raise exception 'VIDEO_CUSTOMER_CREDIT_QUOTE_INVALID' using errcode='22023'; end if;

   if v_shot.reserved_credits is null then
     v_budget_id:=pg_catalog.gen_random_uuid();
     insert into executive_visuals.video_generation_budget_approvals(
       id,owner_id,project_id,provider,model,request_hash,currency,approved_max_amount,approval_note,expires_at
     ) values(v_budget_id,p_owner_id,v_approval.project_id,v_shot.provider,v_shot.model,v_shot.request_hash,
       v_approval.currency,v_approved_max::numeric/1000000,
       'Approved production '||p_id::text||' shot '||v_index,
       pg_catalog.clock_timestamp()+pg_catalog.make_interval(secs=>p_budget_ttl_seconds));
     update executive_visuals.video_generation_approval_shots s
       set reserved_credits=v_reserved_credits,budget_approval_id=v_budget_id,updated_at=pg_catalog.clock_timestamp()
       where s.approval_id=p_id and s.shot_index=v_index and s.owner_id=p_owner_id;
   else
     if v_shot.reserved_credits<>v_reserved_credits or v_shot.budget_approval_id is null then
       raise exception 'VIDEO_APPROVAL_RESERVATION_CONFLICT' using errcode='23505';
     end if;
     v_budget_id:=v_shot.budget_approval_id;
   end if;

   v_input:=v_item||pg_catalog.jsonb_build_object(
     'provider',v_shot.provider,'model',v_shot.model,'requestHash',v_shot.request_hash,
     'approvalId',p_id,'approvalRequestHash',v_approval.request_hash,'shotIndex',v_index,
     'estimated_cost',pg_catalog.jsonb_build_object(
       'amount',v_shot.estimated_cost_micros::numeric/1000000,'currency',v_approval.currency));
   select * into v_enqueue from executive_visuals.enqueue_video_generation_job_v1(
     p_owner_id,v_approval.project_id,'video-shot:'||p_id::text||':'||v_index,
     v_input,v_budget_id,v_approved_max::numeric/1000000,v_reserved_credits,2);
   if v_enqueue.job_id is null or v_enqueue.budget_reservation_id is null or v_enqueue.credit_reservation_id is null then
     raise exception 'VIDEO_ENQUEUE_FINANCIAL_RESERVATION_FAILED';
   end if;
   update executive_visuals.video_generation_approval_shots s
     set job_id=v_enqueue.job_id,updated_at=pg_catalog.clock_timestamp()
     where s.approval_id=p_id and s.shot_index=v_index and s.owner_id=p_owner_id
       and (s.job_id is null or s.job_id=v_enqueue.job_id);
   if not found then raise exception 'VIDEO_APPROVAL_JOB_LINK_CONFLICT' using errcode='23505'; end if;
   v_receipts:=v_receipts||pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
     'jobId',v_enqueue.job_id,'shotIndex',v_index,'status',v_enqueue.job_status,
     'idempotentReplay',v_enqueue.idempotent_replay));
 end loop;
 update executive_visuals.video_generation_approvals a
   set status='processing',updated_at=pg_catalog.clock_timestamp()
   where a.id=p_id and a.owner_id=p_owner_id;
 return v_receipts;
end
$function$;

revoke all on function executive_visuals.register_video_generation_approval_v1(uuid,uuid,uuid,text,text,jsonb,text,bigint,bigint,text[]) from public;
revoke all on function executive_visuals.get_video_generation_approval_v1(uuid,uuid,uuid) from public;
revoke all on function executive_visuals.get_video_generation_approval_for_enqueue_v1(uuid,uuid) from public;
revoke all on function executive_visuals.enqueue_approved_video_generation_v1(uuid,uuid,jsonb,integer) from public;
grant usage on schema executive_visuals to executive_visuals_api_login;
grant execute on function executive_visuals.register_video_generation_approval_v1(uuid,uuid,uuid,text,text,jsonb,text,bigint,bigint,text[]) to executive_visuals_api_login;
grant execute on function executive_visuals.get_video_generation_approval_v1(uuid,uuid,uuid) to executive_visuals_api_login;
grant execute on function executive_visuals.get_video_generation_approval_for_enqueue_v1(uuid,uuid) to executive_visuals_api_login;
grant execute on function executive_visuals.enqueue_approved_video_generation_v1(uuid,uuid,jsonb,integer) to executive_visuals_api_login;

commit;

      or ((v_item->>'approvedMaxAmountMicros') is not null and
          ((v_item->>'approvedMaxAmountMicros') !~ '^[1-9][0-9]*$' or
           (v_item->>'approvedMaxAmountMicros')::bigint < (v_item->>'estimatedCostMicros')::bigint)) then
     raise exception 'VIDEO_APPROVAL_SHOT_INVALID' using errcode='22023';
   end if;
   if ((v_item->>'approvedMaxAmountMicros')::bigint) > p_budget_ceiling_micros then
     raise exception 'VIDEO_APPROVAL_SHOT_EXCEEDS_BUDGET' using errcode='22023';
   end if;
 end loop;

 insert into executive_visuals.video_generation_approvals(
   id,owner_id,project_id,idempotency_key,request_hash,snapshot_json,currency,
   quoted_amount_micros,budget_ceiling_micros
 ) values(p_id,p_owner_id,p_project_id,p_idempotency_key,p_request_hash,p_snapshot,p_currency,
          p_quoted_amount_micros,p_budget_ceiling_micros)
 on conflict do nothing;

 select * into v_approval
 from executive_visuals.video_generation_approvals a
 where a.id=p_id and a.owner_id=p_owner_id and a.project_id=p_project_id
 for update;
 if not found or v_approval.idempotency_key is distinct from p_idempotency_key
    or v_approval.request_hash is distinct from p_request_hash
    or v_approval.snapshot_json is distinct from p_snapshot
    or v_approval.currency is distinct from p_currency
    or v_approval.quoted_amount_micros is distinct from p_quoted_amount_micros
    or v_approval.budget_ceiling_micros is distinct from p_budget_ceiling_micros then
   raise exception 'VIDEO_APPROVAL_IDEMPOTENCY_CONFLICT' using errcode='23505';
 end if;

 for v_index in 0..pg_catalog.jsonb_array_length(p_snapshot->'shots')-1 loop
   v_item:=p_snapshot->'shots'->v_index;
   v_hash:=p_shot_hashes[v_index+1];
   insert into executive_visuals.video_generation_approval_shots(
     approval_id,shot_index,owner_id,project_id,provider,model,request_hash,estimated_cost_micros
   ) values(p_id,v_index,p_owner_id,p_project_id,v_item->>'provider',v_item->>'model',v_hash,
            (v_item->>'estimatedCostMicros')::bigint)
   on conflict(approval_id,shot_index) do nothing;
   select * into v_shot from executive_visuals.video_generation_approval_shots s
   where s.approval_id=p_id and s.shot_index=v_index and s.owner_id=p_owner_id
   for update;
   if not found or v_shot.project_id is distinct from p_project_id
      or v_shot.provider is distinct from v_item->>'provider'
      or v_shot.model is distinct from v_item->>'model'
      or v_shot.request_hash is distinct from v_hash
      or v_shot.estimated_cost_micros is distinct from (v_item->>'estimatedCostMicros')::bigint then
     raise exception 'VIDEO_APPROVAL_SHOT_IDEMPOTENCY_CONFLICT' using errcode='23505';
   end if;
 end loop;
 return query select v_approval.id,v_approval.owner_id,v_approval.project_id,v_approval.request_hash,
   v_approval.snapshot_json,v_approval.currency,v_approval.quoted_amount_micros,
   v_approval.budget_ceiling_micros,v_approval.status;
end
$function$;

create or replace function executive_visuals.get_video_generation_approval_v1(
 p_id uuid,p_owner_id uuid,p_project_id uuid
) returns table(
 id uuid,owner_id uuid,project_id uuid,request_hash text,snapshot_json jsonb,currency text,
 quoted_amount_micros bigint,budget_ceiling_micros bigint,status text
)
language sql security definer set search_path=''
as $function$
 select a.id,a.owner_id,a.project_id,a.request_hash,a.snapshot_json,a.currency,
        a.quoted_amount_micros,a.budget_ceiling_micros,a.status
 from executive_visuals.video_generation_approvals a
 where a.id=p_id and a.owner_id=p_owner_id and a.project_id=p_project_id
 limit 1
$function$;

create or replace function executive_visuals.get_video_generation_approval_for_enqueue_v1(
 p_id uuid,p_owner_id uuid
) returns table(approval jsonb,shots jsonb)
language sql security definer set search_path=''
as $function$
 select pg_catalog.to_jsonb(a),
        coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
          'approval_id',s.approval_id,'shot_index',s.shot_index,'owner_id',s.owner_id,
          'project_id',s.project_id,'provider',s.provider,'model',s.model,
          'request_hash',s.request_hash,'estimated_cost_micros',s.estimated_cost_micros,
          'reserved_credits',s.reserved_credits,'budget_approval_id',s.budget_approval_id,
          'job_id',s.job_id
        ) order by s.shot_index),'[]'::jsonb)
 from executive_visuals.video_generation_approvals a
 left join executive_visuals.video_generation_approval_shots s
   on s.approval_id=a.id and s.owner_id=a.owner_id
 where a.id=p_id and a.owner_id=p_owner_id
 group by a.id
$function$;

create or replace function executive_visuals.enqueue_approved_video_generation_v1(
 p_id uuid,p_owner_id uuid,p_shot_reservations jsonb,p_budget_ttl_seconds integer default 900
) returns jsonb
language plpgsql security definer set search_path=''
as $function$
declare
 v_approval executive_visuals.video_generation_approvals%rowtype;
 v_shot executive_visuals.video_generation_approval_shots%rowtype;
 v_item jsonb; v_reservation jsonb; v_index integer; v_count integer;
 v_approved_max bigint; v_reserved_credits bigint; v_budget_id uuid;
 v_input jsonb; v_enqueue record; v_receipts jsonb:='[]'::jsonb;
begin
 if p_id is null or p_owner_id is null or p_shot_reservations is null
    or pg_catalog.jsonb_typeof(p_shot_reservations)<>'array'
    or p_budget_ttl_seconds is null or p_budget_ttl_seconds not between 60 and 3600 then
   raise exception 'VIDEO_APPROVAL_ENQUEUE_ARGUMENTS_INVALID' using errcode='22023';
 end if;
 select * into v_approval from executive_visuals.video_generation_approvals a
 where a.id=p_id and a.owner_id=p_owner_id for update;
 if not found then raise exception 'VIDEO_APPROVAL_NOT_FOUND' using errcode='P0002'; end if;
 select pg_catalog.count(*) into v_count from executive_visuals.video_generation_approval_shots s
 where s.approval_id=p_id and s.owner_id=p_owner_id;
 if v_count<>pg_catalog.jsonb_array_length(v_approval.snapshot_json->'shots')
    or v_count<>pg_catalog.jsonb_array_length(p_shot_reservations) then
   raise exception 'VIDEO_APPROVAL_SNAPSHOT_INVALID' using errcode='22023';
 end if;

 for v_shot in
   select s.* from executive_visuals.video_generation_approval_shots s
   where s.approval_id=p_id and s.owner_id=p_owner_id
   order by s.shot_index for update
 loop
   v_index:=v_shot.shot_index;
   v_item:=v_approval.snapshot_json->'shots'->v_index;
   v_reservation:=p_shot_reservations->v_index;
   if pg_catalog.jsonb_typeof(v_item)<>'object'
      or pg_catalog.jsonb_typeof(v_reservation)<>'object'
      or (v_reservation->>'shotIndex')::integer<>v_index
      or v_reservation->>'requestHash' is distinct from v_shot.request_hash
      or v_item->>'provider' is distinct from v_shot.provider
      or v_item->>'model' is distinct from v_shot.model
      or (v_item->>'estimatedCostMicros')::bigint is distinct from v_shot.estimated_cost_micros
      or coalesce(v_reservation->>'reservedCredits','') !~ '^[1-9][0-9]*$' then
     raise exception 'VIDEO_APPROVAL_SNAPSHOT_MISMATCH' using errcode='22023';
   end if;
   v_approved_max:=coalesce(nullif(v_item->>'approvedMaxAmountMicros','')::bigint,v_shot.estimated_cost_micros);
   if v_approved_max<v_shot.estimated_cost_micros or v_approved_max>v_approval.budget_ceiling_micros then
     raise exception 'VIDEO_APPROVAL_BUDGET_CEILING_INVALID' using errcode='22023';
   end if;
   v_reserved_credits:=(v_reservation->>'reservedCredits')::bigint;
   if v_reserved_credits>100000000 then raise exception 'VIDEO_CUSTOMER_CREDIT_QUOTE_INVALID' using errcode='22023'; end if;

   if v_shot.reserved_credits is null then
     v_budget_id:=pg_catalog.gen_random_uuid();
     insert into executive_visuals.video_generation_budget_approvals(
       id,owner_id,project_id,provider,model,request_hash,currency,approved_max_amount,approval_note,expires_at
     ) values(v_budget_id,p_owner_id,v_approval.project_id,v_shot.provider,v_shot.model,v_shot.request_hash,
       v_approval.currency,v_approved_max::numeric/1000000,
       'Approved production '||p_id::text||' shot '||v_index,
       pg_catalog.clock_timestamp()+pg_catalog.make_interval(secs=>p_budget_ttl_seconds));
     update executive_visuals.video_generation_approval_shots s
       set reserved_credits=v_reserved_credits,budget_approval_id=v_budget_id,updated_at=pg_catalog.clock_timestamp()
       where s.approval_id=p_id and s.shot_index=v_index and s.owner_id=p_owner_id;
   else
     if v_shot.reserved_credits<>v_reserved_credits or v_shot.budget_approval_id is null then
       raise exception 'VIDEO_APPROVAL_RESERVATION_CONFLICT' using errcode='23505';
     end if;
     v_budget_id:=v_shot.budget_approval_id;
   end if;

   v_input:=v_item||pg_catalog.jsonb_build_object(
     'provider',v_shot.provider,'model',v_shot.model,'requestHash',v_shot.request_hash,
     'approvalId',p_id,'approvalRequestHash',v_approval.request_hash,'shotIndex',v_index,
     'estimated_cost',pg_catalog.jsonb_build_object(
       'amount',v_shot.estimated_cost_micros::numeric/1000000,'currency',v_approval.currency));
   select * into v_enqueue from executive_visuals.enqueue_video_generation_job_v1(
     p_owner_id,v_approval.project_id,'video-shot:'||p_id::text||':'||v_index,
     v_input,v_budget_id,v_approved_max::numeric/1000000,v_reserved_credits,2);
   if v_enqueue.job_id is null or v_enqueue.budget_reservation_id is null or v_enqueue.credit_reservation_id is null then
     raise exception 'VIDEO_ENQUEUE_FINANCIAL_RESERVATION_FAILED';
   end if;
   update executive_visuals.video_generation_approval_shots s
     set job_id=v_enqueue.job_id,updated_at=pg_catalog.clock_timestamp()
     where s.approval_id=p_id and s.shot_index=v_index and s.owner_id=p_owner_id
       and (s.job_id is null or s.job_id=v_enqueue.job_id);
   if not found then raise exception 'VIDEO_APPROVAL_JOB_LINK_CONFLICT' using errcode='23505'; end if;
   v_receipts:=v_receipts||pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
     'jobId',v_enqueue.job_id,'shotIndex',v_index,'status',v_enqueue.job_status,
     'idempotentReplay',v_enqueue.idempotent_replay));
 end loop;
 update executive_visuals.video_generation_approvals a
   set status='processing',updated_at=pg_catalog.clock_timestamp()
   where a.id=p_id and a.owner_id=p_owner_id;
 return v_receipts;
end
$function$;

revoke all on function executive_visuals.register_video_generation_approval_v1(uuid,uuid,uuid,text,text,jsonb,text,bigint,bigint,text[]) from public;
revoke all on function executive_visuals.get_video_generation_approval_v1(uuid,uuid,uuid) from public;
revoke all on function executive_visuals.get_video_generation_approval_for_enqueue_v1(uuid,uuid) from public;
revoke all on function executive_visuals.enqueue_approved_video_generation_v1(uuid,uuid,jsonb,integer) from public;
grant usage on schema executive_visuals to executive_visuals_api_login;
grant execute on function executive_visuals.register_video_generation_approval_v1(uuid,uuid,uuid,text,text,jsonb,text,bigint,bigint,text[]) to executive_visuals_api_login;
grant execute on function executive_visuals.get_video_generation_approval_v1(uuid,uuid,uuid) to executive_visuals_api_login;
grant execute on function executive_visuals.get_video_generation_approval_for_enqueue_v1(uuid,uuid) to executive_visuals_api_login;
grant execute on function executive_visuals.enqueue_approved_video_generation_v1(uuid,uuid,jsonb,integer) to executive_visuals_api_login;

commit;

    or p_quoted_amount_micros is null or p_quoted_amount_micros<1
    or p_budget_ceiling_micros is null or p_budget_ceiling_micros<p_quoted_amount_micros
    or p_shot_hashes is null or pg_catalog.cardinality(p_shot_hashes)<>pg_catalog.jsonb_array_length(p_snapshot->'shots') then
   raise exception 'VIDEO_APPROVAL_ARGUMENTS_INVALID' using errcode='22023';
 end if;
 select pg_catalog.sum((x.value->>'estimatedCostMicros')::bigint) into v_total
 from pg_catalog.jsonb_array_elements(p_snapshot->'shots') x(value);
 if v_total is distinct from p_quoted_amount_micros then
   raise exception 'VIDEO_APPROVAL_SHOT_TOTAL_MISMATCH' using errcode='22023';
 end if;
 for v_index in 0..pg_catalog.jsonb_array_length(p_snapshot->'shots')-1 loop
   v_item:=p_snapshot->'shots'->v_index;
   v_hash:=p_shot_hashes[v_index+1];
   if pg_catalog.jsonb_typeof(v_item)<>'object'
      or coalesce(v_item->>'provider','')=''
      or coalesce(v_item->>'model','')=''
      or coalesce(v_item->>'estimatedCostMicros','') !~ '^[1-9][0-9]*$'
      or v_hash !~ '^[a-f0-9]{64}$'
      or ((v_item->>'approvedMaxAmountMicros') is not null and
          ((v_item->>'approvedMaxAmountMicros') !~ '^[1-9][0-9]*$' or
           (v_item->>'approvedMaxAmountMicros')::bigint < (v_item->>'estimatedCostMicros')::bigint)) then
     raise exception 'VIDEO_APPROVAL_SHOT_INVALID' using errcode='22023';
   end if;
   if ((v_item->>'approvedMaxAmountMicros')::bigint) > p_budget_ceiling_micros then
     raise exception 'VIDEO_APPROVAL_SHOT_EXCEEDS_BUDGET' using errcode='22023';
   end if;
 end loop;

 insert into executive_visuals.video_generation_approvals(
   id,owner_id,project_id,idempotency_key,request_hash,snapshot_json,currency,
   quoted_amount_micros,budget_ceiling_micros
 ) values(p_id,p_owner_id,p_project_id,p_idempotency_key,p_request_hash,p_snapshot,p_currency,
          p_quoted_amount_micros,p_budget_ceiling_micros)
 on conflict do nothing;

 select * into v_approval
 from executive_visuals.video_generation_approvals a
 where a.id=p_id and a.owner_id=p_owner_id and a.project_id=p_project_id
 for update;
 if not found or v_approval.idempotency_key is distinct from p_idempotency_key
    or v_approval.request_hash is distinct from p_request_hash
    or v_approval.snapshot_json is distinct from p_snapshot
    or v_approval.currency is distinct from p_currency
    or v_approval.quoted_amount_micros is distinct from p_quoted_amount_micros
    or v_approval.budget_ceiling_micros is distinct from p_budget_ceiling_micros then
   raise exception 'VIDEO_APPROVAL_IDEMPOTENCY_CONFLICT' using errcode='23505';
 end if;

 for v_index in 0..pg_catalog.jsonb_array_length(p_snapshot->'shots')-1 loop
   v_item:=p_snapshot->'shots'->v_index;
   v_hash:=p_shot_hashes[v_index+1];
   insert into executive_visuals.video_generation_approval_shots(
     approval_id,shot_index,owner_id,project_id,provider,model,request_hash,estimated_cost_micros
   ) values(p_id,v_index,p_owner_id,p_project_id,v_item->>'provider',v_item->>'model',v_hash,
            (v_item->>'estimatedCostMicros')::bigint)
   on conflict(approval_id,shot_index) do nothing;
   select * into v_shot from executive_visuals.video_generation_approval_shots s
   where s.approval_id=p_id and s.shot_index=v_index and s.owner_id=p_owner_id
   for update;
   if not found or v_shot.project_id is distinct from p_project_id
      or v_shot.provider is distinct from v_item->>'provider'
      or v_shot.model is distinct from v_item->>'model'
      or v_shot.request_hash is distinct from v_hash
      or v_shot.estimated_cost_micros is distinct from (v_item->>'estimatedCostMicros')::bigint then
     raise exception 'VIDEO_APPROVAL_SHOT_IDEMPOTENCY_CONFLICT' using errcode='23505';
   end if;
 end loop;
 return query select v_approval.id,v_approval.owner_id,v_approval.project_id,v_approval.request_hash,
   v_approval.snapshot_json,v_approval.currency,v_approval.quoted_amount_micros,
   v_approval.budget_ceiling_micros,v_approval.status;
end
$function$;

create or replace function executive_visuals.get_video_generation_approval_v1(
 p_id uuid,p_owner_id uuid,p_project_id uuid
) returns table(
 id uuid,owner_id uuid,project_id uuid,request_hash text,snapshot_json jsonb,currency text,
 quoted_amount_micros bigint,budget_ceiling_micros bigint,status text
)
language sql security definer set search_path=''
as $function$
 select a.id,a.owner_id,a.project_id,a.request_hash,a.snapshot_json,a.currency,
        a.quoted_amount_micros,a.budget_ceiling_micros,a.status
 from executive_visuals.video_generation_approvals a
 where a.id=p_id and a.owner_id=p_owner_id and a.project_id=p_project_id
 limit 1
$function$;

create or replace function executive_visuals.get_video_generation_approval_for_enqueue_v1(
 p_id uuid,p_owner_id uuid
) returns table(approval jsonb,shots jsonb)
language sql security definer set search_path=''
as $function$
 select pg_catalog.to_jsonb(a),
        coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
          'approval_id',s.approval_id,'shot_index',s.shot_index,'owner_id',s.owner_id,
          'project_id',s.project_id,'provider',s.provider,'model',s.model,
          'request_hash',s.request_hash,'estimated_cost_micros',s.estimated_cost_micros,
          'reserved_credits',s.reserved_credits,'budget_approval_id',s.budget_approval_id,
          'job_id',s.job_id
        ) order by s.shot_index),'[]'::jsonb)
 from executive_visuals.video_generation_approvals a
 left join executive_visuals.video_generation_approval_shots s
   on s.approval_id=a.id and s.owner_id=a.owner_id
 where a.id=p_id and a.owner_id=p_owner_id
 group by a.id
$function$;

create or replace function executive_visuals.enqueue_approved_video_generation_v1(
 p_id uuid,p_owner_id uuid,p_shot_reservations jsonb,p_budget_ttl_seconds integer default 900
) returns jsonb
language plpgsql security definer set search_path=''
as $function$
declare
 v_approval executive_visuals.video_generation_approvals%rowtype;
 v_shot executive_visuals.video_generation_approval_shots%rowtype;
 v_item jsonb; v_reservation jsonb; v_index integer; v_count integer;
 v_approved_max bigint; v_reserved_credits bigint; v_budget_id uuid;
 v_input jsonb; v_enqueue record; v_receipts jsonb:='[]'::jsonb;
begin
 if p_id is null or p_owner_id is null or p_shot_reservations is null
    or pg_catalog.jsonb_typeof(p_shot_reservations)<>'array'
    or p_budget_ttl_seconds is null or p_budget_ttl_seconds not between 60 and 3600 then
   raise exception 'VIDEO_APPROVAL_ENQUEUE_ARGUMENTS_INVALID' using errcode='22023';
 end if;
 select * into v_approval from executive_visuals.video_generation_approvals a
 where a.id=p_id and a.owner_id=p_owner_id for update;
 if not found then raise exception 'VIDEO_APPROVAL_NOT_FOUND' using errcode='P0002'; end if;
 select pg_catalog.count(*) into v_count from executive_visuals.video_generation_approval_shots s
 where s.approval_id=p_id and s.owner_id=p_owner_id;
 if v_count<>pg_catalog.jsonb_array_length(v_approval.snapshot_json->'shots')
    or v_count<>pg_catalog.jsonb_array_length(p_shot_reservations) then
   raise exception 'VIDEO_APPROVAL_SNAPSHOT_INVALID' using errcode='22023';
 end if;

 for v_shot in
   select s.* from executive_visuals.video_generation_approval_shots s
   where s.approval_id=p_id and s.owner_id=p_owner_id
   order by s.shot_index for update
 loop
   v_index:=v_shot.shot_index;
   v_item:=v_approval.snapshot_json->'shots'->v_index;
   v_reservation:=p_shot_reservations->v_index;
   if pg_catalog.jsonb_typeof(v_item)<>'object'
      or pg_catalog.jsonb_typeof(v_reservation)<>'object'
      or (v_reservation->>'shotIndex')::integer<>v_index
      or v_reservation->>'requestHash' is distinct from v_shot.request_hash
      or v_item->>'provider' is distinct from v_shot.provider
      or v_item->>'model' is distinct from v_shot.model
      or (v_item->>'estimatedCostMicros')::bigint is distinct from v_shot.estimated_cost_micros
      or coalesce(v_reservation->>'reservedCredits','') !~ '^[1-9][0-9]*$' then
     raise exception 'VIDEO_APPROVAL_SNAPSHOT_MISMATCH' using errcode='22023';
   end if;
   v_approved_max:=coalesce(nullif(v_item->>'approvedMaxAmountMicros','')::bigint,v_shot.estimated_cost_micros);
   if v_approved_max<v_shot.estimated_cost_micros or v_approved_max>v_approval.budget_ceiling_micros then
     raise exception 'VIDEO_APPROVAL_BUDGET_CEILING_INVALID' using errcode='22023';
   end if;
   v_reserved_credits:=(v_reservation->>'reservedCredits')::bigint;
   if v_reserved_credits>100000000 then raise exception 'VIDEO_CUSTOMER_CREDIT_QUOTE_INVALID' using errcode='22023'; end if;

   if v_shot.reserved_credits is null then
     v_budget_id:=pg_catalog.gen_random_uuid();
     insert into executive_visuals.video_generation_budget_approvals(
       id,owner_id,project_id,provider,model,request_hash,currency,approved_max_amount,approval_note,expires_at
     ) values(v_budget_id,p_owner_id,v_approval.project_id,v_shot.provider,v_shot.model,v_shot.request_hash,
       v_approval.currency,v_approved_max::numeric/1000000,
       'Approved production '||p_id::text||' shot '||v_index,
       pg_catalog.clock_timestamp()+pg_catalog.make_interval(secs=>p_budget_ttl_seconds));
     update executive_visuals.video_generation_approval_shots s
       set reserved_credits=v_reserved_credits,budget_approval_id=v_budget_id,updated_at=pg_catalog.clock_timestamp()
       where s.approval_id=p_id and s.shot_index=v_index and s.owner_id=p_owner_id;
   else
     if v_shot.reserved_credits<>v_reserved_credits or v_shot.budget_approval_id is null then
       raise exception 'VIDEO_APPROVAL_RESERVATION_CONFLICT' using errcode='23505';
     end if;
     v_budget_id:=v_shot.budget_approval_id;
   end if;

   v_input:=v_item||pg_catalog.jsonb_build_object(
     'provider',v_shot.provider,'model',v_shot.model,'requestHash',v_shot.request_hash,
     'approvalId',p_id,'approvalRequestHash',v_approval.request_hash,'shotIndex',v_index,
     'estimated_cost',pg_catalog.jsonb_build_object(
       'amount',v_shot.estimated_cost_micros::numeric/1000000,'currency',v_approval.currency));
   select * into v_enqueue from executive_visuals.enqueue_video_generation_job_v1(
     p_owner_id,v_approval.project_id,'video-shot:'||p_id::text||':'||v_index,
     v_input,v_budget_id,v_approved_max::numeric/1000000,v_reserved_credits,2);
   if v_enqueue.job_id is null or v_enqueue.budget_reservation_id is null or v_enqueue.credit_reservation_id is null then
     raise exception 'VIDEO_ENQUEUE_FINANCIAL_RESERVATION_FAILED';
   end if;
   update executive_visuals.video_generation_approval_shots s
     set job_id=v_enqueue.job_id,updated_at=pg_catalog.clock_timestamp()
     where s.approval_id=p_id and s.shot_index=v_index and s.owner_id=p_owner_id
       and (s.job_id is null or s.job_id=v_enqueue.job_id);
   if not found then raise exception 'VIDEO_APPROVAL_JOB_LINK_CONFLICT' using errcode='23505'; end if;
   v_receipts:=v_receipts||pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
     'jobId',v_enqueue.job_id,'shotIndex',v_index,'status',v_enqueue.job_status,
     'idempotentReplay',v_enqueue.idempotent_replay));
 end loop;
 update executive_visuals.video_generation_approvals a
   set status='processing',updated_at=pg_catalog.clock_timestamp()
   where a.id=p_id and a.owner_id=p_owner_id;
 return v_receipts;
end
$function$;

revoke all on function executive_visuals.register_video_generation_approval_v1(uuid,uuid,uuid,text,text,jsonb,text,bigint,bigint,text[]) from public;
revoke all on function executive_visuals.get_video_generation_approval_v1(uuid,uuid,uuid) from public;
revoke all on function executive_visuals.get_video_generation_approval_for_enqueue_v1(uuid,uuid) from public;
revoke all on function executive_visuals.enqueue_approved_video_generation_v1(uuid,uuid,jsonb,integer) from public;
grant usage on schema executive_visuals to executive_visuals_api_login;
grant execute on function executive_visuals.register_video_generation_approval_v1(uuid,uuid,uuid,text,text,jsonb,text,bigint,bigint,text[]) to executive_visuals_api_login;
grant execute on function executive_visuals.get_video_generation_approval_v1(uuid,uuid,uuid) to executive_visuals_api_login;
grant execute on function executive_visuals.get_video_generation_approval_for_enqueue_v1(uuid,uuid) to executive_visuals_api_login;
grant execute on function executive_visuals.enqueue_approved_video_generation_v1(uuid,uuid,jsonb,integer) to executive_visuals_api_login;

commit;

    or p_quoted_amount_micros is null or p_quoted_amount_micros<1
    or p_budget_ceiling_micros is null or p_budget_ceiling_micros<p_quoted_amount_micros
    or p_shot_hashes is null or pg_catalog.cardinality(p_shot_hashes)<>pg_catalog.jsonb_array_length(p_snapshot->'shots') then
   raise exception 'VIDEO_APPROVAL_ARGUMENTS_INVALID' using errcode='22023';
 end if;
 select pg_catalog.sum((x.value->>'estimatedCostMicros')::bigint) into v_total
 from pg_catalog.jsonb_array_elements(p_snapshot->'shots') x(value);
 if v_total is distinct from p_quoted_amount_micros then
   raise exception 'VIDEO_APPROVAL_SHOT_TOTAL_MISMATCH' using errcode='22023';
 end if;
 for v_index in 0..pg_catalog.jsonb_array_length(p_snapshot->'shots')-1 loop
   v_item:=p_snapshot->'shots'->v_index;
   v_hash:=p_shot_hashes[v_index+1];
   if pg_catalog.jsonb_typeof(v_item)<>'object'
      or coalesce(v_item->>'provider','')=''
      or coalesce(v_item->>'model','')=''
      or coalesce(v_item->>'estimatedCostMicros','') !~ '^[1-9][0-9]*$'
       or v_hash is null or v_hash !~ '^[a-f0-9]{64}$'
      or ((v_item->>'approvedMaxAmountMicros') is not null and
          ((v_item->>'approvedMaxAmountMicros') !~ '^[1-9][0-9]*$' or
           (v_item->>'approvedMaxAmountMicros')::bigint < (v_item->>'estimatedCostMicros')::bigint)) then
     raise exception 'VIDEO_APPROVAL_SHOT_INVALID' using errcode='22023';
   end if;
   if coalesce((v_item->>'approvedMaxAmountMicros')::bigint,(v_item->>'estimatedCostMicros')::bigint) > p_budget_ceiling_micros then
     raise exception 'VIDEO_APPROVAL_SHOT_EXCEEDS_BUDGET' using errcode='22023';
   end if;
 end loop;

 insert into executive_visuals.video_generation_approvals(
   id,owner_id,project_id,idempotency_key,request_hash,snapshot_json,currency,
   quoted_amount_micros,budget_ceiling_micros
 ) values(p_id,p_owner_id,p_project_id,p_idempotency_key,p_request_hash,p_snapshot,p_currency,
          p_quoted_amount_micros,p_budget_ceiling_micros)
 on conflict do nothing;

 select * into v_approval
 from executive_visuals.video_generation_approvals a
 where a.id=p_id and a.owner_id=p_owner_id and a.project_id=p_project_id
 for update;
 if not found or v_approval.idempotency_key is distinct from p_idempotency_key
    or v_approval.request_hash is distinct from p_request_hash
    or v_approval.snapshot_json is distinct from p_snapshot
    or v_approval.currency is distinct from p_currency
    or v_approval.quoted_amount_micros is distinct from p_quoted_amount_micros
    or v_approval.budget_ceiling_micros is distinct from p_budget_ceiling_micros then
   raise exception 'VIDEO_APPROVAL_IDEMPOTENCY_CONFLICT' using errcode='23505';
 end if;

 for v_index in 0..pg_catalog.jsonb_array_length(p_snapshot->'shots')-1 loop
   v_item:=p_snapshot->'shots'->v_index;
   v_hash:=p_shot_hashes[v_index+1];
   insert into executive_visuals.video_generation_approval_shots(
     approval_id,shot_index,owner_id,project_id,provider,model,request_hash,estimated_cost_micros
   ) values(p_id,v_index,p_owner_id,p_project_id,v_item->>'provider',v_item->>'model',v_hash,
            (v_item->>'estimatedCostMicros')::bigint)
   on conflict(approval_id,shot_index) do nothing;
   select * into v_shot from executive_visuals.video_generation_approval_shots s
   where s.approval_id=p_id and s.shot_index=v_index and s.owner_id=p_owner_id
   for update;
   if not found or v_shot.project_id is distinct from p_project_id
      or v_shot.provider is distinct from v_item->>'provider'
      or v_shot.model is distinct from v_item->>'model'
      or v_shot.request_hash is distinct from v_hash
      or v_shot.estimated_cost_micros is distinct from (v_item->>'estimatedCostMicros')::bigint then
     raise exception 'VIDEO_APPROVAL_SHOT_IDEMPOTENCY_CONFLICT' using errcode='23505';
   end if;
 end loop;
 return query select v_approval.id,v_approval.owner_id,v_approval.project_id,v_approval.request_hash,
   v_approval.snapshot_json,v_approval.currency,v_approval.quoted_amount_micros,
   v_approval.budget_ceiling_micros,v_approval.status;
end
$function$;

create or replace function executive_visuals.get_video_generation_approval_v1(
 p_id uuid,p_owner_id uuid,p_project_id uuid
) returns table(
 id uuid,owner_id uuid,project_id uuid,request_hash text,snapshot_json jsonb,currency text,
 quoted_amount_micros bigint,budget_ceiling_micros bigint,status text
)
language sql security definer set search_path=''
as $function$
 select a.id,a.owner_id,a.project_id,a.request_hash,a.snapshot_json,a.currency,
        a.quoted_amount_micros,a.budget_ceiling_micros,a.status
 from executive_visuals.video_generation_approvals a
 where a.id=p_id and a.owner_id=p_owner_id and a.project_id=p_project_id
 limit 1
$function$;

create or replace function executive_visuals.get_video_generation_approval_for_enqueue_v1(
 p_id uuid,p_owner_id uuid
) returns table(approval jsonb,shots jsonb)
language sql security definer set search_path=''
as $function$
 select pg_catalog.to_jsonb(a),
        coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
          'approval_id',s.approval_id,'shot_index',s.shot_index,'owner_id',s.owner_id,
          'project_id',s.project_id,'provider',s.provider,'model',s.model,
          'request_hash',s.request_hash,'estimated_cost_micros',s.estimated_cost_micros,
          'reserved_credits',s.reserved_credits,'budget_approval_id',s.budget_approval_id,
          'job_id',s.job_id
        ) order by s.shot_index) filter (where s.approval_id is not null),'[]'::jsonb)
 from executive_visuals.video_generation_approvals a
 left join executive_visuals.video_generation_approval_shots s
   on s.approval_id=a.id and s.owner_id=a.owner_id
 where a.id=p_id and a.owner_id=p_owner_id
 group by a.id
$function$;

create or replace function executive_visuals.enqueue_approved_video_generation_v1(
 p_id uuid,p_owner_id uuid,p_shot_reservations jsonb,p_budget_ttl_seconds integer default 900
) returns jsonb
language plpgsql security definer set search_path=''
as $function$
declare
 v_approval executive_visuals.video_generation_approvals%rowtype;
 v_shot executive_visuals.video_generation_approval_shots%rowtype;
 v_item jsonb; v_reservation jsonb; v_index integer; v_count integer;
 v_approved_max bigint; v_reserved_credits bigint; v_budget_id uuid;
 v_input jsonb; v_enqueue record; v_receipts jsonb:='[]'::jsonb;
begin
 if p_id is null or p_owner_id is null or p_shot_reservations is null
    or pg_catalog.jsonb_typeof(p_shot_reservations)<>'array'
    or p_budget_ttl_seconds is null or p_budget_ttl_seconds not between 30 and 900 then
   raise exception 'VIDEO_APPROVAL_ENQUEUE_ARGUMENTS_INVALID' using errcode='22023';
 end if;
 select * into v_approval from executive_visuals.video_generation_approvals a
 where a.id=p_id and a.owner_id=p_owner_id for update;
 if not found then raise exception 'VIDEO_APPROVAL_NOT_FOUND' using errcode='P0002'; end if;
 select pg_catalog.count(*) into v_count from executive_visuals.video_generation_approval_shots s
 where s.approval_id=p_id and s.owner_id=p_owner_id;
 if v_count<>pg_catalog.jsonb_array_length(v_approval.snapshot_json->'shots')
    or v_count<>pg_catalog.jsonb_array_length(p_shot_reservations) then
   raise exception 'VIDEO_APPROVAL_SNAPSHOT_INVALID' using errcode='22023';
 end if;

 for v_shot in
   select s.* from executive_visuals.video_generation_approval_shots s
   where s.approval_id=p_id and s.owner_id=p_owner_id
   order by s.shot_index for update
 loop
   v_index:=v_shot.shot_index;
   v_item:=v_approval.snapshot_json->'shots'->v_index;
   v_reservation:=p_shot_reservations->v_index;
   if pg_catalog.jsonb_typeof(v_item)<>'object'
      or pg_catalog.jsonb_typeof(v_reservation)<>'object'
      or coalesce(v_reservation->>'shotIndex','') !~ '^(0|[1-9][0-9]*)
      or v_reservation->>'requestHash' is distinct from v_shot.request_hash
      or v_item->>'provider' is distinct from v_shot.provider
      or v_item->>'model' is distinct from v_shot.model
      or (v_item->>'estimatedCostMicros')::bigint is distinct from v_shot.estimated_cost_micros
      or coalesce(v_reservation->>'reservedCredits','') !~ '^[1-9][0-9]*$' then
     raise exception 'VIDEO_APPROVAL_SNAPSHOT_MISMATCH' using errcode='22023';
   end if;
   v_approved_max:=coalesce(nullif(v_item->>'approvedMaxAmountMicros','')::bigint,v_shot.estimated_cost_micros);
   if v_approved_max<v_shot.estimated_cost_micros or v_approved_max>v_approval.budget_ceiling_micros then
     raise exception 'VIDEO_APPROVAL_BUDGET_CEILING_INVALID' using errcode='22023';
   end if;
   v_reserved_credits:=(v_reservation->>'reservedCredits')::bigint;
   if v_reserved_credits>100000000 then raise exception 'VIDEO_CUSTOMER_CREDIT_QUOTE_INVALID' using errcode='22023'; end if;

   if v_shot.reserved_credits is null then
     v_budget_id:=pg_catalog.gen_random_uuid();
     insert into executive_visuals.video_generation_budget_approvals(
       id,owner_id,project_id,provider,model,request_hash,currency,approved_max_amount,approval_note,expires_at
     ) values(v_budget_id,p_owner_id,v_approval.project_id,v_shot.provider,v_shot.model,v_shot.request_hash,
       v_approval.currency,v_approved_max::numeric/1000000,
       'Approved production '||p_id::text||' shot '||v_index,
       pg_catalog.clock_timestamp()+pg_catalog.make_interval(secs=>p_budget_ttl_seconds));
     update executive_visuals.video_generation_approval_shots s
       set reserved_credits=v_reserved_credits,budget_approval_id=v_budget_id,updated_at=pg_catalog.clock_timestamp()
       where s.approval_id=p_id and s.shot_index=v_index and s.owner_id=p_owner_id;
   else
     if v_shot.reserved_credits<>v_reserved_credits or v_shot.budget_approval_id is null then
       raise exception 'VIDEO_APPROVAL_RESERVATION_CONFLICT' using errcode='23505';
     end if;
     v_budget_id:=v_shot.budget_approval_id;
   end if;

   v_input:=v_item||pg_catalog.jsonb_build_object(
     'provider',v_shot.provider,'model',v_shot.model,'requestHash',v_shot.request_hash,
     'approvalId',p_id,'approvalRequestHash',v_approval.request_hash,'shotIndex',v_index,
     'estimated_cost',pg_catalog.jsonb_build_object(
       'amount',v_shot.estimated_cost_micros::numeric/1000000,'currency',v_approval.currency));
   select * into v_enqueue from executive_visuals.enqueue_video_generation_job_v1(
     p_owner_id,v_approval.project_id,'video-shot:'||p_id::text||':'||v_index,
     v_input,v_budget_id,v_approved_max::numeric/1000000,v_reserved_credits,2);
   if v_enqueue.job_id is null or v_enqueue.budget_reservation_id is null or v_enqueue.credit_reservation_id is null then
     raise exception 'VIDEO_ENQUEUE_FINANCIAL_RESERVATION_FAILED';
   end if;
   update executive_visuals.video_generation_approval_shots s
     set job_id=v_enqueue.job_id,updated_at=pg_catalog.clock_timestamp()
     where s.approval_id=p_id and s.shot_index=v_index and s.owner_id=p_owner_id
       and (s.job_id is null or s.job_id=v_enqueue.job_id);
   if not found then raise exception 'VIDEO_APPROVAL_JOB_LINK_CONFLICT' using errcode='23505'; end if;
   v_receipts:=v_receipts||pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
     'jobId',v_enqueue.job_id,'shotIndex',v_index,'status',v_enqueue.job_status,
     'idempotentReplay',v_enqueue.idempotent_replay));
 end loop;
 update executive_visuals.video_generation_approvals a
   set status='processing',updated_at=pg_catalog.clock_timestamp()
   where a.id=p_id and a.owner_id=p_owner_id;
 return v_receipts;
end
$function$;

revoke all on function executive_visuals.register_video_generation_approval_v1(uuid,uuid,uuid,text,text,jsonb,text,bigint,bigint,text[]) from public;
revoke all on function executive_visuals.get_video_generation_approval_v1(uuid,uuid,uuid) from public;
revoke all on function executive_visuals.get_video_generation_approval_for_enqueue_v1(uuid,uuid) from public;
revoke all on function executive_visuals.enqueue_approved_video_generation_v1(uuid,uuid,jsonb,integer) from public;
grant usage on schema executive_visuals to executive_visuals_api_login;
grant execute on function executive_visuals.register_video_generation_approval_v1(uuid,uuid,uuid,text,text,jsonb,text,bigint,bigint,text[]) to executive_visuals_api_login;
grant execute on function executive_visuals.get_video_generation_approval_v1(uuid,uuid,uuid) to executive_visuals_api_login;
grant execute on function executive_visuals.get_video_generation_approval_for_enqueue_v1(uuid,uuid) to executive_visuals_api_login;
grant execute on function executive_visuals.enqueue_approved_video_generation_v1(uuid,uuid,jsonb,integer) to executive_visuals_api_login;

commit;

    or p_quoted_amount_micros is null or p_quoted_amount_micros<1
    or p_budget_ceiling_micros is null or p_budget_ceiling_micros<p_quoted_amount_micros
    or p_shot_hashes is null or pg_catalog.cardinality(p_shot_hashes)<>pg_catalog.jsonb_array_length(p_snapshot->'shots') then
   raise exception 'VIDEO_APPROVAL_ARGUMENTS_INVALID' using errcode='22023';
 end if;
 select pg_catalog.sum((x.value->>'estimatedCostMicros')::bigint) into v_total
 from pg_catalog.jsonb_array_elements(p_snapshot->'shots') x(value);
 if v_total is distinct from p_quoted_amount_micros then
   raise exception 'VIDEO_APPROVAL_SHOT_TOTAL_MISMATCH' using errcode='22023';
 end if;
 for v_index in 0..pg_catalog.jsonb_array_length(p_snapshot->'shots')-1 loop
   v_item:=p_snapshot->'shots'->v_index;
   v_hash:=p_shot_hashes[v_index+1];
   if pg_catalog.jsonb_typeof(v_item)<>'object'
      or coalesce(v_item->>'provider','')=''
      or coalesce(v_item->>'model','')=''
      or coalesce(v_item->>'estimatedCostMicros','') !~ '^[1-9][0-9]*$'
      or v_hash !~ '^[a-f0-9]{64}$'
      or ((v_item->>'approvedMaxAmountMicros') is not null and
          ((v_item->>'approvedMaxAmountMicros') !~ '^[1-9][0-9]*$' or
           (v_item->>'approvedMaxAmountMicros')::bigint < (v_item->>'estimatedCostMicros')::bigint)) then
     raise exception 'VIDEO_APPROVAL_SHOT_INVALID' using errcode='22023';
   end if;
   if ((v_item->>'approvedMaxAmountMicros')::bigint) > p_budget_ceiling_micros then
     raise exception 'VIDEO_APPROVAL_SHOT_EXCEEDS_BUDGET' using errcode='22023';
   end if;
 end loop;

 insert into executive_visuals.video_generation_approvals(
   id,owner_id,project_id,idempotency_key,request_hash,snapshot_json,currency,
   quoted_amount_micros,budget_ceiling_micros
 ) values(p_id,p_owner_id,p_project_id,p_idempotency_key,p_request_hash,p_snapshot,p_currency,
          p_quoted_amount_micros,p_budget_ceiling_micros)
 on conflict do nothing;

 select * into v_approval
 from executive_visuals.video_generation_approvals a
 where a.id=p_id and a.owner_id=p_owner_id and a.project_id=p_project_id
 for update;
 if not found or v_approval.idempotency_key is distinct from p_idempotency_key
    or v_approval.request_hash is distinct from p_request_hash
    or v_approval.snapshot_json is distinct from p_snapshot
    or v_approval.currency is distinct from p_currency
    or v_approval.quoted_amount_micros is distinct from p_quoted_amount_micros
    or v_approval.budget_ceiling_micros is distinct from p_budget_ceiling_micros then
   raise exception 'VIDEO_APPROVAL_IDEMPOTENCY_CONFLICT' using errcode='23505';
 end if;

 for v_index in 0..pg_catalog.jsonb_array_length(p_snapshot->'shots')-1 loop
   v_item:=p_snapshot->'shots'->v_index;
   v_hash:=p_shot_hashes[v_index+1];
   insert into executive_visuals.video_generation_approval_shots(
     approval_id,shot_index,owner_id,project_id,provider,model,request_hash,estimated_cost_micros
   ) values(p_id,v_index,p_owner_id,p_project_id,v_item->>'provider',v_item->>'model',v_hash,
            (v_item->>'estimatedCostMicros')::bigint)
   on conflict(approval_id,shot_index) do nothing;
   select * into v_shot from executive_visuals.video_generation_approval_shots s
   where s.approval_id=p_id and s.shot_index=v_index and s.owner_id=p_owner_id
   for update;
   if not found or v_shot.project_id is distinct from p_project_id
      or v_shot.provider is distinct from v_item->>'provider'
      or v_shot.model is distinct from v_item->>'model'
      or v_shot.request_hash is distinct from v_hash
      or v_shot.estimated_cost_micros is distinct from (v_item->>'estimatedCostMicros')::bigint then
     raise exception 'VIDEO_APPROVAL_SHOT_IDEMPOTENCY_CONFLICT' using errcode='23505';
   end if;
 end loop;
 return query select v_approval.id,v_approval.owner_id,v_approval.project_id,v_approval.request_hash,
   v_approval.snapshot_json,v_approval.currency,v_approval.quoted_amount_micros,
   v_approval.budget_ceiling_micros,v_approval.status;
end
$function$;

create or replace function executive_visuals.get_video_generation_approval_v1(
 p_id uuid,p_owner_id uuid,p_project_id uuid
) returns table(
 id uuid,owner_id uuid,project_id uuid,request_hash text,snapshot_json jsonb,currency text,
 quoted_amount_micros bigint,budget_ceiling_micros bigint,status text
)
language sql security definer set search_path=''
as $function$
 select a.id,a.owner_id,a.project_id,a.request_hash,a.snapshot_json,a.currency,
        a.quoted_amount_micros,a.budget_ceiling_micros,a.status
 from executive_visuals.video_generation_approvals a
 where a.id=p_id and a.owner_id=p_owner_id and a.project_id=p_project_id
 limit 1
$function$;

create or replace function executive_visuals.get_video_generation_approval_for_enqueue_v1(
 p_id uuid,p_owner_id uuid
) returns table(approval jsonb,shots jsonb)
language sql security definer set search_path=''
as $function$
 select pg_catalog.to_jsonb(a),
        coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
          'approval_id',s.approval_id,'shot_index',s.shot_index,'owner_id',s.owner_id,
          'project_id',s.project_id,'provider',s.provider,'model',s.model,
          'request_hash',s.request_hash,'estimated_cost_micros',s.estimated_cost_micros,
          'reserved_credits',s.reserved_credits,'budget_approval_id',s.budget_approval_id,
          'job_id',s.job_id
        ) order by s.shot_index),'[]'::jsonb)
 from executive_visuals.video_generation_approvals a
 left join executive_visuals.video_generation_approval_shots s
   on s.approval_id=a.id and s.owner_id=a.owner_id
 where a.id=p_id and a.owner_id=p_owner_id
 group by a.id
$function$;

create or replace function executive_visuals.enqueue_approved_video_generation_v1(
 p_id uuid,p_owner_id uuid,p_shot_reservations jsonb,p_budget_ttl_seconds integer default 900
) returns jsonb
language plpgsql security definer set search_path=''
as $function$
declare
 v_approval executive_visuals.video_generation_approvals%rowtype;
 v_shot executive_visuals.video_generation_approval_shots%rowtype;
 v_item jsonb; v_reservation jsonb; v_index integer; v_count integer;
 v_approved_max bigint; v_reserved_credits bigint; v_budget_id uuid;
 v_input jsonb; v_enqueue record; v_receipts jsonb:='[]'::jsonb;
begin
 if p_id is null or p_owner_id is null or p_shot_reservations is null
    or pg_catalog.jsonb_typeof(p_shot_reservations)<>'array'
    or p_budget_ttl_seconds is null or p_budget_ttl_seconds not between 60 and 3600 then
   raise exception 'VIDEO_APPROVAL_ENQUEUE_ARGUMENTS_INVALID' using errcode='22023';
 end if;
 select * into v_approval from executive_visuals.video_generation_approvals a
 where a.id=p_id and a.owner_id=p_owner_id for update;
 if not found then raise exception 'VIDEO_APPROVAL_NOT_FOUND' using errcode='P0002'; end if;
 select pg_catalog.count(*) into v_count from executive_visuals.video_generation_approval_shots s
 where s.approval_id=p_id and s.owner_id=p_owner_id;
 if v_count<>pg_catalog.jsonb_array_length(v_approval.snapshot_json->'shots')
    or v_count<>pg_catalog.jsonb_array_length(p_shot_reservations) then
   raise exception 'VIDEO_APPROVAL_SNAPSHOT_INVALID' using errcode='22023';
 end if;

 for v_shot in
   select s.* from executive_visuals.video_generation_approval_shots s
   where s.approval_id=p_id and s.owner_id=p_owner_id
   order by s.shot_index for update
 loop
   v_index:=v_shot.shot_index;
   v_item:=v_approval.snapshot_json->'shots'->v_index;
   v_reservation:=p_shot_reservations->v_index;
   if pg_catalog.jsonb_typeof(v_item)<>'object'
      or pg_catalog.jsonb_typeof(v_reservation)<>'object'
      or (v_reservation->>'shotIndex')::integer<>v_index
      or v_reservation->>'requestHash' is distinct from v_shot.request_hash
      or v_item->>'provider' is distinct from v_shot.provider
      or v_item->>'model' is distinct from v_shot.model
      or (v_item->>'estimatedCostMicros')::bigint is distinct from v_shot.estimated_cost_micros
      or coalesce(v_reservation->>'reservedCredits','') !~ '^[1-9][0-9]*$' then
     raise exception 'VIDEO_APPROVAL_SNAPSHOT_MISMATCH' using errcode='22023';
   end if;
   v_approved_max:=coalesce(nullif(v_item->>'approvedMaxAmountMicros','')::bigint,v_shot.estimated_cost_micros);
   if v_approved_max<v_shot.estimated_cost_micros or v_approved_max>v_approval.budget_ceiling_micros then
     raise exception 'VIDEO_APPROVAL_BUDGET_CEILING_INVALID' using errcode='22023';
   end if;
   v_reserved_credits:=(v_reservation->>'reservedCredits')::bigint;
   if v_reserved_credits>100000000 then raise exception 'VIDEO_CUSTOMER_CREDIT_QUOTE_INVALID' using errcode='22023'; end if;

   if v_shot.reserved_credits is null then
     v_budget_id:=pg_catalog.gen_random_uuid();
     insert into executive_visuals.video_generation_budget_approvals(
       id,owner_id,project_id,provider,model,request_hash,currency,approved_max_amount,approval_note,expires_at
     ) values(v_budget_id,p_owner_id,v_approval.project_id,v_shot.provider,v_shot.model,v_shot.request_hash,
       v_approval.currency,v_approved_max::numeric/1000000,
       'Approved production '||p_id::text||' shot '||v_index,
       pg_catalog.clock_timestamp()+pg_catalog.make_interval(secs=>p_budget_ttl_seconds));
     update executive_visuals.video_generation_approval_shots s
       set reserved_credits=v_reserved_credits,budget_approval_id=v_budget_id,updated_at=pg_catalog.clock_timestamp()
       where s.approval_id=p_id and s.shot_index=v_index and s.owner_id=p_owner_id;
   else
     if v_shot.reserved_credits<>v_reserved_credits or v_shot.budget_approval_id is null then
       raise exception 'VIDEO_APPROVAL_RESERVATION_CONFLICT' using errcode='23505';
     end if;
     v_budget_id:=v_shot.budget_approval_id;
   end if;

   v_input:=v_item||pg_catalog.jsonb_build_object(
     'provider',v_shot.provider,'model',v_shot.model,'requestHash',v_shot.request_hash,
     'approvalId',p_id,'approvalRequestHash',v_approval.request_hash,'shotIndex',v_index,
     'estimated_cost',pg_catalog.jsonb_build_object(
       'amount',v_shot.estimated_cost_micros::numeric/1000000,'currency',v_approval.currency));
   select * into v_enqueue from executive_visuals.enqueue_video_generation_job_v1(
     p_owner_id,v_approval.project_id,'video-shot:'||p_id::text||':'||v_index,
     v_input,v_budget_id,v_approved_max::numeric/1000000,v_reserved_credits,2);
   if v_enqueue.job_id is null or v_enqueue.budget_reservation_id is null or v_enqueue.credit_reservation_id is null then
     raise exception 'VIDEO_ENQUEUE_FINANCIAL_RESERVATION_FAILED';
   end if;
   update executive_visuals.video_generation_approval_shots s
     set job_id=v_enqueue.job_id,updated_at=pg_catalog.clock_timestamp()
     where s.approval_id=p_id and s.shot_index=v_index and s.owner_id=p_owner_id
       and (s.job_id is null or s.job_id=v_enqueue.job_id);
   if not found then raise exception 'VIDEO_APPROVAL_JOB_LINK_CONFLICT' using errcode='23505'; end if;
   v_receipts:=v_receipts||pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
     'jobId',v_enqueue.job_id,'shotIndex',v_index,'status',v_enqueue.job_status,
     'idempotentReplay',v_enqueue.idempotent_replay));
 end loop;
 update executive_visuals.video_generation_approvals a
   set status='processing',updated_at=pg_catalog.clock_timestamp()
   where a.id=p_id and a.owner_id=p_owner_id;
 return v_receipts;
end
$function$;

revoke all on function executive_visuals.register_video_generation_approval_v1(uuid,uuid,uuid,text,text,jsonb,text,bigint,bigint,text[]) from public;
revoke all on function executive_visuals.get_video_generation_approval_v1(uuid,uuid,uuid) from public;
revoke all on function executive_visuals.get_video_generation_approval_for_enqueue_v1(uuid,uuid) from public;
revoke all on function executive_visuals.enqueue_approved_video_generation_v1(uuid,uuid,jsonb,integer) from public;
grant usage on schema executive_visuals to executive_visuals_api_login;
grant execute on function executive_visuals.register_video_generation_approval_v1(uuid,uuid,uuid,text,text,jsonb,text,bigint,bigint,text[]) to executive_visuals_api_login;
grant execute on function executive_visuals.get_video_generation_approval_v1(uuid,uuid,uuid) to executive_visuals_api_login;
grant execute on function executive_visuals.get_video_generation_approval_for_enqueue_v1(uuid,uuid) to executive_visuals_api_login;
grant execute on function executive_visuals.enqueue_approved_video_generation_v1(uuid,uuid,jsonb,integer) to executive_visuals_api_login;

commit;

      or ((v_item->>'approvedMaxAmountMicros') is not null and
          ((v_item->>'approvedMaxAmountMicros') !~ '^[1-9][0-9]*$' or
           (v_item->>'approvedMaxAmountMicros')::bigint < (v_item->>'estimatedCostMicros')::bigint)) then
     raise exception 'VIDEO_APPROVAL_SHOT_INVALID' using errcode='22023';
   end if;
   if ((v_item->>'approvedMaxAmountMicros')::bigint) > p_budget_ceiling_micros then
     raise exception 'VIDEO_APPROVAL_SHOT_EXCEEDS_BUDGET' using errcode='22023';
   end if;
 end loop;

 insert into executive_visuals.video_generation_approvals(
   id,owner_id,project_id,idempotency_key,request_hash,snapshot_json,currency,
   quoted_amount_micros,budget_ceiling_micros
 ) values(p_id,p_owner_id,p_project_id,p_idempotency_key,p_request_hash,p_snapshot,p_currency,
          p_quoted_amount_micros,p_budget_ceiling_micros)
 on conflict do nothing;

 select * into v_approval
 from executive_visuals.video_generation_approvals a
 where a.id=p_id and a.owner_id=p_owner_id and a.project_id=p_project_id
 for update;
 if not found or v_approval.idempotency_key is distinct from p_idempotency_key
    or v_approval.request_hash is distinct from p_request_hash
    or v_approval.snapshot_json is distinct from p_snapshot
    or v_approval.currency is distinct from p_currency
    or v_approval.quoted_amount_micros is distinct from p_quoted_amount_micros
    or v_approval.budget_ceiling_micros is distinct from p_budget_ceiling_micros then
   raise exception 'VIDEO_APPROVAL_IDEMPOTENCY_CONFLICT' using errcode='23505';
 end if;

 for v_index in 0..pg_catalog.jsonb_array_length(p_snapshot->'shots')-1 loop
   v_item:=p_snapshot->'shots'->v_index;
   v_hash:=p_shot_hashes[v_index+1];
   insert into executive_visuals.video_generation_approval_shots(
     approval_id,shot_index,owner_id,project_id,provider,model,request_hash,estimated_cost_micros
   ) values(p_id,v_index,p_owner_id,p_project_id,v_item->>'provider',v_item->>'model',v_hash,
            (v_item->>'estimatedCostMicros')::bigint)
   on conflict(approval_id,shot_index) do nothing;
   select * into v_shot from executive_visuals.video_generation_approval_shots s
   where s.approval_id=p_id and s.shot_index=v_index and s.owner_id=p_owner_id
   for update;
   if not found or v_shot.project_id is distinct from p_project_id
      or v_shot.provider is distinct from v_item->>'provider'
      or v_shot.model is distinct from v_item->>'model'
      or v_shot.request_hash is distinct from v_hash
      or v_shot.estimated_cost_micros is distinct from (v_item->>'estimatedCostMicros')::bigint then
     raise exception 'VIDEO_APPROVAL_SHOT_IDEMPOTENCY_CONFLICT' using errcode='23505';
   end if;
 end loop;
 return query select v_approval.id,v_approval.owner_id,v_approval.project_id,v_approval.request_hash,
   v_approval.snapshot_json,v_approval.currency,v_approval.quoted_amount_micros,
   v_approval.budget_ceiling_micros,v_approval.status;
end
$function$;

create or replace function executive_visuals.get_video_generation_approval_v1(
 p_id uuid,p_owner_id uuid,p_project_id uuid
) returns table(
 id uuid,owner_id uuid,project_id uuid,request_hash text,snapshot_json jsonb,currency text,
 quoted_amount_micros bigint,budget_ceiling_micros bigint,status text
)
language sql security definer set search_path=''
as $function$
 select a.id,a.owner_id,a.project_id,a.request_hash,a.snapshot_json,a.currency,
        a.quoted_amount_micros,a.budget_ceiling_micros,a.status
 from executive_visuals.video_generation_approvals a
 where a.id=p_id and a.owner_id=p_owner_id and a.project_id=p_project_id
 limit 1
$function$;

create or replace function executive_visuals.get_video_generation_approval_for_enqueue_v1(
 p_id uuid,p_owner_id uuid
) returns table(approval jsonb,shots jsonb)
language sql security definer set search_path=''
as $function$
 select pg_catalog.to_jsonb(a),
        coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
          'approval_id',s.approval_id,'shot_index',s.shot_index,'owner_id',s.owner_id,
          'project_id',s.project_id,'provider',s.provider,'model',s.model,
          'request_hash',s.request_hash,'estimated_cost_micros',s.estimated_cost_micros,
          'reserved_credits',s.reserved_credits,'budget_approval_id',s.budget_approval_id,
          'job_id',s.job_id
        ) order by s.shot_index),'[]'::jsonb)
 from executive_visuals.video_generation_approvals a
 left join executive_visuals.video_generation_approval_shots s
   on s.approval_id=a.id and s.owner_id=a.owner_id
 where a.id=p_id and a.owner_id=p_owner_id
 group by a.id
$function$;

create or replace function executive_visuals.enqueue_approved_video_generation_v1(
 p_id uuid,p_owner_id uuid,p_shot_reservations jsonb,p_budget_ttl_seconds integer default 900
) returns jsonb
language plpgsql security definer set search_path=''
as $function$
declare
 v_approval executive_visuals.video_generation_approvals%rowtype;
 v_shot executive_visuals.video_generation_approval_shots%rowtype;
 v_item jsonb; v_reservation jsonb; v_index integer; v_count integer;
 v_approved_max bigint; v_reserved_credits bigint; v_budget_id uuid;
 v_input jsonb; v_enqueue record; v_receipts jsonb:='[]'::jsonb;
begin
 if p_id is null or p_owner_id is null or p_shot_reservations is null
    or pg_catalog.jsonb_typeof(p_shot_reservations)<>'array'
    or p_budget_ttl_seconds is null or p_budget_ttl_seconds not between 60 and 3600 then
   raise exception 'VIDEO_APPROVAL_ENQUEUE_ARGUMENTS_INVALID' using errcode='22023';
 end if;
 select * into v_approval from executive_visuals.video_generation_approvals a
 where a.id=p_id and a.owner_id=p_owner_id for update;
 if not found then raise exception 'VIDEO_APPROVAL_NOT_FOUND' using errcode='P0002'; end if;
 select pg_catalog.count(*) into v_count from executive_visuals.video_generation_approval_shots s
 where s.approval_id=p_id and s.owner_id=p_owner_id;
 if v_count<>pg_catalog.jsonb_array_length(v_approval.snapshot_json->'shots')
    or v_count<>pg_catalog.jsonb_array_length(p_shot_reservations) then
   raise exception 'VIDEO_APPROVAL_SNAPSHOT_INVALID' using errcode='22023';
 end if;

 for v_shot in
   select s.* from executive_visuals.video_generation_approval_shots s
   where s.approval_id=p_id and s.owner_id=p_owner_id
   order by s.shot_index for update
 loop
   v_index:=v_shot.shot_index;
   v_item:=v_approval.snapshot_json->'shots'->v_index;
   v_reservation:=p_shot_reservations->v_index;
   if pg_catalog.jsonb_typeof(v_item)<>'object'
      or pg_catalog.jsonb_typeof(v_reservation)<>'object'
      or (v_reservation->>'shotIndex')::integer<>v_index
      or v_reservation->>'requestHash' is distinct from v_shot.request_hash
      or v_item->>'provider' is distinct from v_shot.provider
      or v_item->>'model' is distinct from v_shot.model
      or (v_item->>'estimatedCostMicros')::bigint is distinct from v_shot.estimated_cost_micros
      or coalesce(v_reservation->>'reservedCredits','') !~ '^[1-9][0-9]*$' then
     raise exception 'VIDEO_APPROVAL_SNAPSHOT_MISMATCH' using errcode='22023';
   end if;
   v_approved_max:=coalesce(nullif(v_item->>'approvedMaxAmountMicros','')::bigint,v_shot.estimated_cost_micros);
   if v_approved_max<v_shot.estimated_cost_micros or v_approved_max>v_approval.budget_ceiling_micros then
     raise exception 'VIDEO_APPROVAL_BUDGET_CEILING_INVALID' using errcode='22023';
   end if;
   v_reserved_credits:=(v_reservation->>'reservedCredits')::bigint;
   if v_reserved_credits>100000000 then raise exception 'VIDEO_CUSTOMER_CREDIT_QUOTE_INVALID' using errcode='22023'; end if;

   if v_shot.reserved_credits is null then
     v_budget_id:=pg_catalog.gen_random_uuid();
     insert into executive_visuals.video_generation_budget_approvals(
       id,owner_id,project_id,provider,model,request_hash,currency,approved_max_amount,approval_note,expires_at
     ) values(v_budget_id,p_owner_id,v_approval.project_id,v_shot.provider,v_shot.model,v_shot.request_hash,
       v_approval.currency,v_approved_max::numeric/1000000,
       'Approved production '||p_id::text||' shot '||v_index,
       pg_catalog.clock_timestamp()+pg_catalog.make_interval(secs=>p_budget_ttl_seconds));
     update executive_visuals.video_generation_approval_shots s
       set reserved_credits=v_reserved_credits,budget_approval_id=v_budget_id,updated_at=pg_catalog.clock_timestamp()
       where s.approval_id=p_id and s.shot_index=v_index and s.owner_id=p_owner_id;
   else
     if v_shot.reserved_credits<>v_reserved_credits or v_shot.budget_approval_id is null then
       raise exception 'VIDEO_APPROVAL_RESERVATION_CONFLICT' using errcode='23505';
     end if;
     v_budget_id:=v_shot.budget_approval_id;
   end if;

   v_input:=v_item||pg_catalog.jsonb_build_object(
     'provider',v_shot.provider,'model',v_shot.model,'requestHash',v_shot.request_hash,
     'approvalId',p_id,'approvalRequestHash',v_approval.request_hash,'shotIndex',v_index,
     'estimated_cost',pg_catalog.jsonb_build_object(
       'amount',v_shot.estimated_cost_micros::numeric/1000000,'currency',v_approval.currency));
   select * into v_enqueue from executive_visuals.enqueue_video_generation_job_v1(
     p_owner_id,v_approval.project_id,'video-shot:'||p_id::text||':'||v_index,
     v_input,v_budget_id,v_approved_max::numeric/1000000,v_reserved_credits,2);
   if v_enqueue.job_id is null or v_enqueue.budget_reservation_id is null or v_enqueue.credit_reservation_id is null then
     raise exception 'VIDEO_ENQUEUE_FINANCIAL_RESERVATION_FAILED';
   end if;
   update executive_visuals.video_generation_approval_shots s
     set job_id=v_enqueue.job_id,updated_at=pg_catalog.clock_timestamp()
     where s.approval_id=p_id and s.shot_index=v_index and s.owner_id=p_owner_id
       and (s.job_id is null or s.job_id=v_enqueue.job_id);
   if not found then raise exception 'VIDEO_APPROVAL_JOB_LINK_CONFLICT' using errcode='23505'; end if;
   v_receipts:=v_receipts||pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
     'jobId',v_enqueue.job_id,'shotIndex',v_index,'status',v_enqueue.job_status,
     'idempotentReplay',v_enqueue.idempotent_replay));
 end loop;
 update executive_visuals.video_generation_approvals a
   set status='processing',updated_at=pg_catalog.clock_timestamp()
   where a.id=p_id and a.owner_id=p_owner_id;
 return v_receipts;
end
$function$;

revoke all on function executive_visuals.register_video_generation_approval_v1(uuid,uuid,uuid,text,text,jsonb,text,bigint,bigint,text[]) from public;
revoke all on function executive_visuals.get_video_generation_approval_v1(uuid,uuid,uuid) from public;
revoke all on function executive_visuals.get_video_generation_approval_for_enqueue_v1(uuid,uuid) from public;
revoke all on function executive_visuals.enqueue_approved_video_generation_v1(uuid,uuid,jsonb,integer) from public;
grant usage on schema executive_visuals to executive_visuals_api_login;
grant execute on function executive_visuals.register_video_generation_approval_v1(uuid,uuid,uuid,text,text,jsonb,text,bigint,bigint,text[]) to executive_visuals_api_login;
grant execute on function executive_visuals.get_video_generation_approval_v1(uuid,uuid,uuid) to executive_visuals_api_login;
grant execute on function executive_visuals.get_video_generation_approval_for_enqueue_v1(uuid,uuid) to executive_visuals_api_login;
grant execute on function executive_visuals.enqueue_approved_video_generation_v1(uuid,uuid,jsonb,integer) to executive_visuals_api_login;

commit;

    or p_quoted_amount_micros is null or p_quoted_amount_micros<1
    or p_budget_ceiling_micros is null or p_budget_ceiling_micros<p_quoted_amount_micros
    or p_shot_hashes is null or pg_catalog.cardinality(p_shot_hashes)<>pg_catalog.jsonb_array_length(p_snapshot->'shots') then
   raise exception 'VIDEO_APPROVAL_ARGUMENTS_INVALID' using errcode='22023';
 end if;
 select pg_catalog.sum((x.value->>'estimatedCostMicros')::bigint) into v_total
 from pg_catalog.jsonb_array_elements(p_snapshot->'shots') x(value);
 if v_total is distinct from p_quoted_amount_micros then
   raise exception 'VIDEO_APPROVAL_SHOT_TOTAL_MISMATCH' using errcode='22023';
 end if;
 for v_index in 0..pg_catalog.jsonb_array_length(p_snapshot->'shots')-1 loop
   v_item:=p_snapshot->'shots'->v_index;
   v_hash:=p_shot_hashes[v_index+1];
   if pg_catalog.jsonb_typeof(v_item)<>'object'
      or coalesce(v_item->>'provider','')=''
      or coalesce(v_item->>'model','')=''
      or coalesce(v_item->>'estimatedCostMicros','') !~ '^[1-9][0-9]*$'
      or v_hash !~ '^[a-f0-9]{64}$'
      or ((v_item->>'approvedMaxAmountMicros') is not null and
          ((v_item->>'approvedMaxAmountMicros') !~ '^[1-9][0-9]*$' or
           (v_item->>'approvedMaxAmountMicros')::bigint < (v_item->>'estimatedCostMicros')::bigint)) then
     raise exception 'VIDEO_APPROVAL_SHOT_INVALID' using errcode='22023';
   end if;
   if ((v_item->>'approvedMaxAmountMicros')::bigint) > p_budget_ceiling_micros then
     raise exception 'VIDEO_APPROVAL_SHOT_EXCEEDS_BUDGET' using errcode='22023';
   end if;
 end loop;

 insert into executive_visuals.video_generation_approvals(
   id,owner_id,project_id,idempotency_key,request_hash,snapshot_json,currency,
   quoted_amount_micros,budget_ceiling_micros
 ) values(p_id,p_owner_id,p_project_id,p_idempotency_key,p_request_hash,p_snapshot,p_currency,
          p_quoted_amount_micros,p_budget_ceiling_micros)
 on conflict do nothing;

 select * into v_approval
 from executive_visuals.video_generation_approvals a
 where a.id=p_id and a.owner_id=p_owner_id and a.project_id=p_project_id
 for update;
 if not found or v_approval.idempotency_key is distinct from p_idempotency_key
    or v_approval.request_hash is distinct from p_request_hash
    or v_approval.snapshot_json is distinct from p_snapshot
    or v_approval.currency is distinct from p_currency
    or v_approval.quoted_amount_micros is distinct from p_quoted_amount_micros
    or v_approval.budget_ceiling_micros is distinct from p_budget_ceiling_micros then
   raise exception 'VIDEO_APPROVAL_IDEMPOTENCY_CONFLICT' using errcode='23505';
 end if;

 for v_index in 0..pg_catalog.jsonb_array_length(p_snapshot->'shots')-1 loop
   v_item:=p_snapshot->'shots'->v_index;
   v_hash:=p_shot_hashes[v_index+1];
   insert into executive_visuals.video_generation_approval_shots(
     approval_id,shot_index,owner_id,project_id,provider,model,request_hash,estimated_cost_micros
   ) values(p_id,v_index,p_owner_id,p_project_id,v_item->>'provider',v_item->>'model',v_hash,
            (v_item->>'estimatedCostMicros')::bigint)
   on conflict(approval_id,shot_index) do nothing;
   select * into v_shot from executive_visuals.video_generation_approval_shots s
   where s.approval_id=p_id and s.shot_index=v_index and s.owner_id=p_owner_id
   for update;
   if not found or v_shot.project_id is distinct from p_project_id
      or v_shot.provider is distinct from v_item->>'provider'
      or v_shot.model is distinct from v_item->>'model'
      or v_shot.request_hash is distinct from v_hash
      or v_shot.estimated_cost_micros is distinct from (v_item->>'estimatedCostMicros')::bigint then
     raise exception 'VIDEO_APPROVAL_SHOT_IDEMPOTENCY_CONFLICT' using errcode='23505';
   end if;
 end loop;
 return query select v_approval.id,v_approval.owner_id,v_approval.project_id,v_approval.request_hash,
   v_approval.snapshot_json,v_approval.currency,v_approval.quoted_amount_micros,
   v_approval.budget_ceiling_micros,v_approval.status;
end
$function$;

create or replace function executive_visuals.get_video_generation_approval_v1(
 p_id uuid,p_owner_id uuid,p_project_id uuid
) returns table(
 id uuid,owner_id uuid,project_id uuid,request_hash text,snapshot_json jsonb,currency text,
 quoted_amount_micros bigint,budget_ceiling_micros bigint,status text
)
language sql security definer set search_path=''
as $function$
 select a.id,a.owner_id,a.project_id,a.request_hash,a.snapshot_json,a.currency,
        a.quoted_amount_micros,a.budget_ceiling_micros,a.status
 from executive_visuals.video_generation_approvals a
 where a.id=p_id and a.owner_id=p_owner_id and a.project_id=p_project_id
 limit 1
$function$;

create or replace function executive_visuals.get_video_generation_approval_for_enqueue_v1(
 p_id uuid,p_owner_id uuid
) returns table(approval jsonb,shots jsonb)
language sql security definer set search_path=''
as $function$
 select pg_catalog.to_jsonb(a),
        coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
          'approval_id',s.approval_id,'shot_index',s.shot_index,'owner_id',s.owner_id,
          'project_id',s.project_id,'provider',s.provider,'model',s.model,
          'request_hash',s.request_hash,'estimated_cost_micros',s.estimated_cost_micros,
          'reserved_credits',s.reserved_credits,'budget_approval_id',s.budget_approval_id,
          'job_id',s.job_id
        ) order by s.shot_index),'[]'::jsonb)
 from executive_visuals.video_generation_approvals a
 left join executive_visuals.video_generation_approval_shots s
   on s.approval_id=a.id and s.owner_id=a.owner_id
 where a.id=p_id and a.owner_id=p_owner_id
 group by a.id
$function$;

create or replace function executive_visuals.enqueue_approved_video_generation_v1(
 p_id uuid,p_owner_id uuid,p_shot_reservations jsonb,p_budget_ttl_seconds integer default 900
) returns jsonb
language plpgsql security definer set search_path=''
as $function$
declare
 v_approval executive_visuals.video_generation_approvals%rowtype;
 v_shot executive_visuals.video_generation_approval_shots%rowtype;
 v_item jsonb; v_reservation jsonb; v_index integer; v_count integer;
 v_approved_max bigint; v_reserved_credits bigint; v_budget_id uuid;
 v_input jsonb; v_enqueue record; v_receipts jsonb:='[]'::jsonb;
begin
 if p_id is null or p_owner_id is null or p_shot_reservations is null
    or pg_catalog.jsonb_typeof(p_shot_reservations)<>'array'
    or p_budget_ttl_seconds is null or p_budget_ttl_seconds not between 60 and 3600 then
   raise exception 'VIDEO_APPROVAL_ENQUEUE_ARGUMENTS_INVALID' using errcode='22023';
 end if;
 select * into v_approval from executive_visuals.video_generation_approvals a
 where a.id=p_id and a.owner_id=p_owner_id for update;
 if not found then raise exception 'VIDEO_APPROVAL_NOT_FOUND' using errcode='P0002'; end if;
 select pg_catalog.count(*) into v_count from executive_visuals.video_generation_approval_shots s
 where s.approval_id=p_id and s.owner_id=p_owner_id;
 if v_count<>pg_catalog.jsonb_array_length(v_approval.snapshot_json->'shots')
    or v_count<>pg_catalog.jsonb_array_length(p_shot_reservations) then
   raise exception 'VIDEO_APPROVAL_SNAPSHOT_INVALID' using errcode='22023';
 end if;

 for v_shot in
   select s.* from executive_visuals.video_generation_approval_shots s
   where s.approval_id=p_id and s.owner_id=p_owner_id
   order by s.shot_index for update
 loop
   v_index:=v_shot.shot_index;
   v_item:=v_approval.snapshot_json->'shots'->v_index;
   v_reservation:=p_shot_reservations->v_index;
   if pg_catalog.jsonb_typeof(v_item)<>'object'
      or pg_catalog.jsonb_typeof(v_reservation)<>'object'
      or (v_reservation->>'shotIndex')::integer<>v_index
      or v_reservation->>'requestHash' is distinct from v_shot.request_hash
      or v_item->>'provider' is distinct from v_shot.provider
      or v_item->>'model' is distinct from v_shot.model
      or (v_item->>'estimatedCostMicros')::bigint is distinct from v_shot.estimated_cost_micros
      or coalesce(v_reservation->>'reservedCredits','') !~ '^[1-9][0-9]*$' then
     raise exception 'VIDEO_APPROVAL_SNAPSHOT_MISMATCH' using errcode='22023';
   end if;
   v_approved_max:=coalesce(nullif(v_item->>'approvedMaxAmountMicros','')::bigint,v_shot.estimated_cost_micros);
   if v_approved_max<v_shot.estimated_cost_micros or v_approved_max>v_approval.budget_ceiling_micros then
     raise exception 'VIDEO_APPROVAL_BUDGET_CEILING_INVALID' using errcode='22023';
   end if;
   v_reserved_credits:=(v_reservation->>'reservedCredits')::bigint;
   if v_reserved_credits>100000000 then raise exception 'VIDEO_CUSTOMER_CREDIT_QUOTE_INVALID' using errcode='22023'; end if;

   if v_shot.reserved_credits is null then
     v_budget_id:=pg_catalog.gen_random_uuid();
     insert into executive_visuals.video_generation_budget_approvals(
       id,owner_id,project_id,provider,model,request_hash,currency,approved_max_amount,approval_note,expires_at
     ) values(v_budget_id,p_owner_id,v_approval.project_id,v_shot.provider,v_shot.model,v_shot.request_hash,
       v_approval.currency,v_approved_max::numeric/1000000,
       'Approved production '||p_id::text||' shot '||v_index,
       pg_catalog.clock_timestamp()+pg_catalog.make_interval(secs=>p_budget_ttl_seconds));
     update executive_visuals.video_generation_approval_shots s
       set reserved_credits=v_reserved_credits,budget_approval_id=v_budget_id,updated_at=pg_catalog.clock_timestamp()
       where s.approval_id=p_id and s.shot_index=v_index and s.owner_id=p_owner_id;
   else
     if v_shot.reserved_credits<>v_reserved_credits or v_shot.budget_approval_id is null then
       raise exception 'VIDEO_APPROVAL_RESERVATION_CONFLICT' using errcode='23505';
     end if;
     v_budget_id:=v_shot.budget_approval_id;
   end if;

   v_input:=v_item||pg_catalog.jsonb_build_object(
     'provider',v_shot.provider,'model',v_shot.model,'requestHash',v_shot.request_hash,
     'approvalId',p_id,'approvalRequestHash',v_approval.request_hash,'shotIndex',v_index,
     'estimated_cost',pg_catalog.jsonb_build_object(
       'amount',v_shot.estimated_cost_micros::numeric/1000000,'currency',v_approval.currency));
   select * into v_enqueue from executive_visuals.enqueue_video_generation_job_v1(
     p_owner_id,v_approval.project_id,'video-shot:'||p_id::text||':'||v_index,
     v_input,v_budget_id,v_approved_max::numeric/1000000,v_reserved_credits,2);
   if v_enqueue.job_id is null or v_enqueue.budget_reservation_id is null or v_enqueue.credit_reservation_id is null then
     raise exception 'VIDEO_ENQUEUE_FINANCIAL_RESERVATION_FAILED';
   end if;
   update executive_visuals.video_generation_approval_shots s
     set job_id=v_enqueue.job_id,updated_at=pg_catalog.clock_timestamp()
     where s.approval_id=p_id and s.shot_index=v_index and s.owner_id=p_owner_id
       and (s.job_id is null or s.job_id=v_enqueue.job_id);
   if not found then raise exception 'VIDEO_APPROVAL_JOB_LINK_CONFLICT' using errcode='23505'; end if;
   v_receipts:=v_receipts||pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
     'jobId',v_enqueue.job_id,'shotIndex',v_index,'status',v_enqueue.job_status,
     'idempotentReplay',v_enqueue.idempotent_replay));
 end loop;
 update executive_visuals.video_generation_approvals a
   set status='processing',updated_at=pg_catalog.clock_timestamp()
   where a.id=p_id and a.owner_id=p_owner_id;
 return v_receipts;
end
$function$;

revoke all on function executive_visuals.register_video_generation_approval_v1(uuid,uuid,uuid,text,text,jsonb,text,bigint,bigint,text[]) from public;
revoke all on function executive_visuals.get_video_generation_approval_v1(uuid,uuid,uuid) from public;
revoke all on function executive_visuals.get_video_generation_approval_for_enqueue_v1(uuid,uuid) from public;
revoke all on function executive_visuals.enqueue_approved_video_generation_v1(uuid,uuid,jsonb,integer) from public;
grant usage on schema executive_visuals to executive_visuals_api_login;
grant execute on function executive_visuals.register_video_generation_approval_v1(uuid,uuid,uuid,text,text,jsonb,text,bigint,bigint,text[]) to executive_visuals_api_login;
grant execute on function executive_visuals.get_video_generation_approval_v1(uuid,uuid,uuid) to executive_visuals_api_login;
grant execute on function executive_visuals.get_video_generation_approval_for_enqueue_v1(uuid,uuid) to executive_visuals_api_login;
grant execute on function executive_visuals.enqueue_approved_video_generation_v1(uuid,uuid,jsonb,integer) to executive_visuals_api_login;

commit;

      or (v_reservation->>'shotIndex')::integer<>v_index
      or v_reservation->>'requestHash' is distinct from v_shot.request_hash
      or v_item->>'provider' is distinct from v_shot.provider
      or v_item->>'model' is distinct from v_shot.model
      or (v_item->>'estimatedCostMicros')::bigint is distinct from v_shot.estimated_cost_micros
      or coalesce(v_reservation->>'reservedCredits','') !~ '^[1-9][0-9]*$' then
     raise exception 'VIDEO_APPROVAL_SNAPSHOT_MISMATCH' using errcode='22023';
   end if;
   v_approved_max:=coalesce(nullif(v_item->>'approvedMaxAmountMicros','')::bigint,v_shot.estimated_cost_micros);
   if v_approved_max<v_shot.estimated_cost_micros or v_approved_max>v_approval.budget_ceiling_micros then
     raise exception 'VIDEO_APPROVAL_BUDGET_CEILING_INVALID' using errcode='22023';
   end if;
   v_reserved_credits:=(v_reservation->>'reservedCredits')::bigint;
   if v_reserved_credits>100000000 then raise exception 'VIDEO_CUSTOMER_CREDIT_QUOTE_INVALID' using errcode='22023'; end if;

   if v_shot.reserved_credits is null then
     v_budget_id:=pg_catalog.gen_random_uuid();
     insert into executive_visuals.video_generation_budget_approvals(
       id,owner_id,project_id,provider,model,request_hash,currency,approved_max_amount,approval_note,expires_at
     ) values(v_budget_id,p_owner_id,v_approval.project_id,v_shot.provider,v_shot.model,v_shot.request_hash,
       v_approval.currency,v_approved_max::numeric/1000000,
       'Approved production '||p_id::text||' shot '||v_index,
       pg_catalog.clock_timestamp()+pg_catalog.make_interval(secs=>p_budget_ttl_seconds));
     update executive_visuals.video_generation_approval_shots s
       set reserved_credits=v_reserved_credits,budget_approval_id=v_budget_id,updated_at=pg_catalog.clock_timestamp()
       where s.approval_id=p_id and s.shot_index=v_index and s.owner_id=p_owner_id;
   else
     if v_shot.reserved_credits<>v_reserved_credits or v_shot.budget_approval_id is null then
       raise exception 'VIDEO_APPROVAL_RESERVATION_CONFLICT' using errcode='23505';
     end if;
     v_budget_id:=v_shot.budget_approval_id;
   end if;

   v_input:=v_item||pg_catalog.jsonb_build_object(
     'provider',v_shot.provider,'model',v_shot.model,'requestHash',v_shot.request_hash,
     'approvalId',p_id,'approvalRequestHash',v_approval.request_hash,'shotIndex',v_index,
     'estimated_cost',pg_catalog.jsonb_build_object(
       'amount',v_shot.estimated_cost_micros::numeric/1000000,'currency',v_approval.currency));
   select * into v_enqueue from executive_visuals.enqueue_video_generation_job_v1(
     p_owner_id,v_approval.project_id,'video-shot:'||p_id::text||':'||v_index,
     v_input,v_budget_id,v_approved_max::numeric/1000000,v_reserved_credits,2);
   if v_enqueue.job_id is null or v_enqueue.budget_reservation_id is null or v_enqueue.credit_reservation_id is null then
     raise exception 'VIDEO_ENQUEUE_FINANCIAL_RESERVATION_FAILED';
   end if;
   update executive_visuals.video_generation_approval_shots s
     set job_id=v_enqueue.job_id,updated_at=pg_catalog.clock_timestamp()
     where s.approval_id=p_id and s.shot_index=v_index and s.owner_id=p_owner_id
       and (s.job_id is null or s.job_id=v_enqueue.job_id);
   if not found then raise exception 'VIDEO_APPROVAL_JOB_LINK_CONFLICT' using errcode='23505'; end if;
   v_receipts:=v_receipts||pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
     'jobId',v_enqueue.job_id,'shotIndex',v_index,'status',v_enqueue.job_status,
     'idempotentReplay',v_enqueue.idempotent_replay));
 end loop;
 update executive_visuals.video_generation_approvals a
   set status='processing',updated_at=pg_catalog.clock_timestamp()
   where a.id=p_id and a.owner_id=p_owner_id;
 return v_receipts;
end
$function$;

revoke all on function executive_visuals.register_video_generation_approval_v1(uuid,uuid,uuid,text,text,jsonb,text,bigint,bigint,text[]) from public;
revoke all on function executive_visuals.get_video_generation_approval_v1(uuid,uuid,uuid) from public;
revoke all on function executive_visuals.get_video_generation_approval_for_enqueue_v1(uuid,uuid) from public;
revoke all on function executive_visuals.enqueue_approved_video_generation_v1(uuid,uuid,jsonb,integer) from public;
grant usage on schema executive_visuals to executive_visuals_api_login;
grant execute on function executive_visuals.register_video_generation_approval_v1(uuid,uuid,uuid,text,text,jsonb,text,bigint,bigint,text[]) to executive_visuals_api_login;
grant execute on function executive_visuals.get_video_generation_approval_v1(uuid,uuid,uuid) to executive_visuals_api_login;
grant execute on function executive_visuals.get_video_generation_approval_for_enqueue_v1(uuid,uuid) to executive_visuals_api_login;
grant execute on function executive_visuals.enqueue_approved_video_generation_v1(uuid,uuid,jsonb,integer) to executive_visuals_api_login;

commit;

    or p_quoted_amount_micros is null or p_quoted_amount_micros<1
    or p_budget_ceiling_micros is null or p_budget_ceiling_micros<p_quoted_amount_micros
    or p_shot_hashes is null or pg_catalog.cardinality(p_shot_hashes)<>pg_catalog.jsonb_array_length(p_snapshot->'shots') then
   raise exception 'VIDEO_APPROVAL_ARGUMENTS_INVALID' using errcode='22023';
 end if;
 select pg_catalog.sum((x.value->>'estimatedCostMicros')::bigint) into v_total
 from pg_catalog.jsonb_array_elements(p_snapshot->'shots') x(value);
 if v_total is distinct from p_quoted_amount_micros then
   raise exception 'VIDEO_APPROVAL_SHOT_TOTAL_MISMATCH' using errcode='22023';
 end if;
 for v_index in 0..pg_catalog.jsonb_array_length(p_snapshot->'shots')-1 loop
   v_item:=p_snapshot->'shots'->v_index;
   v_hash:=p_shot_hashes[v_index+1];
   if pg_catalog.jsonb_typeof(v_item)<>'object'
      or coalesce(v_item->>'provider','')=''
      or coalesce(v_item->>'model','')=''
      or coalesce(v_item->>'estimatedCostMicros','') !~ '^[1-9][0-9]*$'
      or v_hash !~ '^[a-f0-9]{64}$'
      or ((v_item->>'approvedMaxAmountMicros') is not null and
          ((v_item->>'approvedMaxAmountMicros') !~ '^[1-9][0-9]*$' or
           (v_item->>'approvedMaxAmountMicros')::bigint < (v_item->>'estimatedCostMicros')::bigint)) then
     raise exception 'VIDEO_APPROVAL_SHOT_INVALID' using errcode='22023';
   end if;
   if ((v_item->>'approvedMaxAmountMicros')::bigint) > p_budget_ceiling_micros then
     raise exception 'VIDEO_APPROVAL_SHOT_EXCEEDS_BUDGET' using errcode='22023';
   end if;
 end loop;

 insert into executive_visuals.video_generation_approvals(
   id,owner_id,project_id,idempotency_key,request_hash,snapshot_json,currency,
   quoted_amount_micros,budget_ceiling_micros
 ) values(p_id,p_owner_id,p_project_id,p_idempotency_key,p_request_hash,p_snapshot,p_currency,
          p_quoted_amount_micros,p_budget_ceiling_micros)
 on conflict do nothing;

 select * into v_approval
 from executive_visuals.video_generation_approvals a
 where a.id=p_id and a.owner_id=p_owner_id and a.project_id=p_project_id
 for update;
 if not found or v_approval.idempotency_key is distinct from p_idempotency_key
    or v_approval.request_hash is distinct from p_request_hash
    or v_approval.snapshot_json is distinct from p_snapshot
    or v_approval.currency is distinct from p_currency
    or v_approval.quoted_amount_micros is distinct from p_quoted_amount_micros
    or v_approval.budget_ceiling_micros is distinct from p_budget_ceiling_micros then
   raise exception 'VIDEO_APPROVAL_IDEMPOTENCY_CONFLICT' using errcode='23505';
 end if;

 for v_index in 0..pg_catalog.jsonb_array_length(p_snapshot->'shots')-1 loop
   v_item:=p_snapshot->'shots'->v_index;
   v_hash:=p_shot_hashes[v_index+1];
   insert into executive_visuals.video_generation_approval_shots(
     approval_id,shot_index,owner_id,project_id,provider,model,request_hash,estimated_cost_micros
   ) values(p_id,v_index,p_owner_id,p_project_id,v_item->>'provider',v_item->>'model',v_hash,
            (v_item->>'estimatedCostMicros')::bigint)
   on conflict(approval_id,shot_index) do nothing;
   select * into v_shot from executive_visuals.video_generation_approval_shots s
   where s.approval_id=p_id and s.shot_index=v_index and s.owner_id=p_owner_id
   for update;
   if not found or v_shot.project_id is distinct from p_project_id
      or v_shot.provider is distinct from v_item->>'provider'
      or v_shot.model is distinct from v_item->>'model'
      or v_shot.request_hash is distinct from v_hash
      or v_shot.estimated_cost_micros is distinct from (v_item->>'estimatedCostMicros')::bigint then
     raise exception 'VIDEO_APPROVAL_SHOT_IDEMPOTENCY_CONFLICT' using errcode='23505';
   end if;
 end loop;
 return query select v_approval.id,v_approval.owner_id,v_approval.project_id,v_approval.request_hash,
   v_approval.snapshot_json,v_approval.currency,v_approval.quoted_amount_micros,
   v_approval.budget_ceiling_micros,v_approval.status;
end
$function$;

create or replace function executive_visuals.get_video_generation_approval_v1(
 p_id uuid,p_owner_id uuid,p_project_id uuid
) returns table(
 id uuid,owner_id uuid,project_id uuid,request_hash text,snapshot_json jsonb,currency text,
 quoted_amount_micros bigint,budget_ceiling_micros bigint,status text
)
language sql security definer set search_path=''
as $function$
 select a.id,a.owner_id,a.project_id,a.request_hash,a.snapshot_json,a.currency,
        a.quoted_amount_micros,a.budget_ceiling_micros,a.status
 from executive_visuals.video_generation_approvals a
 where a.id=p_id and a.owner_id=p_owner_id and a.project_id=p_project_id
 limit 1
$function$;

create or replace function executive_visuals.get_video_generation_approval_for_enqueue_v1(
 p_id uuid,p_owner_id uuid
) returns table(approval jsonb,shots jsonb)
language sql security definer set search_path=''
as $function$
 select pg_catalog.to_jsonb(a),
        coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
          'approval_id',s.approval_id,'shot_index',s.shot_index,'owner_id',s.owner_id,
          'project_id',s.project_id,'provider',s.provider,'model',s.model,
          'request_hash',s.request_hash,'estimated_cost_micros',s.estimated_cost_micros,
          'reserved_credits',s.reserved_credits,'budget_approval_id',s.budget_approval_id,
          'job_id',s.job_id
        ) order by s.shot_index),'[]'::jsonb)
 from executive_visuals.video_generation_approvals a
 left join executive_visuals.video_generation_approval_shots s
   on s.approval_id=a.id and s.owner_id=a.owner_id
 where a.id=p_id and a.owner_id=p_owner_id
 group by a.id
$function$;

create or replace function executive_visuals.enqueue_approved_video_generation_v1(
 p_id uuid,p_owner_id uuid,p_shot_reservations jsonb,p_budget_ttl_seconds integer default 900
) returns jsonb
language plpgsql security definer set search_path=''
as $function$
declare
 v_approval executive_visuals.video_generation_approvals%rowtype;
 v_shot executive_visuals.video_generation_approval_shots%rowtype;
 v_item jsonb; v_reservation jsonb; v_index integer; v_count integer;
 v_approved_max bigint; v_reserved_credits bigint; v_budget_id uuid;
 v_input jsonb; v_enqueue record; v_receipts jsonb:='[]'::jsonb;
begin
 if p_id is null or p_owner_id is null or p_shot_reservations is null
    or pg_catalog.jsonb_typeof(p_shot_reservations)<>'array'
    or p_budget_ttl_seconds is null or p_budget_ttl_seconds not between 60 and 3600 then
   raise exception 'VIDEO_APPROVAL_ENQUEUE_ARGUMENTS_INVALID' using errcode='22023';
 end if;
 select * into v_approval from executive_visuals.video_generation_approvals a
 where a.id=p_id and a.owner_id=p_owner_id for update;
 if not found then raise exception 'VIDEO_APPROVAL_NOT_FOUND' using errcode='P0002'; end if;
 select pg_catalog.count(*) into v_count from executive_visuals.video_generation_approval_shots s
 where s.approval_id=p_id and s.owner_id=p_owner_id;
 if v_count<>pg_catalog.jsonb_array_length(v_approval.snapshot_json->'shots')
    or v_count<>pg_catalog.jsonb_array_length(p_shot_reservations) then
   raise exception 'VIDEO_APPROVAL_SNAPSHOT_INVALID' using errcode='22023';
 end if;

 for v_shot in
   select s.* from executive_visuals.video_generation_approval_shots s
   where s.approval_id=p_id and s.owner_id=p_owner_id
   order by s.shot_index for update
 loop
   v_index:=v_shot.shot_index;
   v_item:=v_approval.snapshot_json->'shots'->v_index;
   v_reservation:=p_shot_reservations->v_index;
   if pg_catalog.jsonb_typeof(v_item)<>'object'
      or pg_catalog.jsonb_typeof(v_reservation)<>'object'
      or (v_reservation->>'shotIndex')::integer<>v_index
      or v_reservation->>'requestHash' is distinct from v_shot.request_hash
      or v_item->>'provider' is distinct from v_shot.provider
      or v_item->>'model' is distinct from v_shot.model
      or (v_item->>'estimatedCostMicros')::bigint is distinct from v_shot.estimated_cost_micros
      or coalesce(v_reservation->>'reservedCredits','') !~ '^[1-9][0-9]*$' then
     raise exception 'VIDEO_APPROVAL_SNAPSHOT_MISMATCH' using errcode='22023';
   end if;
   v_approved_max:=coalesce(nullif(v_item->>'approvedMaxAmountMicros','')::bigint,v_shot.estimated_cost_micros);
   if v_approved_max<v_shot.estimated_cost_micros or v_approved_max>v_approval.budget_ceiling_micros then
     raise exception 'VIDEO_APPROVAL_BUDGET_CEILING_INVALID' using errcode='22023';
   end if;
   v_reserved_credits:=(v_reservation->>'reservedCredits')::bigint;
   if v_reserved_credits>100000000 then raise exception 'VIDEO_CUSTOMER_CREDIT_QUOTE_INVALID' using errcode='22023'; end if;

   if v_shot.reserved_credits is null then
     v_budget_id:=pg_catalog.gen_random_uuid();
     insert into executive_visuals.video_generation_budget_approvals(
       id,owner_id,project_id,provider,model,request_hash,currency,approved_max_amount,approval_note,expires_at
     ) values(v_budget_id,p_owner_id,v_approval.project_id,v_shot.provider,v_shot.model,v_shot.request_hash,
       v_approval.currency,v_approved_max::numeric/1000000,
       'Approved production '||p_id::text||' shot '||v_index,
       pg_catalog.clock_timestamp()+pg_catalog.make_interval(secs=>p_budget_ttl_seconds));
     update executive_visuals.video_generation_approval_shots s
       set reserved_credits=v_reserved_credits,budget_approval_id=v_budget_id,updated_at=pg_catalog.clock_timestamp()
       where s.approval_id=p_id and s.shot_index=v_index and s.owner_id=p_owner_id;
   else
     if v_shot.reserved_credits<>v_reserved_credits or v_shot.budget_approval_id is null then
       raise exception 'VIDEO_APPROVAL_RESERVATION_CONFLICT' using errcode='23505';
     end if;
     v_budget_id:=v_shot.budget_approval_id;
   end if;

   v_input:=v_item||pg_catalog.jsonb_build_object(
     'provider',v_shot.provider,'model',v_shot.model,'requestHash',v_shot.request_hash,
     'approvalId',p_id,'approvalRequestHash',v_approval.request_hash,'shotIndex',v_index,
     'estimated_cost',pg_catalog.jsonb_build_object(
       'amount',v_shot.estimated_cost_micros::numeric/1000000,'currency',v_approval.currency));
   select * into v_enqueue from executive_visuals.enqueue_video_generation_job_v1(
     p_owner_id,v_approval.project_id,'video-shot:'||p_id::text||':'||v_index,
     v_input,v_budget_id,v_approved_max::numeric/1000000,v_reserved_credits,2);
   if v_enqueue.job_id is null or v_enqueue.budget_reservation_id is null or v_enqueue.credit_reservation_id is null then
     raise exception 'VIDEO_ENQUEUE_FINANCIAL_RESERVATION_FAILED';
   end if;
   update executive_visuals.video_generation_approval_shots s
     set job_id=v_enqueue.job_id,updated_at=pg_catalog.clock_timestamp()
     where s.approval_id=p_id and s.shot_index=v_index and s.owner_id=p_owner_id
       and (s.job_id is null or s.job_id=v_enqueue.job_id);
   if not found then raise exception 'VIDEO_APPROVAL_JOB_LINK_CONFLICT' using errcode='23505'; end if;
   v_receipts:=v_receipts||pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
     'jobId',v_enqueue.job_id,'shotIndex',v_index,'status',v_enqueue.job_status,
     'idempotentReplay',v_enqueue.idempotent_replay));
 end loop;
 update executive_visuals.video_generation_approvals a
   set status='processing',updated_at=pg_catalog.clock_timestamp()
   where a.id=p_id and a.owner_id=p_owner_id;
 return v_receipts;
end
$function$;

revoke all on function executive_visuals.register_video_generation_approval_v1(uuid,uuid,uuid,text,text,jsonb,text,bigint,bigint,text[]) from public;
revoke all on function executive_visuals.get_video_generation_approval_v1(uuid,uuid,uuid) from public;
revoke all on function executive_visuals.get_video_generation_approval_for_enqueue_v1(uuid,uuid) from public;
revoke all on function executive_visuals.enqueue_approved_video_generation_v1(uuid,uuid,jsonb,integer) from public;
grant usage on schema executive_visuals to executive_visuals_api_login;
grant execute on function executive_visuals.register_video_generation_approval_v1(uuid,uuid,uuid,text,text,jsonb,text,bigint,bigint,text[]) to executive_visuals_api_login;
grant execute on function executive_visuals.get_video_generation_approval_v1(uuid,uuid,uuid) to executive_visuals_api_login;
grant execute on function executive_visuals.get_video_generation_approval_for_enqueue_v1(uuid,uuid) to executive_visuals_api_login;
grant execute on function executive_visuals.enqueue_approved_video_generation_v1(uuid,uuid,jsonb,integer) to executive_visuals_api_login;

commit;

      or ((v_item->>'approvedMaxAmountMicros') is not null and
          ((v_item->>'approvedMaxAmountMicros') !~ '^[1-9][0-9]*$' or
           (v_item->>'approvedMaxAmountMicros')::bigint < (v_item->>'estimatedCostMicros')::bigint)) then
     raise exception 'VIDEO_APPROVAL_SHOT_INVALID' using errcode='22023';
   end if;
   if ((v_item->>'approvedMaxAmountMicros')::bigint) > p_budget_ceiling_micros then
     raise exception 'VIDEO_APPROVAL_SHOT_EXCEEDS_BUDGET' using errcode='22023';
   end if;
 end loop;

 insert into executive_visuals.video_generation_approvals(
   id,owner_id,project_id,idempotency_key,request_hash,snapshot_json,currency,
   quoted_amount_micros,budget_ceiling_micros
 ) values(p_id,p_owner_id,p_project_id,p_idempotency_key,p_request_hash,p_snapshot,p_currency,
          p_quoted_amount_micros,p_budget_ceiling_micros)
 on conflict do nothing;

 select * into v_approval
 from executive_visuals.video_generation_approvals a
 where a.id=p_id and a.owner_id=p_owner_id and a.project_id=p_project_id
 for update;
 if not found or v_approval.idempotency_key is distinct from p_idempotency_key
    or v_approval.request_hash is distinct from p_request_hash
    or v_approval.snapshot_json is distinct from p_snapshot
    or v_approval.currency is distinct from p_currency
    or v_approval.quoted_amount_micros is distinct from p_quoted_amount_micros
    or v_approval.budget_ceiling_micros is distinct from p_budget_ceiling_micros then
   raise exception 'VIDEO_APPROVAL_IDEMPOTENCY_CONFLICT' using errcode='23505';
 end if;

 for v_index in 0..pg_catalog.jsonb_array_length(p_snapshot->'shots')-1 loop
   v_item:=p_snapshot->'shots'->v_index;
   v_hash:=p_shot_hashes[v_index+1];
   insert into executive_visuals.video_generation_approval_shots(
     approval_id,shot_index,owner_id,project_id,provider,model,request_hash,estimated_cost_micros
   ) values(p_id,v_index,p_owner_id,p_project_id,v_item->>'provider',v_item->>'model',v_hash,
            (v_item->>'estimatedCostMicros')::bigint)
   on conflict(approval_id,shot_index) do nothing;
   select * into v_shot from executive_visuals.video_generation_approval_shots s
   where s.approval_id=p_id and s.shot_index=v_index and s.owner_id=p_owner_id
   for update;
   if not found or v_shot.project_id is distinct from p_project_id
      or v_shot.provider is distinct from v_item->>'provider'
      or v_shot.model is distinct from v_item->>'model'
      or v_shot.request_hash is distinct from v_hash
      or v_shot.estimated_cost_micros is distinct from (v_item->>'estimatedCostMicros')::bigint then
     raise exception 'VIDEO_APPROVAL_SHOT_IDEMPOTENCY_CONFLICT' using errcode='23505';
   end if;
 end loop;
 return query select v_approval.id,v_approval.owner_id,v_approval.project_id,v_approval.request_hash,
   v_approval.snapshot_json,v_approval.currency,v_approval.quoted_amount_micros,
   v_approval.budget_ceiling_micros,v_approval.status;
end
$function$;

create or replace function executive_visuals.get_video_generation_approval_v1(
 p_id uuid,p_owner_id uuid,p_project_id uuid
) returns table(
 id uuid,owner_id uuid,project_id uuid,request_hash text,snapshot_json jsonb,currency text,
 quoted_amount_micros bigint,budget_ceiling_micros bigint,status text
)
language sql security definer set search_path=''
as $function$
 select a.id,a.owner_id,a.project_id,a.request_hash,a.snapshot_json,a.currency,
        a.quoted_amount_micros,a.budget_ceiling_micros,a.status
 from executive_visuals.video_generation_approvals a
 where a.id=p_id and a.owner_id=p_owner_id and a.project_id=p_project_id
 limit 1
$function$;

create or replace function executive_visuals.get_video_generation_approval_for_enqueue_v1(
 p_id uuid,p_owner_id uuid
) returns table(approval jsonb,shots jsonb)
language sql security definer set search_path=''
as $function$
 select pg_catalog.to_jsonb(a),
        coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
          'approval_id',s.approval_id,'shot_index',s.shot_index,'owner_id',s.owner_id,
          'project_id',s.project_id,'provider',s.provider,'model',s.model,
          'request_hash',s.request_hash,'estimated_cost_micros',s.estimated_cost_micros,
          'reserved_credits',s.reserved_credits,'budget_approval_id',s.budget_approval_id,
          'job_id',s.job_id
        ) order by s.shot_index),'[]'::jsonb)
 from executive_visuals.video_generation_approvals a
 left join executive_visuals.video_generation_approval_shots s
   on s.approval_id=a.id and s.owner_id=a.owner_id
 where a.id=p_id and a.owner_id=p_owner_id
 group by a.id
$function$;

create or replace function executive_visuals.enqueue_approved_video_generation_v1(
 p_id uuid,p_owner_id uuid,p_shot_reservations jsonb,p_budget_ttl_seconds integer default 900
) returns jsonb
language plpgsql security definer set search_path=''
as $function$
declare
 v_approval executive_visuals.video_generation_approvals%rowtype;
 v_shot executive_visuals.video_generation_approval_shots%rowtype;
 v_item jsonb; v_reservation jsonb; v_index integer; v_count integer;
 v_approved_max bigint; v_reserved_credits bigint; v_budget_id uuid;
 v_input jsonb; v_enqueue record; v_receipts jsonb:='[]'::jsonb;
begin
 if p_id is null or p_owner_id is null or p_shot_reservations is null
    or pg_catalog.jsonb_typeof(p_shot_reservations)<>'array'
    or p_budget_ttl_seconds is null or p_budget_ttl_seconds not between 60 and 3600 then
   raise exception 'VIDEO_APPROVAL_ENQUEUE_ARGUMENTS_INVALID' using errcode='22023';
 end if;
 select * into v_approval from executive_visuals.video_generation_approvals a
 where a.id=p_id and a.owner_id=p_owner_id for update;
 if not found then raise exception 'VIDEO_APPROVAL_NOT_FOUND' using errcode='P0002'; end if;
 select pg_catalog.count(*) into v_count from executive_visuals.video_generation_approval_shots s
 where s.approval_id=p_id and s.owner_id=p_owner_id;
 if v_count<>pg_catalog.jsonb_array_length(v_approval.snapshot_json->'shots')
    or v_count<>pg_catalog.jsonb_array_length(p_shot_reservations) then
   raise exception 'VIDEO_APPROVAL_SNAPSHOT_INVALID' using errcode='22023';
 end if;

 for v_shot in
   select s.* from executive_visuals.video_generation_approval_shots s
   where s.approval_id=p_id and s.owner_id=p_owner_id
   order by s.shot_index for update
 loop
   v_index:=v_shot.shot_index;
   v_item:=v_approval.snapshot_json->'shots'->v_index;
   v_reservation:=p_shot_reservations->v_index;
   if pg_catalog.jsonb_typeof(v_item)<>'object'
      or pg_catalog.jsonb_typeof(v_reservation)<>'object'
      or (v_reservation->>'shotIndex')::integer<>v_index
      or v_reservation->>'requestHash' is distinct from v_shot.request_hash
      or v_item->>'provider' is distinct from v_shot.provider
      or v_item->>'model' is distinct from v_shot.model
      or (v_item->>'estimatedCostMicros')::bigint is distinct from v_shot.estimated_cost_micros
      or coalesce(v_reservation->>'reservedCredits','') !~ '^[1-9][0-9]*$' then
     raise exception 'VIDEO_APPROVAL_SNAPSHOT_MISMATCH' using errcode='22023';
   end if;
   v_approved_max:=coalesce(nullif(v_item->>'approvedMaxAmountMicros','')::bigint,v_shot.estimated_cost_micros);
   if v_approved_max<v_shot.estimated_cost_micros or v_approved_max>v_approval.budget_ceiling_micros then
     raise exception 'VIDEO_APPROVAL_BUDGET_CEILING_INVALID' using errcode='22023';
   end if;
   v_reserved_credits:=(v_reservation->>'reservedCredits')::bigint;
   if v_reserved_credits>100000000 then raise exception 'VIDEO_CUSTOMER_CREDIT_QUOTE_INVALID' using errcode='22023'; end if;

   if v_shot.reserved_credits is null then
     v_budget_id:=pg_catalog.gen_random_uuid();
     insert into executive_visuals.video_generation_budget_approvals(
       id,owner_id,project_id,provider,model,request_hash,currency,approved_max_amount,approval_note,expires_at
     ) values(v_budget_id,p_owner_id,v_approval.project_id,v_shot.provider,v_shot.model,v_shot.request_hash,
       v_approval.currency,v_approved_max::numeric/1000000,
       'Approved production '||p_id::text||' shot '||v_index,
       pg_catalog.clock_timestamp()+pg_catalog.make_interval(secs=>p_budget_ttl_seconds));
     update executive_visuals.video_generation_approval_shots s
       set reserved_credits=v_reserved_credits,budget_approval_id=v_budget_id,updated_at=pg_catalog.clock_timestamp()
       where s.approval_id=p_id and s.shot_index=v_index and s.owner_id=p_owner_id;
   else
     if v_shot.reserved_credits<>v_reserved_credits or v_shot.budget_approval_id is null then
       raise exception 'VIDEO_APPROVAL_RESERVATION_CONFLICT' using errcode='23505';
     end if;
     v_budget_id:=v_shot.budget_approval_id;
   end if;

   v_input:=v_item||pg_catalog.jsonb_build_object(
     'provider',v_shot.provider,'model',v_shot.model,'requestHash',v_shot.request_hash,
     'approvalId',p_id,'approvalRequestHash',v_approval.request_hash,'shotIndex',v_index,
     'estimated_cost',pg_catalog.jsonb_build_object(
       'amount',v_shot.estimated_cost_micros::numeric/1000000,'currency',v_approval.currency));
   select * into v_enqueue from executive_visuals.enqueue_video_generation_job_v1(
     p_owner_id,v_approval.project_id,'video-shot:'||p_id::text||':'||v_index,
     v_input,v_budget_id,v_approved_max::numeric/1000000,v_reserved_credits,2);
   if v_enqueue.job_id is null or v_enqueue.budget_reservation_id is null or v_enqueue.credit_reservation_id is null then
     raise exception 'VIDEO_ENQUEUE_FINANCIAL_RESERVATION_FAILED';
   end if;
   update executive_visuals.video_generation_approval_shots s
     set job_id=v_enqueue.job_id,updated_at=pg_catalog.clock_timestamp()
     where s.approval_id=p_id and s.shot_index=v_index and s.owner_id=p_owner_id
       and (s.job_id is null or s.job_id=v_enqueue.job_id);
   if not found then raise exception 'VIDEO_APPROVAL_JOB_LINK_CONFLICT' using errcode='23505'; end if;
   v_receipts:=v_receipts||pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
     'jobId',v_enqueue.job_id,'shotIndex',v_index,'status',v_enqueue.job_status,
     'idempotentReplay',v_enqueue.idempotent_replay));
 end loop;
 update executive_visuals.video_generation_approvals a
   set status='processing',updated_at=pg_catalog.clock_timestamp()
   where a.id=p_id and a.owner_id=p_owner_id;
 return v_receipts;
end
$function$;

revoke all on function executive_visuals.register_video_generation_approval_v1(uuid,uuid,uuid,text,text,jsonb,text,bigint,bigint,text[]) from public;
revoke all on function executive_visuals.get_video_generation_approval_v1(uuid,uuid,uuid) from public;
revoke all on function executive_visuals.get_video_generation_approval_for_enqueue_v1(uuid,uuid) from public;
revoke all on function executive_visuals.enqueue_approved_video_generation_v1(uuid,uuid,jsonb,integer) from public;
grant usage on schema executive_visuals to executive_visuals_api_login;
grant execute on function executive_visuals.register_video_generation_approval_v1(uuid,uuid,uuid,text,text,jsonb,text,bigint,bigint,text[]) to executive_visuals_api_login;
grant execute on function executive_visuals.get_video_generation_approval_v1(uuid,uuid,uuid) to executive_visuals_api_login;
grant execute on function executive_visuals.get_video_generation_approval_for_enqueue_v1(uuid,uuid) to executive_visuals_api_login;
grant execute on function executive_visuals.enqueue_approved_video_generation_v1(uuid,uuid,jsonb,integer) to executive_visuals_api_login;

commit;

    or p_quoted_amount_micros is null or p_quoted_amount_micros<1
    or p_budget_ceiling_micros is null or p_budget_ceiling_micros<p_quoted_amount_micros
    or p_shot_hashes is null or pg_catalog.cardinality(p_shot_hashes)<>pg_catalog.jsonb_array_length(p_snapshot->'shots') then
   raise exception 'VIDEO_APPROVAL_ARGUMENTS_INVALID' using errcode='22023';
 end if;
 select pg_catalog.sum((x.value->>'estimatedCostMicros')::bigint) into v_total
 from pg_catalog.jsonb_array_elements(p_snapshot->'shots') x(value);
 if v_total is distinct from p_quoted_amount_micros then
   raise exception 'VIDEO_APPROVAL_SHOT_TOTAL_MISMATCH' using errcode='22023';
 end if;
 for v_index in 0..pg_catalog.jsonb_array_length(p_snapshot->'shots')-1 loop
   v_item:=p_snapshot->'shots'->v_index;
   v_hash:=p_shot_hashes[v_index+1];
   if pg_catalog.jsonb_typeof(v_item)<>'object'
      or coalesce(v_item->>'provider','')=''
      or coalesce(v_item->>'model','')=''
      or coalesce(v_item->>'estimatedCostMicros','') !~ '^[1-9][0-9]*$'
      or v_hash !~ '^[a-f0-9]{64}$'
      or ((v_item->>'approvedMaxAmountMicros') is not null and
          ((v_item->>'approvedMaxAmountMicros') !~ '^[1-9][0-9]*$' or
           (v_item->>'approvedMaxAmountMicros')::bigint < (v_item->>'estimatedCostMicros')::bigint)) then
     raise exception 'VIDEO_APPROVAL_SHOT_INVALID' using errcode='22023';
   end if;
   if ((v_item->>'approvedMaxAmountMicros')::bigint) > p_budget_ceiling_micros then
     raise exception 'VIDEO_APPROVAL_SHOT_EXCEEDS_BUDGET' using errcode='22023';
   end if;
 end loop;

 insert into executive_visuals.video_generation_approvals(
   id,owner_id,project_id,idempotency_key,request_hash,snapshot_json,currency,
   quoted_amount_micros,budget_ceiling_micros
 ) values(p_id,p_owner_id,p_project_id,p_idempotency_key,p_request_hash,p_snapshot,p_currency,
          p_quoted_amount_micros,p_budget_ceiling_micros)
 on conflict do nothing;

 select * into v_approval
 from executive_visuals.video_generation_approvals a
 where a.id=p_id and a.owner_id=p_owner_id and a.project_id=p_project_id
 for update;
 if not found or v_approval.idempotency_key is distinct from p_idempotency_key
    or v_approval.request_hash is distinct from p_request_hash
    or v_approval.snapshot_json is distinct from p_snapshot
    or v_approval.currency is distinct from p_currency
    or v_approval.quoted_amount_micros is distinct from p_quoted_amount_micros
    or v_approval.budget_ceiling_micros is distinct from p_budget_ceiling_micros then
   raise exception 'VIDEO_APPROVAL_IDEMPOTENCY_CONFLICT' using errcode='23505';
 end if;

 for v_index in 0..pg_catalog.jsonb_array_length(p_snapshot->'shots')-1 loop
   v_item:=p_snapshot->'shots'->v_index;
   v_hash:=p_shot_hashes[v_index+1];
   insert into executive_visuals.video_generation_approval_shots(
     approval_id,shot_index,owner_id,project_id,provider,model,request_hash,estimated_cost_micros
   ) values(p_id,v_index,p_owner_id,p_project_id,v_item->>'provider',v_item->>'model',v_hash,
            (v_item->>'estimatedCostMicros')::bigint)
   on conflict(approval_id,shot_index) do nothing;
   select * into v_shot from executive_visuals.video_generation_approval_shots s
   where s.approval_id=p_id and s.shot_index=v_index and s.owner_id=p_owner_id
   for update;
   if not found or v_shot.project_id is distinct from p_project_id
      or v_shot.provider is distinct from v_item->>'provider'
      or v_shot.model is distinct from v_item->>'model'
      or v_shot.request_hash is distinct from v_hash
      or v_shot.estimated_cost_micros is distinct from (v_item->>'estimatedCostMicros')::bigint then
     raise exception 'VIDEO_APPROVAL_SHOT_IDEMPOTENCY_CONFLICT' using errcode='23505';
   end if;
 end loop;
 return query select v_approval.id,v_approval.owner_id,v_approval.project_id,v_approval.request_hash,
   v_approval.snapshot_json,v_approval.currency,v_approval.quoted_amount_micros,
   v_approval.budget_ceiling_micros,v_approval.status;
end
$function$;

create or replace function executive_visuals.get_video_generation_approval_v1(
 p_id uuid,p_owner_id uuid,p_project_id uuid
) returns table(
 id uuid,owner_id uuid,project_id uuid,request_hash text,snapshot_json jsonb,currency text,
 quoted_amount_micros bigint,budget_ceiling_micros bigint,status text
)
language sql security definer set search_path=''
as $function$
 select a.id,a.owner_id,a.project_id,a.request_hash,a.snapshot_json,a.currency,
        a.quoted_amount_micros,a.budget_ceiling_micros,a.status
 from executive_visuals.video_generation_approvals a
 where a.id=p_id and a.owner_id=p_owner_id and a.project_id=p_project_id
 limit 1
$function$;

create or replace function executive_visuals.get_video_generation_approval_for_enqueue_v1(
 p_id uuid,p_owner_id uuid
) returns table(approval jsonb,shots jsonb)
language sql security definer set search_path=''
as $function$
 select pg_catalog.to_jsonb(a),
        coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
          'approval_id',s.approval_id,'shot_index',s.shot_index,'owner_id',s.owner_id,
          'project_id',s.project_id,'provider',s.provider,'model',s.model,
          'request_hash',s.request_hash,'estimated_cost_micros',s.estimated_cost_micros,
          'reserved_credits',s.reserved_credits,'budget_approval_id',s.budget_approval_id,
          'job_id',s.job_id
        ) order by s.shot_index),'[]'::jsonb)
 from executive_visuals.video_generation_approvals a
 left join executive_visuals.video_generation_approval_shots s
   on s.approval_id=a.id and s.owner_id=a.owner_id
 where a.id=p_id and a.owner_id=p_owner_id
 group by a.id
$function$;

create or replace function executive_visuals.enqueue_approved_video_generation_v1(
 p_id uuid,p_owner_id uuid,p_shot_reservations jsonb,p_budget_ttl_seconds integer default 900
) returns jsonb
language plpgsql security definer set search_path=''
as $function$
declare
 v_approval executive_visuals.video_generation_approvals%rowtype;
 v_shot executive_visuals.video_generation_approval_shots%rowtype;
 v_item jsonb; v_reservation jsonb; v_index integer; v_count integer;
 v_approved_max bigint; v_reserved_credits bigint; v_budget_id uuid;
 v_input jsonb; v_enqueue record; v_receipts jsonb:='[]'::jsonb;
begin
 if p_id is null or p_owner_id is null or p_shot_reservations is null
    or pg_catalog.jsonb_typeof(p_shot_reservations)<>'array'
    or p_budget_ttl_seconds is null or p_budget_ttl_seconds not between 60 and 3600 then
   raise exception 'VIDEO_APPROVAL_ENQUEUE_ARGUMENTS_INVALID' using errcode='22023';
 end if;
 select * into v_approval from executive_visuals.video_generation_approvals a
 where a.id=p_id and a.owner_id=p_owner_id for update;
 if not found then raise exception 'VIDEO_APPROVAL_NOT_FOUND' using errcode='P0002'; end if;
 select pg_catalog.count(*) into v_count from executive_visuals.video_generation_approval_shots s
 where s.approval_id=p_id and s.owner_id=p_owner_id;
 if v_count<>pg_catalog.jsonb_array_length(v_approval.snapshot_json->'shots')
    or v_count<>pg_catalog.jsonb_array_length(p_shot_reservations) then
   raise exception 'VIDEO_APPROVAL_SNAPSHOT_INVALID' using errcode='22023';
 end if;

 for v_shot in
   select s.* from executive_visuals.video_generation_approval_shots s
   where s.approval_id=p_id and s.owner_id=p_owner_id
   order by s.shot_index for update
 loop
   v_index:=v_shot.shot_index;
   v_item:=v_approval.snapshot_json->'shots'->v_index;
   v_reservation:=p_shot_reservations->v_index;
   if pg_catalog.jsonb_typeof(v_item)<>'object'
      or pg_catalog.jsonb_typeof(v_reservation)<>'object'
      or (v_reservation->>'shotIndex')::integer<>v_index
      or v_reservation->>'requestHash' is distinct from v_shot.request_hash
      or v_item->>'provider' is distinct from v_shot.provider
      or v_item->>'model' is distinct from v_shot.model
      or (v_item->>'estimatedCostMicros')::bigint is distinct from v_shot.estimated_cost_micros
      or coalesce(v_reservation->>'reservedCredits','') !~ '^[1-9][0-9]*$' then
     raise exception 'VIDEO_APPROVAL_SNAPSHOT_MISMATCH' using errcode='22023';
   end if;
   v_approved_max:=coalesce(nullif(v_item->>'approvedMaxAmountMicros','')::bigint,v_shot.estimated_cost_micros);
   if v_approved_max<v_shot.estimated_cost_micros or v_approved_max>v_approval.budget_ceiling_micros then
     raise exception 'VIDEO_APPROVAL_BUDGET_CEILING_INVALID' using errcode='22023';
   end if;
   v_reserved_credits:=(v_reservation->>'reservedCredits')::bigint;
   if v_reserved_credits>100000000 then raise exception 'VIDEO_CUSTOMER_CREDIT_QUOTE_INVALID' using errcode='22023'; end if;

   if v_shot.reserved_credits is null then
     v_budget_id:=pg_catalog.gen_random_uuid();
     insert into executive_visuals.video_generation_budget_approvals(
       id,owner_id,project_id,provider,model,request_hash,currency,approved_max_amount,approval_note,expires_at
     ) values(v_budget_id,p_owner_id,v_approval.project_id,v_shot.provider,v_shot.model,v_shot.request_hash,
       v_approval.currency,v_approved_max::numeric/1000000,
       'Approved production '||p_id::text||' shot '||v_index,
       pg_catalog.clock_timestamp()+pg_catalog.make_interval(secs=>p_budget_ttl_seconds));
     update executive_visuals.video_generation_approval_shots s
       set reserved_credits=v_reserved_credits,budget_approval_id=v_budget_id,updated_at=pg_catalog.clock_timestamp()
       where s.approval_id=p_id and s.shot_index=v_index and s.owner_id=p_owner_id;
   else
     if v_shot.reserved_credits<>v_reserved_credits or v_shot.budget_approval_id is null then
       raise exception 'VIDEO_APPROVAL_RESERVATION_CONFLICT' using errcode='23505';
     end if;
     v_budget_id:=v_shot.budget_approval_id;
   end if;

   v_input:=v_item||pg_catalog.jsonb_build_object(
     'provider',v_shot.provider,'model',v_shot.model,'requestHash',v_shot.request_hash,
     'approvalId',p_id,'approvalRequestHash',v_approval.request_hash,'shotIndex',v_index,
     'estimated_cost',pg_catalog.jsonb_build_object(
       'amount',v_shot.estimated_cost_micros::numeric/1000000,'currency',v_approval.currency));
   select * into v_enqueue from executive_visuals.enqueue_video_generation_job_v1(
     p_owner_id,v_approval.project_id,'video-shot:'||p_id::text||':'||v_index,
     v_input,v_budget_id,v_approved_max::numeric/1000000,v_reserved_credits,2);
   if v_enqueue.job_id is null or v_enqueue.budget_reservation_id is null or v_enqueue.credit_reservation_id is null then
     raise exception 'VIDEO_ENQUEUE_FINANCIAL_RESERVATION_FAILED';
   end if;
   update executive_visuals.video_generation_approval_shots s
     set job_id=v_enqueue.job_id,updated_at=pg_catalog.clock_timestamp()
     where s.approval_id=p_id and s.shot_index=v_index and s.owner_id=p_owner_id
       and (s.job_id is null or s.job_id=v_enqueue.job_id);
   if not found then raise exception 'VIDEO_APPROVAL_JOB_LINK_CONFLICT' using errcode='23505'; end if;
   v_receipts:=v_receipts||pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
     'jobId',v_enqueue.job_id,'shotIndex',v_index,'status',v_enqueue.job_status,
     'idempotentReplay',v_enqueue.idempotent_replay));
 end loop;
 update executive_visuals.video_generation_approvals a
   set status='processing',updated_at=pg_catalog.clock_timestamp()
   where a.id=p_id and a.owner_id=p_owner_id;
 return v_receipts;
end
$function$;

revoke all on function executive_visuals.register_video_generation_approval_v1(uuid,uuid,uuid,text,text,jsonb,text,bigint,bigint,text[]) from public;
revoke all on function executive_visuals.get_video_generation_approval_v1(uuid,uuid,uuid) from public;
revoke all on function executive_visuals.get_video_generation_approval_for_enqueue_v1(uuid,uuid) from public;
revoke all on function executive_visuals.enqueue_approved_video_generation_v1(uuid,uuid,jsonb,integer) from public;
grant usage on schema executive_visuals to executive_visuals_api_login;
grant execute on function executive_visuals.register_video_generation_approval_v1(uuid,uuid,uuid,text,text,jsonb,text,bigint,bigint,text[]) to executive_visuals_api_login;
grant execute on function executive_visuals.get_video_generation_approval_v1(uuid,uuid,uuid) to executive_visuals_api_login;
grant execute on function executive_visuals.get_video_generation_approval_for_enqueue_v1(uuid,uuid) to executive_visuals_api_login;
grant execute on function executive_visuals.enqueue_approved_video_generation_v1(uuid,uuid,jsonb,integer) to executive_visuals_api_login;

commit;

      or ((v_item->>'approvedMaxAmountMicros') is not null and
          ((v_item->>'approvedMaxAmountMicros') !~ '^[1-9][0-9]*$' or
           (v_item->>'approvedMaxAmountMicros')::bigint < (v_item->>'estimatedCostMicros')::bigint)) then
     raise exception 'VIDEO_APPROVAL_SHOT_INVALID' using errcode='22023';
   end if;
   if coalesce((v_item->>'approvedMaxAmountMicros')::bigint,(v_item->>'estimatedCostMicros')::bigint) > p_budget_ceiling_micros then
     raise exception 'VIDEO_APPROVAL_SHOT_EXCEEDS_BUDGET' using errcode='22023';
   end if;
 end loop;

 insert into executive_visuals.video_generation_approvals(
   id,owner_id,project_id,idempotency_key,request_hash,snapshot_json,currency,
   quoted_amount_micros,budget_ceiling_micros
 ) values(p_id,p_owner_id,p_project_id,p_idempotency_key,p_request_hash,p_snapshot,p_currency,
          p_quoted_amount_micros,p_budget_ceiling_micros)
 on conflict do nothing;

 select * into v_approval
 from executive_visuals.video_generation_approvals a
 where a.id=p_id and a.owner_id=p_owner_id and a.project_id=p_project_id
 for update;
 if not found or v_approval.idempotency_key is distinct from p_idempotency_key
    or v_approval.request_hash is distinct from p_request_hash
    or v_approval.snapshot_json is distinct from p_snapshot
    or v_approval.currency is distinct from p_currency
    or v_approval.quoted_amount_micros is distinct from p_quoted_amount_micros
    or v_approval.budget_ceiling_micros is distinct from p_budget_ceiling_micros then
   raise exception 'VIDEO_APPROVAL_IDEMPOTENCY_CONFLICT' using errcode='23505';
 end if;

 for v_index in 0..pg_catalog.jsonb_array_length(p_snapshot->'shots')-1 loop
   v_item:=p_snapshot->'shots'->v_index;
   v_hash:=p_shot_hashes[v_index+1];
   insert into executive_visuals.video_generation_approval_shots(
     approval_id,shot_index,owner_id,project_id,provider,model,request_hash,estimated_cost_micros
   ) values(p_id,v_index,p_owner_id,p_project_id,v_item->>'provider',v_item->>'model',v_hash,
            (v_item->>'estimatedCostMicros')::bigint)
   on conflict(approval_id,shot_index) do nothing;
   select * into v_shot from executive_visuals.video_generation_approval_shots s
   where s.approval_id=p_id and s.shot_index=v_index and s.owner_id=p_owner_id
   for update;
   if not found or v_shot.project_id is distinct from p_project_id
      or v_shot.provider is distinct from v_item->>'provider'
      or v_shot.model is distinct from v_item->>'model'
      or v_shot.request_hash is distinct from v_hash
      or v_shot.estimated_cost_micros is distinct from (v_item->>'estimatedCostMicros')::bigint then
     raise exception 'VIDEO_APPROVAL_SHOT_IDEMPOTENCY_CONFLICT' using errcode='23505';
   end if;
 end loop;
 return query select v_approval.id,v_approval.owner_id,v_approval.project_id,v_approval.request_hash,
   v_approval.snapshot_json,v_approval.currency,v_approval.quoted_amount_micros,
   v_approval.budget_ceiling_micros,v_approval.status;
end
$function$;

create or replace function executive_visuals.get_video_generation_approval_v1(
 p_id uuid,p_owner_id uuid,p_project_id uuid
) returns table(
 id uuid,owner_id uuid,project_id uuid,request_hash text,snapshot_json jsonb,currency text,
 quoted_amount_micros bigint,budget_ceiling_micros bigint,status text
)
language sql security definer set search_path=''
as $function$
 select a.id,a.owner_id,a.project_id,a.request_hash,a.snapshot_json,a.currency,
        a.quoted_amount_micros,a.budget_ceiling_micros,a.status
 from executive_visuals.video_generation_approvals a
 where a.id=p_id and a.owner_id=p_owner_id and a.project_id=p_project_id
 limit 1
$function$;

create or replace function executive_visuals.get_video_generation_approval_for_enqueue_v1(
 p_id uuid,p_owner_id uuid
) returns table(approval jsonb,shots jsonb)
language sql security definer set search_path=''
as $function$
 select pg_catalog.to_jsonb(a),
        coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
          'approval_id',s.approval_id,'shot_index',s.shot_index,'owner_id',s.owner_id,
          'project_id',s.project_id,'provider',s.provider,'model',s.model,
          'request_hash',s.request_hash,'estimated_cost_micros',s.estimated_cost_micros,
          'reserved_credits',s.reserved_credits,'budget_approval_id',s.budget_approval_id,
          'job_id',s.job_id
        ) order by s.shot_index) filter (where s.approval_id is not null),'[]'::jsonb)
 from executive_visuals.video_generation_approvals a
 left join executive_visuals.video_generation_approval_shots s
   on s.approval_id=a.id and s.owner_id=a.owner_id
 where a.id=p_id and a.owner_id=p_owner_id
 group by a.id
$function$;

create or replace function executive_visuals.enqueue_approved_video_generation_v1(
 p_id uuid,p_owner_id uuid,p_shot_reservations jsonb,p_budget_ttl_seconds integer default 900
) returns jsonb
language plpgsql security definer set search_path=''
as $function$
declare
 v_approval executive_visuals.video_generation_approvals%rowtype;
 v_shot executive_visuals.video_generation_approval_shots%rowtype;
 v_item jsonb; v_reservation jsonb; v_index integer; v_count integer;
 v_approved_max bigint; v_reserved_credits bigint; v_budget_id uuid;
 v_input jsonb; v_enqueue record; v_receipts jsonb:='[]'::jsonb;
begin
 if p_id is null or p_owner_id is null or p_shot_reservations is null
    or pg_catalog.jsonb_typeof(p_shot_reservations)<>'array'
    or p_budget_ttl_seconds is null or p_budget_ttl_seconds not between 30 and 900 then
   raise exception 'VIDEO_APPROVAL_ENQUEUE_ARGUMENTS_INVALID' using errcode='22023';
 end if;
 select * into v_approval from executive_visuals.video_generation_approvals a
 where a.id=p_id and a.owner_id=p_owner_id for update;
 if not found then raise exception 'VIDEO_APPROVAL_NOT_FOUND' using errcode='P0002'; end if;
 select pg_catalog.count(*) into v_count from executive_visuals.video_generation_approval_shots s
 where s.approval_id=p_id and s.owner_id=p_owner_id;
 if v_count<>pg_catalog.jsonb_array_length(v_approval.snapshot_json->'shots')
    or v_count<>pg_catalog.jsonb_array_length(p_shot_reservations) then
   raise exception 'VIDEO_APPROVAL_SNAPSHOT_INVALID' using errcode='22023';
 end if;

 for v_shot in
   select s.* from executive_visuals.video_generation_approval_shots s
   where s.approval_id=p_id and s.owner_id=p_owner_id
   order by s.shot_index for update
 loop
   v_index:=v_shot.shot_index;
   v_item:=v_approval.snapshot_json->'shots'->v_index;
   v_reservation:=p_shot_reservations->v_index;
   if pg_catalog.jsonb_typeof(v_item)<>'object'
      or pg_catalog.jsonb_typeof(v_reservation)<>'object'
      or coalesce(v_reservation->>'shotIndex','') !~ '^(0|[1-9][0-9]*)
      or v_reservation->>'requestHash' is distinct from v_shot.request_hash
      or v_item->>'provider' is distinct from v_shot.provider
      or v_item->>'model' is distinct from v_shot.model
      or (v_item->>'estimatedCostMicros')::bigint is distinct from v_shot.estimated_cost_micros
      or coalesce(v_reservation->>'reservedCredits','') !~ '^[1-9][0-9]*$' then
     raise exception 'VIDEO_APPROVAL_SNAPSHOT_MISMATCH' using errcode='22023';
   end if;
   v_approved_max:=coalesce(nullif(v_item->>'approvedMaxAmountMicros','')::bigint,v_shot.estimated_cost_micros);
   if v_approved_max<v_shot.estimated_cost_micros or v_approved_max>v_approval.budget_ceiling_micros then
     raise exception 'VIDEO_APPROVAL_BUDGET_CEILING_INVALID' using errcode='22023';
   end if;
   v_reserved_credits:=(v_reservation->>'reservedCredits')::bigint;
   if v_reserved_credits>100000000 then raise exception 'VIDEO_CUSTOMER_CREDIT_QUOTE_INVALID' using errcode='22023'; end if;

   if v_shot.reserved_credits is null then
     v_budget_id:=pg_catalog.gen_random_uuid();
     insert into executive_visuals.video_generation_budget_approvals(
       id,owner_id,project_id,provider,model,request_hash,currency,approved_max_amount,approval_note,expires_at
     ) values(v_budget_id,p_owner_id,v_approval.project_id,v_shot.provider,v_shot.model,v_shot.request_hash,
       v_approval.currency,v_approved_max::numeric/1000000,
       'Approved production '||p_id::text||' shot '||v_index,
       pg_catalog.clock_timestamp()+pg_catalog.make_interval(secs=>p_budget_ttl_seconds));
     update executive_visuals.video_generation_approval_shots s
       set reserved_credits=v_reserved_credits,budget_approval_id=v_budget_id,updated_at=pg_catalog.clock_timestamp()
       where s.approval_id=p_id and s.shot_index=v_index and s.owner_id=p_owner_id;
   else
     if v_shot.reserved_credits<>v_reserved_credits or v_shot.budget_approval_id is null then
       raise exception 'VIDEO_APPROVAL_RESERVATION_CONFLICT' using errcode='23505';
     end if;
     v_budget_id:=v_shot.budget_approval_id;
   end if;

   v_input:=v_item||pg_catalog.jsonb_build_object(
     'provider',v_shot.provider,'model',v_shot.model,'requestHash',v_shot.request_hash,
     'approvalId',p_id,'approvalRequestHash',v_approval.request_hash,'shotIndex',v_index,
     'estimated_cost',pg_catalog.jsonb_build_object(
       'amount',v_shot.estimated_cost_micros::numeric/1000000,'currency',v_approval.currency));
   select * into v_enqueue from executive_visuals.enqueue_video_generation_job_v1(
     p_owner_id,v_approval.project_id,'video-shot:'||p_id::text||':'||v_index,
     v_input,v_budget_id,v_approved_max::numeric/1000000,v_reserved_credits,2);
   if v_enqueue.job_id is null or v_enqueue.budget_reservation_id is null or v_enqueue.credit_reservation_id is null then
     raise exception 'VIDEO_ENQUEUE_FINANCIAL_RESERVATION_FAILED';
   end if;
   update executive_visuals.video_generation_approval_shots s
     set job_id=v_enqueue.job_id,updated_at=pg_catalog.clock_timestamp()
     where s.approval_id=p_id and s.shot_index=v_index and s.owner_id=p_owner_id
       and (s.job_id is null or s.job_id=v_enqueue.job_id);
   if not found then raise exception 'VIDEO_APPROVAL_JOB_LINK_CONFLICT' using errcode='23505'; end if;
   v_receipts:=v_receipts||pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
     'jobId',v_enqueue.job_id,'shotIndex',v_index,'status',v_enqueue.job_status,
     'idempotentReplay',v_enqueue.idempotent_replay));
 end loop;
 update executive_visuals.video_generation_approvals a
   set status='processing',updated_at=pg_catalog.clock_timestamp()
   where a.id=p_id and a.owner_id=p_owner_id;
 return v_receipts;
end
$function$;

revoke all on function executive_visuals.register_video_generation_approval_v1(uuid,uuid,uuid,text,text,jsonb,text,bigint,bigint,text[]) from public;
revoke all on function executive_visuals.get_video_generation_approval_v1(uuid,uuid,uuid) from public;
revoke all on function executive_visuals.get_video_generation_approval_for_enqueue_v1(uuid,uuid) from public;
revoke all on function executive_visuals.enqueue_approved_video_generation_v1(uuid,uuid,jsonb,integer) from public;
grant usage on schema executive_visuals to executive_visuals_api_login;
grant execute on function executive_visuals.register_video_generation_approval_v1(uuid,uuid,uuid,text,text,jsonb,text,bigint,bigint,text[]) to executive_visuals_api_login;
grant execute on function executive_visuals.get_video_generation_approval_v1(uuid,uuid,uuid) to executive_visuals_api_login;
grant execute on function executive_visuals.get_video_generation_approval_for_enqueue_v1(uuid,uuid) to executive_visuals_api_login;
grant execute on function executive_visuals.enqueue_approved_video_generation_v1(uuid,uuid,jsonb,integer) to executive_visuals_api_login;

commit;

    or p_quoted_amount_micros is null or p_quoted_amount_micros<1
    or p_budget_ceiling_micros is null or p_budget_ceiling_micros<p_quoted_amount_micros
    or p_shot_hashes is null or pg_catalog.cardinality(p_shot_hashes)<>pg_catalog.jsonb_array_length(p_snapshot->'shots') then
   raise exception 'VIDEO_APPROVAL_ARGUMENTS_INVALID' using errcode='22023';
 end if;
 select pg_catalog.sum((x.value->>'estimatedCostMicros')::bigint) into v_total
 from pg_catalog.jsonb_array_elements(p_snapshot->'shots') x(value);
 if v_total is distinct from p_quoted_amount_micros then
   raise exception 'VIDEO_APPROVAL_SHOT_TOTAL_MISMATCH' using errcode='22023';
 end if;
 for v_index in 0..pg_catalog.jsonb_array_length(p_snapshot->'shots')-1 loop
   v_item:=p_snapshot->'shots'->v_index;
   v_hash:=p_shot_hashes[v_index+1];
   if pg_catalog.jsonb_typeof(v_item)<>'object'
      or coalesce(v_item->>'provider','')=''
      or coalesce(v_item->>'model','')=''
      or coalesce(v_item->>'estimatedCostMicros','') !~ '^[1-9][0-9]*$'
      or v_hash !~ '^[a-f0-9]{64}$'
      or ((v_item->>'approvedMaxAmountMicros') is not null and
          ((v_item->>'approvedMaxAmountMicros') !~ '^[1-9][0-9]*$' or
           (v_item->>'approvedMaxAmountMicros')::bigint < (v_item->>'estimatedCostMicros')::bigint)) then
     raise exception 'VIDEO_APPROVAL_SHOT_INVALID' using errcode='22023';
   end if;
   if ((v_item->>'approvedMaxAmountMicros')::bigint) > p_budget_ceiling_micros then
     raise exception 'VIDEO_APPROVAL_SHOT_EXCEEDS_BUDGET' using errcode='22023';
   end if;
 end loop;

 insert into executive_visuals.video_generation_approvals(
   id,owner_id,project_id,idempotency_key,request_hash,snapshot_json,currency,
   quoted_amount_micros,budget_ceiling_micros
 ) values(p_id,p_owner_id,p_project_id,p_idempotency_key,p_request_hash,p_snapshot,p_currency,
          p_quoted_amount_micros,p_budget_ceiling_micros)
 on conflict do nothing;

 select * into v_approval
 from executive_visuals.video_generation_approvals a
 where a.id=p_id and a.owner_id=p_owner_id and a.project_id=p_project_id
 for update;
 if not found or v_approval.idempotency_key is distinct from p_idempotency_key
    or v_approval.request_hash is distinct from p_request_hash
    or v_approval.snapshot_json is distinct from p_snapshot
    or v_approval.currency is distinct from p_currency
    or v_approval.quoted_amount_micros is distinct from p_quoted_amount_micros
    or v_approval.budget_ceiling_micros is distinct from p_budget_ceiling_micros then
   raise exception 'VIDEO_APPROVAL_IDEMPOTENCY_CONFLICT' using errcode='23505';
 end if;

 for v_index in 0..pg_catalog.jsonb_array_length(p_snapshot->'shots')-1 loop
   v_item:=p_snapshot->'shots'->v_index;
   v_hash:=p_shot_hashes[v_index+1];
   insert into executive_visuals.video_generation_approval_shots(
     approval_id,shot_index,owner_id,project_id,provider,model,request_hash,estimated_cost_micros
   ) values(p_id,v_index,p_owner_id,p_project_id,v_item->>'provider',v_item->>'model',v_hash,
            (v_item->>'estimatedCostMicros')::bigint)
   on conflict(approval_id,shot_index) do nothing;
   select * into v_shot from executive_visuals.video_generation_approval_shots s
   where s.approval_id=p_id and s.shot_index=v_index and s.owner_id=p_owner_id
   for update;
   if not found or v_shot.project_id is distinct from p_project_id
      or v_shot.provider is distinct from v_item->>'provider'
      or v_shot.model is distinct from v_item->>'model'
      or v_shot.request_hash is distinct from v_hash
      or v_shot.estimated_cost_micros is distinct from (v_item->>'estimatedCostMicros')::bigint then
     raise exception 'VIDEO_APPROVAL_SHOT_IDEMPOTENCY_CONFLICT' using errcode='23505';
   end if;
 end loop;
 return query select v_approval.id,v_approval.owner_id,v_approval.project_id,v_approval.request_hash,
   v_approval.snapshot_json,v_approval.currency,v_approval.quoted_amount_micros,
   v_approval.budget_ceiling_micros,v_approval.status;
end
$function$;

create or replace function executive_visuals.get_video_generation_approval_v1(
 p_id uuid,p_owner_id uuid,p_project_id uuid
) returns table(
 id uuid,owner_id uuid,project_id uuid,request_hash text,snapshot_json jsonb,currency text,
 quoted_amount_micros bigint,budget_ceiling_micros bigint,status text
)
language sql security definer set search_path=''
as $function$
 select a.id,a.owner_id,a.project_id,a.request_hash,a.snapshot_json,a.currency,
        a.quoted_amount_micros,a.budget_ceiling_micros,a.status
 from executive_visuals.video_generation_approvals a
 where a.id=p_id and a.owner_id=p_owner_id and a.project_id=p_project_id
 limit 1
$function$;

create or replace function executive_visuals.get_video_generation_approval_for_enqueue_v1(
 p_id uuid,p_owner_id uuid
) returns table(approval jsonb,shots jsonb)
language sql security definer set search_path=''
as $function$
 select pg_catalog.to_jsonb(a),
        coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
          'approval_id',s.approval_id,'shot_index',s.shot_index,'owner_id',s.owner_id,
          'project_id',s.project_id,'provider',s.provider,'model',s.model,
          'request_hash',s.request_hash,'estimated_cost_micros',s.estimated_cost_micros,
          'reserved_credits',s.reserved_credits,'budget_approval_id',s.budget_approval_id,
          'job_id',s.job_id
        ) order by s.shot_index),'[]'::jsonb)
 from executive_visuals.video_generation_approvals a
 left join executive_visuals.video_generation_approval_shots s
   on s.approval_id=a.id and s.owner_id=a.owner_id
 where a.id=p_id and a.owner_id=p_owner_id
 group by a.id
$function$;

create or replace function executive_visuals.enqueue_approved_video_generation_v1(
 p_id uuid,p_owner_id uuid,p_shot_reservations jsonb,p_budget_ttl_seconds integer default 900
) returns jsonb
language plpgsql security definer set search_path=''
as $function$
declare
 v_approval executive_visuals.video_generation_approvals%rowtype;
 v_shot executive_visuals.video_generation_approval_shots%rowtype;
 v_item jsonb; v_reservation jsonb; v_index integer; v_count integer;
 v_approved_max bigint; v_reserved_credits bigint; v_budget_id uuid;
 v_input jsonb; v_enqueue record; v_receipts jsonb:='[]'::jsonb;
begin
 if p_id is null or p_owner_id is null or p_shot_reservations is null
    or pg_catalog.jsonb_typeof(p_shot_reservations)<>'array'
    or p_budget_ttl_seconds is null or p_budget_ttl_seconds not between 60 and 3600 then
   raise exception 'VIDEO_APPROVAL_ENQUEUE_ARGUMENTS_INVALID' using errcode='22023';
 end if;
 select * into v_approval from executive_visuals.video_generation_approvals a
 where a.id=p_id and a.owner_id=p_owner_id for update;
 if not found then raise exception 'VIDEO_APPROVAL_NOT_FOUND' using errcode='P0002'; end if;
 select pg_catalog.count(*) into v_count from executive_visuals.video_generation_approval_shots s
 where s.approval_id=p_id and s.owner_id=p_owner_id;
 if v_count<>pg_catalog.jsonb_array_length(v_approval.snapshot_json->'shots')
    or v_count<>pg_catalog.jsonb_array_length(p_shot_reservations) then
   raise exception 'VIDEO_APPROVAL_SNAPSHOT_INVALID' using errcode='22023';
 end if;

 for v_shot in
   select s.* from executive_visuals.video_generation_approval_shots s
   where s.approval_id=p_id and s.owner_id=p_owner_id
   order by s.shot_index for update
 loop
   v_index:=v_shot.shot_index;
   v_item:=v_approval.snapshot_json->'shots'->v_index;
   v_reservation:=p_shot_reservations->v_index;
   if pg_catalog.jsonb_typeof(v_item)<>'object'
      or pg_catalog.jsonb_typeof(v_reservation)<>'object'
      or (v_reservation->>'shotIndex')::integer<>v_index
      or v_reservation->>'requestHash' is distinct from v_shot.request_hash
      or v_item->>'provider' is distinct from v_shot.provider
      or v_item->>'model' is distinct from v_shot.model
      or (v_item->>'estimatedCostMicros')::bigint is distinct from v_shot.estimated_cost_micros
      or coalesce(v_reservation->>'reservedCredits','') !~ '^[1-9][0-9]*$' then
     raise exception 'VIDEO_APPROVAL_SNAPSHOT_MISMATCH' using errcode='22023';
   end if;
   v_approved_max:=coalesce(nullif(v_item->>'approvedMaxAmountMicros','')::bigint,v_shot.estimated_cost_micros);
   if v_approved_max<v_shot.estimated_cost_micros or v_approved_max>v_approval.budget_ceiling_micros then
     raise exception 'VIDEO_APPROVAL_BUDGET_CEILING_INVALID' using errcode='22023';
   end if;
   v_reserved_credits:=(v_reservation->>'reservedCredits')::bigint;
   if v_reserved_credits>100000000 then raise exception 'VIDEO_CUSTOMER_CREDIT_QUOTE_INVALID' using errcode='22023'; end if;

   if v_shot.reserved_credits is null then
     v_budget_id:=pg_catalog.gen_random_uuid();
     insert into executive_visuals.video_generation_budget_approvals(
       id,owner_id,project_id,provider,model,request_hash,currency,approved_max_amount,approval_note,expires_at
     ) values(v_budget_id,p_owner_id,v_approval.project_id,v_shot.provider,v_shot.model,v_shot.request_hash,
       v_approval.currency,v_approved_max::numeric/1000000,
       'Approved production '||p_id::text||' shot '||v_index,
       pg_catalog.clock_timestamp()+pg_catalog.make_interval(secs=>p_budget_ttl_seconds));
     update executive_visuals.video_generation_approval_shots s
       set reserved_credits=v_reserved_credits,budget_approval_id=v_budget_id,updated_at=pg_catalog.clock_timestamp()
       where s.approval_id=p_id and s.shot_index=v_index and s.owner_id=p_owner_id;
   else
     if v_shot.reserved_credits<>v_reserved_credits or v_shot.budget_approval_id is null then
       raise exception 'VIDEO_APPROVAL_RESERVATION_CONFLICT' using errcode='23505';
     end if;
     v_budget_id:=v_shot.budget_approval_id;
   end if;

   v_input:=v_item||pg_catalog.jsonb_build_object(
     'provider',v_shot.provider,'model',v_shot.model,'requestHash',v_shot.request_hash,
     'approvalId',p_id,'approvalRequestHash',v_approval.request_hash,'shotIndex',v_index,
     'estimated_cost',pg_catalog.jsonb_build_object(
       'amount',v_shot.estimated_cost_micros::numeric/1000000,'currency',v_approval.currency));
   select * into v_enqueue from executive_visuals.enqueue_video_generation_job_v1(
     p_owner_id,v_approval.project_id,'video-shot:'||p_id::text||':'||v_index,
     v_input,v_budget_id,v_approved_max::numeric/1000000,v_reserved_credits,2);
   if v_enqueue.job_id is null or v_enqueue.budget_reservation_id is null or v_enqueue.credit_reservation_id is null then
     raise exception 'VIDEO_ENQUEUE_FINANCIAL_RESERVATION_FAILED';
   end if;
   update executive_visuals.video_generation_approval_shots s
     set job_id=v_enqueue.job_id,updated_at=pg_catalog.clock_timestamp()
     where s.approval_id=p_id and s.shot_index=v_index and s.owner_id=p_owner_id
       and (s.job_id is null or s.job_id=v_enqueue.job_id);
   if not found then raise exception 'VIDEO_APPROVAL_JOB_LINK_CONFLICT' using errcode='23505'; end if;
   v_receipts:=v_receipts||pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
     'jobId',v_enqueue.job_id,'shotIndex',v_index,'status',v_enqueue.job_status,
     'idempotentReplay',v_enqueue.idempotent_replay));
 end loop;
 update executive_visuals.video_generation_approvals a
   set status='processing',updated_at=pg_catalog.clock_timestamp()
   where a.id=p_id and a.owner_id=p_owner_id;
 return v_receipts;
end
$function$;

revoke all on function executive_visuals.register_video_generation_approval_v1(uuid,uuid,uuid,text,text,jsonb,text,bigint,bigint,text[]) from public;
revoke all on function executive_visuals.get_video_generation_approval_v1(uuid,uuid,uuid) from public;
revoke all on function executive_visuals.get_video_generation_approval_for_enqueue_v1(uuid,uuid) from public;
revoke all on function executive_visuals.enqueue_approved_video_generation_v1(uuid,uuid,jsonb,integer) from public;
grant usage on schema executive_visuals to executive_visuals_api_login;
grant execute on function executive_visuals.register_video_generation_approval_v1(uuid,uuid,uuid,text,text,jsonb,text,bigint,bigint,text[]) to executive_visuals_api_login;
grant execute on function executive_visuals.get_video_generation_approval_v1(uuid,uuid,uuid) to executive_visuals_api_login;
grant execute on function executive_visuals.get_video_generation_approval_for_enqueue_v1(uuid,uuid) to executive_visuals_api_login;
grant execute on function executive_visuals.enqueue_approved_video_generation_v1(uuid,uuid,jsonb,integer) to executive_visuals_api_login;

commit;

      or ((v_item->>'approvedMaxAmountMicros') is not null and
          ((v_item->>'approvedMaxAmountMicros') !~ '^[1-9][0-9]*$' or
           (v_item->>'approvedMaxAmountMicros')::bigint < (v_item->>'estimatedCostMicros')::bigint)) then
     raise exception 'VIDEO_APPROVAL_SHOT_INVALID' using errcode='22023';
   end if;
   if ((v_item->>'approvedMaxAmountMicros')::bigint) > p_budget_ceiling_micros then
     raise exception 'VIDEO_APPROVAL_SHOT_EXCEEDS_BUDGET' using errcode='22023';
   end if;
 end loop;

 insert into executive_visuals.video_generation_approvals(
   id,owner_id,project_id,idempotency_key,request_hash,snapshot_json,currency,
   quoted_amount_micros,budget_ceiling_micros
 ) values(p_id,p_owner_id,p_project_id,p_idempotency_key,p_request_hash,p_snapshot,p_currency,
          p_quoted_amount_micros,p_budget_ceiling_micros)
 on conflict do nothing;

 select * into v_approval
 from executive_visuals.video_generation_approvals a
 where a.id=p_id and a.owner_id=p_owner_id and a.project_id=p_project_id
 for update;
 if not found or v_approval.idempotency_key is distinct from p_idempotency_key
    or v_approval.request_hash is distinct from p_request_hash
    or v_approval.snapshot_json is distinct from p_snapshot
    or v_approval.currency is distinct from p_currency
    or v_approval.quoted_amount_micros is distinct from p_quoted_amount_micros
    or v_approval.budget_ceiling_micros is distinct from p_budget_ceiling_micros then
   raise exception 'VIDEO_APPROVAL_IDEMPOTENCY_CONFLICT' using errcode='23505';
 end if;

 for v_index in 0..pg_catalog.jsonb_array_length(p_snapshot->'shots')-1 loop
   v_item:=p_snapshot->'shots'->v_index;
   v_hash:=p_shot_hashes[v_index+1];
   insert into executive_visuals.video_generation_approval_shots(
     approval_id,shot_index,owner_id,project_id,provider,model,request_hash,estimated_cost_micros
   ) values(p_id,v_index,p_owner_id,p_project_id,v_item->>'provider',v_item->>'model',v_hash,
            (v_item->>'estimatedCostMicros')::bigint)
   on conflict(approval_id,shot_index) do nothing;
   select * into v_shot from executive_visuals.video_generation_approval_shots s
   where s.approval_id=p_id and s.shot_index=v_index and s.owner_id=p_owner_id
   for update;
   if not found or v_shot.project_id is distinct from p_project_id
      or v_shot.provider is distinct from v_item->>'provider'
      or v_shot.model is distinct from v_item->>'model'
      or v_shot.request_hash is distinct from v_hash
      or v_shot.estimated_cost_micros is distinct from (v_item->>'estimatedCostMicros')::bigint then
     raise exception 'VIDEO_APPROVAL_SHOT_IDEMPOTENCY_CONFLICT' using errcode='23505';
   end if;
 end loop;
 return query select v_approval.id,v_approval.owner_id,v_approval.project_id,v_approval.request_hash,
   v_approval.snapshot_json,v_approval.currency,v_approval.quoted_amount_micros,
   v_approval.budget_ceiling_micros,v_approval.status;
end
$function$;

create or replace function executive_visuals.get_video_generation_approval_v1(
 p_id uuid,p_owner_id uuid,p_project_id uuid
) returns table(
 id uuid,owner_id uuid,project_id uuid,request_hash text,snapshot_json jsonb,currency text,
 quoted_amount_micros bigint,budget_ceiling_micros bigint,status text
)
language sql security definer set search_path=''
as $function$
 select a.id,a.owner_id,a.project_id,a.request_hash,a.snapshot_json,a.currency,
        a.quoted_amount_micros,a.budget_ceiling_micros,a.status
 from executive_visuals.video_generation_approvals a
 where a.id=p_id and a.owner_id=p_owner_id and a.project_id=p_project_id
 limit 1
$function$;

create or replace function executive_visuals.get_video_generation_approval_for_enqueue_v1(
 p_id uuid,p_owner_id uuid
) returns table(approval jsonb,shots jsonb)
language sql security definer set search_path=''
as $function$
 select pg_catalog.to_jsonb(a),
        coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
          'approval_id',s.approval_id,'shot_index',s.shot_index,'owner_id',s.owner_id,
          'project_id',s.project_id,'provider',s.provider,'model',s.model,
          'request_hash',s.request_hash,'estimated_cost_micros',s.estimated_cost_micros,
          'reserved_credits',s.reserved_credits,'budget_approval_id',s.budget_approval_id,
          'job_id',s.job_id
        ) order by s.shot_index),'[]'::jsonb)
 from executive_visuals.video_generation_approvals a
 left join executive_visuals.video_generation_approval_shots s
   on s.approval_id=a.id and s.owner_id=a.owner_id
 where a.id=p_id and a.owner_id=p_owner_id
 group by a.id
$function$;

create or replace function executive_visuals.enqueue_approved_video_generation_v1(
 p_id uuid,p_owner_id uuid,p_shot_reservations jsonb,p_budget_ttl_seconds integer default 900
) returns jsonb
language plpgsql security definer set search_path=''
as $function$
declare
 v_approval executive_visuals.video_generation_approvals%rowtype;
 v_shot executive_visuals.video_generation_approval_shots%rowtype;
 v_item jsonb; v_reservation jsonb; v_index integer; v_count integer;
 v_approved_max bigint; v_reserved_credits bigint; v_budget_id uuid;
 v_input jsonb; v_enqueue record; v_receipts jsonb:='[]'::jsonb;
begin
 if p_id is null or p_owner_id is null or p_shot_reservations is null
    or pg_catalog.jsonb_typeof(p_shot_reservations)<>'array'
    or p_budget_ttl_seconds is null or p_budget_ttl_seconds not between 60 and 3600 then
   raise exception 'VIDEO_APPROVAL_ENQUEUE_ARGUMENTS_INVALID' using errcode='22023';
 end if;
 select * into v_approval from executive_visuals.video_generation_approvals a
 where a.id=p_id and a.owner_id=p_owner_id for update;
 if not found then raise exception 'VIDEO_APPROVAL_NOT_FOUND' using errcode='P0002'; end if;
 select pg_catalog.count(*) into v_count from executive_visuals.video_generation_approval_shots s
 where s.approval_id=p_id and s.owner_id=p_owner_id;
 if v_count<>pg_catalog.jsonb_array_length(v_approval.snapshot_json->'shots')
    or v_count<>pg_catalog.jsonb_array_length(p_shot_reservations) then
   raise exception 'VIDEO_APPROVAL_SNAPSHOT_INVALID' using errcode='22023';
 end if;

 for v_shot in
   select s.* from executive_visuals.video_generation_approval_shots s
   where s.approval_id=p_id and s.owner_id=p_owner_id
   order by s.shot_index for update
 loop
   v_index:=v_shot.shot_index;
   v_item:=v_approval.snapshot_json->'shots'->v_index;
   v_reservation:=p_shot_reservations->v_index;
   if pg_catalog.jsonb_typeof(v_item)<>'object'
      or pg_catalog.jsonb_typeof(v_reservation)<>'object'
      or (v_reservation->>'shotIndex')::integer<>v_index
      or v_reservation->>'requestHash' is distinct from v_shot.request_hash
      or v_item->>'provider' is distinct from v_shot.provider
      or v_item->>'model' is distinct from v_shot.model
      or (v_item->>'estimatedCostMicros')::bigint is distinct from v_shot.estimated_cost_micros
      or coalesce(v_reservation->>'reservedCredits','') !~ '^[1-9][0-9]*$' then
     raise exception 'VIDEO_APPROVAL_SNAPSHOT_MISMATCH' using errcode='22023';
   end if;
   v_approved_max:=coalesce(nullif(v_item->>'approvedMaxAmountMicros','')::bigint,v_shot.estimated_cost_micros);
   if v_approved_max<v_shot.estimated_cost_micros or v_approved_max>v_approval.budget_ceiling_micros then
     raise exception 'VIDEO_APPROVAL_BUDGET_CEILING_INVALID' using errcode='22023';
   end if;
   v_reserved_credits:=(v_reservation->>'reservedCredits')::bigint;
   if v_reserved_credits>100000000 then raise exception 'VIDEO_CUSTOMER_CREDIT_QUOTE_INVALID' using errcode='22023'; end if;

   if v_shot.reserved_credits is null then
     v_budget_id:=pg_catalog.gen_random_uuid();
     insert into executive_visuals.video_generation_budget_approvals(
       id,owner_id,project_id,provider,model,request_hash,currency,approved_max_amount,approval_note,expires_at
     ) values(v_budget_id,p_owner_id,v_approval.project_id,v_shot.provider,v_shot.model,v_shot.request_hash,
       v_approval.currency,v_approved_max::numeric/1000000,
       'Approved production '||p_id::text||' shot '||v_index,
       pg_catalog.clock_timestamp()+pg_catalog.make_interval(secs=>p_budget_ttl_seconds));
     update executive_visuals.video_generation_approval_shots s
       set reserved_credits=v_reserved_credits,budget_approval_id=v_budget_id,updated_at=pg_catalog.clock_timestamp()
       where s.approval_id=p_id and s.shot_index=v_index and s.owner_id=p_owner_id;
   else
     if v_shot.reserved_credits<>v_reserved_credits or v_shot.budget_approval_id is null then
       raise exception 'VIDEO_APPROVAL_RESERVATION_CONFLICT' using errcode='23505';
     end if;
     v_budget_id:=v_shot.budget_approval_id;
   end if;

   v_input:=v_item||pg_catalog.jsonb_build_object(
     'provider',v_shot.provider,'model',v_shot.model,'requestHash',v_shot.request_hash,
     'approvalId',p_id,'approvalRequestHash',v_approval.request_hash,'shotIndex',v_index,
     'estimated_cost',pg_catalog.jsonb_build_object(
       'amount',v_shot.estimated_cost_micros::numeric/1000000,'currency',v_approval.currency));
   select * into v_enqueue from executive_visuals.enqueue_video_generation_job_v1(
     p_owner_id,v_approval.project_id,'video-shot:'||p_id::text||':'||v_index,
     v_input,v_budget_id,v_approved_max::numeric/1000000,v_reserved_credits,2);
   if v_enqueue.job_id is null or v_enqueue.budget_reservation_id is null or v_enqueue.credit_reservation_id is null then
     raise exception 'VIDEO_ENQUEUE_FINANCIAL_RESERVATION_FAILED';
   end if;
   update executive_visuals.video_generation_approval_shots s
     set job_id=v_enqueue.job_id,updated_at=pg_catalog.clock_timestamp()
     where s.approval_id=p_id and s.shot_index=v_index and s.owner_id=p_owner_id
       and (s.job_id is null or s.job_id=v_enqueue.job_id);
   if not found then raise exception 'VIDEO_APPROVAL_JOB_LINK_CONFLICT' using errcode='23505'; end if;
   v_receipts:=v_receipts||pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
     'jobId',v_enqueue.job_id,'shotIndex',v_index,'status',v_enqueue.job_status,
     'idempotentReplay',v_enqueue.idempotent_replay));
 end loop;
 update executive_visuals.video_generation_approvals a
   set status='processing',updated_at=pg_catalog.clock_timestamp()
   where a.id=p_id and a.owner_id=p_owner_id;
 return v_receipts;
end
$function$;

revoke all on function executive_visuals.register_video_generation_approval_v1(uuid,uuid,uuid,text,text,jsonb,text,bigint,bigint,text[]) from public;
revoke all on function executive_visuals.get_video_generation_approval_v1(uuid,uuid,uuid) from public;
revoke all on function executive_visuals.get_video_generation_approval_for_enqueue_v1(uuid,uuid) from public;
revoke all on function executive_visuals.enqueue_approved_video_generation_v1(uuid,uuid,jsonb,integer) from public;
grant usage on schema executive_visuals to executive_visuals_api_login;
grant execute on function executive_visuals.register_video_generation_approval_v1(uuid,uuid,uuid,text,text,jsonb,text,bigint,bigint,text[]) to executive_visuals_api_login;
grant execute on function executive_visuals.get_video_generation_approval_v1(uuid,uuid,uuid) to executive_visuals_api_login;
grant execute on function executive_visuals.get_video_generation_approval_for_enqueue_v1(uuid,uuid) to executive_visuals_api_login;
grant execute on function executive_visuals.enqueue_approved_video_generation_v1(uuid,uuid,jsonb,integer) to executive_visuals_api_login;

commit;

    or p_quoted_amount_micros is null or p_quoted_amount_micros<1
    or p_budget_ceiling_micros is null or p_budget_ceiling_micros<p_quoted_amount_micros
    or p_shot_hashes is null or pg_catalog.cardinality(p_shot_hashes)<>pg_catalog.jsonb_array_length(p_snapshot->'shots') then
   raise exception 'VIDEO_APPROVAL_ARGUMENTS_INVALID' using errcode='22023';
 end if;
 select pg_catalog.sum((x.value->>'estimatedCostMicros')::bigint) into v_total
 from pg_catalog.jsonb_array_elements(p_snapshot->'shots') x(value);
 if v_total is distinct from p_quoted_amount_micros then
   raise exception 'VIDEO_APPROVAL_SHOT_TOTAL_MISMATCH' using errcode='22023';
 end if;
 for v_index in 0..pg_catalog.jsonb_array_length(p_snapshot->'shots')-1 loop
   v_item:=p_snapshot->'shots'->v_index;
   v_hash:=p_shot_hashes[v_index+1];
   if pg_catalog.jsonb_typeof(v_item)<>'object'
      or coalesce(v_item->>'provider','')=''
      or coalesce(v_item->>'model','')=''
      or coalesce(v_item->>'estimatedCostMicros','') !~ '^[1-9][0-9]*$'
      or v_hash !~ '^[a-f0-9]{64}$'
      or ((v_item->>'approvedMaxAmountMicros') is not null and
          ((v_item->>'approvedMaxAmountMicros') !~ '^[1-9][0-9]*$' or
           (v_item->>'approvedMaxAmountMicros')::bigint < (v_item->>'estimatedCostMicros')::bigint)) then
     raise exception 'VIDEO_APPROVAL_SHOT_INVALID' using errcode='22023';
   end if;
   if ((v_item->>'approvedMaxAmountMicros')::bigint) > p_budget_ceiling_micros then
     raise exception 'VIDEO_APPROVAL_SHOT_EXCEEDS_BUDGET' using errcode='22023';
   end if;
 end loop;

 insert into executive_visuals.video_generation_approvals(
   id,owner_id,project_id,idempotency_key,request_hash,snapshot_json,currency,
   quoted_amount_micros,budget_ceiling_micros
 ) values(p_id,p_owner_id,p_project_id,p_idempotency_key,p_request_hash,p_snapshot,p_currency,
          p_quoted_amount_micros,p_budget_ceiling_micros)
 on conflict do nothing;

 select * into v_approval
 from executive_visuals.video_generation_approvals a
 where a.id=p_id and a.owner_id=p_owner_id and a.project_id=p_project_id
 for update;
 if not found or v_approval.idempotency_key is distinct from p_idempotency_key
    or v_approval.request_hash is distinct from p_request_hash
    or v_approval.snapshot_json is distinct from p_snapshot
    or v_approval.currency is distinct from p_currency
    or v_approval.quoted_amount_micros is distinct from p_quoted_amount_micros
    or v_approval.budget_ceiling_micros is distinct from p_budget_ceiling_micros then
   raise exception 'VIDEO_APPROVAL_IDEMPOTENCY_CONFLICT' using errcode='23505';
 end if;

 for v_index in 0..pg_catalog.jsonb_array_length(p_snapshot->'shots')-1 loop
   v_item:=p_snapshot->'shots'->v_index;
   v_hash:=p_shot_hashes[v_index+1];
   insert into executive_visuals.video_generation_approval_shots(
     approval_id,shot_index,owner_id,project_id,provider,model,request_hash,estimated_cost_micros
   ) values(p_id,v_index,p_owner_id,p_project_id,v_item->>'provider',v_item->>'model',v_hash,
            (v_item->>'estimatedCostMicros')::bigint)
   on conflict(approval_id,shot_index) do nothing;
   select * into v_shot from executive_visuals.video_generation_approval_shots s
   where s.approval_id=p_id and s.shot_index=v_index and s.owner_id=p_owner_id
   for update;
   if not found or v_shot.project_id is distinct from p_project_id
      or v_shot.provider is distinct from v_item->>'provider'
      or v_shot.model is distinct from v_item->>'model'
      or v_shot.request_hash is distinct from v_hash
      or v_shot.estimated_cost_micros is distinct from (v_item->>'estimatedCostMicros')::bigint then
     raise exception 'VIDEO_APPROVAL_SHOT_IDEMPOTENCY_CONFLICT' using errcode='23505';
   end if;
 end loop;
 return query select v_approval.id,v_approval.owner_id,v_approval.project_id,v_approval.request_hash,
   v_approval.snapshot_json,v_approval.currency,v_approval.quoted_amount_micros,
   v_approval.budget_ceiling_micros,v_approval.status;
end
$function$;

create or replace function executive_visuals.get_video_generation_approval_v1(
 p_id uuid,p_owner_id uuid,p_project_id uuid
) returns table(
 id uuid,owner_id uuid,project_id uuid,request_hash text,snapshot_json jsonb,currency text,
 quoted_amount_micros bigint,budget_ceiling_micros bigint,status text
)
language sql security definer set search_path=''
as $function$
 select a.id,a.owner_id,a.project_id,a.request_hash,a.snapshot_json,a.currency,
        a.quoted_amount_micros,a.budget_ceiling_micros,a.status
 from executive_visuals.video_generation_approvals a
 where a.id=p_id and a.owner_id=p_owner_id and a.project_id=p_project_id
 limit 1
$function$;

create or replace function executive_visuals.get_video_generation_approval_for_enqueue_v1(
 p_id uuid,p_owner_id uuid
) returns table(approval jsonb,shots jsonb)
language sql security definer set search_path=''
as $function$
 select pg_catalog.to_jsonb(a),
        coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
          'approval_id',s.approval_id,'shot_index',s.shot_index,'owner_id',s.owner_id,
          'project_id',s.project_id,'provider',s.provider,'model',s.model,
          'request_hash',s.request_hash,'estimated_cost_micros',s.estimated_cost_micros,
          'reserved_credits',s.reserved_credits,'budget_approval_id',s.budget_approval_id,
          'job_id',s.job_id
        ) order by s.shot_index),'[]'::jsonb)
 from executive_visuals.video_generation_approvals a
 left join executive_visuals.video_generation_approval_shots s
   on s.approval_id=a.id and s.owner_id=a.owner_id
 where a.id=p_id and a.owner_id=p_owner_id
 group by a.id
$function$;

create or replace function executive_visuals.enqueue_approved_video_generation_v1(
 p_id uuid,p_owner_id uuid,p_shot_reservations jsonb,p_budget_ttl_seconds integer default 900
) returns jsonb
language plpgsql security definer set search_path=''
as $function$
declare
 v_approval executive_visuals.video_generation_approvals%rowtype;
 v_shot executive_visuals.video_generation_approval_shots%rowtype;
 v_item jsonb; v_reservation jsonb; v_index integer; v_count integer;
 v_approved_max bigint; v_reserved_credits bigint; v_budget_id uuid;
 v_input jsonb; v_enqueue record; v_receipts jsonb:='[]'::jsonb;
begin
 if p_id is null or p_owner_id is null or p_shot_reservations is null
    or pg_catalog.jsonb_typeof(p_shot_reservations)<>'array'
    or p_budget_ttl_seconds is null or p_budget_ttl_seconds not between 60 and 3600 then
   raise exception 'VIDEO_APPROVAL_ENQUEUE_ARGUMENTS_INVALID' using errcode='22023';
 end if;
 select * into v_approval from executive_visuals.video_generation_approvals a
 where a.id=p_id and a.owner_id=p_owner_id for update;
 if not found then raise exception 'VIDEO_APPROVAL_NOT_FOUND' using errcode='P0002'; end if;
 select pg_catalog.count(*) into v_count from executive_visuals.video_generation_approval_shots s
 where s.approval_id=p_id and s.owner_id=p_owner_id;
 if v_count<>pg_catalog.jsonb_array_length(v_approval.snapshot_json->'shots')
    or v_count<>pg_catalog.jsonb_array_length(p_shot_reservations) then
   raise exception 'VIDEO_APPROVAL_SNAPSHOT_INVALID' using errcode='22023';
 end if;

 for v_shot in
   select s.* from executive_visuals.video_generation_approval_shots s
   where s.approval_id=p_id and s.owner_id=p_owner_id
   order by s.shot_index for update
 loop
   v_index:=v_shot.shot_index;
   v_item:=v_approval.snapshot_json->'shots'->v_index;
   v_reservation:=p_shot_reservations->v_index;
   if pg_catalog.jsonb_typeof(v_item)<>'object'
      or pg_catalog.jsonb_typeof(v_reservation)<>'object'
      or (v_reservation->>'shotIndex')::integer<>v_index
      or v_reservation->>'requestHash' is distinct from v_shot.request_hash
      or v_item->>'provider' is distinct from v_shot.provider
      or v_item->>'model' is distinct from v_shot.model
      or (v_item->>'estimatedCostMicros')::bigint is distinct from v_shot.estimated_cost_micros
      or coalesce(v_reservation->>'reservedCredits','') !~ '^[1-9][0-9]*$' then
     raise exception 'VIDEO_APPROVAL_SNAPSHOT_MISMATCH' using errcode='22023';
   end if;
   v_approved_max:=coalesce(nullif(v_item->>'approvedMaxAmountMicros','')::bigint,v_shot.estimated_cost_micros);
   if v_approved_max<v_shot.estimated_cost_micros or v_approved_max>v_approval.budget_ceiling_micros then
     raise exception 'VIDEO_APPROVAL_BUDGET_CEILING_INVALID' using errcode='22023';
   end if;
   v_reserved_credits:=(v_reservation->>'reservedCredits')::bigint;
   if v_reserved_credits>100000000 then raise exception 'VIDEO_CUSTOMER_CREDIT_QUOTE_INVALID' using errcode='22023'; end if;

   if v_shot.reserved_credits is null then
     v_budget_id:=pg_catalog.gen_random_uuid();
     insert into executive_visuals.video_generation_budget_approvals(
       id,owner_id,project_id,provider,model,request_hash,currency,approved_max_amount,approval_note,expires_at
     ) values(v_budget_id,p_owner_id,v_approval.project_id,v_shot.provider,v_shot.model,v_shot.request_hash,
       v_approval.currency,v_approved_max::numeric/1000000,
       'Approved production '||p_id::text||' shot '||v_index,
       pg_catalog.clock_timestamp()+pg_catalog.make_interval(secs=>p_budget_ttl_seconds));
     update executive_visuals.video_generation_approval_shots s
       set reserved_credits=v_reserved_credits,budget_approval_id=v_budget_id,updated_at=pg_catalog.clock_timestamp()
       where s.approval_id=p_id and s.shot_index=v_index and s.owner_id=p_owner_id;
   else
     if v_shot.reserved_credits<>v_reserved_credits or v_shot.budget_approval_id is null then
       raise exception 'VIDEO_APPROVAL_RESERVATION_CONFLICT' using errcode='23505';
     end if;
     v_budget_id:=v_shot.budget_approval_id;
   end if;

   v_input:=v_item||pg_catalog.jsonb_build_object(
     'provider',v_shot.provider,'model',v_shot.model,'requestHash',v_shot.request_hash,
     'approvalId',p_id,'approvalRequestHash',v_approval.request_hash,'shotIndex',v_index,
     'estimated_cost',pg_catalog.jsonb_build_object(
       'amount',v_shot.estimated_cost_micros::numeric/1000000,'currency',v_approval.currency));
   select * into v_enqueue from executive_visuals.enqueue_video_generation_job_v1(
     p_owner_id,v_approval.project_id,'video-shot:'||p_id::text||':'||v_index,
     v_input,v_budget_id,v_approved_max::numeric/1000000,v_reserved_credits,2);
   if v_enqueue.job_id is null or v_enqueue.budget_reservation_id is null or v_enqueue.credit_reservation_id is null then
     raise exception 'VIDEO_ENQUEUE_FINANCIAL_RESERVATION_FAILED';
   end if;
   update executive_visuals.video_generation_approval_shots s
     set job_id=v_enqueue.job_id,updated_at=pg_catalog.clock_timestamp()
     where s.approval_id=p_id and s.shot_index=v_index and s.owner_id=p_owner_id
       and (s.job_id is null or s.job_id=v_enqueue.job_id);
   if not found then raise exception 'VIDEO_APPROVAL_JOB_LINK_CONFLICT' using errcode='23505'; end if;
   v_receipts:=v_receipts||pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
     'jobId',v_enqueue.job_id,'shotIndex',v_index,'status',v_enqueue.job_status,
     'idempotentReplay',v_enqueue.idempotent_replay));
 end loop;
 update executive_visuals.video_generation_approvals a
   set status='processing',updated_at=pg_catalog.clock_timestamp()
   where a.id=p_id and a.owner_id=p_owner_id;
 return v_receipts;
end
$function$;

revoke all on function executive_visuals.register_video_generation_approval_v1(uuid,uuid,uuid,text,text,jsonb,text,bigint,bigint,text[]) from public;
revoke all on function executive_visuals.get_video_generation_approval_v1(uuid,uuid,uuid) from public;
revoke all on function executive_visuals.get_video_generation_approval_for_enqueue_v1(uuid,uuid) from public;
revoke all on function executive_visuals.enqueue_approved_video_generation_v1(uuid,uuid,jsonb,integer) from public;
grant usage on schema executive_visuals to executive_visuals_api_login;
grant execute on function executive_visuals.register_video_generation_approval_v1(uuid,uuid,uuid,text,text,jsonb,text,bigint,bigint,text[]) to executive_visuals_api_login;
grant execute on function executive_visuals.get_video_generation_approval_v1(uuid,uuid,uuid) to executive_visuals_api_login;
grant execute on function executive_visuals.get_video_generation_approval_for_enqueue_v1(uuid,uuid) to executive_visuals_api_login;
grant execute on function executive_visuals.enqueue_approved_video_generation_v1(uuid,uuid,jsonb,integer) to executive_visuals_api_login;

commit;

      or (v_reservation->>'shotIndex')::integer<>v_index
      or v_reservation->>'requestHash' is distinct from v_shot.request_hash
      or v_item->>'provider' is distinct from v_shot.provider
      or v_item->>'model' is distinct from v_shot.model
      or (v_item->>'estimatedCostMicros')::bigint is distinct from v_shot.estimated_cost_micros
      or coalesce(v_reservation->>'reservedCredits','') !~ '^[1-9][0-9]*$' then
     raise exception 'VIDEO_APPROVAL_SNAPSHOT_MISMATCH' using errcode='22023';
   end if;
   v_approved_max:=coalesce(nullif(v_item->>'approvedMaxAmountMicros','')::bigint,v_shot.estimated_cost_micros);
   if v_approved_max<v_shot.estimated_cost_micros or v_approved_max>v_approval.budget_ceiling_micros then
     raise exception 'VIDEO_APPROVAL_BUDGET_CEILING_INVALID' using errcode='22023';
   end if;
   v_reserved_credits:=(v_reservation->>'reservedCredits')::bigint;
   if v_reserved_credits>100000000 then raise exception 'VIDEO_CUSTOMER_CREDIT_QUOTE_INVALID' using errcode='22023'; end if;

   if v_shot.reserved_credits is null then
     v_budget_id:=pg_catalog.gen_random_uuid();
     insert into executive_visuals.video_generation_budget_approvals(
       id,owner_id,project_id,provider,model,request_hash,currency,approved_max_amount,approval_note,expires_at
     ) values(v_budget_id,p_owner_id,v_approval.project_id,v_shot.provider,v_shot.model,v_shot.request_hash,
       v_approval.currency,v_approved_max::numeric/1000000,
       'Approved production '||p_id::text||' shot '||v_index,
       pg_catalog.clock_timestamp()+pg_catalog.make_interval(secs=>p_budget_ttl_seconds));
     update executive_visuals.video_generation_approval_shots s
       set reserved_credits=v_reserved_credits,budget_approval_id=v_budget_id,updated_at=pg_catalog.clock_timestamp()
       where s.approval_id=p_id and s.shot_index=v_index and s.owner_id=p_owner_id;
   else
     if v_shot.reserved_credits<>v_reserved_credits or v_shot.budget_approval_id is null then
       raise exception 'VIDEO_APPROVAL_RESERVATION_CONFLICT' using errcode='23505';
     end if;
     v_budget_id:=v_shot.budget_approval_id;
   end if;

   v_input:=v_item||pg_catalog.jsonb_build_object(
     'provider',v_shot.provider,'model',v_shot.model,'requestHash',v_shot.request_hash,
     'approvalId',p_id,'approvalRequestHash',v_approval.request_hash,'shotIndex',v_index,
     'estimated_cost',pg_catalog.jsonb_build_object(
       'amount',v_shot.estimated_cost_micros::numeric/1000000,'currency',v_approval.currency));
   select * into v_enqueue from executive_visuals.enqueue_video_generation_job_v1(
     p_owner_id,v_approval.project_id,'video-shot:'||p_id::text||':'||v_index,
     v_input,v_budget_id,v_approved_max::numeric/1000000,v_reserved_credits,2);
   if v_enqueue.job_id is null or v_enqueue.budget_reservation_id is null or v_enqueue.credit_reservation_id is null then
     raise exception 'VIDEO_ENQUEUE_FINANCIAL_RESERVATION_FAILED';
   end if;
   update executive_visuals.video_generation_approval_shots s
     set job_id=v_enqueue.job_id,updated_at=pg_catalog.clock_timestamp()
     where s.approval_id=p_id and s.shot_index=v_index and s.owner_id=p_owner_id
       and (s.job_id is null or s.job_id=v_enqueue.job_id);
   if not found then raise exception 'VIDEO_APPROVAL_JOB_LINK_CONFLICT' using errcode='23505'; end if;
   v_receipts:=v_receipts||pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
     'jobId',v_enqueue.job_id,'shotIndex',v_index,'status',v_enqueue.job_status,
     'idempotentReplay',v_enqueue.idempotent_replay));
 end loop;
 update executive_visuals.video_generation_approvals a
   set status='processing',updated_at=pg_catalog.clock_timestamp()
   where a.id=p_id and a.owner_id=p_owner_id;
 return v_receipts;
end
$function$;

revoke all on function executive_visuals.register_video_generation_approval_v1(uuid,uuid,uuid,text,text,jsonb,text,bigint,bigint,text[]) from public;
revoke all on function executive_visuals.get_video_generation_approval_v1(uuid,uuid,uuid) from public;
revoke all on function executive_visuals.get_video_generation_approval_for_enqueue_v1(uuid,uuid) from public;
revoke all on function executive_visuals.enqueue_approved_video_generation_v1(uuid,uuid,jsonb,integer) from public;
grant usage on schema executive_visuals to executive_visuals_api_login;
grant execute on function executive_visuals.register_video_generation_approval_v1(uuid,uuid,uuid,text,text,jsonb,text,bigint,bigint,text[]) to executive_visuals_api_login;
grant execute on function executive_visuals.get_video_generation_approval_v1(uuid,uuid,uuid) to executive_visuals_api_login;
grant execute on function executive_visuals.get_video_generation_approval_for_enqueue_v1(uuid,uuid) to executive_visuals_api_login;
grant execute on function executive_visuals.enqueue_approved_video_generation_v1(uuid,uuid,jsonb,integer) to executive_visuals_api_login;

commit;

    or p_quoted_amount_micros is null or p_quoted_amount_micros<1
    or p_budget_ceiling_micros is null or p_budget_ceiling_micros<p_quoted_amount_micros
    or p_shot_hashes is null or pg_catalog.cardinality(p_shot_hashes)<>pg_catalog.jsonb_array_length(p_snapshot->'shots') then
   raise exception 'VIDEO_APPROVAL_ARGUMENTS_INVALID' using errcode='22023';
 end if;
 select pg_catalog.sum((x.value->>'estimatedCostMicros')::bigint) into v_total
 from pg_catalog.jsonb_array_elements(p_snapshot->'shots') x(value);
 if v_total is distinct from p_quoted_amount_micros then
   raise exception 'VIDEO_APPROVAL_SHOT_TOTAL_MISMATCH' using errcode='22023';
 end if;
 for v_index in 0..pg_catalog.jsonb_array_length(p_snapshot->'shots')-1 loop
   v_item:=p_snapshot->'shots'->v_index;
   v_hash:=p_shot_hashes[v_index+1];
   if pg_catalog.jsonb_typeof(v_item)<>'object'
      or coalesce(v_item->>'provider','')=''
      or coalesce(v_item->>'model','')=''
      or coalesce(v_item->>'estimatedCostMicros','') !~ '^[1-9][0-9]*$'
      or v_hash !~ '^[a-f0-9]{64}$'
      or ((v_item->>'approvedMaxAmountMicros') is not null and
          ((v_item->>'approvedMaxAmountMicros') !~ '^[1-9][0-9]*$' or
           (v_item->>'approvedMaxAmountMicros')::bigint < (v_item->>'estimatedCostMicros')::bigint)) then
     raise exception 'VIDEO_APPROVAL_SHOT_INVALID' using errcode='22023';
   end if;
   if ((v_item->>'approvedMaxAmountMicros')::bigint) > p_budget_ceiling_micros then
     raise exception 'VIDEO_APPROVAL_SHOT_EXCEEDS_BUDGET' using errcode='22023';
   end if;
 end loop;

 insert into executive_visuals.video_generation_approvals(
   id,owner_id,project_id,idempotency_key,request_hash,snapshot_json,currency,
   quoted_amount_micros,budget_ceiling_micros
 ) values(p_id,p_owner_id,p_project_id,p_idempotency_key,p_request_hash,p_snapshot,p_currency,
          p_quoted_amount_micros,p_budget_ceiling_micros)
 on conflict do nothing;

 select * into v_approval
 from executive_visuals.video_generation_approvals a
 where a.id=p_id and a.owner_id=p_owner_id and a.project_id=p_project_id
 for update;
 if not found or v_approval.idempotency_key is distinct from p_idempotency_key
    or v_approval.request_hash is distinct from p_request_hash
    or v_approval.snapshot_json is distinct from p_snapshot
    or v_approval.currency is distinct from p_currency
    or v_approval.quoted_amount_micros is distinct from p_quoted_amount_micros
    or v_approval.budget_ceiling_micros is distinct from p_budget_ceiling_micros then
   raise exception 'VIDEO_APPROVAL_IDEMPOTENCY_CONFLICT' using errcode='23505';
 end if;

 for v_index in 0..pg_catalog.jsonb_array_length(p_snapshot->'shots')-1 loop
   v_item:=p_snapshot->'shots'->v_index;
   v_hash:=p_shot_hashes[v_index+1];
   insert into executive_visuals.video_generation_approval_shots(
     approval_id,shot_index,owner_id,project_id,provider,model,request_hash,estimated_cost_micros
   ) values(p_id,v_index,p_owner_id,p_project_id,v_item->>'provider',v_item->>'model',v_hash,
            (v_item->>'estimatedCostMicros')::bigint)
   on conflict(approval_id,shot_index) do nothing;
   select * into v_shot from executive_visuals.video_generation_approval_shots s
   where s.approval_id=p_id and s.shot_index=v_index and s.owner_id=p_owner_id
   for update;
   if not found or v_shot.project_id is distinct from p_project_id
      or v_shot.provider is distinct from v_item->>'provider'
      or v_shot.model is distinct from v_item->>'model'
      or v_shot.request_hash is distinct from v_hash
      or v_shot.estimated_cost_micros is distinct from (v_item->>'estimatedCostMicros')::bigint then
     raise exception 'VIDEO_APPROVAL_SHOT_IDEMPOTENCY_CONFLICT' using errcode='23505';
   end if;
 end loop;
 return query select v_approval.id,v_approval.owner_id,v_approval.project_id,v_approval.request_hash,
   v_approval.snapshot_json,v_approval.currency,v_approval.quoted_amount_micros,
   v_approval.budget_ceiling_micros,v_approval.status;
end
$function$;

create or replace function executive_visuals.get_video_generation_approval_v1(
 p_id uuid,p_owner_id uuid,p_project_id uuid
) returns table(
 id uuid,owner_id uuid,project_id uuid,request_hash text,snapshot_json jsonb,currency text,
 quoted_amount_micros bigint,budget_ceiling_micros bigint,status text
)
language sql security definer set search_path=''
as $function$
 select a.id,a.owner_id,a.project_id,a.request_hash,a.snapshot_json,a.currency,
        a.quoted_amount_micros,a.budget_ceiling_micros,a.status
 from executive_visuals.video_generation_approvals a
 where a.id=p_id and a.owner_id=p_owner_id and a.project_id=p_project_id
 limit 1
$function$;

create or replace function executive_visuals.get_video_generation_approval_for_enqueue_v1(
 p_id uuid,p_owner_id uuid
) returns table(approval jsonb,shots jsonb)
language sql security definer set search_path=''
as $function$
 select pg_catalog.to_jsonb(a),
        coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
          'approval_id',s.approval_id,'shot_index',s.shot_index,'owner_id',s.owner_id,
          'project_id',s.project_id,'provider',s.provider,'model',s.model,
          'request_hash',s.request_hash,'estimated_cost_micros',s.estimated_cost_micros,
          'reserved_credits',s.reserved_credits,'budget_approval_id',s.budget_approval_id,
          'job_id',s.job_id
        ) order by s.shot_index),'[]'::jsonb)
 from executive_visuals.video_generation_approvals a
 left join executive_visuals.video_generation_approval_shots s
   on s.approval_id=a.id and s.owner_id=a.owner_id
 where a.id=p_id and a.owner_id=p_owner_id
 group by a.id
$function$;

create or replace function executive_visuals.enqueue_approved_video_generation_v1(
 p_id uuid,p_owner_id uuid,p_shot_reservations jsonb,p_budget_ttl_seconds integer default 900
) returns jsonb
language plpgsql security definer set search_path=''
as $function$
declare
 v_approval executive_visuals.video_generation_approvals%rowtype;
 v_shot executive_visuals.video_generation_approval_shots%rowtype;
 v_item jsonb; v_reservation jsonb; v_index integer; v_count integer;
 v_approved_max bigint; v_reserved_credits bigint; v_budget_id uuid;
 v_input jsonb; v_enqueue record; v_receipts jsonb:='[]'::jsonb;
begin
 if p_id is null or p_owner_id is null or p_shot_reservations is null
    or pg_catalog.jsonb_typeof(p_shot_reservations)<>'array'
    or p_budget_ttl_seconds is null or p_budget_ttl_seconds not between 60 and 3600 then
   raise exception 'VIDEO_APPROVAL_ENQUEUE_ARGUMENTS_INVALID' using errcode='22023';
 end if;
 select * into v_approval from executive_visuals.video_generation_approvals a
 where a.id=p_id and a.owner_id=p_owner_id for update;
 if not found then raise exception 'VIDEO_APPROVAL_NOT_FOUND' using errcode='P0002'; end if;
 select pg_catalog.count(*) into v_count from executive_visuals.video_generation_approval_shots s
 where s.approval_id=p_id and s.owner_id=p_owner_id;
 if v_count<>pg_catalog.jsonb_array_length(v_approval.snapshot_json->'shots')
    or v_count<>pg_catalog.jsonb_array_length(p_shot_reservations) then
   raise exception 'VIDEO_APPROVAL_SNAPSHOT_INVALID' using errcode='22023';
 end if;

 for v_shot in
   select s.* from executive_visuals.video_generation_approval_shots s
   where s.approval_id=p_id and s.owner_id=p_owner_id
   order by s.shot_index for update
 loop
   v_index:=v_shot.shot_index;
   v_item:=v_approval.snapshot_json->'shots'->v_index;
   v_reservation:=p_shot_reservations->v_index;
   if pg_catalog.jsonb_typeof(v_item)<>'object'
      or pg_catalog.jsonb_typeof(v_reservation)<>'object'
      or (v_reservation->>'shotIndex')::integer<>v_index
      or v_reservation->>'requestHash' is distinct from v_shot.request_hash
      or v_item->>'provider' is distinct from v_shot.provider
      or v_item->>'model' is distinct from v_shot.model
      or (v_item->>'estimatedCostMicros')::bigint is distinct from v_shot.estimated_cost_micros
      or coalesce(v_reservation->>'reservedCredits','') !~ '^[1-9][0-9]*$' then
     raise exception 'VIDEO_APPROVAL_SNAPSHOT_MISMATCH' using errcode='22023';
   end if;
   v_approved_max:=coalesce(nullif(v_item->>'approvedMaxAmountMicros','')::bigint,v_shot.estimated_cost_micros);
   if v_approved_max<v_shot.estimated_cost_micros or v_approved_max>v_approval.budget_ceiling_micros then
     raise exception 'VIDEO_APPROVAL_BUDGET_CEILING_INVALID' using errcode='22023';
   end if;
   v_reserved_credits:=(v_reservation->>'reservedCredits')::bigint;
   if v_reserved_credits>100000000 then raise exception 'VIDEO_CUSTOMER_CREDIT_QUOTE_INVALID' using errcode='22023'; end if;

   if v_shot.reserved_credits is null then
     v_budget_id:=pg_catalog.gen_random_uuid();
     insert into executive_visuals.video_generation_budget_approvals(
       id,owner_id,project_id,provider,model,request_hash,currency,approved_max_amount,approval_note,expires_at
     ) values(v_budget_id,p_owner_id,v_approval.project_id,v_shot.provider,v_shot.model,v_shot.request_hash,
       v_approval.currency,v_approved_max::numeric/1000000,
       'Approved production '||p_id::text||' shot '||v_index,
       pg_catalog.clock_timestamp()+pg_catalog.make_interval(secs=>p_budget_ttl_seconds));
     update executive_visuals.video_generation_approval_shots s
       set reserved_credits=v_reserved_credits,budget_approval_id=v_budget_id,updated_at=pg_catalog.clock_timestamp()
       where s.approval_id=p_id and s.shot_index=v_index and s.owner_id=p_owner_id;
   else
     if v_shot.reserved_credits<>v_reserved_credits or v_shot.budget_approval_id is null then
       raise exception 'VIDEO_APPROVAL_RESERVATION_CONFLICT' using errcode='23505';
     end if;
     v_budget_id:=v_shot.budget_approval_id;
   end if;

   v_input:=v_item||pg_catalog.jsonb_build_object(
     'provider',v_shot.provider,'model',v_shot.model,'requestHash',v_shot.request_hash,
     'approvalId',p_id,'approvalRequestHash',v_approval.request_hash,'shotIndex',v_index,
     'estimated_cost',pg_catalog.jsonb_build_object(
       'amount',v_shot.estimated_cost_micros::numeric/1000000,'currency',v_approval.currency));
   select * into v_enqueue from executive_visuals.enqueue_video_generation_job_v1(
     p_owner_id,v_approval.project_id,'video-shot:'||p_id::text||':'||v_index,
     v_input,v_budget_id,v_approved_max::numeric/1000000,v_reserved_credits,2);
   if v_enqueue.job_id is null or v_enqueue.budget_reservation_id is null or v_enqueue.credit_reservation_id is null then
     raise exception 'VIDEO_ENQUEUE_FINANCIAL_RESERVATION_FAILED';
   end if;
   update executive_visuals.video_generation_approval_shots s
     set job_id=v_enqueue.job_id,updated_at=pg_catalog.clock_timestamp()
     where s.approval_id=p_id and s.shot_index=v_index and s.owner_id=p_owner_id
       and (s.job_id is null or s.job_id=v_enqueue.job_id);
   if not found then raise exception 'VIDEO_APPROVAL_JOB_LINK_CONFLICT' using errcode='23505'; end if;
   v_receipts:=v_receipts||pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
     'jobId',v_enqueue.job_id,'shotIndex',v_index,'status',v_enqueue.job_status,
     'idempotentReplay',v_enqueue.idempotent_replay));
 end loop;
 update executive_visuals.video_generation_approvals a
   set status='processing',updated_at=pg_catalog.clock_timestamp()
   where a.id=p_id and a.owner_id=p_owner_id;
 return v_receipts;
end
$function$;

revoke all on function executive_visuals.register_video_generation_approval_v1(uuid,uuid,uuid,text,text,jsonb,text,bigint,bigint,text[]) from public;
revoke all on function executive_visuals.get_video_generation_approval_v1(uuid,uuid,uuid) from public;
revoke all on function executive_visuals.get_video_generation_approval_for_enqueue_v1(uuid,uuid) from public;
revoke all on function executive_visuals.enqueue_approved_video_generation_v1(uuid,uuid,jsonb,integer) from public;
grant usage on schema executive_visuals to executive_visuals_api_login;
grant execute on function executive_visuals.register_video_generation_approval_v1(uuid,uuid,uuid,text,text,jsonb,text,bigint,bigint,text[]) to executive_visuals_api_login;
grant execute on function executive_visuals.get_video_generation_approval_v1(uuid,uuid,uuid) to executive_visuals_api_login;
grant execute on function executive_visuals.get_video_generation_approval_for_enqueue_v1(uuid,uuid) to executive_visuals_api_login;
grant execute on function executive_visuals.enqueue_approved_video_generation_v1(uuid,uuid,jsonb,integer) to executive_visuals_api_login;

commit;

      or ((v_item->>'approvedMaxAmountMicros') is not null and
          ((v_item->>'approvedMaxAmountMicros') !~ '^[1-9][0-9]*$' or
           (v_item->>'approvedMaxAmountMicros')::bigint < (v_item->>'estimatedCostMicros')::bigint)) then
     raise exception 'VIDEO_APPROVAL_SHOT_INVALID' using errcode='22023';
   end if;
   if ((v_item->>'approvedMaxAmountMicros')::bigint) > p_budget_ceiling_micros then
     raise exception 'VIDEO_APPROVAL_SHOT_EXCEEDS_BUDGET' using errcode='22023';
   end if;
 end loop;

 insert into executive_visuals.video_generation_approvals(
   id,owner_id,project_id,idempotency_key,request_hash,snapshot_json,currency,
   quoted_amount_micros,budget_ceiling_micros
 ) values(p_id,p_owner_id,p_project_id,p_idempotency_key,p_request_hash,p_snapshot,p_currency,
          p_quoted_amount_micros,p_budget_ceiling_micros)
 on conflict do nothing;

 select * into v_approval
 from executive_visuals.video_generation_approvals a
 where a.id=p_id and a.owner_id=p_owner_id and a.project_id=p_project_id
 for update;
 if not found or v_approval.idempotency_key is distinct from p_idempotency_key
    or v_approval.request_hash is distinct from p_request_hash
    or v_approval.snapshot_json is distinct from p_snapshot
    or v_approval.currency is distinct from p_currency
    or v_approval.quoted_amount_micros is distinct from p_quoted_amount_micros
    or v_approval.budget_ceiling_micros is distinct from p_budget_ceiling_micros then
   raise exception 'VIDEO_APPROVAL_IDEMPOTENCY_CONFLICT' using errcode='23505';
 end if;

 for v_index in 0..pg_catalog.jsonb_array_length(p_snapshot->'shots')-1 loop
   v_item:=p_snapshot->'shots'->v_index;
   v_hash:=p_shot_hashes[v_index+1];
   insert into executive_visuals.video_generation_approval_shots(
     approval_id,shot_index,owner_id,project_id,provider,model,request_hash,estimated_cost_micros
   ) values(p_id,v_index,p_owner_id,p_project_id,v_item->>'provider',v_item->>'model',v_hash,
            (v_item->>'estimatedCostMicros')::bigint)
   on conflict(approval_id,shot_index) do nothing;
   select * into v_shot from executive_visuals.video_generation_approval_shots s
   where s.approval_id=p_id and s.shot_index=v_index and s.owner_id=p_owner_id
   for update;
   if not found or v_shot.project_id is distinct from p_project_id
      or v_shot.provider is distinct from v_item->>'provider'
      or v_shot.model is distinct from v_item->>'model'
      or v_shot.request_hash is distinct from v_hash
      or v_shot.estimated_cost_micros is distinct from (v_item->>'estimatedCostMicros')::bigint then
     raise exception 'VIDEO_APPROVAL_SHOT_IDEMPOTENCY_CONFLICT' using errcode='23505';
   end if;
 end loop;
 return query select v_approval.id,v_approval.owner_id,v_approval.project_id,v_approval.request_hash,
   v_approval.snapshot_json,v_approval.currency,v_approval.quoted_amount_micros,
   v_approval.budget_ceiling_micros,v_approval.status;
end
$function$;

create or replace function executive_visuals.get_video_generation_approval_v1(
 p_id uuid,p_owner_id uuid,p_project_id uuid
) returns table(
 id uuid,owner_id uuid,project_id uuid,request_hash text,snapshot_json jsonb,currency text,
 quoted_amount_micros bigint,budget_ceiling_micros bigint,status text
)
language sql security definer set search_path=''
as $function$
 select a.id,a.owner_id,a.project_id,a.request_hash,a.snapshot_json,a.currency,
        a.quoted_amount_micros,a.budget_ceiling_micros,a.status
 from executive_visuals.video_generation_approvals a
 where a.id=p_id and a.owner_id=p_owner_id and a.project_id=p_project_id
 limit 1
$function$;

create or replace function executive_visuals.get_video_generation_approval_for_enqueue_v1(
 p_id uuid,p_owner_id uuid
) returns table(approval jsonb,shots jsonb)
language sql security definer set search_path=''
as $function$
 select pg_catalog.to_jsonb(a),
        coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
          'approval_id',s.approval_id,'shot_index',s.shot_index,'owner_id',s.owner_id,
          'project_id',s.project_id,'provider',s.provider,'model',s.model,
          'request_hash',s.request_hash,'estimated_cost_micros',s.estimated_cost_micros,
          'reserved_credits',s.reserved_credits,'budget_approval_id',s.budget_approval_id,
          'job_id',s.job_id
        ) order by s.shot_index),'[]'::jsonb)
 from executive_visuals.video_generation_approvals a
 left join executive_visuals.video_generation_approval_shots s
   on s.approval_id=a.id and s.owner_id=a.owner_id
 where a.id=p_id and a.owner_id=p_owner_id
 group by a.id
$function$;

create or replace function executive_visuals.enqueue_approved_video_generation_v1(
 p_id uuid,p_owner_id uuid,p_shot_reservations jsonb,p_budget_ttl_seconds integer default 900
) returns jsonb
language plpgsql security definer set search_path=''
as $function$
declare
 v_approval executive_visuals.video_generation_approvals%rowtype;
 v_shot executive_visuals.video_generation_approval_shots%rowtype;
 v_item jsonb; v_reservation jsonb; v_index integer; v_count integer;
 v_approved_max bigint; v_reserved_credits bigint; v_budget_id uuid;
 v_input jsonb; v_enqueue record; v_receipts jsonb:='[]'::jsonb;
begin
 if p_id is null or p_owner_id is null or p_shot_reservations is null
    or pg_catalog.jsonb_typeof(p_shot_reservations)<>'array'
    or p_budget_ttl_seconds is null or p_budget_ttl_seconds not between 60 and 3600 then
   raise exception 'VIDEO_APPROVAL_ENQUEUE_ARGUMENTS_INVALID' using errcode='22023';
 end if;
 select * into v_approval from executive_visuals.video_generation_approvals a
 where a.id=p_id and a.owner_id=p_owner_id for update;
 if not found then raise exception 'VIDEO_APPROVAL_NOT_FOUND' using errcode='P0002'; end if;
 select pg_catalog.count(*) into v_count from executive_visuals.video_generation_approval_shots s
 where s.approval_id=p_id and s.owner_id=p_owner_id;
 if v_count<>pg_catalog.jsonb_array_length(v_approval.snapshot_json->'shots')
    or v_count<>pg_catalog.jsonb_array_length(p_shot_reservations) then
   raise exception 'VIDEO_APPROVAL_SNAPSHOT_INVALID' using errcode='22023';
 end if;

 for v_shot in
   select s.* from executive_visuals.video_generation_approval_shots s
   where s.approval_id=p_id and s.owner_id=p_owner_id
   order by s.shot_index for update
 loop
   v_index:=v_shot.shot_index;
   v_item:=v_approval.snapshot_json->'shots'->v_index;
   v_reservation:=p_shot_reservations->v_index;
   if pg_catalog.jsonb_typeof(v_item)<>'object'
      or pg_catalog.jsonb_typeof(v_reservation)<>'object'
      or (v_reservation->>'shotIndex')::integer<>v_index
      or v_reservation->>'requestHash' is distinct from v_shot.request_hash
      or v_item->>'provider' is distinct from v_shot.provider
      or v_item->>'model' is distinct from v_shot.model
      or (v_item->>'estimatedCostMicros')::bigint is distinct from v_shot.estimated_cost_micros
      or coalesce(v_reservation->>'reservedCredits','') !~ '^[1-9][0-9]*$' then
     raise exception 'VIDEO_APPROVAL_SNAPSHOT_MISMATCH' using errcode='22023';
   end if;
   v_approved_max:=coalesce(nullif(v_item->>'approvedMaxAmountMicros','')::bigint,v_shot.estimated_cost_micros);
   if v_approved_max<v_shot.estimated_cost_micros or v_approved_max>v_approval.budget_ceiling_micros then
     raise exception 'VIDEO_APPROVAL_BUDGET_CEILING_INVALID' using errcode='22023';
   end if;
   v_reserved_credits:=(v_reservation->>'reservedCredits')::bigint;
   if v_reserved_credits>100000000 then raise exception 'VIDEO_CUSTOMER_CREDIT_QUOTE_INVALID' using errcode='22023'; end if;

   if v_shot.reserved_credits is null then
     v_budget_id:=pg_catalog.gen_random_uuid();
     insert into executive_visuals.video_generation_budget_approvals(
       id,owner_id,project_id,provider,model,request_hash,currency,approved_max_amount,approval_note,expires_at
     ) values(v_budget_id,p_owner_id,v_approval.project_id,v_shot.provider,v_shot.model,v_shot.request_hash,
       v_approval.currency,v_approved_max::numeric/1000000,
       'Approved production '||p_id::text||' shot '||v_index,
       pg_catalog.clock_timestamp()+pg_catalog.make_interval(secs=>p_budget_ttl_seconds));
     update executive_visuals.video_generation_approval_shots s
       set reserved_credits=v_reserved_credits,budget_approval_id=v_budget_id,updated_at=pg_catalog.clock_timestamp()
       where s.approval_id=p_id and s.shot_index=v_index and s.owner_id=p_owner_id;
   else
     if v_shot.reserved_credits<>v_reserved_credits or v_shot.budget_approval_id is null then
       raise exception 'VIDEO_APPROVAL_RESERVATION_CONFLICT' using errcode='23505';
     end if;
     v_budget_id:=v_shot.budget_approval_id;
   end if;

   v_input:=v_item||pg_catalog.jsonb_build_object(
     'provider',v_shot.provider,'model',v_shot.model,'requestHash',v_shot.request_hash,
     'approvalId',p_id,'approvalRequestHash',v_approval.request_hash,'shotIndex',v_index,
     'estimated_cost',pg_catalog.jsonb_build_object(
       'amount',v_shot.estimated_cost_micros::numeric/1000000,'currency',v_approval.currency));
   select * into v_enqueue from executive_visuals.enqueue_video_generation_job_v1(
     p_owner_id,v_approval.project_id,'video-shot:'||p_id::text||':'||v_index,
     v_input,v_budget_id,v_approved_max::numeric/1000000,v_reserved_credits,2);
   if v_enqueue.job_id is null or v_enqueue.budget_reservation_id is null or v_enqueue.credit_reservation_id is null then
     raise exception 'VIDEO_ENQUEUE_FINANCIAL_RESERVATION_FAILED';
   end if;
   update executive_visuals.video_generation_approval_shots s
     set job_id=v_enqueue.job_id,updated_at=pg_catalog.clock_timestamp()
     where s.approval_id=p_id and s.shot_index=v_index and s.owner_id=p_owner_id
       and (s.job_id is null or s.job_id=v_enqueue.job_id);
   if not found then raise exception 'VIDEO_APPROVAL_JOB_LINK_CONFLICT' using errcode='23505'; end if;
   v_receipts:=v_receipts||pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
     'jobId',v_enqueue.job_id,'shotIndex',v_index,'status',v_enqueue.job_status,
     'idempotentReplay',v_enqueue.idempotent_replay));
 end loop;
 update executive_visuals.video_generation_approvals a
   set status='processing',updated_at=pg_catalog.clock_timestamp()
   where a.id=p_id and a.owner_id=p_owner_id;
 return v_receipts;
end
$function$;

revoke all on function executive_visuals.register_video_generation_approval_v1(uuid,uuid,uuid,text,text,jsonb,text,bigint,bigint,text[]) from public;
revoke all on function executive_visuals.get_video_generation_approval_v1(uuid,uuid,uuid) from public;
revoke all on function executive_visuals.get_video_generation_approval_for_enqueue_v1(uuid,uuid) from public;
revoke all on function executive_visuals.enqueue_approved_video_generation_v1(uuid,uuid,jsonb,integer) from public;
grant usage on schema executive_visuals to executive_visuals_api_login;
grant execute on function executive_visuals.register_video_generation_approval_v1(uuid,uuid,uuid,text,text,jsonb,text,bigint,bigint,text[]) to executive_visuals_api_login;
grant execute on function executive_visuals.get_video_generation_approval_v1(uuid,uuid,uuid) to executive_visuals_api_login;
grant execute on function executive_visuals.get_video_generation_approval_for_enqueue_v1(uuid,uuid) to executive_visuals_api_login;
grant execute on function executive_visuals.enqueue_approved_video_generation_v1(uuid,uuid,jsonb,integer) to executive_visuals_api_login;

commit;

    or p_quoted_amount_micros is null or p_quoted_amount_micros<1
    or p_budget_ceiling_micros is null or p_budget_ceiling_micros<p_quoted_amount_micros
    or p_shot_hashes is null or pg_catalog.cardinality(p_shot_hashes)<>pg_catalog.jsonb_array_length(p_snapshot->'shots') then
   raise exception 'VIDEO_APPROVAL_ARGUMENTS_INVALID' using errcode='22023';
 end if;
 select pg_catalog.sum((x.value->>'estimatedCostMicros')::bigint) into v_total
 from pg_catalog.jsonb_array_elements(p_snapshot->'shots') x(value);
 if v_total is distinct from p_quoted_amount_micros then
   raise exception 'VIDEO_APPROVAL_SHOT_TOTAL_MISMATCH' using errcode='22023';
 end if;
 for v_index in 0..pg_catalog.jsonb_array_length(p_snapshot->'shots')-1 loop
   v_item:=p_snapshot->'shots'->v_index;
   v_hash:=p_shot_hashes[v_index+1];
   if pg_catalog.jsonb_typeof(v_item)<>'object'
      or coalesce(v_item->>'provider','')=''
      or coalesce(v_item->>'model','')=''
      or coalesce(v_item->>'estimatedCostMicros','') !~ '^[1-9][0-9]*$'
      or v_hash !~ '^[a-f0-9]{64}$'
      or ((v_item->>'approvedMaxAmountMicros') is not null and
          ((v_item->>'approvedMaxAmountMicros') !~ '^[1-9][0-9]*$' or
           (v_item->>'approvedMaxAmountMicros')::bigint < (v_item->>'estimatedCostMicros')::bigint)) then
     raise exception 'VIDEO_APPROVAL_SHOT_INVALID' using errcode='22023';
   end if;
   if ((v_item->>'approvedMaxAmountMicros')::bigint) > p_budget_ceiling_micros then
     raise exception 'VIDEO_APPROVAL_SHOT_EXCEEDS_BUDGET' using errcode='22023';
   end if;
 end loop;

 insert into executive_visuals.video_generation_approvals(
   id,owner_id,project_id,idempotency_key,request_hash,snapshot_json,currency,
   quoted_amount_micros,budget_ceiling_micros
 ) values(p_id,p_owner_id,p_project_id,p_idempotency_key,p_request_hash,p_snapshot,p_currency,
          p_quoted_amount_micros,p_budget_ceiling_micros)
 on conflict do nothing;

 select * into v_approval
 from executive_visuals.video_generation_approvals a
 where a.id=p_id and a.owner_id=p_owner_id and a.project_id=p_project_id
 for update;
 if not found or v_approval.idempotency_key is distinct from p_idempotency_key
    or v_approval.request_hash is distinct from p_request_hash
    or v_approval.snapshot_json is distinct from p_snapshot
    or v_approval.currency is distinct from p_currency
    or v_approval.quoted_amount_micros is distinct from p_quoted_amount_micros
    or v_approval.budget_ceiling_micros is distinct from p_budget_ceiling_micros then
   raise exception 'VIDEO_APPROVAL_IDEMPOTENCY_CONFLICT' using errcode='23505';
 end if;

 for v_index in 0..pg_catalog.jsonb_array_length(p_snapshot->'shots')-1 loop
   v_item:=p_snapshot->'shots'->v_index;
   v_hash:=p_shot_hashes[v_index+1];
   insert into executive_visuals.video_generation_approval_shots(
     approval_id,shot_index,owner_id,project_id,provider,model,request_hash,estimated_cost_micros
   ) values(p_id,v_index,p_owner_id,p_project_id,v_item->>'provider',v_item->>'model',v_hash,
            (v_item->>'estimatedCostMicros')::bigint)
   on conflict(approval_id,shot_index) do nothing;
   select * into v_shot from executive_visuals.video_generation_approval_shots s
   where s.approval_id=p_id and s.shot_index=v_index and s.owner_id=p_owner_id
   for update;
   if not found or v_shot.project_id is distinct from p_project_id
      or v_shot.provider is distinct from v_item->>'provider'
      or v_shot.model is distinct from v_item->>'model'
      or v_shot.request_hash is distinct from v_hash
      or v_shot.estimated_cost_micros is distinct from (v_item->>'estimatedCostMicros')::bigint then
     raise exception 'VIDEO_APPROVAL_SHOT_IDEMPOTENCY_CONFLICT' using errcode='23505';
   end if;
 end loop;
 return query select v_approval.id,v_approval.owner_id,v_approval.project_id,v_approval.request_hash,
   v_approval.snapshot_json,v_approval.currency,v_approval.quoted_amount_micros,
   v_approval.budget_ceiling_micros,v_approval.status;
end
$function$;

create or replace function executive_visuals.get_video_generation_approval_v1(
 p_id uuid,p_owner_id uuid,p_project_id uuid
) returns table(
 id uuid,owner_id uuid,project_id uuid,request_hash text,snapshot_json jsonb,currency text,
 quoted_amount_micros bigint,budget_ceiling_micros bigint,status text
)
language sql security definer set search_path=''
as $function$
 select a.id,a.owner_id,a.project_id,a.request_hash,a.snapshot_json,a.currency,
        a.quoted_amount_micros,a.budget_ceiling_micros,a.status
 from executive_visuals.video_generation_approvals a
 where a.id=p_id and a.owner_id=p_owner_id and a.project_id=p_project_id
 limit 1
$function$;

create or replace function executive_visuals.get_video_generation_approval_for_enqueue_v1(
 p_id uuid,p_owner_id uuid
) returns table(approval jsonb,shots jsonb)
language sql security definer set search_path=''
as $function$
 select pg_catalog.to_jsonb(a),
        coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
          'approval_id',s.approval_id,'shot_index',s.shot_index,'owner_id',s.owner_id,
          'project_id',s.project_id,'provider',s.provider,'model',s.model,
          'request_hash',s.request_hash,'estimated_cost_micros',s.estimated_cost_micros,
          'reserved_credits',s.reserved_credits,'budget_approval_id',s.budget_approval_id,
          'job_id',s.job_id
        ) order by s.shot_index),'[]'::jsonb)
 from executive_visuals.video_generation_approvals a
 left join executive_visuals.video_generation_approval_shots s
   on s.approval_id=a.id and s.owner_id=a.owner_id
 where a.id=p_id and a.owner_id=p_owner_id
 group by a.id
$function$;

create or replace function executive_visuals.enqueue_approved_video_generation_v1(
 p_id uuid,p_owner_id uuid,p_shot_reservations jsonb,p_budget_ttl_seconds integer default 900
) returns jsonb
language plpgsql security definer set search_path=''
as $function$
declare
 v_approval executive_visuals.video_generation_approvals%rowtype;
 v_shot executive_visuals.video_generation_approval_shots%rowtype;
 v_item jsonb; v_reservation jsonb; v_index integer; v_count integer;
 v_approved_max bigint; v_reserved_credits bigint; v_budget_id uuid;
 v_input jsonb; v_enqueue record; v_receipts jsonb:='[]'::jsonb;
begin
 if p_id is null or p_owner_id is null or p_shot_reservations is null
    or pg_catalog.jsonb_typeof(p_shot_reservations)<>'array'
    or p_budget_ttl_seconds is null or p_budget_ttl_seconds not between 60 and 3600 then
   raise exception 'VIDEO_APPROVAL_ENQUEUE_ARGUMENTS_INVALID' using errcode='22023';
 end if;
 select * into v_approval from executive_visuals.video_generation_approvals a
 where a.id=p_id and a.owner_id=p_owner_id for update;
 if not found then raise exception 'VIDEO_APPROVAL_NOT_FOUND' using errcode='P0002'; end if;
 select pg_catalog.count(*) into v_count from executive_visuals.video_generation_approval_shots s
 where s.approval_id=p_id and s.owner_id=p_owner_id;
 if v_count<>pg_catalog.jsonb_array_length(v_approval.snapshot_json->'shots')
    or v_count<>pg_catalog.jsonb_array_length(p_shot_reservations) then
   raise exception 'VIDEO_APPROVAL_SNAPSHOT_INVALID' using errcode='22023';
 end if;

 for v_shot in
   select s.* from executive_visuals.video_generation_approval_shots s
   where s.approval_id=p_id and s.owner_id=p_owner_id
   order by s.shot_index for update
 loop
   v_index:=v_shot.shot_index;
   v_item:=v_approval.snapshot_json->'shots'->v_index;
   v_reservation:=p_shot_reservations->v_index;
   if pg_catalog.jsonb_typeof(v_item)<>'object'
      or pg_catalog.jsonb_typeof(v_reservation)<>'object'
      or (v_reservation->>'shotIndex')::integer<>v_index
      or v_reservation->>'requestHash' is distinct from v_shot.request_hash
      or v_item->>'provider' is distinct from v_shot.provider
      or v_item->>'model' is distinct from v_shot.model
      or (v_item->>'estimatedCostMicros')::bigint is distinct from v_shot.estimated_cost_micros
      or coalesce(v_reservation->>'reservedCredits','') !~ '^[1-9][0-9]*$' then
     raise exception 'VIDEO_APPROVAL_SNAPSHOT_MISMATCH' using errcode='22023';
   end if;
   v_approved_max:=coalesce(nullif(v_item->>'approvedMaxAmountMicros','')::bigint,v_shot.estimated_cost_micros);
   if v_approved_max<v_shot.estimated_cost_micros or v_approved_max>v_approval.budget_ceiling_micros then
     raise exception 'VIDEO_APPROVAL_BUDGET_CEILING_INVALID' using errcode='22023';
   end if;
   v_reserved_credits:=(v_reservation->>'reservedCredits')::bigint;
   if v_reserved_credits>100000000 then raise exception 'VIDEO_CUSTOMER_CREDIT_QUOTE_INVALID' using errcode='22023'; end if;

   if v_shot.reserved_credits is null then
     v_budget_id:=pg_catalog.gen_random_uuid();
     insert into executive_visuals.video_generation_budget_approvals(
       id,owner_id,project_id,provider,model,request_hash,currency,approved_max_amount,approval_note,expires_at
     ) values(v_budget_id,p_owner_id,v_approval.project_id,v_shot.provider,v_shot.model,v_shot.request_hash,
       v_approval.currency,v_approved_max::numeric/1000000,
       'Approved production '||p_id::text||' shot '||v_index,
       pg_catalog.clock_timestamp()+pg_catalog.make_interval(secs=>p_budget_ttl_seconds));
     update executive_visuals.video_generation_approval_shots s
       set reserved_credits=v_reserved_credits,budget_approval_id=v_budget_id,updated_at=pg_catalog.clock_timestamp()
       where s.approval_id=p_id and s.shot_index=v_index and s.owner_id=p_owner_id;
   else
     if v_shot.reserved_credits<>v_reserved_credits or v_shot.budget_approval_id is null then
       raise exception 'VIDEO_APPROVAL_RESERVATION_CONFLICT' using errcode='23505';
     end if;
     v_budget_id:=v_shot.budget_approval_id;
   end if;

   v_input:=v_item||pg_catalog.jsonb_build_object(
     'provider',v_shot.provider,'model',v_shot.model,'requestHash',v_shot.request_hash,
     'approvalId',p_id,'approvalRequestHash',v_approval.request_hash,'shotIndex',v_index,
     'estimated_cost',pg_catalog.jsonb_build_object(
       'amount',v_shot.estimated_cost_micros::numeric/1000000,'currency',v_approval.currency));
   select * into v_enqueue from executive_visuals.enqueue_video_generation_job_v1(
     p_owner_id,v_approval.project_id,'video-shot:'||p_id::text||':'||v_index,
     v_input,v_budget_id,v_approved_max::numeric/1000000,v_reserved_credits,2);
   if v_enqueue.job_id is null or v_enqueue.budget_reservation_id is null or v_enqueue.credit_reservation_id is null then
     raise exception 'VIDEO_ENQUEUE_FINANCIAL_RESERVATION_FAILED';
   end if;
   update executive_visuals.video_generation_approval_shots s
     set job_id=v_enqueue.job_id,updated_at=pg_catalog.clock_timestamp()
     where s.approval_id=p_id and s.shot_index=v_index and s.owner_id=p_owner_id
       and (s.job_id is null or s.job_id=v_enqueue.job_id);
   if not found then raise exception 'VIDEO_APPROVAL_JOB_LINK_CONFLICT' using errcode='23505'; end if;
   v_receipts:=v_receipts||pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
     'jobId',v_enqueue.job_id,'shotIndex',v_index,'status',v_enqueue.job_status,
     'idempotentReplay',v_enqueue.idempotent_replay));
 end loop;
 update executive_visuals.video_generation_approvals a
   set status='processing',updated_at=pg_catalog.clock_timestamp()
   where a.id=p_id and a.owner_id=p_owner_id;
 return v_receipts;
end
$function$;

revoke all on function executive_visuals.register_video_generation_approval_v1(uuid,uuid,uuid,text,text,jsonb,text,bigint,bigint,text[]) from public;
revoke all on function executive_visuals.get_video_generation_approval_v1(uuid,uuid,uuid) from public;
revoke all on function executive_visuals.get_video_generation_approval_for_enqueue_v1(uuid,uuid) from public;
revoke all on function executive_visuals.enqueue_approved_video_generation_v1(uuid,uuid,jsonb,integer) from public;
grant usage on schema executive_visuals to executive_visuals_api_login;
grant execute on function executive_visuals.register_video_generation_approval_v1(uuid,uuid,uuid,text,text,jsonb,text,bigint,bigint,text[]) to executive_visuals_api_login;
grant execute on function executive_visuals.get_video_generation_approval_v1(uuid,uuid,uuid) to executive_visuals_api_login;
grant execute on function executive_visuals.get_video_generation_approval_for_enqueue_v1(uuid,uuid) to executive_visuals_api_login;
grant execute on function executive_visuals.enqueue_approved_video_generation_v1(uuid,uuid,jsonb,integer) to executive_visuals_api_login;

commit;

    or p_quoted_amount_micros is null or p_quoted_amount_micros<1
    or p_budget_ceiling_micros is null or p_budget_ceiling_micros<p_quoted_amount_micros
    or p_shot_hashes is null or pg_catalog.cardinality(p_shot_hashes)<>pg_catalog.jsonb_array_length(p_snapshot->'shots') then
   raise exception 'VIDEO_APPROVAL_ARGUMENTS_INVALID' using errcode='22023';
 end if;
 select pg_catalog.sum((x.value->>'estimatedCostMicros')::bigint) into v_total
 from pg_catalog.jsonb_array_elements(p_snapshot->'shots') x(value);
 if v_total is distinct from p_quoted_amount_micros then
   raise exception 'VIDEO_APPROVAL_SHOT_TOTAL_MISMATCH' using errcode='22023';
 end if;
 for v_index in 0..pg_catalog.jsonb_array_length(p_snapshot->'shots')-1 loop
   v_item:=p_snapshot->'shots'->v_index;
   v_hash:=p_shot_hashes[v_index+1];
   if pg_catalog.jsonb_typeof(v_item)<>'object'
      or coalesce(v_item->>'provider','')=''
      or coalesce(v_item->>'model','')=''
      or coalesce(v_item->>'estimatedCostMicros','') !~ '^[1-9][0-9]*$'
       or v_hash is null or v_hash !~ '^[a-f0-9]{64}$'
      or ((v_item->>'approvedMaxAmountMicros') is not null and
          ((v_item->>'approvedMaxAmountMicros') !~ '^[1-9][0-9]*$' or
           (v_item->>'approvedMaxAmountMicros')::bigint < (v_item->>'estimatedCostMicros')::bigint)) then
     raise exception 'VIDEO_APPROVAL_SHOT_INVALID' using errcode='22023';
   end if;
   if coalesce((v_item->>'approvedMaxAmountMicros')::bigint,(v_item->>'estimatedCostMicros')::bigint) > p_budget_ceiling_micros then
     raise exception 'VIDEO_APPROVAL_SHOT_EXCEEDS_BUDGET' using errcode='22023';
   end if;
 end loop;

 insert into executive_visuals.video_generation_approvals(
   id,owner_id,project_id,idempotency_key,request_hash,snapshot_json,currency,
   quoted_amount_micros,budget_ceiling_micros
 ) values(p_id,p_owner_id,p_project_id,p_idempotency_key,p_request_hash,p_snapshot,p_currency,
          p_quoted_amount_micros,p_budget_ceiling_micros)
 on conflict do nothing;

 select * into v_approval
 from executive_visuals.video_generation_approvals a
 where a.id=p_id and a.owner_id=p_owner_id and a.project_id=p_project_id
 for update;
 if not found or v_approval.idempotency_key is distinct from p_idempotency_key
    or v_approval.request_hash is distinct from p_request_hash
    or v_approval.snapshot_json is distinct from p_snapshot
    or v_approval.currency is distinct from p_currency
    or v_approval.quoted_amount_micros is distinct from p_quoted_amount_micros
    or v_approval.budget_ceiling_micros is distinct from p_budget_ceiling_micros then
   raise exception 'VIDEO_APPROVAL_IDEMPOTENCY_CONFLICT' using errcode='23505';
 end if;

 for v_index in 0..pg_catalog.jsonb_array_length(p_snapshot->'shots')-1 loop
   v_item:=p_snapshot->'shots'->v_index;
   v_hash:=p_shot_hashes[v_index+1];
   insert into executive_visuals.video_generation_approval_shots(
     approval_id,shot_index,owner_id,project_id,provider,model,request_hash,estimated_cost_micros
   ) values(p_id,v_index,p_owner_id,p_project_id,v_item->>'provider',v_item->>'model',v_hash,
            (v_item->>'estimatedCostMicros')::bigint)
   on conflict(approval_id,shot_index) do nothing;
   select * into v_shot from executive_visuals.video_generation_approval_shots s
   where s.approval_id=p_id and s.shot_index=v_index and s.owner_id=p_owner_id
   for update;
   if not found or v_shot.project_id is distinct from p_project_id
      or v_shot.provider is distinct from v_item->>'provider'
      or v_shot.model is distinct from v_item->>'model'
      or v_shot.request_hash is distinct from v_hash
      or v_shot.estimated_cost_micros is distinct from (v_item->>'estimatedCostMicros')::bigint then
     raise exception 'VIDEO_APPROVAL_SHOT_IDEMPOTENCY_CONFLICT' using errcode='23505';
   end if;
 end loop;
 return query select v_approval.id,v_approval.owner_id,v_approval.project_id,v_approval.request_hash,
   v_approval.snapshot_json,v_approval.currency,v_approval.quoted_amount_micros,
   v_approval.budget_ceiling_micros,v_approval.status;
end
$function$;

create or replace function executive_visuals.get_video_generation_approval_v1(
 p_id uuid,p_owner_id uuid,p_project_id uuid
) returns table(
 id uuid,owner_id uuid,project_id uuid,request_hash text,snapshot_json jsonb,currency text,
 quoted_amount_micros bigint,budget_ceiling_micros bigint,status text
)
language sql security definer set search_path=''
as $function$
 select a.id,a.owner_id,a.project_id,a.request_hash,a.snapshot_json,a.currency,
        a.quoted_amount_micros,a.budget_ceiling_micros,a.status
 from executive_visuals.video_generation_approvals a
 where a.id=p_id and a.owner_id=p_owner_id and a.project_id=p_project_id
 limit 1
$function$;

create or replace function executive_visuals.get_video_generation_approval_for_enqueue_v1(
 p_id uuid,p_owner_id uuid
) returns table(approval jsonb,shots jsonb)
language sql security definer set search_path=''
as $function$
 select pg_catalog.to_jsonb(a),
        coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
          'approval_id',s.approval_id,'shot_index',s.shot_index,'owner_id',s.owner_id,
          'project_id',s.project_id,'provider',s.provider,'model',s.model,
          'request_hash',s.request_hash,'estimated_cost_micros',s.estimated_cost_micros,
          'reserved_credits',s.reserved_credits,'budget_approval_id',s.budget_approval_id,
          'job_id',s.job_id
        ) order by s.shot_index) filter (where s.approval_id is not null),'[]'::jsonb)
 from executive_visuals.video_generation_approvals a
 left join executive_visuals.video_generation_approval_shots s
   on s.approval_id=a.id and s.owner_id=a.owner_id
 where a.id=p_id and a.owner_id=p_owner_id
 group by a.id
$function$;

create or replace function executive_visuals.enqueue_approved_video_generation_v1(
 p_id uuid,p_owner_id uuid,p_shot_reservations jsonb,p_budget_ttl_seconds integer default 900
) returns jsonb
language plpgsql security definer set search_path=''
as $function$
declare
 v_approval executive_visuals.video_generation_approvals%rowtype;
 v_shot executive_visuals.video_generation_approval_shots%rowtype;
 v_item jsonb; v_reservation jsonb; v_index integer; v_count integer;
 v_approved_max bigint; v_reserved_credits bigint; v_budget_id uuid;
 v_input jsonb; v_enqueue record; v_receipts jsonb:='[]'::jsonb;
begin
 if p_id is null or p_owner_id is null or p_shot_reservations is null
    or pg_catalog.jsonb_typeof(p_shot_reservations)<>'array'
    or p_budget_ttl_seconds is null or p_budget_ttl_seconds not between 30 and 900 then
   raise exception 'VIDEO_APPROVAL_ENQUEUE_ARGUMENTS_INVALID' using errcode='22023';
 end if;
 select * into v_approval from executive_visuals.video_generation_approvals a
 where a.id=p_id and a.owner_id=p_owner_id for update;
 if not found then raise exception 'VIDEO_APPROVAL_NOT_FOUND' using errcode='P0002'; end if;
 select pg_catalog.count(*) into v_count from executive_visuals.video_generation_approval_shots s
 where s.approval_id=p_id and s.owner_id=p_owner_id;
 if v_count<>pg_catalog.jsonb_array_length(v_approval.snapshot_json->'shots')
    or v_count<>pg_catalog.jsonb_array_length(p_shot_reservations) then
   raise exception 'VIDEO_APPROVAL_SNAPSHOT_INVALID' using errcode='22023';
 end if;

 for v_shot in
   select s.* from executive_visuals.video_generation_approval_shots s
   where s.approval_id=p_id and s.owner_id=p_owner_id
   order by s.shot_index for update
 loop
   v_index:=v_shot.shot_index;
   v_item:=v_approval.snapshot_json->'shots'->v_index;
   v_reservation:=p_shot_reservations->v_index;
   if pg_catalog.jsonb_typeof(v_item)<>'object'
      or pg_catalog.jsonb_typeof(v_reservation)<>'object'
      or coalesce(v_reservation->>'shotIndex','') !~ '^(0|[1-9][0-9]*)
      or v_reservation->>'requestHash' is distinct from v_shot.request_hash
      or v_item->>'provider' is distinct from v_shot.provider
      or v_item->>'model' is distinct from v_shot.model
      or (v_item->>'estimatedCostMicros')::bigint is distinct from v_shot.estimated_cost_micros
      or coalesce(v_reservation->>'reservedCredits','') !~ '^[1-9][0-9]*$' then
     raise exception 'VIDEO_APPROVAL_SNAPSHOT_MISMATCH' using errcode='22023';
   end if;
   v_approved_max:=coalesce(nullif(v_item->>'approvedMaxAmountMicros','')::bigint,v_shot.estimated_cost_micros);
   if v_approved_max<v_shot.estimated_cost_micros or v_approved_max>v_approval.budget_ceiling_micros then
     raise exception 'VIDEO_APPROVAL_BUDGET_CEILING_INVALID' using errcode='22023';
   end if;
   v_reserved_credits:=(v_reservation->>'reservedCredits')::bigint;
   if v_reserved_credits>100000000 then raise exception 'VIDEO_CUSTOMER_CREDIT_QUOTE_INVALID' using errcode='22023'; end if;

   if v_shot.reserved_credits is null then
     v_budget_id:=pg_catalog.gen_random_uuid();
     insert into executive_visuals.video_generation_budget_approvals(
       id,owner_id,project_id,provider,model,request_hash,currency,approved_max_amount,approval_note,expires_at
     ) values(v_budget_id,p_owner_id,v_approval.project_id,v_shot.provider,v_shot.model,v_shot.request_hash,
       v_approval.currency,v_approved_max::numeric/1000000,
       'Approved production '||p_id::text||' shot '||v_index,
       pg_catalog.clock_timestamp()+pg_catalog.make_interval(secs=>p_budget_ttl_seconds));
     update executive_visuals.video_generation_approval_shots s
       set reserved_credits=v_reserved_credits,budget_approval_id=v_budget_id,updated_at=pg_catalog.clock_timestamp()
       where s.approval_id=p_id and s.shot_index=v_index and s.owner_id=p_owner_id;
   else
     if v_shot.reserved_credits<>v_reserved_credits or v_shot.budget_approval_id is null then
       raise exception 'VIDEO_APPROVAL_RESERVATION_CONFLICT' using errcode='23505';
     end if;
     v_budget_id:=v_shot.budget_approval_id;
   end if;

   v_input:=v_item||pg_catalog.jsonb_build_object(
     'provider',v_shot.provider,'model',v_shot.model,'requestHash',v_shot.request_hash,
     'approvalId',p_id,'approvalRequestHash',v_approval.request_hash,'shotIndex',v_index,
     'estimated_cost',pg_catalog.jsonb_build_object(
       'amount',v_shot.estimated_cost_micros::numeric/1000000,'currency',v_approval.currency));
   select * into v_enqueue from executive_visuals.enqueue_video_generation_job_v1(
     p_owner_id,v_approval.project_id,'video-shot:'||p_id::text||':'||v_index,
     v_input,v_budget_id,v_approved_max::numeric/1000000,v_reserved_credits,2);
   if v_enqueue.job_id is null or v_enqueue.budget_reservation_id is null or v_enqueue.credit_reservation_id is null then
     raise exception 'VIDEO_ENQUEUE_FINANCIAL_RESERVATION_FAILED';
   end if;
   update executive_visuals.video_generation_approval_shots s
     set job_id=v_enqueue.job_id,updated_at=pg_catalog.clock_timestamp()
     where s.approval_id=p_id and s.shot_index=v_index and s.owner_id=p_owner_id
       and (s.job_id is null or s.job_id=v_enqueue.job_id);
   if not found then raise exception 'VIDEO_APPROVAL_JOB_LINK_CONFLICT' using errcode='23505'; end if;
   v_receipts:=v_receipts||pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
     'jobId',v_enqueue.job_id,'shotIndex',v_index,'status',v_enqueue.job_status,
     'idempotentReplay',v_enqueue.idempotent_replay));
 end loop;
 update executive_visuals.video_generation_approvals a
   set status='processing',updated_at=pg_catalog.clock_timestamp()
   where a.id=p_id and a.owner_id=p_owner_id;
 return v_receipts;
end
$function$;

revoke all on function executive_visuals.register_video_generation_approval_v1(uuid,uuid,uuid,text,text,jsonb,text,bigint,bigint,text[]) from public;
revoke all on function executive_visuals.get_video_generation_approval_v1(uuid,uuid,uuid) from public;
revoke all on function executive_visuals.get_video_generation_approval_for_enqueue_v1(uuid,uuid) from public;
revoke all on function executive_visuals.enqueue_approved_video_generation_v1(uuid,uuid,jsonb,integer) from public;
grant usage on schema executive_visuals to executive_visuals_api_login;
grant execute on function executive_visuals.register_video_generation_approval_v1(uuid,uuid,uuid,text,text,jsonb,text,bigint,bigint,text[]) to executive_visuals_api_login;
grant execute on function executive_visuals.get_video_generation_approval_v1(uuid,uuid,uuid) to executive_visuals_api_login;
grant execute on function executive_visuals.get_video_generation_approval_for_enqueue_v1(uuid,uuid) to executive_visuals_api_login;
grant execute on function executive_visuals.enqueue_approved_video_generation_v1(uuid,uuid,jsonb,integer) to executive_visuals_api_login;

commit;

    or p_quoted_amount_micros is null or p_quoted_amount_micros<1
    or p_budget_ceiling_micros is null or p_budget_ceiling_micros<p_quoted_amount_micros
    or p_shot_hashes is null or pg_catalog.cardinality(p_shot_hashes)<>pg_catalog.jsonb_array_length(p_snapshot->'shots') then
   raise exception 'VIDEO_APPROVAL_ARGUMENTS_INVALID' using errcode='22023';
 end if;
 select pg_catalog.sum((x.value->>'estimatedCostMicros')::bigint) into v_total
 from pg_catalog.jsonb_array_elements(p_snapshot->'shots') x(value);
 if v_total is distinct from p_quoted_amount_micros then
   raise exception 'VIDEO_APPROVAL_SHOT_TOTAL_MISMATCH' using errcode='22023';
 end if;
 for v_index in 0..pg_catalog.jsonb_array_length(p_snapshot->'shots')-1 loop
   v_item:=p_snapshot->'shots'->v_index;
   v_hash:=p_shot_hashes[v_index+1];
   if pg_catalog.jsonb_typeof(v_item)<>'object'
      or coalesce(v_item->>'provider','')=''
      or coalesce(v_item->>'model','')=''
      or coalesce(v_item->>'estimatedCostMicros','') !~ '^[1-9][0-9]*$'
      or v_hash !~ '^[a-f0-9]{64}$'
      or ((v_item->>'approvedMaxAmountMicros') is not null and
          ((v_item->>'approvedMaxAmountMicros') !~ '^[1-9][0-9]*$' or
           (v_item->>'approvedMaxAmountMicros')::bigint < (v_item->>'estimatedCostMicros')::bigint)) then
     raise exception 'VIDEO_APPROVAL_SHOT_INVALID' using errcode='22023';
   end if;
   if ((v_item->>'approvedMaxAmountMicros')::bigint) > p_budget_ceiling_micros then
     raise exception 'VIDEO_APPROVAL_SHOT_EXCEEDS_BUDGET' using errcode='22023';
   end if;
 end loop;

 insert into executive_visuals.video_generation_approvals(
   id,owner_id,project_id,idempotency_key,request_hash,snapshot_json,currency,
   quoted_amount_micros,budget_ceiling_micros
 ) values(p_id,p_owner_id,p_project_id,p_idempotency_key,p_request_hash,p_snapshot,p_currency,
          p_quoted_amount_micros,p_budget_ceiling_micros)
 on conflict do nothing;

 select * into v_approval
 from executive_visuals.video_generation_approvals a
 where a.id=p_id and a.owner_id=p_owner_id and a.project_id=p_project_id
 for update;
 if not found or v_approval.idempotency_key is distinct from p_idempotency_key
    or v_approval.request_hash is distinct from p_request_hash
    or v_approval.snapshot_json is distinct from p_snapshot
    or v_approval.currency is distinct from p_currency
    or v_approval.quoted_amount_micros is distinct from p_quoted_amount_micros
    or v_approval.budget_ceiling_micros is distinct from p_budget_ceiling_micros then
   raise exception 'VIDEO_APPROVAL_IDEMPOTENCY_CONFLICT' using errcode='23505';
 end if;

 for v_index in 0..pg_catalog.jsonb_array_length(p_snapshot->'shots')-1 loop
   v_item:=p_snapshot->'shots'->v_index;
   v_hash:=p_shot_hashes[v_index+1];
   insert into executive_visuals.video_generation_approval_shots(
     approval_id,shot_index,owner_id,project_id,provider,model,request_hash,estimated_cost_micros
   ) values(p_id,v_index,p_owner_id,p_project_id,v_item->>'provider',v_item->>'model',v_hash,
            (v_item->>'estimatedCostMicros')::bigint)
   on conflict(approval_id,shot_index) do nothing;
   select * into v_shot from executive_visuals.video_generation_approval_shots s
   where s.approval_id=p_id and s.shot_index=v_index and s.owner_id=p_owner_id
   for update;
   if not found or v_shot.project_id is distinct from p_project_id
      or v_shot.provider is distinct from v_item->>'provider'
      or v_shot.model is distinct from v_item->>'model'
      or v_shot.request_hash is distinct from v_hash
      or v_shot.estimated_cost_micros is distinct from (v_item->>'estimatedCostMicros')::bigint then
     raise exception 'VIDEO_APPROVAL_SHOT_IDEMPOTENCY_CONFLICT' using errcode='23505';
   end if;
 end loop;
 return query select v_approval.id,v_approval.owner_id,v_approval.project_id,v_approval.request_hash,
   v_approval.snapshot_json,v_approval.currency,v_approval.quoted_amount_micros,
   v_approval.budget_ceiling_micros,v_approval.status;
end
$function$;

create or replace function executive_visuals.get_video_generation_approval_v1(
 p_id uuid,p_owner_id uuid,p_project_id uuid
) returns table(
 id uuid,owner_id uuid,project_id uuid,request_hash text,snapshot_json jsonb,currency text,
 quoted_amount_micros bigint,budget_ceiling_micros bigint,status text
)
language sql security definer set search_path=''
as $function$
 select a.id,a.owner_id,a.project_id,a.request_hash,a.snapshot_json,a.currency,
        a.quoted_amount_micros,a.budget_ceiling_micros,a.status
 from executive_visuals.video_generation_approvals a
 where a.id=p_id and a.owner_id=p_owner_id and a.project_id=p_project_id
 limit 1
$function$;

create or replace function executive_visuals.get_video_generation_approval_for_enqueue_v1(
 p_id uuid,p_owner_id uuid
) returns table(approval jsonb,shots jsonb)
language sql security definer set search_path=''
as $function$
 select pg_catalog.to_jsonb(a),
        coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
          'approval_id',s.approval_id,'shot_index',s.shot_index,'owner_id',s.owner_id,
          'project_id',s.project_id,'provider',s.provider,'model',s.model,
          'request_hash',s.request_hash,'estimated_cost_micros',s.estimated_cost_micros,
          'reserved_credits',s.reserved_credits,'budget_approval_id',s.budget_approval_id,
          'job_id',s.job_id
        ) order by s.shot_index),'[]'::jsonb)
 from executive_visuals.video_generation_approvals a
 left join executive_visuals.video_generation_approval_shots s
   on s.approval_id=a.id and s.owner_id=a.owner_id
 where a.id=p_id and a.owner_id=p_owner_id
 group by a.id
$function$;

create or replace function executive_visuals.enqueue_approved_video_generation_v1(
 p_id uuid,p_owner_id uuid,p_shot_reservations jsonb,p_budget_ttl_seconds integer default 900
) returns jsonb
language plpgsql security definer set search_path=''
as $function$
declare
 v_approval executive_visuals.video_generation_approvals%rowtype;
 v_shot executive_visuals.video_generation_approval_shots%rowtype;
 v_item jsonb; v_reservation jsonb; v_index integer; v_count integer;
 v_approved_max bigint; v_reserved_credits bigint; v_budget_id uuid;
 v_input jsonb; v_enqueue record; v_receipts jsonb:='[]'::jsonb;
begin
 if p_id is null or p_owner_id is null or p_shot_reservations is null
    or pg_catalog.jsonb_typeof(p_shot_reservations)<>'array'
    or p_budget_ttl_seconds is null or p_budget_ttl_seconds not between 60 and 3600 then
   raise exception 'VIDEO_APPROVAL_ENQUEUE_ARGUMENTS_INVALID' using errcode='22023';
 end if;
 select * into v_approval from executive_visuals.video_generation_approvals a
 where a.id=p_id and a.owner_id=p_owner_id for update;
 if not found then raise exception 'VIDEO_APPROVAL_NOT_FOUND' using errcode='P0002'; end if;
 select pg_catalog.count(*) into v_count from executive_visuals.video_generation_approval_shots s
 where s.approval_id=p_id and s.owner_id=p_owner_id;
 if v_count<>pg_catalog.jsonb_array_length(v_approval.snapshot_json->'shots')
    or v_count<>pg_catalog.jsonb_array_length(p_shot_reservations) then
   raise exception 'VIDEO_APPROVAL_SNAPSHOT_INVALID' using errcode='22023';
 end if;

 for v_shot in
   select s.* from executive_visuals.video_generation_approval_shots s
   where s.approval_id=p_id and s.owner_id=p_owner_id
   order by s.shot_index for update
 loop
   v_index:=v_shot.shot_index;
   v_item:=v_approval.snapshot_json->'shots'->v_index;
   v_reservation:=p_shot_reservations->v_index;
   if pg_catalog.jsonb_typeof(v_item)<>'object'
      or pg_catalog.jsonb_typeof(v_reservation)<>'object'
      or (v_reservation->>'shotIndex')::integer<>v_index
      or v_reservation->>'requestHash' is distinct from v_shot.request_hash
      or v_item->>'provider' is distinct from v_shot.provider
      or v_item->>'model' is distinct from v_shot.model
      or (v_item->>'estimatedCostMicros')::bigint is distinct from v_shot.estimated_cost_micros
      or coalesce(v_reservation->>'reservedCredits','') !~ '^[1-9][0-9]*$' then
     raise exception 'VIDEO_APPROVAL_SNAPSHOT_MISMATCH' using errcode='22023';
   end if;
   v_approved_max:=coalesce(nullif(v_item->>'approvedMaxAmountMicros','')::bigint,v_shot.estimated_cost_micros);
   if v_approved_max<v_shot.estimated_cost_micros or v_approved_max>v_approval.budget_ceiling_micros then
     raise exception 'VIDEO_APPROVAL_BUDGET_CEILING_INVALID' using errcode='22023';
   end if;
   v_reserved_credits:=(v_reservation->>'reservedCredits')::bigint;
   if v_reserved_credits>100000000 then raise exception 'VIDEO_CUSTOMER_CREDIT_QUOTE_INVALID' using errcode='22023'; end if;

   if v_shot.reserved_credits is null then
     v_budget_id:=pg_catalog.gen_random_uuid();
     insert into executive_visuals.video_generation_budget_approvals(
       id,owner_id,project_id,provider,model,request_hash,currency,approved_max_amount,approval_note,expires_at
     ) values(v_budget_id,p_owner_id,v_approval.project_id,v_shot.provider,v_shot.model,v_shot.request_hash,
       v_approval.currency,v_approved_max::numeric/1000000,
       'Approved production '||p_id::text||' shot '||v_index,
       pg_catalog.clock_timestamp()+pg_catalog.make_interval(secs=>p_budget_ttl_seconds));
     update executive_visuals.video_generation_approval_shots s
       set reserved_credits=v_reserved_credits,budget_approval_id=v_budget_id,updated_at=pg_catalog.clock_timestamp()
       where s.approval_id=p_id and s.shot_index=v_index and s.owner_id=p_owner_id;
   else
     if v_shot.reserved_credits<>v_reserved_credits or v_shot.budget_approval_id is null then
       raise exception 'VIDEO_APPROVAL_RESERVATION_CONFLICT' using errcode='23505';
     end if;
     v_budget_id:=v_shot.budget_approval_id;
   end if;

   v_input:=v_item||pg_catalog.jsonb_build_object(
     'provider',v_shot.provider,'model',v_shot.model,'requestHash',v_shot.request_hash,
     'approvalId',p_id,'approvalRequestHash',v_approval.request_hash,'shotIndex',v_index,
     'estimated_cost',pg_catalog.jsonb_build_object(
       'amount',v_shot.estimated_cost_micros::numeric/1000000,'currency',v_approval.currency));
   select * into v_enqueue from executive_visuals.enqueue_video_generation_job_v1(
     p_owner_id,v_approval.project_id,'video-shot:'||p_id::text||':'||v_index,
     v_input,v_budget_id,v_approved_max::numeric/1000000,v_reserved_credits,2);
   if v_enqueue.job_id is null or v_enqueue.budget_reservation_id is null or v_enqueue.credit_reservation_id is null then
     raise exception 'VIDEO_ENQUEUE_FINANCIAL_RESERVATION_FAILED';
   end if;
   update executive_visuals.video_generation_approval_shots s
     set job_id=v_enqueue.job_id,updated_at=pg_catalog.clock_timestamp()
     where s.approval_id=p_id and s.shot_index=v_index and s.owner_id=p_owner_id
       and (s.job_id is null or s.job_id=v_enqueue.job_id);
   if not found then raise exception 'VIDEO_APPROVAL_JOB_LINK_CONFLICT' using errcode='23505'; end if;
   v_receipts:=v_receipts||pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
     'jobId',v_enqueue.job_id,'shotIndex',v_index,'status',v_enqueue.job_status,
     'idempotentReplay',v_enqueue.idempotent_replay));
 end loop;
 update executive_visuals.video_generation_approvals a
   set status='processing',updated_at=pg_catalog.clock_timestamp()
   where a.id=p_id and a.owner_id=p_owner_id;
 return v_receipts;
end
$function$;

revoke all on function executive_visuals.register_video_generation_approval_v1(uuid,uuid,uuid,text,text,jsonb,text,bigint,bigint,text[]) from public;
revoke all on function executive_visuals.get_video_generation_approval_v1(uuid,uuid,uuid) from public;
revoke all on function executive_visuals.get_video_generation_approval_for_enqueue_v1(uuid,uuid) from public;
revoke all on function executive_visuals.enqueue_approved_video_generation_v1(uuid,uuid,jsonb,integer) from public;
grant usage on schema executive_visuals to executive_visuals_api_login;
grant execute on function executive_visuals.register_video_generation_approval_v1(uuid,uuid,uuid,text,text,jsonb,text,bigint,bigint,text[]) to executive_visuals_api_login;
grant execute on function executive_visuals.get_video_generation_approval_v1(uuid,uuid,uuid) to executive_visuals_api_login;
grant execute on function executive_visuals.get_video_generation_approval_for_enqueue_v1(uuid,uuid) to executive_visuals_api_login;
grant execute on function executive_visuals.enqueue_approved_video_generation_v1(uuid,uuid,jsonb,integer) to executive_visuals_api_login;

commit;

      or ((v_item->>'approvedMaxAmountMicros') is not null and
          ((v_item->>'approvedMaxAmountMicros') !~ '^[1-9][0-9]*$' or
           (v_item->>'approvedMaxAmountMicros')::bigint < (v_item->>'estimatedCostMicros')::bigint)) then
     raise exception 'VIDEO_APPROVAL_SHOT_INVALID' using errcode='22023';
   end if;
   if ((v_item->>'approvedMaxAmountMicros')::bigint) > p_budget_ceiling_micros then
     raise exception 'VIDEO_APPROVAL_SHOT_EXCEEDS_BUDGET' using errcode='22023';
   end if;
 end loop;

 insert into executive_visuals.video_generation_approvals(
   id,owner_id,project_id,idempotency_key,request_hash,snapshot_json,currency,
   quoted_amount_micros,budget_ceiling_micros
 ) values(p_id,p_owner_id,p_project_id,p_idempotency_key,p_request_hash,p_snapshot,p_currency,
          p_quoted_amount_micros,p_budget_ceiling_micros)
 on conflict do nothing;

 select * into v_approval
 from executive_visuals.video_generation_approvals a
 where a.id=p_id and a.owner_id=p_owner_id and a.project_id=p_project_id
 for update;
 if not found or v_approval.idempotency_key is distinct from p_idempotency_key
    or v_approval.request_hash is distinct from p_request_hash
    or v_approval.snapshot_json is distinct from p_snapshot
    or v_approval.currency is distinct from p_currency
    or v_approval.quoted_amount_micros is distinct from p_quoted_amount_micros
    or v_approval.budget_ceiling_micros is distinct from p_budget_ceiling_micros then
   raise exception 'VIDEO_APPROVAL_IDEMPOTENCY_CONFLICT' using errcode='23505';
 end if;

 for v_index in 0..pg_catalog.jsonb_array_length(p_snapshot->'shots')-1 loop
   v_item:=p_snapshot->'shots'->v_index;
   v_hash:=p_shot_hashes[v_index+1];
   insert into executive_visuals.video_generation_approval_shots(
     approval_id,shot_index,owner_id,project_id,provider,model,request_hash,estimated_cost_micros
   ) values(p_id,v_index,p_owner_id,p_project_id,v_item->>'provider',v_item->>'model',v_hash,
            (v_item->>'estimatedCostMicros')::bigint)
   on conflict(approval_id,shot_index) do nothing;
   select * into v_shot from executive_visuals.video_generation_approval_shots s
   where s.approval_id=p_id and s.shot_index=v_index and s.owner_id=p_owner_id
   for update;
   if not found or v_shot.project_id is distinct from p_project_id
      or v_shot.provider is distinct from v_item->>'provider'
      or v_shot.model is distinct from v_item->>'model'
      or v_shot.request_hash is distinct from v_hash
      or v_shot.estimated_cost_micros is distinct from (v_item->>'estimatedCostMicros')::bigint then
     raise exception 'VIDEO_APPROVAL_SHOT_IDEMPOTENCY_CONFLICT' using errcode='23505';
   end if;
 end loop;
 return query select v_approval.id,v_approval.owner_id,v_approval.project_id,v_approval.request_hash,
   v_approval.snapshot_json,v_approval.currency,v_approval.quoted_amount_micros,
   v_approval.budget_ceiling_micros,v_approval.status;
end
$function$;

create or replace function executive_visuals.get_video_generation_approval_v1(
 p_id uuid,p_owner_id uuid,p_project_id uuid
) returns table(
 id uuid,owner_id uuid,project_id uuid,request_hash text,snapshot_json jsonb,currency text,
 quoted_amount_micros bigint,budget_ceiling_micros bigint,status text
)
language sql security definer set search_path=''
as $function$
 select a.id,a.owner_id,a.project_id,a.request_hash,a.snapshot_json,a.currency,
        a.quoted_amount_micros,a.budget_ceiling_micros,a.status
 from executive_visuals.video_generation_approvals a
 where a.id=p_id and a.owner_id=p_owner_id and a.project_id=p_project_id
 limit 1
$function$;

create or replace function executive_visuals.get_video_generation_approval_for_enqueue_v1(
 p_id uuid,p_owner_id uuid
) returns table(approval jsonb,shots jsonb)
language sql security definer set search_path=''
as $function$
 select pg_catalog.to_jsonb(a),
        coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
          'approval_id',s.approval_id,'shot_index',s.shot_index,'owner_id',s.owner_id,
          'project_id',s.project_id,'provider',s.provider,'model',s.model,
          'request_hash',s.request_hash,'estimated_cost_micros',s.estimated_cost_micros,
          'reserved_credits',s.reserved_credits,'budget_approval_id',s.budget_approval_id,
          'job_id',s.job_id
        ) order by s.shot_index),'[]'::jsonb)
 from executive_visuals.video_generation_approvals a
 left join executive_visuals.video_generation_approval_shots s
   on s.approval_id=a.id and s.owner_id=a.owner_id
 where a.id=p_id and a.owner_id=p_owner_id
 group by a.id
$function$;

create or replace function executive_visuals.enqueue_approved_video_generation_v1(
 p_id uuid,p_owner_id uuid,p_shot_reservations jsonb,p_budget_ttl_seconds integer default 900
) returns jsonb
language plpgsql security definer set search_path=''
as $function$
declare
 v_approval executive_visuals.video_generation_approvals%rowtype;
 v_shot executive_visuals.video_generation_approval_shots%rowtype;
 v_item jsonb; v_reservation jsonb; v_index integer; v_count integer;
 v_approved_max bigint; v_reserved_credits bigint; v_budget_id uuid;
 v_input jsonb; v_enqueue record; v_receipts jsonb:='[]'::jsonb;
begin
 if p_id is null or p_owner_id is null or p_shot_reservations is null
    or pg_catalog.jsonb_typeof(p_shot_reservations)<>'array'
    or p_budget_ttl_seconds is null or p_budget_ttl_seconds not between 60 and 3600 then
   raise exception 'VIDEO_APPROVAL_ENQUEUE_ARGUMENTS_INVALID' using errcode='22023';
 end if;
 select * into v_approval from executive_visuals.video_generation_approvals a
 where a.id=p_id and a.owner_id=p_owner_id for update;
 if not found then raise exception 'VIDEO_APPROVAL_NOT_FOUND' using errcode='P0002'; end if;
 select pg_catalog.count(*) into v_count from executive_visuals.video_generation_approval_shots s
 where s.approval_id=p_id and s.owner_id=p_owner_id;
 if v_count<>pg_catalog.jsonb_array_length(v_approval.snapshot_json->'shots')
    or v_count<>pg_catalog.jsonb_array_length(p_shot_reservations) then
   raise exception 'VIDEO_APPROVAL_SNAPSHOT_INVALID' using errcode='22023';
 end if;

 for v_shot in
   select s.* from executive_visuals.video_generation_approval_shots s
   where s.approval_id=p_id and s.owner_id=p_owner_id
   order by s.shot_index for update
 loop
   v_index:=v_shot.shot_index;
   v_item:=v_approval.snapshot_json->'shots'->v_index;
   v_reservation:=p_shot_reservations->v_index;
   if pg_catalog.jsonb_typeof(v_item)<>'object'
      or pg_catalog.jsonb_typeof(v_reservation)<>'object'
      or (v_reservation->>'shotIndex')::integer<>v_index
      or v_reservation->>'requestHash' is distinct from v_shot.request_hash
      or v_item->>'provider' is distinct from v_shot.provider
      or v_item->>'model' is distinct from v_shot.model
      or (v_item->>'estimatedCostMicros')::bigint is distinct from v_shot.estimated_cost_micros
      or coalesce(v_reservation->>'reservedCredits','') !~ '^[1-9][0-9]*$' then
     raise exception 'VIDEO_APPROVAL_SNAPSHOT_MISMATCH' using errcode='22023';
   end if;
   v_approved_max:=coalesce(nullif(v_item->>'approvedMaxAmountMicros','')::bigint,v_shot.estimated_cost_micros);
   if v_approved_max<v_shot.estimated_cost_micros or v_approved_max>v_approval.budget_ceiling_micros then
     raise exception 'VIDEO_APPROVAL_BUDGET_CEILING_INVALID' using errcode='22023';
   end if;
   v_reserved_credits:=(v_reservation->>'reservedCredits')::bigint;
   if v_reserved_credits>100000000 then raise exception 'VIDEO_CUSTOMER_CREDIT_QUOTE_INVALID' using errcode='22023'; end if;

   if v_shot.reserved_credits is null then
     v_budget_id:=pg_catalog.gen_random_uuid();
     insert into executive_visuals.video_generation_budget_approvals(
       id,owner_id,project_id,provider,model,request_hash,currency,approved_max_amount,approval_note,expires_at
     ) values(v_budget_id,p_owner_id,v_approval.project_id,v_shot.provider,v_shot.model,v_shot.request_hash,
       v_approval.currency,v_approved_max::numeric/1000000,
       'Approved production '||p_id::text||' shot '||v_index,
       pg_catalog.clock_timestamp()+pg_catalog.make_interval(secs=>p_budget_ttl_seconds));
     update executive_visuals.video_generation_approval_shots s
       set reserved_credits=v_reserved_credits,budget_approval_id=v_budget_id,updated_at=pg_catalog.clock_timestamp()
       where s.approval_id=p_id and s.shot_index=v_index and s.owner_id=p_owner_id;
   else
     if v_shot.reserved_credits<>v_reserved_credits or v_shot.budget_approval_id is null then
       raise exception 'VIDEO_APPROVAL_RESERVATION_CONFLICT' using errcode='23505';
     end if;
     v_budget_id:=v_shot.budget_approval_id;
   end if;

   v_input:=v_item||pg_catalog.jsonb_build_object(
     'provider',v_shot.provider,'model',v_shot.model,'requestHash',v_shot.request_hash,
     'approvalId',p_id,'approvalRequestHash',v_approval.request_hash,'shotIndex',v_index,
     'estimated_cost',pg_catalog.jsonb_build_object(
       'amount',v_shot.estimated_cost_micros::numeric/1000000,'currency',v_approval.currency));
   select * into v_enqueue from executive_visuals.enqueue_video_generation_job_v1(
     p_owner_id,v_approval.project_id,'video-shot:'||p_id::text||':'||v_index,
     v_input,v_budget_id,v_approved_max::numeric/1000000,v_reserved_credits,2);
   if v_enqueue.job_id is null or v_enqueue.budget_reservation_id is null or v_enqueue.credit_reservation_id is null then
     raise exception 'VIDEO_ENQUEUE_FINANCIAL_RESERVATION_FAILED';
   end if;
   update executive_visuals.video_generation_approval_shots s
     set job_id=v_enqueue.job_id,updated_at=pg_catalog.clock_timestamp()
     where s.approval_id=p_id and s.shot_index=v_index and s.owner_id=p_owner_id
       and (s.job_id is null or s.job_id=v_enqueue.job_id);
   if not found then raise exception 'VIDEO_APPROVAL_JOB_LINK_CONFLICT' using errcode='23505'; end if;
   v_receipts:=v_receipts||pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
     'jobId',v_enqueue.job_id,'shotIndex',v_index,'status',v_enqueue.job_status,
     'idempotentReplay',v_enqueue.idempotent_replay));
 end loop;
 update executive_visuals.video_generation_approvals a
   set status='processing',updated_at=pg_catalog.clock_timestamp()
   where a.id=p_id and a.owner_id=p_owner_id;
 return v_receipts;
end
$function$;

revoke all on function executive_visuals.register_video_generation_approval_v1(uuid,uuid,uuid,text,text,jsonb,text,bigint,bigint,text[]) from public;
revoke all on function executive_visuals.get_video_generation_approval_v1(uuid,uuid,uuid) from public;
revoke all on function executive_visuals.get_video_generation_approval_for_enqueue_v1(uuid,uuid) from public;
revoke all on function executive_visuals.enqueue_approved_video_generation_v1(uuid,uuid,jsonb,integer) from public;
grant usage on schema executive_visuals to executive_visuals_api_login;
grant execute on function executive_visuals.register_video_generation_approval_v1(uuid,uuid,uuid,text,text,jsonb,text,bigint,bigint,text[]) to executive_visuals_api_login;
grant execute on function executive_visuals.get_video_generation_approval_v1(uuid,uuid,uuid) to executive_visuals_api_login;
grant execute on function executive_visuals.get_video_generation_approval_for_enqueue_v1(uuid,uuid) to executive_visuals_api_login;
grant execute on function executive_visuals.enqueue_approved_video_generation_v1(uuid,uuid,jsonb,integer) to executive_visuals_api_login;

commit;

    or p_quoted_amount_micros is null or p_quoted_amount_micros<1
    or p_budget_ceiling_micros is null or p_budget_ceiling_micros<p_quoted_amount_micros
    or p_shot_hashes is null or pg_catalog.cardinality(p_shot_hashes)<>pg_catalog.jsonb_array_length(p_snapshot->'shots') then
   raise exception 'VIDEO_APPROVAL_ARGUMENTS_INVALID' using errcode='22023';
 end if;
 select pg_catalog.sum((x.value->>'estimatedCostMicros')::bigint) into v_total
 from pg_catalog.jsonb_array_elements(p_snapshot->'shots') x(value);
 if v_total is distinct from p_quoted_amount_micros then
   raise exception 'VIDEO_APPROVAL_SHOT_TOTAL_MISMATCH' using errcode='22023';
 end if;
 for v_index in 0..pg_catalog.jsonb_array_length(p_snapshot->'shots')-1 loop
   v_item:=p_snapshot->'shots'->v_index;
   v_hash:=p_shot_hashes[v_index+1];
   if pg_catalog.jsonb_typeof(v_item)<>'object'
      or coalesce(v_item->>'provider','')=''
      or coalesce(v_item->>'model','')=''
      or coalesce(v_item->>'estimatedCostMicros','') !~ '^[1-9][0-9]*$'
      or v_hash !~ '^[a-f0-9]{64}$'
      or ((v_item->>'approvedMaxAmountMicros') is not null and
          ((v_item->>'approvedMaxAmountMicros') !~ '^[1-9][0-9]*$' or
           (v_item->>'approvedMaxAmountMicros')::bigint < (v_item->>'estimatedCostMicros')::bigint)) then
     raise exception 'VIDEO_APPROVAL_SHOT_INVALID' using errcode='22023';
   end if;
   if ((v_item->>'approvedMaxAmountMicros')::bigint) > p_budget_ceiling_micros then
     raise exception 'VIDEO_APPROVAL_SHOT_EXCEEDS_BUDGET' using errcode='22023';
   end if;
 end loop;

 insert into executive_visuals.video_generation_approvals(
   id,owner_id,project_id,idempotency_key,request_hash,snapshot_json,currency,
   quoted_amount_micros,budget_ceiling_micros
 ) values(p_id,p_owner_id,p_project_id,p_idempotency_key,p_request_hash,p_snapshot,p_currency,
          p_quoted_amount_micros,p_budget_ceiling_micros)
 on conflict do nothing;

 select * into v_approval
 from executive_visuals.video_generation_approvals a
 where a.id=p_id and a.owner_id=p_owner_id and a.project_id=p_project_id
 for update;
 if not found or v_approval.idempotency_key is distinct from p_idempotency_key
    or v_approval.request_hash is distinct from p_request_hash
    or v_approval.snapshot_json is distinct from p_snapshot
    or v_approval.currency is distinct from p_currency
    or v_approval.quoted_amount_micros is distinct from p_quoted_amount_micros
    or v_approval.budget_ceiling_micros is distinct from p_budget_ceiling_micros then
   raise exception 'VIDEO_APPROVAL_IDEMPOTENCY_CONFLICT' using errcode='23505';
 end if;

 for v_index in 0..pg_catalog.jsonb_array_length(p_snapshot->'shots')-1 loop
   v_item:=p_snapshot->'shots'->v_index;
   v_hash:=p_shot_hashes[v_index+1];
   insert into executive_visuals.video_generation_approval_shots(
     approval_id,shot_index,owner_id,project_id,provider,model,request_hash,estimated_cost_micros
   ) values(p_id,v_index,p_owner_id,p_project_id,v_item->>'provider',v_item->>'model',v_hash,
            (v_item->>'estimatedCostMicros')::bigint)
   on conflict(approval_id,shot_index) do nothing;
   select * into v_shot from executive_visuals.video_generation_approval_shots s
   where s.approval_id=p_id and s.shot_index=v_index and s.owner_id=p_owner_id
   for update;
   if not found or v_shot.project_id is distinct from p_project_id
      or v_shot.provider is distinct from v_item->>'provider'
      or v_shot.model is distinct from v_item->>'model'
      or v_shot.request_hash is distinct from v_hash
      or v_shot.estimated_cost_micros is distinct from (v_item->>'estimatedCostMicros')::bigint then
     raise exception 'VIDEO_APPROVAL_SHOT_IDEMPOTENCY_CONFLICT' using errcode='23505';
   end if;
 end loop;
 return query select v_approval.id,v_approval.owner_id,v_approval.project_id,v_approval.request_hash,
   v_approval.snapshot_json,v_approval.currency,v_approval.quoted_amount_micros,
   v_approval.budget_ceiling_micros,v_approval.status;
end
$function$;

create or replace function executive_visuals.get_video_generation_approval_v1(
 p_id uuid,p_owner_id uuid,p_project_id uuid
) returns table(
 id uuid,owner_id uuid,project_id uuid,request_hash text,snapshot_json jsonb,currency text,
 quoted_amount_micros bigint,budget_ceiling_micros bigint,status text
)
language sql security definer set search_path=''
as $function$
 select a.id,a.owner_id,a.project_id,a.request_hash,a.snapshot_json,a.currency,
        a.quoted_amount_micros,a.budget_ceiling_micros,a.status
 from executive_visuals.video_generation_approvals a
 where a.id=p_id and a.owner_id=p_owner_id and a.project_id=p_project_id
 limit 1
$function$;

create or replace function executive_visuals.get_video_generation_approval_for_enqueue_v1(
 p_id uuid,p_owner_id uuid
) returns table(approval jsonb,shots jsonb)
language sql security definer set search_path=''
as $function$
 select pg_catalog.to_jsonb(a),
        coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
          'approval_id',s.approval_id,'shot_index',s.shot_index,'owner_id',s.owner_id,
          'project_id',s.project_id,'provider',s.provider,'model',s.model,
          'request_hash',s.request_hash,'estimated_cost_micros',s.estimated_cost_micros,
          'reserved_credits',s.reserved_credits,'budget_approval_id',s.budget_approval_id,
          'job_id',s.job_id
        ) order by s.shot_index),'[]'::jsonb)
 from executive_visuals.video_generation_approvals a
 left join executive_visuals.video_generation_approval_shots s
   on s.approval_id=a.id and s.owner_id=a.owner_id
 where a.id=p_id and a.owner_id=p_owner_id
 group by a.id
$function$;

create or replace function executive_visuals.enqueue_approved_video_generation_v1(
 p_id uuid,p_owner_id uuid,p_shot_reservations jsonb,p_budget_ttl_seconds integer default 900
) returns jsonb
language plpgsql security definer set search_path=''
as $function$
declare
 v_approval executive_visuals.video_generation_approvals%rowtype;
 v_shot executive_visuals.video_generation_approval_shots%rowtype;
 v_item jsonb; v_reservation jsonb; v_index integer; v_count integer;
 v_approved_max bigint; v_reserved_credits bigint; v_budget_id uuid;
 v_input jsonb; v_enqueue record; v_receipts jsonb:='[]'::jsonb;
begin
 if p_id is null or p_owner_id is null or p_shot_reservations is null
    or pg_catalog.jsonb_typeof(p_shot_reservations)<>'array'
    or p_budget_ttl_seconds is null or p_budget_ttl_seconds not between 60 and 3600 then
   raise exception 'VIDEO_APPROVAL_ENQUEUE_ARGUMENTS_INVALID' using errcode='22023';
 end if;
 select * into v_approval from executive_visuals.video_generation_approvals a
 where a.id=p_id and a.owner_id=p_owner_id for update;
 if not found then raise exception 'VIDEO_APPROVAL_NOT_FOUND' using errcode='P0002'; end if;
 select pg_catalog.count(*) into v_count from executive_visuals.video_generation_approval_shots s
 where s.approval_id=p_id and s.owner_id=p_owner_id;
 if v_count<>pg_catalog.jsonb_array_length(v_approval.snapshot_json->'shots')
    or v_count<>pg_catalog.jsonb_array_length(p_shot_reservations) then
   raise exception 'VIDEO_APPROVAL_SNAPSHOT_INVALID' using errcode='22023';
 end if;

 for v_shot in
   select s.* from executive_visuals.video_generation_approval_shots s
   where s.approval_id=p_id and s.owner_id=p_owner_id
   order by s.shot_index for update
 loop
   v_index:=v_shot.shot_index;
   v_item:=v_approval.snapshot_json->'shots'->v_index;
   v_reservation:=p_shot_reservations->v_index;
   if pg_catalog.jsonb_typeof(v_item)<>'object'
      or pg_catalog.jsonb_typeof(v_reservation)<>'object'
      or (v_reservation->>'shotIndex')::integer<>v_index
      or v_reservation->>'requestHash' is distinct from v_shot.request_hash
      or v_item->>'provider' is distinct from v_shot.provider
      or v_item->>'model' is distinct from v_shot.model
      or (v_item->>'estimatedCostMicros')::bigint is distinct from v_shot.estimated_cost_micros
      or coalesce(v_reservation->>'reservedCredits','') !~ '^[1-9][0-9]*$' then
     raise exception 'VIDEO_APPROVAL_SNAPSHOT_MISMATCH' using errcode='22023';
   end if;
   v_approved_max:=coalesce(nullif(v_item->>'approvedMaxAmountMicros','')::bigint,v_shot.estimated_cost_micros);
   if v_approved_max<v_shot.estimated_cost_micros or v_approved_max>v_approval.budget_ceiling_micros then
     raise exception 'VIDEO_APPROVAL_BUDGET_CEILING_INVALID' using errcode='22023';
   end if;
   v_reserved_credits:=(v_reservation->>'reservedCredits')::bigint;
   if v_reserved_credits>100000000 then raise exception 'VIDEO_CUSTOMER_CREDIT_QUOTE_INVALID' using errcode='22023'; end if;

   if v_shot.reserved_credits is null then
     v_budget_id:=pg_catalog.gen_random_uuid();
     insert into executive_visuals.video_generation_budget_approvals(
       id,owner_id,project_id,provider,model,request_hash,currency,approved_max_amount,approval_note,expires_at
     ) values(v_budget_id,p_owner_id,v_approval.project_id,v_shot.provider,v_shot.model,v_shot.request_hash,
       v_approval.currency,v_approved_max::numeric/1000000,
       'Approved production '||p_id::text||' shot '||v_index,
       pg_catalog.clock_timestamp()+pg_catalog.make_interval(secs=>p_budget_ttl_seconds));
     update executive_visuals.video_generation_approval_shots s
       set reserved_credits=v_reserved_credits,budget_approval_id=v_budget_id,updated_at=pg_catalog.clock_timestamp()
       where s.approval_id=p_id and s.shot_index=v_index and s.owner_id=p_owner_id;
   else
     if v_shot.reserved_credits<>v_reserved_credits or v_shot.budget_approval_id is null then
       raise exception 'VIDEO_APPROVAL_RESERVATION_CONFLICT' using errcode='23505';
     end if;
     v_budget_id:=v_shot.budget_approval_id;
   end if;

   v_input:=v_item||pg_catalog.jsonb_build_object(
     'provider',v_shot.provider,'model',v_shot.model,'requestHash',v_shot.request_hash,
     'approvalId',p_id,'approvalRequestHash',v_approval.request_hash,'shotIndex',v_index,
     'estimated_cost',pg_catalog.jsonb_build_object(
       'amount',v_shot.estimated_cost_micros::numeric/1000000,'currency',v_approval.currency));
   select * into v_enqueue from executive_visuals.enqueue_video_generation_job_v1(
     p_owner_id,v_approval.project_id,'video-shot:'||p_id::text||':'||v_index,
     v_input,v_budget_id,v_approved_max::numeric/1000000,v_reserved_credits,2);
   if v_enqueue.job_id is null or v_enqueue.budget_reservation_id is null or v_enqueue.credit_reservation_id is null then
     raise exception 'VIDEO_ENQUEUE_FINANCIAL_RESERVATION_FAILED';
   end if;
   update executive_visuals.video_generation_approval_shots s
     set job_id=v_enqueue.job_id,updated_at=pg_catalog.clock_timestamp()
     where s.approval_id=p_id and s.shot_index=v_index and s.owner_id=p_owner_id
       and (s.job_id is null or s.job_id=v_enqueue.job_id);
   if not found then raise exception 'VIDEO_APPROVAL_JOB_LINK_CONFLICT' using errcode='23505'; end if;
   v_receipts:=v_receipts||pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
     'jobId',v_enqueue.job_id,'shotIndex',v_index,'status',v_enqueue.job_status,
     'idempotentReplay',v_enqueue.idempotent_replay));
 end loop;
 update executive_visuals.video_generation_approvals a
   set status='processing',updated_at=pg_catalog.clock_timestamp()
   where a.id=p_id and a.owner_id=p_owner_id;
 return v_receipts;
end
$function$;

revoke all on function executive_visuals.register_video_generation_approval_v1(uuid,uuid,uuid,text,text,jsonb,text,bigint,bigint,text[]) from public;
revoke all on function executive_visuals.get_video_generation_approval_v1(uuid,uuid,uuid) from public;
revoke all on function executive_visuals.get_video_generation_approval_for_enqueue_v1(uuid,uuid) from public;
revoke all on function executive_visuals.enqueue_approved_video_generation_v1(uuid,uuid,jsonb,integer) from public;
grant usage on schema executive_visuals to executive_visuals_api_login;
grant execute on function executive_visuals.register_video_generation_approval_v1(uuid,uuid,uuid,text,text,jsonb,text,bigint,bigint,text[]) to executive_visuals_api_login;
grant execute on function executive_visuals.get_video_generation_approval_v1(uuid,uuid,uuid) to executive_visuals_api_login;
grant execute on function executive_visuals.get_video_generation_approval_for_enqueue_v1(uuid,uuid) to executive_visuals_api_login;
grant execute on function executive_visuals.enqueue_approved_video_generation_v1(uuid,uuid,jsonb,integer) to executive_visuals_api_login;

commit;

      or (v_reservation->>'shotIndex')::integer<>v_index
      or v_reservation->>'requestHash' is distinct from v_shot.request_hash
      or v_item->>'provider' is distinct from v_shot.provider
      or v_item->>'model' is distinct from v_shot.model
      or (v_item->>'estimatedCostMicros')::bigint is distinct from v_shot.estimated_cost_micros
      or coalesce(v_reservation->>'reservedCredits','') !~ '^[1-9][0-9]*$' then
     raise exception 'VIDEO_APPROVAL_SNAPSHOT_MISMATCH' using errcode='22023';
   end if;
   v_approved_max:=coalesce(nullif(v_item->>'approvedMaxAmountMicros','')::bigint,v_shot.estimated_cost_micros);
   if v_approved_max<v_shot.estimated_cost_micros or v_approved_max>v_approval.budget_ceiling_micros then
     raise exception 'VIDEO_APPROVAL_BUDGET_CEILING_INVALID' using errcode='22023';
   end if;
   v_reserved_credits:=(v_reservation->>'reservedCredits')::bigint;
   if v_reserved_credits>100000000 then raise exception 'VIDEO_CUSTOMER_CREDIT_QUOTE_INVALID' using errcode='22023'; end if;

   if v_shot.reserved_credits is null then
     v_budget_id:=pg_catalog.gen_random_uuid();
     insert into executive_visuals.video_generation_budget_approvals(
       id,owner_id,project_id,provider,model,request_hash,currency,approved_max_amount,approval_note,expires_at
     ) values(v_budget_id,p_owner_id,v_approval.project_id,v_shot.provider,v_shot.model,v_shot.request_hash,
       v_approval.currency,v_approved_max::numeric/1000000,
       'Approved production '||p_id::text||' shot '||v_index,
       pg_catalog.clock_timestamp()+pg_catalog.make_interval(secs=>p_budget_ttl_seconds));
     update executive_visuals.video_generation_approval_shots s
       set reserved_credits=v_reserved_credits,budget_approval_id=v_budget_id,updated_at=pg_catalog.clock_timestamp()
       where s.approval_id=p_id and s.shot_index=v_index and s.owner_id=p_owner_id;
   else
     if v_shot.reserved_credits<>v_reserved_credits or v_shot.budget_approval_id is null then
       raise exception 'VIDEO_APPROVAL_RESERVATION_CONFLICT' using errcode='23505';
     end if;
     v_budget_id:=v_shot.budget_approval_id;
   end if;

   v_input:=v_item||pg_catalog.jsonb_build_object(
     'provider',v_shot.provider,'model',v_shot.model,'requestHash',v_shot.request_hash,
     'approvalId',p_id,'approvalRequestHash',v_approval.request_hash,'shotIndex',v_index,
     'estimated_cost',pg_catalog.jsonb_build_object(
       'amount',v_shot.estimated_cost_micros::numeric/1000000,'currency',v_approval.currency));
   select * into v_enqueue from executive_visuals.enqueue_video_generation_job_v1(
     p_owner_id,v_approval.project_id,'video-shot:'||p_id::text||':'||v_index,
     v_input,v_budget_id,v_approved_max::numeric/1000000,v_reserved_credits,2);
   if v_enqueue.job_id is null or v_enqueue.budget_reservation_id is null or v_enqueue.credit_reservation_id is null then
     raise exception 'VIDEO_ENQUEUE_FINANCIAL_RESERVATION_FAILED';
   end if;
   update executive_visuals.video_generation_approval_shots s
     set job_id=v_enqueue.job_id,updated_at=pg_catalog.clock_timestamp()
     where s.approval_id=p_id and s.shot_index=v_index and s.owner_id=p_owner_id
       and (s.job_id is null or s.job_id=v_enqueue.job_id);
   if not found then raise exception 'VIDEO_APPROVAL_JOB_LINK_CONFLICT' using errcode='23505'; end if;
   v_receipts:=v_receipts||pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
     'jobId',v_enqueue.job_id,'shotIndex',v_index,'status',v_enqueue.job_status,
     'idempotentReplay',v_enqueue.idempotent_replay));
 end loop;
 update executive_visuals.video_generation_approvals a
   set status='processing',updated_at=pg_catalog.clock_timestamp()
   where a.id=p_id and a.owner_id=p_owner_id;
 return v_receipts;
end
$function$;

revoke all on function executive_visuals.register_video_generation_approval_v1(uuid,uuid,uuid,text,text,jsonb,text,bigint,bigint,text[]) from public;
revoke all on function executive_visuals.get_video_generation_approval_v1(uuid,uuid,uuid) from public;
revoke all on function executive_visuals.get_video_generation_approval_for_enqueue_v1(uuid,uuid) from public;
revoke all on function executive_visuals.enqueue_approved_video_generation_v1(uuid,uuid,jsonb,integer) from public;
grant usage on schema executive_visuals to executive_visuals_api_login;
grant execute on function executive_visuals.register_video_generation_approval_v1(uuid,uuid,uuid,text,text,jsonb,text,bigint,bigint,text[]) to executive_visuals_api_login;
grant execute on function executive_visuals.get_video_generation_approval_v1(uuid,uuid,uuid) to executive_visuals_api_login;
grant execute on function executive_visuals.get_video_generation_approval_for_enqueue_v1(uuid,uuid) to executive_visuals_api_login;
grant execute on function executive_visuals.enqueue_approved_video_generation_v1(uuid,uuid,jsonb,integer) to executive_visuals_api_login;

commit;

    or p_quoted_amount_micros is null or p_quoted_amount_micros<1
    or p_budget_ceiling_micros is null or p_budget_ceiling_micros<p_quoted_amount_micros
    or p_shot_hashes is null or pg_catalog.cardinality(p_shot_hashes)<>pg_catalog.jsonb_array_length(p_snapshot->'shots') then
   raise exception 'VIDEO_APPROVAL_ARGUMENTS_INVALID' using errcode='22023';
 end if;
 select pg_catalog.sum((x.value->>'estimatedCostMicros')::bigint) into v_total
 from pg_catalog.jsonb_array_elements(p_snapshot->'shots') x(value);
 if v_total is distinct from p_quoted_amount_micros then
   raise exception 'VIDEO_APPROVAL_SHOT_TOTAL_MISMATCH' using errcode='22023';
 end if;
 for v_index in 0..pg_catalog.jsonb_array_length(p_snapshot->'shots')-1 loop
   v_item:=p_snapshot->'shots'->v_index;
   v_hash:=p_shot_hashes[v_index+1];
   if pg_catalog.jsonb_typeof(v_item)<>'object'
      or coalesce(v_item->>'provider','')=''
      or coalesce(v_item->>'model','')=''
      or coalesce(v_item->>'estimatedCostMicros','') !~ '^[1-9][0-9]*$'
      or v_hash !~ '^[a-f0-9]{64}$'
      or ((v_item->>'approvedMaxAmountMicros') is not null and
          ((v_item->>'approvedMaxAmountMicros') !~ '^[1-9][0-9]*$' or
           (v_item->>'approvedMaxAmountMicros')::bigint < (v_item->>'estimatedCostMicros')::bigint)) then
     raise exception 'VIDEO_APPROVAL_SHOT_INVALID' using errcode='22023';
   end if;
   if ((v_item->>'approvedMaxAmountMicros')::bigint) > p_budget_ceiling_micros then
     raise exception 'VIDEO_APPROVAL_SHOT_EXCEEDS_BUDGET' using errcode='22023';
   end if;
 end loop;

 insert into executive_visuals.video_generation_approvals(
   id,owner_id,project_id,idempotency_key,request_hash,snapshot_json,currency,
   quoted_amount_micros,budget_ceiling_micros
 ) values(p_id,p_owner_id,p_project_id,p_idempotency_key,p_request_hash,p_snapshot,p_currency,
          p_quoted_amount_micros,p_budget_ceiling_micros)
 on conflict do nothing;

 select * into v_approval
 from executive_visuals.video_generation_approvals a
 where a.id=p_id and a.owner_id=p_owner_id and a.project_id=p_project_id
 for update;
 if not found or v_approval.idempotency_key is distinct from p_idempotency_key
    or v_approval.request_hash is distinct from p_request_hash
    or v_approval.snapshot_json is distinct from p_snapshot
    or v_approval.currency is distinct from p_currency
    or v_approval.quoted_amount_micros is distinct from p_quoted_amount_micros
    or v_approval.budget_ceiling_micros is distinct from p_budget_ceiling_micros then
   raise exception 'VIDEO_APPROVAL_IDEMPOTENCY_CONFLICT' using errcode='23505';
 end if;

 for v_index in 0..pg_catalog.jsonb_array_length(p_snapshot->'shots')-1 loop
   v_item:=p_snapshot->'shots'->v_index;
   v_hash:=p_shot_hashes[v_index+1];
   insert into executive_visuals.video_generation_approval_shots(
     approval_id,shot_index,owner_id,project_id,provider,model,request_hash,estimated_cost_micros
   ) values(p_id,v_index,p_owner_id,p_project_id,v_item->>'provider',v_item->>'model',v_hash,
            (v_item->>'estimatedCostMicros')::bigint)
   on conflict(approval_id,shot_index) do nothing;
   select * into v_shot from executive_visuals.video_generation_approval_shots s
   where s.approval_id=p_id and s.shot_index=v_index and s.owner_id=p_owner_id
   for update;
   if not found or v_shot.project_id is distinct from p_project_id
      or v_shot.provider is distinct from v_item->>'provider'
      or v_shot.model is distinct from v_item->>'model'
      or v_shot.request_hash is distinct from v_hash
      or v_shot.estimated_cost_micros is distinct from (v_item->>'estimatedCostMicros')::bigint then
     raise exception 'VIDEO_APPROVAL_SHOT_IDEMPOTENCY_CONFLICT' using errcode='23505';
   end if;
 end loop;
 return query select v_approval.id,v_approval.owner_id,v_approval.project_id,v_approval.request_hash,
   v_approval.snapshot_json,v_approval.currency,v_approval.quoted_amount_micros,
   v_approval.budget_ceiling_micros,v_approval.status;
end
$function$;

create or replace function executive_visuals.get_video_generation_approval_v1(
 p_id uuid,p_owner_id uuid,p_project_id uuid
) returns table(
 id uuid,owner_id uuid,project_id uuid,request_hash text,snapshot_json jsonb,currency text,
 quoted_amount_micros bigint,budget_ceiling_micros bigint,status text
)
language sql security definer set search_path=''
as $function$
 select a.id,a.owner_id,a.project_id,a.request_hash,a.snapshot_json,a.currency,
        a.quoted_amount_micros,a.budget_ceiling_micros,a.status
 from executive_visuals.video_generation_approvals a
 where a.id=p_id and a.owner_id=p_owner_id and a.project_id=p_project_id
 limit 1
$function$;

create or replace function executive_visuals.get_video_generation_approval_for_enqueue_v1(
 p_id uuid,p_owner_id uuid
) returns table(approval jsonb,shots jsonb)
language sql security definer set search_path=''
as $function$
 select pg_catalog.to_jsonb(a),
        coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
          'approval_id',s.approval_id,'shot_index',s.shot_index,'owner_id',s.owner_id,
          'project_id',s.project_id,'provider',s.provider,'model',s.model,
          'request_hash',s.request_hash,'estimated_cost_micros',s.estimated_cost_micros,
          'reserved_credits',s.reserved_credits,'budget_approval_id',s.budget_approval_id,
          'job_id',s.job_id
        ) order by s.shot_index),'[]'::jsonb)
 from executive_visuals.video_generation_approvals a
 left join executive_visuals.video_generation_approval_shots s
   on s.approval_id=a.id and s.owner_id=a.owner_id
 where a.id=p_id and a.owner_id=p_owner_id
 group by a.id
$function$;

create or replace function executive_visuals.enqueue_approved_video_generation_v1(
 p_id uuid,p_owner_id uuid,p_shot_reservations jsonb,p_budget_ttl_seconds integer default 900
) returns jsonb
language plpgsql security definer set search_path=''
as $function$
declare
 v_approval executive_visuals.video_generation_approvals%rowtype;
 v_shot executive_visuals.video_generation_approval_shots%rowtype;
 v_item jsonb; v_reservation jsonb; v_index integer; v_count integer;
 v_approved_max bigint; v_reserved_credits bigint; v_budget_id uuid;
 v_input jsonb; v_enqueue record; v_receipts jsonb:='[]'::jsonb;
begin
 if p_id is null or p_owner_id is null or p_shot_reservations is null
    or pg_catalog.jsonb_typeof(p_shot_reservations)<>'array'
    or p_budget_ttl_seconds is null or p_budget_ttl_seconds not between 60 and 3600 then
   raise exception 'VIDEO_APPROVAL_ENQUEUE_ARGUMENTS_INVALID' using errcode='22023';
 end if;
 select * into v_approval from executive_visuals.video_generation_approvals a
 where a.id=p_id and a.owner_id=p_owner_id for update;
 if not found then raise exception 'VIDEO_APPROVAL_NOT_FOUND' using errcode='P0002'; end if;
 select pg_catalog.count(*) into v_count from executive_visuals.video_generation_approval_shots s
 where s.approval_id=p_id and s.owner_id=p_owner_id;
 if v_count<>pg_catalog.jsonb_array_length(v_approval.snapshot_json->'shots')
    or v_count<>pg_catalog.jsonb_array_length(p_shot_reservations) then
   raise exception 'VIDEO_APPROVAL_SNAPSHOT_INVALID' using errcode='22023';
 end if;

 for v_shot in
   select s.* from executive_visuals.video_generation_approval_shots s
   where s.approval_id=p_id and s.owner_id=p_owner_id
   order by s.shot_index for update
 loop
   v_index:=v_shot.shot_index;
   v_item:=v_approval.snapshot_json->'shots'->v_index;
   v_reservation:=p_shot_reservations->v_index;
   if pg_catalog.jsonb_typeof(v_item)<>'object'
      or pg_catalog.jsonb_typeof(v_reservation)<>'object'
      or (v_reservation->>'shotIndex')::integer<>v_index
      or v_reservation->>'requestHash' is distinct from v_shot.request_hash
      or v_item->>'provider' is distinct from v_shot.provider
      or v_item->>'model' is distinct from v_shot.model
      or (v_item->>'estimatedCostMicros')::bigint is distinct from v_shot.estimated_cost_micros
      or coalesce(v_reservation->>'reservedCredits','') !~ '^[1-9][0-9]*$' then
     raise exception 'VIDEO_APPROVAL_SNAPSHOT_MISMATCH' using errcode='22023';
   end if;
   v_approved_max:=coalesce(nullif(v_item->>'approvedMaxAmountMicros','')::bigint,v_shot.estimated_cost_micros);
   if v_approved_max<v_shot.estimated_cost_micros or v_approved_max>v_approval.budget_ceiling_micros then
     raise exception 'VIDEO_APPROVAL_BUDGET_CEILING_INVALID' using errcode='22023';
   end if;
   v_reserved_credits:=(v_reservation->>'reservedCredits')::bigint;
   if v_reserved_credits>100000000 then raise exception 'VIDEO_CUSTOMER_CREDIT_QUOTE_INVALID' using errcode='22023'; end if;

   if v_shot.reserved_credits is null then
     v_budget_id:=pg_catalog.gen_random_uuid();
     insert into executive_visuals.video_generation_budget_approvals(
       id,owner_id,project_id,provider,model,request_hash,currency,approved_max_amount,approval_note,expires_at
     ) values(v_budget_id,p_owner_id,v_approval.project_id,v_shot.provider,v_shot.model,v_shot.request_hash,
       v_approval.currency,v_approved_max::numeric/1000000,
       'Approved production '||p_id::text||' shot '||v_index,
       pg_catalog.clock_timestamp()+pg_catalog.make_interval(secs=>p_budget_ttl_seconds));
     update executive_visuals.video_generation_approval_shots s
       set reserved_credits=v_reserved_credits,budget_approval_id=v_budget_id,updated_at=pg_catalog.clock_timestamp()
       where s.approval_id=p_id and s.shot_index=v_index and s.owner_id=p_owner_id;
   else
     if v_shot.reserved_credits<>v_reserved_credits or v_shot.budget_approval_id is null then
       raise exception 'VIDEO_APPROVAL_RESERVATION_CONFLICT' using errcode='23505';
     end if;
     v_budget_id:=v_shot.budget_approval_id;
   end if;

   v_input:=v_item||pg_catalog.jsonb_build_object(
     'provider',v_shot.provider,'model',v_shot.model,'requestHash',v_shot.request_hash,
     'approvalId',p_id,'approvalRequestHash',v_approval.request_hash,'shotIndex',v_index,
     'estimated_cost',pg_catalog.jsonb_build_object(
       'amount',v_shot.estimated_cost_micros::numeric/1000000,'currency',v_approval.currency));
   select * into v_enqueue from executive_visuals.enqueue_video_generation_job_v1(
     p_owner_id,v_approval.project_id,'video-shot:'||p_id::text||':'||v_index,
     v_input,v_budget_id,v_approved_max::numeric/1000000,v_reserved_credits,2);
   if v_enqueue.job_id is null or v_enqueue.budget_reservation_id is null or v_enqueue.credit_reservation_id is null then
     raise exception 'VIDEO_ENQUEUE_FINANCIAL_RESERVATION_FAILED';
   end if;
   update executive_visuals.video_generation_approval_shots s
     set job_id=v_enqueue.job_id,updated_at=pg_catalog.clock_timestamp()
     where s.approval_id=p_id and s.shot_index=v_index and s.owner_id=p_owner_id
       and (s.job_id is null or s.job_id=v_enqueue.job_id);
   if not found then raise exception 'VIDEO_APPROVAL_JOB_LINK_CONFLICT' using errcode='23505'; end if;
   v_receipts:=v_receipts||pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
     'jobId',v_enqueue.job_id,'shotIndex',v_index,'status',v_enqueue.job_status,
     'idempotentReplay',v_enqueue.idempotent_replay));
 end loop;
 update executive_visuals.video_generation_approvals a
   set status='processing',updated_at=pg_catalog.clock_timestamp()
   where a.id=p_id and a.owner_id=p_owner_id;
 return v_receipts;
end
$function$;

revoke all on function executive_visuals.register_video_generation_approval_v1(uuid,uuid,uuid,text,text,jsonb,text,bigint,bigint,text[]) from public;
revoke all on function executive_visuals.get_video_generation_approval_v1(uuid,uuid,uuid) from public;
revoke all on function executive_visuals.get_video_generation_approval_for_enqueue_v1(uuid,uuid) from public;
revoke all on function executive_visuals.enqueue_approved_video_generation_v1(uuid,uuid,jsonb,integer) from public;
grant usage on schema executive_visuals to executive_visuals_api_login;
grant execute on function executive_visuals.register_video_generation_approval_v1(uuid,uuid,uuid,text,text,jsonb,text,bigint,bigint,text[]) to executive_visuals_api_login;
grant execute on function executive_visuals.get_video_generation_approval_v1(uuid,uuid,uuid) to executive_visuals_api_login;
grant execute on function executive_visuals.get_video_generation_approval_for_enqueue_v1(uuid,uuid) to executive_visuals_api_login;
grant execute on function executive_visuals.enqueue_approved_video_generation_v1(uuid,uuid,jsonb,integer) to executive_visuals_api_login;

commit;

      or ((v_item->>'approvedMaxAmountMicros') is not null and
          ((v_item->>'approvedMaxAmountMicros') !~ '^[1-9][0-9]*$' or
           (v_item->>'approvedMaxAmountMicros')::bigint < (v_item->>'estimatedCostMicros')::bigint)) then
     raise exception 'VIDEO_APPROVAL_SHOT_INVALID' using errcode='22023';
   end if;
   if ((v_item->>'approvedMaxAmountMicros')::bigint) > p_budget_ceiling_micros then
     raise exception 'VIDEO_APPROVAL_SHOT_EXCEEDS_BUDGET' using errcode='22023';
   end if;
 end loop;

 insert into executive_visuals.video_generation_approvals(
   id,owner_id,project_id,idempotency_key,request_hash,snapshot_json,currency,
   quoted_amount_micros,budget_ceiling_micros
 ) values(p_id,p_owner_id,p_project_id,p_idempotency_key,p_request_hash,p_snapshot,p_currency,
          p_quoted_amount_micros,p_budget_ceiling_micros)
 on conflict do nothing;

 select * into v_approval
 from executive_visuals.video_generation_approvals a
 where a.id=p_id and a.owner_id=p_owner_id and a.project_id=p_project_id
 for update;
 if not found or v_approval.idempotency_key is distinct from p_idempotency_key
    or v_approval.request_hash is distinct from p_request_hash
    or v_approval.snapshot_json is distinct from p_snapshot
    or v_approval.currency is distinct from p_currency
    or v_approval.quoted_amount_micros is distinct from p_quoted_amount_micros
    or v_approval.budget_ceiling_micros is distinct from p_budget_ceiling_micros then
   raise exception 'VIDEO_APPROVAL_IDEMPOTENCY_CONFLICT' using errcode='23505';
 end if;

 for v_index in 0..pg_catalog.jsonb_array_length(p_snapshot->'shots')-1 loop
   v_item:=p_snapshot->'shots'->v_index;
   v_hash:=p_shot_hashes[v_index+1];
   insert into executive_visuals.video_generation_approval_shots(
     approval_id,shot_index,owner_id,project_id,provider,model,request_hash,estimated_cost_micros
   ) values(p_id,v_index,p_owner_id,p_project_id,v_item->>'provider',v_item->>'model',v_hash,
            (v_item->>'estimatedCostMicros')::bigint)
   on conflict(approval_id,shot_index) do nothing;
   select * into v_shot from executive_visuals.video_generation_approval_shots s
   where s.approval_id=p_id and s.shot_index=v_index and s.owner_id=p_owner_id
   for update;
   if not found or v_shot.project_id is distinct from p_project_id
      or v_shot.provider is distinct from v_item->>'provider'
      or v_shot.model is distinct from v_item->>'model'
      or v_shot.request_hash is distinct from v_hash
      or v_shot.estimated_cost_micros is distinct from (v_item->>'estimatedCostMicros')::bigint then
     raise exception 'VIDEO_APPROVAL_SHOT_IDEMPOTENCY_CONFLICT' using errcode='23505';
   end if;
 end loop;
 return query select v_approval.id,v_approval.owner_id,v_approval.project_id,v_approval.request_hash,
   v_approval.snapshot_json,v_approval.currency,v_approval.quoted_amount_micros,
   v_approval.budget_ceiling_micros,v_approval.status;
end
$function$;

create or replace function executive_visuals.get_video_generation_approval_v1(
 p_id uuid,p_owner_id uuid,p_project_id uuid
) returns table(
 id uuid,owner_id uuid,project_id uuid,request_hash text,snapshot_json jsonb,currency text,
 quoted_amount_micros bigint,budget_ceiling_micros bigint,status text
)
language sql security definer set search_path=''
as $function$
 select a.id,a.owner_id,a.project_id,a.request_hash,a.snapshot_json,a.currency,
        a.quoted_amount_micros,a.budget_ceiling_micros,a.status
 from executive_visuals.video_generation_approvals a
 where a.id=p_id and a.owner_id=p_owner_id and a.project_id=p_project_id
 limit 1
$function$;

create or replace function executive_visuals.get_video_generation_approval_for_enqueue_v1(
 p_id uuid,p_owner_id uuid
) returns table(approval jsonb,shots jsonb)
language sql security definer set search_path=''
as $function$
 select pg_catalog.to_jsonb(a),
        coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
          'approval_id',s.approval_id,'shot_index',s.shot_index,'owner_id',s.owner_id,
          'project_id',s.project_id,'provider',s.provider,'model',s.model,
          'request_hash',s.request_hash,'estimated_cost_micros',s.estimated_cost_micros,
          'reserved_credits',s.reserved_credits,'budget_approval_id',s.budget_approval_id,
          'job_id',s.job_id
        ) order by s.shot_index),'[]'::jsonb)
 from executive_visuals.video_generation_approvals a
 left join executive_visuals.video_generation_approval_shots s
   on s.approval_id=a.id and s.owner_id=a.owner_id
 where a.id=p_id and a.owner_id=p_owner_id
 group by a.id
$function$;

create or replace function executive_visuals.enqueue_approved_video_generation_v1(
 p_id uuid,p_owner_id uuid,p_shot_reservations jsonb,p_budget_ttl_seconds integer default 900
) returns jsonb
language plpgsql security definer set search_path=''
as $function$
declare
 v_approval executive_visuals.video_generation_approvals%rowtype;
 v_shot executive_visuals.video_generation_approval_shots%rowtype;
 v_item jsonb; v_reservation jsonb; v_index integer; v_count integer;
 v_approved_max bigint; v_reserved_credits bigint; v_budget_id uuid;
 v_input jsonb; v_enqueue record; v_receipts jsonb:='[]'::jsonb;
begin
 if p_id is null or p_owner_id is null or p_shot_reservations is null
    or pg_catalog.jsonb_typeof(p_shot_reservations)<>'array'
    or p_budget_ttl_seconds is null or p_budget_ttl_seconds not between 60 and 3600 then
   raise exception 'VIDEO_APPROVAL_ENQUEUE_ARGUMENTS_INVALID' using errcode='22023';
 end if;
 select * into v_approval from executive_visuals.video_generation_approvals a
 where a.id=p_id and a.owner_id=p_owner_id for update;
 if not found then raise exception 'VIDEO_APPROVAL_NOT_FOUND' using errcode='P0002'; end if;
 select pg_catalog.count(*) into v_count from executive_visuals.video_generation_approval_shots s
 where s.approval_id=p_id and s.owner_id=p_owner_id;
 if v_count<>pg_catalog.jsonb_array_length(v_approval.snapshot_json->'shots')
    or v_count<>pg_catalog.jsonb_array_length(p_shot_reservations) then
   raise exception 'VIDEO_APPROVAL_SNAPSHOT_INVALID' using errcode='22023';
 end if;

 for v_shot in
   select s.* from executive_visuals.video_generation_approval_shots s
   where s.approval_id=p_id and s.owner_id=p_owner_id
   order by s.shot_index for update
 loop
   v_index:=v_shot.shot_index;
   v_item:=v_approval.snapshot_json->'shots'->v_index;
   v_reservation:=p_shot_reservations->v_index;
   if pg_catalog.jsonb_typeof(v_item)<>'object'
      or pg_catalog.jsonb_typeof(v_reservation)<>'object'
      or (v_reservation->>'shotIndex')::integer<>v_index
      or v_reservation->>'requestHash' is distinct from v_shot.request_hash
      or v_item->>'provider' is distinct from v_shot.provider
      or v_item->>'model' is distinct from v_shot.model
      or (v_item->>'estimatedCostMicros')::bigint is distinct from v_shot.estimated_cost_micros
      or coalesce(v_reservation->>'reservedCredits','') !~ '^[1-9][0-9]*$' then
     raise exception 'VIDEO_APPROVAL_SNAPSHOT_MISMATCH' using errcode='22023';
   end if;
   v_approved_max:=coalesce(nullif(v_item->>'approvedMaxAmountMicros','')::bigint,v_shot.estimated_cost_micros);
   if v_approved_max<v_shot.estimated_cost_micros or v_approved_max>v_approval.budget_ceiling_micros then
     raise exception 'VIDEO_APPROVAL_BUDGET_CEILING_INVALID' using errcode='22023';
   end if;
   v_reserved_credits:=(v_reservation->>'reservedCredits')::bigint;
   if v_reserved_credits>100000000 then raise exception 'VIDEO_CUSTOMER_CREDIT_QUOTE_INVALID' using errcode='22023'; end if;

   if v_shot.reserved_credits is null then
     v_budget_id:=pg_catalog.gen_random_uuid();
     insert into executive_visuals.video_generation_budget_approvals(
       id,owner_id,project_id,provider,model,request_hash,currency,approved_max_amount,approval_note,expires_at
     ) values(v_budget_id,p_owner_id,v_approval.project_id,v_shot.provider,v_shot.model,v_shot.request_hash,
       v_approval.currency,v_approved_max::numeric/1000000,
       'Approved production '||p_id::text||' shot '||v_index,
       pg_catalog.clock_timestamp()+pg_catalog.make_interval(secs=>p_budget_ttl_seconds));
     update executive_visuals.video_generation_approval_shots s
       set reserved_credits=v_reserved_credits,budget_approval_id=v_budget_id,updated_at=pg_catalog.clock_timestamp()
       where s.approval_id=p_id and s.shot_index=v_index and s.owner_id=p_owner_id;
   else
     if v_shot.reserved_credits<>v_reserved_credits or v_shot.budget_approval_id is null then
       raise exception 'VIDEO_APPROVAL_RESERVATION_CONFLICT' using errcode='23505';
     end if;
     v_budget_id:=v_shot.budget_approval_id;
   end if;

   v_input:=v_item||pg_catalog.jsonb_build_object(
     'provider',v_shot.provider,'model',v_shot.model,'requestHash',v_shot.request_hash,
     'approvalId',p_id,'approvalRequestHash',v_approval.request_hash,'shotIndex',v_index,
     'estimated_cost',pg_catalog.jsonb_build_object(
       'amount',v_shot.estimated_cost_micros::numeric/1000000,'currency',v_approval.currency));
   select * into v_enqueue from executive_visuals.enqueue_video_generation_job_v1(
     p_owner_id,v_approval.project_id,'video-shot:'||p_id::text||':'||v_index,
     v_input,v_budget_id,v_approved_max::numeric/1000000,v_reserved_credits,2);
   if v_enqueue.job_id is null or v_enqueue.budget_reservation_id is null or v_enqueue.credit_reservation_id is null then
     raise exception 'VIDEO_ENQUEUE_FINANCIAL_RESERVATION_FAILED';
   end if;
   update executive_visuals.video_generation_approval_shots s
     set job_id=v_enqueue.job_id,updated_at=pg_catalog.clock_timestamp()
     where s.approval_id=p_id and s.shot_index=v_index and s.owner_id=p_owner_id
       and (s.job_id is null or s.job_id=v_enqueue.job_id);
   if not found then raise exception 'VIDEO_APPROVAL_JOB_LINK_CONFLICT' using errcode='23505'; end if;
   v_receipts:=v_receipts||pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
     'jobId',v_enqueue.job_id,'shotIndex',v_index,'status',v_enqueue.job_status,
     'idempotentReplay',v_enqueue.idempotent_replay));
 end loop;
 update executive_visuals.video_generation_approvals a
   set status='processing',updated_at=pg_catalog.clock_timestamp()
   where a.id=p_id and a.owner_id=p_owner_id;
 return v_receipts;
end
$function$;

revoke all on function executive_visuals.register_video_generation_approval_v1(uuid,uuid,uuid,text,text,jsonb,text,bigint,bigint,text[]) from public;
revoke all on function executive_visuals.get_video_generation_approval_v1(uuid,uuid,uuid) from public;
revoke all on function executive_visuals.get_video_generation_approval_for_enqueue_v1(uuid,uuid) from public;
revoke all on function executive_visuals.enqueue_approved_video_generation_v1(uuid,uuid,jsonb,integer) from public;
grant usage on schema executive_visuals to executive_visuals_api_login;
grant execute on function executive_visuals.register_video_generation_approval_v1(uuid,uuid,uuid,text,text,jsonb,text,bigint,bigint,text[]) to executive_visuals_api_login;
grant execute on function executive_visuals.get_video_generation_approval_v1(uuid,uuid,uuid) to executive_visuals_api_login;
grant execute on function executive_visuals.get_video_generation_approval_for_enqueue_v1(uuid,uuid) to executive_visuals_api_login;
grant execute on function executive_visuals.enqueue_approved_video_generation_v1(uuid,uuid,jsonb,integer) to executive_visuals_api_login;

commit;

    or p_quoted_amount_micros is null or p_quoted_amount_micros<1
    or p_budget_ceiling_micros is null or p_budget_ceiling_micros<p_quoted_amount_micros
    or p_shot_hashes is null or pg_catalog.cardinality(p_shot_hashes)<>pg_catalog.jsonb_array_length(p_snapshot->'shots') then
   raise exception 'VIDEO_APPROVAL_ARGUMENTS_INVALID' using errcode='22023';
 end if;
 select pg_catalog.sum((x.value->>'estimatedCostMicros')::bigint) into v_total
 from pg_catalog.jsonb_array_elements(p_snapshot->'shots') x(value);
 if v_total is distinct from p_quoted_amount_micros then
   raise exception 'VIDEO_APPROVAL_SHOT_TOTAL_MISMATCH' using errcode='22023';
 end if;
 for v_index in 0..pg_catalog.jsonb_array_length(p_snapshot->'shots')-1 loop
   v_item:=p_snapshot->'shots'->v_index;
   v_hash:=p_shot_hashes[v_index+1];
   if pg_catalog.jsonb_typeof(v_item)<>'object'
      or coalesce(v_item->>'provider','')=''
      or coalesce(v_item->>'model','')=''
      or coalesce(v_item->>'estimatedCostMicros','') !~ '^[1-9][0-9]*$'
      or v_hash !~ '^[a-f0-9]{64}$'
      or ((v_item->>'approvedMaxAmountMicros') is not null and
          ((v_item->>'approvedMaxAmountMicros') !~ '^[1-9][0-9]*$' or
           (v_item->>'approvedMaxAmountMicros')::bigint < (v_item->>'estimatedCostMicros')::bigint)) then
     raise exception 'VIDEO_APPROVAL_SHOT_INVALID' using errcode='22023';
   end if;
   if ((v_item->>'approvedMaxAmountMicros')::bigint) > p_budget_ceiling_micros then
     raise exception 'VIDEO_APPROVAL_SHOT_EXCEEDS_BUDGET' using errcode='22023';
   end if;
 end loop;

 insert into executive_visuals.video_generation_approvals(
   id,owner_id,project_id,idempotency_key,request_hash,snapshot_json,currency,
   quoted_amount_micros,budget_ceiling_micros
 ) values(p_id,p_owner_id,p_project_id,p_idempotency_key,p_request_hash,p_snapshot,p_currency,
          p_quoted_amount_micros,p_budget_ceiling_micros)
 on conflict do nothing;

 select * into v_approval
 from executive_visuals.video_generation_approvals a
 where a.id=p_id and a.owner_id=p_owner_id and a.project_id=p_project_id
 for update;
 if not found or v_approval.idempotency_key is distinct from p_idempotency_key
    or v_approval.request_hash is distinct from p_request_hash
    or v_approval.snapshot_json is distinct from p_snapshot
    or v_approval.currency is distinct from p_currency
    or v_approval.quoted_amount_micros is distinct from p_quoted_amount_micros
    or v_approval.budget_ceiling_micros is distinct from p_budget_ceiling_micros then
   raise exception 'VIDEO_APPROVAL_IDEMPOTENCY_CONFLICT' using errcode='23505';
 end if;

 for v_index in 0..pg_catalog.jsonb_array_length(p_snapshot->'shots')-1 loop
   v_item:=p_snapshot->'shots'->v_index;
   v_hash:=p_shot_hashes[v_index+1];
   insert into executive_visuals.video_generation_approval_shots(
     approval_id,shot_index,owner_id,project_id,provider,model,request_hash,estimated_cost_micros
   ) values(p_id,v_index,p_owner_id,p_project_id,v_item->>'provider',v_item->>'model',v_hash,
            (v_item->>'estimatedCostMicros')::bigint)
   on conflict(approval_id,shot_index) do nothing;
   select * into v_shot from executive_visuals.video_generation_approval_shots s
   where s.approval_id=p_id and s.shot_index=v_index and s.owner_id=p_owner_id
   for update;
   if not found or v_shot.project_id is distinct from p_project_id
      or v_shot.provider is distinct from v_item->>'provider'
      or v_shot.model is distinct from v_item->>'model'
      or v_shot.request_hash is distinct from v_hash
      or v_shot.estimated_cost_micros is distinct from (v_item->>'estimatedCostMicros')::bigint then
     raise exception 'VIDEO_APPROVAL_SHOT_IDEMPOTENCY_CONFLICT' using errcode='23505';
   end if;
 end loop;
 return query select v_approval.id,v_approval.owner_id,v_approval.project_id,v_approval.request_hash,
   v_approval.snapshot_json,v_approval.currency,v_approval.quoted_amount_micros,
   v_approval.budget_ceiling_micros,v_approval.status;
end
$function$;

create or replace function executive_visuals.get_video_generation_approval_v1(
 p_id uuid,p_owner_id uuid,p_project_id uuid
) returns table(
 id uuid,owner_id uuid,project_id uuid,request_hash text,snapshot_json jsonb,currency text,
 quoted_amount_micros bigint,budget_ceiling_micros bigint,status text
)
language sql security definer set search_path=''
as $function$
 select a.id,a.owner_id,a.project_id,a.request_hash,a.snapshot_json,a.currency,
        a.quoted_amount_micros,a.budget_ceiling_micros,a.status
 from executive_visuals.video_generation_approvals a
 where a.id=p_id and a.owner_id=p_owner_id and a.project_id=p_project_id
 limit 1
$function$;

create or replace function executive_visuals.get_video_generation_approval_for_enqueue_v1(
 p_id uuid,p_owner_id uuid
) returns table(approval jsonb,shots jsonb)
language sql security definer set search_path=''
as $function$
 select pg_catalog.to_jsonb(a),
        coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
          'approval_id',s.approval_id,'shot_index',s.shot_index,'owner_id',s.owner_id,
          'project_id',s.project_id,'provider',s.provider,'model',s.model,
          'request_hash',s.request_hash,'estimated_cost_micros',s.estimated_cost_micros,
          'reserved_credits',s.reserved_credits,'budget_approval_id',s.budget_approval_id,
          'job_id',s.job_id
        ) order by s.shot_index),'[]'::jsonb)
 from executive_visuals.video_generation_approvals a
 left join executive_visuals.video_generation_approval_shots s
   on s.approval_id=a.id and s.owner_id=a.owner_id
 where a.id=p_id and a.owner_id=p_owner_id
 group by a.id
$function$;

create or replace function executive_visuals.enqueue_approved_video_generation_v1(
 p_id uuid,p_owner_id uuid,p_shot_reservations jsonb,p_budget_ttl_seconds integer default 900
) returns jsonb
language plpgsql security definer set search_path=''
as $function$
declare
 v_approval executive_visuals.video_generation_approvals%rowtype;
 v_shot executive_visuals.video_generation_approval_shots%rowtype;
 v_item jsonb; v_reservation jsonb; v_index integer; v_count integer;
 v_approved_max bigint; v_reserved_credits bigint; v_budget_id uuid;
 v_input jsonb; v_enqueue record; v_receipts jsonb:='[]'::jsonb;
begin
 if p_id is null or p_owner_id is null or p_shot_reservations is null
    or pg_catalog.jsonb_typeof(p_shot_reservations)<>'array'
    or p_budget_ttl_seconds is null or p_budget_ttl_seconds not between 60 and 3600 then
   raise exception 'VIDEO_APPROVAL_ENQUEUE_ARGUMENTS_INVALID' using errcode='22023';
 end if;
 select * into v_approval from executive_visuals.video_generation_approvals a
 where a.id=p_id and a.owner_id=p_owner_id for update;
 if not found then raise exception 'VIDEO_APPROVAL_NOT_FOUND' using errcode='P0002'; end if;
 select pg_catalog.count(*) into v_count from executive_visuals.video_generation_approval_shots s
 where s.approval_id=p_id and s.owner_id=p_owner_id;
 if v_count<>pg_catalog.jsonb_array_length(v_approval.snapshot_json->'shots')
    or v_count<>pg_catalog.jsonb_array_length(p_shot_reservations) then
   raise exception 'VIDEO_APPROVAL_SNAPSHOT_INVALID' using errcode='22023';
 end if;

 for v_shot in
   select s.* from executive_visuals.video_generation_approval_shots s
   where s.approval_id=p_id and s.owner_id=p_owner_id
   order by s.shot_index for update
 loop
   v_index:=v_shot.shot_index;
   v_item:=v_approval.snapshot_json->'shots'->v_index;
   v_reservation:=p_shot_reservations->v_index;
   if pg_catalog.jsonb_typeof(v_item)<>'object'
      or pg_catalog.jsonb_typeof(v_reservation)<>'object'
      or (v_reservation->>'shotIndex')::integer<>v_index
      or v_reservation->>'requestHash' is distinct from v_shot.request_hash
      or v_item->>'provider' is distinct from v_shot.provider
      or v_item->>'model' is distinct from v_shot.model
      or (v_item->>'estimatedCostMicros')::bigint is distinct from v_shot.estimated_cost_micros
      or coalesce(v_reservation->>'reservedCredits','') !~ '^[1-9][0-9]*$' then
     raise exception 'VIDEO_APPROVAL_SNAPSHOT_MISMATCH' using errcode='22023';
   end if;
   v_approved_max:=coalesce(nullif(v_item->>'approvedMaxAmountMicros','')::bigint,v_shot.estimated_cost_micros);
   if v_approved_max<v_shot.estimated_cost_micros or v_approved_max>v_approval.budget_ceiling_micros then
     raise exception 'VIDEO_APPROVAL_BUDGET_CEILING_INVALID' using errcode='22023';
   end if;
   v_reserved_credits:=(v_reservation->>'reservedCredits')::bigint;
   if v_reserved_credits>100000000 then raise exception 'VIDEO_CUSTOMER_CREDIT_QUOTE_INVALID' using errcode='22023'; end if;

   if v_shot.reserved_credits is null then
     v_budget_id:=pg_catalog.gen_random_uuid();
     insert into executive_visuals.video_generation_budget_approvals(
       id,owner_id,project_id,provider,model,request_hash,currency,approved_max_amount,approval_note,expires_at
     ) values(v_budget_id,p_owner_id,v_approval.project_id,v_shot.provider,v_shot.model,v_shot.request_hash,
       v_approval.currency,v_approved_max::numeric/1000000,
       'Approved production '||p_id::text||' shot '||v_index,
       pg_catalog.clock_timestamp()+pg_catalog.make_interval(secs=>p_budget_ttl_seconds));
     update executive_visuals.video_generation_approval_shots s
       set reserved_credits=v_reserved_credits,budget_approval_id=v_budget_id,updated_at=pg_catalog.clock_timestamp()
       where s.approval_id=p_id and s.shot_index=v_index and s.owner_id=p_owner_id;
   else
     if v_shot.reserved_credits<>v_reserved_credits or v_shot.budget_approval_id is null then
       raise exception 'VIDEO_APPROVAL_RESERVATION_CONFLICT' using errcode='23505';
     end if;
     v_budget_id:=v_shot.budget_approval_id;
   end if;

   v_input:=v_item||pg_catalog.jsonb_build_object(
     'provider',v_shot.provider,'model',v_shot.model,'requestHash',v_shot.request_hash,
     'approvalId',p_id,'approvalRequestHash',v_approval.request_hash,'shotIndex',v_index,
     'estimated_cost',pg_catalog.jsonb_build_object(
       'amount',v_shot.estimated_cost_micros::numeric/1000000,'currency',v_approval.currency));
   select * into v_enqueue from executive_visuals.enqueue_video_generation_job_v1(
     p_owner_id,v_approval.project_id,'video-shot:'||p_id::text||':'||v_index,
     v_input,v_budget_id,v_approved_max::numeric/1000000,v_reserved_credits,2);
   if v_enqueue.job_id is null or v_enqueue.budget_reservation_id is null or v_enqueue.credit_reservation_id is null then
     raise exception 'VIDEO_ENQUEUE_FINANCIAL_RESERVATION_FAILED';
   end if;
   update executive_visuals.video_generation_approval_shots s
     set job_id=v_enqueue.job_id,updated_at=pg_catalog.clock_timestamp()
     where s.approval_id=p_id and s.shot_index=v_index and s.owner_id=p_owner_id
       and (s.job_id is null or s.job_id=v_enqueue.job_id);
   if not found then raise exception 'VIDEO_APPROVAL_JOB_LINK_CONFLICT' using errcode='23505'; end if;
   v_receipts:=v_receipts||pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
     'jobId',v_enqueue.job_id,'shotIndex',v_index,'status',v_enqueue.job_status,
     'idempotentReplay',v_enqueue.idempotent_replay));
 end loop;
 update executive_visuals.video_generation_approvals a
   set status='processing',updated_at=pg_catalog.clock_timestamp()
   where a.id=p_id and a.owner_id=p_owner_id;
 return v_receipts;
end
$function$;

revoke all on function executive_visuals.register_video_generation_approval_v1(uuid,uuid,uuid,text,text,jsonb,text,bigint,bigint,text[]) from public;
revoke all on function executive_visuals.get_video_generation_approval_v1(uuid,uuid,uuid) from public;
revoke all on function executive_visuals.get_video_generation_approval_for_enqueue_v1(uuid,uuid) from public;
revoke all on function executive_visuals.enqueue_approved_video_generation_v1(uuid,uuid,jsonb,integer) from public;
grant usage on schema executive_visuals to executive_visuals_api_login;
grant execute on function executive_visuals.register_video_generation_approval_v1(uuid,uuid,uuid,text,text,jsonb,text,bigint,bigint,text[]) to executive_visuals_api_login;
grant execute on function executive_visuals.get_video_generation_approval_v1(uuid,uuid,uuid) to executive_visuals_api_login;
grant execute on function executive_visuals.get_video_generation_approval_for_enqueue_v1(uuid,uuid) to executive_visuals_api_login;
grant execute on function executive_visuals.enqueue_approved_video_generation_v1(uuid,uuid,jsonb,integer) to executive_visuals_api_login;

commit;
