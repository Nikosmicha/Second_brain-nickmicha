/**
 * Vault paths are always relative, use forward slashes and never leave the vault.
 * The Rust side checks the same rules again before touching the disk.
 */
export class InvalidPathError extends Error {
  constructor(path: string, reason: string) {
    super(`invalid vault path "${path}": ${reason}`);
    this.name = "InvalidPathError";
  }
}

// eslint-disable-next-line no-control-regex -- control characters are exactly what we reject
const FORBIDDEN_CHARS = /[<>:"|?*\u0000-\u001f]/;
const WINDOWS_RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i;

export function normalizeVaultPath(input: string): string {
  const path = input.replace(/\\/g, "/").trim();
  if (path === "") throw new InvalidPathError(input, "empty");
  if (path.startsWith("/") || /^[a-zA-Z]:/.test(path)) throw new InvalidPathError(input, "absolute");
  const parts = path.split("/");
  for (const part of parts) {
    if (part === "") throw new InvalidPathError(input, "empty segment");
    if (part === "." || part === "..") throw new InvalidPathError(input, "dot segment");
    if (FORBIDDEN_CHARS.test(part)) throw new InvalidPathError(input, "forbidden character");
    if (WINDOWS_RESERVED.test(part)) throw new InvalidPathError(input, "reserved name");
    if (part.endsWith(" ") || part.endsWith(".")) throw new InvalidPathError(input, "trailing space or dot");
  }
  if (parts[0] === ".kos") throw new InvalidPathError(input, "app folder");
  return parts.join("/");
}

/** Turns a free-text title into a safe file name (keeps Greek letters). */
export function fileNameFromTitle(title: string): string {
  const cleaned = title
    // eslint-disable-next-line no-control-regex -- strip control characters from titles
    .replace(/[\\/<>:"|?*\u0000-\u001f#^[\]]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/[. ]+$/, "");
  const base = cleaned === "" || WINDOWS_RESERVED.test(cleaned) ? "Χωρίς τίτλο" : cleaned;
  return `${base.slice(0, 120)}.md`;
}

export function isMarkdownPath(path: string): boolean {
  return path.toLowerCase().endsWith(".md");
}

export function baseName(path: string): string {
  const name = path.split("/").pop() ?? path;
  return name.replace(/\.md$/i, "");
}
