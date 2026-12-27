-- Batch 391: owner-scoped, evidence-preserving agency production cost intelligence.
-- Read-only report over immutable AI usage evidence and project credit settlements.
-- Does not allocate costs, mutate credits, or imply invoice confirmation.

create or replace function executive_visuals.get_project_production_cost_report(
 p_owner_id uuid,
 p_project_id uuid,
 p_period_start date,
 p_period_end date
) returns jsonb
language plpgsql security definer
set search_path=pg_catalog,executive_visuals,auth
as $$
declare v_result jsonb;
begin
 if p_owner_id is null or p_project_id is null or p_period_start is null or p_period_end is null
    or p_period_end<=p_period_start or p_period_end-p_period_start>=93 then
  raise exception 'PROJECT_PRODUCTION_COST_REPORT_ARGUMENTS_INVALID' using errcode='22023';
 end if;
 if not exists(select 1 from projects where id=p_project_id and owner_id=p_owner_id and archived_at is null) then
  raise exception 'PROJECT_PRODUCTION_COST_REPORT_OWNER_REQUIRED' using errcode='42501';
 end if;

 with scoped_usage as (
  select e.id,e.occurred_at,e.owner_id,e.job_id,e.provider,e.requested_model,e.response_model,
   e.operation,e.status,e.currency,e.cost_minor,e.cost_basis,e.video_seconds,e.image_count,
   e.input_tokens,e.output_tokens
  from ai_usage_cost_events e
  where e.owner_id is not null and e.project_id=p_project_id
    and e.occurred_at>=p_period_start::timestamptz
    and e.occurred_at<(p_period_end + 1)::timestamptz
 ), model_totals as (
  select provider,requested_model,operation,currency,cost_basis,
   count(*)::integer event_count,
   count(*) filter(where status='failed')::integer failed_count,
   count(*) filter(where status='succeeded')::integer succeeded_count,
   sum(cost_minor) filter(where cost_minor is not null)::bigint known_cost_minor,
   sum(video_seconds)::numeric video_seconds,
   sum(image_count)::numeric image_count,
   sum(input_tokens)::bigint input_tokens,
   sum(output_tokens)::bigint output_tokens
  from scoped_usage
  group by provider,requested_model,operation,currency,cost_basis
 ), settled_video_costs as (
  select v.id,v.job_id,v.owner_id,v.provider,v.model,v.currency,v.reserved_amount,
   v.actual_amount,v.evidence_ref,v.created_at
  from video_generation_cost_ledger v
  where v.project_id=p_project_id and v.owner_id is not null
    and v.created_at>=p_period_start::timestamptz
    and v.created_at<(p_period_end + 1)::timestamptz
 ), video_model_totals as (
  select provider,model,currency,count(*)::integer settlement_count,
   sum(reserved_amount) reserved_amount,sum(actual_amount) actual_amount,
   sum(reserved_amount-actual_amount) unused_reservation_amount
  from settled_video_costs group by provider,model,currency
 ), video_rows as (
  select coalesce(jsonb_agg(jsonb_build_object(
   'ledgerId',id,'jobId',job_id,'ownerId',owner_id,'provider',provider,'model',model,
   'currency',currency,'reservedAmount',reserved_amount,'actualAmount',actual_amount,
   'unusedReservation',reserved_amount-actual_amount,'evidenceReference',evidence_ref,
   'settledAt',created_at
  ) order by created_at desc,id desc),'[]'::jsonb) rows
  from (select * from settled_video_costs order by created_at desc,id desc limit 5000) v
 ), member_totals as (
  select r.actor_id,
   count(*)::integer generation_count,
   sum(r.reserved_credits)::bigint reserved_credits,
   sum(r.actual_credits) filter(where r.state='settled')::bigint settled_credits,
   count(*) filter(where r.state='reserved')::integer open_reservations,
   count(*) filter(where r.state='released')::integer released_reservations
  from project_credit_pool_reservations r
  where r.project_id=p_project_id and r.created_at>=p_period_start::timestamptz
    and r.created_at<(p_period_end + 1)::timestamptz
  group by r.actor_id
 ), currency_totals as (
  select currency,cost_basis,count(*)::integer event_count,
   sum(cost_minor) filter(where cost_minor is not null)::bigint known_cost_minor,
   count(*) filter(where cost_minor is null)::integer unpriced_events
  from scoped_usage group by currency,cost_basis
 ), event_rows as (
  select coalesce(jsonb_agg(jsonb_build_object(
   'eventId',id,'occurredAt',occurred_at,'actorId',owner_id,'jobId',job_id,
   'provider',provider,'requestedModel',requested_model,'responseModel',response_model,
   'operation',operation,'status',status,'currency',currency,'costMinor',cost_minor,
   'costBasis',cost_basis,'videoSeconds',video_seconds,'imageCount',image_count,
   'inputTokens',input_tokens,'outputTokens',output_tokens
  ) order by occurred_at desc,id desc),'[]'::jsonb) rows
  from (select * from scoped_usage order by occurred_at desc,id desc limit 5000) e
 )
 select jsonb_build_object(
  'projectId',p_project_id,'periodStart',p_period_start,'periodEnd',p_period_end,
  'generatedAt',clock_timestamp(),
  'byProviderModel',coalesce((select jsonb_agg(jsonb_build_object(
   'provider',provider,'model',requested_model,'operation',operation,'currency',currency,
   'costBasis',cost_basis,'eventCount',event_count,'failedCount',failed_count,
   'succeededCount',succeeded_count,'knownCostMinor',known_cost_minor,
   'videoSeconds',video_seconds,'imageCount',image_count,'inputTokens',input_tokens,
   'outputTokens',output_tokens
  ) order by currency,provider,requested_model,operation,cost_basis) from model_totals),'[]'::jsonb),
  'settledVideoGeneration',jsonb_build_object(
   'byProviderModel',coalesce((select jsonb_agg(jsonb_build_object(
    'provider',provider,'model',model,'currency',currency,'settlementCount',settlement_count,
    'reservedAmount',reserved_amount,'actualAmount',actual_amount,
    'unusedReservationAmount',unused_reservation_amount
   ) order by currency,provider,model) from video_model_totals),'[]'::jsonb),
   'events',(select rows from video_rows),
   'eventRowsTruncated',(select count(*)>5000 from settled_video_costs)
  ),
  'byCurrencyAndEvidence',coalesce((select jsonb_agg(jsonb_build_object(
   'currency',currency,'costBasis',cost_basis,'eventCount',event_count,
   'knownCostMinor',known_cost_minor,'unpricedEvents',unpriced_events
  ) order by currency,cost_basis) from currency_totals),'[]'::jsonb),
  'memberUsage',coalesce((select jsonb_agg(jsonb_build_object(
   'memberId',actor_id,'generationCount',generation_count,
   'reservedCredits',reserved_credits,'settledCredits',settled_credits,
   'openReservations',open_reservations,'releasedReservations',released_reservations
  ) order by actor_id) from member_totals),'[]'::jsonb),
  'events',(select rows from event_rows),
  'eventRowsTruncated',(select count(*)>5000 from scoped_usage),
  'limitations',jsonb_build_array(
   'Provider-reported cost and catalog estimates are shown separately; they are not interchangeable.',
   'Unpriced usage is counted but never assigned an invented amount.',
   'Provider-reported cost is not invoice-confirmed unless independently reconciled against an imported invoice.',
   'Settled video-generation ledger actual amounts are shown as a separate evidence source and are not added to AI usage totals, preventing duplicate cost aggregation.',
   'Credit settlement is reported separately from provider monetary cost; credits are not converted into currency here.',
   'Failed generations remain visible because provider charges may still apply.',
   'The report includes only usage events attributed to this project and owner-scoped project credit reservations.',
   'No shared infrastructure overhead is allocated to this project.'
  )
 ) into v_result;
 return v_result;
end;
$$;

revoke all on function executive_visuals.get_project_production_cost_report(uuid,uuid,date,date) from public,anon,authenticated;
grant execute on function executive_visuals.get_project_production_cost_report(uuid,uuid,date,date) to service_role;

comment on function executive_visuals.get_project_production_cost_report(uuid,uuid,date,date) is
 'Read-only owner-scoped agency project cost report. Separates provider-reported costs, catalog estimates, unpriced usage and settled project credits.';
