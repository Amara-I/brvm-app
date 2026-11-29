// Analyse Markdown minimale et sûre pour les réponses de BourseBot
// (gras, italique, liens, puces, listes numérotées). Aucun HTML n'est interprété.

export type InlineNode =
  | { kind: "text"; text: string }
  | { kind: "strong"; text: string }
  | { kind: "em"; text: string }
  | { kind: "link"; text: string; href: string; internal: boolean };

export type BlockNode =
  | { kind: "p"; lines: InlineNode[][] }
  | { kind: "ul"; items: InlineNode[][] }
  /** Liste numérotée (classement) ; `start` = premier numéro écrit. */
  | { kind: "ol"; items: InlineNode[][]; start: number };

/** Lien interne (`/chemin`) ou https externe ; tout le reste est refusé (texte brut). */
export function safeHref(raw: string): { href: string; internal: boolean } | null {
  const href = raw.trim();
  if (/^\/(?!\/)[^\s]*$/.test(href)) return { href, internal: true };
  try {
    const url = new URL(href);
    if (url.protocol === "https:") {
      if (url.hostname === "brwm-app.vercel.app") return { href: `${url.pathname}${url.search}${url.hash}` || "/", internal: true };
      return { href: url.toString(), internal: false };
    }
  } catch {
    /* lien invalide */
  }
  return null;
}

const INLINE = /\[([^\]\n]{1,200})\]\(([^)\s]{1,500})\)|\*\*([^*\n]{1,200})\*\*|(?<![\w*])[_*]([^_*\n]{1,200})[_*](?![\w*])/g;

export function parseInline(text: string): InlineNode[] {
  const out: InlineNode[] = [];
  let last = 0;
  for (const m of text.matchAll(INLINE)) {
    const index = m.index ?? 0;
    if (index > last) out.push({ kind: "text", text: text.slice(last, index) });
    if (m[1] != null && m[2] != null) {
      const safe = safeHref(m[2]);
      out.push(safe ? { kind: "link", text: m[1], ...safe } : { kind: "text", text: m[1] });
    } else if (m[3] != null) {
      out.push({ kind: "strong", text: m[3] });
    } else if (m[4] != null) {
      out.push({ kind: "em", text: m[4] });
    }
    last = index + m[0].length;
  }
  if (last < text.length) out.push({ kind: "text", text: text.slice(last) });
  return out;
}

export function parseMarkdown(source: string): BlockNode[] {
  const blocks: BlockNode[] = [];
  let para: InlineNode[][] = [];
  let list: InlineNode[][] = [];
  let ordered: number | null = null;
  const flushPara = () => {
    if (para.length) blocks.push({ kind: "p", lines: para });
    para = [];
  };
  const flushList = () => {
    if (list.length) blocks.push(ordered != null ? { kind: "ol", items: list, start: ordered } : { kind: "ul", items: list });
    list = [];
    ordered = null;
  };
  for (const rawLine of source.replace(/\r\n?/g, "\n").split("\n")) {
    const line = rawLine.trimEnd();
    const bullet = /^\s*(?:[-*•]|(\d{1,3})[.)])\s+(.*)$/.exec(line);
    if (!line.trim()) {
      flushPara();
      flushList();
    } else if (bullet) {
      flushPara();
      const number = bullet[1] != null ? Number(bullet[1]) : null;
      // Changement de type de liste (puces ↔ numéros) : nouvelle liste.
      if (list.length && (number != null) !== (ordered != null)) flushList();
      if (!list.length && number != null) ordered = number;
      list.push(parseInline(bullet[2]!));
    } else {
      flushList();
      // Les titres markdown éventuels deviennent du texte en gras.
      const heading = /^#{1,6}\s+(.*)$/.exec(line);
      para.push(heading ? [{ kind: "strong", text: heading[1]! }] : parseInline(line));
    }
  }
  flushPara();
  flushList();
  return blocks;
}
