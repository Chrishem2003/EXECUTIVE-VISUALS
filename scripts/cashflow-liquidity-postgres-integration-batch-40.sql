-- Batch 40: cash positions, dated flows and scenario outputs on disposable PostgreSQL.
reset role;
insert into auth.users(id,email) values
 ('99999999-9999-4999-8999-999999999999','batch40-admin@example.invalid')
on conflict(id) do nothing;
insert into executive_visuals.platform_admins(user_id,role,reason)
values('99999999-9999-4999-8999-999999999999','owner','Batch 40 disposable integration test')
on conflict(user_id) do update set role='owner';
set role service_role;
do $batch40$
declare
 v_actor constant uuid:='99999999-9999-4999-8999-999999999999';
 v_position jsonb;
 v_item jsonb;
 v_report jsonb;
 v_base jsonb;
 v_downside jsonb;
 v_upside jsonb;
 v_horizon jsonb;
 v_monthly_first jsonb;
 v_monthly_second jsonb;
 v_replay jsonb;
 v_stale jsonb;
begin
 v_position:=executive_visuals.record_financial_cash_position(v_actor,jsonb_build_object(
  'currency','ZZZ','availableCashMinor',1000000,'restrictedCashMinor',200000,'asOfDate',current_date,
  'sourceType','bank_statement','sourceReference','batch40-bank-statement','evidenceNote','Disposable reconciled test balance',
  'idempotencyKey','batch40-position-001'));
 if (v_position->>'availableCashMinor')::bigint<>1000000 then raise exception 'Cash position was not persisted: %',v_position; end if;
 v_replay:=executive_visuals.record_financial_cash_position(v_actor,jsonb_build_object(
  'currency','ZZZ','availableCashMinor',1,'restrictedCashMinor',0,'asOfDate',current_date,
  'sourceType','bank_statement','sourceReference','different-replay','evidenceNote','Idempotency replay must preserve original',
  'idempotencyKey','batch40-position-001'));
 if (v_replay->>'availableCashMinor')::bigint<>1000000 then raise exception 'Cash position idempotency replay changed source evidence: %',v_replay; end if;
 begin
  update executive_visuals.financial_cash_position_snapshots set available_cash_minor=0 where id=(v_position->>'id')::uuid;
  raise exception 'Append-only cash position evidence accepted an update';
 exception when sqlstate '55000' then null;
 end;
 v_item:=executive_visuals.record_financial_cashflow_item(v_actor,jsonb_build_object(
  'direction','inflow','currency','ZZZ','amountMinor',300000,'expectedDate',current_date+30,'confidenceBps',5000,
  'status','committed','sourceType','customer_receipt','sourceReference','batch40-invoice-30','description','Confidence-weighted receipt',
  'idempotencyKey','batch40-flow-001'));
 if (v_item->>'confidenceBps')::integer<>5000 then raise exception 'Cashflow item was not persisted: %',v_item; end if;
 perform executive_visuals.record_financial_cash_position(v_actor,jsonb_build_object(
  'currency','AAA','availableCashMinor',500000,'restrictedCashMinor',0,'asOfDate',current_date-20,
  'sourceType','bank_statement','sourceReference','batch40-stale-bank-statement','evidenceNote','Stale position fixture',
  'idempotencyKey','batch40-position-stale'));
 perform executive_visuals.record_financial_cashflow_item(v_actor,jsonb_build_object(
  'direction','outflow','currency','AAA','amountMinor',100000,'expectedDate',current_date+10,'confidenceBps',10000,
  'status','committed','sourceType','infrastructure','sourceReference','batch40-stale-infra','description','Stale runway test outflow',
  'idempotencyKey','batch40-stale-flow'));
 perform executive_visuals.record_financial_cashflow_item(v_actor,jsonb_build_object(
  'direction','outflow','currency','ZZZ','amountMinor',400000,'expectedDate',current_date+30,'confidenceBps',10000,
  'status','committed','sourceType','payroll','sourceReference','batch40-payroll-30','description','Payroll due',
  'idempotencyKey','batch40-flow-002'));
 perform executive_visuals.record_financial_cashflow_item(v_actor,jsonb_build_object(
  'direction','outflow','currency','ZZZ','amountMinor',1200000,'expectedDate',current_date+60,'confidenceBps',10000,
  'status','planned','sourceType','vendor_bill','sourceReference','batch40-vendor-60','description','Large vendor payment',
  'idempotencyKey','batch40-flow-003'));
 v_report:=executive_visuals.financial_cashflow_forecast_overview(v_actor);
 select scenario_row.value into v_base from jsonb_array_elements(v_report->'scenarios') as scenario_row(value) where scenario_row.value->>'currency'='ZZZ' and scenario_row.value->>'scenario'='base';
 select scenario_row.value into v_downside from jsonb_array_elements(v_report->'scenarios') as scenario_row(value) where scenario_row.value->>'currency'='ZZZ' and scenario_row.value->>'scenario'='downside';
 select scenario_row.value into v_upside from jsonb_array_elements(v_report->'scenarios') as scenario_row(value) where scenario_row.value->>'currency'='ZZZ' and scenario_row.value->>'scenario'='upside';
 if v_base is null or v_downside is null or v_upside is null then raise exception 'Scenario set incomplete: %',v_report->'scenarios'; end if;
 if (v_base->>'runwayDays')::integer is distinct from 120 or (v_base->>'netBurn30Minor')::bigint is distinct from 250000 then raise exception 'Base runway estimate incorrect: %',v_base; end if;
 if (v_base->>'openingAvailableCashMinor')::bigint<>1000000 or (v_base->>'restrictedCashMinor')::bigint<>200000 then
  raise exception 'Available/restricted cash boundary incorrect: %',v_base;
 end if;
 select horizon_row.value into v_horizon from jsonb_array_elements(v_base->'horizons') as horizon_row(value) where horizon_row.value->>'days'='30';
 if (v_horizon->>'projectedClosingMinor')::bigint<>750000 then raise exception 'Base 30-day cash forecast incorrect: %',v_horizon; end if;
 select horizon_row.value into v_horizon from jsonb_array_elements(v_downside->'horizons') as horizon_row(value) where horizon_row.value->>'days'='30';
 if (v_horizon->>'projectedClosingMinor')::bigint<>680000 then raise exception 'Downside 30-day cash forecast incorrect: %',v_horizon; end if;
 select horizon_row.value into v_horizon from jsonb_array_elements(v_upside->'horizons') as horizon_row(value) where horizon_row.value->>'days'='30';
 if (v_horizon->>'projectedClosingMinor')::bigint<>765000 then raise exception 'Upside 30-day cash forecast incorrect: %',v_horizon; end if;
 select horizon_row.value into v_horizon from jsonb_array_elements(v_base->'horizons') as horizon_row(value) where horizon_row.value->>'days'='60';
 if (v_horizon->>'projectedClosingMinor')::bigint<>-450000 or (v_horizon->>'liquidityShortfall')::boolean is not true then
  raise exception '60-day liquidity shortfall not identified: %',v_horizon;
 end if;
 if jsonb_array_length(v_base->'weekly')<>13 or jsonb_array_length(v_base->'monthly')<>6 then
  raise exception 'Weekly/monthly rolling forecast periods missing: %',v_base;
 end if;
 select week_row.value into v_horizon from jsonb_array_elements(v_base->'weekly') week_row(value) where (week_row.value->>'week')::integer=5;
 if (v_horizon->>'projectedClosingMinor')::bigint<>750000 then raise exception 'Week 5 closing cash should include only the dated receipt and payroll: %',v_horizon; end if;
 select week_row.value into v_horizon from jsonb_array_elements(v_base->'weekly') week_row(value) where (week_row.value->>'week')::integer=6;
 if (v_horizon->>'projectedClosingMinor')::bigint<>750000 then raise exception 'Week 6 must carry forward week 5 closing cash without repeating prior transactions: %',v_horizon; end if;
 select week_row.value into v_horizon from jsonb_array_elements(v_base->'weekly') week_row(value) where (week_row.value->>'week')::integer=9;
 if (v_horizon->>'projectedClosingMinor')::bigint<>-450000 then raise exception 'Week 9 must include the vendor payment exactly once: %',v_horizon; end if;
 select monthly_row.value into v_monthly_first from jsonb_array_elements(v_base->'monthly') as monthly_row(value)
  where (monthly_row.value->>'periodStart')::date<=current_date+30 and (monthly_row.value->>'periodEnd')::date>=current_date+30;
 select monthly_row.value into v_monthly_second from jsonb_array_elements(v_base->'monthly') as monthly_row(value)
  where (monthly_row.value->>'periodStart')::date<=current_date+60 and (monthly_row.value->>'periodEnd')::date>=current_date+60;
 if v_monthly_first is null or v_monthly_second is null then
  raise exception 'Monthly forecast did not cover both scheduled cashflow dates: %, %',v_monthly_first,v_monthly_second;
 end if;
 if v_monthly_first->>'periodStart'=v_monthly_second->>'periodStart' then
  if (v_monthly_first->>'projectedClosingMinor')::bigint<>-450000 then
   raise exception 'A shared calendar month must include both dated cashflow groups exactly once: %',v_monthly_first;
  end if;
 else
  if (v_monthly_first->>'projectedClosingMinor')::bigint<>750000 then
   raise exception 'First calendar month must include the dated receipt and payroll only: %',v_monthly_first;
  end if;
  if (v_monthly_second->>'projectedClosingMinor')::bigint<>-450000 then
   raise exception 'Second calendar month must include the vendor payment exactly once: %',v_monthly_second;
  end if;
 end if;
 select scenario_row.value into v_stale from jsonb_array_elements(v_report->'scenarios') as scenario_row(value)
  where scenario_row.value->>'currency'='AAA' and scenario_row.value->>'scenario'='base';
 if (v_stale->>'positionAgeDays')::integer<=14 or v_stale->>'runwayDays' is not null then
  raise exception 'Stale cash position should suppress runway: %',v_stale;
 end if;
 if jsonb_array_length(v_report->'items')<>4 then raise exception 'Expected four scheduled cashflow items: %',v_report->'items'; end if;
end $batch40$;
reset role;
