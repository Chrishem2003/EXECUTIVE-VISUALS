-- Batch 191: durable owner-scoped ElevenLabs audio quotes, reservations and settlement.
-- Source-controlled only. Apply only to isolated Neon staging after explicit approval.
begin;

create table if not exists executive_visuals.provider_audio_quotes(
 id uuid primary key default gen_random_uuid(),
 owner_id uuid not null,
 project_scope_id uuid not null,
 provider text not null check(provider='elevenlabs'),
 model text not null check(model='dubbing_v2'),
 operation text not null check(operation in ('dubbing.create','dubbing.language.create')),
 request_hash text not null check(request_hash ~ '^[a-f0-9]{64}$'),
 source_audio_seconds numeric(12,3) not null check(source_audio_seconds between 0.5 and 10800),
 rate_card_version text not null check(char_length(rate_card_version) between 1 and 160),
 currency text not null check(currency ~ '^[A-Z]{3}$'),
 provider_estimated_amount numeric(14,6) not null check(provider_estimated_amount>0),
 provider_maximum_amount numeric(14,6) not null check(provider_maximum_amount>=provider_estimated_amount),
 customer_estimated_amount numeric(14,6) not null check(customer_estimated_amount>0),
 customer_maximum_amount numeric(14,6) not null check(customer_maximum_amount>=customer_estimated_amount),
 customer_estimated_credits bigint not null check(customer_estimated_credits>0),
 customer_maximum_credits bigint not null check(customer_maximum_credits>=customer_estimated_credits),
 commercial_policy_snapshot jsonb not null check(jsonb_typeof(commercial_policy_snapshot)='object'),
 quote_snapshot jsonb not null check(jsonb_typeof(quote_snapshot)='object'),
 state text not null default 'quoted' check(state in ('quoted','approved','reserved','settled','released','expired')),
 approval_id uuid unique references executive_visuals.video_generation_budget_approvals(id) on delete restrict,
 approved_by uuid,
 approved_at timestamptz,
 expires_at timestamptz not null,
 created_at timestamptz not null default clock_timestamp(),
 updated_at timestamptz not null default clock_timestamp(),
 unique(owner_id,provider,request_hash),
 check((approval_id is null)=(approved_at is null)),
 check((approval_id is null)=(approved_by is null)),
 check(expires_at>created_at)
);
create index if not exists ev_provider_audio_quotes_owner
 on executive_visuals.provider_audio_quotes(owner_id,project_scope_id,created_at desc);
create index if not exists ev_provider_audio_quotes_expiry
 on executive_visuals.provider_audio_quotes(expires_at) where state in ('quoted','approved');

create table if not exists executive_visuals.provider_audio_financial_reservations(
 id uuid primary key default gen_random_uuid(),
 quote_id uuid not null unique references executive_visuals.provider_audio_quotes(id) on delete restrict,
 approval_id uuid not null unique references executive_visuals.video_generation_budget_approvals(id) on delete restrict,
 policy_id uuid not null references executive_visuals.video_generation_budget_policies(id) on delete restrict,
 owner_id uuid not null,
 project_scope_id uuid not null,
 provider text not null check(provider='elevenlabs'),
 model text not null check(model='dubbing_v2'),
 operation text not null check(operation in ('dubbing.create','dubbing.language.create')),
 request_hash text not null check(request_hash ~ '^[a-f0-9]{64}$'),
 rate_card_version text not null,
 commercial_policy_snapshot jsonb not null check(jsonb_typeof(commercial_policy_snapshot)='object'),
 currency text not null check(currency ~ '^[A-Z]{3}
 reserved_amount numeric(14,6) not null check(reserved_amount>0),
 actual_amount numeric(14,6) check(actual_amount is null or actual_amount>=0),
 reserved_credits bigint not null check(reserved_credits>0),
 actual_credits bigint check(actual_credits is null or actual_credits>=0),
 idempotency_key text not null unique check(char_length(idempotency_key) between 1 and 200),
 state text not null default 'reserved' check(state in ('reserved','settled','released','reconciliation_required')),
 evidence jsonb not null default '{}'::jsonb check(jsonb_typeof(evidence)='object'),
 created_at timestamptz not null default clock_timestamp(),
 updated_at timestamptz not null default clock_timestamp(),
 settled_at timestamptz,
 unique(owner_id,provider,request_hash)
);
create index if not exists ev_provider_audio_financial_owner
 on executive_visuals.provider_audio_financial_reservations(owner_id,project_scope_id,created_at desc);
create index if not exists ev_provider_audio_financial_policy
 on executive_visuals.provider_audio_financial_reservations(policy_id,created_at desc);
create index if not exists ev_provider_audio_financial_rolling
 on executive_visuals.provider_audio_financial_reservations(owner_id,provider,model,created_at desc)
 where state<>'released';

create table if not exists executive_visuals.provider_audio_cost_ledger(
 id uuid primary key default gen_random_uuid(),
 reservation_id uuid not null unique references executive_visuals.provider_audio_financial_reservations(id) on delete restrict,
 owner_id uuid not null,
 project_scope_id uuid not null,
 provider text not null,
 model text not null,
 operation text not null,
 rate_card_version text not null,
 provider_task_id text not null check(char_length(provider_task_id) between 1 and 300),
 currency text not null check(currency ~ '^[A-Z]{3}$'),
 reserved_amount numeric(14,6) not null check(reserved_amount>0),
 actual_amount numeric(14,6) not null check(actual_amount>=0),
 actual_customer_credits bigint not null check(actual_customer_credits>=0),
 evidence_type text not null check(evidence_type in ('provider_task_receipt','provider_invoice','provider_usage_reconciliation')),
 evidence_id text not null check(char_length(evidence_id) between 1 and 300),
 evidence_reference text not null check(char_length(evidence_reference) between 1 and 1000),
 idempotency_key text not null unique,
 created_at timestamptz not null default clock_timestamp()
);
create index if not exists ev_provider_audio_cost_owner
 on executive_visuals.provider_audio_cost_ledger(owner_id,created_at desc);

-- Owner-scoped direct access is restricted to quote and reservation reads/writes.
alter table executive_visuals.provider_audio_quotes enable row level security;
alter table executive_visuals.provider_audio_quotes force row level security;
alter table executive_visuals.provider_audio_financial_reservations enable row level security;
alter table executive_visuals.provider_audio_financial_reservations force row level security;
alter table executive_visuals.provider_audio_cost_ledger enable row level security;
alter table executive_visuals.provider_audio_cost_ledger force row level security;

do $rls$
begin
 if not exists(select 1 from pg_policies where schemaname='executive_visuals' and tablename='provider_audio_quotes' and policyname='provider_audio_quotes_owner_scope') then
  create policy provider_audio_quotes_owner_scope on executive_visuals.provider_audio_quotes
   using(owner_id=nullif(current_setting('app.owner_id',true),'')::uuid)
   with check(owner_id=nullif(current_setting('app.owner_id',true),'')::uuid);
 end if;
 if not exists(select 1 from pg_policies where schemaname='executive_visuals' and tablename='provider_audio_financial_reservations' and policyname='provider_audio_financial_owner_scope') then
  create policy provider_audio_financial_owner_scope on executive_visuals.provider_audio_financial_reservations
   using(owner_id=nullif(current_setting('app.owner_id',true),'')::uuid)
   with check(owner_id=nullif(current_setting('app.owner_id',true),'')::uuid);
 end if;
 if not exists(select 1 from pg_policies where schemaname='executive_visuals' and tablename='provider_audio_cost_ledger' and policyname='provider_audio_cost_owner_scope') then
  create policy provider_audio_cost_owner_scope on executive_visuals.provider_audio_cost_ledger
   using(owner_id=nullif(current_setting('app.owner_id',true),'')::uuid);
 end if;
end $rls$;

create or replace function executive_visuals.reject_provider_audio_cost_mutation_v1()
returns trigger language plpgsql set search_path=pg_catalog as $$
begin raise exception 'PROVIDER_AUDIO_COST_LEDGER_IS_APPEND_ONLY'; end $$;
drop trigger if exists ev_provider_audio_cost_immutable on executive_visuals.provider_audio_cost_ledger;
create trigger ev_provider_audio_cost_immutable before update or delete on executive_visuals.provider_audio_cost_ledger
for each row execute function executive_visuals.reject_provider_audio_cost_mutation_v1();

create or replace function executive_visuals.reserve_provider_audio_financials_v1(
 p_owner_id uuid,p_project_scope_id uuid,p_quote_id uuid,p_approval_id uuid,
 p_reserved_amount numeric,p_reserved_credits bigint,p_idempotency_key text
) returns table(reservation_id uuid,available_credits bigint,replayed boolean)
language plpgsql security definer set search_path=pg_catalog,executive_visuals as $$
declare q executive_visuals.provider_audio_quotes; a executive_visuals.video_generation_budget_approvals;
 policy_row executive_visuals.video_generation_budget_policies; prior executive_visuals.provider_audio_financial_reservations;
 account executive_visuals.billing_credit_accounts; balance_now bigint; new_id uuid;
begin
 if p_owner_id is null or p_project_scope_id is null or p_quote_id is null or p_approval_id is null
  or p_reserved_amount is null or p_reserved_amount<=0 or p_reserved_amount>1000000
  or p_reserved_credits is null or p_reserved_credits<=0 or p_reserved_credits>1000000000
  or p_idempotency_key is null or char_length(p_idempotency_key) not between 1 and 200 then
  raise exception 'PROVIDER_AUDIO_RESERVATION_ARGUMENTS_INVALID';
 end if;
 select * into prior from executive_visuals.provider_audio_financial_reservations
  where owner_id=p_owner_id and idempotency_key=p_idempotency_key for update;
 if prior.id is not null then
  if prior.project_scope_id<>p_project_scope_id or prior.quote_id<>p_quote_id or prior.approval_id<>p_approval_id
   or prior.reserved_amount<>p_reserved_amount or prior.reserved_credits<>p_reserved_credits then
   raise exception 'PROVIDER_AUDIO_RESERVATION_IDEMPOTENCY_CONFLICT';
  end if;
  select coalesce(sum(amount),0) into balance_now from executive_visuals.billing_credit_ledger where owner_id=p_owner_id;
  return query select prior.id,balance_now,true; return;
 end if;
 select * into q from executive_visuals.provider_audio_quotes
  where id=p_quote_id and owner_id=p_owner_id and project_scope_id=p_project_scope_id for update;
 if q.id is null or q.state<>'approved' or q.expires_at<=clock_timestamp()
  or q.approval_id<>p_approval_id or q.provider_maximum_amount<>p_reserved_amount
  or q.customer_maximum_credits<>p_reserved_credits then
  raise exception 'PROVIDER_AUDIO_QUOTE_NOT_APPROVED_OR_SCOPE_MISMATCH';
 end if;
 select * into a from executive_visuals.video_generation_budget_approvals
  where id=p_approval_id and owner_id=p_owner_id for update;
 if a.id is null or a.consumed_at is not null or a.expires_at<=clock_timestamp()
  or a.project_id is distinct from p_project_scope_id or a.provider<>q.provider or a.model<>q.model
  or a.request_hash<>q.request_hash or a.currency<>q.currency or p_reserved_amount>a.approved_max_amount then
  raise exception 'PROVIDER_AUDIO_APPROVAL_INVALID_OR_EXPIRED';
 end if;
 select * into policy_row from executive_visuals.video_generation_budget_policies
  where owner_id=p_owner_id and (project_id=p_project_scope_id or project_id is null)
   and provider=q.provider and model=q.model order by (project_id is null) asc limit 1 for update;
 if policy_row.id is null or not policy_row.enabled or policy_row.currency<>q.currency then
  raise exception 'PROVIDER_AUDIO_BUDGET_POLICY_DISABLED_OR_MISSING';
 end if;
 if p_reserved_amount>policy_row.max_per_job_amount
  or policy_row.reserved_amount+policy_row.spent_amount+p_reserved_amount>policy_row.spend_limit_amount then
  raise exception 'PROVIDER_AUDIO_BUDGET_LIMIT_EXCEEDED';
 end if;
 if policy_row.rolling_24h_request_limit>0 and
  (select count(*) from executive_visuals.provider_audio_financial_reservations r
   where r.owner_id=p_owner_id and r.provider=q.provider and r.model=q.model
    and r.created_at>clock_timestamp()-interval '24 hours' and r.state<>'released')>=policy_row.rolling_24h_request_limit then
  raise exception 'PROVIDER_AUDIO_ROLLING_REQUEST_LIMIT';
 end if;
 insert into executive_visuals.billing_credit_accounts(owner_id) values(p_owner_id) on conflict(owner_id) do nothing;
 select * into account from executive_visuals.billing_credit_accounts where owner_id=p_owner_id for update;
 if account.status<>'active' then raise exception 'BILLING_ACCOUNT_NOT_ACTIVE'; end if;
 select coalesce(sum(amount),0) into balance_now from executive_visuals.billing_credit_ledger where owner_id=p_owner_id;
 if balance_now<p_reserved_credits then raise exception 'BILLING_INSUFFICIENT_CREDITS'; end if;
 insert into executive_visuals.provider_audio_financial_reservations(
  quote_id,approval_id,policy_id,owner_id,project_scope_id,provider,model,operation,request_hash,
  rate_card_version,commercial_policy_snapshot,currency,reserved_amount,reserved_credits,idempotency_key)
 values(q.id,a.id,policy_row.id,p_owner_id,p_project_scope_id,q.provider,q.model,q.operation,q.request_hash,
  q.rate_card_version,q.commercial_policy_snapshot,q.currency,p_reserved_amount,p_reserved_credits,p_idempotency_key)
 returning id into new_id;
 insert into executive_visuals.billing_credit_ledger(owner_id,amount,event_type,reference_id,idempotency_key,description,evidence)
 values(p_owner_id,-p_reserved_credits,'generation_reserve',new_id,'provider-audio-reserve:'||new_id::text,
  'ElevenLabs audio customer-credit reservation',jsonb_build_object('provider',q.provider,'model',q.model,'operation',q.operation,'requestHash',q.request_hash));
 update executive_visuals.video_generation_budget_policies
  set reserved_amount=reserved_amount+p_reserved_amount,updated_at=clock_timestamp() where id=policy_row.id;
 update executive_visuals.video_generation_budget_approvals set consumed_at=clock_timestamp() where id=a.id;
 update executive_visuals.provider_audio_quotes set state='reserved',updated_at=clock_timestamp() where id=q.id;
 return query select new_id,balance_now-p_reserved_credits,false;
end $$;

create or replace function executive_visuals.release_provider_audio_financials_v1(
 p_reservation_id uuid,p_owner_id uuid,p_project_scope_id uuid,p_reason_code text,p_evidence jsonb
) returns table(balance bigint,replayed boolean)
language plpgsql security definer set search_path=pg_catalog,executive_visuals as $$
declare r executive_visuals.provider_audio_financial_reservations; current_balance bigint;
begin
 if p_reservation_id is null or p_owner_id is null or p_project_scope_id is null
  or p_reason_code is null or char_length(p_reason_code) not between 1 and 120
  or jsonb_typeof(coalesce(p_evidence,'{}'::jsonb))<>'object' then
  raise exception 'PROVIDER_AUDIO_RELEASE_ARGUMENTS_INVALID';
 end if;
 select * into r from executive_visuals.provider_audio_financial_reservations
  where id=p_reservation_id and owner_id=p_owner_id and project_scope_id=p_project_scope_id for update;
 if r.id is null then raise exception 'PROVIDER_AUDIO_RESERVATION_NOT_FOUND'; end if;
 if r.state='released' then
  select coalesce(sum(amount),0) into current_balance from executive_visuals.billing_credit_ledger where owner_id=p_owner_id;
  return query select current_balance,true; return;
 end if;
 if r.state<>'reserved' then raise exception 'PROVIDER_AUDIO_RESERVATION_NOT_RELEASABLE'; end if;
 if coalesce(p_evidence->>'provider','')<>r.provider
  or coalesce(p_evidence->>'evidenceType','') not in ('provider_task_receipt','verified_no_submission')
  or coalesce(p_evidence->>'evidenceId','')=''
  or coalesce(p_evidence->>'evidenceReference','')='' then
  raise exception 'PROVIDER_AUDIO_RELEASE_REQUIRES_NO_CHARGE_EVIDENCE';
 end if;
 insert into executive_visuals.billing_credit_ledger(owner_id,amount,event_type,reference_id,idempotency_key,description,evidence)
 values(p_owner_id,r.reserved_credits,'generation_refund',r.id,'provider-audio-release:'||r.id::text,
  'ElevenLabs audio reservation released after verified no-charge outcome',p_evidence);
 update executive_visuals.provider_audio_financial_reservations set state='released',actual_amount=0,
  actual_credits=0,evidence=p_evidence||jsonb_build_object('reasonCode',p_reason_code),updated_at=clock_timestamp(),settled_at=clock_timestamp()
  where id=r.id;
 update executive_visuals.video_generation_budget_policies set reserved_amount=reserved_amount-r.reserved_amount,
  updated_at=clock_timestamp() where id=r.policy_id and reserved_amount>=r.reserved_amount;
 if not found then raise exception 'PROVIDER_AUDIO_BUDGET_RESERVATION_ACCOUNTING_CONFLICT'; end if;
 update executive_visuals.provider_audio_quotes set state='released',updated_at=clock_timestamp() where id=r.quote_id;
 select coalesce(sum(amount),0) into current_balance from executive_visuals.billing_credit_ledger where owner_id=p_owner_id;
 return query select current_balance,false;
end $$;

create or replace function executive_visuals.settle_provider_audio_financials_v1(
 p_reservation_id uuid,p_owner_id uuid,p_project_scope_id uuid,p_actual_amount numeric,
 p_actual_credits bigint,p_evidence jsonb
) returns table(balance bigint,replayed boolean,settled boolean)
language plpgsql security definer set search_path=pg_catalog,executive_visuals as $$
declare r executive_visuals.provider_audio_financial_reservations; current_balance bigint; delta bigint;
 provider_task text; evidence_ref text; evidence_type text;
begin
 if p_reservation_id is null or p_owner_id is null or p_project_scope_id is null
  or p_actual_amount is null or p_actual_amount<0 or p_actual_amount>1000000
  or p_actual_credits is null or p_actual_credits<0 or p_actual_credits>1000000000
  or jsonb_typeof(coalesce(p_evidence,'{}'::jsonb))<>'object' then
  raise exception 'PROVIDER_AUDIO_SETTLEMENT_ARGUMENTS_INVALID';
 end if;
 select * into r from executive_visuals.provider_audio_financial_reservations
  where id=p_reservation_id and owner_id=p_owner_id and project_scope_id=p_project_scope_id for update;
 if r.id is null then raise exception 'PROVIDER_AUDIO_RESERVATION_NOT_FOUND'; end if;
 if r.state='settled' then
  select coalesce(sum(amount),0) into current_balance from executive_visuals.billing_credit_ledger where owner_id=p_owner_id;
  return query select current_balance,true,true; return;
 end if;
 if r.state<>'reserved' then
  select coalesce(sum(amount),0) into current_balance from executive_visuals.billing_credit_ledger where owner_id=p_owner_id;
  return query select current_balance,false,false; return;
 end if;
 provider_task:=coalesce(p_evidence->>'providerTaskId','');
 evidence_ref:=coalesce(p_evidence->>'evidenceReference','');
 evidence_type:=coalesce(p_evidence->>'evidenceType','');
 if coalesce(p_evidence->>'provider','')<>r.provider or coalesce(p_evidence->>'model','')<>r.model
  or provider_task='' or evidence_ref='' or evidence_type not in ('provider_task_receipt','provider_invoice','provider_usage_reconciliation') then
  raise exception 'PROVIDER_AUDIO_COST_EVIDENCE_INVALID';
 end if;
 if p_actual_amount>r.reserved_amount or p_actual_credits>r.reserved_credits then
  update executive_visuals.provider_audio_financial_reservations set state='reconciliation_required',
   actual_amount=p_actual_amount,actual_credits=p_actual_credits,evidence=p_evidence,updated_at=clock_timestamp()
   where id=r.id;
  select coalesce(sum(amount),0) into current_balance from executive_visuals.billing_credit_ledger where owner_id=p_owner_id;
  return query select current_balance,false,false; return;
 end if;
 insert into executive_visuals.provider_audio_cost_ledger(
  reservation_id,owner_id,project_scope_id,provider,model,operation,rate_card_version,provider_task_id,
  currency,reserved_amount,actual_amount,actual_customer_credits,evidence_type,evidence_id,evidence_reference,idempotency_key)
 values(r.id,p_owner_id,p_project_scope_id,r.provider,r.model,r.operation,r.rate_card_version,provider_task,
  r.currency,r.reserved_amount,p_actual_amount,p_actual_credits,evidence_type,
  coalesce(p_evidence->>'evidenceId',provider_task),evidence_ref,'provider-audio-cost:'||r.id::text);
 delta:=r.reserved_credits-p_actual_credits;
 if delta>0 then
  insert into executive_visuals.billing_credit_ledger(owner_id,amount,event_type,reference_id,idempotency_key,description,evidence)
  values(p_owner_id,delta,'generation_refund',r.id,'provider-audio-settlement-refund:'||r.id::text,
   'Unused ElevenLabs audio credits returned after provider settlement',p_evidence);
 end if;
 if p_actual_credits>0 then
  insert into executive_visuals.billing_credit_ledger(owner_id,amount,event_type,reference_id,idempotency_key,description,evidence)
  values(p_owner_id,-p_actual_credits,'generation_settlement',r.id,'provider-audio-settlement:'||r.id::text,
   'ElevenLabs audio credits settled against provider task evidence',p_evidence);
 end if;
 update executive_visuals.provider_audio_financial_reservations set state='settled',actual_amount=p_actual_amount,
  actual_credits=p_actual_credits,evidence=p_evidence,updated_at=clock_timestamp(),settled_at=clock_timestamp()
  where id=r.id;
 update executive_visuals.video_generation_budget_policies set reserved_amount=reserved_amount-r.reserved_amount,
  spent_amount=spent_amount+p_actual_amount,updated_at=clock_timestamp()
  where id=r.policy_id and reserved_amount>=r.reserved_amount;
 if not found then raise exception 'PROVIDER_AUDIO_BUDGET_SETTLEMENT_ACCOUNTING_CONFLICT'; end if;
 update executive_visuals.provider_audio_quotes set state='settled',updated_at=clock_timestamp() where id=r.quote_id;
 select coalesce(sum(amount),0) into current_balance from executive_visuals.billing_credit_ledger where owner_id=p_owner_id;
 return query select current_balance,false,true;
end $$;

create or replace function executive_visuals.get_provider_audio_financial_reservation_v1(
 p_reservation_id uuid,p_owner_id uuid,p_project_scope_id uuid
) returns setof executive_visuals.provider_audio_financial_reservations
language sql security definer set search_path=pg_catalog,executive_visuals as $$
 select * from executive_visuals.provider_audio_financial_reservations
  where id=p_reservation_id and owner_id=p_owner_id and project_scope_id=p_project_scope_id;
$$;

create or replace function executive_visuals.get_provider_audio_financial_readiness_v1()
returns table(quotes_ready boolean,reservations_ready boolean,cost_ledger_ready boolean,functions_ready boolean)
language sql security definer set search_path=pg_catalog,executive_visuals as $$
 select to_regclass('executive_visuals.provider_audio_quotes') is not null,
  to_regclass('executive_visuals.provider_audio_financial_reservations') is not null,
  to_regclass('executive_visuals.provider_audio_cost_ledger') is not null,
  to_regprocedure('executive_visuals.reserve_provider_audio_financials_v1(uuid,uuid,uuid,uuid,numeric,bigint,text)') is not null
   and to_regprocedure('executive_visuals.settle_provider_audio_financials_v1(uuid,uuid,uuid,numeric,bigint,jsonb)') is not null
   and to_regprocedure('executive_visuals.release_provider_audio_financials_v1(uuid,uuid,uuid,text,jsonb)') is not null;
$$;

revoke all on executive_visuals.provider_audio_quotes from public,executive_visuals_api_login,executive_visuals_worker_login;
revoke all on executive_visuals.provider_audio_financial_reservations from public,executive_visuals_api_login,executive_visuals_worker_login;
revoke all on executive_visuals.provider_audio_cost_ledger from public,executive_visuals_api_login,executive_visuals_worker_login;
grant select,insert,update on executive_visuals.provider_audio_quotes to executive_visuals_api_login;
grant select on executive_visuals.provider_audio_quotes to executive_visuals_worker_login;
grant select on executive_visuals.provider_audio_financial_reservations,executive_visuals.provider_audio_cost_ledger to executive_visuals_api_login,executive_visuals_worker_login;
grant execute on function executive_visuals.reserve_provider_audio_financials_v1(uuid,uuid,uuid,uuid,numeric,bigint,text) to executive_visuals_api_login,executive_visuals_worker_login;
grant execute on function executive_visuals.release_provider_audio_financials_v1(uuid,uuid,uuid,text,jsonb) to executive_visuals_api_login,executive_visuals_worker_login;
grant execute on function executive_visuals.settle_provider_audio_financials_v1(uuid,uuid,uuid,numeric,bigint,jsonb) to executive_visuals_api_login,executive_visuals_worker_login;
grant execute on function executive_visuals.get_provider_audio_financial_reservation_v1(uuid,uuid,uuid) to executive_visuals_api_login,executive_visuals_worker_login;
grant execute on function executive_visuals.get_provider_audio_financial_readiness_v1() to executive_visuals_api_login,executive_visuals_worker_login;

commit;
),
 reserved_amount numeric(14,6) not null check(reserved_amount>0),
 actual_amount numeric(14,6) check(actual_amount is null or actual_amount>=0),
 reserved_credits bigint not null check(reserved_credits>0),
 actual_credits bigint check(actual_credits is null or actual_credits>=0),
 idempotency_key text not null unique check(char_length(idempotency_key) between 1 and 200),
 state text not null default 'reserved' check(state in ('reserved','settled','released','reconciliation_required')),
 evidence jsonb not null default '{}'::jsonb check(jsonb_typeof(evidence)='object'),
 created_at timestamptz not null default clock_timestamp(),
 updated_at timestamptz not null default clock_timestamp(),
 settled_at timestamptz,
 unique(owner_id,provider,request_hash)
);
create index if not exists ev_provider_audio_financial_owner
 on executive_visuals.provider_audio_financial_reservations(owner_id,project_scope_id,created_at desc);
create index if not exists ev_provider_audio_financial_policy
 on executive_visuals.provider_audio_financial_reservations(policy_id,created_at desc);
create index if not exists ev_provider_audio_financial_rolling
 on executive_visuals.provider_audio_financial_reservations(owner_id,provider,model,created_at desc)
 where state<>'released';

create table if not exists executive_visuals.provider_audio_cost_ledger(
 id uuid primary key default gen_random_uuid(),
 reservation_id uuid not null unique references executive_visuals.provider_audio_financial_reservations(id) on delete restrict,
 owner_id uuid not null,
 project_scope_id uuid not null,
 provider text not null,
 model text not null,
 operation text not null,
 rate_card_version text not null,
 provider_task_id text not null check(char_length(provider_task_id) between 1 and 300),
 currency text not null check(currency ~ '^[A-Z]{3}$'),
 reserved_amount numeric(14,6) not null check(reserved_amount>0),
 actual_amount numeric(14,6) not null check(actual_amount>=0),
 actual_customer_credits bigint not null check(actual_customer_credits>=0),
 evidence_type text not null check(evidence_type in ('provider_task_receipt','provider_invoice','provider_usage_reconciliation')),
 evidence_id text not null check(char_length(evidence_id) between 1 and 300),
 evidence_reference text not null check(char_length(evidence_reference) between 1 and 1000),
 idempotency_key text not null unique,
 created_at timestamptz not null default clock_timestamp()
);
create index if not exists ev_provider_audio_cost_owner
 on executive_visuals.provider_audio_cost_ledger(owner_id,created_at desc);

-- Owner-scoped direct access is restricted to quote and reservation reads/writes.
alter table executive_visuals.provider_audio_quotes enable row level security;
alter table executive_visuals.provider_audio_quotes force row level security;
alter table executive_visuals.provider_audio_financial_reservations enable row level security;
alter table executive_visuals.provider_audio_financial_reservations force row level security;
alter table executive_visuals.provider_audio_cost_ledger enable row level security;
alter table executive_visuals.provider_audio_cost_ledger force row level security;

do $rls$
begin
 if not exists(select 1 from pg_policies where schemaname='executive_visuals' and tablename='provider_audio_quotes' and policyname='provider_audio_quotes_owner_scope') then
  create policy provider_audio_quotes_owner_scope on executive_visuals.provider_audio_quotes
   using(owner_id=nullif(current_setting('app.owner_id',true),'')::uuid)
   with check(owner_id=nullif(current_setting('app.owner_id',true),'')::uuid);
 end if;
 if not exists(select 1 from pg_policies where schemaname='executive_visuals' and tablename='provider_audio_financial_reservations' and policyname='provider_audio_financial_owner_scope') then
  create policy provider_audio_financial_owner_scope on executive_visuals.provider_audio_financial_reservations
   using(owner_id=nullif(current_setting('app.owner_id',true),'')::uuid)
   with check(owner_id=nullif(current_setting('app.owner_id',true),'')::uuid);
 end if;
 if not exists(select 1 from pg_policies where schemaname='executive_visuals' and tablename='provider_audio_cost_ledger' and policyname='provider_audio_cost_owner_scope') then
  create policy provider_audio_cost_owner_scope on executive_visuals.provider_audio_cost_ledger
   using(owner_id=nullif(current_setting('app.owner_id',true),'')::uuid);
 end if;
end $rls$;

create or replace function executive_visuals.reject_provider_audio_cost_mutation_v1()
returns trigger language plpgsql set search_path=pg_catalog as $$
begin raise exception 'PROVIDER_AUDIO_COST_LEDGER_IS_APPEND_ONLY'; end $$;
drop trigger if exists ev_provider_audio_cost_immutable on executive_visuals.provider_audio_cost_ledger;
create trigger ev_provider_audio_cost_immutable before update or delete on executive_visuals.provider_audio_cost_ledger
for each row execute function executive_visuals.reject_provider_audio_cost_mutation_v1();

create or replace function executive_visuals.reserve_provider_audio_financials_v1(
 p_owner_id uuid,p_project_scope_id uuid,p_quote_id uuid,p_approval_id uuid,
 p_reserved_amount numeric,p_reserved_credits bigint,p_idempotency_key text
) returns table(reservation_id uuid,available_credits bigint,replayed boolean)
language plpgsql security definer set search_path=pg_catalog,executive_visuals as $$
declare q executive_visuals.provider_audio_quotes; a executive_visuals.video_generation_budget_approvals;
 policy_row executive_visuals.video_generation_budget_policies; prior executive_visuals.provider_audio_financial_reservations;
 account executive_visuals.billing_credit_accounts; balance_now bigint; new_id uuid;
begin
 if p_owner_id is null or p_project_scope_id is null or p_quote_id is null or p_approval_id is null
  or p_reserved_amount is null or p_reserved_amount<=0 or p_reserved_amount>1000000
  or p_reserved_credits is null or p_reserved_credits<=0 or p_reserved_credits>1000000000
  or p_idempotency_key is null or char_length(p_idempotency_key) not between 1 and 200 then
  raise exception 'PROVIDER_AUDIO_RESERVATION_ARGUMENTS_INVALID';
 end if;
 select * into prior from executive_visuals.provider_audio_financial_reservations
  where owner_id=p_owner_id and idempotency_key=p_idempotency_key for update;
 if prior.id is not null then
  if prior.project_scope_id<>p_project_scope_id or prior.quote_id<>p_quote_id or prior.approval_id<>p_approval_id
   or prior.reserved_amount<>p_reserved_amount or prior.reserved_credits<>p_reserved_credits then
   raise exception 'PROVIDER_AUDIO_RESERVATION_IDEMPOTENCY_CONFLICT';
  end if;
  select coalesce(sum(amount),0) into balance_now from executive_visuals.billing_credit_ledger where owner_id=p_owner_id;
  return query select prior.id,balance_now,true; return;
 end if;
 select * into q from executive_visuals.provider_audio_quotes
  where id=p_quote_id and owner_id=p_owner_id and project_scope_id=p_project_scope_id for update;
 if q.id is null or q.state<>'approved' or q.expires_at<=clock_timestamp()
  or q.approval_id<>p_approval_id or q.provider_maximum_amount<>p_reserved_amount
  or q.customer_maximum_credits<>p_reserved_credits then
  raise exception 'PROVIDER_AUDIO_QUOTE_NOT_APPROVED_OR_SCOPE_MISMATCH';
 end if;
 select * into a from executive_visuals.video_generation_budget_approvals
  where id=p_approval_id and owner_id=p_owner_id for update;
 if a.id is null or a.consumed_at is not null or a.expires_at<=clock_timestamp()
  or a.project_id is distinct from p_project_scope_id or a.provider<>q.provider or a.model<>q.model
  or a.request_hash<>q.request_hash or a.currency<>q.currency or p_reserved_amount>a.approved_max_amount then
  raise exception 'PROVIDER_AUDIO_APPROVAL_INVALID_OR_EXPIRED';
 end if;
 select * into policy_row from executive_visuals.video_generation_budget_policies
  where owner_id=p_owner_id and project_id is not distinct from p_project_scope_id
   and provider=q.provider and model=q.model for update;
 if policy_row.id is null or not policy_row.enabled or policy_row.currency<>q.currency then
  raise exception 'PROVIDER_AUDIO_BUDGET_POLICY_DISABLED_OR_MISSING';
 end if;
 if p_reserved_amount>policy_row.max_per_job_amount
  or policy_row.reserved_amount+policy_row.spent_amount+p_reserved_amount>policy_row.spend_limit_amount then
  raise exception 'PROVIDER_AUDIO_BUDGET_LIMIT_EXCEEDED';
 end if;
 if policy_row.rolling_24h_request_limit>0 and
  (select count(*) from executive_visuals.provider_audio_financial_reservations r
   where r.owner_id=p_owner_id and r.provider=q.provider and r.model=q.model
    and r.created_at>clock_timestamp()-interval '24 hours' and r.state<>'released')>=policy_row.rolling_24h_request_limit then
  raise exception 'PROVIDER_AUDIO_ROLLING_REQUEST_LIMIT';
 end if;
 insert into executive_visuals.billing_credit_accounts(owner_id) values(p_owner_id) on conflict(owner_id) do nothing;
 select * into account from executive_visuals.billing_credit_accounts where owner_id=p_owner_id for update;
 if account.status<>'active' then raise exception 'BILLING_ACCOUNT_NOT_ACTIVE'; end if;
 select coalesce(sum(amount),0) into balance_now from executive_visuals.billing_credit_ledger where owner_id=p_owner_id;
 if balance_now<p_reserved_credits then raise exception 'BILLING_INSUFFICIENT_CREDITS'; end if;
 insert into executive_visuals.provider_audio_financial_reservations(
  quote_id,approval_id,policy_id,owner_id,project_scope_id,provider,model,operation,request_hash,
  rate_card_version,currency,reserved_amount,reserved_credits,idempotency_key)
 values(q.id,a.id,policy_row.id,p_owner_id,p_project_scope_id,q.provider,q.model,q.operation,q.request_hash,
  q.rate_card_version,q.currency,p_reserved_amount,p_reserved_credits,p_idempotency_key)
 returning id into new_id;
 insert into executive_visuals.billing_credit_ledger(owner_id,amount,event_type,reference_id,idempotency_key,description,evidence)
 values(p_owner_id,-p_reserved_credits,'generation_reserve',new_id,'provider-audio-reserve:'||new_id::text,
  'ElevenLabs audio customer-credit reservation',jsonb_build_object('provider',q.provider,'model',q.model,'operation',q.operation,'requestHash',q.request_hash));
 update executive_visuals.video_generation_budget_policies
  set reserved_amount=reserved_amount+p_reserved_amount,updated_at=clock_timestamp() where id=policy_row.id;
 update executive_visuals.video_generation_budget_approvals set consumed_at=clock_timestamp() where id=a.id;
 update executive_visuals.provider_audio_quotes set state='reserved',updated_at=clock_timestamp() where id=q.id;
 return query select new_id,balance_now-p_reserved_credits,false;
end $$;

create or replace function executive_visuals.release_provider_audio_financials_v1(
 p_reservation_id uuid,p_owner_id uuid,p_project_scope_id uuid,p_reason_code text,p_evidence jsonb
) returns table(balance bigint,replayed boolean)
language plpgsql security definer set search_path=pg_catalog,executive_visuals as $$
declare r executive_visuals.provider_audio_financial_reservations; current_balance bigint;
begin
 if p_reservation_id is null or p_owner_id is null or p_project_scope_id is null
  or p_reason_code is null or char_length(p_reason_code) not between 1 and 120
  or jsonb_typeof(coalesce(p_evidence,'{}'::jsonb))<>'object' then
  raise exception 'PROVIDER_AUDIO_RELEASE_ARGUMENTS_INVALID';
 end if;
 select * into r from executive_visuals.provider_audio_financial_reservations
  where id=p_reservation_id and owner_id=p_owner_id and project_scope_id=p_project_scope_id for update;
 if r.id is null then raise exception 'PROVIDER_AUDIO_RESERVATION_NOT_FOUND'; end if;
 if r.state='released' then
  select coalesce(sum(amount),0) into current_balance from executive_visuals.billing_credit_ledger where owner_id=p_owner_id;
  return query select current_balance,true; return;
 end if;
 if r.state<>'reserved' then raise exception 'PROVIDER_AUDIO_RESERVATION_NOT_RELEASABLE'; end if;
 if coalesce(p_evidence->>'provider','')<>r.provider
  or coalesce(p_evidence->>'evidenceType','') not in ('provider_task_receipt','verified_no_submission')
  or coalesce(p_evidence->>'evidenceId','')=''
  or coalesce(p_evidence->>'evidenceReference','')='' then
  raise exception 'PROVIDER_AUDIO_RELEASE_REQUIRES_NO_CHARGE_EVIDENCE';
 end if;
 insert into executive_visuals.billing_credit_ledger(owner_id,amount,event_type,reference_id,idempotency_key,description,evidence)
 values(p_owner_id,r.reserved_credits,'generation_refund',r.id,'provider-audio-release:'||r.id::text,
  'ElevenLabs audio reservation released after verified no-charge outcome',p_evidence);
 update executive_visuals.provider_audio_financial_reservations set state='released',actual_amount=0,
  actual_credits=0,evidence=p_evidence||jsonb_build_object('reasonCode',p_reason_code),updated_at=clock_timestamp(),settled_at=clock_timestamp()
  where id=r.id;
 update executive_visuals.video_generation_budget_policies set reserved_amount=reserved_amount-r.reserved_amount,
  updated_at=clock_timestamp() where id=r.policy_id and reserved_amount>=r.reserved_amount;
 if not found then raise exception 'PROVIDER_AUDIO_BUDGET_RESERVATION_ACCOUNTING_CONFLICT'; end if;
 update executive_visuals.provider_audio_quotes set state='expired',updated_at=clock_timestamp() where id=r.quote_id;
 select coalesce(sum(amount),0) into current_balance from executive_visuals.billing_credit_ledger where owner_id=p_owner_id;
 return query select current_balance,false;
end $$;

create or replace function executive_visuals.settle_provider_audio_financials_v1(
 p_reservation_id uuid,p_owner_id uuid,p_project_scope_id uuid,p_actual_amount numeric,
 p_actual_credits bigint,p_evidence jsonb
) returns table(balance bigint,replayed boolean,settled boolean)
language plpgsql security definer set search_path=pg_catalog,executive_visuals as $$
declare r executive_visuals.provider_audio_financial_reservations; current_balance bigint; delta bigint;
 provider_task text; evidence_ref text; evidence_type text;
begin
 if p_reservation_id is null or p_owner_id is null or p_project_scope_id is null
  or p_actual_amount is null or p_actual_amount<0 or p_actual_amount>1000000
  or p_actual_credits is null or p_actual_credits<0 or p_actual_credits>1000000000
  or jsonb_typeof(coalesce(p_evidence,'{}'::jsonb))<>'object' then
  raise exception 'PROVIDER_AUDIO_SETTLEMENT_ARGUMENTS_INVALID';
 end if;
 select * into r from executive_visuals.provider_audio_financial_reservations
  where id=p_reservation_id and owner_id=p_owner_id and project_scope_id=p_project_scope_id for update;
 if r.id is null then raise exception 'PROVIDER_AUDIO_RESERVATION_NOT_FOUND'; end if;
 if r.state='settled' then
  select coalesce(sum(amount),0) into current_balance from executive_visuals.billing_credit_ledger where owner_id=p_owner_id;
  return query select current_balance,true,true; return;
 end if;
 if r.state<>'reserved' then
  select coalesce(sum(amount),0) into current_balance from executive_visuals.billing_credit_ledger where owner_id=p_owner_id;
  return query select current_balance,false,false; return;
 end if;
 provider_task:=coalesce(p_evidence->>'providerTaskId','');
 evidence_ref:=coalesce(p_evidence->>'evidenceReference','');
 evidence_type:=coalesce(p_evidence->>'evidenceType','');
 if coalesce(p_evidence->>'provider','')<>r.provider or coalesce(p_evidence->>'model','')<>r.model
  or provider_task='' or evidence_ref='' or evidence_type not in ('provider_task_receipt','provider_invoice','provider_usage_reconciliation') then
  raise exception 'PROVIDER_AUDIO_COST_EVIDENCE_INVALID';
 end if;
 if p_actual_amount>r.reserved_amount or p_actual_credits>r.reserved_credits then
  update executive_visuals.provider_audio_financial_reservations set state='reconciliation_required',
   actual_amount=p_actual_amount,actual_credits=p_actual_credits,evidence=p_evidence,updated_at=clock_timestamp()
   where id=r.id;
  select coalesce(sum(amount),0) into current_balance from executive_visuals.billing_credit_ledger where owner_id=p_owner_id;
  return query select current_balance,false,false; return;
 end if;
 insert into executive_visuals.provider_audio_cost_ledger(
  reservation_id,owner_id,project_scope_id,provider,model,operation,rate_card_version,provider_task_id,
  currency,reserved_amount,actual_amount,actual_customer_credits,evidence_type,evidence_id,evidence_reference,idempotency_key)
 values(r.id,p_owner_id,p_project_scope_id,r.provider,r.model,r.operation,r.rate_card_version,provider_task,
  r.currency,r.reserved_amount,p_actual_amount,p_actual_credits,evidence_type,
  coalesce(p_evidence->>'evidenceId',provider_task),evidence_ref,'provider-audio-cost:'||r.id::text);
 delta:=r.reserved_credits-p_actual_credits;
 if delta>0 then
  insert into executive_visuals.billing_credit_ledger(owner_id,amount,event_type,reference_id,idempotency_key,description,evidence)
  values(p_owner_id,delta,'generation_refund',r.id,'provider-audio-settlement-refund:'||r.id::text,
   'Unused ElevenLabs audio credits returned after provider settlement',p_evidence);
 end if;
 if p_actual_credits>0 then
  insert into executive_visuals.billing_credit_ledger(owner_id,amount,event_type,reference_id,idempotency_key,description,evidence)
  values(p_owner_id,-p_actual_credits,'generation_settlement',r.id,'provider-audio-settlement:'||r.id::text,
   'ElevenLabs audio credits settled against provider task evidence',p_evidence);
 end if;
 update executive_visuals.provider_audio_financial_reservations set state='settled',actual_amount=p_actual_amount,
  actual_credits=p_actual_credits,evidence=p_evidence,updated_at=clock_timestamp(),settled_at=clock_timestamp()
  where id=r.id;
 update executive_visuals.video_generation_budget_policies set reserved_amount=reserved_amount-r.reserved_amount,
  spent_amount=spent_amount+p_actual_amount,updated_at=clock_timestamp()
  where id=r.policy_id and reserved_amount>=r.reserved_amount;
 if not found then raise exception 'PROVIDER_AUDIO_BUDGET_SETTLEMENT_ACCOUNTING_CONFLICT'; end if;
 update executive_visuals.provider_audio_quotes set state='reserved',updated_at=clock_timestamp() where id=r.quote_id;
 select coalesce(sum(amount),0) into current_balance from executive_visuals.billing_credit_ledger where owner_id=p_owner_id;
 return query select current_balance,false,true;
end $$;

create or replace function executive_visuals.get_provider_audio_financial_reservation_v1(
 p_reservation_id uuid,p_owner_id uuid,p_project_scope_id uuid
) returns setof executive_visuals.provider_audio_financial_reservations
language sql security definer set search_path=pg_catalog,executive_visuals as $$
 select * from executive_visuals.provider_audio_financial_reservations
  where id=p_reservation_id and owner_id=p_owner_id and project_scope_id=p_project_scope_id;
$$;

create or replace function executive_visuals.get_provider_audio_financial_readiness_v1()
returns table(quotes_ready boolean,reservations_ready boolean,cost_ledger_ready boolean,functions_ready boolean)
language sql security definer set search_path=pg_catalog,executive_visuals as $$
 select to_regclass('executive_visuals.provider_audio_quotes') is not null,
  to_regclass('executive_visuals.provider_audio_financial_reservations') is not null,
  to_regclass('executive_visuals.provider_audio_cost_ledger') is not null,
  to_regprocedure('executive_visuals.reserve_provider_audio_financials_v1(uuid,uuid,uuid,uuid,numeric,bigint,text)') is not null
   and to_regprocedure('executive_visuals.settle_provider_audio_financials_v1(uuid,uuid,uuid,numeric,bigint,jsonb)') is not null
   and to_regprocedure('executive_visuals.release_provider_audio_financials_v1(uuid,uuid,uuid,text,jsonb)') is not null;
$$;

revoke all on executive_visuals.provider_audio_quotes from public,executive_visuals_api_login,executive_visuals_worker_login;
revoke all on executive_visuals.provider_audio_financial_reservations from public,executive_visuals_api_login,executive_visuals_worker_login;
revoke all on executive_visuals.provider_audio_cost_ledger from public,executive_visuals_api_login,executive_visuals_worker_login;
grant select,insert,update on executive_visuals.provider_audio_quotes to executive_visuals_api_login;
grant select on executive_visuals.provider_audio_quotes to executive_visuals_worker_login;
grant select on executive_visuals.provider_audio_financial_reservations,executive_visuals.provider_audio_cost_ledger to executive_visuals_api_login,executive_visuals_worker_login;
grant execute on function executive_visuals.reserve_provider_audio_financials_v1(uuid,uuid,uuid,uuid,numeric,bigint,text) to executive_visuals_api_login,executive_visuals_worker_login;
grant execute on function executive_visuals.release_provider_audio_financials_v1(uuid,uuid,uuid,text,jsonb) to executive_visuals_api_login,executive_visuals_worker_login;
grant execute on function executive_visuals.settle_provider_audio_financials_v1(uuid,uuid,uuid,numeric,bigint,jsonb) to executive_visuals_api_login,executive_visuals_worker_login;
grant execute on function executive_visuals.get_provider_audio_financial_reservation_v1(uuid,uuid,uuid) to executive_visuals_api_login,executive_visuals_worker_login;
grant execute on function executive_visuals.get_provider_audio_financial_readiness_v1() to executive_visuals_api_login,executive_visuals_worker_login;

commit;
