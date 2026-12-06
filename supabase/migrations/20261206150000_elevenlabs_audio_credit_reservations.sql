-- Dedicated ElevenLabs audio reservations are independent of video_generation_jobs.
-- This is additive and is applied only to disposable CI databases until separately approved.

create table if not exists executive_visuals.billing_audio_credit_reservations (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references executive_visuals.billing_credit_accounts(owner_id) on delete restrict,
  project_scope_id text not null check (char_length(project_scope_id) between 1 and 200),
  provider text not null default 'elevenlabs' check (provider = 'elevenlabs'),
  operation text not null check (operation in ('speech.generate','sound_effect.generate','dubbing.create')),
  request_hash text not null check (request_hash ~ '^[0-9a-f]{64}$'),
  quote_id uuid not null unique,
  idempotency_key text not null unique check (char_length(idempotency_key) between 1 and 180),
  reserved_credits bigint not null check (reserved_credits between 1 and 100000000),
  actual_credits bigint check (actual_credits is null or actual_credits between 0 and 1000000000),
  provider_cost_ceiling_usd numeric(12,6) not null check (provider_cost_ceiling_usd > 0 and provider_cost_ceiling_usd <= 1000000),
  actual_cost_usd numeric(12,6) check (actual_cost_usd is null or (actual_cost_usd >= 0 and actual_cost_usd <= 1000000)),
  state text not null default 'reserved' check (state in ('reserved','settled','released')),
  evidence jsonb not null default '{}'::jsonb check (jsonb_typeof(evidence) = 'object'),
  created_at timestamptz not null default clock_timestamp(),
  settled_at timestamptz
);

create index if not exists billing_audio_credit_reservations_owner_created
  on executive_visuals.billing_audio_credit_reservations(owner_id, created_at desc);
create index if not exists billing_audio_credit_reservations_project
  on executive_visuals.billing_audio_credit_reservations(project_scope_id, created_at desc);

alter table executive_visuals.billing_audio_credit_reservations enable row level security;
revoke all on executive_visuals.billing_audio_credit_reservations from public, anon, authenticated;
grant select, insert, update on executive_visuals.billing_audio_credit_reservations to service_role;

create or replace function executive_visuals.reserve_audio_generation_credits(
  p_owner_id uuid,
  p_project_scope_id text,
  p_provider text,
  p_operation text,
  p_request_hash text,
  p_quote_id uuid,
  p_reserved_credits bigint,
  p_provider_cost_ceiling_usd numeric,
  p_idempotency_key text,
  p_evidence jsonb default '{}'::jsonb
)
returns table(reservation_id uuid, balance bigint, replayed boolean)
language plpgsql
security definer
set search_path = pg_catalog, executive_visuals
as $reserve_audio_generation_credits$
declare
  existing executive_visuals.billing_audio_credit_reservations;
  account_status text;
  current_balance bigint;
  new_id uuid;
begin
  if p_owner_id is null or p_project_scope_id is null or char_length(p_project_scope_id) not between 1 and 200
     or p_provider is distinct from 'elevenlabs'
     or p_operation not in ('speech.generate','sound_effect.generate','dubbing.create')
     or p_request_hash is null or p_request_hash !~ '^[0-9a-f]{64}$'
     or p_quote_id is null or p_reserved_credits is null or p_reserved_credits not between 1 and 100000000
     or p_provider_cost_ceiling_usd is null or p_provider_cost_ceiling_usd <= 0 or p_provider_cost_ceiling_usd > 1000000
     or p_idempotency_key is null or char_length(p_idempotency_key) not between 1 and 180
     or p_evidence is null or jsonb_typeof(p_evidence) <> 'object' then
    raise exception 'BILLING_AUDIO_CREDIT_RESERVATION_ARGUMENTS_INVALID';
  end if;

  insert into executive_visuals.billing_credit_accounts(owner_id)
  values(p_owner_id) on conflict(owner_id) do nothing;
  select a.status into account_status
  from executive_visuals.billing_credit_accounts a
  where a.owner_id=p_owner_id for update;
  if account_status is distinct from 'active' then raise exception 'BILLING_ACCOUNT_NOT_ACTIVE'; end if;

  select * into existing from executive_visuals.billing_audio_credit_reservations r
  where r.idempotency_key=p_idempotency_key;
  if existing.id is not null then
    if existing.owner_id<>p_owner_id or existing.project_scope_id<>p_project_scope_id
       or existing.provider<>p_provider or existing.operation<>p_operation
       or existing.request_hash<>p_request_hash or existing.quote_id<>p_quote_id
       or existing.reserved_credits<>p_reserved_credits
       or existing.provider_cost_ceiling_usd<>p_provider_cost_ceiling_usd or existing.evidence<>p_evidence then
      raise exception 'BILLING_AUDIO_CREDIT_IDEMPOTENCY_CONFLICT';
    end if;
    select coalesce(sum(l.amount),0) into current_balance
    from executive_visuals.billing_credit_ledger l where l.owner_id=p_owner_id;
    return query select existing.id,current_balance,true;
    return;
  end if;

  select coalesce(sum(l.amount),0) into current_balance
  from executive_visuals.billing_credit_ledger l where l.owner_id=p_owner_id;
  if current_balance < p_reserved_credits then raise exception 'BILLING_INSUFFICIENT_CREDITS'; end if;

  insert into executive_visuals.billing_audio_credit_reservations(
    owner_id,project_scope_id,provider,operation,request_hash,quote_id,idempotency_key,
    reserved_credits,provider_cost_ceiling_usd,evidence
  ) values(
    p_owner_id,p_project_scope_id,p_provider,p_operation,p_request_hash,p_quote_id,p_idempotency_key,
    p_reserved_credits,p_provider_cost_ceiling_usd,p_evidence
  ) returning id into new_id;

  insert into executive_visuals.billing_credit_ledger(
    owner_id,amount,event_type,reference_id,idempotency_key,description,evidence
  ) values(
    p_owner_id,-p_reserved_credits,'generation_reserve',null,'audio-reserve:'||p_idempotency_key,
    'ElevenLabs audio generation credit reservation',
    jsonb_build_object('audioReservationId',new_id,'provider',p_provider,'operation',p_operation,
      'requestHash',p_request_hash,'quoteId',p_quote_id,'providerCostCeilingUsd',p_provider_cost_ceiling_usd)
  );
  update executive_visuals.billing_credit_accounts set updated_at=clock_timestamp() where owner_id=p_owner_id;
  current_balance:=current_balance-p_reserved_credits;
  return query select new_id,current_balance,false;
end;
$reserve_audio_generation_credits$;

create or replace function executive_visuals.settle_audio_generation_credit_reservation(
  p_reservation_id uuid,
  p_actual_credits bigint,
  p_actual_cost_usd numeric,
  p_evidence jsonb
)
returns table(balance bigint, adjustment bigint, replayed boolean, state text)
language plpgsql
security definer
set search_path = pg_catalog, executive_visuals
as $settle_audio_generation_credit_reservation$
declare
  reservation executive_visuals.billing_audio_credit_reservations;
  current_balance bigint;
  delta bigint;
  next_state text;
begin
  if p_reservation_id is null or p_actual_credits is null or p_actual_credits not between 0 and 1000000000
     or p_actual_cost_usd is null or p_actual_cost_usd < 0 or p_actual_cost_usd > 1000000
     or p_evidence is null or jsonb_typeof(p_evidence) <> 'object'
     or p_evidence->>'provider' is distinct from 'elevenlabs'
     or coalesce(p_evidence->>'evidenceType','') not in
       ('provider_task_receipt','provider_invoice','provider_usage_reconciliation','verified_no_charge_cancellation')
     or coalesce(p_evidence->>'evidenceId','') = ''
     or coalesce(p_evidence->>'evidenceReference','') = '' then
    raise exception 'BILLING_AUDIO_CREDIT_SETTLEMENT_EVIDENCE_INVALID';
  end if;

  select * into reservation from executive_visuals.billing_audio_credit_reservations r
  where r.id=p_reservation_id;
  if reservation.id is null then raise exception 'BILLING_AUDIO_CREDIT_RESERVATION_NOT_FOUND'; end if;

  perform 1 from executive_visuals.billing_credit_accounts a
  where a.owner_id=reservation.owner_id and a.status='active' for update;
  if not found then raise exception 'BILLING_ACCOUNT_NOT_ACTIVE'; end if;
  select * into reservation from executive_visuals.billing_audio_credit_reservations r
  where r.id=p_reservation_id for update;

  if p_actual_cost_usd>reservation.provider_cost_ceiling_usd then raise exception 'BILLING_AUDIO_PROVIDER_COST_EXCEEDS_RESERVED_CEILING'; end if;
  next_state:=case when p_actual_credits=0 and p_actual_cost_usd=0 and p_evidence->>'evidenceType'='verified_no_charge_cancellation' then 'released' else 'settled' end;
  if reservation.state in ('settled','released') then
    if reservation.actual_credits<>p_actual_credits or reservation.actual_cost_usd<>p_actual_cost_usd
       or reservation.evidence<>p_evidence or reservation.state<>next_state then
      raise exception 'BILLING_AUDIO_CREDIT_SETTLEMENT_CONFLICT';
    end if;
    select coalesce(sum(l.amount),0) into current_balance
    from executive_visuals.billing_credit_ledger l where l.owner_id=reservation.owner_id;
    return query select current_balance,reservation.reserved_credits-p_actual_credits,true,reservation.state;
    return;
  end if;
  if reservation.state<>'reserved' then raise exception 'BILLING_AUDIO_CREDIT_RESERVATION_NOT_SETTLEABLE'; end if;

  delta:=reservation.reserved_credits-p_actual_credits;
  if delta<0 then
    select coalesce(sum(l.amount),0) into current_balance
    from executive_visuals.billing_credit_ledger l where l.owner_id=reservation.owner_id;
    if current_balance < -delta then raise exception 'BILLING_INSUFFICIENT_CREDITS_FOR_AUDIO_SETTLEMENT'; end if;
  end if;
  if delta<>0 then
    insert into executive_visuals.billing_credit_ledger(
      owner_id,amount,event_type,reference_id,idempotency_key,description,evidence
    ) values(
      reservation.owner_id,delta,
      case when delta>0 then 'generation_refund' else 'generation_settlement' end,
      null,'audio-settle:'||p_reservation_id,
      'ElevenLabs audio generation credit settlement',
      jsonb_build_object('audioReservationId',p_reservation_id,'providerCostUsd',p_actual_cost_usd)||p_evidence
    );
  end if;
  update executive_visuals.billing_audio_credit_reservations
  set actual_credits=p_actual_credits,actual_cost_usd=p_actual_cost_usd,state=next_state,evidence=p_evidence,settled_at=clock_timestamp()
  where id=p_reservation_id;
  update executive_visuals.billing_credit_accounts set updated_at=clock_timestamp() where owner_id=reservation.owner_id;
  select coalesce(sum(l.amount),0) into current_balance
  from executive_visuals.billing_credit_ledger l where l.owner_id=reservation.owner_id;
  return query select current_balance,delta,false,next_state;
end;
$settle_audio_generation_credit_reservation$;

revoke all on function executive_visuals.reserve_audio_generation_credits(uuid,text,text,text,text,uuid,bigint,numeric,text,jsonb)
  from public, anon, authenticated;
revoke all on function executive_visuals.settle_audio_generation_credit_reservation(uuid,bigint,numeric,jsonb)
  from public, anon, authenticated;
grant execute on function executive_visuals.reserve_audio_generation_credits(uuid,text,text,text,text,uuid,bigint,numeric,text,jsonb)
  to service_role;
grant execute on function executive_visuals.settle_audio_generation_credit_reservation(uuid,bigint,numeric,jsonb)
  to service_role;
