-- Bind the immutable commercial policy and provider rate-card identity to
-- each approved shot before any governed provider execution.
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
          'commercial_policy_snapshot',s.commercial_policy_snapshot,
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
 v_input jsonb; v_policy jsonb; v_enqueue record; v_receipts jsonb:='[]'::jsonb;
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
       or coalesce(v_reservation->>'shotIndex','') !~ '^(0|[1-9][0-9]*)$'
      or v_reservation->>'requestHash' is distinct from v_shot.request_hash
      or v_item->>'provider' is distinct from v_shot.provider
      or v_item->>'model' is distinct from v_shot.model
      or (v_item->>'estimatedCostMicros')::bigint is distinct from v_shot.estimated_cost_micros
      or coalesce(v_reservation->>'reservedCredits','') !~ '^[1-9][0-9]*
     raise exception 'VIDEO_APPROVAL_SNAPSHOT_MISMATCH' using errcode='22023';
   end if;
   v_approved_max:=coalesce(nullif(v_item->>'approvedMaxAmountMicros','')::bigint,v_shot.estimated_cost_micros);
   if v_approved_max<v_shot.estimated_cost_micros or v_approved_max>v_approval.budget_ceiling_micros then
     raise exception 'VIDEO_APPROVAL_BUDGET_CEILING_INVALID' using errcode='22023';
   end if;
   v_reserved_credits:=(v_reservation->>'reservedCredits')::bigint;
   v_policy:=v_reservation->'commercialPolicySnapshot';
   if v_policy is not null and (
      v_policy->>'provider' is distinct from v_shot.provider
      or v_policy->>'model' is distinct from v_shot.model
      or coalesce(v_policy->>'operation','')=''
      or coalesce(v_policy->>'pricingVersion','')=''
      or coalesce(v_policy->>'sourceUrl','') !~ '^https://'
      or coalesce(v_policy->>'policyVersion','')=''
      or coalesce(v_policy->>'targetGrossMargin','') !~ '^(0(\\.[0-9]+)?|1(\\.0+)?)
   if v_reserved_credits>100000000 then raise exception 'VIDEO_CUSTOMER_CREDIT_QUOTE_INVALID' using errcode='22023'; end if;

   if v_shot.reserved_credits is not null and v_shot.commercial_policy_snapshot is distinct from v_policy then
     raise exception 'VIDEO_COMMERCIAL_POLICY_SNAPSHOT_CONFLICT' using errcode='23505';
   end if;
   if v_shot.reserved_credits is null then
     v_budget_id:=pg_catalog.gen_random_uuid();
     insert into executive_visuals.video_generation_budget_approvals(
       id,owner_id,project_id,provider,model,request_hash,currency,approved_max_amount,approval_note,expires_at
     ) values(v_budget_id,p_owner_id,v_approval.project_id,v_shot.provider,v_shot.model,v_shot.request_hash,
       v_approval.currency,v_approved_max::numeric/1000000,
       'Approved production '||p_id::text||' shot '||v_index,
       pg_catalog.clock_timestamp()+pg_catalog.make_interval(secs=>p_budget_ttl_seconds));
     update executive_visuals.video_generation_approval_shots s
       set reserved_credits=v_reserved_credits,budget_approval_id=v_budget_id,commercial_policy_snapshot=v_policy,updated_at=pg_catalog.clock_timestamp()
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
     'commercialPolicySnapshot',v_policy,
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
      or (v_shot.provider in ('replicate','google-veo','heygen','elevenlabs') and
          (pg_catalog.jsonb_typeof(v_reservation->'commercialPolicySnapshot')<>'object' or
           pg_catalog.octet_length((v_reservation->'commercialPolicySnapshot')::text)>8192)) then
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
      or (v_policy->>'targetGrossMargin')::numeric>0.9
      or coalesce(v_policy->>'paymentFeeRate','') !~ '^(0(\\.[0-9]+)?|1(\\.0+)?)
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
      or (v_shot.provider in ('replicate','google-veo','heygen','elevenlabs') and
          (pg_catalog.jsonb_typeof(v_reservation->'commercialPolicySnapshot')<>'object' or
           pg_catalog.octet_length((v_reservation->'commercialPolicySnapshot')::text)>8192)) then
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
      or (v_policy->>'paymentFeeRate')::numeric>0.2
      or coalesce(v_policy->>'creditsPerUsd','') !~ '^[1-9][0-9]*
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
      or (v_shot.provider in ('replicate','google-veo','heygen','elevenlabs') and
          (pg_catalog.jsonb_typeof(v_reservation->'commercialPolicySnapshot')<>'object' or
           pg_catalog.octet_length((v_reservation->'commercialPolicySnapshot')::text)>8192)) then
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
      or (v_policy->>'creditsPerUsd')::numeric>1000000000
   ) then raise exception 'VIDEO_COMMERCIAL_POLICY_SNAPSHOT_INVALID' using errcode='22023'; end if;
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
      or (v_shot.provider in ('replicate','google-veo','heygen','elevenlabs') and
          (pg_catalog.jsonb_typeof(v_reservation->'commercialPolicySnapshot')<>'object' or
           pg_catalog.octet_length((v_reservation->'commercialPolicySnapshot')::text)>8192)) then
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

revoke all on function executive_visuals.get_video_generation_approval_for_enqueue_v1(uuid,uuid) from public;
revoke all on function executive_visuals.enqueue_approved_video_generation_v1(uuid,uuid,jsonb,integer) from public;
grant execute on function executive_visuals.get_video_generation_approval_for_enqueue_v1(uuid,uuid) to executive_visuals_api_login;
grant execute on function executive_visuals.enqueue_approved_video_generation_v1(uuid,uuid,jsonb,integer) to executive_visuals_api_login;

commit;
