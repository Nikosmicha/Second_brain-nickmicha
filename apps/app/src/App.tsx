import { useCallback, useEffect, useState } from "react";
import { VaultService, type Platform } from "@sb/core";
import { createPlatform } from "./platform";
import { initialLang, LangContext, translate, type Lang } from "./i18n";
import { WELCOME_NOTES } from "./welcome";
import { NotesView } from "./views/NotesView";
import { SearchView } from "./views/SearchView";
import { AiView } from "./views/AiView";

type Tab = "notes" | "search" | "ai";

export interface AppContext {
  platform: Platform;
  vault: VaultService;
  /** Bumped whenever notes change, so lists refresh. */
  revision: number;
  bump: () => void;
  openNote: (path: string) => void;
}

async function boot(): Promise<{ platform: Platform; vault: VaultService }> {
  const platform = await createPlatform();
  const vault = new VaultService(platform);
  await vault.start();
  if ((await platform.fs.listMarkdown()).length === 0) {
    for (const note of WELCOME_NOTES) await vault.save(note.path, note.content, null);
  }
  return { platform, vault };
}

export function App() {
  const [lang, setLang] = useState<Lang>(initialLang);
  const [tab, setTab] = useState<Tab>("notes");
  const [ctx, setCtx] = useState<{ platform: Platform; vault: VaultService } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [revision, setRevision] = useState(0);
  const [openPath, setOpenPath] = useState<string | null>(null);

  useEffect(() => {
    boot().then(setCtx, (e: unknown) => setError(String(e)));
  }, []);

  useEffect(() => {
    localStorage.setItem("sb.lang", lang);
    document.documentElement.lang = lang;
  }, [lang]);

  const bump = useCallback(() => setRevision((r) => r + 1), []);
  const openNote = useCallback((path: string) => {
    setOpenPath(path);
    setTab("notes");
  }, []);

  const t = (k: string) => translate(lang, k);

  return (
    <LangContext.Provider value={lang}>
      <div className="app">
        <header className="topbar">
          <div className="brand">
            <span className="brand-dot" aria-hidden />
            Second Brain <span className="badge accent">{t("app.phase")}</span>
          </div>
          <nav className="tabs" role="tablist">
            {(["notes", "search", "ai"] as const).map((id) => (
              <button
                key={id}
                role="tab"
                aria-selected={tab === id}
                className={`tab ${tab === id ? "active" : ""}`}
                onClick={() => setTab(id)}
              >
                {t(`tab.${id}`)}
              </button>
            ))}
          </nav>
          <div className="spacer" />
          <button className="btn small ghost" onClick={() => setLang(lang === "el" ? "en" : "el")}>
            {t("lang.switch")}
          </button>
        </header>
        <main className="main">
          {error && <div className="page"><div className="error">{t("error.prefix")}: {error}</div></div>}
          {!error && !ctx && <div className="placeholder">…</div>}
          {ctx && (
            <>
              {tab === "notes" && (
                <NotesView
                  ctx={{ ...ctx, revision, bump, openNote }}
                  openPath={openPath}
                  onOpenPath={setOpenPath}
                />
              )}
              {tab === "search" && <SearchView ctx={{ ...ctx, revision, bump, openNote }} />}
              {tab === "ai" && <AiView ctx={{ ...ctx, revision, bump, openNote }} />}
            </>
          )}
        </main>
      </div>
    </LangContext.Provider>
  );
}
