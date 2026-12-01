// Référentiels partagés par les ingestions de places (pays, secteurs).
// Extrait de run-ngx-ingest.ts (même logique) pour la GSE et la BRVM.

import type { PrismaClient } from "@prisma/client";
import { sectorSlug } from "../ngx/names";

export interface CountryRef {
  code: string;
  name: string;
  flagEmoji: string;
}

export async function ensureCountry(db: Pick<PrismaClient, "country">, ref: CountryRef) {
  return db.country.upsert({
    where: { code: ref.code },
    update: {},
    create: { code: ref.code, name: ref.name, flagEmoji: ref.flagEmoji },
  });
}

/** Slug de secteur (règle NGX : minuscules, `&` → and, tirets). */
export const sectorSlugOf = sectorSlug;

/**
 * Secteur par slug puis par nom ; créé s'il n'existe pas.
 * `name` est utilisé tel quel (la NGX passe des libellés en majuscules).
 */
export async function ensureSectorNamed(db: Pick<PrismaClient, "sector">, name: string, fallbackSlug: string) {
  const label = name.trim().slice(0, 80);
  const slug = sectorSlugOf(label) || fallbackSlug;
  const bySlug = await db.sector.findUnique({ where: { slug } });
  if (bySlug) return bySlug;
  const byName = await db.sector.findUnique({ where: { name: label } });
  if (byName) return byName;
  return db.sector.create({ data: { name: label, slug } });
}
