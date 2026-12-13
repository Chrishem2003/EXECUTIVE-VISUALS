-- Batch 139: active-lease duplicate suppression and lease-recovery integration.
-- Run against the disposable PostgreSQL fixture created by the CI bootstrap.
-- Calls are sequential; this verifies lease semantics, not parallel-session scheduling.

do $$
declare
  provider_name constant text := 'paddle';
  event_key_value constant text := repeat('a',64);
  payload_hash_value constant text := repeat('b',64);
  event_id_value uuid;
  unverified_event_id uuid;
  result jsonb;
  terminal_state text;
begin
  insert into executive_visuals.payment_webhook_events(
    provider,event_key,event_type,payload_hash,signature_verified,
    processing_status,payload
  ) values (
    provider_name,event_key_value,'transaction.completed',payload_hash_value,
    true,'received','{"test":true}'::jsonb
  )
  returning id into event_id_value;

  result:=executive_visuals.claim_payment_webhook_event(
    provider_name,event_key_value,payload_hash_value,300
  );
  if coalesce(result->>'claimed','')<>'true'
     or coalesce((result->>'attempt')::integer,0)<>1 then
    raise exception 'First webhook claim did not acquire attempt one';
  end if;

  result:=executive_visuals.claim_payment_webhook_event(
    provider_name,event_key_value,payload_hash_value,300
  );
  if coalesce(result->>'claimed','')<>'false'
     or coalesce(result->>'inProgress','')<>'true' then
    raise exception 'Duplicate delivery was not held behind the active lease';
  end if;

  update executive_visuals.payment_webhook_events
     set processing_started_at=now()-interval '10 minutes'
   where id=event_id_value;
  result:=executive_visuals.claim_payment_webhook_event(
    provider_name,event_key_value,payload_hash_value,300
  );
  if coalesce(result->>'claimed','')<>'true'
     or coalesce((result->>'attempt')::integer,0)<>2 then
    raise exception 'Expired webhook processing lease was not recovered';
  end if;

  update executive_visuals.payment_webhook_events
     set processing_status='failed',processing_started_at=null,
         error_message='disposable acceptance failure'
   where id=event_id_value;
  result:=executive_visuals.claim_payment_webhook_event(
    provider_name,event_key_value,payload_hash_value,300
  );
  if coalesce(result->>'claimed','')<>'true'
     or coalesce((result->>'attempt')::integer,0)<>3 then
    raise exception 'Previously failed webhook was not reclaimed';
  end if;

  foreach terminal_state in array array['processed','ignored','needs_review'] loop
    update executive_visuals.payment_webhook_events
       set processing_status=terminal_state,processing_started_at=null,
           processed_at=now()
     where id=event_id_value;
    result:=executive_visuals.claim_payment_webhook_event(
      provider_name,event_key_value,payload_hash_value,300
    );
    if coalesce(result->>'claimed','')<>'false'
       or coalesce(result->>'processingStatus','')<>terminal_state then
      raise exception 'Terminal webhook state % was not immutable',terminal_state;
    end if;
  end loop;

  begin
    perform executive_visuals.claim_payment_webhook_event(
      provider_name,event_key_value,repeat('c',64),300
    );
    raise exception 'Payload hash conflict unexpectedly acquired a claim';
  exception when unique_violation then
    null;
  end;

  insert into executive_visuals.payment_webhook_events(
    provider,event_key,event_type,payload_hash,signature_verified,
    processing_status,payload
  ) values (
    provider_name,repeat('d',64),'transaction.completed',repeat('e',64),
    false,'received','{"test":"unverified"}'::jsonb
  )
  returning id into unverified_event_id;

  begin
    perform executive_visuals.claim_payment_webhook_event(
      provider_name,repeat('d',64),repeat('e',64),300
    );
    raise exception 'Unverified provider event unexpectedly acquired a claim';
  exception when insufficient_privilege then
    null;
  end;

  delete from executive_visuals.payment_webhook_events
   where id in (event_id_value,unverified_event_id);
end;
$$;
