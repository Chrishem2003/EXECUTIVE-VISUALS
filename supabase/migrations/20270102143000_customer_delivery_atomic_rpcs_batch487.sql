-- Batch 487: transactional customer delivery grant lifecycle.
-- Source-only until the isolated staging review is approved.

alter table executive_visuals.customer_delivery_handoff_grants
  add column if not exists idempotency_key uuid;
create unique index if not exists customer_delivery_grants_idempotency_idx
  on executive_visuals.customer_delivery_handoff_grants(owner_id, project_id, idempotency_key)
  where idempotency_key is not null;

create or replace function executive_visuals.create_customer_delivery_grant(
  p_owner_id uuid,
  p_project_id uuid,
  p_campaign_id text,
  p_delivery_package_id text,
  p_manifest_digest text,
  p_token_hash text,
  p_recipient_email text,
  p_asset_bindings jsonb,
  p_expires_at timestamptz,
  p_idempotency_key uuid
) returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, executive_visuals
as $$
declare
  v_grant executive_visuals.customer_delivery_handoff_grants%rowtype;
begin
  if p_owner_id is null or p_project_id is null or p_idempotency_key is null
     or p_manifest_digest !~ '^[a-f0-9]{64}$'
     or p_token_hash !~ '^[a-f0-9]{64}$'
     or jsonb_typeof(p_asset_bindings) <> 'array'
     or jsonb_array_length(p_asset_bindings) < 1
     or jsonb_array_length(p_asset_bindings) > 20
     or p_expires_at <= clock_timestamp() then
    raise exception 'DELIVERY_GRANT_INPUT_INVALID';
  end if;

  select * into v_grant
  from executive_visuals.customer_delivery_handoff_grants
  where owner_id = p_owner_id and project_id = p_project_id
    and idempotency_key = p_idempotency_key
  for update;

  if found then
    return jsonb_build_object('status','existing','grant',to_jsonb(v_grant) - 'token_hash');
  end if;

  insert into executive_visuals.customer_delivery_handoff_grants(
    owner_id, project_id, campaign_id, delivery_package_id,
    manifest_digest, token_hash, recipient_email, asset_bindings,
    expires_at, idempotency_key
  ) values (
    p_owner_id, p_project_id, p_campaign_id, p_delivery_package_id,
    lower(p_manifest_digest), lower(p_token_hash), p_recipient_email,
    p_asset_bindings, p_expires_at, p_idempotency_key
  )
  on conflict (owner_id, project_id, idempotency_key)
    where idempotency_key is not null
  do nothing
  returning * into v_grant;

  if not found then
    select * into v_grant
    from executive_visuals.customer_delivery_handoff_grants
    where owner_id = p_owner_id and project_id = p_project_id
      and idempotency_key = p_idempotency_key
    for update;
    return jsonb_build_object('status','existing','grant',to_jsonb(v_grant) - 'token_hash');
  end if;

  insert into executive_visuals.customer_delivery_handoff_events(
    grant_id, owner_id, project_id, event_type, actor_id, event_metadata
  ) values (
    v_grant.id, v_grant.owner_id, v_grant.project_id, 'created',
    v_grant.owner_id,
    jsonb_build_object('assetCount',jsonb_array_length(v_grant.asset_bindings),
      'recipientBound',v_grant.recipient_email is not null)
  );

  return jsonb_build_object('status','created','grant',to_jsonb(v_grant) - 'token_hash');
end;
$$;

create or replace function executive_visuals.resolve_customer_delivery_grant(
  p_token_hash text,
  p_actor_id uuid default null
) returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, executive_visuals
as $$
declare
  v_grant executive_visuals.customer_delivery_handoff_grants%rowtype;
  v_status text;
begin
  if p_token_hash !~ '^[a-f0-9]{64}$' then
    return jsonb_build_object('status','not_found');
  end if;

  select * into v_grant
  from executive_visuals.customer_delivery_handoff_grants
  where token_hash = lower(p_token_hash)
  for update;

  if not found then
    return jsonb_build_object('status','not_found');
  elsif v_grant.revoked_at is not null then
    v_status := 'revoked';
  elsif v_grant.expires_at <= clock_timestamp() then
    v_status := 'expired';
  else
    v_status := 'authorized';
  end if;

  insert into executive_visuals.customer_delivery_handoff_events(
    grant_id, owner_id, project_id, event_type, actor_id, event_metadata
  ) values (
    v_grant.id, v_grant.owner_id, v_grant.project_id,
    case when v_status = 'authorized' then 'download_authorized'
         when v_status = 'expired' then 'expired'
         else 'download_denied' end,
    p_actor_id, jsonb_build_object('reason',v_status,
      'assetCount',jsonb_array_length(v_grant.asset_bindings))
  );

  if v_status <> 'authorized' then
    return jsonb_build_object('status',v_status);
  end if;
  return jsonb_build_object('status','authorized',
    'grant',to_jsonb(v_grant) - 'token_hash');
end;
$$;

create or replace function executive_visuals.revoke_customer_delivery_grant(
  p_grant_id uuid,
  p_owner_id uuid,
  p_project_id uuid,
  p_actor_id uuid
) returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, executive_visuals
as $$
declare
  v_grant executive_visuals.customer_delivery_handoff_grants%rowtype;
begin
  select * into v_grant
  from executive_visuals.customer_delivery_handoff_grants
  where id = p_grant_id and owner_id = p_owner_id
    and project_id = p_project_id
  for update;

  if not found then
    return jsonb_build_object('revoked',false);
  end if;
  if v_grant.revoked_at is not null then
    return jsonb_build_object('revoked',false,'alreadyRevoked',true);
  end if;

  update executive_visuals.customer_delivery_handoff_grants
  set revoked_at = clock_timestamp(), revoked_by = p_actor_id
  where id = v_grant.id
  returning * into v_grant;

  insert into executive_visuals.customer_delivery_handoff_events(
    grant_id, owner_id, project_id, event_type, actor_id, event_metadata
  ) values (
    v_grant.id, v_grant.owner_id, v_grant.project_id, 'revoked',
    p_actor_id, '{}'::jsonb
  );

  return jsonb_build_object('revoked',true,'grantId',v_grant.id,
    'revokedAt',v_grant.revoked_at);
end;
$$;

create or replace function executive_visuals.list_customer_delivery_grants(
  p_owner_id uuid,
  p_project_id uuid,
  p_limit integer default 50,
  p_before timestamptz default null
) returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, executive_visuals
as $$
declare v_items jsonb;
begin
  if p_limit < 1 or p_limit > 100 then raise exception 'DELIVERY_GRANT_LIMIT_INVALID'; end if;
  select coalesce(jsonb_agg(to_jsonb(q) order by q.created_at desc),'[]'::jsonb)
  into v_items
  from (
    select id, project_id, campaign_id, delivery_package_id, manifest_digest,
      recipient_email, asset_bindings, expires_at, revoked_at, revoked_by, created_at
    from executive_visuals.customer_delivery_handoff_grants
    where owner_id = p_owner_id and project_id = p_project_id
      and (p_before is null or created_at < p_before)
    order by created_at desc
    limit p_limit
  ) q;
  return jsonb_build_object('items',v_items);
end;
$$;

revoke all on function executive_visuals.create_customer_delivery_grant(uuid,uuid,text,text,text,text,text,jsonb,timestamptz,uuid) from public, anon, authenticated;
revoke all on function executive_visuals.resolve_customer_delivery_grant(text,uuid) from public, anon, authenticated;
revoke all on function executive_visuals.revoke_customer_delivery_grant(uuid,uuid,uuid,uuid) from public, anon, authenticated;
revoke all on function executive_visuals.list_customer_delivery_grants(uuid,uuid,integer,timestamptz) from public, anon, authenticated;
grant execute on function executive_visuals.create_customer_delivery_grant(uuid,uuid,text,text,text,text,text,jsonb,timestamptz,uuid) to service_role;
grant execute on function executive_visuals.resolve_customer_delivery_grant(text,uuid) to service_role;
grant execute on function executive_visuals.revoke_customer_delivery_grant(uuid,uuid,uuid,uuid) to service_role;
grant execute on function executive_visuals.list_customer_delivery_grants(uuid,uuid,integer,timestamptz) to service_role;
