-- Expose only the restricted admin schema namespace to authenticated users.
begin;
grant usage on schema executive_visuals to authenticated;
revoke create on schema executive_visuals from authenticated, anon;
commit;
