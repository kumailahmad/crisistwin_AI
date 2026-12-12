/**
 * Tiny, safe markdown subset for AI chat replies: paragraphs, "-"/"*"/"•" bullets,
 * numbered lists, headings (shown as bold lines), **bold** and *italic*.
 * Produces plain data; the React component renders it as text nodes, never as HTML.
 */
export type Inline = { text: string; bold?: boolean; italic?: boolean };
export type MdBlock =
  | { kind: "p"; lines: Inline[][] }
  | { kind: "h"; content: Inline[] }
  | { kind: "ul"; items: Inline[][] }
  | { kind: "ol"; items: Inline[][]; start: number };

export function parseInline(src: string): Inline[] {
  const out: Inline[] = [];
  const re = /\*\*(.+?)\*\*|__(.+?)__|(?<![*\w])\*(?!\s)([^*\n]+?)\*(?!\w)/g;
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(src))) {
    if (m.index > last) out.push({ text: src.slice(last, m.index) });
    if (m[1] !== undefined || m[2] !== undefined) out.push({ text: (m[1] ?? m[2]) as string, bold: true });
    else out.push({ text: m[3], italic: true });
    last = m.index + m[0].length;
  }
  if (last < src.length) out.push({ text: src.slice(last) });
  // Strip stray markers the model left unbalanced, and inline code ticks.
  return out.map((p) => ({ ...p, text: p.text.replace(/\*\*/g, "").replace(/`/g, "") })).filter((p) => p.text.length > 0);
}

const UL = /^\s*(?:[-*•]|•)\s+(.*)$/;
const OL = /^\s*(\d{1,2})[.)]\s+(.*)$/;
const H = /^\s{0,3}#{1,6}\s+(.*?)\s*#*\s*$/;
const RULE = /^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/;

export function parseSimpleMarkdown(src: string): MdBlock[] {
  const blocks: MdBlock[] = [];
  const push = (b: MdBlock) => blocks.push(b);
  const last = () => blocks[blocks.length - 1];
  let paraOpen = false;

  for (const raw of src.replace(/\r\n?/g, "\n").split("\n")) {
    const line = raw.trimEnd();
    if (!line.trim() || RULE.test(line)) {
      paraOpen = false;
      continue;
    }
    let m: RegExpMatchArray | null;
    if ((m = line.match(H))) {
      push({ kind: "h", content: parseInline(m[1]) });
      paraOpen = false;
    } else if ((m = line.match(UL))) {
      const prev = last();
      if (prev?.kind === "ul") prev.items.push(parseInline(m[1]));
      else push({ kind: "ul", items: [parseInline(m[1])] });
      paraOpen = false;
    } else if ((m = line.match(OL))) {
      const prev = last();
      if (prev?.kind === "ol") prev.items.push(parseInline(m[2]));
      else push({ kind: "ol", items: [parseInline(m[2])], start: Number(m[1]) });
      paraOpen = false;
    } else {
      const prev = last();
      const text = parseInline(line.replace(/^>\s?/, ""));
      if (paraOpen && prev?.kind === "p") prev.lines.push(text);
      else push({ kind: "p", lines: [text] });
      paraOpen = true;
    }
  }
  return blocks;
}
