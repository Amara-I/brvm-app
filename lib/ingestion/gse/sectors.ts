// Classement des titres GSE (curaté, revu le 01/12/2026).
//
// La GSE ne publie pas de secteur dans ses tables JSON ; ses rapports
// mensuels regroupent les titres par « secteur de négoce » (Finance,
// Distribution, Manufacturing, Mining, Food & Beverage, IT, Agriculture, ETF…).
// On garde ce libellé dans `profileMeta.gseSector` et on range la société
// dans la taxonomie anglaise déjà utilisée pour la NGX (lignes `sectors`
// existantes : aucune création de secteur). Un titre inconnu passe en
// « non classé » et la veille de liste le signale.
//
// `domicile` = pays d'incorporation quand il diffère du Ghana (titres
// étrangers cotés en GH₵) ; `country_id` reste GH (pays de cotation).

export type GseAppSector =
  | "AGRICULTURE"
  | "CONSUMER GOODS"
  | "FINANCIAL SERVICES"
  | "HEALTHCARE"
  | "ICT"
  | "INDUSTRIAL GOODS"
  | "INVESTMENT"
  | "NATURAL RESOURCES"
  | "OIL AND GAS"
  | "SERVICES"
  | "UNCLASSIFIED";

export interface GseClassification {
  gseSector: string;
  appSector: GseAppSector;
  /** ISO 3166-1 alpha-2 si différent de GH. */
  domicile?: string;
}

export const GSE_UNCLASSIFIED: GseClassification = { gseSector: "UNCLASSIFIED", appSector: "UNCLASSIFIED" };

export const GSE_CLASSIFICATION: Readonly<Record<string, GseClassification>> = {
  // Finance
  ACCESS: { gseSector: "FINANCE", appSector: "FINANCIAL SERVICES" },
  ADB: { gseSector: "FINANCE", appSector: "FINANCIAL SERVICES" },
  CAL: { gseSector: "FINANCE", appSector: "FINANCIAL SERVICES" },
  EGH: { gseSector: "FINANCE", appSector: "FINANCIAL SERVICES" },
  EGL: { gseSector: "FINANCE", appSector: "FINANCIAL SERVICES" },
  ETI: { gseSector: "FINANCE", appSector: "FINANCIAL SERVICES", domicile: "TG" },
  FAB: { gseSector: "FINANCE", appSector: "FINANCIAL SERVICES" },
  GCB: { gseSector: "FINANCE", appSector: "FINANCIAL SERVICES" },
  MAC: { gseSector: "FINANCE", appSector: "FINANCIAL SERVICES" },
  RBGH: { gseSector: "FINANCE", appSector: "FINANCIAL SERVICES" },
  SCB: { gseSector: "FINANCE", appSector: "FINANCIAL SERVICES" },
  SCBPREF: { gseSector: "FINANCE", appSector: "FINANCIAL SERVICES" },
  SIC: { gseSector: "FINANCE", appSector: "FINANCIAL SERVICES" },
  SOGEGH: { gseSector: "FINANCE", appSector: "FINANCIAL SERVICES" },
  TBL: { gseSector: "FINANCE", appSector: "FINANCIAL SERVICES", domicile: "GM" },
  // Mines
  AGA: { gseSector: "MINING", appSector: "NATURAL RESOURCES", domicile: "GB" },
  AADS: { gseSector: "MINING", appSector: "NATURAL RESOURCES", domicile: "GB" },
  ASG: { gseSector: "MINING", appSector: "NATURAL RESOURCES", domicile: "CA" },
  ALLGH: { gseSector: "MINING", appSector: "NATURAL RESOURCES", domicile: "AU" },
  // Pétrole et distribution de carburants
  GOIL: { gseSector: "DISTRIBUTION", appSector: "OIL AND GAS" },
  TOTAL: { gseSector: "DISTRIBUTION", appSector: "OIL AND GAS" },
  ZEN: { gseSector: "DISTRIBUTION", appSector: "OIL AND GAS" },
  TLW: { gseSector: "OIL AND GAS", appSector: "OIL AND GAS", domicile: "GB" },
  // Agriculture et négoce agricole
  BOPP: { gseSector: "AGRICULTURE", appSector: "AGRICULTURE" },
  PBC: { gseSector: "DISTRIBUTION", appSector: "AGRICULTURE" },
  // Agroalimentaire, boissons, biens de consommation
  CPC: { gseSector: "MANUFACTURING", appSector: "CONSUMER GOODS" },
  FML: { gseSector: "FOOD AND BEVERAGE", appSector: "CONSUMER GOODS" },
  GGBL: { gseSector: "FOOD AND BEVERAGE", appSector: "CONSUMER GOODS" },
  KASA: { gseSector: "FOOD AND BEVERAGE", appSector: "CONSUMER GOODS" },
  UNIL: { gseSector: "MANUFACTURING", appSector: "CONSUMER GOODS" },
  SAMBA: { gseSector: "FOOD AND BEVERAGE", appSector: "CONSUMER GOODS" },
  HORDS: { gseSector: "MANUFACTURING", appSector: "CONSUMER GOODS" },
  // Industrie
  ALW: { gseSector: "MANUFACTURING", appSector: "INDUSTRIAL GOODS" },
  SWL: { gseSector: "MANUFACTURING", appSector: "INDUSTRIAL GOODS" },
  // Santé
  DASPHARMA: { gseSector: "MANUFACTURING", appSector: "HEALTHCARE" },
  IIL: { gseSector: "MANUFACTURING", appSector: "HEALTHCARE" },
  // TIC
  CLYD: { gseSector: "IT", appSector: "ICT" },
  MTNGH: { gseSector: "TELECOMMUNICATIONS", appSector: "ICT" },
  // Services
  CMLT: { gseSector: "MANUFACTURING", appSector: "SERVICES" },
  DIGICUT: { gseSector: "SERVICES", appSector: "SERVICES" },
  MMH: { gseSector: "EDUCATION", appSector: "SERVICES" },
  // ETF (affiché au niveau des indices)
  GLD: { gseSector: "ETF", appSector: "INVESTMENT", domicile: "ZA" },
};

export function classifyGseTicker(ticker: string): { classification: GseClassification; known: boolean } {
  const hit = GSE_CLASSIFICATION[ticker.toUpperCase()];
  return hit ? { classification: hit, known: true } : { classification: GSE_UNCLASSIFIED, known: false };
}

/** Slug de la ligne `sectors` correspondante (même règle que la NGX). */
export function gseSectorSlug(sector: GseAppSector): string {
  // Même règle que `sectorSlug` (lib/ingestion/ngx/names.ts).
  return sector
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}
