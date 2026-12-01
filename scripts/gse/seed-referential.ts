// Référentiel GSE (phase 1.1) — premier chargement des fiches de base.
//
//   npm run gse:seed                       # dry-run : liste + SQL sur la sortie
//   npm run gse:seed -- --out=/chemin       # dry-run + apply.sql / rollback.sql / verify.sql
//   GSE_SEED_CONFIRM=oui npm run gse:seed -- --apply   # écrit via Prisma (mode seed)
//
// Le dry-run ne se connecte PAS à la base : il lit gse.com.gh (2 pages + 1
// requête JSON, robots.txt et délai de 2 s respectés) et produit le SQL à
// relire. Chemin recommandé : appliquer apply.sql sur Supabase après accord.

import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { loadGseReferential } from "../../lib/ingestion/gse/load";
import { buildGseSeedSql } from "../../lib/ingestion/gse/seed-sql";
import { planGseCompany } from "../../lib/ingestion/run-gse-referential";

function arg(name: string): string | undefined {
  const hit = process.argv.find((item) => item.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : undefined;
}

async function main() {
  const apply = process.argv.includes("--apply");
  const out = arg("out");
  const loaded = await loadGseReferential();
  for (const w of loaded.warnings) console.warn(`⚠ ${w}`);
  if (!loaded.ok) {
    console.error("Référentiel GSE indisponible : rien à faire.");
    process.exitCode = 1;
    return;
  }
  const plans = loaded.securities.map((s) => planGseCompany(s));
  console.log(`Séance de référence : ${loaded.session} · ${plans.length} titres`);
  console.log(["TICKER", "COMPARTIMENT", "TYPE", "STATUT", "SECTEUR", "NOM"].join("\t"));
  for (const p of plans) {
    const m = p.profileMeta;
    console.log([p.ticker, m.board, m.instrumentType, m.listingStatus, p.sectorName, p.name].join("\t"));
  }
  if (loaded.notQuoted.length) console.log(`Listés sans cours (créés inactifs) : ${loaded.notQuoted.join(", ")}`);
  if (loaded.quotedOnly.length) console.log(`Cotés absents de la page des sociétés : ${loaded.quotedOnly.join(", ")}`);
  const unclassified = loaded.securities.filter((s) => !s.classified).map((s) => s.ticker);
  if (unclassified.length) console.log(`Non classés (secteur à revoir) : ${unclassified.join(", ")}`);

  const sql = buildGseSeedSql(plans, new Date().toISOString());
  if (out) {
    mkdirSync(out, { recursive: true });
    writeFileSync(join(out, "apply.sql"), sql.apply);
    writeFileSync(join(out, "rollback.sql"), sql.rollback);
    writeFileSync(join(out, "verify.sql"), sql.verify);
    writeFileSync(join(out, "referential.json"), JSON.stringify({ session: loaded.session, securities: loaded.securities }, null, 2));
    console.log(`SQL écrit dans ${out}`);
  } else if (!apply) {
    console.log(sql.apply);
  }

  if (!apply) return;
  if (process.env.GSE_SEED_CONFIRM !== "oui") {
    console.error("--apply refusé : définir GSE_SEED_CONFIRM=oui après relecture du dry-run.");
    process.exitCode = 1;
    return;
  }
  const { prisma } = await import("../../lib/prisma");
  const { upsertGseListings } = await import("../../lib/ingestion/run-gse-referential");
  const result = await upsertGseListings(prisma, loaded.securities, { mode: "seed" });
  console.log(`Créées : ${result.created.length} · mises à jour : ${result.updated.length}`);
  await prisma.$disconnect();
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exitCode = 1;
});
