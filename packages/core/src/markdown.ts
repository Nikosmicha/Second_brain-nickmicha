import { baseName } from "./paths";

export interface ParsedNote {
  title: string;
  /** Text of every Markdown heading (#, ##, …), in order. */
  headings: string[];
  /** Text after the YAML frontmatter. */
  body: string;
  frontmatter: string | null;
}

const FRONTMATTER = /^---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/;

/** Phase 0: only what search needs (frontmatter split, title, headings). */
export function parseNote(path: string, content: string): ParsedNote {
  const text = content.replace(/^\uFEFF/, "");
  const match = FRONTMATTER.exec(text);
  const frontmatter = match ? (match[1] ?? "") : null;
  const body = match ? text.slice(match[0].length) : text;
  const heading = /^#[ \t]+(.+?)[ \t#]*$/m.exec(body);
  const title = heading?.[1]?.trim() || baseName(path);
  const headings = [...body.matchAll(/^#{1,6}[ \t]+(.+?)[ \t#]*$/gm)].map((m) => (m[1] ?? "").trim());
  return { title, headings, body, frontmatter };
}
