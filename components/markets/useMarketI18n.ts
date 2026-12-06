"use client";

// `useI18n` d'une place secondaire : les clés `ngx.*` lisent d'abord les textes
// propres à la place (`gse.*`), voir lib/markets/secondary-market.ts.

import { useMemo } from "react";
import { useI18n } from "@/components/i18n/I18nProvider";
import type { I18nApi } from "@/lib/i18n/create-i18n";
import { scopeMarketT, type SecondaryMarketCode } from "@/lib/markets/secondary-market";

export function useMarketI18n(market: SecondaryMarketCode): I18nApi {
  const i18n = useI18n();
  return useMemo(() => ({ ...i18n, t: scopeMarketT(i18n.t, i18n.messages, market) }), [i18n, market]);
}
