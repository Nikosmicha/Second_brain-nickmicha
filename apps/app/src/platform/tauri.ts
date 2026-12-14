import { Channel, invoke } from "@tauri-apps/api/core";
import {
  ConflictError,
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

export interface VaultInfo {
  path: string;
  canChooseFolder: boolean;
}

function asConflict(error: unknown, path: string): never {
  const message = String(error);
  if (message.startsWith("conflict:")) {
    const hash = message.slice("conflict:".length);
    throw new ConflictError(path, hash === "" ? null : hash);
  }
  throw error instanceof Error ? error : new Error(message);
}

const fs: VaultFs = {
  root: async () => (await invoke<VaultInfo>("vault_info")).path,
  listMarkdown: () => invoke<FileEntry[]>("fs_list_markdown"),
  readText: (path) => invoke<string>("fs_read_text", { path }),
  hashOf: (path) => invoke<string | null>("fs_hash_of", { path }),
  async writeAtomic(path: string, content: string, expected?: ExpectedHash) {
    try {
      await invoke("fs_write_atomic", {
        path,
        content,
        check: expected !== undefined,
        expectedHash: expected ?? null,
      });
    } catch (e) {
      asConflict(e, path);
    }
  },
  trash: (path) => invoke("fs_trash", { path }),
};

const db: Db = {
  exec: (sql) => invoke("db_exec", { sql }),
  all: <T extends SqlRow = SqlRow>(sql: string, params: SqlValue[] = []) => invoke<T[]>("db_all", { sql, params }),
  batch: (statements: SqlStatement[]) =>
    invoke("db_batch", { statements: statements.map((s) => ({ sql: s.sql, params: s.params ?? [] })) }),
};

const llm: Llm = {
  listLocal: () => invoke<LocalModel[]>("models_list"),
  async download(request: DownloadRequest, onProgress: (p: DownloadProgress) => void) {
    const channel = new Channel<DownloadProgress>();
    channel.onmessage = onProgress;
    await invoke("models_download", {
      url: request.url,
      fileName: request.fileName,
      sha256: request.sha256 ?? null,
      sizeBytes: request.sizeBytes ?? null,
      onProgress: channel,
    });
  },
  cancelDownload: () => invoke("models_cancel_download"),
  remove: (fileName) => invoke("models_remove", { fileName }),
  load: (fileName: string, options: LoadOptions) =>
    invoke<LoadResult>("llm_load", { fileName, nCtx: options.nCtx, nThreads: options.nThreads }),
  unload: () => invoke("llm_unload"),
  loaded: () => invoke<string | null>("llm_loaded"),
  async generate(prompt: string, options: GenerateOptions, onText: (text: string) => void) {
    const channel = new Channel<string>();
    channel.onmessage = onText;
    return invoke<GenerateStats>("llm_generate", {
      prompt,
      maxTokens: options.maxTokens,
      temperature: options.temperature,
      seed: options.seed ?? null,
      onText: channel,
    });
  },
  cancelGenerate: () => invoke("llm_cancel"),
};

const net: Net = {
  getJson: (url) => invoke<unknown>("net_get_json", { url }),
};

export function createTauriPlatform(): Platform {
  return { kind: "tauri", fs, db, llm, net, sysInfo: () => invoke<SysInfo>("sys_info") };
}

export const vaultApi = {
  info: () => invoke<VaultInfo>("vault_info"),
  setFolder: (path: string) => invoke<VaultInfo>("vault_set_folder", { path }),
};
