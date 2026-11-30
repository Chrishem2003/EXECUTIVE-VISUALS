-- The API-backed artifact repository addresses the private application schema
-- through Accept-Profile and Content-Profile. Preserve public as the default
-- while exposing the explicitly scoped application schema to PostgREST.
ALTER ROLE authenticator SET pgrst.db_schemas = 'public, executive_visuals';
NOTIFY pgrst, 'reload config';
NOTIFY pgrst, 'reload schema';
