-- Batch 201: record terminal provider cost for failed/cancelled tasks and safely release zero-cost holds.
-- Source-controlled only. Apply to isolated staging after explicit approval.
begin;

alter table executive_visuals.video_transformation_financial_reservations
 drop constraint if exists video_transformation_financial_reservations_state_check;
alter table executive_visuals.video_transformation_financial_reservations
 add constraint video_transformation_financial_reservations_state_check
 check(state in ('reserved','cost_recorded','settled','released'));

alter table executive_visuals.video_transformation_settlement_receipts
 drop constraint if exists video_transformation_settlement_receipts_job_id_key;
alter table executive_visuals.video_transformation_settlement_receipts
 drop constraint if exists video_transformation_settlement_receipts_reservation_id_key;
alter table executive_visuals.video_transformation_settlement_receipts
 drop constraint if exists video_transformation_settlement_receipts_action_check;
alter table executive_visuals.video_transformation_settlement_receipts
 add constraint video_transformation_settlement_receipts_action_check
 check(action in ('cost_recorded','settled','released'));
create unique index if not exists ev_video_transform_receipt_job_action_uq
 on executive_visuals.video_transformation_settlement_receipts(job_id,action);
create unique index if not exists ev_video_transform_receipt_reservation_action_uq
 on executive_visuals.video_transformation_settlement_receipts(reservation_id,action);

create or replace function executive_visuals.record_video_transformation_terminal_cost_v1(
 p_job_id uuid,p_task_id uuid,p_worker_id text,p_lease_token uuid,p_owner_id uuid,p_project_id uuid,
 p_actual_amount_micros bigint,p_evidence jsonb
) returns table(cost_receipt_id uuid,actual_amount_micros bigint,budget_overrun_micros bigint,replayed boolean)
language plpgsql security definer set search_path=pg_catalog,executive_visuals as $function$
declare j executive_visuals.jobs%rowtype; t executive_visuals.video_transformation_tasks%rowtype;
 fr executive_visuals.video_transformation_financial_reservations%rowtype;
 policy_row executive_visuals.video_generation_budget_policies%rowtype;
 prior executive_visuals.video_transformation_settlement_receipts%rowtype;
 ledger_row executive_visuals.video_transformation_cost_ledger%rowtype;
 receipt_id uuid; overrun bigint; evidence_payload jsonb;
begin
 if p_job_id is null or p_task_id is null or p_owner_id is null or p_project_id is null
  or p_worker_id is null or char_length(btrim(p_worker_id)) not between 1 and 128 or p_lease_token is null
  or p_actual_amount_micros is null or p_actual_amount_micros<0
  or p_evidence is null or jsonb_typeof(p_evidence)<>'object' or octet_length(p_evidence::text)>8000
  or coalesce(p_evidence->>'evidenceType','')<>'provider_task_cost'
  or coalesce(p_evidence->>'providerTaskId','')=''
  or coalesce(p_evidence->>'provider','')=''
  or coalesce(p_evidence->>'model','')=''
  or coalesce(p_evidence->>'evidenceId','')=''
  or coalesce(p_evidence->>'evidenceReference','')=''
  or coalesce(p_evidence->>'currency','')<>'USD'
  or coalesce(p_evidence->>'status','') not in ('failed','cancelled','canceled','succeeded') then
  raise exception 'VIDEO_TRANSFORMATION_TERMINAL_COST_EVIDENCE_INVALID';
 end if;
 select * into j from executive_visuals.jobs where id=p_job_id and owner_id=p_owner_id
  and project_id=p_project_id and job_type='video.transform' and status='processing'
  and lease_owner=p_worker_id and lease_token=p_lease_token and lease_expires_at>clock_timestamp() for update;
 if j.id is null then raise exception 'VIDEO_TRANSFORMATION_FINANCIAL_LEASE_INVALID'; end if;
 select * into t from executive_visuals.video_transformation_tasks where id=p_task_id and job_id=p_job_id
  and owner_id=p_owner_id and project_id=p_project_id for update;
 if t.id is null or t.provider_task_id is distinct from p_evidence->>'providerTaskId'
  or t.provider is distinct from p_evidence->>'provider' or t.model is distinct from p_evidence->>'model' then
  raise exception 'VIDEO_TRANSFORMATION_TERMINAL_TASK_MISMATCH';
 end if;
 select * into fr from executive_visuals.video_transformation_financial_reservations
  where job_id=p_job_id and task_id=p_task_id for update;
 if fr.id is null or fr.state not in ('reserved','cost_recorded') or fr.owner_id<>p_owner_id
  or fr.project_id<>p_project_id or fr.provider<>t.provider or fr.model<>t.model or fr.currency<>'USD' then
  raise exception 'VIDEO_TRANSFORMATION_FINANCIAL_RESERVATION_MISMATCH';
 end if;
 select * into prior from executive_visuals.video_transformation_settlement_receipts
  where job_id=p_job_id and action='cost_recorded' for update;
 if prior.id is not null then
  select * into ledger_row from executive_visuals.video_transformation_cost_ledger where job_id=p_job_id;
  overrun:=greatest(p_actual_amount_micros-fr.reserved_amount_micros,0);
  evidence_payload:=p_evidence||jsonb_build_object('budgetOverrunMicros',overrun);
  if prior.actual_amount_micros<>p_actual_amount_micros or prior.evidence<>evidence_payload
   or ledger_row.actual_amount_micros<>p_actual_amount_micros or ledger_row.evidence<>evidence_payload then
   raise exception 'VIDEO_TRANSFORMATION_TERMINAL_COST_REPLAY_CONFLICT';
  end if;
  return query select prior.id,p_actual_amount_micros,greatest(p_actual_amount_micros-fr.reserved_amount_micros,0),true;
  return;
 end if;
 if t.state not in ('submitted','processing') then raise exception 'VIDEO_TRANSFORMATION_TERMINAL_TASK_STATE_INVALID'; end if;
 if fr.state<>'reserved' then raise exception 'VIDEO_TRANSFORMATION_FINANCIAL_STATE_INVALID'; end if;
 select * into policy_row from executive_visuals.video_generation_budget_policies where id=fr.policy_id for update;
 if policy_row.id is null or policy_row.reserved_amount<fr.reserved_amount then
  raise exception 'VIDEO_TRANSFORMATION_BUDGET_RESERVATION_CORRUPT';
 end if;
 overrun:=greatest(p_actual_amount_micros-fr.reserved_amount_micros,0);
 evidence_payload:=p_evidence||jsonb_build_object('budgetOverrunMicros',overrun);
 insert into executive_visuals.video_transformation_cost_ledger(
  job_id,reservation_id,task_id,owner_id,project_id,provider,model,provider_task_id,currency,
  reserved_amount_micros,actual_amount_micros,evidence_reference,idempotency_key,evidence
 ) values(p_job_id,fr.id,p_task_id,p_owner_id,p_project_id,fr.provider,fr.model,t.provider_task_id,fr.currency,
  fr.reserved_amount_micros,p_actual_amount_micros,p_evidence->>'evidenceReference','video-transformation-cost:'||p_job_id::text,
  evidence_payload)
 returning id into receipt_id;
 update executive_visuals.video_generation_budget_policies set reserved_amount=reserved_amount-fr.reserved_amount,
  spent_amount=spent_amount+(p_actual_amount_micros::numeric/1000000),updated_at=clock_timestamp() where id=fr.policy_id;
 update executive_visuals.video_transformation_tasks set actual_cost_micros=p_actual_amount_micros,
  currency='USD',cost_evidence_id=p_evidence->>'evidenceId',provider_status=upper(p_evidence->>'status'),
  updated_at=clock_timestamp() where id=p_task_id;
 update executive_visuals.video_transformation_financial_reservations set actual_amount_micros=p_actual_amount_micros,
  state='cost_recorded',settlement_evidence=evidence_payload
  where id=fr.id;
 insert into executive_visuals.video_transformation_settlement_receipts(
  job_id,reservation_id,ledger_entry_id,idempotency_key,action,provider_task_id,actual_amount_micros,actual_credits,evidence
 ) values(p_job_id,fr.id,null,'video-transformation-cost-recorded:'||p_job_id::text,'cost_recorded',
  t.provider_task_id,p_actual_amount_micros,0,evidence_payload)
 returning id into receipt_id;
 return query select receipt_id,p_actual_amount_micros,overrun,false;
end;
$function$;

create or replace function executive_visuals.release_zero_cost_failed_video_transformation_credits_v1(
 p_job_id uuid,p_worker_id text,p_lease_token uuid,p_owner_id uuid,p_project_id uuid,p_evidence jsonb
) returns table(release_id uuid,released boolean,balance bigint,replayed boolean)
language plpgsql security definer set search_path=pg_catalog,executive_visuals as $function$
declare j executive_visuals.jobs%rowtype; t executive_visuals.video_transformation_tasks%rowtype;
 fr executive_visuals.video_transformation_financial_reservations%rowtype;
 cr executive_visuals.billing_credit_reservations%rowtype;
 prior executive_visuals.video_transformation_settlement_receipts%rowtype;
 receipt_id uuid; ledger_id uuid; current_balance bigint; ledger_row executive_visuals.video_transformation_cost_ledger%rowtype; release_evidence jsonb;
begin
 if p_job_id is null or p_owner_id is null or p_project_id is null or p_worker_id is null
  or char_length(btrim(p_worker_id)) not between 1 and 128 or p_lease_token is null
  or p_evidence is null or jsonb_typeof(p_evidence)<>'object'
  or coalesce(p_evidence->>'evidenceType','')<>'verified_zero_provider_cost' then
  raise exception 'VIDEO_TRANSFORMATION_ZERO_COST_RELEASE_ARGUMENTS_INVALID';
 end if;
 select * into j from executive_visuals.jobs where id=p_job_id and owner_id=p_owner_id and project_id=p_project_id
  and job_type='video.transform' and status='processing' and lease_owner=p_worker_id and lease_token=p_lease_token
  and lease_expires_at>clock_timestamp() for update;
 if j.id is null then raise exception 'VIDEO_TRANSFORMATION_FINANCIAL_LEASE_INVALID'; end if;
 select * into t from executive_visuals.video_transformation_tasks where job_id=p_job_id and owner_id=p_owner_id for update;
 select * into fr from executive_visuals.video_transformation_financial_reservations where job_id=p_job_id for update;
 select * into cr from executive_visuals.billing_credit_reservations where id=fr.credit_reservation_id for update;
 if t.id is null or t.state not in ('failed','cancelled') or t.provider_task_id is null
  or t.actual_cost_micros is distinct from 0 or t.currency<>'USD' or t.cost_evidence_id is null
  or fr.id is null or fr.state not in ('cost_recorded','released') or fr.actual_amount_micros is distinct from 0
  or cr.id is null or cr.owner_id is distinct from p_owner_id
  or cr.reserved_credits is distinct from fr.reserved_credits then
  select coalesce(sum(amount),0) into current_balance from executive_visuals.billing_credit_ledger where owner_id=p_owner_id;
  return query select null::uuid,false,current_balance,false; return;
 end if;
 select * into ledger_row from executive_visuals.video_transformation_cost_ledger where job_id=p_job_id for update;
 if ledger_row.id is null or ledger_row.actual_amount_micros<>0 or ledger_row.provider_task_id<>t.provider_task_id
  or ledger_row.evidence_reference<>t.cost_evidence_id then
  select coalesce(sum(amount),0) into current_balance from executive_visuals.billing_credit_ledger where owner_id=p_owner_id;
  return query select null::uuid,false,current_balance,false; return;
 end if;
 release_evidence:=p_evidence||jsonb_build_object('providerTaskId',t.provider_task_id,'costEvidenceId',t.cost_evidence_id,'actualCostMicros',0);
 select * into prior from executive_visuals.video_transformation_settlement_receipts
  where job_id=p_job_id and action='released' for update;
 if prior.id is not null then
  select coalesce(sum(amount),0) into current_balance from executive_visuals.billing_credit_ledger where owner_id=p_owner_id;
  if prior.evidence->>'providerTaskId'<>t.provider_task_id or prior.evidence->>'costEvidenceId'<>t.cost_evidence_id then
   raise exception 'VIDEO_TRANSFORMATION_ZERO_COST_RELEASE_REPLAY_CONFLICT';
  end if;
  return query select prior.id,true,current_balance,true; return;
 end if;
 if cr.state<>'reserved' or fr.state<>'cost_recorded' then
  select coalesce(sum(amount),0) into current_balance from executive_visuals.billing_credit_ledger where owner_id=p_owner_id;
  return query select null::uuid,false,current_balance,false; return;
 end if;
 perform 1 from executive_visuals.billing_credit_accounts where owner_id=p_owner_id and status='active' for update;
 if not found then raise exception 'BILLING_ACCOUNT_NOT_ACTIVE'; end if;
 insert into executive_visuals.billing_credit_ledger(owner_id,amount,event_type,reference_id,idempotency_key,description,evidence)
 values(p_owner_id,cr.reserved_credits,'generation_refund',p_job_id,'credit-release-zero:'||cr.id::text,
  'Transformation customer credits released after verified zero provider cost',release_evidence)
 returning id into ledger_id;
 insert into executive_visuals.video_transformation_settlement_receipts(
  job_id,reservation_id,ledger_entry_id,idempotency_key,action,provider_task_id,actual_amount_micros,actual_credits,evidence
 ) values(p_job_id,fr.id,ledger_id,'video-transformation-zero-cost-release:'||p_job_id::text,'released',
  t.provider_task_id,0,0,release_evidence) returning id into receipt_id;
 update executive_visuals.billing_credit_reservations set actual_credits=0,state='released',
  evidence=release_evidence,settled_at=clock_timestamp() where id=cr.id;
 update executive_visuals.video_transformation_financial_reservations set actual_credits=0,state='released',
  settlement_evidence=settlement_evidence||release_evidence,settled_at=clock_timestamp() where id=fr.id;
 select coalesce(sum(amount),0) into current_balance from executive_visuals.billing_credit_ledger where owner_id=p_owner_id;
 return query select receipt_id,true,current_balance,false;
end
$function$;

create or replace function executive_visuals.get_video_transformation_failure_reconciliation_readiness_v1()
returns table(cost_record_rpc_ready boolean,zero_cost_release_rpc_ready boolean,cost_recorded_state_ready boolean,
 multi_action_receipts_ready boolean)
language sql security definer set search_path=pg_catalog,executive_visuals as $function$
 select
  to_regprocedure('executive_visuals.record_video_transformation_terminal_cost_v1(uuid,uuid,text,uuid,uuid,uuid,bigint,jsonb)') is not null,
  to_regprocedure('executive_visuals.release_zero_cost_failed_video_transformation_credits_v1(uuid,text,uuid,uuid,uuid,jsonb)') is not null,
  exists(select 1 from pg_constraint where conname='video_transformation_financial_reservations_state_check'
   and pg_get_constraintdef(oid) like '%cost_recorded%'),
  exists(select 1 from pg_indexes where schemaname='executive_visuals' and indexname='ev_video_transform_receipt_job_action_uq');
$function$;

revoke all on function executive_visuals.record_video_transformation_terminal_cost_v1(uuid,uuid,text,uuid,uuid,uuid,bigint,jsonb) from public;
revoke all on function executive_visuals.release_zero_cost_failed_video_transformation_credits_v1(uuid,text,uuid,uuid,uuid,jsonb) from public;
revoke all on function executive_visuals.get_video_transformation_failure_reconciliation_readiness_v1() from public;
grant execute on function executive_visuals.record_video_transformation_terminal_cost_v1(uuid,uuid,text,uuid,uuid,uuid,bigint,jsonb) to executive_visuals_worker_login;
grant execute on function executive_visuals.release_zero_cost_failed_video_transformation_credits_v1(uuid,text,uuid,uuid,uuid,jsonb) to executive_visuals_worker_login;
grant execute on function executive_visuals.get_video_transformation_failure_reconciliation_readiness_v1() to executive_visuals_worker_login;

commit;
