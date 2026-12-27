"use client";

// Sélecteur de place pour Simulation et Taille de position (décision : ouvrir ces outils
// à toutes les places). BRVM en FCFA, NGX en naira, GSE en cédis. Style sombre / doré commun.
import { C } from "@/lib/theme/colors";
import { MARKET_REGISTRY, type LiveMarketCode } from "@/lib/markets/registry";
import { useI18n } from "@/components/i18n/I18nProvider";

export default function MarketCurrencyPicker({
  markets,
  value,
  onChange,
  label,
}: {
  markets: readonly LiveMarketCode[];
  value: LiveMarketCode;
  onChange: (next: LiveMarketCode) => void;
  label: string;
}) {
  const { locale } = useI18n();
  void locale;
  return (
    <div
      role="radiogroup"
      aria-label={label}
      data-testid="tools-market-picker"
      style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center", marginBottom: 16 }}
    >
      <span style={{ color: C.textDim, fontSize: "var(--fs-body-sm)", fontWeight: 600 }}>{label}</span>
      {markets.map((code) => {
        const m = MARKET_REGISTRY[code];
        const active = code === value;
        return (
          <button
            key={code}
            type="button"
            role="radio"
            aria-checked={active}
            data-market={code}
            onClick={() => onChange(code)}
            style={{
              cursor: "pointer",
              borderRadius: 999,
              padding: "6px 14px",
              fontWeight: 700,
              fontSize: "var(--fs-body-sm)",
              border: "1px solid " + (active ? C.gold : C.border),
              background: active ? C.gold : C.panel,
              color: active ? "#080B12" : C.text,
            }}
          >
            {m.flag ? m.flag + " " : ""}
            {m.label} · {m.currency.symbol}
          </button>
        );
      })}
    </div>
  );
}

/** Lit ?marche=ngx|gse|brvm (insensible à la casse), sinon null. */
export function marketFromQuery(raw: string | null | undefined, allowed: readonly LiveMarketCode[]): LiveMarketCode | null {
  const v = String(raw ?? "").trim().toUpperCase();
  return (allowed as readonly string[]).includes(v) ? (v as LiveMarketCode) : null;
}
