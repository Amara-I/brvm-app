"use client";

// Formulaire d'ajout de position — étape 10 + horizon d'achat.

import { useState } from "react";
import { C } from "@/lib/theme/colors";
import { notifyPortfolioChanged } from "@/lib/api/portfolio-trades-client";
import EducationTermLink from "@/components/education/EducationTermLink";
import { useI18n } from "@/components/i18n/I18nProvider";
import { showPortfolioApiError } from "@/components/portfolio/portfolio-i18n";
import type { BuyHorizonCode } from "@/lib/calc/portfolio-advice";
import type { LiveMarketCode } from "@/lib/markets/registry";
import { MARKET_REGISTRY } from "@/lib/markets/registry";

/** Titres d'une place secondaire proposés à l'ajout (prix saisis dans la devise de la place). */
export interface AddHoldingPlace {
  exchange: LiveMarketCode;
  tickers: string[];
}

interface AddHoldingFormProps {
  portfolioId: string;
  tickers: string[];
  /** Places secondaires (NGX en ₦, GSE en GH₵…). Optionnel : sans elles, le formulaire reste BRVM seul. */
  places?: AddHoldingPlace[];
}

/** Valeur d'option d'une place secondaire : « GSE:ETI » (le ticker seul n'est pas unique entre places). */
const placeValue = (exchange: string, ticker: string) => `${exchange}:${ticker}`;

const inputStyle: React.CSSProperties = {
  background: C.bg,
  border: `1px solid ${C.border}`,
  borderRadius: 6,
  padding: "8px 10px",
  color: C.text,
  fontSize: "0.82rem",
  fontFamily: "inherit",
};

export default function AddHoldingForm({ portfolioId, tickers, places = [] }: AddHoldingFormProps) {
  const { t, labels } = useI18n();
  const [ticker, setTicker] = useState(tickers[0] ?? "");
  const [quantity, setQuantity] = useState("");
  const [avgBuyPrice, setAvgBuyPrice] = useState("");
  const [buyHorizon, setBuyHorizon] = useState<BuyHorizonCode>("MOYEN");
  // Valeur choisie : ticker BRVM nu, ou « PLACE:ticker » pour une place secondaire.
  const sep = ticker.indexOf(":");
  const exchange = sep > 0 ? (ticker.slice(0, sep) as LiveMarketCode) : null;
  const plainTicker = sep > 0 ? ticker.slice(sep + 1) : ticker;
  const currencyCode = exchange ? MARKET_REGISTRY[exchange].currency.code : "XOF";
  const priceLabel =
    currencyCode === "NGN"
      ? t("portfolio.holdings.pruPriceNgn")
      : currencyCode === "GHS"
        ? t("portfolio.holdings.pruPriceGhs")
        : t("portfolio.holdings.pruPrice");
  const isForeign = exchange != null;
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    const today = new Date().toISOString().slice(0, 10);
    const res = await fetch(`/api/portfolio/${portfolioId}/holdings`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        ticker: plainTicker,
        ...(exchange ? { exchange } : {}),
        quantity: Number(quantity),
        avgBuyPrice: Number(avgBuyPrice),
        buyDate: today,
        buyHorizon,
      }),
    });
    setLoading(false);
    if (!res.ok) {
      const json = await res.json().catch(() => null);
      setError(showPortfolioApiError(t, json?.error, t("portfolio.holdings.addFailed")));
      return;
    }
    setQuantity("");
    setAvgBuyPrice("");
    setBuyHorizon("MOYEN");
    notifyPortfolioChanged(portfolioId);
  }

  return (
    <form
      onSubmit={handleSubmit}
      style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "flex-end", marginTop: 12 }}
    >
      <div>
        <label style={{ display: "block", fontSize: "0.7rem", color: C.textDim, marginBottom: 4 }}>
          {t("portfolio.holdings.company")}
        </label>
        <select value={ticker} onChange={(e) => setTicker(e.target.value)} style={inputStyle}>
          {places.some((place) => place.tickers.length > 0) ? (
            <>
              <optgroup label="BRVM">
                {tickers.map((tk) => (
                  <option key={tk} value={tk}>
                    {tk}
                  </option>
                ))}
              </optgroup>
              {places
                .filter((place) => place.tickers.length > 0)
                .map((place) => (
                  <optgroup key={place.exchange} label={place.exchange}>
                    {place.tickers.map((tk) => (
                      <option key={placeValue(place.exchange, tk)} value={placeValue(place.exchange, tk)}>
                        {tk}
                      </option>
                    ))}
                  </optgroup>
                ))}
            </>
          ) : (
            tickers.map((tk) => (
              <option key={tk} value={tk}>
                {tk}
              </option>
            ))
          )}
        </select>
      </div>
      <div>
        <label style={{ display: "block", fontSize: "0.7rem", color: C.textDim, marginBottom: 4 }}>
          {t("portfolio.holdings.quantity")}
        </label>
        <input
          type="number"
          min={1}
          step="1"
          required
          value={quantity}
          onChange={(e) => setQuantity(e.target.value)}
          style={{ ...inputStyle, width: 90 }}
        />
      </div>
      <div>
        <label style={{ display: "block", fontSize: "0.7rem", color: C.textDim, marginBottom: 4 }}>
          <EducationTermLink slug="pru">{priceLabel}</EducationTermLink>
        </label>
        <input
          type="number"
          min={isForeign ? 0.01 : 1}
          step={isForeign ? "0.01" : "1"}
          required
          value={avgBuyPrice}
          onChange={(e) => setAvgBuyPrice(e.target.value)}
          style={{ ...inputStyle, width: 120 }}
        />
      </div>
      <div>
        <label style={{ display: "block", fontSize: "0.7rem", color: C.textDim, marginBottom: 4 }}>
          <EducationTermLink slug="horizon-d-achat">{t("portfolio.holdings.horizon")}</EducationTermLink>
        </label>
        <select
          value={buyHorizon}
          onChange={(e) => setBuyHorizon(e.target.value as BuyHorizonCode)}
          style={inputStyle}
          aria-label={t("portfolio.holdings.horizonAria")}
        >
          <option value="COURT">{labels.horizon("COURT", "full")}</option>
          <option value="MOYEN">{labels.horizon("MOYEN", "full")}</option>
          <option value="LONG">{labels.horizon("LONG", "full")}</option>
        </select>
      </div>
      <button
        type="submit"
        disabled={loading || !ticker}
        style={{
          background: C.green,
          color: "#080B12",
          border: "none",
          borderRadius: 6,
          padding: "9px 14px",
          fontWeight: 700,
          fontSize: "0.8rem",
          cursor: loading ? "not-allowed" : "pointer",
          opacity: loading ? 0.7 : 1,
        }}
      >
        {loading ? t("portfolio.holdings.adding") : t("portfolio.holdings.add")}
      </button>
      {error && (
        <div role="alert" style={{ color: C.red, fontSize: "0.78rem", width: "100%" }}>
          {error}
        </div>
      )}
    </form>
  );
}
