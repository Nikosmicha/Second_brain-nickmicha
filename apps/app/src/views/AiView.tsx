import { useCallback, useEffect, useRef, useState } from "react";
import {
  assembleNotesContext,
  BENCH_PROMPT_EL,
  buildChatMlPrompt,
  buildNotesQuestion,
  deviceWarnings,
  formatBenchReport,
  localFileName,
  MODEL_CATALOG,
  perSecond,
  recommendModel,
  resolveModelFile,
  stripThinking,
  SYSTEM_PROMPT_EL,
  type CatalogModel,
  type ChatMessage,
  type ContextSource,
  type DownloadProgress,
  type GenerateStats,
  type LoadResult,
  type LocalModel,
  type SysInfo,
} from "@sb/core";
import type { AppContext } from "../App";
import { useT } from "../i18n";

const N_CTX = 4096;
const NOTES_BUDGET_CHARS = 3500;

type Dl = DownloadProgress | "resolving";

function mb(bytes: number): string {
  return bytes >= 1e9 ? `${(bytes / 1e9).toFixed(2)} GB` : `${Math.round(bytes / 1e6)} MB`;
}

/** Renders [1], [2]… in the answer as highlighted citations. */
function Answer({ text }: { text: string }) {
  const parts = text.split(/(\[\d+\])/g);
  return (
    <div className="answer">
      {parts.map((p, i) => (/^\[\d+\]$/.test(p) ? <span key={i} className="cite">{p}</span> : <span key={i}>{p}</span>))}
    </div>
  );
}

export function AiView({ ctx }: { ctx: AppContext }) {
  const t = useT();
  const { platform, vault } = ctx;
  const llm = platform.llm;

  const [sys, setSys] = useState<SysInfo | null>(null);
  const [local, setLocal] = useState<LocalModel[]>([]);
  const [loadedFile, setLoadedFile] = useState<string | null>(null);
  const [lastLoad, setLastLoad] = useState<LoadResult | null>(null);
  const [downloads, setDownloads] = useState<Record<string, Dl>>({});
  const [loadingId, setLoadingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [mode, setMode] = useState<"notes" | "general">("notes");
  const [question, setQuestion] = useState("");
  const [answer, setAnswer] = useState("");
  const [sources, setSources] = useState<ContextSource[] | null>(null);
  const [stats, setStats] = useState<GenerateStats | null>(null);
  const [busy, setBusy] = useState<"ask" | "bench" | null>(null);
  const [report, setReport] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const answerRef = useRef("");

  const refresh = useCallback(async () => {
    const [l, loaded] = await Promise.all([llm.listLocal(), llm.loaded()]);
    setLocal(l);
    setLoadedFile(loaded);
  }, [llm]);

  useEffect(() => {
    platform.sysInfo().then(setSys, (e: unknown) => setError(String(e)));
    Promise.all([llm.listLocal(), llm.loaded()]).then(
      ([l, loaded]) => {
        setLocal(l);
        setLoadedFile(loaded);
      },
      (e: unknown) => setError(String(e)),
    );
  }, [platform, llm]);

  const recommended = sys ? recommendModel(sys) : null;
  const warnings = sys ? deviceWarnings(sys) : [];
  const isLocal = (m: CatalogModel) => local.find((f) => f.fileName === localFileName(m));

  async function download(m: CatalogModel) {
    setError(null);
    setDownloads((d) => ({ ...d, [m.id]: "resolving" }));
    try {
      const file = await resolveModelFile(m, platform.net);
      await llm.download(
        { url: file.url, fileName: file.fileName, sha256: file.sha256, sizeBytes: file.sizeBytes },
        (p) => setDownloads((d) => ({ ...d, [m.id]: p })),
      );
    } catch (e) {
      if (!String(e).includes("cancelled")) setError(String(e));
    } finally {
      setDownloads((d) => {
        const next = { ...d };
        delete next[m.id];
        return next;
      });
      await refresh();
    }
  }

  async function load(m: CatalogModel): Promise<LoadResult | null> {
    setError(null);
    setLoadingId(m.id);
    try {
      const result = await llm.load(localFileName(m), { nCtx: N_CTX, nThreads: 0 });
      setLastLoad(result);
      await refresh();
      return result;
    } catch (e) {
      setError(String(e));
      return null;
    } finally {
      setLoadingId(null);
    }
  }

  async function remove(m: CatalogModel) {
    if (!window.confirm(t("models.removeConfirm"))) return;
    await llm.remove(localFileName(m)).catch((e: unknown) => setError(String(e)));
    await refresh();
  }

  async function run(messages: ChatMessage[], temperature: number, maxTokens: number): Promise<GenerateStats> {
    answerRef.current = "";
    setAnswer("");
    setStats(null);
    const s = await llm.generate(buildChatMlPrompt(messages), { maxTokens, temperature }, (piece) => {
      answerRef.current += piece;
      setAnswer(answerRef.current);
    });
    setStats(s);
    return s;
  }

  async function ask() {
    if (!question.trim() || busy) return;
    setError(null);
    setReport(null);
    setBusy("ask");
    try {
      if (mode === "notes") {
        const hits = await vault.index.search(question, 8, "any");
        const contents = new Map<string, string>();
        for (const h of hits.slice(0, 4)) contents.set(h.path, (await vault.open(h.path)).content);
        const found = assembleNotesContext(hits, contents, NOTES_BUDGET_CHARS);
        setSources(found);
        await run(buildNotesQuestion(question, found), 0.3, 512);
      } else {
        setSources(null);
        await run(
          [
            { role: "system", content: SYSTEM_PROMPT_EL },
            { role: "user", content: question },
          ],
          0.6,
          512,
        );
      }
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(null);
    }
  }

  async function bench() {
    if (busy) return;
    setError(null);
    setBusy("bench");
    setReport(null);
    setCopied(false);
    setSources(null);
    try {
      let file = loadedFile;
      let loadInfo: LoadResult | null = null;
      if (!file) {
        const candidate = (recommended && isLocal(recommended) ? recommended : MODEL_CATALOG.find((m) => isLocal(m))) ?? null;
        if (!candidate) throw new Error(t("ask.needModel"));
        loadInfo = await load(candidate);
        if (!loadInfo) return;
        file = localFileName(candidate);
      }
      const s = await run(
        [
          { role: "system", content: SYSTEM_PROMPT_EL },
          { role: "user", content: BENCH_PROMPT_EL },
        ],
        0,
        96,
      );
      const freshSys = await platform.sysInfo();
      setReport(formatBenchReport({ sys: freshSys, modelFile: file, load: loadInfo ?? lastLoad, stats: s, answer: answerRef.current }));
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(null);
    }
  }

  async function copyReport() {
    if (!report) return;
    try {
      await navigator.clipboard.writeText(report);
      setCopied(true);
    } catch {
      setError("clipboard");
    }
  }

  const shownAnswer = stripThinking(answer);

  return (
    <div className="page">
      {/* Device */}
      <section className="card">
        <h2>{t("device.title")}</h2>
        {sys && (
          <div className="grid2" style={{ marginTop: 8 }}>
            <div className="kv"><span>{t("device.cpu")}</span><span>{sys.cpuName} · {sys.os} {sys.arch}</span></div>
            <div className="kv"><span>{t("device.cores")}</span><span>{sys.physicalCores} / {sys.cpuThreads}</span></div>
            <div className="kv"><span>{t("device.ram")}</span><span>{(sys.totalRamMb / 1024).toFixed(1)} GB · {t("device.free")} {(sys.availableRamMb / 1024).toFixed(1)} GB</span></div>
            <div className="kv"><span>{t("device.features")}</span><span>{sys.cpuFeatures.join(", ") || "—"}</span></div>
          </div>
        )}
        {warnings.map((w) => <div key={w} className="warn">{t(w)}</div>)}
      </section>

      {/* Models */}
      <section className="card">
        <h2>{t("models.title")}</h2>
        <p className="hint">{t("models.hint")}</p>
        {MODEL_CATALOG.map((m) => {
          const file = isLocal(m);
          const dl = downloads[m.id];
          const isLoaded = loadedFile === localFileName(m);
          return (
            <div key={m.id} className="model-row">
              <div style={{ flex: 1, minWidth: 180 }}>
                <div className="model-name">
                  {m.label}{" "}
                  {recommended?.id === m.id && <span className="badge primary">{t("models.recommended")}</span>}{" "}
                  {isLoaded && <span className="badge accent">{t("models.loaded")}</span>}
                </div>
                <div className="model-meta">
                  {file ? `${t("models.downloaded")} · ${mb(file.sizeBytes)}` : `~${m.approxSizeMb >= 1000 ? `${(m.approxSizeMb / 1000).toFixed(1)} GB` : `${m.approxSizeMb} MB`}`}
                </div>
              </div>
              {!file && !dl && <button className="btn small" onClick={() => void download(m)}>{t("models.download")}</button>}
              {dl && (
                <>
                  <span className="model-meta">
                    {dl === "resolving" ? t("models.resolving") : `${mb(dl.receivedBytes)} / ${mb(dl.totalBytes)}`}
                  </span>
                  <button className="btn small" onClick={() => void llm.cancelDownload()}>{t("models.cancel")}</button>
                  <div className="progress">
                    <div style={{ width: dl === "resolving" || dl.totalBytes === 0 ? "2%" : `${Math.min(100, (dl.receivedBytes / dl.totalBytes) * 100)}%` }} />
                  </div>
                </>
              )}
              {file && !isLoaded && (
                <button className="btn small primary" disabled={loadingId !== null || busy !== null} onClick={() => void load(m)}>
                  {loadingId === m.id ? t("models.loading") : t("models.load")}
                </button>
              )}
              {file && <button className="btn small danger" disabled={busy !== null} onClick={() => void remove(m)}>{t("models.remove")}</button>}
            </div>
          );
        })}
        {lastLoad && (
          <div className="stats">
            {lastLoad.description} · {(lastLoad.nParams / 1e9).toFixed(2)}B params · {(lastLoad.loadMs / 1000).toFixed(1)} s
          </div>
        )}
      </section>

      {/* Ask */}
      <section className="card">
        <h2>{t("ask.title")}</h2>
        <div className="segmented" role="radiogroup">
          <button className={mode === "notes" ? "on" : ""} onClick={() => setMode("notes")}>{t("ask.fromNotes")}</button>
          <button className={mode === "general" ? "on" : ""} onClick={() => setMode("general")}>{t("ask.general")}</button>
        </div>
        <textarea
          className="ask-input"
          placeholder={t("ask.placeholder")}
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) void ask();
          }}
        />
        <div className="row" style={{ marginTop: 8 }}>
          {busy === "ask" ? (
            <button className="btn accent" onClick={() => void llm.cancelGenerate()}>{t("ask.stop")}</button>
          ) : (
            <button className="btn primary" disabled={!loadedFile || !question.trim() || busy !== null} onClick={() => void ask()}>
              {t("ask.send")}
            </button>
          )}
          {!loadedFile && <span className="model-meta">{t("ask.needModel")}</span>}
        </div>
        {(answer || busy === "ask") && busy !== "bench" && <Answer text={shownAnswer || "…"} />}
        {mode === "general" && answer && busy !== "bench" && <div className="model-meta" style={{ marginTop: 6 }}>{t("ask.generalNote")}</div>}
        {sources && (
          <div className="sources">
            {t("ask.sources")}:
            {sources.length === 0 && <span>{t("ask.noSources")}</span>}
            {sources.map((s) => (
              <button key={s.n} className="chip" onClick={() => ctx.openNote(s.path)}>[{s.n}] {s.title}</button>
            ))}
          </div>
        )}
        {stats && busy !== "bench" && !report && (
          <div className="stats">
            {t("stats.read")} {perSecond(stats.promptTokens, stats.promptMs)} tok/s · {t("stats.write")} {perSecond(stats.generatedTokens, stats.generateMs)} tok/s · {stats.generatedTokens} tokens · {stats.stoppedBy}
          </div>
        )}
      </section>

      {/* Speed test */}
      <section className="card">
        <h2>{t("bench.title")}</h2>
        <p className="hint">{t("bench.hint")}</p>
        <button className="btn accent" disabled={busy !== null || local.length === 0} onClick={() => void bench()}>
          {busy === "bench" ? t("bench.running") : t("bench.run")}
        </button>
        {busy === "bench" && answer && <Answer text={shownAnswer} />}
        {report && (
          <>
            <Answer text={shownAnswer} />
            <pre className="report">{report}</pre>
            <button className="btn small" onClick={() => void copyReport()}>{copied ? `✓ ${t("bench.copied")}` : t("bench.copy")}</button>
          </>
        )}
      </section>

      {error && <div className="error">{t("error.prefix")}: {error}</div>}
    </div>
  );
}
