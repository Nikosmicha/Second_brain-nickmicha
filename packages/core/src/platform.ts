/**
 * Everything the core needs from the device. The core never touches the disk,
 * the database or the model directly: it goes through this interface.
 *
 * Implementations:
 *  - Tauri (apps/app/src/platform/tauri.ts): the real Windows/Android app, backed by Rust.
 *  - Node (packages/platform-node): automated tests.
 *  - Web mock (apps/app/src/platform/mock.ts): UI development in a plain browser.
 */

export interface FileEntry {
  /** Vault-relative path with forward slashes, e.g. "Projects/Idea.md". */
  path: string;
  size: number;
  mtimeMs: number;
}

/**
 * Expected state of a file before a write:
 *  - `undefined`: write unconditionally.
 *  - `null`: the file must not exist yet.
 *  - a sha256 hex string: the file on disk must still have this content hash.
 */
export type ExpectedHash = string | null | undefined;

export class ConflictError extends Error {
  readonly path: string;
  /** Hash of what is on disk now, or null if the file is gone. */
  readonly diskHash: string | null;
  constructor(path: string, diskHash: string | null) {
    super(`conflict: ${path} changed on disk`);
    this.name = "ConflictError";
    this.path = path;
    this.diskHash = diskHash;
  }
}

export interface VaultFs {
  /** Absolute vault folder, for display only. */
  root(): Promise<string>;
  /** All Markdown files in the vault (recursive), skipping hidden folders like `.kos`. */
  listMarkdown(): Promise<FileEntry[]>;
  readText(path: string): Promise<string>;
  /** Returns null when the file does not exist. */
  hashOf(path: string): Promise<string | null>;
  /**
   * Atomic write: temp file in the same folder, flush, rename over the target.
   * Throws ConflictError if `expected` does not match what is on disk.
   */
  writeAtomic(path: string, content: string, expected?: ExpectedHash): Promise<void>;
  /** Moves the file to `.kos/trash/` (never deletes). */
  trash(path: string): Promise<void>;
}

export type SqlValue = string | number | null;
export type SqlRow = Record<string, SqlValue>;

export interface SqlStatement {
  sql: string;
  params?: SqlValue[];
}

export interface Db {
  /** Runs one or more statements without parameters (schema setup). */
  exec(sql: string): Promise<void>;
  all<T extends SqlRow = SqlRow>(sql: string, params?: SqlValue[]): Promise<T[]>;
  /** Runs the statements in a single transaction: all of them apply, or none. */
  batch(statements: SqlStatement[]): Promise<void>;
}

export interface LocalModel {
  fileName: string;
  sizeBytes: number;
}

export interface DownloadRequest {
  url: string;
  fileName: string;
  /** sha256 hex from Hugging Face (LFS oid). Verified after download when given. */
  sha256?: string;
  sizeBytes?: number;
}

export interface DownloadProgress {
  receivedBytes: number;
  totalBytes: number;
}

export interface LoadOptions {
  nCtx: number;
  /** 0 = let the native side choose. */
  nThreads: number;
}

export interface LoadResult {
  loadMs: number;
  nParams: number;
  sizeBytes: number;
  nCtxTrain: number;
  description: string;
}

export interface GenerateOptions {
  maxTokens: number;
  /** 0 = greedy. */
  temperature: number;
  seed?: number;
}

export interface GenerateStats {
  promptTokens: number;
  generatedTokens: number;
  promptMs: number;
  generateMs: number;
  stoppedBy: "eog" | "max_tokens" | "cancelled" | "context_full";
}

export interface Llm {
  listLocal(): Promise<LocalModel[]>;
  download(request: DownloadRequest, onProgress: (p: DownloadProgress) => void): Promise<void>;
  cancelDownload(): Promise<void>;
  remove(fileName: string): Promise<void>;
  load(fileName: string, options: LoadOptions): Promise<LoadResult>;
  unload(): Promise<void>;
  /** Name of the loaded model file, or null. */
  loaded(): Promise<string | null>;
  generate(prompt: string, options: GenerateOptions, onText: (text: string) => void): Promise<GenerateStats>;
  cancelGenerate(): Promise<void>;
}

export interface SysInfo {
  os: string;
  arch: string;
  cpuName: string;
  cpuThreads: number;
  physicalCores: number;
  totalRamMb: number;
  availableRamMb: number;
  /** e.g. ["avx2", "fma"] on PCs, ["asimddp", "i8mm"] on phones. */
  cpuFeatures: string[];
  appVersion: string;
}

export interface Net {
  /** GET a JSON document. Native side only allows https://huggingface.co/. */
  getJson(url: string): Promise<unknown>;
}

export interface Platform {
  kind: "tauri" | "node" | "web-mock";
  fs: VaultFs;
  db: Db;
  llm: Llm;
  net: Net;
  sysInfo(): Promise<SysInfo>;
}
