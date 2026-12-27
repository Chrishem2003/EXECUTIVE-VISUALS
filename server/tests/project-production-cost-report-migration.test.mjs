import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";

const migrationUrl=new URL("../../supabase/migrations/20261226120000_project_production_cost_intelligence_batch391.sql",import.meta.url);

test("project production cost report is read-only, owner-scoped and period-bounded",async()=>{
 const sql=await readFile(migrationUrl,"utf8");
 assert.match(sql,/create or replace function executive_visuals\.get_project_production_cost_report/);
 assert.match(sql,/from projects where id=p_project_id and owner_id=p_owner_id and archived_at is null/);
 assert.match(sql,/p_period_end-p_period_start>=93/);
 assert.match(sql,/p_period_end<p_period_start/);
 assert.match(sql,/e\.owner_id=p_owner_id and e\.project_id=p_project_id/);
 assert.match(sql,/e\.occurred_at>=p_period_start::timestamptz/);
 assert.match(sql,/e\.occurred_at<\(p_period_end \+ 1\)::timestamptz/);
 assert.match(sql,/'ownerId',owner_id/);
 assert.match(sql,/from project_credit_pool_reservations r\s+where r\.project_id=p_project_id and r\.created_at>=p_period_start::timestamptz\s+and r\.created_at<\(p_period_end \+ 1\)::timestamptz/);
 assert.match(sql,/from video_generation_cost_ledger v\s+where v\.project_id=p_project_id and v\.owner_id=p_owner_id\s+and v\.created_at>=p_period_start::timestamptz\s+and v\.created_at<\(p_period_end \+ 1\)::timestamptz/);
 assert.match(sql,/sum\(actual_amount\)/);
 assert.match(sql,/Settled video-generation ledger actual amounts are shown as a separate evidence source/);
 assert.match(sql,/group by provider,requested_model,operation,currency,cost_basis/);
 assert.match(sql,/group by currency,cost_basis/);
 assert.match(sql,/limit 5000/);
 assert.match(sql,/Provider-reported cost is not invoice-confirmed/);
 assert.match(sql,/Unpriced usage is counted but never assigned an invented amount/);
 assert.match(sql,/grant execute on function executive_visuals\.get_project_production_cost_report\(uuid,uuid,date,date\) to service_role/);
 assert.match(sql,/revoke all on function executive_visuals\.get_project_production_cost_report\(uuid,uuid,date,date\) from public,anon,authenticated/);
});

test("production cost report does not mutate ledger, credit or invoice evidence",async()=>{
 const sql=await readFile(migrationUrl,"utf8");
 assert.doesNotMatch(sql,/\b(insert into|update|delete from)\s+(ai_usage_cost_events|project_credit_pool_reservations|project_credit_pool_ledger|ai_provider_invoice_lines)/i);
 assert.doesNotMatch(sql,/update\s+project_credit_pool/i);
 assert.doesNotMatch(sql,/perform\s+.*(reserve|settle|refund)/i);
});
