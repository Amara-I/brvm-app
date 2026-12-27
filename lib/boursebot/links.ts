// Liens internes réels de la plateforme (chaque route existe sous app/ — vérifié par test).
import { companyHref } from "@/lib/search/routes";

export interface ModuleLink {
  key: string;
  href: string;
  fr: string;
  en: string;
  /** Ce que le module permet (jamais plus que ce qui existe). */
  scopeFr: string;
}

export const BOURSEBOT_MODULE_LINKS: readonly ModuleLink[] = [
  { key: "marche", href: "/marche", fr: "Marché BRVM", en: "BRVM market", scopeFr: "positions, scores et signaux ACHAT / CONSERVER / VENDRE, indices, capitalisation" },
  { key: "ngx", href: "/marches/ngx", fr: "Marché NGX", en: "NGX market", scopeFr: "vue d'ensemble NGX, scores et signaux" },
  { key: "gse", href: "/marches/gse", fr: "Marché GSE (Ghana)", en: "GSE market (Ghana)", scopeFr: "vue d'ensemble de la Bourse du Ghana (GH₵), scores et signaux" },
  { key: "screener", href: "/screener", fr: "Screener BRVM", en: "BRVM screener", scopeFr: "filtres Rentabilité, Dividendes, Croissance, Valorisation, Solidité" },
  { key: "screenerNgx", href: "/marches/ngx/screener", fr: "Screener NGX", en: "NGX screener", scopeFr: "filtres NGX" },
  { key: "screenerGse", href: "/marches/gse/screener", fr: "Screener GSE", en: "GSE screener", scopeFr: "filtres GSE" },
  { key: "graphes", href: "/graphes", fr: "Graphes", en: "Charts", scopeFr: "chandeliers, SMA/RSI/MACD, Fibonacci, mesure %, analyses sauvegardées" },
  { key: "societes", href: "/societes-cotees", fr: "Sociétés cotées BRVM", en: "BRVM listed companies", scopeFr: "annuaire des sociétés, accès aux fiches" },
  { key: "societesNgx", href: "/marches/ngx/societes", fr: "Sociétés cotées NGX", en: "NGX listed companies", scopeFr: "annuaire NGX" },
  { key: "societesGse", href: "/marches/gse/societes", fr: "Sociétés cotées GSE", en: "GSE listed companies", scopeFr: "annuaire GSE" },
  { key: "indices", href: "/indices", fr: "Indices BRVM", en: "BRVM indices", scopeFr: "liste et historique des indices" },
  { key: "portefeuille", href: "/portefeuille", fr: "Portefeuille", en: "Portfolio", scopeFr: "positions, plus-value latente, YTD, répartition sectorielle (comptes connectés)" },
  { key: "education", href: "/education", fr: "Éducation", en: "Education", scopeFr: "lexique de plus de 100 termes, guides BRVM et fiches Bourse du Ghana" },
  { key: "dividendes", href: "/calendrier-dividendes", fr: "Calendrier des dividendes BRVM", en: "BRVM dividend calendar", scopeFr: "échéances de détachement et de paiement" },
  { key: "dividendesNgx", href: "/marches/ngx/dividendes", fr: "Dividendes NGX", en: "NGX dividends", scopeFr: "dividendes NGX" },
  { key: "dividendesGse", href: "/marches/gse/dividendes", fr: "Dividendes GSE", en: "GSE dividends", scopeFr: "dividendes GSE (GH₵)" },
  { key: "outils", href: "/outils", fr: "Outils", en: "Tools", scopeFr: "export Excel du marché, calculette de position" },
  { key: "actualites", href: "/actualites", fr: "Actualités", en: "News", scopeFr: "actualités de marché collectées" },
  { key: "inscription", href: "/inscription", fr: "Créer un compte", en: "Create an account", scopeFr: "compte gratuit : scores, signaux, historique complet" },
  { key: "connexion", href: "/connexion", fr: "Se connecter", en: "Sign in", scopeFr: "connexion" },
] as const;

/** Lien de fiche société (BRVM `/actions/X`, autres places `/marches/{code}/actions/X`). */
export function companyLink(ticker: string, exchange: string): string {
  return companyHref({ ticker, exchange });
}

export function moduleLinksForPrompt(): string {
  return BOURSEBOT_MODULE_LINKS.map((m) => `- [${m.fr}](${m.href}) — ${m.scopeFr}`).join("\n");
}
