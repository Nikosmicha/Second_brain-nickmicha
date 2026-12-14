import { describe, expect, it } from "vitest";
import {
  catalogEntryForFile,
  deviceWarnings,
  localFileName,
  MODEL_CATALOG,
  pickGgufFile,
  recommendModel,
  resolveModelFile,
  type HfTreeEntry,
} from "../src/models";
import type { Net, SysInfo } from "../src/platform";

const SHA = "a".repeat(64);
const tree: HfTreeEntry[] = [
  { type: "file", path: "README.md", size: 10 },
  { type: "file", path: "mmproj-F16.gguf", size: 100, lfs: { oid: SHA, size: 100 } },
  { type: "file", path: "Qwen3.5-0.8B-Q8_0.gguf", size: 900, lfs: { oid: SHA, size: 900 } },
  { type: "file", path: "Qwen3.5-0.8B-Q4_K_M.gguf", size: 500, lfs: { oid: SHA, size: 500 } },
  { type: "directory", path: "extra" },
];

describe("pickGgufFile", () => {
  it("picks the requested quantization and never the vision projector", () => {
    expect(pickGgufFile(tree, "Q4_K_M")?.path).toBe("Qwen3.5-0.8B-Q4_K_M.gguf");
    expect(pickGgufFile(tree, "q8_0")?.path).toBe("Qwen3.5-0.8B-Q8_0.gguf");
    expect(pickGgufFile(tree, "Q2_K")).toBeUndefined();
  });
});

describe("resolveModelFile", () => {
  it("builds the download URL, local name, size and checksum", async () => {
    const model = MODEL_CATALOG[0]!;
    const net: Net = { getJson: async (url) => (url.includes(model.repo) ? tree : []) };
    const file = await resolveModelFile(model, net);
    expect(file.url).toBe(`https://huggingface.co/${model.repo}/resolve/main/Qwen3.5-0.8B-Q4_K_M.gguf?download=true`);
    expect(file.fileName).toBe(localFileName(model));
    expect(file.sizeBytes).toBe(500);
    expect(file.sha256).toBe(SHA);
    expect(catalogEntryForFile(file.fileName)?.id).toBe(model.id);
  });

  it("fails clearly when the repository has no matching file", async () => {
    const net: Net = { getJson: async () => [] };
    await expect(resolveModelFile(MODEL_CATALOG[0]!, net)).rejects.toThrow(/no Q4_K_M GGUF/);
  });
});

describe("recommendModel", () => {
  it.each([
    [3_000, "qwen3.5-0.8b"],
    [5_800, "qwen3.5-2b"],
    [7_900, "qwen3.5-4b"],
  ])("RAM %i MB → %s", (ram, id) => {
    expect(recommendModel({ totalRamMb: ram }).id).toBe(id);
  });
});

describe("deviceWarnings", () => {
  const base: SysInfo = {
    os: "windows", arch: "x86_64", cpuName: "x", cpuThreads: 4, physicalCores: 2,
    totalRamMb: 8000, availableRamMb: 4000, cpuFeatures: ["avx", "avx2"], appVersion: "0",
  };
  it("warns about CPUs without AVX2 and about low free RAM", () => {
    expect(deviceWarnings(base)).toEqual([]);
    expect(deviceWarnings({ ...base, cpuFeatures: ["avx"] })).toEqual(["warn.noAvx2"]);
    expect(deviceWarnings({ ...base, availableRamMb: 900 })).toEqual(["warn.lowRam"]);
    expect(deviceWarnings({ ...base, arch: "aarch64", cpuFeatures: [] })).toEqual([]);
  });
});
