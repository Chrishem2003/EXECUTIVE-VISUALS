-- Tighten direct database read policies to the verified owner role only.
begin;
drop policy if exists platform_admins_self_select on executive_visuals.platform_admins;
create policy platform_admins_owner_select
  on executive_visuals.platform_admins
  for select
  to authenticated
  using ((select auth.uid()) = user_id and role = 'owner');

drop policy if exists financial_admin_audit_admin_select on executive_visuals.financial_admin_audit;
create policy financial_admin_audit_owner_select
  on executive_visuals.financial_admin_audit
  for select
  to authenticated
  using (
    exists (
      select 1
      from executive_visuals.platform_admins a
      where a.user_id = (select auth.uid())
        and a.role = 'owner'
    )
  );
commit;
