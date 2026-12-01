// Protocole wpDataTables (DataTables « server-side ») de gse.com.gh.
//
// Une table se lit en POST formulaire sur `admin-ajax.php?action=get_wdtable&table_id=N`
// avec le jeton `wdtNonce` publié dans la page qui l'affiche
// (`<input id="wdtNonceFrontendEdit_N" value="…">`). Sans jeton, le serveur
// répond 200 avec un corps vide. Le jeton est public et change régulièrement :
// on le relit à chaque run, il n'est jamais stocké.

export interface WdtPage {
  recordsTotal: number;
  recordsFiltered: number;
  rows: string[][];
}

/** Jeton `wdtNonce` d'une table dans le HTML d'une page, ou null. */
export function extractWdtNonce(html: string, tableId: number): string | null {
  const re = new RegExp(`id="wdtNonceFrontendEdit_${tableId}"[^>]*value="([^"]+)"`);
  const direct = re.exec(html)?.[1];
  if (direct) return direct;
  const alt = new RegExp(`name="wdtNonceFrontendEdit_${tableId}"[^>]*value="([^"]+)"`).exec(html)?.[1];
  return alt ?? null;
}

export interface WdtRequest {
  nonce: string;
  columns: number;
  start?: number;
  length?: number;
  /** Colonne de tri (0-based) ; GSE trie la table 39 par date décroissante (colonne 1). */
  orderColumn?: number;
  orderDir?: "asc" | "desc";
  draw?: number;
}

/** Corps `application/x-www-form-urlencoded` d'une requête DataTables. */
export function buildWdtForm(req: WdtRequest): Record<string, string> {
  const form: Record<string, string> = {
    draw: String(req.draw ?? 1),
    start: String(req.start ?? 0),
    length: String(req.length ?? 100),
    "search[value]": "",
    "search[regex]": "false",
    "order[0][column]": String(req.orderColumn ?? 1),
    "order[0][dir]": req.orderDir ?? "desc",
    wdtNonce: req.nonce,
  };
  for (let c = 0; c < req.columns; c++) {
    form[`columns[${c}][data]`] = String(c);
    form[`columns[${c}][searchable]`] = "true";
    form[`columns[${c}][orderable]`] = "true";
    form[`columns[${c}][search][value]`] = "";
    form[`columns[${c}][search][regex]`] = "false";
  }
  return form;
}

function toInt(value: unknown): number {
  const n = typeof value === "number" ? value : Number.parseInt(String(value ?? ""), 10);
  return Number.isFinite(n) ? n : 0;
}

/** Valide la forme d'une réponse DataTables ; null si inattendue (jeton expiré, page d'erreur…). */
export function parseWdtPayload(payload: unknown, expectedColumns?: number): WdtPage | null {
  if (!payload || typeof payload !== "object") return null;
  const body = payload as Record<string, unknown>;
  if (!Array.isArray(body.data)) return null;
  const rows: string[][] = [];
  for (const row of body.data) {
    if (!Array.isArray(row)) return null;
    if (expectedColumns != null && row.length < expectedColumns) return null;
    rows.push(row.map((cell) => (cell == null ? "" : String(cell))));
  }
  return { recordsTotal: toInt(body.recordsTotal), recordsFiltered: toInt(body.recordsFiltered), rows };
}
