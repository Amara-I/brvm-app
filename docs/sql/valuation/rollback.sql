-- Retour arrière complet de apply.sql. Le code revient automatiquement aux défauts.
BEGIN;
DROP TRIGGER IF EXISTS valuation_config_audit_trg ON public.valuation_config;
DROP FUNCTION IF EXISTS public.valuation_config_audit_fn();
DROP TABLE IF EXISTS public.valuation_config_audit;
DROP TABLE IF EXISTS public.valuation_config;
COMMIT;
