import { randomBytes } from "node:crypto";
import { parse, stringify } from "yaml";

/** Split a Markdown file into its YAML front matter and body. Dates stay strings. */
export function parseFrontMatter(text: string): { front: unknown; body: string } {
  const src = text.replace(/^\uFEFF/, "").replace(/\r\n/g, "\n");
  const open = /^---[ \t]*\n/.exec(src);
  if (!open) throw new Error("missing front matter: the file must start with a --- line");
  const rest = src.slice(open[0].length);
  const close = /^---[ \t]*$/m.exec(rest);
  if (!close) throw new Error("unterminated front matter: no closing --- line");
  const yamlText = rest.slice(0, close.index);
  let body = rest.slice(close.index + close[0].length);
  if (body.startsWith("\n")) body = body.slice(1);
  if (body.startsWith("\n")) body = body.slice(1);
  return { front: parse(yamlText, { schema: "core" }) ?? {}, body };
}

/** `---`, the front matter in key order, `---`, a blank line, the body. Ends with a newline. */
export function formatFrontMatter(front: object, body: string): string {
  const head = `---\n${stringify(front, { lineWidth: 0, schema: "core" })}---\n`;
  if (body.trim() === "") return head;
  return `${head}\n${body.endsWith("\n") ? body : `${body}\n`}`;
}

export function slugify(title: string): string {
  const slug = title
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
  return slug.replace(/-+$/, "");
}

function hex(n: number): string {
  return randomBytes(Math.ceil(n / 2)).toString("hex").slice(0, n);
}

function unique(prefix: string, existing: Iterable<string>): string {
  const taken = new Set(existing);
  for (let len = 4; ; len++) {
    for (let attempt = 0; attempt < 16; attempt++) {
      const id = `${prefix}${hex(len)}`;
      if (!taken.has(id)) return id;
    }
  }
}

export function newStoryId(existing: Iterable<string>): string {
  return unique("s-", existing);
}

export function newEvidenceId(ac: string, existing: Iterable<string>): string {
  return unique(`${ac}-`, existing);
}

export function newSessionId(date: Date, transcriptId: string | null): string {
  const day = date.toISOString().slice(0, 10);
  const fromTranscript = (transcriptId ?? "").toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 8);
  return `${day}-${fromTranscript.length === 8 ? fromTranscript : hex(8)}`;
}
