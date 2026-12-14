import { useCallback, useEffect, useState } from "react";
import type { NoteListItem } from "@sb/core";
import type { AppContext } from "../App";
import { useT } from "../i18n";
import { isTauri } from "../platform";

interface Props {
  ctx: AppContext;
  openPath: string | null;
  onOpenPath: (path: string | null) => void;
}

interface Doc {
  path: string;
  content: string;
  /** Hash of what we last read or wrote: the version on disk we started from. */
  baseHash: string;
  dirty: boolean;
}

interface Conflict {
  diskContent: string | null;
  diskHash: string | null;
}

export function NotesView({ ctx, openPath, onOpenPath }: Props) {
  const t = useT();
  const { vault, platform, revision, bump } = ctx;
  const [notes, setNotes] = useState<NoteListItem[]>([]);
  const [doc, setDoc] = useState<Doc | null>(null);
  const [conflict, setConflict] = useState<Conflict | null>(null);
  const [newTitle, setNewTitle] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [root, setRoot] = useState("");
  const [canChoose, setCanChoose] = useState(false);

  useEffect(() => {
    vault.listNotes().then(setNotes, (e: unknown) => setError(String(e)));
  }, [vault, revision]);

  useEffect(() => {
    platform.fs.root().then(setRoot);
    if (isTauri) {
      import("../platform/tauri").then(({ vaultApi }) => vaultApi.info()).then((i) => setCanChoose(i.canChooseFolder));
    }
  }, [platform]);

  useEffect(() => {
    if (!openPath || openPath === doc?.path) return;
    vault.open(openPath).then(
      (n) => {
        setDoc({ path: n.path, content: n.content, baseHash: n.hash, dirty: false });
        setConflict(null);
      },
      (e: unknown) => setError(String(e)),
    );
  }, [openPath, doc?.path, vault]);

  const save = useCallback(
    async (force?: { baseHash: string | null }) => {
      if (!doc) return;
      setError(null);
      const base = force ? force.baseHash : doc.baseHash;
      const result = await vault.save(doc.path, doc.content, base);
      if (result.ok) {
        setDoc({ ...doc, baseHash: result.hash, dirty: false });
        setConflict(null);
        bump();
      } else {
        setConflict(result.conflict);
      }
    },
    [doc, vault, bump],
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        save().catch((err: unknown) => setError(String(err)));
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [save]);

  /** Switching notes saves the current one first, so nothing is lost. */
  async function openFromList(path: string) {
    if (doc?.dirty) await save().catch((e: unknown) => setError(String(e)));
    onOpenPath(path);
  }

  async function create() {
    if (!newTitle?.trim()) return;
    try {
      const n = await vault.create(newTitle.trim());
      setNewTitle(null);
      bump();
      setDoc({ path: n.path, content: n.content, baseHash: n.hash, dirty: false });
      onOpenPath(n.path);
    } catch (e) {
      setError(String(e));
    }
  }

  async function trash() {
    if (!doc || !window.confirm(t("notes.trashConfirm"))) return;
    await vault.trash(doc.path);
    setDoc(null);
    onOpenPath(null);
    bump();
  }

  async function chooseFolder() {
    const { open } = await import("@tauri-apps/plugin-dialog");
    const picked = await open({ directory: true, multiple: false });
    if (typeof picked !== "string") return;
    const { vaultApi } = await import("../platform/tauri");
    await vaultApi.setFolder(picked);
    window.location.reload();
  }

  return (
    <div className={`notes ${doc ? "editing" : ""}`}>
      <aside className="sidebar">
        <div className="sidebar-head">
          {newTitle === null ? (
            <button className="btn primary small" onClick={() => setNewTitle("")}>
              + {t("notes.new")}
            </button>
          ) : (
            <form
              className="row"
              style={{ flex: 1 }}
              onSubmit={(e) => {
                e.preventDefault();
                void create();
              }}
            >
              <input
                autoFocus
                className="search-input"
                style={{ padding: "6px 10px", fontSize: 14 }}
                placeholder={t("notes.newTitle")}
                value={newTitle}
                onChange={(e) => setNewTitle(e.target.value)}
                onKeyDown={(e) => e.key === "Escape" && setNewTitle(null)}
              />
            </form>
          )}
        </div>
        <ul className="note-list">
          {notes.length === 0 && <li className="placeholder">{t("notes.empty")}</li>}
          {notes.map((n) => (
            <li
              key={n.path}
              className={`note-item ${doc?.path === n.path ? "active" : ""}`}
              onClick={() => void openFromList(n.path)}
            >
              {n.title}
              {n.path.includes("/") && <small>{n.path.slice(0, n.path.lastIndexOf("/"))}</small>}
            </li>
          ))}
        </ul>
        <div className="vault-path">
          {t("vault.folder")}: {root}
          {platform.kind === "web-mock" && <div>{t("vault.preview")}</div>}
          {canChoose && (
            <div style={{ marginTop: 6 }}>
              <button className="btn small" onClick={() => void chooseFolder()}>
                {t("vault.change")}
              </button>
            </div>
          )}
        </div>
      </aside>

      <section className="editor">
        {!doc ? (
          <div className="placeholder">{t("notes.pick")}</div>
        ) : (
          <>
            <div className="editor-bar">
              <button
                className="btn small ghost only-mobile"
                onClick={() => {
                  setDoc(null);
                  onOpenPath(null);
                }}
              >
                ← {t("notes.back")}
              </button>
              <span className="path">{doc.path}</span>
              <div className="spacer" />
              <span className={`status ${doc.dirty ? "dirty" : ""}`}>
                {doc.dirty ? t("notes.unsaved") : t("notes.saved")}
              </span>
              <button className="btn small primary" disabled={!doc.dirty} onClick={() => void save()}>
                {t("notes.save")}
              </button>
              <button className="btn small danger" onClick={() => void trash()}>
                {t("notes.trash")}
              </button>
            </div>
            {conflict && (
              <div className="conflict" role="alert">
                <strong>{t("notes.conflictTitle")}</strong>
                <div>{t("notes.conflictText")}</div>
                <div className="row">
                  <button className="btn small accent" onClick={() => void save({ baseHash: conflict.diskHash })}>
                    {t("notes.keepMine")}
                  </button>
                  <button
                    className="btn small"
                    onClick={() => {
                      if (conflict.diskContent !== null && conflict.diskHash !== null) {
                        setDoc({ ...doc, content: conflict.diskContent, baseHash: conflict.diskHash, dirty: false });
                      }
                      setConflict(null);
                    }}
                  >
                    {t("notes.loadDisk")}
                  </button>
                </div>
              </div>
            )}
            {error && <div className="error" style={{ margin: "8px 16px" }}>{error}</div>}
            <textarea
              spellCheck={false}
              value={doc.content}
              onChange={(e) => setDoc({ ...doc, content: e.target.value, dirty: true })}
              aria-label={doc.path}
            />
          </>
        )}
      </section>
    </div>
  );
}
