import type { Net, SysInfo } from "./platform";

export interface CatalogModel {
  id: string;
  label: string;
  /** Hugging Face repository with GGUF files. */
  repo: string;
  /** Quantization to pick from the repository, e.g. "Q4_K_M". */
  quant: string;
  approxSizeMb: number;
  /** Below this total RAM the model is not offered as a recommendation. */
  minRamMb: number;
}

export const MODEL_CATALOG: CatalogModel[] = [
  {
    id: "qwen3.5-0.8b",
    label: "Qwen3.5 0.8B",
    repo: "unsloth/Qwen3.5-0.8B-GGUF",
    quant: "Q4_K_M",
    approxSizeMb: 550,
    minRamMb: 2_000,
  },
  {
    id: "qwen3.5-2b",
    label: "Qwen3.5 2B",
    repo: "unsloth/Qwen3.5-2B-GGUF",
    quant: "Q4_K_M",
    approxSizeMb: 1_300,
    minRamMb: 4_000,
  },
  {
    id: "qwen3.5-4b",
    label: "Qwen3.5 4B",
    repo: "unsloth/Qwen3.5-4B-GGUF",
    quant: "Q4_K_M",
    approxSizeMb: 2_700,
    minRamMb: 7_000,
  },
];

/** Deterministic local name, so we know which catalog entry a file belongs to. */
export function localFileName(model: CatalogModel): string {
  return `${model.id}.${model.quant}.gguf`;
}

export function catalogEntryForFile(fileName: string): CatalogModel | undefined {
  return MODEL_CATALOG.find((m) => localFileName(m) === fileName);
}

export interface HfTreeEntry {
  type: string;
  path: string;
  size?: number;
  lfs?: { oid?: string; size?: number };
}

/** Picks the main GGUF of the requested quantization (never the vision "mmproj" file). */
export function pickGgufFile(entries: HfTreeEntry[], quant: string): HfTreeEntry | undefined {
  const ggufs = entries.filter(
    (e) => e.type === "file" && e.path.toLowerCase().endsWith(".gguf") && !/mmproj/i.test(e.path),
  );
  const wanted = quant.toLowerCase();
  return (
    ggufs.find((e) => e.path.toLowerCase().endsWith(`-${wanted}.gguf`)) ??
    ggufs.find((e) => e.path.toLowerCase().includes(wanted))
  );
}

export interface ResolvedModelFile {
  url: string;
  fileName: string;
  sizeBytes?: number;
  sha256?: string;
}

const HF = "https://huggingface.co";

export async function resolveModelFile(model: CatalogModel, net: Net): Promise<ResolvedModelFile> {
  const tree = await net.getJson(`${HF}/api/models/${model.repo}/tree/main`);
  if (!Array.isArray(tree)) throw new Error(`unexpected response for ${model.repo}`);
  const entry = pickGgufFile(tree as HfTreeEntry[], model.quant);
  if (!entry) throw new Error(`no ${model.quant} GGUF file in ${model.repo}`);
  const sha = entry.lfs?.oid;
  return {
    url: `${HF}/${model.repo}/resolve/main/${entry.path.split("/").map(encodeURIComponent).join("/")}?download=true`,
    fileName: localFileName(model),
    sizeBytes: entry.lfs?.size ?? entry.size,
    sha256: sha && /^[0-9a-f]{64}$/.test(sha) ? sha : undefined,
  };
}

/** Largest catalog model that fits the device's total RAM. */
export function recommendModel(sys: Pick<SysInfo, "totalRamMb">): CatalogModel {
  const fitting = MODEL_CATALOG.filter((m) => sys.totalRamMb >= m.minRamMb);
  return fitting[fitting.length - 1] ?? MODEL_CATALOG[0]!;
}

/** Warnings shown before loading a model, as i18n keys. */
export function deviceWarnings(sys: SysInfo): string[] {
  const warnings: string[] = [];
  if (sys.arch === "x86_64" && !sys.cpuFeatures.includes("avx2")) warnings.push("warn.noAvx2");
  if (sys.availableRamMb > 0 && sys.availableRamMb < 1_500) warnings.push("warn.lowRam");
  return warnings;
}
