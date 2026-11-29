// Lecture du champ « directors » des fiches émetteur (texte Sikafinance).
// Le texte colle souvent les rôles sans séparateur, ex.
//   « Président du Conseil d’Administration : Birane WANEAdministrateur Directeur Général : Ehouman KASSI »
// On n'extrait que les noms précédés d'un libellé explicite « rôle : nom » (ou « nom (Président) »).
// Rien n'est deviné : sans libellé reconnu, le champ reste null (N/D à l'affichage).

export interface ParsedDirectors {
  /** Présidence du conseil (PCA), ou PDG quand la fonction est cumulée. */
  chairman: string | null;
  /** Direction générale (DG), ou PDG. */
  ceo: string | null;
}

type Role = "chairman" | "ceo" | "both" | "other";

// Libellés de rôle, du plus long au plus court (la première correspondance à une position l'emporte).
const ROLE_PATTERNS: Array<{ re: RegExp; role: Role }> = [
  { re: /Pr[ée]sident(?:e)?\s+Directeur\s+G[ée]n[ée]ral(?:e)?/giu, role: "both" },
  { re: /Pr[ée]sident(?:e)?\s+du\s+Conseil\s+(?:d['’]\s*)?Administrati(?:on|ve)/giu, role: "chairman" },
  { re: /Administrateur\s+Directeur\s+G[ée]n[ée]ral(?:e)?/giu, role: "ceo" },
  { re: /Directeur\s+G[ée]n[ée]ral\s+Adjoint|Directrice\s+G[ée]n[ée]rale\s+Adjointe/giu, role: "other" },
  { re: /Directeur\s+G[ée]n[ée]ral(?:e)?|Directrice\s+G[ée]n[ée]rale|Direction\s+G[ée]n[ée]rale/giu, role: "ceo" },
  { re: /\bPDG\b/gu, role: "both" },
  { re: /PCA/gu, role: "chairman" },
  { re: /DGA/gu, role: "other" },
  { re: /DG/gu, role: "ceo" },
  {
    re: /Administrateur|Secr[ée]taire\s+G[ée]n[ée]ral|Directeur\s+Financier|Directeur\s+[A-ZÉa-zé]+|Directrice\s+[A-ZÉa-zé]+|Group\s+Executive|Chairman|Managing\s+Director/giu,
    role: "other",
  },
];

interface Hit {
  start: number;
  end: number;
  role: Role;
}

function roleHits(text: string): Hit[] {
  const hits: Hit[] = [];
  for (const { re, role } of ROLE_PATTERNS) {
    re.lastIndex = 0;
    for (const m of text.matchAll(re)) {
      const start = m.index ?? 0;
      const end = start + m[0].length;
      if (hits.some((h) => start < h.end && end > h.start)) continue;
      hits.push({ start, end, role });
    }
  }
  return hits.sort((a, b) => a.start - b.start);
}

function cleanName(raw: string): string | null {
  const name = raw
    .replace(/^[\s:–—-]+/u, "")
    .replace(/^(?:Mr|M\.|Mme|Monsieur|Madame)\s+/u, "")
    .replace(/[\s,;:–—-]+$/u, "")
    .replace(/\s*\([^()]*\)$/u, "")
    .replace(/[\s,;:–—-]+$/u, "")
    .replace(/\s+/g, " ")
    .trim();
  // Un nom plausible : 2 à 60 caractères, au moins une lettre, pas de libellé résiduel.
  if (name.length < 2 || name.length > 60 || !/\p{L}/u.test(name)) return null;
  return name;
}

/** Nom qui suit « rôle [précision] : », jusqu'au rôle suivant. */
function nameAfter(text: string, hit: Hit, next: Hit | undefined): string | null {
  const rest = text.slice(hit.end, next ? next.start : text.length);
  // Le libellé peut porter une précision (« … Servair Abidjan : Mr Denis … ») : au plus 40 caractères avant « : ».
  const m = rest.match(/^([^:\n]{0,40}?):\s*(.+)$/su);
  if (!m) return null;
  // « PDG NSIA Groupe : … » désigne le groupe, pas l'émetteur coté.
  const precision = m[1]!.trim();
  if (/groupe|group|p[ôo]le/iu.test(precision) && !/^du\s+groupe$/iu.test(precision)) return null;
  return cleanName(m[2]!);
}

export function parseDirectors(directors: string | null | undefined): ParsedDirectors {
  const out: ParsedDirectors = { chairman: null, ceo: null };
  const text = (directors ?? "").replace(/\s+/g, " ").trim();
  if (!text) return out;

  const hits = roleHits(text);
  hits.forEach((hit, i) => {
    if (hit.role === "other") return;
    const name = nameAfter(text, hit, hits[i + 1]);
    if (!name) return;
    if ((hit.role === "chairman" || hit.role === "both") && !out.chairman) out.chairman = name;
    if ((hit.role === "ceo" || hit.role === "both") && !out.ceo) out.ceo = name;
  });

  // Forme « Nom (Président) » / « Nom (Directeur Général) ».
  if (!out.chairman) {
    const m = text.match(/([^()]{2,60}?)\s*\(\s*Pr[ée]sident(?:e)?\s*\)/u);
    const name = m ? cleanName(m[1]!.replace(/^.*\)\s*/u, "")) : null;
    if (name) out.chairman = name;
  }
  if (!out.ceo) {
    const m = text.match(/\)\s*([^()]{2,60}?)\s*\(\s*Directeur\s+G[ée]n[ée]ral\s*\)/u);
    const name = m ? cleanName(m[1]!) : null;
    if (name) out.ceo = name;
  }
  return out;
}
