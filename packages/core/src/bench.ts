import type { GenerateStats, LoadResult, SysInfo } from "./platform";

export const BENCH_PROMPT_EL = "Εξήγησε σε τρεις σύντομες προτάσεις τι είναι ένα σωματείο.";

export function perSecond(count: number, ms: number): number {
  if (ms <= 0) return 0;
  return Math.round((count / ms) * 1000 * 10) / 10;
}

export interface BenchResult {
  sys: SysInfo;
  modelFile: string;
  load: LoadResult | null;
  stats: GenerateStats;
  answer: string;
}

/** Plain text the user can copy and send back, so we choose the right model. */
export function formatBenchReport(r: BenchResult): string {
  const lines = [
    "Second Brain — Δοκιμή ταχύτητας",
    `Συσκευή: ${r.sys.os} ${r.sys.arch} · ${r.sys.cpuName}`,
    `Πυρήνες: ${r.sys.physicalCores} (${r.sys.cpuThreads} νήματα) · RAM: ${r.sys.totalRamMb} MB (ελεύθερη ${r.sys.availableRamMb} MB)`,
    `CPU features: ${r.sys.cpuFeatures.join(", ") || "—"}`,
    `Μοντέλο: ${r.modelFile}`,
    r.load ? `Φόρτωση: ${(r.load.loadMs / 1000).toFixed(1)} s` : "Φόρτωση: (ήδη φορτωμένο)",
    `Ανάγνωση ερώτησης: ${perSecond(r.stats.promptTokens, r.stats.promptMs)} tokens/s (${r.stats.promptTokens} tokens)`,
    `Γράψιμο απάντησης: ${perSecond(r.stats.generatedTokens, r.stats.generateMs)} tokens/s (${r.stats.generatedTokens} tokens)`,
    `Τέλος: ${r.stats.stoppedBy}`,
    `Έκδοση εφαρμογής: ${r.sys.appVersion}`,
  ];
  return lines.join("\n");
}
