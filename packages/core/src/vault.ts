import { ConflictError, type Platform } from "./platform";
import { sha256Hex } from "./hash";
import { fileNameFromTitle, isMarkdownPath, normalizeVaultPath } from "./paths";
import { parseNote } from "./markdown";
import { SearchIndex, type SyncReport } from "./search-index";

export interface OpenedNote {
  path: string;
  content: string;
  /** Hash of the content as read; pass it back to save() to detect external changes. */
  hash: string;
}

export type SaveResult =
  | { ok: true; hash: string }
  | { ok: false; conflict: { diskContent: string | null; diskHash: string | null } };

export interface NoteListItem {
  path: string;
  title: string;
}

/**
 * The single writer of the vault: every change to a note goes through here,
 * is written atomically and is re-indexed right after.
 */
export class VaultService {
  readonly index: SearchIndex;

  constructor(private readonly platform: Platform) {
    this.index = new SearchIndex(platform.db);
  }

  /** Opens the index and catches up with changes made while the app was closed. */
  async start(): Promise<SyncReport> {
    await this.index.open();
    return this.index.syncWithVault(this.platform.fs);
  }

  async listNotes(): Promise<NoteListItem[]> {
    const notes = await this.index.list();
    return notes
      .map((n) => ({ path: n.path, title: n.title }))
      .sort((a, b) => a.title.localeCompare(b.title, "el"));
  }

  async open(path: string): Promise<OpenedNote> {
    const safe = normalizeVaultPath(path);
    const content = await this.platform.fs.readText(safe);
    return { path: safe, content, hash: await sha256Hex(content) };
  }

  /**
   * Saves only if the file on disk is still the version the editor started from
   * (`baseHash`), or does not exist yet when `baseHash` is null. Never overwrites
   * someone else's change silently.
   */
  async save(path: string, content: string, baseHash: string | null): Promise<SaveResult> {
    const safe = normalizeVaultPath(path);
    if (!isMarkdownPath(safe)) throw new Error(`not a markdown file: ${safe}`);
    try {
      await this.platform.fs.writeAtomic(safe, content, baseHash);
    } catch (error) {
      if (error instanceof ConflictError) {
        const diskHash = await this.platform.fs.hashOf(safe);
        const diskContent = diskHash === null ? null : await this.platform.fs.readText(safe);
        return { ok: false, conflict: { diskContent, diskHash } };
      }
      throw error;
    }
    const hash = await sha256Hex(content);
    await this.index.indexNote(safe, content, { hash });
    return { ok: true, hash };
  }

  /** Creates a new note with a unique file name; returns its path. */
  async create(title: string, folder = ""): Promise<OpenedNote> {
    const dir = folder === "" ? "" : `${normalizeVaultPath(folder)}/`;
    const fileName = fileNameFromTitle(title);
    const stem = fileName.replace(/\.md$/, "");
    for (let n = 1; n < 1000; n++) {
      const path = normalizeVaultPath(`${dir}${n === 1 ? stem : `${stem} ${n}`}.md`);
      const content = `# ${n === 1 ? stem : `${stem} ${n}`}\n\n`;
      const result = await this.save(path, content, null);
      if (result.ok) return { path, content, hash: result.hash };
    }
    throw new Error("could not find a free file name");
  }

  async trash(path: string): Promise<void> {
    const safe = normalizeVaultPath(path);
    await this.platform.fs.trash(safe);
    await this.index.removeNote(safe);
  }

  titleOf(path: string, content: string): string {
    return parseNote(path, content).title;
  }
}
