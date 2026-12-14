import type { Db, FileEntry, VaultFs } from "./platform";
import { buildFtsQuery, makeSnippet, normalizeForSearch, type SnippetPart } from "./greek";
import { parseNote } from "./markdown";
import { sha256Hex } from "./hash";

/**
 * The SQLite index is a cache. Files are the only truth: if the schema version
 * changes or the index looks wrong, it is dropped and rebuilt from the files.
 */
export const SCHEMA_VERSION = 1;

const SCHEMA = `
CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS notes (
  path TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  hash TEXT NOT NULL,
  size INTEGER NOT NULL,
  mtime INTEGER NOT NULL
);
CREATE VIRTUAL TABLE IF NOT EXISTS notes_fts USING fts5(path UNINDEXED, title, headings, body, tokenize = 'unicode61');
`;

const DROP = `
DROP TABLE IF EXISTS notes_fts;
DROP TABLE IF EXISTS notes;
DROP TABLE IF EXISTS meta;
`;

export interface SearchHit {
  path: string;
  title: string;
  snippet: SnippetPart[];
}

export interface IndexedNote {
  path: string;
  title: string;
  hash: string;
}

export interface SyncReport {
  added: number;
  updated: number;
  removed: number;
  unchanged: number;
}

export class SearchIndex {
  constructor(private readonly db: Db) {}

  /** Creates the schema. Returns true when an old/unknown schema was dropped. */
  async open(): Promise<boolean> {
    const hasMeta = await this.db.all(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'meta'",
    );
    let dropped = false;
    if (hasMeta.length > 0) {
      const rows = await this.db.all<{ value: string }>(
        "SELECT value FROM meta WHERE key = 'schema_version'",
      );
      if (rows[0]?.value !== String(SCHEMA_VERSION)) {
        await this.db.exec(DROP);
        dropped = true;
      }
    }
    await this.db.exec(SCHEMA);
    await this.db.batch([
      {
        sql: "INSERT INTO meta (key, value) VALUES ('schema_version', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
        params: [String(SCHEMA_VERSION)],
      },
    ]);
    return dropped;
  }

  /** Adds or replaces one note, in a single transaction. */
  async indexNote(path: string, content: string, meta: { hash?: string; size?: number; mtimeMs?: number } = {}): Promise<void> {
    const parsed = parseNote(path, content);
    const hash = meta.hash ?? (await sha256Hex(content));
    await this.db.batch([
      { sql: "DELETE FROM notes_fts WHERE path = ?", params: [path] },
      {
        sql: "INSERT INTO notes_fts (path, title, headings, body) VALUES (?, ?, ?, ?)",
        params: [
          path,
          normalizeForSearch(parsed.title),
          normalizeForSearch(parsed.headings.join("\n")),
          normalizeForSearch(parsed.body),
        ],
      },
      {
        sql: `INSERT INTO notes (path, title, body, hash, size, mtime) VALUES (?, ?, ?, ?, ?, ?)
              ON CONFLICT(path) DO UPDATE SET title = excluded.title, body = excluded.body,
              hash = excluded.hash, size = excluded.size, mtime = excluded.mtime`,
        params: [path, parsed.title, parsed.body, hash, meta.size ?? content.length, Math.round(meta.mtimeMs ?? 0)],
      },
    ]);
  }

  async removeNote(path: string): Promise<void> {
    await this.db.batch([
      { sql: "DELETE FROM notes_fts WHERE path = ?", params: [path] },
      { sql: "DELETE FROM notes WHERE path = ?", params: [path] },
    ]);
  }

  async list(): Promise<IndexedNote[]> {
    return this.db.all<{ path: string; title: string; hash: string }>(
      "SELECT path, title, hash FROM notes ORDER BY path",
    );
  }

  async search(query: string, limit = 20, mode: "all" | "any" = "all"): Promise<SearchHit[]> {
    const match = buildFtsQuery(query, mode);
    if (!match) return [];
    const rows = await this.db.all<{ path: string; title: string; body: string }>(
      `SELECT n.path AS path, n.title AS title, n.body AS body
         FROM notes_fts f JOIN notes n ON n.path = f.path
        WHERE notes_fts MATCH ?
        ORDER BY bm25(notes_fts, 0.0, 5.0, 3.0, 1.0)
        LIMIT ?`,
      [match, limit],
    );
    return rows.map((r) => ({ path: r.path, title: r.title, snippet: makeSnippet(r.body, query) }));
  }

  /**
   * Brings the index in line with the files: indexes new/changed files
   * (by content hash) and removes notes whose file is gone.
   */
  async syncWithVault(fs: VaultFs): Promise<SyncReport> {
    const report: SyncReport = { added: 0, updated: 0, removed: 0, unchanged: 0 };
    const files: FileEntry[] = await fs.listMarkdown();
    const indexed = new Map((await this.list()).map((n) => [n.path, n.hash]));
    for (const file of files) {
      const content = await fs.readText(file.path);
      const hash = await sha256Hex(content);
      const previous = indexed.get(file.path);
      indexed.delete(file.path);
      if (previous === hash) {
        report.unchanged++;
        continue;
      }
      await this.indexNote(file.path, content, { hash, size: file.size, mtimeMs: file.mtimeMs });
      if (previous === undefined) report.added++;
      else report.updated++;
    }
    for (const path of indexed.keys()) {
      await this.removeNote(path);
      report.removed++;
    }
    return report;
  }
}
