-- Batch 268: read-only schema contract for invoice-backed subscription allowance evidence.
-- The simulator reads only immutable invoice attribution and settled customer-credit reservations.
do $$
declare missing text[];
begin
  select array_agg(required.table_name||'.'||required.column_name order by required.table_name,required.column_name)
    into missing
  from (values
    ('ai_usage_cost_events','id'),
    ('ai_usage_cost_events','job_id'),
    ('ai_usage_cost_events','status'),
    ('ai_usage_cost_events','period_month'),
    ('financial_cost_attribution_links','usage_event_id'),
    ('financial_cost_attribution_links','amount_minor'),
    ('financial_cost_attribution_links','currency'),
    ('financial_cost_attribution_links','invoice_import_id'),
    ('financial_cost_attribution_links','invoice_line_id'),
    ('billing_credit_reservations','job_id'),
    ('billing_credit_reservations','actual_credits'),
    ('billing_credit_reservations','state')
  ) as required(table_name,column_name)
  left join information_schema.columns actual
    on actual.table_schema='executive_visuals'
   and actual.table_name=required.table_name
   and actual.column_name=required.column_name
  where actual.column_name is null;
  if missing is not null then
    raise exception 'BATCH_268_SCHEMA_CONTRACT_MISSING: %',array_to_string(missing,', ');
  end if;
  if not exists(
    select 1 from pg_indexes
    where schemaname='executive_visuals'
      and tablename='financial_cost_attribution_links'
      and indexdef ilike '%unique%'
      and indexdef ilike '%usage_event_id%'
  ) then
    raise exception 'BATCH_268_USAGE_EVENT_ATTRIBUTION_MUST_BE_UNIQUE';
  end if;
end $$;
