/**
 * Browser-only platform for UI development and screenshots (`pnpm dev:web`).
 * Files live in memory, the index is real SQLite (WebAssembly) and the "model"
 * streams a canned answer. The real app uses platform/tauri.ts.
 */
import sqlite3InitModule from "@sqlite.org/sqlite-wasm";
import {
  ConflictError,
  normalizeVaultPath,
  sha256Hex,
  type Db,
  type ExpectedHash,
  type FileEntry,
  type GenerateStats,
  type Llm,
  type Platform,
  type SqlRow,
  type SqlValue,
  type SysInfo,
} from "@sb/core";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function createMockPlatform(): Promise<Platform> {
  const files = new Map<string, { content: string; mtimeMs: number }>();
  const sqlite3 = await sqlite3InitModule();
  const database = new sqlite3.oo1.DB(":memory:");

  const db: Db = {
    async exec(sql) {
      database.exec(sql);
    },
    async all<T extends SqlRow = SqlRow>(sql: string, params: SqlValue[] = []) {
      return database.exec({ sql, bind: params, rowMode: "object", returnValue: "resultRows" }) as unknown as T[];
    },
    async batch(statements) {
      database.transaction(() => {
        for (const s of statements) database.exec({ sql: s.sql, bind: s.params ?? [] });
      });
    },
  };

  const models = new Map<string, number>();
  let loaded: string | null = null;
  let cancelGen = false;
  let cancelDl = false;

  const llm: Llm = {
    listLocal: async () => [...models].map(([fileName, sizeBytes]) => ({ fileName, sizeBytes })),
    async download(req, onProgress) {
      cancelDl = false;
      const total = req.sizeBytes ?? 550_000_000;
      for (let i = 1; i <= 20; i++) {
        if (cancelDl) throw new Error("cancelled");
        await sleep(60);
        onProgress({ receivedBytes: (total * i) / 20, totalBytes: total });
      }
      models.set(req.fileName, total);
    },
    cancelDownload: async () => {
      cancelDl = true;
    },
    remove: async (f) => {
      models.delete(f);
      if (loaded === f) loaded = null;
    },
    async load(fileName) {
      if (!models.has(fileName)) throw new Error(`model_not_found:${fileName}`);
      await sleep(400);
      loaded = fileName;
      return { loadMs: 400, nParams: 800_000_000, sizeBytes: models.get(fileName) ?? 0, nCtxTrain: 262144, description: "Mock model" };
    },
    unload: async () => {
      loaded = null;
    },
    loaded: async () => loaded,
    async generate(prompt, options, onText): Promise<GenerateStats> {
      if (!loaded) throw new Error("no_model_loaded");
      cancelGen = false;
      const fromNotes = prompt.includes("[1]");
      const answer = fromNotes
        ? "Σύμφωνα με τις σημειώσεις σου, το σωματείο είναι ένωση τουλάχιστον 20 προσώπων με μη κερδοσκοπικό σκοπό [1]."
        : "Αυτή είναι μια δοκιμαστική απάντηση από το ψεύτικο μοντέλο του browser. Στην εφαρμογή απαντά το Qwen.";
      const words = answer.split(/(?<= )/);
      const started = performance.now();
      let n = 0;
      for (const w of words) {
        if (cancelGen) return { promptTokens: 120, generatedTokens: n, promptMs: 300, generateMs: performance.now() - started, stoppedBy: "cancelled" };
        if (n >= options.maxTokens) break;
        await sleep(45);
        onText(w);
        n++;
      }
      return { promptTokens: 120, generatedTokens: n, promptMs: 300, generateMs: performance.now() - started, stoppedBy: "eog" };
    },
    cancelGenerate: async () => {
      cancelGen = true;
    },
  };

  const sysInfo = async (): Promise<SysInfo> => ({
    os: "browser",
    arch: "x86_64",
    cpuName: "Browser preview",
    cpuThreads: navigator.hardwareConcurrency || 4,
    physicalCores: Math.max(1, Math.floor((navigator.hardwareConcurrency || 4) / 2)),
    totalRamMb: 8000,
    availableRamMb: 3900,
    cpuFeatures: ["avx", "avx2", "fma"],
    appVersion: "web-preview",
  });

  return {
    kind: "web-mock",
    db,
    llm,
    sysInfo,
    net: {
      async getJson(url) {
        const repo = /models\/([^/]+\/[^/]+)\/tree/.exec(url)?.[1] ?? "x/model-GGUF";
        const name = repo.split("/")[1]!.replace(/-GGUF$/, "");
        return [{ type: "file", path: `${name}-Q4_K_M.gguf`, size: 550_000_000, lfs: { oid: "0".repeat(64), size: 550_000_000 } }];
      },
    },
    fs: {
      root: async () => "(browser preview — memory only)",
      async listMarkdown(): Promise<FileEntry[]> {
        return [...files].map(([path, f]) => ({ path, size: f.content.length, mtimeMs: f.mtimeMs })).sort((a, b) => a.path.localeCompare(b.path));
      },
      async readText(path) {
        const f = files.get(normalizeVaultPath(path));
        if (!f) throw new Error(`not found: ${path}`);
        return f.content;
      },
      async hashOf(path) {
        const f = files.get(normalizeVaultPath(path));
        return f ? sha256Hex(f.content) : null;
      },
      async writeAtomic(path: string, content: string, expected?: ExpectedHash) {
        const safe = normalizeVaultPath(path);
        if (expected !== undefined) {
          const f = files.get(safe);
          const disk = f ? await sha256Hex(f.content) : null;
          if (disk !== expected) throw new ConflictError(safe, disk);
        }
        files.set(safe, { content, mtimeMs: Date.now() });
      },
      async trash(path) {
        files.delete(normalizeVaultPath(path));
      },
    },
  };
}
