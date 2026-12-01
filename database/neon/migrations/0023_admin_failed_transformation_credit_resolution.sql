-- Batch 202: explicit owner-admin resolution of non-zero-cost failed transformation credit holds.
-- The API enforces verified owner identity, recent AAL2 and same-origin mutation.
-- This migration exposes only worker-role RPCs; no direct ledger table access is added.
begin;

create or replace function executive_visuals.list_pending_failed_video_transformation_credit_resolutions_v1(
 p_limit integer default 50
) returns table(
 job_id uuid,task_id uuid,owner_id uuid,project_id uuid,provider text,model text,
 provider_task_id text,provider_status text,actual_cost_micros bigint,reserved_cost_micros bigint,
 reserved_credits bigint,estimated_charge_credits bigint,estimated_refund_credits bigint,
 budget_overrun_micros bigint,currency text,cost_evidence_id text,evidence_reference text,
 available_credits bigint,created_at timestamptz
)
language plpgsql security definer set search_path=pg_catalog,executive_visuals as $function$
begin
 if p_limit is null or p_limit not between 1 and 200 then
  raise exception 'VIDEO_TRANSFORMATION_ADMIN_RESOLUTION_LIMIT_INVALID' using errcode='22023';
 end if;
 return query
 select fr.job_id,fr.task_id,fr.owner_id,fr.project_id,fr.provider,fr.model,
  t.provider_task_id,t.provider_status,fr.actual_amount_micros,fr.reserved_amount_micros,
  fr.reserved_credits,
  least(ceil(fr.actual_amount_micros::numeric*(fr.quote_evidence->>'creditsPerUsd')::numeric/1000000)::bigint,fr.reserved_credits),
  fr.reserved_credits-least(ceil(fr.actual_amount_micros::numeric*(fr.quote_evidence->>'creditsPerUsd')::numeric/1000000)::bigint,fr.reserved_credits),
  coalesce((cl.evidence->>'budgetOverrunMicros')::bigint,0),fr.currency,t.cost_evidence_id,
  cl.evidence_reference,
  (select coalesce(sum(l.amount),0)::bigint from executive_visuals.billing_credit_ledger l where l.owner_id=fr.owner_id),
  fr.created_at
 from executive_visuals.video_transformation_financial_reservations fr
 join executive_visuals.video_transformation_tasks t on t.id=fr.task_id and t.job_id=fr.job_id
 join executive_visuals.video_transformation_cost_ledger cl on cl.job_id=fr.job_id and cl.task_id=fr.task_id
 join executive_visuals.billing_credit_reservations cr on cr.id=fr.credit_reservation_id
 join executive_visuals.jobs j on j.id=fr.job_id
 where fr.state='cost_recorded' and fr.actual_amount_micros>0
  and cr.state='reserved' and cr.owner_id=fr.owner_id
  and t.state in ('failed','cancelled') and t.provider_task_id is not null
  and cl.provider_task_id=t.provider_task_id and cl.actual_amount_micros=fr.actual_amount_micros
  and cl.evidence->>'evidenceId'=t.cost_evidence_id
  and j.job_type='video.transform'
 order by fr.created_at asc
 limit p_limit;
end;
$function$;

create or replace function executive_visuals.resolve_failed_video_transformation_customer_credits_v1(
 p_job_id uuid,p_actor_id uuid,p_resolution text,p_reason text,p_idempotency_key text
) returns table(
 resolution_id uuid,ledger_entry_id uuid,balance bigint,charged_credits bigint,
 refunded_credits bigint,provider_cost_micros bigint,budget_overrun_micros bigint,
 resolution text,replayed boolean
)
language plpgsql security definer set search_path=pg_catalog,executive_visuals as $function$
declare j executive_visuals.jobs%rowtype; t executive_visuals.video_transformation_tasks%rowtype;
 fr executive_visuals.video_transformation_financial_reservations%rowtype;
 cr executive_visuals.billing_credit_reservations%rowtype;
 cl executive_visuals.video_transformation_cost_ledger%rowtype;
 prior executive_visuals.video_transformation_settlement_receipts%rowtype;
 new_receipt uuid; new_ledger uuid; current_balance bigint;
 actual_customer_credits bigint; refund_customer_credits bigint; credits_per_usd bigint;
 overrun bigint; final_action text; resolution_evidence jsonb;
begin
 if p_job_id is null or p_actor_id is null
  or p_resolution not in ('charge_actual_cost','refund_all')
  or p_reason is null or char_length(btrim(p_reason)) not between 8 and 500
  or p_idempotency_key is null or char_length(btrim(p_idempotency_key)) not between 16 and 200 then
  raise exception 'VIDEO_TRANSFORMATION_ADMIN_RESOLUTION_ARGUMENTS_INVALID' using errcode='22023';
 end if;

 select * into j from executive_visuals.jobs where id=p_job_id and job_type='video.transform' for update;
 if j.id is null then raise exception 'VIDEO_TRANSFORMATION_ADMIN_RESOLUTION_JOB_NOT_FOUND'; end if;
 select * into t from executive_visuals.video_transformation_tasks
  where job_id=p_job_id and owner_id=j.owner_id and project_id=j.project_id for update;
 if t.id is null or t.state not in ('failed','cancelled') or t.provider_task_id is null
  or t.actual_cost_micros is null or t.actual_cost_micros<=0 or t.cost_evidence_id is null then
  raise exception 'VIDEO_TRANSFORMATION_ADMIN_RESOLUTION_TASK_NOT_ELIGIBLE';
 end if;
 select * into fr from executive_visuals.video_transformation_financial_reservations
  where job_id=p_job_id and task_id=t.id for update;
 select * into cr from executive_visuals.billing_credit_reservations
  where id=fr.credit_reservation_id for update;
 select * into cl from executive_visuals.video_transformation_cost_ledger
  where job_id=p_job_id and task_id=t.id for update;
 if fr.id is null or fr.state not in ('cost_recorded','settled','released')
  or fr.owner_id<>j.owner_id or fr.project_id is distinct from j.project_id
  or fr.actual_amount_micros is distinct from t.actual_cost_micros
  or cr.id is null or cr.owner_id<>j.owner_id or cr.reserved_credits<>fr.reserved_credits
  or cl.id is null or cl.provider_task_id<>t.provider_task_id
  or cl.actual_amount_micros<>fr.actual_amount_micros
  or cl.evidence->>'evidenceId'<>t.cost_evidence_id then
  raise exception 'VIDEO_TRANSFORMATION_ADMIN_RESOLUTION_FINANCIAL_EVIDENCE_MISMATCH';
 end if;

 select * into prior from executive_visuals.video_transformation_settlement_receipts
  where job_id=p_job_id and action in ('settled','released') for update;
 if prior.id is not null then
  if prior.evidence->>'idempotencyKey'<>p_idempotency_key
   or prior.evidence->>'resolution'<>p_resolution
   or prior.evidence->>'actorId'<>p_actor_id::text
   or prior.evidence->>'reason'<>btrim(p_reason) then
   raise exception 'VIDEO_TRANSFORMATION_ADMIN_RESOLUTION_REPLAY_CONFLICT';
  end if;
  select coalesce(sum(amount),0) into current_balance from executive_visuals.billing_credit_ledger where owner_id=j.owner_id;
  return query select prior.id,prior.ledger_entry_id,current_balance,prior.actual_credits,
   (prior.evidence->>'refundedCustomerCredits')::bigint,prior.actual_amount_micros,
   coalesce((prior.evidence->>'budgetOverrunMicros')::bigint,0),p_resolution,true;
  return;
 end if;
 if fr.state<>'cost_recorded' or cr.state<>'reserved' then
  raise exception 'VIDEO_TRANSFORMATION_ADMIN_RESOLUTION_ALREADY_FINAL';
 end if;

 credits_per_usd:=(fr.quote_evidence->>'creditsPerUsd')::bigint;
 if credits_per_usd<1 or credits_per_usd>1000000 then
  raise exception 'VIDEO_TRANSFORMATION_ADMIN_RESOLUTION_POLICY_INVALID';
 end if;
 overrun:=greatest(fr.actual_amount_micros-fr.reserved_amount_micros,0);
 if p_resolution='charge_actual_cost' then
  actual_customer_credits:=least(ceil(fr.actual_amount_micros::numeric*credits_per_usd::numeric/1000000)::bigint,cr.reserved_credits);
  final_action:='settled';
 else
  actual_customer_credits:=0;
  final_action:='released';
 end if;
 refund_customer_credits:=cr.reserved_credits-actual_customer_credits;

 resolution_evidence:=jsonb_build_object(
  'evidenceType','admin_failed_transformation_credit_resolution',
  'resolution',p_resolution,'actorId',p_actor_id::text,'reason',btrim(p_reason),
  'idempotencyKey',p_idempotency_key,'providerTaskId',t.provider_task_id,
  'provider',t.provider,'model',t.model,'providerStatus',t.provider_status,
  'costEvidenceId',t.cost_evidence_id,'evidenceReference',cl.evidence_reference,
  'providerCostMicros',fr.actual_amount_micros,'budgetOverrunMicros',overrun,
  'reservedCustomerCredits',cr.reserved_credits,'chargedCustomerCredits',actual_customer_credits,
  'refundedCustomerCredits',refund_customer_credits,'customerCreditPolicyVersion',fr.quote_evidence->>'policyVersion',
  'customerCreditsPerUsd',credits_per_usd,'currency',fr.currency
 );

 perform 1 from executive_visuals.billing_credit_accounts where owner_id=j.owner_id and status='active' for update;
 if not found then raise exception 'BILLING_ACCOUNT_NOT_ACTIVE'; end if;

 if refund_customer_credits>0 then
  insert into executive_visuals.billing_credit_ledger(owner_id,amount,event_type,reference_id,idempotency_key,description,evidence)
  values(j.owner_id,refund_customer_credits,'generation_refund',p_job_id,
   'credit-admin-transformation-resolution:'||cr.id::text,
   case when p_resolution='refund_all' then 'Admin-approved full refund for failed transformation'
    else 'Admin-approved refund of unused transformation credits after verified provider cost' end,
   resolution_evidence)
  returning id into new_ledger;
 end if;

 insert into executive_visuals.video_transformation_settlement_receipts(
  job_id,reservation_id,ledger_entry_id,idempotency_key,action,provider_task_id,
  actual_amount_micros,actual_credits,evidence
 ) values(p_job_id,fr.id,new_ledger,p_idempotency_key,final_action,t.provider_task_id,
  fr.actual_amount_micros,actual_customer_credits,resolution_evidence)
 returning id into new_receipt;

 update executive_visuals.billing_credit_reservations set actual_credits=actual_customer_credits,
  state=case when p_resolution='refund_all' then 'released' else 'settled' end,
  evidence=resolution_evidence,settled_at=clock_timestamp() where id=cr.id;
 update executive_visuals.video_transformation_financial_reservations set actual_credits=actual_customer_credits,
  state=case when p_resolution='refund_all' then 'released' else 'settled' end,
  settlement_evidence=settlement_evidence||resolution_evidence,settled_at=clock_timestamp() where id=fr.id;

 select coalesce(sum(amount),0) into current_balance from executive_visuals.billing_credit_ledger where owner_id=j.owner_id;
 return query select new_receipt,new_ledger,current_balance,actual_customer_credits,refund_customer_credits,
  fr.actual_amount_micros,overrun,p_resolution,false;
end;
$function$;

create or replace function executive_visuals.get_video_transformation_admin_resolution_readiness_v1()
returns table(list_rpc_ready boolean,resolve_rpc_ready boolean)
language sql security definer set search_path=pg_catalog,executive_visuals as $function$
 select
  to_regprocedure('executive_visuals.list_pending_failed_video_transformation_credit_resolutions_v1(integer)') is not null,
  to_regprocedure('executive_visuals.resolve_failed_video_transformation_customer_credits_v1(uuid,uuid,text,text,text)') is not null;
$function$;

revoke all on function executive_visuals.list_pending_failed_video_transformation_credit_resolutions_v1(integer) from public;
revoke all on function executive_visuals.resolve_failed_video_transformation_customer_credits_v1(uuid,uuid,text,text,text) from public;
revoke all on function executive_visuals.get_video_transformation_admin_resolution_readiness_v1() from public;
grant execute on function executive_visuals.list_pending_failed_video_transformation_credit_resolutions_v1(integer) to executive_visuals_worker_login;
grant execute on function executive_visuals.resolve_failed_video_transformation_customer_credits_v1(uuid,uuid,text,text,text) to executive_visuals_worker_login;
grant execute on function executive_visuals.get_video_transformation_admin_resolution_readiness_v1() to executive_visuals_worker_login;

commit;
