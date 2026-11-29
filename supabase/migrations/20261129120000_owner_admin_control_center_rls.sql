-- Owner administration access hardening for the isolated Executive Visuals staging database.
-- No administrator is granted by this migration; owner bootstrap is a separate, verified operation.
begin;

alter table executive_visuals.platform_admins enable row level security;
drop policy if exists platform_admins_self_select on executive_visuals.platform_admins;
drop policy if exists platform_admins_require_aal2 on executive_visuals.platform_admins;
create policy platform_admins_self_select
  on executive_visuals.platform_admins
  for select
  to authenticated
  using ((select auth.uid()) = user_id);
create policy platform_admins_require_aal2
  on executive_visuals.platform_admins
  as restrictive
  for select
  to authenticated
  using ((select auth.jwt()->>'aal') = 'aal2');
grant select on executive_visuals.platform_admins to authenticated;
revoke insert, update, delete, truncate, references, trigger on executive_visuals.platform_admins from authenticated, anon;

alter table executive_visuals.financial_admin_audit enable row level security;
drop policy if exists financial_admin_audit_admin_select on executive_visuals.financial_admin_audit;
drop policy if exists financial_admin_audit_require_aal2 on executive_visuals.financial_admin_audit;
create policy financial_admin_audit_admin_select
  on executive_visuals.financial_admin_audit
  for select
  to authenticated
  using (
    exists (
      select 1
      from executive_visuals.platform_admins a
      where a.user_id = (select auth.uid())
        and a.role in ('owner', 'platform_admin', 'billing_admin')
    )
  );
create policy financial_admin_audit_require_aal2
  on executive_visuals.financial_admin_audit
  as restrictive
  for select
  to authenticated
  using ((select auth.jwt()->>'aal') = 'aal2');
grant select on executive_visuals.financial_admin_audit to authenticated;
revoke insert, update, delete, truncate, references, trigger on executive_visuals.financial_admin_audit from authenticated, anon;

commit;
