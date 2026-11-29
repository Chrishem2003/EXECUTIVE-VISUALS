-- Expose the restricted admin schema namespace only to authenticated users.
-- Table grants remain limited to SELECT on platform_admins and financial_admin_audit;
-- both tables have AAL2 restrictive RLS policies from the preceding migration.
begin;
grant usage on schema executive_visuals to authenticated;
revoke create on schema executive_visuals from authenticated, anon;
commit;
