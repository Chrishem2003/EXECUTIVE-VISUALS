-- Batch 216: live PostgreSQL RLS checks for owner-scoped persisted media/workflow data.
-- Run on the disposable CI database after migration 0013. All rows are rolled back.
begin;
set local role executive_visuals_api_login;
select set_config('app.owner_id','f2161001-2160-4000-8000-000000000001',true);

insert into executive_visuals.provider_audio_submissions(
 id,owner_id,provider,operation,request_hash,reservation_id,rate_card_version
) values(
 'f2161002-2160-4000-8000-000000000002',
 'f2161001-2160-4000-8000-000000000001',
 'elevenlabs','speech.generate',repeat('a',64),'batch-216-reservation','batch-216-rate'
);
insert into executive_visuals.localization_locales(
 id,owner_id,project_id,source_asset_id,target_locale,glossary_version,voice_consent_ref,stages_json
) values(
 'f2161003-2160-4000-8000-000000000003',
 'f2161001-2160-4000-8000-000000000001',
 'f2161004-2160-4000-8000-000000000004',
 'f2161005-2160-4000-8000-000000000005',
 'fr-FR','batch-216-glossary',
 'f2161006-2160-4000-8000-000000000006','[]'::jsonb
);
insert into executive_visuals.vector_design_artifacts(
 id,owner_id,project_id,title,revision,svg_text,content_hash,width,height
) values(
 'f2161007-2160-4000-8000-000000000007',
 'f2161001-2160-4000-8000-000000000001',
 'f2161004-2160-4000-8000-000000000004',
 'Batch 216 tenant fixture',1,'<svg xmlns="http://www.w3.org/2000/svg"></svg>',repeat('b',64),64,64
);

do $function$
declare n bigint;
begin
 select count(*) into n from executive_visuals.provider_audio_submissions
  where id='f2161002-2160-4000-8000-000000000002';
 if n<>1 then raise exception 'Owner A cannot read own audio submission'; end if;
 select count(*) into n from executive_visuals.localization_locales
  where id='f2161003-2160-4000-8000-000000000003';
 if n<>1 then raise exception 'Owner A cannot read own localization record'; end if;
 select count(*) into n from executive_visuals.vector_design_artifacts
  where id='f2161007-2160-4000-8000-000000000007';
 if n<>1 then raise exception 'Owner A cannot read own vector artifact'; end if;
end;
$function$;

-- Simulate reuse of the same pooled connection for a different tenant.
select set_config('app.owner_id','f2161011-2160-4000-8000-000000000011',true);
do $function$
declare n bigint;
begin
 select count(*) into n from executive_visuals.provider_audio_submissions
  where id='f2161002-2160-4000-8000-000000000002';
 if n<>0 then raise exception 'Cross-tenant audio submission read was not denied'; end if;
 select count(*) into n from executive_visuals.localization_locales
  where id='f2161003-2160-4000-8000-000000000003';
 if n<>0 then raise exception 'Cross-tenant localization read was not denied'; end if;
 select count(*) into n from executive_visuals.vector_design_artifacts
  where id='f2161007-2160-4000-8000-000000000007';
 if n<>0 then raise exception 'Cross-tenant vector artifact read was not denied'; end if;
 update executive_visuals.provider_audio_submissions set state='failed'
  where id='f2161002-2160-4000-8000-000000000002';
 get diagnostics n=row_count;
 if n<>0 then raise exception 'Cross-tenant audio update was not denied'; end if;
 update executive_visuals.localization_locales set revision=revision+1
  where id='f2161003-2160-4000-8000-000000000003';
 get diagnostics n=row_count;
 if n<>0 then raise exception 'Cross-tenant localization update was not denied'; end if;
 update executive_visuals.vector_design_artifacts set revision=revision+1
  where id='f2161007-2160-4000-8000-000000000007';
 get diagnostics n=row_count;
 if n<>0 then raise exception 'Cross-tenant vector update was not denied'; end if;
 if has_table_privilege(current_user,'executive_visuals.provider_audio_submissions','DELETE')
  or has_table_privilege(current_user,'executive_visuals.localization_locales','DELETE')
  or has_table_privilege(current_user,'executive_visuals.vector_design_artifacts','DELETE') then
  raise exception 'API role has unexpected direct delete privileges';
 end if;
 begin
  insert into executive_visuals.provider_audio_submissions(
   id,owner_id,provider,operation,request_hash,reservation_id,rate_card_version
  ) values(
   'f2161012-2160-4000-8000-000000000012',
   'f2161001-2160-4000-8000-000000000001',
   'elevenlabs','speech.generate',repeat('c',64),'batch-216-forged','batch-216-rate'
  );
  raise exception 'Cross-tenant insert passed the RLS WITH CHECK policy';
 exception when insufficient_privilege then
  null;
 end;
end;
$function$;

-- An unset owner context must fail closed; this is the pooled-connection reset case.
reset app.owner_id;
do $function$
declare n bigint;
begin
 select count(*) into n from executive_visuals.provider_audio_submissions
  where id='f2161002-2160-4000-8000-000000000002';
 if n<>0 then raise exception 'Unset tenant context exposed audio rows'; end if;
 select count(*) into n from executive_visuals.localization_locales
  where id='f2161003-2160-4000-8000-000000000003';
 if n<>0 then raise exception 'Unset tenant context exposed localization rows'; end if;
 select count(*) into n from executive_visuals.vector_design_artifacts
  where id='f2161007-2160-4000-8000-000000000007';
 if n<>0 then raise exception 'Unset tenant context exposed vector rows'; end if;
end;
$function$;
reset role;
rollback;
