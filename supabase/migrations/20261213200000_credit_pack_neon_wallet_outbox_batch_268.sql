-- Batch 268: durable cross-database mirror for verified prepaid credit-pack grants.
-- Supabase remains the payment/receipt source of truth. Neon receives an
-- idempotent execution-wallet mirror through this transactional outbox.
begin;

create table if not exists executive_visuals.generation_credit_grant_outbox(
 id uuid primary key default gen_random_uuid(),
 owner_id uuid not null,
 payment_transaction_id uuid not null references executive_visuals.payment_transactions(id) on delete restrict,
 credit_units bigint not null check(credit_units between 1 and 1000000000),
 idempotency_key text not null unique check(char_length(idempotency_key) between 8 and 200),
 status text not null default 'pending' check(status in ('pending','processing','delivered','dead_letter')),
 attempts integer not null default 0 check(attempts between 0 and 1000),
 available_at timestamptz not null default clock_timestamp(),
 lease_owner text,
 lease_token uuid,
 lease_expires_at timestamptz,
 neon_ledger_id uuid,
 neon_balance bigint check(neon_balance is null or neon_balance>=0),
 last_error_code text check(last_error_code is null or last_error_code ~ '^[A-Z0-9_]{1,100}$'),
 created_at timestamptz not null default clock_timestamp(),
 updated_at timestamptz not null default clock_timestamp(),
 delivered_at timestamptz,
 unique(payment_transaction_id),
 check(
  (status='processing' and lease_owner is not null and lease_token is not null and lease_expires_at is not null)
  or (status<>'processing' and lease_owner is null and lease_token is null and lease_expires_at is null)
 ),
 check(
  (status='delivered' and delivered_at is not null and neon_ledger_id is not null and neon_balance is not null)
  or (status<>'delivered' and delivered_at is null and neon_ledger_id is null and neon_balance is null)
 )
);
create index if not exists ev_generation_credit_grant_outbox_pending
 on executive_visuals.generation_credit_grant_outbox(status,available_at,created_at)
 where status in ('pending','processing');

create or replace function executive_visuals.enqueue_verified_credit_pack_neon_grant_v1()
returns trigger language plpgsql security definer
set search_path=pg_catalog,executive_visuals
as $enqueue_verified_credit_pack_neon_grant_v1$
declare payment_row executive_visuals.payment_transactions%rowtype;
begin
 if new.entry_type<>'purchase_grant' or new.payment_transaction_id is null then return new; end if;
 select * into payment_row from executive_visuals.payment_transactions
  where id=new.payment_transaction_id and owner_id=new.owner_id;
 if not found or payment_row.status<>'successful'
    or payment_row.metadata->>'payment_purpose'<>'credit_pack_purchase' then return new; end if;
 if new.credit_delta<=0 then raise exception 'CREDIT_PACK_NEON_GRANT_MUST_BE_POSITIVE'; end if;
 insert into executive_visuals.generation_credit_grant_outbox(
  owner_id,payment_transaction_id,credit_units,idempotency_key
 ) values(
  new.owner_id,payment_row.id,new.credit_delta,'credit-pack-neon-wallet:'||payment_row.id::text
 ) on conflict(payment_transaction_id) do nothing;
 return new;
end;
$enqueue_verified_credit_pack_neon_grant_v1$;

drop trigger if exists ev_verified_credit_pack_neon_grant_outbox on executive_visuals.credit_ledger;
create trigger ev_verified_credit_pack_neon_grant_outbox
 after insert on executive_visuals.credit_ledger
 for each row execute function executive_visuals.enqueue_verified_credit_pack_neon_grant_v1();

-- Backfill any already-verified credit-pack grants before the relay starts.
-- The payment ID is the dedupe key, so reapplying this migration cannot duplicate grants.
insert into executive_visuals.generation_credit_grant_outbox(
 owner_id,payment_transaction_id,credit_units,idempotency_key
)
select l.owner_id,p.id,l.credit_delta,'credit-pack-neon-wallet:'||p.id::text
from executive_visuals.credit_ledger l
join executive_visuals.payment_transactions p
 on p.id=l.payment_transaction_id and p.owner_id=l.owner_id
where l.entry_type='purchase_grant' and l.credit_delta>0
 and p.status='successful' and p.metadata->>'payment_purpose'='credit_pack_purchase'
on conflict(payment_transaction_id) do nothing;

create or replace function executive_visuals.claim_generation_credit_grants_v1(
 p_worker_id text,p_limit integer default 20,p_lease_seconds integer default 90
) returns table(id uuid,owner_id uuid,payment_transaction_id uuid,credit_units bigint,idempotency_key text,lease_token uuid)
language plpgsql security definer set search_path=pg_catalog,executive_visuals
as $claim_generation_credit_grants_v1$
begin
 if p_worker_id is null or char_length(btrim(p_worker_id)) not between 1 and 128
  or p_limit is null or p_limit not between 1 and 100
  or p_lease_seconds is null or p_lease_seconds not between 30 and 900 then
  raise exception 'CREDIT_GRANT_OUTBOX_CLAIM_ARGUMENTS_INVALID';
 end if;
 return query
 with picked as(
  select o.id from executive_visuals.generation_credit_grant_outbox o
  where (o.status='pending' and o.available_at<=clock_timestamp())
     or (o.status='processing' and o.lease_expires_at<=clock_timestamp())
  order by o.created_at,o.id limit p_limit for update skip locked
 ), claimed as(
  update executive_visuals.generation_credit_grant_outbox o
  set status='processing',attempts=o.attempts+1,lease_owner=p_worker_id,
      lease_token=gen_random_uuid(),lease_expires_at=clock_timestamp()+make_interval(secs=>p_lease_seconds),
      updated_at=clock_timestamp()
  from picked where o.id=picked.id
  returning o.id,o.owner_id,o.payment_transaction_id,o.credit_units,o.idempotency_key,o.lease_token
 )
 select c.id,c.owner_id,c.payment_transaction_id,c.credit_units,c.idempotency_key,c.lease_token from claimed c;
end;
$claim_generation_credit_grants_v1$;

create or replace function executive_visuals.complete_generation_credit_grant_v1(
 p_outbox_id uuid,p_worker_id text,p_lease_token uuid,p_neon_ledger_id uuid,p_neon_balance bigint
) returns jsonb language plpgsql security definer set search_path=pg_catalog,executive_visuals
as $complete_generation_credit_grant_v1$
declare changed integer;
begin
 if p_outbox_id is null or p_worker_id is null or char_length(btrim(p_worker_id)) not between 1 and 128
  or p_lease_token is null or p_neon_ledger_id is null or p_neon_balance is null or p_neon_balance<0 then
  raise exception 'CREDIT_GRANT_OUTBOX_COMPLETION_ARGUMENTS_INVALID';
 end if;
 update executive_visuals.generation_credit_grant_outbox
 set status='delivered',neon_ledger_id=p_neon_ledger_id,neon_balance=p_neon_balance,
     delivered_at=clock_timestamp(),updated_at=clock_timestamp(),
     lease_owner=null,lease_token=null,lease_expires_at=null,last_error_code=null
 where id=p_outbox_id and status='processing' and lease_owner=p_worker_id
   and lease_token=p_lease_token and lease_expires_at>clock_timestamp();
 get diagnostics changed=row_count;
 return jsonb_build_object('completed',changed=1);
end;
$complete_generation_credit_grant_v1$;

create or replace function executive_visuals.retry_generation_credit_grant_v1(
 p_outbox_id uuid,p_worker_id text,p_lease_token uuid,p_error_code text
) returns jsonb language plpgsql security definer set search_path=pg_catalog,executive_visuals
as $retry_generation_credit_grant_v1$
declare row_value executive_visuals.generation_credit_grant_outbox%rowtype; next_status text;
begin
 if p_outbox_id is null or p_worker_id is null or char_length(btrim(p_worker_id)) not between 1 and 128
  or p_lease_token is null or p_error_code is null or p_error_code !~ '^[A-Z0-9_]{1,100}$' then
  raise exception 'CREDIT_GRANT_OUTBOX_RETRY_ARGUMENTS_INVALID';
 end if;
 select * into row_value from executive_visuals.generation_credit_grant_outbox
 where id=p_outbox_id and status='processing' and lease_owner=p_worker_id
   and lease_token=p_lease_token and lease_expires_at>clock_timestamp() for update;
 if not found then return jsonb_build_object('retried',false,'status','lease_lost'); end if;
 next_status:=case when row_value.attempts>=10 then 'dead_letter' else 'pending' end;
 update executive_visuals.generation_credit_grant_outbox
 set status=next_status,last_error_code=p_error_code,
     available_at=clock_timestamp()+make_interval(secs=>least(3600,15*power(2,least(row_value.attempts-1,8))::integer)),
     lease_owner=null,lease_token=null,lease_expires_at=null,updated_at=clock_timestamp()
 where id=p_outbox_id;
 return jsonb_build_object('retried',next_status='pending','status',next_status);
end;
$retry_generation_credit_grant_v1$;

revoke all on executive_visuals.generation_credit_grant_outbox from public,anon,authenticated;
revoke all on function executive_visuals.enqueue_verified_credit_pack_neon_grant_v1() from public,anon,authenticated;
revoke all on function executive_visuals.claim_generation_credit_grants_v1(text,integer,integer) from public,anon,authenticated;
revoke all on function executive_visuals.complete_generation_credit_grant_v1(uuid,text,uuid,uuid,bigint) from public,anon,authenticated;
revoke all on function executive_visuals.retry_generation_credit_grant_v1(uuid,text,uuid,text) from public,anon,authenticated;
grant select,insert,update on executive_visuals.generation_credit_grant_outbox to service_role;
grant execute on function executive_visuals.claim_generation_credit_grants_v1(text,integer,integer) to service_role;
grant execute on function executive_visuals.complete_generation_credit_grant_v1(uuid,text,uuid,uuid,bigint) to service_role;
grant execute on function executive_visuals.retry_generation_credit_grant_v1(uuid,text,uuid,text) to service_role;

comment on table executive_visuals.generation_credit_grant_outbox is
 'Transactional outbox mirroring verified Supabase credit-pack grants into the isolated Neon execution wallet; grants are idempotent and retried.';
commit;
