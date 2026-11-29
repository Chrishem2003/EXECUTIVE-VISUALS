-- Historical staging migration placeholder.
-- The original one-off owner-email bootstrap was superseded by
-- 20261129144255_secure_owner_identity_registry.sql, which stores the owner
-- identity in a private registry and grants ownership only after email
-- verification. Do not reintroduce a hard-coded owner email here.
select 1;
