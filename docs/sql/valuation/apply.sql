-- Score valorisation (Graham calibré) — paramètres en base.
-- PRÉPARÉ, NON APPLIQUÉ. À exécuter manuellement (SQL editor Supabase) après accord explicite.
-- Volontairement hors de prisma/migrations : le build Vercel lance `prisma migrate deploy`.
-- Le code fonctionne sans cette table (défauts de lib/valuation/config.ts).
-- Idempotent : rejouable sans effet de bord.

BEGIN;

CREATE TABLE IF NOT EXISTS public.valuation_config (
  scope       text        NOT NULL DEFAULT 'global',
  key         text        NOT NULL,
  value       jsonb       NOT NULL,
  version     integer     NOT NULL DEFAULT 1,
  is_active   boolean     NOT NULL DEFAULT true,
  note        text,
  updated_at  timestamptz NOT NULL DEFAULT now(),
  updated_by  text,
  CONSTRAINT valuation_config_pkey PRIMARY KEY (scope, key),
  CONSTRAINT valuation_config_key_check CHECK (
    key IN ('weights', 'thresholds', 'growth', 'calibration', 'guards', 'disabled_exchanges')
  )
);

CREATE TABLE IF NOT EXISTS public.valuation_config_audit (
  id          bigserial   PRIMARY KEY,
  scope       text        NOT NULL,
  key         text        NOT NULL,
  old_value   jsonb,
  new_value   jsonb,
  old_version integer,
  new_version integer,
  operation   text        NOT NULL,
  changed_at  timestamptz NOT NULL DEFAULT now(),
  changed_by  text
);

CREATE OR REPLACE FUNCTION public.valuation_config_audit_fn() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = public AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    INSERT INTO public.valuation_config_audit(scope, key, old_value, old_version, operation, changed_by)
    VALUES (OLD.scope, OLD.key, OLD.value, OLD.version, TG_OP, OLD.updated_by);
    RETURN OLD;
  END IF;
  NEW.updated_at := now();
  INSERT INTO public.valuation_config_audit(scope, key, old_value, new_value, old_version, new_version, operation, changed_by)
  VALUES (NEW.scope, NEW.key,
          CASE WHEN TG_OP = 'UPDATE' THEN OLD.value END, NEW.value,
          CASE WHEN TG_OP = 'UPDATE' THEN OLD.version END, NEW.version,
          TG_OP, NEW.updated_by);
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS valuation_config_audit_trg ON public.valuation_config;
CREATE TRIGGER valuation_config_audit_trg
  BEFORE INSERT OR UPDATE OR DELETE ON public.valuation_config
  FOR EACH ROW EXECUTE FUNCTION public.valuation_config_audit_fn();

-- Pas d'accès via l'API publique Supabase (le serveur Prisma reste propriétaire).
ALTER TABLE public.valuation_config ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.valuation_config_audit ENABLE ROW LEVEL SECURITY;

-- Valeurs initiales = défauts du code (décision Valdes : option A, 45/20/20/15, GSE indisponible).
INSERT INTO public.valuation_config (scope, key, value, version, note, updated_by) VALUES
  ('global', 'weights',     '{"valuation":0.45,"technical":0.20,"risk":0.20,"quality":0.15}', 1, 'Poids du Score valorisation', 'seed'),
  ('global', 'thresholds',  '{"strongUnder":0.80,"under":0.90,"fairMax":1.20,"overMax":1.50}', 1, 'Option A : cours / Graham', 'seed'),
  ('global', 'growth',      '{"capPercent":15,"referenceYieldPercent":{"BRVM":null,"NGX":null,"GSE":null}}', 1, 'Formule de croissance masquée tant que Y est null', 'seed'),
  ('global', 'calibration', '{"minPeers":6,"kMin":1,"kMax":1000}', 1, 'K = médiane PER×PBR du jour par groupe', 'seed'),
  ('global', 'guards',      '{"lossLookbackYears":5,"debtToEquityMaxPercent":150,"currentRatioMin":2,"roeMinPercent":null}', 1, 'Garde-fous défensifs', 'seed'),
  ('global', 'disabled_exchanges', '["GSE"]', 1, 'Places affichées « Valorisation indisponible »', 'seed')
ON CONFLICT (scope, key) DO NOTHING;

COMMIT;
