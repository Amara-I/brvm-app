-- Vérifications en lecture seule après apply.sql (ou après rollback.sql : tables absentes).
SELECT to_regclass('public.valuation_config') AS config_table,
       to_regclass('public.valuation_config_audit') AS audit_table;

SELECT scope, key, value, version, is_active, updated_at
FROM public.valuation_config ORDER BY scope, key;           -- attendu : 6 lignes « global »

SELECT key, (value->>'valuation')::numeric + (value->>'technical')::numeric
          + (value->>'risk')::numeric + (value->>'quality')::numeric AS weight_sum
FROM public.valuation_config WHERE key = 'weights';          -- attendu : 1.00

SELECT relname, relrowsecurity FROM pg_class
WHERE relname IN ('valuation_config', 'valuation_config_audit'); -- attendu : true / true

SELECT count(*) AS audit_rows FROM public.valuation_config_audit; -- attendu : 6 (INSERT du seed)
