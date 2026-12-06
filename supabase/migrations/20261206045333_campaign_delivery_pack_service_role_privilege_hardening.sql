-- Restrict service_role to append-only campaign delivery history.
-- The service_role can bypass RLS, so table grants must enforce the append-only boundary too.
revoke update, delete, truncate, references, trigger
  on table executive_visuals.campaign_delivery_packs
  from service_role;
grant select, insert
  on table executive_visuals.campaign_delivery_packs
  to service_role;
