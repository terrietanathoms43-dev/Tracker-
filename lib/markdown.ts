// A small Markdown reader for what people type on a task (2026-12-05): its description and its comments render as
// formatted text, and a title shows without the marks. Pure and dependency-free. It produces a tree that
// components/markdown.tsx draws as React elements, so no HTML is ever parsed or injected: raw HTML in the text stays
// text, and a link renders only when it is http(s), mailto or a path inside the app.
//
// What it reads: paragraphs (a single newline is a line break, as the plain text always showed it), headings (#),
// bullet and numbered lists (with [ ] / [x] boxes), quotes (>), fenced code (```), rules (---), and inline **bold**,
// *italic* / _italic_, ~~struck~~, `code`, [text](url), bare http(s) links and /tasks/<id> paths.

export type Inline =
  | { t: "text"; text: string }
  | { t: "code"; text: string }
  | { t: "strong" | "em" | "del"; children: Inline[] }
  | { t: "link"; href: string; children: Inline[] }
  | { t: "img"; href: string; alt: string };

export type ListItem = { checked: boolean | null; children: Inline[] };

export type Block =
  | { t: "p"; lines: Inline[][] }
  | { t: "h"; level: 1 | 2 | 3; children: Inline[] }
  | { t: "ul" | "ol"; items: ListItem[]; start: number }
  | { t: "quote"; blocks: Block[] }
  | { t: "code"; text: string }
  | { t: "hr" };

/** A link target worth following: web and mail addresses, and paths inside the app (never "//elsewhere" or javascript:). */
export function safeHref(raw: string): string | null {
  const href = raw.trim();
  if (/^\/(?!\/)/u.test(href)) return href;
  return /^(https?:\/\/|mailto:)/iu.test(href) ? href : null;
}

// One pass over a line's inline marks, longest-standing first: code spans, links, bare addresses, then the emphasis.
const INLINE =
  /(`+)([^`\n]|[^`\n][\s\S]*?[^`])\1(?!`)|!\[([^\]\n]*)\]\(([^)\s]+)\)|\[([^\]\n]+)\]\(([^)\s]+)\)|(https?:\/\/[^\s<]*[^\s<.,:;"')\]!?])|(?<![\w/])(\/tasks\/[A-Za-z0-9_-]+)|\*\*(?!\s)([\s\S]+?)(?<!\s)\*\*|__(?!\s)([\s\S]+?)(?<!\s)__|~~(?!\s)([\s\S]+?)(?<!\s)~~|\*(?![\s*])([\s\S]+?)(?<![\s*])\*|(?<![\w])_(?![\s_])([\s\S]+?)(?<![\s_])_(?!\w)/gu;

/** The inline marks of one stretch of text. */
export function parseInline(text: string): Inline[] {
  const out: Inline[] = [];
  const push = (node: Inline) => {
    const last = out.at(-1);
    if (node.t === "text" && last?.t === "text") last.text += node.text;
    else if (node.t !== "text" || node.text !== "") out.push(node);
  };
  let at = 0;
  for (const match of text.matchAll(INLINE)) {
    push({ t: "text", text: text.slice(at, match.index) });
    at = match.index + match[0].length;
    const [whole, , code, imgAlt, imgSrc, linkText, linkHref, bare, taskPath, strong, strong2, del, em, em2] = match;
    if (code !== undefined) push({ t: "code", text: code });
    else if (imgAlt !== undefined && imgSrc !== undefined) {
      const href = safeHref(imgSrc);
      if (href) push({ t: "img", href, alt: imgAlt });
      else push({ t: "text", text: whole });
    } else if (linkText !== undefined && linkHref !== undefined) {
      const href = safeHref(linkHref);
      if (href) push({ t: "link", href, children: parseInline(linkText) });
      else push({ t: "text", text: whole });
    } else if (bare !== undefined) push({ t: "link", href: bare, children: [{ t: "text", text: bare }] });
    else if (taskPath !== undefined)
      push({
        t: "link",
        href: taskPath,
        children: [{ t: "text", text: taskPath }],
      });
    else if (strong !== undefined || strong2 !== undefined) push({ t: "strong", children: parseInline(strong ?? strong2 ?? "") });
    else if (del !== undefined) push({ t: "del", children: parseInline(del) });
    else push({ t: "em", children: parseInline(em ?? em2 ?? "") });
  }
  push({ t: "text", text: text.slice(at) });
  return out;
}

const FENCE = /^\s*(```|~~~)/u;
const HEADING = /^\s{0,3}(#{1,6})\s+(.*?)\s*#*\s*$/u;
const RULE = /^\s{0,3}([-*_])(\s*\1){2,}\s*$/u;
const QUOTE = /^\s{0,3}>\s?/u;
const BULLET = /^\s*[-*+•]\s+(.*)$/u;
const NUMBERED = /^\s*(\d{1,9})[.)]\s+(.*)$/u;
const BOX = /^\[([ xX])\]\s+(.*)$/u;

function listItem(text: string): ListItem {
  const box = BOX.exec(text);
  return box ? { checked: box[1] !== " ", children: parseInline(box[2]) } : { checked: null, children: parseInline(text) };
}

/** The blocks of a whole text. */
export function parseMarkdown(text: string): Block[] {
  const lines = text.replace(/\r\n?/gu, "\n").split("\n");
  const blocks: Block[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (line.trim() === "") {
      i += 1;
      continue;
    }
    const fence = FENCE.exec(line);
    if (fence) {
      const body: string[] = [];
      i += 1;
      while (i < lines.length && !lines[i].trimStart().startsWith(fence[1])) body.push(lines[i++]);
      i += 1; // the closing fence (or the end)
      blocks.push({ t: "code", text: body.join("\n") });
      continue;
    }
    const heading = HEADING.exec(line);
    if (heading) {
      blocks.push({
        t: "h",
        level: Math.min(heading[1].length, 3) as 1 | 2 | 3,
        children: parseInline(heading[2]),
      });
      i += 1;
      continue;
    }
    if (RULE.test(line)) {
      blocks.push({ t: "hr" });
      i += 1;
      continue;
    }
    if (QUOTE.test(line)) {
      const inner: string[] = [];
      while (i < lines.length && QUOTE.test(lines[i])) inner.push(lines[i++].replace(QUOTE, ""));
      blocks.push({ t: "quote", blocks: parseMarkdown(inner.join("\n")) });
      continue;
    }
    const bullet = BULLET.exec(line);
    const numbered = bullet ? null : NUMBERED.exec(line);
    if (bullet || numbered) {
      const ordered = numbered !== null;
      const items: ListItem[] = [];
      while (i < lines.length) {
        const each = ordered ? NUMBERED.exec(lines[i]) : BULLET.exec(lines[i]);
        if (each) {
          items.push(listItem(ordered ? each[2] : each[1]));
          i += 1;
        } else if (lines[i].trim() !== "" && /^\s{2,}/u.test(lines[i]) && items.length > 0) {
          // An indented line carries on the item above it.
          items.at(-1)!.children.push({ t: "text", text: " " }, ...parseInline(lines[i].trim()));
          i += 1;
        } else break;
      }
      blocks.push({
        t: ordered ? "ol" : "ul",
        items,
        start: numbered ? Number(numbered[1]) : 1,
      });
      continue;
    }
    // A paragraph: every line up to a blank one or the start of another block.
    const para: Inline[][] = [];
    while (
      i < lines.length &&
      lines[i].trim() !== "" &&
      !FENCE.test(lines[i]) &&
      !HEADING.test(lines[i]) &&
      !QUOTE.test(lines[i]) &&
      !BULLET.test(lines[i]) &&
      !NUMBERED.test(lines[i]) &&
      !(para.length > 0 && RULE.test(lines[i]))
    ) {
      para.push(parseInline(lines[i]));
      i += 1;
    }
    blocks.push({ t: "p", lines: para });
  }
  return blocks;
}

const inlineText = (nodes: Inline[]): string => nodes.map((node) => (node.t === "text" || node.t === "code" ? node.text : node.t === "img" ? node.alt : inlineText(node.children))).join("");

/**
 * The text without its marks, on one line: what a title shows (2026-12-05). "## **Fix** the `login` [page](…)"
 * reads "Fix the login page". Leading list, box and heading marks go too.
 */
export function stripMarkdown(text: string): string {
  return text
    .split(/\r?\n/u)
    .map((line) =>
      inlineText(
        parseInline(
          line
            .replace(/^\s{0,3}(?:>\s?)+/u, "")
            .replace(/^\s*(?:#{1,6}\s+|[-*+•]\s+|\d{1,9}[.)]\s+)/u, "")
            .replace(/^\[[ xX]\]\s+/u, ""),
        ),
      ),
    )
    .filter((line) => line.trim() !== "" && !/^\s*(```|~~~)/u.test(line))
    .join(" ")
    .replace(/\s+/gu, " ")
    .trim();
}
