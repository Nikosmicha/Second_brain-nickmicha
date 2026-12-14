/**
 * Node implementation of the Platform, used by automated tests. It follows the
 * same rules as the Rust side: safe paths, atomic writes, hash-checked writes,
 * trash instead of delete.
 */
import { randomBytes } from "node:crypto";
import { promises as fsp } from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import {
  ConflictError,
  normalizeVaultPath,
  sha256Hex,
  type Db,
  type DownloadProgress,
  type DownloadRequest,
  type ExpectedHash,
  type FileEntry,
  type GenerateOptions,
  type GenerateStats,
  type LoadOptions,
  type LoadResult,
  type LocalModel,
  type Llm,
  type Net,
  type Platform,
  type SqlRow,
  type SqlStatement,
  type SqlValue,
  type SysInfo,
  type VaultFs,
} from "@sb/core";

export class NodeVaultFs implements VaultFs {
  constructor(readonly rootDir: string) {}

  private abs(rel: string): string {
    return path.join(this.rootDir, ...normalizeVaultPath(rel).split("/"));
  }

  async root(): Promise<string> {
    return this.rootDir;
  }

  async listMarkdown(): Promise<FileEntry[]> {
    const out: FileEntry[] = [];
    const walk = async (dir: string, prefix: string): Promise<void> => {
      const entries = await fsp.readdir(dir, { withFileTypes: true });
      for (const e of entries) {
        if (e.name.startsWith(".")) continue;
        const full = path.join(dir, e.name);
        const rel = prefix === "" ? e.name : `${prefix}/${e.name}`;
        if (e.isDirectory()) await walk(full, rel);
        else if (e.isFile() && e.name.toLowerCase().endsWith(".md")) {
          const st = await fsp.stat(full);
          out.push({ path: rel, size: st.size, mtimeMs: st.mtimeMs });
        }
      }
    };
    await walk(this.rootDir, "");
    return out.sort((a, b) => a.path.localeCompare(b.path));
  }

  async readText(rel: string): Promise<string> {
    return fsp.readFile(this.abs(rel), "utf8");
  }

  async hashOf(rel: string): Promise<string | null> {
    try {
      return await sha256Hex(await this.readText(rel));
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ENOENT") return null;
      throw e;
    }
  }

  async writeAtomic(rel: string, content: string, expected?: ExpectedHash): Promise<void> {
    const target = this.abs(rel);
    if (expected !== undefined) {
      const disk = await this.hashOf(rel);
      if (disk !== expected) throw new ConflictError(normalizeVaultPath(rel), disk);
    }
    await fsp.mkdir(path.dirname(target), { recursive: true });
    const tmp = path.join(path.dirname(target), `.${path.basename(target)}.tmp-${randomBytes(6).toString("hex")}`);
    const handle = await fsp.open(tmp, "w");
    try {
      await handle.writeFile(content, "utf8");
      await handle.sync();
    } finally {
      await handle.close();
    }
    await fsp.rename(tmp, target);
  }

  async trash(rel: string): Promise<void> {
    const safe = normalizeVaultPath(rel);
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    const dest = path.join(this.rootDir, ".kos", "trash", `${stamp}__${safe.replace(/\//g, "__")}`);
    await fsp.mkdir(path.dirname(dest), { recursive: true });
    await fsp.rename(this.abs(safe), dest);
  }
}

export class NodeDb implements Db {
  readonly sqlite: DatabaseSync;

  constructor(file = ":memory:") {
    this.sqlite = new DatabaseSync(file);
  }

  async exec(sql: string): Promise<void> {
    this.sqlite.exec(sql);
  }

  async all<T extends SqlRow = SqlRow>(sql: string, params: SqlValue[] = []): Promise<T[]> {
    return this.sqlite.prepare(sql).all(...params) as T[];
  }

  async batch(statements: SqlStatement[]): Promise<void> {
    this.sqlite.exec("BEGIN");
    try {
      for (const s of statements) this.sqlite.prepare(s.sql).run(...(s.params ?? []));
      this.sqlite.exec("COMMIT");
    } catch (e) {
      this.sqlite.exec("ROLLBACK");
      throw e;
    }
  }

  close(): void {
    this.sqlite.close();
  }
}

/** Deterministic fake model: streams a fixed Greek answer word by word. */
export class MockLlm implements Llm {
  private loadedFile: string | null = null;
  private cancelled = false;
  readonly files = new Map<string, number>();
  answer = "Το σωματείο είναι ένωση προσώπων με μη κερδοσκοπικό σκοπό [1].";
  lastPrompt = "";

  async listLocal(): Promise<LocalModel[]> {
    return [...this.files].map(([fileName, sizeBytes]) => ({ fileName, sizeBytes }));
  }

  async download(request: DownloadRequest, onProgress: (p: DownloadProgress) => void): Promise<void> {
    const total = request.sizeBytes ?? 1000;
    onProgress({ receivedBytes: total / 2, totalBytes: total });
    onProgress({ receivedBytes: total, totalBytes: total });
    this.files.set(request.fileName, total);
  }

  async cancelDownload(): Promise<void> {}

  async remove(fileName: string): Promise<void> {
    this.files.delete(fileName);
    if (this.loadedFile === fileName) this.loadedFile = null;
  }

  async load(fileName: string, _options: LoadOptions): Promise<LoadResult> {
    if (!this.files.has(fileName)) throw new Error(`model not found: ${fileName}`);
    this.loadedFile = fileName;
    return { loadMs: 5, nParams: 800_000_000, sizeBytes: this.files.get(fileName) ?? 0, nCtxTrain: 32768, description: "mock" };
  }

  async unload(): Promise<void> {
    this.loadedFile = null;
  }

  async loaded(): Promise<string | null> {
    return this.loadedFile;
  }

  async generate(prompt: string, options: GenerateOptions, onText: (text: string) => void): Promise<GenerateStats> {
    if (!this.loadedFile) throw new Error("no model loaded");
    this.lastPrompt = prompt;
    this.cancelled = false;
    const words = this.answer.split(/(?<= )/);
    let n = 0;
    for (const w of words) {
      if (this.cancelled) return { promptTokens: 10, generatedTokens: n, promptMs: 1, generateMs: 1, stoppedBy: "cancelled" };
      if (n >= options.maxTokens) return { promptTokens: 10, generatedTokens: n, promptMs: 1, generateMs: 1, stoppedBy: "max_tokens" };
      onText(w);
      n++;
    }
    return { promptTokens: 10, generatedTokens: n, promptMs: 1, generateMs: 1, stoppedBy: "eog" };
  }

  async cancelGenerate(): Promise<void> {
    this.cancelled = true;
  }
}

export class StaticNet implements Net {
  constructor(private readonly responses: Record<string, unknown> = {}) {}
  async getJson(url: string): Promise<unknown> {
    if (!(url in this.responses)) throw new Error(`no fixture for ${url}`);
    return this.responses[url];
  }
}

export interface NodePlatform extends Platform {
  fs: NodeVaultFs;
  db: NodeDb;
  llm: MockLlm;
  net: StaticNet;
}

export function createNodePlatform(rootDir: string, options: { dbFile?: string; net?: StaticNet } = {}): NodePlatform {
  return {
    kind: "node",
    fs: new NodeVaultFs(rootDir),
    db: new NodeDb(options.dbFile),
    llm: new MockLlm(),
    net: options.net ?? new StaticNet(),
    async sysInfo(): Promise<SysInfo> {
      return {
        os: process.platform,
        arch: process.arch === "x64" ? "x86_64" : process.arch,
        cpuName: os.cpus()[0]?.model ?? "unknown",
        cpuThreads: os.cpus().length,
        physicalCores: os.cpus().length,
        totalRamMb: Math.round(os.totalmem() / 1048576),
        availableRamMb: Math.round(os.freemem() / 1048576),
        cpuFeatures: [],
        appVersion: "test",
      };
    },
  };
}
