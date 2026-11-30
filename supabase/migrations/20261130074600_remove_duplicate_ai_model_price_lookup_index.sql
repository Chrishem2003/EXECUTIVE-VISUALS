-- Remove a confirmed duplicate non-unique lookup index.
-- The retained index ai_model_price_catalog_current_lookup has the identical
-- btree key order and is used by the same current-price lookup path.
DROP INDEX IF EXISTS executive_visuals.ai_model_price_lookup_idx;
