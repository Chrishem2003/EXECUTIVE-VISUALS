\set ON_ERROR_STOP on
begin;
set local role executive_visuals_api_login;
select set_config('app.owner_id','123e4567-e89b-42d3-a456-426614174000',true);
do $$
declare
  v_owner uuid := '123e4567-e89b-42d3-a456-426614174000';
  v_other_owner uuid := '723e4567-e89b-42d3-a456-426614174000';
  v_project uuid := '223e4567-e89b-42d3-a456-426614174000';
  v_asset uuid := '623e4567-e89b-42d3-a456-426614174000';
  v_id uuid;
  v_token_a uuid := gen_random_uuid();
  v_token_b uuid := gen_random_uuid();
  v_token_c uuid := gen_random_uuid();
  v_rows integer;
  v_checkpoint text;
  v_output uuid;
begin
  if not has_schema_privilege('executive_visuals_api_login','executive_visuals','USAGE') or
     not has_schema_privilege('executive_visuals_worker_login','executive_visuals','USAGE') then
    raise exception 'runtime roles lack required schema USAGE';
  end if;

  insert into executive_visuals.provider_audio_submissions(
    owner_id,project_scope_id,provider,operation,request_hash,source_asset_id,
    target_language,source_audio_seconds,quote_id,reservation_id,rate_card_version,
    state,provider_project_id,provider_language_id
  ) values(
    v_owner,v_project,'elevenlabs','dubbing.create',repeat('a',64),null,
    'fr',4,'quote-b186','reservation-b186','rate-b186',
    'submitted','proj_batch186','lang_batch186'
  ) returning id into v_id;

  update executive_visuals.provider_audio_submissions
  set state='processing',completion_claim_worker='worker-a',
      completion_claim_token=v_token_a,
      completion_lease_expires_at=clock_timestamp()+interval '1 minute',
      completion_attempt_count=completion_attempt_count+1
  where id=v_id and owner_id=v_owner and state='submitted';
  get diagnostics v_rows=row_count;
  if v_rows<>1 then raise exception 'initial completion lease was not claimed'; end if;

  update executive_visuals.provider_audio_submissions
  set completion_claim_worker='worker-b',completion_claim_token=v_token_b,
      completion_lease_expires_at=clock_timestamp()+interval '1 minute',
      completion_attempt_count=completion_attempt_count+1
  where id=v_id and owner_id=v_owner and state='processing'
    and completion_lease_expires_at<=clock_timestamp();
  get diagnostics v_rows=row_count;
  if v_rows<>0 then raise exception 'a second worker stole a live completion lease'; end if;

  update executive_visuals.provider_audio_submissions
  set completion_lease_expires_at=clock_timestamp()-interval '1 second'
  where id=v_id and owner_id=v_owner and completion_claim_token=v_token_a;

  update executive_visuals.provider_audio_submissions
  set completion_claim_worker='worker-b',completion_claim_token=v_token_b,
      completion_lease_expires_at=clock_timestamp()+interval '1 minute',
      completion_attempt_count=completion_attempt_count+1
  where id=v_id and owner_id=v_owner and state='processing'
    and completion_lease_expires_at<=clock_timestamp();
  get diagnostics v_rows=row_count;
  if v_rows<>1 then raise exception 'expired completion lease was not reclaimed'; end if;

  update executive_visuals.provider_audio_submissions
  set completion_lease_expires_at=clock_timestamp()+interval '1 minute'
  where id=v_id and owner_id=v_owner and state='processing'
    and completion_claim_worker='worker-a' and completion_claim_token=v_token_a
    and completion_lease_expires_at>clock_timestamp();
  get diagnostics v_rows=row_count;
  if v_rows<>0 then raise exception 'stale worker A renewed worker B lease'; end if;

  update executive_visuals.provider_audio_submissions
  set output_asset_id=v_asset,completion_checkpoint='output_ingested'
  where id=v_id and owner_id=v_owner and state='processing'
    and completion_claim_worker='worker-b' and completion_claim_token=v_token_b
    and completion_lease_expires_at>clock_timestamp()
    and (output_asset_id is null or output_asset_id=v_asset);
  get diagnostics v_rows=row_count;
  if v_rows<>1 then raise exception 'worker B could not persist private output checkpoint'; end if;

  update executive_visuals.provider_audio_submissions
  set completion_lease_expires_at=clock_timestamp()-interval '1 second'
  where id=v_id and owner_id=v_owner and completion_claim_token=v_token_b;

  update executive_visuals.provider_audio_submissions
  set completion_claim_worker='worker-c',completion_claim_token=v_token_c,
      completion_lease_expires_at=clock_timestamp()+interval '1 minute',
      completion_attempt_count=completion_attempt_count+1
  where id=v_id and owner_id=v_owner and state='processing'
    and completion_lease_expires_at<=clock_timestamp()
  returning completion_checkpoint,output_asset_id into v_checkpoint,v_output;
  get diagnostics v_rows=row_count;
  if v_rows<>1 or v_checkpoint<>'output_ingested' or v_output<>v_asset then
    raise exception 'worker C did not recover the durable private-output checkpoint';
  end if;

  update executive_visuals.provider_audio_submissions
  set state='completed',completion_checkpoint='settled',
      completion_claim_worker=null,completion_claim_token=null,
      completion_lease_expires_at=null
  where id=v_id and owner_id=v_owner and state='processing'
    and completion_claim_worker='worker-c' and completion_claim_token=v_token_c
    and completion_lease_expires_at>clock_timestamp()
    and output_asset_id=v_asset;
  get diagnostics v_rows=row_count;
  if v_rows<>1 then raise exception 'worker C could not finalize the fenced settlement'; end if;

  update executive_visuals.provider_audio_submissions
  set state='failed'
  where id=v_id and owner_id=v_owner and completion_claim_token=v_token_b;
  get diagnostics v_rows=row_count;
  if v_rows<>0 then raise exception 'stale worker B changed a terminal task'; end if;

  perform set_config('app.owner_id',v_other_owner::text,true);
  update executive_visuals.provider_audio_submissions
  set state='failed'
  where id=v_id and owner_id=v_owner;
  get diagnostics v_rows=row_count;
  if v_rows<>0 then raise exception 'cross-tenant task mutation was allowed'; end if;

  perform set_config('app.owner_id',v_owner::text,true);
end $$;
rollback;
