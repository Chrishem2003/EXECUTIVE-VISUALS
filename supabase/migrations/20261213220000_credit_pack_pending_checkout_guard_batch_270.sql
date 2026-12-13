-- Batch 270: prevent a second pending prepaid credit-pack charge per customer.
-- Reuses an existing pending Pesapal order on safe replay; conflicts fail closed.

begin;

create or replace function executive_visuals.reserve_credit_pack_purchase(
  p_owner_id uuid,p_product_code text,p_provider text,p_customer_email text,p_idempotency_key text,p_tx_ref text
) returns jsonb
language plpgsql security definer
set search_path=pg_catalog,executive_visuals
as $$
declare
  product_row executive_visuals.billing_products%rowtype;
  payment_row executive_visuals.payment_transactions%rowtype;
  pending_row executive_visuals.payment_transactions%rowtype;
  payment_id uuid;
  email_value text;
begin
  email_value:=lower(btrim(coalesce(p_customer_email,'')));
  if p_owner_id is null or p_product_code !~ '^[a-z0-9][a-z0-9_-]{2,59}$'
     or lower(coalesce(p_provider,'')) not in ('flutterwave','pesapal')
     or email_value !~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$'
     or p_idempotency_key is null or char_length(p_idempotency_key) not between 8 and 180
     or p_tx_ref is null or char_length(p_tx_ref) not between 8 and 180 then
    raise exception 'Invalid credit-pack purchase reservation input' using errcode='22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(p_owner_id::text,0));
  select * into payment_row from payment_transactions
   where owner_id=p_owner_id and metadata->>'idempotency_key'=p_idempotency_key for update;
  if found then
    if payment_row.provider<>lower(p_provider)
       or payment_row.metadata->>'payment_purpose'<>'credit_pack_purchase'
       or payment_row.metadata->>'product_code'<>p_product_code then
      raise exception 'Credit-pack idempotency key conflicts with another purchase' using errcode='23505';
    end if;
    return jsonb_build_object('paymentId',payment_row.id,'txRef',payment_row.tx_ref,
      'amountMinor',payment_row.amount_minor,'currency',payment_row.currency,
      'creditUnits',(payment_row.metadata->>'credit_units')::bigint,
      'status',payment_row.status,'idempotentReplay',true,
      'productCode',payment_row.metadata->>'product_code','customerEmail',payment_row.customer_email,
      'pendingConflict',false);
  end if;
  -- One unresolved credit-pack payment per owner: a new browser idempotency key
  -- must not create a second provider charge while an earlier top-up is pending.
  select * into pending_row from payment_transactions
   where owner_id=p_owner_id and status='pending'
     and metadata->>'payment_purpose'='credit_pack_purchase'
   order by created_at desc limit 1 for update;
  if found then
    return jsonb_build_object('paymentId',pending_row.id,'txRef',pending_row.tx_ref,
      'amountMinor',pending_row.amount_minor,'currency',pending_row.currency,
      'creditUnits',(pending_row.metadata->>'credit_units')::bigint,
      'status',pending_row.status,'idempotentReplay',true,
      'productCode',pending_row.metadata->>'product_code','customerEmail',pending_row.customer_email,
      'pendingConflict',pending_row.provider<>lower(p_provider)
        or pending_row.metadata->>'product_code'<>p_product_code
        or lower(coalesce(pending_row.customer_email,''))<>email_value);
  end if;
  select * into product_row from billing_products where product_code=p_product_code and active=true for share;
  if not found then raise exception 'Credit pack is not active' using errcode='P0002'; end if;
  if product_row.currency<>'UGX' or product_row.amount_minor<=0 or product_row.amount_minor>1000000000000
     or product_row.credit_units<=0 or product_row.credit_units>1000000000 then
    raise exception 'Credit pack pricing is not eligible for provider checkout' using errcode='23514';
  end if;
  insert into payment_transactions(owner_id,provider,tx_ref,amount_minor,currency,status,payment_method,
    customer_email,description,metadata)
  values(p_owner_id,lower(p_provider),p_tx_ref,product_row.amount_minor,product_row.currency,'pending',
    case when lower(p_provider)='flutterwave' then 'card_or_mobile_money' else 'hosted_checkout' end,
    email_value,'Executive Visuals credit pack: '||product_row.name,
    jsonb_build_object('payment_purpose','credit_pack_purchase','product_code',product_row.product_code,
      'credit_units',product_row.credit_units,'idempotency_key',p_idempotency_key,'provider',lower(p_provider)))
  returning id into payment_id;
  return jsonb_build_object('paymentId',payment_id,'txRef',p_tx_ref,'amountMinor',product_row.amount_minor,
    'amountMajor',product_row.amount_minor,'currency',product_row.currency,'creditUnits',product_row.credit_units,
    'status','pending','idempotentReplay',false,
    'productCode',product_row.product_code,'customerEmail',email_value,'pendingConflict',false);
end;
$$;

revoke all on function executive_visuals.reserve_credit_pack_purchase(uuid,text,text,text,text,text) from public,anon,authenticated;
grant execute on function executive_visuals.reserve_credit_pack_purchase(uuid,text,text,text,text,text) to service_role;
comment on function executive_visuals.reserve_credit_pack_purchase(uuid,text,text,text,text,text) is
  'Reserves a server-priced UGX credit pack idempotently and blocks a second pending customer charge until the prior payment is resolved.';

commit;
