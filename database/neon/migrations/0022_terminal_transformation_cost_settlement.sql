-- Batch 201: settle terminal provider failures/cancellations from final task-cost evidence.
-- Source-controlled only; apply to isolated staging after explicit approval.
begin;

create or replace function executive_visuals.record_video_transformation_terminal_cost_v1(
 p_task_id uuid,p_job_id uuid,p_worker_id text,p_lease_token uuid,p_actual_cost_micros bigint,
 p_currency text,p_cost_evidence_id text,p_provider_status text
) returns boolean
language plpgsql security definer set search_path=pg_catalog,executive_visuals as $$
declare j executive_visuals.jobs%rowtype; t executive_visuals.video_transformation_tasks%rowtype;
begin
 if p_task_id is null or p_job_id is null or p_lease_token is null
  or p_worker_id is null or char_length(btrim(p_worker_id)) not between 1 and 128
  or p_actual_cost_micros is null or p_actual_cost_micros<0
  or p_currency is null or p_currency<>'USD'
  or p_cost_evidence_id is null or char_length(btrim(p_cost_evidence_id)) not between 1 and 240
  or p_provider_status is null or upper(p_provider_status) not in ('FAILED','CANCELED','CANCELLED') then
  raise exception 'VIDEO_TRANSFORMATION_TERMINAL_COST_ARGUMENTS_INVALID' using errcode='22023';
 end if;
 select * into j from executive_visuals.jobs where id=p_job_id and job_type='video.transform'
  and status='processing' and lease_owner=p_worker_id and lease_token=p_lease_token
  and lease_expires_at>clock_timestamp() for update;
 if j.id is null then return false; end if;
 select * into t from executive_visuals.video_transformation_tasks where id=p_task_id and job_id=p_job_id
  and owner_id=j.owner_id and project_id=j.project_id for update;
 if t.id is null or t.state not in ('submitted','processing') or t.provider_task_id is null
  or t.currency<>p_currency then return false; end if;
 if t.actual_cost_micros is not null then
  if t.actual_cost_micros<>p_actual_cost_micros or t.cost_evidence_id<>p_cost_evidence_id
   or upper(t.provider_status)<>upper(p_provider_status) then
   raise exception 'VIDEO_TRANSFORMATION_TERMINAL_COST_CONFLICT' using errcode='23505';
  end if;
  return true;
 end if;
 update executive_visuals.video_transformation_tasks set actual_cost_micros=p_actual_cost_micros,
  cost_evidence_id=p_cost_evidence_id,provider_status=left(upper(p_provider_status),40),updated_at=clock_timestamp()
  where id=p_task_id;
 return true;
end $$;

create or replace function executive_visuals.reserve_video_transformation_task_v1(
 p_job_id uuid,p_worker_id text,p_lease_token uuid,p_plan_id uuid,p_owner_id uuid,p_project_id uuid,p_request_hash text
) returns table(task_id uuid,state text,provider_task_id text,output_asset_id uuid)
language plpgsql security definer set search_path=pg_catalog,executive_visuals as $$
declare j executive_visuals.jobs%rowtype; p executive_visuals.video_transformation_plans%rowtype;
 t executive_visuals.video_transformation_tasks%rowtype; inserted integer;
begin
 select * into j from executive_visuals.jobs where id=p_job_id and status='processing'
  and lease_owner=p_worker_id and lease_token=p_lease_token and lease_expires_at>clock_timestamp() for update;
 if not found or j.job_type<>'video.transform' or j.owner_id<>p_owner_id or j.project_id<>p_project_id then
  raise exception 'VIDEO_TRANSFORMATION_JOB_LEASE_INVALID' using errcode='42501';
 end if;
 select * into p from executive_visuals.video_transformation_plans
  where id=p_plan_id and owner_id=p_owner_id and project_id=p_project_id for update;
 if not found or p.status not in ('approved','queued','running','failed') or p.request_hash<>p_request_hash
  or (p.status='failed' and not exists(select 1 from executive_visuals.video_transformation_tasks
   where plan_id=p.id and request_hash=p.request_hash and state='failed'))
  or p.approval_id is null or p.approved_budget_micros is null then
  raise exception 'VIDEO_TRANSFORMATION_PLAN_NOT_APPROVED' using errcode='42501';
 end if;
 insert into executive_visuals.video_transformation_tasks(plan_id,job_id,owner_id,project_id,request_hash,adapter_id,
  estimated_cost_micros,approved_budget_micros,currency)
 values(p.id,p_job_id,p_owner_id,p_project_id,p.request_hash,p.adapter_id,p.estimated_cost_micros,p.approved_budget_micros,p.currency)
 on conflict(plan_id,request_hash) do nothing;
 get diagnostics inserted=row_count;
 select * into t from executive_visuals.video_transformation_tasks where plan_id=p.id and request_hash=p.request_hash for update;
 if t.job_id<>p_job_id or t.owner_id<>p_owner_id or t.project_id<>p_project_id or t.adapter_id<>p.adapter_id then
  raise exception 'VIDEO_TRANSFORMATION_TASK_IDENTITY_CONFLICT' using errcode='23505';
 end if;
 update executive_visuals.video_transformation_plans set status='queued',updated_at=clock_timestamp()
  where id=p.id and status='approved';
 return query select t.id,t.state,t.provider_task_id,t.output_asset_id;
end $$;

create or replace function executive_visuals.settle_video_transformation_customer_credits_v1(
 p_job_id uuid,p_task_id uuid,p_worker_id text,p_lease_token uuid,p_owner_id uuid,p_project_id uuid,
 p_actual_amount_micros bigint,p_actual_credits bigint,p_evidence jsonb
) returns table(settlement_id uuid,ledger_entry_id uuid,balance bigint,adjustment bigint,replayed boolean)
language plpgsql security definer set search_path=pg_catalog,executive_visuals as $$
declare j executive_visuals.jobs%rowtype; t executive_visuals.video_transformation_tasks%rowtype;
 fr executive_visuals.video_transformation_financial_reservations%rowtype;
 cr executive_visuals.billing_credit_reservations%rowtype;
 policy_row executive_visuals.video_generation_budget_policies%rowtype;
 prior executive_visuals.video_transformation_settlement_receipts%rowtype;
 delta bigint; current_balance bigint; ledger_id uuid; receipt_id uuid;
begin
 if p_job_id is null or p_task_id is null or p_owner_id is null or p_project_id is null
  or p_worker_id is null or char_length(btrim(p_worker_id)) not between 1 and 128 or p_lease_token is null
  or p_actual_amount_micros is null or p_actual_amount_micros<0
  or p_actual_credits is null or p_actual_credits<0 or p_actual_credits>1000000000
  or jsonb_typeof(coalesce(p_evidence,'{}'::jsonb))<>'object' or octet_length(p_evidence::text)>8000 then
  raise exception 'VIDEO_TRANSFORMATION_FINANCIAL_SETTLEMENT_ARGUMENTS_INVALID';
 end if;
 select * into j from executive_visuals.jobs where id=p_job_id and owner_id=p_owner_id
  and project_id=p_project_id and job_type='video.transform' and status='processing'
  and lease_owner=p_worker_id and lease_token=p_lease_token and lease_expires_at>clock_timestamp() for update;
 if j.id is null then raise exception 'VIDEO_TRANSFORMATION_FINANCIAL_LEASE_INVALID'; end if;
 select * into t from executive_visuals.video_transformation_tasks where id=p_task_id and job_id=p_job_id
  and owner_id=p_owner_id and project_id=p_project_id and state in ('succeeded','failed') for update;
 if t.id is null or coalesce(p_evidence->>'taskStatus','') not in ('succeeded','failed','cancelled')
  or (t.state='succeeded' and p_evidence->>'taskStatus'<>'succeeded')
  or (t.state='failed' and p_evidence->>'taskStatus' not in ('failed','cancelled'))
  or (t.state='failed' and upper(coalesce(t.provider_status,'')) not in ('FAILED','CANCELED','CANCELLED'))
  or (t.state='failed' and upper(t.provider_status)='FAILED' and p_evidence->>'taskStatus'<>'failed')
  or (t.state='failed' and upper(t.provider_status) in ('CANCELED','CANCELLED') and p_evidence->>'taskStatus'<>'cancelled')
  or p_actual_amount_micros<>t.actual_cost_micros
  or coalesce(p_evidence->>'providerTaskId','')<>coalesce(t.provider_task_id,'')
  or coalesce(p_evidence->>'provider','')<>coalesce(t.provider,'')
  or coalesce(p_evidence->>'model','')<>coalesce(t.model,'')
  or coalesce(p_evidence->>'evidenceReference','')<>coalesce(t.cost_evidence_id,'')
  or coalesce(p_evidence->>'evidenceId','')<>coalesce(t.cost_evidence_id,'')
  or coalesce(p_evidence->>'evidenceType','')<>'provider_task_cost' then
  raise exception 'VIDEO_TRANSFORMATION_FINANCIAL_COST_EVIDENCE_MISMATCH';
 end if;
 select * into fr from executive_visuals.video_transformation_financial_reservations where job_id=p_job_id and task_id=p_task_id for update;
 select * into cr from executive_visuals.billing_credit_reservations where job_id=p_job_id and owner_id=p_owner_id for update;
 if fr.id is not null and (
   coalesce(p_evidence->>'customerCreditPolicyVersion','')<>coalesce(fr.quote_evidence->>'policyVersion','')
   or coalesce(p_evidence->>'customerCreditsPerUsd','')<>coalesce(fr.quote_evidence->>'creditsPerUsd','')
   or p_actual_credits<>ceil(p_actual_amount_micros::numeric*(fr.quote_evidence->>'creditsPerUsd')::numeric/1000000)::bigint
 ) then
  raise exception 'VIDEO_TRANSFORMATION_CUSTOMER_CREDIT_SETTLEMENT_POLICY_MISMATCH';
 end if;
 if fr.id is null or cr.id is null or fr.owner_id<>p_owner_id or fr.project_id<>p_project_id
  or fr.provider<>t.provider or fr.model<>t.model or fr.currency<>t.currency
  or p_actual_amount_micros>fr.reserved_amount_micros or p_actual_credits>fr.reserved_credits then
  raise exception 'VIDEO_TRANSFORMATION_FINANCIAL_RESERVATION_MISMATCH';
 end if;
 select * into prior from executive_visuals.video_transformation_settlement_receipts where job_id=p_job_id for update;
 if prior.id is not null then
  if prior.action<>'settled' or prior.actual_amount_micros<>p_actual_amount_micros
   or prior.actual_credits<>p_actual_credits or prior.provider_task_id<>t.provider_task_id
   or (prior.evidence-'taskStatus')<>(p_evidence-'taskStatus')
   or coalesce(prior.evidence->>'taskStatus','succeeded')<>coalesce(p_evidence->>'taskStatus','succeeded') then
   raise exception 'VIDEO_TRANSFORMATION_FINANCIAL_REPLAY_CONFLICT';
  end if;
  select coalesce(sum(amount),0) into current_balance from executive_visuals.billing_credit_ledger where owner_id=p_owner_id;
  return query select prior.id,prior.ledger_entry_id,current_balance,cr.reserved_credits-cr.actual_credits,true;
  return;
 end if;
 if fr.state<>'reserved' or cr.state<>'reserved' then raise exception 'VIDEO_TRANSFORMATION_FINANCIAL_STATE_INVALID'; end if;
 select * into policy_row from executive_visuals.video_generation_budget_policies where id=fr.policy_id for update;
 if policy_row.id is null or policy_row.reserved_amount<fr.reserved_amount then
  raise exception 'VIDEO_TRANSFORMATION_BUDGET_RESERVATION_CORRUPT';
 end if;
 perform 1 from executive_visuals.billing_credit_accounts where owner_id=p_owner_id and status='active' for update;
 if not found then raise exception 'BILLING_ACCOUNT_NOT_ACTIVE'; end if;
 delta:=cr.reserved_credits-p_actual_credits;
 if delta<>0 then
  insert into executive_visuals.billing_credit_ledger(owner_id,amount,event_type,reference_id,idempotency_key,description,evidence)
  values(p_owner_id,delta,case when delta>0 then 'generation_refund' else 'generation_settlement' end,
   p_job_id,'credit-finalize:'||cr.id::text,'Verified video transformation customer-credit settlement',p_evidence)
  returning id into ledger_id;
 end if;
 insert into executive_visuals.video_transformation_cost_ledger(
  job_id,reservation_id,task_id,owner_id,project_id,provider,model,provider_task_id,currency,
  reserved_amount_micros,actual_amount_micros,evidence_reference,idempotency_key,evidence
 ) values(p_job_id,fr.id,p_task_id,p_owner_id,p_project_id,fr.provider,fr.model,t.provider_task_id,fr.currency,
  fr.reserved_amount_micros,p_actual_amount_micros,t.cost_evidence_id,'video-transformation-cost:'||p_job_id::text,p_evidence);
 insert into executive_visuals.video_transformation_settlement_receipts(
  job_id,reservation_id,ledger_entry_id,idempotency_key,action,provider_task_id,actual_amount_micros,actual_credits,evidence
 ) values(p_job_id,fr.id,ledger_id,'video-transformation-settlement:'||p_job_id::text,'settled',
  t.provider_task_id,p_actual_amount_micros,p_actual_credits,p_evidence) returning id into receipt_id;
 update executive_visuals.billing_credit_reservations set actual_credits=p_actual_credits,state='settled',
  evidence=p_evidence,settled_at=clock_timestamp() where id=cr.id;
 update executive_visuals.video_transformation_financial_reservations set actual_amount_micros=p_actual_amount_micros,
  actual_credits=p_actual_credits,state='settled',settlement_evidence=p_evidence,settled_at=clock_timestamp() where id=fr.id;
 update executive_visuals.video_generation_budget_policies set reserved_amount=reserved_amount-fr.reserved_amount,
  spent_amount=spent_amount+(p_actual_amount_micros::numeric/1000000),updated_at=clock_timestamp() where id=fr.policy_id;
 select coalesce(sum(amount),0) into current_balance from executive_visuals.billing_credit_ledger where owner_id=p_owner_id;
 return query select receipt_id,ledger_id,current_balance,delta,false;
end $$;

create or replace function executive_visuals.get_video_transformation_financial_readiness_v1()
returns table(reservation_table_ready boolean,cost_ledger_ready boolean,settlement_receipt_ready boolean,
 reserve_rpc_ready boolean,settle_rpc_ready boolean,release_rpc_ready boolean,terminal_cost_rpc_ready boolean)
language sql security definer set search_path=pg_catalog,executive_visuals as $$
 select to_regclass('executive_visuals.video_transformation_financial_reservations') is not null,
 to_regclass('executive_visuals.video_transformation_cost_ledger') is not null,
 to_regclass('executive_visuals.video_transformation_settlement_receipts') is not null,
 to_regprocedure('executive_visuals.reserve_video_transformation_customer_credits_v1(uuid,uuid,text,uuid,uuid,uuid,uuid,text,text,text,text,bigint,bigint,text,jsonb)') is not null,
 to_regprocedure('executive_visuals.settle_video_transformation_customer_credits_v1(uuid,uuid,text,uuid,uuid,uuid,bigint,bigint,jsonb)') is not null,
 to_regprocedure('executive_visuals.release_unsubmitted_video_transformation_credits_v1(uuid,text,uuid,uuid,uuid,jsonb)') is not null,
 to_regprocedure('executive_visuals.record_video_transformation_terminal_cost_v1(uuid,uuid,text,uuid,bigint,text,text,text)') is not null;
$$;

revoke all on function executive_visuals.record_video_transformation_terminal_cost_v1(uuid,uuid,text,uuid,bigint,text,text,text) from public;
revoke all on function executive_visuals.reserve_video_transformation_task_v1(uuid,text,uuid,uuid,uuid,uuid,text) from public;
revoke all on function executive_visuals.settle_video_transformation_customer_credits_v1(uuid,uuid,text,uuid,uuid,uuid,bigint,bigint,jsonb) from public;
revoke all on function executive_visuals.get_video_transformation_financial_readiness_v1() from public;
grant execute on function executive_visuals.record_video_transformation_terminal_cost_v1(uuid,uuid,text,uuid,bigint,text,text,text) to executive_visuals_worker_login;
grant execute on function executive_visuals.reserve_video_transformation_task_v1(uuid,text,uuid,uuid,uuid,uuid,text) to executive_visuals_worker_login;
grant execute on function executive_visuals.settle_video_transformation_customer_credits_v1(uuid,uuid,text,uuid,uuid,uuid,bigint,bigint,jsonb) to executive_visuals_worker_login;
grant execute on function executive_visuals.get_video_transformation_financial_readiness_v1() to executive_visuals_worker_login;

commit;
