-- Batch 208: freeze customer-credit pricing at transformation approval.
-- Source-controlled only. Apply to isolated Neon staging after explicit approval.
begin;

alter table executive_visuals.video_transformation_plans
 add column if not exists estimated_customer_credits bigint,
 add column if not exists approved_customer_credits bigint,
 add column if not exists customer_credit_policy_version text,
 add column if not exists customer_credits_per_usd bigint;

do $$
begin
 if not exists(select 1 from pg_constraint where conname='ev_video_transform_credit_quote_snapshot_check'
  and conrelid='executive_visuals.video_transformation_plans'::regclass) then
  alter table executive_visuals.video_transformation_plans
   add constraint ev_video_transform_credit_quote_snapshot_check
   check(
    (estimated_customer_credits is null and approved_customer_credits is null
     and customer_credit_policy_version is null and customer_credits_per_usd is null)
    or
    (estimated_customer_credits is not null and estimated_customer_credits between 1 and 100000000
     and approved_customer_credits is not null and approved_customer_credits between estimated_customer_credits and 100000000
     and customer_credit_policy_version is not null and char_length(customer_credit_policy_version) between 1 and 80
     and customer_credits_per_usd is not null and customer_credits_per_usd between 1 and 1000000)
   );
 end if;
end $$;

create or replace function executive_visuals.approve_video_transformation_plan_v2(
 p_plan_id uuid,p_owner_id uuid,p_estimated_cost_micros bigint,p_approved_budget_micros bigint,
 p_currency text,p_adapter_id text,p_capability text,
 p_estimated_customer_credits bigint,p_approved_customer_credits bigint,
 p_customer_credit_policy_version text,p_customer_credits_per_usd bigint
) returns jsonb language plpgsql security definer set search_path=pg_catalog,executive_visuals as $function$
declare
 p executive_visuals.video_transformation_plans%rowtype;
 approval uuid;
 expected_estimated bigint;
 expected_approved bigint;
begin
 if p_plan_id is null or p_owner_id is null
  or p_estimated_cost_micros is null or p_estimated_cost_micros<1
  or p_approved_budget_micros is null or p_approved_budget_micros<p_estimated_cost_micros
  or p_approved_budget_micros>1000000000000
  or p_currency is distinct from 'USD'
  or p_adapter_id is null or char_length(btrim(p_adapter_id)) not between 3 and 80
  or lower(p_adapter_id) !~ '^[a-z0-9_-]+:[a-z0-9_.-]+$'
  or p_capability is null or char_length(btrim(p_capability)) not between 1 and 120
  or p_estimated_customer_credits is null or p_estimated_customer_credits not between 1 and 100000000
  or p_approved_customer_credits is null or p_approved_customer_credits not between p_estimated_customer_credits and 100000000
  or p_customer_credit_policy_version is null or char_length(btrim(p_customer_credit_policy_version)) not between 1 and 80
  or p_customer_credits_per_usd is null or p_customer_credits_per_usd not between 1 and 1000000 then
  raise exception 'VIDEO_TRANSFORMATION_APPROVAL_INVALID' using errcode='22023';
 end if;

 expected_estimated:=ceil(p_estimated_cost_micros::numeric*p_customer_credits_per_usd/1000000)::bigint;
 expected_approved:=ceil(p_approved_budget_micros::numeric*p_customer_credits_per_usd/1000000)::bigint;
 if p_estimated_customer_credits<>expected_estimated
  or p_approved_customer_credits<>expected_approved then
  raise exception 'VIDEO_TRANSFORMATION_CUSTOMER_CREDIT_QUOTE_MISMATCH' using errcode='22023';
 end if;

 select * into p from executive_visuals.video_transformation_plans
  where id=p_plan_id and owner_id=p_owner_id for update;
 if not found or p.status<>'draft' then
  raise exception 'VIDEO_TRANSFORMATION_PLAN_NOT_APPROVABLE' using errcode='40001';
 end if;

 approval:=gen_random_uuid();
 update executive_visuals.video_transformation_plans set
  status='approved',approval_id=approval,
  estimated_cost_micros=p_estimated_cost_micros,approved_budget_micros=p_approved_budget_micros,
  currency=p_currency,adapter_id=p_adapter_id,capability=p_capability,approved_at=clock_timestamp(),
  estimated_customer_credits=p_estimated_customer_credits,
  approved_customer_credits=p_approved_customer_credits,
  customer_credit_policy_version=p_customer_credit_policy_version,
  customer_credits_per_usd=p_customer_credits_per_usd,
  updated_at=clock_timestamp()
 where id=p_plan_id;

 return jsonb_build_object(
  'id',p_plan_id,'ownerId',p_owner_id,'projectId',p.project_id,'sourceAssetId',p.source_asset_id,
  'operation',p.operation,'prompt',p.prompt,'durationSeconds',p.duration_seconds,
  'referenceAssetIds',p.reference_asset_ids,'keyframes',p.keyframes,'preservation',p.preservation,
  'status','approved','rightsConfirmed',p.rights_confirmed,'subjectConsentConfirmed',p.subject_consent_confirmed,
  'requestHash',p.request_hash,
  'approval',jsonb_build_object(
   'id',approval,'estimatedCostMicros',p_estimated_cost_micros,'approvedBudgetMicros',p_approved_budget_micros,
   'currency',p_currency,'adapterId',p_adapter_id,'capability',p_capability,'approvedAt',clock_timestamp(),
   'estimatedCustomerCredits',p_estimated_customer_credits,'approvedCustomerCredits',p_approved_customer_credits,
   'customerCreditPolicyVersion',p_customer_credit_policy_version,'customerCreditsPerUsd',p_customer_credits_per_usd
  )
 );
end;
$function$;

create or replace function executive_visuals.get_video_transformation_plan_v1(
 p_plan_id uuid,p_owner_id uuid,p_project_id uuid
) returns jsonb language sql stable security definer set search_path=pg_catalog,executive_visuals as $function$
 select jsonb_build_object(
  'id',p.id,'ownerId',p.owner_id,'projectId',p.project_id,'sourceAssetId',p.source_asset_id,
  'operation',p.operation,'prompt',p.prompt,'durationSeconds',p.duration_seconds,
  'referenceAssetIds',p.reference_asset_ids,'keyframes',p.keyframes,'preservation',p.preservation,
  'status',p.status,'rightsConfirmed',p.rights_confirmed,'subjectConsentConfirmed',p.subject_consent_confirmed,
  'requestHash',p.request_hash,
  'approval',case when p.approval_id is null then null else jsonb_build_object(
   'id',p.approval_id,'estimatedCostMicros',p.estimated_cost_micros,
   'approvedBudgetMicros',p.approved_budget_micros,'currency',p.currency,
   'adapterId',p.adapter_id,'capability',p.capability,'approvedAt',p.approved_at,
   'estimatedCustomerCredits',p.estimated_customer_credits,
   'approvedCustomerCredits',p.approved_customer_credits,
   'customerCreditPolicyVersion',p.customer_credit_policy_version,
   'customerCreditsPerUsd',p.customer_credits_per_usd
  ) end
 )
 from executive_visuals.video_transformation_plans p
 where p.id=p_plan_id and p.owner_id=p_owner_id and p.project_id=p_project_id;
$function$;

create or replace function executive_visuals.list_video_transformation_plans_v1(p_owner_id uuid,p_project_id uuid)
returns jsonb language sql stable security definer set search_path=pg_catalog,executive_visuals as $function$
 select coalesce(jsonb_agg(jsonb_build_object(
  'id',p.id,'ownerId',p.owner_id,'projectId',p.project_id,'sourceAssetId',p.source_asset_id,
  'operation',p.operation,'prompt',p.prompt,'durationSeconds',p.duration_seconds,
  'referenceAssetIds',p.reference_asset_ids,'keyframes',p.keyframes,'preservation',p.preservation,
  'status',p.status,'rightsConfirmed',p.rights_confirmed,'subjectConsentConfirmed',p.subject_consent_confirmed,
  'requestHash',p.request_hash,
  'approval',case when p.approval_id is null then null else jsonb_build_object(
   'id',p.approval_id,'estimatedCostMicros',p.estimated_cost_micros,
   'approvedBudgetMicros',p.approved_budget_micros,'currency',p.currency,
   'adapterId',p.adapter_id,'capability',p.capability,'approvedAt',p.approved_at,
   'estimatedCustomerCredits',p.estimated_customer_credits,
   'approvedCustomerCredits',p.approved_customer_credits,
   'customerCreditPolicyVersion',p.customer_credit_policy_version,
   'customerCreditsPerUsd',p.customer_credits_per_usd
  ) end
 ) order by p.created_at desc),'[]'::jsonb)
 from (select * from executive_visuals.video_transformation_plans
  where owner_id=p_owner_id and project_id=p_project_id order by created_at desc limit 100) p;
$function$;

create or replace function executive_visuals.assert_video_transformation_credit_quote_snapshot_v1()
returns trigger language plpgsql security definer set search_path=pg_catalog,executive_visuals as $function$
declare p executive_visuals.video_transformation_plans%rowtype;
begin
 select * into p from executive_visuals.video_transformation_plans
  where id=new.plan_id and owner_id=new.owner_id and project_id=new.project_id for key share;
 if not found
  or p.approved_customer_credits is null
  or p.customer_credit_policy_version is null
  or p.customer_credits_per_usd is null
  or new.reserved_credits<>p.approved_customer_credits
  or new.reserved_amount_micros<>p.approved_budget_micros
  or new.quote_evidence->>'policyVersion' is distinct from p.customer_credit_policy_version
  or new.quote_evidence->>'creditsPerUsd' is distinct from p.customer_credits_per_usd::text
  or new.quote_evidence->>'reservedCustomerCredits' is distinct from p.approved_customer_credits::text
  or new.quote_evidence->>'providerCostBudgetMicros' is distinct from p.approved_budget_micros::text
  or new.quote_evidence->>'currency' is distinct from p.currency then
  raise exception 'VIDEO_TRANSFORMATION_CUSTOMER_CREDIT_APPROVAL_SNAPSHOT_MISMATCH' using errcode='23514';
 end if;
 return new;
end;
$function$;

drop trigger if exists ev_transform_credit_quote_snapshot_guard
 on executive_visuals.video_transformation_financial_reservations;
create trigger ev_transform_credit_quote_snapshot_guard
 before insert or update of plan_id,owner_id,project_id,reserved_amount_micros,reserved_credits,quote_evidence
 on executive_visuals.video_transformation_financial_reservations
 for each row execute function executive_visuals.assert_video_transformation_credit_quote_snapshot_v1();

revoke all on function executive_visuals.approve_video_transformation_plan_v1(uuid,uuid,bigint,bigint,text,text,text)
 from public,executive_visuals_api_login;
revoke all on function executive_visuals.approve_video_transformation_plan_v2(uuid,uuid,bigint,bigint,text,text,text,bigint,bigint,text,bigint)
 from public,executive_visuals_worker_login;
grant execute on function executive_visuals.approve_video_transformation_plan_v2(uuid,uuid,bigint,bigint,text,text,text,bigint,bigint,text,bigint)
 to executive_visuals_api_login;

commit;
