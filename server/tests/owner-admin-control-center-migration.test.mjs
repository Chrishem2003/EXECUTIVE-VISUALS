import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
const sql=readFileSync(new URL("../../supabase/migrations/20261129120000_owner_admin_control_center_rls.sql",import.meta.url),"utf8").toLowerCase();
const schemaSql=readFileSync(new URL("../../supabase/migrations/20261129123000_owner_admin_schema_usage.sql",import.meta.url),"utf8").toLowerCase();

const securityLedgerSql=readFileSync(new URL("../../supabase/migrations/20261129130000_owner_security_event_ledger.sql",import.meta.url),"utf8").toLowerCase();
const ownerOnlySql=readFileSync(new URL("../../supabase/migrations/20261129133000_owner_only_admin_rls.sql",import.meta.url),"utf8").toLowerCase();
test("owner admin RLS migration makes self-role visibility AAL2-only and read-only",()=>{
 assert.match(sql,/create policy platform_admins_self_select[\s\S]*?for select[\s\S]*?auth\.uid/);
 assert.match(sql,/create policy platform_admins_self_select[\s\S]*?role = 'owner'/);
 assert.match(sql,/create policy platform_admins_require_aal2[\s\S]*?as restrictive[\s\S]*?auth\.jwt\(\)->>'aal'[\s\S]*?aal2/);
 assert.match(sql,/grant select on executive_visuals\.platform_admins to authenticated/);
 assert.match(sql,/revoke insert, update, delete, truncate, references, trigger on executive_visuals\.platform_admins from authenticated, anon/);
});
test("financial administrator audit reads require the owner role and AAL2",()=>{
 assert.match(sql,/create policy financial_admin_audit_admin_select[\s\S]*?platform_admins[\s\S]*?role = 'owner'/);
 assert.match(sql,/create policy financial_admin_audit_require_aal2[\s\S]*?as restrictive[\s\S]*?aal2/);
 assert.match(sql,/grant select on executive_visuals\.financial_admin_audit to authenticated/);
 assert.match(sql,/revoke insert, update, delete, truncate, references, trigger on executive_visuals\.financial_admin_audit from authenticated, anon/);
});
test("migration does not grant an administrator identity or embed an owner email",()=>{
 assert.doesNotMatch(sql,/insert into executive_visuals\.platform_admins/);
 assert.doesNotMatch(sql,/chrishem242@gmail\.com/);
});

test("admin schema usage does not create a broad table-access grant",()=>{
 assert.match(schemaSql,/grant usage on schema executive_visuals to authenticated/);
 assert.match(schemaSql,/revoke create on schema executive_visuals from authenticated, anon/);
 assert.doesNotMatch(schemaSql,/grant all|grant select on all tables|grant usage on schema executive_visuals to anon/);
});

test("owner security event ledger is append-only and visible only to AAL2 owner",()=>{
 assert.match(securityLedgerSql,/create table if not exists executive_visuals\.owner_security_events/);
 assert.match(securityLedgerSql,/create policy owner_security_events_owner_select[\s\S]*?role='owner'/);
 assert.match(securityLedgerSql,/create policy owner_security_events_require_aal2[\s\S]*?as restrictive[\s\S]*?aal2/);
 assert.match(securityLedgerSql,/before update or delete on executive_visuals\.owner_security_events/);
 assert.match(securityLedgerSql,/revoke insert, update, delete, truncate, references, trigger on executive_visuals\.owner_security_events from authenticated, anon/);
});

test("follow-up RLS migration removes delegated admin database reads",()=>{
 assert.match(ownerOnlySql,/create policy platform_admins_owner_select[\s\S]*?role = 'owner'/);
 assert.match(ownerOnlySql,/create policy financial_admin_audit_owner_select[\s\S]*?role = 'owner'/);
 assert.doesNotMatch(ownerOnlySql,/role\\s*=\\s*'(?:platform_admin|billing_admin)'|role\\s+in\\s*\\([^)]*(?:platform_admin|billing_admin)/);
});
