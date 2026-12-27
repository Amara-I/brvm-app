// Documents publiés deux fois par la GSE : la même publication est rangée sous
// /pressrelease/<slug>/ et sous /financial-statement/<slug>/ (audit N/D GSE, phase 6.1 :
// 287 doublons sur 2 388 documents). La fiche n'en garde qu'un, en préférant la page
// « financial-statement » quand elle existe. Les autres places ne sont pas touchées.

export interface DedupeDocument {
  url: string;
  title?: string | null;
}

const GSE_POST = /^https?:\/\/(?:www\.)?gse\.com\.gh\/(pressrelease|financial-statement)\/([^/?#]+)\/?/i;

/** Clé d'unicité d'un document GSE (slug de la publication), ou null si l'URL n'est pas reconnue. */
export function gseDocumentSlug(url: string): string | null {
  const m = GSE_POST.exec(url.trim());
  return m ? decodeURIComponent(m[2]!).toLowerCase() : null;
}

function isFinancialStatement(url: string): boolean {
  const m = GSE_POST.exec(url.trim());
  return m?.[1]?.toLowerCase() === "financial-statement";
}

/** Retire les doublons GSE en conservant l'ordre ; sans effet pour les autres places. */
export function dedupeMarketDocuments<T extends DedupeDocument>(market: string, documents: readonly T[]): T[] {
  if (market !== "GSE") return [...documents];
  const chosen = new Map<string, number>();
  const out: T[] = [];
  for (const doc of documents) {
    const slug = gseDocumentSlug(doc.url);
    if (!slug) {
      out.push(doc);
      continue;
    }
    const at = chosen.get(slug);
    if (at == null) {
      chosen.set(slug, out.length);
      out.push(doc);
      continue;
    }
    const kept = out[at]!;
    if (!isFinancialStatement(kept.url) && isFinancialStatement(doc.url)) out[at] = doc;
  }
  return out;
}
